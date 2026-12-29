#!/usr/bin/env python3
"""
Sinkronisasi Harian Pagi SIMRS Rawat Inap Ruang Kakap (http://192.168.234.100/rawatinap/).
Menarik daftar pasien aktif, status CPPT pagi hari ini, dan status pengisian Form Edukasi,
lalu menyimpannya ke simrs_daily_status.json (aman UU PDP: hanya hash identitas & nomor bed).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import http.cookiejar
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SIMRS_BASE_URL = os.getenv("SIMRS_BASE_URL", "http://192.168.234.100/rawatinap").rstrip("/")
OUTPUT_FILE = os.path.join(BASE_DIR, "simrs_daily_status.json")
OUTPUT_JS_FILE = os.path.join(BASE_DIR, "simrs_daily_status.js")
OUTPUT_ERM_FILE = os.path.join(BASE_DIR, "simrs_erm_status.json")
OUTPUT_CPPT_FILE = os.path.join(BASE_DIR, "simrs_cppt_instruksi.json")
OUTPUT_HISTORY_FILE = os.path.join(BASE_DIR, "simrs_erm_history.json")
JADWAL_DINAS_FILE = os.path.join(BASE_DIR, "jadwal_dinas_data.json")
SENSUS_DATA_FILE = os.path.join(BASE_DIR, "dashboard_data.json")
CREDENTIALS_FILE = os.path.join(BASE_DIR, ".simrs_credentials.json")
COOKIE_FILE = os.path.join(BASE_DIR, ".simrs_cookie.txt")
KD_RUANGAN_KAKAP = "391"

BULAN_ID = [
    "", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
]

WIB_TZ = timezone(timedelta(hours=7))


def now_wib() -> datetime:
    return datetime.now(timezone.utc).astimezone(WIB_TZ)


def hash_mr(mr: str) -> str:
    d = re.sub(r"\D", "", str(mr or ""))
    n = d.zfill(8) if len(d) >= 5 else d
    if not n:
        return ""
    return hashlib.sha256(f"KAKAP_MR:{n}".encode("utf-8")).hexdigest()[:16]


def hash_name(name: str) -> str:
    s = str(name or "").strip().lower()
    s = re.sub(r"\b(?:mr|no\.?\s*mr)\s*[:.]?\s*\d+", "", s)
    s = re.sub(r"\b00\d{6}\b", "", s)
    s = re.sub(r"^(tn\.|ny\.|an\.|by\.|sdr\.|sdri\.|nn\.)\s*", "", s)
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    n = re.sub(r"\s+", " ", s).strip()
    if not n:
        return ""
    return hashlib.sha256(f"KAKAP_NM:{n}".encode("utf-8")).hexdigest()[:16]


def extract_bed(card_footer: str) -> str:
    text = re.sub(r"<[^>]+>", " ", str(card_footer or ""))
    text = re.sub(r"\s+", " ", text).strip()
    if re.search(r"ISOLASI", text, re.IGNORECASE):
        return "Isolasi"
    m = re.search(r"KAKAP\s*(\d+).*?BED\s*(\d+)", text, re.IGNORECASE)
    if m:
        return f"{int(m.group(1))}.{int(m.group(2))}"
    return ""


def clean_room_bed_raw(card_footer: str) -> str:
    text = re.sub(r"<[^>]+>", " ", str(card_footer or ""))
    text = re.sub(r"\s+", " ", text).strip()
    m = re.search(r"(KAKAP\s*\d+[^A-Za-z0-9]*Kls\s*[IVX0-9]+[^A-Za-z0-9]*BED\s*\d+|.*ISOLASI.*)", text, re.IGNORECASE)
    return m.group(1).strip() if m else text[:60]


class LoginFormParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.action = ""
        self.inputs = {}
        self.in_form = False

    def handle_starttag(self, tag, attrs):
        attr_dict = dict(attrs)
        if tag.lower() == "form" and not self.in_form:
            self.in_form = True
            self.action = attr_dict.get("action", "")
        elif tag.lower() == "input" and self.in_form:
            name = attr_dict.get("name")
            if name:
                self.inputs[name] = attr_dict.get("value", "")

    def handle_endtag(self, tag):
        if tag.lower() == "form" and self.in_form:
            self.in_form = False


def load_credentials() -> dict:
    creds = {
        "username": os.getenv("SIMRS_USERNAME", ""),
        "password": os.getenv("SIMRS_PASSWORD", ""),
        "cookie": os.getenv("SIMRS_COOKIE", ""),
    }
    if os.path.exists(CREDENTIALS_FILE):
        try:
            with open(CREDENTIALS_FILE, "r", encoding="utf-8") as f:
                saved = json.load(f)
                for k in ("username", "password", "cookie"):
                    if not creds[k] and saved.get(k):
                        creds[k] = str(saved[k])
        except Exception as e:
            print(f"[WARN] Gagal membaca {CREDENTIALS_FILE}: {e}")
    return creds


def build_opener(cookie_jar: http.cookiejar.MozillaCookieJar, raw_cookie: str = ""):
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cookie_jar))
    headers = [
        ("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"),
        ("X-Requested-With", "XMLHttpRequest"),
    ]
    if raw_cookie:
        headers.append(("Cookie", raw_cookie))
    opener.addheaders = headers
    return opener


def try_login(opener, username: str, password: str) -> bool:
    if not username or not password:
        return False
    login_url = f"{SIMRS_BASE_URL}/Login"
    req = urllib.request.Request(login_url, method="GET")
    with opener.open(req, timeout=15) as resp:
        html = resp.read().decode("utf-8", errors="ignore")

    parser = LoginFormParser()
    parser.feed(html)
    action_url = parser.action or f"{SIMRS_BASE_URL}/Login/proses"
    if action_url.startswith("/"):
        parsed_base = urllib.parse.urlparse(SIMRS_BASE_URL)
        action_url = f"{parsed_base.scheme}://{parsed_base.netloc}{action_url}"
    elif not action_url.startswith("http"):
        action_url = f"{SIMRS_BASE_URL}/{action_url.lstrip('/')}"

    payload = dict(parser.inputs)
    user_field = next((k for k in payload if "user" in k.lower() or "nip" in k.lower()), "username")
    pass_field = next((k for k in payload if "pass" in k.lower() or "sandi" in k.lower()), "password")
    payload[user_field] = username
    payload[pass_field] = password
    payload["KdRuangan"] = KD_RUANGAN_KAKAP

    encoded = urllib.parse.urlencode(payload).encode("utf-8")
    post_req = urllib.request.Request(action_url, data=encoded, method="POST")
    post_req.add_header("Content-Type", "application/x-www-form-urlencoded")
    with opener.open(post_req, timeout=15) as resp:
        _ = resp.read()
    return True


def fetch_json(opener, url: str, post_data: dict | None = None, timeout: int = 15):
    if post_data is not None:
        encoded = urllib.parse.urlencode(post_data).encode("utf-8")
        req = urllib.request.Request(url, data=encoded, method="POST")
        req.add_header("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
    else:
        req = urllib.request.Request(url, method="GET")

    with opener.open(req, timeout=timeout) as resp:
        body = resp.read().decode("utf-8", errors="ignore").strip()
    if not body or body.startswith("<"):
        raise PermissionError("Sesi SIMRS tidak aktif atau diarahkan ke halaman login.")
    return json.loads(body)


def fetch_html(opener, url: str, timeout: int = 15) -> str:
    req = urllib.request.Request(url, method="GET")
    with opener.open(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def strip_html(raw: str) -> str:
    txt = re.sub(r"<br\s*/?>", "\n", str(raw or ""), flags=re.IGNORECASE)
    txt = re.sub(r"<[^>]+>", " ", txt)
    txt = re.sub(r"[ \t]+", " ", txt)
    txt = re.sub(r"\n\s*\n+", "\n", txt)
    return txt.strip()


def b64_encode_simrs(val: str) -> str:
    return base64.b64encode(str(val or "").encode("utf-8")).decode("ascii")


def load_sensus_lookup() -> tuple[str, dict, dict]:
    if not os.path.exists(SENSUS_DATA_FILE):
        return "", {}, {}
    try:
        with open(SENSUS_DATA_FILE, "r", encoding="utf-8") as f:
            d = json.load(f)
        recent = d.get("recentDays") or {}
        if not recent:
            return "", {}, {}
        latest_date = sorted(recent.keys())[-1]
        pts = recent[latest_date].get("patients") or []
        by_mr = {p["mrHash"]: p for p in pts if p.get("mrHash")}
        by_nm = {p["nameHash"]: p for p in pts if p.get("nameHash")}
        return latest_date, by_mr, by_nm
    except Exception:
        return "", {}, {}


def parse_erm_riwayat(html: str) -> tuple[dict, list]:
    key_ids = ["101", "102", "202", "203", "041", "44", "41", "42", "43", "55", "21", "32"]
    erm_counts = {k: 0 for k in key_ids}
    erm_nonzero = []
    # Match elements with data-form-id="..." and badge count inside
    pattern = re.compile(
        r'data-form-id=["\']([^"\']+)["\'][^>]*>(.*?)</(?:a|li|div|button)>',
        re.IGNORECASE | re.DOTALL,
    )
    for fid, inner in pattern.findall(html or ""):
        fid = fid.strip()
        m_cnt = re.search(r'badge[^>]*>\s*(\d+)\s*<', inner, re.IGNORECASE)
        cnt = int(m_cnt.group(1)) if m_cnt else 0
        if fid in erm_counts:
            erm_counts[fid] = cnt
        if cnt > 0:
            name_clean = re.sub(r"\s+", " ", strip_html(inner)).strip()
            erm_nonzero.append({"formId": fid, "formName": name_clean[:80], "count": cnt})
    return erm_counts, erm_nonzero


def parse_cppt_detail(html: str) -> dict:
    def extract_section(label: str) -> str:
        m = re.search(
            rf">\s*{label}\s*<.*?<(?:td|div|p)[^>]*>(.*?)</(?:td|div|p)>",
            html or "",
            re.IGNORECASE | re.DOTALL,
        )
        return strip_html(m.group(1)) if m else ""

    verif = "BELUM DI VERIFIKASI"
    if re.search(r"SUDAH\s+DI\s*VERIFIKASI", html or "", re.IGNORECASE):
        verif = "SUDAH DI VERIFIKASI"
    return {
        "subjek": extract_section("SUBJEK"),
        "objek": extract_section("OBJEK"),
        "asesmen": extract_section("ASESMEN"),
        "planning": extract_section("PLANNING"),
        "verifikasi": verif,
    }


DEFAULT_KAKAP_STAFF_NAMES = [
    "RUSMULYADI",
    "TRI HERDA PERMANASARI",
    "WARISYA MIFTA AMANDA",
    "RESTU UTAMI",
    "DIPO WIBISONO",
    "KHAIRUNNISA",
    "RILLIS ARUMY SUSANTO",
    "A HARKEL",
    "BERNADO",
    "RUQAYYAH",
    "BELLA ADHITYA",
    "FATIMAH",
    "FITRI RETNO WIDIHASTUTI",
    "IGNASIUS",
    "LITA SAHARA",
    "MEGA MARDHATILLAH",
    "MONIKA OKTAVIANI",
    "NENI KURNIA",
    "NENSI ASTARINA",
    "NUR RAHMAH TIANAWATI",
    "STEPANNY RENO P",
    "YUNI HARDIYANTI",
]

KAKAP_SIMRS_ALIASES = {
    "RILIS A S": "RILLIS ARUMY SUSANTO",
    "RILIS ARUMY": "RILLIS ARUMY SUSANTO",
    "STEFANNY RENO": "STEPANNY RENO P",
}


def _normalize_person_name(raw_name: str) -> str:
    s = str(raw_name or "").upper()
    # Hapus gelar umum keperawatan/kesehatan agar pencocokan nama dasar akurat
    s = re.sub(
        r"\b(?:NS|NERS|S\.?\s*KEP|S\.?\s*TR\.?\s*KEP|A\.?\s*MD\.?\s*KEP|AMD\.?\s*KEP|M\.?\s*A\.?\s*R\.?\s*S|MARS|M\.?\s*KES|DR|SP\.?\s*PD)\b\.?",
        " ",
        s,
    )
    s = re.sub(r"[^A-Z0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _load_kakap_staff_base_names() -> list[str]:
    names = list(DEFAULT_KAKAP_STAFF_NAMES)
    if os.path.exists(JADWAL_DINAS_FILE):
        try:
            with open(JADWAL_DINAS_FILE, "r", encoding="utf-8") as f:
                jd = json.load(f)
            staff_list = jd.get("staff") if isinstance(jd, dict) else None
            if isinstance(staff_list, list) and staff_list:
                loaded = []
                for item in staff_list:
                    if isinstance(item, dict) and item.get("name"):
                        norm = _normalize_person_name(item["name"])
                        if norm:
                            loaded.append(norm)
                if loaded:
                    return loaded
        except Exception:
            pass
    return [_normalize_person_name(n) for n in names if _normalize_person_name(n)]


_KAKAP_STAFF_BASE_NAMES_CACHE: list[str] | None = None


def is_kakap_staff_name(pemeriksa: str) -> bool:
    """Pastikan nama pemeriksa terdaftar sebagai perawat/paramedis yang dinas di Ruang Kakap."""
    global _KAKAP_STAFF_BASE_NAMES_CACHE
    if _KAKAP_STAFF_BASE_NAMES_CACHE is None:
        _KAKAP_STAFF_BASE_NAMES_CACHE = _load_kakap_staff_base_names()

    norm = _normalize_person_name(pemeriksa)
    if not norm:
        return False
    norm = KAKAP_SIMRS_ALIASES.get(norm, norm)
    tokens = norm.split()

    for base in _KAKAP_STAFF_BASE_NAMES_CACHE:
        if norm == base:
            return True
        base_tokens = base.split()
        # Cocok jika seluruh token nama resmi menjadi awalan nama lengkap di SIMRS
        # (mis. "MONIKA OKTAVIANI" vs "MONIKA OKTAVIANI DONGORAN", "NENI KURNIA" vs "NENI KURNIA HASTARI")
        if len(base_tokens) >= 2 and len(tokens) >= len(base_tokens):
            if tokens[: len(base_tokens)] == base_tokens:
                return True
        # Untuk nama resmi 1 kata (mis. "FATIMAH", "BERNADO", "RUQAYYAH", "IGNASIUS", "KHAIRUNNISA"),
        # cocokkan jika token pertama sama persis dan nama tidak bertentangan
        if len(base_tokens) == 1 and tokens and tokens[0] == base_tokens[0]:
            return True
        # Cocok jika nama SIMRS memakai singkatan (mis. "A HARKEL" vs "HARKEL")
        if len(tokens) >= 2 and len(base_tokens) >= 2 and tokens[:2] == base_tokens[:2]:
            return True
    return False


def is_cppt_perawat_kakap(row: dict) -> bool:
    """Hanya hitung CPPT oleh Perawat/Paramedis yang benar-benar dinas di Ruang Kakap."""
    role = str(row.get("JenisPegawai") or "").lower()
    ruangan = str(row.get("NamaRuangan") or "").lower()
    pemeriksa = str(row.get("NamaLengkapPemeriksa") or row.get("pemeriksa") or "").strip()
    if not role or "kakap" not in ruangan:
        return False
    if any(excl in role for excl in ("dokter", "gizi", "nutri", "apoteker", "farmasi", "fisio", "rawat jalan", "ird", "igd")):
        return False
    if not any(incl in role for incl in ("perawat", "paramedis", "ners", "bidan")):
        return False
    return is_kakap_staff_name(pemeriksa)


def parse_cppt_today_times(cppt_rows: list, today_label: str) -> tuple[list[str], int]:
    """Kembalikan (daftar jam HH:MM hari ini khusus CPPT Perawat Ruang Kakap, jumlah entri CPPT pagi)."""
    times_today = []
    pagi_count = 0
    for row in cppt_rows or []:
        if not is_cppt_perawat_kakap(row):
            continue
        tgl = str(row.get("TglCPPT") or "")
        if today_label.lower() not in tgl.lower():
            continue
        shif = str(row.get("ShifPerawat") or "").strip().lower()
        m_time = re.search(r"Jam\s*:\s*(\d{1,2}):(\d{2})", tgl, re.IGNORECASE)
        if m_time:
            hh = int(m_time.group(1))
            mm = int(m_time.group(2))
            times_today.append(f"{hh:02d}:{mm:02d}")
            if shif == "pagi" or (shif not in ("malam", "sore") and 6 <= hh < 14):
                pagi_count += 1
        elif shif == "pagi":
            pagi_count += 1
    return times_today, pagi_count


def run_sync(username: str = "", password: str = "") -> dict:
    creds = load_credentials()
    if username:
        creds["username"] = username
    if password:
        creds["password"] = password
    cookie_jar = http.cookiejar.MozillaCookieJar(COOKIE_FILE)
    if os.path.exists(COOKIE_FILE):
        try:
            cookie_jar.load(ignore_discard=True, ignore_expires=True)
        except Exception:
            pass

    opener = build_opener(cookie_jar, creds.get("cookie", ""))
    active_url = f"{SIMRS_BASE_URL}/Daftarpasien/getData"
    post_params = {"keyword": "", "statusGrid": "Aktif", "IdDokter": "", "KdKamar": ""}

    try:
        active_patients = fetch_json(opener, active_url, post_params)
    except PermissionError:
        if creds.get("username") and creds.get("password"):
            try_login(opener, creds["username"], creds["password"])
            active_patients = fetch_json(opener, active_url, post_params)
        else:
            return {
                "success": False,
                "needs_auth": True,
                "error": "Sesi SIMRS belum login/kedaluwarsa. Isi .simrs_credentials.json (username/password atau cookie) agar tarik data pagi otomatis berjalan."
            }
    except Exception as e:
        return {"success": False, "error": f"Gagal terhubung ke SIMRS ({SIMRS_BASE_URL}): {e}"}

    if not isinstance(active_patients, list):
        return {"success": False, "error": "Format daftar pasien SIMRS tidak sesuai (bukan array JSON)."}

    now = now_wib()
    today_label = f"{now.day} {BULAN_ID[now.month]} {now.year}"
    sensus_date, sensus_by_mr, sensus_by_nm = load_sensus_lookup()
    results = []
    erm_patients = []
    cppt_patients = []
    missing_cppt = 0
    missing_edu = 0
    missing_both = 0

    for p in active_patients:
        no_pend = str(p.get("NoPendaftaran") or "").strip()
        no_cm = str(p.get("NoCM") or "").strip()
        nama = str(p.get("NamaPasien") or "").strip()
        simrs_bed = extract_bed(p.get("cardFooter", ""))
        room_raw = clean_room_bed_raw(p.get("cardFooter", ""))
        mr_h = hash_mr(no_cm)
        nm_h = hash_name(nama)
        sensus_match = sensus_by_mr.get(mr_h) or sensus_by_nm.get(nm_h)
        auth_bed = str(sensus_match.get("bed") or "") if sensus_match else ""
        matched_by = ("mrHash" if mr_h in sensus_by_mr else "nameHash") if sensus_match else "unmatched"
        bed = auth_bed or simrs_bed

        # 1. CPPT Pagi & Riwayat CPPT
        cppt_resp = fetch_json(opener, f"{SIMRS_BASE_URL}/CpptPerawat/getRiwayat", {"NoPendaftaran": no_pend})
        cppt_rows = cppt_resp.get("data", []) if isinstance(cppt_resp, dict) else []
        times_today, pagi_count = parse_cppt_today_times(cppt_rows, today_label)
        has_cppt_pagi = pagi_count > 0

        # 2. Form Edukasi (toleran terhadap variasi format JSON SIMRS: dict, list, atau wrapper data)
        def _has_edu_record(obj, expected_pend):
            if not obj:
                return False
            if isinstance(obj, list):
                return len(obj) > 0
            if isinstance(obj, dict):
                if isinstance(obj.get("data"), list):
                    return len(obj["data"]) > 0
                if isinstance(obj.get("data"), dict):
                    return bool(obj["data"])
                # Jika ada NoPendaftaran dan cocok, atau ada field ID/tanggal terisi
                np_val = str(obj.get("NoPendaftaran") or obj.get("no_pendaftaran") or "").strip()
                if np_val:
                    return np_val == expected_pend
                return any(v not in (None, "", False, 0, [], {}) for k, v in obj.items() if str(k).lower() not in ("status", "ok", "message", "error"))
            return False

        q_edu = urllib.parse.urlencode({"NoPendaftaran": no_pend, "NoCM": no_cm})
        asesmen_resp = fetch_json(opener, f"{SIMRS_BASE_URL}/InformasiEdukasi/riwayatAsesmenEdukasi?{q_edu}")
        q_mat = urllib.parse.urlencode({"NoPendaftaran": no_pend, "KdRuangan": KD_RUANGAN_KAKAP, "NoCM": no_cm})
        materi_resp = fetch_json(opener, f"{SIMRS_BASE_URL}/InformasiEdukasi/KebutuhanMateriEdukasi_getData?{q_mat}")

        asesmen = asesmen_resp.get("asesmen") if isinstance(asesmen_resp, dict) else (asesmen_resp if isinstance(asesmen_resp, list) else None)
        kebutuhan = asesmen_resp.get("kebutuhan") if isinstance(asesmen_resp, dict) else None
        perencanaan = asesmen_resp.get("perencanaan") if isinstance(asesmen_resp, dict) else None

        has_asesmen = _has_edu_record(asesmen, no_pend)
        has_kebutuhan = _has_edu_record(kebutuhan, no_pend)
        has_perencanaan = _has_edu_record(perencanaan, no_pend)
        if isinstance(materi_resp, list):
            materi_count = len(materi_resp)
        elif isinstance(materi_resp, dict) and isinstance(materi_resp.get("data"), list):
            materi_count = len(materi_resp["data"])
        else:
            materi_count = 0
        has_form_edukasi = has_asesmen or has_kebutuhan or has_perencanaan or materi_count > 0
        form55_entries = fetch_form55_edukasi(opener, no_cm, min_date_iso="2026-11-03")
        kakap_edu = [e for e in form55_entries if e.get("isKakap")]
        if kakap_edu:
            has_form_edukasi = True

        if not has_cppt_pagi:
            missing_cppt += 1
        if not has_form_edukasi:
            missing_edu += 1
        if not has_cppt_pagi and not has_form_edukasi:
            missing_both += 1

        results.append({
            "mrHash": mr_h,
            "nameHash": nm_h,
            "bed": bed,
            "roomBedRaw": room_raw,
            "cpptTodayCount": len(times_today),
            "cpptPagiCount": pagi_count,
            "cpptTodayTimes": times_today,
            "hasCpptPagi": has_cppt_pagi,
            "hasAsesmen": has_asesmen,
            "hasKebutuhan": has_kebutuhan,
            "hasPerencanaan": has_perencanaan,
            "materiCount": materi_count,
            "hasFormEdukasi": has_form_edukasi,
        })

        # 3. Kelengkapan 35 Formulir e-RM (Rekammedis/index)
        enc_pend = b64_encode_simrs(no_pend)
        enc_cm = b64_encode_simrs(no_cm)
        erm_counts = {k: 0 for k in ["101", "102", "202", "203", "041", "44", "41", "42", "43", "55", "21", "32"]}
        erm_nonzero = []
        try:
            rm_html = fetch_html(opener, f"{SIMRS_BASE_URL}/Rekammedis/index/{enc_pend}/{enc_cm}")
            erm_counts, erm_nonzero = parse_erm_riwayat(rm_html)
        except Exception:
            pass

        erm_counts["55"] = max(erm_counts.get("55", 0), len(kakap_edu))

        doc_rows = [r for r in cppt_rows if "dokter" in str(r.get("JenisPegawai") or "").lower()]
        nur_rows = [r for r in cppt_rows if is_cppt_perawat_kakap(r)]
        erm_patients.append({
            "mrHash": mr_h,
            "nameHash": nm_h,
            "simrsBed": simrs_bed,
            "bed": auth_bed,
            "matchedBy": matched_by,
            "ermCounts": erm_counts,
            "ermNonZero": erm_nonzero,
            "cppt": {
                "cpptTotal": len(cppt_rows),
                "cpptDokterCount": len(doc_rows),
                "cpptDokterUnverifiedCount": sum(1 for r in doc_rows if int(r.get("StatusVerifikasi") or 0) == 0),
                "cpptPerawatCount": len(nur_rows),
                "cpptPerawatTodayCount": len(times_today),
            },
            "hasFormEdukasi": {
                "asesmen": has_asesmen,
                "kebutuhan": has_kebutuhan,
                "perencanaan": has_perencanaan,
                "materiCount": materi_count,
                "form55Count": len(kakap_edu),
                "entries": kakap_edu,
                "any": has_form_edukasi,
            },
        })

        # 4. CPPT & Instruksi Dokter terbaru (untuk Ward Task Matrix)
        selected_cppt = list(cppt_rows[:4])
        if doc_rows and doc_rows[0] not in selected_cppt:
            selected_cppt.append(doc_rows[0])
        cppt_items = []
        for idx_c, crow in enumerate(selected_cppt):
            is_doc_c = "dokter" in str(crow.get("JenisPegawai") or "").lower()
            entry = {
                "idCPPT": str(crow.get("IdCPPT") or ""),
                "tglCPPT": str(crow.get("TglCPPT") or ""),
                "pemeriksa": str(crow.get("NamaLengkapPemeriksa") or ""),
                "jenisPegawai": str(crow.get("JenisPegawai") or ""),
                "namaRuangan": str(crow.get("NamaRuangan") or ""),
                "statusVerifikasi": int(crow.get("StatusVerifikasi") or 0),
                "sudahInstruksi": bool(crow.get("SudahInstruksi")),
                "subjekRingkas": str(crow.get("Subjek") or ""),
            }
            c_cetak = str(crow.get("IdCPPTCetak") or "").strip()
            if c_cetak and (idx_c < 2 or is_doc_c):
                try:
                    det_html = fetch_html(opener, f"{SIMRS_BASE_URL}/Cppt/detil/{enc_pend}/{c_cetak}")
                    entry["detail"] = parse_cppt_detail(det_html)
                except Exception:
                    pass
            cppt_items.append(entry)

        cppt_patients.append({
            "bed": auth_bed,
            "simrsBed": simrs_bed,
            "matchedBy": matched_by,
            "bedMismatch": bool(auth_bed != simrs_bed),
            "mrHash": mr_h,
            "nameHash": nm_h,
            "dpjp": str(p.get("NamaDokter") or p.get("DPJP") or ""),
            "cppt": cppt_items,
        })

    try:
        cookie_jar.save(ignore_discard=True, ignore_expires=True)
    except Exception:
        pass

    payload = {
        "fetchedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "fetchedAtWib": now.strftime("%Y-%m-%d %H:%M:%S WIB"),
        "todayLabel": today_label,
        "totalPatients": len(results),
        "summary": {
            "missingCpptPagi": missing_cppt,
            "missingFormEdukasi": missing_edu,
            "missingBoth": missing_both,
        },
        "patients": results,
    }

    tmp_path = OUTPUT_FILE + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2, ensure_ascii=False)
    os.replace(tmp_path, OUTPUT_FILE)

    tmp_js_path = OUTPUT_JS_FILE + ".tmp"
    with open(tmp_js_path, "w", encoding="utf-8") as f:
        f.write("window.SIMRS_DAILY_STATUS = " + json.dumps(payload, ensure_ascii=False) + ";\n")
    os.replace(tmp_js_path, OUTPUT_JS_FILE)

    erm_payload = {
        "fetchedAt": payload["fetchedAt"],
        "fetchedAtWib": payload["fetchedAtWib"],
        "sensusDate": sensus_date,
        "totalPatients": len(erm_patients),
        "patients": erm_patients,
    }
    tmp_erm = OUTPUT_ERM_FILE + ".tmp"
    with open(tmp_erm, "w", encoding="utf-8") as f:
        json.dump(erm_payload, f, indent=2, ensure_ascii=False)
    os.replace(tmp_erm, OUTPUT_ERM_FILE)

    cppt_payload = {
        "fetchedAt": payload["fetchedAt"],
        "fetchedAtWib": payload["fetchedAtWib"],
        "sensusDate": sensus_date,
        "totalPatients": len(cppt_patients),
        "patients": cppt_patients,
    }
    tmp_cppt = OUTPUT_CPPT_FILE + ".tmp"
    with open(tmp_cppt, "w", encoding="utf-8") as f:
        json.dump(cppt_payload, f, indent=2, ensure_ascii=False)
    os.replace(tmp_cppt, OUTPUT_CPPT_FILE)

    return {
        "success": True,
        "fetchedAtWib": payload["fetchedAtWib"],
        "totalPatients": len(results),
        "summary": payload["summary"],
    }


_MONTH_MAP_ID = {
    "januari": 1, "jan": 1, "februari": 2, "feb": 2, "maret": 3, "mar": 3,
    "april": 4, "apr": 4, "mei": 5, "juni": 6, "jun": 6, "juli": 7, "jul": 7,
    "agustus": 8, "agu": 8, "agt": 8, "september": 9, "sep": 9,
    "oktober": 10, "okt": 10, "november": 11, "nov": 11, "desember": 12, "des": 12,
}


def _parse_tgl_cppt_iso(tgl_str: str) -> str:
    s = str(tgl_str or "").strip()
    m_iso = re.search(r"(\d{4})-(\d{2})-(\d{2})", s)
    if m_iso:
        return f"{m_iso.group(1)}-{m_iso.group(2)}-{m_iso.group(3)}"
    m_id = re.search(r"(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})", s)
    if m_id:
        mm = _MONTH_MAP_ID.get(m_id.group(2).lower())
        if mm:
            return f"{m_id.group(3)}-{mm:02d}-{int(m_id.group(1)):02d}"
    return ""


def fetch_form55_edukasi(opener, no_cm: str, min_date_iso: str = "2026-11-03") -> list[dict]:
    """Tarik daftar Form 55 (Pemberian Informasi & Edukasi Terintegrasi) dari Rekammedis/get_form_data/55/<NoCM>."""
    cm = str(no_cm or "").strip()
    if not cm:
        return []
    out = []
    try:
        raw = fetch_html(opener, f"{SIMRS_BASE_URL}/Rekammedis/get_form_data/55/{urllib.parse.quote(cm)}")
    except Exception:
        return []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", raw or "", re.IGNORECASE | re.DOTALL):
        tds = [strip_html(td).replace("\n", " ").strip() for td in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.IGNORECASE | re.DOTALL)]
        if len(tds) < 8:
            continue
        ruangan = tds[5]
        pemberi = tds[6]
        tgl_raw = tds[7]
        date_iso = ""
        m_dt = re.search(r"(\d{2})/(\d{2})/(\d{4})", tgl_raw)
        if m_dt:
            date_iso = f"{m_dt.group(3)}-{m_dt.group(2)}-{m_dt.group(1)}"
        if min_date_iso and date_iso and date_iso < min_date_iso:
            continue
        is_kakap = "kakap" in ruangan.lower()
        out.append({
            "ruangan": ruangan,
            "pemberi": pemberi,
            "tglPembuatan": tgl_raw,
            "dateIso": date_iso,
            "isKakap": is_kakap,
            "isKakapNurse": bool(is_kakap and is_kakap_staff_name(pemberi)),
        })
    return out


def _fetch_patient_edu_and_erm(opener, no_pend: str, enc_pend: str, no_cm: str = "") -> tuple[dict, dict, list]:
    def _has_edu_record(obj, expected_pend):
        if not obj:
            return False
        if isinstance(obj, list):
            return len(obj) > 0
        if isinstance(obj, dict):
            if "data" in obj:
                return _has_edu_record(obj.get("data"), expected_pend)
            got_pend = str(obj.get("NoPendaftaran") or "").strip()
            if got_pend and got_pend == expected_pend:
                return True
            if any(obj.get(k) for k in ("IdAsesmen", "IdKebutuhan", "IdPerencanaan", "TglAsesmen", "TglInput", "PenerimaEdukasi")):
                return True
        return False

    has_asesmen = False
    has_kebutuhan = False
    has_perencanaan = False
    materi_count = 0
    try:
        r_a = fetch_json(opener, f"{SIMRS_BASE_URL}/Edukasi/getDataAsesmen", {"NoPendaftaran": no_pend})
        has_asesmen = _has_edu_record(r_a, no_pend)
    except Exception:
        pass
    try:
        r_k = fetch_json(opener, f"{SIMRS_BASE_URL}/Edukasi/getDataKebutuhan", {"NoPendaftaran": no_pend})
        has_kebutuhan = _has_edu_record(r_k, no_pend)
    except Exception:
        pass
    try:
        r_p = fetch_json(opener, f"{SIMRS_BASE_URL}/Edukasi/getDataPerencanaan", {"NoPendaftaran": no_pend})
        has_perencanaan = _has_edu_record(r_p, no_pend)
    except Exception:
        pass
    try:
        r_m = fetch_json(opener, f"{SIMRS_BASE_URL}/Edukasi/getDataMateri", {"NoPendaftaran": no_pend})
        if isinstance(r_m, dict) and isinstance(r_m.get("data"), list):
            materi_count = len(r_m["data"])
        elif isinstance(r_m, list):
            materi_count = len(r_m)
    except Exception:
        pass

    erm_counts = {}
    erm_nonzero = []
    try:
        pt_html = fetch_html(opener, f"{SIMRS_BASE_URL}/PelayananTindakan/index/{enc_pend}")
        erm_counts, erm_nonzero = parse_erm_riwayat(pt_html)
    except Exception:
        pass

    form55_entries = fetch_form55_edukasi(opener, no_cm, min_date_iso="2026-11-03") if no_cm else []
    kakap_edu = [e for e in form55_entries if e.get("isKakap")]
    erm_counts["55"] = max(erm_counts.get("55", 0), len(kakap_edu))

    has_edu_any = has_asesmen or has_kebutuhan or has_perencanaan or materi_count > 0 or erm_counts.get("55", 0) > 0
    edu_obj = {
        "asesmen": has_asesmen,
        "kebutuhan": has_kebutuhan,
        "perencanaan": has_perencanaan,
        "materiCount": materi_count,
        "form55Count": len(kakap_edu),
        "entries": kakap_edu,
        "any": has_edu_any,
    }
    return edu_obj, erm_counts, erm_nonzero


def run_history_sync(start_date: str = "2026-11-03", end_date: str = "", force: bool = False, username: str = "", password: str = "") -> dict:
    """Tarik riwayat CPPT & Edukasi pasien pulang Ruang Kakap sejak start_date (default 2026-11-03)."""
    creds = load_credentials()
    if username:
        creds["username"] = username
    if password:
        creds["password"] = password
    cookie_jar = http.cookiejar.MozillaCookieJar(COOKIE_FILE)
    if os.path.exists(COOKIE_FILE):
        try:
            cookie_jar.load(ignore_discard=True, ignore_expires=True)
        except Exception:
            pass

    opener = build_opener(cookie_jar, creds.get("cookie", ""))
    now = now_wib()
    if not end_date:
        end_date = now.strftime("%Y-%m-%d")

    def _fetch_discharged_page(start_idx: int, length: int = 100) -> dict:
        post_data = urllib.parse.urlencode({
            "draw": "1",
            "start": str(start_idx),
            "length": str(length),
            "search[value]": "",
            "search[regex]": "false",
            "OptStatusPulang": "",
            "NoCM": "",
            "TglAwal": start_date,
            "TglAkhir": end_date,
            "CaraKeluar": "",
            "Penjamin": "",
        }).encode("utf-8")
        req = urllib.request.Request(
            f"{SIMRS_BASE_URL}/daftarpasienlama/datatablesource",
            data=post_data,
            method="POST",
        )
        with opener.open(req, timeout=25) as resp:
            raw = resp.read().decode("utf-8", errors="ignore")
        if "Login" in raw and "Password" in raw:
            raise PermissionError("Sesi SIMRS belum login/kedaluwarsa.")
        return json.loads(raw)

    try:
        first_page = _fetch_discharged_page(0, 100)
    except Exception:
        if creds.get("username") and creds.get("password"):
            try_login(opener, creds["username"], creds["password"])
            first_page = _fetch_discharged_page(0, 100)
        else:
            return {"success": False, "needs_auth": True, "error": "Sesi SIMRS belum aktif."}

    total_records = int(first_page.get("recordsFiltered") or first_page.get("recordsTotal") or 0)
    all_rows = list(first_page.get("data") or [])
    offset = len(all_rows)
    while offset < total_records:
        pg = _fetch_discharged_page(offset, 100)
        chunk = pg.get("data") or []
        if not chunk:
            break
        all_rows.extend(chunk)
        offset += len(chunk)

    existing_by_pend_hash = {}
    if not force and os.path.exists(OUTPUT_HISTORY_FILE):
        try:
            with open(OUTPUT_HISTORY_FILE, "r", encoding="utf-8") as f:
                old_h = json.load(f)
            for item in old_h.get("patients") or []:
                if item.get("noPendHash"):
                    existing_by_pend_hash[item["noPendHash"]] = item
        except Exception:
            pass

    history_patients = []
    fetched_new = 0
    reused_cached = 0

    for row in all_rows:
        col1 = str(row[1] if len(row) > 1 else "")
        col2 = str(row[2] if len(row) > 2 else "")
        col3 = str(row[3] if len(row) > 3 else "")
        col5 = str(row[5] if len(row) > 5 else "")
        col6 = str(row[6] if len(row) > 6 else "")

        m_pend = re.search(r"dpl-nodaftar[^>]*>\s*([^<\s]+)", col2)
        no_pend = m_pend.group(1).strip() if m_pend else ""
        if not no_pend:
            continue
        pend_hash = hashlib.sha256(no_pend.encode("utf-8")).hexdigest()[:16]

        if pend_hash in existing_by_pend_hash:
            history_patients.append(existing_by_pend_hash[pend_hash])
            reused_cached += 1
            continue

        m_enc = re.search(r"pelayanantindakan/index/([^/\"']+)", col1, re.I)
        enc_pend = m_enc.group(1).strip() if m_enc else b64_encode_simrs(no_pend)

        m_cm = re.search(r"fa-id-card[^>]*></i>\s*([0-9]+)", col3)
        no_cm = m_cm.group(1).strip() if m_cm else ""
        m_nm = re.search(r"dpl-nama[^>]*>\s*([^<]+)", col3)
        nama = m_nm.group(1).strip() if m_nm else ""

        tgl_matches = re.findall(r"dpl-tgl[^>]*>(?:<i[^>]*></i>)?\s*([^<]+)", col5)
        tgl_masuk_iso = _parse_tgl_cppt_iso(tgl_matches[0]) if len(tgl_matches) >= 1 else ""
        tgl_keluar_iso = _parse_tgl_cppt_iso(tgl_matches[1]) if len(tgl_matches) >= 2 else ""

        bed_txt = strip_html(col6)
        bed = extract_bed(bed_txt) or bed_txt[:30]

        cppt_resp = fetch_json(opener, f"{SIMRS_BASE_URL}/CpptPerawat/getRiwayat", {"NoPendaftaran": no_pend})
        cppt_rows = cppt_resp.get("data", []) if isinstance(cppt_resp, dict) else []

        kakap_cppt = []
        for crow in cppt_rows:
            if not is_cppt_perawat_kakap(crow):
                continue
            tgl_cppt = str(crow.get("TglCPPT") or "")
            date_iso = _parse_tgl_cppt_iso(tgl_cppt)
            if date_iso and date_iso < start_date:
                continue
            kakap_cppt.append({
                "idCPPT": str(crow.get("IdCPPT") or ""),
                "tglCPPT": tgl_cppt,
                "dateIso": date_iso,
                "pemeriksa": str(crow.get("NamaLengkapPemeriksa") or ""),
                "jenisPegawai": str(crow.get("JenisPegawai") or ""),
                "namaRuangan": str(crow.get("NamaRuangan") or ""),
                "detail": parse_cppt_detail(crow.get("Catatan", "")),
            })

        edu_obj, erm_counts, erm_nonzero = _fetch_patient_edu_and_erm(opener, no_pend, enc_pend, no_cm=no_cm)

        history_patients.append({
            "noPendHash": pend_hash,
            "mrHash": hash_mr(no_cm),
            "nameHash": hash_name(nama),
            "bed": bed,
            "tglMasukIso": tgl_masuk_iso,
            "tglKeluarIso": tgl_keluar_iso,
            "hasFormEdukasi": edu_obj,
            "ermCounts": erm_counts,
            "cppt": kakap_cppt,
        })
        fetched_new += 1

    payload = {
        "fetchedAt": now.astimezone(timezone.utc).isoformat(),
        "fetchedAtWib": now.strftime("%Y-%m-%d %H:%M:%S WIB"),
        "startDate": start_date,
        "endDate": end_date,
        "totalPatients": len(history_patients),
        "fetchedNew": fetched_new,
        "reusedCached": reused_cached,
        "patients": history_patients,
    }
    tmp_hist = OUTPUT_HISTORY_FILE + ".tmp"
    with open(tmp_hist, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2, ensure_ascii=False)
    os.replace(tmp_hist, OUTPUT_HISTORY_FILE)

    return {
        "success": True,
        "fetchedAtWib": payload["fetchedAtWib"],
        "startDate": start_date,
        "endDate": end_date,
        "totalPatients": len(history_patients),
        "fetchedNew": fetched_new,
        "reusedCached": reused_cached,
    }


def publish_to_github() -> bool:
    try:
        subprocess.run(["git", "add", "simrs_erm_status.json", "simrs_cppt_instruksi.json"], cwd=BASE_DIR, check=True)
        diff = subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=BASE_DIR)
        if diff.returncode == 0:
            return True
        subprocess.run(
            ["git", "commit", "-m", f"chore(morning-sync): perbarui e-RM & CPPT SIMRS ({now_wib().strftime('%Y-%m-%d %H:%M WIB')})"],
            cwd=BASE_DIR,
            check=True,
        )
        subprocess.run(["git", "pull", "--rebase", "--autostash", "origin", "main"], cwd=BASE_DIR, check=True)
        subprocess.run(["git", "push", "origin", "main"], cwd=BASE_DIR, check=True)
        return True
    except Exception as e:
        print(f"[WARN] Gagal publish ke GitHub: {e}")
        return False


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Sinkronisasi Harian Pagi & Historis SIMRS Ruang Kakap")
    parser.add_argument("--publish", action="store_true", help="Commit & push output JSON ke GitHub Pages")
    parser.add_argument("--history", action="store_true", help="Tarik riwayat pasien pulang Ruang Kakap sejak --start-date")
    parser.add_argument("--start-date", default="2026-11-03", help="Tanggal awal penarikan historis (YYYY-MM-DD)")
    parser.add_argument("--end-date", default="", help="Tanggal akhir penarikan historis (YYYY-MM-DD)")
    parser.add_argument("--force", action="store_true", help="Paksa tarik ulang seluruh riwayat tanpa cache")
    args = parser.parse_args()
    if args.history:
        res = run_history_sync(start_date=args.start_date, end_date=args.end_date, force=args.force)
    else:
        res = run_sync()
    print(json.dumps(res, indent=2, ensure_ascii=False))
    if res.get("success") and args.publish:
        publish_to_github()
    sys.exit(0 if res.get("success") else 1)

