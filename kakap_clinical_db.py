#!/usr/bin/env python3
"""
Database Relasional Klinis Ruang Kakap (SQLite) + Mesin Rekomendasi 3S & EWS
Mengimplementasikan ERD Inti:
- 8 Tabel Master (SDKI, SLKI, SIKI, & Mapping)
- 7 Tabel Transaksi Klinis (Asesmen, Askep Header/SLKI/SIKI/Implementasi, CPPT, Handover)
"""

import json
import os
import re
import sqlite3
from datetime import datetime, timezone, timedelta

WIB = timezone(timedelta(hours=7))

# Katalog Gejala Pemeriksaan Fisik per Sistem Tubuh (untuk checklist cepat perawat)
PHYSICAL_CHECKLIST_CATALOG = [
    {"id": "G01", "system": "Respirasi", "tipe_data": "DS", "kategori_tanda": "Mayor", "deskripsi": "Sesak napas / dispnea"},
    {"id": "G02", "system": "Respirasi", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Batuk tidak efektif / tidak mampu batuk"},
    {"id": "G03", "system": "Respirasi", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Sputum berlebih / obstruksi jalan napas"},
    {"id": "G04", "system": "Respirasi", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Mengi, wheezing, atau ronkhi kering/basah"},
    {"id": "G05", "system": "Respirasi", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Penggunaan otot bantu napas / pola napas abnormal"},
    {"id": "G06", "system": "Sirkulasi", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Tekanan darah meningkat / menurun signifikan"},
    {"id": "G07", "system": "Sirkulasi", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Nadi teraba lemah / takikardia / bradikardia"},
    {"id": "G08", "system": "Sirkulasi", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Edema perifer / JVP meningkat"},
    {"id": "G09", "system": "Sirkulasi", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Pengisian kapiler (CRT) > 3 detik / akral dingin"},
    {"id": "G10", "system": "Neurologi", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Penurunan kesadaran (GCS menurun / gelisah)"},
    {"id": "G11", "system": "Neurologi", "tipe_data": "DS", "kategori_tanda": "Mayor", "deskripsi": "Pusing / sakit kepala / gangguan keseimbangan"},
    {"id": "G12", "system": "Nyeri & Kenyamanan", "tipe_data": "DS", "kategori_tanda": "Mayor", "deskripsi": "Mengeluh nyeri (akut/kronis)"},
    {"id": "G13", "system": "Nyeri & Kenyamanan", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Tampak meringis / bersikap protektif / gelisah"},
    {"id": "G14", "system": "Pencernaan & Cairan", "tipe_data": "DS", "kategori_tanda": "Mayor", "deskripsi": "Mual / muntah / nafsu makan menurun"},
    {"id": "G15", "system": "Pencernaan & Cairan", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Turgor kulit menurun / membran mukosa kering"},
    {"id": "G16", "system": "Pencernaan & Cairan", "tipe_data": "DO", "kategori_tanda": "Minor", "deskripsi": "Diare / bising usus hiperaktif"},
    {"id": "G17", "system": "Metabolik & Infeksi", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Suhu tubuh > 37.5°C (hipertermia / demam)"},
    {"id": "G18", "system": "Metabolik & Infeksi", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Kadar glukosa darah tidak stabil (hipo/hiperglikemia)"},
    {"id": "G19", "system": "Kulit & Mobilitas", "tipe_data": "DO", "kategori_tanda": "Mayor", "deskripsi": "Kerusakan jaringan / lapisan kulit (luka / dekubitus)"},
    {"id": "G20", "system": "Kulit & Mobilitas", "tipe_data": "DS", "kategori_tanda": "Mayor", "deskripsi": "Mengeluh sulit menggerakkan ekstremitas / kelemahan fisik"},
]

# Aturan pemetaan kata kunci nama/definisi SDKI ke gejala checklist standar
SDKI_GEJALA_KEYWORD_RULES = [
    (r"jalan napas|sputum|batuk", ["G01", "G02", "G03", "G04"]),
    (r"pola napas|pertukaran gas|ventilasi|respirasi", ["G01", "G04", "G05"]),
    (r"curah jantung|perfusi|sirkulasi|syok|cairan berlebih|hipervolemia", ["G06", "G07", "G08", "G09"]),
    (r"hipovolemia|dehidrasi|cairan kurang", ["G06", "G07", "G15"]),
    (r"nyeri", ["G12", "G13", "G07"]),
    (r"hipertermia|demam|termoregulasi", ["G17", "G07"]),
    (r"infeksi", ["G17", "G19"]),
    (r"nausea|mual|nutrisi|defisit nutrisi", ["G14", "G15"]),
    (r"diare|eliminasi", ["G16", "G15"]),
    (r"glukosa|diabetes", ["G18", "G11"]),
    (r"integritas kulit|luka|jaringan", ["G19"]),
    (r"mobilitas|intoleransi aktivitas|keletihan", ["G20", "G01"]),
    (r"intrakranial|kesadaran|konfusi|neurologi", ["G10", "G11"]),
]


def now_wib_iso() -> str:
    return datetime.now(WIB).strftime("%Y-%m-%d %H:%M:%S")


def get_conn(db_path: str) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        -- A. TABEL MASTER (REFERENSI SDKI, SLKI, SIKI)
        CREATE TABLE IF NOT EXISTS master_sdki (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            kode_sdki TEXT UNIQUE NOT NULL,
            nama_diagnosis TEXT NOT NULL,
            kategori TEXT NOT NULL,
            subkategori TEXT NOT NULL,
            definisi TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS master_sdki_gejala (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sdki_id INTEGER NOT NULL REFERENCES master_sdki(id) ON DELETE CASCADE,
            gejala_kode TEXT NOT NULL,
            tipe_data TEXT NOT NULL CHECK(tipe_data IN ('DS', 'DO')),
            kategori_tanda TEXT NOT NULL CHECK(kategori_tanda IN ('Mayor', 'Minor')),
            deskripsi_gejala TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS master_sdki_etiologi (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sdki_id INTEGER NOT NULL REFERENCES master_sdki(id) ON DELETE CASCADE,
            jenis_penyebab TEXT NOT NULL CHECK(jenis_penyebab IN ('Fisiologis', 'Situasional', 'Psikologis', 'Faktor Risiko')),
            deskripsi TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS master_slki (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            kode_slki TEXT UNIQUE NOT NULL,
            nama_luaran TEXT NOT NULL,
            ekspektasi TEXT NOT NULL CHECK(ekspektasi IN ('Meningkat', 'Menurun', 'Membaik'))
        );

        CREATE TABLE IF NOT EXISTS master_slki_kriteria (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            slki_id INTEGER NOT NULL REFERENCES master_slki(id) ON DELETE CASCADE,
            nama_kriteria TEXT NOT NULL,
            label_skor_1 TEXT NOT NULL,
            label_skor_5 TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS master_siki (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            kode_siki TEXT UNIQUE NOT NULL,
            nama_intervensi TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS master_siki_tindakan (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            siki_id INTEGER NOT NULL REFERENCES master_siki(id) ON DELETE CASCADE,
            kelompok TEXT NOT NULL CHECK(kelompok IN ('Observasi', 'Terapeutik', 'Edukasi', 'Kolaborasi')),
            deskripsi_tindakan TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS map_sdki_slki_siki (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sdki_id INTEGER NOT NULL REFERENCES master_sdki(id) ON DELETE CASCADE,
            slki_id INTEGER NOT NULL REFERENCES master_slki(id) ON DELETE CASCADE,
            siki_id INTEGER NOT NULL REFERENCES master_siki(id) ON DELETE CASCADE,
            status_tautan TEXT NOT NULL CHECK(status_tautan IN ('Utama', 'Pendukung'))
        );

        -- B. TABEL TRANSAKSI KLINIS
        CREATE TABLE IF NOT EXISTS trx_asesmen_keperawatan (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            no_rawat TEXT NOT NULL,
            waktu_asesmen TEXT NOT NULL,
            perawat_id TEXT NOT NULL,
            keluhan_utama TEXT DEFAULT '',
            td_sistolik INTEGER,
            td_diastolik INTEGER,
            nadi INTEGER,
            suhu REAL,
            rr INTEGER,
            spo2 INTEGER,
            skor_nyeri INTEGER DEFAULT 0,
            skor_risiko_jatuh INTEGER DEFAULT 0,
            skor_ews INTEGER DEFAULT 0,
            ews_risk_level TEXT DEFAULT 'Rendah',
            alergi TEXT DEFAULT 'Tidak ada',
            status_puasa TEXT DEFAULT 'Tidak Puasa',
            data_fokus_json TEXT NOT NULL DEFAULT '[]'
        );

        CREATE TABLE IF NOT EXISTS trx_askep_header (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            no_rawat TEXT NOT NULL,
            sdki_id INTEGER NOT NULL REFERENCES master_sdki(id),
            etiologi_terpilih TEXT DEFAULT '',
            slki_id INTEGER NOT NULL REFERENCES master_slki(id),
            target_waktu_jam INTEGER DEFAULT 24,
            status TEXT NOT NULL DEFAULT 'Aktif' CHECK(status IN ('Aktif', 'Teratasi')),
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS trx_askep_slki_detail (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            askep_header_id INTEGER NOT NULL REFERENCES trx_askep_header(id) ON DELETE CASCADE,
            kriteria_id INTEGER NOT NULL REFERENCES master_slki_kriteria(id),
            skor_awal INTEGER NOT NULL CHECK(skor_awal BETWEEN 1 AND 5),
            skor_target INTEGER NOT NULL CHECK(skor_target BETWEEN 1 AND 5),
            skor_evaluasi_terakhir INTEGER
        );

        CREATE TABLE IF NOT EXISTS trx_askep_siki_rencana (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            askep_header_id INTEGER NOT NULL REFERENCES trx_askep_header(id) ON DELETE CASCADE,
            tindakan_id INTEGER NOT NULL REFERENCES master_siki_tindakan(id),
            is_aktif INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS trx_askep_implementasi (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            rencana_siki_id INTEGER NOT NULL REFERENCES trx_askep_siki_rencana(id) ON DELETE CASCADE,
            waktu_pelaksanaan TEXT NOT NULL,
            respon_pasien TEXT NOT NULL,
            perawat_id TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS trx_cppt (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            no_rawat TEXT NOT NULL,
            waktu_catat TEXT NOT NULL,
            profesi TEXT NOT NULL CHECK(profesi IN ('Perawat', 'Dokter', 'Apoteker', 'Gizi')),
            user_id TEXT NOT NULL,
            subjektif TEXT DEFAULT '',
            objektif TEXT DEFAULT '',
            asesmen TEXT DEFAULT '',
            plan TEXT DEFAULT '',
            instruksi_ppa TEXT DEFAULT '',
            verified_by_dpjp_id TEXT,
            verified_at TEXT
        );

        CREATE TABLE IF NOT EXISTS trx_handover (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            no_rawat TEXT NOT NULL,
            tanggal TEXT NOT NULL,
            shift_asal TEXT NOT NULL CHECK(shift_asal IN ('Pagi', 'Sore', 'Malam')),
            shift_tujuan TEXT NOT NULL CHECK(shift_tujuan IN ('Pagi', 'Sore', 'Malam')),
            sbar_situation TEXT NOT NULL,
            sbar_background TEXT NOT NULL,
            sbar_assessment TEXT NOT NULL,
            sbar_recommendation TEXT NOT NULL,
            pengirim_id TEXT,
            waktu_kirim TEXT,
            penerima_id TEXT,
            waktu_terima TEXT,
            status TEXT NOT NULL DEFAULT 'Draft' CHECK(status IN ('Draft', 'Terkirim', 'Diterima'))
        );

        -- C. TABEL AKUN PORTAL PERAWAT (HASH PASSWORD TERPUSAT)
        CREATE TABLE IF NOT EXISTS portal_accounts (
            user_id TEXT PRIMARY KEY,
            password_hash TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            updated_by TEXT NOT NULL DEFAULT ''
        );
        """
    )
    conn.commit()


def _infer_ekspektasi(title: str) -> str:
    low = title.lower()
    if "menurun" in low:
        return "Menurun"
    if "membaik" in low:
        return "Membaik"
    return "Meningkat"


def _infer_etiologi_type(category: str, desc: str) -> str:
    low = desc.lower()
    if "risiko" in low or category.lower() == "risiko":
        return "Faktor Risiko"
    if any(w in low for w in ("cemas", "takut", "stres", "psikologis", "koping")):
        return "Psikologis"
    if any(w in low for w in ("lingkungan", "kurang terpapar", "prosedur", "trauma", "benda asing")):
        return "Situasional"
    return "Fisiologis"


def _split_siki_tindakan(action_detail: str):
    parts = [p.strip() for p in re.split(r"[,;]+", action_detail or "") if p.strip()]
    if not parts:
        return [("Observasi", "Monitor kondisi klinis pasien"), ("Terapeutik", "Berikan tindakan keperawatan sesuai standar")]
    out = []
    for idx, p in enumerate(parts):
        low = p.lower()
        if any(w in low for w in ("monitor", "observasi", "identifikasi", "periksa", "auskultasi", "ukur", "kaji")):
            grp = "Observasi"
        elif any(w in low for w in ("edukasi", "jelaskan", "anjurkan", "ajarkan", "informasikan")):
            grp = "Edukasi"
        elif any(w in low for w in ("kolaborasi", "pemberian obat", "konsultasi", "rujuk", "dpjp")):
            grp = "Kolaborasi"
        else:
            grp = "Terapeutik" if idx % 2 == 1 else "Observasi"
        out.append((grp, p[0].upper() + p[1:] if p else p))
    return out


def seed_master_from_js(conn: sqlite3.Connection, sdki_js_path: str) -> None:
    count = conn.execute("SELECT COUNT(*) FROM master_sdki").fetchone()[0]
    if count > 0 or not os.path.exists(sdki_js_path):
        return

    raw = open(sdki_js_path, "r", encoding="utf-8").read()
    m = re.search(r"const\s+SDKI_CATALOG\s*=\s*(\[[\s\S]*?\n\s*\]);", raw)
    if not m:
        return
    catalog = json.loads(m.group(1))
    checklist_by_id = {g["id"]: g for g in PHYSICAL_CHECKLIST_CATALOG}

    for entry in catalog:
        cur = conn.execute(
            """
            INSERT OR IGNORE INTO master_sdki (kode_sdki, nama_diagnosis, kategori, subkategori, definisi)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                entry.get("code", ""),
                entry.get("name", ""),
                entry.get("category", "Fisiologis"),
                entry.get("subcategory", "Umum"),
                entry.get("definition", ""),
            ),
        )
        sdki_row = conn.execute("SELECT id FROM master_sdki WHERE kode_sdki = ?", (entry.get("code", ""),)).fetchone()
        sdki_id = sdki_row["id"]

        # Seed Etiologi
        for et in entry.get("commonEtiologies", []):
            conn.execute(
                "INSERT INTO master_sdki_etiologi (sdki_id, jenis_penyebab, deskripsi) VALUES (?, ?, ?)",
                (sdki_id, _infer_etiologi_type(entry.get("category", ""), et), et),
            )

        # Seed Gejala terstruktur untuk Rule-Based Matching
        text_blob = f"{entry.get('name', '')} {entry.get('definition', '')} {entry.get('subcategory', '')}".lower()
        matched_gids = []
        for pattern, gids in SDKI_GEJALA_KEYWORD_RULES:
            if re.search(pattern, text_blob):
                for gid in gids:
                    if gid not in matched_gids:
                        matched_gids.append(gid)
        if not matched_gids:
            matched_gids = ["G06", "G12"] if "nyeri" in text_blob else ["G01", "G06"]

        for gid in matched_gids[:4]:
            ginfo = checklist_by_id.get(gid)
            if ginfo:
                conn.execute(
                    """
                    INSERT INTO master_sdki_gejala (sdki_id, gejala_kode, tipe_data, kategori_tanda, deskripsi_gejala)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (sdki_id, gid, ginfo["tipe_data"], ginfo["kategori_tanda"], ginfo["deskripsi"]),
                )

        # Seed SLKI (Utama + Alternatif)
        slki_list = []
        if entry.get("recommendedSlki"):
            slki_list.append(("Utama", entry["recommendedSlki"]))
        for alt in entry.get("alternativeSlki", []):
            slki_list.append(("Pendukung", alt))

        slki_ids = []
        for status_tautan, slki in slki_list:
            kode_slki = slki.get("code", "")
            conn.execute(
                "INSERT OR IGNORE INTO master_slki (kode_slki, nama_luaran, ekspektasi) VALUES (?, ?, ?)",
                (kode_slki, slki.get("title", ""), _infer_ekspektasi(slki.get("title", ""))),
            )
            slki_row = conn.execute("SELECT id FROM master_slki WHERE kode_slki = ?", (kode_slki,)).fetchone()
            slki_id = slki_row["id"]
            slki_ids.append((status_tautan, slki_id))

            if conn.execute("SELECT COUNT(*) FROM master_slki_kriteria WHERE slki_id = ?", (slki_id,)).fetchone()[0] == 0:
                krit_parts = [k.strip() for k in re.split(r"[,;]+", slki.get("targetDetail", "")) if k.strip()]
                if not krit_parts:
                    krit_parts = ["Kondisi klinis tercapai sesuai target"]
                for kname in krit_parts[:4]:
                    eks = _infer_ekspektasi(kname)
                    l1, l5 = ("Meningkat / Buruk", "Menurun / Membaik") if eks == "Menurun" else ("Menurun / Buruk", "Meningkat / Baik")
                    conn.execute(
                        "INSERT INTO master_slki_kriteria (slki_id, nama_kriteria, label_skor_1, label_skor_5) VALUES (?, ?, ?, ?)",
                        (slki_id, kname[0].upper() + kname[1:], l1, l5),
                    )

        # Seed SIKI (Utama + Alternatif)
        siki_list = []
        if entry.get("recommendedSiki"):
            siki_list.append(("Utama", entry["recommendedSiki"]))
        for alt in entry.get("alternativeSiki", []):
            siki_list.append(("Pendukung", alt))

        siki_ids = []
        for status_tautan, siki in siki_list:
            kode_siki = siki.get("code", "")
            conn.execute(
                "INSERT OR IGNORE INTO master_siki (kode_siki, nama_intervensi) VALUES (?, ?)",
                (kode_siki, siki.get("title", "")),
            )
            siki_row = conn.execute("SELECT id FROM master_siki WHERE kode_siki = ?", (kode_siki,)).fetchone()
            siki_id = siki_row["id"]
            siki_ids.append((status_tautan, siki_id))

            if conn.execute("SELECT COUNT(*) FROM master_siki_tindakan WHERE siki_id = ?", (siki_id,)).fetchone()[0] == 0:
                for grp, desc in _split_siki_tindakan(siki.get("actionDetail", "")):
                    conn.execute(
                        "INSERT INTO master_siki_tindakan (siki_id, kelompok, deskripsi_tindakan) VALUES (?, ?, ?)",
                        (siki_id, grp, desc),
                    )

        # Seed map_sdki_slki_siki
        if slki_ids and siki_ids:
            conn.execute(
                "INSERT INTO map_sdki_slki_siki (sdki_id, slki_id, siki_id, status_tautan) VALUES (?, ?, ?, 'Utama')",
                (sdki_id, slki_ids[0][1], siki_ids[0][1]),
            )
            for st_siki, sid in siki_ids[1:]:
                conn.execute(
                    "INSERT INTO map_sdki_slki_siki (sdki_id, slki_id, siki_id, status_tautan) VALUES (?, ?, ?, 'Pendukung')",
                    (sdki_id, slki_ids[0][1], sid),
                )

    conn.commit()


def calculate_ews(td_sistolik, nadi, rr, suhu, spo2) -> dict:
    """Kalkulasi otomatis Early Warning Score (NEWS2) dari tanda vital."""
    breakdown = {}
    has_red_param = False

    def add_pt(name, pts):
        nonlocal has_red_param
        breakdown[name] = pts
        if pts >= 3:
            has_red_param = True

    # RR
    if rr is not None:
        if rr <= 8 or rr >= 25:
            add_pt("rr", 3)
        elif 21 <= rr <= 24:
            add_pt("rr", 2)
        elif 9 <= rr <= 11:
            add_pt("rr", 1)
        else:
            add_pt("rr", 0)

    # SpO2
    if spo2 is not None:
        if spo2 <= 91:
            add_pt("spo2", 3)
        elif 92 <= spo2 <= 93:
            add_pt("spo2", 2)
        elif 94 <= spo2 <= 95:
            add_pt("spo2", 1)
        else:
            add_pt("spo2", 0)

    # TD Sistolik
    if td_sistolik is not None:
        if td_sistolik <= 90 or td_sistolik >= 220:
            add_pt("td_sistolik", 3)
        elif 91 <= td_sistolik <= 100:
            add_pt("td_sistolik", 2)
        elif 101 <= td_sistolik <= 110:
            add_pt("td_sistolik", 1)
        else:
            add_pt("td_sistolik", 0)

    # Nadi
    if nadi is not None:
        if nadi <= 40 or nadi >= 131:
            add_pt("nadi", 3)
        elif 111 <= nadi <= 130:
            add_pt("nadi", 2)
        elif (41 <= nadi <= 50) or (91 <= nadi <= 110):
            add_pt("nadi", 1)
        else:
            add_pt("nadi", 0)

    # Suhu
    if suhu is not None:
        if suhu <= 35.0:
            add_pt("suhu", 3)
        elif suhu >= 39.1:
            add_pt("suhu", 2)
        elif (35.1 <= suhu <= 36.0) or (38.1 <= suhu <= 39.0):
            add_pt("suhu", 1)
        else:
            add_pt("suhu", 0)

    total = sum(breakdown.values())
    if total >= 7:
        risk_level = "Tinggi"
        alert = f"RISIKO TINGGI (EWS {total}): Segera lapor DPJP/dokter jaga dan pantau kontinyu tiap 15-30 menit."
    elif total >= 5 or has_red_param:
        risk_level = "Sedang"
        alert = f"RISIKO SEDANG (EWS {total}): Tingkatkan frekuensi observasi tiap 1 jam & evaluasi klinis."
    else:
        risk_level = "Rendah"
        alert = f"RISIKO RENDAH (EWS {total}): Lanjutkan observasi rutin per shift."

    return {
        "total_score": total,
        "risk_level": risk_level,
        "alert_message": alert,
        "breakdown": breakdown,
    }


def match_sdki_recommendations(conn: sqlite3.Connection, gejala_ids: list, keluhan_utama: str = "") -> list:
    """
    Mesin Rekomendasi Diagnosis (Rule-Based Matching):
    Jika kecocokan tanda Mayor >= 80% untuk suatu sdki_id, tandai sebagai 'Rekomendasi Kuat'.
    """
    gejala_set = {str(g).strip().upper() for g in (gejala_ids or []) if g}
    keluhan_low = (keluhan_utama or "").lower()

    sdki_rows = conn.execute("SELECT * FROM master_sdki ORDER BY kode_sdki").fetchall()
    gejala_rows = conn.execute("SELECT * FROM master_sdki_gejala").fetchall()

    by_sdki = {}
    for g in gejala_rows:
        by_sdki.setdefault(g["sdki_id"], []).append(g)

    results = []
    for s in sdki_rows:
        g_list = by_sdki.get(s["id"], [])
        mayor_list = [g for g in g_list if g["kategori_tanda"] == "Mayor"]
        if not mayor_list:
            mayor_list = g_list

        matched_mayor = [g for g in mayor_list if g["gejala_kode"] in gejala_set]
        mayor_pct = round((len(matched_mayor) / len(mayor_list)) * 100) if mayor_list else 0

        # Bonus kesesuaian kata kunci keluhan utama (tanpa menggeser aturan >= 80% Mayor)
        keyword_hit = bool(keluhan_low and any(w in s["nama_diagnosis"].lower() for w in keluhan_low.split() if len(w) > 3))
        strong = mayor_pct >= 80

        if mayor_pct > 0 or keyword_hit:
            results.append(
                {
                    "sdki_id": s["id"],
                    "kode_sdki": s["kode_sdki"],
                    "nama_diagnosis": s["nama_diagnosis"],
                    "kategori": s["kategori"],
                    "subkategori": s["subkategori"],
                    "mayor_match_pct": mayor_pct,
                    "matched_count": len(matched_mayor),
                    "total_mayor": len(mayor_list),
                    "rekomendasi_kuat": strong,
                    "badge": "Rekomendasi Kuat" if strong else ("Cocok Sebagian" if mayor_pct >= 50 else "Pertimbangkan"),
                }
            )

    results.sort(key=lambda x: (1 if x["rekomendasi_kuat"] else 0, x["mayor_match_pct"], x["matched_count"]), reverse=True)
    return results[:15]


def generate_cppt_draft(conn: sqlite3.Connection, no_rawat: str) -> dict:
    """GET /api/cppt/draft/{no_rawat}: Auto-Pull TTV terakhir, Implementasi terbaru, & SDKI aktif."""
    asesmen = conn.execute(
        "SELECT * FROM trx_asesmen_keperawatan WHERE no_rawat = ? ORDER BY id DESC LIMIT 1",
        (no_rawat,),
    ).fetchone()

    askep_list = conn.execute(
        """
        SELECT h.*, s.kode_sdki, s.nama_diagnosis, l.kode_slki, l.nama_luaran
        FROM trx_askep_header h
        JOIN master_sdki s ON s.id = h.sdki_id
        JOIN master_slki l ON l.id = h.slki_id
        WHERE h.no_rawat = ? AND h.status = 'Aktif'
        ORDER BY h.id DESC
        """,
        (no_rawat,),
    ).fetchall()

    impl_list = conn.execute(
        """
        SELECT i.*, t.deskripsi_tindakan, t.kelompok
        FROM trx_askep_implementasi i
        JOIN trx_askep_siki_rencana r ON r.id = i.rencana_siki_id
        JOIN trx_askep_header h ON h.id = r.askep_header_id
        JOIN master_siki_tindakan t ON t.id = r.tindakan_id
        WHERE h.no_rawat = ?
        ORDER BY i.id DESC LIMIT 5
        """,
        (no_rawat,),
    ).fetchall()

    subjektif = asesmen["keluhan_utama"] if asesmen and asesmen["keluhan_utama"] else "Pasien dalam pemantauan ruang rawat."
    if asesmen:
        objektif = (
            f"TD {asesmen['td_sistolik'] or '-'}/{asesmen['td_diastolik'] or '-'} mmHg, "
            f"Nadi {asesmen['nadi'] or '-'} x/m, RR {asesmen['rr'] or '-'} x/m, "
            f"Suhu {asesmen['suhu'] or '-'} °C, SpO2 {asesmen['spo2'] or '-'}%, "
            f"Nyeri {asesmen['skor_nyeri']}/10, EWS {asesmen['skor_ews']} ({asesmen['ews_risk_level']})."
        )
    else:
        objektif = "Belum ada asesmen TTV terbaru."

    if askep_list:
        asesmen_txt = "; ".join(f"{a['kode_sdki']} {a['nama_diagnosis']}" for a in askep_list)
    else:
        asesmen_txt = "Belum ada diagnosis keperawatan aktif."

    if impl_list:
        plan_txt = "Tindakan terakhir: " + "; ".join(f"{im['deskripsi_tindakan']} (Respon: {im['respon_pasien']})" for im in impl_list)
    else:
        plan_txt = "Lanjutkan observasi tanda vital dan implementasi rencana 3S."

    return {
        "no_rawat": no_rawat,
        "subjektif": subjektif,
        "objektif": objektif,
        "asesmen": asesmen_txt,
        "plan": plan_txt,
        "ews_score": asesmen["skor_ews"] if asesmen else 0,
        "ews_risk_level": asesmen["ews_risk_level"] if asesmen else "Rendah",
    }


def generate_handover_sbar(conn: sqlite3.Connection, no_rawat: str, patient_meta: dict = None) -> dict:
    """GET /api/handover/generate/{no_rawat}: Kompilasi otomatis 80% SBAR + peringatan EWS risiko tinggi."""
    draft = generate_cppt_draft(conn, no_rawat)
    asesmen = conn.execute(
        "SELECT * FROM trx_asesmen_keperawatan WHERE no_rawat = ? ORDER BY id DESC LIMIT 1",
        (no_rawat,),
    ).fetchone()

    meta = patient_meta or {}
    nama = meta.get("nama", f"Pasien {no_rawat}")
    bed = meta.get("bed", "-")
    dpjp = meta.get("dpjp", "-")

    situation = f"{nama} (Bed {bed}, DPJP: {dpjp}). Keluhan utama: {draft['subjektif']}"
    background = (
        f"Alergi: {asesmen['alergi'] if asesmen else 'Tidak ada'} | "
        f"Puasa: {asesmen['status_puasa'] if asesmen else 'Tidak Puasa'} | "
        f"Risiko Jatuh: {asesmen['skor_risiko_jatuh'] if asesmen else 0}."
    )
    assessment = f"Diagnosis Keperawatan Aktif: {draft['asesmen']}. TTV/EWS: {draft['objektif']}"

    ews_warning = ""
    if asesmen and asesmen["ews_risk_level"] == "Tinggi":
        ews_warning = f"[PERINGATAN EWS RISIKO TINGGI - SKOR {asesmen['skor_ews']}] Wajib evaluasi ketat & koordinasi segera dengan DPJP! "

    recommendation = f"{ews_warning}{draft['plan']} (Tambahkan catatan khusus shift di sini...)"

    return {
        "no_rawat": no_rawat,
        "sbar_situation": situation,
        "sbar_background": background,
        "sbar_assessment": assessment,
        "sbar_recommendation": recommendation,
        "ews_risk_level": draft["ews_risk_level"],
        "ews_score": draft["ews_score"],
    }



def _map_simrs_profesi(jenis_pegawai: str) -> str:
    low = (jenis_pegawai or "").lower()
    if "perawat" in low or "bidan" in low:
        return "Perawat"
    if "apoteker" in low or "farmasi" in low:
        return "Apoteker"
    if "gizi" in low or "nutrisi" in low:
        return "Gizi"
    return "Dokter"


def _extract_ttv_from_objek(objek: str) -> dict:
    txt = objek or ""
    out = {"td_sistolik": None, "td_diastolik": None, "nadi": None, "rr": None, "suhu": None, "spo2": None}

    m_td = re.search(r"(?:TD|Tekanan\s*Darah|BP)\s*[:=]?\s*(\d{2,3})\s*/\s*(\d{2,3})", txt, re.I)
    if m_td:
        out["td_sistolik"] = int(m_td.group(1))
        out["td_diastolik"] = int(m_td.group(2))

    m_nadi = re.search(r"(?:Nadi|HR|N)\s*[:=]?\s*(\d{2,3})", txt, re.I)
    if m_nadi:
        out["nadi"] = int(m_nadi.group(1))

    m_rr = re.search(r"(?:RR|Pernapasan|Napas|Resp)\s*[:=]?\s*(\d{1,2})", txt, re.I)
    if m_rr:
        out["rr"] = int(m_rr.group(1))

    m_suhu = re.search(r"(?:Suhu|Temp|T)\s*[:=]?\s*(\d{2}(?:[.,]\d)?)", txt, re.I)
    if m_suhu:
        out["suhu"] = float(m_suhu.group(1).replace(",", "."))

    m_spo2 = re.search(r"(?:SpO2|Sat|O2)\s*[:=]?\s*(\d{2,3})\s*%?", txt, re.I)
    if m_spo2:
        out["spo2"] = int(m_spo2.group(1))

    return out


def import_simrs_to_erd(conn: sqlite3.Connection, cppt_json_path: str, dashboard_json_path: str, relasional_beds: list = None) -> dict:
    """Impor data CPPT & TTV dari simrs_cppt_instruksi.json ke tabel trx_cppt & trx_asesmen_keperawatan.
    Posisi bed pasien mengutamakan data dari Spreadsheet / Pencatatan Relasional (relasional_beds).
    """
    if not os.path.exists(cppt_json_path):
        return {"ok": False, "error": "simrs_cppt_instruksi.json tidak ditemukan"}

    with open(cppt_json_path, "r", encoding="utf-8") as f:
        simrs_data = json.load(f)

    # Bangun peta mrHash / nameHash / bed -> no_rawat (prioritas: relasional_beds -> dashboard_data.json)
    by_mr_hash, by_name_hash, by_bed, rel_by_bed = {}, {}, {}, {}
    for rb in (relasional_beds or []):
        if rb and not rb.get("isEmpty") and not rb.get("isBroken"):
            bed_no = str(rb.get("bedNumber") or "").strip()
            nr = str(rb.get("mrNo") or bed_no or "").strip()
            if bed_no and nr:
                rel_by_bed[bed_no.lower()] = nr
                by_bed[bed_no.lower()] = nr

    if os.path.exists(dashboard_json_path):
        try:
            with open(dashboard_json_path, "r", encoding="utf-8") as df:
                dd = json.load(df)
            latest = (dd.get("metadata") or {}).get("latestDate")
            beds = (dd.get("today") or {}).get("beds") or ((dd.get("recentDays") or {}).get(latest) or {}).get("beds") or []
            for b in beds:
                if b and not b.get("isEmpty"):
                    bed_no = str(b.get("bedNumber") or "").strip().lower()
                    nr = rel_by_bed.get(bed_no) or str(b.get("mrNumber") or b.get("bedNumber") or b.get("mrHash") or "").strip()
                    if not nr:
                        continue
                    if b.get("mrHash"):
                        by_mr_hash[b["mrHash"]] = nr
                    if b.get("nameHash"):
                        by_name_hash[b["nameHash"]] = nr
                    if bed_no and bed_no not in by_bed:
                        by_bed[bed_no] = nr
        except Exception:
            pass

    imported_cppt = 0
    imported_asesmen = 0

    for pt in simrs_data.get("patients", []):
        bed_label = str(pt.get("bed") or pt.get("simrsBed") or "").strip()
        # Utamakan posisi bed dari Pencatatan Relasional / Spreadsheet bila cocok
        no_rawat = (
            by_bed.get(bed_label.lower())
            or by_mr_hash.get(pt.get("mrHash"))
            or by_name_hash.get(pt.get("nameHash"))
            or (f"BED-{bed_label}" if bed_label else str(pt.get("mrHash") or "")[:12])
        )
        if not no_rawat:
            continue

        cppts = pt.get("cppt") or []
        for c in cppts:
            waktu = str(c.get("tglCPPT") or now_wib_iso()).strip()
            user = str(c.get("pemeriksa") or "PPA SIMRS").strip()
            profesi = _map_simrs_profesi(c.get("jenisPegawai"))
            det = c.get("detail") or {}
            subjek = str(det.get("subjek") or c.get("subjekRingkas") or "").strip()
            objek = str(det.get("objek") or "").strip()
            asesmen = str(det.get("asesmen") or "").strip()
            plan = str(det.get("planning") or "").strip()

            exists = conn.execute(
                "SELECT 1 FROM trx_cppt WHERE no_rawat = ? AND waktu_catat = ? AND user_id = ? LIMIT 1",
                (no_rawat, waktu, user),
            ).fetchone()
            if not exists:
                conn.execute(
                    """
                    INSERT INTO trx_cppt (no_rawat, waktu_catat, profesi, user_id, subjektif, objektif, asesmen, plan, instruksi_ppa)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (no_rawat, waktu, profesi, user, subjek, objek, asesmen, plan, "Sinkron SIMRS"),
                )
                imported_cppt += 1

        # Cari CPPT terbaru yang memiliki data TTV untuk mengisi asesmen awal & EWS
        if cppts:
            best_c = cppts[0]
            best_ttv = _extract_ttv_from_objek((best_c.get("detail") or {}).get("objek") or "")
            for c_cand in cppts:
                cand_ttv = _extract_ttv_from_objek((c_cand.get("detail") or {}).get("objek") or "")
                if any(v is not None for v in cand_ttv.values()):
                    best_c = c_cand
                    best_ttv = cand_ttv
                    break

            det = best_c.get("detail") or {}
            ews = calculate_ews(best_ttv["td_sistolik"], best_ttv["nadi"], best_ttv["rr"], best_ttv["suhu"], best_ttv["spo2"])
            existing_as = conn.execute(
                "SELECT id, td_sistolik, nadi FROM trx_asesmen_keperawatan WHERE no_rawat = ? ORDER BY id DESC LIMIT 1",
                (no_rawat,),
            ).fetchone()
            if not existing_as:
                conn.execute(
                    """
                    INSERT INTO trx_asesmen_keperawatan (
                        no_rawat, waktu_asesmen, perawat_id, keluhan_utama,
                        td_sistolik, td_diastolik, nadi, suhu, rr, spo2,
                        skor_nyeri, skor_risiko_jatuh, skor_ews, ews_risk_level,
                        alergi, status_puasa, data_fokus_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 'Tidak ada', 'Tidak Puasa', '[]')
                    """,
                    (
                        no_rawat,
                        str(best_c.get("tglCPPT") or now_wib_iso()),
                        str(best_c.get("pemeriksa") or "SIMRS"),
                        str(det.get("subjek") or best_c.get("subjekRingkas") or ""),
                        best_ttv["td_sistolik"],
                        best_ttv["td_diastolik"],
                        best_ttv["nadi"],
                        best_ttv["suhu"],
                        best_ttv["rr"],
                        best_ttv["spo2"],
                        ews["total_score"],
                        ews["risk_level"],
                    ),
                )
                imported_asesmen += 1
            elif existing_as["td_sistolik"] is None and existing_as["nadi"] is None and any(v is not None for v in best_ttv.values()):
                conn.execute(
                    """
                    UPDATE trx_asesmen_keperawatan
                    SET td_sistolik = ?, td_diastolik = ?, nadi = ?, suhu = ?, rr = ?, spo2 = ?,
                        skor_ews = ?, ews_risk_level = ?, waktu_asesmen = ?
                    WHERE id = ?
                    """,
                    (
                        best_ttv["td_sistolik"],
                        best_ttv["td_diastolik"],
                        best_ttv["nadi"],
                        best_ttv["suhu"],
                        best_ttv["rr"],
                        best_ttv["spo2"],
                        ews["total_score"],
                        ews["risk_level"],
                        str(best_c.get("tglCPPT") or now_wib_iso()),
                        existing_as["id"],
                    ),
                )
                imported_asesmen += 1

    conn.commit()
    return {
        "ok": True,
        "imported_cppt": imported_cppt,
        "imported_asesmen": imported_asesmen,
        "fetched_at": simrs_data.get("fetchedAtWib") or simrs_data.get("fetchedAt") or now_wib_iso(),
        "total_simrs_patients": len(simrs_data.get("patients", [])),
    }


# ============================================================================
# AKUN PORTAL PERAWAT — PENYIMPANAN HASH PASSWORD TERPUSAT (SERVER & SNAPSHOT)
# ============================================================================

PORTAL_STAFF_IDS = {
    "rusmulyadi",
    "tri_herda",
    "warisya_mifta",
    "restu_utami",
    "dipo_wibisono",
    "khairunnisa",
    "rillis_arumy",
    "a_harkel",
    "bernado",
    "ruqayyah",
    "bella_adhitya",
    "fatimah",
    "fitri_retno",
    "ignasius",
    "lita_sahara",
    "mega_mardhatillah",
    "monika_oktaviani",
    "neni_kurnia",
    "nensi_astarina",
    "nur_rahmah",
    "stepanny_reno",
    "yuni_hardiyanti",
}

# SHA-256('2026') — sama dengan DEFAULT_PASS_HASH di portal_auth.js
PORTAL_DEFAULT_PASS_HASH = "158a323a7ba44870f23d96f1516dd70aa48e9a72db4ebb026b0a89e212a208ab"
PORTAL_DEFAULT_PASS_HASHES = {PORTAL_DEFAULT_PASS_HASH, "fb:40293d93"}
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$", re.IGNORECASE)
_FALLBACK_HASH_RE = re.compile(r"^fb:[0-9a-f]{1,16}$", re.IGNORECASE)


def is_valid_password_hash(value: str) -> bool:
    s = str(value or "").strip()
    return bool(_SHA256_RE.match(s) or _FALLBACK_HASH_RE.match(s))


def get_portal_passwords(conn: sqlite3.Connection) -> dict:
    rows = conn.execute(
        "SELECT user_id, password_hash, updated_at, updated_by FROM portal_accounts ORDER BY user_id ASC"
    ).fetchall()
    out = {}
    for r in rows:
        out[r["user_id"]] = {
            "hash": r["password_hash"],
            "updatedAt": r["updated_at"],
            "updatedBy": r["updated_by"] or r["user_id"],
        }
    return out


def verify_portal_password_hash(conn: sqlite3.Connection, user_id: str, candidate_hash: str) -> bool:
    uid = str(user_id or "").strip()
    cand = str(candidate_hash or "").strip().lower()
    if uid not in PORTAL_STAFF_IDS or not is_valid_password_hash(cand):
        return False
    row = conn.execute(
        "SELECT password_hash FROM portal_accounts WHERE user_id = ?",
        (uid,),
    ).fetchone()
    if row and row["password_hash"]:
        return str(row["password_hash"]).strip().lower() == cand
    return cand in PORTAL_DEFAULT_PASS_HASHES


def set_portal_password(conn: sqlite3.Connection, user_id: str, new_hash: str, updated_by: str = "") -> dict:
    uid = str(user_id or "").strip()
    clean_hash = str(new_hash or "").strip().lower()
    if uid not in PORTAL_STAFF_IDS:
        raise ValueError("Akun petugas tidak dikenal.")
    if not is_valid_password_hash(clean_hash):
        raise ValueError("Format hash password tidak valid.")
    now_str = now_wib_iso()
    actor = str(updated_by or uid).strip()
    conn.execute(
        """
        INSERT INTO portal_accounts (user_id, password_hash, updated_at, updated_by)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
            password_hash = excluded.password_hash,
            updated_at = excluded.updated_at,
            updated_by = excluded.updated_by
        """,
        (uid, clean_hash, now_str, actor),
    )
    conn.commit()
    return {"userId": uid, "hash": clean_hash, "updatedAt": now_str, "updatedBy": actor}


def reset_portal_password(conn: sqlite3.Connection, user_id: str) -> bool:
    uid = str(user_id or "").strip()
    if uid not in PORTAL_STAFF_IDS:
        raise ValueError("Akun petugas tidak dikenal.")
    cur = conn.execute("DELETE FROM portal_accounts WHERE user_id = ?", (uid,))
    conn.commit()
    return cur.rowcount > 0


def seed_portal_passwords_from_json(conn: sqlite3.Connection, json_path: str) -> int:
    """Impor hash password dari portal_passwords.json ke SQLite jika entri lebih baru / belum ada."""
    if not os.path.exists(json_path):
        return 0
    try:
        with open(json_path, "r", encoding="utf-8") as f:
            raw = json.load(f)
    except Exception:
        return 0
    pw_map = raw.get("passwords") if isinstance(raw, dict) else None
    if not isinstance(pw_map, dict):
        return 0

    existing = get_portal_passwords(conn)
    imported = 0
    for uid, entry in pw_map.items():
        if uid not in PORTAL_STAFF_IDS:
            continue
        if isinstance(entry, str):
            h, upd, by = entry.strip().lower(), "", uid
        elif isinstance(entry, dict):
            h = str(entry.get("hash") or "").strip().lower()
            upd = str(entry.get("updatedAt") or "").strip()
            by = str(entry.get("updatedBy") or uid).strip()
        else:
            continue
        if not is_valid_password_hash(h):
            continue
        cur = existing.get(uid)
        if not cur or (upd and upd > str(cur.get("updatedAt") or "")):
            conn.execute(
                """
                INSERT INTO portal_accounts (user_id, password_hash, updated_at, updated_by)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    password_hash = excluded.password_hash,
                    updated_at = excluded.updated_at,
                    updated_by = excluded.updated_by
                """,
                (uid, h, upd or now_wib_iso(), by),
            )
            imported += 1
    if imported:
        conn.commit()
    return imported


def export_portal_passwords_json(conn: sqlite3.Connection, json_path: str) -> dict:
    """Simpan snapshot hash password ke portal_passwords.json secara atomik (tanpa plaintext)."""
    passwords = get_portal_passwords(conn)
    payload = {
        "version": 1,
        "updatedAt": now_wib_iso(),
        "passwords": passwords,
    }
    tmp_path = json_path + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp_path, json_path)
    return payload

