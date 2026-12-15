#!/usr/bin/env python3
"""
Sinkronisasi Data Pengarsipan Surat Keluar Ruang Kakap
Sumber: Google Sheets "Surat Keluar"
https://docs.google.com/spreadsheets/d/1H_fvi7ITTqDLs64eyR_53MPf4WTa34N7RWkp5aDQkvo/edit

Menghasilkan file surat_keluar_data.json untuk fallback statis dan arsip lokal.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import os
import re
import subprocess
import sys
import urllib.request
from datetime import datetime, timedelta, timezone

SPREADSHEET_ID = "1H_fvi7ITTqDLs64eyR_53MPf4WTa34N7RWkp5aDQkvo"
SHEET_EDIT_URL = f"https://docs.google.com/spreadsheets/d/{SPREADSHEET_ID}/edit?usp=sharing"
SHEET_CSV_URL = f"https://docs.google.com/spreadsheets/d/{SPREADSHEET_ID}/export?format=csv"
WIB_TZ = timezone(timedelta(hours=7))

ROOT = os.path.dirname(os.path.abspath(__file__))
OUTPUT_PATH = os.path.join(ROOT, "surat_keluar_data.json")


def now_wib_str() -> str:
    return datetime.now(timezone.utc).astimezone(WIB_TZ).strftime("%Y-%m-%d %H:%M:%S WIB")


def normalize_header(h: str) -> str:
    return re.sub(r"\s+", " ", str(h or "").strip().upper())


def parse_date_iso(date_str: str) -> str:
    s = str(date_str or "").strip()
    if not s:
        return ""
    for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%Y-%m-%d", "%d/%m/%y"):
        try:
            return datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return ""


def fetch_csv_text(url: str, timeout: int = 20) -> str:
    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "Dashboard-Ruang-Kakap-Sync/1.0"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
        return raw.decode("utf-8-sig", errors="replace")
    except Exception:
        res = subprocess.run(
            ["curl", "-sL", "--max-time", str(timeout), url],
            capture_output=True,
            check=True,
        )
        return res.stdout.decode("utf-8-sig", errors="replace")


def parse_rows(csv_text: str) -> list[dict]:
    reader = csv.reader(io.StringIO(csv_text))
    rows = list(reader)
    if not rows:
        return []

    headers = [normalize_header(h) for h in rows[0]]

    def col_idx(*candidates: str) -> int:
        for cand in candidates:
            if cand in headers:
                return headers.index(cand)
        return -1

    idx_nomor = col_idx("NOMOR", "NO", "NO SURAT", "NOMOR SURAT")
    idx_tanggal = col_idx("TANGGAL", "TGL", "TANGGAL SURAT")
    idx_perihal = col_idx("PERIHAL")
    idx_tujuan = col_idx("TUJUAN")
    idx_tgl_disampaikan = col_idx("TANGGAL DISAMPAIKAN", "TGL DISAMPAIKAN")
    idx_disampaikan_ke = col_idx("DISAMPAIKAN KE", "DITERIMA OLEH")
    idx_diserahkan_oleh = col_idx("DISERAHKAN OLEH", "PENGIRIM")
    idx_keterangan = col_idx("KETERANGAN", "KET")

    def get_val(r: list[str], idx: int) -> str:
        if idx < 0 or idx >= len(r):
            return ""
        return str(r[idx] or "").strip()

    records = []
    for row_num, r in enumerate(rows[1:], start=2):
        nomor = get_val(r, idx_nomor)
        tanggal = get_val(r, idx_tanggal)
        perihal = get_val(r, idx_perihal)
        tujuan = get_val(r, idx_tujuan)
        tgl_disampaikan = get_val(r, idx_tgl_disampaikan)
        disampaikan_ke = get_val(r, idx_disampaikan_ke)
        diserahkan_oleh = get_val(r, idx_diserahkan_oleh)
        keterangan = get_val(r, idx_keterangan)

        # Abaikan baris template kosong (biasanya hanya kolom DISERAHKAN OLEH yang terisi)
        if not any([nomor, tanggal, perihal, tujuan, tgl_disampaikan, disampaikan_ke, keterangan]):
            continue

        records.append({
            "row_number": row_num,
            "nomor": nomor,
            "tanggal": tanggal,
            "tanggal_iso": parse_date_iso(tanggal),
            "perihal": perihal,
            "tujuan": tujuan,
            "tanggal_disampaikan": tgl_disampaikan,
            "tanggal_disampaikan_iso": parse_date_iso(tgl_disampaikan),
            "disampaikan_ke": disampaikan_ke,
            "diserahkan_oleh": diserahkan_oleh,
            "keterangan": keterangan,
            "source": "google_sheets",
        })

    return records


def main() -> int:
    try:
        csv_text = fetch_csv_text(SHEET_CSV_URL)
        records = parse_rows(csv_text)
    except Exception as exc:
        print(f"[WARN] Gagal menarik Google Sheets Surat Keluar: {exc}", file=sys.stderr)
        if os.path.exists(OUTPUT_PATH):
            print("[INFO] Menggunakan arsip surat_keluar_data.json yang sudah ada.")
            return 0
        return 1

    payload = {
        "spreadsheet_id": SPREADSHEET_ID,
        "spreadsheet_url": SHEET_EDIT_URL,
        "sheet_name": "Sheet1",
        "title": "Pengarsipan Surat Keluar Ruang Kakap",
        "synced_at": now_wib_str(),
        "total_records": len(records),
        "records": records,
    }

    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    print(f"[OK] surat_keluar_data.json diperbarui ({len(records)} surat keluar).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
