/**
 * ============================================================================
 * GOOGLE APPS SCRIPT KHUSUS — SINKRONISASI PASSWORD PORTAL RUANG KAKAP
 * RSUD dr. Soedarso Pontianak
 * ============================================================================
 * Menyimpan hash SHA-256 password perawat (TIDAK pernah menyimpan kata sandi
 * teks biasa) di 1 tab spreadsheet: `Akun_Portal_Kakap`.
 *
 * Cara Pasang Cepat (2 Menit):
 *   1. Buka https://sheets.new lalu beri nama spreadsheet: `Akun_Portal_Kakap`
 *      (atau gunakan spreadsheet Ruang Kakap yang sudah ada).
 *   2. Klik menu: Ekstensi -> Apps Script.
 *   3. Hapus kode bawaan, tempel seluruh isi file ini, lalu klik Simpan.
 *   4. Klik Terapkan (Deploy) -> Deployment baru -> Jenis: Aplikasi web:
 *      - Jalankan sebagai: Saya (Me)
 *      - Yang memiliki akses: Siapa saja (Anyone)
 *   5. Klik Terapkan, izinkan akses, lalu salin URL yang berakhiran `/exec`.
 *   6. Tempel URL tersebut ke `AUTH_GAS_URL` di file `portal_config.js`
 *      pada proyek Dashboard Ruang Kakap, lalu commit & push ke GitHub.
 *      Setelah itu, ganti password dari HP/PC mana pun otomatis berlaku di
 *      SEMUA perangkat!
 * ============================================================================
 */

const PORTAL_TZ = 'Asia/Jakarta';
const PORTAL_AUTH_SHEET = 'Akun_Portal_Kakap';
// SHA-256('2026') — selaras dengan portal_auth.js & server.py
const PORTAL_DEFAULT_PASS_HASH = '158a323a7ba44870f23d96f1516dd70aa48e9a72db4ebb026b0a89e212a208ab';

function fmtWib_(d, pat) {
  return Utilities.formatDate(d || new Date(), PORTAL_TZ, pat);
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getPortalAuthSheet_(ss) {
  let sh = ss.getSheetByName(PORTAL_AUTH_SHEET);
  if (!sh) sh = ss.insertSheet(PORTAL_AUTH_SHEET);
  if (sh.getLastRow() === 0) {
    const headers = ['User_ID', 'Password_Hash', 'Updated_At', 'Updated_By'];
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.getRange(1, 1, 1, headers.length)
      .setFontWeight('bold')
      .setBackground('#1e3a8a')
      .setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

function findRowByCol1_(sh, idVal) {
  const lastR = sh.getLastRow();
  if (lastR <= 1) return -1;
  const vals = sh.getRange(2, 1, lastR - 1, 1).getValues();
  for (let i = 0; i < vals.length; i++) {
    if (String(vals[i][0]).trim() === String(idVal).trim()) return i + 2;
  }
  return -1;
}

function readPortalPasswords_(ss) {
  const sh = ss.getSheetByName(PORTAL_AUTH_SHEET);
  if (!sh || sh.getLastRow() <= 1) return {};
  const data = sh.getDataRange().getValues();
  const out = {};
  for (let i = 1; i < data.length; i++) {
    const uid = String(data[i][0] || '').trim();
    const hash = String(data[i][1] || '').trim().toLowerCase();
    if (!uid || !hash) continue;
    let upd = data[i][2];
    if (upd instanceof Date) upd = fmtWib_(upd, 'yyyy-MM-dd HH:mm:ss');
    out[uid] = {
      hash: hash,
      updatedAt: String(upd || ''),
      updatedBy: String(data[i][3] || uid).trim()
    };
  }
  return out;
}

function isValidPortalHash_(h) {
  return /^[0-9a-f]{64}$/i.test(h);
}

function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : 'get_portal_passwords';
    if (action === 'ping') {
      return jsonOut_({ ok: true, app: 'KakapPortalAuth', nowWib: fmtWib_(new Date(), 'yyyy-MM-dd HH:mm:ss') });
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    return jsonOut_({
      ok: true,
      source: 'apps_script',
      nowWib: fmtWib_(new Date(), 'yyyy-MM-dd HH:mm:ss'),
      passwords: readPortalPasswords_(ss)
    });
  } catch (err) {
    return jsonOut_({ ok: false, error: err.message });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(12000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const bodyStr = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const req = JSON.parse(bodyStr);
    const action = String(req.action || '');
    const p = req.payload || {};

    if (action === 'change_portal_password') {
      const uid = String(p.userId || '').trim();
      const oldHash = String(p.oldHash || '').trim().toLowerCase();
      const newHash = String(p.newHash || '').trim().toLowerCase();
      const updatedBy = String(p.updatedBy || uid).trim();
      if (!uid) return jsonOut_({ ok: false, error: 'userId wajib diisi.' });
      if (!isValidPortalHash_(oldHash) || !isValidPortalHash_(newHash)) {
        return jsonOut_({ ok: false, error: 'Format hash password tidak valid.' });
      }

      const sh = getPortalAuthSheet_(ss);
      const rowIdx = findRowByCol1_(sh, uid);
      const storedHash = rowIdx > 0 ? String(sh.getRange(rowIdx, 2).getValue() || '').trim().toLowerCase() : '';
      const expectedHash = storedHash || PORTAL_DEFAULT_PASS_HASH;
      if (oldHash !== expectedHash) {
        return jsonOut_({ ok: false, error: 'Password saat ini tidak sesuai.' });
      }

      const nowStr = fmtWib_(new Date(), 'yyyy-MM-dd HH:mm:ss');
      if (rowIdx > 0) {
        sh.getRange(rowIdx, 2, 1, 3).setValues([[newHash, nowStr, updatedBy]]);
      } else {
        sh.appendRow([uid, newHash, nowStr, updatedBy]);
      }
      return jsonOut_({
        ok: true,
        savedToSystem: true,
        source: 'apps_script',
        updatedAt: nowStr,
        passwords: readPortalPasswords_(ss)
      });
    }

    if (action === 'reset_portal_password') {
      const uid = String(p.userId || '').trim();
      if (!uid) return jsonOut_({ ok: false, error: 'userId wajib diisi.' });
      const sh = getPortalAuthSheet_(ss);
      const rowIdx = findRowByCol1_(sh, uid);
      if (rowIdx > 0) sh.deleteRow(rowIdx);
      return jsonOut_({
        ok: true,
        savedToSystem: true,
        source: 'apps_script',
        passwords: readPortalPasswords_(ss)
      });
    }

    return jsonOut_({ ok: false, error: 'Aksi tidak dikenal: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: err.message });
  } finally {
    lock.releaseLock();
  }
}

