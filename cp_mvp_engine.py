"""
cp_mvp_engine.py
================
Engine Pengukur Kepatuhan Clinical Pathway (CP) MVP
RSUD dr. Soedarso Pontianak

Fitur Inti:
1. Master Template 5 Seed CP Resmi (CA Mammae, DM-CKD, HIV/AIDS, Stroke Non Perdarahan, Stroke Perdarahan)
2. CP Builder Template Validation (struktur matriks item x hari, PPA, tipe item, kriteria)
3. Generator 50 Data Episode Sintetis (10 episode x 5 CP) dengan variasi kasus patuh, patuh sebagian, varian sistem/pasien, dan drop-out
4. Mesin Kalkulasi Kepatuhan Mutu:
   - Kepatuhan Mentah (Raw Compliance)
   - Kepatuhan Adjusted (Varian Berjustifikasi Dikeluarkan dari Denominator)
   - Bundle Kritis All-or-None
   - Kepatuhan per PPA & per Domain
   - Taksonomi Varian 4 Kategori (Pasien, Klinisi, Sistem RS, Kebijakan)
"""

import os
import json
import re
import hashlib
from datetime import datetime, timedelta

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
TEMPLATES_JSON_PATH = os.path.join(CURRENT_DIR, "cp_master_templates.json")
SIMRS_ENRICHMENT_PATH = os.path.join(CURRENT_DIR, "simrs_enrichment.json")


def _simrs_hash_mr(mr):
    d = re.sub(r"\D", "", str(mr or ""))
    n = d.zfill(8) if len(d) >= 5 else d
    if not n:
        return ""
    return hashlib.sha256(f"KAKAP_MR:{n}".encode("utf-8")).hexdigest()[:16]


def _simrs_hash_name(name):
    s = str(name or "").strip().lower()
    s = re.sub(r"\b(?:mr|no\.?\s*mr)\s*[:.]?\s*\d+", "", s)
    s = re.sub(r"\b00\d{6}\b", "", s)
    s = re.sub(r"^(tn\.|ny\.|an\.|by\.|sdr\.|sdri\.|nn\.)\s*", "", s)
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    n = re.sub(r"\s+", " ", s).strip()
    if not n:
        return ""
    return hashlib.sha256(f"KAKAP_NM:{n}".encode("utf-8")).hexdigest()[:16]

# ==============================================================================
# 1. DEFINISI 12 DOMAIN STANDAR MUTU KLINIS
# ==============================================================================
DOMAINS = [
    {"id": 1, "code": "MED", "name": "Penilaian dan Pemantauan Medis", "order": 1},
    {"id": 2, "code": "KEP", "name": "Penilaian dan Asuhan Keperawatan", "order": 2},
    {"id": 3, "code": "GIZ", "name": "Penilaian dan Asuhan Gizi", "order": 3},
    {"id": 4, "code": "FAR", "name": "Penilaian dan Asuhan Farmasi", "order": 4},
    {"id": 5, "code": "PEN", "name": "Pemeriksaan Penunjang (Lab & Radiologi)", "order": 5},
    {"id": 6, "code": "TIN", "name": "Tindakan Medis / Reperfusi / Operasi", "order": 6},
    {"id": 7, "code": "TNK", "name": "Tindakan Keperawatan", "order": 7},
    {"id": 8, "code": "OBT", "name": "Medikasi / Terapi Farmakologi", "order": 8},
    {"id": 9, "code": "NUT", "name": "Tata Laksana Nutrisi / Diet", "order": 9},
    {"id": 10, "code": "EDU", "name": "Pendidikan dan Komunikasi Terintegrasi", "order": 10},
    {"id": 11, "code": "REH", "name": "Mobilisasi dan Rehabilitasi Medik", "order": 11},
    {"id": 12, "code": "OUT", "name": "Outcome / Kriteria Pemulangan (Discharge)", "order": 12}
]

# ==============================================================================
# 2. DEFINISI 5 SEED CLINICAL PATHWAY RESMI RSUD DR. SOEDARSO
# ==============================================================================

