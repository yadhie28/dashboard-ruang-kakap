/**
 * ============================================================================
 * MODUL PEMBUATAN ROSTER DINAS — RUANG RAWAT INAP KAKAP
 * RSUD dr. Soedarso Provinsi Kalimantan Barat
 * ============================================================================
 * Pola & aturan disarikan dari riwayat 12 bulan (Jan–Sep 2026 EG2 -> Okt–Des 2026 Kakap)
 * dan 4 bulan request WhatsApp nyata (Sep–Des 2026).
 *
 * Fitur utama:
 * - Carry-over shift 2 hari terakhir bulan sebelumnya (default dari jadwal_dinas_data.json Des 2026)
 * - Auto-deteksi akhir pekan & toggle hari libur nasional / Cuti Bersama (CB)
 * - Parser pesan Request WhatsApp otomatis -> Review & Pin (kunci sel)
 * - Profil preferensi per perawat (KaRu +2S, KaTim I +3M, KaTim II Full P, CM, Ramah Pagi, Hindari Pagi, Kurangi M, Hindari Jm M/Sb)
 * - Auto-Generator berbasis constraint solver & repair loop
 * - Audit konflik real-time (M->P, M->S, >=3M berurutan, kuota harian P/S/M, keadilan weekend & malam)
 * - Rumus persis template Excel Kakap: HK, P, S, M, CB, DL, L, LF, Jam Total, KONS, SELISIH, EXT LF (ROUNDUP/8), SISA LF
 * - Ekspor Excel (.xls berformat warna + blok tanda tangan), Salin Ringkasan WA, dan Cetak
 */
