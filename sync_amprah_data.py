#!/usr/bin/env python3
"""
Sinkronisasi Data Amprah Logistik, ATIK, dan Farmasi (BHP)
Sumber:
  1. Sensi Logistik (http://192.168.234.14/logistik/laporan-request-barang & /permintaan-barang)
  2. SIMRS Rawat Inap (http://192.168.234.100/rawatinap/pesanbarang)

Dapat dijalankan dalam dua mode:
  - Mode Ekspor (--from-export): memproses JSON hasil ekstraksi browser menjadi amprah_data.json
  - Mode Live (--live): menarik langsung dari intranet RS menggunakan cookie sesi aktif
"""

from __future__ import annotations

import argparse
import json
import os
import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

WIB_TZ = timezone(timedelta(hours=7))

KODE_KATEGORI_MAP = {
    "1.1.7.01.03.01": ("ATK", "Alat Tulis Kantor (Logistik Umum)"),
    "1.1.7.01.03.02": ("Cetakan & RM", "Cetakan & Rekam Medik (ATIK / RM)"),
    "1.1.7.01.03.06": ("ATIK / Komputer", "Bahan Komputer & Tinta (ATIK)"),
    "1.1.7.01.03.07": ("Kebersihan & RT", "Kebersihan & Rumah Tangga (Logistik)"),
}


def now_wib_iso() -> str:
    return datetime.now(timezone.utc).astimezone(WIB_TZ).strftime("%Y-%m-%d %H:%M:%S WIB")


def classify_kode_barang(kode: str, bidang_override: str = "") -> tuple[str, str]:
    prefix = ".".join(str(kode or "").strip().split(".")[:6])
    if prefix in KODE_KATEGORI_MAP:
        return KODE_KATEGORI_MAP[prefix]
    if bidang_override:
        if "informasi" in bidang_override.lower() or "rekam" in bidang_override.lower():
            return ("Cetakan & RM", bidang_override)
        return ("Logistik Umum", bidang_override)
    return ("Logistik Lainnya", "Logistik Umum")


def parse_num(val) -> float:
    s = str(val or "").strip().replace(",", ".")
    if not s or s == "-":
        return 0.0
    try:
        return float(s)
    except ValueError:
        return 0.0


def load_json_with_prefix(path: str) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        raw = f.read()
    idx = raw.find("{")
    if idx == -1:
        raise ValueError(f"Tidak ditemukan objek JSON di {path}")
    data, _ = json.JSONDecoder().raw_decode(raw[idx:])
    return data


def in_date_range(date_str: str, date_start: str = "", date_end: str = "") -> bool:
    d = str(date_str or "").strip()[:10]
    if not d:
        return False
    if date_start and d < date_start:
        return False
    if date_end and d > date_end:
        return False
    return True


