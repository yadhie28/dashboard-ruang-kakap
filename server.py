#!/usr/bin/env python3
"""
Server Dashboard Ruang Kakap - RSUD Dr. Soedarso Pontianak
Menyajikan UI Dashboard dan Menyediakan Sinkronisasi Otomatis/Manual dari Google Spreadsheet:
https://docs.google.com/spreadsheets/d/1-5y9GuHIFbHE0OwS5_tfvdC9j9DMLO55i7uQyKpAKhY/edit?usp=sharing
"""

import http.server
import socketserver
import os
import json
import urllib.request
import subprocess
import sys
import threading
import time
import urllib.parse
from datetime import datetime, timedelta, timezone
import kakap_clinical_db as cdb

DEFAULT_PORT = 3000
DIRECTORY = os.path.dirname(os.path.abspath(__file__))
CLINICAL_DB_PATH = os.path.join(DIRECTORY, "kakap_clinical.db")
PORTAL_PASSWORDS_FILE = os.path.join(DIRECTORY, "portal_passwords.json")
PORTAL_LOGIN_LOG_FILE = os.path.join(DIRECTORY, "portal_login_log.json")
FORMASI_SHIFT_FILE = os.path.join(DIRECTORY, "kakap_formasi_shift.json")
SDKI_JS_PATH = os.path.join(DIRECTORY, "sdki_siki_slki_data.js")
SYNC_INFO_FILE = os.path.join(DIRECTORY, "sync_info.json")
portal_auth_lock = threading.Lock()
SPREADSHEET_URL = "https://docs.google.com/spreadsheets/d/1-5y9GuHIFbHE0OwS5_tfvdC9j9DMLO55i7uQyKpAKhY/export?format=xlsx"

SCHEDULE_HOURS = [
    {"hour": 7, "minute": 0, "name": "Shift Pagi", "desc": "Operan Jaga Malam ➔ Pagi"},
    {"hour": 14, "minute": 0, "name": "Shift Sore", "desc": "Operan Jaga Pagi ➔ Sore"},
    {"hour": 20, "minute": 0, "name": "Shift Malam", "desc": "Operan Jaga Sore ➔ Malam"}
]

sync_lock = threading.Lock()
sync_state = {
    "is_syncing": False,
    "last_sync": None,
    "last_status": "idle",
    "last_message": "Server lokal aktif. Sinkronisasi & pengiriman sensus WA resmi ditangani tunggal oleh Cloud GitHub Actions (07.00, 14.00, 20.00 WIB).",
    "sync_count": 0,
    "history": []
}

SIMRS_SYNC_FILE = os.path.join(DIRECTORY, "simrs_daily_status.json")
SIMRS_SYNC_HOUR = int(os.getenv("SIMRS_SYNC_HOUR", "7"))
SIMRS_SYNC_MINUTE = int(os.getenv("SIMRS_SYNC_MINUTE", "5"))
WIB_TZ = timezone(timedelta(hours=7))

simrs_sync_lock = threading.Lock()
simrs_sync_state = {
    "is_syncing": False,
    "last_sync_date": None,
    "last_status": "idle",
    "last_message": "Menunggu jadwal tarik pagi SIMRS (07:05 WIB)"
}

def execute_simrs_sync(trigger_type="scheduled", username="", password=""):
    if not simrs_sync_lock.acquire(blocking=False):
        return {"success": False, "error": "Sinkronisasi SIMRS sedang berlangsung."}
    simrs_sync_state["is_syncing"] = True
    try:
        import simrs_morning_sync
        res = simrs_morning_sync.run_sync(username=username, password=password)
        today_str = datetime.now(timezone.utc).astimezone(WIB_TZ).strftime("%Y-%m-%d")
        if res.get("success"):
            simrs_sync_state["last_sync_date"] = today_str
            simrs_sync_state["last_status"] = "success"
            simrs_sync_state["last_message"] = f"Sukses tarik SIMRS ({trigger_type}) pada {res.get('fetchedAtWib')}"
        else:
            simrs_sync_state["last_status"] = "error"
            simrs_sync_state["last_message"] = res.get("error", "Gagal tarik SIMRS")
        return res
    except Exception as e:
        simrs_sync_state["last_status"] = "error"
        simrs_sync_state["last_message"] = str(e)
        return {"success": False, "error": str(e)}
    finally:
        simrs_sync_state["is_syncing"] = False
        simrs_sync_lock.release()

def simrs_morning_scheduler_loop():
    """Tarik data SIMRS (http://192.168.234.100/rawatinap/) otomatis setiap pagi pukul 07:05 WIB."""
    while True:
        try:
            now = datetime.now(timezone.utc).astimezone(WIB_TZ)
            today_str = now.strftime("%Y-%m-%d")
            past_target = (now.hour > SIMRS_SYNC_HOUR) or (now.hour == SIMRS_SYNC_HOUR and now.minute >= SIMRS_SYNC_MINUTE)
            if past_target and simrs_sync_state.get("last_sync_date") != today_str:
                already_today = False
                if os.path.exists(SIMRS_SYNC_FILE):
                    try:
                        with open(SIMRS_SYNC_FILE, "r", encoding="utf-8") as f:
                            existing = json.load(f)
                        if str(existing.get("fetchedAtWib", "")).startswith(today_str):
                            already_today = True
                            simrs_sync_state["last_sync_date"] = today_str
                            simrs_sync_state["last_status"] = "success"
                            simrs_sync_state["last_message"] = f"Data SIMRS hari ini tersedia ({existing.get('fetchedAtWib')})"
                    except Exception:
                        pass
                if not already_today:
                    print(f"[SIMRS-AUTO] Menjalankan tarik data pagi SIMRS ({now.strftime('%Y-%m-%d %H:%M WIB')})...")
                    execute_simrs_sync(trigger_type="auto_pagi")
        except Exception as e:
            print(f"[SIMRS-AUTO WARN] {e}")
        time.sleep(60)

def load_sync_info():
    global sync_state
    if os.path.exists(SYNC_INFO_FILE):
        try:
            with open(SYNC_INFO_FILE, "r", encoding="utf-8") as f:
                saved = json.load(f)
                sync_state["last_sync"] = saved.get("last_sync")
                sync_state["last_status"] = saved.get("last_status", "success")
                sync_state["last_message"] = saved.get("last_message", "Tersinkronisasi")
                sync_state["sync_count"] = saved.get("sync_count", 0)
                sync_state["history"] = saved.get("history", [])[-20:]
        except Exception as e:
            print(f"[WARN] Gagal membaca sync_info.json: {e}")

def save_sync_info():
    try:
        with open(SYNC_INFO_FILE, "w", encoding="utf-8") as f:
            json.dump({
                "last_sync": sync_state["last_sync"],
                "last_status": sync_state["last_status"],
                "last_message": sync_state["last_message"],
                "sync_count": sync_state["sync_count"],
                "history": sync_state["history"][-20:]
            }, f, indent=2, ensure_ascii=False)
    except Exception as e:
        print(f"[WARN] Gagal menyimpan sync_info.json: {e}")