(function (window) {
  'use strict';

  const STORAGE_DRAFT_PREFIX = 'kakap_roster_draft_v1_';
  const STORAGE_PREFS_KEY = 'kakap_roster_staff_prefs_v1';
  const STORAGE_MOD_PREFIX = 'kakap_roster_mod_v1_';
  const STORAGE_HOLIDAYS_PREFIX = 'kakap_roster_holidays_v1_';

  // Data MoD bawaan dari file Supervisi Keperawatan yang sudah diunggah pengguna (tersedia otomatis di memori)
  const DEFAULT_MOD_BY_MONTH = {
    '2027-01': {
      fileName: 'MoD_Supervisi_Keperawatan_Januari_2027.xlsx',
      uploadedAt: '2026-12-21T02:02:25.000Z',
      detectedMonthLabel: 'Januari 2027',
      detectedMonthKey: '2027-01',
      isBuiltin: true,
      entries: [
        { staffId: 'rusmulyadi', staffName: 'Ns. Rusmulyadi', rawName: 'Ns. Rusmulyadi,S.Kep.,MARS', room: 'KAKAP', day: 5, shift: 'S', approved: true },
        { staffId: 'rusmulyadi', staffName: 'Ns. Rusmulyadi', rawName: 'Ns. Rusmulyadi,S.Kep.,MARS', room: 'KAKAP', day: 19, shift: 'S', approved: true },
        { staffId: 'tri_herda', staffName: 'Tri Herda Permanasari', rawName: 'Tri Herda, P.S.,Amd.Kep', room: 'KAKAP', day: 8, shift: 'M', approved: true },
        { staffId: 'tri_herda', staffName: 'Tri Herda Permanasari', rawName: 'Tri Herda, P.S.,Amd.Kep', room: 'KAKAP', day: 15, shift: 'M', approved: true },
        { staffId: 'tri_herda', staffName: 'Tri Herda Permanasari', rawName: 'Tri Herda, P.S.,Amd.Kep', room: 'KAKAP', day: 20, shift: 'M', approved: true }
      ]
    }
  };

  const DAY_SHORT_ID = ['MG', 'SN', 'SL', 'RB', 'KM', 'JM', 'SB'];
  const MONTH_NAMES_ID = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  // Shift valid dan warna resmi template Excel Ruang Kakap
  const SHIFT_META = {
    'P': { label: 'Pagi', hours: 8.5, bg: '#ffffff', fg: '#0f172a', border: '#cbd5e1', desc: '07.00–15.30 WIB (8,5 jam)' },
    'S': { label: 'Siang', hours: 8.5, bg: '#ed7d31', fg: '#ffffff', border: '#c2410c', desc: '13.00–21.30 WIB (8,5 jam)' },
    'M': { label: 'Malam', hours: 10.5, bg: '#70ad47', fg: '#ffffff', border: '#3f6212', desc: '21.00–07.30 WIB (10,5 jam)' },
    'L': { label: 'Libur', hours: 0, bg: '#f1f5f9', fg: '#64748b', border: '#cbd5e1', desc: 'Libur (0 jam)' },
    'LF': { label: 'LF', hours: 8.5, bg: '#ffc000', fg: '#78350f', border: '#d97706', desc: 'Libur tapi presensi Finger (8,5 jam)' },
    'CB': { label: 'CB', hours: 8.5, bg: '#dbeafe', fg: '#1e3a8a', border: '#60a5fa', desc: 'Cuti Bersama (8,5 jam)' },
    'CT': { label: 'CT', hours: 8.5, bg: '#e0e7ff', fg: '#3730a3', border: '#818cf8', desc: 'Cuti Tahunan (8,5 jam)' },
    'CS': { label: 'CS', hours: 8.5, bg: '#fef3c7', fg: '#92400e', border: '#fbbf24', desc: 'Cuti Sakit (8,5 jam)' },
    'DL': { label: 'DL', hours: 8.5, bg: '#dcfce7', fg: '#166534', border: '#4ade80', desc: 'Dinas Luar (8,5 jam)' },
    'CM': { label: 'CM', hours: 0, bg: '#fce7f3', fg: '#9d174d', border: '#f472b6', desc: 'Cuti Melahirkan' },
    '': { label: '-', hours: 0, bg: '#ffffff', fg: '#94a3b8', border: '#e2e8f0', desc: 'Kosong' }
  };
  const SHIFT_CYCLE = ['P', 'S', 'M', 'L', 'LF', 'CB', 'CT', 'CS', 'DL', 'CM', ''];

  // Referensi hari libur nasional & cuti bersama resmi (SKB 3 Menteri Nomor 1205, 3, dan 2 Tahun 2026 untuk tahun 2027)
  // Juga diperbarui otomatis dari internet ketika memilih bulan di luar daftar ini.
  const PRESET_HOLIDAYS = {
    '2026-12': {
      24: { type: 'CB', note: 'Cuti Bersama Natal' },
      25: { type: 'L', note: 'Hari Raya Natal' }
    },
    '2027-01': {
      1: { type: 'L', note: 'Tahun Baru 2027 Masehi' },
      5: { type: 'L', note: 'Isra Mikraj Nabi Muhammad SAW 1448 H' }
    },
    '2027-02': {
      5: { type: 'CB', note: 'Cuti Bersama Tahun Baru Imlek 2578 Kongzili' },
      6: { type: 'L', note: 'Tahun Baru Imlek 2578 Kongzili' }
    },
    '2027-03': {
      8: { type: 'L', note: 'Hari Suci Nyepi (Tahun Baru Saka 1949)' },
      9: { type: 'CB', note: 'Cuti Bersama Idulfitri 1448 H' },
      10: { type: 'L', note: 'Idulfitri 1448 H (Hari 1)' },
      11: { type: 'L', note: 'Idulfitri 1448 H (Hari 2)' },
      12: { type: 'CB', note: 'Cuti Bersama Idulfitri 1448 H' },
      15: { type: 'CB', note: 'Cuti Bersama Idulfitri 1448 H' },
      25: { type: 'CB', note: 'Cuti Bersama Wafat Yesus Kristus' },
      26: { type: 'L', note: 'Wafat Yesus Kristus' },
      28: { type: 'L', note: 'Hari Kebangkitan Yesus Kristus (Paskah)' }
    },
    '2027-05': {
      1: { type: 'L', note: 'Hari Buruh Internasional' },
      6: { type: 'L', note: 'Kenaikan Yesus Kristus' },
      17: { type: 'L', note: 'Iduladha 1448 H' },
      20: { type: 'L', note: 'Hari Raya Waisak 2571 BE' }
    },
    '2027-06': {
      1: { type: 'L', note: 'Hari Lahir Pancasila' },
      6: { type: 'L', note: '1 Muharam Tahun Baru Islam 1449 H' }
    },
    '2027-08': {
      15: { type: 'L', note: 'Maulid Nabi Muhammad SAW 1449 H' },
      17: { type: 'L', note: 'Proklamasi Kemerdekaan RI' }
    },
    '2027-12': {
      24: { type: 'CB', note: 'Cuti Bersama Kelahiran Yesus Kristus (Natal)' },
      25: { type: 'L', note: 'Kelahiran Yesus Kristus (Natal)' },
      26: { type: 'L', note: 'Isra Mikraj Nabi Muhammad SAW 1449 H' }
    }
  };

  // Alias nama panggilan dari WhatsApp nyata (Sep–Des 2026)
  const STAFF_ALIASES = {
    rusmulyadi: ['rusmulyadi', 'rus', 'mul', 'pak rus', 'bg mul', 'bang mul', 'karu'],
    tri_herda: ['tri herda', 'herda', 'tri', 'katim 1', 'katim i'],
    warisya_mifta: ['warisya', 'mifta', 'miftah', 'katim 2', 'katim ii'],
    restu_utami: ['restu'],
    dipo_wibisono: ['dipo'],
    khairunnisa: ['khairunnisa', 'nissa', 'nisa'],
    rillis_arumy: ['rillis', 'rilis', 'arumy'],
    a_harkel: ['harkel', 'albertus'],
    bernado: ['bernado', 'bernardo', 'bernard', 'nado'],
    ruqayyah: ['ruqayyah', 'ugay', 'ugy', 'uqay'],
    bella_adhitya: ['bella', 'bela'],
    fatimah: ['fatimah', 'fatima', 'tima'],
    fitri_retno: ['fitri', 'retno'],
    ignasius: ['ignasius', 'ignas', 'ig', 'ahmad rinaldi', 'rinaldi', 'orik'],
    lita_sahara: ['lita'],
    mega_mardhatillah: ['mega', 'megud', 'mardhatillah'],
    monika_oktaviani: ['monika', 'monik'],
    neni_kurnia: ['neni'],
    nur_rahmah: ['nur rahmah', 'tianawati', 'tia'],
    stepanny_reno: ['stepanny', 'stephanie', 'stefani', 'fani', 'pani', 'reno'],
    yuni_hardiyanti: ['yuni'],
    nensi_astarina: ['nensi', 'nensy', 'nancy'],
    // Staf historis (bila suatu saat muncul di teks request lama)
    m_asyifa_reza: ['reza', 'asyifa'],
    maria_olyvia: ['maria', 'olyvia'],
    rina: ['rina'],
    ratna_yuniawati: ['ratna']
  };

  // Data staf terbaru Ruang Kakap (fallback jika fetch jadwal_dinas_data.json gagal)
  const DEFAULT_KAKAP_STAFF = [
    { id: 'rusmulyadi', name: 'Ns. RUSMULYADI, S.Kep.,MARS', shortName: 'Ns. Rusmulyadi', nip: '198212282003121005', gol: 'III/d', role: 'KaRu', group: 'KEPALA RUANGAN' },
    { id: 'tri_herda', name: 'TRI HERDA PERMANASARI, A.Md.Kep', shortName: 'Tri Herda Permanasari', nip: '198502152010012013', gol: 'III/d', role: 'KaTim I', group: 'PERAWAT' },
    { id: 'warisya_mifta', name: 'WARISYA MIFTA AMANDA, S.Kep.,Ns', shortName: 'Warisya Mifta Amanda', nip: '199608282023212013', gol: 'X', role: 'KaTim II', group: 'PERAWAT' },
    { id: 'restu_utami', name: 'RESTU UTAMI, A.Md.Kep', shortName: 'Restu Utami', nip: '199210102014022001', gol: 'III/b', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'dipo_wibisono', name: 'DIPO WIBISONO, S.Kep.,Ns', shortName: 'Dipo Wibisono', nip: '199007022023211003', gol: 'X', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'khairunnisa', name: 'KHAIRUNNISA, S.Kep.,Ns', shortName: 'Khairunnisa', nip: '199503282023212014', gol: 'X', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'rillis_arumy', name: 'RILLIS ARUMY SUSANTO, S.Kep.,Ns', shortName: 'Rillis Arumy Susanto', nip: '199107162023212012', gol: 'X', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'a_harkel', name: 'A. HARKEL, A.Md.Kep', shortName: 'A. Harkel', nip: '199007102024211018', gol: 'VII', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'bernado', name: 'BERNADO, A.Md.Kep', shortName: 'Bernado', nip: '199503122023211003', gol: 'VII', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'ruqayyah', name: 'RUQAYYAH, A.Md.Kep', shortName: 'Ruqayyah', nip: '198610072025212001', gol: 'VII', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'bella_adhitya', name: 'BELLA ADHITYA, S.Tr.Kep.,Ns', shortName: 'Bella Adhitya', nip: 'BLUD', gol: '', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'fatimah', name: 'FATIMAH, S.Kep.,Ns', shortName: 'Fatimah', nip: 'BLUD', gol: '', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'fitri_retno', name: 'FITRI RETNO WIDIHASTUTI, A.Md.Kep.', shortName: 'Fitri Retno Widihastuti', nip: 'BLUD', gol: '', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'ignasius', name: 'IGNASIUS, S.Kep.,Ns', shortName: 'Ignasius', nip: 'BLUD', gol: '', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'lita_sahara', name: 'LITA SAHARA, A.Md.Kep', shortName: 'Lita Sahara', nip: 'BLUD', gol: '', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'mega_mardhatillah', name: 'MEGA MARDHATILLAH, A.Md.Kep', shortName: 'Mega Mardhatillah', nip: 'BLUD', gol: '', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'monika_oktaviani', name: 'MONIKA OKTAVIANI, S.Kep.,Ns', shortName: 'Monika Oktaviani', nip: 'BLUD', gol: '', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'neni_kurnia', name: 'NENI KURNIA, S.Kep.,Ns', shortName: 'Neni Kurnia', nip: 'BLUD', gol: '', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'nur_rahmah', name: 'NUR RAHMAH TIANAWATI, A.Md.Kep', shortName: 'Nur Rahmah Tianawati', nip: 'BLUD', gol: '', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'stepanny_reno', name: 'STEPANNY RENO P., A.Md.Kep', shortName: 'Stepanny Reno P.', nip: 'BLUD', gol: '', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'yuni_hardiyanti', name: 'YUNI HARDIYANTI, S.Kep.,Ns', shortName: 'Yuni Hardiyanti', nip: 'BLUD', gol: '', role: 'Pelaksana', group: 'PERAWAT' },
    { id: 'nensi_astarina', name: 'NENSI ASTARINA, S.Tr.Kep.,Ns', shortName: 'Nensi Astarina', nip: 'BLUD', gol: '', role: 'Pelaksana', group: 'PERAWAT', note: 'CUTI MELAHIRKAN' }
  ];

  // Profil preferensi bawaan (diambil dari pola Desember 2026 Kakap & catatan request Januari 2027)
  const DEFAULT_PREFS = {
    rusmulyadi:      { mode: 'karu',   maxM: 0, avoidP: false, avoidS: false, avoidFriNightSat: false, preferMorning: true,  noSP: true },
    tri_herda:       { mode: 'katim1', maxM: 3, avoidP: false, avoidS: false, avoidFriNightSat: false, preferMorning: true,  noSP: true },
    warisya_mifta:   { mode: 'katim2', maxM: 0, avoidP: false, avoidS: false, avoidFriNightSat: false, preferMorning: true,  noSP: true },
    nensi_astarina:  { mode: 'cm',     maxM: 0, avoidP: false, avoidS: false, avoidFriNightSat: false, preferMorning: false, noSP: false },
    // Pasca cuti melahirkan: Tia (Nur Rahmah) & Yuni sudah boleh dinas normal
    nur_rahmah:      { mode: 'shift',  maxM: 6, avoidP: false, avoidS: false, avoidFriNightSat: false, preferMorning: false, noSP: true },
    yuni_hardiyanti: { mode: 'shift',  maxM: 6, avoidP: false, avoidS: false, avoidFriNightSat: false, preferMorning: false, noSP: true },
    // Kondisi medis hipertiroid: Lita maks 3x malam, TANPA dinas sore, lebih banyak pagi
    lita_sahara:     { mode: 'shift',  maxM: 3, avoidP: false, avoidS: true,  avoidFriNightSat: false, preferMorning: true,  noSP: true },
    stepanny_reno:   { mode: 'shift',  maxM: 6, avoidP: false, avoidS: false, avoidFriNightSat: false, preferMorning: false, noSP: true }
  };

  // Pasangan perawat yang dihindari dinas pada shift & hari yang sama (sesuai request: Mega jangan dinas bareng Pani/Stephanie)
  const AVOID_SAME_SHIFT_PAIRS = [
    ['mega_mardhatillah', 'stepanny_reno']
  ];

  const state = {
    initialized: false,
    refData: null, // isi jadwal_dinas_data.json (Desember 2026)
    monthKey: '2027-01', // default menyusun bulan berikutnya setelah Des 2026
    params: {
      targetPWeekday: 6,
      targetPWeekend: 4,
      targetS: 4,
      targetM: 3,
      lfDivisor: 8,
      useCarryOver: true,
      allowDoubleM: true,
      shuffleSalt: 0
    },
    nonWorkdays: new Set(),
    cbDays: new Set(),
    holidayNotes: {},
    holidaySource: '', // 'SKB 3 Menteri (Bawaan)' | 'Internet (API)' | ''
    holidayLoading: false,
    staff: [],
    prefs: {},
    grid: {},   // staffId -> array[daysInMonth] of shift code
    pins: {},   // staffId -> { [day1Based]: true }
    activePaint: 'CYCLE', // 'CYCLE' or specific shift code for quick painting
    parsedRequests: [],
    modData: null, // { fileName, uploadedAt, detectedMonthLabel, detectedMonthKey, entries: [] }
    showModUploadOverride: false,
    selectedStaffForPref: null,
    subTab: 'matrix' // 'matrix' | 'requests' | 'mod' | 'prefs' | 'audit'
  };

  function escapeHtml(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg, type = 'info') {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, type);
    } else {
      console.log(`[RosterDinas:${type}]`, msg);
    }
  }

  function parseMonthKey(key) {
    const [y, m] = String(key || '2027-01').split('-').map(n => parseInt(n, 10));
    const year = Number.isFinite(y) ? y : 2027;
    const month = Number.isFinite(m) && m >= 1 && m <= 12 ? m : 1;
    const daysInMonth = new Date(year, month, 0).getDate();
    const dayNames = [];
    const weekendDays = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dow = new Date(year, month - 1, d).getDay();
      dayNames.push(DAY_SHORT_ID[dow]);
      if (dow === 0 || dow === 6) weekendDays.push(d);
    }
    return {
      key: `${year}-${String(month).padStart(2, '0')}`,
      year,
      month,
      monthLabel: `${MONTH_NAMES_ID[month - 1]} ${year}`,
      daysInMonth,
      dayNames,
      weekendDays
    };
  }

  function prevMonthKey(key) {
    const { year, month } = parseMonthKey(key);
    if (month === 1) return `${year - 1}-12`;
    return `${year}-${String(month - 1).padStart(2, '0')}`;
  }

  function loadPrefs() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_PREFS_KEY) || '{}');
      state.prefs = {};
      state.staff.forEach(s => {
        const def = DEFAULT_PREFS[s.id] || {
          mode: s.role === 'KaRu' ? 'karu' : (s.role === 'KaTim I' ? 'katim1' : (s.role === 'KaTim II' ? 'katim2' : 'shift')),
          maxM: 6,
          avoidP: false,
          avoidFriNightSat: false,
          preferMorning: false,
          noSP: true
        };
        state.prefs[s.id] = { ...def, ...(saved[s.id] || {}) };
      });
    } catch (_) {
      state.prefs = {};
      state.staff.forEach(s => {
        state.prefs[s.id] = {
          ...(DEFAULT_PREFS[s.id] || { mode: 'shift', maxM: 6, avoidP: false, avoidFriNightSat: false, preferMorning: false, noSP: true })
        };
      });
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(state.prefs));
    } catch (_) { }
  }

  function getPrevMonthInfo() {
    const pk = prevMonthKey(state.monthKey);
    const label = parseMonthKey(pk).monthLabel;
    // 1. Cek apakah ada draft tersimpan bulan sebelumnya
    try {
      const draft = JSON.parse(localStorage.getItem(STORAGE_DRAFT_PREFIX + pk) || 'null');
      if (draft && draft.grid && Object.keys(draft.grid).length > 0) {
        return { monthKey: pk, label, source: 'Draft', grid: draft.grid };
      }
    } catch (_) { }
    // 2. Jika bulan sebelumnya adalah Desember 2026 (referensi jadwal_dinas_data.json)
    if (pk === '2026-12' && state.refData && Array.isArray(state.refData.staff)) {
      const refGrid = {};
      state.refData.staff.forEach(x => {
        if (Array.isArray(x.shifts)) refGrid[x.id] = x.shifts.slice();
      });
      return { monthKey: pk, label, source: 'Resmi', grid: refGrid };
    }
    return { monthKey: pk, label, source: '', grid: null };
  }

  function getPrevMonthTail(staffId, count = 6) {
    if (!state.params.useCarryOver) return Array(count).fill('');
    const prev = getPrevMonthInfo();
    const arr = prev.grid && Array.isArray(prev.grid[staffId]) ? prev.grid[staffId] : null;
    if (!arr || !arr.length) return Array(count).fill('');
    const tail = arr.slice(Math.max(0, arr.length - count)).map(v => v || '');
    while (tail.length < count) tail.unshift('');
    return tail;
  }

  function getCarryOverForStaff(staffId) {
    return getPrevMonthTail(staffId, 2);
  }

  function pairKey(a, b) {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  }

  function buildPairCountsFromGrid(gridObj, shiftsSet = ['M', 'S']) {
    const counts = {};
    if (!gridObj) return counts;
    const ids = Object.keys(gridObj);
    let maxLen = 0;
    ids.forEach(id => {
      if (Array.isArray(gridObj[id]) && gridObj[id].length > maxLen) maxLen = gridObj[id].length;
    });
    for (let d = 0; d < maxLen; d++) {
      shiftsSet.forEach(sh => {
        const group = [];
        ids.forEach(id => {
          if (gridObj[id] && gridObj[id][d] === sh) group.push(id);
        });
        for (let i = 0; i < group.length; i++) {
          for (let j = i + 1; j < group.length; j++) {
            const pk = pairKey(group[i], group[j]);
            const k = `${sh}:${pk}`;
            counts[k] = (counts[k] || 0) + 1;
          }
        }
      });
    }
    return counts;
  }

  function monthKeyToSeed(key) {
    const [y, m] = String(key || '2027-01').split('-').map(n => parseInt(n, 10));
    return ((y || 2027) * 100 + (m || 1)) * 7919;
  }

  function hashShuffle(n) {
    const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  function calcTopRepeatedPairs(curGrid, prevGrid, shift = 'M') {
    const prevCounts = buildPairCountsFromGrid(prevGrid, [shift]);
    const curCounts = buildPairCountsFromGrid(curGrid, [shift]);
    const repeated = [];
    Object.keys(curCounts).forEach(k => {
      const p = prevCounts[k] || 0;
      const c = curCounts[k] || 0;
      if (p > 0 && c > 0) {
        const [, pk] = k.split(':');
        const [a, b] = pk.split('|');
        const sa = state.staff.find(x => x.id === a);
        const sb = state.staff.find(x => x.id === b);
        repeated.push({
          a: sa ? sa.shortName : a,
          b: sb ? sb.shortName : b,
          prev: p,
          cur: c
        });
      }
    });
    return repeated.sort((x, y) => (y.cur * y.prev) - (x.cur * x.prev));
  }

  function initEmptyMonth(monthKey, tryLoadDraft = true) {
    const info = parseMonthKey(monthKey);
    state.monthKey = info.key;
    state.nonWorkdays = new Set(info.weekendDays);
    state.cbDays = new Set();
    state.holidayNotes = {};
    state.holidaySource = '';

    const preset = PRESET_HOLIDAYS[info.key] || {};
    Object.keys(preset).forEach(dStr => {
      const d = parseInt(dStr, 10);
      const item = preset[dStr];
      state.nonWorkdays.add(d);
      if (item.type === 'CB') state.cbDays.add(d);
      state.holidayNotes[d] = item.note;
    });
    if (Object.keys(preset).length > 0 || info.year === 2027) {
      state.holidaySource = 'SKB 3 Menteri Nomor 1205, 3, dan 2 Tahun 2026';
    }

    // Terapkan cache libur online jika ada untuk bulan ini
    applyCachedHolidaysForMonth(info.key);

    state.grid = {};
    state.pins = {};
    state.modData = loadModForMonth(info.key);
    state.showModUploadOverride = false;
    state.staff.forEach(s => {
      state.grid[s.id] = Array(info.daysInMonth).fill('');
      state.pins[s.id] = {};
    });

    if (tryLoadDraft) {
      try {
        const raw = localStorage.getItem(STORAGE_DRAFT_PREFIX + info.key);
        if (raw) {
          const draft = JSON.parse(raw);
          if (draft && draft.grid) {
            state.staff.forEach(s => {
              if (Array.isArray(draft.grid[s.id]) && draft.grid[s.id].length === info.daysInMonth) {
                state.grid[s.id] = draft.grid[s.id].slice();
              }
              if (draft.pins && draft.pins[s.id]) {
                state.pins[s.id] = { ...draft.pins[s.id] };
              }
            });
            if (Array.isArray(draft.nonWorkdays)) state.nonWorkdays = new Set(draft.nonWorkdays);
            if (Array.isArray(draft.cbDays)) state.cbDays = new Set(draft.cbDays);
            if (draft.holidayNotes) state.holidayNotes = { ...draft.holidayNotes };
            // Pastikan hari libur resmi preset (mis. 5 Jan 2027 Isra Mikraj) selalu masuk ke draft lama
            Object.keys(preset).forEach(dStr => {
              const d = parseInt(dStr, 10);
              const item = preset[dStr];
              state.nonWorkdays.add(d);
              if (item.type === 'CB') state.cbDays.add(d);
              if (!state.holidayNotes[d]) state.holidayNotes[d] = item.note;
            });
            if (draft.params) state.params = { ...state.params, ...draft.params };
            return true;
          }
        }
      } catch (_) { }
    }

    // Khusus bila user memilih 2026-12 tanpa draft, muat langsung referensi Des 2026
    if (info.key === '2026-12' && state.refData && Array.isArray(state.refData.staff)) {
      loadDecemberReference(false);
      return true;
    }

    return false;
  }

  function saveDraft(silent = true) {
    try {
      const payload = {
        monthKey: state.monthKey,
        params: state.params,
        nonWorkdays: Array.from(state.nonWorkdays),
        cbDays: Array.from(state.cbDays),
        holidayNotes: state.holidayNotes,
        grid: state.grid,
        pins: state.pins,
        savedAt: new Date().toISOString()
      };
      localStorage.setItem(STORAGE_DRAFT_PREFIX + state.monthKey, JSON.stringify(payload));
      if (!silent) toast(`Draft roster ${parseMonthKey(state.monthKey).monthLabel} tersimpan.`, 'success');
    } catch (_) {
      if (!silent) toast('Gagal menyimpan draft ke browser.', 'error');
    }
  }

  // ============================================================================
  // PENCARIAN OTOMATIS HARI LIBUR NASIONAL & CUTI BERSAMA DARI INTERNET
  // ============================================================================
  function applyCachedHolidaysForMonth(monthKey) {
    try {
      const raw = localStorage.getItem(STORAGE_HOLIDAYS_PREFIX + monthKey);
      if (!raw) return false;
      const cached = JSON.parse(raw);
      if (!cached || !Array.isArray(cached.items)) return false;
      cached.items.forEach(item => {
        const d = parseInt(item.day, 10);
        if (!Number.isFinite(d) || d < 1 || d > 31) return;
        state.nonWorkdays.add(d);
        if (item.type === 'CB') state.cbDays.add(d);
        if (item.note) state.holidayNotes[d] = item.note;
      });
      if (cached.source && !state.holidaySource) state.holidaySource = cached.source;
      return true;
    } catch (_) {
      return false;
    }
  }

  async function syncHolidaysFromInternet(monthKey, force = false) {
    const info = parseMonthKey(monthKey || state.monthKey);
    const cacheKey = STORAGE_HOLIDAYS_PREFIX + info.key;
    if (!force) {
      // Sudah ter-cover penuh oleh data resmi SKB 3 Menteri 2027 atau cache online sebelumnya
      if (localStorage.getItem(cacheKey)) return;
      if (info.year === 2027 && PRESET_HOLIDAYS[info.key]) return;
    }

    state.holidayLoading = true;
    render();
    let foundItems = [];
    let sourceLabel = '';

    try {
      // Sumber 1: api-harilibur Indonesia (membedakan libur nasional & cuti bersama)
      const r1 = await fetch(`https://api-harilibur.vercel.app/api?month=${info.month}&year=${info.year}`, { cache: 'no-store' });
      if (r1.ok) {
        const data = await r1.json();
        if (Array.isArray(data)) {
          foundItems = data
            .filter(h => h && h.holiday_date && (h.is_national_holiday !== false))
            .map(h => {
              const parts = String(h.holiday_date).split('-');
              const d = parseInt(parts[2], 10);
              const name = String(h.holiday_name || 'Libur Nasional').trim();
              const isCB = /cuti\s*bersama/i.test(name);
              return { day: d, type: isCB ? 'CB' : 'L', note: name };
            })
            .filter(h => Number.isFinite(h.day) && h.day >= 1 && h.day <= info.daysInMonth);
          sourceLabel = 'Online (api-harilibur Indonesia)';
        }
      }
    } catch (_) { }

    if (!foundItems.length) {
      try {
        // Sumber 2: Nager.Date Public Holidays API (Indonesia)
        const r2 = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${info.year}/ID`, { cache: 'no-store' });
        if (r2.ok) {
          const data = await r2.json();
          if (Array.isArray(data)) {
            const prefix = `${info.year}-${String(info.month).padStart(2, '0')}-`;
            foundItems = data
              .filter(h => h && typeof h.date === 'string' && h.date.startsWith(prefix))
              .map(h => {
                const d = parseInt(h.date.slice(8, 10), 10);
                const name = String(h.localName || h.name || 'Libur Nasional').trim();
                const isCB = /cuti\s*bersama/i.test(name);
                return { day: d, type: isCB ? 'CB' : 'L', note: name };
              })
              .filter(h => Number.isFinite(h.day) && h.day >= 1 && h.day <= info.daysInMonth);
            sourceLabel = 'Online (Nager.Date ID)';
          }
        }
      } catch (_) { }
    }

    state.holidayLoading = false;

    if (foundItems.length > 0 && state.monthKey === info.key) {
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ items: foundItems, source: sourceLabel, fetchedAt: new Date().toISOString() }));
      } catch (_) { }
      foundItems.forEach(item => {
        state.nonWorkdays.add(item.day);
        if (item.type === 'CB') state.cbDays.add(item.day);
        state.holidayNotes[item.day] = item.note;
      });
      state.holidaySource = sourceLabel;
      saveDraft(true);
      render();
      toast(`Kalender ${info.monthLabel} diperbarui dari internet (${foundItems.length} tanggal merah/CB).`, 'success');
    } else if (force) {
      render();
      const presetCount = Object.keys(PRESET_HOLIDAYS[info.key] || {}).length;
      if (presetCount > 0) {
        toast(`Menggunakan data resmi ${state.holidaySource || 'SKB 3 Menteri'} (${presetCount} hari libur/CB).`, 'info');
      } else {
        toast(`Tidak ditemukan hari libur nasional tambahan untuk ${info.monthLabel} (atau sedang offline).`, 'info');
      }
    } else {
      render();
    }
  }

  function loadDecemberReference(reRender = true) {
    if (!state.refData || !Array.isArray(state.refData.staff)) {
      toast('Data referensi Desember 2026 belum tersedia.', 'warning');
      return;
    }
    state.monthKey = '2026-12';
    state.nonWorkdays = new Set(state.refData.nonWorkdays || [5, 6, 12, 13, 19, 20, 24, 25, 26, 27]);
    state.cbDays = new Set([24]);
    state.holidayNotes = { ...(state.refData.holidayNotes || { 24: 'Cuti Bersama Natal', 25: 'Hari Raya Natal' }) };
    state.grid = {};
    state.pins = {};
    state.staff.forEach(s => {
      const ref = state.refData.staff.find(x => x.id === s.id);
      if (ref && Array.isArray(ref.shifts)) {
        state.grid[s.id] = ref.shifts.map(v => v || (s.id === 'nensi_astarina' ? 'CM' : ''));
      } else {
        state.grid[s.id] = Array(31).fill('');
      }
      state.pins[s.id] = {};
    });
    if (reRender) {
      render();
      toast('Jadwal resmi Desember 2026 Ruang Kakap dimuat sebagai referensi.', 'info');
    }
  }

  // ============================================================================
  // HITUNG STATISTIK & RUMUS EXCEL RUANG KAKAP (ROUNDUP(SELISIH / 8, 0))
  // ============================================================================
  function getWorkdayStats() {
    const info = parseMonthKey(state.monthKey);
    // Di template Kakap Des 2026: totalHari - (jumlah non-kerja bukan CB) = Hari Kerja Efektif (termasuk CB = 8,5 jam)
    let offNonCbCount = 0;
    for (let d = 1; d <= info.daysInMonth; d++) {
      if (state.nonWorkdays.has(d) && !state.cbDays.has(d)) offNonCbCount++;
    }
    const targetHK = Math.max(0, info.daysInMonth - offNonCbCount);
    const konsHours = targetHK * 8.5;
    return {
      ...info,
      targetHK,
      offNonCbCount,
      cbCount: state.cbDays.size,
      konsHours
    };
  }

  function calcStaffMetrics(staffId, konsHours) {
    const info = parseMonthKey(state.monthKey);
    const row = state.grid[staffId] || [];
    const counts = { P: 0, S: 0, M: 0, CB: 0, DL: 0, L: 0, LF: 0, CT: 0, CS: 0, CM: 0 };
    let weekendWork = 0;
    for (let i = 0; i < info.daysInMonth; i++) {
      const sh = row[i] || '';
      if (counts[sh] !== undefined) counts[sh]++;
      const d = i + 1;
      const dow = new Date(info.year, info.month - 1, d).getDay();
      if ((dow === 0 || dow === 6) && (sh === 'P' || sh === 'S' || sh === 'M')) {
        weekendWork++;
      }
    }
    const workDays = counts.P + counts.S + counts.M + counts.CB + counts.DL + counts.LF + counts.CT + counts.CS;
    const totalHours =
      (counts.P + counts.S + counts.CB + counts.DL + counts.LF + counts.CT + counts.CS) * 8.5 +
      counts.M * 10.5;
    const selisih = Number((totalHours - konsHours).toFixed(1));
    const divisor = Number(state.params.lfDivisor) || 8;
    const extLfRaw = selisih / divisor;
    const extLf = selisih > 0 ? Math.ceil(extLfRaw - 1e-9) : (selisih < 0 ? Math.floor(extLfRaw + 1e-9) : 0);
    const sisaLf = extLf - counts.LF;

    return {
      counts,
      workDays,
      totalHours: Number(totalHours.toFixed(1)),
      selisih,
      extLfRaw: Number(extLfRaw.toFixed(1)),
      extLf,
      sisaLf,
      weekendWork
    };
  }

  function calcDailyCoverage() {
    const info = parseMonthKey(state.monthKey);
    const days = [];
    for (let i = 0; i < info.daysInMonth; i++) {
      let P = 0, S = 0, M = 0;
      state.staff.forEach(s => {
        const sh = (state.grid[s.id] || [])[i] || '';
        if (sh === 'P') P++;
        else if (sh === 'S') S++;
        else if (sh === 'M') M++;
      });
      const d = i + 1;
      const isNonWork = state.nonWorkdays.has(d);
      const isCB = state.cbDays.has(d);
      const reqP = isNonWork ? state.params.targetPWeekend : state.params.targetPWeekday;
      const reqS = state.params.targetS;
      const reqM = state.params.targetM;
      days.push({ day: d, dayName: info.dayNames[i], isNonWork, isCB, P, S, M, reqP, reqS, reqM });
    }
    return days;
  }

  const WORKDAY_CODES = ['P', 'S', 'M', 'CB', 'DL', 'LF', 'CT', 'CS'];

  function countRowWorkDays(row) {
    if (!Array.isArray(row)) return 0;
    let n = 0;
    for (let i = 0; i < row.length; i++) {
      if (WORKDAY_CODES.includes(row[i])) n++;
    }
    return n;
  }

  function getKaruMaxWorkDays(gridObj, fallbackHK) {
    const karu = state.staff.find(s => (state.prefs[s.id]?.mode) === 'karu' || s.role === 'KaRu');
    if (karu && gridObj && Array.isArray(gridObj[karu.id])) {
      const hk = countRowWorkDays(gridObj[karu.id]);
      if (hk > 0) return Math.min(hk, fallbackHK);
    }
    return fallbackHK;
  }

  function runAudit() {
    const ws = getWorkdayStats();
    const coverage = calcDailyCoverage();
    const maxWorkDays = getKaruMaxWorkDays(state.grid, ws.targetHK);
    const issues = [];

    // 1. Cek pelanggaran transisi shift & batas maksimal hari kerja per staf (sesuai HK KaRu)
    state.staff.forEach(s => {
      const pref = state.prefs[s.id] || {};
      if (pref.mode === 'cm') return;
      const row = state.grid[s.id] || [];
      const rowHK = countRowWorkDays(row);
      if (rowHK > maxWorkDays) {
        issues.push({ level: 'error', staff: s.shortName, day: 0, msg: `Total hari kerja melebihi batas KaRu (${rowHK} / ${maxWorkDays} HK).` });
      }
      const carry = getCarryOverForStaff(s.id);
      let consecM = (carry[1] === 'M') ? ((carry[0] === 'M') ? 2 : 1) : 0;
      let consecS = (carry[1] === 'S') ? ((carry[0] === 'S') ? 2 : 1) : 0;
      let consecWork = 0;
      if (['P', 'S', 'M'].includes(carry[1])) {
        consecWork = ['P', 'S', 'M'].includes(carry[0]) ? 2 : 1;
      }

      for (let i = 0; i < ws.daysInMonth; i++) {
        const cur = row[i] || '';
        const prev = i === 0 ? carry[1] : (row[i - 1] || '');
        const d = i + 1;

        if (prev === 'M' && (cur === 'P' || cur === 'S')) {
          issues.push({ level: 'error', staff: s.shortName, day: d, msg: `Setelah Malam (${i === 0 ? 'akhir bln lalu' : 'tgl ' + i}) langsung ${cur} pada tgl ${d}.` });
        }
        if (cur === 'M') {
          consecM++;
          if (consecM >= 3) {
            issues.push({ level: 'error', staff: s.shortName, day: d, msg: `${consecM}× Malam berturut-turut s.d. tgl ${d}.` });
          }
        } else {
          consecM = 0;
        }
        if (cur === 'S') {
          consecS++;
          if (consecS >= 4) {
            issues.push({ level: 'warn', staff: s.shortName, day: d, msg: `${consecS}× Siang berturut-turut s.d. tgl ${d}.` });
          }
        } else {
          consecS = 0;
        }
        if (['P', 'S', 'M'].includes(cur)) {
          consecWork++;
          if (consecWork >= 7) {
            issues.push({ level: 'warn', staff: s.shortName, day: d, msg: `${consecWork} hari kerja berturut-turut tanpa libur s.d. tgl ${d}.` });
          }
        } else {
          consecWork = 0;
        }
        if (pref.noSP && prev === 'S' && cur === 'P') {
          issues.push({ level: 'warn', staff: s.shortName, day: d, msg: `Transisi S → P pada tgl ${d} (sebaiknya dihindari).` });
        }
      }
    });

    // 2. Cek kecukupan kuota harian
    coverage.forEach(c => {
      if (c.M < c.reqM) issues.push({ level: 'error', staff: 'Kuota Harian', day: c.day, msg: `Tgl ${c.day}: Malam kurang (${c.M}/${c.reqM}).` });
      if (c.S < c.reqS) issues.push({ level: 'error', staff: 'Kuota Harian', day: c.day, msg: `Tgl ${c.day}: Siang kurang (${c.S}/${c.reqS}).` });
      if (c.P < c.reqP) issues.push({ level: 'warn', staff: 'Kuota Harian', day: c.day, msg: `Tgl ${c.day}: Pagi kurang (${c.P}/${c.reqP}).` });
    });

    return issues;
  }

  // ============================================================================
  // GENERATOR ROSTER OTOMATIS (POLA KAKAP DES 2026)
  // ============================================================================
  function generateRoster() {
    const ws = getWorkdayStats();
    const D = ws.daysInMonth;
    const targetPWeekday = Math.max(1, parseInt(state.params.targetPWeekday, 10) || 6);
    const targetPWeekend = Math.max(1, parseInt(state.params.targetPWeekend, 10) || 4);
    const targetS = Math.max(1, parseInt(state.params.targetS, 10) || 4);
    const targetM = Math.max(1, parseInt(state.params.targetM, 10) || 3);

    // 1. Reset hanya sel yang tidak di-pin
    const grid = {};
    state.staff.forEach(s => {
      const oldRow = state.grid[s.id] || [];
      const pins = state.pins[s.id] || {};
      grid[s.id] = Array(D).fill('').map((_, idx) => pins[idx + 1] ? (oldRow[idx] || '') : '');
    });

    // Helper pengecekan hari libur & CB
    const isOffDay = (d) => state.nonWorkdays.has(d) && !state.cbDays.has(d);
    const isCBDay = (d) => state.cbDays.has(d);

    // 2. Isi Cuti Melahirkan (CM)
    state.staff.forEach(s => {
      const pref = state.prefs[s.id] || {};
      if (pref.mode === 'cm') {
        for (let i = 0; i < D; i++) {
          if (!state.pins[s.id]?.[i + 1]) grid[s.id][i] = 'CM';
        }
      }
    });

    // 3. Isi KaRu (P hari kerja, L weekend/libur, CB, disisipi 2x S pada Senin/Rabu minggu 2 & 4)
    const karuList = state.staff.filter(s => (state.prefs[s.id]?.mode) === 'karu');
    karuList.forEach(s => {
      let sAdded = 0;
      for (let i = 0; i < D; i++) {
        const d = i + 1;
        if (state.pins[s.id]?.[d]) {
          if (grid[s.id][i] === 'S') sAdded++;
          continue;
        }
        if (isCBDay(d)) grid[s.id][i] = 'CB';
        else if (isOffDay(d)) grid[s.id][i] = 'L';
        else grid[s.id][i] = 'P';
      }
      // Sisipkan 2x S pada hari Senin/Rabu sekitar pertengahan & minggu ke-4 (pola Des 2026: tgl 14 & 23)
      const candidates = [];
      for (let i = 0; i < D; i++) {
        const d = i + 1;
        if (state.pins[s.id]?.[d] || grid[s.id][i] !== 'P') continue;
        const dow = new Date(ws.year, ws.month - 1, d).getDay();
        if (dow === 1 || dow === 3) candidates.push(i);
      }
      if (sAdded < 2 && candidates.length >= 2) {
        const pick1 = candidates[Math.floor(candidates.length * 0.45)];
        const pick2 = candidates[Math.floor(candidates.length * 0.78)];
        if (pick1 !== undefined && sAdded < 2) { grid[s.id][pick1] = 'S'; sAdded++; }
        if (pick2 !== undefined && pick2 !== pick1 && sAdded < 2) { grid[s.id][pick2] = 'S'; sAdded++; }
      }
    });

    // 4. Isi KaTim I (P hari kerja, 3x M disebar awal/tengah/akhir, besoknya L/LF)
    const katim1List = state.staff.filter(s => (state.prefs[s.id]?.mode) === 'katim1');
    katim1List.forEach(s => {
      const katimCarry = getPrevMonthTail(s.id, 2);
      for (let i = 0; i < D; i++) {
        const d = i + 1;
        if (state.pins[s.id]?.[d]) continue;
        // Hormati istirahat pasca-M (termasuk dari carry-over bulan lalu atau pin MoD)
        const prevSh = i === 0 ? katimCarry[1] : grid[s.id][i - 1];
        if (prevSh === 'M') {
          if (isCBDay(d)) grid[s.id][i] = 'CB';
          else grid[s.id][i] = 'L';
          continue;
        }
        if (isCBDay(d)) grid[s.id][i] = 'CB';
        else if (isOffDay(d)) grid[s.id][i] = 'L';
        else grid[s.id][i] = 'P';
      }
      const mTargets = [Math.max(1, Math.round(D * 0.08)), Math.round(D * 0.42), Math.round(D * 0.74)];
      let mCount = grid[s.id].filter(x => x === 'M').length;
      const maxM = Math.max(0, state.prefs[s.id]?.maxM ?? 3);
      mTargets.forEach(tDay => {
        if (mCount >= maxM) return;
        for (let offset = 0; offset <= 3; offset++) {
          const d = Math.min(D - 1, Math.max(1, tDay + offset));
          const i = d - 1;
          if (state.pins[s.id]?.[d] || state.pins[s.id]?.[d + 1]) continue;
          if (grid[s.id][i] === 'P' && grid[s.id][i + 1] !== 'M') {
            grid[s.id][i] = 'M';
            // Setelah M wajib L atau LF (jika besok hari kerja dan belum dipakai LF)
            if (isCBDay(d + 1)) grid[s.id][i + 1] = 'CB';
            else if (isOffDay(d + 1)) grid[s.id][i + 1] = 'L';
            else grid[s.id][i + 1] = (mCount === 0 ? 'LF' : 'L');
            mCount++;
            break;
          }
        }
      });
      // Pastikan selisih jam KaTim I terkompensasi LF bila ada
      const mNow = grid[s.id].filter(x => x === 'M').length;
      const lfNow = grid[s.id].filter(x => x === 'LF').length;
      if (mNow >= 3 && lfNow === 0) {
        const idxM = grid[s.id].findIndex((v, i) => v === 'M' && i + 1 < D && !state.pins[s.id]?.[i + 2] && grid[s.id][i + 1] === 'L');
        if (idxM >= 0) grid[s.id][idxM + 1] = 'LF';
      }
    });

    // 5. Isi KaTim II (Full P Senin–Jumat, L weekend/libur, CB)
    const katim2List = state.staff.filter(s => (state.prefs[s.id]?.mode) === 'katim2');
    katim2List.forEach(s => {
      for (let i = 0; i < D; i++) {
        const d = i + 1;
        if (state.pins[s.id]?.[d]) continue;
        if (isCBDay(d)) grid[s.id][i] = 'CB';
        else if (isOffDay(d)) grid[s.id][i] = 'L';
        else grid[s.id][i] = 'P';
      }
    });

    // 6. Kumpulkan perawat pelaksana shift aktif & batas maksimal hari kerja sesuai KaRu
    const maxWorkDays = getKaruMaxWorkDays(grid, ws.targetHK);
    const shiftStaff = state.staff.filter(s => (state.prefs[s.id]?.mode || 'shift') === 'shift');
    const prevMonthInfo = getPrevMonthInfo();
    const prevPairCounts = buildPairCountsFromGrid(prevMonthInfo.grid, ['M', 'S', 'P']);
    const curPairCounts = {};
    const shuffleSeedBase = monthKeyToSeed(state.monthKey) + (parseInt(state.params.shuffleSalt, 10) || 0) * 104729;

    const recordPairsForDayShift = (dayIdx, sh, pickedId) => {
      state.staff.forEach(other => {
        if (other.id === pickedId) return;
        if (grid[other.id][dayIdx] === sh) {
          const k = `${sh}:${pairKey(pickedId, other.id)}`;
          curPairCounts[k] = (curPairCounts[k] || 0) + 1;
        }
      });
    };

    // Hitung kuota per orang (L + CB + LF + kerja)
    const targetCB = ws.cbCount;
    const targetL = ws.offNonCbCount;
    const tracker = {};
    shiftStaff.forEach(s => {
      const pref = state.prefs[s.id] || {};
      const row = grid[s.id];
      const carry = getPrevMonthTail(s.id, 6);
      tracker[s.id] = {
        P: row.filter(x => x === 'P').length,
        S: row.filter(x => x === 'S').length,
        M: row.filter(x => x === 'M').length,
        L: row.filter(x => x === 'L').length,
        LF: row.filter(x => x === 'LF').length,
        CB: row.filter(x => x === 'CB').length,
        weekendWork: 0,
        maxM: Number.isFinite(pref.maxM) ? pref.maxM : 6,
        preferMorning: Boolean(pref.preferMorning),
        avoidP: Boolean(pref.avoidP),
        avoidS: Boolean(pref.avoidS),
        avoidFriNightSat: Boolean(pref.avoidFriNightSat),
        noSP: pref.noSP !== false,
        carry
      };
    });

    // Helper baca shift sebelumnya termasuk carry-over hingga 6 hari terakhir bulan lalu
    const getPrev = (sid, dayIdx, back = 1) => {
      const target = dayIdx - back;
      if (target >= 0) return grid[sid][target] || '';
      const carry = tracker[sid].carry; // panjang 6: index 5 = hari terakhir bulan lalu
      const ci = carry.length + target;
      if (ci >= 0 && ci < carry.length) return carry[ci] || '';
      return '';
    };

    const getCountDaily = (dayIdx, sh) => {
      let n = 0;
      state.staff.forEach(s => { if (grid[s.id][dayIdx] === sh) n++; });
      return n;
    };

    const getConsec = (sid, dayIdx, setOfShifts) => {
      let c = 0;
      for (let k = 1; k <= 10; k++) {
        const p = getPrev(sid, dayIdx, k);
        if (setOfShifts.includes(p)) c++;
        else break;
      }
      return c;
    };

    const seededRand = (seed) => {
      const x = Math.sin(seed) * 10000;
      return x - Math.floor(x);
    };

    // Hitung hari kerja berurutan & cek izin shift
    const canAssign = (s, dayIdx, sh) => {
      const sid = s.id;
      const d = dayIdx + 1;
      if (grid[sid][dayIdx] !== '') return false;
      const prev1 = getPrev(sid, dayIdx, 1);
      const prev2 = getPrev(sid, dayIdx, 2);
      const next1 = dayIdx + 1 < D ? grid[sid][dayIdx + 1] : '';
      const dow = new Date(ws.year, ws.month - 1, d).getDay();
      const t = tracker[sid];

      // Hard cap: tidak boleh melebihi jumlah hari kerja Kepala Ruang (mis. 19 hari di Jan 2027)
      if (['P', 'S', 'M'].includes(sh) && countRowWorkDays(grid[sid]) >= maxWorkDays) return false;

      // Cek larangan pasangan dinas yang sama (mis. Mega vs Pani/Stephanie)
      for (const [pa, pb] of AVOID_SAME_SHIFT_PAIRS) {
        const otherId = sid === pa ? pb : (sid === pb ? pa : '');
        if (otherId && grid[otherId] && grid[otherId][dayIdx] === sh) return false;
      }

      // Hard rules
      if (sh === 'M') {
        if (t.M >= t.maxM) return false;
        const consecM = getConsec(sid, dayIdx, ['M']);
        if (state.params.allowDoubleM) {
          if (consecM >= 2) return false;
        } else {
          if (consecM >= 1) return false;
        }
        // Jangan taruh M jika besok sudah ter-pin P atau S
        if (next1 === 'P' || next1 === 'S') return false;
        if (t.avoidFriNightSat && (dow === 5 || dow === 6)) return false;
      }
      if (sh === 'S') {
        if (t.avoidS) return false; // Tanpa dinas sore (mis. Lita Sahara)
        if (prev1 === 'M') return false; // wajib istirahat setelah M
        if (getConsec(sid, dayIdx, ['S']) >= 3) return false;
        if (t.avoidFriNightSat && dow === 6) return false;
      }
      if (sh === 'P') {
        if (prev1 === 'M') return false; // wajib istirahat setelah M
        if (t.avoidFriNightSat && dow === 6) return false;
      }
      // Jangan kerja 7 hari berturut-turut kecuali terpaksa di pass relaksasi
      if (['P', 'S', 'M'].includes(sh) && getConsec(sid, dayIdx, ['P', 'S', 'M']) >= 6) return false;
      // Hindari melampaui target M terlalu jauh
      if (sh === 'M' && prev2 === 'M' && prev1 === 'L') return false; // hindari M-L-M terlalu rapat
      return true;
    };

    const scoreCandidate = (s, dayIdx, sh) => {
      const sid = s.id;
      const d = dayIdx + 1;
      const t = tracker[sid];
      const prev1 = getPrev(sid, dayIdx, 1);
      const prev2 = getPrev(sid, dayIdx, 2);
      const dow = new Date(ws.year, ws.month - 1, d).getDay();
      const isWeekend = (dow === 0 || dow === 6);
      const consecWork = getConsec(sid, dayIdx, ['P', 'S', 'M']);

      // Seed acak berbeda tiap bulan + shuffleSalt agar rotasi pasangan selalu segar
      const noiseKey = shuffleSeedBase + (dayIdx + 1) * 97 + sid.split('').reduce((a, c) => a + c.charCodeAt(0) * 13, 0) + sh.charCodeAt(0) * 31;
      let score = 100 + hashShuffle(noiseKey) * 14;

      // Pemerataan beban hari kerja agar semua staf seimbang di bawah/sama dengan batas HK KaRu
      score -= countRowWorkDays(grid[sid]) * 8;

      // Penalti pasangan dinas berulang (dibanding bulan lalu & bulan berjalan)
      const prevW = sh === 'M' ? 14 : (sh === 'S' ? 9 : 3);
      const curW = sh === 'M' ? 16 : (sh === 'S' ? 10 : 3);
      state.staff.forEach(other => {
        if (other.id === sid) return;
        if (grid[other.id][dayIdx] === sh) {
          const k = `${sh}:${pairKey(sid, other.id)}`;
          score -= (prevPairCounts[k] || 0) * prevW;
          score -= (curPairCounts[k] || 0) * curW;
        }
      });

      if (sh === 'M') {
        // Keadilan beban malam (yang M paling sedikit diprioritaskan)
        score -= t.M * 28;
        if (prev1 === 'S') score += 35; // Pola ideal S -> M
        else if (prev1 === 'M' && state.params.allowDoubleM && prev2 !== 'M') score += 12; // Pola Kakap S-S-M-M-L
        else if (prev1 === 'L' || prev1 === 'LF') score -= 8;
        if (t.preferMorning) score -= 22;
        if (isWeekend) score -= t.weekendWork * 10;
      } else if (sh === 'S') {
        score -= t.S * 16;
        if (prev1 === 'P') score += 18; // P -> S
        else if (prev1 === 'S' && prev2 !== 'S') score += 14; // Pola Kakap S-S-M
        else if (prev1 === 'L' || prev1 === 'LF') score += 8;
        if (t.preferMorning) score -= 12;
        if (isWeekend) score -= t.weekendWork * 10;
        if (consecWork >= 5) score -= 35;
      } else if (sh === 'P') {
        score -= t.P * 14;
        if (t.preferMorning) score += 38;
        if (t.avoidP) score -= 50;
        if (prev1 === 'S') score -= (t.noSP ? 45 : 15); // Hindari S -> P
        if (prev1 === 'P') score += 12;
        if (prev1 === 'L' || prev1 === 'LF') score += 10;
        if (isWeekend) score -= t.weekendWork * 12;
        if (consecWork >= 5) score -= 30;
      }
      // Bonus bila besoknya sudah ter-pin L/CB (tutup rangkaian kerja sebelum libur)
      const next1 = dayIdx + 1 < D ? grid[sid][dayIdx + 1] : '';
      if (sh === 'M' && (next1 === 'L' || next1 === 'LF' || next1 === 'CB')) score += 28;
      if (sh === 'P' && next1 === 'S') score += 10;

      return score;
    };

    // 7. Pass 1: Alokasi M, lalu S, lalu P per hari (prioritas M -> S -> P agar hard constraint istirahat pasca-M rapi)
    for (let i = 0; i < D; i++) {
      const d = i + 1;
      const isNonWork = state.nonWorkdays.has(d);
      const reqP = isNonWork ? targetPWeekend : targetPWeekday;

      // Isi M sampai targetM
      let needM = targetM - getCountDaily(i, 'M');
      while (needM > 0) {
        const cands = shiftStaff
          .filter(s => canAssign(s, i, 'M'))
          .sort((a, b) => scoreCandidate(b, i, 'M') - scoreCandidate(a, i, 'M'));
        if (!cands.length) break;
        const pick = cands[0];
        grid[pick.id][i] = 'M';
        tracker[pick.id].M++;
        recordPairsForDayShift(i, 'M', pick.id);
        const dow = new Date(ws.year, ws.month - 1, d).getDay();
        if (dow === 0 || dow === 6) tracker[pick.id].weekendWork++;
        needM--;
      }

      // Isi S sampai targetS
      let needS = targetS - getCountDaily(i, 'S');
      while (needS > 0) {
        const cands = shiftStaff
          .filter(s => canAssign(s, i, 'S'))
          .sort((a, b) => scoreCandidate(b, i, 'S') - scoreCandidate(a, i, 'S'));
        if (!cands.length) break;
        const pick = cands[0];
        grid[pick.id][i] = 'S';
        tracker[pick.id].S++;
        recordPairsForDayShift(i, 'S', pick.id);
        const dow = new Date(ws.year, ws.month - 1, d).getDay();
        if (dow === 0 || dow === 6) tracker[pick.id].weekendWork++;
        needS--;
      }

      // Isi P sampai reqP
      let needP = reqP - getCountDaily(i, 'P');
      while (needP > 0) {
        const cands = shiftStaff
          .filter(s => canAssign(s, i, 'P'))
          .sort((a, b) => scoreCandidate(b, i, 'P') - scoreCandidate(a, i, 'P'));
        if (!cands.length) break;
        const pick = cands[0];
        grid[pick.id][i] = 'P';
        tracker[pick.id].P++;
        recordPairsForDayShift(i, 'P', pick.id);
        const dow = new Date(ws.year, ws.month - 1, d).getDay();
        if (dow === 0 || dow === 6) tracker[pick.id].weekendWork++;
        needP--;
      }

      // Segera isi L wajib tepat setelah M apabila hari berikutnya tidak berlanjut double-M
      // (dilakukan saat loop berikutnya berjalan karena sel tetap kosong & canAssign menolak P/S setelah M)
    }

    // 8. Pass 2: Repair kuota harian yang masih kurang (longgarkan batas consecWork 6->7 tapi tetap dilarang M->P/S)
    for (let i = 0; i < D; i++) {
      const d = i + 1;
      const isNonWork = state.nonWorkdays.has(d);
      const needs = [
        ['M', targetM],
        ['S', targetS],
        ['P', isNonWork ? targetPWeekend : targetPWeekday]
      ];
      needs.forEach(([sh, target]) => {
        let missing = target - getCountDaily(i, sh);
        while (missing > 0) {
          const eligible = shiftStaff.filter(s => {
            if (grid[s.id][i] !== '') return false;
            if (countRowWorkDays(grid[s.id]) >= maxWorkDays) return false;
            const prev1 = getPrev(s.id, i, 1);
            if ((sh === 'P' || sh === 'S') && prev1 === 'M') return false;
            if (sh === 'S' && tracker[s.id].avoidS) return false;
            if (sh === 'M' && getConsec(s.id, i, ['M']) >= 2) return false;
            if (sh === 'M' && i + 1 < D && (grid[s.id][i + 1] === 'P' || grid[s.id][i + 1] === 'S')) return false;
            for (const [pa, pb] of AVOID_SAME_SHIFT_PAIRS) {
              const otherId = s.id === pa ? pb : (s.id === pb ? pa : '');
              if (otherId && grid[otherId] && grid[otherId][i] === sh) return false;
            }
            return true;
          });
          // Prioritaskan perawat yang belum melewati batas Maks M pribadi (mis. Lita Sahara = 3)
          const withinCap = sh === 'M' ? eligible.filter(s => tracker[s.id].M < tracker[s.id].maxM) : eligible;
          const pool = withinCap.length ? withinCap : eligible;
          const cands = pool.sort((a, b) => scoreCandidate(b, i, sh) - scoreCandidate(a, i, sh));
          if (!cands.length) break;
          const pick = cands[0];
          grid[pick.id][i] = sh;
          tracker[pick.id][sh]++;
          recordPairsForDayShift(i, sh, pick.id);
          missing--;
        }
      });
    }

    // 9. Pass 3: Isi seluruh sel kosong pelaksana dengan CB (sesuai hak), L (sesuai hari non-kerja), dan LF (ROUNDUP(selisih/8,0))
    shiftStaff.forEach(s => {
      const sid = s.id;
      const row = grid[sid];
      const empties = [];
      for (let i = 0; i < D; i++) {
        if (row[i] === '') empties.push(i);
      }

      // Hitung kebutuhan CB
      let needCB = Math.max(0, targetCB - row.filter(x => x === 'CB').length);
      // Prioritaskan taruh CB pada tanggal CB resmi jika masih kosong
      empties.slice().forEach(i => {
        if (needCB > 0 && state.cbDays.has(i + 1)) {
          row[i] = 'CB';
          needCB--;
        }
      });
      // Bila masih ada sisa hak CB, taruh di sel kosong pasca-M atau berdekatan dengan L
      if (needCB > 0) {
        for (let idx = 0; idx < empties.length && needCB > 0; idx++) {
          const i = empties[idx];
          if (row[i] === '') {
            row[i] = 'CB';
            needCB--;
          }
        }
      }

      // Isi semua sisa kosong dengan L terlebih dahulu
      for (let i = 0; i < D; i++) {
        if (row[i] === '') row[i] = 'L';
      }

      // Pastikan total HK tidak melebihi batas hari kerja KaRu (jika berlebih akibat pin, ubah sel P/S/LF tak ter-pin menjadi L)
      let curHK = countRowWorkDays(row);
      if (curHK > maxWorkDays) {
        const trimOrder = ['P', 'LF', 'S', 'M'];
        for (const code of trimOrder) {
          if (curHK <= maxWorkDays) break;
          const idxList = [];
          for (let i = 0; i < D; i++) {
            if (row[i] === code && !state.pins[sid]?.[i + 1]) idxList.push(i);
          }
          // Prioritaskan potong pada hari dengan cakupan shift tertinggi
          idxList.sort((a, b) => getCountDaily(b, code) - getCountDaily(a, code));
          for (const idx of idxList) {
            if (curHK <= maxWorkDays) break;
            row[idx] = 'L';
            curHK--;
          }
        }
      }

      // Hitung selisih jam kerja & konversi ke LF (hanya selama HK masih <= batas KaRu)
      const curM = row.filter(x => x === 'M').length;
      const curP = row.filter(x => x === 'P').length;
      const curS = row.filter(x => x === 'S').length;
      const curCB = row.filter(x => x === 'CB').length;
      const curDL = row.filter(x => x === 'DL').length;
      const curCT = row.filter(x => x === 'CT').length;
      const curCS = row.filter(x => x === 'CS').length;
      const curLF = row.filter(x => x === 'LF').length;
      const curHours = (curP + curS + curCB + curDL + curCT + curCS + curLF) * 8.5 + curM * 10.5;
      const diffHours = curHours - ws.konsHours;
      const divisor = Number(state.params.lfDivisor) || 8;
      const targetLF = diffHours > 0 ? Math.ceil((diffHours / divisor) - 1e-9) : 0;
      let needLF = Math.max(0, targetLF - curLF);

      if (needLF > 0 && countRowWorkDays(row) < maxWorkDays) {
        // Utamakan ubah L yang TIDAK di-pin menjadi LF, dengan prioritas: hari kerja tepat setelah M atau L yang jauh dari weekend
        const lCandidates = [];
        for (let i = 0; i < D; i++) {
          if (row[i] === 'L' && !state.pins[sid]?.[i + 1]) {
            const prev = getPrev(sid, i, 1);
            const isWknd = state.nonWorkdays.has(i + 1);
            const prio = (prev === 'M' ? 3 : 0) + (!isWknd ? 2 : 0) + (i % 3 === 0 ? 0.5 : 0);
            lCandidates.push({ i, prio });
          }
        }
        lCandidates.sort((a, b) => b.prio - a.prio);
        for (let k = 0; k < lCandidates.length && needLF > 0 && countRowWorkDays(row) < maxWorkDays; k++) {
          row[lCandidates[k].i] = 'LF';
          needLF--;
        }
      }

      // Jika jumlah L jauh lebih sedikit dari targetL (karena hari kerja berlebih), konversi P berlebih (hari > reqP) menjadi L
      let curLCount = row.filter(x => x === 'L').length;
      if (curLCount < targetL) {
        for (let i = 0; i < D && curLCount < targetL; i++) {
          if (row[i] === 'P' && !state.pins[sid]?.[i + 1]) {
            const reqP = state.nonWorkdays.has(i + 1) ? targetPWeekend : targetPWeekday;
            if (getCountDaily(i, 'P') > reqP) {
              row[i] = 'L';
              curLCount++;
            }
          }
        }
      }
    });

    state.grid = grid;
    saveDraft(true);
    const issues = runAudit();
    const errCount = issues.filter(x => x.level === 'error').length;
    render();
    if (errCount === 0) {
      toast(`Roster ${ws.monthLabel} selesai dibuat tanpa konflik kritis.`, 'success');
    } else {
      toast(`Roster ${ws.monthLabel} dibuat (${errCount} peringatan kritis perlu dicek di tab Audit).`, 'warning');
    }
  }

  // ============================================================================
  // PARSER REQUEST WHATSAPP (FORMAT NYATA SEP–DES 2026)
  // ============================================================================
  function findStaffByText(text) {
    const lower = String(text || '').toLowerCase();
    let best = null;
    let bestLen = 0;
    Object.keys(STAFF_ALIASES).forEach(staffId => {
      if (!state.staff.some(s => s.id === staffId)) return;
      STAFF_ALIASES[staffId].forEach(alias => {
        const re = new RegExp(`(^|[^a-z])${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`, 'i');
        if (re.test(lower) && alias.length > bestLen) {
          best = state.staff.find(s => s.id === staffId);
          bestLen = alias.length;
        }
      });
    });
    return best;
  }

  function findAllStaffInText(text) {
    const lower = String(text || '').toLowerCase();
    const found = new Map();
    Object.keys(STAFF_ALIASES).forEach(staffId => {
      const staffObj = state.staff.find(s => s.id === staffId);
      if (!staffObj) return;
      for (const alias of STAFF_ALIASES[staffId]) {
        const re = new RegExp(`(^|[^a-z])${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`, 'i');
        if (re.test(lower)) {
          found.set(staffId, staffObj);
          break;
        }
      }
    });
    return Array.from(found.values());
  }

  function detectShiftCode(tokenText) {
    const t = String(tokenText || '').toLowerCase();
    // 1. Cek kata lengkap terlebih dahulu agar huruf tunggal terpotong (mis. "pak" -> "p") tidak salah terbaca
    if (/\b(cuti\s*melahirkan)\b/.test(t)) return 'CM';
    if (/\b(cuti\s*sakit)\b/.test(t)) return 'CS';
    if (/\b(cuti\s*tahunan)\b/.test(t)) return 'CT';
    if (/\b(cuti\s*bersama)\b/.test(t)) return 'CB';
    if (/\b(dinas\s*luar)\b/.test(t)) return 'DL';
    if (/\b(lepas\s*malam|lepas\s*mlm|lepas\s*jaga|lepas)\b/.test(t)) return 'LF';
    if (/\b(libur|off)\b/.test(t)) return 'L';
    if (/\b(malam|mlm|dns\s*mlm|dinas\s*mlm)\b/.test(t)) return 'M';
    if (/\b(siang|sore)\b/.test(t)) return 'S';
    if (/\b(pagi|pg)\b/.test(t)) return 'P';
    // 2. Baru cek kode singkat 1–2 huruf
    if (/\bcm\b/.test(t)) return 'CM';
    if (/\bcs\b/.test(t)) return 'CS';
    if (/\bct\b/.test(t)) return 'CT';
    if (/\bcb\b/.test(t)) return 'CB';
    if (/\bdl\b/.test(t)) return 'DL';
    if (/\blf\b/.test(t)) return 'LF';
    if (/\bl\b/.test(t)) return 'L';
    if (/\bm\b/.test(t)) return 'M';
    if (/\bs\b/.test(t)) return 'S';
    if (/\bp\b/.test(t)) return 'P';
    return null;
  }

  function parseWhatsAppRequests(rawText) {
    const ws = getWorkdayStats();
    const lines = String(rawText || '').split(/\r?\n/);
    const results = [];
    let currentStaffList = [];

    lines.forEach(rawLine => {
      const line = rawLine.trim();
      if (!line) return;

      // Abaikan header bulan seperti "Request Desember 2026:"
      if (/^request\s+(jan|feb|mar|apr|mei|jun|jul|agu|ags|sep|okt|nov|des)/i.test(line)) {
        currentStaffList = [];
        return;
      }

      // Abaikan baris batasan kuota bulanan (mis. "Lita maksimal 3 dinas malam, tanpa dinas sore karena sakit")
      // agar angka kuota tidak terbaca sebagai tanggal
      if (/\b(?:maks(?:imal)?|max|minimal|min|paling\s+banyak|sebanyak|kurangi)\s+\d{1,2}\s*(?:x|kali|dinas|shift|malam|mlm|siang|sore|pagi)\b/i.test(line) ||
          /\b\d{1,2}\s*(?:x|kali)\s*(?:dinas|shift|malam|mlm|siang|sore|pagi)\b/i.test(line)) {
        return;
      }

      // Deteksi awal blok nama bernomor "1. Bernado" atau nama di awal baris
      const numMatch = line.match(/^\d+\.\s*(.+)$/);
      let body = line;
      if (numMatch) {
        const matchedMulti = findAllStaffInText(numMatch[1].split(/[:]|(?:\b(?:tgl|tanggal|libur|off|malam|mlm|siang|sore|pagi|lepas|cb|ct|cs|dl|cuti|dinas)\b|\d)/i)[0]);
        if (matchedMulti.length > 0) {
          currentStaffList = matchedMulti;
        }
      } else {
        const waPrefix = line.match(/^\[[^\]]+\]\s*([^:]+):(.*)$/);
        if (waPrefix) {
          const matchedMulti = findAllStaffInText(waPrefix[1]);
          if (matchedMulti.length > 0) currentStaffList = matchedMulti;
          const waBody = waPrefix[2] || '';
          if (currentStaffList.length && waBody) {
            currentStaffList.forEach(st => parseDateSegments(waBody, st, ws, results));
          }
          return;
        }
        // Deteksi satu atau beberapa nama staf di awal baris (mis. "Bernardo, Bella, & Stephanie libur tgl 1-3")
        const idxBoundary = line.search(/(\b(?:tgl|tanggal|libur|off|malam|mlm|siang|sore|pagi|lepas|cb|ct|cs|dl|cuti|dinas|minta|izin|ijin|req|request)\b|:|\d)/i);
        const leadText = (idxBoundary > 0 ? line.slice(0, idxBoundary) : line).trim();
        const matchedMulti = leadText ? findAllStaffInText(leadText) : [];
        if (matchedMulti.length > 0) {
          currentStaffList = matchedMulti;
          if (idxBoundary > 0) {
            body = line.slice(idxBoundary).replace(/^[,;:\s-]+/, '').trim();
          } else {
            return; // baris hanya berisi nama staf
          }
        }
      }

      if (currentStaffList.length) {
        currentStaffList.forEach(st => parseDateSegments(body, st, ws, results));
      }
    });

    // Deduplikasi (staffId + day) — ambil kemunculan terakhir
    const map = new Map();
    results.forEach(r => {
      map.set(`${r.staffId}_${r.day}`, r);
    });
    return Array.from(map.values()).sort((a, b) => a.staffName.localeCompare(b.staffName, 'id') || a.day - b.day);
  }

  function parseDateSegments(line, staff, ws, out) {
    const clean = line
      .replace(/\[[^\]]+\]/g, ' ')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/^\d+\.\s*/, '')
      .replace(/\b(?:tgl|tanggal)\.?\s*/gi, '');

    // Normalisasi: pecah daftar tanggal bertitik seperti "1.2.3" menjadi "1,2,3"
    const normalized = clean
      .replace(/\b\d{1,2}[:.]\d{2}\b/g, ' ')
      .replace(/\b20\d{2}\b/g, ' ')
      .replace(/(\d{1,2})\.(\d{1,2})\.(\d{1,2})/g, '$1,$2,$3')
      .replace(/(\d{1,2})\.(\d{1,2})\b/g, '$1,$2')
      .trim();

    // Peta nama bulan untuk melewati tanggal yang jelas milik bulan LAIN (mis. "sama februari tgl 1 libur" saat menyusun Januari)
    const MONTH_REGEX_MAP = [
      { idx: 1, re: /\bjan(?:uari)?\b/i }, { idx: 2, re: /\bfeb(?:ruari)?\b/i },
      { idx: 3, re: /\bmar(?:et)?\b/i }, { idx: 4, re: /\bapr(?:il)?\b/i },
      { idx: 5, re: /\bmei\b/i }, { idx: 6, re: /\bjun(?:i)?\b/i },
      { idx: 7, re: /\bjul(?:i)?\b/i }, { idx: 8, re: /\b(?:agu(?:stus)?|ags)\b/i },
      { idx: 9, re: /\bsep(?:tember)?\b/i }, { idx: 10, re: /\bokt(?:ober)?\b/i },
      { idx: 11, re: /\bnov(?:ember)?\b/i }, { idx: 12, re: /\bdes(?:ember)?\b/i }
    ];
    const activeMonth = ws.month;
    const isOtherMonthClause = (seg) => {
      // Hanya lewati jika klausa menyebut bulan lain secara eksplisit (tanpa menyebut bulan aktif)
      const mentionsActive = MONTH_REGEX_MAP.some(mm => mm.idx === activeMonth && mm.re.test(seg));
      if (mentionsActive) return false;
      return MONTH_REGEX_MAP.some(mm => mm.idx !== activeMonth && mm.re.test(seg));
    };

    // Pecah klausa pada kata "sama <bulan lain>" / ", <bulan lain>" agar hanya tanggal milik bulan aktif yang diproses
    const splitClauses = normalized.split(/(?:,\s*|\s+)(?=(?:sama\s+)?(?:jan(?:uari)?|feb(?:ruari)?|mar(?:et)?|apr(?:il)?|mei|jun(?:i)?|jul(?:i)?|agu(?:stus)?|ags|sep(?:tember)?|okt(?:ober)?|nov(?:ember)?|des(?:ember)?)\s+\d{1,2})/i);
    const activeClauses = splitClauses.filter(c => !isOtherMonthClause(c));
    if (!activeClauses.length) return;
    const stripped = activeClauses.join(' ').trim();

    // 1. Cek pola shift di depan tanggal: "libur 24-31" / "libur tgl 1-3" / "req L tanggal 11" / "malam 23" / "pagi 6,9"
    const prefixShiftMatch = stripped.match(/(?:^|[,;]\s*|[-•*]\s*|\b(?:req|request|minta|izin|ijin)\s+)(libur|off|malam|mlm|siang|sore|pagi|lepas(?:\s*malam|\s*jaga)?|cuti\s*tahunan|cuti\s*sakit|cuti\s*bersama|dinas\s*luar|lf|cb|ct|cs|dl|cm|l|p|s|m)\s+(\d{1,2}(?:(?:\s*[-–—]\s*|\s+s\.?\/?d\.?\s+|\s+sampai\s+|\s*,\s*|\s*&\s*|\s+dan\s+)\d{1,2})*)/i);
    if (prefixShiftMatch) {
      const sh = detectShiftCode(prefixShiftMatch[1]);
      if (sh) {
        const days = expandDayExpr(prefixShiftMatch[2], ws.daysInMonth);
        if (days.length) {
          days.forEach(d => out.push({ staffId: staff.id, staffName: staff.shortName, day: d, shift: sh, raw: line, approved: true }));
          return;
        }
      }
    }

    // 2. Pola tanggal diikuti kata shift (jendela 36 karakter agar kata seperti "bella minta libur ye pak" tidak terpotong)
    const rangeRegex = /(\d{1,2}(?:(?:\s*[-–—]\s*|\s+s\.?\/?d\.?\s+|\s+sampai\s+|\s*,\s*|\s*&\s*|\s+dan\s+)\d{1,2})*)\s*(?:des(?:ember)?|jan(?:uari)?|feb(?:ruari)?|mar(?:et)?|apr(?:il)?|mei|jun(?:i)?|jul(?:i)?|agu(?:stus)?|ags|sep(?:tember)?|okt(?:ober)?|nov(?:ember)?)?\s*([a-zA-Z\s]{1,36})?/gi;
    let matchedAny = false;
    let m;

    while ((m = rangeRegex.exec(stripped)) !== null) {
      const dateExpr = m[1].trim();
      const tail = (m[2] || '').trim();
      const sh = detectShiftCode(tail);
      if (!sh) continue;
      const days = expandDayExpr(dateExpr, ws.daysInMonth);
      if (!days.length) continue;
      matchedAny = true;
      days.forEach(d => {
        out.push({ staffId: staff.id, staffName: staff.shortName, day: d, shift: sh, raw: line, approved: true });
      });
    }

    // 3. Fallback: baris "24, 25, 26, 27 L" sudah tertangkap regex di atas; jika masih tidak ada kata shift tapi ada rentang "1-3" asumsikan Libur (L) bila konteks mendukung
    if (!matchedAny) {
      const onlyDate = stripped.match(/(\d{1,2}(?:\s*[-–—]\s*|\s+s\.?\/?d\.?\s+|\s+sampai\s+)\d{1,2})/i);
      if (onlyDate) {
        const inferred = detectShiftCode(stripped) || (/libur|acara|imunisasi|tunangan|lamaran|pulang|pulkam|natal|keluarga/i.test(stripped) ? 'L' : null);
        if (inferred) {
          expandDayExpr(onlyDate[1], ws.daysInMonth).forEach(d => {
            out.push({ staffId: staff.id, staffName: staff.shortName, day: d, shift: inferred, raw: line, approved: true });
          });
        }
      }
    }
  }

  function expandDayExpr(expr, maxDay) {
    const out = new Set();
    const parts = String(expr || '').split(/\s*(?:,|&|dan)\s*/i);
    parts.forEach(part => {
      const rm = part.trim().match(/^(\d{1,2})\s*(?:[-–—]|s\.?\/?d\.?|sampai)\s*(\d{1,2})$/i);
      if (rm) {
        const a = parseInt(rm[1], 10);
        const b = parseInt(rm[2], 10);
        if (a >= 1 && b >= a && b <= maxDay && (b - a) <= 20) {
          for (let d = a; d <= b; d++) out.add(d);
        }
      } else {
        const n = parseInt(part.trim(), 10);
        if (Number.isFinite(n) && n >= 1 && n <= maxDay) out.add(n);
      }
    });
    return Array.from(out).sort((a, b) => a - b);
  }

  function applyParsedRequests() {
    let applied = 0;
    state.parsedRequests.forEach(r => {
      if (!r.approved) return;
      if (!state.grid[r.staffId]) return;
      if (r.day < 1 || r.day > parseMonthKey(state.monthKey).daysInMonth) return;
      state.grid[r.staffId][r.day - 1] = r.shift;
      if (!state.pins[r.staffId]) state.pins[r.staffId] = {};
      state.pins[r.staffId][r.day] = true;
      applied++;
    });
    saveDraft(true);
    state.subTab = 'matrix';
    render();
    toast(`${applied} request dikunci (Pin 🔒) pada roster ${parseMonthKey(state.monthKey).monthLabel}. Klik "Generate Otomatis" untuk mengisi sisanya.`, 'success');
  }

  // ============================================================================
  // IMPOR & PARSER FILE MoD (SUPERVISI KEPERAWATAN RSUD DR. SOEDARSO)
  // ============================================================================
  function loadModForMonth(monthKey) {
    try {
      const raw = localStorage.getItem(STORAGE_MOD_PREFIX + monthKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.__cleared) return null;
        if (parsed && Array.isArray(parsed.entries)) return parsed;
      }
    } catch (_) { }
    if (DEFAULT_MOD_BY_MONTH[monthKey]) {
      return JSON.parse(JSON.stringify(DEFAULT_MOD_BY_MONTH[monthKey]));
    }
    return null;
  }

  function getSavedModMonths() {
    const map = {};
    Object.keys(DEFAULT_MOD_BY_MONTH).forEach(k => {
      const m = loadModForMonth(k);
      if (m) map[k] = m;
    });
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(STORAGE_MOD_PREFIX)) continue;
        const mk = key.slice(STORAGE_MOD_PREFIX.length);
        const m = loadModForMonth(mk);
        if (m) map[mk] = m;
        else delete map[mk];
      }
    } catch (_) { }
    return Object.keys(map).sort().map(k => ({ monthKey: k, label: parseMonthKey(k).monthLabel, data: map[k] }));
  }

  function saveModData(targetMonthKey) {
    const mk = targetMonthKey || state.monthKey;
    try {
      if (state.modData) {
        localStorage.setItem(STORAGE_MOD_PREFIX + mk, JSON.stringify(state.modData));
      } else {
        localStorage.setItem(STORAGE_MOD_PREFIX + mk, JSON.stringify({ __cleared: true }));
      }
    } catch (_) { }
  }

  function detectMonthFromText(text) {
    const m = String(text || '').match(/BULAN\s*:?\s*(JANUARI|FEBRUARI|MARET|APRIL|MEI|JUNI|JULI|AGUSTUS|SEPTEMBER|OKTOBER|NOVEMBER|DESEMBER)\s+(\d{4})/i);
    if (!m) return { label: '', key: '' };
    const idx = MONTH_NAMES_ID.findIndex(x => x.toUpperCase() === m[1].toUpperCase());
    if (idx < 0) return { label: `${m[1]} ${m[2]}`, key: '' };
    return {
      label: `${MONTH_NAMES_ID[idx]} ${m[2]}`,
      key: `${m[2]}-${String(idx + 1).padStart(2, '0')}`
    };
  }

  function matchKakapStaffByModName(rawName) {
    const s = findStaffByText(rawName);
    if (s) return s;
    const norm = String(rawName || '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!norm) return null;
    for (const st of state.staff) {
      const sn = String(st.shortName || st.name || '').toLowerCase().replace(/\b(ns|s\.?kep|ners|a\.?md\.?kep|s\.?tr\.?kep|mars)\b/g, ' ').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
      const parts = sn.split(' ').filter(p => p.length >= 4);
      if (parts.length && parts.every(p => norm.includes(p))) return st;
    }
    return null;
  }

  function parseModRowsMatrix(rows, fileName) {
    let detectedMonthLabel = '';
    let detectedMonthKey = '';
    let headerRowIdx = -1;
    let dayCols = {}; // dayNum -> colIdx (0-based)
    let roomCol = 1;
    let nameCol = 2;

    // 1. Cari judul bulan & baris header tanggal (1..31)
    for (let r = 0; r < Math.min(12, rows.length); r++) {
      const row = rows[r] || [];
      const joined = row.map(v => String(v ?? '')).join(' ');
      if (!detectedMonthLabel) {
        const dm = detectMonthFromText(joined);
        if (dm.label) {
          detectedMonthLabel = dm.label;
          detectedMonthKey = dm.key;
        }
      }
      const foundDays = {};
      row.forEach((cellVal, ci) => {
        const num = parseInt(String(cellVal ?? '').trim(), 10);
        if (Number.isFinite(num) && num >= 1 && num <= 31 && String(cellVal ?? '').trim() === String(num)) {
          foundDays[num] = ci;
        }
        const up = String(cellVal ?? '').toUpperCase().replace(/\s+/g, ' ');
        if (up.includes('RUANGAN')) roomCol = ci;
        if (up === 'NAMA') nameCol = ci;
      });
      if (Object.keys(foundDays).length >= 20 && headerRowIdx < 0) {
        headerRowIdx = r;
        dayCols = foundDays;
      }
    }

    if (headerRowIdx < 0) {
      throw new Error('Header tanggal (1–31) tidak ditemukan dalam file MoD. Pastikan format sesuai file Supervisi Keperawatan.');
    }

    // 2. Telusuri baris staf & ekstrak seluruh shift untuk Ruang Kakap / nama perawat Kakap
    const entries = [];
    let currentRoom = '';
    for (let r = headerRowIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const cellRoom = String(row[roomCol] ?? '').trim();
      const cellName = String(row[nameCol] ?? '').trim();
      if (cellRoom) currentRoom = cellRoom.toUpperCase();
      if (!cellName) continue;
      if (/^(NO|MENGETAHUI|KEPALA|KOORDINATOR|YUSPINA|NELY|NIP)/i.test(cellName)) continue;

      const isKakapRoom = currentRoom.includes('KAKAP');
      const matchedStaff = matchKakapStaffByModName(cellName);
      if (!isKakapRoom && !matchedStaff) continue;

      Object.keys(dayCols).forEach(dStr => {
        const d = parseInt(dStr, 10);
        const ci = dayCols[dStr];
        const rawShift = String(row[ci] ?? '').trim().toUpperCase();
        if (!rawShift) return;
        if (['P', 'S', 'M', 'L', 'LF', 'DL', 'CB', 'CT', 'CS'].includes(rawShift)) {
          entries.push({
            staffId: matchedStaff ? matchedStaff.id : '',
            staffName: matchedStaff ? matchedStaff.shortName : cellName,
            rawName: cellName,
            room: currentRoom || 'KAKAP',
            day: d,
            shift: rawShift,
            approved: Boolean(matchedStaff)
          });
        }
      });
    }

    entries.sort((a, b) => a.staffName.localeCompare(b.staffName, 'id') || a.day - b.day);
    return {
      fileName: fileName || 'MoD_Supervisi.xlsx',
      uploadedAt: new Date().toISOString(),
      detectedMonthLabel,
      detectedMonthKey,
      entries
    };
  }

  function loadSheetJs() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
      script.async = true;
      script.onload = () => window.XLSX ? resolve(window.XLSX) : reject(new Error('SheetJS gagal dimuat'));
      script.onerror = () => reject(new Error('Tidak dapat memuat pembaca file .xls (cek koneksi internet).'));
      document.head.appendChild(script);
    });
  }

  async function handleModFileUpload(file) {
    if (!file) return;
    try {
      let rows = [];
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
        const text = await file.text();
        const delim = ext === 'tsv' || text.includes('\t') ? '\t' : ',';
        rows = text.split(/\r?\n/).map(line => line.split(delim).map(v => v.replace(/^"|"$/g, '').trim()));
      } else if (ext === 'xls') {
        // File .xls (Excel 97–2003 biner maupun HTML-table .xls) dibaca via SheetJS
        const XLSX = await loadSheetJs();
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const firstSheetName = wb.SheetNames[0];
        if (!firstSheetName) throw new Error('Sheet Excel kosong.');
        const sheet = wb.Sheets[firstSheetName];
        rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      } else {
        const buf = await file.arrayBuffer();
        try {
          const ExcelJS = await loadExcelJs();
          const wb = new ExcelJS.Workbook();
          await wb.xlsx.load(buf);
          const sheet = wb.worksheets[0];
          if (!sheet) throw new Error('Sheet Excel kosong.');
          const maxRows = Math.min(sheet.rowCount || 100, 300);
          const maxCols = Math.min(sheet.columnCount || 40, 60);
          for (let r = 1; r <= maxRows; r++) {
            const rowObj = sheet.getRow(r);
            const arr = [];
            for (let c = 1; c <= maxCols; c++) {
              const cell = rowObj.getCell(c);
              let val = cell.value;
              if (val && typeof val === 'object') {
                if (val.richText) val = val.richText.map(t => t.text).join('');
                else if (val.result !== undefined) val = val.result;
                else if (val.text !== undefined) val = val.text;
                else val = '';
              }
              arr.push(val === null || val === undefined ? '' : val);
            }
            rows.push(arr);
          }
        } catch (_) {
          // Fallback SheetJS jika file ber-ekstensi .xlsx ternyata format lama/HTML
          const XLSX = await loadSheetJs();
          const wb = XLSX.read(buf, { type: 'array' });
          const firstSheetName = wb.SheetNames[0];
          if (!firstSheetName) throw new Error('Sheet Excel kosong.');
          rows = XLSX.utils.sheet_to_json(wb.Sheets[firstSheetName], { header: 1, defval: '' });
        }
      }

      const parsed = parseModRowsMatrix(rows, file.name);
      const saveKey = parsed.detectedMonthKey || state.monthKey;
      state.modData = parsed;
      state.showModUploadOverride = false;
      saveModData(saveKey);
      state.subTab = 'mod';
      render();
      if (parsed.entries.length > 0) {
        const extra = (parsed.detectedMonthKey && parsed.detectedMonthKey !== state.monthKey)
          ? ` (tersimpan otomatis untuk ${parsed.detectedMonthLabel})`
          : ' (tersimpan di memori browser)';
        toast(`File MoD "${file.name}" terbaca: ${parsed.entries.length} jadwal Ruang Kakap${extra}.`, 'success');
      } else {
        toast(`File MoD terbaca, namun tidak ditemukan baris Ruang Kakap.`, 'warning');
      }
    } catch (err) {
      console.error('[RosterDinas:MoD]', err);
      toast(`Gagal membaca file MoD: ${err.message || err}`, 'error');
    }
  }

  function applyModEntries() {
    if (!state.modData || !Array.isArray(state.modData.entries)) return;
    const maxDay = parseMonthKey(state.monthKey).daysInMonth;
    let applied = 0;
    state.modData.entries.forEach(item => {
      if (!item.approved || !item.staffId) return;
      if (!state.grid[item.staffId] || item.day < 1 || item.day > maxDay) return;
      state.grid[item.staffId][item.day - 1] = item.shift;
      if (!state.pins[item.staffId]) state.pins[item.staffId] = {};
      state.pins[item.staffId][item.day] = true;
      applied++;
    });
    saveModData();
    saveDraft(true);
    state.subTab = 'matrix';
    render();
    toast(`${applied} jadwal MoD dikunci (Pin 🔒) di roster ${parseMonthKey(state.monthKey).monthLabel}.`, 'success');
  }

  function clearModData() {
    state.modData = null;
    state.showModUploadOverride = false;
    saveModData(state.monthKey);
    render();
    toast(`File MoD untuk ${parseMonthKey(state.monthKey).monthLabel} dihapus dari memori.`, 'info');
  }

  // ============================================================================
  // EKSPOR EXCEL NATIVE (.XLSX) — FORMAT & RUMUS PERSIS TEMPLATE RUANG KAKAP
  // ============================================================================
  function colLetter(n) {
    let s = '';
    while (n > 0) {
      const m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function loadExcelJs() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
      script.async = true;
      script.onload = () => window.ExcelJS ? resolve(window.ExcelJS) : reject(new Error('ExcelJS gagal dimuat'));
      script.onerror = () => reject(new Error('Tidak dapat memuat ExcelJS (cek koneksi internet).'));
      document.head.appendChild(script);
    });
  }

  async function exportExcel() {
    try {
      toast('Menyiapkan file Excel (.xlsx) berumus asli...', 'info');
      const ExcelJS = await loadExcelJs();
      await exportNativeXlsx(ExcelJS);
    } catch (err) {
      console.warn('[RosterDinas] Fallback ke .xls:', err);
      toast('Mode offline: mengunduh format kompatibel .xls.', 'warning');
      exportLegacyXls();
    }
  }

  async function exportNativeXlsx(ExcelJS) {
    const wsMeta = getWorkdayStats();
    const D = 31; // Selalu 31 kolom tanggal persis template asli (kolom kosong untuk tgl > daysInMonth)
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Dashboard Ruang Kakap RSUD dr. Soedarso';
    wb.created = new Date();

    const ws = wb.addWorksheet('SHARE', {
      views: [{ state: 'frozen', xSplit: 5, ySplit: 5 }],
      pageSetup: {
        paperSize: 9, // A4
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 1,
        margins: { left: 0.25, right: 0.25, top: 0.35, bottom: 0.35, header: 0.2, footer: 0.2 }
      }
    });

    const thinBorder = {
      top: { style: 'thin', color: { argb: 'FF334155' } },
      left: { style: 'thin', color: { argb: 'FF334155' } },
      bottom: { style: 'thin', color: { argb: 'FF334155' } },
      right: { style: 'thin', color: { argb: 'FF334155' } }
    };
    const fill = (hex) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + hex.replace('#', '') } });

    // Mapping indeks kolom (1-based) mengikuti template asli Ruang Kakap
    // A(1)=NO, B(2)=NAMA, C(3)=NIP, D(4)=GOL, E(5)=JABATAN, F(6)..AJ(36)=1..31
    const cDayStart = 6;
    const cDayEnd = cDayStart + D - 1; // 36 (AJ)
    const cHK = 37;       // AK (merge AK:AL)
    const cHKUnit = 38;   // AL
    const cP = 39, cS = 40, cM = 41, cCB = 42, cDL = 43, cL = 44, cLF = 45; // AM..AS
    const cJDL = 46, cJCB = 47, cJLF = 48, cJP = 49, cJS = 50, cJM = 51, cJTot = 52, cJKons = 53, cJSel = 54; // AT..BB
    const cExtDec = 55, cExtInt = 56; // BC..BD
    const cLFPrev = 57, cLFTot = 58, cLFSisa = 59; // BE..BG
    const cCBHak = 60, cCBReal = 61, cCBPrev = 62, cCBTot = 63, cCBSisa = 64; // BH..BL

    const L = colLetter;
    const dayRange = (r) => `${L(cDayStart)}${r}:${L(cDayEnd)}${r}`;

    // Judul (Baris 1-3)
    ws.mergeCells(1, 1, 1, cLF);
    const t1 = ws.getCell(1, 1);
    t1.value = 'JADWAL DINAS PERAWAT RUANG KAKAP';
    t1.font = { name: 'Calibri', size: 14, bold: true };
    t1.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 22;

    ws.mergeCells(2, 1, 2, cLF);
    const t2 = ws.getCell(2, 1);
    t2.value = 'RUMAH SAKIT UMUM DAERAH DOKTER SOEDARSO PROVINSI KALIMANTAN BARAT';
    t2.font = { name: 'Calibri', size: 12, bold: true };
    t2.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(2).height = 20;

    ws.getCell(3, 1).value = `BULAN : ${wsMeta.monthLabel.toUpperCase()}`;
    ws.getCell(3, 1).font = { name: 'Calibri', size: 11, bold: true };
    ws.getRow(3).height = 18;

    // Header Kolom (Baris 4-5)
    ws.mergeCells(4, 1, 5, 1); ws.getCell(4, 1).value = 'NO';
    ws.mergeCells(4, 2, 5, 2); ws.getCell(4, 2).value = 'NAMA';
    ws.mergeCells(4, 3, 5, 3); ws.getCell(4, 3).value = 'NIP';
    ws.mergeCells(4, 4, 5, 4); ws.getCell(4, 4).value = 'GOL';
    ws.mergeCells(4, 5, 5, 5); ws.getCell(4, 5).value = 'JABATAN';

    for (let c = 1; c <= 5; c++) {
      for (let r = 4; r <= 5; r++) {
        const cell = ws.getCell(r, c);
        cell.fill = fill('9DC3E5');
        cell.font = { name: 'Calibri', size: 10, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        cell.border = thinBorder;
      }
    }

    for (let d = 1; d <= D; d++) {
      const col = cDayStart + d - 1;
      const inMonth = d <= wsMeta.daysInMonth;
      const isOff = inMonth && state.nonWorkdays.has(d);
      const isCB = inMonth && state.cbDays.has(d);
      const c4 = ws.getCell(4, col);
      const c5 = ws.getCell(5, col);
      c4.value = inMonth ? d : '';
      c5.value = inMonth ? wsMeta.dayNames[d - 1] : '';
      c4.font = { name: 'Calibri', size: 10, bold: true };
      c5.font = { name: 'Calibri', size: 9, bold: true, color: { argb: isOff ? 'FFFFFFFF' : 'FF0F172A' } };
      c4.fill = fill(isCB ? 'BFBFBF' : 'FFFFFF');
      c5.fill = fill(isOff ? 'FF0000' : 'FFFFFF');
      c4.alignment = { horizontal: 'center', vertical: 'middle' };
      c5.alignment = { horizontal: 'center', vertical: 'middle' };
      c4.border = thinBorder;
      c5.border = thinBorder;
    }

    // Group Header Rekap
    const styleHdr = (r, c, val, bg = 'E2E8F0') => {
      const cell = ws.getCell(r, c);
      cell.value = val;
      cell.fill = fill(bg);
      cell.font = { name: 'Calibri', size: 8, bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = thinBorder;
    };

    ws.mergeCells(4, cHK, 5, cHKUnit); styleHdr(4, cHK, 'HARI KERJA');
    ws.mergeCells(4, cP, 4, cLF); styleHdr(4, cP, 'Jlh SHIFT JAGA');
    ['P', 'S', 'M', 'CB', 'DL', 'L', 'LF'].forEach((lbl, i) => styleHdr(5, cP + i, lbl, 'F1F5F9'));

    ws.mergeCells(4, cJDL, 4, cJSel); styleHdr(4, cJDL, 'JAM KERJA');
    ['DL', 'CB', 'LF', 'P', 'S', 'M', 'TOTAL', 'KONS', 'SELISIH'].forEach((lbl, i) => styleHdr(5, cJDL + i, lbl, 'F1F5F9'));

    ws.mergeCells(4, cExtDec, 5, cExtInt); styleHdr(4, cExtDec, 'EXT L FINGER (LF) BLN INI');
    ws.mergeCells(4, cLFPrev, 5, cLFPrev); styleHdr(4, cLFPrev, 'LF SEBELUM');
    ws.mergeCells(4, cLFTot, 5, cLFTot); styleHdr(4, cLFTot, 'TOTAL LF');
    ws.mergeCells(4, cLFSisa, 5, cLFSisa); styleHdr(4, cLFSisa, 'SISA LF');

    ws.mergeCells(4, cCBHak, 4, cCBReal); styleHdr(4, cCBHak, 'CB BULAN INI');
    styleHdr(5, cCBHak, 'HAK', 'F1F5F9');
    styleHdr(5, cCBReal, 'REALISASI', 'F1F5F9');
    ws.mergeCells(4, cCBPrev, 5, cCBPrev); styleHdr(4, cCBPrev, 'CB SEBELUM');
    ws.mergeCells(4, cCBTot, 5, cCBTot); styleHdr(4, cCBTot, 'TOTAL CB');
    ws.mergeCells(4, cCBSisa, 5, cCBSisa); styleHdr(4, cCBSisa, 'SISA CB');

    ws.getRow(4).height = 24;
    ws.getRow(5).height = 18;

    // Pastikan border pada sel header yang di-merge
    for (let c = cHK; c <= cCBSisa; c++) {
      ws.getCell(4, c).border = thinBorder;
      ws.getCell(5, c).border = thinBorder;
    }

    // Pisahkan KaRu dan Perawat
    const karuStaff = state.staff.filter(s => s.role === 'KaRu' || s.group === 'KEPALA RUANGAN');
    const nurseStaff = state.staff.filter(s => !(s.role === 'KaRu' || s.group === 'KEPALA RUANGAN'));
    const karuRefRow = 7;
    const divVal = Number(state.params.lfDivisor) || 8;

    const writeSectionRow = (rowNum, label) => {
      ws.getCell(rowNum, 1).value = label;
      ws.getCell(rowNum, 1).font = { name: 'Calibri', size: 10, bold: true };
      ws.mergeCells(rowNum, cJDL, rowNum, cLFSisa);
      for (let c = 1; c <= cCBSisa; c++) {
        const cell = ws.getCell(rowNum, c);
        cell.fill = fill('F1F5F9');
        cell.border = thinBorder;
      }
      ws.getRow(rowNum).height = 18;
    };

    const writeStaffRow = (rowNum, noNum, s, isKaru) => {
      const r = ws.getRow(rowNum);
      r.height = 18;
      ws.getCell(rowNum, 1).value = noNum;
      ws.getCell(rowNum, 1).alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getCell(rowNum, 2).value = s.name;
      ws.getCell(rowNum, 2).alignment = { horizontal: 'left', vertical: 'middle' };
      const nipCell = ws.getCell(rowNum, 3);
      nipCell.value = String(s.nip || '');
      nipCell.numFmt = '@';
      nipCell.alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getCell(rowNum, 4).value = s.gol || '';
      ws.getCell(rowNum, 4).alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getCell(rowNum, 5).value = s.role || 'Pelaksana';
      ws.getCell(rowNum, 5).alignment = { horizontal: 'center', vertical: 'middle' };

      for (let c = 1; c <= 5; c++) {
        const cell = ws.getCell(rowNum, c);
        cell.font = { name: 'Calibri', size: 9, bold: c === 1 };
        cell.border = thinBorder;
      }

      const rowArr = state.grid[s.id] || [];
      const isCM = (state.prefs[s.id]?.mode) === 'cm' || (rowArr.length > 0 && rowArr.every(v => v === 'CM'));

      if (isCM) {
        ws.mergeCells(rowNum, cDayStart, rowNum, cDayStart + wsMeta.daysInMonth - 1);
        const cmCell = ws.getCell(rowNum, cDayStart);
        cmCell.value = 'CUTI MELAHIRKAN';
        cmCell.fill = fill('FCE7F3');
        cmCell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF9D174D' } };
        cmCell.alignment = { horizontal: 'center', vertical: 'middle' };
        for (let d = 1; d <= D; d++) ws.getCell(rowNum, cDayStart + d - 1).border = thinBorder;
      } else {
        for (let d = 1; d <= D; d++) {
          const col = cDayStart + d - 1;
          const cell = ws.getCell(rowNum, col);
          const sh = d <= wsMeta.daysInMonth ? (rowArr[d - 1] || '') : '';
          cell.value = sh;
          let bg = 'FFFFFF', fg = '0F172A';
          if (sh === 'S') { bg = 'ED7D31'; fg = '0F172A'; }
          else if (sh === 'M') { bg = '70AD47'; fg = '0F172A'; }
          else if (sh === 'LF') { bg = 'FFC000'; fg = '0F172A'; }
          else if (sh === 'CB') { bg = 'BFBFBF'; fg = '0F172A'; }
          else if (sh === 'DL') { bg = 'D9EAD3'; fg = '166534'; }
          else if (sh === 'CT') { bg = 'FFF2CC'; fg = '78350F'; }
          else if (sh === 'CS') { bg = 'FCE5CD'; fg = '9A3412'; }
          else if (sh === 'CM') { bg = 'FCE7F3'; fg = '9D174D'; }
          cell.fill = fill(bg);
          cell.font = { name: 'Calibri', size: 9, bold: sh !== 'L' && sh !== '', color: { argb: 'FF' + fg } };
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
          cell.border = thinBorder;
        }
      }

      // Formula Excel Asli (identik dengan template Kakap Desember 2026!)
      const m = calcStaffMetrics(s.id, wsMeta.konsHours);
      const dr = dayRange(rowNum);
      const setF = (col, formula, result, fmt = '0') => {
        const c = ws.getCell(rowNum, col);
        c.value = { formula, result };
        c.numFmt = fmt;
        c.font = { name: 'Calibri', size: 9 };
        c.alignment = { horizontal: 'center', vertical: 'middle' };
        c.border = thinBorder;
      };

      setF(cHK, `SUM(${L(cP)}${rowNum}:${L(cDL)}${rowNum})+${L(cLF)}${rowNum}`, m.workDays, '0');
      const unitCell = ws.getCell(rowNum, cHKUnit);
      unitCell.value = 'Hari';
      unitCell.font = { name: 'Calibri', size: 8 };
      unitCell.alignment = { horizontal: 'center', vertical: 'middle' };
      unitCell.border = thinBorder;

      setF(cP, `COUNTIF(${dr},"P")`, m.counts.P);
      setF(cS, `COUNTIF(${dr},"S")`, m.counts.S);
      setF(cM, `COUNTIF(${dr},"M")`, m.counts.M);
      setF(cCB, `COUNTIF(${dr},"CB")`, m.counts.CB);
      setF(cDL, `COUNTIF(${dr},"DL")`, m.counts.DL);
      setF(cL, `COUNTIF(${dr},"L")`, m.counts.L);
      setF(cLF, `COUNTIF(${dr},"LF")`, m.counts.LF);

      setF(cJDL, `${L(cDL)}${rowNum}*8.5`, m.counts.DL * 8.5, '0.0');
      setF(cJCB, `${L(cCB)}${rowNum}*8.5`, m.counts.CB * 8.5, '0.0');
      setF(cJLF, `${L(cLF)}${rowNum}*8.5`, m.counts.LF * 8.5, '0.0');
      setF(cJP, `${L(cP)}${rowNum}*8.5`, m.counts.P * 8.5, '0.0');
      setF(cJS, `${L(cS)}${rowNum}*8.5`, m.counts.S * 8.5, '0.0');
      setF(cJM, `${L(cM)}${rowNum}*10.5`, m.counts.M * 10.5, '0.0');
      setF(cJTot, `SUM(${L(cJDL)}${rowNum}:${L(cJM)}${rowNum})`, m.totalHours, '0.0');
      if (isKaru) {
        setF(cJKons, `${L(cJTot)}${rowNum}`, m.totalHours, '0.0');
      } else {
        setF(cJKons, `${L(cJKons)}$${karuRefRow}`, wsMeta.konsHours, '0.0');
      }
      setF(cJSel, `${L(cJTot)}${rowNum}-${L(cJKons)}${rowNum}`, isKaru ? 0 : m.selisih, '0.0');

      const extDec = isKaru ? 0 : m.extLfRaw;
      const extInt = isKaru ? 0 : m.extLf;
      setF(cExtDec, `${L(cJSel)}${rowNum}/${divVal}`, extDec, '0.0');
      setF(cExtInt, `ROUNDUP(${L(cExtDec)}${rowNum},0)`, extInt, '0');

      const lfPrevCell = ws.getCell(rowNum, cLFPrev);
      lfPrevCell.value = 0; lfPrevCell.numFmt = '0'; lfPrevCell.font = { name: 'Calibri', size: 9 };
      lfPrevCell.alignment = { horizontal: 'center', vertical: 'middle' }; lfPrevCell.border = thinBorder;

      setF(cLFTot, `${L(cExtInt)}${rowNum}+${L(cLFPrev)}${rowNum}`, extInt, '0');
      setF(cLFSisa, `${L(cLFTot)}${rowNum}-${L(cLF)}${rowNum}`, extInt - m.counts.LF, '0');

      const cbHakCell = ws.getCell(rowNum, cCBHak);
      cbHakCell.value = wsMeta.cbCount; cbHakCell.numFmt = '0'; cbHakCell.font = { name: 'Calibri', size: 9 };
      cbHakCell.alignment = { horizontal: 'center', vertical: 'middle' }; cbHakCell.border = thinBorder;

      setF(cCBReal, `${L(cCB)}${rowNum}`, m.counts.CB, '0');
      const cbPrevCell = ws.getCell(rowNum, cCBPrev);
      cbPrevCell.value = 0; cbPrevCell.numFmt = '0'; cbPrevCell.font = { name: 'Calibri', size: 9 };
      cbPrevCell.alignment = { horizontal: 'center', vertical: 'middle' }; cbPrevCell.border = thinBorder;

      setF(cCBTot, `${L(cCBPrev)}${rowNum}+${L(cCBHak)}${rowNum}`, wsMeta.cbCount, '0');
      setF(cCBSisa, `${L(cCBTot)}${rowNum}-${L(cCBReal)}${rowNum}`, wsMeta.cbCount - m.counts.CB, '0');
    };

    writeSectionRow(6, 'KEPALA RUANGAN');
    let curRow = 7;
    karuStaff.forEach((s, i) => {
      writeStaffRow(curRow, i + 1, s, i === 0);
      curRow++;
    });

    writeSectionRow(curRow, 'PERAWAT');
    curRow++;
    const nurseStartRow = curRow;
    nurseStaff.forEach((s, i) => {
      writeStaffRow(curRow, i + 1, s, false);
      curRow++;
    });
    const nurseEndRow = curRow - 1;

    // Baris ∑ PERAWAT JAGA (P, S, M)
    const sumStartRow = curRow;
    const cov = calcDailyCoverage();
    ws.mergeCells(sumStartRow, 1, sumStartRow + 2, 4);
    const lblSum = ws.getCell(sumStartRow, 1);
    lblSum.value = '∑    PERAWAT JAGA';
    lblSum.font = { name: 'Calibri', size: 10, bold: true };
    lblSum.alignment = { horizontal: 'center', vertical: 'middle' };
    for (let r = sumStartRow; r <= sumStartRow + 2; r++) {
      for (let c = 1; c <= 4; c++) ws.getCell(r, c).border = thinBorder;
    }

    const sumDefs = [
      { offset: 0, code: 'P', fromRow: nurseStartRow },
      { offset: 1, code: 'S', fromRow: nurseStartRow + 1 },
      { offset: 2, code: 'M', fromRow: nurseStartRow + 1 }
    ];
    sumDefs.forEach(def => {
      const r = sumStartRow + def.offset;
      const shCell = ws.getCell(r, 5);
      shCell.value = def.code;
      shCell.font = { name: 'Calibri', size: 10, bold: true };
      shCell.alignment = { horizontal: 'center', vertical: 'middle' };
      shCell.border = thinBorder;
      shCell.fill = fill(def.code === 'S' ? 'ED7D31' : (def.code === 'M' ? '70AD47' : 'FFFFFF'));

      for (let d = 1; d <= D; d++) {
        const col = cDayStart + d - 1;
        const c = ws.getCell(r, col);
        const colL = L(col);
        const res = d <= wsMeta.daysInMonth ? cov[d - 1][def.code] : 0;
        c.value = { formula: `COUNTIF(${colL}${def.fromRow}:${colL}${nurseEndRow},"${def.code}")`, result: res };
        c.font = { name: 'Calibri', size: 9, bold: true };
        c.alignment = { horizontal: 'center', vertical: 'middle' };
        c.border = thinBorder;
      }
      ws.getRow(r).height = 17;
    });

    // Keterangan Warna & Jam Kerja (persis template Kakap Des 2026)
    const legRow = sumStartRow + 4;
    ws.getCell(legRow, 1).value = 'KETERANGAN WARNA';
    ws.getCell(legRow, 1).font = { name: 'Calibri', size: 9, bold: true };
    ws.mergeCells(legRow, 3, legRow, 5); ws.getCell(legRow, 3).value = 'Jam Kerja KaRu'; ws.getCell(legRow, 3).font = { size: 9, bold: true };
    ws.mergeCells(legRow, 7, legRow, 11); ws.getCell(legRow, 7).value = 'Jam Kerja KaTim / PAD'; ws.getCell(legRow, 7).font = { size: 9, bold: true };
    ws.mergeCells(legRow, 13, legRow, 18); ws.getCell(legRow, 13).value = 'Jam Kerja Perawat Pelaksana / PRT'; ws.getCell(legRow, 13).font = { size: 9, bold: true };

    ws.getCell(legRow + 1, 1).fill = fill('ED7D31'); ws.getCell(legRow + 1, 1).border = thinBorder;
    ws.getCell(legRow + 1, 2).value = 'Shift Siang (S)';
    ws.getCell(legRow + 1, 3).value = 'Senin - Kamis'; ws.getCell(legRow + 1, 4).value = '07.15 - 15.45 WIB';
    ws.getCell(legRow + 1, 7).value = 'Senin - Jum\'at'; ws.getCell(legRow + 1, 9).value = '07.00 - 15.45 WIB';
    ws.getCell(legRow + 1, 13).value = 'Pagi'; ws.getCell(legRow + 1, 14).value = '07.00 - 15.30 WIB (8,5 jam)';

    ws.getCell(legRow + 2, 1).fill = fill('70AD47'); ws.getCell(legRow + 2, 1).border = thinBorder;
    ws.getCell(legRow + 2, 2).value = 'Shift Malam (M)';
    ws.getCell(legRow + 2, 3).value = 'Jum\'at'; ws.getCell(legRow + 2, 4).value = '07.15 - 16.00 WIB';
    ws.getCell(legRow + 2, 13).value = 'Siang'; ws.getCell(legRow + 2, 14).value = '13.00 - 21.30 WIB (8,5 jam)';

    ws.getCell(legRow + 3, 1).value = 'LF'; ws.getCell(legRow + 3, 1).fill = fill('FFC000'); ws.getCell(legRow + 3, 1).alignment = { horizontal: 'center' }; ws.getCell(legRow + 3, 1).border = thinBorder;
    ws.getCell(legRow + 3, 2).value = 'Libur tapi presensi Finger (ekstra libur)';
    ws.getCell(legRow + 3, 13).value = 'Malam'; ws.getCell(legRow + 3, 14).value = '21.00 - 07.30 WIB (10,5 jam)';

    ws.getCell(legRow + 4, 1).value = 'CB'; ws.getCell(legRow + 4, 1).fill = fill('BFBFBF'); ws.getCell(legRow + 4, 1).alignment = { horizontal: 'center' }; ws.getCell(legRow + 4, 1).border = thinBorder;
    ws.getCell(legRow + 4, 2).value = 'Cuti Bersama';

    // Blok Tanda Tangan (persis template Ruang Kakap)
    const sigRow = legRow + 6;
    ws.mergeCells(sigRow, 2, sigRow, 5); ws.getCell(sigRow, 2).value = 'Mengetahui,'; ws.getCell(sigRow, 2).alignment = { horizontal: 'center' };
    ws.mergeCells(sigRow + 1, 2, sigRow + 1, 5); ws.getCell(sigRow + 1, 2).value = 'Ketua Tim Kerja Rawat Inap Bidang Keperawatan dan Kebidanan'; ws.getCell(sigRow + 1, 2).alignment = { horizontal: 'center', wrapText: true };
    ws.mergeCells(sigRow + 5, 2, sigRow + 5, 5); ws.getCell(sigRow + 5, 2).value = 'Hj. Ns. MASJANIFAH, S.Kep.'; ws.getCell(sigRow + 5, 2).font = { bold: true, underline: true }; ws.getCell(sigRow + 5, 2).alignment = { horizontal: 'center' };
    ws.mergeCells(sigRow + 6, 2, sigRow + 6, 5); ws.getCell(sigRow + 6, 2).value = 'NIP. 196706061987032003'; ws.getCell(sigRow + 6, 2).alignment = { horizontal: 'center' };

    ws.mergeCells(sigRow, 26, sigRow, 34); ws.getCell(sigRow, 26).value = `Pontianak,      ${wsMeta.monthLabel}`; ws.getCell(sigRow, 26).alignment = { horizontal: 'center' };
    ws.mergeCells(sigRow + 1, 26, sigRow + 1, 34); ws.getCell(sigRow + 1, 26).value = 'Kepala Ruang Kakap'; ws.getCell(sigRow + 1, 26).alignment = { horizontal: 'center' };
    ws.mergeCells(sigRow + 5, 26, sigRow + 5, 34); ws.getCell(sigRow + 5, 26).value = 'Ns. RUSMULYADI, S.Kep.,MARS'; ws.getCell(sigRow + 5, 26).font = { bold: true, underline: true }; ws.getCell(sigRow + 5, 26).alignment = { horizontal: 'center' };
    ws.mergeCells(sigRow + 6, 26, sigRow + 6, 34); ws.getCell(sigRow + 6, 26).value = 'NIP. 198212282003121005'; ws.getCell(sigRow + 6, 26).alignment = { horizontal: 'center' };

    // Lebar kolom
    ws.getColumn(1).width = 4.2;
    ws.getColumn(2).width = 34;
    ws.getColumn(3).width = 20;
    ws.getColumn(4).width = 6;
    ws.getColumn(5).width = 10.5;
    for (let d = 1; d <= D; d++) ws.getColumn(cDayStart + d - 1).width = 3.8;
    ws.getColumn(cHK).width = 5;
    ws.getColumn(cHKUnit).width = 5.5;
    for (let c = cP; c <= cLF; c++) ws.getColumn(c).width = 4.2;
    for (let c = cJDL; c <= cJSel; c++) ws.getColumn(c).width = 6.2;
    for (let c = cExtDec; c <= cCBSisa; c++) ws.getColumn(c).width = 5.5;

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Roster_Dinas_Ruang_Kakap_${wsMeta.key}.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast(`File Excel asli Roster_Dinas_Ruang_Kakap_${wsMeta.key}.xlsx berhasil diunduh.`, 'success');
  }

  function exportLegacyXls() {
    const ws = getWorkdayStats();
    const cov = calcDailyCoverage();

    const dayHeaders = [];
    const dowHeaders = [];
    for (let d = 1; d <= ws.daysInMonth; d++) {
      const isOff = state.nonWorkdays.has(d);
      dayHeaders.push(`<th style="background:${isOff ? '#fee2e2' : '#dbeafe'};color:${isOff ? '#b91c1c' : '#0f172a'};border:1px solid #64748b;min-width:26px;">${d}</th>`);
      dowHeaders.push(`<th style="background:${isOff ? '#ff0000' : '#ffffff'};color:${isOff ? '#ffffff' : '#0f172a'};border:1px solid #64748b;font-size:10px;">${ws.dayNames[d - 1]}</th>`);
    }

    const rowsHtml = state.staff.map((s, idx) => {
      const m = calcStaffMetrics(s.id, ws.konsHours);
      const row = state.grid[s.id] || [];
      const cells = row.map(sh => {
        const meta = SHIFT_META[sh] || SHIFT_META[''];
        return `<td style="text-align:center;font-weight:bold;background:${meta.bg};color:${meta.fg};border:1px solid #94a3b8;">${escapeHtml(sh)}</td>`;
      }).join('');
      return `
        <tr>
          <td style="text-align:center;border:1px solid #94a3b8;">${idx + 1}</td>
          <td style="border:1px solid #94a3b8;white-space:nowrap;">${escapeHtml(s.name)}</td>
          <td style="border:1px solid #94a3b8;mso-number-format:'\\@';">${escapeHtml(s.nip || '')}</td>
          <td style="text-align:center;border:1px solid #94a3b8;">${escapeHtml(s.gol || '')}</td>
          <td style="text-align:center;border:1px solid #94a3b8;">${escapeHtml(s.role || '')}</td>
          ${cells}
          <td style="text-align:center;border:1px solid #94a3b8;">${m.workDays}</td>
          <td style="text-align:center;border:1px solid #94a3b8;">${m.counts.P}</td>
          <td style="text-align:center;border:1px solid #94a3b8;">${m.counts.S}</td>
          <td style="text-align:center;border:1px solid #94a3b8;">${m.counts.M}</td>
          <td style="text-align:center;border:1px solid #94a3b8;">${m.counts.CB}</td>
          <td style="text-align:center;border:1px solid #94a3b8;">${m.counts.DL}</td>
          <td style="text-align:center;border:1px solid #94a3b8;">${m.counts.L}</td>
          <td style="text-align:center;border:1px solid #94a3b8;">${m.counts.LF}</td>
          <td style="text-align:right;border:1px solid #94a3b8;">${m.totalHours}</td>
          <td style="text-align:right;border:1px solid #94a3b8;">${ws.konsHours}</td>
          <td style="text-align:right;border:1px solid #94a3b8;">${m.selisih}</td>
          <td style="text-align:center;border:1px solid #94a3b8;">${m.extLf}</td>
          <td style="text-align:center;border:1px solid #94a3b8;">${m.sisaLf}</td>
        </tr>
      `;
    }).join('');

    const sumRow = (label, key) => `
      <tr>
        <td colspan="5" style="font-weight:bold;text-align:right;border:1px solid #64748b;background:#f8fafc;">${label}</td>
        ${cov.map(c => `<td style="text-align:center;font-weight:bold;border:1px solid #64748b;background:#f8fafc;">${c[key]}</td>`).join('')}
        <td colspan="13" style="border:1px solid #64748b;background:#f8fafc;"></td>
      </tr>
    `;

    const html = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
      <head><meta charset="utf-8" /></head>
      <body style="font-family:Calibri,Arial,sans-serif;font-size:11px;">
        <table>
          <tr><td colspan="${5 + ws.daysInMonth + 13}" style="font-size:14px;font-weight:bold;text-align:center;">JADWAL DINAS PERAWAT RUANG KAKAP</td></tr>
          <tr><td colspan="${5 + ws.daysInMonth + 13}" style="font-size:12px;font-weight:bold;text-align:center;">RUMAH SAKIT UMUM DAERAH DOKTER SOEDARSO PROVINSI KALIMANTAN BARAT</td></tr>
          <tr><td colspan="${5 + ws.daysInMonth + 13}" style="font-weight:bold;">BULAN : ${ws.monthLabel.toUpperCase()}</td></tr>
          <tr><td colspan="${5 + ws.daysInMonth + 13}"></td></tr>
          <thead>
            <tr>
              <th rowspan="2" style="background:#9dc3e5;border:1px solid #64748b;">NO</th>
              <th rowspan="2" style="background:#9dc3e5;border:1px solid #64748b;">NAMA</th>
              <th rowspan="2" style="background:#9dc3e5;border:1px solid #64748b;">NIP</th>
              <th rowspan="2" style="background:#9dc3e5;border:1px solid #64748b;">GOL</th>
              <th rowspan="2" style="background:#9dc3e5;border:1px solid #64748b;">JABATAN</th>
              ${dayHeaders.join('')}
              <th rowspan="2" style="background:#e2e8f0;border:1px solid #64748b;">HK</th>
              <th colspan="7" style="background:#e2e8f0;border:1px solid #64748b;">Jlh SHIFT JAGA</th>
              <th colspan="3" style="background:#e2e8f0;border:1px solid #64748b;">JAM KERJA</th>
              <th rowspan="2" style="background:#e2e8f0;border:1px solid #64748b;">EXT LF (/${state.params.lfDivisor})</th>
              <th rowspan="2" style="background:#e2e8f0;border:1px solid #64748b;">SISA LF</th>
            </tr>
            <tr>
              ${dowHeaders.join('')}
              <th style="background:#f1f5f9;border:1px solid #64748b;">P</th>
              <th style="background:#f1f5f9;border:1px solid #64748b;">S</th>
              <th style="background:#f1f5f9;border:1px solid #64748b;">M</th>
              <th style="background:#f1f5f9;border:1px solid #64748b;">CB</th>
              <th style="background:#f1f5f9;border:1px solid #64748b;">DL</th>
              <th style="background:#f1f5f9;border:1px solid #64748b;">L</th>
              <th style="background:#f1f5f9;border:1px solid #64748b;">LF</th>
              <th style="background:#f1f5f9;border:1px solid #64748b;">TOTAL</th>
              <th style="background:#f1f5f9;border:1px solid #64748b;">KONS</th>
              <th style="background:#f1f5f9;border:1px solid #64748b;">SELISIH</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
            ${sumRow('∑ PERAWAT JAGA PAGI (P)', 'P')}
            ${sumRow('∑ PERAWAT JAGA SIANG (S)', 'S')}
            ${sumRow('∑ PERAWAT JAGA MALAM (M)', 'M')}
          </tbody>
        </table>
        <br/>
        <table>
          <tr>
            <td></td>
            <td colspan="4">Mengetahui,<br/>Ketua Tim Kerja Rawat Inap<br/>Bidang Keperawatan dan Kebidanan<br/><br/><br/><br/><b>Hj. Ns. MASJANIFAH, S.Kep.</b><br/>NIP. 196706061987032003</td>
            <td colspan="${ws.daysInMonth - 6}"></td>
            <td colspan="6">Pontianak, ${ws.monthLabel}<br/>Kepala Ruang Kakap<br/><br/><br/><br/><br/><b>Ns. RUSMULYADI, S.Kep.,MARS</b><br/>NIP. 198212282003121005</td>
          </tr>
        </table>
      </body>
      </html>
    `;

    const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Roster_Dinas_Ruang_Kakap_${ws.key}.xls`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast(`File Excel Roster_Dinas_Ruang_Kakap_${ws.key}.xls diunduh.`, 'success');
  }

  function copyWaSummary() {
    const ws = getWorkdayStats();
    const issues = runAudit();
    const errCount = issues.filter(i => i.level === 'error').length;
    const lines = [
      `*JADWAL DINAS PERAWAT RUANG KAKAP — ${ws.monthLabel.toUpperCase()}*`,
      `Hari Kerja Efektif: *${ws.targetHK} hari* | Jam Konsensus: *${ws.konsHours} jam* | Cuti Bersama: ${ws.cbCount} hari`,
      `Target Jaga: P ${state.params.targetPWeekday} (kerja) / ${state.params.targetPWeekend} (libur) | S ${state.params.targetS} | M ${state.params.targetM}`,
      `Status Audit: ${errCount === 0 ? 'Aman (0 konflik kritis)' : `${errCount} konflik kritis perlu ditinjau`}`,
      '',
      'Ringkasan perawat (P / S / M / L / LF):'
    ];
    state.staff.forEach(s => {
      const m = calcStaffMetrics(s.id, ws.konsHours);
      if (state.prefs[s.id]?.mode === 'cm') {
        lines.push(`- ${s.shortName}: Cuti Melahirkan (CM)`);
      } else {
        lines.push(`- ${s.shortName}: ${m.counts.P}P / ${m.counts.S}S / ${m.counts.M}M / ${m.counts.L}L / ${m.counts.LF}LF`);
      }
    });
    const text = lines.join('\n');
    navigator.clipboard.writeText(text)
      .then(() => toast('Ringkasan roster siap tempel ke WhatsApp.', 'success'))
      .catch(() => toast('Gagal menyalin ke clipboard.', 'error'));
  }

  // ============================================================================
  // RENDER UI
  // ============================================================================
  function renderStylesOnce() {
    if (document.getElementById('kakapRosterStyles')) return;
    const style = document.createElement('style');
    style.id = 'kakapRosterStyles';
    style.textContent = `
      .kr-wrap { display: flex; flex-direction: column; gap: 14px; }
      .kr-card { background: var(--bg-surface, #fff); border: 1px solid var(--border-color, #e2e8f0); border-radius: 14px; padding: 14px 16px; box-shadow: 0 1px 3px rgba(15,23,42,.04); }
      .kr-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .kr-title { margin: 0; font-size: 1.15rem; font-weight: 800; color: var(--text-primary, #0f172a); }
      .kr-sub { margin: 3px 0 0; font-size: 0.8rem; color: var(--text-muted, #64748b); }
      .kr-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .kr-subtabs { display: flex; gap: 6px; flex-wrap: wrap; border-bottom: 1px solid var(--border-color, #e2e8f0); padding-bottom: 8px; margin-top: 12px; }
      .kr-subtab { border: 1px solid var(--border-color, #cbd5e1); background: var(--bg-muted, #f8fafc); color: var(--text-secondary, #334155); border-radius: 999px; padding: 6px 13px; font-size: 0.78rem; font-weight: 700; cursor: pointer; }
      .kr-subtab.is-active { background: #0f766e; border-color: #0f766e; color: #fff; }
      .kr-params { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; margin-top: 10px; }
      .kr-field { display: flex; flex-direction: column; gap: 3px; font-size: 0.72rem; font-weight: 700; color: #475569; }
      .kr-field input, .kr-field select { padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 0.82rem; font-family: inherit; background: #fff; color: #0f172a; }
      .kr-kpi-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 10px; }
      .kr-kpi { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; }
      .kr-kpi-label { font-size: 0.7rem; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: .03em; }
      .kr-kpi-val { font-size: 1.25rem; font-weight: 800; color: #0f172a; margin-top: 2px; font-variant-numeric: tabular-nums; }
      .kr-paint-bar { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; margin-bottom: 10px; font-size: 0.74rem; color: #475569; }
      .kr-paint-btn { border: 1px solid #cbd5e1; border-radius: 7px; padding: 4px 9px; font-size: 0.74rem; font-weight: 800; cursor: pointer; background: #fff; }
      .kr-paint-btn.is-active { outline: 2px solid #0f766e; outline-offset: 1px; }
      .kr-table-wrap { overflow-x: auto; border: 1px solid #cbd5e1; border-radius: 10px; background: #fff; }
      .kr-table { border-collapse: collapse; width: max-content; min-width: 100%; font-size: 0.72rem; }
      .kr-table th, .kr-table td { border: 1px solid #e2e8f0; padding: 3px 4px; text-align: center; white-space: nowrap; }
      .kr-table th { background: #f1f5f9; font-weight: 800; position: sticky; top: 0; z-index: 2; }
      .kr-table .kr-sticky-no { position: sticky; left: 0; background: #f8fafc; z-index: 3; min-width: 28px; }
      .kr-table .kr-sticky-name { position: sticky; left: 28px; background: #fff; z-index: 3; text-align: left; padding: 3px 8px; min-width: 195px; font-weight: 600; border-right: 2px solid #cbd5e1; }
      .kr-table th.kr-sticky-name, .kr-table th.kr-sticky-no { z-index: 4; background: #e2e8f0; }
      .kr-day-hdr { cursor: pointer; user-select: none; min-width: 27px; }
      .kr-day-hdr.is-off { background: #fee2e2 !important; color: #b91c1c; }
      .kr-day-hdr.is-cb { background: #dbeafe !important; color: #1e40af; }
      .kr-cell { cursor: pointer; font-weight: 800; min-width: 27px; height: 25px; position: relative; user-select: none; }
      .kr-cell:hover { filter: brightness(0.95); }
      .kr-cell.is-pinned::after { content: '•'; position: absolute; top: -2px; right: 2px; font-size: 11px; color: #0f172a; line-height: 1; }
      .kr-cov-ok { background: #dcfce7; color: #166534; font-weight: 800; }
      .kr-cov-warn { background: #fef3c7; color: #92400e; font-weight: 800; }
      .kr-cov-bad { background: #fee2e2; color: #b91c1c; font-weight: 800; }
      .kr-audit-item { padding: 7px 10px; border-radius: 8px; font-size: 0.78rem; margin-bottom: 6px; border: 1px solid #e2e8f0; }
      .kr-audit-item.is-error { background: #fff1f2; border-color: #fecdd3; color: #9f1239; }
      .kr-audit-item.is-warn { background: #fffbeb; border-color: #fde68a; color: #92400e; }
      .kr-pref-table { width: 100%; border-collapse: collapse; font-size: 0.78rem; }
      .kr-pref-table th, .kr-pref-table td { border: 1px solid #e2e8f0; padding: 6px 8px; text-align: left; }
      .kr-pref-table th { background: #f8fafc; font-weight: 700; }
      .kr-dropzone { border: 2px dashed #94a3b8; border-radius: 12px; padding: 22px 16px; text-align: center; background: #f8fafc; cursor: pointer; transition: border-color .15s, background .15s; }
      .kr-dropzone:hover, .kr-dropzone.is-dragover { border-color: #0f766e; background: #f0fdfa; }
      .kr-mod-badge { display: inline-flex; align-items: center; gap: 4px; background: #e0f2fe; color: #075985; border: 1px solid #bae6fd; border-radius: 999px; padding: 2px 9px; font-size: 0.72rem; font-weight: 700; }
      .kr-mod-warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; border-radius: 8px; padding: 8px 10px; font-size: 0.78rem; margin-bottom: 10px; }
    `;
    document.head.appendChild(style);
  }

  function renderMatrixView(ws, cov, issues) {
    const paintButtons = ['CYCLE', 'P', 'S', 'M', 'L', 'LF', 'CB', 'CT', 'CS', 'DL', 'CM', ''].map(code => {
      const label = code === 'CYCLE' ? 'Putar Shift' : (code === '' ? 'Hapus' : code);
      const meta = SHIFT_META[code] || SHIFT_META[''];
      const active = state.activePaint === code ? 'is-active' : '';
      const style = code === 'CYCLE' ? 'background:#0f172a;color:#fff;' : `background:${meta.bg};color:${meta.fg};border-color:${meta.border};`;
      return `<button type="button" class="kr-paint-btn ${active}" style="${style}" data-paint="${code}">${label}</button>`;
    }).join('');

    const dayRow1 = [];
    const dayRow2 = [];
    for (let d = 1; d <= ws.daysInMonth; d++) {
      const isOff = state.nonWorkdays.has(d);
      const isCB = state.cbDays.has(d);
      const hNote = state.holidayNotes[d] || '';
      const cls = isCB ? 'is-cb' : (isOff ? 'is-off' : '');
      const tip = hNote
        ? `Tgl ${d}: ${hNote} (${isCB ? 'Cuti Bersama' : 'Libur Nasional'}) — klik untuk ubah`
        : (isCB ? `Tgl ${d}: Cuti Bersama (klik untuk ganti)` : (isOff ? `Tgl ${d}: Hari Libur/Weekend (klik untuk ganti)` : `Tgl ${d}: Hari Kerja (klik untuk ganti)`));
      dayRow1.push(`<th class="kr-day-hdr ${cls}" data-toggle-day="${d}" title="${tip}">${d}</th>`);
      dayRow2.push(`<th class="kr-day-hdr ${cls}" data-toggle-day="${d}" style="font-size:0.65rem;" title="${tip}">${ws.dayNames[d - 1]}</th>`);
    }

    const staffRows = state.staff.map((s, idx) => {
      const m = calcStaffMetrics(s.id, ws.konsHours);
      const row = state.grid[s.id] || [];
      const pins = state.pins[s.id] || {};
      const pref = state.prefs[s.id] || {};
      const modeBadge = pref.mode === 'cm' ? ' <span style="font-size:0.64rem;color:#9d174d;background:#fce7f3;padding:1px 5px;border-radius:99px;">CM</span>'
        : (pref.preferMorning && pref.mode === 'shift' ? ' <span style="font-size:0.62rem;color:#0f766e;background:#ccfbf1;padding:1px 4px;border-radius:99px;">+P</span>' : '');
      const tds = row.map((sh, i) => {
        const meta = SHIFT_META[sh] || SHIFT_META[''];
        const pinnedCls = pins[i + 1] ? 'is-pinned' : '';
        return `<td class="kr-cell ${pinnedCls}" data-sid="${s.id}" data-day="${i + 1}" style="background:${meta.bg};color:${meta.fg};" title="${escapeHtml(s.shortName)} — Tgl ${i + 1}: ${meta.desc}${pins[i + 1] ? ' (TERKUNCI)' : ''} · Klik: ubah, Klik kanan/Shift+Klik: kunci">${escapeHtml(sh)}</td>`;
      }).join('');
      return `
        <tr>
          <td class="kr-sticky-no">${idx + 1}</td>
          <td class="kr-sticky-name" title="${escapeHtml(s.name)} (${escapeHtml(s.role)})">${escapeHtml(s.shortName)}${modeBadge}</td>
          <td style="font-size:0.66rem;color:#64748b;">${escapeHtml(s.role === 'Pelaksana' ? 'Prw' : s.role)}</td>
          ${tds}
          <td style="font-weight:700;">${m.workDays}</td>
          <td>${m.counts.P}</td>
          <td>${m.counts.S}</td>
          <td style="font-weight:700;color:${m.counts.M >= 7 ? '#b91c1c' : '#166534'};">${m.counts.M}</td>
          <td>${m.counts.CB}</td>
          <td>${m.counts.L}</td>
          <td style="background:#fef9c3;font-weight:700;">${m.counts.LF}</td>
          <td style="font-weight:700;">${m.totalHours}</td>
          <td style="color:${m.selisih > 0 ? '#0f766e' : (m.selisih < 0 ? '#b91c1c' : '#475569')};font-weight:700;">${m.selisih > 0 ? '+' : ''}${m.selisih}</td>
          <td style="background:#e0f2fe;font-weight:800;">${m.extLf}</td>
          <td style="font-weight:800;color:${m.sisaLf === 0 ? '#166534' : '#b45309'};">${m.sisaLf}</td>
          <td style="color:#475569;">${m.weekendWork}</td>
        </tr>
      `;
    }).join('');

    const covRow = (label, key, reqKey) => `
      <tr>
        <td colspan="3" class="kr-sticky-no" style="left:0;text-align:right;padding-right:8px;font-weight:800;background:#f8fafc;">${label}</td>
        ${cov.map(c => {
      const val = c[key];
      const req = c[reqKey];
      const cls = val >= req ? 'kr-cov-ok' : (req - val === 1 ? 'kr-cov-warn' : 'kr-cov-bad');
      return `<td class="${cls}" title="Tgl ${c.day}: ${val} / target ${req}">${val}</td>`;
    }).join('')}
        <td colspan="12" style="background:#f8fafc;font-size:0.66rem;color:#64748b;"></td>
      </tr>
    `;

    const holidayListEntries = Object.keys(state.holidayNotes || {})
      .map(d => parseInt(d, 10))
      .filter(d => Number.isFinite(d) && d >= 1 && d <= ws.daysInMonth && state.holidayNotes[d])
      .sort((a, b) => a - b)
      .map(d => {
        const isCB = state.cbDays.has(d);
        const badgeStyle = isCB
          ? 'background:#dbeafe;color:#1e40af;border:1px solid #93c5fd;'
          : 'background:#fee2e2;color:#b91c1c;border:1px solid #fca5a5;';
        return `<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:0.72rem;${badgeStyle}"><b>${d} ${ws.dayNames[d - 1]}</b>: ${escapeHtml(state.holidayNotes[d])} (${isCB ? 'CB' : 'Libur Nasional'})</span>`;
      });

    return `
      <div class="kr-paint-bar">
        <strong style="margin-right:4px;">Mode Klik Sel:</strong> ${paintButtons}
        <span style="margin-left:auto;font-size:0.72rem;color:#64748b;">Klik kanan / Shift+Klik sel untuk kunci (titik hitam •) · Klik tanggal untuk ubah Kerja / Libur / CB</span>
      </div>
      <div class="kr-table-wrap">
        <table class="kr-table">
          <thead>
            <tr>
              <th rowspan="2" class="kr-sticky-no">No</th>
              <th rowspan="2" class="kr-sticky-name">Nama Perawat</th>
              <th rowspan="2">Jab</th>
              ${dayRow1.join('')}
              <th rowspan="2" title="Total Hari Kerja Efektif">HK</th>
              <th rowspan="2">P</th>
              <th rowspan="2">S</th>
              <th rowspan="2">M</th>
              <th rowspan="2">CB</th>
              <th rowspan="2">L</th>
              <th rowspan="2">LF</th>
              <th rowspan="2">Jam</th>
              <th rowspan="2">Selisih</th>
              <th rowspan="2" title="ROUNDUP(Selisih / ${state.params.lfDivisor}, 0)">Ext LF</th>
              <th rowspan="2">Sisa LF</th>
              <th rowspan="2" title="Jumlah jaga Sabtu/Minggu">Sb/Mg</th>
            </tr>
            <tr>${dayRow2.join('')}</tr>
          </thead>
          <tbody>
            ${staffRows}
            ${covRow('∑ Pagi (P)', 'P', 'reqP')}
            ${covRow('∑ Siang (S)', 'S', 'reqS')}
            ${covRow('∑ Malam (M)', 'M', 'reqM')}
          </tbody>
        </table>
      </div>
      <div style="margin-top:8px;padding:8px 10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:9px;display:flex;flex-direction:column;gap:6px;">
        <div style="font-size:0.73rem;color:#334155;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;">
          <span><b>Tanggal Merah &amp; Cuti Bersama (${ws.monthLabel})</b>${state.holidaySource ? ` · Sumber: <i>${escapeHtml(state.holidaySource)}</i>` : ''}</span>
          <span style="font-size:0.7rem;color:#64748b;">Cuti Bersama: <b>${ws.cbCount} hari</b></span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${holidayListEntries.length > 0 ? holidayListEntries.join('') : '<span style="font-size:0.72rem;color:#64748b;">Tidak ada hari libur nasional atau cuti bersama pada bulan ini.</span>'}
        </div>
      </div>
      <div style="margin-top:8px;font-size:0.74rem;color:#64748b;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;">
        <span>Rumus terbaru Ruang Kakap: <b>Jam Konsensus = ${ws.targetHK} × 8,5 = ${ws.konsHours} jam</b> · <b>EXT LF = ROUNDUP(Selisih / ${state.params.lfDivisor}, 0)</b></span>
        <span>${issues.filter(x => x.level === 'error').length === 0 ? '✅ Tidak ada konflik kritis' : `⚠️ ${issues.filter(x => x.level === 'error').length} konflik kritis (lihat tab Audit)`}</span>
      </div>
    `;
  }

  function renderRequestsView() {
    const parsedRows = state.parsedRequests.map((r, idx) => {
      const meta = SHIFT_META[r.shift] || SHIFT_META[''];
      return `
        <tr>
          <td style="text-align:center;"><input type="checkbox" data-req-idx="${idx}" ${r.approved ? 'checked' : ''} /></td>
          <td><b>${escapeHtml(r.staffName)}</b></td>
          <td style="text-align:center;">Tgl ${r.day}</td>
          <td style="text-align:center;"><span style="display:inline-block;padding:2px 8px;border-radius:6px;font-weight:800;background:${meta.bg};color:${meta.fg};border:1px solid ${meta.border};">${escapeHtml(r.shift)}</span></td>
          <td style="font-size:0.72rem;color:#64748b;">${escapeHtml(r.raw)}</td>
        </tr>
      `;
    }).join('');

    return `
      <div style="display:grid;grid-template-columns:1fr;gap:12px;">
        <div>
          <label style="font-weight:700;font-size:0.82rem;display:block;margin-bottom:6px;">Tempel Pesan Request Jadwal dari WhatsApp</label>
          <textarea id="krWaInput" rows="7" style="width:100%;padding:10px;border:1px solid #cbd5e1;border-radius:10px;font-family:inherit;font-size:0.8rem;" placeholder="Contoh format bebas:&#10;1. Bernado&#10;23 malam&#10;24, 25, 26, 27 L&#10;28 P&#10;2. Monik&#10;tgl 24-29 libur, tgl 30 dns malam&#10;3. Tia&#10;tgl 29-30 libur"></textarea>
          <div class="kr-toolbar" style="margin-top:8px;">
            <button type="button" class="btn btn-primary btn-sm" id="krBtnParseWa">Parse Request WhatsApp</button>
            <button type="button" class="btn btn-secondary btn-sm" id="krBtnFillSample">Isi Contoh Request Des 2026</button>
          </div>
        </div>
        ${state.parsedRequests.length > 0 ? `
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;flex-wrap:wrap;gap:8px;">
              <strong style="font-size:0.84rem;">Hasil Parsing (${state.parsedRequests.length} permintaan ditemukan)</strong>
              <button type="button" class="btn btn-primary btn-sm" id="krBtnApplyWa">Terapkan &amp; Kunci (Pin) yang Dicentang</button>
            </div>
            <div class="kr-table-wrap">
              <table class="kr-pref-table">
                <thead><tr><th style="width:40px;text-align:center;">Acc</th><th>Perawat</th><th style="width:75px;text-align:center;">Tanggal</th><th style="width:70px;text-align:center;">Shift</th><th>Potongan Teks Asli</th></tr></thead>
                <tbody>${parsedRows}</tbody>
              </table>
            </div>
          </div>
        ` : `<div style="font-size:0.78rem;color:#64748b;">Belum ada hasil parsing. Tempel teks WA lalu klik <b>Parse Request WhatsApp</b>.</div>`}
      </div>
    `;
  }

  function renderModView(ws) {
    const mod = state.modData;
    const savedList = getSavedModMonths();
    const mismatch = mod && mod.detectedMonthKey && mod.detectedMonthKey !== ws.key;
    const showDropzone = !mod || state.showModUploadOverride;
    const entryRows = mod && Array.isArray(mod.entries) ? mod.entries.map((item, idx) => {
      const meta = SHIFT_META[item.shift] || SHIFT_META[''];
      const dayLabel = item.day >= 1 && item.day <= ws.daysInMonth ? `${item.day} (${ws.dayNames[item.day - 1]})` : `Tgl ${item.day}`;
      return `
        <tr>
          <td style="text-align:center;"><input type="checkbox" data-mod-idx="${idx}" ${item.approved ? 'checked' : ''} ${item.staffId ? '' : 'disabled'} /></td>
          <td><b>${escapeHtml(item.staffName)}</b>${item.staffId ? '' : ' <span style="font-size:0.68rem;color:#b91c1c;">(belum cocok)</span>'}<div style="font-size:0.68rem;color:#64748b;">${escapeHtml(item.rawName || '')}</div></td>
          <td style="text-align:center;">${escapeHtml(item.room || 'KAKAP')}</td>
          <td style="text-align:center;font-weight:700;">${escapeHtml(dayLabel)}</td>
          <td style="text-align:center;"><span style="display:inline-block;padding:2px 8px;border-radius:6px;font-weight:800;background:${meta.bg};color:${meta.fg};border:1px solid ${meta.border};">${escapeHtml(item.shift)}</span></td>
        </tr>
      `;
    }).join('') : '';

    return `
      <div style="display:grid;grid-template-columns:1fr;gap:12px;">
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
            <div>
              <h4 style="margin:0;font-size:0.95rem;">Slot File MoD / Supervisi Keperawatan</h4>
              <p style="margin:2px 0 0;font-size:0.78rem;color:#64748b;">
                Cukup unggah sekali per bulan — otomatis tersimpan di memori browser sehingga tidak perlu unggah ulang.
              </p>
            </div>
            ${mod && !state.showModUploadOverride ? `<button type="button" class="btn btn-secondary btn-sm" id="krBtnReplaceMod">Ganti File MoD</button>` : ''}
          </div>
          ${showDropzone ? `
            <div class="kr-dropzone" id="krModDropzone">
              <input type="file" id="krModFileInput" accept=".xlsx,.xls,.csv,.tsv" style="display:none;" />
              <div style="font-weight:800;color:#0f172a;font-size:0.86rem;">Klik untuk pilih file MoD (.xlsx / .xls / .csv) atau seret ke sini</div>
              <div style="font-size:0.74rem;color:#64748b;margin-top:4px;">Contoh: <i>JADWAL DINAS SUPERVISI KEPERAWATAN — BULAN : JANUARI 2027</i></div>
            </div>
          ` : ''}
        </div>

        ${mod ? `
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px;padding:8px 10px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="font-size:0.72rem;font-weight:800;color:#166534;">Tersimpan di memori</span>
                <span class="kr-mod-badge">${escapeHtml(mod.fileName)}</span>
                ${mod.detectedMonthLabel ? `<span style="font-size:0.76rem;color:#475569;">Bulan: <b>${escapeHtml(mod.detectedMonthLabel)}</b></span>` : ''}
                <span style="font-size:0.76rem;color:#475569;"><b>${mod.entries.length}</b> jadwal Kakap</span>
              </div>
              <div class="kr-toolbar">
                ${mod.entries.length > 0 ? `<button type="button" class="btn btn-primary btn-sm" id="krBtnApplyMod">Terapkan &amp; Kunci (Pin) ke Roster</button>` : ''}
                <button type="button" class="btn btn-secondary btn-sm" id="krBtnClearMod">Hapus</button>
              </div>
            </div>
            ${mismatch ? `<div class="kr-mod-warn">Perhatian: bulan pada file MoD (<b>${escapeHtml(mod.detectedMonthLabel)}</b>) berbeda dengan periode roster aktif (<b>${escapeHtml(ws.monthLabel)}</b>). Pastikan periode di atas sudah sesuai sebelum menerapkan.</div>` : ''}
            ${mod.entries.length > 0 ? `
              <div class="kr-table-wrap">
                <table class="kr-pref-table">
                  <thead><tr><th style="width:40px;text-align:center;">Acc</th><th>Perawat Kakap</th><th style="width:100px;text-align:center;">Ruangan</th><th style="width:100px;text-align:center;">Tanggal</th><th style="width:70px;text-align:center;">Shift</th></tr></thead>
                  <tbody>${entryRows}</tbody>
                </table>
              </div>
            ` : `<div style="font-size:0.78rem;color:#64748b;">Tidak ada baris Ruang Kakap yang ditemukan pada file ini.</div>`}
          </div>
        ` : `<div style="font-size:0.78rem;color:#64748b;">Belum ada file MoD yang tersimpan untuk periode <b>${escapeHtml(ws.monthLabel)}</b>.</div>`}

        ${savedList.length > 0 ? `
          <div style="border-top:1px solid #e2e8f0;padding-top:10px;">
            <div style="font-size:0.75rem;font-weight:700;color:#475569;margin-bottom:6px;">Arsip File MoD Tersimpan di Memori (${savedList.length})</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${savedList.map(item => `
                <button type="button" class="kr-subtab ${item.monthKey === ws.key ? 'is-active' : ''}" data-open-mod-month="${item.monthKey}" style="font-size:0.72rem;padding:4px 10px;">
                  ${escapeHtml(item.label)} (${item.data.entries.length})
                </button>
              `).join('')}
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderPrefsView() {
    const rows = state.staff.map(s => {
      const p = state.prefs[s.id] || {};
      return `
        <tr>
          <td><b>${escapeHtml(s.shortName)}</b><div style="font-size:0.68rem;color:#64748b;">${escapeHtml(s.nip || '')} ${s.gol ? '· ' + escapeHtml(s.gol) : ''}</div></td>
          <td>
            <select data-pref-sid="${s.id}" data-pref-key="mode" style="padding:4px 6px;border-radius:6px;border:1px solid #cbd5e1;font-size:0.76rem;">
              <option value="shift" ${p.mode === 'shift' ? 'selected' : ''}>Aktif Shift</option>
              <option value="karu" ${p.mode === 'karu' ? 'selected' : ''}>KaRu (P + 2S)</option>
              <option value="katim1" ${p.mode === 'katim1' ? 'selected' : ''}>KaTim I (P + 3M)</option>
              <option value="katim2" ${p.mode === 'katim2' ? 'selected' : ''}>KaTim II (Full P)</option>
              <option value="cm" ${p.mode === 'cm' ? 'selected' : ''}>Cuti Melahirkan (CM)</option>
            </select>
          </td>
          <td style="text-align:center;"><input type="number" min="0" max="12" value="${p.maxM ?? 6}" data-pref-sid="${s.id}" data-pref-key="maxM" style="width:52px;padding:4px;border:1px solid #cbd5e1;border-radius:6px;text-align:center;" /></td>
          <td style="text-align:center;"><input type="checkbox" ${p.preferMorning ? 'checked' : ''} data-pref-sid="${s.id}" data-pref-key="preferMorning" /></td>
          <td style="text-align:center;"><input type="checkbox" ${p.avoidP ? 'checked' : ''} data-pref-sid="${s.id}" data-pref-key="avoidP" /></td>
          <td style="text-align:center;"><input type="checkbox" ${p.avoidS ? 'checked' : ''} data-pref-sid="${s.id}" data-pref-key="avoidS" /></td>
          <td style="text-align:center;"><input type="checkbox" ${p.noSP !== false ? 'checked' : ''} data-pref-sid="${s.id}" data-pref-key="noSP" /></td>
          <td style="text-align:center;"><input type="checkbox" ${p.avoidFriNightSat ? 'checked' : ''} data-pref-sid="${s.id}" data-pref-key="avoidFriNightSat" /></td>
        </tr>
      `;
    }).join('');

    return `
      <p style="margin:0 0 8px;font-size:0.78rem;color:#64748b;">
        Atur pola per perawat (disimpan otomatis). Contoh dari riwayat: <b>Ruqayyah</b> bisa dikurangi <b>Maks M</b> bila perlu; <b>Stepanny</b> centang <b>Hindari Pagi</b> atau <b>Hindari S→P</b>; <b>Nur Rahmah &amp; Yuni</b> diberi <b>Ramah Pagi</b>; <b>Rina</b> (kuliah) bisa centang <b>Hindari Jm M / Sb</b>.
      </p>
      <div class="kr-table-wrap">
        <table class="kr-pref-table">
          <thead>
            <tr>
              <th>Perawat</th>
              <th>Pola Peran</th>
              <th style="text-align:center;">Maks M</th>
              <th style="text-align:center;">Ramah Pagi</th>
              <th style="text-align:center;">Hindari Pagi</th>
              <th style="text-align:center;">Hindari Sore</th>
              <th style="text-align:center;">Hindari S→P</th>
              <th style="text-align:center;">Hindari Jm M / Sb</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  function renderAuditView(ws, issues) {
    const errors = issues.filter(i => i.level === 'error');
    const warns = issues.filter(i => i.level === 'warn');

    const fairnessRows = state.staff.filter(s => (state.prefs[s.id]?.mode) !== 'cm').map(s => {
      const m = calcStaffMetrics(s.id, ws.konsHours);
      return `
        <tr>
          <td><b>${escapeHtml(s.shortName)}</b></td>
          <td style="text-align:center;">${m.counts.P}</td>
          <td style="text-align:center;">${m.counts.S}</td>
          <td style="text-align:center;font-weight:700;">${m.counts.M}</td>
          <td style="text-align:center;">${m.weekendWork}</td>
          <td style="text-align:right;">${m.totalHours}</td>
          <td style="text-align:right;font-weight:700;">${m.selisih > 0 ? '+' : ''}${m.selisih}</td>
          <td style="text-align:center;">${m.extLf} / ${m.counts.LF}</td>
        </tr>
      `;
    }).join('');

    const prevInfo = getPrevMonthInfo();
    const repeatedM = prevInfo.grid ? calcTopRepeatedPairs(state.grid, prevInfo.grid, 'M') : [];
    const repeatedS = prevInfo.grid ? calcTopRepeatedPairs(state.grid, prevInfo.grid, 'S') : [];

    return `
      <div style="display:grid;grid-template-columns:1fr;gap:14px;">
        <div>
          <h4 style="margin:0 0 8px;font-size:0.9rem;">Temuan Konflik &amp; Kuota (${errors.length} kritis, ${warns.length} peringatan)</h4>
          ${issues.length === 0
        ? '<div class="kr-audit-item" style="background:#f0fdf4;border-color:#bbf7d0;color:#166534;">✅ Seluruh transisi shift dan kuota harian aman tanpa pelanggaran.</div>'
        : issues.slice(0, 60).map(it => `<div class="kr-audit-item is-${it.level}"><b>${escapeHtml(it.staff)}</b>: ${escapeHtml(it.msg)}</div>`).join('')}
        </div>
        ${prevInfo.grid ? `
          <div>
            <h4 style="margin:0 0 6px;font-size:0.9rem;">Evaluasi Acak Pasangan vs ${escapeHtml(prevInfo.label)} (${escapeHtml(prevInfo.source)})</h4>
            <p style="margin:0 0 6px;font-size:0.78rem;color:#64748b;">Pasangan yang sama-sama berjaga <b>Malam (M)</b> terulang: <b>${repeatedM.length}</b> pasangan · <b>Siang (S)</b> terulang: <b>${repeatedS.length}</b> pasangan. Klik <b>Acak Pasangan</b> untuk mencari kombinasi rotasi yang lebih segar.</p>
          </div>
        ` : ''}
        <div>
          <h4 style="margin:0 0 8px;font-size:0.9rem;">Evaluasi Keadilan Beban Kerja</h4>
          <div class="kr-table-wrap">
            <table class="kr-pref-table">
              <thead>
                <tr><th>Perawat</th><th style="text-align:center;">P</th><th style="text-align:center;">S</th><th style="text-align:center;">M</th><th style="text-align:center;">Jaga Sb/Mg</th><th style="text-align:right;">Jam</th><th style="text-align:right;">Selisih</th><th style="text-align:center;">Ext LF / Terpakai</th></tr>
              </thead>
              <tbody>${fairnessRows}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function canAccessRoster() {
    if (!window.KakapPortalAuth || typeof window.KakapPortalAuth.canAccessRosterDinas !== 'function') {
      return true; // kompatibilitas uji Node tanpa portal_auth.js
    }
    return Boolean(window.KakapPortalAuth.canAccessRosterDinas());
  }

  function render() {
    const root = document.getElementById('tabRosterDinas');
    if (!root) return;
    if (!canAccessRoster()) {
      root.innerHTML = '';
      return;
    }
    renderStylesOnce();

    const ws = getWorkdayStats();
    const cov = calcDailyCoverage();
    const issues = runAudit();
    const errCount = issues.filter(x => x.level === 'error').length;
    const activeCount = state.staff.filter(s => (state.prefs[s.id]?.mode) !== 'cm').length;
    const prevInfo = getPrevMonthInfo();
    const carryLabel = prevInfo.grid ? `${prevInfo.label} (${prevInfo.source})` : 'belum ada data bulan lalu';

    root.innerHTML = `
      <div class="kr-wrap">
        <div class="kr-card">
          <div class="kr-head">
            <div>
              <h2 class="kr-title">Pembuatan Roster Dinas — Ruang Kakap</h2>
              <p class="kr-sub">Pola diselaraskan dengan riwayat 12 bulan (EG2 → Kakap Des 2026) · Pembagi LF terbaru: <b>ROUNDUP(Selisih / ${state.params.lfDivisor}, 0)</b> · Lanjutan otomatis: <b>${state.params.useCarryOver ? escapeHtml(carryLabel) : 'Nonaktif'}</b></p>
            </div>
            <div class="kr-toolbar">
              <input type="month" id="krMonthPicker" value="${ws.key}" style="padding:6px 10px;border:1px solid #cbd5e1;border-radius:8px;font-family:inherit;font-size:0.82rem;font-weight:700;" />
              <button type="button" class="btn btn-primary btn-sm" id="krBtnGenerate">Generate Otomatis</button>
              <button type="button" class="btn btn-secondary btn-sm" id="krBtnShuffle" title="Acak ulang pasangan dinas agar berbeda dari bulan lalu">Acak Pasangan</button>
              <button type="button" class="btn btn-secondary btn-sm" id="krBtnResetRoster" style="color:#be123c;border-color:#fda4af;" title="Kosongkan seluruh jadwal bulan ini (file MoD &amp; libur nasional tetap tersimpan)">Reset Roster</button>
              <button type="button" class="btn btn-secondary btn-sm" id="krBtnSyncHolidays" title="Cari hari libur nasional &amp; cuti bersama terbaru dari internet">${state.holidayLoading ? 'Mencari Libur...' : 'Cek Libur Online'}</button>
              <button type="button" class="btn btn-secondary btn-sm" id="krBtnSaveDraft">Simpan Draft</button>
              <button type="button" class="btn btn-secondary btn-sm" id="krBtnExportExcel">Unduh Excel (.xlsx)</button>
              <button type="button" class="btn btn-secondary btn-sm" id="krBtnCopyWa">Salin WA</button>
              <button type="button" class="btn btn-secondary btn-sm" id="krBtnLoadDec" title="Muat jadwal resmi Desember 2026 sebagai pembanding">Ref. Des 2026</button>
            </div>
          </div>

          <div class="kr-params">
            <label class="kr-field">Pagi Hari Kerja <input type="number" id="krParamPWk" min="1" max="15" value="${state.params.targetPWeekday}" /></label>
            <label class="kr-field">Pagi Libur/Wknd <input type="number" id="krParamPWd" min="1" max="15" value="${state.params.targetPWeekend}" /></label>
            <label class="kr-field">Siang Harian <input type="number" id="krParamS" min="1" max="10" value="${state.params.targetS}" /></label>
            <label class="kr-field">Malam Harian <input type="number" id="krParamM" min="1" max="10" value="${state.params.targetM}" /></label>
            <label class="kr-field">Pembagi LF (Jam) <input type="number" id="krParamDiv" min="4" max="12" value="${state.params.lfDivisor}" /></label>
            <label class="kr-field">Carry-Over Bln Lalu
              <select id="krParamCarry">
                <option value="1" ${state.params.useCarryOver ? 'selected' : ''}>Aktif (${escapeHtml(prevInfo.grid ? prevInfo.label : 'otomatis')})</option>
                <option value="0" ${!state.params.useCarryOver ? 'selected' : ''}>Nonaktif</option>
              </select>
            </label>
          </div>

          <div class="kr-subtabs">
            <button type="button" class="kr-subtab ${state.subTab === 'matrix' ? 'is-active' : ''}" data-subtab="matrix">Matriks Roster (${ws.monthLabel})</button>
            <button type="button" class="kr-subtab ${state.subTab === 'requests' ? 'is-active' : ''}" data-subtab="requests">Request WhatsApp</button>
            <button type="button" class="kr-subtab ${state.subTab === 'mod' ? 'is-active' : ''}" data-subtab="mod">File MoD ${state.modData && state.modData.entries?.length ? `(${state.modData.entries.length})` : ''}</button>
            <button type="button" class="kr-subtab ${state.subTab === 'prefs' ? 'is-active' : ''}" data-subtab="prefs">Preferensi Staf (${state.staff.length})</button>
            <button type="button" class="kr-subtab ${state.subTab === 'audit' ? 'is-active' : ''}" data-subtab="audit">Audit &amp; Keadilan ${errCount > 0 ? `(${errCount})` : ''}</button>
          </div>
        </div>

        <div class="kr-kpi-row">
          <div class="kr-kpi"><div class="kr-kpi-label">Hari Kerja Efektif</div><div class="kr-kpi-val">${ws.targetHK} hari</div></div>
          <div class="kr-kpi"><div class="kr-kpi-label">Jam Konsensus (KaRu)</div><div class="kr-kpi-val">${ws.konsHours} jam</div></div>
          <div class="kr-kpi"><div class="kr-kpi-label">Perawat Aktif / CM</div><div class="kr-kpi-val">${activeCount} / ${state.staff.length - activeCount}</div></div>
          <div class="kr-kpi"><div class="kr-kpi-label">Cuti Bersama / Libur</div><div class="kr-kpi-val">${ws.cbCount} CB · ${ws.offNonCbCount} L</div></div>
          <div class="kr-kpi"><div class="kr-kpi-label">Status Audit</div><div class="kr-kpi-val" style="color:${errCount === 0 ? '#059669' : '#be123c'};">${errCount === 0 ? 'Aman' : `${errCount} Kritis`}</div></div>
        </div>

        <div class="kr-card">
          ${state.subTab === 'matrix' ? renderMatrixView(ws, cov, issues)
        : state.subTab === 'requests' ? renderRequestsView()
          : state.subTab === 'mod' ? renderModView(ws)
            : state.subTab === 'prefs' ? renderPrefsView()
              : renderAuditView(ws, issues)}
        </div>
      </div>
    `;

    bindEvents(root);
  }

  function bindEvents(root) {
    root.querySelector('#krMonthPicker')?.addEventListener('change', (e) => {
      initEmptyMonth(e.target.value, true);
      render();
      syncHolidaysFromInternet(e.target.value, false);
    });
    root.querySelector('#krBtnGenerate')?.addEventListener('click', generateRoster);
    root.querySelector('#krBtnShuffle')?.addEventListener('click', () => {
      state.params.shuffleSalt = (parseInt(state.params.shuffleSalt, 10) || 0) + 1;
      generateRoster();
    });
    root.querySelector('#krBtnResetRoster')?.addEventListener('click', () => {
      const ws = parseMonthKey(state.monthKey);
      const ok = typeof window.confirm === 'function'
        ? window.confirm(`Reset roster ${ws.monthLabel}?\n\nSeluruh sel jadwal dan draft bulan ini akan dikosongkan. File MoD dan kalender libur nasional tetap tersimpan.`)
        : true;
      if (!ok) return;
      try {
        localStorage.removeItem(STORAGE_DRAFT_PREFIX + ws.key);
      } catch (_) { }
      state.staff.forEach(s => {
        state.grid[s.id] = Array(ws.daysInMonth).fill('');
        state.pins[s.id] = {};
      });
      state.params.shuffleSalt = 0;
      render();
      toast(`Roster ${ws.monthLabel} berhasil direset.`, 'info');
    });
    root.querySelector('#krBtnSyncHolidays')?.addEventListener('click', () => syncHolidaysFromInternet(state.monthKey, true));
    root.querySelector('#krBtnSaveDraft')?.addEventListener('click', () => saveDraft(false));
    root.querySelector('#krBtnExportExcel')?.addEventListener('click', exportExcel);
    root.querySelector('#krBtnCopyWa')?.addEventListener('click', copyWaSummary);
    root.querySelector('#krBtnLoadDec')?.addEventListener('click', () => loadDecemberReference(true));

    const bindNum = (id, key) => {
      root.querySelector(id)?.addEventListener('change', (e) => {
        state.params[key] = Math.max(1, parseInt(e.target.value, 10) || state.params[key]);
        saveDraft(true);
        render();
      });
    };
    bindNum('#krParamPWk', 'targetPWeekday');
    bindNum('#krParamPWd', 'targetPWeekend');
    bindNum('#krParamS', 'targetS');
    bindNum('#krParamM', 'targetM');
    bindNum('#krParamDiv', 'lfDivisor');
    root.querySelector('#krParamCarry')?.addEventListener('change', (e) => {
      state.params.useCarryOver = e.target.value === '1';
      saveDraft(true);
      render();
    });

    root.querySelectorAll('.kr-subtab').forEach(btn => {
      btn.addEventListener('click', () => {
        state.subTab = btn.dataset.subtab;
        render();
      });
    });

    root.querySelectorAll('.kr-paint-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activePaint = btn.dataset.paint;
        render();
      });
    });

    // Toggle hari Kerja -> Libur -> Cuti Bersama
    root.querySelectorAll('.kr-day-hdr').forEach(th => {
      th.addEventListener('click', () => {
        const d = parseInt(th.dataset.toggleDay, 10);
        if (state.cbDays.has(d)) {
          state.cbDays.delete(d);
          state.nonWorkdays.delete(d);
        } else if (state.nonWorkdays.has(d)) {
          state.cbDays.add(d);
        } else {
          state.nonWorkdays.add(d);
        }
        saveDraft(true);
        render();
      });
    });

    // Klik sel roster
    root.querySelectorAll('.kr-cell').forEach(td => {
      td.addEventListener('click', (e) => {
        const sid = td.dataset.sid;
        const d = parseInt(td.dataset.day, 10);
        if (e.shiftKey) {
          if (!state.pins[sid]) state.pins[sid] = {};
          state.pins[sid][d] = !state.pins[sid][d];
        } else if (state.activePaint === 'CYCLE') {
          const cur = state.grid[sid][d - 1] || '';
          const next = SHIFT_CYCLE[(SHIFT_CYCLE.indexOf(cur) + 1) % SHIFT_CYCLE.length];
          state.grid[sid][d - 1] = next;
        } else {
          state.grid[sid][d - 1] = state.activePaint;
        }
        saveDraft(true);
        render();
      });
      td.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const sid = td.dataset.sid;
        const d = parseInt(td.dataset.day, 10);
        if (!state.pins[sid]) state.pins[sid] = {};
        state.pins[sid][d] = !state.pins[sid][d];
        saveDraft(true);
        render();
      });
    });

    // Tab Request WA
    root.querySelector('#krBtnParseWa')?.addEventListener('click', () => {
      const txt = root.querySelector('#krWaInput')?.value || '';
      state.parsedRequests = parseWhatsAppRequests(txt);
      render();
      toast(`${state.parsedRequests.length} permintaan berhasil dikenali.`, 'info');
    });
    root.querySelector('#krBtnFillSample')?.addEventListener('click', () => {
      const inp = root.querySelector('#krWaInput');
      if (inp) {
        inp.value = [
          'Request Januari 2027:',
          '1. Bernado',
          '1 L, 2 L, 3 L',
          '2. Tia',
          'tgl 29-30 libur',
          '3. Monik',
          'tgl 24-29 libur, tgl 30 dns malam',
          '4. Nissa',
          'tgl 2,3,4 libur tgl 5 dinas siang'
        ].join('\n');
      }
    });
    root.querySelectorAll('input[data-req-idx]').forEach(cb => {
      cb.addEventListener('change', (e) => {
        const idx = parseInt(e.target.dataset.reqIdx, 10);
        if (state.parsedRequests[idx]) state.parsedRequests[idx].approved = e.target.checked;
      });
    });
    root.querySelector('#krBtnApplyWa')?.addEventListener('click', applyParsedRequests);

    // Tab File MoD
    const dropzone = root.querySelector('#krModDropzone');
    const fileInput = root.querySelector('#krModFileInput');
    if (dropzone && fileInput) {
      dropzone.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) handleModFileUpload(f);
      });
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('is-dragover');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('is-dragover');
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) handleModFileUpload(f);
      });
    }
    root.querySelectorAll('input[data-mod-idx]').forEach(cb => {
      cb.addEventListener('change', (e) => {
        const idx = parseInt(e.target.dataset.modIdx, 10);
        if (state.modData && state.modData.entries && state.modData.entries[idx]) {
          state.modData.entries[idx].approved = e.target.checked;
          saveModData();
        }
      });
    });
    root.querySelector('#krBtnApplyMod')?.addEventListener('click', applyModEntries);
    root.querySelector('#krBtnClearMod')?.addEventListener('click', clearModData);
    root.querySelector('#krBtnReplaceMod')?.addEventListener('click', () => {
      state.showModUploadOverride = true;
      render();
    });
    root.querySelectorAll('[data-open-mod-month]').forEach(btn => {
      btn.addEventListener('click', () => {
        const mk = btn.dataset.openModMonth;
        if (mk && mk !== state.monthKey) {
          initEmptyMonth(mk, true);
          state.subTab = 'mod';
          render();
        }
      });
    });

    // Tab Preferensi
    root.querySelectorAll('[data-pref-sid]').forEach(el => {
      el.addEventListener('change', (e) => {
        const sid = e.target.dataset.prefSid;
        const key = e.target.dataset.prefKey;
        if (!state.prefs[sid]) state.prefs[sid] = {};
        if (e.target.type === 'checkbox') state.prefs[sid][key] = e.target.checked;
        else if (e.target.type === 'number') state.prefs[sid][key] = Math.max(0, parseInt(e.target.value, 10) || 0);
        else state.prefs[sid][key] = e.target.value;
        savePrefs();
      });
    });
  }

  async function init() {
    if (!canAccessRoster()) {
      const root = document.getElementById('tabRosterDinas');
      if (root) root.innerHTML = '';
      return;
    }
    if (!state.initialized) {
      state.initialized = true;
      try {
        const res = await fetch('jadwal_dinas_data.json?v=20261221', { cache: 'no-store' });
        if (res.ok) {
          state.refData = await res.json();
          state.staff = (state.refData.staff || []).map(s => ({
            id: s.id,
            name: s.name,
            shortName: s.shortName || s.name,
            nip: s.nip || '',
            gol: s.gol || '',
            role: s.role || 'Pelaksana',
            group: s.group || 'PERAWAT',
            note: s.note || ''
          }));
        }
      } catch (_) { }
      if (!state.staff.length) {
        state.staff = DEFAULT_KAKAP_STAFF.slice();
      }
      loadPrefs();
      initEmptyMonth('2027-01', true);
      syncHolidaysFromInternet('2027-01', false);
    }
    render();
  }

  window.RosterDinasModule = {
    init,
    render,
    generateRoster,
    exportExcel,
    parseWhatsAppRequests,
    parseModRowsMatrix,
    handleModFileUpload,
    getState: () => state
  };
})(window);

