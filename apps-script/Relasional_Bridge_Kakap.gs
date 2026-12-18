/**
 * ============================================================================
 * DUAL-WRITE BRIDGE APPS SCRIPT — LAPORAN_KAKAP (RSUD dr. Soedarso Pontianak)
 * ============================================================================
 * Pasang skrip ini DI DALAM file Google Spreadsheet "Laporan_Kakap":
 *   Extensions -> Apps Script -> Tempel seluruh kode ini -> Simpan.
 *
 * Setiap aksi dari menu "Pencatatan Relasional" di Dashboard Ruang Kakap akan:
 *   1. MENYIMPAN ke 4 TAB RELASIONAL BARU di dalam file Laporan_Kakap:
 *      - Master_Bed (41 bed)
 *      - Registrasi_Pasien
 *      - Log_Shift_Handover
 *      - Sensus_Harian_Otomatis
 *   2. MENYALIN AMAN (Mirror) ke TAB TANGGAL HARIAN LAMA (kolom C–J) tanpa
 *      merusak merge cell kolom A, header, maupun rumus blok SENSUS di bawah!
 *
 * Langkah Pemasangan (2 Menit):
 *   1. Jalankan fungsi "setupRelationalTabs" SEKALI (pilih di toolbar -> Run -> izinkan).
 *   2. Klik Deploy -> New deployment -> Web app:
 *      - Execute as: Me
 *      - Who has access: Anyone
 *   3. Salin URL berakhiran "/exec", lalu tempel di tombol "☁️ Sambungkan Sheets"
 *      pada menu Pencatatan Relasional di https://yadhie28.github.io/dashboard-ruang-kakap/
 * ============================================================================
 */

const TZ = 'Asia/Jakarta';
const REL_SHEETS = {
  BED: 'Master_Bed',
  EPISODE: 'Registrasi_Pasien',
  LOG: 'Log_Shift_Handover',
  SENSUS: 'Sensus_Harian_Otomatis',
  MUTASI: 'Riwayat_Mutasi_Shift',
  PORTAL_AUTH: 'Akun_Portal_Kakap'
};

// SHA-256('2026') — selaras dengan portal_auth.js & server.py
const PORTAL_DEFAULT_PASS_HASH = '158a323a7ba44870f23d96f1516dd70aa48e9a72db4ebb026b0a89e212a208ab';

// Warna status keluar yang selaras dengan run_build_data.py
const DISCHARGE_COLORS = {
  'Pulang BLPL': '#d9ead3',     // Hijau muda
  'Pulang APS': '#fce5cd',      // Oranye muda
  'Pindah Ruangan': '#fff2cc',  // Kuning muda
  'Meninggal': '#f4cccc'        // Merah muda
};

