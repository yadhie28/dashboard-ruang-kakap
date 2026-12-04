/**
 * ============================================================================
 * AUTO-DETECT PERUBAHAN GOOGLE SHEETS -> TRIGGER DASHBOARD RUANG KAKAP
 * RSUD dr. Soedarso Pontianak
 * ============================================================================
 * Cara kerja:
 * - Setiap kali ada sel diedit di spreadsheet ini, skrip menunggu jeda aman
 *   2 menit (anti-spam) agar edit beruntun dari perawat digabung menjadi 1 kali
 *   pembaruan dashboard.
 * - Setelah 2 menit, skrip mengirim sinyal ke GitHub Actions untuk menarik
 *   ulang data dan menerbitkan ke https://yadhie28.github.io/dashboard-ruang-kakap/
 * - Skrip ini TIDAK PERNAH mengubah isi data pasien di spreadsheet.
 */

const GITHUB_OWNER = 'yadhie28';
const GITHUB_REPO  = 'dashboard-ruang-kakap';
const EVENT_TYPE   = 'sheets-updated';
const DEBOUNCE_MINUTES = 2; // Jeda aman sebelum memicu GitHub Actions

/**
 * Menambahkan menu mudah di bagian atas Google Sheets saat file dibuka.
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🔄 Dashboard Kakap')
    .addItem('1. Simpan Token GitHub', 'simpanTokenGitHub')
    .addItem('2. Aktifkan Auto-Detect Perubahan', 'aktifkanAutoDetect')
    .addSeparator()
    .addItem('⚡ Perbarui Dashboard Sekarang (Tes)', 'kirimSinyalSekarang')
    .addItem('⏸️ Matikan Auto-Detect', 'matikanAutoDetect')
    .addToUi();
}

/**
 * Langkah 1: Menyimpan GitHub Personal Access Token secara aman di ScriptProperties.
 */
function simpanTokenGitHub() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt(
    'Simpan Token GitHub',
    'Tempelkan GitHub Personal Access Token (diawali github_pat_ atau ghp_) di kotak bawah lalu klik OK:',
    ui.ButtonSet.OK_CANCEL
  );
  if (res.getSelectedButton() !== ui.Button.OK) return;

  const token = (res.getResponseText() || '').trim();
  if (!token) {
    ui.alert('Token masih kosong. Tidak ada yang disimpan.');
    return;
  }
  PropertiesService.getScriptProperties().setProperty('GH_TOKEN', token);
  ui.alert('✅ Token GitHub berhasil disimpan dengan aman!\n\nLanjutkan ke menu: 🔄 Dashboard Kakap → 2. Aktifkan Auto-Detect Perubahan.');
}

/**
 * Langkah 2: Memasang trigger otomatis saat ada perubahan di spreadsheet.
 */
function aktifkanAutoDetect() {
  const ui = SpreadsheetApp.getUi();
  const token = PropertiesService.getScriptProperties().getProperty('GH_TOKEN');
  if (!token) {
    ui.alert('⚠️ Token GitHub belum disimpan.\nSilakan jalankan dulu: 1. Simpan Token GitHub.');
    return;
  }

  // Hapus trigger onEdit lama agar tidak dobel
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(t => {
    if (t.getHandlerFunction() === 'saatSpreadsheetDiedit') {
      ScriptApp.deleteTrigger(t);
    }
  });

  // Pasang trigger installable onEdit (bisa memanggil UrlFetchApp ke GitHub)
  ScriptApp.newTrigger('saatSpreadsheetDiedit')
    .forSpreadsheet(SpreadsheetApp.getActive())
    .onEdit()
    .create();

  ui.alert('✅ Auto-Detect Perubahan AKTIF!\n\nMulai sekarang, setiap perubahan di spreadsheet ini akan otomatis memperbarui Dashboard Ruang Kakap (jeda aman ' + DEBOUNCE_MINUTES + ' menit).');
}

/**
 * Mematikan auto-detect bila suatu saat tidak diperlukan.
 */
function matikanAutoDetect() {
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(t => {
    if (t.getHandlerFunction() === 'saatSpreadsheetDiedit' || t.getHandlerFunction() === 'kirimSinyalKeGitHub') {
      ScriptApp.deleteTrigger(t);
    }
  });
  SpreadsheetApp.getUi().alert('⏸️ Auto-Detect Perubahan telah dimatikan.');
}

/**
 * Dipanggil otomatis setiap kali ada perubahan sel (mode anti-spam / debounce).
 */
function saatSpreadsheetDiedit(e) {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('PENDING_SYNC', '1');
  props.setProperty('LAST_EDIT_TIME', new Date().toISOString());

  // Cek apakah sudah ada jadwal kirim sinyal dalam antrean
  const sudahDijadwalkan = ScriptApp.getProjectTriggers().some(
    t => t.getHandlerFunction() === 'kirimSinyalKeGitHub'
  );

  if (!sudahDijadwalkan) {
    ScriptApp.newTrigger('kirimSinyalKeGitHub')
      .timeBased()
      .after(DEBOUNCE_MINUTES * 60 * 1000)
      .create();
  }
}

/**
 * Mengirim sinyal repository_dispatch ke GitHub Actions (otomatis setelah jeda 2 menit).
 */
function kirimSinyalKeGitHub() {
  // Bersihkan trigger satu-kali yang baru jalan
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'kirimSinyalKeGitHub') {
      ScriptApp.deleteTrigger(t);
    }
  });

  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('GH_TOKEN');
  if (!token) return;

  props.deleteProperty('PENDING_SYNC');
  const hasil = panggilGitHubDispatch_(token);
  props.setProperty('LAST_DISPATCH_RESULT', new Date().toISOString() + ' -> HTTP ' + hasil.code);
}

/**
 * Tombol tes manual dari menu Google Sheets.
 */
function kirimSinyalSekarang() {
  const ui = SpreadsheetApp.getUi();
  const token = PropertiesService.getScriptProperties().getProperty('GH_TOKEN');
  if (!token) {
    ui.alert('⚠️ Token GitHub belum disimpan.\nSilakan jalankan dulu: 1. Simpan Token GitHub.');
    return;
  }
  const hasil = panggilGitHubDispatch_(token);
  if (hasil.code === 204) {
    ui.alert('✅ Sinyal berhasil dikirim ke GitHub!\n\nDashboard Ruang Kakap akan otomatis diperbarui dalam ~1–2 menit.');
  } else {
    ui.alert('❌ Gagal mengirim sinyal (HTTP ' + hasil.code + ').\nPastikan token GitHub memiliki izin Contents (Read & Write) pada repositori dashboard-ruang-kakap.\n\nDetail: ' + hasil.body);
  }
}

/**
 * Helper internal pemanggil GitHub API repository_dispatch.
 */
function panggilGitHubDispatch_(token) {
  const url = 'https://api.github.com/repos/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/dispatches';
  const options = {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    payload: JSON.stringify({
      event_type: EVENT_TYPE,
      client_payload: {
        source: 'google-sheets-kakap',
        triggered_at: new Date().toISOString()
      }
    }),
    muteHttpExceptions: true
  };
  const resp = UrlFetchApp.fetch(url, options);
  return { code: resp.getResponseCode(), body: resp.getContentText() };
}

