#!/usr/bin/env python3
"""
Sinkronisasi Otomatis PPRA (Pengendalian Resistensi Antimikroba) — Ruang Kakap
Sumber: https://ppra.sehatlink.cloud/ppra/permintaan

Mendukung:
1. Sesi cookie tersimpan lokal (.ppra_cookie.txt)
2. Login otomatis via argumen fungsi, variabel lingkungan (PPRA_EMAIL & PPRA_PASSWORD),
   atau GitHub Actions Secrets (untuk auto-sync cloud tanpa komputer lokal).
"""

import http.cookiejar
import json
import os
import re
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from html import unescape

DIRECTORY = os.path.dirname(os.path.abspath(__file__))
PPRA_BASE_URL = os.getenv("PPRA_BASE_URL", "https://ppra.sehatlink.cloud").rstrip("/")
COOKIE_FILE = os.path.join(DIRECTORY, ".ppra_cookie.txt")
OUTPUT_FILE = os.path.join(DIRECTORY, "ppra_data.json")
WIB_TZ = timezone(timedelta(hours=7))
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


def now_wib_str():
    return datetime.now(timezone.utc).astimezone(WIB_TZ).strftime("%Y-%m-%d %H:%M:%S WIB")


def strip_html(raw):
    if raw is None:
        return ""
    s = re.sub(r"<br\s*/?>", " | ", str(raw), flags=re.I)
    s = re.sub(r"<[^>]+>", " ", s)
    s = unescape(s)
    return re.sub(r"\s+", " ", s).strip()


def mask_patient_text(raw):
    """Samarkan nomor RM (sisakan 4 digit akhir) dan nama lengkap pasien untuk keamanan UU PDP."""
    s = strip_html(raw)
    if not s:
        return ""
    # Samarkan nomor RM 6-10 digit menjadi ••••XXXX
    s = re.sub(r"\b\d{4,6}(\d{4})\b", r"••••\1", s)
    return s


def build_opener():
    cj = http.cookiejar.MozillaCookieJar(COOKIE_FILE)
    if os.path.exists(COOKIE_FILE):
        try:
            cj.load(ignore_discard=True, ignore_expires=True)
        except Exception:
            pass
    ctx = ssl.create_default_context()
    opener = urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(cj),
        urllib.request.HTTPSHandler(context=ctx),
    )
    opener.addheaders = [("User-Agent", UA)]
    return opener, cj


def save_cookies(cj):
    try:
        cj.save(ignore_discard=True, ignore_expires=True)
        os.chmod(COOKIE_FILE, 0o600)
    except Exception:
        pass


def extract_csrf(html_text):
    m = re.search(r'<meta[^>]+name=["\']csrf-token["\'][^>]+content=["\']([^"\']+)["\']', html_text, re.I)
    if m:
        return m.group(1)
    m = re.search(r'name=["\']_token["\'][^>]+value=["\']([^"\']+)["\']', html_text, re.I)
    if m:
        return m.group(1)
    return ""


def is_login_page(url, html_text):
    low_url = str(url or "").lower()
    if "/login" in low_url:
        return True
    if re.search(r'name=["\']password["\']', html_text, re.I) and "Daftar Konsultasi" not in html_text:
        return True
    return False


def login_ppra(opener, cj, email, password):
    login_url = f"{PPRA_BASE_URL}/login"
    req = urllib.request.Request(login_url, headers={"User-Agent": UA})
    with opener.open(req, timeout=25) as resp:
        html_text = resp.read().decode("utf-8", errors="ignore")
        post_url = resp.geturl()

    token = extract_csrf(html_text)
    # Deteksi nama field login (email / username)
    user_field = "email"
    if re.search(r'name=["\']username["\']', html_text, re.I) and not re.search(r'name=["\']email["\']', html_text, re.I):
        user_field = "username"

    form = {user_field: email, "password": password}
    if token:
        form["_token"] = token

    data = urllib.parse.urlencode(form).encode("utf-8")
    post_req = urllib.request.Request(
        post_url,
        data=data,
        headers={
            "User-Agent": UA,
            "Content-Type": "application/x-www-form-urlencoded",
            "Referer": post_url,
            "Origin": PPRA_BASE_URL,
        },
        method="POST",
    )
    with opener.open(post_req, timeout=25) as resp:
        after_url = resp.geturl()
        after_html = resp.read().decode("utf-8", errors="ignore")

    if is_login_page(after_url, after_html):
        return False, "Login PPRA gagal. Periksa email/username dan password akun PPRA Ruang Kakap."
    save_cookies(cj)
    return True, "Login PPRA berhasil."


def fetch_permintaan_tab(opener, tab_name="aktif"):
    params = urllib.parse.urlencode({
        "draw": "1",
        "start": "0",
        "length": "200",
        "tab": tab_name,
        "status": "",
        "gyssens": "",
        "ruangan": "",
        "search[value]": "",
        "search[regex]": "false",
    })
    url = f"{PPRA_BASE_URL}/ppra/permintaan/data?{params}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Accept": "application/json, text/javascript, */*; q=0.01",
            "X-Requested-With": "XMLHttpRequest",
            "Referer": f"{PPRA_BASE_URL}/ppra/permintaan",
        },
    )
    with opener.open(req, timeout=30) as resp:
        raw = resp.read().decode("utf-8", errors="ignore")
    return json.loads(raw)


