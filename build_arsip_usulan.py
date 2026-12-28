#!/usr/bin/env python3
"""Bangun indeks arsip dokumen usulan Ruang Kakap dari folder arsip_usulan_kakap/."""

import json
import os
from datetime import datetime, timezone, timedelta

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ARCHIVE_DIR = os.path.join(BASE_DIR, "arsip_usulan_kakap")
OUTPUT_FILE = os.path.join(BASE_DIR, "arsip_usulan_data.json")
WIB_TZ = timezone(timedelta(hours=7))

CATEGORY_META = {
    "01_usulan_pengadaan_2026-11-04": {
        "key": "pengadaan",
        "label": "Usulan Pengadaan Barang & Nota Dinas",
        "date": "2026-11-04",
    },
    "02_usulan_akrilik_stiker_2026-11-10": {
        "key": "akrilik_stiker",
        "label": "Usulan Pengadaan Akrilik & Stiker",
        "date": "2026-11-10",
    },
    "03_usulan_alkes_bmhp_atk_2027": {
        "key": "alkes_bmhp_atk_2027",
        "label": "Usulan Alkes, BMHP & ATK 2027",
        "date": "2026-11-20",
    },
}


def fmt_size(b):
    if b >= 1024 * 1024:
        return f"{b / (1024 * 1024):.1f} MB"
    if b >= 1024:
        return f"{round(b / 1024)} KB"
    return f"{b} B"


def nice_title(fname):
    stem, _ext = os.path.splitext(fname)
    return stem.replace("_", " ").replace("-", " ").strip()


def main():
    items = []
    for folder_name, meta in CATEGORY_META.items():
        folder_path = os.path.join(ARCHIVE_DIR, folder_name)
        if not os.path.isdir(folder_path):
            continue
        for fname in sorted(os.listdir(folder_path)):
            if fname.startswith(".") or fname.startswith("~$"):
                continue
            fpath = os.path.join(folder_path, fname)
            if not os.path.isfile(fpath):
                continue
            size_bytes = os.path.getsize(fpath)
            ext = os.path.splitext(fname)[1].lstrip(".").upper()
            is_final = "FINAL" in fname.upper()
            items.append({
                "id": f"{meta['key']}::{fname}",
                "categoryKey": meta["key"],
                "categoryLabel": meta["label"],
                "date": meta["date"],
                "title": nice_title(fname),
                "fileName": fname,
                "filePath": f"arsip_usulan_kakap/{folder_name}/{fname}",
                "format": ext,
                "size": fmt_size(size_bytes),
                "sizeBytes": size_bytes,
                "isFinal": is_final,
            })

    payload = {
        "updatedAt": datetime.now(timezone.utc).astimezone(WIB_TZ).strftime("%Y-%m-%d %H:%M WIB"),
        "totalItems": len(items),
        "categories": [{"key": v["key"], "label": v["label"]} for v in CATEGORY_META.values()],
        "items": items,
    }
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    print(f"Berhasil membuat {OUTPUT_FILE} ({len(items)} berkas)")


if __name__ == "__main__":
    main()