def get_next_scheduled_sync(now=None):
    if now is None:
        now = datetime.now()
    candidates = []
    for s in SCHEDULE_HOURS:
        t_today = now.replace(hour=s["hour"], minute=s["minute"], second=0, microsecond=0)
        if t_today > now:
            candidates.append((t_today, s["name"], s["desc"]))
        else:
            t_tomorrow = t_today + timedelta(days=1)
            candidates.append((t_tomorrow, s["name"], s["desc"]))
    candidates.sort(key=lambda x: x[0])
    target_dt, shift_name, shift_desc = candidates[0]
    diff = target_dt - now
    total_seconds = int(diff.total_seconds())
    hours = total_seconds // 3600
    minutes = (total_seconds % 3600) // 60
    return {
        "next_sync_datetime": target_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "shift_name": shift_name,
        "shift_desc": shift_desc,
        "countdown_seconds": total_seconds,
        "countdown_human": f"{hours} jam {minutes} menit lagi",
        "schedule_targets": ["07:00 WIB", "14:00 WIB", "20:00 WIB"]
    }

def execute_sync(trigger_type="manual"):
    global sync_state
    if not sync_lock.acquire(blocking=False):
        return {
            "success": False,
            "error": "Sinkronisasi sedang berlangsung oleh proses lain.",
            "is_syncing": True
        }

    sync_state["is_syncing"] = True
    start_time = datetime.now()
    log_time_str = start_time.strftime("%Y-%m-%d %H:%M:%S")
    print(f"\n========================================================")
    print(f"[SYNC START] ({trigger_type.upper()}) pada {log_time_str}")
    print(f"========================================================")

    try:
        dest_xlsx = os.path.join(DIRECTORY, "kakap_data.xlsx")
        print(f"[SYNC] Mengunduh data terbaru dari Google Sheets...")
        req = urllib.request.Request(
            SPREADSHEET_URL,
            headers={"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"}
        )
        with urllib.request.urlopen(req, timeout=45) as resp, open(dest_xlsx, "wb") as f:
            f.write(resp.read())
        print(f"[SYNC] Berhasil diunduh: {os.path.getsize(dest_xlsx)} bytes")

        print(f"[SYNC] Menjalankan parser data (run_build_data.py)...")
        script_path = os.path.join(DIRECTORY, "run_build_data.py")
        res = subprocess.run([sys.executable, script_path, "--no-download"], cwd=DIRECTORY, capture_output=True, text=True, check=True)
        print(f"[SYNC] Hasil build:\n{res.stdout.strip()}")

        # Sinkronkan juga Google Sheets pendukung (Surat Keluar & Ketergantungan)
        for aux_script in ("sync_surat_keluar.py", "sync_ketergantungan.py"):
            aux_path = os.path.join(DIRECTORY, aux_script)
            if os.path.exists(aux_path):
                try:
                    aux_res = subprocess.run([sys.executable, aux_path], cwd=DIRECTORY, capture_output=True, text=True, timeout=60)
                    print(f"[SYNC] {aux_script} (rc={aux_res.returncode}): {(aux_res.stdout or '').strip()[:160]}")
                except Exception as aux_err:
                    print(f"[SYNC WARN] {aux_script}: {aux_err}")

        duration = (datetime.now() - start_time).total_seconds()
        sync_state["last_sync"] = log_time_str
        sync_state["last_status"] = "success"
        sync_state["last_message"] = f"Sukses sinkronisasi {trigger_type} ({duration:.1f} detik)"
        sync_state["sync_count"] += 1
        sync_state["history"].append({
            "timestamp": log_time_str,
            "trigger": trigger_type,
            "status": "success",
            "duration": f"{duration:.1f}s"
        })
        save_sync_info()
        print(f"[SYNC FINISH] Berhasil dalam {duration:.1f}s")
        return {"success": True, "timestamp": log_time_str, "duration": f"{duration:.1f}s"}

    except Exception as e:
        duration = (datetime.now() - start_time).total_seconds()
        err_msg = str(e)
        print(f"[SYNC ERROR] {err_msg}")
        sync_state["last_sync"] = log_time_str
        sync_state["last_status"] = "error"
        sync_state["last_message"] = f"Gagal: {err_msg}"
        sync_state["history"].append({
            "timestamp": log_time_str,
            "trigger": trigger_type,
            "status": "error",
            "error": err_msg
        })
        save_sync_info()
        return {"success": False, "error": err_msg}
    finally:
        sync_state["is_syncing"] = False
        sync_lock.release()


AUTO_SYNC_COOLDOWN_SECONDS = int(os.getenv("KAKAP_AUTO_SYNC_COOLDOWN", "600"))
AUTO_SYNC_PUBLISH_FILES = [
    "dashboard_data.json",
    "hospital_indicators.json",
    "clinical_pathways.json",
    "surat_keluar_data.json",
    "ketergantungan_data.json",
    "simrs_daily_status.json",
    "simrs_daily_status.js",
    "simrs_erm_status.json",
    "simrs_cppt_instruksi.json",
    "amprah_data.json",
    "sidekap_ikp_data.json",
    "ppra_data.json",
    "mutu_selimuthijau_data.json",
    "portal_passwords.json",
]

auto_sync_all_lock = threading.Lock()
auto_sync_all_state = {
    "is_syncing": False,
    "last_started_ts": 0.0,
    "last_completed_ts": 0.0,
    "last_completed_wib": None,
    "last_trigger": None,
    "last_user_id": "",
    "last_user_name": "",
    "last_published": False,
    "last_publish_message": "",
    "sources": {},
}


def _publish_data_to_github(trigger_type="on_open"):
    """Commit & push file data JSON yang berubah agar komputer lain (GitHub Pages) langsung terupdate."""
    try:
        existing_files = [f for f in AUTO_SYNC_PUBLISH_FILES if os.path.exists(os.path.join(DIRECTORY, f))]
        if not existing_files:
            return False, "Tidak ada file data untuk dipublikasikan."
        st = subprocess.run(
            ["git", "status", "--porcelain", "--"] + existing_files,
            cwd=DIRECTORY,
            capture_output=True,
            text=True,
            timeout=20,
        )
        if st.returncode != 0 or not st.stdout.strip():
            return False, "Data sudah sama dengan repositori (tidak perlu push)."

        subprocess.run(["git", "add", "--"] + existing_files, cwd=DIRECTORY, check=True, capture_output=True, text=True, timeout=20)
        now_wib = datetime.now(timezone.utc).astimezone(WIB_TZ).strftime("%Y-%m-%d %H:%M WIB")
        msg = f"chore(auto-sync-all): perbarui data Dashboard Kakap ({trigger_type}, {now_wib})"
        cm = subprocess.run(["git", "commit", "-m", msg], cwd=DIRECTORY, capture_output=True, text=True, timeout=30)
        if cm.returncode != 0:
            return False, (cm.stderr or cm.stdout or "Commit dilewati").strip()[:160]
        ps = subprocess.run(["git", "push", "origin", "main"], cwd=DIRECTORY, capture_output=True, text=True, timeout=60)
        if ps.returncode != 0:
            return False, f"Push gagal: {(ps.stderr or ps.stdout or '').strip()[:160]}"
        return True, f"Dipublikasikan ke GitHub Pages pada {now_wib}"
    except Exception as e:
        return False, f"Publish dilewati: {e}"


