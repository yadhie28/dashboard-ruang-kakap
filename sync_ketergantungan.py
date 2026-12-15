#!/usr/bin/env python3
"""
Sinkronisasi Data Tingkat Ketergantungan Pasien (Douglas) Ruang Kakap
Sumber: Tab "Tingkat Ketergantungan" pada Google Sheets Laporan_Kakap
https://docs.google.com/spreadsheets/d/1-5y9GuHIFbHE0OwS5_tfvdC9j9DMLO55i7uQyKpAKhY/edit

Menghasilkan ketergantungan_data.json untuk fallback statis dan arsip lokal.
"""

from __future__ import annotations

import csv
import io
import json
import os
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

SPREADSHEET_ID = "1-5y9GuHIFbHE0OwS5_tfvdC9j9DMLO55i7uQyKpAKhY"
SHEET_NAME = "Tingkat Ketergantungan"
SHEET_CSV_URL = (
    f"https://docs.google.com/spreadsheets/d/{SPREADSHEET_ID}/gviz/tq"
    f"?tqx=out:csv&sheet={urllib.parse.quote(SHEET_NAME)}"
)
WIB_TZ = timezone(timedelta(hours=7))

ROOT = os.path.dirname(os.path.abspath(__file__))
OUTPUT_PATH = os.path.join(ROOT, "ketergantungan_data.json")


def now_wib_str() -> str:
    return datetime.now(timezone.utc).astimezone(WIB_TZ).strftime("%Y-%m-%d %H:%M:%S WIB")


def fetch_csv(url: str, timeout: int = 20) -> str:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Dashboard-Ruang-Kakap-Sync/1.0"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read().decode("utf-8-sig", errors="replace")
    except Exception:
        res = subprocess.run(["curl", "-sL", "--max-time", str(timeout), url], capture_output=True, check=True)
        return res.stdout.decode("utf-8-sig", errors="replace")


def normalize_kat(val: str) -> str:
    u = str(val or "").strip().lower()
    if "total" in u:
        return "Total Care"
    if "partial" in u or "parsial" in u:
        return "Partial Care"
    if "minimal" in u:
        return "Minimal Care"
    return str(val or "").strip()


def parse_rows(csv_text: str) -> list[dict]:
    rows = list(csv.reader(io.StringIO(csv_text)))
    if not rows:
        return []
    headers = [re.sub(r"\s+", " ", str(h or "").strip().upper()) for h in rows[0]]

    def col_idx(*names: str) -> int:
        for n in names:
            if n in headers:
                return headers.index(n)
        return -1

    i_tgl = col_idx("TANGGAL", "TGL")
    i_shift = col_idx("SHIFT")
    i_bed = col_idx("BED")
    i_tim = col_idx("TIM")
    i_kat = col_idx("KATEGORI", "TINGKAT KETERGANTUNGAN")
    i_ews = col_idx("EWS")
    i_dx = col_idx("DIAGNOSA_RINGKAS", "DIAGNOSA")
    i_ket = col_idx("KETERANGAN")
    i_ver = col_idx("VERIFIKATOR", "PERAWAT")
    i_wkt = col_idx("WAKTU_VERIFIKASI", "WAKTU")

    def get(r: list[str], idx: int) -> str:
        return str(r[idx] or "").strip() if 0 <= idx < len(r) else ""

    records = []
    for r_num, r in enumerate(rows[1:], start=2):
        tgl = get(r, i_tgl)
        bed = get(r, i_bed)
        kat = normalize_kat(get(r, i_kat))
        if not any([tgl, bed, kat]):
            continue
        records.append({
            "row_number": r_num,
            "tanggal": tgl,
            "shift": get(r, i_shift) or "Pagi",
            "bed": bed,
            "tim": get(r, i_tim),
            "kategori": kat,
            "ews": get(r, i_ews),
            "diagnosa_ringkas": get(r, i_dx),
            "keterangan": get(r, i_ket),
            "verifikator": get(r, i_ver),
            "waktu_verifikasi": get(r, i_wkt),
            "source": "google_sheets",
        })
    return records


def main() -> int:
    try:
        csv_text = fetch_csv(SHEET_CSV_URL)
        records = parse_rows(csv_text)
    except Exception as exc:
        print(f"[WARN] Gagal menarik tab Tingkat Ketergantungan: {exc}", file=sys.stderr)
        if os.path.exists(OUTPUT_PATH):
            return 0
        records = []

    payload = {
        "spreadsheet_id": SPREADSHEET_ID,
        "sheet_name": SHEET_NAME,
        "synced_at": now_wib_str(),
        "total_records": len(records),
        "records": records,
    }
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    print(f"[OK] ketergantungan_data.json diperbarui ({len(records)} entri terverifikasi).")
    return 0


if __name__ == "__main__":
    sys.exit(main())