// ============================================================================
// 1. INISIALISASI 4 TAB RELASIONAL (JALANKAN SEKALI — AMAN, TIDAK SENTUH TAB LAMA)
// ============================================================================
function setupRelationalTabs() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const bedHeaders = [
    'Bed_ID', 'No_Bed', 'Kode_Kamar', 'Tim', 'Kategori_Gender',
    'Status_Operasional', 'Alasan_NonAktif', 'Tgl_Update_Status'
  ];
  const shBed = getOrCreateRelSheet_(ss, REL_SHEETS.BED, bedHeaders);
  if (shBed.getLastRow() <= 1) {
    const nowStr = fmtWib_(new Date(), 'yyyy-MM-dd HH:mm');
    const maleRooms = [1, 5, 6, 7, 9];
    const rows = [];
    let no = 1;
    for (let k = 1; k <= 10; k++) {
      const tim = k <= 5 ? 'Tim I' : 'Tim II';
      const gender = maleRooms.indexOf(k) !== -1 ? 'Laki-laki' : 'Perempuan';
      for (let b = 1; b <= 4; b++) {
        rows.push([k + '.' + b, no++, 'Kakap ' + k, tim, gender, 'Aktif', '', nowStr]);
      }
    }
    rows.push(['ISOLASI', 41, 'Isolasi', 'Tim I', 'Isolasi', 'Aktif', '', nowStr]);
    shBed.getRange(2, 1, rows.length, bedHeaders.length).setValues(rows);
  }

  getOrCreateRelSheet_(ss, REL_SHEETS.EPISODE, [
    'ID_Episode', 'No_RM', 'Nama_Pasien', 'Inisial_Pasien', 'Gender',
    'Tgl_Jam_Masuk', 'Penjamin', 'DPJP_Utama', 'Diagnosa_Medis',
    'Bed_Saat_Ini', 'Status_Rawat', 'Tgl_Jam_Keluar', 'Catatan_Keluar', 'Updated_At'
  ]);

  getOrCreateRelSheet_(ss, REL_SHEETS.LOG, [
    'ID_Log', 'Tanggal', 'Shift', 'ID_Episode', 'Bed_Saat_Log', 'Perawat_Jaga',
    'Ringkasan_SBAR',
    'Lab_Desc', 'Lab_Status', 'Lab_Done_Info',
    'Konsul_Desc', 'Konsul_Status', 'Konsul_Done_Info',
    'Advis_Desc', 'Advis_Status', 'Advis_Done_Info',
    'Tindakan_Desc', 'Tindakan_Status', 'Tindakan_Done_Info',
    'Created_At'
  ]);

  getOrCreateRelSheet_(ss, REL_SHEETS.SENSUS, [
    'ID_Sensus', 'Tanggal', 'Shift', 'Bed_Total', 'Bed_Siap_Pakai', 'Bed_Rusak',
    'Pasien_Awal', 'Pasien_Baru', 'Pulang_BLPL', 'Pulang_APS', 'Pindah_Ruangan',
    'Meninggal', 'Pasien_Akhir', 'Bed_Kosong_Siap', 'Jumlah_Perawat_Jaga',
    'Rasio_Pasien_Perawat', 'BOR_Siap_Pakai_Pct', 'Dikunci_Oleh', 'Locked_At'
  ]);

  getOrCreateRelSheet_(ss, REL_SHEETS.MUTASI, [
    'ID_Shift', 'Tanggal', 'Shift', 'Status_Shift', 'Terisi_Akhir', 'Kosong_Siap',
    'Booking_Count', 'Rusak_Count', 'Baru_Count', 'Pulang_Count', 'Pindah_Count',
    'Meninggal_Count', 'Baru_Beds', 'Pulang_Beds', 'Pindah_Beds', 'Meninggal_Beds',
    'Pindah_Posisi', 'Locked_At'
  ]);

  return { ok: true, message: 'Tab relasional berhasil disiapkan di dalam Laporan_Kakap.' };
}

function getOrCreateRelSheet_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#1e3a8a').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

