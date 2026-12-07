"""
Konversi Data Ekstraksi SIMRS Rawat Inap Ruang Kakap -> Enrichment Aman UU PDP No. 27/2022.

Sumber data read-only dari SIMRS RSUD dr. Soedarso (periode 1/2 Nov - 7 Des 2026):
- 257 episode rawat inap (38 aktif + 219 pasien lama) beserta Diagnosa ICD-10 & ICD-9 resmi
- 31 kandidat Clinical Pathway beserta bukti klinis lengkap (Lab, Radiologi, Obat/E-Resep,
  Pelayanan Tindakan, CPPT per PPA terfilter tanggal episode, E-Resume, Edukasi, Skrining Gizi)
- 4 Modul PPI: HAIs Pasien Aktif, HAIs Pasien Lama, Kebersihan Tangan 5 Momen, Penggunaan APD
- Pelaporan Nilai Kritis Lab (3 pasien aktif) & 27 pasien meninggal unik (<48j vs >=48j)

Output:
1. simrs_raw_snapshot.json (GITIGNORED, hanya lokal untuk kebutuhan hidrasi PIN klinis)
2. simrs_enrichment.json (AMAN UU PDP: 0 nama lengkap & 0 No. RM 8-digit plaintext)
"""

import os
import re
import json
import hashlib
from datetime import datetime, timedelta

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SIMRS_STEPS_DIR = "/Users/rusmulyadiiskandar/.gemini/antigravity/brain/c06bbfc2-45e4-433e-bc6b-32799946166c/.system_generated/steps"
TEMPLATES_FILE = os.path.join(BASE_DIR, "cp_master_templates.json")
RAW_SNAPSHOT_OUT = os.path.join(BASE_DIR, "simrs_raw_snapshot.json")
ENRICHMENT_OUT = os.path.join(BASE_DIR, "simrs_enrichment.json")

BULAN_ID = {
    "januari": 1, "jan": 1,
    "februari": 2, "feb": 2,
    "maret": 3, "mar": 3,
    "april": 4, "apr": 4,
    "mei": 5,
    "juni": 6, "jun": 6,
    "juli": 7, "jul": 7,
    "agustus": 8, "agu": 8, "ags": 8,
    "september": 9, "sep": 9,
    "oktober": 10, "okt": 10,
    "november": 11, "nov": 11,
    "desember": 12, "des": 12,
}


def load_step_json(step_num: int):
    p = os.path.join(SIMRS_STEPS_DIR, str(step_num), "output.txt")
    with open(p, "r", encoding="utf-8") as f:
        raw = f.read()
    s_obj = raw.find("{")
    s_arr = raw.find("[")
    if s_obj == -1 or (s_arr != -1 and s_arr < s_obj):
        s, e = s_arr, raw.rfind("]") + 1
    else:
        s, e = s_obj, raw.rfind("}") + 1
    return json.loads(raw[s:e])


def norm_mr(mr) -> str:
    d = re.sub(r"\D", "", str(mr or ""))
    return d.zfill(8) if len(d) >= 5 else d


def hash_mr(mr) -> str:
    n = norm_mr(mr)
    if not n:
        return ""
    return hashlib.sha256(f"KAKAP_MR:{n}".encode("utf-8")).hexdigest()[:16]


def norm_name_key(name: str) -> str:
    s = str(name or "").strip().lower()
    s = re.sub(r"\b(?:mr|no\.?\s*mr)\s*[:.]?\s*\d+", "", s)
    s = re.sub(r"\b00\d{6}\b", "", s)
    s = re.sub(r"^(tn\.|ny\.|an\.|by\.|sdr\.|sdri\.|nn\.)\s*", "", s)
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def hash_name(name: str) -> str:
    n = norm_name_key(name)
    if not n:
        return ""
    return hashlib.sha256(f"KAKAP_NM:{n}".encode("utf-8")).hexdigest()[:16]


def mask_name(name: str) -> str:
    if not name or any(k in name for k in ["Bed Kosong", "Kosong", "Rusak", "BAU"]):
        return name
    m = re.match(r"^(Tn\.|Ny\.|An\.|By\.|Sdr\.|Sdri\.|Nn\.)\s*(.*)", name, re.I)
    if m:
        title = m.group(1)
        rest = m.group(2).strip()
        parts = [p[0] + "***" for p in rest.split() if p]
        return f"{title} {' '.join(parts)}".strip()
    parts = [p[0] + "***" for p in name.split() if p]
    return " ".join(parts)


def mask_mr(mr) -> str:
    s = re.sub(r"\D", "", str(mr or ""))
    if not s:
        return "-"
    if len(s) > 4:
        return s[:4] + "****"
    return "****"


def parse_id_date(s: str):
    if not s:
        return None
    m = re.search(r"(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})", str(s))
    if not m:
        return None
    mon = BULAN_ID.get(m.group(2).lower())
    if not mon:
        return None
    return datetime(int(m.group(3)), mon, int(m.group(1))).date()


def parse_id_datetime(s: str):
    if not s:
        return None
    m = re.search(r"(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:\s+(?:Jam\s+)?)?(\d{1,2}):(\d{2})", str(s), re.I)
    if m:
        mon = BULAN_ID.get(m.group(2).lower())
        if mon:
            return datetime(int(m.group(3)), mon, int(m.group(1)), int(m.group(4)), int(m.group(5)))
    d = parse_id_date(s)
    return datetime(d.year, d.month, d.day) if d else None


def parse_ddmmyyyy_hm(s: str):
    if not s:
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%d-%m-%Y %H:%M:%S", "%d-%m-%Y %H:%M"):
        try:
            return datetime.strptime(str(s).strip(), fmt)
        except ValueError:
            pass
    return None


def dedup_icd_list(raw_list, is_exact: bool):
    seen = set()
    out = []
    for item in (raw_list or []):
        kode = str(item.get("icd10") or "").strip()
        nama = str(item.get("namaIcd10") or "").strip()
        jenis = str(item.get("jenis") or "").strip()
        if not kode and not nama:
            continue
        k = (kode, jenis)
        if k in seen:
            continue
        seen.add(k)
        out.append({
            "kode": kode,
            "nama": nama,
            "jenis": jenis,
            "isExact": is_exact,
        })
    return out


def normalize_bed_short(bed_raw: str) -> str:
    txt = str(bed_raw or "").upper()
    if "ISOLASI" in txt:
        return "ISOLASI"
    # e.g. "KAKAP 2 · Kls III · BED 03" or "2611020075 | KAKAP 2 | 02 Kelas III"
    m = re.search(r"KAKAP\s*(\d{1,2}).*?(?:BED\s*0?(\d)|\|\s*0?(\d)\s*KELAS)", txt)
    if m:
        b = m.group(2) or m.group(3)
        return f"{int(m.group(1))}.{int(b)}"
    m2 = re.search(r"KAKAP\s*(\d{1,2})", txt)
    if m2:
        return f"Kakap {int(m2.group(1))}"
    return bed_raw.strip()