def _record_portal_login_event(user_id, user_name=""):
    uid = str(user_id or "").strip()
    if uid not in cdb.PORTAL_STAFF_IDS:
        return []
    now = datetime.now(timezone.utc).astimezone(WIB_TZ)
    hh = now.hour
    if 7 <= hh < 14:
        shift = "P"
        shift_date = now.strftime("%Y-%m-%d")
    elif 14 <= hh < 21:
        shift = "S"
        shift_date = now.strftime("%Y-%m-%d")
    else:
        shift = "M"
        shift_date = (now - timedelta(days=1)).strftime("%Y-%m-%d") if hh < 7 else now.strftime("%Y-%m-%d")
    login_at_wib = now.strftime("%Y-%m-%d %H:%M:%S WIB")

    with portal_auth_lock:
        entries = []
        if os.path.exists(PORTAL_LOGIN_LOG_FILE):
            try:
                with open(PORTAL_LOGIN_LOG_FILE, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                if isinstance(raw, dict) and isinstance(raw.get("entries"), list):
                    entries = raw["entries"]
            except Exception:
                entries = []
        key = f"{uid}|{shift_date}|{shift}"
        existing = next((e for e in entries if f"{e.get('userId')}|{e.get('dateIso')}|{e.get('shift')}" == key), None)
        if existing is None:
            entries.append({
                "userId": uid,
                "name": str(user_name or uid),
                "dateIso": shift_date,
                "shift": shift,
                "loginAtWib": login_at_wib,
            })
        else:
            existing["lastSeenWib"] = login_at_wib
        entries = entries[-2000:]
        try:
            tmp = PORTAL_LOGIN_LOG_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump({"version": 1, "updatedAt": login_at_wib, "entries": entries}, f, indent=2, ensure_ascii=False)
            os.replace(tmp, PORTAL_LOGIN_LOG_FILE)
        except Exception:
            pass
        return entries


def _publish_portal_passwords_to_github(action_label="update"):
    """Commit & push khusus portal_passwords.json agar password baru tersinkron ke GitHub Pages & perangkat lain."""
    try:
        rel_file = "portal_passwords.json"
        abs_file = os.path.join(DIRECTORY, rel_file)
        if not os.path.exists(abs_file):
            return False, "File portal_passwords.json tidak ditemukan."
        st = subprocess.run(
            ["git", "status", "--porcelain", "--", rel_file],
            cwd=DIRECTORY,
            capture_output=True,
            text=True,
            timeout=15,
        )
        if st.returncode != 0 or not st.stdout.strip():
            return True, "Hash password sudah sinkron dengan repositori."

        subprocess.run(
            ["git", "add", "--", rel_file],
            cwd=DIRECTORY,
            check=True,
            capture_output=True,
            text=True,
            timeout=15,
        )
        now_wib = datetime.now(timezone.utc).astimezone(WIB_TZ).strftime("%Y-%m-%d %H:%M WIB")
        msg = f"chore(auth): sinkron hash password portal ({action_label}, {now_wib})"
        cm = subprocess.run(
            ["git", "commit", "-m", msg, "--", rel_file],
            cwd=DIRECTORY,
            capture_output=True,
            text=True,
            timeout=25,
        )
        if cm.returncode != 0:
            return False, (cm.stderr or cm.stdout or "Commit dilewati").strip()[:160]
        ps = subprocess.run(
            ["git", "push", "origin", "main"],
            cwd=DIRECTORY,
            capture_output=True,
            text=True,
            timeout=45,
        )
        if ps.returncode != 0:
            return False, f"Tersimpan di server lokal, tetapi push GitHub gagal: {(ps.stderr or ps.stdout or '').strip()[:140]}"
        return True, f"Tersimpan di server & dipublikasikan ke sistem ({now_wib})"
    except Exception as e:
        return False, f"Tersimpan di server lokal (publish dilewati: {e})"


def _auto_sync_all_worker(trigger_type="on_open", auto_publish=True):
    try:
        sources = {}

        # 1. Google Sheets (Sensus Harian + Surat Keluar + Ketergantungan)
        gs_res = execute_sync(trigger_type=f"auto_all:{trigger_type}")
        sources["google_sheets"] = {
            "ok": bool(gs_res.get("success")),
            "detail": gs_res.get("duration") or gs_res.get("error") or "selesai",
        }

        # 2. SIMRS Rawat Inap (LAN RSUD 192.168.234.100)
        simrs_res = execute_simrs_sync(trigger_type=f"auto_all:{trigger_type}")
        sources["simrs"] = {
            "ok": bool(simrs_res.get("success")),
            "needs_auth": bool(simrs_res.get("needs_auth")),
            "detail": simrs_res.get("fetchedAtWib") or simrs_res.get("error") or "selesai",
        }

        # 3. Sensi Logistik & Amprah (LAN RSUD 192.168.234.14 & 192.168.234.100)
        amprah_script = os.path.join(DIRECTORY, "sync_amprah_data.py")
        if os.path.exists(amprah_script):
            try:
                amp_res = subprocess.run([sys.executable, amprah_script], cwd=DIRECTORY, capture_output=True, text=True, timeout=60)
                sources["amprah"] = {
                    "ok": amp_res.returncode == 0,
                    "detail": (amp_res.stdout or amp_res.stderr or "").strip().splitlines()[-1][:160] if (amp_res.stdout or amp_res.stderr) else f"rc={amp_res.returncode}",
                }
            except Exception as amp_err:
                sources["amprah"] = {"ok": False, "detail": str(amp_err)[:160]}

        # 4. Portal Mutu RSDS — SELIMUT HIJAU (https://mutursds.id/selimuthijau/)
        try:
            import sync_mutu_selimuthijau
            mutu_res = sync_mutu_selimuthijau.run_sync()
            sources["portal_mutu"] = {
                "ok": bool(mutu_res.get("success")),
                "needs_auth": bool(mutu_res.get("needs_auth")),
                "detail": mutu_res.get("fetchedAtWib") or mutu_res.get("error") or "selesai",
            }
        except Exception as mutu_err:
            sources["portal_mutu"] = {"ok": False, "detail": str(mutu_err)[:160]}

        # 5. PPRA Konsultasi Antimikroba (https://ppra.sehatlink.cloud/ppra/permintaan)
        try:
            import sync_ppra
            ppra_res = sync_ppra.run_sync()
            sources["ppra"] = {
                "ok": bool(ppra_res.get("success")),
                "needs_auth": bool(ppra_res.get("needs_auth")),
                "detail": ppra_res.get("fetchedAtWib") or ppra_res.get("error") or "selesai",
            }
        except Exception as ppra_err:
            sources["ppra"] = {"ok": False, "detail": str(ppra_err)[:160]}

        published = False
        publish_msg = "Auto-publish dimatikan."
        if auto_publish:
            published, publish_msg = _publish_data_to_github(trigger_type=trigger_type)

        now_wib = datetime.now(timezone.utc).astimezone(WIB_TZ).strftime("%Y-%m-%d %H:%M:%S WIB")
        auto_sync_all_state["sources"] = sources
        auto_sync_all_state["last_completed_ts"] = time.time()
        auto_sync_all_state["last_completed_wib"] = now_wib
        auto_sync_all_state["last_published"] = published
        auto_sync_all_state["last_publish_message"] = publish_msg
        print(f"[AUTO-SYNC-ALL] Selesai pada {now_wib} | publish={published} ({publish_msg})")
    except Exception as e:
        print(f"[AUTO-SYNC-ALL ERROR] {e}")
    finally:
        auto_sync_all_state["is_syncing"] = False
        auto_sync_all_lock.release()


def trigger_auto_sync_all(trigger_type="on_open", force=False, auto_publish=True, user_id="", user_name=""):
    now_ts = time.time()
    elapsed = now_ts - float(auto_sync_all_state.get("last_completed_ts") or 0.0)
    if not force and auto_sync_all_state.get("last_completed_ts") and elapsed < AUTO_SYNC_COOLDOWN_SECONDS:
        rem = int(AUTO_SYNC_COOLDOWN_SECONDS - elapsed)
        return {
            "started": False,
            "skipped_cooldown": True,
            "cooldown_remaining_seconds": rem,
            "status": dict(auto_sync_all_state),
        }
    if not auto_sync_all_lock.acquire(blocking=False):
        return {
            "started": False,
            "already_running": True,
            "status": dict(auto_sync_all_state),
        }
    auto_sync_all_state["is_syncing"] = True
    auto_sync_all_state["last_started_ts"] = now_ts
    auto_sync_all_state["last_trigger"] = trigger_type
    auto_sync_all_state["last_user_id"] = str(user_id or "")
    auto_sync_all_state["last_user_name"] = str(user_name or "")
    if user_id or user_name:
        print(f"[AUTO-SYNC-ALL] Dipicu oleh akun: {user_name or user_id} ({trigger_type})")
    threading.Thread(
        target=_auto_sync_all_worker,
        args=(trigger_type, auto_publish),
        daemon=True,
    ).start()
    return {
        "started": True,
        "skipped_cooldown": False,
        "status": dict(auto_sync_all_state),
    }

MAX_JSON_BODY_BYTES = 10 * 1024 * 1024  # 10 MB batas aman payload JSON
AUTH_RATE_WINDOW_SEC = 60
AUTH_RATE_MAX_ATTEMPTS = 15
_auth_rate_lock = threading.Lock()
_auth_rate_buckets = {}


def _is_sensitive_static_path(req_path):
    """Blokir akses HTTP langsung ke file sensitif, konfigurasi tersembunyi, DB, & skrip server."""
    decoded = urllib.parse.unquote(req_path or "")
    norm = posixpath_norm = os.path.normpath(decoded.lstrip("/"))
    if norm.startswith("..") or "/.." in norm:
        return True
    parts = [p for p in decoded.split("/") if p]
    if any(p.startswith(".") for p in parts):
        return True
    lower = decoded.lower()
    blocked_exts = (".db", ".sqlite", ".sqlite3", ".py", ".sh", ".command", ".log", ".env")
    if lower.endswith(blocked_exts):
        return True
    return False


def _check_auth_rate_limit(client_ip):
    """Batasi frekuensi permintaan auth/login per IP untuk mencegah brute-force."""
    now = time.time()
    ip = str(client_ip or "unknown")
    with _auth_rate_lock:
        timestamps = [t for t in _auth_rate_buckets.get(ip, []) if now - t < AUTH_RATE_WINDOW_SEC]
        if len(timestamps) >= AUTH_RATE_MAX_ATTEMPTS:
            _auth_rate_buckets[ip] = timestamps
            return False
        timestamps.append(now)
        _auth_rate_buckets[ip] = timestamps
        return True


class DashboardRequestHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; "
            "script-src 'self' 'unsafe-inline' https://docs.google.com; "
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
            "font-src 'self' https://fonts.gstatic.com data:; "
            "img-src 'self' data: blob:; "
            "frame-src 'self' https://drive.google.com https://docs.google.com; "
            "connect-src 'self' https://script.google.com https://script.googleusercontent.com https://docs.google.com; "
            "frame-ancestors 'self'; base-uri 'self'; form-action 'self';"
        )
        super().end_headers()

    def _send_json(self, status_code, payload):
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(json.dumps(payload, ensure_ascii=False).encode("utf-8"))

    def _read_json_body(self):
        try:
            content_length = int(self.headers.get("Content-Length", 0))
        except (TypeError, ValueError):
            return {}
        if content_length <= 0 or content_length > MAX_JSON_BODY_BYTES:
            return {}
        post_data = self.rfile.read(content_length)
        try:
            parsed = json.loads(post_data.decode("utf-8"))
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}

    def do_HEAD(self):
        parsed = urllib.parse.urlparse(self.path)
        if _is_sensitive_static_path(parsed.path):
            self.send_error(403, "Forbidden")
            return
        super().do_HEAD()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        req_path = parsed.path

        if not req_path.startswith("/api/") and _is_sensitive_static_path(req_path):
            self.send_error(403, "Forbidden")
            return

        if req_path == "/api/erd/master":
            conn = cdb.get_conn(CLINICAL_DB_PATH)
            try:
                sdki = [dict(r) for r in conn.execute("SELECT * FROM master_sdki ORDER BY kode_sdki").fetchall()]
                gejala = [dict(r) for r in conn.execute("SELECT * FROM master_sdki_gejala").fetchall()]
                etiologi = [dict(r) for r in conn.execute("SELECT * FROM master_sdki_etiologi").fetchall()]
                slki = [dict(r) for r in conn.execute("SELECT * FROM master_slki ORDER BY kode_slki").fetchall()]
                kriteria = [dict(r) for r in conn.execute("SELECT * FROM master_slki_kriteria").fetchall()]
                siki = [dict(r) for r in conn.execute("SELECT * FROM master_siki ORDER BY kode_siki").fetchall()]
                tindakan = [dict(r) for r in conn.execute("SELECT * FROM master_siki_tindakan").fetchall()]
                mapping = [dict(r) for r in conn.execute("SELECT * FROM map_sdki_slki_siki").fetchall()]
                return self._send_json(200, {
                    "checklist": cdb.PHYSICAL_CHECKLIST_CATALOG,
                    "master_sdki": sdki,
                    "master_sdki_gejala": gejala,
                    "master_sdki_etiologi": etiologi,
                    "master_slki": slki,
                    "master_slki_kriteria": kriteria,
                    "master_siki": siki,
                    "master_siki_tindakan": tindakan,
                    "map_sdki_slki_siki": mapping,
                })
            finally:
                conn.close()

        if req_path.startswith("/api/asesmen/"):
            no_rawat = urllib.parse.unquote(req_path[len("/api/asesmen/"):])
            conn = cdb.get_conn(CLINICAL_DB_PATH)
            try:
                rows = [dict(r) for r in conn.execute(
                    "SELECT * FROM trx_asesmen_keperawatan WHERE no_rawat = ? ORDER BY id DESC LIMIT 10",
                    (no_rawat,)
                ).fetchall()]
                return self._send_json(200, {"no_rawat": no_rawat, "items": rows})
            finally:
                conn.close()

        if req_path.startswith("/api/askep/"):
            no_rawat = urllib.parse.unquote(req_path[len("/api/askep/"):])
            conn = cdb.get_conn(CLINICAL_DB_PATH)
            try:
                headers = [dict(r) for r in conn.execute(
                    """
                    SELECT h.*, s.kode_sdki, s.nama_diagnosis, l.kode_slki, l.nama_luaran
                    FROM trx_askep_header h
                    JOIN master_sdki s ON s.id = h.sdki_id
                    JOIN master_slki l ON l.id = h.slki_id
                    WHERE h.no_rawat = ? ORDER BY h.id DESC
                    """,
                    (no_rawat,)
                ).fetchall()]
                for h in headers:
                    h["slki_details"] = [dict(r) for r in conn.execute(
                        """
                        SELECT d.*, k.nama_kriteria, k.label_skor_1, k.label_skor_5
                        FROM trx_askep_slki_detail d
                        JOIN master_slki_kriteria k ON k.id = d.kriteria_id
                        WHERE d.askep_header_id = ?
                        """,
                        (h["id"],)
                    ).fetchall()]
                    h["siki_rencana"] = [dict(r) for r in conn.execute(
                        """
                        SELECT r.*, t.kelompok, t.deskripsi_tindakan
                        FROM trx_askep_siki_rencana r
                        JOIN master_siki_tindakan t ON t.id = r.tindakan_id
                        WHERE r.askep_header_id = ?
                        """,
                        (h["id"],)
                    ).fetchall()]
                    for r_item in h["siki_rencana"]:
                        r_item["implementasi"] = [dict(im) for im in conn.execute(
                            "SELECT * FROM trx_askep_implementasi WHERE rencana_siki_id = ? ORDER BY id DESC LIMIT 5",
                            (r_item["id"],)
                        ).fetchall()]
                return self._send_json(200, {"no_rawat": no_rawat, "items": headers})
            finally:
                conn.close()

        if req_path.startswith("/api/cppt/draft/"):
            no_rawat = urllib.parse.unquote(req_path[len("/api/cppt/draft/"):])
            conn = cdb.get_conn(CLINICAL_DB_PATH)
            try:
                return self._send_json(200, cdb.generate_cppt_draft(conn, no_rawat))
            finally:
                conn.close()

        if req_path.startswith("/api/cppt/"):
            no_rawat = urllib.parse.unquote(req_path[len("/api/cppt/"):])
            conn = cdb.get_conn(CLINICAL_DB_PATH)
            try:
                rows = [dict(r) for r in conn.execute(
                    "SELECT * FROM trx_cppt WHERE no_rawat = ? ORDER BY id DESC",
                    (no_rawat,)
                ).fetchall()]
                return self._send_json(200, {"no_rawat": no_rawat, "items": rows})
            finally:
                conn.close()

        if req_path.startswith("/api/handover/generate/"):
            no_rawat = urllib.parse.unquote(req_path[len("/api/handover/generate/"):])
            qs = urllib.parse.parse_qs(parsed.query)
            meta = {
                "nama": qs.get("nama", [f"Pasien {no_rawat}"])[0],
                "bed": qs.get("bed", ["-"])[0],
                "dpjp": qs.get("dpjp", ["-"])[0],
            }
            conn = cdb.get_conn(CLINICAL_DB_PATH)
            try:
                return self._send_json(200, cdb.generate_handover_sbar(conn, no_rawat, meta))
            finally:
                conn.close()

        if req_path == "/api/handover/ward":
            conn = cdb.get_conn(CLINICAL_DB_PATH)
            try:
                rows = [dict(r) for r in conn.execute(
                    "SELECT * FROM trx_handover ORDER BY id DESC LIMIT 100"
                ).fetchall()]
                ews_rows = [dict(r) for r in conn.execute(
                    """
                    SELECT a.no_rawat, a.skor_ews, a.ews_risk_level, a.alergi, a.skor_risiko_jatuh, a.status_puasa
                    FROM trx_asesmen_keperawatan a
                    INNER JOIN (
                        SELECT no_rawat, MAX(id) AS max_id FROM trx_asesmen_keperawatan GROUP BY no_rawat
                    ) latest ON latest.max_id = a.id
                    """
                ).fetchall()]
                return self._send_json(200, {"handovers": rows, "latest_asesmen": {r["no_rawat"]: r for r in ews_rows}})
            finally:
                conn.close()

        if self.path.startswith("/api/simrs-status"):
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            data = None
            if os.path.exists(SIMRS_SYNC_FILE):
                try:
                    with open(SIMRS_SYNC_FILE, "r", encoding="utf-8") as f:
                        data = json.load(f)
                except Exception:
                    data = None
            payload = {
                "data": data,
                "sync_state": simrs_sync_state,
                "schedule": f"{SIMRS_SYNC_HOUR:02d}:{SIMRS_SYNC_MINUTE:02d} WIB setiap pagi"
            }
            self.wfile.write(json.dumps(payload, ensure_ascii=False).encode("utf-8"))
            return

        if req_path == "/api/pembagian/formasi":
            formations = {}
            updated_at = ""
            if os.path.exists(FORMASI_SHIFT_FILE):
                try:
                    with open(FORMASI_SHIFT_FILE, "r", encoding="utf-8") as f:
                        raw = json.load(f)
                    if isinstance(raw, dict):
                        formations = raw.get("formations") or {}
                        updated_at = raw.get("updatedAt") or ""
                except Exception:
                    pass
            return self._send_json(200, {"ok": True, "updatedAt": updated_at, "formations": formations})

        if req_path == "/api/portal/login-log":
            entries = []
            if os.path.exists(PORTAL_LOGIN_LOG_FILE):
                try:
                    with open(PORTAL_LOGIN_LOG_FILE, "r", encoding="utf-8") as f:
                        raw = json.load(f)
                    if isinstance(raw, dict) and isinstance(raw.get("entries"), list):
                        entries = raw["entries"]
                except Exception:
                    entries = []
            return self._send_json(200, {"ok": True, "entries": entries})

        if req_path == "/api/portal/passwords":
            with portal_auth_lock:
                conn = cdb.get_conn(CLINICAL_DB_PATH)
                try:
                    cdb.init_schema(conn)
                    cdb.seed_portal_passwords_from_json(conn, PORTAL_PASSWORDS_FILE)
                    passwords = cdb.get_portal_passwords(conn)
                finally:
                    conn.close()
            return self._send_json(200, {
                "ok": True,
                "source": "server",
                "updatedAt": cdb.now_wib_iso(),
                "passwords": passwords,
            })

        if req_path == "/api/auto-sync-status":
            now_ts = time.time()
            elapsed = now_ts - float(auto_sync_all_state.get("last_completed_ts") or 0.0)
            rem = max(0, int(AUTO_SYNC_COOLDOWN_SECONDS - elapsed)) if auto_sync_all_state.get("last_completed_ts") else 0
            payload = dict(auto_sync_all_state)
            payload["cooldown_remaining_seconds"] = rem
            payload["cooldown_seconds"] = AUTO_SYNC_COOLDOWN_SECONDS
            return self._send_json(200, payload)

        if self.path.startswith("/api/sync-schedule"):
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            schedule_info = get_next_scheduled_sync()
            payload = {
                "sync_state": {
                    "is_syncing": sync_state["is_syncing"],
                    "last_sync": sync_state["last_sync"],
                    "last_status": sync_state["last_status"],
                    "last_message": sync_state["last_message"],
                    "sync_count": sync_state["sync_count"]
                },
                "schedule": schedule_info,
                "history": sync_state["history"][-5:]
            }
            self.wfile.write(json.dumps(payload, ensure_ascii=False).encode("utf-8"))
            return

        super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        req_path = parsed.path

        if req_path == "/api/simrs/sync-to-erd":
            body = self._read_json_body()
            relasional_beds = body.get("relasional_beds") if isinstance(body, dict) else None
            conn = cdb.get_conn(CLINICAL_DB_PATH)
            try:
                cppt_path = os.path.join(DIRECTORY, "simrs_cppt_instruksi.json")
                dash_path = os.path.join(DIRECTORY, "dashboard_data.json")
                res = cdb.import_simrs_to_erd(conn, cppt_path, dash_path, relasional_beds=relasional_beds)
                return self._send_json(200 if res.get("ok") else 404, res)
            finally:
                conn.close()

        if req_path == "/api/asesmen":
            body = self._read_json_body()
            no_rawat = str(body.get("no_rawat") or "").strip()
            if not no_rawat:
                return self._send_json(400, {"ok": False, "error": "no_rawat wajib diisi"})

            def to_int(v):
                try:
                    return int(float(v)) if v not in (None, "") else None
                except Exception:
                    return None

            def to_float(v):
                try:
                    return float(v) if v not in (None, "") else None
                except Exception:
                    return None

            td_sis = to_int(body.get("td_sistolik"))
            td_dia = to_int(body.get("td_diastolik"))
            nadi = to_int(body.get("nadi"))
            rr = to_int(body.get("rr"))
            suhu = to_float(body.get("suhu"))
            spo2 = to_int(body.get("spo2"))
            nyeri = to_int(body.get("skor_nyeri")) or 0
            jatuh = to_int(body.get("skor_risiko_jatuh")) or 0
            gejala_ids = body.get("gejala_ids") or []
            keluhan = str(body.get("keluhan_utama") or "").strip()

            ews = cdb.calculate_ews(td_sis, nadi, rr, suhu, spo2)
            conn = cdb.get_conn(CLINICAL_DB_PATH)
            try:
                cur = conn.execute(
                    """
                    INSERT INTO trx_asesmen_keperawatan (
                        no_rawat, waktu_asesmen, perawat_id, keluhan_utama,
                        td_sistolik, td_diastolik, nadi, suhu, rr, spo2,
                        skor_nyeri, skor_risiko_jatuh, skor_ews, ews_risk_level,
                        alergi, status_puasa, data_fokus_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        no_rawat,
                        cdb.now_wib_iso(),
                        str(body.get("perawat_id") or "Perawat"),
                        keluhan,
                        td_sis, td_dia, nadi, suhu, rr, spo2,
                        nyeri, jatuh, ews["total_score"], ews["risk_level"],
                        str(body.get("alergi") or "Tidak ada"),
                        str(body.get("status_puasa") or "Tidak Puasa"),
                        json.dumps(gejala_ids, ensure_ascii=False),
                    ),
                )
                conn.commit()
                recs = cdb.match_sdki_recommendations(conn, gejala_ids, keluhan)
                return self._send_json(200, {
                    "ok": True,
                    "asesmen_id": cur.lastrowid,
                    "ews": ews,
                    "recommendations": recs,
                })
            finally:
                conn.close()

        if req_path == "/api/askep":
            body = self._read_json_body()
            no_rawat = str(body.get("no_rawat") or "").strip()
            sdki_id = body.get("sdki_id")
            slki_id = body.get("slki_id")
            if not no_rawat or not sdki_id or not slki_id:
                return self._send_json(400, {"ok": False, "error": "no_rawat, sdki_id, dan slki_id wajib diisi"})
            conn = cdb.get_conn(CLINICAL_DB_PATH)
            try:
                cur = conn.execute(
                    """
                    INSERT INTO trx_askep_header (
                        no_rawat, sdki_id, etiologi_terpilih, slki_id, target_waktu_jam, status, created_by, created_at
                    ) VALUES (?, ?, ?, ?, ?, 'Aktif', ?, ?)
                    """,
                    (
                        no_rawat,
                        int(sdki_id),
                        str(body.get("etiologi_terpilih") or ""),
                        int(slki_id),
                        int(body.get("target_waktu_jam") or 24),
                        str(body.get("created_by") or "Perawat"),
                        cdb.now_wib_iso(),
                    ),
                )
                header_id = cur.lastrowid
                for sd in (body.get("slki_details") or []):
                    conn.execute(
                        """
                        INSERT INTO trx_askep_slki_detail (askep_header_id, kriteria_id, skor_awal, skor_target, skor_evaluasi_terakhir)
                        VALUES (?, ?, ?, ?, ?)
                        """,
                        (header_id, int(sd["kriteria_id"]), int(sd["skor_awal"]), int(sd["skor_target"]), int(sd["skor_awal"])),
                    )
                for tid in (body.get("tindakan_ids") or []):
                    conn.execute(
                        "INSERT INTO trx_askep_siki_rencana (askep_header_id, tindakan_id, is_aktif) VALUES (?, ?, 1)",
                        (header_id, int(tid)),
                    )
                conn.commit()
                return self._send_json(200, {"ok": True, "askep_header_id": header_id})
            finally:
                conn.close()

        if req_path == "/api/askep/implementasi":
            body = self._read_json_body()
            rencana_id = body.get("rencana_siki_id")
            respon = str(body.get("respon_pasien") or "").strip()
            if not rencana_id or not respon:
                return self._send_json(400, {"ok": False, "error": "rencana_siki_id dan respon_pasien wajib diisi"})
            conn = cdb.get_conn(CLINICAL_DB_PATH)
            try:
                waktu = cdb.now_wib_iso()
                cur = conn.execute(
                    "INSERT INTO trx_askep_implementasi (rencana_siki_id, waktu_pelaksanaan, respon_pasien, perawat_id) VALUES (?, ?, ?, ?)",
                    (int(rencana_id), waktu, respon, str(body.get("perawat_id") or "Perawat")),
                )
                conn.commit()
                return self._send_json(200, {"ok": True, "implementasi_id": cur.lastrowid, "waktu_pelaksanaan": waktu})
            finally:
                conn.close()

        if req_path == "/api/cppt":
            body = self._read_json_body()
            no_rawat = str(body.get("no_rawat") or "").strip()
            if not no_rawat:
                return self._send_json(400, {"ok": False, "error": "no_rawat wajib diisi"})
            profesi = body.get("profesi") or "Perawat"
            if profesi not in ("Perawat", "Dokter", "Apoteker", "Gizi"):
                profesi = "Perawat"
            conn = cdb.get_conn(CLINICAL_DB_PATH)
            try:
                cur = conn.execute(
                    """
                    INSERT INTO trx_cppt (no_rawat, waktu_catat, profesi, user_id, subjektif, objektif, asesmen, plan, instruksi_ppa)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        no_rawat,
                        cdb.now_wib_iso(),
                        profesi,
                        str(body.get("user_id") or "PPA"),
                        str(body.get("subjektif") or ""),
                        str(body.get("objektif") or ""),
                        str(body.get("asesmen") or ""),
                        str(body.get("plan") or ""),
                        str(body.get("instruksi_ppa") or ""),
                    ),
                )
                conn.commit()
                return self._send_json(200, {"ok": True, "cppt_id": cur.lastrowid})
            finally:
                conn.close()

        if req_path == "/api/handover":
            body = self._read_json_body()
            no_rawat = str(body.get("no_rawat") or "").strip()
            if not no_rawat:
                return self._send_json(400, {"ok": False, "error": "no_rawat wajib diisi"})
            action = str(body.get("action") or "send")
            pin = str(body.get("pin") or "").strip()
            if not pin:
                return self._send_json(400, {"ok": False, "error": "PIN / Password perawat wajib diisi untuk validasi operan"})
            conn = cdb.get_conn(CLINICAL_DB_PATH)
            try:
                now_str = cdb.now_wib_iso()
                tanggal = now_str[:10]
                if action == "receive" and body.get("handover_id"):
                    conn.execute(
                        "UPDATE trx_handover SET status = 'Diterima', penerima_id = ?, waktu_terima = ? WHERE id = ?",
                        (str(body.get("perawat_id") or "Perawat Penerima"), now_str, int(body["handover_id"])),
                    )
                    conn.commit()
                    return self._send_json(200, {"ok": True, "status": "Diterima", "waktu_terima": now_str})
                else:
                    cur = conn.execute(
                        """
                        INSERT INTO trx_handover (
                            no_rawat, tanggal, shift_asal, shift_tujuan,
                            sbar_situation, sbar_background, sbar_assessment, sbar_recommendation,
                            pengirim_id, waktu_kirim, status
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Terkirim')
                        """,
                        (
                            no_rawat,
                            tanggal,
                            body.get("shift_asal") or "Pagi",
                            body.get("shift_tujuan") or "Sore",
                            str(body.get("sbar_situation") or ""),
                            str(body.get("sbar_background") or ""),
                            str(body.get("sbar_assessment") or ""),
                            str(body.get("sbar_recommendation") or ""),
                            str(body.get("perawat_id") or "Perawat Pengirim"),
                            now_str,
                        ),
                    )
                    conn.commit()
                    return self._send_json(200, {"ok": True, "handover_id": cur.lastrowid, "status": "Terkirim", "waktu_kirim": now_str})
            finally:
                conn.close()

        if self.path == "/api/simrs-sync":
            result = execute_simrs_sync(trigger_type="manual_web")
            status_code = 200 if result.get("success") else (401 if result.get("needs_auth") else 500)
            self.send_response(status_code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))
            return

        if self.path == "/api/simrs-login-sync":
            if not _check_auth_rate_limit(self.client_address[0]):
                return self._send_json(429, {"success": False, "error": "Terlalu banyak percobaan login. Coba lagi dalam 1 menit."})
            content_length = int(self.headers.get("Content-Length", 0))
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                body = json.loads(post_data.decode("utf-8"))
            except Exception:
                body = {}
            username = str(body.get("username") or "").strip()
            password = str(body.get("password") or "").strip()
            if not username or not password:
                self.send_response(400)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"success": False, "error": "Username dan password SIMRS wajib diisi."}).encode("utf-8"))
                return
            creds_path = os.path.join(DIRECTORY, ".simrs_credentials.json")
            # Simpan hanya username (bukan password plaintext) sesuai standar keamanan akun
            with open(creds_path, "w", encoding="utf-8") as cf:
                json.dump({"username": username}, cf, indent=2)
            result = execute_simrs_sync(trigger_type="manual_login", username=username, password=password)
            status_code = 200 if result.get("success") else (401 if result.get("needs_auth") else 500)
            self.send_response(status_code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))
            return

        if self.path == "/api/simrs-logout-clear":
            removed = []
            for fname in (".simrs_credentials.json", ".simrs_cookie.txt", "simrs_daily_status.json", "simrs_daily_status.js"):
                fpath = os.path.join(DIRECTORY, fname)
                if os.path.exists(fpath):
                    try:
                        os.remove(fpath)
                        removed.append(fname)
                    except Exception:
                        pass
            simrs_sync_state["last_status"] = "idle"
            simrs_sync_state["last_message"] = "Akun & sesi SIMRS tersimpan telah dihapus."
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(json.dumps({"success": True, "removed": removed}, ensure_ascii=False).encode("utf-8"))
            return

        if req_path == "/api/portal/change-password":
            if not _check_auth_rate_limit(self.client_address[0]):
                return self._send_json(429, {"ok": False, "error": "Terlalu banyak permintaan. Coba lagi dalam 1 menit."})
            body = self._read_json_body()
            user_id = str(body.get("userId") or "").strip()
            old_hash = str(body.get("oldHash") or "").strip().lower()
            new_hash = str(body.get("newHash") or "").strip().lower()
            updated_by = str(body.get("updatedBy") or user_id).strip()
            should_publish = bool(body.get("publish", True))

            if user_id not in cdb.PORTAL_STAFF_IDS:
                return self._send_json(400, {"ok": False, "error": "Akun petugas tidak terdaftar di sistem."})
            if not cdb.is_valid_password_hash(old_hash) or not cdb.is_valid_password_hash(new_hash):
                return self._send_json(400, {"ok": False, "error": "Format hash password tidak valid."})

            with portal_auth_lock:
                conn = cdb.get_conn(CLINICAL_DB_PATH)
                try:
                    cdb.init_schema(conn)
                    cdb.seed_portal_passwords_from_json(conn, PORTAL_PASSWORDS_FILE)
                    if not cdb.verify_portal_password_hash(conn, user_id, old_hash):
                        return self._send_json(401, {"ok": False, "error": "Password saat ini tidak sesuai."})
                    rec = cdb.set_portal_password(conn, user_id, new_hash, updated_by=updated_by)
                    exported = cdb.export_portal_passwords_json(conn, PORTAL_PASSWORDS_FILE)
                finally:
                    conn.close()

                pub_ok, pub_msg = (False, "Publish GitHub tidak diminta.")
                if should_publish:
                    pub_ok, pub_msg = _publish_portal_passwords_to_github(action_label="change-password")

            return self._send_json(200, {
                "ok": True,
                "savedToSystem": True,
                "published": pub_ok,
                "publishMessage": pub_msg,
                "updatedAt": rec["updatedAt"],
                "passwords": exported["passwords"],
            })

        if req_path == "/api/portal/reset-password":
            if not _check_auth_rate_limit(self.client_address[0]):
                return self._send_json(429, {"ok": False, "error": "Terlalu banyak permintaan. Coba lagi dalam 1 menit."})
            body = self._read_json_body()
            user_id = str(body.get("userId") or "").strip()
            actor_user_id = str(body.get("actorUserId") or "").strip()
            actor_hash = str(body.get("actorHash") or "").strip().lower()
            should_publish = bool(body.get("publish", True))

            if user_id not in cdb.PORTAL_STAFF_IDS:
                return self._send_json(400, {"ok": False, "error": "Akun petugas tidak terdaftar di sistem."})
            if actor_user_id not in cdb.PORTAL_STAFF_IDS or not cdb.is_valid_password_hash(actor_hash):
                return self._send_json(401, {"ok": False, "error": "Otorisasi reset password diperlukan."})
            if actor_user_id != user_id and actor_user_id != "rusmulyadi":
                return self._send_json(403, {"ok": False, "error": "Hanya Kepala Ruang atau pemilik akun yang dapat mereset password."})

            with portal_auth_lock:
                conn = cdb.get_conn(CLINICAL_DB_PATH)
                try:
                    cdb.init_schema(conn)
                    cdb.seed_portal_passwords_from_json(conn, PORTAL_PASSWORDS_FILE)
                    if not cdb.verify_portal_password_hash(conn, actor_user_id, actor_hash):
                        return self._send_json(401, {"ok": False, "error": "Verifikasi password otorisasi gagal."})
                    cdb.reset_portal_password(conn, user_id)
                    exported = cdb.export_portal_passwords_json(conn, PORTAL_PASSWORDS_FILE)
                finally:
                    conn.close()

                pub_ok, pub_msg = (False, "Publish GitHub tidak diminta.")
                if should_publish:
                    pub_ok, pub_msg = _publish_portal_passwords_to_github(action_label="reset-password")

            return self._send_json(200, {
                "ok": True,
                "savedToSystem": True,
                "published": pub_ok,
                "publishMessage": pub_msg,
                "passwords": exported["passwords"],
            })

        if req_path == "/api/pembagian/save-formasi":
            body = self._read_json_body()
            date_iso = str(body.get("dateIso") or "").strip()
            if not re.match(r"^\d{4}-\d{2}-\d{2}$", date_iso):
                return self._send_json(400, {"ok": False, "error": "Format dateIso harus YYYY-MM-DD."})
            nurse_ids = [str(x).strip() for x in (body.get("nurseIds") or []) if str(x).strip() in cdb.PORTAL_STAFF_IDS]
            now_wib = datetime.now(timezone.utc).astimezone(WIB_TZ).strftime("%Y-%m-%d %H:%M:%S WIB")
            with portal_auth_lock:
                formations = {}
                if os.path.exists(FORMASI_SHIFT_FILE):
                    try:
                        with open(FORMASI_SHIFT_FILE, "r", encoding="utf-8") as f:
                            raw = json.load(f)
                        if isinstance(raw, dict) and isinstance(raw.get("formations"), dict):
                            formations = raw["formations"]
                    except Exception:
                        formations = {}
                formations[date_iso] = {
                    "dateIso": date_iso,
                    "shift": str(body.get("shift") or "P"),
                    "pjKatim1Id": str(body.get("pjKatim1Id") or ""),
                    "pjKatim2Id": str(body.get("pjKatim2Id") or ""),
                    "nurseIds": nurse_ids,
                    "nurseNames": body.get("nurseNames") if isinstance(body.get("nurseNames"), list) else [],
                    "savedBy": str(body.get("savedBy") or ""),
                    "savedAtWib": str(body.get("savedAtWib") or now_wib),
                }
                tmp = FORMASI_SHIFT_FILE + ".tmp"
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump({"version": 1, "updatedAt": now_wib, "formations": formations}, f, indent=2, ensure_ascii=False)
                os.replace(tmp, FORMASI_SHIFT_FILE)
            return self._send_json(200, {"ok": True, "dateIso": date_iso, "formations": formations})

        if req_path == "/api/portal/login-log":
            body = self._read_json_body()
            user_id = str(body.get("userId") or "").strip()
            user_name = str(body.get("name") or "").strip()
            if user_id not in cdb.PORTAL_STAFF_IDS:
                return self._send_json(400, {"ok": False, "error": "Akun petugas tidak terdaftar."})
            entries = _record_portal_login_event(user_id, user_name=user_name)
            return self._send_json(200, {"ok": True, "entries": entries})

        if req_path == "/api/auto-sync-all":
            body = self._read_json_body()
            force = bool(body.get("force", False))
            trigger = str(body.get("trigger") or "on_open")
            auto_publish = bool(body.get("publish", True))
            user_id = str(body.get("user_id") or "").strip()
            user_name = str(body.get("user_name") or "").strip()
            if trigger.startswith("on_login") and user_id in cdb.PORTAL_STAFF_IDS:
                _record_portal_login_event(user_id, user_name=user_name)
            result = trigger_auto_sync_all(
                trigger_type=trigger,
                force=force,
                auto_publish=auto_publish,
                user_id=user_id,
                user_name=user_name,
            )
            return self._send_json(200, result)

        if req_path == "/api/ppra-login-sync":
            if not _check_auth_rate_limit(self.client_address[0]):
                return self._send_json(429, {"success": False, "error": "Terlalu banyak percobaan login. Coba lagi dalam 1 menit."})
            body = self._read_json_body()
            email = str(body.get("email") or "").strip()
            password = str(body.get("password") or "").strip()
            try:
                import sync_ppra
                res = sync_ppra.run_sync(email=email, password=password)
                if res.get("success") and body.get("publish", True):
                    pub_ok, pub_msg = _publish_data_to_github(trigger_type="ppra_login_sync")
                    res["published"] = pub_ok
                    res["publish_message"] = pub_msg
                return self._send_json(200 if res.get("success") else (401 if res.get("needs_auth") else 500), res)
            except Exception as e:
                return self._send_json(500, {"success": False, "error": str(e)})

        if req_path == "/api/mutu-login-sync":
            if not _check_auth_rate_limit(self.client_address[0]):
                return self._send_json(429, {"success": False, "error": "Terlalu banyak percobaan login. Coba lagi dalam 1 menit."})
            body = self._read_json_body()
            username = str(body.get("username") or "").strip()
            password = str(body.get("password") or "").strip()
            try:
                import sync_mutu_selimuthijau
                res = sync_mutu_selimuthijau.run_sync(username=username, password=password)
                if res.get("success") and body.get("publish", True):
                    pub_ok, pub_msg = _publish_data_to_github(trigger_type="mutu_login_sync")
                    res["published"] = pub_ok
                    res["publish_message"] = pub_msg
                return self._send_json(200 if res.get("success") else (401 if res.get("needs_auth") else 500), res)
            except Exception as e:
                return self._send_json(500, {"success": False, "error": str(e)})

        if self.path == "/api/sync":
            content_length = int(self.headers.get("Content-Length", 0))
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            trigger = "manual_web"
            try:
                body = json.loads(post_data.decode("utf-8"))
                if "trigger" in body: trigger = body["trigger"]
            except:
                pass

            result = execute_sync(trigger_type=trigger)
            status_code = 200 if result.get("success") else 500
            self.send_response(status_code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))
            return

        self.send_response(404)
        self.end_headers()