// ============================================================================
// 2. WEB APP ENDPOINTS (GET & POST JSON — KOMPATIBEL GITHUB PAGES)
// ============================================================================
function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : 'get_state';
    if (action === 'ping') {
      return jsonOut_({ ok: true, app: 'KakapRelasionalBridge', nowWib: fmtWib_(new Date(), 'yyyy-MM-dd HH:mm') });
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (action === 'get_portal_passwords') {
      return jsonOut_({
        ok: true,
        source: 'apps_script',
        nowWib: fmtWib_(new Date(), 'yyyy-MM-dd HH:mm:ss'),
        passwords: readPortalPasswords_(ss)
      });
    }
    if (!ss.getSheetByName(REL_SHEETS.BED)) setupRelationalTabs();
    return jsonOut_({
      ok: true,
      nowWib: fmtWib_(new Date(), 'yyyy-MM-dd HH:mm'),
      masterBeds: readSheetObjs_(ss, REL_SHEETS.BED),
      episodes: readSheetObjs_(ss, REL_SHEETS.EPISODE),
      logs: readSheetObjs_(ss, REL_SHEETS.LOG),
      census: readSheetObjs_(ss, REL_SHEETS.SENSUS),
      shiftMutations: readSheetObjs_(ss, REL_SHEETS.MUTASI)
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
      return jsonOut_(handleChangePortalPassword_(ss, p));
    }
    if (action === 'reset_portal_password') {
      return jsonOut_(handleResetPortalPassword_(ss, p));
    }

    if (!ss.getSheetByName(REL_SHEETS.BED)) setupRelationalTabs();

    let result = { ok: false, error: 'Aksi tidak dikenal: ' + action };

    if (action === 'admit') {
      result = handleAdmit_(ss, p);
    } else if (action === 'transfer') {
      result = handleTransfer_(ss, p);
    } else if (action === 'discharge') {
      result = handleDischarge_(ss, p);
    } else if (action === 'handover') {
      result = handleHandover_(ss, p);
    } else if (action === 'complete_task') {
      result = handleCompleteTask_(ss, p);
    } else if (action === 'toggle_bed') {
      result = handleToggleBed_(ss, p);
    } else if (action === 'lock_census') {
      result = handleLockCensus_(ss, p);
    } else if (action === 'save_shift_mutation') {
      result = handleSaveShiftMutation_(ss, p);
    } else if (action === 'seed_bulk') {
      result = handleSeedBulk_(ss, p);
    }

    return jsonOut_(result);
  } catch (err) {
    return jsonOut_({ ok: false, error: err.message });
  } finally {
    lock.releaseLock();
  }
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ============================================================================
// 3. HANDLER DUAL-WRITE (4 TAB RELASIONAL + MIRROR AMAN KE TAB HARIAN LAMA)
// ============================================================================
function handleAdmit_(ss, p) {
  const nowStr = fmtWib_(new Date(), 'yyyy-MM-dd HH:mm');
  const epId = p.ID_Episode || ('EP-' + fmtWib_(new Date(), 'yyyyMMdd-HHmmss'));
  const shEp = ss.getSheetByName(REL_SHEETS.EPISODE);
  shEp.appendRow([
    epId, p.No_RM || '', p.Nama_Pasien || '', p.Inisial_Pasien || '',
    p.Gender || 'Laki-laki', p.Tgl_Jam_Masuk || nowStr, p.Penjamin || 'BPJS 3',
    p.DPJP_Utama || '', p.Diagnosa_Medis || '', p.Bed_Saat_Ini || '',
    'Dirawat', '', '', nowStr
  ]);

  const mirror = mirrorToDailyTab_(ss, p.Bed_Saat_Ini, function (sh, rowIdx) {
    const tglOnly = fmtWib_(new Date(), 'dd/MM/yyyy');
    const namaRm = p.No_RM ? (p.Nama_Pasien + '\nNO. MR: ' + p.No_RM) : p.Nama_Pasien;
    sh.getRange(rowIdx, 3).setValue(tglOnly);             // C: TGL MASUK
    sh.getRange(rowIdx, 4).setValue(namaRm);              // D: NAMA + MR
    sh.getRange(rowIdx, 5).setValue(p.Penjamin || '');    // E: JAMINAN
    sh.getRange(rowIdx, 6).setValue(p.DPJP_Utama || '');  // F: DOKTER
    sh.getRange(rowIdx, 7).setValue(p.Diagnosa_Medis || ''); // G: DIAGNOSA
    sh.getRange(rowIdx, 8, 1, 3).clearContent();          // H-J: bersihkan catatan lama
    sh.getRange(rowIdx, 4, 1, 7).setBackground(null);     // Reset warna status lama
  });

  return { ok: true, idEpisode: epId, relationalSaved: true, dailyTabMirrored: mirror.ok, dailyTabName: mirror.sheetName };
}

function handleTransfer_(ss, p) {
  const shEp = ss.getSheetByName(REL_SHEETS.EPISODE);
  const rowIdx = findRowByCol1_(shEp, p.ID_Episode);
  let oldBed = p.oldBedId || '';
  if (rowIdx > 0) {
    if (!oldBed) oldBed = String(shEp.getRange(rowIdx, 10).getValue() || '');
    shEp.getRange(rowIdx, 10).setValue(p.newBedId);
    shEp.getRange(rowIdx, 14).setValue(fmtWib_(new Date(), 'yyyy-MM-dd HH:mm'));
  }

  let mirror = { ok: false, sheetName: '' };
  if (oldBed && p.newBedId) {
    const daily = findLatestDailySheet_(ss);
    if (daily) {
      const rOld = findBedRowInDaily_(daily, oldBed);
      const rNew = findBedRowInDaily_(daily, p.newBedId);
      if (rOld > 0 && rNew > 0) {
        const vals = daily.getRange(rOld, 3, 1, 8).getValues(); // C..J
        daily.getRange(rNew, 3, 1, 8).setValues(vals);
        daily.getRange(rOld, 3, 1, 8).clearContent();
        daily.getRange(rOld, 4, 1, 7).setBackground(null);
        mirror = { ok: true, sheetName: daily.getName() };
      }
    }
  }
  return { ok: true, relationalSaved: rowIdx > 0, dailyTabMirrored: mirror.ok, dailyTabName: mirror.sheetName };
}

function handleDischarge_(ss, p) {
  const nowStr = fmtWib_(new Date(), 'yyyy-MM-dd HH:mm');
  const shEp = ss.getSheetByName(REL_SHEETS.EPISODE);
  const rowIdx = findRowByCol1_(shEp, p.ID_Episode);
  let bedId = p.bedId || '';
  if (rowIdx > 0) {
    if (!bedId) bedId = String(shEp.getRange(rowIdx, 10).getValue() || '');
    shEp.getRange(rowIdx, 11).setValue(p.Status_Rawat);
    shEp.getRange(rowIdx, 12).setValue(nowStr);
    shEp.getRange(rowIdx, 13).setValue(p.Catatan_Keluar || '');
    shEp.getRange(rowIdx, 14).setValue(nowStr);
  }

  const shiftCol = getShiftColIndex_(p.shift);
  const colorHex = DISCHARGE_COLORS[p.Status_Rawat] || '#d9ead3';
  const mirror = mirrorToDailyTab_(ss, bedId, function (sh, r) {
    const prev = String(sh.getRange(r, shiftCol).getValue() || '').trim();
    const note = '[' + p.Status_Rawat + ' ' + fmtWib_(new Date(), 'HH:mm') + ' WIB]' + (p.Catatan_Keluar ? ' ' + p.Catatan_Keluar : '');
    sh.getRange(r, shiftCol).setValue(prev ? (prev + '\n' + note) : note);
    sh.getRange(r, 4, 1, 7).setBackground(colorHex); // Warnai D..J sesuai konvensi Laporan_Kakap
  });

  return { ok: true, relationalSaved: rowIdx > 0, dailyTabMirrored: mirror.ok, dailyTabName: mirror.sheetName };
}

function handleHandover_(ss, p) {
  const nowStr = fmtWib_(new Date(), 'yyyy-MM-dd HH:mm');
  const logId = p.ID_Log || ('LOG-' + fmtWib_(new Date(), 'yyyyMMdd-HHmmss'));
  const shLog = ss.getSheetByName(REL_SHEETS.LOG);
  shLog.appendRow([
    logId, p.Tanggal || fmtWib_(new Date(), 'yyyy-MM-dd'), p.Shift || currentShift_(),
    p.ID_Episode || '', p.Bed_Saat_Log || '', p.Perawat_Jaga || '',
    p.Ringkasan_SBAR || '',
    p.Lab_Desc || '', p.Lab_Desc ? 'Pending' : 'Tidak Ada', '',
    p.Konsul_Desc || '', p.Konsul_Desc ? 'Pending' : 'Tidak Ada', '',
    p.Advis_Desc || '', p.Advis_Desc ? 'Pending' : 'Tidak Ada', '',
    p.Tindakan_Desc || '', p.Tindakan_Desc ? 'Pending' : 'Tidak Ada', '',
    nowStr
  ]);

  const shiftCol = getShiftColIndex_(p.Shift);
  const lines = [];
  if (p.Ringkasan_SBAR) lines.push(p.Ringkasan_SBAR);
  if (p.Lab_Desc) lines.push('- R/ Lab: ' + p.Lab_Desc + ' (-)');
  if (p.Konsul_Desc) lines.push('- R/ Konsul: ' + p.Konsul_Desc + ' (-)');
  if (p.Advis_Desc) lines.push('- Advis DPJP: ' + p.Advis_Desc + ' (-)');
  if (p.Tindakan_Desc) lines.push('- R/ Tindakan: ' + p.Tindakan_Desc + ' (-)');
  const blockText = '[' + fmtWib_(new Date(), 'HH:mm') + ' ' + (p.Perawat_Jaga || '') + ']\n' + lines.join('\n');

  const mirror = mirrorToDailyTab_(ss, p.Bed_Saat_Log, function (sh, r) {
    const prev = String(sh.getRange(r, shiftCol).getValue() || '').trim();
    sh.getRange(r, shiftCol).setValue(prev ? (prev + '\n\n' + blockText) : blockText);
  });

  return { ok: true, logId: logId, relationalSaved: true, dailyTabMirrored: mirror.ok, dailyTabName: mirror.sheetName };
}

function handleCompleteTask_(ss, p) {
  const colMap = { Lab: [9, 10], Konsul: [12, 13], Advis: [15, 16], Tindakan: [18, 19] };
  const cols = colMap[p.field];
  if (!cols) return { ok: false, error: 'Field tidak valid' };

  const shLog = ss.getSheetByName(REL_SHEETS.LOG);
  const rowIdx = findRowByCol1_(shLog, p.logId);
  let bedId = p.bedId || '';
  const stamp = fmtWib_(new Date(), 'dd/MM HH:mm') + ' WIB oleh ' + (p.perawat || 'Perawat');
  if (rowIdx > 0) {
    if (!bedId) bedId = String(shLog.getRange(rowIdx, 5).getValue() || '');
    shLog.getRange(rowIdx, cols[0]).setValue('Selesai');
    shLog.getRange(rowIdx, cols[1]).setValue(stamp);
  }

  const shiftCol = getShiftColIndex_(currentShift_());
  const mirror = mirrorToDailyTab_(ss, bedId, function (sh, r) {
    const prev = String(sh.getRange(r, shiftCol).getValue() || '').trim();
    const doneLine = '✓ ' + p.field + ' selesai (+) [' + stamp + ']';
    sh.getRange(r, shiftCol).setValue(prev ? (prev + '\n' + doneLine) : doneLine);
  });

  return { ok: true, relationalSaved: rowIdx > 0, dailyTabMirrored: mirror.ok, dailyTabName: mirror.sheetName };
}

function handleToggleBed_(ss, p) {
  const shBed = ss.getSheetByName(REL_SHEETS.BED);
  const rowIdx = findRowByCol1_(shBed, p.Bed_ID);
  if (rowIdx > 0) {
    shBed.getRange(rowIdx, 6).setValue(p.Status_Operasional);
    shBed.getRange(rowIdx, 7).setValue(p.Alasan_NonAktif || '');
    shBed.getRange(rowIdx, 8).setValue(fmtWib_(new Date(), 'yyyy-MM-dd HH:mm'));
  }
  return { ok: true, relationalSaved: rowIdx > 0, dailyTabMirrored: false };
}

function handleLockCensus_(ss, p) {
  const sh = ss.getSheetByName(REL_SHEETS.SENSUS);
  const rowVals = [
    p.ID_Sensus, p.Tanggal, p.Shift, p.Bed_Total, p.Bed_Siap_Pakai, p.Bed_Rusak,
    p.Pasien_Awal, p.Pasien_Baru, p.Pulang_BLPL, p.Pulang_APS, p.Pindah_Ruangan,
    p.Meninggal, p.Pasien_Akhir, p.Bed_Kosong_Siap, p.Jumlah_Perawat_Jaga,
    p.Rasio_Pasien_Perawat, p.BOR_Siap_Pakai_Pct, p.Dikunci_Oleh, p.Locked_At
  ];
  const rowIdx = findRowByCol1_(sh, p.ID_Sensus);
  if (rowIdx > 0) {
    sh.getRange(rowIdx, 1, 1, rowVals.length).setValues([rowVals]);
  } else {
    sh.appendRow(rowVals);
  }
  return { ok: true, relationalSaved: true, dailyTabMirrored: false };
}

function handleSaveShiftMutation_(ss, p) {
  let sh = ss.getSheetByName(REL_SHEETS.MUTASI);
  if (!sh) {
    setupRelationalTabs();
    sh = ss.getSheetByName(REL_SHEETS.MUTASI);
  }
  const rowVals = [
    p.ID_Shift || '', p.Tanggal || '', p.Shift || '', p.Status_Shift || 'Selesai',
    p.Terisi_Akhir != null ? p.Terisi_Akhir : '', p.Kosong_Siap != null ? p.Kosong_Siap : '',
    p.Booking_Count || 0, p.Rusak_Count || 0,
    p.Baru_Count || 0, p.Pulang_Count || 0, p.Pindah_Count || 0, p.Meninggal_Count || 0,
    p.Baru_Beds || '', p.Pulang_Beds || '', p.Pindah_Beds || '', p.Meninggal_Beds || '',
    p.Pindah_Posisi || '', p.Locked_At || fmtWib_(new Date(), 'yyyy-MM-dd HH:mm')
  ];
  const rowIdx = findRowByCol1_(sh, p.ID_Shift);
  if (rowIdx > 0) {
    sh.getRange(rowIdx, 1, 1, rowVals.length).setValues([rowVals]);
  } else {
    sh.appendRow(rowVals);
  }
  return { ok: true, relationalSaved: true, dailyTabMirrored: false };
}

function handleSeedBulk_(ss, p) {
  const shEp = ss.getSheetByName(REL_SHEETS.EPISODE);
  if (shEp.getLastRow() <= 1 && Array.isArray(p.episodes) && p.episodes.length) {
    const rows = p.episodes.map(e => [
      e.ID_Episode, e.No_RM, e.Nama_Pasien, e.Inisial_Pasien, e.Gender,
      e.Tgl_Jam_Masuk, e.Penjamin, e.DPJP_Utama, e.Diagnosa_Medis, e.Bed_Saat_Ini,
      e.Status_Rawat, e.Tgl_Jam_Keluar || '', e.Catatan_Keluar || '', e.Updated_At || fmtWib_(new Date(), 'yyyy-MM-dd HH:mm')
    ]);
    shEp.getRange(2, 1, rows.length, 14).setValues(rows);
  }
  return { ok: true, relationalSaved: true };
}

// ============================================================================
// 4. UTILITAS PENCARIAN TAB HARIAN & BARIS BED (AMAN, TANPA MERUSAK MERGE)
// ============================================================================
function findLatestDailySheet_(ss) {
  const sheets = ss.getSheets();
  const skip = [REL_SHEETS.BED, REL_SHEETS.EPISODE, REL_SHEETS.LOG, REL_SHEETS.SENSUS, 'PR_Pasien', 'Logbook_Kakap'];
  const todayD = Number(fmtWib_(new Date(), 'dd'));
  const todayM = Number(fmtWib_(new Date(), 'MM'));
  let latestCandidate = null;

  for (let i = sheets.length - 1; i >= 0; i--) {
    const sh = sheets[i];
    const name = sh.getName().trim();
    if (skip.indexOf(name) !== -1) continue;
    // Cari tab yang cocok tanggal hari ini (misal "01/12", "1 Des", "01-12-2026")
    const mNum = name.match(/(\d{1,2})\s*[\/\-\s]\s*(\d{1,2})/);
    if (mNum && Number(mNum[1]) === todayD && Number(mNum[2]) === todayM) return sh;
    if (!latestCandidate && /\d/.test(name)) latestCandidate = sh;
  }
  return latestCandidate;
}

function findBedRowInDaily_(sh, bedId) {
  const target = String(bedId || '').toUpperCase().trim();
  if (!target) return -1;
  const maxR = Math.min(sh.getLastRow(), 75);
  if (maxR < 4) return -1;
  const vals = sh.getRange(4, 2, maxR - 3, 6).getValues(); // B..G
  for (let i = 0; i < vals.length; i++) {
    const colG = String(vals[i][5] || '').toUpperCase();
    if (colG.indexOf('SENSUS') !== -1 || colG.indexOf('PASIEN AWAL') !== -1) break;
    const colB = String(vals[i][0] || '').toUpperCase().replace(/\s+/g, ' ').trim();
    const m = colB.match(/(\d{1,2}\.\d|ISOLASI)/);
    const parsed = m ? m[1] : colB;
    if (parsed === target) return i + 4;
  }
  return -1;
}

function mirrorToDailyTab_(ss, bedId, mutatorFn) {
  try {
    const sh = findLatestDailySheet_(ss);
    if (!sh) return { ok: false, sheetName: '' };
    const r = findBedRowInDaily_(sh, bedId);
    if (r < 4) return { ok: false, sheetName: sh.getName() };
    mutatorFn(sh, r);
    return { ok: true, sheetName: sh.getName() };
  } catch (e) {
    return { ok: false, sheetName: '' };
  }
}

function getShiftColIndex_(shiftName) {
  const s = String(shiftName || currentShift_()).toLowerCase();
  if (s === 'sore') return 9;   // Kolom I
  if (s === 'malam') return 10; // Kolom J
  return 8;                     // Kolom H (Pagi)
}

function currentShift_() {
  const h = Number(fmtWib_(new Date(), 'HH'));
  if (h >= 7 && h < 14) return 'Pagi';
  if (h >= 14 && h < 20) return 'Sore';
  return 'Malam';
}

function fmtWib_(d, pat) {
  return Utilities.formatDate(d || new Date(), TZ, pat);
}

function findRowByCol1_(sh, idVal) {
  const lastR = sh.getLastRow();
  if (lastR <= 1) return -1;
  const vals = sh.getRange(2, 1, lastR - 1, 1).getValues();
  for (let i = 0; i < vals.length; i++) {
    if (String(vals[i][0]) === String(idVal)) return i + 2;
  }
  return -1;
}

function readSheetObjs_(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() <= 1) return [];
  const data = sh.getDataRange().getValues();
  const headers = data[0];
  const out = [];
  for (let i = 1; i < data.length; i++) {
    if (!data[i][0] && !data[i][1]) continue;
    const o = {};
    for (let c = 0; c < headers.length; c++) {
      let v = data[i][c];
      if (v instanceof Date) v = fmtWib_(v, 'yyyy-MM-dd HH:mm');
      o[headers[c]] = v;
    }
    out.push(o);
  }
  return out;
}

