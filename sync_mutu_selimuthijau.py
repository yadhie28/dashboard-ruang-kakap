#!/usr/bin/env python3
"""
Sinkronisasi Otomatis Portal Mutu RSDS — SELIMUT HIJAU (Ruangan Kakap)
Sumber: https://mutursds.id/selimuthijau/

Mendukung:
1. Sesi cookie tersimpan lokal (.mutu_cookie.txt)
2. Login otomatis via argumen fungsi, variabel lingkungan (MUTU_USERNAME & MUTU_PASSWORD),
   atau GitHub Actions Secrets (untuk auto-sync cloud tanpa komputer lokal).
"""

import http.cookiejar
import json
import os
import re
import ssl
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from html import unescape

DIRECTORY = os.path.dirname(os.path.abspath(__file__))
MUTU_BASE_URL = os.getenv("MUTU_BASE_URL", "https://mutursds.id/selimuthijau").rstrip("/")
COOKIE_FILE = os.path.join(DIRECTORY, ".mutu_cookie.txt")
OUTPUT_FILE = os.path.join(DIRECTORY, "mutu_selimuthijau_data.json")
WIB_TZ = timezone(timedelta(hours=7))
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


def now_wib_str():
    return datetime.now(timezone.utc).astimezone(WIB_TZ).strftime("%Y-%m-%d %H:%M:%S WIB")


def strip_html(raw):
    if raw is None:
        return ""
    s = re.sub(r"<[^>]+>", " ", str(raw))
    return re.sub(r"\s+", " ", unescape(s)).strip()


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


def is_login_page(html_text):
    return bool(re.search(r'type=["\']password["\']', html_text, re.I))


def login_mutu(opener, cj, username, password):
    login_url = f"{MUTU_BASE_URL}/"
    req = urllib.request.Request(login_url, headers={"User-Agent": UA})
    with opener.open(req, timeout=25) as resp:
        html_text = resp.read().decode("utf-8", errors="ignore")
        post_url = resp.geturl()

    # Ekstrak seluruh input hidden (termasuk javax.faces.ViewState & form ID JSF)
    form_data = {}
    for m in re.finditer(r'<input[^>]+>', html_text, re.I):
        tag = m.group(0)
        name_m = re.search(r'name=["\']([^"\']+)["\']', tag, re.I)
        if not name_m:
            continue
        name = name_m.group(1)
        type_m = re.search(r'type=["\']([^"\']+)["\']', tag, re.I)
        itype = (type_m.group(1) if type_m else "text").lower()
        val_m = re.search(r'value=["\']([^"\']*)["\']', tag, re.I)
        val = unescape(val_m.group(1)) if val_m else ""
        if itype == "hidden":
            form_data[name] = val
        elif itype == "password":
            form_data[name] = password
        elif itype in ("text", "email") and any(k in name.lower() for k in ("user", "login", "nama", "nip", "email")):
            form_data[name] = username

    # Pastikan tombol submit JSF ikut terkirim bila ada
    btn_m = re.search(r'<(?:button|input)[^>]+type=["\']submit["\'][^>]+name=["\']([^"\']+)["\']', html_text, re.I)
    if btn_m:
        form_data[btn_m.group(1)] = ""

    encoded = urllib.parse.urlencode(form_data).encode("utf-8")
    post_req = urllib.request.Request(
        post_url,
        data=encoded,
        headers={
            "User-Agent": UA,
            "Content-Type": "application/x-www-form-urlencoded",
            "Referer": post_url,
        },
        method="POST",
    )
    with opener.open(post_req, timeout=25) as resp:
        after_html = resp.read().decode("utf-8", errors="ignore")

    if is_login_page(after_html):
        return False, "Login Portal Mutu (SELIMUT HIJAU) gagal. Periksa username dan password."
    save_cookies(cj)
    return True, "Login Portal Mutu berhasil."


def parse_inm_rows(html_text):
    rows = []
    for tr_m in re.finditer(r"<tr[^>]*>(.*?)</tr>", html_text, re.I | re.S):
        cells = [strip_html(td) for td in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", tr_m.group(1), re.I | re.S)]
        if len(cells) >= 3 and any("kakap" in c.lower() or "kepatuhan" in c.lower() or "identifikasi" in c.lower() or "visite" in c.lower() or "kritis" in c.lower() for c in cells):
            rows.append(cells)
    return rows


def run_sync(username="", password=""):
    username = (username or os.getenv("MUTU_USERNAME") or "").strip()
    password = (password or os.getenv("MUTU_PASSWORD") or "").strip()

    opener, cj = build_opener()
    target_url = f"{MUTU_BASE_URL}/lpinmr.xhtml"

    try:
        req = urllib.request.Request(target_url, headers={"User-Agent": UA})
        with opener.open(req, timeout=25) as resp:
            html_text = resp.read().decode("utf-8", errors="ignore")

        if is_login_page(html_text):
            if username and password:
                ok, msg = login_mutu(opener, cj, username, password)
                if not ok:
                    return {"success": False, "needs_auth": True, "error": msg}
                req2 = urllib.request.Request(target_url, headers={"User-Agent": UA})
                with opener.open(req2, timeout=25) as resp2:
                    html_text = resp2.read().decode("utf-8", errors="ignore")
                if is_login_page(html_text):
                    return {"success": False, "needs_auth": True, "error": "Sesi Portal Mutu tidak bertahan setelah login."}
            else:
                return {
                    "success": False,
                    "needs_auth": True,
                    "error": "Sesi Portal Mutu (mutursds.id) belum login. Login di Portal Mutu atau set MUTU_USERNAME & MUTU_PASSWORD.",
                }

        save_cookies(cj)
        parsed_rows = parse_inm_rows(html_text)
        payload = {
            "sourceUrl": target_url,
            "fetchedAtWib": now_wib_str(),
            "status": "ok",
            "unitExact": "Ruangan Kakap (Enggang Gading)",
            "rowCount": len(parsed_rows),
            "rows": parsed_rows[:200],
        }
        with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2, ensure_ascii=False)

        return {
            "success": True,
            "fetchedAtWib": payload["fetchedAtWib"],
            "rowCount": len(parsed_rows),
        }
    except Exception as e:
        return {"success": False, "error": str(e)}


if __name__ == "__main__":
    res = run_sync()
    print(json.dumps(res, ensure_ascii=False))
    sys.exit(0 if res.get("success") else 1)

