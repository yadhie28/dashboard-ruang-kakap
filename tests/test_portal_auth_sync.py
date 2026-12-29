#!/usr/bin/env python3
"""
Tes otomatis penyimpanan & sinkronisasi password portal perawat lintas perangkat.
Memverifikasi:
1. Penyimpanan hash password terpusat di SQLite (kakap_clinical_db.py) & portal_passwords.json.
2. Endpoint server.py (/api/portal/passwords, /api/portal/change-password, /api/portal/reset-password).
3. Integrasi portal_auth.js dan apps-script/Relasional_Bridge_Kakap.gs.
"""

import hashlib
import http.server
import json
import os
import socketserver
import sys
import tempfile
import threading
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import kakap_clinical_db as cdb
import server as srv


def sha256_hex(s: str) -> str:
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def http_json(url: str, method: str = "GET", body=None):
    data = None
    headers = {}
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        return e.code, json.loads(raw) if raw else {}


def test_db_and_json_sync():
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = os.path.join(tmpdir, "test_kakap.db")
        json_path = os.path.join(tmpdir, "portal_passwords.json")

        conn = cdb.get_conn(db_path)
        try:
            cdb.init_schema(conn)
            default_hash = sha256_hex("2026")
            new_hash = sha256_hex("rahasia-kakap-99")

            assert cdb.verify_portal_password_hash(conn, "rusmulyadi", default_hash), "Default password harus valid"
            assert not cdb.verify_portal_password_hash(conn, "rusmulyadi", new_hash), "Password baru belum diset"

            cdb.set_portal_password(conn, "rusmulyadi", new_hash, updated_by="rusmulyadi")
            assert not cdb.verify_portal_password_hash(conn, "rusmulyadi", default_hash), "Password lama harus ditolak"
            assert cdb.verify_portal_password_hash(conn, "rusmulyadi", new_hash), "Password baru harus valid"

            exported = cdb.export_portal_passwords_json(conn, json_path)
            assert exported["passwords"]["rusmulyadi"]["hash"] == new_hash
            assert os.path.exists(json_path)

            # Simulasi server/PC baru: DB kosong di-seed dari portal_passwords.json
            db_path_2 = os.path.join(tmpdir, "test_kakap_2.db")
            conn2 = cdb.get_conn(db_path_2)
            try:
                cdb.init_schema(conn2)
                imported = cdb.seed_portal_passwords_from_json(conn2, json_path)
                assert imported == 1
                assert cdb.verify_portal_password_hash(conn2, "rusmulyadi", new_hash)
            finally:
                conn2.close()

            assert cdb.reset_portal_password(conn, "rusmulyadi") is True
            assert cdb.verify_portal_password_hash(conn, "rusmulyadi", default_hash)
        finally:
            conn.close()


