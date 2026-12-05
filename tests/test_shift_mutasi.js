/**
 * Regression test suite untuk Ringkasan Mutasi Shift Terakhir & Rekonsiliasi Bed Live.
 * Menguji modul produksi `live_last_col.js` dan `relasional_kakap.js` melalui public seams.
 * Jalankan: node tests/test_shift_mutasi.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

function loadProductionModules() {
  const noop = () => {};
  const fakeEl = () => ({
    innerHTML: '',
    textContent: '',
    style: {},
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    addEventListener: noop,
    querySelector: () => null,
    querySelectorAll: () => [],
    setAttribute: noop,
    disabled: false,
  });
  const storage = new Map();
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Set,
    Map,
    Promise,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: noop,
    encodeURIComponent,
    decodeURIComponent,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    document: {
      readyState: 'complete',
      visibilityState: 'visible',
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: fakeEl,
      addEventListener: noop,
      head: { appendChild: noop },
      body: { appendChild: noop },
    },
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
    window: null,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);

  const root = path.resolve(__dirname, '..');
  vm.runInContext(fs.readFileSync(path.join(root, 'live_last_col.js'), 'utf8'), sandbox, { filename: 'live_last_col.js' });
  vm.runInContext(fs.readFileSync(path.join(root, 'relasional_kakap.js'), 'utf8'), sandbox, { filename: 'relasional_kakap.js' });

  return {
    live: sandbox.KakapLiveLastCol,
    rel: sandbox.KakapRelasional,
    sandbox,
    storage,
  };
}

function loadRenderHarness(fixedIso, sharedStorage) {
  const noop = () => {};
  const rootEl = { innerHTML: '' };
  const fakeEl = () => ({
    innerHTML: '',
    textContent: '',
    style: {},
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    addEventListener: noop,
    querySelector: () => null,
    querySelectorAll: () => [],
    setAttribute: noop,
    disabled: false,
  });
  const storage = sharedStorage || new Map();
  let nowMs = Date.parse(fixedIso);
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [nowMs]));
    }
    static now() { return nowMs; }
  }
  const sandbox = {
    console,
    Date: FakeDate,
    Math,
    JSON,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Set,
    Map,
    Promise,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: noop,
    encodeURIComponent,
    decodeURIComponent,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    document: {
      readyState: 'complete',
      visibilityState: 'visible',
      getElementById: (id) => (id === 'relasionalTabRoot' ? rootEl : (id === 'relasionalSubContent' ? fakeEl() : null)),
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: fakeEl,
      addEventListener: noop,
      head: { appendChild: noop },
      body: { appendChild: noop },
    },
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
    window: null,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);

  const root = path.resolve(__dirname, '..');
  vm.runInContext(fs.readFileSync(path.join(root, 'live_last_col.js'), 'utf8'), sandbox, { filename: 'live_last_col.js' });
  vm.runInContext(fs.readFileSync(path.join(root, 'relasional_kakap.js'), 'utf8'), sandbox, { filename: 'relasional_kakap.js' });

  return {
    rel: sandbox.KakapRelasional,
    live: sandbox.KakapLiveLastCol,
    sandbox,
    rootEl,
    storage,
    setNow: (iso) => { nowMs = Date.parse(iso); },
  };
}

const { live, rel } = loadProductionModules();
let passed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}\n   -> ${err.message}`);
    process.exitCode = 1;
  }
}

console.log('Running tests/test_shift_mutasi.js ...');

// Fixture nyata berdasarkan kasus 4–5 Desember 2026
function buildDec4LiveByBed() {
  return {
    '3.1': { bedId: '3.1', name: 'Ny. Mailani', tglMasuk: '04/12/2026', tglMasukIso: '2026-12-04', notes: { pagi: '', sore: 'PB via IGD jam 16.30', malam: 'Follow up malam' } },
    '3.3': { bedId: '3.3', name: 'Ny. Menuk Karyati', tglMasuk: '04/12/2026', tglMasukIso: '2026-12-04', notes: { pagi: '', sore: 'PB via IGD jam 16.30', malam: 'PB via IGD jam 16.30' } },
    '6.4': { bedId: '6.4', name: 'Ny. Faridah', tglMasuk: '4/12/2026', tglMasukIso: '2026-12-04', notes: { pagi: '', sore: 'Masuk sore', malam: 'Follow up malam' } },
    '4.1': { bedId: '4.1', name: 'Ny. LENI HENDRAWATI', tglMasuk: '04/12/2026', tglMasukIso: '2026-12-04', colName: 'MALAM', notes: { pagi: '', sore: '', malam: 'PB via Transit jam 23.00' } },
    '4.4': { bedId: '4.4', name: 'Ny. Riska Artika Sari', tglMasuk: '04/12/2026', tglMasukIso: '2026-12-04', colName: 'MALAM', notes: { pagi: '', sore: '', malam: 'PB via Transit jam 22.54' } },
    '6.1': { bedId: '6.1', name: 'Nn. Georgia Jens', tglMasuk: '04/12/2026', tglMasukIso: '2026-12-04', colName: 'MALAM', notes: { pagi: '', sore: '', malam: 'PB VIA IGD JAM 22.45 WIB' } },
    '7.2': { bedId: '7.2', name: 'Tn. Ismadi', tglMasuk: '04/12/2026', tglMasukIso: '2026-12-04', colName: 'MALAM', notes: { pagi: '', sore: '', malam: 'PB VIA TRANSIT EG JAM 22.45 WIB' } },
    '8.4': { bedId: '8.4', name: 'Ny. Dewi Yuspini', tglMasuk: '04/12/2026', tglMasukIso: '2026-12-04', colName: 'MALAM', notes: { pagi: '', sore: '', malam: 'PB VIA IGD JAM 22.45 WIB' } },
    // Bed 5.2 sudah tercatat di MALAM 3 Des (tidak boleh dihitung baru 4 Des)
    '5.2': { bedId: '5.2', name: 'Ny. Un Huang Huang', tglMasuk: '04/12/2026', tglMasukIso: '2026-12-04', alreadyInPrevDay: true, notes: { pagi: 'Follow up pagi', sore: 'Follow up sore', malam: 'Follow up malam' } },
    // Bed 4.3 pasien lama pulang BLPL pagi (warna sel pink)
    '4.3': { bedId: '4.3', name: 'Ny. Syamsuryati', tglMasuk: '26/11/2026', tglMasukIso: '2026-11-26', colName: 'SORE', notes: { pagi: 'Rencana BLPL', sore: 'Rencana BLPL', malam: '' } },
  };
}

test('1. Klasifikasi pasien baru 4 Des menghasilkan 5 Baru Malam, 3 Baru Sore, dan 0 Baru Pagi (Bed 5.2 dikecualikan)', () => {
  const res = rel.classifyTabNewBeds(buildDec4LiveByBed(), '2026-12-04', new Set(['7.1']));
  assert.deepStrictEqual(Array.from(res.Malam), ['4.1', '4.4', '6.1', '7.2', '8.4']);
  assert.deepStrictEqual(Array.from(res.Sore), ['3.1', '3.3', '6.4']);
  assert.deepStrictEqual(Array.from(res.Pagi), []);
});

test('2. Shift Pagi sebelum tab hari ini dibuat (fallback ke H-1) tetap membaca 5 Baru Malam dari tab H-1', () => {
  const resolved = rel.resolveLastShiftSource('Pagi', '2026-12-05', {
    status: 'ready',
    tabDateIso: '2026-12-04',
    byBed: buildDec4LiveByBed(),
    dischargedByBed: {},
    prevDay: null,
  });
  assert.strictEqual(resolved.lastShift, 'Malam');
  assert.strictEqual(resolved.sourceDateIso, '2026-12-04');
  const shifts = rel.classifyTabNewBeds(resolved.sourceByBed, resolved.sourceDateIso, null);
  assert.strictEqual(shifts.Malam.length, 5);
});

test('3. Shift Pagi SETELAH tab hari ini (5 Des) dibuat tetap membaca 5 Baru Malam dari prevDay (4 Des), bukan 0', () => {
  const dec5ByBed = {
    '1.1': { bedId: '1.1', name: 'Tn. Suwarto', tglMasuk: '12/4/2026', tglMasukIso: '2026-04-12', notes: { pagi: 'Follow up pagi 5 Des', sore: '', malam: '' } },
    '4.1': { bedId: '4.1', name: 'Ny. LENI HENDRAWATI', tglMasuk: '04/12/2026', tglMasukIso: '2026-12-04', notes: { pagi: 'Follow up pagi 5 Des', sore: '', malam: '' } },
  };
  const resolved = rel.resolveLastShiftSource('Pagi', '2026-12-05', {
    status: 'ready',
    tabDateIso: '2026-12-05',
    byBed: dec5ByBed,
    dischargedByBed: {},
    prevDay: {
      tabDateIso: '2026-12-04',
      byBed: buildDec4LiveByBed(),
      dischargedByBed: {},
    },
  });
  assert.strictEqual(resolved.lastShift, 'Malam');
  assert.strictEqual(resolved.usePrevDayForLastShift, true);
  assert.strictEqual(resolved.sourceDateIso, '2026-12-04');
  const shifts = rel.classifyTabNewBeds(resolved.sourceByBed, resolved.sourceDateIso, null);
  assert.deepStrictEqual(Array.from(shifts.Malam), ['4.1', '4.4', '6.1', '7.2', '8.4']);
});

test('4. Pasien masuk lintas tengah malam (01.30 WIB tgl 5 Des ditulis di kolom MALAM tab 4 Des) tetap terhitung Baru Malam', () => {
  const byBed = {
    '9.2': { bedId: '9.2', name: 'Tn. Subagio', tglMasuk: '05/12/2026', tglMasukIso: '2026-12-05', colName: 'MALAM', notes: { pagi: '', sore: '', malam: 'PB via IGD jam 01.30' } },
  };
  const shifts = rel.classifyTabNewBeds(byBed, '2026-12-04', null);
  assert.deepStrictEqual(Array.from(shifts.Malam), ['9.2']);
});

test('5. Rekonsiliasi dashboard_data.json TIDAK menghapus pasien baru pengganti pada bed bekas pulang/meninggal, namun tetap mengeluarkan pasien lama (Bed 4.3)', () => {
  const byBed = buildDec4LiveByBed();
  const discharged = {};
  const sheetPatients = [
    { bed: '4.1', name: 'Ny. A***', admissionDate: '26/11/2026', isDischargedToday: true, dischargeType: 'meninggal', dischargeColor: 'FFDD7E6B' },
    { bed: '4.3', name: 'Ny. S***', admissionDate: '26/11/2026', isDischargedToday: true, dischargeType: 'blpl', dischargeColor: 'FFFCE5CD' },
    { bed: '4.4', name: 'Ny. N***', admissionDate: '28/11/2026', isDischargedToday: true, dischargeType: 'blpl', dischargeColor: 'FFEAD1DC' },
    { bed: '6.1', name: 'Ny. H***', admissionDate: '25/11/2026', isDischargedToday: true, dischargeType: 'blpl', dischargeColor: 'FFB6D7A8' },
    { bed: '7.2', name: 'Sdr. A*** F*** M***', admissionDate: '01/12/2026', isDischargedToday: true, dischargeType: 'blpl', dischargeColor: 'FFEAD1DC' },
    { bed: '8.4', name: 'Ny. H***', admissionDate: '01/12/2026', isDischargedToday: true, dischargeType: 'blpl', dischargeColor: 'FFEAD1DC' },
  ];

  live.reconcileDischargedFromDashboard(byBed, discharged, sheetPatients, '2026-12-04');

  // Semua 5 pasien baru pengganti HARUS tetap ada di byBed
  for (const bid of ['4.1', '4.4', '6.1', '7.2', '8.4']) {
    assert.ok(byBed[bid], `Bed ${bid} pasien baru pengganti tidak boleh terhapus`);
    assert.strictEqual(discharged[bid], undefined, `Bed ${bid} tidak boleh masuk dischargedByBed`);
  }
  // Bed 4.3 pasien lama pulang HARUS dipindahkan ke dischargedByBed
  assert.strictEqual(byBed['4.3'], undefined, 'Bed 4.3 pasien lama BLPL harus dikeluarkan dari byBed');
  assert.ok(discharged['4.3'] && discharged['4.3'].type === 'blpl', 'Bed 4.3 harus tercatat di dischargedByBed sebagai blpl');
});

test('6. Bed yang berstatus Booking tidak pernah dihitung sebagai pasien baru', () => {
  const byBed = {
    '7.1': { bedId: '7.1', name: 'Tn. Syukri', tglMasuk: '04/12/2026', tglMasukIso: '2026-12-04', notes: { pagi: '', sore: '', malam: 'Booking' } },
  };
  const shifts = rel.classifyTabNewBeds(byBed, '2026-12-04', new Set(['7.1']));
  assert.deepStrictEqual(Array.from(shifts.Malam), []);
});

test('7. Tab hari ini (SABTU 05/12/2026) yang sel A1-nya lupa diganti (masih "Jumat 4/12/2026") TIDAK boleh ditolak & tidak fallback ke 4 Des', () => {
  const mkRow = (vals) => ({ c: vals.map(v => (v === '' ? null : { v })) });
  const dec5TableWithStaleA1 = {
    cols: [{ label: '' }, { label: '' }, { label: '' }, { label: '' }, { label: '' }, { label: '' }, { label: '' }, { label: '' }, { label: '' }, { label: '' }],
    rows: [
      mkRow(['Jumat 4/12/2026', '', '', '', '', '', '', '', '', '']),
      mkRow(['KAMAR', 'BED', 'TGL MASUK', 'NAMA (+ No. MR)', 'JAMINAN', 'DOKTER (DPJP)', 'DIAGNOSA', 'PAGI', 'SORE', 'MALAM']),
      mkRow(['', 'K1.1', '12/4/2026', 'Tn. Suwarto', 'BPJS 3', 'dr. Apriani', 'ISK', 'Follow up pagi 5 Des', 'Follow up sore 5 Des', '']),
      mkRow(['', 'K1.2', '26/11/2026', 'Tn. Antonius', 'BPJS 3', 'dr. Harry', 'CLD', 'Visit 05/12/2026', 'Follow up sore 5 Des', '']),
      mkRow(['', 'K3.3', '04/12/2026', 'Ny. Menuk Karyati', 'BPJS 2', 'dr. Darmawan', 'CKD', 'px. meninggal jam 11.01', '', '']),
      mkRow(['', 'K4.4', '04/12/2026', 'Ny. Riska Artika Sari', 'BPJS 3', 'dr. Apriani', 'Vomitus', 'Follow up pagi 5 Des', 'Follow up sore 5 Des', '']),
      mkRow(['', 'K5.1', '01/12/2026', 'Tn. Budi', 'BPJS 3', 'dr. Apriani', 'DM', 'Follow up pagi 5 Des', 'Follow up sore 5 Des', '']),
    ],
  };
  const parsed = live.parseGvizTable(dec5TableWithStaleA1, new Date(2026, 11, 5));
  assert.ok(parsed, 'Tab 5 Des dengan sel A1 basi (Jumat 4/12/2026) harus tetap diterima');
  assert.strictEqual(parsed.isStaleHeaderDate, true, 'Harus menandai isStaleHeaderDate=true');
  assert.ok(parsed.byBed['4.4'], 'Bed 4.4 aktif di 5 Des harus tetap berada di byBed');
  assert.strictEqual(parsed.dischargedByBed['4.4'], undefined, 'Bed 4.4 tidak pulang pada 5 Des');
  // Aturan sensus: pulang/pindah/meninggal valid HANYA bila sel berarsir. Teks catatan saja (tanpa arsiran) tidak cukup.
  assert.strictEqual(parsed.dischargedByBed['3.3'], undefined, 'Teks "meninggal" tanpa arsiran TIDAK dihitung sebagai keluar');
});

test('8. Fallback tab pertama (template Contoh atau tab lain dengan fingerprint sama) tetap ditolak oleh parseGvizTable', () => {
  const mkRow = (vals) => ({ c: vals.map(v => (v === '' ? null : { v })) });
  const contohTable = {
    cols: [{ label: '' }, { label: '' }],
    rows: [
      mkRow(['TGL MASUK', '02/11/2026']),
      mkRow(['NAMA (+ No. MR)', 'Ny. S / No. MR : 00123456']),
      mkRow(['JAMINAN / DOKTER', 'BPJS 3 / dr. A, Sp.PD']),
      mkRow(['DIAGNOSA', 'CHF NYHA III']),
      mkRow(['', '']),
    ],
  };
  assert.strictEqual(live.parseGvizTable(contohTable, new Date(2026, 11, 5)), null, 'Tab Contoh harus selalu ditolak');

  const fakeFirstSheet = {
    cols: [{ label: '' }, { label: '' }, { label: '' }, { label: '' }, { label: '' }, { label: '' }, { label: '' }, { label: '' }, { label: '' }, { label: '' }],
    rows: [
      mkRow(['Jumat 4/12/2026', '', '', '', '', '', '', '', '', '']),
      mkRow(['KAMAR', 'BED', 'TGL MASUK', 'NAMA', 'JAMINAN', 'DOKTER', 'DIAGNOSA', 'PAGI', 'SORE', 'MALAM']),
      mkRow(['', 'K1.1', '04/12/2026', 'Tn. A', 'BPJS', 'dr. X', 'Dx', 'Note', '', '']),
      mkRow(['', 'K1.2', '04/12/2026', 'Tn. B', 'BPJS', 'dr. X', 'Dx', 'Note', '', '']),
      mkRow(['', 'K1.3', '04/12/2026', 'Tn. C', 'BPJS', 'dr. X', 'Dx', 'Note', '', '']),
      mkRow(['', 'K1.4', '04/12/2026', 'Tn. D', 'BPJS', 'dr. X', 'Dx', 'Note', '', '']),
      mkRow(['', 'K2.1', '04/12/2026', 'Tn. E', 'BPJS', 'dr. X', 'Dx', 'Note', '', '']),
    ],
  };
  const fp = live.getTableFingerprint(fakeFirstSheet);
  assert.strictEqual(
    live.parseGvizTable(fakeFirstSheet, new Date(2026, 11, 5), { fallbackFingerprint: fp }),
    null,
    'Tab yang identik dengan fallback sheet pertama harus ditolak'
  );
});

test('9. Update Bed Terakhir dibandingkan dengan Ringkasan Mutasi Shift Terakhir di database & deteksi pergeseran posisi bed', () => {
  const h = loadRenderHarness('2026-12-05T16:30:00+07:00');
  const mk = (bedId, name, mrNo, notes) => ({
    bedId, name, mrNo,
    tglMasuk: '01/12/2026', tglMasukIso: '2026-12-01',
    colName: 'SORE', text: 'Follow up',
    notes: notes || { pagi: 'Follow up pagi', sore: 'Follow up sore', malam: '' }
  });
  // Simulasikan Shift Pagi: pasien 222222 di Bed 4.4, total 2 terisi (1.1 & 4.4)
  h.setNow('2026-12-05T10:00:00+07:00');
  const pagiByBed = {
    '1.1': mk('1.1', 'Tn. Suwarto', '111111', { pagi: 'Follow up pagi', sore: '', malam: '' }),
    '4.4': mk('4.4', 'Ny. Riska Sari', '222222', { pagi: 'Follow up pagi', sore: '', malam: '' }),
  };
  h.live.getState = () => ({
    status: 'ready', tabDateIso: '2026-12-05',
    byBed: pagiByBed, bookingByBed: {}, dischargedByBed: {}, prevDay: null
  });
  h.rel.renderMainTab();

  // Sekarang masuk Shift Sore: Ny. Riska pindah dari Bed 4.4 -> Bed 4.1, plus pasien baru masuk Bed 7.1 (total 3 terisi)
  h.setNow('2026-12-05T16:30:00+07:00');
  const soreByBed = {
    '1.1': mk('1.1', 'Tn. Suwarto', '111111'),
    '4.1': mk('4.1', 'Ny. Riska Sari', '222222'),
    '7.1': {
      bedId: '7.1', name: 'Tn. Baru Sore', mrNo: '333333',
      tglMasuk: '05/12/2026', tglMasukIso: '2026-12-05',
      colName: 'SORE', text: 'PB via IGD',
      notes: { pagi: '', sore: 'PB via IGD jam 15.00', malam: '' }
    },
  };
  h.live.getState = () => ({
    status: 'ready', tabDateIso: '2026-12-05',
    byBed: soreByBed, bookingByBed: {}, dischargedByBed: {}, prevDay: null
  });
  h.rel.renderMainTab();

  const html = h.rootEl.innerHTML;
  assert.ok(html.includes('pembanding: Ringkasan Shift Pagi'), 'Harus membandingkan terhadap Ringkasan Shift Pagi');
  assert.ok(/Bed 4\.4 → Bed 4\.1/.test(html), 'Harus mendeteksi pergeseran posisi Bed 4.4 -> Bed 4.1 dibanding Shift Pagi');
  assert.ok(/\+1 terisi vs Shift Pagi/.test(html), 'Harus menampilkan delta +1 terisi dibanding Shift Pagi');
  assert.ok(html.includes('💾 Tersimpan di DB'), 'Ringkasan Mutasi Shift Terakhir harus bertanda tersimpan di DB');

  const muts = h.rel.getShiftMutations();
  const pagiRec = muts.find(m => m.ID_Shift === '2026-12-05|Pagi');
  const soreRec = muts.find(m => m.ID_Shift === '2026-12-05|Sore');
  assert.ok(pagiRec && pagiRec.Status_Shift === 'Selesai', 'Shift Pagi harus tersimpan di DB dengan Status_Shift=Selesai');
  assert.ok(soreRec && soreRec.Status_Shift === 'Berjalan', 'Update Bed Terakhir Shift Sore harus tersimpan di DB dengan Status_Shift=Berjalan');
  assert.strictEqual(soreRec.Terisi_Akhir, 3, 'Shift Sore mencatat 3 bed terisi');
  assert.deepStrictEqual(soreRec.Baru_Beds, ['7.1'], 'Shift Sore mencatat Bed 7.1 sebagai pasien baru');
});

test('10. Pergeseran shift (Sore -> Malam): Update Bed Terakhir Shift Sore menjadi Ringkasan Mutasi Shift Terakhir & tersimpan di database', () => {
  const sharedStorage = new Map();
  const h = loadRenderHarness('2026-12-05T16:30:00+07:00', sharedStorage);
  const mk = (bedId, name, mrNo, notes, tglIso) => ({
    bedId, name, mrNo,
    tglMasuk: tglIso === '2026-12-05' ? '05/12/2026' : '01/12/2026',
    tglMasukIso: tglIso || '2026-12-01',
    colName: 'SORE', text: 'Catatan',
    notes: notes || { pagi: '', sore: 'Follow up sore', malam: '' }
  });
  const soreByBed = {
    '1.1': mk('1.1', 'Tn. Suwarto', '111111'),
    '7.1': mk('7.1', 'Tn. Baru Sore', '333333', { pagi: '', sore: 'PB jam 15.00', malam: '' }, '2026-12-05'),
  };
  h.live.getState = () => ({
    status: 'ready', tabDateIso: '2026-12-05',
    byBed: soreByBed, bookingByBed: {},
    dischargedByBed: {
      '2.2': { bedId: '2.2', type: 'blpl', colName: 'SORE', notes: { pagi: '', sore: 'BLPL jam 16.00', malam: '' } }
    },
    prevDay: null
  });
  h.rel.renderMainTab();

  // Masuk Shift Malam: reload halaman (instance baru dgn storage sama)
  const hMalam = loadRenderHarness('2026-12-05T21:00:00+07:00', sharedStorage);
  const malamByBed = {
    '1.1': mk('1.1', 'Tn. Suwarto', '111111', { pagi: '', sore: 'Follow up sore', malam: 'Follow up malam' }),
    '7.1': mk('7.1', 'Tn. Baru Sore', '333333', { pagi: '', sore: 'PB jam 15.00', malam: 'Follow up malam' }, '2026-12-05'),
    '5.1': mk('5.1', 'Tn. Baru Malam', '444444', { pagi: '', sore: '', malam: 'PB jam 20.30' }, '2026-12-05'),
  };
  hMalam.live.getState = () => ({
    status: 'ready', tabDateIso: '2026-12-05',
    byBed: malamByBed, bookingByBed: {}, dischargedByBed: {}, prevDay: null
  });
  hMalam.rel.renderMainTab();

  const html = hMalam.rootEl.innerHTML;
  assert.ok(html.includes('Ringkasan Mutasi Shift Terakhir <span class="rel-mut-sub">Shift Sore</span>'), 'Shift Sore harus menjadi Ringkasan Mutasi Shift Terakhir saat masuk Shift Malam');
  assert.ok(html.includes('pembanding: Ringkasan Shift Sore'), 'Update Bed Terakhir Shift Malam harus membandingkan dengan Ringkasan Shift Sore');
  assert.ok(/\+1 terisi vs Shift Sore/.test(html), 'Shift Malam (3 bed) harus menampilkan +1 terisi vs Shift Sore (2 bed)');

  // Pastikan Shift Sore dipromosikan ke Selesai di db.shiftMutations & masuk ke db.census (Sensus_Harian_Otomatis)
  const muts = hMalam.rel.getShiftMutations();
  const soreSaved = muts.find(m => m.ID_Shift === '2026-12-05|Sore');
  const malamSaved = muts.find(m => m.ID_Shift === '2026-12-05|Malam');
  assert.ok(soreSaved && soreSaved.Status_Shift === 'Selesai', 'Shift Sore harus dipromosikan menjadi Selesai di database');
  assert.strictEqual(soreSaved.Baru_Count, 1, 'Shift Sore harus menyimpan Baru_Count=1 (Bed 7.1)');
  assert.strictEqual(soreSaved.Pulang_Count, 1, 'Shift Sore harus menyimpan Pulang_Count=1 (Bed 2.2)');
  assert.ok(malamSaved && malamSaved.Status_Shift === 'Berjalan', 'Shift Malam harus tersimpan sebagai Berjalan');

  const census = hMalam.rel.getCensusRecords();
  const cenSore = census.find(c => c.ID_Sensus === 'SEN-20261205-SORE');
  assert.ok(cenSore, 'Ringkasan Mutasi Shift Terakhir (Shift Sore) harus otomatis tersimpan di Sensus_Harian_Otomatis');
  assert.strictEqual(cenSore.Pasien_Baru, 1);
  assert.strictEqual(cenSore.Pulang_BLPL, 1);
  assert.strictEqual(cenSore.Pasien_Akhir, 2);
});

test('11. unlockLastShift menghapus kunci DB agar Ringkasan Mutasi Shift Terakhir dihitung ulang dan disimpan ulang', () => {
  const h = loadRenderHarness('2026-12-05T16:30:00+07:00');
  h.live.getState = () => ({
    status: 'ready', tabDateIso: '2026-12-05',
    byBed: { '1.1': { bedId: '1.1', name: 'Tn. A', mrNo: '100001', notes: { pagi: 'x', sore: 'y', malam: '' } } },
    bookingByBed: {}, dischargedByBed: {}, prevDay: null
  });
  h.rel.renderMainTab();
  assert.ok(h.rel.getShiftMutations().some(m => m.ID_Shift === '2026-12-05|Pagi' && m.Status_Shift === 'Selesai'));

  // Tambah pasien baru di Shift Pagi lalu klik Hitung ulang
  h.live.getState = () => ({
    status: 'ready', tabDateIso: '2026-12-05',
    byBed: {
      '1.1': { bedId: '1.1', name: 'Tn. A', mrNo: '100001', notes: { pagi: 'x', sore: 'y', malam: '' } },
      '1.2': { bedId: '1.2', name: 'Tn. B', mrNo: '100002', tglMasuk: '05/12/2026', tglMasukIso: '2026-12-05', notes: { pagi: 'PB pagi', sore: '', malam: '' } }
    },
    bookingByBed: {}, dischargedByBed: {}, prevDay: null
  });
  h.rel.unlockLastShift('2026-12-05|Pagi');
  const updatedPagi = h.rel.getShiftMutations().find(m => m.ID_Shift === '2026-12-05|Pagi');
  assert.ok(updatedPagi && updatedPagi.Baru_Count === 1, 'Setelah Hitung ulang, Shift Pagi harus menyimpan Baru_Count=1 ke DB');
});

test('12. Data kondisi pasien di bawah (Peta Bed, episode, SBAR, tugas pending, KPI) selalu mengikuti Update Bed Terakhir dari spreadsheet', () => {
  const noop = () => {};
  const subEl = { innerHTML: '' };
  const rootEl = { innerHTML: '' };
  const fakeEl = () => ({
    innerHTML: '', textContent: '', style: {},
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    addEventListener: noop, querySelector: () => null, querySelectorAll: () => [],
    setAttribute: noop, disabled: false,
  });
  const storage = new Map();
  let nowMs = Date.parse('2026-12-05T16:30:00+07:00');
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [nowMs])); }
    static now() { return nowMs; }
  }
  const sb = {
    console, Date: FakeDate, Math, JSON, RegExp, Array, Object, String, Number, Boolean, Set, Map, Promise,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop, encodeURIComponent, decodeURIComponent,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    document: {
      readyState: 'complete', visibilityState: 'visible',
      getElementById: (id) => (id === 'relasionalTabRoot' ? rootEl : (id === 'relasionalSubContent' ? subEl : null)),
      querySelector: () => null, querySelectorAll: () => [],
      createElement: fakeEl, addEventListener: noop, head: { appendChild: noop }, body: { appendChild: noop },
    },
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
    window: null,
  };
  sb.window = sb;
  vm.createContext(sb);
  const rootDir = path.resolve(__dirname, '..');
  vm.runInContext(fs.readFileSync(path.join(rootDir, 'live_last_col.js'), 'utf8'), sb, { filename: 'live_last_col.js' });
  vm.runInContext(fs.readFileSync(path.join(rootDir, 'relasional_kakap.js'), 'utf8'), sb, { filename: 'relasional_kakap.js' });

  // Shift Pagi awal: Bed 4.4 berisi Ny. Riska, Bed 2.2 berisi Ny. Bariyanti
  nowMs = Date.parse('2026-12-05T10:00:00+07:00');
  let curLive = {
    status: 'ready', tabDateIso: '2026-12-05', dominantColName: 'PAGI',
    byBed: {
      '2.2': { bedId: '2.2', name: 'Ny. Bariyanti', mrNo: '222001', jaminan: 'BPJS 3', dpjp: 'dr. A', diagnosa: 'Anemia', colName: 'PAGI', text: 'Keluhan pucat', notes: { pagi: 'Keluhan pucat', sore: '', malam: '' } },
      '4.4': { bedId: '4.4', name: 'Ny. Riska Sari', mrNo: '444001', jaminan: 'BPJS 3', dpjp: 'dr. B', diagnosa: 'Vomitus', colName: 'PAGI', text: 'Infus RL terpasang', notes: { pagi: 'Infus RL terpasang', sore: '', malam: '' } },
    },
    bookingByBed: {}, dischargedByBed: {}, prevDay: null
  };
  sb.KakapLiveLastCol.getState = () => curLive;
  sb.KakapLiveLastCol.getForBed = (id) => curLive.byBed[id] || null;
  sb.KakapRelasional.renderMainTab();

  // Update spreadsheet di Shift Sore:
  // - Ny. Riska pindah dari Bed 4.4 -> Bed 4.1 dengan kondisi baru (R/ Lab Hb)
  // - Bed 2.2 pasien pulang BLPL (dikeluarkan dari byBed -> masuk dischargedByBed)
  // - Bed 6.1 kedatangan pasien baru Tn. Ahmad (ganti/isi baru)
  nowMs = Date.parse('2026-12-05T16:40:00+07:00');
  curLive = {
    status: 'ready', tabDateIso: '2026-12-05', dominantColName: 'SORE',
    byBed: {
      '4.1': { bedId: '4.1', name: 'Ny. Riska Sari', mrNo: '444001', jaminan: 'BPJS 3', dpjp: 'dr. B', diagnosa: 'Vomitus membaik', colName: 'SORE', text: 'R/ Lab cek Hb ulang', notes: { pagi: '', sore: 'R/ Lab cek Hb ulang', malam: '' } },
      '6.1': { bedId: '6.1', name: 'Tn. Ahmad', mrNo: '610001', tglMasuk: '05/12/2026', tglMasukIso: '2026-12-05', jaminan: 'BPJS 1', dpjp: 'dr. C', diagnosa: 'Obs Febris', colName: 'SORE', text: 'PB IGD demam H-3', notes: { pagi: '', sore: 'PB IGD demam H-3', malam: '' } },
    },
    bookingByBed: {},
    dischargedByBed: {
      '2.2': { bedId: '2.2', type: 'blpl', name: 'Ny. Bariyanti', colName: 'SORE', notes: { pagi: '', sore: 'BLPL jam 16.00', malam: '' } }
    },
    prevDay: null
  };
  sb.KakapRelasional.renderMainTab();

  assert.ok(rootEl.innerHTML.includes('sinkron dgn Peta Bed'), 'Update Bed Terakhir & Peta Bed di bawah harus 100% sinkron');
  assert.ok(subEl.innerHTML.includes('Ny. Riska Sari') && subEl.innerHTML.includes('R/ Lab cek Hb ulang'), 'Kondisi & SBAR terbaru Ny. Riska harus tampil di Peta Bed bawah');
  assert.ok(subEl.innerHTML.includes('Pindah dari Bed 4.4'), 'Kartu Bed 4.1 di bawah harus menampilkan badge Pindah dari Bed 4.4');
  assert.ok(subEl.innerHTML.includes('Tn. Ahmad') && subEl.innerHTML.includes('Pasien Baru'), 'Pasien baru Bed 6.1 harus tampil di Peta Bed bawah');
  assert.ok(subEl.innerHTML.includes('Baru Keluar (Pulang BLPL)'), 'Bed 2.2 di bawah harus berstatus Baru Keluar (Pulang BLPL) dan tidak lagi terisi Ny. Bariyanti');
});

console.log(`\nTotal passed: ${passed}/12`);
process.exit(process.exitCode || 0);
