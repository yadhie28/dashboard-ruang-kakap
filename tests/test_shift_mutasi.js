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

console.log(`\nTotal passed: ${passed}/6`);
process.exit(process.exitCode || 0);
