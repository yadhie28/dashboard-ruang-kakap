#!/usr/bin/env python3
"""Ekstrak seluruh file Excel jadwal dinas di arsip_jadwal_dinas/ menjadi arsip_jadwal_dinas_data.json."""

import json
import os
import re
from datetime import datetime, timezone, timedelta
import openpyxl

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ARCHIVE_DIR = os.path.join(BASE_DIR, "arsip_jadwal_dinas")
OUTPUT_FILE = os.path.join(BASE_DIR, "arsip_jadwal_dinas_data.json")
WIB_TZ = timezone(timedelta(hours=7))

MONTH_MAP = {
    "JANUARI": ("01", "Januari"),
    "FEBRUARI": ("02", "Februari"),
    "MARET": ("03", "Maret"),
    "APRIL": ("04", "April"),
    "MEI": ("05", "Mei"),
    "JUNI": ("06", "Juni"),
    "JULI": ("07", "Juli"),
    "AGUSTUS": ("08", "Agustus"),
    "SEPTEMBER": ("09", "September"),
    "OKTOBER": ("10", "Oktober"),
    "NOVEMBER": ("11", "November"),
    "DESEMBER": ("12", "Desember"),
}


def parse_month_id(month_text, filename):
    txt = str(month_text or "").upper()
    for name_id, (mm, label_id) in MONTH_MAP.items():
        if name_id in txt:
            m_year = re.search(r"(20\d{2})", txt)
            yyyy = m_year.group(1) if m_year else "2026"
            return f"{yyyy}-{mm}", f"{label_id} {yyyy}"
    # Fallback dari nama file misal KAKAP_JAN_27_share.xlsx
    fn = filename.upper()
    short_map = {
        "JAN": ("01", "Januari"), "FEB": ("02", "Februari"), "MAR": ("03", "Maret"),
        "APR": ("04", "April"), "MEI": ("05", "Mei"), "JUN": ("06", "Juni"),
        "JUL": ("07", "Juli"), "AGS": ("08", "Agustus"), "AGU": ("08", "Agustus"),
        "SEP": ("09", "September"), "OKT": ("10", "Oktober"),
        "NOV": ("11", "November"), "DES": ("12", "Desember"),
    }
    for k, (mm, label_id) in short_map.items():
        if k in fn:
            m_yr = re.search(r"(\d{2})", fn.split(k, 1)[1])
            yyyy = f"20{m_yr.group(1)}" if m_yr else "2026"
            return f"{yyyy}-{mm}", f"{label_id} {yyyy}"
    return filename, filename


def clean_str(val):
    if val is None:
        return ""
    return re.sub(r"\s+", " ", str(val)).strip()


def parse_workbook(filepath, filename):
    wb = openpyxl.load_workbook(filepath, data_only=True)
    ws = wb[wb.sheetnames[0]]

    title = clean_str(ws.cell(1, 7).value) or "JADWAL DINAS PERAWAT RUANG KAKAP"
    subtitle = clean_str(ws.cell(2, 7).value)
    month_header = clean_str(ws.cell(3, 7).value)
    period_id, period_label = parse_month_id(month_header, filename)

    # Cari kolom header di baris 4
    col_map = {}
    day_cols = []
    for c in range(1, ws.max_column + 1):
        val = ws.cell(4, c).value
        if isinstance(val, int) and 1 <= val <= 31:
            dow = clean_str(ws.cell(5, c).value)
            day_cols.append((c, val, dow))
        elif val is not None:
            key = clean_str(val).upper()
            if key in ("NO", "NAMA", "NIP", "GOL", "JABATAN", "PNDDKN", "PK"):
                col_map[key] = c

    col_no = col_map.get("NO", 7)
    col_nama = col_map.get("NAMA", 8)
    col_nip = col_map.get("NIP", 9)
    col_gol = col_map.get("GOL", 10)
    col_pnd = col_map.get("PNDDKN")
    col_jab = col_map.get("JABATAN", 11)
    col_pk = col_map.get("PK")

    staff = []
    current_group = "PERAWAT"
    for r in range(6, ws.max_row + 1):
        raw_no = ws.cell(r, col_no).value
        raw_nama = clean_str(ws.cell(r, col_nama).value)
        marker = clean_str(raw_no).upper()
        if marker in ("KEPALA RUANGAN", "PERAWAT"):
            current_group = marker
            continue
        if not isinstance(raw_no, int) or not raw_nama:
            continue

        shifts = []
        counts = {"P": 0, "S": 0, "M": 0, "L": 0, "CB": 0, "LF": 0, "CT": 0, "DL": 0, "OTHER": 0}
        for c, _day_num, _dow in day_cols:
            code = clean_str(ws.cell(r, c).value).upper()
            shifts.append(code)
            if code in counts:
                counts[code] += 1
            elif code:
                counts["OTHER"] += 1

        staff.append({
            "no": raw_no,
            "nama": raw_nama,
            "nip": clean_str(ws.cell(r, col_nip).value),
            "gol": clean_str(ws.cell(r, col_gol).value),
            "pendidikan": clean_str(ws.cell(r, col_pnd).value) if col_pnd else "",
            "jabatan": clean_str(ws.cell(r, col_jab).value),
            "pk": clean_str(ws.cell(r, col_pk).value) if col_pk else "",
            "group": current_group,
            "shifts": shifts,
            "counts": counts,
        })

    return {
        "id": period_id,
        "label": period_label,
        "fileName": filename,
        "filePath": f"arsip_jadwal_dinas/{filename}",
        "sheetName": wb.sheetnames[0],
        "title": title,
        "subtitle": subtitle,
        "monthHeader": month_header,
        "days": [{"day": d, "dow": dow} for _c, d, dow in day_cols],
        "staff": staff,
    }


def main():
    periods = []
    if os.path.isdir(ARCHIVE_DIR):
        for fname in sorted(os.listdir(ARCHIVE_DIR)):
            if not fname.lower().endswith(".xlsx") or fname.startswith("~$"):
                continue
            fpath = os.path.join(ARCHIVE_DIR, fname)
            periods.append(parse_workbook(fpath, fname))

    periods.sort(key=lambda p: p["id"], reverse=True)
    payload = {
        "updatedAt": datetime.now(timezone.utc).astimezone(WIB_TZ).strftime("%Y-%m-%d %H:%M WIB"),
        "totalPeriods": len(periods),
        "periods": periods,
    }
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    print(f"Berhasil membuat {OUTPUT_FILE} ({len(periods)} periode): " + ", ".join(p["label"] for p in periods))


if __name__ == "__main__":
    main()