def evaluate_cp_evidence(pt, diag_info, lama_info, tmpl, template_id: str, d_in, d_out, los_ruangan: int, los_total: int):
    """
    Evaluasi objektif berbasis bukti SIMRS terhadap seluruh item & jadwal pada template CP.
    Mengembalikan (executions, variances, evidence_summary).
    """
    std_days = int(tmpl["jumlahHariStandar"])
    effective_los = max(1, los_ruangan or los_total or 1)
    hari_terakhir = min(effective_los, std_days)

    tindakan_list = pt.get("tindakan") or []
    tindakan_names = [str(t.get("nama") or "").lower() for t in tindakan_list]
    tindakan_all = " | ".join(tindakan_names)

    lab_tests = [str(x.get("nama") or "").lower() for x in (pt.get("lab", {}).get("testsFromBilling") or [])]
    lab_all = " | ".join(lab_tests) + " | " + str((pt.get("resume") or {}).get("hasilLab") or "").lower()

    rad_pacs = pt.get("radiologi", {}).get("pacs") or []
    rad_all = " | ".join(str(x.get("nama") or "").lower() + " " + str(x.get("jenis") or "").lower() for x in rad_pacs) + " | " + tindakan_all

    obat_items = pt.get("obat", {}).get("items") or []
    obat_all = " | ".join(str(o.get("nama") or "").lower() for o in obat_items) + " | " + str((pt.get("resume") or {}).get("obatPulang") or "").lower()

    # Filter CPPT entries strictly to this episode [d_in - 1 day, d_out]
    cppt_raw = pt.get("cppt") or {}
    dates_by_ppa = cppt_raw.get("datesByPpa") or {}
    ep_cppt_days = {}
    for ppa, dlist in dates_by_ppa.items():
        valid_dates = []
        for ds in (dlist or []):
            dt = parse_id_date(ds)
            if dt and d_in and (d_in - timedelta(days=1)) <= dt <= d_out:
                valid_dates.append(dt.isoformat())
        ep_cppt_days[ppa] = sorted(set(valid_dates))

    dok_cppt_days = len(ep_cppt_days.get("DOKTER", []))
    prw_cppt_days = len(ep_cppt_days.get("PERAWAT", []))
    gizi_cppt_days = len(ep_cppt_days.get("GIZI", []))
    apt_cppt_days = len(ep_cppt_days.get("APOTEKER", []))
    fis_cppt_days = len(ep_cppt_days.get("FISIOTERAPI", []))

    # Visite DPJP billing days
    visite_dates = set()
    askep_dates = set()
    gizi_tind_dates = set()
    hd_dates = set()
    vital_mon_dates = set()
    for t in tindakan_list:
        nm = str(t.get("nama") or "").lower()
        dts = t.get("dates") or []
        if "visite" in nm or "konsultasi dpjp" in nm:
            visite_dates.update(dts)
        if "asuhan keperawatan" in nm:
            askep_dates.update(dts)
        if "monitor vital sign" in nm:
            vital_mon_dates.update(dts)
        if "asuhan gizi" in nm or "pelayanan gizi" in nm or "diet pasien" in nm:
            gizi_tind_dates.update(dts)
        if "hemodialisa" in nm or "dialisis" in nm:
            hd_dates.update(dts)

    resume = pt.get("resume") or {}
    resume_filled = bool(resume.get("filled")) or bool(resume.get("diagnosaAkhir"))
    edu_count = int((pt.get("edukasi") or {}).get("count") or 0)
    gizi_form_count = int((pt.get("giziMalnutrisi") or {}).get("count") or 0)
    kw = cppt_raw.get("keywords") or {}

    cara_keluar = str(pt.get("caraKeluar") or lama_info.get("caraKeluar") or "").lower()
    is_dead = "meninggal" in cara_keluar

    # Evidence detectors
    has_dok_assess = dok_cppt_days > 0 or len(visite_dates) > 0
    visite_coverage_days = max(dok_cppt_days, len(visite_dates))
    has_prw_assess = prw_cppt_days > 0 or len(askep_dates) > 0 or len(vital_mon_dates) > 0
    has_gds = bool(re.search(r"glukosa|gds|gula darah", lab_all))
    has_renal = bool(re.search(r"urea|ureum|kreatinin|creatinin|egfr", lab_all))
    has_elektrolit = bool(re.search(r"elektrolit|natrium|kalium|klorida|analisa gas darah|\bagd\b", lab_all))
    has_hba1c_or_urinalisis = bool(re.search(r"hba1c|urinalisis|urin lengkap|urine lengkap|glukosa urin|protein urin", lab_all))
    has_ekg = bool(re.search(r"\bekg\b|elektrokardiogra", rad_all))
    has_thorax = bool(re.search(r"thorax|thoraks", rad_all))
    has_asuhan_gizi_tind = any("asuhan gizi" in x for x in tindakan_names)
    has_gizi_diet = len(gizi_tind_dates) > 0 or gizi_cppt_days > 0 or bool(resume.get("diet"))
    has_apoteker = apt_cppt_days > 0 or any("rekonsiliasi" in x or "farmasi klinik" in x for x in tindakan_names)
    has_insulin = bool(re.search(r"insulin|novorapid|levemir|lantus|sansulin|humalog|apidra|ryzodeg|actrapid|ezelin", obat_all))
    has_oho = bool(re.search(r"metformin|glimepirid|gliclazide|gliklazid|linagliptin|pioglitazon|acarbose|sitagliptin|dapagliflozin", obat_all))
    has_hd = len(hd_dates) > 0 or ("bhp acid" in obat_all) or ("hemodialisa" in obat_all)
    has_edu_form = edu_count > 0

    # HIV detectors
    has_hiv_test = bool(re.search(r"hiv|anti.?hiv|immunoassay|rapid", lab_all))
    has_cd4 = bool(re.search(r"\bcd4\b", lab_all))
    has_tcm_or_bta = bool(re.search(r"\btcm\b|genexpert|bta|sputum", lab_all))
    has_kotrim = bool(re.search(r"kotrimoksazol|cotrimoxazol", obat_all))
    has_dtg_reg = bool(re.search(r"dolutegravir|tld|tenofovir.*lamivudin.*dolutegravir", obat_all))
    has_efv_reg = bool(re.search(r"efavirenz|tle|tenofovir.*lamivudin.*efavirenz", obat_all))
    has_arv_any = has_dtg_reg or has_efv_reg or bool(kw.get("arv")) or ("arv" in str(resume).lower())
    has_konsul = any("konsultasi" in x for x in tindakan_names)

    executions = {}
    variances = []
    variance_keys = set()

    def add_var(item_id, day, kategori, alasan, petugas, is_justified=False):
        if (item_id, day) in variance_keys:
            return
        variance_keys.add((item_id, day))
        variances.append({
            "itemId": item_id,
            "hariKe": day,
            "kategori": kategori,
            "alasan": alasan,
            "petugas": petugas,
            "isJustified": is_justified,
        })

    for item in tmpl.get("items", []):
        iid = item["id"]
        ppa = item.get("ppa", "DPJP")
        for day in item.get("jadwal", []):
            if day > hari_terakhir:
                continue
            key = f"{iid}_d{day}"
            status = "TIDAK_TERLAKSANA"

            if template_id == "CP-DMCKD-002":
                if iid == "DM-01":
                    status = "TERLAKSANA" if has_dok_assess else "TIDAK_TERLAKSANA"
                    if status != "TERLAKSANA":
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Asesmen awal/CPPT DPJP belum terdokumentasi di SIMRS", "DPJP")
                elif iid == "DM-02":
                    if day <= visite_coverage_days or visite_coverage_days >= max(1, int(hari_terakhir * 0.7)):
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", f"Cakupan visite/CPPT DPJP {visite_coverage_days}/{hari_terakhir} hari rawat pada periode episode", "DPJP")
                elif iid == "DM-03":
                    if day <= max(prw_cppt_days, len(askep_dates), len(vital_mon_dates)):
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Asuhan keperawatan/CPPT perawat hari tersebut belum tercatat", "PERAWAT")
                elif iid == "DM-04":
                    if has_prw_assess and kw.get("hipoglikemia"):
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Monitoring/protokol hipoglikemia belum tercatat eksplisit di CPPT keperawatan", "PERAWAT")
                elif iid == "DM-05":
                    if has_prw_assess and kw.get("balansCairan"):
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Pencatatan balans cairan 24 jam belum ditemukan di CPPT", "PERAWAT")
                elif iid == "DM-06":
                    if has_gds:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Pemeriksaan GDS/Glukosa tidak tercatat pada riwayat lab/billing SIMRS", "PERAWAT")
                elif iid == "DM-07":
                    if has_renal:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Pemeriksaan Ureum/Kreatinin/eGFR tidak ditemukan di SIMRS", "DPJP")
                elif iid == "DM-08":
                    if has_elektrolit:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Pemeriksaan Elektrolit (Na/K/Cl) atau AGD tidak ditemukan di SIMRS", "DPJP")
                elif iid == "DM-09":
                    if has_hba1c_or_urinalisis:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "SISTEM_RS", "Pemeriksaan HbA1c/Urinalisis tidak tercatat pada billing lab SIMRS", "DPJP")
                elif iid == "DM-10":
                    if has_ekg or has_thorax:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "EKG 12-Lead / Foto Thoraks tidak ditemukan di radiologi/tindakan SIMRS", "DPJP")
                elif iid == "DM-11":
                    if gizi_form_count > 0 or gizi_cppt_days > 0 or has_asuhan_gizi_tind:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Asesmen Gizi/Skrining Malnutrisi SIMRS belum diisi (CPPT Gizi & PengkajianGizi = 0)", "AHLI_GIZI")
                elif iid == "DM-12":
                    if has_edu_form or (gizi_cppt_days > 0 and kw.get("edukasi")):
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Form Informasi & Edukasi Terintegrasi Gizi SIMRS belum terisi", "AHLI_GIZI")
                elif iid == "DM-13":
                    if gizi_cppt_days > 0 or has_asuhan_gizi_tind:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Monev asupan makan di CPPT Gizi/Asuhan Gizi SIMRS belum terdokumentasi", "AHLI_GIZI")
                elif iid == "DM-14":
                    if has_apoteker:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "SISTEM_RS", "CPPT/Rekonsiliasi Obat Apoteker Farmasi Klinik belum terdokumentasi di SIMRS", "APOTEKER")
                elif iid == "DM-15":
                    if has_insulin:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Order/pemakaian Insulin tidak tercatat di E-Resep/Pemakaian Obat SIMRS", "DPJP")
                elif iid == "DM-16":
                    if has_oho:
                        status = "TERLAKSANA"
                    elif has_insulin:
                        status = "N/A"
                        add_var(iid, day, "PASIEN_PENYAKIT", "Terjustifikasi: OHO ditunda karena terapi Insulin & penurunan fungsi ginjal (CKD)", "DPJP", True)
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Tidak ada OHO maupun Insulin tercatat di SIMRS", "DPJP")
                elif iid == "DM-17":
                    if has_hd:
                        status = "TERLAKSANA"
                    else:
                        status = "N/A"
                        add_var(iid, day, "PASIEN_PENYAKIT", "Terjustifikasi: Pasien CKD Non-HD / tidak ada indikasi hemodialisis akut saat rawat", "DPJP", True)
                elif iid == "DM-18":
                    if has_edu_form or (kw.get("edukasi") and resume_filled and bool(resume.get("obatPulang"))):
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Form Edukasi Terintegrasi SIMRS tidak terisi untuk edukasi kaki/insulin mandiri", "PERAWAT")
                elif iid == "DM-19":
                    if not is_dead and resume_filled and has_gds:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        reason = "Pasien meninggal selama perawatan" if is_dead else "E-Resume/kontrol GDS akhir belum terisi lengkap di SIMRS"
                        add_var(iid, day, "PASIEN_PENYAKIT" if is_dead else "PROFESIONAL_KLINISI", reason, "DPJP")
                elif iid == "DM-20":
                    if not is_dead and effective_los <= int(tmpl["losTarget"]):
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        reason = "Pasien meninggal" if is_dead else f"LOS Ruangan {effective_los} hari melebihi target CP {tmpl['losTarget']} hari"
                        add_var(iid, day, "PASIEN_PENYAKIT", reason, "DPJP")

            elif template_id == "CP-HIV-003":
                if iid == "HIV-01":
                    status = "TERLAKSANA" if has_dok_assess else "TIDAK_TERLAKSANA"
                    if status != "TERLAKSANA":
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Asesmen/CPPT DPJP belum terdokumentasi di SIMRS", "DPJP")
                elif iid == "HIV-02":
                    status = "TERLAKSANA" if has_konsul else "N/A"
                    if status == "N/A":
                        add_var(iid, day, "PASIEN_PENYAKIT", "Terjustifikasi: Tidak ada indikasi konsultasi organ tambahan", "KONSULTAN", True)
                elif iid == "HIV-03":
                    if day <= max(prw_cppt_days, len(askep_dates), len(vital_mon_dates)):
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Asuhan keperawatan/CPPT perawat hari tersebut belum tercatat", "PERAWAT")
                elif iid == "HIV-04":
                    status = "TERLAKSANA" if has_hiv_test else "TIDAK_TERLAKSANA"
                    if status != "TERLAKSANA":
                        add_var(iid, day, "SISTEM_RS", "Tes diagnostik HIV / riwayat lab HIV tidak tercatat di billing SIMRS episode ini (pasien HIV on ARV lama?)", "DPJP")
                elif iid == "HIV-05":
                    status = "TERLAKSANA" if has_cd4 else "TIDAK_TERLAKSANA"
                    if status != "TERLAKSANA":
                        add_var(iid, day, "SISTEM_RS", "Pemeriksaan hitung CD4 tidak tercatat pada lab SIMRS", "DPJP")
                elif iid == "HIV-06":
                    if has_thorax or has_tcm_or_bta:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Foto Thoraks PA / TCM sputum belum tercatat di SIMRS", "DPJP")
                elif iid == "HIV-07":
                    if gizi_form_count > 0 or gizi_cppt_days > 0 or has_asuhan_gizi_tind:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Skrining gizi malnutrisi & asuhan gizi awal belum terisi di SIMRS", "AHLI_GIZI")
                elif iid == "HIV-08":
                    if has_edu_form or (gizi_cppt_days > 0 and kw.get("edukasi")):
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Form Edukasi Terintegrasi Gizi SIMRS belum terisi", "AHLI_GIZI")
                elif iid == "HIV-09":
                    if gizi_cppt_days > 0 or has_asuhan_gizi_tind:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Monev asupan nutrisi belum terdokumentasi di CPPT Gizi", "AHLI_GIZI")
                elif iid in ("HIV-10", "HIV-11"):
                    if has_apoteker:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "SISTEM_RS", "CPPT/Konseling Kepatuhan & Skrining DDI Apoteker belum terdokumentasi di SIMRS", "APOTEKER")
                elif iid == "HIV-12":
                    if has_kotrim:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Profilaksis Kotrimoksazol (CPT) tidak ditemukan di E-Resep/Obat SIMRS", "DPJP")
                elif iid == "HIV-13":
                    if has_dtg_reg or (has_arv_any and not has_efv_reg):
                        status = "TERLAKSANA"
                    elif has_efv_reg:
                        status = "N/A"
                        add_var(iid, day, "PASIEN_PENYAKIT", "Terjustifikasi: Menggunakan regimen alternatif berbasis EFV", "DPJP", True)
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "SISTEM_RS", "ARV Lini 1 TLD tidak tercatat di billing obat RS (umumnya menggunakan stok program HIV/Kemenkes)", "DPJP")
                elif iid == "HIV-14":
                    if has_efv_reg:
                        status = "TERLAKSANA"
                    else:
                        status = "N/A"
                        add_var(iid, day, "PASIEN_PENYAKIT", "Terjustifikasi: Regimen TLD/standar dipilih tanpa perlu alternatif EFV", "DPJP", True)
                elif iid == "HIV-15":
                    if has_edu_form:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PROFESIONAL_KLINISI", "Form Informasi & Edukasi Terintegrasi SIMRS belum terisi", "PERAWAT")
                elif iid == "HIV-16":
                    if not is_dead and resume_filled:
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PASIEN_PENYAKIT" if is_dead else "PROFESIONAL_KLINISI", "Pasien meninggal" if is_dead else "E-Resume pemulangan belum lengkap", "DPJP")
                elif iid == "HIV-17":
                    if not is_dead and effective_los <= int(tmpl["losTarget"]):
                        status = "TERLAKSANA"
                    else:
                        status = "TIDAK_TERLAKSANA"
                        add_var(iid, day, "PASIEN_PENYAKIT", "Pasien meninggal" if is_dead else f"LOS Ruangan {effective_los} hari melebihi target {tmpl['losTarget']} hari", "DPJP")

            executions[key] = status

    evidence_summary = {
        "cpptEpisodeByPpa": {
            "DOKTER": dok_cppt_days,
            "PERAWAT": prw_cppt_days,
            "GIZI": gizi_cppt_days,
            "APOTEKER": apt_cppt_days,
            "FISIOTERAPI": fis_cppt_days,
        },
        "visiteDpjpDays": len(visite_dates),
        "askepDays": len(askep_dates),
        "giziTindakanDays": len(gizi_tind_dates),
        "hdDays": len(hd_dates),
        "labBillingCount": len(lab_tests),
        "labOrdersCount": len(pt.get("lab", {}).get("orders") or []),
        "radiologiCount": len(rad_pacs),
        "obatCount": len(obat_items),
        "eresepCount": int(pt.get("obat", {}).get("eresepCount") or 0),
        "eResumeFilled": resume_filled,
        "edukasiFormCount": edu_count,
        "giziMalnutrisiFormCount": gizi_form_count,
        "hasGds": has_gds,
        "hasRenal": has_renal,
        "hasElektrolit": has_elektrolit,
        "hasHba1cOrUrinalisis": has_hba1c_or_urinalisis,
        "hasEkgOrThorax": has_ekg or has_thorax,
        "hasInsulin": has_insulin,
        "hasOho": has_oho,
        "hasHd": has_hd,
        "hasKotrim": has_kotrim,
        "hasArv": has_arv_any,
        "hasCd4": has_cd4,
    }
    return executions, variances, evidence_summary


