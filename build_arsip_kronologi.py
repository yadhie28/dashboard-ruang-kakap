#!/usr/bin/env python3
"""Bangun indeks arsip surat/dokumen kronologi kejadian dari folder arsip_kronologi/."""

import json
import os
import re
from datetime import datetime, timezone, timedelta

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ARCHIVE_DIR = os.path.join(BASE_DIR, "arsip_kronologi")
OUTPUT_FILE = os.path.join(BASE_DIR, "arsip_kronologi_data.json")
WIB_TZ = timezone(timedelta(hours=7))

MONTH_NAMES = {
    "01": "Januari", "02": "Februari", "03": "Maret", "04": "April",
    "05": "Mei", "06": "Juni", "07": "Juli", "08": "Agustus",
    "09": "September", "10": "Oktober", "11": "November", "12": "Desember",
}


def fmt_size(b):
    if b >= 1024 * 1024:
        return f"{b / (1024 * 1024):.1f} MB"
    if b >= 1024:
        return f"{round(b / 1024)} KB"
    return f"{b} B"


def period_label(period_id):
    m = re.match(r"^(20\d{2})-(\d{2})$", period_id)
    if m:
        yyyy, mm = m.group(1), m.group(2)
        return f"{MONTH_NAMES.get(mm, mm)} {yyyy}"
    return period_id


def nice_title(fname):
    stem, _ext = os.path.splitext(fname)
    return stem.replace("_", " ").strip()


def main():
    items = []
    if os.path.isdir(ARCHIVE_DIR):
        for period_id in sorted(os.listdir(ARCHIVE_DIR), reverse=True):
            pdir = os.path.join(ARCHIVE_DIR, period_id)
            if not os.path.isdir(pdir) or period_id.startswith("."):
                continue
            plabel = period_label(period_id)
            for fname in sorted(os.listdir(pdir)):
                if fname.startswith(".") or fname.startswith("~$"):
                    continue
                fpath = os.path.join(pdir, fname)
                if not os.path.isfile(fpath):
                    continue
                size_bytes = os.path.getsize(fpath)
                ext = os.path.splitext(fname)[1].lstrip(".").upper()
                items.append({
                    "id": f"{period_id}::{fname}",
                    "periodId": period_id,
                    "periodLabel": plabel,
                    "title": nice_title(fname),
                    "fileName": fname,
                    "filePath": f"arsip_kronologi/{period_id}/{fname}",
                    "format": ext,
                    "size": fmt_size(size_bytes),
                    "sizeBytes": size_bytes,
                })

    periods = []
    seen = set()
    for it in items:
        if it["periodId"] not in seen:
            seen.add(it["periodId"])
            periods.append({"id": it["periodId"], "label": it["periodLabel"]})

    payload = {
        "updatedAt": datetime.now(timezone.utc).astimezone(WIB_TZ).strftime("%Y-%m-%d %H:%M WIB"),
        "totalItems": len(items),
        "periods": periods,
        "items": items,
    }
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    print(f"Berhasil membuat {OUTPUT_FILE} ({len(items)} berkas)")


if __name__ == "__main__":
    main()

