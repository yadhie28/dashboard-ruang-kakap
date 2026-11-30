/**
 * Google Apps Script Web App — Penyimpanan Bersama "PR_Pasien"
 * Ruang Rawat Inap Kakap (Penyakit Dalam • 41 Bed) - RSUD dr. Soedarso Pontianak
 *
 * PRIVASI:
 * - Hanya menyimpan No. RM, nomor bed, tim, isi tugas pendek, jenis, prioritas,
 *   tenggat, status, nama petugas (perawat/DPJP), dan stempel waktu.
 * - TIDAK PERNAH menyimpan nama pasien.
 * - Menggunakan LockService agar 2 petugas yang menulis bersamaan tidak saling menimpa.
 *
 * Cara pasang singkat (2 menit):
 * 1. Buka Google Sheets "Laporan_Kakap Nov_2026" (atau spreadsheet baru khusus PR Kakap)
 * 2. Klik menu Ekstensi -> Apps Script
 * 3. Buat file baru / tempel seluruh isi skrip ini, lalu klik ikon Simpan
 * 4. Klik Terapkan (Deploy) -> Deployment baru -> Jenis: Aplikasi web
 *    - Jalankan sebagai: Saya (Me)
 *    - Yang memiliki akses: Siapa saja (Anyone)
 * 5. Klik Terapkan, izinkan akses Google, lalu salin URL yang berakhiran /exec
 * 6. Buka Dashboard Ruang Kakap -> menu "Tugas & PR Pasien" -> tombol "Sinkron Bersama"
 *    lalu tempel URL tersebut (cukup sekali per perangkat, atau bagikan link ke grup perawat Kakap).
 */

var PR_SHEET_NAME = 'PR_Pasien';
var CHIPS_SHEET_NAME = 'PR_TombolCepat';

var PR_HEADERS = [
  'id', 'mrNo', 'bed', 'wing', 'title', 'type', 'priority',
  'dueIso', 'dueLabel', 'assignee', 'dpjp', 'isVerbalOrder', 'tbakConfirmed',
  'repeatRule', 'repeatUntil', 'notes', 'status', 'cancelReason',
  'createdBy', 'createdAt', 'completedBy', 'completedAt', 'updatedAt'
];

function getPrSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(PR_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(PR_SHEET_NAME);
    sh.appendRow(PR_HEADERS);
    sh.getRange(1, 1, 1, PR_HEADERS.length).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function getChipsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(CHIPS_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(CHIPS_SHEET_NAME);
    sh.appendRow(['id', 'label', 'type', 'updatedAt']);
    sh.getRange('A1:D1').setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function prJsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  try {
    var sh = getPrSheet_();
    var rows = sh.getDataRange().getValues();
    var tasks = [];
    for (var i = 1; i < rows.length; i++) {
      var r = rows[i];
      if (!r[0]) continue;
      tasks.push({
        id: String(r[0]),
        mrNo: String(r[1] || ''),
        bed: String(r[2] || ''),
        wing: String(r[3] || ''),
        title: String(r[4] || ''),
        type: String(r[5] || 'Lain-lain'),
        priority: String(r[6] || 'Hari ini'),
        dueIso: String(r[7] || ''),
        dueLabel: String(r[8] || ''),
        assignee: String(r[9] || 'Perawat jaga shift itu'),
        dpjp: String(r[10] || ''),
        isVerbalOrder: String(r[11]) === 'TRUE' || r[11] === true,
        tbakConfirmed: String(r[12]) === 'TRUE' || r[12] === true,
        repeatRule: String(r[13] || 'none'),
        repeatUntil: String(r[14] || ''),
        notes: String(r[15] || ''),
        status: String(r[16] || 'Belum'),
        cancelReason: String(r[17] || ''),
        createdBy: String(r[18] || ''),
        createdAt: String(r[19] || ''),
        completedBy: String(r[20] || ''),
        completedAt: String(r[21] || ''),
        updatedAt: String(r[22] || '')
      });
    }

    var chipsSh = getChipsSheet_();
    var chipRows = chipsSh.getDataRange().getValues();
    var quickChips = [];
    for (var c = 1; c < chipRows.length; c++) {
      if (!chipRows[c][0]) continue;
      quickChips.push({
        id: String(chipRows[c][0]),
        label: String(chipRows[c][1] || ''),
        type: String(chipRows[c][2] || 'Tindakan keperawatan')
      });
    }

    return prJsonOut_({
      ok: true,
      serverTimeIso: new Date().toISOString(),
      tasks: tasks,
      quickChips: quickChips
    });
  } catch (err) {
    return prJsonOut_({ ok: false, message: err.message });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var aksi = String(body.aksi || 'upsert');

    // Simpan daftar tombol cepat (khusus Kepala Ruang)
    if (aksi === 'save_chips' && Array.isArray(body.quickChips)) {
      var cSh = getChipsSheet_();
      var lastRow = cSh.getLastRow();
      if (lastRow > 1) {
        cSh.deleteRows(2, lastRow - 1);
      }
      var nowIso = new Date().toISOString();
      var newRows = body.quickChips.map(function (ch, idx) {
        return [String(ch.id || ('chip_' + (idx + 1))), String(ch.label || ''), String(ch.type || 'Lain-lain'), nowIso];
      });
      if (newRows.length > 0) {
        cSh.getRange(2, 1, newRows.length, 4).setValues(newRows);
      }
      return prJsonOut_({ ok: true, savedChips: newRows.length });
    }

    var sh = getPrSheet_();
    var rows = sh.getDataRange().getValues();

    if (aksi === 'delete' && body.id) {
      for (var i = rows.length - 1; i >= 1; i--) {
        if (String(rows[i][0]) === String(body.id)) {
          sh.deleteRow(i + 1);
          return prJsonOut_({ ok: true, deleted: body.id });
        }
      }
      return prJsonOut_({ ok: true, deleted: null });
    }

    // Dukung batch upsert (untuk antrean offline saat internet tersambung kembali)
    var items = Array.isArray(body.tasks) ? body.tasks : [body.task || body];
    var idToRow = {};
    for (var rIdx = 1; rIdx < rows.length; rIdx++) {
      idToRow[String(rows[rIdx][0])] = rIdx + 1;
    }

    var savedCount = 0;
    for (var k = 0; k < items.length; k++) {
      var t = items[k];
      if (!t || !t.id) continue;
      var rowVals = [
        String(t.id),
        String(t.mrNo || ''),
        String(t.bed || ''),
        String(t.wing || ''),
        String(t.title || ''),
        String(t.type || 'Lain-lain'),
        String(t.priority || 'Hari ini'),
        String(t.dueIso || ''),
        String(t.dueLabel || ''),
        String(t.assignee || 'Perawat jaga shift itu'),
        String(t.dpjp || ''),
        Boolean(t.isVerbalOrder),
        Boolean(t.tbakConfirmed),
        String(t.repeatRule || 'none'),
        String(t.repeatUntil || ''),
        String(t.notes || ''),
        String(t.status || 'Belum'),
        String(t.cancelReason || ''),
        String(t.createdBy || ''),
        String(t.createdAt || ''),
        String(t.completedBy || ''),
        String(t.completedAt || ''),
        new Date().toISOString()
      ];

      if (idToRow[String(t.id)]) {
        sh.getRange(idToRow[String(t.id)], 1, 1, rowVals.length).setValues([rowVals]);
      } else {
        sh.appendRow(rowVals);
        idToRow[String(t.id)] = sh.getLastRow();
      }
      savedCount++;
    }

    return prJsonOut_({ ok: true, saved: savedCount, serverTimeIso: new Date().toISOString() });
  } catch (err) {
    return prJsonOut_({ ok: false, message: err.message });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}