def run_server():
    load_sync_info()
    # Inisialisasi database relasional klinis (ERD 15 tabel + seed master 149 SDKI)
    conn = cdb.get_conn(CLINICAL_DB_PATH)
    try:
        cdb.init_schema(conn)
        cdb.seed_master_from_js(conn, SDKI_JS_PATH)
        cdb.seed_portal_passwords_from_json(conn, PORTAL_PASSWORDS_FILE)
        if not os.path.exists(PORTAL_PASSWORDS_FILE):
            cdb.export_portal_passwords_json(conn, PORTAL_PASSWORDS_FILE)
    finally:
        conn.close()
    # Penjadwalan lokal khusus tarik data SIMRS pagi (07:05 WIB) karena IP 192.168.234.100 hanya dapat diakses dari jaringan lokal.
    threading.Thread(target=simrs_morning_scheduler_loop, daemon=True).start()

    port = DEFAULT_PORT
    server = None
    for attempt in range(5):
        try:
            socketserver.TCPServer.allow_reuse_address = True
            server = socketserver.TCPServer(("", port), DashboardRequestHandler)
            break
        except OSError:
            print(f"[INFO] Port {port} sedang digunakan, mencoba port {port + 1}...")
            port += 1

    if not server:
        print("[ERROR] Tidak dapat mengikat port server.")
        return

    url = f"http://localhost:{port}"
    print(f"\n========================================================")
    print(f"🏥 DASHBOARD RUANG KAKAP - RSUD DR. SOEDARSO")
    print(f"🌐 Akses Web : {url}")
    print(f"📊 Auto-Sync : Aktif setiap 07:00, 14:00, 20:00 WIB")
    print(f"========================================================\n")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[INFO] Server dihentikan.")
        server.server_close()

if __name__ == "__main__":
    run_server()