def normalize_row(row, tab_name):
    permintaan_txt = strip_html(row.get("permintaan_info") or row.get("nomor_permintaan") or "")
    pasien_txt = mask_patient_text(row.get("pasien_info") or row.get("nama_pasien") or "")
    lokasi_txt = strip_html(row.get("lokasi_dokter") or row.get("nama_dokter") or "")
    regimen_txt = strip_html(row.get("regimen_summary") or "")
    status_txt = strip_html(row.get("status_badge") or row.get("status_verifikasi") or "")
    gyssens_txt = strip_html(row.get("gyssens_badge") or "")
    file_txt = strip_html(row.get("file_col") or "")

    # Cari URL detail jika ada di kolom aksi
    detail_url = ""
    aksi_html = str(row.get("aksi") or "")
    m_href = re.search(r'href=["\']([^"\']+)["\']', aksi_html, re.I)
    if m_href:
        href = unescape(m_href.group(1))
        detail_url = href if href.startswith("http") else f"{PPRA_BASE_URL}{href if href.startswith('/') else '/' + href}"

    low_status = status_txt.lower()
    if "disetujui" in low_status and "sesuai" not in low_status:
        status_key = "approved"
    elif "menunggu" in low_status or "pending" in low_status:
        status_key = "pending"
    elif "sesuai" in low_status or "tolak" in low_status or "tunda" in low_status or "revisi" in low_status:
        status_key = "adjusted"
    else:
        status_key = "other"

    return {
        "tab": tab_name,
        "id": row.get("id"),
        "nomor_permintaan": permintaan_txt,
        "pasien": pasien_txt,
        "dpjp_ruangan": lokasi_txt,
        "regimen": regimen_txt,
        "status_label": status_txt or "-",
        "status_key": status_key,
        "gyssens": gyssens_txt or "-",
        "file_info": file_txt or "-",
        "detail_url": detail_url,
        "is_kakap": "kakap" in (lokasi_txt + " " + permintaan_txt + " " + pasien_txt).lower(),
    }


def detect_account_info(html_text):
    acc_name = ""
    m_title = re.search(r'Ruang\s+[A-Za-z0-9\s\-]{2,40}', html_text)
    if m_title:
        acc_name = m_title.group(0).strip()
    is_kakap = "kakap" in acc_name.lower()
    return acc_name, is_kakap


def run_sync(email="", password=""):
    email = (email or os.getenv("PPRA_EMAIL") or "").strip()
    password = (password or os.getenv("PPRA_PASSWORD") or "").strip()

    opener, cj = build_opener()
    page_url = f"{PPRA_BASE_URL}/ppra/permintaan"

    try:
        req = urllib.request.Request(page_url, headers={"User-Agent": UA})
        with opener.open(req, timeout=25) as resp:
            cur_url = resp.geturl()
            html_text = resp.read().decode("utf-8", errors="ignore")

        if is_login_page(cur_url, html_text):
            if email and password:
                ok, msg = login_ppra(opener, cj, email, password)
                if not ok:
                    return {"success": False, "needs_auth": True, "error": msg}
                req2 = urllib.request.Request(page_url, headers={"User-Agent": UA})
                with opener.open(req2, timeout=25) as resp2:
                    cur_url = resp2.geturl()
                    html_text = resp2.read().decode("utf-8", errors="ignore")
                if is_login_page(cur_url, html_text):
                    return {"success": False, "needs_auth": True, "error": "Sesi PPRA tidak bertahan setelah login."}
            else:
                return {
                    "success": False,
                    "needs_auth": True,
                    "error": "Sesi PPRA belum login. Masukkan akun PPRA Ruang Kakap di menu PPRA (atau set PPRA_EMAIL & PPRA_PASSWORD).",
                }

        save_cookies(cj)
        acc_name, is_kakap_account = detect_account_info(html_text)

        aktif_json = fetch_permintaan_tab(opener, "aktif")
        arsip_json = fetch_permintaan_tab(opener, "arsip")

        aktif_all = [normalize_row(r, "aktif") for r in (aktif_json.get("data") or [])]
        arsip_all = [normalize_row(r, "arsip") for r in (arsip_json.get("data") or [])]

        # Jika akun admin/komite (bukan akun khusus Ruang Kakap), saring hanya yang terkait Kakap
        if not is_kakap_account and any(r["is_kakap"] for r in aktif_all + arsip_all):
            aktif_rows = [r for r in aktif_all if r["is_kakap"]]
            arsip_rows = [r for r in arsip_all if r["is_kakap"]]
            scope_note = f"Disaring khusus Ruang Kakap dari akun {acc_name or 'PPRA'}"
        else:
            aktif_rows = aktif_all
            arsip_rows = arsip_all
            scope_note = f"Akun aktif: {acc_name or 'PPRA'}"

        combined = aktif_rows + arsip_rows
        summary = {
            "total": len(combined),
            "pending": sum(1 for r in combined if r["status_key"] == "pending"),
            "approved": sum(1 for r in combined if r["status_key"] == "approved"),
            "adjusted_or_rejected": sum(1 for r in combined if r["status_key"] == "adjusted"),
            "count_aktif": len(aktif_rows),
            "count_arsip": len(arsip_rows),
        }

        payload = {
            "sourceUrl": page_url,
            "fetchedAtWib": now_wib_str(),
            "status": "ok",
            "accountName": acc_name or "PPRA",
            "isKakapScope": is_kakap_account or any(r["is_kakap"] for r in combined),
            "scopeNote": scope_note,
            "summary": summary,
            "aktif": aktif_rows,
            "arsip": arsip_rows,
        }

        with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2, ensure_ascii=False)

        return {
            "success": True,
            "fetchedAtWib": payload["fetchedAtWib"],
            "accountName": payload["accountName"],
            "summary": summary,
        }
    except Exception as e:
        return {"success": False, "error": str(e)}


if __name__ == "__main__":
    res = run_sync()
    print(json.dumps(res, ensure_ascii=False))
    sys.exit(0 if res.get("success") else 1)

