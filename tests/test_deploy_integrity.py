#!/usr/bin/env python3
"""
Guardrail integritas publikasi Dashboard Ruang Kakap.
Memastikan seluruh modul JS, file JSON data SIMRS/Amprah/e-RM, serta 149 diagnosa SDKI
selalu ikut terpublikasi ke _site/ dan tidak hilang saat auto-sync berjalan.
"""

import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TARGET_DIR = sys.argv[1] if len(sys.argv) > 1 else ROOT

REQUIRED_JSON_FILES = [
    "dashboard_data.json",
    "hospital_indicators.json",
    "clinical_pathways.json",
    "amprah_data.json",
    "simrs_erm_status.json",
    "simrs_erm_history.json",
    "simrs_cppt_instruksi.json",
    "sidekap_ikp_data.json",
    "surat_keluar_data.json",
    "ketergantungan_data.json",
    "ppra_data.json",
    "mutu_selimuthijau_data.json",
    "portal_passwords.json",
    "portal_login_log.json",
    "kakap_formasi_shift.json",
    "jadwal_dinas_data.json",
    "spk_rkk_data.json",
    "spo_alur_data.json",
    "arsip_dokter_data.json",
]

REQUIRED_JS_FILES = [
    "app.js",
    "portal_auth.js",
    "pembagian_pasien_module.js",
    "roster_dinas_module.js",
    "amprah_module.js",
    "instruksi_simrs_module.js",
    "cppt_generator.js",
    "sdki_siki_slki_data.js",
    "tugas_pasien.js",
    "sidekap_ikp_module.js",
    "surat_keluar_module.js",
    "ketergantungan_module.js",
    "ppra_module.js",
    "arsip_spk_rkk_module.js",
    "arsip_spo_alur_module.js",
    "arsip_dokter_module.js",
    "kinerja_dokumentasi_module.js",
]


def main() -> int:
    errors = []

    index_path = os.path.join(TARGET_DIR, "index.html")
    if not os.path.exists(index_path):
        print(f"[FAIL] index.html tidak ditemukan di {TARGET_DIR}")
        return 1

    with open(index_path, "r", encoding="utf-8") as f:
        index_html = f.read()

    # 1. Pastikan semua script lokal di index.html ada di TARGET_DIR
    for src in re.findall(r'<script[^>]+src=["\']([^"\']+)["\']', index_html, re.IGNORECASE):
        if src.startswith("http://") or src.startswith("https://") or src.startswith("//"):
            continue
        clean_src = src.split("?")[0].lstrip("./")
        if not os.path.exists(os.path.join(TARGET_DIR, clean_src)):
            errors.append(f"Script referensi index.html hilang di {TARGET_DIR}: {clean_src}")

    # 2. Pastikan semua file JSON wajib valid dan tidak kosong
    for jf in REQUIRED_JSON_FILES:
        jp = os.path.join(TARGET_DIR, jf)
        if not os.path.exists(jp):
            errors.append(f"File JSON wajib hilang: {jf}")
            continue
        try:
            with open(jp, "r", encoding="utf-8") as f:
                data = json.load(f)
            if not data:
                errors.append(f"File JSON kosong: {jf}")
        except Exception as e:
            errors.append(f"File JSON rusak ({jf}): {e}")

    # 3. Pastikan semua modul JS wajib ada
    for jsf in REQUIRED_JS_FILES:
        if not os.path.exists(os.path.join(TARGET_DIR, jsf)):
            errors.append(f"Modul JS wajib hilang: {jsf}")

    # 4. Pastikan 149 SDKI & integrasi CPPT Generator tetap utuh
    sdki_path = os.path.join(TARGET_DIR, "sdki_siki_slki_data.js")
    if os.path.exists(sdki_path):
        with open(sdki_path, "r", encoding="utf-8") as f:
            sdki_txt = f.read()
        codes = set(re.findall(r'"code"\s*:\s*"(D\.\d{4})"', sdki_txt))
        if len(codes) < 149:
            errors.append(f"Jumlah diagnosa SDKI di sdki_siki_slki_data.js kurang dari 149 (ditemukan {len(codes)})")

    cppt_path = os.path.join(TARGET_DIR, "cppt_generator.js")
    if os.path.exists(cppt_path):
        with open(cppt_path, "r", encoding="utf-8") as f:
            cppt_txt = f.read()
        if "PPNI_3S_DATA.SDKI_CATALOG" not in cppt_txt or "buildTemplateFromSdki" not in cppt_txt:
            errors.append("cppt_generator.js tidak lagi memuat seluruh katalog SDKI (PPNI_3S_DATA.SDKI_CATALOG)")

    # 5. Pastikan rekonsiliasi e-RM & CPPT via mrHash/nameHash serta anti-false-alarm guard tetap utuh
    app_path = os.path.join(TARGET_DIR, "app.js")
    if os.path.exists(app_path):
        with open(app_path, "r", encoding="utf-8") as f:
            app_txt = f.read()
        if "loadSimrsErmStatus" not in app_txt or "evaluateErmCompliance" not in app_txt:
            errors.append("app.js kehilangan fungsi notifikasi e-RM Perawat (loadSimrsErmStatus/evaluateErmCompliance)")
        for guard_tok in ("_isSimrsSnapshotFreshAndValid", "anyCpptTodayWard", "anyEduWard", "materiCount"):
            if guard_tok not in app_txt:
                errors.append(f"app.js kehilangan guardrail anti-false-alarm e-RM ({guard_tok})")

    sync_py_path = os.path.join(ROOT, "simrs_morning_sync.py")
    if os.path.exists(sync_py_path):
        with open(sync_py_path, "r", encoding="utf-8") as f:
            sync_txt = f.read()
        for tok in ("_has_edu_record", '"materiCount": materi_count', '"any": has_form_edukasi'):
            if tok not in sync_txt:
                errors.append(f"simrs_morning_sync.py kehilangan proteksi parser Form Edukasi ({tok})")

    if errors:
        for err in errors:
            print(f"[FAIL] {err}")
        return 1

    print(f"[PASS] Integritas deploy {TARGET_DIR} lengkap (JSON valid, aset index.html lengkap, 149 SDKI & e-RM utuh).")
    return 0


if __name__ == "__main__":
    sys.exit(main())