def build_amprah_payload(
    room_key: str,
    room_label: str,
    logistik_raw: dict,
    farmasi_raw: dict | None = None,
    date_start: str = "",
    date_end: str = "",
    transition_note: str = "",
) -> dict:
    match_tokens = ["kakap"] if room_key == "kakap" else ["enggang gading"]

    # Map detail permintaan-barang (if available) by nomor_request
    detail_by_doc: dict[str, dict] = {}
    for d in logistik_raw.get("kakap_permintaan_details", []) + logistik_raw.get("enggang_permintaan_details", []):
        doc = str(d.get("no_dokumen", "")).strip()
        if doc:
            detail_by_doc[doc] = d

    logistik_items = []
    docs_map: dict[str, dict] = {}

    for row in logistik_raw.get("laporan_rows", []):
        ruangan = str(row.get("nama_ruangan", "")).strip()
        if not any(tok in ruangan.lower() for tok in match_tokens):
            continue
        tgl_log = str(row.get("tanggal_logistik", "")).strip()
        if not in_date_range(tgl_log, date_start, date_end):
            continue

        doc_no = str(row.get("nomor_request", "")).strip()
        kode = str(row.get("kode_barang", "")).strip()
        detail = detail_by_doc.get(doc_no, {})
        bidang = str(detail.get("bidang_permintaan", "")).strip()
        kategori, kategori_ket = classify_kode_barang(kode, bidang)

        qty_req = parse_num(row.get("jumlah_request"))
        qty_out = parse_num(row.get("jumlah_keluar"))
        status = str(row.get("status", "")).strip() or "Tidak Diketahui"

        item_obj = {
            "nomor_request": doc_no,
            "tanggal": str(row.get("tanggal_logistik", "")).strip(),
            "ruangan": ruangan,
            "kode_barang": kode,
            "nama_barang": str(row.get("nama_barang", "")).strip(),
            "kategori": kategori,
            "kategori_keterangan": kategori_ket,
            "bidang_permintaan": bidang or ("Informasi & Rekam Medik" if kategori in ("Cetakan & RM", "ATIK / Komputer") else "Umum"),
            "satuan": str(row.get("satuan_barang", "")).strip(),
            "jumlah_request": qty_req,
            "jumlah_keluar": qty_out,
            "status": status,
            "pembuat": str(detail.get("pembuat", "")).strip(),
            "catatan": str(detail.get("catatan", "")).strip(),
        }
        logistik_items.append(item_obj)

        if doc_no not in docs_map:
            docs_map[doc_no] = {
                "nomor_request": doc_no,
                "tanggal": item_obj["tanggal"],
                "ruangan": ruangan,
                "bidang_permintaan": item_obj["bidang_permintaan"],
                "pembuat": item_obj["pembuat"],
                "catatan": item_obj["catatan"],
                "status_list": set(),
                "kategori_list": set(),
                "total_item": 0,
                "total_qty_request": 0.0,
                "total_qty_keluar": 0.0,
                "items": [],
            }
        d_entry = docs_map[doc_no]
        d_entry["status_list"].add(status)
        d_entry["kategori_list"].add(kategori)
        d_entry["total_item"] += 1
        d_entry["total_qty_request"] += qty_req
        d_entry["total_qty_keluar"] += qty_out
        d_entry["items"].append(item_obj)

    # Sort items & docs newest first
    logistik_items.sort(key=lambda x: (x["tanggal"], x["nomor_request"]), reverse=True)

    logistik_dokumen = []
    for d in docs_map.values():
        statuses = sorted(d["status_list"])
        if "Menunggu Realisasi" in statuses and len(statuses) == 1:
            doc_status = "Menunggu Realisasi"
        elif "Menunggu Realisasi" in statuses:
            doc_status = "Sebagian Realisasi"
        else:
            doc_status = statuses[0] if statuses else "Tidak Diketahui"
        logistik_dokumen.append({
            "nomor_request": d["nomor_request"],
            "tanggal": d["tanggal"],
            "ruangan": d["ruangan"],
            "bidang_permintaan": d["bidang_permintaan"],
            "pembuat": d["pembuat"],
            "catatan": d["catatan"],
            "status": doc_status,
            "kategori": ", ".join(sorted(d["kategori_list"])),
            "total_item": d["total_item"],
            "total_qty_request": d["total_qty_request"],
            "total_qty_keluar": d["total_qty_keluar"],
            "items": d["items"],
        })
    logistik_dokumen.sort(key=lambda x: (x["tanggal"], x["nomor_request"]), reverse=True)

    # Farmasi (from SIMRS /rawatinap/pesanbarang)
    farmasi_dokumen = []
    farmasi_available = False
    farmasi_note = ""
    if farmasi_raw:
        farmasi_available = True
        details_by_no = farmasi_raw.get("details_by_no_pesan", {})
        for row in farmasi_raw.get("amprah_list", []):
            no_pesan = str(row.get("NoPesan", "")).strip()
            det = details_by_no.get(no_pesan, {})
            items = det.get("items", []) if isinstance(det, dict) and "items" in det else []
            # Convert DD-MM-YYYY HH:MM:SS to YYYY-MM-DD for sorting
            tgl_raw = str(row.get("TglPesan", "")).strip()
            tgl_iso = tgl_raw
            m = re.match(r"(\d{2})-(\d{2})-(\d{4})\s*(.*)", tgl_raw)
            if m:
                tgl_iso = f"{m.group(3)}-{m.group(2)}-{m.group(1)}" + (f" {m.group(4)}" if m.group(4) else "")
            if not in_date_range(tgl_iso[:10], date_start, date_end):
                continue
            farmasi_dokumen.append({
                "no_pesan": no_pesan,
                "tanggal": tgl_iso[:10],
                "tanggal_waktu": tgl_iso,
                "ruangan_pemesan": str(row.get("RuanganPemesan", "")).strip(),
                "ruangan_tujuan": str(row.get("RuanganTujuan", "")).strip(),
                "no_kirim": str(row.get("NoKirim", "")).strip(),
                "no_konfirmasi": str(row.get("NoKonfirmasi", "")).strip(),
                "status": str(row.get("Status", "")).strip(),
                "total_item": len(items),
                "total_qty_pesan": sum(parse_num(it.get("jumlah_pesan")) for it in items),
                "total_qty_konfirmasi": sum(parse_num(it.get("jumlah_konfirmasi")) for it in items),
                "items": items,
                "error": det.get("error", "") if isinstance(det, dict) else "",
            })
        farmasi_dokumen.sort(key=lambda x: (x["tanggal_waktu"], x["no_pesan"]), reverse=True)
    elif room_key != "kakap":
        farmasi_note = (
            "Akses SIMRS Rawat Inap (192.168.234.100/rawatinap/pesanbarang) pada sesi saat ini "
            "terbatas pada hak akses Ruang Kakap. Untuk menampilkan amprah Farmasi Enggang Gading 2, "
            "jalankan sinkronisasi menggunakan akun SIMRS unit Enggang Gading."
        )

    # Summary stats
    kat_counts = Counter(it["kategori"] for it in logistik_items)
    status_counts = Counter(it["status"] for it in logistik_items)
    top_barang_counter = defaultdict(lambda: {"kode_barang": "", "nama_barang": "", "satuan": "", "kategori": "", "frekuensi": 0, "total_request": 0.0, "total_keluar": 0.0})
    for it in logistik_items:
        key = (it["nama_barang"], it["satuan"])
        tb = top_barang_counter[key]
        tb["kode_barang"] = it["kode_barang"]
        tb["nama_barang"] = it["nama_barang"]
        tb["satuan"] = it["satuan"]
        tb["kategori"] = it["kategori"]
        tb["frekuensi"] += 1
        tb["total_request"] += it["jumlah_request"]
        tb["total_keluar"] += it["jumlah_keluar"]

    top_logistik = sorted(top_barang_counter.values(), key=lambda x: (x["frekuensi"], x["total_request"]), reverse=True)[:15]

    dates_all = [it["tanggal"] for it in logistik_items if it["tanggal"]]
    farmasi_status_counts = Counter(d["status"] for d in farmasi_dokumen)

    return {
        "meta": {
            "generated_at": now_wib_iso(),
            "room_key": room_key,
            "room_label": room_label,
            "period_start": min(dates_all) if dates_all else "",
            "period_end": max(dates_all) if dates_all else "",
            "date_filter_start": date_start,
            "date_filter_end": date_end,
            "transition_note": transition_note,
            "sources": {
                "logistik_atik": "http://192.168.234.14/logistik/permintaan-barang",
                "farmasi": "http://192.168.234.100/rawatinap/pesanbarang",
            },
        },
        "summary": {
            "logistik": {
                "total_dokumen": len(logistik_dokumen),
                "total_item_baris": len(logistik_items),
                "total_qty_request": sum(it["jumlah_request"] for it in logistik_items),
                "total_qty_keluar": sum(it["jumlah_keluar"] for it in logistik_items),
                "barang_keluar_baris": status_counts.get("Barang Keluar", 0),
                "menunggu_realisasi_baris": status_counts.get("Menunggu Realisasi", 0),
                "by_kategori": dict(kat_counts),
            },
            "farmasi": {
                "available": farmasi_available,
                "note": farmasi_note,
                "total_dokumen": len(farmasi_dokumen),
                "sudah_dikirim": farmasi_status_counts.get("Sudah Dikirim", 0),
                "belum_dikirim": farmasi_status_counts.get("Belum Dikirim", 0),
                "dibatalkan": farmasi_status_counts.get("Dibatalkan", 0),
                "total_item_baris": sum(d["total_item"] for d in farmasi_dokumen),
            },
        },
        "logistik_dokumen": logistik_dokumen,
        "logistik_items": logistik_items,
        "top_logistik_barang": top_logistik,
        "farmasi_dokumen": farmasi_dokumen,
    }