// ============================================================================
// 4. PENYIMPANAN HASH PASSWORD AKUN PORTAL PERAWAT (LINTAS PERANGKAT)
// ============================================================================
function getPortalAuthSheet_(ss) {
  return getOrCreateRelSheet_(ss, REL_SHEETS.PORTAL_AUTH, [
    'User_ID', 'Password_Hash', 'Updated_At', 'Updated_By'
  ]);
}

function readPortalPasswords_(ss) {
  const sh = ss.getSheetByName(REL_SHEETS.PORTAL_AUTH);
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
  return /^[0-9a-f]{64}$/i.test(h) || /^fb:[0-9a-f]{1,16}$/i.test(h);
}

function handleChangePortalPassword_(ss, p) {
  const uid = String(p.userId || '').trim();
  const oldHash = String(p.oldHash || '').trim().toLowerCase();
  const newHash = String(p.newHash || '').trim().toLowerCase();
  const updatedBy = String(p.updatedBy || uid).trim();
  if (!uid) return { ok: false, error: 'userId wajib diisi.' };
  if (!isValidPortalHash_(oldHash) || !isValidPortalHash_(newHash)) {
    return { ok: false, error: 'Format hash password tidak valid.' };
  }

  const sh = getPortalAuthSheet_(ss);
  const rowIdx = findRowByCol1_(sh, uid);
  const storedHash = rowIdx > 0 ? String(sh.getRange(rowIdx, 2).getValue() || '').trim().toLowerCase() : '';
  const expectedHash = storedHash || PORTAL_DEFAULT_PASS_HASH;
  if (oldHash !== expectedHash) {
    return { ok: false, error: 'Password saat ini tidak sesuai.' };
  }

  const nowStr = fmtWib_(new Date(), 'yyyy-MM-dd HH:mm:ss');
  if (rowIdx > 0) {
    sh.getRange(rowIdx, 2, 1, 3).setValues([[newHash, nowStr, updatedBy]]);
  } else {
    sh.appendRow([uid, newHash, nowStr, updatedBy]);
  }
  return {
    ok: true,
    savedToSystem: true,
    source: 'apps_script',
    updatedAt: nowStr,
    passwords: readPortalPasswords_(ss)
  };
}

function handleResetPortalPassword_(ss, p) {
  const uid = String(p.userId || '').trim();
  if (!uid) return { ok: false, error: 'userId wajib diisi.' };
  const sh = getPortalAuthSheet_(ss);
  const rowIdx = findRowByCol1_(sh, uid);
  if (rowIdx > 0) {
    sh.deleteRow(rowIdx);
  }
  return {
    ok: true,
    savedToSystem: true,
    source: 'apps_script',
    passwords: readPortalPasswords_(ss)
  };
}


