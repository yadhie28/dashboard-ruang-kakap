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

DEFAULT_PORT = 3000
DIRECTORY = os.path.dirname(os.path.abspath(__file__))
SYNC_INFO_FILE = os.path.join(DIRECTORY, "sync_info.json")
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
        res = subprocess.run([sys.executable, script_path], cwd=DIRECTORY, capture_output=True, text=True, check=True)
        print(f"[SYNC] Hasil build:\n{res.stdout.strip()}")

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

class DashboardRequestHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def do_GET(self):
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

        if self.path.startswith("/api/census-whatsapp"):
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            parsed_url = urllib.parse.urlparse(self.path)
            q = urllib.parse.parse_qs(parsed_url.query)
            sh = q.get("shift", ["auto"])[0]
            dt = q.get("date", [None])[0]
            try:
                import shift_census_calculator
                res = shift_census_calculator.compute_kakap_census(target_date=dt, shift=sh)
                self.wfile.write(json.dumps(res, ensure_ascii=False).encode("utf-8"))
            except Exception as e:
                err_res = {"status": "error", "error": str(e)}
                self.wfile.write(json.dumps(err_res, ensure_ascii=False).encode("utf-8"))
            return

        super().do_GET()

    def do_POST(self):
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

        if self.path == "/api/send-whatsapp":
            content_length = int(self.headers.get("Content-Length", 0))
            post_data = self.rfile.read(content_length) if content_length > 0 else b"{}"
            body = {}
            try:
                body = json.loads(post_data.decode("utf-8"))
            except:
                pass

            sh = body.get("shift", "auto")
            dt = body.get("date", None)
            custom_msg = body.get("message", None)
            token = body.get("token", None)
            phone = body.get("phone") or os.getenv("KARU_WA_PHONE", "")

            try:
                import send_whatsapp
                import shift_census_calculator
                if not custom_msg:
                    census_res = shift_census_calculator.compute_kakap_census(target_date=dt, shift=sh)
                    custom_msg = census_res["message"]
                    slot_key = census_res.get("slot_key")
                else:
                    slot_key = None

                res = send_whatsapp.send_via_gateway(
                    phone=phone,
                    message=custom_msg,
                    token=token,
                    provider="fonnte"
                )
                if res.get("status") == "success" and slot_key:
                    wib_now = send_whatsapp.get_current_wib_datetime().strftime("%Y-%m-%d %H:%M:%S")
                    send_whatsapp.record_sent_slot(slot_key, wib_now)

                status_code = 200 if res.get("status") == "success" else 500
                self.send_response(status_code)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                self.wfile.write(json.dumps(res, ensure_ascii=False).encode("utf-8"))
            except Exception as e:
                self.send_response(500)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"status": "error", "error": str(e)}).encode("utf-8"))
            return

        self.send_response(404)
        self.end_headers()

def run_server():
    load_sync_info()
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