def main():
    parser = argparse.ArgumentParser(description="Build amprah_data.json for dashboard")
    parser.add_argument("--room", choices=["kakap", "enggang_gading"], required=True)
    parser.add_argument("--logistik-export", required=True, help="Path to extracted logistik JSON")
    parser.add_argument("--farmasi-export", default="", help="Path to extracted farmasi JSON")
    parser.add_argument("--date-start", default="", help="Inclusive start date YYYY-MM-DD")
    parser.add_argument("--date-end", default="", help="Inclusive end date YYYY-MM-DD")
    parser.add_argument("--out", required=True, help="Output amprah_data.json path")
    args = parser.parse_args()

    logistik_raw = load_json_with_prefix(args.logistik_export)
    farmasi_raw = load_json_with_prefix(args.farmasi_export) if args.farmasi_export else None

    if args.room == "kakap":
        room_label = "Ruang Kakap (IV.023)"
        date_start = args.date_start or "2026-11-03"
        date_end = args.date_end
        transition_note = "Periode transisi Ruang Kakap: mulai 3 November 2026"
    else:
        room_label = "Ruang Enggang Gading 2"
        date_start = args.date_start
        date_end = args.date_end or "2026-11-02"
        transition_note = "Periode transisi Ruang Enggang Gading 2: hingga 2 November 2026"

    payload = build_amprah_payload(
        args.room,
        room_label,
        logistik_raw,
        farmasi_raw,
        date_start=date_start,
        date_end=date_end,
        transition_note=transition_note,
    )

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    print(
        f"[OK] {args.out}: logistik={payload['summary']['logistik']['total_item_baris']} baris "
        f"({payload['summary']['logistik']['total_dokumen']} dok), "
        f"farmasi={payload['summary']['farmasi']['total_dokumen']} dok"
    )


if __name__ == "__main__":
    main()