SEED_TEMPLATES = [
    {
        "id": "CP-MAMMAE-001",
        "nomorCp": "CP/BEDAH-ONK/01/2026",
        "nama": "Kanker Payudara (CA Mammae) Stadium I–II (Bedah Elektif)",
        "versi": "1.0",
        "tanggalBerlaku": "2026-09-01",
        "ksm": "Bedah / Onkologi",
        "jumlahHariStandar": 5,
        "losTarget": 5,
        "kriteriaInklusi": "Ca Mammae stadium dini/operable (stadium I–II), rencana bedah elektif Mastektomi Radikal Modifikasi / BCS ± diseksi KGB aksila tanpa komplikasi pra-bedah.",
        "kriteriaEksklusi": "Stadium lanjut lokal (IIIb) / metastatik (IV), kemoterapi neoadjuvan pra-bedah, rekonstruksi payudara simultan.",
        "kodeIcd10": "C50.-",
        "kodeIcd9": "85.44, 85.21, 40.11, 40.3",
        "statusAktif": True,
        "items": [
            {
                "id": "CM-01", "domainCode": "MED", "uraian": "Anamnesis keluhan, evaluasi faktor risiko, pemeriksaan fisik payudara & KGB regional",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "CM-02", "domainCode": "MED", "uraian": "Penetapan status performa ECOG & evaluasi pre-anestesi pra-bedah",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "CM-03", "domainCode": "MED", "uraian": "Pemantauan pasca operasi (luka operasi, produksi drain WSD/vacuum, tanda perdarahan/infeksi)",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [2, 3, 4, 5]
            },
            {
                "id": "CM-04", "domainCode": "KEP", "uraian": "Asesmen awal keperawatan, tanda vital, skrining nyeri, riwayat alergi & risiko jatuh",
                "ppa": "PERAWAT", "tipe": "WAJIB", "isKritis": False, "bobot": 1.0, "jadwal": [1]
            },
            {
                "id": "CM-05", "domainCode": "KEP", "uraian": "Pemantauan tanda vital dan skala nyeri per shift (3 shift/hari)",
                "ppa": "PERAWAT", "tipe": "FREKUENSI", "isKritis": False, "bobot": 1.0, "jadwal": [1, 2, 3, 4, 5]
            },
            {
                "id": "CM-06", "domainCode": "TNK", "uraian": "Perawatan luka operasi, pencatatan volume & karakteristik cairan drain",
                "ppa": "PERAWAT", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [2, 3, 4, 5]
            },
            {
                "id": "CM-07", "domainCode": "PEN", "uraian": "Laboratorium pra-bedah: Darah lengkap (Hb, Leuko, Trombosit, Ht)",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "CM-08", "domainCode": "PEN", "uraian": "Faal Hemostasis pra-bedah: PT, APTT, INR",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "CM-09", "domainCode": "PEN", "uraian": "GDS, Elektrolit (Na, K), Fungsi Ginjal & Hati (Ureum, Kreatinin, SGOT, SGPT)",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": False, "bobot": 1.0, "jadwal": [1]
            },
            {
                "id": "CM-10", "domainCode": "PEN", "uraian": "Foto Thoraks PA (skrining metastasis paru) & EKG 12 Lead",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "CM-11", "domainCode": "TIN", "uraian": "Informed consent tindakan bedah onkologi dan anestesi terintegrasi",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 3.0, "jadwal": [1]
            },
            {
                "id": "CM-12", "domainCode": "TIN", "uraian": "Mastektomi Radikal Modifikasi / Breast Conserving Surgery ± Diseksi KGB Aksila",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 3.0, "jadwal": [2]
            },
            {
                "id": "CM-13", "domainCode": "OBT", "uraian": "Antibiotik Profilaksis (Cefazolin 2g IV atau sesuai formularium) 30-60 menit pra-insisi",
                "ppa": "DPJP", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 3.0, "jadwal": [2]
            },
            {
                "id": "CM-14", "domainCode": "OBT", "uraian": "Analgetik pasca-bedah bertahap (Paracetamol IV / NSAID)",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": False, "bobot": 1.0, "jadwal": [2, 3, 4]
            },
            {
                "id": "CM-15", "domainCode": "OBT", "uraian": "Analgetik Opioid (Tramadol/Ketorolak) bila nyeri berat VAS ≥ 7",
                "ppa": "DPJP", "tipe": "KONDISIONAL", "isKritis": False, "bobot": 1.0, "jadwal": [2, 3]
            },
            {
                "id": "CM-16", "domainCode": "GIZ", "uraian": "Skrining gizi awal & edukasi preskripsi diet pra/pasca-bedah bertahap",
                "ppa": "AHLI_GIZI", "tipe": "WAJIB", "isKritis": False, "bobot": 1.0, "jadwal": [1, 2]
            },
            {
                "id": "CM-17", "domainCode": "FAR", "uraian": "Rekonsiliasi obat saat admisi dan pengkajian interaksi obat",
                "ppa": "APOTEKER", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "CM-18", "domainCode": "FAR", "uraian": "Rekonsiliasi obat pulang & konseling informasi obat pulang (PIO)",
                "ppa": "APOTEKER", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 2.0, "jadwal": [5]
            },
            {
                "id": "CM-19", "domainCode": "REH", "uraian": "Edukasi latihan rehabilitasi gerak lengan bertahap & pencegahan limfedema",
                "ppa": "FISIOTERAPIS", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [3, 4, 5]
            },
            {
                "id": "CM-20", "domainCode": "EDU", "uraian": "Penjelasan tindak lanjut: hasil PA (ER, PR, HER2, Ki-67), rencana terapi adjuvan & SADARI",
                "ppa": "DPJP", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 2.0, "jadwal": [5]
            },
            {
                "id": "CM-21", "domainCode": "OUT", "uraian": "Luka operasi baik/kering, produksi drain minimal (<30cc/24j), drain dicabut",
                "ppa": "DPJP", "tipe": "OUTCOME", "isKritis": True, "bobot": 2.0, "jadwal": [5]
            },
            {
                "id": "CM-22", "domainCode": "OUT", "uraian": "Pasien keluar hidup & Length of Stay (LOS) ≤ 5 hari",
                "ppa": "DPJP", "tipe": "OUTCOME", "isKritis": True, "bobot": 3.0, "jadwal": [5]
            }
        ]
    },
    {
        "id": "CP-DMCKD-002",
        "nomorCp": "CP/PD-NEFRO/02/2026",
        "nama": "Diabetes Melitus Tipe II dengan Komplikasi CKD",
        "versi": "1.0",
        "tanggalBerlaku": "2026-09-01",
        "ksm": "Penyakit Dalam (Nefrologi & Endokrin)",
        "jumlahHariStandar": 7,
        "losTarget": 7,
        "kriteriaInklusi": "DM tipe II dengan komplikasi nefropati diabetik / penurunan fungsi ginjal kronik (eGFR < 60 mL/min atau proteinuria persisten).",
        "kriteriaEksklusi": "Ketoasidosis Diabetikum (KAD), Sindrom Hiperosmolar Hiperglikemik (HHS), AKI stadium III yang memerlukan dialisis emergensi langsung di ICU.",
        "kodeIcd10": "E11.22",
        "kodeIcd9": "99.18, 38.95",
        "statusAktif": True,
        "items": [
            {
                "id": "DM-01", "domainCode": "MED", "uraian": "Asesmen klinis komplikasi mikrovaskular & makrovaskular, evaluasi hidrasi dan edema",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "DM-02", "domainCode": "MED", "uraian": "Visite harian DPJP dan penyesuaian dosis terapi hipoglikemik harian",
                "ppa": "DPJP", "tipe": "FREKUENSI", "isKritis": False, "bobot": 1.0, "jadwal": [1, 2, 3, 4, 5, 6, 7]
            },
            {
                "id": "DM-03", "domainCode": "KEP", "uraian": "Asesmen keperawatan, pemantauan tanda vital, EWS & skrining risiko jatuh",
                "ppa": "PERAWAT", "tipe": "FREKUENSI", "isKritis": False, "bobot": 1.0, "jadwal": [1, 2, 3, 4, 5, 6, 7]
            },
            {
                "id": "DM-04", "domainCode": "KEP", "uraian": "Monitoring ketat tanda hipoglikemia & protokol penanganan hipoglikemia darurat",
                "ppa": "PERAWAT", "tipe": "FREKUENSI", "isKritis": True, "bobot": 3.0, "jadwal": [1, 2, 3, 4, 5, 6, 7]
            },
            {
                "id": "DM-05", "domainCode": "KEP", "uraian": "Pencatatan balans cairan ketat per 24 jam (intake cairan, diuresis, insensible water loss)",
                "ppa": "PERAWAT", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2, 3, 4, 5, 6, 7]
            },
            {
                "id": "DM-06", "domainCode": "PEN", "uraian": "Pemeriksaan GDS serial harian (pre-prandial & post-prandial / per 6 jam)",
                "ppa": "PERAWAT", "tipe": "FREKUENSI", "isKritis": True, "bobot": 3.0, "jadwal": [1, 2, 3, 4, 5, 6, 7]
            },
            {
                "id": "DM-07", "domainCode": "PEN", "uraian": "Pemeriksaan fungsi ginjal serial: Ureum, Kreatinin Serum, eGFR",
                "ppa": "DPJP", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 2.0, "jadwal": [1, 4, 7]
            },
            {
                "id": "DM-08", "domainCode": "PEN", "uraian": "Pemeriksaan Elektrolit (Na, K, Cl) & Analisa Gas Darah bila ada asidosis",
                "ppa": "DPJP", "tipe": "KONDISIONAL", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2, 3]
            },
            {
                "id": "DM-09", "domainCode": "PEN", "uraian": "HbA1c & Urinalisis lengkap (proteinuria, sedimen urin)",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": False, "bobot": 1.0, "jadwal": [1]
            },
            {
                "id": "DM-10", "domainCode": "PEN", "uraian": "EKG 12 Lead & Foto Rontgen Thoraks PA",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": False, "bobot": 1.0, "jadwal": [1]
            },
            {
                "id": "DM-11", "domainCode": "GIZ", "uraian": "Asesmen gizi & penetapan diet DM Ginjal Rendah Protein (0.6 - 0.8 g/kgBB)",
                "ppa": "AHLI_GIZI", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "DM-12", "domainCode": "EDU", "uraian": "Edukasi gizi terintegrasi untuk pasien & keluarga (diet restriksi kalium, fosfat, natrium)",
                "ppa": "AHLI_GIZI", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2]
            },
            {
                "id": "DM-13", "domainCode": "GIZ", "uraian": "Monitoring dan evaluasi (Monev) asupan makan (target >80% kebutuhan energi)",
                "ppa": "AHLI_GIZI", "tipe": "JENDELA_WAKTU", "isKritis": False, "bobot": 1.0, "jadwal": [4, 5]
            },
            {
                "id": "DM-14", "domainCode": "FAR", "uraian": "Rekonsiliasi obat saat admisi & penyesuaian dosis obat terhadap klirens kreatinin",
                "ppa": "APOTEKER", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 3.0, "jadwal": [1]
            },
            {
                "id": "DM-15", "domainCode": "OBT", "uraian": "Antihiperglikemi: Injeksi Insulin (Regimen Basal-Bolus / Sliding Scale)",
                "ppa": "DPJP", "tipe": "EKSKLUSIF", "grupEksklusif": "DM_ANTIDIABETIK", "isKritis": True, "bobot": 3.0, "jadwal": [1, 2, 3, 4, 5, 6, 7]
            },
            {
                "id": "DM-16", "domainCode": "OBT", "uraian": "Antihiperglikemi: Obat Hipoglikemik Oral (OHO) aman ginjal (bila eGFR >30 mL/min)",
                "ppa": "DPJP", "tipe": "EKSKLUSIF", "grupEksklusif": "DM_ANTIDIABETIK", "isKritis": False, "bobot": 1.0, "jadwal": [1, 2, 3, 4, 5, 6, 7]
            },
            {
                "id": "DM-17", "domainCode": "TIN", "uraian": "Hemodialisis akut / insersi kateter ganda (CDL) bila ada sindrom uremik berat / anuria",
                "ppa": "DPJP", "tipe": "KONDISIONAL", "isKritis": True, "bobot": 3.0, "jadwal": [2, 3, 4]
            },
            {
                "id": "DM-18", "domainCode": "EDU", "uraian": "Edukasi perawatan kaki diabetik & teknik penyuntikan insulin mandiri di rumah",
                "ppa": "PERAWAT", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 2.0, "jadwal": [5, 6, 7]
            },
            {
                "id": "DM-19", "domainCode": "OUT", "uraian": "Kadar GDS terkontrol (140-180 mg/dL), bebas episode hipoglikemia, hemodinamik stabil",
                "ppa": "DPJP", "tipe": "OUTCOME", "isKritis": True, "bobot": 2.0, "jadwal": [7]
            },
            {
                "id": "DM-20", "domainCode": "OUT", "uraian": "Status keluar hidup & Length of Stay (LOS) ≤ 7 hari",
                "ppa": "DPJP", "tipe": "OUTCOME", "isKritis": True, "bobot": 3.0, "jadwal": [7]
            }
        ]
    },
    {
        "id": "CP-HIV-003",
        "nomorCp": "CP/PD-INF/03/2026",
        "nama": "Human Immunodeficiency Virus (HIV / AIDS)",
        "versi": "1.0",
        "tanggalBerlaku": "2026-09-01",
        "ksm": "Penyakit Dalam (Alergi Imunologi / Tropis)",
        "jumlahHariStandar": 6,
        "losTarget": 6,
        "kriteriaInklusi": "Pasien terkonfirmasi HIV stadium 3-4 atau pasien baru dengan manifestasi infeksi oportunistik (PCP, TB, Toxoplasmosis, Candidiasis).",
        "kriteriaEksklusi": "Pasien rawat jalan tanpa komplikasi infeksi oportunistik berat.",
        "kodeIcd10": "B20",
        "kodeIcd9": "99.29",
        "statusAktif": True,
        "items": [
            {
                "id": "HIV-01", "domainCode": "MED", "uraian": "Asesmen klinis infeksi oportunistik, penetapan stadium klinis WHO & evaluasi komorbid",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "HIV-02", "domainCode": "MED", "uraian": "Konsultasi lintas spesialis (Paru, Neurologi, Kulit) sesuai keterlibatan organ",
                "ppa": "KONSULTAN", "tipe": "KONDISIONAL", "isKritis": False, "bobot": 1.0, "jadwal": [1, 2, 3]
            },
            {
                "id": "HIV-03", "domainCode": "KEP", "uraian": "Asesmen keperawatan, tanda vital & penerapan kewaspadaan transmisi / isolasi",
                "ppa": "PERAWAT", "tipe": "FREKUENSI", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2, 3, 4, 5, 6]
            },
            {
                "id": "HIV-04", "domainCode": "PEN", "uraian": "Tes diagnosis bertingkat HIV sesuai alur nasional (Rapid Test 3 metode / Immunoassay)",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 3.0, "jadwal": [1]
            },
            {
                "id": "HIV-05", "domainCode": "PEN", "uraian": "Pemeriksaan hitung CD4 serum",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2]
            },
            {
                "id": "HIV-06", "domainCode": "PEN", "uraian": "Foto Thoraks PA & Tes Cepat Molekuler (TCM) Sputum bila ada batuk/curiga TB",
                "ppa": "DPJP", "tipe": "KONDISIONAL", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2]
            },
            {
                "id": "HIV-07", "domainCode": "GIZ", "uraian": "Skrining gizi awal, penanganan wasting syndrome & diet Tinggi Kalori Tinggi Protein",
                "ppa": "AHLI_GIZI", "tipe": "WAJIB", "isKritis": False, "bobot": 1.0, "jadwal": [1]
            },
            {
                "id": "HIV-08", "domainCode": "EDU", "uraian": "Edukasi gizi & sanitasi makanan higienis (food safety)",
                "ppa": "AHLI_GIZI", "tipe": "JENDELA_WAKTU", "isKritis": False, "bobot": 1.0, "jadwal": [1, 2]
            },
            {
                "id": "HIV-09", "domainCode": "GIZ", "uraian": "Monev asupan nutrisi dan toleransi makan",
                "ppa": "AHLI_GIZI", "tipe": "JENDELA_WAKTU", "isKritis": False, "bobot": 1.0, "jadwal": [4, 5]
            },
            {
                "id": "HIV-10", "domainCode": "FAR", "uraian": "Rekonsiliasi obat & konseling kepatuhan minum obat (Adherence Counseling ≥ 95%)",
                "ppa": "APOTEKER", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 3.0, "jadwal": [1, 6]
            },
            {
                "id": "HIV-11", "domainCode": "FAR", "uraian": "Skrining interaksi obat (DDI) antara ARV dan obat IO (Rifampisin, Flukonazol)",
                "ppa": "APOTEKER", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [2, 3, 4, 5, 6]
            },
            {
                "id": "HIV-12", "domainCode": "OBT", "uraian": "Profilaksis Kotrimoksazol (CPT) bila CD4 < 200 sel/uL atau stadium klinis 3-4",
                "ppa": "DPJP", "tipe": "KONDISIONAL", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2, 3, 4, 5, 6]
            },
            {
                "id": "HIV-13", "domainCode": "OBT", "uraian": "Regimen ARV Lini 1: TDF + 3TC + DTG (Pilihan Utama)",
                "ppa": "DPJP", "tipe": "EKSKLUSIF", "grupEksklusif": "HIV_ARV_REGIMEN", "isKritis": True, "bobot": 3.0, "jadwal": [3, 4, 5, 6]
            },
            {
                "id": "HIV-14", "domainCode": "OBT", "uraian": "Regimen ARV Lini 1: TDF + 3TC + EFV (Alternatif bila ada kontraindikasi DTG)",
                "ppa": "DPJP", "tipe": "EKSKLUSIF", "grupEksklusif": "HIV_ARV_REGIMEN", "isKritis": True, "bobot": 3.0, "jadwal": [3, 4, 5, 6]
            },
            {
                "id": "HIV-15", "domainCode": "EDU", "uraian": "Konseling VCT, penerimaan diri & rujukan ke Poli Perawatan, Dukungan & Pengobatan (PDP)",
                "ppa": "PERAWAT", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 2.0, "jadwal": [2, 3, 4, 5]
            },
            {
                "id": "HIV-16", "domainCode": "OUT", "uraian": "Gejala infeksi oportunistik akut teratasi, toleransi ARV/IO baik, terdaftar di SIHA",
                "ppa": "DPJP", "tipe": "OUTCOME", "isKritis": True, "bobot": 2.0, "jadwal": [6]
            },
            {
                "id": "HIV-17", "domainCode": "OUT", "uraian": "Status keluar hidup & Length of Stay (LOS) ≤ 6 hari",
                "ppa": "DPJP", "tipe": "OUTCOME", "isKritis": True, "bobot": 3.0, "jadwal": [6]
            }
        ]
    },
    {
        "id": "CP-STROKE-NON-004",
        "nomorCp": "CP/SARAF/04/2026",
        "nama": "Stroke Non Perdarahan (Stroke Iskemik / Infark)",
        "versi": "1.0",
        "tanggalBerlaku": "2026-09-01",
        "ksm": "Neurologi",
        "jumlahHariStandar": 6,
        "losTarget": 6,
        "kriteriaInklusi": "Defisit neurologis fokal akut onset < 72 jam, terbukti non-perdarahan pada neuroimaging.",
        "kriteriaEksklusi": "Perdarahan intrakranial (ICH/SAH), TIA (sembuh sempurna <24 jam), kelainan struktural non-vaskular (tumor otak, abses).",
        "kodeIcd10": "I63.9",
        "kodeIcd9": "87.03, 99.10",
        "statusAktif": True,
        "items": [
            {
                "id": "SNP-01", "domainCode": "MED", "uraian": "Asesmen neurologis awal: Skala NIHSS, Skor GCS, onset waktu serangan",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 3.0, "jadwal": [1]
            },
            {
                "id": "SNP-02", "domainCode": "MED", "uraian": "Diagnosis Stroke Iskemik: Trombosis Serebri",
                "ppa": "DPJP", "tipe": "EKSKLUSIF", "grupEksklusif": "STROKE_DX_SUBTYPE", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "SNP-03", "domainCode": "MED", "uraian": "Diagnosis Stroke Iskemik: Emboli Serebri",
                "ppa": "DPJP", "tipe": "EKSKLUSIF", "grupEksklusif": "STROKE_DX_SUBTYPE", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "SNP-04", "domainCode": "MED", "uraian": "Diagnosis Stroke Iskemik: Infark Rekuren",
                "ppa": "DPJP", "tipe": "EKSKLUSIF", "grupEksklusif": "STROKE_DX_SUBTYPE", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "SNP-05", "domainCode": "PEN", "uraian": "CT Scan Kepala Non-Kontras Cito (Golden hour menyingkirkan perdarahan)",
                "ppa": "DPJP", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 3.0, "jadwal": [1]
            },
            {
                "id": "SNP-06", "domainCode": "PEN", "uraian": "Laboratorium Cito: PT, APTT, INR, GDS, Trombosit, Elektrolit",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "SNP-07", "domainCode": "PEN", "uraian": "Profil Lipid (Kolesterol, LDL, HDL, Trigliserida) & Asam Urat",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": False, "bobot": 1.0, "jadwal": [2]
            },
            {
                "id": "SNP-08", "domainCode": "KEP", "uraian": "Asesmen skrining fungsi menelan awal (GUSS / Dysphagia Screen) sebelum asupan oral",
                "ppa": "PERAWAT", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 3.0, "jadwal": [1]
            },
            {
                "id": "SNP-09", "domainCode": "KEP", "uraian": "Posisi elevasi kepala 30 derajat, pemantauan TTV, SaO2, dan GCS per 4 jam",
                "ppa": "PERAWAT", "tipe": "FREKUENSI", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2, 3, 4, 5, 6]
            },
            {
                "id": "SNP-10", "domainCode": "GIZ", "uraian": "Asesmen gizi & pemilihan rute nutrisi (Oral vs Sonde NGT bila disfagia)",
                "ppa": "AHLI_GIZI", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2]
            },
            {
                "id": "SNP-11", "domainCode": "FAR", "uraian": "Rekonsiliasi obat saat admisi & verifikasi riwayat obat rutin pasien",
                "ppa": "APOTEKER", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "SNP-12", "domainCode": "OBT", "uraian": "Terapi Antiplatelet: Aspilet (Aspirin) 80 - 160 mg",
                "ppa": "DPJP", "tipe": "EKSKLUSIF", "grupEksklusif": "STROKE_ANTIPLATELET", "isKritis": True, "bobot": 3.0, "jadwal": [1, 2, 3, 4, 5, 6]
            },
            {
                "id": "SNP-13", "domainCode": "OBT", "uraian": "Terapi Antiplatelet: Clopidogrel 75 mg (Alternatif alergi/intoleransi aspirin)",
                "ppa": "DPJP", "tipe": "EKSKLUSIF", "grupEksklusif": "STROKE_ANTIPLATELET", "isKritis": True, "bobot": 3.0, "jadwal": [1, 2, 3, 4, 5, 6]
            },
            {
                "id": "SNP-14", "domainCode": "OBT", "uraian": "Terapi Antiplatelet: DAPT (Aspirin + Clopidogrel) pada stroke minor / TIA risiko tinggi",
                "ppa": "DPJP", "tipe": "EKSKLUSIF", "grupEksklusif": "STROKE_ANTIPLATELET", "isKritis": True, "bobot": 3.0, "jadwal": [1, 2, 3, 4, 5, 6]
            },
            {
                "id": "SNP-15", "domainCode": "OBT", "uraian": "Statin Intensitas Tinggi: Atorvastatin 20-40 mg / Simvastatin",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2, 3, 4, 5, 6]
            },
            {
                "id": "SNP-16", "domainCode": "OBT", "uraian": "Neuroprotektor (Citicoline / Piracetam)",
                "ppa": "DPJP", "tipe": "OPSIONAL", "isKritis": False, "bobot": 1.0, "jadwal": [1, 2, 3, 4, 5, 6]
            },
            {
                "id": "SNP-17", "domainCode": "REH", "uraian": "Fisioterapi motorik, alih baring per 2 jam & terapi wicara bila afasia",
                "ppa": "FISIOTERAPIS", "tipe": "KONDISIONAL", "isKritis": True, "bobot": 2.0, "jadwal": [2, 3, 4, 5, 6]
            },
            {
                "id": "SNP-18", "domainCode": "FAR", "uraian": "Edukasi obat saat pemberian pertama & rekonsiliasi obat saat pemulangan",
                "ppa": "APOTEKER", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 2.0, "jadwal": [1, 6]
            },
            {
                "id": "SNP-19", "domainCode": "OUT", "uraian": "Skor NIHSS membaik / stabil, bebas komplikasi pneumonia aspirasi & dekubitus",
                "ppa": "DPJP", "tipe": "OUTCOME", "isKritis": True, "bobot": 2.0, "jadwal": [6]
            },
            {
                "id": "SNP-20", "domainCode": "OUT", "uraian": "Status keluar hidup & Length of Stay (LOS) ≤ 6 hari",
                "ppa": "DPJP", "tipe": "OUTCOME", "isKritis": True, "bobot": 3.0, "jadwal": [6]
            }
        ]
    },
    {
        "id": "CP-STROKE-PERD-005",
        "nomorCp": "CP/SARAF/05/2026",
        "nama": "Stroke Perdarahan (Intraserebral / Subaraknoid)",
        "versi": "1.0",
        "tanggalBerlaku": "2026-09-01",
        "ksm": "Neurologi & Bedah Saraf",
        "jumlahHariStandar": 14,
        "losTarget": 14,
        "kriteriaInklusi": "Defisit neurologis fokal akut disertai bukti hiperdensitas perdarahan intrakranial pada neuroimaging.",
        "kriteriaEksklusi": "Perdarahan intrakranial sekunder akibat trauma kapitis berat, ruptur AVM kompleks rujukan bedah khusus.",
        "kodeIcd10": "I61.9, I60.9",
        "kodeIcd9": "87.03, 01.24",
        "statusAktif": True,
        "items": [
            {
                "id": "SP-01", "domainCode": "MED", "uraian": "Asesmen neurologis darurat: Skor GCS, refleks batang otak, diameter & refleks pupil",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 3.0, "jadwal": [1]
            },
            {
                "id": "SP-02", "domainCode": "MED", "uraian": "Diagnosis Stroke Perdarahan: Perdarahan Intraserebral (PIS / ICH)",
                "ppa": "DPJP", "tipe": "EKSKLUSIF", "grupEksklusif": "STROKE_BLEED_DX", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "SP-03", "domainCode": "MED", "uraian": "Diagnosis Stroke Perdarahan: Perdarahan Subaraknoid (PSA / SAH)",
                "ppa": "DPJP", "tipe": "EKSKLUSIF", "grupEksklusif": "STROKE_BLEED_DX", "isKritis": True, "bobot": 2.0, "jadwal": [1]
            },
            {
                "id": "SP-04", "domainCode": "MED", "uraian": "Konsultasi Bedah Saraf (evaluasi operatif evakuasi hematom / pasang EVD)",
                "ppa": "KONSULTAN", "tipe": "KONDISIONAL", "isKritis": True, "bobot": 3.0, "jadwal": [1, 2]
            },
            {
                "id": "SP-05", "domainCode": "PEN", "uraian": "CT Scan Kepala Non-Kontras Cito (Hitung volume perdarahan & pergeseran garis tengah)",
                "ppa": "DPJP", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 3.0, "jadwal": [1]
            },
            {
                "id": "SP-06", "domainCode": "PEN", "uraian": "Skrining koagulopati cito: PT, APTT, INR, Trombosit",
                "ppa": "DPJP", "tipe": "WAJIB", "isKritis": True, "bobot": 3.0, "jadwal": [1]
            },
            {
                "id": "SP-07", "domainCode": "KEP", "uraian": "Monitoring ketat tanda kenaikan TIK, pupil, GCS & EWS per 1-2 jam di Unit Stroke / HCU",
                "ppa": "PERAWAT", "tipe": "FREKUENSI", "isKritis": True, "bobot": 3.0, "jadwal": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]
            },
            {
                "id": "SP-08", "domainCode": "KEP", "uraian": "Protokol pencegahan kenaikan TIK (elevasi kepala 30°, hindari fleksi leher & batuk/mengejan)",
                "ppa": "PERAWAT", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]
            },
            {
                "id": "SP-09", "domainCode": "KEP", "uraian": "Skrining fungsi menelan dan pemasangan sonde NGT bila disfagia / GCS <13",
                "ppa": "PERAWAT", "tipe": "JENDELA_WAKTU", "isKritis": True, "bobot": 3.0, "jadwal": [1, 2]
            },
            {
                "id": "SP-10", "domainCode": "GIZ", "uraian": "Preskripsi nutrisi enteral bertahap via NGT (Energi 25-30 kkal/kgBB, Rendah Garam)",
                "ppa": "AHLI_GIZI", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]
            },
            {
                "id": "SP-11", "domainCode": "FAR", "uraian": "Rekonsiliasi obat & pemantauan target penurunan tekanan darah aman (TDS 140-160 mmHg)",
                "ppa": "APOTEKER", "tipe": "WAJIB", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]
            },
            {
                "id": "SP-12", "domainCode": "OBT", "uraian": "Antihipertensi IV kontinu (Nicardipine / Diltiazem drip) bila TDS > 180 mmHg",
                "ppa": "DPJP", "tipe": "KONDISIONAL", "isKritis": True, "bobot": 3.0, "jadwal": [1, 2, 3]
            },
            {
                "id": "SP-13", "domainCode": "OBT", "uraian": "Manitol 20% infus (Anti-edema serebral) bila ada tanda peningkatan TIK",
                "ppa": "DPJP", "tipe": "KONDISIONAL", "isKritis": True, "bobot": 2.0, "jadwal": [1, 2, 3, 4, 5]
            },
            {
                "id": "SP-14", "domainCode": "OBT", "uraian": "Nimodipine 60 mg per 4 jam (Khusus pencegahan vasospasme pada SAH)",
                "ppa": "DPJP", "tipe": "KONDISIONAL", "isKritis": True, "bobot": 3.0, "jadwal": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]
            },
            {
                "id": "SP-15", "domainCode": "OBT", "uraian": "Antikonvulsan profilaksis (Fenitoin / Levetiracetam) bila ada kejang / perdarahan kortikal",
                "ppa": "DPJP", "tipe": "KONDISIONAL", "isKritis": False, "bobot": 1.0, "jadwal": [1, 2, 3, 4, 5, 6, 7]
            },
            {
                "id": "SP-16", "domainCode": "TIN", "uraian": "Tindakan Kraniotomi dekompresi / Evakuasi hematom / Pemasangan drain EVD",
                "ppa": "DPJP", "tipe": "KONDISIONAL", "isKritis": True, "bobot": 3.0, "jadwal": [1, 2, 3]
            },
            {
                "id": "SP-17", "domainCode": "REH", "uraian": "Alih baring pasif, positioning mencegah kontraktur & fisioterapi dada pasif",
                "ppa": "FISIOTERAPIS", "tipe": "KONDISIONAL", "isKritis": False, "bobot": 1.0, "jadwal": [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]
            },
            {
                "id": "SP-18", "domainCode": "OUT", "uraian": "Kesadaran stabil/membaik, TIK terkontrol, bebas komplikasi ulkus dekubitus",
                "ppa": "DPJP", "tipe": "OUTCOME", "isKritis": True, "bobot": 2.0, "jadwal": [14]
            },
            {
                "id": "SP-19", "domainCode": "OUT", "uraian": "Status keluar hidup & Length of Stay (LOS) ≤ 14 hari",
                "ppa": "DPJP", "tipe": "OUTCOME", "isKritis": True, "bobot": 3.0, "jadwal": [14]
            }
        ]
    }
]

