#!/usr/bin/env python3
"""
Tes regresi perilaku anti-false-alarm e-RM Perawat pada app.js.
Memastikan kartu pasien TIDAK pernah menampilkan 'e-RM Perawat 0/2 • Belum: ...'
secara keliru dari snapshot kemarin atau snapshot pra-shift (0% seluruh ruangan).
"""

import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP_JS = os.path.join(ROOT, "app.js")


def extract_fn(src: str, fn_name: str) -> str:
    m = re.search(rf"function\s+{fn_name}\s*\([^)]*\)\s*\{{", src)
    if not m:
        raise RuntimeError(f"Fungsi {fn_name} tidak ditemukan di app.js")
    start = m.start()
    depth = 0
    i = m.end() - 1
    while i < len(src):
        ch = src[i]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return src[start : i + 1]
        i += 1
    raise RuntimeError(f"Blok fungsi {fn_name} tidak tertutup")


def main() -> int:
    with open(APP_JS, "r", encoding="utf-8") as f:
        src = f.read()

    fns = "\n\n".join([
        extract_fn(src, "_getTodayWibDateStr"),
        extract_fn(src, "_isSimrsSnapshotFreshAndValid"),
        extract_fn(src, "evaluateErmCompliance"),
    ])

    js_test = f"""
function getWIBTime() {{
  return new Date(2026, 11, 17, 13, 45, 0); // 2026-12-17 13:45 WIB
}}
const state = {{ simrsErmStatus: null, simrsDailyStatus: null }};
{fns}

function assert(cond, msg) {{
  if (!cond) {{
    console.error('[FAIL]', msg);
    process.exit(1);
  }}
}}

// Kasus 1: Snapshot kemarin (stale) -> HARUS return null (tidak ada false alarm 0/2)
state.simrsErmStatus = {{
  fetchedAtWib: '2026-12-16 07:42:56 WIB',
  patients: Array.from({{ length: 10 }}, () => ({{
    cppt: {{ cpptPerawatTodayCount: 0 }},
    hasFormEdukasi: {{ asesmen: false, kebutuhan: false, perencanaan: false }}
  }}))
}};
assert(evaluateErmCompliance(state.simrsErmStatus.patients[0]) === null, 'Snapshot kemarin masih memicu alarm!');

// Kasus 2: Snapshot hari ini tapi 0% seluruh ruangan (tarik pagi 07:10 sebelum isi shift) -> HARUS return null
state.simrsErmStatus = {{
  fetchedAtWib: '2026-12-17 07:10:00 WIB',
  patients: Array.from({{ length: 10 }}, () => ({{
    cppt: {{ cpptPerawatTodayCount: 0 }},
    hasFormEdukasi: {{ asesmen: false, kebutuhan: false, perencanaan: false, materiCount: 0, any: false }}
  }}))
}};
assert(evaluateErmCompliance(state.simrsErmStatus.patients[0]) === null, 'Snapshot 0% seluruh ruangan masih memicu alarm!');

// Kasus 3: Snapshot hari ini valid; 1 pasien isi lengkap (via materiCount), 1 pasien sungguhan belum CPPT
state.simrsErmStatus = {{
  fetchedAtWib: '2026-12-17 11:30:00 WIB',
  patients: [
    {{ cppt: {{ cpptPerawatTodayCount: 1 }}, hasFormEdukasi: {{ asesmen: false, materiCount: 2, any: true }} }},
    {{ cppt: {{ cpptPerawatTodayCount: 0 }}, hasFormEdukasi: {{ asesmen: true, materiCount: 1, any: true }} }},
  ]
}};
const rOk = evaluateErmCompliance(state.simrsErmStatus.patients[0]);
assert(rOk && rOk.completedChecks === 2 && rOk.totalChecks === 2 && rOk.missing.length === 0, 'Pasien lengkap via materiCount harus terbaca 2/2!');

const rMiss = evaluateErmCompliance(state.simrsErmStatus.patients[1]);
assert(rMiss && rMiss.completedChecks === 1 && rMiss.totalChecks === 2 && rMiss.missing.length === 1, 'Pasien yang sungguhan belum CPPT harus terbaca 1/2!');

console.log('[PASS] Semua 4 skenario tes regresi anti-false-alarm e-RM lulus.');
"""
    res = subprocess.run(["node", "-e", js_test], capture_output=True, text=True)
    if res.stdout:
        print(res.stdout.strip())
    if res.stderr:
        print(res.stderr.strip(), file=sys.stderr)
    return res.returncode


if __name__ == "__main__":
    sys.exit(main())