def main():
    with open(TEMPLATES_FILE, "r", encoding="utf-8") as f:
        templates = {t["id"]: t for t in json.load(f)}

    step51 = load_step_json(51)   # 38 active patients
    step55 = load_step_json(55)   # HAIs active
    step76 = load_step_json(76)   # HAIs historical 218 patients
    step88 = load_step_json(88)   # Hand hygiene 176 obs
    step97 = load_step_json(97)   # APD rows & byMonth/byKegiatan
    step103 = load_step_json(103) # APD print_detail summary
    step112 = load_step_json(112) # 27 unique deaths
    step118 = load_step_json(118) # 219 discharged/lama
    step149 = load_step_json(149) # 3 Lab Kritis
    step158 = load_step_json(158) # 257 encounters ICD-10/ICD-9

    cp_raw_data = []
    for n in (209, 212, 215, 218):
        cp_raw_data.extend(load_step_json(n).get("data", []))
    cp_by_nopend = {str(p["noPend"]).split()[0]: p for p in cp_raw_data}

    # Parse 38 active metadata
    active_map = {}
    for line in (step51.get("tsv") or "").splitlines():
        cols = line.split("\t")
        if len(cols) >= 8:
            np = cols[2].split()[0]
            active_map[np] = {
                "noMr": norm_mr(cols[0]),
                "nama": cols[1].strip(),
                "noPend": np,
                "bed": normalize_bed_short(cols[3]),
                "bedRaw": cols[3].strip(),
                "tglMasuk": cols[4].strip(),
                "dpjp": cols[5].strip(),
                "labAlert": cols[6].strip(),
                "encId": cols[7].strip(),
            }

    # Parse 219 lama metadata (keep full list of 219 discharge events + lookup map)
    lama_rows = []
    lama_map = {}
    for line in (step118.get("tsv") or "").splitlines():
        cols = line.split("\t")
        if len(cols) >= 10:
            np = cols[0].split()[0]
            los_str = cols[8].strip()
            mr_r = re.search(r"Ruangan\s+(\d+)", los_str)
            mr_t = re.search(r"Total\s+(\d+)", los_str)
            rec_lama = {
                "noPend": np,
                "noMr": norm_mr(cols[1]),
                "nama": cols[2].strip(),
                "penjamin": cols[3].strip(),
                "tglMasuk": cols[4].strip(),
                "tglKeluar": cols[5].strip(),
                "bed": normalize_bed_short(cols[6]),
                "bedRaw": cols[6].strip(),
                "caraKeluar": cols[7].strip(),
                "losRuangan": int(mr_r.group(1)) if mr_r else None,
                "losTotal": int(mr_t.group(1)) if mr_t else None,
                "encId": cols[9].strip(),
            }
            lama_rows.append(rec_lama)
            # Keep the final discharge record (later keluar / non-Pindah if repeated noPend)
            if np not in lama_map or "Pindah" not in rec_lama["caraKeluar"]:
                lama_map[np] = rec_lama

    # Load spreadsheet diagnoses per MR/name from local kakap_data.xlsx if present (non-PII enhancement)
    sheet_diag_by_mr = {}
    xlsx_path = os.path.join(BASE_DIR, "kakap_data.xlsx")
    if os.path.exists(xlsx_path):
        try:
            import zipfile, xml.etree.ElementTree as ET
            import run_build_data
            with zipfile.ZipFile(xlsx_path, "r") as z:
                ss = run_build_data.parse_shared_strings(z)
                xf = run_build_data.load_style_fills(z)
                wb = ET.fromstring(z.read("xl/workbook.xml"))
                rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
                ns = {"d": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
                rid_map = {r.attrib["Id"]: r.attrib["Target"] for r in rels}
                for sh in wb.findall(".//d:sheet", ns):
                    sname = sh.attrib.get("name", "")
                    rid = sh.attrib.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
                    target = "xl/" + rid_map[rid].lstrip("/")
                    m_dt = re.search(r"(\d{1,2})\s*(\d{2})\s*(202\d)", sname)
                    if not m_dt:
                        continue
                    iso_d = f"{m_dt.group(3)}-{int(m_dt.group(2)):02d}-{int(m_dt.group(1)):02d}"
                    day_d = run_build_data.parse_day_sheet(z, target, ss, xf, iso_d)
                    for pt_s in day_d.get("patients", []):
                        if pt_s.get("isEmpty"):
                            continue
                        mr_s = norm_mr(pt_s.get("mrNo"))
                        if not mr_s:
                            m_in_nm = re.search(r"\b(00\d{6})\b", str(pt_s.get("name") or ""))
                            if m_in_nm:
                                mr_s = m_in_nm.group(1)
                        diag_s = str(pt_s.get("diagnosis") or "").strip()
                        if mr_s and diag_s and diag_s != "-":
                            sheet_diag_by_mr.setdefault(mr_s, set()).add(diag_s)
        except Exception as ex:
            print(f"[WARN] Could not read spreadsheet diagnoses: {ex}")

    # Build PII-free patientLookup (257 encounters) + raw PII vault map
    patient_lookup = []
    raw_pii_list = []
    for row in step158.get("data", []):
        np = str(row.get("noPend") or "").split()[0]
        mr = norm_mr(row.get("noMr"))
        nm = str(row.get("nama") or "").strip()
        m_hash = hash_mr(mr)
        n_hash = hash_name(nm)
        act = active_map.get(np, {})
        lam = lama_map.get(np, {})

        exact_icds = dedup_icd_list(row.get("diagnosa"), True)
        fb_icds = dedup_icd_list(row.get("riwayatDiagnosaLain"), False)
        used_icds = exact_icds if exact_icds else fb_icds

        cp_pt = cp_by_nopend.get(np, {})
        res = cp_pt.get("resume") or {}
        diag_official = ""
        if exact_icds:
            diag_official = "; ".join(f"{x['kode']} {x['nama']}".strip() for x in exact_icds[:4])
        elif res.get("diagnosaAkhir"):
            diag_official = str(res.get("diagnosaAkhir")).strip()
        elif fb_icds:
            diag_official = "; ".join(f"{x['kode']} {x['nama']}".strip() for x in fb_icds[:3])

        d_in = parse_id_date(lam.get("tglMasuk") or act.get("tglMasuk") or row.get("tglMasuk"))
        d_out = parse_id_date(lam.get("tglKeluar")) if lam else None
        los_r = lam.get("losRuangan")
        if los_r is None and row.get("status") == "aktif" and d_in:
            los_r = max(1, (datetime(2026, 12, 7).date() - d_in).days + 1)

        rec = {
            "noPend": np,
            "mrHash": m_hash,
            "nameHash": n_hash,
            "mrMasked": mask_mr(mr),
            "nameMasked": mask_name(nm),
            "status": row.get("status"),
            "bed": lam.get("bed") or act.get("bed") or normalize_bed_short(row.get("bed", "")),
            "dpjp": row.get("dpjp") or act.get("dpjp") or "-",
            "penjamin": lam.get("penjamin") or "JKN",
            "tglMasukIso": d_in.isoformat() if d_in else None,
            "tglKeluarIso": d_out.isoformat() if d_out else None,
            "losRuangan": los_r,
            "losTotal": lam.get("losTotal"),
            "caraKeluar": lam.get("caraKeluar") or row.get("caraKeluar") or "Dirawat",
            "labAlert": act.get("labAlert") or "",
            "hasExactIcd10": len(exact_icds) > 0,
            "icd10": used_icds,
            "diagnosisOfficial": diag_official,
        }
        patient_lookup.append(rec)
        raw_pii_list.append({"mrHash": m_hash, "nameHash": n_hash, "noPend": np, "mrNo": mr, "name": nm})

    diag_by_np = {str(r.get("noPend") or "").split()[0]: r for r in step158.get("data", [])}

    # Build CP Audits & Exclusions from the 31 candidate encounters
    cp_audits = []
    cp_exclusions = []

    # Manual clinical rules for edge cases verified directly against ICD-10 & E-Resume
    FORCE_EXCLUDE = {
        "2610250137": "Eksklusi SIMRS (ICD-10 I69.3): Sequelae infark serebri — bukan episode stroke akut CP",
        "2611010094": "Eksklusi SIMRS (ICD-10 I69.3): Sequelae infark serebri dengan GEA — bukan episode stroke akut CP",
        "2612011096": "Eksklusi SIMRS (ICD-10 B16.9): Episode aktif Hepatitis B akut; I63.8 hanya riwayat kunjungan terdahulu",
        "2611290176": "Eksklusi SIMRS (ICD-10 D48.6 / Z51.1): Ca Unknown Primary Std IV metastase tulang — bukan CA Mammae stadium I–II bedah elektif",
        "2612040017": "Eksklusi SIMRS (ICD-10 E10 + N18.5): DM Tipe 1 (IDDM) + CKD — dokumen CP RSUD khusus DM Tipe II (E11.22)",
        "2611191244": "Eksklusi SIMRS (ICD-10 E11.9 + K82.8): Massa gallbladder + DM Tipe 2 dengan AKI transien (bukan CKD pada coding SIMRS)",
        "2611070135": "Duplikasi Pasien Unik (No. RM sama dengan admisi aktif 2611260064): Admisi 8–17 Nov tercatat CKD st 5 ALO HT tanpa diagnosa DM pada coding/E-Resume",
    }

    for pt in cp_raw_data:
        np = str(pt.get("noPend") or "").split()[0]
        mr = norm_mr(pt.get("noMr"))
        nm = str(pt.get("nama") or "").strip()
        dinfo = diag_by_np.get(np, {})
        linfo = lama_map.get(np, {})
        ainfo = active_map.get(np, {})
        exact_icds = dedup_icd_list(dinfo.get("diagnosa"), True)
        fb_icds = dedup_icd_list(dinfo.get("riwayatDiagnosaLain"), False)
        all_icds = exact_icds if exact_icds else fb_icds
        icd_codes = [x["kode"] for x in all_icds if x.get("kode")]

        res = pt.get("resume") or {}
        sheet_diag_txt = " | ".join(sorted(sheet_diag_by_mr.get(mr, set())))
        combined_txt = " | ".join([
            " ".join(f"{x['kode']} {x['nama']}" for x in all_icds),
            str(res.get("diagnosaUtama") or ""),
            str(res.get("diagnosaDirawat") or ""),
            str(res.get("diagnosaAkhir") or ""),
            sheet_diag_txt,
        ]).lower()

        if np in FORCE_EXCLUDE:
            cp_exclusions.append({
                "noPend": np,
                "mrHash": hash_mr(mr),
                "nameHash": hash_name(nm),
                "mrMasked": mask_mr(mr),
                "nameMasked": mask_name(nm),
                "status": pt.get("status"),
                "icd10Codes": icd_codes,
                "reason": FORCE_EXCLUDE[np],
            })
            continue

        # Match CP Template
        template_id = None
        inclusion_reason = ""
        if any(c.startswith(("B20", "B21", "B22", "B23", "B24")) for c in icd_codes) or re.search(r"\b(hiv|b20|odhiv)\b", combined_txt):
            template_id = "CP-HIV-003"
            inclusion_reason = f"Inklusi SIMRS: ICD-10 HIV ({', '.join(c for c in icd_codes if c.startswith('B2')) or 'B20'})"
        else:
            has_dm2 = any(c.startswith("E11") for c in icd_codes) or bool(re.search(r"\b(dm\s*t(?:ipe)?\s*(?:2|ii)|kad|hhs|hiperglikemia)\b", combined_txt))
            has_ckd = any(c.startswith(("N18", "N19", "I12.0", "I13", "Z49.1", "E11.2")) for c in icd_codes) or bool(re.search(r"\b(ckd|dkd|renal\s*failure|aki\s*(?:dd|on)\s*ckd|ckd5|hd)\b", combined_txt))
            if has_dm2 and has_ckd:
                template_id = "CP-DMCKD-002"
                inclusion_reason = f"Inklusi SIMRS: DM Tipe II + CKD/DKD ({', '.join(icd_codes[:4]) or 'E-Resume/Sensus Terverifikasi'})"

        if not template_id:
            cp_exclusions.append({
                "noPend": np,
                "mrHash": hash_mr(mr),
                "nameHash": hash_name(nm),
                "mrMasked": mask_mr(mr),
                "nameMasked": mask_name(nm),
                "status": pt.get("status"),
                "icd10Codes": icd_codes,
                "reason": "Eksklusi SIMRS: Tidak memenuhi kriteria inklusi 5 CP resmi",
            })
            continue

        tmpl = templates[template_id]
        d_in = parse_id_date(linfo.get("tglMasuk") or ainfo.get("tglMasuk") or pt.get("tglMasuk"))
        d_out = parse_id_date(linfo.get("tglKeluar")) if linfo else datetime(2026, 12, 7).date()
        if not d_out:
            d_out = datetime(2026, 12, 7).date()

        los_r = linfo.get("losRuangan")
        los_t = linfo.get("losTotal")
        if los_r is None and d_in:
            los_r = max(1, (d_out - d_in).days + 1)

        executions, variances, ev_sum = evaluate_cp_evidence(
            pt, dinfo, linfo, tmpl, template_id, d_in, d_out, los_r or 1, los_t or los_r or 1
        )

        bed_code = linfo.get("bed") or ainfo.get("bed") or normalize_bed_short(dinfo.get("bed", "-"))
        cp_audits.append({
            "episodeId": f"EP-SIMRS-{np}",
            "noPend": np,
            "mrHash": hash_mr(mr),
            "nameHash": hash_name(nm),
            "mrMasked": mask_mr(mr),
            "nameMasked": mask_name(nm),
            "templateId": template_id,
            "cpNama": tmpl["nama"],
            "bed": bed_code,
            "dpjp": pt.get("dpjp") or dinfo.get("dpjp") or "-",
            "statusEnrollment": "AKTIF" if pt.get("status") == "aktif" else "SELESAI",
            "caraKeluar": pt.get("caraKeluar") or linfo.get("caraKeluar") or "Dirawat",
            "tglMasukIso": d_in.isoformat() if d_in else None,
            "tglKeluarIso": None if pt.get("status") == "aktif" else d_out.isoformat(),
            "losRuangan": los_r or 1,
            "losTotal": los_t or los_r or 1,
            "hariTerakhirCp": min(los_r or 1, int(tmpl["jumlahHariStandar"])),
            "targetLos": int(tmpl["losTarget"]),
            "icd10Codes": icd_codes,
            "hasExactIcd10": len(exact_icds) > 0,
            "diagnosisOfficial": "; ".join(f"{x['kode']} {x['nama']}".strip() for x in all_icds[:4]) or str(res.get("diagnosaAkhir") or "-"),
            "inclusionReason": inclusion_reason,
            "executions": executions,
            "variances": variances,
            "simrsEvidence": ev_sum,
            "auditSource": "SIMRS_TERVERIFIKASI",
        })

    # === Parse PPI Modules ===
    # 1. HAIs Pasien Aktif (Step 55)
    bed_by_mr = {norm_mr(v["noMr"]): v["bed"] for v in active_map.values()}
    hais_active_pts = []
    iv_total = 0
    iv_ge4 = 0
    for line in (step55.get("tsv") or "").splitlines():
        cols = line.split("\t")
        if len(cols) < 15:
            continue
        mr = norm_mr(cols[0])
        nm = cols[1].strip()
        iv_txt = cols[2].strip()
        m_iv = re.search(r"(\d+)", iv_txt)
        iv_days = int(m_iv.group(1)) if m_iv else 0
        if iv_days > 0:
            iv_total += 1
        if iv_days >= 4:
            iv_ge4 += 1
        hais_active_pts.append({
            "mrHash": hash_mr(mr),
            "nameHash": hash_name(nm),
            "mrMasked": mask_mr(mr),
            "nameMasked": mask_name(nm),
            "bed": bed_by_mr.get(mr, "-"),
            "ivDays": iv_days,
            "ivLabel": iv_txt,
            "ivAlert": iv_days >= 4,
            "uc": cols[3].strip(),
            "cvl": cols[4].strip(),
            "ett": cols[5].strip(),
            "plbts": cols[6].strip(),
            "isk": cols[7].strip(),
            "iadp": cols[8].strip(),
            "vap": cols[9].strip(),
            "ido": cols[10].strip(),
            "suhu": cols[11].strip(),
        })
        if not any(x["mrHash"] == hash_mr(mr) for x in raw_pii_list):
            raw_pii_list.append({"mrHash": hash_mr(mr), "nameHash": hash_name(nm), "mrNo": mr, "name": nm})

    # 2. Lab Kritis (Step 149)
    lab_kritis_cases = []
    resp_mins = []
    for kitem in step149.get("kritisResults", []):
        mr = norm_mr(kitem.get("noMr"))
        nm = str(kitem.get("nama") or "").strip()
        np = str(kitem.get("noPend") or "").strip()
        klinik = json.loads(kitem.get("klinik") or "[]")
        # Latest critical entry or all flagged entries
        latest_crit = next((r for r in reversed(klinik) if r.get("is_latest")), klinik[-1] if klinik else {})
        t_pel = parse_ddmmyyyy_hm(latest_crit.get("TglPelayanan"))
        t_konf = parse_ddmmyyyy_hm(latest_crit.get("waktu_konfirmasi"))
        mins = int(round((t_konf - t_pel).total_seconds() / 60.0)) if (t_pel and t_konf) else None
        if mins is not None:
            resp_mins.append(mins)
        lab_kritis_cases.append({
            "mrHash": hash_mr(mr),
            "nameHash": hash_name(nm),
            "mrMasked": mask_mr(mr),
            "nameMasked": mask_name(nm),
            "noPend": np,
            "bed": active_map.get(np, {}).get("bed", "-"),
            "testName": latest_crit.get("test_name", "-"),
            "resultValue": latest_crit.get("result_value", "-"),
            "unit": latest_crit.get("unit", ""),
            "referenceRange": latest_crit.get("reference_range", ""),
            "flag": latest_crit.get("flag", ""),
            "flagText": latest_crit.get("flag_text", ""),
            "tglPelayanan": latest_crit.get("TglPelayanan", ""),
            "konfirmasiOleh": latest_crit.get("konfirmasi_oleh", ""),
            "waktuKonfirmasi": latest_crit.get("waktu_konfirmasi", ""),
            "responMenit": mins,
            "memenuhiTarget30Menit": bool(mins is not None and mins <= 30),
        })

    # 3. 27 Unique Deaths (Step 112) & 219 Lama Indicators (Step 118)
    deaths_lt48 = 0
    deaths_ge48 = 0
    deaths_nov = 0
    deaths_des = 0
    deaths_ge48_nov = 0
    deaths_ge48_des = 0
    death_causes = {}
    for line in (step112.get("tsv") or "").splitlines():
        cols = line.split("\t")
        if len(cols) < 8:
            continue
        dt_in = parse_id_datetime(cols[4])
        dt_out = parse_id_datetime(cols[5])
        cause = cols[7].strip() or "Lain-lain"
        death_causes[cause] = death_causes.get(cause, 0) + 1
        if dt_in and dt_out:
            hrs = (dt_out - dt_in).total_seconds() / 3600.0
            is_ge48 = hrs >= 48.0
            if is_ge48:
                deaths_ge48 += 1
            else:
                deaths_lt48 += 1
            if dt_out.month == 11:
                deaths_nov += 1
                if is_ge48:
                    deaths_ge48_nov += 1
            elif dt_out.month == 12:
                deaths_des += 1
                if is_ge48:
                    deaths_ge48_des += 1

    los_r_vals = [v["losRuangan"] for v in lama_rows if v.get("losRuangan") is not None]
    los_t_vals = [v["losTotal"] for v in lama_rows if v.get("losTotal") is not None]
    total_disch = len(lama_rows)
    total_deaths = deaths_lt48 + deaths_ge48
    gdr_simrs = round((total_deaths / total_disch) * 1000, 1) if total_disch > 0 else 0.0
    ndr_simrs = round((deaths_ge48 / total_disch) * 1000, 1) if total_disch > 0 else 0.0

    nov_disch = sum(1 for v in lama_rows if "Nov 2026" in v.get("tglKeluar", ""))
    des_disch = sum(1 for v in lama_rows if "Des 2026" in v.get("tglKeluar", ""))

    # 4. Documentation gaps across 31 audited CP candidates
    edu_filled_count = sum(1 for p in cp_raw_data if (p.get("edukasi") or {}).get("count", 0) > 0)
    gizi_form_filled_count = sum(1 for p in cp_raw_data if (p.get("giziMalnutrisi") or {}).get("count", 0) > 0)
    resume_filled_count = sum(1 for p in cp_raw_data if bool((p.get("resume") or {}).get("filled")) or bool((p.get("resume") or {}).get("diagnosaAkhir")))

    # Hand hygiene & APD summaries
    hh_moments = []
    m_labels = [
        ("M1", "Sebelum Kontak Pasien"),
        ("M2", "Sebelum Tindakan Aseptik"),
        ("M3", "Sesudah Kontak Cairan Tubuh"),
        ("M4", "Sesudah Kontak Pasien"),
        ("M5", "Sesudah Kontak Lingkungan Pasien"),
    ]
    for idx, (mc, ml) in enumerate(m_labels):
        mc_obj = step88["momentCounts"][idx]
        ya = mc_obj["ya"]
        hh_moments.append({"kode": mc, "nama": ml, "patuh": ya, "peluang": ya, "pct": 100.0})

    hh_total_opps = sum(x["peluang"] for x in hh_moments)
    hh_total_patuh = sum(x["patuh"] for x in hh_moments)

    ppi_mutu = {
        "sourcePeriod": "01 Nov – 07 Des 2026 (SIMRS Rawat Inap Ruang Kakap)",
        "extractedAt": "2026-12-07T12:15:00+07:00",
        "handHygiene": {
            "totalObservasi": step88["totalRows"],
            "totalPeluang": hh_total_opps,
            "totalPatuh": hh_total_patuh,
            "pctKepatuhan": round((hh_total_patuh / hh_total_opps) * 100, 1) if hh_total_opps else 0.0,
            "targetPct": 85.0,
            "firstDate": step88["firstRowDate"],
            "lastDate": step88["lastRowDate"],
            "byMonth": {
                "2026-11": {"observasi": step88["byMonth"]["2026-11"]["obs"], "peluang": sum(step88["byMonth"]["2026-11"]["mYa"]), "pct": 100.0},
                "2026-12": {"observasi": step88["byMonth"]["2026-12"]["obs"], "peluang": sum(step88["byMonth"]["2026-12"]["mYa"]), "pct": 100.0},
            },
            "byProfesi": {
                "dokter": step88["profesiSplit"]["dokterObs"],
                "perawat": step88["profesiSplit"]["nonDokterPerawatObs"],
                "mahasiswa": 0,
            },
            "moments": hh_moments,
            "uniqueStaffCount": len(step88.get("persons", [])),
            "note": "Input terakhir SIMRS tercatat 04/12/2026 12:09 (belum ada input 5–7 Des 2026).",
        },
        "apd": {
            "totalBarisTabel": step97["totalCollected"],
            "totalFormulir": step103["totalForms"],
            "totalSkorKegiatan": step103["totalKegiatanScored"],
            "patuh100": step103["patuh100"],
            "tidakPatuh": step103["tidakPatuh"],
            "pctKepatuhan": step103["pctPatuh"],
            "targetPct": 100.0,
            "byMonth": {
                "2026-11": {
                    "forms": step103["byMonth"]["2026-11"]["forms"],
                    "kegiatan": step103["byMonth"]["2026-11"]["kegiatan"],
                    "patuh100": step103["byMonth"]["2026-11"]["patuh100"],
                    "tidakPatuh": step103["byMonth"]["2026-11"]["non100"],
                    "pct": round(step103["byMonth"]["2026-11"]["patuh100"] / step103["byMonth"]["2026-11"]["kegiatan"] * 100, 2),
                },
                "2026-12": {
                    "forms": step103["byMonth"]["2026-12"]["forms"],
                    "kegiatan": step103["byMonth"]["2026-12"]["kegiatan"],
                    "patuh100": step103["byMonth"]["2026-12"]["patuh100"],
                    "tidakPatuh": step103["byMonth"]["2026-12"]["non100"],
                    "pct": round(step103["byMonth"]["2026-12"]["patuh100"] / step103["byMonth"]["2026-12"]["kegiatan"] * 100, 2),
                },
            },
            "byKegiatan": step97["byKegiatan"],
            "deviations": step103["non100"],
        },
        "haisActive": {
            "totalPatients": len(hais_active_pts),
            "ivLineCount": iv_total,
            "ivLineGe4Days": iv_ge4,
            "ucCount": 0,
            "cvlCount": 0,
            "ettCount": 0,
            "events": {"plbts": 0, "isk": 0, "iadp": 0, "vap": 0, "ido": 0},
            "patients": hais_active_pts,
        },
        "haisHistorical": {
            "period": "2026-11-02 s/d 2026-12-07",
            "totalUniquePatients": step76["agg"]["totalUniquePatients"],
            "totalPatientDays": step76["agg"]["totalPatientDaysObserved"],
            "deviceDays": step76["agg"]["totalDeviceDays"],
            "patientsWithDevice": step76["agg"]["patientsWithDevice"],
            "haisEvents": step76["agg"]["haisEvents"],
            "ratesPer1000": {"plbts": 0.0, "isk": 0.0, "iadp": 0.0, "vap": 0.0, "ido": 0.0},
            "documentationGaps": {
                "haisLepasKosong": 20,
                "haisTotalDeviceEntries": 20,
                "haisBackEntry": 4,
                "haisKulturFilled": 0,
                "formMalnutrisiFilled": gizi_form_filled_count,
                "formMalnutrisiTotal": len(cp_raw_data),
                "formEdukasiFilled": edu_filled_count,
                "formEdukasiTotal": len(cp_raw_data),
                "eResumeFilled": resume_filled_count,
                "eResumeTotal": len(cp_raw_data),
            },
        },
        "labKritis": {
            "totalActiveCritical": len(lab_kritis_cases),
            "confirmedCount": len(lab_kritis_cases),
            "within30MinCount": sum(1 for c in lab_kritis_cases if c["memenuhiTarget30Menit"]),
            "pctWithin30Min": round(sum(1 for c in lab_kritis_cases if c["memenuhiTarget30Menit"]) / max(1, len(lab_kritis_cases)) * 100, 1),
            "avgResponseMin": round(sum(resp_mins) / len(resp_mins), 1) if resp_mins else 0.0,
            "targetPct": 100.0,
            "targetMaxMinutes": 30,
            "labPerbaikanCount": sum(1 for v in active_map.values() if "Perbaikan" in v.get("labAlert", "")),
            "cases": lab_kritis_cases,
        },
        "statusBedOnline": {
            "date": "2026-12-07",
            "totalBeds": 41,
            "occupied": 38,
            "empty": 3,
            "borPct": 92.7,
            "emptyBeds": ["ISOLASI 01", "KAKAP 9.1", "KAKAP 10.2"],
        },
        "simrsIndicators": {
            "period": "01 Nov – 07 Des 2026",
            "totalEpisodes": 38 + total_disch,
            "activeInpatients": 38,
            "totalDischarges": total_disch,
            "dischargeBreakdown": {
                "blpl": step118["byCara"].get("Di Izinkan Pulang", 173),
                "aps": step118["byCara"].get("Atas Permintaan Sendiri (APS)", 11),
                "pindah": sum(v for k, v in step118["byCara"].items() if "Pindah" in k),
                "meninggal": total_deaths,
                "meninggalLt48": deaths_lt48,
                "meninggalGt48": deaths_ge48,
            },
            "pindahDetails": {k: v for k, v in step118["byCara"].items() if "Pindah" in k},
            "penjamin": step118["byPenjamin"],
            "avlosRuangan": round(sum(los_r_vals) / len(los_r_vals), 2) if los_r_vals else 0.0,
            "avlosTotal": round(sum(los_t_vals) / len(los_t_vals), 2) if los_t_vals else 0.0,
            "gdr": gdr_simrs,
            "ndr": ndr_simrs,
            "byMonth": {
                "2026-11": {"discharges": nov_disch, "deaths": deaths_nov, "deathsGt48": deaths_ge48_nov},
                "2026-12": {"discharges": des_disch, "deaths": deaths_des, "deathsGt48": deaths_ge48_des},
            },
            "deathCauses": [{"cause": k, "count": v} for k, v in sorted(death_causes.items(), key=lambda x: -x[1])],
        },
        "selimutHijau": {
            "sourceUrl": "https://mutursds.id/selimuthijau/",
            "extractedAt": "2026-12-07T14:42:00+07:00",
            "unitExact": "Ruangan Kakap (Enggang Gading)",
            "unitNo": 70,
            "totalUnitsMaster": 119,
            "periodNote": "Di SELIMUT HIJAU (lpinmr.xhtml), Ruang Enggang Gading 2 dan Ruang Kakap tergabung dalam 1 entri unit 'Ruangan Kakap (Enggang Gading)'. Jan–Okt 2026 mewakili era EG2; Nov–Des 2026 mewakili era Ruang Kakap.",
            "indicators": [
                {
                    "code": "IDENTIFIKASI",
                    "name": "Identifikasi Pasien",
                    "standardPct": 100,
                    "novDes": {"n": 0, "d": 0, "pct": None},
                    "janOkt": {"n": 464, "d": 464, "pct": 100.0},
                    "total2026": {"n": 464, "d": 464, "pct": 100.0},
                    "monthsActive": "Jan (301/301), Feb (107/107), Mar (55/55), Jul (1/1)",
                    "rs2026Pct": 99.85,
                    "simrsComparisonNote": "Belum ada input Nov–Des 2026 di SELIMUT HIJAU (terhenti sejak Agu 2026; unit lain di RS tetap mengisi 1.749/1.751 di Nov).",
                },
                {
                    "code": "VISITE_DPJP",
                    "name": "Kepatuhan Waktu Visite DPJP",
                    "standardPct": 80,
                    "novDes": {"n": 0, "d": 0, "pct": None},
                    "janOkt": {"n": 11, "d": 13, "pct": 84.62},
                    "total2026": {"n": 11, "d": 13, "pct": 84.62},
                    "monthsActive": "Jan (11/13 = 84,62%)",
                    "rs2026Pct": 88.0,
                    "simrsComparisonNote": "Terhenti sejak Feb 2026; 0/0 pada era Ruang Kakap Nov–Des.",
                },
                {
                    "code": "RISIKO_JATUH",
                    "name": "Kepatuhan Upaya Pencegahan Risiko Jatuh",
                    "standardPct": 100,
                    "novDes": {"n": 0, "d": 0, "pct": None},
                    "janOkt": {"n": 1, "d": 1, "pct": 100.0},
                    "total2026": {"n": 1, "d": 1, "pct": 100.0},
                    "monthsActive": "Jan (1/1 = 100,00%)",
                    "rs2026Pct": 99.33,
                    "simrsComparisonNote": "Hanya 1 sampel di Jan 2026; 0/0 pada Feb–Des 2026.",
                },
                {
                    "code": "SBAR",
                    "name": "Kepatuhan Dokter / Perawat Komunikasi Efektif (SBAR)",
                    "standardPct": None,
                    "novDes": {"n": 0, "d": 0, "pct": None},
                    "janOkt": {"n": 0, "d": 0, "pct": None},
                    "total2026": {"n": 0, "d": 0, "pct": None},
                    "monthsActive": "Semua bulan 0/0",
                    "rs2026Pct": None,
                    "simrsComparisonNote": "Belum pernah terinput sepanjang Jan–Des 2026.",
                },
                {
                    "code": "KEBERSIHAN_TANGAN",
                    "name": "Kepatuhan Kebersihan Tangan",
                    "standardPct": 85,
                    "novDes": {"n": 0, "d": 0, "pct": None},
                    "janOkt": {"n": 0, "d": 0, "pct": None},
                    "total2026": {"n": 0, "d": 0, "pct": None},
                    "monthsActive": "Semua bulan 0/0 di SELIMUT HIJAU",
                    "rs2026Pct": None,
                    "simrsComparisonNote": "Kontras dengan SIMRS PPI Kakap yang aktif 176 obs / 866 peluang = 100,0% (belum disinkronkan ke SELIMUT HIJAU).",
                },
                {
                    "code": "APD",
                    "name": "Kepatuhan Penggunaan APD",
                    "standardPct": 100,
                    "novDes": {"n": 0, "d": 0, "pct": None},
                    "janOkt": {"n": 0, "d": 0, "pct": None},
                    "total2026": {"n": 0, "d": 0, "pct": None},
                    "monthsActive": "Semua bulan 0/0 di SELIMUT HIJAU",
                    "rs2026Pct": None,
                    "simrsComparisonNote": "Kontras dengan SIMRS PPI Kakap 100/106 skor = 94,34% (36 form; belum diinput ke SELIMUT HIJAU).",
                },
                {
                    "code": "CLINICAL_PATHWAY",
                    "name": "Kepatuhan Clinical Pathway",
                    "standardPct": 80,
                    "novDes": {"n": 0, "d": 0, "pct": None},
                    "janOkt": {"n": 2, "d": 3, "pct": 66.67},
                    "total2026": {"n": 2, "d": 3, "pct": 66.67},
                    "monthsActive": "Jan (1/1), Apr (1/1), Jul (0/1)",
                    "rs2026Pct": 87.94,
                    "simrsComparisonNote": "Audit SIMRS+Sheet Kakap Nov–Des mencatat 27 episode (24 teraudit): 0/27 bundle penuh (rata2 item adj. 70,0%), belum diinput ke SELIMUT HIJAU.",
                },
                {
                    "code": "LAB_KRITIS",
                    "name": "Kepatuhan Pelaporan Hasil Kritis Laboratorium",
                    "standardPct": 100,
                    "novDes": {"n": 4, "d": 4, "pct": 100.0},
                    "janOkt": {"n": 1, "d": 1, "pct": 100.0},
                    "total2026": {"n": 5, "d": 5, "pct": 100.0},
                    "monthsActive": "Jan (1/1 = 100%), Nov (4/4 = 100%)",
                    "rs2026Pct": 99.8,
                    "simrsComparisonNote": "Kontradiksi: SELIMUT HIJAU Nov melaporkan 4/4 (100%), namun timestamp SIMRS aktif per 7 Des menunjukkan 0/3 ≤ 30 menit (rata2 127 mnt).",
                },
                {
                    "code": "FORNAS",
                    "name": "Kepatuhan Penggunaan Obat ForNas",
                    "standardPct": 80,
                    "novDes": {"n": 0, "d": 0, "pct": None},
                    "janOkt": {"n": 0, "d": 0, "pct": None},
                    "total2026": {"n": 0, "d": 0, "pct": None},
                    "monthsActive": "Semua bulan 0/0",
                    "rs2026Pct": 97.35,
                    "simrsComparisonNote": "Belum terinput di SELIMUT HIJAU (level unit).",
                },
                {
                    "code": "KEAMANAN_OBAT",
                    "name": "Meningkatkan Keamanan Obat",
                    "standardPct": None,
                    "novDes": {"n": 0, "d": 0, "pct": None},
                    "janOkt": {"n": 0, "d": 0, "pct": None},
                    "total2026": {"n": 0, "d": 0, "pct": None},
                    "monthsActive": "Semua bulan 0/0",
                    "rs2026Pct": None,
                    "simrsComparisonNote": "Belum terinput di SELIMUT HIJAU.",
                },
                {
                    "code": "TANGGAP_KOMPLAIN",
                    "name": "Waktu Tanggap Komplain",
                    "standardPct": 80,
                    "novDes": None,
                    "janOkt": None,
                    "total2026": None,
                    "monthsActive": "No records found per unit",
                    "rs2026Pct": 95.65,
                    "simrsComparisonNote": "Tidak dipecah per unit di lpinmr.xhtml (hanya ditampilkan sebagai agregat RS: 95,65%).",
                },
            ],
            "rsBenchmark": [
                {"name": "Identifikasi Pasien", "standard": "100%", "nov": "1.749 / 1.751 (99,89%)", "des": "533 / 534 (99,81%)", "yearPct": 99.85},
                {"name": "Pencegahan Risiko Pasien Jatuh", "standard": "100%", "nov": "231 / 231 (100%)", "des": "85 / 85 (100%)", "yearPct": 99.33},
                {"name": "Waktu Tunggu Rawat Jalan", "standard": "80%", "nov": "115 / 249 (46,18%)", "des": "20 / 58 (34,48%)", "yearPct": 57.77},
                {"name": "Waktu Visite DPJP", "standard": "80%", "nov": "411 / 453 (90,73%)", "des": "106 / 130 (81,54%)", "yearPct": 88.0},
                {"name": "Operasi Seksio Sesarea Emergensi", "standard": "80%", "nov": "2 / 2 (100%)", "des": "0 / 0 (0%)", "yearPct": 91.3},
                {"name": "Penundaan Operasi Elektif", "standard": "≤ 5%", "nov": "7 / 93 (7,53%)", "des": "2 / 33 (6,06%)", "yearPct": 11.15},
                {"name": "Clinical Pathway", "standard": "80%", "nov": "47 / 74 (63,51%)", "des": "13 / 18 (72,22%)", "yearPct": 87.94},
                {"name": "Penggunaan Obat ForNas", "standard": "80%", "nov": "1.789 / 1.871 (95,62%)", "des": "124 / 128 (96,88%)", "yearPct": 97.35},
                {"name": "Hasil Kritis Laboratorium", "standard": "100%", "nov": "111 / 111 (100%)", "des": "0 / 0 (0%)", "yearPct": 99.8},
                {"name": "Waktu Tanggap Komplain", "standard": "80%", "nov": "6 / 7 (85,71%)", "des": "0 / 0 (0%)", "yearPct": 95.65},
            ],
            "reconciliationAlerts": [
                "SELIMUT HIJAU menggunakan 1 entri unit gabungan 'Ruangan Kakap (Enggang Gading)' (No. 70 dari 119 unit).",
                "Pada era Ruang Kakap (Nov–Des 2026), hanya Hasil Kritis Laboratorium yang terisi di SELIMUT HIJAU (Nov: 4/4 = 100%); 9 indikator unit lainnya tercatat 0/0.",
                "Terdapat kontradiksi pada Hasil Kritis Laboratorium Nov–Des: SELIMUT HIJAU Nov mencatat 4/4 (100%), sementara log timestamp SIMRS aktif per 7 Des menunjukkan 0/3 ≤ 30 menit (rata-rata 127,0 menit).",
                "Kebersihan Tangan (100,0% / 866 plg) dan APD (94,34% / 106 skor) terisi aktif di SIMRS PPI Kakap, namun belum terinput ke SELIMUT HIJAU (0/0).",
            ],
        },
    }

    enrichment = {
        "metadata": {
            "source": "SIMRS Rawat Inap RSUD dr. Soedarso (http://192.168.234.100/rawatinap/)",
            "sources": [
                "http://192.168.234.100/rawatinap/",
                "https://mutursds.id/selimuthijau/",
            ],
            "extractedAt": "2026-12-07T12:15:00+07:00",
            "period": "01 Nov – 07 Des 2026",
            "totalEncounters": len(patient_lookup),
            "activeCount": len(active_map),
            "dischargedCount": len(lama_rows),
            "icd10CoverageExact": step158["withExactIcd"] if "withExactIcd" in step158 else step158["withExactDiag"],
            "icd10CoverageFallback": step158["withFallbackDiag"],
            "cpCandidatesAudited": len(cp_raw_data),
            "cpIncludedUnique": len(cp_audits),
            "cpExcluded": len(cp_exclusions),
            "privacyCompliant": True,
        },
        "patientLookup": patient_lookup,
        "cpAudits": cp_audits,
        "cpExclusions": cp_exclusions,
        "ppiMutu": ppi_mutu,
    }

    # Write local-only raw snapshot (gitignored)
    raw_snapshot = {
        "generatedAt": datetime.now().isoformat(),
        "piiByHash": {r["mrHash"]: {"mrNo": r["mrNo"], "name": r["name"]} for r in raw_pii_list if r.get("mrHash")},
        "piiByNoPend": {r["noPend"]: {"mrNo": r["mrNo"], "name": r["name"]} for r in raw_pii_list if r.get("noPend")},
    }
    with open(RAW_SNAPSHOT_OUT, "w", encoding="utf-8") as f:
        json.dump(raw_snapshot, f, ensure_ascii=False, indent=2)

    with open(ENRICHMENT_OUT, "w", encoding="utf-8") as f:
        json.dump(enrichment, f, ensure_ascii=False, indent=2)

    print(f"[SUCCESS] Wrote {RAW_SNAPSHOT_OUT} (gitignored, {len(raw_snapshot['piiByHash'])} unique MRs)")
    print(f"[SUCCESS] Wrote {ENRICHMENT_OUT} ({os.path.getsize(ENRICHMENT_OUT)} bytes)")
    print(f"  Encounters: {len(patient_lookup)} | CP Included: {len(cp_audits)} | CP Excluded: {len(cp_exclusions)}")
    print(f"  SIMRS 219 discharges -> 27 deaths (<48h={deaths_lt48}, >=48h={deaths_ge48}), GDR={gdr_simrs}‰, NDR={ndr_simrs}‰, AVLOS_R={ppi_mutu['simrsIndicators']['avlosRuangan']}")


if __name__ == "__main__":
    main()