# ==============================================================================
# 3. CP BUILDER & TEMPLATE VALIDATOR
# ==============================================================================

def validate_cp_template(template):
    """
    Validasi aturan CP Builder:
    - Tidak boleh ada item tanpa PPA
    - Grup eksklusif minimal memiliki 2 opsi
    - Harus memiliki nama, nomor CP, jumlah hari standar, dan kode ICD
    """
    errors = []
    if not template.get("nama"):
        errors.append("Nama template Clinical Pathway wajib diisi.")
    if not template.get("nomorCp"):
        errors.append("Nomor dokumen CP wajib diisi.")
    if not template.get("jumlahHariStandar") or int(template["jumlahHariStandar"]) < 1:
        errors.append("Jumlah hari standar rawat minimal 1 hari.")
    
    items = template.get("items", [])
    if not items:
        errors.append("Template CP harus memiliki minimal satu item kegiatan.")
    
    exclusive_groups = {}
    for idx, itm in enumerate(items):
        if not itm.get("ppa"):
            errors.append(f"Item #{idx+1} ('{itm.get('uraian', '')[:30]}') tidak memiliki PPA penanggung jawab.")
        if not itm.get("jadwal") or not isinstance(itm.get("jadwal"), list) or len(itm.get("jadwal")) == 0:
            errors.append(f"Item #{idx+1} tidak memiliki jadwal hari rawat yang valid.")
        
        if itm.get("tipe") == "EKSKLUSIF":
            grp = itm.get("grupEksklusif")
            if not grp:
                errors.append(f"Item eksklusif #{idx+1} wajib mencantumkan nama grupEksklusif.")
            else:
                exclusive_groups[grp] = exclusive_groups.get(grp, 0) + 1

    for grp_name, count in exclusive_groups.items():
        if count < 2:
            errors.append(f"Grup eksklusif '{grp_name}' hanya memiliki {count} pilihan (minimal 2 pilihan).")

    return {
        "isValid": len(errors) == 0,
        "errors": errors
    }