def test_server_http_endpoints():
    with tempfile.TemporaryDirectory() as tmpdir:
        orig_db = srv.CLINICAL_DB_PATH
        orig_json = srv.PORTAL_PASSWORDS_FILE
        srv.CLINICAL_DB_PATH = os.path.join(tmpdir, "srv_kakap.db")
        srv.PORTAL_PASSWORDS_FILE = os.path.join(tmpdir, "portal_passwords.json")

        httpd = socketserver.TCPServer(("127.0.0.1", 0), srv.DashboardRequestHandler)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()

        try:
            base = f"http://127.0.0.1:{port}"
            default_hash = sha256_hex("2026")
            wrong_hash = sha256_hex("salah123")
            new_hash = sha256_hex("kakapBaru2026")

            # 1. GET awal kosong
            st, data = http_json(f"{base}/api/portal/passwords")
            assert st == 200 and data["ok"] is True and data["passwords"] == {}

            # 2. Ganti password dengan password lama salah -> 401
            st, data = http_json(
                f"{base}/api/portal/change-password",
                method="POST",
                body={
                    "userId": "tri_herda",
                    "oldHash": wrong_hash,
                    "newHash": new_hash,
                    "publish": False,
                },
            )
            assert st == 401 and data["ok"] is False

            # 3. Ganti password dengan password lama benar -> 200
            st, data = http_json(
                f"{base}/api/portal/change-password",
                method="POST",
                body={
                    "userId": "tri_herda",
                    "oldHash": default_hash,
                    "newHash": new_hash,
                    "publish": False,
                },
            )
            assert st == 200 and data["ok"] is True and data["savedToSystem"] is True
            assert data["passwords"]["tri_herda"]["hash"] == new_hash

            # 4. Perangkat lain membaca GET /api/portal/passwords -> mendapat hash baru
            st, data = http_json(f"{base}/api/portal/passwords")
            assert st == 200 and data["passwords"]["tri_herda"]["hash"] == new_hash

            # 5. File snapshot portal_passwords.json ikut tertulis
            with open(srv.PORTAL_PASSWORDS_FILE, "r", encoding="utf-8") as f:
                snap = json.load(f)
            assert snap["passwords"]["tri_herda"]["hash"] == new_hash

            # 6. Password lama sekarang ditolak (401)
            st, _ = http_json(
                f"{base}/api/portal/change-password",
                method="POST",
                body={
                    "userId": "tri_herda",
                    "oldHash": default_hash,
                    "newHash": sha256_hex("lainlagi"),
                    "publish": False,
                },
            )
            assert st == 401

            # 7. Reset password tanpa otorisasi ditolak (401)
            st_unauth, _ = http_json(
                f"{base}/api/portal/reset-password",
                method="POST",
                body={"userId": "tri_herda", "publish": False},
            )
            assert st_unauth == 401

            # 8. Reset password dengan otorisasi pemilik akun -> kembali kosong di sistem
            st, data = http_json(
                f"{base}/api/portal/reset-password",
                method="POST",
                body={
                    "userId": "tri_herda",
                    "actorUserId": "tri_herda",
                    "actorHash": new_hash,
                    "publish": False,
                },
            )
            assert st == 200 and data["ok"] is True and "tri_herda" not in data["passwords"]

            # 9. Akses file sensitif diblokir (403) dan header keamanan terpasang
            try:
                urllib.request.urlopen(f"{base}/.simrs_credentials.json")
                raise AssertionError("Akses ke .simrs_credentials.json seharusnya diblokir (403)")
            except urllib.error.HTTPError as he:
                assert he.code == 403
                assert he.headers.get("X-Content-Type-Options") == "nosniff"
                assert he.headers.get("X-Frame-Options") == "SAMEORIGIN"
        finally:
            httpd.shutdown()
            httpd.server_close()
            srv.CLINICAL_DB_PATH = orig_db
            srv.PORTAL_PASSWORDS_FILE = orig_json


def test_frontend_and_apps_script_contracts():
    with open(os.path.join(ROOT, "portal_auth.js"), "r", encoding="utf-8") as f:
        js = f.read()
    for tok in (
        "/api/portal/passwords",
        "/api/portal/change-password",
        "/api/portal/reset-password",
        "portal_passwords.json",
        "change_portal_password",
        "get_portal_passwords",
    ):
        assert tok in js, f"portal_auth.js kehilangan token {tok}"

    with open(os.path.join(ROOT, "apps-script", "Relasional_Bridge_Kakap.gs"), "r", encoding="utf-8") as f:
        gs = f.read()
    for tok in ("Akun_Portal_Kakap", "get_portal_passwords", "change_portal_password", "reset_portal_password"):
        assert tok in gs, f"Relasional_Bridge_Kakap.gs kehilangan token {tok}"

    # Pastikan pembatasan menu Surat Keluar & Pembuatan Roster Dinas terlihat di semua staf namun hanya dapat diakses KaRu
    for tok in ("isKepalaRuang", "canAccessSuratKeluar", "canAccessRosterDinas", "applyMenuRoleVisibility", "btnTabSuratKeluar", "btnTabRosterDinas"):
        assert tok in js, f"portal_auth.js kehilangan kontrol akses KaRu ({tok})"

    # Pastikan mode snapshot statis tidak menimpa password baru di localStorage
    assert "mergePasswordsMaps(localMap, snapMap)" in js, "static_json harus di-merge dengan localStorage"
    assert "parseTimestampMs" in js, "portal_auth.js harus membandingkan timestamp dengan parseTimestampMs"

    with open(os.path.join(ROOT, "index.html"), "r", encoding="utf-8") as f:
        html = f.read()
    assert 'id="btnTabSuratKeluar"' in html, "btnTabSuratKeluar harus ada dan terlihat di index.html"
    assert 'id="btnTabRosterDinas"' in html, "btnTabRosterDinas harus ada dan terlihat di index.html"

    with open(os.path.join(ROOT, "surat_keluar_module.js"), "r", encoding="utf-8") as f:
        sk_js = f.read()
    assert "canAccessSuratKeluar" in sk_js, "surat_keluar_module.js harus memverifikasi hak akses Surat Keluar"


def main() -> int:
    test_db_and_json_sync()
    test_server_http_endpoints()
    test_frontend_and_apps_script_contracts()
    print("[PASS] Semua tes penyimpanan & sinkronisasi password portal sistem lulus.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

