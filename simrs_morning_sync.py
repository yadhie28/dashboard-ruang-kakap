#!/usr/bin/env python3
"""
Sinkronisasi Harian Pagi SIMRS Rawat Inap Ruang Kakap (http://192.168.234.100/rawatinap/).
Menarik daftar pasien aktif, status CPPT pagi hari ini, dan status pengisian Form Edukasi,
lalu menyimpannya ke simrs_daily_status.json (aman UU PDP: hanya hash identitas & nomor bed).
"""

from __future__ import annotations

import hashlib
import http.cookiejar
import json
import os
import re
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


def is_cppt_perawat_kakap(row: dict) -> bool:
    """Hanya hitung CPPT oleh Perawat Ruang Kakap; kecualikan Dokter, PPA lain, dan ruangan lain."""
    role = str(row.get("JenisPegawai") or "").lower()
    ruangan = str(row.get("NamaRuangan") or "").lower()
    if not role or "kakap" not in ruangan:
        return False
    if any(excl in role for excl in ("dokter", "gizi", "nutri", "apoteker", "farmasi", "fisio")):
        return False
    return any(incl in role for incl in ("perawat", "paramedis", "ners", "bidan"))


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
    results = []
    missing_cppt = 0
    missing_edu = 0
    missing_both = 0

    for p in active_patients:
        no_pend = str(p.get("NoPendaftaran") or "").strip()
        no_cm = str(p.get("NoCM") or "").strip()
        nama = str(p.get("NamaPasien") or "").strip()
        bed = extract_bed(p.get("cardFooter", ""))
        room_raw = clean_room_bed_raw(p.get("cardFooter", ""))

        # 1. CPPT Pagi
        cppt_resp = fetch_json(opener, f"{SIMRS_BASE_URL}/CpptPerawat/getRiwayat", {"NoPendaftaran": no_pend})
        cppt_rows = cppt_resp.get("data", []) if isinstance(cppt_resp, dict) else []
        times_today, pagi_count = parse_cppt_today_times(cppt_rows, today_label)
        has_cppt_pagi = pagi_count > 0

        # 2. Form Edukasi
        q_edu = urllib.parse.urlencode({"NoPendaftaran": no_pend, "NoCM": no_cm})
        asesmen_resp = fetch_json(opener, f"{SIMRS_BASE_URL}/InformasiEdukasi/riwayatAsesmenEdukasi?{q_edu}")
        q_mat = urllib.parse.urlencode({"NoPendaftaran": no_pend, "KdRuangan": KD_RUANGAN_KAKAP, "NoCM": no_cm})
        materi_resp = fetch_json(opener, f"{SIMRS_BASE_URL}/InformasiEdukasi/KebutuhanMateriEdukasi_getData?{q_mat}")

        asesmen = asesmen_resp.get("asesmen") if isinstance(asesmen_resp, dict) else None
        kebutuhan = asesmen_resp.get("kebutuhan") if isinstance(asesmen_resp, dict) else None
        perencanaan = asesmen_resp.get("perencanaan") if isinstance(asesmen_resp, dict) else None

        has_asesmen = bool(asesmen and str(asesmen.get("NoPendaftaran") or "") == no_pend)
        has_kebutuhan = bool(kebutuhan and str(kebutuhan.get("NoPendaftaran") or "") == no_pend)
        has_perencanaan = bool(perencanaan and str(perencanaan.get("NoPendaftaran") or "") == no_pend)
        materi_count = len(materi_resp) if isinstance(materi_resp, list) else 0
        has_form_edukasi = has_asesmen or has_kebutuhan or has_perencanaan or materi_count > 0

        if not has_cppt_pagi:
            missing_cppt += 1
        if not has_form_edukasi:
            missing_edu += 1
        if not has_cppt_pagi and not has_form_edukasi:
            missing_both += 1

        results.append({
            "mrHash": hash_mr(no_cm),
            "nameHash": hash_name(nama),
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

    return {
        "success": True,
        "fetchedAtWib": payload["fetchedAtWib"],
        "totalPatients": len(results),
        "summary": payload["summary"],
    }


if __name__ == "__main__":
    res = run_sync()
    print(json.dumps(res, indent=2, ensure_ascii=False))
    sys.exit(0 if res.get("success") else 1)