def save_master_templates(templates):
    with open(TEMPLATES_JSON_PATH, "w", encoding="utf-8") as f:
        json.dump(templates, f, indent=2, ensure_ascii=False)
    return TEMPLATES_JSON_PATH

def load_master_templates():
    if os.path.exists(TEMPLATES_JSON_PATH):
        try:
            with open(TEMPLATES_JSON_PATH, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    # fallback to seed
    save_master_templates(SEED_TEMPLATES)
    return SEED_TEMPLATES

# ==============================================================================
# 4. FORMULA LOGIKA AUDIT KEPATUHAN MUTU (BERBOBOT, MENTAH, ADJUSTED, BUNDLE)
# ==============================================================================

def calculate_patient_compliance(enrollment, template):
    """
    Menghitung kepatuhan CP untuk satu episode pasien:
    - Kepatuhan Mentah: Terlaksana / Wajib * 100
    - Kepatuhan Adjusted: Terlaksana / (Wajib - N/A Terjustifikasi) * 100
    - Bundle Kritis: All-or-none untuk item berstatus isKritis == True
    - Kepatuhan per PPA & per Domain
    - Penanganan Pasien Drop-out (hanya dihitung sampai hari terakhir di CP)
    """
    executions = enrollment.get("executions", {})
    variances = enrollment.get("variances", [])
    max_day = enrollment.get("hariTerakhirCp", template.get("jumlahHariStandar", 5))

    total_wajib_scheduled = 0
    total_terlaksana = 0
    total_na_justified = 0
    total_tidak_terlaksana = 0
    total_belum_diaudit = 0

    critical_bundle_passed = True
    critical_items_count = 0
    critical_items_failed = []

    ppa_stats = {}
    domain_stats = {}

    for item in template.get("items", []):
        item_id = item["id"]
        ppa = item.get("ppa", "LAINNYA")
        dom = item.get("domainCode", "UMUM")
        is_kritis = bool(item.get("isKritis", item.get("isCritical", False)))

        if ppa not in ppa_stats:
            ppa_stats[ppa] = {"wajib": 0, "terlaksana": 0, "na": 0}
        if dom not in domain_stats:
            domain_stats[dom] = {"wajib": 0, "terlaksana": 0, "na": 0}

        for day in item.get("jadwal", []):
            if day > max_day:
                continue  # Lewati jika pasien sudah keluar dari CP sebelum hari ini

            key = f"{item_id}_d{day}"
            status = executions.get(key, "BELUM_DIAUDIT")

            # Cek apakah ada varian
            var_match = next((v for v in variances if v.get("itemId") == item_id and v.get("hariKe") == day), None)

            if status == "BELUM_DIAUDIT":
                total_wajib_scheduled += 1
                total_belum_diaudit += 1
            elif status == "N/A":
                # N/A dinilai terjustifikasi jika memiliki varian berjustifikasi / indikasi khusus
                is_justified = var_match.get("isJustified", True) if var_match else True
                if is_justified:
                    total_na_justified += 1
                    ppa_stats[ppa]["na"] += 1
                    domain_stats[dom]["na"] += 1
                    total_wajib_scheduled += 1
                else:
                    # N/A tanpa justifikasi dihitung sebagai TIDAK TERLAKSANA
                    total_wajib_scheduled += 1
                    total_tidak_terlaksana += 1
                    ppa_stats[ppa]["wajib"] += 1
                    domain_stats[dom]["wajib"] += 1
                    if is_kritis:
                        critical_bundle_passed = False
                        critical_items_failed.append(f"{item['uraian'][:35]} (Hari {day})")
            elif status == "TERLAKSANA":
                total_wajib_scheduled += 1
                total_terlaksana += 1
                ppa_stats[ppa]["wajib"] += 1
                ppa_stats[ppa]["terlaksana"] += 1
                domain_stats[dom]["wajib"] += 1
                domain_stats[dom]["terlaksana"] += 1
            elif status == "TIDAK_TERLAKSANA":
                total_wajib_scheduled += 1
                total_tidak_terlaksana += 1
                ppa_stats[ppa]["wajib"] += 1
                domain_stats[dom]["wajib"] += 1
                if is_kritis:
                    critical_bundle_passed = False
                    critical_items_failed.append(f"{item['uraian'][:35]} (Hari {day})")

            if is_kritis:
                critical_items_count += 1

    total_audited = total_terlaksana + total_tidak_terlaksana + total_na_justified
    if total_audited == 0:
        return {
            "totalWajibScheduled": total_wajib_scheduled,
            "totalTerlaksana": 0,
            "totalNaJustified": 0,
            "totalTidakTerlaksana": 0,
            "totalBelumDiaudit": total_belum_diaudit,
            "rawScore": None,
            "adjScore": None,
            "criticalBundlePassed": False,
            "criticalItemsFailed": [],
            "mutuCategory": "BELUM_DIAUDIT",
            "ppaSummary": {},
            "domainSummary": {}
        }

    # Rumus Kepatuhan Mentah: Terlaksana / Item Diaudit (termasuk N/A)
    raw_denom = total_audited
    raw_score = round((total_terlaksana / raw_denom * 100), 1) if raw_denom > 0 else 0.0

    # Rumus Kepatuhan Adjusted: Terlaksana / (Item Diaudit - N/A Terjustifikasi)
    adj_denom = total_audited - total_na_justified
    adj_score = round((total_terlaksana / adj_denom * 100), 1) if adj_denom > 0 else 100.0

    # Kategori Ambang Mutu
    if adj_score >= 80.0 and critical_bundle_passed:
        mutu_category = "HIJAU"  # Memenuhi standar mutu
    elif adj_score >= 70.0:
        mutu_category = "KUNING"  # Peringatan / Perlu Evaluasi
    else:
        mutu_category = "MERAH"  # Substandar / Wajib Audit

    # Hitung persentase per PPA (hanya pada item diaudit)
    ppa_summary = {}
    for p, val in ppa_stats.items():
        v_adj_den = val["wajib"]
        if v_adj_den == 0 and val["na"] == 0:
            continue
        pct = round((val["terlaksana"] / v_adj_den * 100), 1) if v_adj_den > 0 else 100.0
        ppa_summary[p] = {
            "terlaksana": val["terlaksana"],
            "wajib": val["wajib"],
            "na": val["na"],
            "compliancePct": pct
        }

    # Hitung persentase per Domain (hanya pada item diaudit)
    domain_summary = {}
    for d, val in domain_stats.items():
        d_adj_den = val["wajib"]
        if d_adj_den == 0 and val["na"] == 0:
            continue
        pct = round((val["terlaksana"] / d_adj_den * 100), 1) if d_adj_den > 0 else 100.0
        domain_summary[d] = {
            "terlaksana": val["terlaksana"],
            "wajib": val["wajib"],
            "na": val["na"],
            "compliancePct": pct
        }

    return {
        "totalWajibScheduled": total_wajib_scheduled,
        "totalTerlaksana": total_terlaksana,
        "totalNaJustified": total_na_justified,
        "totalTidakTerlaksana": total_tidak_terlaksana,
        "totalBelumDiaudit": total_belum_diaudit,
        "rawScore": raw_score,
        "adjScore": adj_score,
        "criticalBundlePassed": critical_bundle_passed,
        "criticalItemsFailed": critical_items_failed,
        "mutuCategory": mutu_category,
        "ppaSummary": ppa_summary,
        "domainSummary": domain_summary
    }

# ==============================================================================
# ==============================================================================

def evaluate_full_aspect_compliance(episode, template):
    """
    Evaluasi kepatuhan holistik per pasien/rekam medis terhadap 6 aspek Clinical Pathway resmi:
    1. Aspek Kontrol Lama Rawat (LOS Control):
       - Pasien aktif: hari rawat berjalan <= target LOS CP.
       - Pasien pulang: lama rawat riil <= target LOS CP.
    2. Aspek Pemeriksaan Diagnostik & Penunjang (Domain PEN):
       - Evaluasi pemenuhan lab (GDS serial, profil ginjal, urinalisis) & radiologi/EKG.
       - Skor pemenuhan >= 80% dan tidak ada item penunjang kritis yang terlewat.
    3. Aspek Terapi Medikamentosa & Farmasi (Domain OBT, FAR, TIN, TNK):
       - Terapi obat utama (Insulin, Antihipertensi, Koreksi cairan, Prosedur) tepat waktu.
       - Skor pemenuhan >= 80% dan tidak ada item medikasi esensial yang gagal diberikan.
    4. Aspek Asuhan Medis & Keperawatan (Domain MED, KEP):
       - Asesmen awal DPJP, Visite harian DPJP, Asuhan keperawatan 3 shift, Balans cairan 24 jam.
       - Skor pemenuhan >= 80%.
    5. Aspek Asesmen & Diet Nutrisi Gizi (Domain GIZ):
       - Skrining/asesmen gizi awal, edukasi diet khusus pada hari 1-2, dan monev asupan nutrisi.
       - Skor pemenuhan >= 80%.
    6. Aspek Edukasi & Discharge Planning (Domain EDU, OUT, REH):
       - Edukasi penyakit komplikasi, edukasi obat pulang, serta kriteria luaran pemulangan terencana.
       - Skor pemenuhan >= 80%.
       
    Definisi Status Nominator:
    Pasien berstatus NOMINATOR (Patuh Paripurna) jika dan hanya jika ke-6 aspek di atas bernilai SESUAI (100% lolos aspek)
    dan criticalBundlePassed bernilai True.
    Jika salah satu aspek tidak sesuai, pasien berstatus NON_NOMINATOR (Kepatuhan Parsial / Deviasi).
    """
    los_real = int(episode.get("realLos", 1))
    target_los = int(template.get("losTarget", 7))
    is_active = (episode.get("statusEnrollment") == "AKTIF")
    
    los_compliant = (los_real <= target_los)
    los_details = f"Lama rawat {los_real} hari {'(aktif berjalan)' if is_active else '(selesai)'} ≤ Target LOS {target_los} hari" if los_compliant else f"Lama rawat {los_real} hari melebihi Target LOS {target_los} hari (Deviasi LOS)"
    
    executions = episode.get("executions", {})
    variances = episode.get("variances", [])
    hari_terakhir = episode.get("hariTerakhirCp", template.get("jumlahHariStandar", 5))
    
    def eval_group(domain_codes, aspect_name, aspect_code):
        items = [itm for itm in template.get("items", []) if itm.get("domainCode") in domain_codes]
        if not items:
            return {
                "aspectCode": aspect_code,
                "aspectName": aspect_name,
                "isCompliant": True,
                "score": 100.0,
                "details": f"Tidak ada item khusus {aspect_name} pada dokumen CP ini (N/A)",
                "scheduled": 0,
                "terlaksana": 0,
                "naJustified": 0,
                "itemsSummary": []
            }
        
        wajib = 0
        terlaksana = 0
        na_justified = 0
        audited = 0
        items_summary = []
        for itm in items:
            for d in itm.get("jadwal", []):
                if d > hari_terakhir:
                    continue
                wajib += 1
                key = f"{itm['id']}_d{d}"
                st = executions.get(key, "BELUM_DIAUDIT")
                if st == "TERLAKSANA":
                    terlaksana += 1
                    audited += 1
                    items_summary.append(f"✓ {itm['uraian'][:38]} (H{d})")
                elif st == "N/A":
                    na_justified += 1
                    audited += 1
                elif st == "TIDAK_TERLAKSANA":
                    audited += 1
                    items_summary.append(f"✗ {itm['uraian'][:38]} (H{d}) - Tidak Terlaksana")
                else:
                    items_summary.append(f"○ {itm['uraian'][:38]} (H{d}) - Belum Diaudit")

        if audited == 0:
            return {
                "aspectCode": aspect_code,
                "aspectName": aspect_name,
                "isCompliant": None,
                "score": None,
                "details": f"Belum diaudit ({wajib} item terjadwal)",
                "scheduled": wajib,
                "terlaksana": 0,
                "naJustified": 0,
                "audited": 0,
                "itemsSummary": items_summary[:5]
            }

        adj_den = wajib - na_justified
        score = round((terlaksana / adj_den * 100), 1) if adj_den > 0 else 100.0
        is_comp = (score >= 80.0)
        return {
            "aspectCode": aspect_code,
            "aspectName": aspect_name,
            "isCompliant": is_comp,
            "score": score,
            "details": f"{terlaksana}/{adj_den} item terpenuhi ({score}%)",
            "scheduled": wajib,
            "terlaksana": terlaksana,
            "naJustified": na_justified,
            "audited": audited,
            "itemsSummary": items_summary[:5]
        }
        
    aspek_diag = eval_group(["PEN"], "Pemeriksaan Diagnostik & Penunjang", "PEN")
    aspek_terapi = eval_group(["OBT", "FAR", "TIN", "TNK"], "Terapi Medikamentosa & Farmasi", "OBT")
    aspek_kep = eval_group(["MED", "KEP"], "Asuhan Medis & Keperawatan", "KEP")
    aspek_gizi = eval_group(["GIZ"], "Asesmen & Edukasi Nutrisi Gizi", "GIZ")
    aspek_edu = eval_group(["EDU", "OUT", "REH"], "Edukasi & Discharge Planning", "EDU")
    
    aspects = {
        "los": {
            "aspectCode": "LOS",
            "aspectName": "Kontrol Lama Rawat (LOS)",
            "isCompliant": los_compliant,
            "score": 100.0 if los_compliant else 0.0,
            "realLos": los_real,
            "targetLos": target_los,
            "details": los_details
        },
        "diagnostik": aspek_diag,
        "terapi": aspek_terapi,
        "keperawatan": aspek_kep,
        "nutrisi": aspek_gizi,
        "discharge": aspek_edu
    }
    
    compliant_count = sum(1 for a in aspects.values() if a["isCompliant"] is True)
    audited_aspects_count = sum(1 for a in aspects.values() if a["isCompliant"] is not None)
    total_aspects = len(aspects)
    bundle_ok = episode.get("compliance", {}).get("criticalBundlePassed", False)

    # Nominator hanya True jika seluruh 6 aspek sudah diaudit dan patuh serta bundle kritis lolos
    is_nominator = (audited_aspects_count == total_aspects) and (compliant_count == total_aspects) and bundle_ok

    deviations = []
    if not los_compliant:
        deviations.append(f"LOS melebihi target ({los_real} hari > {target_los} hari)")
    if aspek_diag["isCompliant"] is False:
        deviations.append(f"Diagnostik substandar ({aspek_diag['score']}%)")
    elif aspek_diag["isCompliant"] is None:
        deviations.append("Diagnostik belum diaudit")
    if aspek_terapi["isCompliant"] is False:
        deviations.append(f"Terapi belum lengkap ({aspek_terapi['score']}%)")
    elif aspek_terapi["isCompliant"] is None:
        deviations.append("Terapi belum diaudit")
    if aspek_kep["isCompliant"] is False:
        deviations.append(f"Asuhan keperawatan/medis belum lengkap ({aspek_kep['score']}%)")
    elif aspek_kep["isCompliant"] is None:
        deviations.append("Asuhan keperawatan/medis belum diaudit")
    if aspek_gizi["isCompliant"] is False:
        deviations.append(f"Asuhan gizi belum terpenuhi ({aspek_gizi['score']}%)")
    elif aspek_gizi["isCompliant"] is None:
        deviations.append("Asuhan gizi belum diaudit")
    if aspek_edu["isCompliant"] is False:
        deviations.append(f"Edukasi/discharge belum lengkap ({aspek_edu['score']}%)")
    elif aspek_edu["isCompliant"] is None:
        deviations.append("Edukasi/discharge belum diaudit")
    if audited_aspects_count > 1 and not bundle_ok:
        deviations.append("Item kritis mandatory CP terlewat")
        
    return {
        "isNominator": is_nominator,
        "nominatorStatus": "NOMINATOR_PATUH_PENUH" if is_nominator else "NON_NOMINATOR_PARSIAL",
        "nominatorBadgeText": "NOMINATOR (SESUAI SELURUH ASPEK)" if is_nominator else "NON-NOMINATOR (DEVIASI)",
        "compliantAspectsCount": compliant_count,
        "totalAspects": total_aspects,
        "aspectsScorePct": round((compliant_count / total_aspects * 100), 1),
        "aspects": aspects,
        "deviations": deviations,
        "summaryText": "Sesuai CP pada seluruh 6 aspek pelayanan (LOS, Diagnostik, Terapi, Keperawatan, Gizi, Discharge)" if is_nominator else f"Belum memenuhi seluruh aspek ({len(deviations)} aspek deviasi: {', '.join(deviations)})"
    }


# 4.1 ENGINE PENAPISAN DIAGNOSIS & DENOMINATOR KLINIS RESMI
# ==============================================================================

def match_clinical_pathway_diagnosis(diag):
    """
    Penapisan diagnosis klinis pasien berdasarkan 5 Clinical Pathway resmi RSUD dr. Soedarso.
    Hanya pasien dengan diagnosa medis yang cocok yang dimasukkan ke dalam DENOMINATOR CP.
    Pasien lain dieksklusi dengan alasan ilmiah terdokumentasi.
    
    Returns: (matched_template_id or None, cp_nama or None, reason_string)
    """
    if not diag:
        return None, None, "Eksklusi: Tidak ada data diagnosa medis di lembar sensus"
        
    text = str(diag).lower().strip()
    
    # 1. CA MAMMAE / KANKER PAYUDARA (ICD-10 C50.-)
    if re.search(r'(?:ca\s*mammae|kanker\s*payudara|carcinoma\s*mammae|neoplasma\s*mammae|tumor\s*mammae)', text):
        return 'CP-MAMMAE-001', 'Kanker Payudara (CA Mammae) Stadium I–II (Bedah Elektif)', 'Inklusi: Diagnosa sesuai Clinical Pathway Kanker Payudara (ICD-10 C50)'
        
    # 2. HIV / AIDS (ICD-10 B20)
    if re.search(r'\b(?:hiv|aids|b20)\b', text):
        return 'CP-HIV-003', 'Human Immunodeficiency Virus (HIV / AIDS)', 'Inklusi: Diagnosa sesuai Clinical Pathway HIV/AIDS (ICD-10 B20)'
        
    # 3. STROKE PERDARAHAN (ICD-10 I61.9, I60.9)
    if re.search(r'\b(?:ich|ivh|sah|stroke\s*p(?:erdarahan|is|ha)|stroke\s*hemor(?:a|o)gik|perdarahan\s*intra\s*serebral|perdarahan\s*subaraknoid)\b', text):
        if 'sequele' in text or 'sekuele' in text or 'lama' in text:
            return None, None, 'Eksklusi: Riwayat / sekuele stroke lama (Bukan episode stroke akut CP)'
        return 'CP-STROKE-PERD-005', 'Stroke Perdarahan (Intraserebral / Subaraknoid)', 'Inklusi: Diagnosa sesuai Clinical Pathway Stroke Perdarahan (ICD-10 I61/I60)'
        
    # 4. STROKE NON PERDARAHAN (ICD-10 I63.9)
    if re.search(r'\b(?:stroke\s*non\s*perdarahan|stroke\s*iskemik|stroke\s*infark|cva\s*infark|infark\s*serebri)\b', text):
        if 'sequele' in text or 'sekuele' in text or 'lama' in text:
            return None, None, 'Eksklusi: Riwayat / sekuele stroke lama (Bukan episode stroke akut CP)'
        return 'CP-STROKE-NON-004', 'Stroke Non Perdarahan (Iskemik / Infark)', 'Inklusi: Diagnosa sesuai Clinical Pathway Stroke Non Perdarahan (ICD-10 I63.9)'
        
    if re.search(r'\b(?:stroke|cva)\b', text) and ('sequele' in text or 'sekuele' in text):
        return None, None, 'Eksklusi: Riwayat / sekuele stroke lama (Bukan episode akut CP)'
        
    # 5. DM TIPE II DENGAN KOMPLIKASI CKD (ICD-10 E11.22)
    has_dm = bool(re.search(r'\b(?:dm|diabetes|hhs|kad|ketoasidosis|hiperglikemi|t2dm|gds\s*tinggi)\b', text))
    has_ckd = bool(re.search(r'(?:ckd|gagal\s*ginjal|dkd|diabetic\s*kidney|nefro|hemodialisis|\bhd\b)', text))
    
    if has_dm and has_ckd:
        return 'CP-DMCKD-002', 'Diabetes Melitus Tipe II dengan Komplikasi CKD', 'Inklusi: Diagnosa sesuai Clinical Pathway DM Tipe II + CKD (ICD-10 E11.22)'
        
    if has_dm and not has_ckd:
        return None, None, 'Eksklusi: DM Tipe II tanpa komplikasi CKD/DKD (Dokumen CP khusus DM Tipe II dengan komplikasi CKD)'
        
    if has_ckd and not has_dm:
        return None, None, 'Eksklusi: CKD tanpa Diabetes Mellitus (Dokumen CP khusus DM Tipe II dengan komplikasi CKD)'
        
    return None, None, 'Eksklusi: Diagnosa medis tidak tercakup dalam 5 Clinical Pathway resmi RSUD dr. Soedarso'


def classify_exclusion_category(reason):
    """
    Mengelompokkan alasan eksklusi pasien ke dalam 4 kategori ilmiah baku mutu RSUD dr. Soedarso.
    """
    if not reason:
        return 'NON_CP_DIAGNOSA_LAIN', 'Diagnosa Medis Lain (Belum Ada Dokumen CP Resmi)', '#dc2626'
    if 'CKD tanpa Diabetes' in reason:
        return 'CKD_NON_DM', 'CKD / Gagal Ginjal tanpa Diabetes Mellitus', '#ef4444'
    if 'DM Tipe II tanpa komplikasi CKD' in reason:
        return 'DM_NON_CKD', 'DM Tipe II tanpa Komplikasi CKD/DKD', '#f59e0b'
    if 'stroke lama' in reason or 'sekuele' in reason:
        return 'STROKE_SEQUELE_LAMA', 'Sekuele / Riwayat Stroke Lama (Non-Akut)', '#64748b'
    return 'NON_CP_DIAGNOSA_LAIN', 'Diagnosa Medis Lain (Belum Ada Dokumen CP Resmi)', '#dc2626'


def screen_spreadsheet_patients(recent_days=None, today_data=None, templates=None, simrs_enrichment=None):
    """
    Melakukan audit penapisan seluruh data pasien dari spreadsheet Ruang Kakap
    dari tab awal (3 November 2026) hingga tab terakhir yang tersedia, dan
    menyinkronkan temuan diagnosa ICD-10 / bukti audit SIMRS bila tersedia.
    """
    if not recent_days and not today_data:
        dash_path = os.path.join(CURRENT_DIR, "dashboard_data.json")
        if os.path.exists(dash_path):
            try:
                with open(dash_path, "r", encoding="utf-8") as f:
                    dash = json.load(f)
                    recent_days = dash.get("recentDays", {})
                    today_data = dash.get("today", {})
            except Exception as e:
                print(f"[WARN] Failed to load dashboard_data.json in screen_spreadsheet_patients: {e}")

    if not templates:
        templates = load_master_templates()

    tmpl_map = {t["id"]: t for t in templates}

    # --------------------------------------------------------------------------
    # 1. PENAPISAN SELURUH TAB SPREADSHEET (3 NOV 2026 S/D TAB TERAKHIR)
    # --------------------------------------------------------------------------
    unique_map = {}
    all_observations = []
    daily_breakdown = []

    rd_keys = sorted(recent_days.keys()) if isinstance(recent_days, dict) else []

    for dt in rd_keys:
        day_obj = recent_days[dt]
        day_pts = [p for p in day_obj.get("patients", []) if not p.get("isEmpty")]
        inc_day = 0
        exc_day = 0

        for p in day_pts:
            raw_name = (p.get("name") or "").strip()
            raw_mr = (p.get("mrNo") or "").strip()

            # Normalisasi nomor RM dari string nama jika kosong (cth: "Ny. Vina 00171527")
            m = re.search(r'00\d{5,6}', raw_name)
            if m and not raw_mr:
                raw_mr = m.group(0)

            key = raw_mr if (raw_mr and len(raw_mr) >= 5) else raw_name.upper()
            diag = (p.get("diagnosis") or "").strip()
            cpid, cpname, reason = match_clinical_pathway_diagnosis(diag)

            los_val = 1
            try:
                los_val = int(p.get("los", 1))
            except (ValueError, TypeError):
                los_val = 1

            obs = {
                "date": dt,
                "bed": p.get("bed"),
                "name": raw_name,
                "mrNo": raw_mr or f"RM-K-{p.get('bed')}",
                "diagnosis": diag,
                "doctor": p.get("doctor", "-"),
                "los": los_val,
                "gender": p.get("gender", "L"),
                "age": p.get("age", 50),
                "status": "INCLUDED" if cpid else "EXCLUDED",
                "cpId": cpid,
                "cpNama": cpname or (tmpl_map[cpid]["nama"] if cpid in tmpl_map else None),
                "reason": reason
            }
            all_observations.append(obs)

            if cpid:
                inc_day += 1
            else:
                exc_day += 1

            if key not in unique_map:
                unique_map[key] = {
                    "key": key,
                    "mrNo": raw_mr or f"RM-K-{p.get('bed')}",
                    "name": raw_name,
                    "bedLatest": p.get("bed"),
                    "doctor": p.get("doctor", "-"),
                    "admissionDate": p.get("admissionDate") or dt,
                    "datesSeen": [dt],
                    "daysInWard": 1,
                    "diagnoses": [diag] if diag else [],
                    "status": "INCLUDED" if cpid else "EXCLUDED",
                    "cpId": cpid,
                    "cpNama": cpname or (tmpl_map[cpid]["nama"] if cpid in tmpl_map else None),
                    "reason": reason,
                    "losLatest": los_val,
                    "gender": p.get("gender", "L"),
                    "age": p.get("age", 50)
                }
            else:
                if dt not in unique_map[key]["datesSeen"]:
                    unique_map[key]["datesSeen"].append(dt)
                    unique_map[key]["daysInWard"] += 1
                unique_map[key]["bedLatest"] = p.get("bed")
                unique_map[key]["losLatest"] = los_val
                if diag and diag not in unique_map[key]["diagnoses"]:
                    unique_map[key]["diagnoses"].append(diag)
                # Jika diagnosa terbaru lolos CP sedangkan sebelumnya belum
                if not unique_map[key]["cpId"] and cpid:
                    unique_map[key]["cpId"] = cpid
                    unique_map[key]["cpNama"] = cpname or (tmpl_map[cpid]["nama"] if cpid in tmpl_map else None)
                    unique_map[key]["reason"] = reason
                    unique_map[key]["status"] = "INCLUDED"

        cov_day = round(inc_day / len(day_pts) * 100, 1) if day_pts else 0.0
        daily_breakdown.append({
            "date": dt,
            "total": len(day_pts),
            "included": inc_day,
            "excluded": exc_day,
            "coveragePct": cov_day
        })

    # Integrasi penapisan & bukti ICD-10 resmi SIMRS (menambah kandidat yang tepat & mengeksplisitkan eksklusi)
    if simrs_enrichment:
        cp_audits = simrs_enrichment.get("cpAudits", []) or []
        cp_exclusions = simrs_enrichment.get("cpExclusions", []) or []
        cp_by_mr = {c.get("mrHash"): c for c in cp_audits if c.get("mrHash")}
        cp_by_nm = {c.get("nameHash"): c for c in cp_audits if c.get("nameHash")}
        exc_by_mr = {c.get("mrHash"): c for c in cp_exclusions if c.get("mrHash")}
        exc_by_nm = {c.get("nameHash"): c for c in cp_exclusions if c.get("nameHash")}

        matched_simrs_ids = set()
        # Urutkan agar entri dengan No. RM valid (8 digit) diproses lebih dulu
        ordered_pts = sorted(
            unique_map.values(),
            key=lambda x: 0 if re.match(r'^00\d{5,6}$', re.sub(r'\D', '', str(x.get("mrNo") or ""))) else 1
        )
        for pt in ordered_pts:
            mh = _simrs_hash_mr(pt.get("mrNo"))
            nh = _simrs_hash_name(pt.get("name"))
            if mh:
                pt["mrHash"] = mh
            if nh:
                pt["nameHash"] = nh

            sim_cp = cp_by_mr.get(mh) or cp_by_nm.get(nh)
            sim_exc = exc_by_mr.get(mh) or exc_by_nm.get(nh)
            if sim_cp:
                ep_sid = sim_cp.get("episodeId")
                if ep_sid in matched_simrs_ids:
                    pt["status"] = "EXCLUDED"
                    pt["cpId"] = None
                    pt["cpNama"] = None
                    pt["reason"] = "Duplikasi Pasien Unik (sudah terhitung pada entri No. RM utama)"
                    continue
                matched_simrs_ids.add(ep_sid)
                pt["status"] = "INCLUDED"
                pt["cpId"] = sim_cp.get("templateId")
                pt["cpNama"] = sim_cp.get("cpNama") or (tmpl_map[sim_cp.get("templateId")]["nama"] if sim_cp.get("templateId") in tmpl_map else None)
                pt["reason"] = sim_cp.get("inclusionReason") or pt["reason"]
                pt["losLatest"] = sim_cp.get("losRuangan") or pt.get("losLatest", 1)
                pt["simrsAudit"] = sim_cp
                if sim_cp.get("mrHash"):
                    pt["mrHash"] = sim_cp["mrHash"]
                if sim_cp.get("diagnosisOfficial") and sim_cp["diagnosisOfficial"] != "-":
                    pt["diagnosisOfficial"] = sim_cp["diagnosisOfficial"]
            elif sim_exc and mh not in cp_by_mr:
                pt["status"] = "EXCLUDED"
                pt["cpId"] = None
                pt["cpNama"] = None
                pt["reason"] = sim_exc.get("reason") or pt["reason"]

        # Tambahkan episode CP SIMRS yang belum tercatat di spreadsheet (jika ada)
        for sim_cp in cp_audits:
            if sim_cp.get("episodeId") in matched_simrs_ids:
                continue
            key_s = sim_cp.get("mrHash") or sim_cp.get("episodeId")
            unique_map[key_s] = {
                "key": key_s,
                "mrNo": sim_cp.get("mrMasked", "-"),
                "name": sim_cp.get("nameMasked", "-"),
                "mrHash": sim_cp.get("mrHash", ""),
                "nameHash": sim_cp.get("nameHash", ""),
                "bedLatest": sim_cp.get("bed", "-"),
                "doctor": sim_cp.get("dpjp", "-"),
                "admissionDate": sim_cp.get("tglMasukIso") or (rd_keys[-1] if rd_keys else "-"),
                "datesSeen": [sim_cp.get("tglKeluarIso") or sim_cp.get("tglMasukIso") or (rd_keys[-1] if rd_keys else "-")],
                "daysInWard": sim_cp.get("losRuangan") or 1,
                "diagnoses": [sim_cp.get("diagnosisOfficial") or "-"],
                "status": "INCLUDED",
                "cpId": sim_cp.get("templateId"),
                "cpNama": sim_cp.get("cpNama"),
                "reason": sim_cp.get("inclusionReason"),
                "losLatest": sim_cp.get("losRuangan") or 1,
                "gender": "-",
                "age": "",
                "simrsAudit": sim_cp,
                "diagnosisOfficial": sim_cp.get("diagnosisOfficial"),
            }

    # Klasifikasikan kategori eksklusi untuk seluruh pasien unik eksklusi
    for pt in unique_map.values():
        pt["diagnosisSpreadsheet"] = " | ".join(pt["diagnoses"]) if pt["diagnoses"] else "-"
        if pt["status"] == "EXCLUDED":
            cat_code, cat_label, cat_color = classify_exclusion_category(pt["reason"])
            pt["exclusionCategory"] = cat_code
            pt["exclusionCategoryLabel"] = cat_label
            pt["exclusionCategoryColor"] = cat_color

    unique_list = list(unique_map.values())
    inc_unique = [p for p in unique_list if p["status"] == "INCLUDED"]
    exc_unique = [p for p in unique_list if p["status"] == "EXCLUDED"]

    # Ringkasan per Kategori Eksklusi
    exc_summary = {}
    for p in exc_unique:
        cat = p["exclusionCategory"]
        if cat not in exc_summary:
            exc_summary[cat] = {
                "category": cat,
                "label": p["exclusionCategoryLabel"],
                "color": p["exclusionCategoryColor"],
                "count": 0,
                "patients": []
            }
        exc_summary[cat]["count"] += 1
        exc_summary[cat]["patients"].append({
            "mrNo": p["mrNo"],
            "name": p["name"],
            "bed": p["bedLatest"],
            "datesSeen": p["datesSeen"],
            "diagnosis": p["diagnosisSpreadsheet"]
        })

    for cat, v in exc_summary.items():
        v["pct"] = round(v["count"] / len(exc_unique) * 100, 1) if exc_unique else 0.0

    # Ringkasan per Dokumen CP
    per_cp_summary = {}
    for tmpl in templates:
        cid = tmpl["id"]
        pts_in_cp = [p for p in inc_unique if p["cpId"] == cid]
        per_cp_summary[cid] = {
            "templateId": cid,
            "nama": tmpl["nama"],
            "kodeIcd10": tmpl.get("kodeIcd10", "-"),
            "uniqueCount": len(pts_in_cp),
            "pctOfIncluded": round(len(pts_in_cp) / len(inc_unique) * 100, 1) if inc_unique else 0.0,
            "pctOfTotal": round(len(pts_in_cp) / len(unique_list) * 100, 1) if unique_list else 0.0,
            "patients": [{
                "mrNo": p["mrNo"],
                "name": p["name"],
                "bed": p["bedLatest"],
                "datesSeen": p["datesSeen"],
                "diagnosis": p["diagnosisSpreadsheet"],
                "reason": p["reason"]
            } for p in pts_in_cp]
        }

    # --------------------------------------------------------------------------
    # 2. PENAPISAN PASIEN SENSUS HARI INI (AKTIF SAAT INI)
    # --------------------------------------------------------------------------
    today_pts = [p for p in (today_data.get("patients", []) if today_data else []) if not p.get("isEmpty")]
    today_included = []
    today_excluded = []
    today_per_cp = {t["id"]: 0 for t in templates}

    for p in today_pts:
        raw_name = (p.get("name") or "").strip()
        raw_mr = (p.get("mrNo") or "").strip()
        m = re.search(r'00\d{5,6}', raw_name)
        if m and not raw_mr:
            raw_mr = m.group(0)

        diag = (p.get("diagnosis") or "").strip()
        cpid, cpname, reason = match_clinical_pathway_diagnosis(diag)
        if simrs_enrichment:
            mh_t = _simrs_hash_mr(raw_mr)
            nh_t = _simrs_hash_name(raw_name)
            sim_cp_t = next((c for c in simrs_enrichment.get("cpAudits", []) if (mh_t and c.get("mrHash") == mh_t) or (nh_t and c.get("nameHash") == nh_t)), None)
            sim_exc_t = next((c for c in simrs_enrichment.get("cpExclusions", []) if (mh_t and c.get("mrHash") == mh_t) or (nh_t and c.get("nameHash") == nh_t)), None)
            if sim_cp_t:
                cpid = sim_cp_t.get("templateId")
                cpname = sim_cp_t.get("cpNama")
                reason = sim_cp_t.get("inclusionReason") or reason
            elif sim_exc_t:
                cpid, cpname, reason = None, None, sim_exc_t.get("reason") or reason

        los_val = 1
        try:
            los_val = int(p.get("los", 1))
        except (ValueError, TypeError):
            los_val = 1

        record = {
            "bed": p.get("bed"),
            "name": raw_name,
            "mrNo": raw_mr or f"RM-K-{p.get('bed')}",
            "diagnosis": diag,
            "doctor": p.get("doctor", "-"),
            "los": los_val,
            "gender": p.get("gender", "L"),
            "age": p.get("age", 50),
            "admissionDate": p.get("admissionDate") or (today_data.get("date", "2026-11-06") if today_data else "2026-11-06"),
            "date": today_data.get("date", "2026-11-06") if today_data else "2026-11-06"
        }
        if cpid:
            record["cpId"] = cpid
            record["cpNama"] = cpname or (tmpl_map[cpid]["nama"] if cpid in tmpl_map else None)
            record["status"] = "INCLUDED"
            record["inclusionReason"] = reason
            today_included.append(record)
            today_per_cp[cpid] += 1
        else:
            record["status"] = "EXCLUDED"
            record["exclusionReason"] = reason
            today_excluded.append(record)

    total_today = len(today_pts)
    inc_today = len(today_included)
    exc_today = len(today_excluded)
    cov_pct_today = round(inc_today / total_today * 100, 1) if total_today > 0 else 0.0

    spreadsheet_range_str = f"{rd_keys[0]} s/d {rd_keys[-1]} ({len(rd_keys)} Tab Sensus Spreadsheet)" if rd_keys else "3 Nov - 6 Nov 2026"

    return {
        "allTabs": {
            "spreadsheetRange": spreadsheet_range_str,
            "dates": rd_keys,
            "totalObservations": len(all_observations),
            "observationsIncludedCount": sum(d["included"] for d in daily_breakdown),
            "observationsExcludedCount": sum(d["excluded"] for d in daily_breakdown),
            "totalUniquePatients": len(unique_list),
            "uniqueIncludedCount": len(inc_unique),
            "uniqueExcludedCount": len(exc_unique),
            "uniqueCoveragePct": round(len(inc_unique) / len(unique_list) * 100, 1) if unique_list else 0.0,
            "perCpSummary": per_cp_summary,
            "exclusionCategoriesSummary": exc_summary,
            "dailyBreakdown": daily_breakdown,
            "uniquePatientsList": unique_list,
            "includedPatients": inc_unique,
            "excludedPatients": exc_unique
        },
        "today": {
            "totalInpatients": total_today,
            "denominatorIncluded": inc_today,
            "totalExcluded": exc_today,
            "wardCoveragePct": cov_pct_today,
            "perCpDenominator": today_per_cp,
            "includedPatients": today_included,
            "excludedPatients": today_excluded
        },
        "historical": {
            "totalRecords": len(all_observations),
            "uniqueIncludedCount": len(inc_unique),
            "totalExcludedRecords": len(all_observations) - sum(d["included"] for d in daily_breakdown),
            "perCpDenominator": {t["id"]: sum(1 for p in inc_unique if p.get("cpId") == t["id"]) for t in templates},
            "includedPatients": inc_unique,
            "sampleExcluded": exc_unique
        }
    }


def build_real_patient_episodes(included_patients, templates, latest_date=None):
    """
    Mengonversi data pasien asli dari spreadsheet/SIMRS yang lolos kriteria inklusi CP
    menjadi episode audit mutu berbasis bukti klinis SIMRS (atau belum diaudit jika belum tersedia).
    """
    real_episodes = []
    tmpl_dict = {t["id"]: t for t in templates}

    for p in included_patients:
        tmpl = tmpl_dict.get(p.get("cpId"))
        if not tmpl:
            continue

        sim = p.get("simrsAudit")
        bed = (sim.get("bed") if sim else None) or p.get("bed") or p.get("bedLatest") or "-"
        dt = p.get("date") or (p.get("datesSeen")[-1] if p.get("datesSeen") else (latest_date or ""))
        ep_id = sim.get("episodeId") if sim else f"EP-REAL-{bed}-{str(dt).replace('-', '')}"
        std_days = tmpl["jumlahHariStandar"]

        if sim:
            current_los = int(sim.get("losRuangan") or p.get("losLatest") or 1)
            hari_terakhir = int(sim.get("hariTerakhirCp") or min(current_los, std_days))
            executions = dict(sim.get("executions") or {})
            variances = list(sim.get("variances") or [])
            status_enr = sim.get("statusEnrollment") or ("AKTIF" if latest_date and str(dt) == str(latest_date) else "SELESAI")
            tgl_masuk = sim.get("tglMasukIso") or p.get("admissionDate") or str(dt)
            tgl_keluar = sim.get("tglKeluarIso")
            cara_keluar = sim.get("caraKeluar")
            icd10_codes = sim.get("icd10Codes") or []
            diag_official = sim.get("diagnosisOfficial") or p.get("diagnosisSpreadsheet") or "-"
            audit_src = sim.get("auditSource") or "SIMRS_TERVERIFIKASI"
            sim_ev = sim.get("simrsEvidence")
            mr_hash = sim.get("mrHash") or p.get("mrHash") or _simrs_hash_mr(p.get("mrNo"))
        else:
            current_los = int(p.get("los") or p.get("losLatest") or 1)
            hari_terakhir = min(current_los, std_days)
            executions = {}
            variances = []
            is_active_today = bool(latest_date and str(dt) == str(latest_date))
            status_enr = "AKTIF" if is_active_today else "SELESAI"
            tgl_masuk = p.get("admissionDate") or str(dt)
            tgl_keluar = None if is_active_today else str(dt)
            cara_keluar = None
            icd10_codes = []
            diag_official = p.get("diagnosisSpreadsheet") or p.get("diagnosis") or "-"
            audit_src = "MENUNGGU_AUDIT_SIMRS"
            sim_ev = None
            mr_hash = p.get("mrHash") or _simrs_hash_mr(p.get("mrNo"))

        ep = {
            "episodeId": ep_id,
            "mrNo": p.get("mrNo") or "-",
            "mrHash": mr_hash,
            "namaPasien": p.get("name") or "-",
            "gender": p.get("gender") or "-",
            "usia": p.get("age"),
            "ruangRawat": f"Ruang Kakap ({bed})",
            "dpjp": (sim.get("dpjp") if sim and sim.get("dpjp") != "-" else None) or p.get("doctor") or "-",
            "templateId": p.get("cpId"),
            "cpNama": p.get("cpNama") or tmpl["nama"],
            "caseProfile": "PASIEN_RIIL_BANGSAL",
            "statusEnrollment": status_enr,
            "alasanKeluar": cara_keluar,
            "hariTerakhirCp": hari_terakhir,
            "targetLos": tmpl["losTarget"],
            "realLos": current_los,
            "losTotal": sim.get("losTotal") if sim else current_los,
            "tglMasuk": tgl_masuk,
            "tglKeluar": tgl_keluar,
            "executions": executions,
            "variances": variances,
            "isRealPatient": True,
            "denominatorStatus": "INCLUDED",
            "inclusionReason": p.get("reason") or p.get("inclusionReason") or "Sesuai kriteria inklusi diagnosa CP",
            "diagnosisSpreadsheet": p.get("diagnosisSpreadsheet") or p.get("diagnosis") or "-",
            "diagnosisOfficial": diag_official,
            "icd10Codes": icd10_codes,
            "auditSource": audit_src,
            "simrsEvidence": sim_ev,
        }
        ep["compliance"] = calculate_patient_compliance(ep, tmpl)
        ep["aspectCompliance"] = evaluate_full_aspect_compliance(ep, tmpl)
        real_episodes.append(ep)

    return real_episodes

# 5. ANALITIK AGREGAT & MUTU CLINICAL PATHWAY (100% DATA ASLI RUANG KAKAP)
#    (50 kasus benchmark sintetis telah dihapus total)
# ==============================================================================

# ==============================================================================

def compute_cp_analytics(episodes, templates, screening=None):
    """
    Menghitung metrik agregat per CP dan keseluruhan:
    - Rata-rata kepatuhan mentah vs adjusted
    - Persentase kelolosan bundle kritis all-or-none
    - Pareto penyebab varian (4 kategori)
    - Rata-rata LOS riil vs Target LOS
    - Distribusi kepatuhan per profesi (DPJP, Perawat, Gizi, Farmasi, Fisioterapi)
    """
    total_episodes = len(episodes)
    if total_episodes == 0:
        return {}

    audited_episodes = [e for e in episodes if e["compliance"].get("rawScore") is not None]
    audited_count = len(audited_episodes)
    overall_raw_sum = sum(e["compliance"]["rawScore"] for e in audited_episodes)
    overall_adj_sum = sum(e["compliance"]["adjScore"] for e in audited_episodes)
    overall_bundle_passed = sum(1 for e in audited_episodes if e["compliance"]["criticalBundlePassed"])
    
    # Pareto Varian
    variance_counts = {
        "PASIEN_PENYAKIT": 0,
        "PROFESIONAL_KLINISI": 0,
        "SISTEM_RS": 0,
        "KEBIJAKAN_ADMINISTRATIF": 0
    }
    all_variances_list = []

    for ep in episodes:
        for v in ep.get("variances", []):
            cat = v.get("kategori", "PASIEN_PENYAKIT")
            if cat in variance_counts:
                variance_counts[cat] += 1
            all_variances_list.append({
                "episodeId": ep["episodeId"],
                "mrNo": ep["mrNo"],
                "mrHash": ep.get("mrHash", ""),
                "namaPasien": ep["namaPasien"],
                "cpNama": ep["cpNama"],
                "hariKe": v.get("hariKe"),
                "kategori": cat,
                "alasan": v.get("alasan"),
                "isJustified": v.get("isJustified", False),
                "petugas": v.get("petugas")
            })

    # Analitik per CP
    cp_summaries = []
    for tmpl in templates:
        cp_id = tmpl["id"]
        cp_eps = [e for e in episodes if e["templateId"] == cp_id]
        if not cp_eps:
            continue

        cp_audited = [e for e in cp_eps if e["compliance"].get("rawScore") is not None]
        raw_avg = round(sum(e["compliance"]["rawScore"] for e in cp_audited) / len(cp_audited), 1) if cp_audited else None
        adj_avg = round(sum(e["compliance"]["adjScore"] for e in cp_audited) / len(cp_audited), 1) if cp_audited else None
        bundle_pct = round(sum(1 for e in cp_audited if e["compliance"]["criticalBundlePassed"]) / len(cp_audited) * 100, 1) if cp_audited else None
        avg_real_los = round(sum(e["realLos"] for e in cp_eps) / len(cp_eps), 1)

        if adj_avg is None:
            mutu_cat = "BELUM_DIAUDIT"
        elif adj_avg >= 80.0 and (bundle_pct or 0.0) >= 80.0:
            mutu_cat = "HIJAU"
        elif adj_avg >= 70.0:
            mutu_cat = "KUNING"
        else:
            mutu_cat = "MERAH"

        real_today_denom = 0
        real_hist_denom = 0
        if screening:
            real_today_denom = screening.get("today", {}).get("perCpDenominator", {}).get(cp_id, 0)
            real_hist_denom = screening.get("historical", {}).get("perCpDenominator", {}).get(cp_id, 0)

        cp_summaries.append({
            "templateId": cp_id,
            "nomorCp": tmpl["nomorCp"],
            "nama": tmpl["nama"],
            "ksm": tmpl["ksm"],
            "losTarget": tmpl["losTarget"],
            "avgRealLos": avg_real_los,
            "totalEpisodes": len(cp_eps),
            "auditedEpisodes": len(cp_audited),
            "realInpatientActive": real_today_denom,
            "realInpatientHistorical": real_hist_denom,
            "rawAvg": raw_avg,
            "adjAvg": adj_avg,
            "bundlePassedPct": bundle_pct,
            "mutuCategory": mutu_cat,
            "episodes": cp_eps
        })

    # PPA Aggregate
    ppa_totals = {}
    for ep in audited_episodes:
        for ppa, stats in ep["compliance"]["ppaSummary"].items():
            if ppa not in ppa_totals:
                ppa_totals[ppa] = {"wajib": 0, "terlaksana": 0}
            ppa_totals[ppa]["wajib"] += stats["wajib"]
            ppa_totals[ppa]["terlaksana"] += stats["terlaksana"]

    ppa_radar = []
    for ppa, vals in ppa_totals.items():
        pct = round(vals["terlaksana"] / vals["wajib"] * 100, 1) if vals["wajib"] > 0 else 0.0
        ppa_radar.append({
            "ppa": ppa,
            "compliancePct": pct,
            "terlaksana": vals["terlaksana"],
            "wajib": vals["wajib"]
        })

    return {
        "summary": {
            "totalEpisodes": total_episodes,
            "auditedEpisodes": audited_count,
            "overallRawScore": round(overall_raw_sum / audited_count, 1) if audited_count else None,
            "overallAdjScore": round(overall_adj_sum / audited_count, 1) if audited_count else None,
            "overallBundlePct": round(overall_bundle_passed / audited_count * 100, 1) if audited_count else None,
            "totalVariances": len(all_variances_list)
        },
        "screening": screening or {},
        "variancePareto": variance_counts,
        "variances": all_variances_list,
        "cpSummaries": cp_summaries,
        "ppaRadar": ppa_radar,
        "domains": DOMAINS,
        "templates": templates
    }


def build_daily_morning_audit(real_episodes, synthetic_episodes, templates, screening, recent_days=None):
    """
    Engine Pengukuran Kepatuhan Clinical Pathway Harian Pagi (Daily Morning Run):
    - Dilakukan sekali sehari setiap pagi hari (pukul 07.00 WIB)
    - Menggunakan total data kumulatif dari seluruh tab dari spreadsheet (3 Nov s/d tab pagi mutakhir)
    - Menghitung rasio Kepatuhan CP: Nominator (Pasien Sesuai Seluruh Aspek) / Denominator (Pasien Inklusi CP)
    - Menyimpan riwayat tren pengukuran harian pagi
    """
    all_dates = sorted(list(recent_days.keys())) if recent_days else ["2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"]
    latest_date = all_dates[-1] if all_dates else "2026-11-06"
    
    # Hitung untuk Pasien Riil Ruang Kakap (Total Seluruh Tab Spreadsheet + SIMRS)
    real_denom = len(real_episodes)
    audited_real_count = sum(1 for e in real_episodes if e.get("compliance", {}).get("rawScore") is not None)
    real_nom = sum(1 for e in real_episodes if e.get("aspectCompliance", {}).get("isNominator", False))
    real_non_nom = real_denom - real_nom
    real_pct = round((real_nom / real_denom * 100), 1) if (real_denom > 0 and audited_real_count > 0) else None
    
    # Aspek aggregat real
    real_aspects_agg = {}
    aspect_keys = ["los", "diagnostik", "terapi", "keperawatan", "nutrisi", "discharge"]
    aspect_labels = {
        "los": ("LOS", "Kontrol Lama Rawat (LOS Control)", "LOS Ruangan ≤ Target LOS Dokumen CP"),
        "diagnostik": ("PEN", "Pemeriksaan Diagnostik & Penunjang", "Pemeriksaan Lab (GDS/Renal/Elektrolit/HIV) & Radiologi Lengkap"),
        "terapi": ("OBT", "Terapi Medikamentosa & Farmasi", "Terapi Obat Utama + Rekonsiliasi Obat Apoteker"),
        "keperawatan": ("KEP", "Asuhan Medis & Keperawatan", "Visite DPJP Harian & Dokumentasi CPPT Keperawatan (Balans/EWS)"),
        "nutrisi": ("GIZ", "Asesmen & Edukasi Diet Nutrisi", "Skrining Gizi Malnutrisi & Asuhan Gizi CPPT Terdokumentasi"),
        "discharge": ("EDU", "Edukasi & Discharge Planning", "Form Informasi & Edukasi Terintegrasi + E-Resume Pemulangan")
    }
    
    for k in aspect_keys:
        code, name, std = aspect_labels[k]
        comp_count = sum(1 for e in real_episodes if e.get("aspectCompliance", {}).get("aspects", {}).get(k, {}).get("isCompliant") is True)
        pct = round((comp_count / real_denom * 100), 1) if real_denom > 0 else 0.0
        real_aspects_agg[k] = {
            "code": code,
            "label": name,
            "standard": std,
            "compliantCount": comp_count,
            "totalCount": real_denom,
            "pct": pct,
            "status": "PATUH" if pct >= 80.0 else "SUBSTANDAR"
        }
        
    # Format kartu audit individual pasien riil
    patient_audits = []
    for e in real_episodes:
        asp = e.get("aspectCompliance", {})
        comp_obj = e.get("compliance", {})
        patient_audits.append({
            "episodeId": e.get("episodeId"),
            "mrNo": e.get("mrNo"),
            "mrHash": e.get("mrHash", ""),
            "name": e.get("namaPasien"),
            "bed": e.get("ruangRawat"),
            "dpjp": e.get("dpjp"),
            "cpId": e.get("templateId"),
            "cpNama": e.get("cpNama"),
            "realLos": e.get("realLos"),
            "losTotal": e.get("losTotal", e.get("realLos")),
            "targetLos": e.get("targetLos"),
            "tglMasuk": e.get("tglMasuk"),
            "tglKeluar": e.get("tglKeluar"),
            "caraKeluar": e.get("alasanKeluar"),
            "statusEnrollment": e.get("statusEnrollment"),
            "auditSource": e.get("auditSource", "SIMRS_TERVERIFIKASI"),
            "icd10Codes": e.get("icd10Codes", []),
            "diagnosisOfficial": e.get("diagnosisOfficial", "-"),
            "simrsEvidence": e.get("simrsEvidence"),
            "rawScore": comp_obj.get("rawScore"),
            "adjScore": comp_obj.get("adjScore"),
            "isNominator": asp.get("isNominator", False),
            "nominatorBadgeText": asp.get("nominatorBadgeText", "NOMINATOR (SESUAI SELURUH ASPEK)"),
            "aspectsScorePct": asp.get("aspectsScorePct", 0.0),
            "compliantAspectsCount": asp.get("compliantAspectsCount", 0),
            "totalAspects": asp.get("totalAspects", 6),
            "aspects": asp.get("aspects", {}),
            "deviations": asp.get("deviations", []),
            "summaryText": asp.get("summaryText", "")
        })
        
    # Riwayat Tren Audit Pagi Harian — dihitung dinamis dari episode real teraudit
    ep_by_mrhash = {}
    for e in real_episodes:
        mh = e.get("mrHash") or _simrs_hash_mr(e.get("mrNo"))
        if mh:
            ep_by_mrhash[mh] = e

    morning_trend = []
    if recent_days:
        seen_by_date = {}
        inc_by_date = {}
        for d_iso in all_dates:
            day_obj = recent_days.get(d_iso, {})
            for p in day_obj.get("patients", []):
                if p.get("isEmpty"):
                    continue
                mr = re.sub(r'\D', '', str(p.get("mrNo") or "")).strip()
                mh = _simrs_hash_mr(mr) if len(mr) >= 5 else ""
                pk = f"MR:{mr}" if len(mr) >= 5 else f"NM:{str(p.get('name') or '').strip().lower()}"
                seen_by_date[pk] = True
                if mh and mh in ep_by_mrhash:
                    inc_by_date[pk] = ep_by_mrhash[mh]
                else:
                    cp_id, _, _ = match_clinical_pathway_diagnosis(p.get("diagnosis", ""))
                    if cp_id and pk not in inc_by_date:
                        inc_by_date[pk] = None

            denom_d = len(inc_by_date)
            nom_d = sum(1 for ep_ref in inc_by_date.values() if ep_ref and ep_ref.get("aspectCompliance", {}).get("isNominator"))
            audited_list = [ep_ref for ep_ref in inc_by_date.values() if ep_ref and ep_ref.get("aspectCompliance")]
            avg_asp_d = round(sum(ep_ref["aspectCompliance"]["aspectsScorePct"] for ep_ref in audited_list) / len(audited_list), 1) if audited_list else None
            comp_rate_d = round((nom_d / denom_d * 100), 1) if (denom_d > 0 and audited_list) else None

            morning_trend.append({
                "date": d_iso,
                "sheetTab": f"Tab {d_iso}",
                "morningRunTime": "07:00 WIB",
                "totalInpatients": len(seen_by_date),
                "denominator": denom_d,
                "nominator": nom_d,
                "complianceRatePct": comp_rate_d,
                "aspectCompliancePct": avg_asp_d,
                "pts": []
            })

    mutu_status_str = "MENUNGGU AUDIT CHECKLIST"
    if audited_real_count > 0 and real_pct is not None:
        mutu_status_str = "MEMENUHI STANDAR MUTU PARIPURNA (≥ 80%)" if real_pct >= 80.0 else "SUBSTANDAR (< 80%) — PERLU INTERVENSI"

    return {
        "metadata": {
            "schedule": "Sekali Sehari Setiap Pagi Hari (Pukul 07:00 WIB)",
            "auditTimestamp": f"{latest_date} 07:00:00 WIB",
            "latestDate": latest_date,
            "runMode": "DAILY_MORNING_SIMRS_VERIFIED",
            "spreadsheetScope": f"Total Kumulatif Spreadsheet & SIMRS ({all_dates[0]} s/d {all_dates[-1]})" if all_dates else "Belum ada data",
            "spreadsheetRange": f"{all_dates[0]} s/d {all_dates[-1]}" if all_dates else "-",
            "totalTabs": len(all_dates),
            "tabsList": [f"Sheet {d}" for d in all_dates],
            "totalUniqueInpatients": screening.get("allTabs", {}).get("totalUniquePatients", 0),
            "totalObservations": screening.get("allTabs", {}).get("totalObservations", 0),
            "auditedWithSimrs": audited_real_count
        },
        "realSummary": {
            "denominator": real_denom,
            "denominatorLabel": "Pasien Masuk Kriteria Inklusi CP (Denominator)",
            "nominator": real_nom,
            "nominatorLabel": "Pasien Sesuai CP Seluruh Aspek (Nominator)",
            "nonNominator": real_non_nom,
            "complianceRatePct": real_pct,
            "formula": "Kepatuhan CP (%) = (Pasien Patuh Seluruh Aspek [Nominator] ÷ Pasien Inklusi CP [Denominator]) × 100%",
            "mutuTarget": 80.0,
            "mutuStatus": mutu_status_str,
            "aspects": real_aspects_agg
        },
        "patientAudits": patient_audits,
        "dailyMorningTrend": morning_trend
    }


def run_engine(recent_days=None, today_data=None, simrs_enrichment=None):
    if simrs_enrichment is None and os.path.exists(SIMRS_ENRICHMENT_PATH):
        try:
            with open(SIMRS_ENRICHMENT_PATH, "r", encoding="utf-8") as sf:
                simrs_enrichment = json.load(sf)
        except Exception as e:
            print(f"[WARN] Could not load simrs_enrichment.json: {e}")

    templates = load_master_templates()
    screening = screen_spreadsheet_patients(recent_days=recent_days, today_data=today_data, templates=templates, simrs_enrichment=simrs_enrichment)
    all_dates = sorted(list(recent_days.keys())) if recent_days else []
    latest_date = all_dates[-1] if all_dates else None

    # Konversi HANYA pasien asli spreadsheet yang lolos kriteria inklusi denominator menjadi episode audit
    real_included_pts = screening.get("historical", {}).get("includedPatients", [])
    real_episodes = build_real_patient_episodes(real_included_pts, templates, latest_date=latest_date)

    # 100% DATA ASLI (50 kasus benchmark sintetis telah dihapus total)
    all_episodes = real_episodes

    daily_morning_audit = build_daily_morning_audit(real_episodes, [], templates, screening, recent_days)

    analytics = compute_cp_analytics(all_episodes, templates, screening=screening)
    analytics["dailyMorningAudit"] = daily_morning_audit

    output_path = os.path.join(CURRENT_DIR, "clinical_pathways.json")
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(analytics, f, indent=2, ensure_ascii=False)

    print(f"[SUCCESS] Screening Denominator: {screening['today']['denominatorIncluded']}/{screening['today']['totalInpatients']} pasien aktif lolos kriteria CP (Cakupan Bangsal: {screening['today']['wardCoveragePct']}%).")
    print(f"[SUCCESS] {len(real_episodes)} episode pasien ASLI Ruang Kakap (0 kasus benchmark/contoh) -> {output_path}")
    return analytics

if __name__ == "__main__":
    run_engine()

