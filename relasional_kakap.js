/**
 * ============================================================================
 * MENU PENCATATAN RELASIONAL & ANALITIK UNIT — RUANG KAKAP
 * RSUD dr. Soedarso Pontianak
 * ============================================================================
 * 4 Tabel Relasional Terstruktur (Zero-Duplication):
 *   1. Master_Bed              (41 Bed: Kakap 1,5,6,7 Laki-laki; Kakap 2,3,4,8,10 Perempuan;
 *                               Kakap 9 Non-Aktif/Rusak; Bed 41 Isolasi)
 *   2. Registrasi_Pasien       (Episode rawat aktif & keluar — mutasi 1-klik + validasi gender)
 *   3. Log_Shift_Handover      (SBAR terstruktur + checklist Pending/Selesai 1-klik)
 *   4. Sensus_Harian_Otomatis  (Penguncian sensus shift & rasio beban kerja perawat)
 * ============================================================================
 */

(function () {
  'use strict';

  const DB_STORAGE_KEY = 'kakap_relasional_db_v2_kosong';
  const LEGACY_DB_STORAGE_KEY = 'kakap_relasional_db_v1';
  const GAS_URL_STORAGE_KEY = 'kakap_relasional_gas_url_v1';
  const SHIFT_OVERRIDE_KEY = 'kakap_relasional_shift_masuk_v1';
  const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

  function getShiftOverrides() {
    try { return JSON.parse(localStorage.getItem(SHIFT_OVERRIDE_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function cycleNewPatientShift(epId) {
    loadDb();
    const ep = db.episodes.find(e => e.ID_Episode === epId);
    if (!ep) return;
    const order = ['Pagi', 'Sore', 'Malam'];
    const nextSh = order[(order.indexOf(ep.Shift_Masuk || 'Pagi') + 1) % order.length];
    ep.Shift_Masuk = nextSh;
    const ov = getShiftOverrides();
    ov[`${ep.Bed_Saat_Ini}|${toIsoDateOnly(ep.Tgl_Jam_Masuk)}`] = nextSh;
    try { localStorage.setItem(SHIFT_OVERRIDE_KEY, JSON.stringify(ov)); } catch (e) {}
    saveDb();
    renderMainTab();
    if (typeof showToast === 'function') showToast(`Shift masuk Bed ${ep.Bed_Saat_Ini} diubah ke Shift ${nextSh}.`, 'info');
  }

  let subTab = 'bedmap'; // bedmap | handover | analytics | tables
  let db = null;
  let lastCloudSyncAt = '';

  function getGasUrl() {
    try { return String(localStorage.getItem(GAS_URL_STORAGE_KEY) || '').trim(); } catch (e) { return ''; }
  }
  function setGasUrl(url) {
    try {
      const clean = String(url || '').trim();
      if (clean) localStorage.setItem(GAS_URL_STORAGE_KEY, clean);
      else localStorage.removeItem(GAS_URL_STORAGE_KEY);
    } catch (e) {}
  }

  async function pushCloudAction(action, payload, opts) {
    const url = getGasUrl();
    if (!url) return null;
    const silent = Boolean(opts && opts.silent);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, payload })
      });
      const json = await res.json();
      if (json && json.ok) {
        lastCloudSyncAt = nowWibStr();
        const msg = json.dailyTabMirrored
          ? `☁️ Tersimpan di 4 Tab Relasional + Tab Harian (${json.dailyTabName})!`
          : `☁️ Tersimpan di 4 Tab Relasional Laporan_Kakap!`;
        if (!silent && typeof showToast === 'function') showToast(msg, 'success');
      } else if (json && json.error) {
        if (!silent && typeof showToast === 'function') showToast('⚠️ Gagal simpan ke Sheets: ' + json.error, 'error');
      }
      return json;
    } catch (err) {
      if (!silent && typeof showToast === 'function') showToast('⚠️ Koneksi Google Sheets terganggu (data aman tersimpan lokal).', 'warning');
      return null;
    }
  }

  async function pullFromCloudSheets(silent) {
    const url = getGasUrl();
    if (!url) return false;
    try {
      const sep = url.includes('?') ? '&' : '?';
      const res = await fetch(`${url}${sep}action=get_state&t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json();
      if (json && json.ok && Array.isArray(json.masterBeds) && json.masterBeds.length) {
        loadDb();
        db.masterBeds = json.masterBeds;
        if (Array.isArray(json.episodes) && json.episodes.length > 0) {
          db.episodes = json.episodes;
          db.logs = Array.isArray(json.logs) ? json.logs : [];
          db.census = Array.isArray(json.census) ? json.census : [];
          if (Array.isArray(json.shiftMutations)) db.shiftMutations = json.shiftMutations;
        } else if (db.episodes.length > 0) {
          // Tab relasional baru masih kosong -> kirim data pasien aktif awal ke Sheets
          await pushCloudAction('seed_bulk', { episodes: db.episodes });
        }
        saveDb();
        lastCloudSyncAt = nowWibStr();
        renderMainTab();
        if (!silent && typeof showToast === 'function') {
          showToast('☁️ Data bersama berhasil ditarik dari Google Sheets Laporan_Kakap!', 'success');
        }
        return true;
      }
    } catch (e) {
      if (!silent && typeof showToast === 'function') showToast('Gagal menarik data dari Google Sheets.', 'error');
    }
    return false;
  }

  function pad2(n) { return String(n).padStart(2, '0'); }
  function nowWibParts() {
    const d = new Date(Date.now() + WIB_OFFSET_MS);
    return {
      y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, day: d.getUTCDate(),
      hh: d.getUTCHours(), mm: d.getUTCMinutes(), ss: d.getUTCSeconds()
    };
  }
  function nowWibStr() {
    const p = nowWibParts();
    return `${p.y}-${pad2(p.m)}-${pad2(p.day)} ${pad2(p.hh)}:${pad2(p.mm)}`;
  }
  function todayWibStr() {
    const p = nowWibParts();
    return `${p.y}-${pad2(p.m)}-${pad2(p.day)}`;
  }
  function toIsoDateOnly(s) {
    const clean = String(s || '').trim();
    const mId = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (mId) return `${mId[3]}-${pad2(mId[2])}-${pad2(mId[1])}`;
    const mIso = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (mIso) return `${mIso[1]}-${mIso[2]}-${mIso[3]}`;
    return '';
  }
  function isSameDateStr(a, b) {
    const da = toIsoDateOnly(a);
    const dbStr = toIsoDateOnly(b);
    return Boolean(da && dbStr && da === dbStr);
  }
  function currentShiftWib() {
    const h = nowWibParts().hh;
    if (h >= 7 && h < 14) return 'Pagi';
    if (h >= 14 && h < 20) return 'Sore';
    return 'Malam';
  }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function makeInitials(fullName) {
    const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'P.';
    return parts.map(p => p.charAt(0).toUpperCase() + '.').join(' ');
  }
  function calcLos(masukStr, keluarStr) {
    const parse = (s) => {
      if (!s) return null;
      const clean = String(s).trim();
      const mId = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      if (mId) return Date.parse(`${mId[3]}-${pad2(mId[2])}-${pad2(mId[1])}T00:00:00+07:00`);
      const iso = clean.replace(' ', 'T');
      return Date.parse(iso.includes('T') ? iso + '+07:00' : iso + 'T00:00:00+07:00');
    };
    const st = parse(masukStr);
    const en = keluarStr ? parse(keluarStr) : Date.now();
    if (!st || Number.isNaN(st)) return 1;
    return Math.max(1, Math.floor((en - st) / 86400000) + 1);
  }
  function getActiveNurseName() {
    if (window.KakapPortalAuth && typeof window.KakapPortalAuth.getCurrentUser === 'function') {
      const u = window.KakapPortalAuth.getCurrentUser();
      if (u) return `${u.shortName} (${u.role})`;
    }
    return 'Perawat Jaga';
  }

  // =========================================================================
  // 1. INISIALISASI 4 TABEL RELASIONAL + SEED DARI DATA ASLI SPREADSHEET
  // =========================================================================
  function buildDefaultMasterBeds() {
    const maleRooms = [1, 5, 6, 7, 9];
    const beds = [];
    let no = 1;
    const ts = nowWibStr();
    for (let k = 1; k <= 10; k++) {
      const tim = k <= 5 ? 'Tim I' : 'Tim II';
      const gender = maleRooms.includes(k) ? 'Laki-laki' : 'Perempuan';
      for (let b = 1; b <= 4; b++) {
        beds.push({
          Bed_ID: `${k}.${b}`,
          No_Bed: no++,
          Kode_Kamar: `Kakap ${k}`,
          Tim: tim,
          Kategori_Gender: gender,
          Status_Operasional: 'Aktif',
          Alasan_NonAktif: '',
          Tgl_Update_Status: ts
        });
      }
    }
    beds.push({
      Bed_ID: 'ISOLASI',
      No_Bed: 41,
      Kode_Kamar: 'Isolasi',
      Tim: 'Tim I',
      Kategori_Gender: 'Isolasi',
      Status_Operasional: 'Aktif',
      Alasan_NonAktif: '',
      Tgl_Update_Status: ts
    });
    return beds;
  }

  function normalizePayer(raw) {
    const s = String(raw || '').toUpperCase();
    if (/BPJS.*1|KELAS\s*1|KLS\s*1|JKN\s*1/.test(s)) return 'BPJS 1';
    if (/BPJS.*2|KELAS\s*2|KLS\s*2|JKN\s*2/.test(s)) return 'BPJS 2';
    if (/BPJS|JKN|PBI|KIS/.test(s)) return 'BPJS 3';
    if (/UMUM|PRIBADI|MANDIRI/.test(s)) return 'Umum';
    return 'Asuransi Lain';
  }

  function seedFromLiveDashboardData(forceOverwriteEpisodes) {
    const appData = (window.state && window.state.data) ? window.state.data : null;
    if (!db) {
      db = {
        masterBeds: buildDefaultMasterBeds(),
        episodes: [],
        logs: [],
        census: [],
        shiftMutations: [],
        seededFromDate: null
      };
    }
    if (!appData || !appData.recentDays) return;
    const dates = Object.keys(appData.recentDays).sort();
    if (!dates.length) return;
    const latestDate = dates[dates.length - 1];
    const prevDate = dates.length >= 2 ? dates[dates.length - 2] : null;
    const prevDay = prevDate ? appData.recentDays[prevDate] : null;
    const prevPatients = (prevDay && Array.isArray(prevDay.patients)) ? prevDay.patients : [];
    const latestUpdatedIso = ((appData.metadata && appData.metadata.lastUpdatedIso) ? appData.metadata.lastUpdatedIso : latestDate) + '|v28';
    if (!forceOverwriteEpisodes && db.episodes.length > 0 && db.seededFromUpdatedIso === latestUpdatedIso) return;

    const latestDay = appData.recentDays[latestDate];
    const pts = (latestDay && Array.isArray(latestDay.patients)) ? latestDay.patients : [];
    const ts = nowWibStr();

    // Pastikan tidak menarik data tersamarkan jika belum terbuka
    const isUnlocked = Boolean(window.state && window.state.role === 'clinical');
    if (!isUnlocked) return;

    // Saat data sensus baru masuk (atau resync), ganti snapshot episode lama agar tidak menumpuk data basi
    if (forceOverwriteEpisodes || db.seededFromUpdatedIso !== latestUpdatedIso) {
      db.episodes = [];
      db.logs = [];
    }

    let seq = 1;
    pts.forEach((p) => {
      if (!p || p.isEmpty) return;
      const isOut = Boolean(p.isDischargedToday || p.dischargeType || /pulang|meninggal|pindah|aps|blpl/i.test(String(p.status || '')));
      const bedId = String(p.bed || '').toUpperCase().trim();
      const bedObj = db.masterBeds.find(b => b.Bed_ID === bedId);
      // Jika bed Kakap 9 ternyata ada pasien asli di spreadsheet, aktifkan bed tersebut otomatis
      if (bedObj && bedObj.Status_Operasional !== 'Aktif' && !isOut) {
        bedObj.Status_Operasional = 'Aktif';
        bedObj.Alasan_NonAktif = '';
      }

      const gender = p.gender === 'L' ? 'Laki-laki' : (p.gender === 'P' ? 'Perempuan' : (bedObj && bedObj.Kategori_Gender !== 'Isolasi' ? bedObj.Kategori_Gender : 'Laki-laki'));
      // Pasien yang sudah pulang/keluar hari ini (BLPL, APS, Pindah, Meninggal) tercatat sebagai episode keluar
      // sehingga bed langsung tampil Kosong Siap Pakai dan masuk perhitungan ALOS/TOI/BTO.
      const statusRawat = !isOut ? 'Dirawat'
        : (p.dischargeType === 'meninggal' ? 'Meninggal'
          : (p.dischargeType === 'aps' ? 'Pulang APS'
            : (p.dischargeType === 'pindah' ? 'Pindah Ruangan' : 'Pulang BLPL')));

      const epId = `EP-${latestDate.replace(/-/g, '')}-${String(seq++).padStart(3, '0')}`;
      const admStr = p.admissionDate && p.admissionDate !== '-' ? p.admissionDate : latestDate;
      // Deteksi otomatis pasien baru masuk pada tanggal tab terbaru + shift masuknya (Pagi / Sore / Malam)
      const isNewToday = isSameDateStr(admStr, latestDate);
      let shiftMasuk = '';
      if (isNewToday) {
        const curMr = String(p.mrNo || '').replace(/\D/g, '');
        const curNm = String(p.name || '').trim().toLowerCase();
        const prevMatch = prevPatients.find(pp => {
          if (!pp || pp.isEmpty) return false;
          const pMr = String(pp.mrNo || '').replace(/\D/g, '');
          if (curMr && curMr.length >= 4 && pMr === curMr) return true;
          return String(pp.bed || '').toUpperCase().trim() === bedId && String(pp.name || '').trim().toLowerCase() === curNm;
        });
        const ovMap = getShiftOverrides();
        const ovKey = `${bedId}|${toIsoDateOnly(admStr)}`;
        if (ovMap[ovKey]) {
          shiftMasuk = ovMap[ovKey];
        } else if (prevMatch && prevMatch.notes) {
          const prevPagi = String(prevMatch.notes.pagi || '').trim();
          const prevSore = String(prevMatch.notes.sore || '').trim();
          const prevMalam = String(prevMatch.notes.malam || '').trim();
          if (prevMalam && !prevSore && !prevPagi) shiftMasuk = 'Malam';
          else if (prevSore && !prevPagi) shiftMasuk = 'Sore';
          else if (prevMalam) shiftMasuk = 'Malam';
        }
        if (!shiftMasuk && p.notes) {
          const pTxt = String(p.notes.pagi || '').trim();
          const sTxt = String(p.notes.sore || '').trim();
          const mTxt = String(p.notes.malam || '').trim();
          const mJam = pTxt.match(/\b(?:jam|pk\.?|pukul)\s*(\d{1,2})(?:[.:]\d{2})?\b/i);
          if (/\bshift\s+malam\b|\bmasuk\s+malam\b|\bsedang\s+hd\b/i.test(pTxt)) {
            shiftMasuk = 'Malam';
          } else if (mJam) {
            const hh = parseInt(mJam[1], 10);
            shiftMasuk = (hh >= 7 && hh < 14) ? 'Pagi' : ((hh >= 14 && hh < 20) ? 'Sore' : 'Malam');
          } else if (pTxt) {
            shiftMasuk = 'Pagi';
          } else if (sTxt) {
            shiftMasuk = 'Sore';
          } else if (mTxt) {
            shiftMasuk = 'Malam';
          }
        }
      }
      db.episodes.push({
        ID_Episode: epId,
        No_RM: p.mrNo || '-',
        Nama_Pasien: p.name || `Pasien Bed ${bedId}`,
        Inisial_Pasien: makeInitials(p.name || 'P'),
        Gender: gender,
        Tgl_Jam_Masuk: admStr,
        Is_Pasien_Baru_Hari_Ini: isNewToday,
        Shift_Masuk: shiftMasuk,
        Penjamin: normalizePayer(p.insurance),
        DPJP_Utama: p.doctorPrimary || p.doctor || '-',
        Diagnosa_Medis: p.diagnosis || '-',
        Bed_Saat_Ini: bedId,
        Status_Rawat: statusRawat,
        Sheet_Status_Tag: '',
        Tgl_Jam_Keluar: isOut ? ts : '',
        Catatan_Keluar: '',
        Updated_At: ts
      });

      // Tarik otomatis PR Pending dari KakapTasks bila tersedia
      if (!isOut && window.KakapTasks && typeof window.KakapTasks.getCachedExtraction === 'function') {
        const ext = window.KakapTasks.getCachedExtraction(false);
        if (ext && ext.ok && Array.isArray(ext.activeTasks)) {
          const ptTasks = ext.activeTasks.filter(t => String(t.bed) === bedId);
          if (ptTasks.length > 0) {
            const labT = ptTasks.find(t => t.type === 'Pemeriksaan penunjang');
            const konsulT = ptTasks.find(t => t.type === 'Konsul / Rujukan');
            const advisT = ptTasks.find(t => t.type === 'Instruksi DPJP' || t.type === 'Rencana pulang / Pindah');
            const tindT = ptTasks.find(t => t.type === 'Tindakan' || t.type === 'Persiapan' || t.type === 'Terapi / Obat' || t.type === 'Monitoring');
            const latestNote = (p.notes && (p.notes.malam || p.notes.sore || p.notes.pagi)) || '';
            db.logs.push({
              ID_Log: `LOG-${latestDate.replace(/-/g, '')}-${String(seq).padStart(3, '0')}`,
              Tanggal: latestDate,
              Shift: currentShiftWib(),
              ID_Episode: epId,
              Bed_Saat_Log: bedId,
              Perawat_Jaga: 'Sinkron Otomatis Spreadsheet',
              Ringkasan_SBAR: latestNote ? String(latestNote).trim() : `Diagnosa: ${p.diagnosis || '-'}`,
              Lab_Desc: labT ? labT.summary : '',
              Lab_Status: labT ? 'Pending' : 'Tidak Ada',
              Lab_Done_Info: '',
              Konsul_Desc: konsulT ? konsulT.summary : '',
              Konsul_Status: konsulT ? 'Pending' : 'Tidak Ada',
              Konsul_Done_Info: '',
              Advis_Desc: advisT ? advisT.summary : '',
              Advis_Status: advisT ? 'Pending' : 'Tidak Ada',
              Advis_Done_Info: '',
              Tindakan_Desc: tindT ? tindT.summary : '',
              Tindakan_Status: tindT ? 'Pending' : 'Tidak Ada',
              Tindakan_Done_Info: '',
              Created_At: ts
            });
          }
        }
      }
    });

    db.seededFromDate = latestDate;
    db.seededFromUpdatedIso = latestUpdatedIso;
    saveDb();
  }

  function loadDb() {
    try {
      // Bersihkan data pasien lama hasil sinkron spreadsheet (v1) agar Visual Bed Map & Timbang Terima dimulai kosong
      localStorage.removeItem(LEGACY_DB_STORAGE_KEY);
      const raw = JSON.parse(localStorage.getItem(DB_STORAGE_KEY) || 'null');
      if (raw && Array.isArray(raw.masterBeds) && raw.masterBeds.length === 41) {
        db = raw;
      }
    } catch (e) {}
    if (!db) {
      db = {
        masterBeds: buildDefaultMasterBeds(),
        episodes: [],
        logs: [],
        census: [],
        shiftMutations: [],
        seededFromDate: null
      };
      saveDb();
    }
    if (!Array.isArray(db.shiftMutations)) {
      db.shiftMutations = [];
    }
    if (!db.manualBookings || typeof db.manualBookings !== 'object') {
      db.manualBookings = {};
    }
    // Migrasi kunci lama (kakap_last_shift_lock_v1) ke tabel database db.shiftMutations
    try {
      const legacyLocks = JSON.parse(localStorage.getItem('kakap_last_shift_lock_v1') || '{}') || {};
      let migShift = false;
      Object.entries(legacyLocks).forEach(([k, v]) => {
        if (!v || db.shiftMutations.some(s => s && s.ID_Shift === k)) return;
        const parts = String(k).split('|');
        db.shiftMutations.push({
          ID_Shift: k,
          Tanggal: parts[0] || '',
          Shift: parts[1] || '',
          Status_Shift: 'Selesai',
          Terisi_Akhir: null,
          Kosong_Siap: null,
          Booking_Count: 0,
          Rusak_Count: 0,
          Baru_Count: Number(v.cntBaru) || 0,
          Pulang_Count: Number(v.cntPulang) || 0,
          Pindah_Count: Number(v.cntPindah) || 0,
          Meninggal_Count: Number(v.cntMeninggal) || 0,
          Baru_Beds: Array.isArray(v.baruBeds) ? v.baruBeds : [],
          Pulang_Beds: Array.isArray(v.pulangBeds) ? v.pulangBeds : [],
          Pindah_Beds: Array.isArray(v.pindahBeds) ? v.pindahBeds : [],
          Meninggal_Beds: Array.isArray(v.meninggalBeds) ? v.meninggalBeds : [],
          Booking_Beds: [],
          Pindah_Posisi: [],
          Bed_Snapshot: {},
          Updated_At: v.lockedAt || nowWibStr(),
          Locked_At: v.lockedAt || nowWibStr()
        });
        migShift = true;
      });
      if (migShift) saveDb();
    } catch (e) {}
    if (db && Array.isArray(db.masterBeds)) {
      let migrated = false;
      db.masterBeds.forEach(b => {
        if (b.Bed_ID !== 'ISOLASI' && b.Kode_Kamar !== 'Isolasi' && b.Kategori_Gender === 'Isolasi') {
          const roomNum = parseInt(String(b.Kode_Kamar || '').replace(/\D/g, ''), 10);
          b.Kategori_Gender = [1, 5, 6, 7, 9].includes(roomNum) ? 'Laki-laki' : 'Perempuan';
          b.Gender_Manual = false;
          migrated = true;
        }
        if (b.Kode_Kamar === 'Kakap 9') {
          if (!b.Gender_Manual && b.Kategori_Gender !== 'Laki-laki') { b.Kategori_Gender = 'Laki-laki'; migrated = true; }
          if (b.Alasan_NonAktif === 'Kamar Kakap 9 non-aktif / perbaikan fasilitas') {
            b.Status_Operasional = 'Aktif';
            b.Alasan_NonAktif = '';
            migrated = true;
          }
        }
      });
      if (migrated) saveDb();
    }
  }

  function saveDb() {
    try {
      localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(db));
    } catch (e) {}
    if (typeof window.renderBedGrids === 'function') {
      try { window.renderBedGrids(); } catch (_) {}
    }
  }

  const pushedShiftCloudIds = new Set();

  function getMergedBookingMap(liveState) {
    const base = (liveState && liveState.bookingByBed && Object.keys(liveState.bookingByBed).length)
      ? liveState.bookingByBed
      : (db && db.bookings ? db.bookings : {});
    const manual = (db && db.manualBookings && typeof db.manualBookings === 'object') ? db.manualBookings : {};
    return Object.assign({}, base, manual);
  }

  function patIdentityKey(r) {
    if (!r) return '';
    const mr = String(r.mrNo || r.No_RM || '').trim();
    if (mr && mr !== '-') return 'mr:' + mr;
    const nm = String(r.name || r.Nama_Pasien || '')
      .toLowerCase()
      .replace(/^(?:tn|ny|nn|an|by|sdr|sdri|bpk|ibu)\.?\s+/i, '')
      .replace(/[^a-z]/g, '');
    return nm.length >= 4 ? 'nm:' + nm : '';
  }

  function shortPatientName(n) {
    const parts = String(n || '')
      .replace(/^(?:tn|ny|nn|an|by|sdr|sdri|bpk|ibu)\.?\s+/i, '')
      .trim()
      .split(/\s+/);
    return parts.length ? (parts[0] + (parts[1] ? ' ' + parts[1][0] + '.' : '')) : '-';
  }

  function buildBedSnapshot(byBedMap) {
    const snap = {};
    if (!byBedMap || typeof byBedMap !== 'object') return snap;
    Object.entries(byBedMap).forEach(([bid, r]) => {
      if (!r || !bid) return;
      const bedId = String(r.bedId || bid).trim().toUpperCase();
      if (!bedId) return;
      snap[bedId] = {
        bedId,
        mrNo: String(r.mrNo || r.No_RM || '-').trim() || '-',
        name: String(r.name || r.Nama_Pasien || '').trim()
      };
    });
    return snap;
  }

  function findShiftMutation(shiftKey) {
    loadDb();
    return (db.shiftMutations || []).find(s => s && s.ID_Shift === shiftKey) || null;
  }

  function upsertShiftMutation(rec) {
    if (!rec || !rec.ID_Shift) return null;
    loadDb();
    if (!Array.isArray(db.shiftMutations)) db.shiftMutations = [];
    const shiftOrd = { Pagi: 1, Sore: 2, Malam: 3 };
    const idx = db.shiftMutations.findIndex(s => s && s.ID_Shift === rec.ID_Shift);
    if (idx >= 0) {
      db.shiftMutations[idx] = Object.assign({}, db.shiftMutations[idx], rec);
    } else {
      db.shiftMutations.push(rec);
    }
    db.shiftMutations.sort((a, b) => {
      const da = String(a.Tanggal || '');
      const dbStr = String(b.Tanggal || '');
      if (da !== dbStr) return da.localeCompare(dbStr);
      return (shiftOrd[a.Shift] || 9) - (shiftOrd[b.Shift] || 9);
    });
    if (db.shiftMutations.length > 90) {
      db.shiftMutations = db.shiftMutations.slice(-90);
    }
    saveDb();
    return db.shiftMutations.find(s => s && s.ID_Shift === rec.ID_Shift) || rec;
  }

  function syncShiftToCensusDb(shiftRec, totalBeds, readyBeds, brokenBeds) {
    if (!shiftRec || !shiftRec.Tanggal || !shiftRec.Shift || shiftRec.Status_Shift !== 'Selesai') return null;
    loadDb();
    if (!Array.isArray(db.census)) db.census = [];
    const idSensus = `SEN-${String(shiftRec.Tanggal).replace(/-/g, '')}-${String(shiftRec.Shift).toUpperCase()}`;
    const totB = Number(totalBeds) || 41;
    const brkB = Number(brokenBeds != null ? brokenBeds : shiftRec.Rusak_Count) || 0;
    const rdyB = Number(readyBeds) || Math.max(0, totB - brkB);
    const occ = shiftRec.Terisi_Akhir != null ? Number(shiftRec.Terisi_Akhir) : Math.max(0, rdyB - (Number(shiftRec.Kosong_Siap) || 0));
    const emptyB = shiftRec.Kosong_Siap != null ? Number(shiftRec.Kosong_Siap) : Math.max(0, rdyB - occ);
    const baru = Number(shiftRec.Baru_Count) || 0;
    const pulang = Number(shiftRec.Pulang_Count) || 0;
    const pindah = Number(shiftRec.Pindah_Count) || 0;
    const meninggal = Number(shiftRec.Meninggal_Count) || 0;
    const bor = rdyB > 0 ? Math.round((occ / rdyB) * 1000) / 10 : 0;

    // Ambil jumlah perawat dari dashboard_data.json bila tersedia
    let nurseCnt = 4;
    try {
      const shKey = String(shiftRec.Shift).toLowerCase();
      const sheetData = window.state && window.state.data;
      const dayObj = (sheetData && sheetData.today && sheetData.today.date === shiftRec.Tanggal)
        ? sheetData.today
        : ((sheetData && sheetData.recentDays && sheetData.recentDays[shiftRec.Tanggal]) || null);
      const pList = dayObj && dayObj.sensus && dayObj.sensus.perawat && dayObj.sensus.perawat[shKey];
      if (Array.isArray(pList) && pList.length > 0) nurseCnt = pList.length;
    } catch (e) {}

    const existingIdx = db.census.findIndex(c => c && c.ID_Sensus === idSensus);
    const existing = existingIdx >= 0 ? db.census[existingIdx] : null;
    const finalNurseCnt = (existing && existing.Dikunci_Oleh && !String(existing.Dikunci_Oleh).includes('Otomatis') && Number(existing.Jumlah_Perawat_Jaga) > 0)
      ? Number(existing.Jumlah_Perawat_Jaga)
      : nurseCnt;
    const cenRec = {
      ID_Sensus: idSensus,
      Tanggal: shiftRec.Tanggal,
      Shift: shiftRec.Shift,
      Bed_Total: totB,
      Bed_Siap_Pakai: rdyB,
      Bed_Rusak: brkB,
      Pasien_Awal: Math.max(0, occ - baru + pulang + pindah + meninggal),
      Pasien_Baru: baru,
      Pulang_BLPL: pulang,
      Pulang_APS: 0,
      Pindah_Ruangan: pindah,
      Meninggal: meninggal,
      Pasien_Akhir: occ,
      Bed_Kosong_Siap: emptyB,
      Jumlah_Perawat_Jaga: finalNurseCnt,
      Rasio_Pasien_Perawat: `1 : ${Math.round((occ / Math.max(1, finalNurseCnt)) * 10) / 10}`,
      BOR_Siap_Pakai_Pct: bor,
      Dikunci_Oleh: (existing && existing.Dikunci_Oleh) || 'Otomatis Pergantian Shift',
      Locked_At: shiftRec.Locked_At || nowWibStr()
    };

    if (existingIdx >= 0) {
      db.census[existingIdx] = cenRec;
    } else {
      db.census.push(cenRec);
    }
    saveDb();

    if (!pushedShiftCloudIds.has(shiftRec.ID_Shift)) {
      pushedShiftCloudIds.add(shiftRec.ID_Shift);
      if (existingIdx < 0) {
        pushCloudAction('lock_census', cenRec, { silent: true });
      }
      pushCloudAction('save_shift_mutation', {
        ID_Shift: shiftRec.ID_Shift,
        Tanggal: shiftRec.Tanggal,
        Shift: shiftRec.Shift,
        Status_Shift: shiftRec.Status_Shift,
        Terisi_Akhir: occ,
        Kosong_Siap: emptyB,
        Booking_Count: Number(shiftRec.Booking_Count) || 0,
        Rusak_Count: brkB,
        Baru_Count: baru,
        Pulang_Count: pulang,
        Pindah_Count: pindah,
        Meninggal_Count: meninggal,
        Baru_Beds: (shiftRec.Baru_Beds || []).join(', '),
        Pulang_Beds: (shiftRec.Pulang_Beds || []).join(', '),
        Pindah_Beds: (shiftRec.Pindah_Beds || []).join(', '),
        Meninggal_Beds: (shiftRec.Meninggal_Beds || []).join(', '),
        Pindah_Posisi: (shiftRec.Pindah_Posisi || []).map(m => `${m.from}->${m.to} (${m.name})`).join('; '),
        Locked_At: cenRec.Locked_At
      }, { silent: true });
    }
    return cenRec;
  }

  // =========================================================================
  // 2. MESIN ANALITIK BARBER-JOHNSON, PAYER MIX, PROLONGED LOS & RASIO
  // =========================================================================
  function getEnrichedState() {
    loadDb();
    const activeEps = db.episodes.filter(e => e.Status_Rawat === 'Dirawat' || e.Status_Rawat === 'Antrian/Titipan');
    const epByBed = {};
    const logsByEp = {};
    db.logs.forEach(l => {
      if (!logsByEp[l.ID_Episode]) logsByEp[l.ID_Episode] = [];
      logsByEp[l.ID_Episode].push(l);
    });

    const enrichedActive = activeEps.map(ep => {
      const los = calcLos(ep.Tgl_Jam_Masuk, null);
      const epLogs = (logsByEp[ep.ID_Episode] || []).slice().reverse();
      const pendingTasks = [];
      epLogs.forEach(lg => {
        [
          { key: 'Lab', label: 'Cek Lab' },
          { key: 'Konsul', label: 'Konsul/Lapor DPJP' },
          { key: 'Advis', label: 'Balasan/Advis DPJP' },
          { key: 'Tindakan', label: 'Tindakan Khusus' }
        ].forEach(it => {
          if (lg[it.key + '_Status'] === 'Pending' && lg[it.key + '_Desc']) {
            pendingTasks.push({
              logId: lg.ID_Log, field: it.key, label: it.label, desc: lg[it.key + '_Desc'],
              tanggal: lg.Tanggal, shift: lg.Shift, perawat: lg.Perawat_Jaga
            });
          }
        });
        if (Array.isArray(lg.Extra_Tasks)) {
          lg.Extra_Tasks.forEach((ex, idx) => {
            if (ex && ex.status === 'Pending' && ex.desc) {
              pendingTasks.push({
                logId: lg.ID_Log, field: `Extra:${idx}`, label: ex.label || 'Instruksi Lain', desc: ex.desc,
                tanggal: lg.Tanggal, shift: lg.Shift, perawat: lg.Perawat_Jaga
              });
            }
          });
        }
      });
      const latestLog = epLogs[0] || null;
      let latestSbarFull = latestLog ? String(latestLog.Ringkasan_SBAR || '') : '';
      // Jika log hasil sinkron lama sempat terpotong 220 karakter, ambil teks utuh dari spreadsheet
      if (
        latestLog &&
        latestLog.Perawat_Jaga === 'Sinkron Otomatis Spreadsheet' &&
        latestSbarFull.length <= 220 &&
        window.state && window.state.data && window.state.data.recentDays
      ) {
        const dayObj = window.state.data.recentDays[latestLog.Tanggal];
        if (dayObj && Array.isArray(dayObj.patients)) {
          const normV = (v) => String(v || '').trim().toUpperCase();
          const ptRow = dayObj.patients.find(p =>
            p && !p.isEmpty && (
              (ep.No_RM && ep.No_RM !== '-' && normV(p.mr) === normV(ep.No_RM)) ||
              (ep.Bed_Saat_Ini && normV(p.bed) === normV(ep.Bed_Saat_Ini))
            )
          );
          const fullNote = ptRow && ptRow.notes ? String(ptRow.notes.malam || ptRow.notes.sore || ptRow.notes.pagi || '').trim() : '';
          if (fullNote.length > latestSbarFull.length) latestSbarFull = fullNote;
        }
      }
      const enriched = Object.assign({}, ep, {
        los,
        isProlongedLos: los > 7,
        pendingTasks,
        pendingCount: pendingTasks.length,
        latestSbar: latestSbarFull,
        latestLogDate: latestLog ? `${latestLog.Tanggal} (${latestLog.Shift})` : '-'
      });
      if (ep.Bed_Saat_Ini) epByBed[ep.Bed_Saat_Ini] = enriched;
      return enriched;
    });

    const totalBeds = db.masterBeds.length;
    const brokenBeds = db.masterBeds.filter(b => b.Status_Operasional !== 'Aktif').length;
    const readyBeds = Math.max(1, totalBeds - brokenBeds);
    const occupiedCount = enrichedActive.filter(e => e.Status_Rawat === 'Dirawat').length;
    const emptyReadyBeds = Math.max(0, readyBeds - occupiedCount);
    const borReady = Math.round((occupiedCount / readyBeds) * 1000) / 10;
    const borTotal = Math.round((occupiedCount / totalBeds) * 1000) / 10;

    const discharged = db.episodes.filter(e => e.Status_Rawat !== 'Dirawat' && e.Status_Rawat !== 'Antrian/Titipan');
    const alos = discharged.length > 0
      ? Math.round((discharged.reduce((a, e) => a + calcLos(e.Tgl_Jam_Masuk, e.Tgl_Jam_Keluar), 0) / discharged.length) * 10) / 10
      : null;
    const bto = discharged.length > 0 ? Math.round((discharged.length / readyBeds) * 100) / 100 : null;
    const toi = discharged.length > 0 ? Math.max(0, Math.round(((readyBeds - occupiedCount) / discharged.length) * 10) / 10) : null;

    const payerMix = { 'BPJS 1': 0, 'BPJS 2': 0, 'BPJS 3': 0, 'Umum': 0, 'Asuransi Lain': 0 };
    const dpjpMap = {};
    enrichedActive.forEach(e => {
      const p = payerMix.hasOwnProperty(e.Penjamin) ? e.Penjamin : 'Asuransi Lain';
      payerMix[p]++;
      const d = String(e.DPJP_Utama || 'Belum diisi').trim();
      dpjpMap[d] = (dpjpMap[d] || 0) + 1;
    });
    const dpjpVolume = Object.keys(dpjpMap).map(k => ({ dpjp: k, count: dpjpMap[k] })).sort((a, b) => b.count - a.count);
    const prolongedPatients = enrichedActive.filter(e => e.los > 7).sort((a, b) => b.los - a.los);

    const today = todayWibStr();
    const todaySummary = {
      baru: db.episodes.filter(e => String(e.Tgl_Jam_Masuk).startsWith(today)).length,
      blpl: db.episodes.filter(e => e.Status_Rawat === 'Pulang BLPL' && String(e.Tgl_Jam_Keluar).startsWith(today)).length,
      aps: db.episodes.filter(e => e.Status_Rawat === 'Pulang APS' && String(e.Tgl_Jam_Keluar).startsWith(today)).length,
      pindah: db.episodes.filter(e => e.Status_Rawat === 'Pindah Ruangan' && String(e.Tgl_Jam_Keluar).startsWith(today)).length,
      meninggal: db.episodes.filter(e => e.Status_Rawat === 'Meninggal' && String(e.Tgl_Jam_Keluar).startsWith(today)).length
    };

    return {
      beds: db.masterBeds.map(b => Object.assign({}, b, { patient: epByBed[b.Bed_ID] || null })),
      activeEpisodes: enrichedActive,
      allEpisodes: db.episodes,
      logs: db.logs,
      census: db.census.slice().reverse(),
      shiftMutations: (db.shiftMutations || []).slice().reverse(),
      analytics: {
        totalBeds, readyBeds, brokenBeds, occupiedCount, emptyReadyBeds,
        borReady, borTotal, alos, toi, bto, totalDischarged: discharged.length,
        payerMix, dpjpVolume, prolongedPatients, todaySummary
      }
    };
  }

  // =========================================================================
  // 3. RENDER UI MENU "PENCATATAN RELASIONAL"
  // =========================================================================
  function renderMainTab() {
    const root = document.getElementById('relasionalTabRoot');
    if (!root) return;
    // Pastikan bed yang sudah bertanda Pulang/Keluar (warna sel) di dashboard_data.json hari ini
    // langsung dikeluarkan dari bed terisi aktif (mengatasi urutan muat asynchronous)
    try {
      const todayStrReconcile = todayWibStr();
      const sheetTodayR = window.state && window.state.data && window.state.data.today;
      if (sheetTodayR && sheetTodayR.date === todayStrReconcile && Array.isArray(sheetTodayR.patients)) {
        const disSet = new Set(
          sheetTodayR.patients
            .filter(p => p && p.isDischargedToday && p.bed)
            .map(p => String(p.bed).trim().toUpperCase())
        );
        if (disSet.size > 0) {
          if (window.KakapLiveLastCol && typeof window.KakapLiveLastCol.pruneDischargedBeds === 'function') {
            window.KakapLiveLastCol.pruneDischargedBeds(disSet);
          }
          loadDb();
          let pruned = false;
          const tsNow = nowWibStr();
          db.episodes.forEach(e => {
            if (e && e.Status_Rawat === 'Dirawat' && disSet.has(String(e.Bed_Saat_Ini || '').trim().toUpperCase())) {
              e.Status_Rawat = 'Keluar (Sinkron Live)';
              if (!e.Tgl_Jam_Keluar) e.Tgl_Jam_Keluar = tsNow;
              e.Updated_At = tsNow;
              pruned = true;
            }
          });
          if (pruned) saveDb();
        }
      }
    } catch (recErr) {}
    // Sinkronkan kondisi pasien di database lokal terhadap 'Update Bed Terakhir' (spreadsheet live)
    // sebelum menghitung KPI, Peta Bed, Timbang Terima, dan Analitik Mutu di bawahnya.
    try {
      const liveModPre = window.KakapLiveLastCol;
      const liveStPre = (liveModPre && typeof liveModPre.getState === 'function') ? liveModPre.getState() : null;
      if (liveStPre && liveStPre.status === 'ready' && liveStPre.byBed && Object.keys(liveStPre.byBed).length > 0) {
        syncLiveSheetPatients(
          liveStPre.byBed,
          liveStPre.dominantColName,
          liveStPre.bookingByBed,
          liveStPre.tabDateIso,
          liveStPre.dischargedByBed
        );
      }
    } catch (syncErr) {}
    const st = getEnrichedState();
    const a = st.analytics;
    const totalPending = st.activeEpisodes.reduce((s, e) => s + e.pendingCount, 0);
    let liveBedCtx = {
      curSh: currentShiftWib(),
      activeTabIso: todayWibStr(),
      lastShift: '',
      movesByTo: {},
      curNewSet: new Set(),
      newlyOccupiedSet: new Set(),
      outByBed: {}
    };

    const subBtns = [
      { id: 'bedmap', label: '🛏️ Mutasi &amp; Peta Bed (41)', onclick: `window.KakapRelasional.setSubTab('bedmap')` },
      { id: 'clinical', label: '🔍 Filter Klinis Bed', onclick: `window.KakapOperasional && window.KakapOperasional.openBedMode('clinical')` },
      { id: 'tables', label: '🗂️ Tabel &amp; Ekspor DB', onclick: `window.KakapRelasional.setSubTab('tables')` }
    ];
    if (subTab === 'handover' || subTab === 'analytics') subTab = 'bedmap';

    root.innerHTML = `
      <!-- Header Modul -->
      <div class="rel-header-card">
        <div class="rel-header-main">
          <div class="rel-header-icon" aria-hidden="true">🏥</div>
          <div>
            <h2 class="rel-header-title">Denah Bed &amp; Mutasi Pasien</h2>
            <div class="rel-header-sub">Ruang Kakap &bull; RSUD dr. Soedarso Pontianak &bull; Sumber Tunggal Sensus &amp; Mutasi Bed</div>
          </div>
        </div>
        <div class="rel-header-meta">
          <span class="rel-meta-chip">👤 ${esc(getActiveNurseName())}</span>
          <span class="rel-meta-chip rel-meta-chip--shift rel-meta-chip--${esc(currentShiftWib().toLowerCase())}">⏱ Shift ${esc(currentShiftWib())}</span>
        </div>
      </div>

      <!-- Sub-Navigasi (Fokus Bed & Mutasi — Tanpa Duplikasi Operan/Analitik) -->
      <div class="rel-subtabs">
        ${subBtns.map(b => `
          <button type="button" class="rel-subtab${subTab === b.id ? ' active' : ''}" onclick="${b.onclick}">
            ${b.label}
          </button>
        `).join('')}
        <button type="button" class="rel-subtab rel-subtab--link" onclick="window.KakapOperasional && window.KakapOperasional.openHandoverSbar()" title="Buka Log SBAR di menu Operan Jaga Shift">
          📝 Log SBAR${totalPending ? ` <span class="rel-subtab-badge">${totalPending}</span>` : ''} →
        </button>
        <button type="button" class="rel-subtab rel-subtab--link" onclick="window.KakapOperasional && window.KakapOperasional.goToTab('tabAnalytics')" title="Buka Tren Hunian &amp; Analitik BOR">
          📊 Analitik BOR →
        </button>
      </div>

      <!-- Strip Ringkasan Mutasi Shift Terakhir (Baru, Pulang, Pindah, Meninggal) -->
      ${(() => {
        const curSh = currentShiftWib();
        const todayStr = todayWibStr();
        const formatShortDateId = (iso) => {
          if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
          const bln = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
          const p = iso.split('-').map(Number);
          return `${p[2]} ${bln[(p[1] || 1) - 1] || ''}`;
        };

        const liveModMut = window.KakapLiveLastCol;
        const liveStMut = (liveModMut && typeof liveModMut.getState === 'function') ? liveModMut.getState() : null;
        const bookingMapMut = getMergedBookingMap(liveStMut);
        const bookingBedList = Object.values(bookingMapMut)
          .sort((x, y) => (x.bedNum || 999) - (y.bedNum || 999))
          .map(x => x.bedId);
        const bookingBedSet = new Set(bookingBedList);

        const resolved = resolveLastShiftSource(curSh, todayStr, liveStMut);
        const lastShift = resolved.lastShift;
        const lastShKey = lastShift.toLowerCase();
        const liveReadyMutEarly = resolved.liveReady;
        const activeTabIso = resolved.activeTabIso;
        const usePrevDayForLastShift = resolved.usePrevDayForLastShift;
        const lastShiftSourceByBed = resolved.sourceByBed;
        const lastShiftSourceDis = resolved.sourceDis;
        const lastShiftSourceDateIso = resolved.sourceDateIso;

        // Hitung Baru Pagi / Sore / Malam untuk chip dan Shift Terakhir
        const mergeUniqueBeds = (a, b) => Array.from(new Set([...(a || []), ...(b || [])])).sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
        let pagiNewBeds = [];
        let soreNewBeds = [];
        let malamNewBeds = [];
        let lastShiftNewBeds = [];

        if (liveReadyMutEarly) {
          const activeShifts = classifyTabNewBeds(liveStMut.byBed, activeTabIso, bookingBedSet);
          pagiNewBeds = activeShifts.Pagi;
          soreNewBeds = activeShifts.Sore;
          malamNewBeds = activeShifts.Malam;

          if (usePrevDayForLastShift) {
            const prevShifts = classifyTabNewBeds(lastShiftSourceByBed, lastShiftSourceDateIso, null);
            lastShiftNewBeds = prevShifts.Malam;
          } else {
            lastShiftNewBeds = activeShifts[lastShift] || [];
          }

          // Gabungkan juga entri Manual_Local yang dibuat langsung di aplikasi
          const manualForActive = st.activeEpisodes.filter(e =>
            e.Manual_Local && e.Is_Pasien_Baru_Hari_Ini && !bookingBedSet.has(e.Bed_Saat_Ini) &&
            isSameDateStr(e.Tgl_Jam_Masuk, activeTabIso)
          );
          pagiNewBeds = mergeUniqueBeds(pagiNewBeds, manualForActive.filter(e => e.Shift_Masuk === 'Pagi').map(e => e.Bed_Saat_Ini));
          soreNewBeds = mergeUniqueBeds(soreNewBeds, manualForActive.filter(e => e.Shift_Masuk === 'Sore').map(e => e.Bed_Saat_Ini));
          malamNewBeds = mergeUniqueBeds(malamNewBeds, manualForActive.filter(e => e.Shift_Masuk === 'Malam').map(e => e.Bed_Saat_Ini));
          const manualForLast = st.activeEpisodes.filter(e =>
            e.Manual_Local && e.Is_Pasien_Baru_Hari_Ini && !bookingBedSet.has(e.Bed_Saat_Ini) &&
            e.Shift_Masuk === lastShift && isSameDateStr(e.Tgl_Jam_Masuk, lastShiftSourceDateIso)
          );
          lastShiftNewBeds = mergeUniqueBeds(lastShiftNewBeds, manualForLast.map(e => e.Bed_Saat_Ini));
        } else {
          // Fallback offline bila live sheet belum selesai dimuat
          const fallbackRefDate = (window.state && window.state.data && window.state.data.today && window.state.data.today.date) || todayStr;
          const newTodayList = st.activeEpisodes.filter(e => {
            if (bookingBedSet.has(e.Bed_Saat_Ini)) return false;
            if (e.Already_In_Prev_Day) return false;
            return (
              (e.Manual_Local && e.Is_Pasien_Baru_Hari_Ini) ||
              (e.Tgl_Jam_Masuk && isSameDateStr(e.Tgl_Jam_Masuk, fallbackRefDate))
            );
          });
          pagiNewBeds = newTodayList.filter(e => e.Shift_Masuk === 'Pagi').map(e => e.Bed_Saat_Ini);
          soreNewBeds = newTodayList.filter(e => e.Shift_Masuk === 'Sore').map(e => e.Bed_Saat_Ini);
          malamNewBeds = newTodayList.filter(e => e.Shift_Masuk === 'Malam').map(e => e.Bed_Saat_Ini);
          lastShiftNewBeds = newTodayList.filter(e => e.Shift_Masuk === lastShift).map(e => e.Bed_Saat_Ini);
        }

        const outToday = st.allEpisodes.filter(e => e.Status_Rawat !== 'Dirawat' && e.Status_Rawat !== 'Antrian/Titipan' && isSameDateStr(e.Tgl_Jam_Keluar, lastShiftSourceDateIso));
        const pulangList = outToday.filter(e => e.Status_Rawat === 'Pulang BLPL' || e.Status_Rawat === 'Pulang APS');
        const pindahList = outToday.filter(e => e.Status_Rawat === 'Pindah Ruangan');
        const meninggalList = outToday.filter(e => e.Status_Rawat === 'Meninggal');

        // Gabungkan dengan data nyata dari spreadsheet (dashboard_data.json) jika tanggal cocok dengan sumber shift terakhir
        const sheetData = (window.state && window.state.data) || null;
        const sheetToday = (sheetData && sheetData.today && sheetData.today.date === lastShiftSourceDateIso)
          ? sheetData.today
          : null;
        // Arsip spreadsheet tanggal sumber shift (hanya untuk verifikasi silang tebakan live, bukan penambah angka)
        const sheetDayArchive = (sheetData && sheetData.today && sheetData.today.date === lastShiftSourceDateIso)
          ? sheetData.today
          : ((sheetData && sheetData.recentDays && sheetData.recentDays[lastShiftSourceDateIso]) || null);
        const sheetStillOccupied = new Set(((sheetDayArchive && sheetDayArchive.patients) || [])
          .filter(p => p && !p.isEmpty && !p.isBooking && !p.isDischargedToday && /terisi/i.test(String(p.status || '')))
          .map(p => String(p.bed)));
        const sheetPats = (sheetToday && Array.isArray(sheetToday.patients)) ? sheetToday.patients : [];
        const sheetSensus = (sheetToday && sheetToday.sensus) ? sheetToday.sensus : null;

        const isSoftPinkBlpl = (p) => String(p.dischargeColor || '').toUpperCase() === 'FFEAD1DC';
        const isDischargeInShift = (colName, notesObj) => {
          if (notesObj && typeof notesObj === 'object') {
            const pTxt = String(notesObj.pagi || '').trim();
            const sTxt = String(notesObj.sore || '').trim();
            const mTxt = String(notesObj.malam || '').trim();
            if (lastShKey === 'malam') return !!mTxt;
            if (lastShKey === 'sore') return !!sTxt;
            return !!pTxt && !sTxt && !mTxt;
          }
          return String(colName || 'PAGI').trim().toLowerCase() === lastShKey;
        };
        // Tebakan teks catatan live ditolak bila spreadsheet mencatat bed itu masih Terisi (bukan pulang)
        const liveDisList = Object.values(lastShiftSourceDis || {})
          .filter(x => !sheetStillOccupied.has(String(x.bedId)))
          .filter(x => isDischargeInShift(x.colName, x.notes));
        const livePulangBeds = liveDisList.filter(x => x.type === 'blpl' || x.type === 'aps').map(x => x.bedId);
        const livePindahBeds = liveDisList.filter(x => x.type === 'pindah').map(x => x.bedId);
        const liveMeninggalBeds = liveDisList.filter(x => x.type === 'meninggal').map(x => x.bedId);

        const sheetDisInShift = sheetPats.filter(p => p.isDischargedToday && isDischargeInShift(null, p.notes));
        const sheetPulangBeds = sheetDisInShift.filter(p => (
          /pulang|blpl|aps/i.test(String(p.dischargeType || p.status || '')) || isSoftPinkBlpl(p)
        )).map(p => p.bed);
        const sheetPindahBeds = sheetDisInShift.filter(p => /pindah/i.test(String(p.dischargeType || p.status || ''))).map(p => p.bed);
        const sheetMeninggalBeds = sheetDisInShift.filter(p => !isSoftPinkBlpl(p) && /meninggal/i.test(String(p.dischargeType || p.status || ''))).map(p => p.bed);

        const uniqBeds = (localArr, sheetArr, liveArr) => {
          const s = new Set([
            ...localArr.map(e => String(e.Bed_Saat_Ini)),
            ...sheetArr.map(b => String(b)),
            ...(liveArr || []).map(b => String(b))
          ]);
          return Array.from(s).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        };
        // Spreadsheet sensus = sumber kebenaran. Bila tersedia untuk tanggal/shift ini, angka dan daftar bed
        // TIDAK boleh ditambah oleh tebakan teks catatan (live) atau data lokal (cegah "Pulang 1" padahal sensus 0).
        const sensusCnt = (key) => (sheetSensus && sheetSensus[key] && sheetSensus[key][lastShKey] !== undefined && sheetSensus[key][lastShKey] !== null)
          ? Number(sheetSensus[key][lastShKey]) || 0
          : null;
        const authBeds = (cnt, merged, sheetBeds) => {
          if (cnt === null) return merged;
          if (cnt === 0) return [];
          const fromSheet = uniqBeds([], sheetBeds, []);
          return fromSheet.length === cnt ? fromSheet : (merged.length === cnt ? merged : fromSheet);
        };
        const sensPulang = sensusCnt('pulang');
        const sensPindah = sensusCnt('pindah');
        const sensMeninggal = sensusCnt('meninggal');
        let allPulangBeds = authBeds(sensPulang, uniqBeds(pulangList, sheetPulangBeds, livePulangBeds), sheetPulangBeds);
        let allPindahBeds = authBeds(sensPindah, uniqBeds(pindahList, sheetPindahBeds, livePindahBeds), sheetPindahBeds);
        let allMeninggalBeds = authBeds(sensMeninggal, uniqBeds(meninggalList, sheetMeninggalBeds, liveMeninggalBeds), sheetMeninggalBeds);

        let cntBaru = lastShiftNewBeds.length;
        let cntPulang = sensPulang !== null ? sensPulang : allPulangBeds.length;
        let cntPindah = sensPindah !== null ? sensPindah : allPindahBeds.length;
        let cntMeninggal = sensMeninggal !== null ? sensMeninggal : allMeninggalBeds.length;

        const liveReadyMut = !!(liveStMut && liveStMut.status === 'ready' && liveStMut.byBed && Object.keys(liveStMut.byBed).length > 0);
        const occupiedSetMut = new Set(liveReadyMut ? Object.keys(liveStMut.byBed) : st.activeEpisodes.map(e => e.Bed_Saat_Ini));
        const emptyBedList = (st.beds || [])
          .filter(b => b.Status_Operasional === 'Aktif' && !occupiedSetMut.has(b.Bed_ID))
          .map(b => b.Bed_ID)
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        const freeBedList = emptyBedList.filter(id => !bookingBedSet.has(id));
        const bedGenderMap = {};
        (st.beds || []).forEach(b => { bedGenderMap[b.Bed_ID] = b.Kategori_Gender; });
        const fmtBedsGender = (arr) => arr.length ? ` (${arr.map(id => {
          const g = bedGenderMap[id];
          const tag = g === 'Perempuan' ? 'Perempuan' : (g === 'Laki-laki' ? 'Laki-laki' : (g === 'Isolasi' ? 'Isolasi' : ''));
          return 'Bed ' + id + (tag ? ' – ' + tag : '');
        }).join(', ')})` : '';

        const fmtBeds = (arr) => arr.length ? ` (${arr.map(e => 'Bed ' + (typeof e === 'string' ? e : e.Bed_Saat_Ini)).join(', ')})` : '';
        const shiftDateHint = (lastShiftSourceDateIso && lastShiftSourceDateIso !== todayStr)
          ? ` • ${formatShortDateId(lastShiftSourceDateIso)}`
          : '';

        // ===== Pipeline Shift & Penyimpanan Database (db.shiftMutations + db.census) =====
        // 1. Jika shift terakhir sebelumnya tercatat sbg 'Berjalan' (dari Update Bed Terakhir),
        //    geser posisinya menjadi 'Selesai' -> 'Ringkasan Mutasi Shift Terakhir' & simpan di database.
        const totalBedsCnt = (st.beds || []).length || 41;
        const brokenBedsCnt = (st.beds || []).filter(b => b.Status_Operasional !== 'Aktif').length;
        const readyBedsCnt = Math.max(0, totalBedsCnt - brokenBedsCnt);
        const lastShiftDateVal = lastShiftSourceDateIso || todayStr;
        const lockKey = `${lastShiftDateVal}|${lastShift}`;
        let lastSnap = findShiftMutation(lockKey);

        if (lastSnap && lastSnap.Status_Shift === 'Selesai') {
          cntBaru = Number(lastSnap.Baru_Count) || 0;
          cntPulang = Number(lastSnap.Pulang_Count) || 0;
          cntPindah = Number(lastSnap.Pindah_Count) || 0;
          cntMeninggal = Number(lastSnap.Meninggal_Count) || 0;
          lastShiftNewBeds = Array.isArray(lastSnap.Baru_Beds) ? lastSnap.Baru_Beds.slice() : [];
          allPulangBeds = Array.isArray(lastSnap.Pulang_Beds) ? lastSnap.Pulang_Beds.slice() : [];
          allPindahBeds = Array.isArray(lastSnap.Pindah_Beds) ? lastSnap.Pindah_Beds.slice() : [];
          allMeninggalBeds = Array.isArray(lastSnap.Meninggal_Beds) ? lastSnap.Meninggal_Beds.slice() : [];
          if ((!lastSnap.Bed_Snapshot || !Object.keys(lastSnap.Bed_Snapshot).length) && lastShiftSourceByBed && Object.keys(lastShiftSourceByBed).length) {
            lastSnap = upsertShiftMutation({
              ID_Shift: lockKey,
              Bed_Snapshot: buildBedSnapshot(lastShiftSourceByBed),
              Terisi_Akhir: lastSnap.Terisi_Akhir != null ? lastSnap.Terisi_Akhir : Object.keys(lastShiftSourceByBed).length
            });
          }
          syncShiftToCensusDb(lastSnap, totalBedsCnt, readyBedsCnt, brokenBedsCnt);
        } else if (lastSnap && lastSnap.Status_Shift === 'Berjalan') {
          // Promosi langsung: 'Update Bed Terakhir' shift sebelumnya bergeser menjadi 'Ringkasan Mutasi Shift Terakhir'
          const hasSheetFinal = Boolean(sheetSensus && sheetSensus.perawat && Array.isArray(sheetSensus.perawat[lastShKey]) && sheetSensus.perawat[lastShKey].length > 0);
          if (hasSheetFinal) {
            // Reconcile jumlah keluar terhadap angka sensus spreadsheet final bila tersedia
            if (sensPulang !== null) { cntPulang = sensPulang; allPulangBeds = authBeds(sensPulang, uniqBeds(lastSnap.Pulang_Beds ? [] : pulangList, sheetPulangBeds, lastSnap.Pulang_Beds || []), sheetPulangBeds); }
            if (sensPindah !== null) { cntPindah = sensPindah; allPindahBeds = authBeds(sensPindah, uniqBeds([], sheetPindahBeds, lastSnap.Pindah_Beds || []), sheetPindahBeds); }
            if (sensMeninggal !== null) { cntMeninggal = sensMeninggal; allMeninggalBeds = authBeds(sensMeninggal, uniqBeds([], sheetMeninggalBeds, lastSnap.Meninggal_Beds || []), sheetMeninggalBeds); }
            if (Array.isArray(lastSnap.Baru_Beds) && lastSnap.Baru_Beds.length >= cntBaru) {
              lastShiftNewBeds = lastSnap.Baru_Beds.slice();
              cntBaru = lastShiftNewBeds.length;
            }
          } else {
            cntBaru = Number(lastSnap.Baru_Count) || 0;
            cntPulang = Number(lastSnap.Pulang_Count) || 0;
            cntPindah = Number(lastSnap.Pindah_Count) || 0;
            cntMeninggal = Number(lastSnap.Meninggal_Count) || 0;
            lastShiftNewBeds = Array.isArray(lastSnap.Baru_Beds) ? lastSnap.Baru_Beds.slice() : [];
            allPulangBeds = Array.isArray(lastSnap.Pulang_Beds) ? lastSnap.Pulang_Beds.slice() : [];
            allPindahBeds = Array.isArray(lastSnap.Pindah_Beds) ? lastSnap.Pindah_Beds.slice() : [];
            allMeninggalBeds = Array.isArray(lastSnap.Meninggal_Beds) ? lastSnap.Meninggal_Beds.slice() : [];
          }
          lastSnap = upsertShiftMutation({
            ID_Shift: lockKey,
            Tanggal: lastShiftDateVal,
            Shift: lastShift,
            Status_Shift: 'Selesai',
            Baru_Count: cntBaru,
            Pulang_Count: cntPulang,
            Pindah_Count: cntPindah,
            Meninggal_Count: cntMeninggal,
            Baru_Beds: lastShiftNewBeds.slice(),
            Pulang_Beds: allPulangBeds.slice(),
            Pindah_Beds: allPindahBeds.slice(),
            Meninggal_Beds: allMeninggalBeds.slice(),
            Bed_Snapshot: (lastSnap.Bed_Snapshot && Object.keys(lastSnap.Bed_Snapshot).length)
              ? lastSnap.Bed_Snapshot
              : buildBedSnapshot(lastShiftSourceByBed),
            Locked_At: nowWibStr()
          });
          syncShiftToCensusDb(lastSnap, totalBedsCnt, readyBedsCnt, brokenBedsCnt);
        } else if (liveReadyMutEarly) {
          // Cold start: belum ada riwayat 'Berjalan' sebelumnya -> bentuk & simpan Ringkasan Mutasi Shift Terakhir ke DB
          const snapObj = buildBedSnapshot(lastShiftSourceByBed);
          const occLast = Object.keys(snapObj).length;
          lastSnap = upsertShiftMutation({
            ID_Shift: lockKey,
            Tanggal: lastShiftDateVal,
            Shift: lastShift,
            Status_Shift: 'Selesai',
            Terisi_Akhir: occLast,
            Kosong_Siap: Math.max(0, readyBedsCnt - occLast),
            Booking_Count: bookingBedList.length,
            Rusak_Count: brokenBedsCnt,
            Baru_Count: cntBaru,
            Pulang_Count: cntPulang,
            Pindah_Count: cntPindah,
            Meninggal_Count: cntMeninggal,
            Baru_Beds: lastShiftNewBeds.slice(),
            Pulang_Beds: allPulangBeds.slice(),
            Pindah_Beds: allPindahBeds.slice(),
            Meninggal_Beds: allMeninggalBeds.slice(),
            Booking_Beds: bookingBedList.slice(),
            Pindah_Posisi: [],
            Bed_Snapshot: snapObj,
            Updated_At: nowWibStr(),
            Locked_At: nowWibStr()
          });
          syncShiftToCensusDb(lastSnap, totalBedsCnt, readyBedsCnt, brokenBedsCnt);
        }

        const lockBadge = (lastSnap && lastSnap.Status_Shift === 'Selesai')
          ? `<span class="rel-lock-badge" title="Tersimpan di Database (Riwayat_Mutasi_Shift & Sensus_Harian_Otomatis) pada ${esc(String(lastSnap.Locked_At || '').slice(0, 16).replace('T', ' '))}.">💾 Tersimpan di DB</span>
             <button type="button" class="rel-lock-btn" onclick="window.KakapRelasional.unlockLastShift('${esc(lockKey)}')">Hitung ulang</button>`
          : '';

        // ===== Update Bed Terakhir: dibandingkan dengan Ringkasan Mutasi Shift Terakhir & data di bawahnya =====
        const curShiftDateIso = liveReadyMut
          ? (activeTabIso || todayStr)
          : ((curSh === 'Malam' && nowWibParts().hh < 7) ? shiftIsoDate(todayStr, -1) : todayStr);
        const curShiftKey = `${curShiftDateIso}|${curSh}`;

        const bedPanelHtml = (() => {
          const curByBed = liveReadyMut ? (liveStMut.byBed || {}) : {};
          const prevTabByBed = (liveStMut && liveStMut.prevDay && liveStMut.prevDay.byBed) || null;
          const prevTabLabel = (liveStMut && liveStMut.prevDay && liveStMut.prevDay.tabDateIso) ? formatShortDateId(liveStMut.prevDay.tabDateIso) : '';

          // Sumber pembanding utama: Bed_Snapshot dari Ringkasan Mutasi Shift Terakhir di database.
          // Jika snapshot shift terakhir belum tersedia, fallback ke data tab sebelumnya / data di bawahnya.
          const hasLastShiftSnap = Boolean(lastSnap && lastSnap.Bed_Snapshot && Object.keys(lastSnap.Bed_Snapshot).length > 0);
          let belowFallbackByBed = null;
          if (!hasLastShiftSnap && !prevTabByBed && st.activeEpisodes.length > 0) {
            belowFallbackByBed = {};
            st.activeEpisodes.forEach(e => {
              if (e && e.Bed_Saat_Ini) belowFallbackByBed[e.Bed_Saat_Ini] = { bedId: e.Bed_Saat_Ini, mrNo: e.No_RM, name: e.Nama_Pasien };
            });
          }
          const baseByBed = hasLastShiftSnap
            ? lastSnap.Bed_Snapshot
            : (prevTabByBed || belowFallbackByBed || null);
          const baseOccCount = hasLastShiftSnap && lastSnap.Terisi_Akhir != null
            ? Number(lastSnap.Terisi_Akhir)
            : (baseByBed ? Object.keys(baseByBed).length : null);
          const baseLabel = hasLastShiftSnap
            ? `Ringkasan Shift ${lastShift}${shiftDateHint} (${baseOccCount} terisi)`
            : (prevTabByBed
              ? `tab ${prevTabLabel}`
              : (belowFallbackByBed ? 'data Peta Bed di bawah' : ''));

          // Pergeseran posisi & perubahan hunian bed dibanding Ringkasan Mutasi Shift Terakhir + data di bawahnya
          const moves = [];
          const newlyOccupied = [];
          const newlyEmptied = [];
          if (baseByBed && liveReadyMut) {
            const baseIdx = {};
            Object.entries(baseByBed).forEach(([bid, r]) => { const k = patIdentityKey(r); if (k) baseIdx[k] = { bid, r }; });
            Object.entries(curByBed).forEach(([bid, r]) => {
              const k = patIdentityKey(r);
              if (k && baseIdx[k] && baseIdx[k].bid !== bid) moves.push({ from: baseIdx[k].bid, to: bid, name: shortPatientName(r.name) });
            });
          }
          const movedTo = new Set(moves.map(m => m.to));
          const movedFrom = new Set(moves.map(m => m.from));
          const curNew = ({ Pagi: pagiNewBeds, Sore: soreNewBeds, Malam: malamNewBeds }[curSh] || []).map(String);
          const newSet = new Set(curNew);
          const curShLower = curSh.toLowerCase();
          const prevDisSet = new Set([
            ...(lastSnap && Array.isArray(lastSnap.Pulang_Beds) ? lastSnap.Pulang_Beds : []),
            ...(lastSnap && Array.isArray(lastSnap.Pindah_Beds) ? lastSnap.Pindah_Beds : []),
            ...(lastSnap && Array.isArray(lastSnap.Meninggal_Beds) ? lastSnap.Meninggal_Beds : [])
          ].map(String));
          const disMap = (liveStMut && liveStMut.dischargedByBed) || {};
          const outList = Object.values(disMap).filter(x => {
            if (!x || sheetStillOccupied.has(String(x.bedId))) return false;
            if (x.notes && typeof x.notes === 'object') {
              const txt = String(x.notes[curShLower] || '').trim();
              if (txt) return true;
              if (curShiftDateIso === lastShiftDateVal && prevDisSet.has(String(x.bedId))) return false;
            }
            if (curShiftDateIso === lastShiftDateVal && prevDisSet.has(String(x.bedId))) return false;
            return true;
          });
          const outSet = new Set(outList.map(x => String(x.bedId)));
          const bookSet = new Set(bookingBedList.map(String));

          if (baseByBed && liveReadyMut) {
            Object.keys(curByBed).forEach(bid => {
              if (!baseByBed[bid] && !movedTo.has(bid) && !newSet.has(bid)) newlyOccupied.push(bid);
            });
            Object.keys(baseByBed).forEach(bid => {
              if (!curByBed[bid] && !movedFrom.has(bid) && !outSet.has(bid)) newlyEmptied.push(bid);
            });
            newlyOccupied.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
            newlyEmptied.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
          }

          const movesByTo = {};
          moves.forEach(m => { movesByTo[m.to] = m; });
          const outByBed = {};
          outList.forEach(x => { outByBed[String(x.bedId)] = x; });
          liveBedCtx = {
            curSh,
            activeTabIso: activeTabIso || todayStr,
            lastShift,
            movesByTo,
            curNewSet: newSet,
            newlyOccupiedSet: new Set(newlyOccupied),
            outByBed
          };

          // Pembanding dengan data di bawahnya (Peta Bed / Episode Aktif)
          const belowOccupiedSet = new Set(st.activeEpisodes.map(e => String(e.Bed_Saat_Ini || '')).filter(Boolean));
          const belowDiffCount = liveReadyMut
            ? Array.from(occupiedSetMut).filter(id => !belowOccupiedSet.has(id)).length + Array.from(belowOccupiedSet).filter(id => !occupiedSetMut.has(id)).length
            : 0;

          const stateOf = (b) => {
            const id = b.Bed_ID;
            if (b.Status_Operasional !== 'Aktif') return ['broken', 'Rusak / non-aktif'];
            if (movedTo.has(id)) return ['moved', 'Pasien pindah posisi ke bed ini'];
            if (newSet.has(id)) return ['new', 'Pasien baru shift ' + curSh];
            if (occupiedSetMut.has(id)) return ['occ', 'Terisi'];
            if (outSet.has(id)) return ['out', 'Pasien keluar (sel berarsir)'];
            if (bookSet.has(id)) return ['booking', 'Booking'];
            return ['empty', 'Kosong siap'];
          };
          const roomOf = (id) => id === 'ISOLASI' ? 'Isolasi' : 'Kakap ' + String(id).split('.')[0];
          const rooms = {};
          (st.beds || []).forEach(b => {
            const r = roomOf(b.Bed_ID);
            (rooms[r] = rooms[r] || { gender: b.Kategori_Gender, beds: [] }).beds.push(b);
          });
          const cnt = { occ: 0, new: 0, moved: 0, out: 0, booking: 0, empty: 0, broken: 0 };
          const emptyG = { l: [], p: [], iso: [] };
          const roomHtml = Object.entries(rooms).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).map(([rn, rm]) => {
            const g = rm.gender === 'Perempuan' ? 'P' : (rm.gender === 'Laki-laki' ? 'L' : '•');
            const cells = rm.beds.slice().sort((a, b) => String(a.Bed_ID).localeCompare(String(b.Bed_ID), undefined, { numeric: true })).map(b => {
              const [k, label] = stateOf(b);
              cnt[k]++;
              if (k === 'empty') (b.Kategori_Gender === 'Perempuan' ? emptyG.p : (b.Kategori_Gender === 'Laki-laki' ? emptyG.l : emptyG.iso)).push(b.Bed_ID);
              const rec = curByBed[b.Bed_ID];
              const who = rec ? ' • ' + shortPatientName(rec.name) : '';
              return `<span class="rel-bu-bed rel-bu-bed--${k}" title="Bed ${esc(b.Bed_ID)} — ${esc(label)}${esc(who)}">${esc(String(b.Bed_ID).split('.')[1] || '41')}</span>`;
            }).join('');
            return `<div class="rel-bu-room rel-bu-room--${g === 'P' ? 'f' : (g === 'L' ? 'm' : 'i')}"><div class="rel-bu-room-h"><span>${esc(rn)}</span><em>${g}</em></div><div class="rel-bu-beds">${cells}</div></div>`;
          }).join('');

          const curOccTotal = cnt.occ + cnt.new + cnt.moved;
          const curPulangBeds = outList.filter(x => x.type === 'blpl' || x.type === 'aps').map(x => String(x.bedId));
          const curPindahBeds = outList.filter(x => x.type === 'pindah').map(x => String(x.bedId));
          const curMeninggalBeds = outList.filter(x => x.type === 'meninggal').map(x => String(x.bedId));

          // Simpan state shift berjalan ke database agar otomatis bergeser menjadi 'Ringkasan Mutasi Shift Terakhir' saat ganti shift
          if (liveReadyMut && curShiftKey !== lockKey) {
            upsertShiftMutation({
              ID_Shift: curShiftKey,
              Tanggal: curShiftDateIso,
              Shift: curSh,
              Status_Shift: 'Berjalan',
              Terisi_Akhir: curOccTotal,
              Kosong_Siap: cnt.empty,
              Booking_Count: cnt.booking,
              Rusak_Count: cnt.broken,
              Baru_Count: curNew.length,
              Pulang_Count: curPulangBeds.length,
              Pindah_Count: curPindahBeds.length,
              Meninggal_Count: curMeninggalBeds.length,
              Baru_Beds: curNew.slice(),
              Pulang_Beds: curPulangBeds.slice(),
              Pindah_Beds: curPindahBeds.slice(),
              Meninggal_Beds: curMeninggalBeds.slice(),
              Booking_Beds: bookingBedList.slice(),
              Pindah_Posisi: moves.slice(),
              Bed_Snapshot: buildBedSnapshot(curByBed),
              Updated_At: nowWibStr()
            });
          }

          const evs = [];
          moves.forEach(m => evs.push(`<span class="rel-bu-ev rel-bu-ev--moved">🔀 Bed ${esc(m.from)} → Bed ${esc(m.to)} <small>${esc(m.name)}</small></span>`));
          curNew.forEach(id => evs.push(`<span class="rel-bu-ev rel-bu-ev--new">➕ Bed ${esc(id)} terisi pasien baru</span>`));
          newlyOccupied.forEach(id => evs.push(`<span class="rel-bu-ev rel-bu-ev--new">➕ Bed ${esc(id)} baru terisi <small>(vs Shift ${esc(lastShift)})</small></span>`));
          const typeLbl = { blpl: 'Pulang BLPL', aps: 'Pulang APS', pindah: 'Pindah ruangan', meninggal: 'Meninggal' };
          outList.forEach(x => evs.push(`<span class="rel-bu-ev rel-bu-ev--out">🚪 Bed ${esc(x.bedId)} ${esc(typeLbl[x.type] || 'keluar')}</span>`));
          newlyEmptied.forEach(id => evs.push(`<span class="rel-bu-ev rel-bu-ev--empty-diff">⬜ Bed ${esc(id)} jadi kosong <small>(vs Shift ${esc(lastShift)})</small></span>`));
          bookingBedList.forEach(id => evs.push(`<span class="rel-bu-ev rel-bu-ev--booking">📌 Bed ${esc(id)} booking</span>`));
          const evHtml = evs.length ? evs.join('') : '<span class="rel-bu-none">Belum ada pergeseran bed dibanding shift terakhir.</span>';
          const deltaOcc = (baseOccCount != null && liveReadyMut) ? (curOccTotal - baseOccCount) : null;
          const deltaBadge = deltaOcc === null
            ? ''
            : (deltaOcc > 0
              ? `<span class="rel-bu-delta rel-bu-delta--up">+${deltaOcc} terisi vs Shift ${esc(lastShift)}</span>`
              : (deltaOcc < 0
                ? `<span class="rel-bu-delta rel-bu-delta--down">${deltaOcc} terisi vs Shift ${esc(lastShift)}</span>`
                : `<span class="rel-bu-delta rel-bu-delta--flat">= sama dgn Shift ${esc(lastShift)}</span>`));
          const belowSyncText = liveReadyMut
            ? (belowDiffCount === 0 ? ' • sinkron dgn Peta Bed' : ` • ${belowDiffCount} selisih Peta Bed`)
            : '';
          const baseNote = baseLabel ? `pembanding: ${esc(baseLabel)}${esc(belowSyncText)}` : 'pembanding: belum tersedia';
          return `
            <div class="rel-bed-update">
              <div class="rel-bu-top">
                <strong class="rel-mut-title">📍 Update Bed Terakhir <span class="rel-mut-sub">Shift ${esc(curSh)} • ${esc(formatShortDateId(activeTabIso || todayStr))}</span><span class="rel-bu-live-pill" title="Shift berjalan akan otomatis bergeser menjadi Ringkasan Mutasi Shift Terakhir & disimpan di database saat ganti shift.">Shift Aktif → Shift Terakhir</span></strong>
                <span class="rel-bu-note">${deltaBadge} ${baseNote}</span>
              </div>
              <div class="rel-bu-stats">
                <span class="rel-bu-stat rel-bu-stat--occ"><b>${curOccTotal}</b> terisi / ${totalBedsCnt}</span>
                <span class="rel-bu-stat rel-bu-stat--empty" title="${esc('Laki-laki: ' + (emptyG.l.join(', ') || '-') + ' | Perempuan: ' + (emptyG.p.join(', ') || '-') + (emptyG.iso.length ? ' | Isolasi: ' + emptyG.iso.join(', ') : ''))}"><b>${cnt.empty}</b> kosong siap <span class="rel-bu-gender"><span class="rel-bu-g rel-bu-g--l">♂ Laki-laki ${emptyG.l.length}</span><span class="rel-bu-g rel-bu-g--p">♀ Perempuan ${emptyG.p.length}</span>${emptyG.iso.length ? `<span class="rel-bu-g rel-bu-g--i">Isolasi ${emptyG.iso.length}</span>` : ''}</span></span>
                <span class="rel-bu-stat rel-bu-stat--booking"><b>${cnt.booking}</b> booking</span>
                <span class="rel-bu-stat rel-bu-stat--out"><b>${cnt.out}</b> baru keluar</span>
                <span class="rel-bu-stat rel-bu-stat--broken"><b>${cnt.broken}</b> rusak</span>
              </div>
              <div class="rel-bu-rooms">${roomHtml}</div>
              <div class="rel-bu-legend">
                <span><i class="rel-bu-bed rel-bu-bed--occ"></i>Terisi</span><span><i class="rel-bu-bed rel-bu-bed--new"></i>Baru shift ini</span><span><i class="rel-bu-bed rel-bu-bed--moved"></i>Pindah posisi</span><span><i class="rel-bu-bed rel-bu-bed--out"></i>Keluar</span><span><i class="rel-bu-bed rel-bu-bed--empty"></i>Kosong</span><span><i class="rel-bu-bed rel-bu-bed--booking"></i>Booking</span><span><i class="rel-bu-bed rel-bu-bed--broken"></i>Rusak</span>
              </div>
              <div class="rel-bu-events">${evHtml}</div>
            </div>`;
        })();

        return `
          ${bedPanelHtml}
          <div class="rel-mutation-strip">
            <div class="rel-mutation-top">
              <strong class="rel-mut-title">📋 Ringkasan Mutasi Shift Terakhir <span class="rel-mut-sub">Shift ${esc(lastShift)}${esc(shiftDateHint)}</span>${lockBadge}</strong>
              <div class="rel-shift-chips">
                <span class="rel-shift-chip rel-shift-chip--pagi">Baru Pagi: ${pagiNewBeds.length}</span>
                <span class="rel-shift-chip rel-shift-chip--sore">Baru Sore: ${soreNewBeds.length}</span>
                <span class="rel-shift-chip rel-shift-chip--malam">Baru Malam: ${malamNewBeds.length}</span>
              </div>
            </div>
            <div class="rel-mut-pills">
              ${[
                ['baru', '➕', 'Pasien Baru', cntBaru, fmtBeds(lastShiftNewBeds)],
                ['pulang', '🏠', 'Pulang', cntPulang, fmtBeds(allPulangBeds)],
                ['pindah', '🔀', 'Pindah', cntPindah, fmtBeds(allPindahBeds)],
                ['meninggal', '🕊️', 'Meninggal', cntMeninggal, fmtBeds(allMeninggalBeds)],
                ['kosong', '🟢', 'Bed Kosong Siap • saat ini', freeBedList.length, fmtBedsGender(freeBedList)],
                ['booking', '📌', 'Booking • saat ini', bookingBedList.length, fmtBeds(bookingBedList)]
              ].map(([k, ic, lbl, n, beds]) => `
                <div class="rel-mut-pill rel-mut-pill--${k}${n ? '' : ' is-zero'}">
                  <div class="rel-mut-head"><span class="rel-mut-ic" aria-hidden="true">${ic}</span><span class="rel-mut-lbl">${lbl}</span></div>
                  <div class="rel-mut-num">${n}</div>
                  <div class="rel-mut-beds">${n ? esc(String(beds).replace(/^\s*\(|\)\s*$/g, '')) : '—'}</div>
                </div>`).join('')}
            </div>
          </div>
        `;
      })()}

      <div id="relasionalSubContent"></div>
    `;

    const sub = document.getElementById('relasionalSubContent');
    if (subTab === 'bedmap') renderBedMapView(sub, st, liveBedCtx);
    else renderTablesView(sub, st);

    // Sinkronkan juga panel Log SBAR di tab Operan Jaga Shift jika sedang terbuka
    const sbarHost = document.getElementById('handoverSbarView');
    if (sbarHost && sbarHost.style.display !== 'none') {
      renderHandoverView(sbarHost, st);
    }
  }

  function renderHandoverInto(containerOrId) {
    const el = typeof containerOrId === 'string'
      ? document.getElementById(containerOrId)
      : containerOrId;
    if (!el) return;
    const st = getEnrichedState();
    renderHandoverView(el, st);
  }

  function kpiCard(title, val, sub, tone) {
    const toneMap = {
      '#1d4ed8': 'primary',
      '#15803d': 'emerald',
      '#d97706': 'amber',
      '#dc2626': 'danger',
      '#7c3aed': 'purple',
      primary: 'primary',
      emerald: 'emerald',
      amber: 'amber',
      danger: 'danger',
      purple: 'purple'
    };
    const cls = toneMap[tone] ? `rel-kpi-val--${toneMap[tone]}` : 'rel-kpi-val--primary';
    return `<div class="rel-kpi-card"><div class="rel-kpi-title">${title}</div><div class="rel-kpi-val ${cls}">${val}</div><div class="rel-kpi-sub">${sub}</div></div>`;
  }

  function renderBedMapView(el, st, liveBedCtx) {
    const ctx = liveBedCtx || {
      curSh: currentShiftWib(),
      activeTabIso: todayWibStr(),
      lastShift: '',
      movesByTo: {},
      curNewSet: new Set(),
      newlyOccupiedSet: new Set(),
      outByBed: {}
    };
    const a = st.analytics;
    const liveMod = window.KakapLiveLastCol;
    const liveState = (liveMod && typeof liveMod.getState === 'function') ? liveMod.getState() : null;
    const liveCount = (liveState && liveState.status === 'ready') ? Object.keys(liveState.byBed || {}).length : 0;
    const bookingMap = getMergedBookingMap(liveState);
    const bookingCount = Object.keys(bookingMap).length;
    const occupiedBedSet = new Set(liveCount > 0 ? Object.keys(liveState.byBed || {}) : st.activeEpisodes.map(e => e.Bed_Saat_Ini));
    const bookingOnEmpty = Object.keys(bookingMap).filter(id => !occupiedBedSet.has(id)).length;
    const bookingOnOccupied = bookingCount - bookingOnEmpty;
    const dispOccupied = liveCount > 0 ? liveCount : a.occupiedCount;
    const dispBorReady = a.readyBeds > 0 ? Math.round((dispOccupied / a.readyBeds) * 1000) / 10 : 0;
    const dispBorTotal = Math.round((dispOccupied / 41) * 1000) / 10;
    const dispEmptyReady = Math.max(0, a.readyBeds - dispOccupied);
    const dispFreeReady = Math.max(0, dispEmptyReady - bookingOnEmpty);
    const freeBedsByGender = (st.beds || [])
      .filter(b => b.Status_Operasional === 'Aktif' && !occupiedBedSet.has(b.Bed_ID) && !bookingMap[b.Bed_ID])
      .reduce((acc, b) => {
        if (b.Kategori_Gender === 'Perempuan') acc.p++;
        else if (b.Kategori_Gender === 'Laki-laki') acc.l++;
        else acc.iso++;
        return acc;
      }, { l: 0, p: 0, iso: 0 });
    const freeGenderTxt = `Laki-laki: ${freeBedsByGender.l} • Perempuan: ${freeBedsByGender.p}` + (freeBedsByGender.iso ? ` • Isolasi: ${freeBedsByGender.iso}` : '');
    const bookingSub = bookingOnOccupied > 0
      ? `${bookingOnEmpty} bed kosong • ${bookingOnOccupied} antre bed terisi`
      : 'Menunggu masuk ruangan';
    const liveBarHtml = (liveMod && typeof liveMod.renderInlineStatusBarHtml === 'function')
      ? liveMod.renderInlineStatusBarHtml()
      : '';

    el.innerHTML = `
      ${liveBarHtml}
      <div class="rel-kpi-grid">
        ${kpiCard('Terisi Aktif', `${dispOccupied} / ${a.readyBeds}`, 'Bed siap pakai', 'primary')}
        ${kpiCard('BOR Siap Pakai', `${dispBorReady}%`, `Total 41 bed: ${dispBorTotal}%`, dispBorReady > 85 ? 'danger' : 'emerald')}
        ${kpiCard('Bed Kosong Siap', dispFreeReady, `${freeGenderTxt} • Rusak: ${a.brokenBeds}`, 'emerald')}
        ${kpiCard('Booking Bed', bookingCount, bookingSub, 'purple')}
        ${kpiCard('Tugas Pending', st.activeEpisodes.reduce((s, e) => s + e.pendingCount, 0), 'Terbawa lintas shift', 'amber')}
        ${kpiCard('LOS > 7 Hari', a.prolongedPatients.length, 'Peringatan INA-CBGs', 'danger')}
      </div>

      <div class="rel-legend-bar">
        <span class="rel-legend-pill rel-legend-pill--male"><span class="rel-swatch rel-swatch--male"></span> Laki-laki (Kakap 1,5,6,7,9)</span>
        <span class="rel-legend-pill rel-legend-pill--female"><span class="rel-swatch rel-swatch--female"></span> Perempuan (Kakap 2,3,4,8,10)</span>
        <span class="rel-legend-pill rel-legend-pill--iso"><span class="rel-swatch rel-swatch--iso"></span> Isolasi (Bed 41)</span>
      </div>

      <style>
        .rel-bed-grid-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
        .rel-bed-iso-row { display: grid; grid-template-columns: minmax(260px, 420px); gap: 10px; margin-top: 10px; }
        @media (max-width: 1024px) { .rel-bed-grid-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
        @media (max-width: 600px) { .rel-bed-grid-4, .rel-bed-iso-row { grid-template-columns: 1fr; } }
      </style>

      ${(() => {
        const renderCard = (b) => {
          const isBroken = b.Status_Operasional !== 'Aktif';
          const pt = b.patient;
          const livePt = (!isBroken && liveMod && typeof liveMod.getForBed === 'function')
            ? liveMod.getForBed(b.Bed_ID)
            : null;
          const moveInfo = ctx.movesByTo ? ctx.movesByTo[b.Bed_ID] : null;
          const isLiveNewShift = Boolean(ctx.curNewSet && ctx.curNewSet.has(b.Bed_ID));
          const isLiveNewlyOcc = Boolean(ctx.newlyOccupiedSet && ctx.newlyOccupiedSet.has(b.Bed_ID));
          const outInfo = ctx.outByBed ? ctx.outByBed[b.Bed_ID] : null;
          let gKey = 'male';
          if (b.Kategori_Gender === 'Perempuan') gKey = 'female';
          else if (b.Kategori_Gender === 'Isolasi') gKey = 'iso';
          const liveStateMod = moveInfo
            ? ' rel-bed-card--live-moved'
            : ((isLiveNewShift || isLiveNewlyOcc) ? ' rel-bed-card--live-new' : '');
          const cardMod = (isBroken ? 'rel-bed-card--broken' : `rel-bed-card--${gKey}`) + liveStateMod;
          const dispName = (livePt && livePt.name) ? livePt.name : (pt ? pt.Nama_Pasien : '');
          const dispMr = (livePt && livePt.mrNo && livePt.mrNo !== '-') ? livePt.mrNo : (pt ? pt.No_RM : '-');
          const dispPayer = (livePt && livePt.jaminan && livePt.jaminan !== '-') ? normalizePayer(livePt.jaminan) : (pt ? pt.Penjamin : '-');
          const dispDpjp = (livePt && livePt.dpjp && livePt.dpjp !== '-') ? livePt.dpjp : (pt ? pt.DPJP_Utama : '-');
          const dispDx = (livePt && livePt.diagnosa && livePt.diagnosa !== '-') ? livePt.diagnosa : (pt ? pt.Diagnosa_Medis : '-');
          const outTypeLabel = { blpl: 'Pulang BLPL', aps: 'Pulang APS', pindah: 'Pindah Ruangan', meninggal: 'Meninggal' };

          const liveLastColBox = (livePt && livePt.text) ? `
            <div class="bed-last-col-box" style="cursor:pointer;" onclick="event.stopPropagation(); window.KakapLiveLastCol.openDetailModal('${esc(b.Bed_ID)}')" title="Klik untuk membaca lengkap isi kolom ${esc(livePt.colName)}">
              <div class="bed-last-col-header">
                <span class="bed-last-col-title">${esc(livePt.colName)}</span>
                <button type="button" class="bed-last-col-copy-btn" onclick="event.stopPropagation(); window.KakapLiveLastCol.copyOne(this, '${esc(b.Bed_ID)}')">Salin</button>
              </div>
              <div class="bed-last-col-text">${esc(livePt.text)}</div>
            </div>
          ` : '';

          return `
            <div class="rel-bed-card ${cardMod}"${(b.Bed_ID !== 'ISOLASI' && b.Kode_Kamar !== 'Isolasi') ? ` oncontextmenu="window.KakapRelasional.openBedContextMenu(event,'${esc(b.Bed_ID)}','${esc(b.Kode_Kamar)}','${esc(b.Kategori_Gender)}')"` : ''}>
              <div>
                <div class="rel-bed-top">
                  <strong class="rel-bed-id">Bed ${esc(b.Bed_ID)} <span class="rel-bed-room">(${esc(b.Kode_Kamar)})</span></strong>
                  <span class="rel-bed-gender rel-bed-gender--${gKey}">${esc(b.Kategori_Gender)}</span>
                </div>
                ${isBroken ? `
                  <div class="rel-bed-broken-msg">${esc(b.Alasan_NonAktif || 'Rusak-Maintenance')}</div>
                ` : pt ? `
                  <div class="rel-bed-body" style="margin-top:8px;">
                    <div class="rel-pt-row">
                      <strong class="rel-pt-name" title="${esc(dispName)}">${esc(dispName)}</strong>
                      <span class="rel-los-badge${pt.isProlongedLos ? ' rel-los-badge--prolonged' : ''}">LOS ${pt.los}h</span>
                    </div>
                    <div class="rel-pt-meta">RM: ${esc(dispMr)} &bull; <strong>${esc(dispPayer)}</strong></div>
                    <div class="rel-pt-dpjp" title="${esc(dispDpjp)}">DPJP: ${esc(dispDpjp)}</div>
                    <div class="rel-pt-dx" title="${esc(dispDx)}">Dx: ${esc(dispDx)}</div>
                    ${liveLastColBox}
                    <div class="rel-pt-tags">
                      ${moveInfo ? `<span class="rel-tag rel-tag--moved" title="Mengikuti Update Bed Terakhir">🔀 Pindah dari Bed ${esc(moveInfo.from)}</span>` : ''}
                      ${(pt.Is_Pasien_Baru_Hari_Ini || isSameDateStr(pt.Tgl_Jam_Masuk, ctx.activeTabIso || todayWibStr()) || isLiveNewShift) ? (() => {
                        const sh = pt.Shift_Masuk || (isLiveNewShift ? ctx.curSh : '');
                        const tagMod = sh === 'Malam' ? 'rel-tag--new-malam' : (sh === 'Sore' ? 'rel-tag--new-sore' : 'rel-tag--new-pagi');
                        return `<button type="button" class="rel-tag ${tagMod}" onclick="window.KakapRelasional.cycleNewPatientShift('${esc(pt.ID_Episode)}')" title="Klik untuk ubah shift masuk (Pagi / Sore / Malam)">Pasien Baru${sh ? ' • Shift ' + esc(sh) : ' Hari Ini'}</button>`;
                      })() : (isLiveNewlyOcc ? `<span class="rel-tag rel-tag--new-sore">➕ Baru terisi${ctx.lastShift ? ' vs Shift ' + esc(ctx.lastShift) : ''}</span>` : '')}
                      ${pt.Sheet_Status_Tag ? `<span class="rel-tag rel-tag--sheet">${esc(pt.Sheet_Status_Tag)}</span>` : ''}
                      ${bookingMap[b.Bed_ID] ? `<span class="rel-tag" style="background:#eef2ff;color:#4338ca;border:1px solid #c7d2fe;" title="${(window.state && window.state.clinicalUnlocked) ? esc(bookingMap[b.Bed_ID].text || bookingMap[b.Bed_ID].rawLabel || 'Bed Booking') : 'Bed dibooking'}">BOOKING</span>` : ''}
                      ${pt.pendingCount > 0 ? `<span class="rel-tag rel-tag--pending">${pt.pendingCount} Tugas Pending</span>` : ''}
                    </div>
                  </div>
                ` : livePt ? `
                  <div class="rel-bed-body" style="margin-top:8px;cursor:pointer;" onclick="window.KakapLiveLastCol.openDetailModal('${esc(b.Bed_ID)}')">
                    <div class="rel-pt-row">
                      <strong class="rel-pt-name" title="${esc(livePt.name)}">${esc(livePt.name)}</strong>
                    </div>
                    <div class="rel-pt-meta">RM: ${esc(livePt.mrNo || '-')} &bull; <strong>${esc(livePt.jaminan || '-')}</strong></div>
                    <div class="rel-pt-dpjp" title="${esc(livePt.dpjp)}">DPJP: ${esc(livePt.dpjp || '-')}</div>
                    <div class="rel-pt-dx" title="${esc(livePt.diagnosa)}">Dx: ${esc(livePt.diagnosa || '-')}</div>
                    ${liveLastColBox}
                  </div>
                ` : bookingMap[b.Bed_ID] ? (() => {
                  const bk = bookingMap[b.Bed_ID];
                  const unlocked = !!(window.state && window.state.clinicalUnlocked);
                  const bkDesc = unlocked
                    ? esc(bk.text || bk.rawLabel || 'Bed Booking')
                    : 'Bed dibooking (masuk Portal Perawat untuk lihat detail)';
                  return `
                    <div class="rel-bed-body" style="margin-top:8px;">
                      <span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:800;background:#eef2ff;color:#4338ca;border:1px solid #c7d2fe;">BOOKING • ${esc(bk.colName || 'PAGI')}</span>
                      <div style="margin-top:6px;font-size:0.78rem;color:var(--text-secondary);line-height:1.35;">${bkDesc}</div>
                    </div>
                  `;
                })() : outInfo ? `
                  <div class="rel-bed-body" style="margin-top:8px;">
                    <span class="rel-tag rel-tag--out">🚪 Baru Keluar (${esc(outTypeLabel[outInfo.type] || 'Keluar')})</span>
                    ${outInfo.name ? `<div style="margin-top:5px;font-size:0.76rem;color:var(--text-secondary);">Eks: ${esc(shortPatientName(outInfo.name))}</div>` : ''}
                    <div class="rel-bed-empty" style="margin-top:6px;">Bed Kosong Siap Pakai</div>
                  </div>
                ` : `
                  <div class="rel-bed-empty" style="margin-top:8px;">Bed Kosong Siap Pakai</div>
                `}
              </div>
              <div class="rel-bed-actions">
                ${isBroken ? `
                  <button type="button" class="rel-btn rel-btn--muted" style="flex:1;" onclick="window.KakapRelasional.toggleBed('${esc(b.Bed_ID)}','Aktif')">Aktifkan Kembali</button>
                ` : pt ? `
                  <button type="button" class="rel-btn rel-btn--primary" onclick="window.KakapRelasional.openHandoverModal('${esc(pt.ID_Episode)}','${esc(b.Bed_ID)}')">SBAR</button>
                  <button type="button" class="rel-btn rel-btn--transfer" onclick="window.KakapRelasional.openTransferModal('${esc(pt.ID_Episode)}')">Pindah</button>
                  <button type="button" class="rel-btn rel-btn--discharge" onclick="window.KakapRelasional.openDischargeModal('${esc(pt.ID_Episode)}')">Pulang</button>
                ` : `
                  <button type="button" class="rel-btn rel-btn--admit" onclick="window.KakapRelasional.openAdmitModal('${esc(b.Bed_ID)}','${esc(b.Kategori_Gender)}')">+ Pasien Baru</button>
                  <button type="button" class="rel-btn rel-btn--booking${bookingMap[b.Bed_ID] ? ' rel-btn--booking-active' : ''}" onclick="window.KakapRelasional.openBookingModal('${esc(b.Bed_ID)}','${esc(b.Kategori_Gender)}')" title="${bookingMap[b.Bed_ID] ? 'Edit / Batalkan Booking Bed' : 'Tandai Bed Dibooking'}">${bookingMap[b.Bed_ID] ? 'Booking ✓' : 'Booking'}</button>
                  <button type="button" class="rel-btn rel-btn--muted" onclick="window.KakapRelasional.toggleBed('${esc(b.Bed_ID)}','Rusak-Maintenance')" title="Tandai Bed Rusak / Maintenance">Non-aktif</button>
                `}
              </div>
            </div>
          `;
        };
        const regularBeds = st.beds.filter(b => b.Kategori_Gender !== 'Isolasi' && b.Bed_ID !== 'ISOLASI');
        const isoBeds = st.beds.filter(b => b.Kategori_Gender === 'Isolasi' || b.Bed_ID === 'ISOLASI');
        return `
          <div class="rel-bed-grid-4">${regularBeds.map(renderCard).join('')}</div>
          ${isoBeds.length ? `
            <div class="rel-iso-section">
              <div class="rel-iso-heading"><span class="rel-swatch rel-swatch--iso"></span> Kamar Isolasi Khusus (1 Bed)</div>
              <div class="rel-bed-iso-row">${isoBeds.map(renderCard).join('')}</div>
            </div>
          ` : ''}
        `;
      })()}
    `;
  }

  function renderHandoverView(el, st) {
    if (!st.activeEpisodes.length) {
      el.innerHTML = `<div style="padding:28px;text-align:center;border-radius:12px;background:var(--bg-card);border:1px solid var(--border-color);color:var(--text-muted);">Belum ada pasien aktif dirawat. Silakan tambahkan pasien baru melalui tab <strong>Visual Bed Map</strong>.</div>`;
      return;
    }
    el.innerHTML = `<div style="display:flex;flex-direction:column;gap:12px;">
      ${st.activeEpisodes.map(pt => `
        <div style="padding:16px;border-radius:12px;background:var(--bg-card);border:1px solid var(--border-color);box-shadow:var(--shadow-sm);">
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;border-bottom:1px solid var(--border-color);padding-bottom:10px;margin-bottom:10px;">
            <div>
              <strong style="color:var(--accent-primary);">Bed ${esc(pt.Bed_Saat_Ini)}</strong> —
              <strong>${esc(pt.Nama_Pasien)}</strong>
              <span style="font-size:0.8rem;color:var(--text-muted);">(RM: ${esc(pt.No_RM)} &bull; ${esc(pt.Penjamin)} &bull; LOS ${pt.los}h)</span>
            </div>
            <button type="button" class="btn btn-sm btn-primary" onclick="window.KakapRelasional.openHandoverModal('${esc(pt.ID_Episode)}','${esc(pt.Bed_Saat_Ini)}')">+ Catat SBAR Shift ${esc(currentShiftWib())}</button>
          </div>
          <div style="font-size:0.83rem;margin-bottom:10px;color:var(--text-secondary);"><strong>DPJP:</strong> ${esc(pt.DPJP_Utama)} | <strong>Diagnosa:</strong> ${esc(pt.Diagnosa_Medis)}</div>
          ${pt.latestSbar ? `
            <div style="margin-bottom:12px;border-radius:10px;background:var(--pill-blue-bg);border:1px solid var(--pill-blue-border);overflow:hidden;">
              <div style="padding:7px 12px;border-bottom:1px solid var(--pill-blue-border);font-size:0.78rem;font-weight:700;color:var(--pill-blue-ink);">
                SBAR Terakhir &bull; ${esc(pt.latestLogDate)}
              </div>
              <div style="padding:12px 14px;background:var(--bg-surface);color:var(--text-primary);font-size:0.85rem;line-height:1.6;white-space:pre-line;word-break:break-word;overflow-wrap:anywhere;">${esc(pt.latestSbar)}</div>
            </div>
          ` : ''}
          <div style="margin-top:14px;padding-top:12px;border-top:1px dashed var(--border-subtle);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
              <strong style="font-size:0.86rem;color:var(--pill-amber-ink);">Checklist Tugas Pending (${pt.pendingCount})</strong>
              ${pt.pendingCount > 0 ? `<span style="font-size:0.74rem;color:var(--text-muted);">Baca seluruh instruksi sebelum menandai selesai</span>` : ''}
            </div>
            ${pt.pendingCount === 0 ? `<div style="padding:10px 12px;border-radius:8px;background:var(--pill-emerald-bg);border:1px solid var(--pill-emerald-border);font-size:0.82rem;color:var(--pill-emerald-ink);font-weight:600;">Tidak ada tugas pending.</div>` : `
              <div style="display:flex;flex-direction:column;gap:10px;">
                ${pt.pendingTasks.map((tk, idx) => `
                  <div style="border-radius:10px;background:var(--pill-amber-bg);border:1px solid var(--pill-amber-border);border-left:4px solid var(--accent-amber);padding:12px 14px;display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
                      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
                        <span style="padding:2px 9px;border-radius:999px;background:var(--bg-surface);border:1px solid var(--pill-amber-border);color:var(--pill-amber-ink);font-size:0.74rem;font-weight:700;">${idx + 1}. ${esc(tk.label)}</span>
                        <span style="color:var(--text-secondary);font-size:0.75rem;font-weight:500;">${esc(tk.tanggal)} &bull; Shift ${esc(tk.shift)}${tk.perawat ? ' &bull; ' + esc(tk.perawat) : ''}</span>
                      </div>
                      <button type="button" onclick="window.KakapRelasional.completeTask('${esc(tk.logId)}','${esc(tk.field)}')" style="flex-shrink:0;padding:6px 12px;border-radius:7px;border:none;background:var(--accent-emerald);color:var(--text-inverse);font-weight:700;font-size:0.77rem;cursor:pointer;">Tandai Selesai</button>
                    </div>
                    <div style="padding:10px 12px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border-subtle);color:var(--text-primary);font-size:0.88rem;line-height:1.6;white-space:pre-line;word-break:break-word;overflow-wrap:anywhere;">${esc(tk.desc)}</div>
                  </div>
                `).join('')}
              </div>
            `}
          </div>
        </div>
      `).join('')}
    </div>`;
  }

  function renderAnalyticsView(el, st) {
    const a = st.analytics;
    const totAct = Math.max(1, a.occupiedCount);
    el.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:14px;">
        ${kpiCard('BOR (Bed Siap Pakai)', `${a.borReady}%`, 'Ideal Barber-Johnson: 60–85%', a.borReady > 85 ? '#dc2626' : '#15803d')}
        ${kpiCard('ALOS (Rata-rata Rawat)', a.alos !== null ? `${a.alos} hari` : '—', a.alos !== null ? 'Ideal: 6–9 hari' : 'Belum ada pasien keluar', '#1d4ed8')}
        ${kpiCard('TOI (Interval Kosong)', a.toi !== null ? `${a.toi} hari` : '—', a.toi !== null ? 'Ideal: 1–3 hari' : 'Belum ada pasien keluar', '#4f46e5')}
        ${kpiCard('BTO (Perputaran Bed)', a.bto !== null ? `${a.bto}x` : '—', `Pasien keluar tercatat: ${a.totalDischarged}`, '#7c3aed')}
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px;margin-bottom:14px;">
        <div style="padding:14px;border-radius:12px;background:var(--bg-card);border:1px solid var(--border-color);">
          <h3 style="margin:0 0 10px 0;font-size:0.95rem;">💳 Bauran Penjamin (Payer Mix Pasien Aktif)</h3>
          ${Object.keys(a.payerMix).map(k => {
            const cnt = a.payerMix[k];
            const pct = Math.round((cnt / totAct) * 100);
            return `<div style="margin-bottom:8px;font-size:0.82rem;"><div style="display:flex;justify-content:space-between;font-weight:600;"><span>${esc(k)}</span><span>${cnt} pasien (${pct}%)</span></div><div style="height:8px;border-radius:999px;background:var(--bg-surface);overflow:hidden;margin-top:3px;"><div style="width:${pct}%;height:100%;background:#2563eb;"></div></div></div>`;
          }).join('')}
        </div>
        <div style="padding:14px;border-radius:12px;background:var(--bg-card);border:1px solid var(--border-color);">
          <h3 style="margin:0 0 10px 0;font-size:0.95rem;">🩺 Volume Pasien Aktif per DPJP</h3>
          ${a.dpjpVolume.length ? a.dpjpVolume.slice(0, 12).map(d => `<div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid var(--border-color);font-size:0.82rem;"><span>${esc(d.dpjp)}</span><strong style="color:#1d4ed8;">${d.count} pasien</strong></div>`).join('') : '<div style="font-size:0.82rem;color:var(--text-muted);">Belum ada data.</div>'}
        </div>
      </div>

      <div style="padding:14px;border-radius:12px;background:var(--bg-card);border:1px solid #fca5a5;margin-bottom:14px;">
        <h3 style="margin:0 0 8px 0;font-size:0.95rem;color:#b91c1c;">⚠️ Deteksi Dini Prolonged LOS (&gt; 7 Hari) — Risiko Selisih Tarif INA-CBGs</h3>
        ${a.prolongedPatients.length === 0 ? '<div style="font-size:0.83rem;color:#15803d;">✅ Tidak ada pasien dengan LOS &gt; 7 hari saat ini.</div>' : `
          <div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:0.84rem;">
            <thead><tr style="background:#fef2f2;color:#991b1b;text-align:left;"><th style="padding:7px;">Bed</th><th style="padding:7px;">Pasien</th><th style="padding:7px;">Penjamin</th><th style="padding:7px;">DPJP</th><th style="padding:7px;">LOS</th></tr></thead>
            <tbody>${a.prolongedPatients.map(p => `<tr style="border-top:1px solid var(--border-color);"><td style="padding:7px;font-weight:700;">Bed ${esc(p.Bed_Saat_Ini)}</td><td style="padding:7px;">${esc(p.Nama_Pasien)}</td><td style="padding:7px;">${esc(p.Penjamin)}</td><td style="padding:7px;">${esc(p.DPJP_Utama)}</td><td style="padding:7px;font-weight:800;color:#dc2626;">${p.los} hari</td></tr>`).join('')}</tbody>
          </table></div>
        `}
      </div>

      <div style="padding:14px;border-radius:12px;background:var(--bg-card);border:1px solid var(--border-color);margin-bottom:14px;">
        <h3 style="margin:0 0 8px 0;font-size:0.95rem;">👩‍⚕️ Riwayat Sensus Terkunci &amp; Rasio Beban Kerja Perawat</h3>
        ${st.census.length === 0 ? '<div style="font-size:0.82rem;color:var(--text-muted);">Belum ada riwayat sensus shift yang dikunci.</div>' : `
          <div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:0.84rem;">
            <thead><tr style="background:var(--bg-surface);text-align:left;"><th style="padding:7px;">Tanggal / Shift</th><th style="padding:7px;">Pasien Akhir</th><th style="padding:7px;">Perawat Jaga</th><th style="padding:7px;">Rasio</th><th style="padding:7px;">BOR Siap</th><th style="padding:7px;">Dikunci Oleh</th></tr></thead>
            <tbody>${st.census.map(c => `<tr style="border-top:1px solid var(--border-color);"><td style="padding:7px;">${esc(c.Tanggal)} (${esc(c.Shift)})</td><td style="padding:7px;font-weight:700;">${esc(c.Pasien_Akhir)}</td><td style="padding:7px;">${esc(c.Jumlah_Perawat_Jaga)} org</td><td style="padding:7px;font-weight:800;color:#4f46e5;">${esc(c.Rasio_Pasien_Perawat)}</td><td style="padding:7px;">${esc(c.BOR_Siap_Pakai_Pct)}%</td><td style="padding:7px;">${esc(c.Dikunci_Oleh)}</td></tr>`).join('')}</tbody>
          </table></div>
        `}
      </div>

      <div style="padding:14px;border-radius:12px;background:var(--bg-card);border:1px solid var(--border-color);">
        <h3 style="margin:0 0 8px 0;font-size:0.95rem;">📋 Riwayat Mutasi Shift Terakhir (Tersimpan di Database)</h3>
        ${(!st.shiftMutations || st.shiftMutations.length === 0) ? '<div style="font-size:0.82rem;color:var(--text-muted);">Belum ada riwayat mutasi shift tersimpan.</div>' : `
          <div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:0.84rem;">
            <thead><tr style="background:var(--bg-surface);text-align:left;"><th style="padding:7px;">Tanggal / Shift</th><th style="padding:7px;">Status</th><th style="padding:7px;">Terisi / Kosong</th><th style="padding:7px;">Baru</th><th style="padding:7px;">Pulang</th><th style="padding:7px;">Pindah</th><th style="padding:7px;">Meninggal</th><th style="padding:7px;">Pergeseran Bed</th></tr></thead>
            <tbody>${st.shiftMutations.map(m => {
              const mv = Array.isArray(m.Pindah_Posisi) ? m.Pindah_Posisi.map(x => `${x.from}→${x.to}`).join(', ') : '';
              return `<tr style="border-top:1px solid var(--border-color);"><td style="padding:7px;">${esc(m.Tanggal)} (${esc(m.Shift)})</td><td style="padding:7px;">${esc(m.Status_Shift)}</td><td style="padding:7px;font-weight:700;">${m.Terisi_Akhir != null ? esc(m.Terisi_Akhir) : '—'} / ${m.Kosong_Siap != null ? esc(m.Kosong_Siap) : '—'}</td><td style="padding:7px;">${esc(m.Baru_Count)}</td><td style="padding:7px;">${esc(m.Pulang_Count)}</td><td style="padding:7px;">${esc(m.Pindah_Count)}</td><td style="padding:7px;">${esc(m.Meninggal_Count)}</td><td style="padding:7px;">${mv ? esc(mv) : '—'}</td></tr>`;
            }).join('')}</tbody>
          </table></div>
        `}
      </div>
    `;
  }

  function renderTablesView(el, st) {
    el.innerHTML = `
      <div style="padding:16px;border-radius:12px;background:var(--bg-card);border:1px solid var(--border-color);">
        <h3 style="margin:0 0 6px 0;font-size:1rem;">🗄️ Ekspor Tabel Database Relasional (Format CSV Siap Excel / Audit)</h3>
        <p style="margin:0 0 14px 0;font-size:0.84rem;color:var(--text-muted);">Setiap tabel menggunakan skema relasional terstruktur tanpa duplikasi tab harian.</p>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;">
          <div style="padding:12px;border-radius:10px;background:var(--bg-surface);border:1px solid var(--border-color);">
            <strong>1. Master_Bed</strong><div style="font-size:0.8rem;color:var(--text-muted);margin:4px 0 8px 0;">${st.beds.length} bed terdaftar</div>
            <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapRelasional.exportTableCsv('masterBeds','Master_Bed')">📥 Unduh CSV</button>
          </div>
          <div style="padding:12px;border-radius:10px;background:var(--bg-surface);border:1px solid var(--border-color);">
            <strong>2. Registrasi_Pasien</strong><div style="font-size:0.8rem;color:var(--text-muted);margin:4px 0 8px 0;">${st.allEpisodes.length} episode rawat</div>
            <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapRelasional.exportTableCsv('episodes','Registrasi_Pasien')">📥 Unduh CSV</button>
          </div>
          <div style="padding:12px;border-radius:10px;background:var(--bg-surface);border:1px solid var(--border-color);">
            <strong>3. Log_Shift_Handover</strong><div style="font-size:0.8rem;color:var(--text-muted);margin:4px 0 8px 0;">${st.logs.length} log SBAR</div>
            <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapRelasional.exportTableCsv('logs','Log_Shift_Handover')">📥 Unduh CSV</button>
          </div>
          <div style="padding:12px;border-radius:10px;background:var(--bg-surface);border:1px solid var(--border-color);">
            <strong>4. Sensus_Harian_Otomatis</strong><div style="font-size:0.8rem;color:var(--text-muted);margin:4px 0 8px 0;">${st.census.length} sensus terkunci</div>
            <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapRelasional.exportTableCsv('census','Sensus_Harian_Otomatis')">📥 Unduh CSV</button>
          </div>
          <div style="padding:12px;border-radius:10px;background:var(--bg-surface);border:1px solid var(--border-color);">
            <strong>5. Riwayat_Mutasi_Shift</strong><div style="font-size:0.8rem;color:var(--text-muted);margin:4px 0 8px 0;">${(st.shiftMutations || []).length} shift tersimpan</div>
            <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapRelasional.exportTableCsv('shiftMutations','Riwayat_Mutasi_Shift')">📥 Unduh CSV</button>
          </div>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // 4. MODAL AKSI CEPAT (MUTASI, SBAR, KUNCI SENSUS, WA/PDF)
  // =========================================================================
  function openModal(title, bodyHtml, maxWidth) {
    let m = document.getElementById('relasionalActionModal');
    if (!m) {
      m = document.createElement('div');
      m.id = 'relasionalActionModal';
      m.style.cssText = 'position:fixed;inset:0;z-index:99998;background:rgba(15,23,42,0.65);display:flex;align-items:center;justify-content:center;padding:16px;';
      m.addEventListener('click', (e) => { if (e.target === m) closeModal(); });
      document.body.appendChild(m);
    }
    const mw = maxWidth || '520px';
    m.style.display = 'flex';
    m.innerHTML = `
      <div style="width:100%;max-width:${mw};max-height:92vh;overflow-y:auto;background:var(--bg-card,#fff);color:var(--text-primary,#0f172a);border-radius:14px;border:1px solid var(--border-color);padding:22px;box-shadow:0 20px 50px rgba(0,0,0,0.3);">
        <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--border-color);padding-bottom:10px;margin-bottom:14px;">
          <h3 style="margin:0;font-size:1.05rem;">${title}</h3>
          <button type="button" onclick="window.KakapRelasional.closeModal()" style="border:none;background:transparent;font-size:1.4rem;cursor:pointer;color:var(--text-muted);">&times;</button>
        </div>
        ${bodyHtml}
      </div>
    `;
  }
  function closeModal() {
    const m = document.getElementById('relasionalActionModal');
    if (m) m.style.display = 'none';
  }

  function closeBedContextMenu() {
    const menu = document.getElementById('relBedContextMenu');
    if (menu) menu.remove();
    if (window._relCtxDismissHandler) {
      document.removeEventListener('click', window._relCtxDismissHandler);
      document.removeEventListener('keydown', window._relCtxKeyHandler);
      window.removeEventListener('scroll', window._relCtxDismissHandler, true);
      window._relCtxDismissHandler = null;
      window._relCtxKeyHandler = null;
    }
  }

  function openBedContextMenu(ev, bedId, kodeKamar, currentGender) {
    if (bedId === 'ISOLASI' || kodeKamar === 'Isolasi' || currentGender === 'Isolasi') return;
    if (ev && typeof ev.preventDefault === 'function') {
      ev.preventDefault();
      ev.stopPropagation();
    }
    closeBedContextMenu();

    const menu = document.createElement('div');
    menu.id = 'relBedContextMenu';
    menu.style.cssText = 'position:fixed;z-index:99999;min-width:235px;background:var(--bg-card,#ffffff);color:var(--text-primary,#0f172a);border:1px solid var(--border-color,#cbd5e1);border-radius:10px;box-shadow:0 12px 32px rgba(15,23,42,0.22);padding:6px;font-size:0.84rem;';

    const options = [
      { value: 'Laki-laki', icon: '👨', label: 'Laki-laki' },
      { value: 'Perempuan', icon: '👩', label: 'Perempuan' }
    ];

    const roomBedCount = (db && Array.isArray(db.masterBeds))
      ? db.masterBeds.filter(b => b.Kode_Kamar === kodeKamar).length
      : 4;

    const headerHtml = `<div style="padding:6px 10px 7px;border-bottom:1px solid var(--border-color,#e2e8f0);margin-bottom:4px;font-size:0.76rem;color:var(--text-secondary,#475569);">
      <div style="font-weight:700;color:var(--text-primary,#0f172a);">Ubah Gender 1 Kamar: ${esc(kodeKamar)}</div>
      <div>Berlaku untuk ${roomBedCount} bed &bull; Saat ini: <strong>${esc(currentGender)}</strong></div>
    </div>`;

    const itemsHtml = options.map(opt => {
      const isActive = opt.value === currentGender;
      return `<button type="button" onclick="window.KakapRelasional.setRoomGender('${esc(kodeKamar)}','${esc(opt.value)}')" style="display:flex;align-items:center;justify-content:space-between;width:100%;text-align:left;padding:7px 10px;border:none;border-radius:7px;background:${isActive ? 'var(--bg-surface,#f1f5f9)' : 'transparent'};color:var(--text-primary,#0f172a);font-weight:${isActive ? '700' : '500'};cursor:pointer;font-size:0.83rem;">
        <span>${opt.icon} ${esc(opt.label)}</span>
        ${isActive ? '<span style="font-size:0.75rem;color:#16a34a;">✓ Aktif</span>' : ''}
      </button>`;
    }).join('');

    menu.innerHTML = headerHtml + itemsHtml;
    document.body.appendChild(menu);

    const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
    const vh = window.innerHeight || document.documentElement.clientHeight || 768;
    const rect = menu.getBoundingClientRect();
    const x = Math.min((ev && ev.clientX) || 0, Math.max(8, vw - rect.width - 8));
    const y = Math.min((ev && ev.clientY) || 0, Math.max(8, vh - rect.height - 8));
    menu.style.left = `${Math.max(8, x)}px`;
    menu.style.top = `${Math.max(8, y)}px`;

    window._relCtxDismissHandler = (e) => {
      if (!e || !e.target || !menu.contains(e.target)) closeBedContextMenu();
    };
    window._relCtxKeyHandler = (e) => {
      if (e && e.key === 'Escape') closeBedContextMenu();
    };
    setTimeout(() => {
      document.addEventListener('click', window._relCtxDismissHandler);
      document.addEventListener('keydown', window._relCtxKeyHandler);
      window.addEventListener('scroll', window._relCtxDismissHandler, true);
    }, 0);
  }

  function setRoomGender(kodeKamar, newGender) {
    closeBedContextMenu();
    if (!kodeKamar || kodeKamar === 'Isolasi' || !['Laki-laki', 'Perempuan'].includes(newGender)) return;
    loadDb();
    const ts = nowWibStr();
    let updatedCount = 0;
    (db.masterBeds || []).forEach(b => {
      if (b.Kode_Kamar === kodeKamar && b.Bed_ID !== 'ISOLASI') {
        b.Kategori_Gender = newGender;
        b.Gender_Manual = true;
        b.Tgl_Update_Status = ts;
        updatedCount++;
      }
    });
    if (!updatedCount) return;
    saveDb();
    renderMainTab();
    if (typeof showToast === 'function') {
      showToast(`Gender kamar ${kodeKamar} (${updatedCount} bed) diubah menjadi ${newGender}.`, 'success');
    }
  }

  function openAdmitModal(bedId, bedGender) {
    const gOpts = bedGender === 'Isolasi'
      ? '<option value="Laki-laki">Laki-laki</option><option value="Perempuan">Perempuan</option>'
      : `<option value="${esc(bedGender)}">${esc(bedGender)} (Sesuai Kamar)</option>`;
    openModal(`+ Pasien Baru Masuk — Bed ${esc(bedId)}`, `
      <form onsubmit="window.KakapRelasional.submitAdmit(event,'${esc(bedId)}')" style="display:flex;flex-direction:column;gap:10px;font-size:0.85rem;">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div><label style="font-weight:700;">No. RM</label><input id="relRm" required style="width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid var(--border-color);"></div>
          <div><label style="font-weight:700;">Gender</label><select id="relGender" style="width:100%;padding:8px;border-radius:8px;border:1px solid var(--border-color);">${gOpts}</select></div>
        </div>
        <div><label style="font-weight:700;">Nama Lengkap Pasien</label><input id="relNama" required style="width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid var(--border-color);"></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div><label style="font-weight:700;">Penjamin</label><select id="relPenjamin" style="width:100%;padding:8px;border-radius:8px;border:1px solid var(--border-color);"><option>BPJS 3</option><option>BPJS 2</option><option>BPJS 1</option><option>Umum</option><option>Asuransi Lain</option></select></div>
          <div><label style="font-weight:700;">DPJP Utama</label><input id="relDpjp" required placeholder="dr. ... Sp.PD" style="width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid var(--border-color);"></div>
        </div>
        <div><label style="font-weight:700;">Diagnosa Medis</label><input id="relDiag" required style="width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid var(--border-color);"></div>
        <button type="submit" class="btn btn-primary" style="padding:10px;font-weight:700;">💾 Simpan Pasien Masuk</button>
      </form>
    `);
  }

  function submitAdmit(ev, bedId) {
    ev.preventDefault();
    loadDb();
    const nama = document.getElementById('relNama').value.trim();
    const gender = document.getElementById('relGender').value;
    const bed = db.masterBeds.find(b => b.Bed_ID === bedId);
    if (!bed || bed.Status_Operasional !== 'Aktif') return alert('Bed tidak aktif.');
    if (bed.Kategori_Gender !== 'Isolasi' && bed.Kategori_Gender !== gender) {
      return alert(`Validasi Gender Gagal: Bed ${bedId} khusus ${bed.Kategori_Gender}.`);
    }
    const ts = nowWibStr();
    const newEp = {
      ID_Episode: 'EP-' + Date.now(),
      No_RM: document.getElementById('relRm').value.trim(),
      Nama_Pasien: nama,
      Inisial_Pasien: makeInitials(nama),
      Gender: gender,
      Tgl_Jam_Masuk: ts,
      Is_Pasien_Baru_Hari_Ini: true,
      Shift_Masuk: currentShiftWib(),
      Penjamin: document.getElementById('relPenjamin').value,
      DPJP_Utama: document.getElementById('relDpjp').value.trim(),
      Diagnosa_Medis: document.getElementById('relDiag').value.trim(),
      Bed_Saat_Ini: bedId,
      Status_Rawat: 'Dirawat',
      Tgl_Jam_Keluar: '',
      Catatan_Keluar: '',
      Updated_At: ts
    };
    db.episodes.push(newEp);
    if (db.manualBookings && db.manualBookings[bedId]) {
      delete db.manualBookings[bedId];
    }
    saveDb();
    closeModal();
    renderMainTab();
    if (typeof showToast === 'function') showToast(`Pasien baru berhasil didaftarkan di Bed ${bedId}.`, 'success');
    pushCloudAction('admit', newEp);
  }

  function openBookingModal(bedId, bedGender) {
    loadDb();
    const liveMod = window.KakapLiveLastCol;
    const liveState = (liveMod && typeof liveMod.getState === 'function') ? liveMod.getState() : null;
    const bookingMap = getMergedBookingMap(liveState);
    const existing = bookingMap[bedId] || null;
    const isManual = Boolean(db.manualBookings && db.manualBookings[bedId]);
    const defaultShift = (existing && existing.colName) ? String(existing.colName).toUpperCase() : currentShiftWib().toUpperCase();
    const existingNote = (existing && (existing.text || existing.rawLabel)) ? String(existing.text || existing.rawLabel) : '';
    const shiftOpts = ['PAGI', 'SORE', 'MALAM'].map(s => `<option value="${s}"${s === defaultShift ? ' selected' : ''}>Shift ${s}</option>`).join('');
    openModal(`📌 Booking Bed ${esc(bedId)} (${esc(bedGender || '-')})`, `
      <form onsubmit="window.KakapRelasional.submitBooking(event,'${esc(bedId)}')" style="display:flex;flex-direction:column;gap:10px;font-size:0.85rem;">
        <div><label style="font-weight:700;">Shift Booking</label>
          <select id="relBookingShift" style="width:100%;padding:8px;border-radius:8px;border:1px solid var(--border-color);margin-top:4px;">${shiftOpts}</select>
        </div>
        <div><label style="font-weight:700;">Keterangan Booking</label>
          <textarea id="relBookingNote" rows="3" placeholder="Contoh: Booking dari IGD / Poli — Tn./Ny. ... (Dx: ...)" style="width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid var(--border-color);margin-top:4px;">${esc(existingNote)}</textarea>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <button type="submit" class="btn btn-primary" style="flex:1;padding:10px;font-weight:700;">📌 Simpan Booking</button>
          ${isManual ? `<button type="button" onclick="window.KakapRelasional.cancelBooking('${esc(bedId)}')" style="padding:10px 12px;border-radius:8px;border:1px solid #fecdd3;background:#fff1f2;color:#be123c;font-weight:700;cursor:pointer;">Batal Booking</button>` : ''}
        </div>
      </form>
    `);
  }

  function submitBooking(ev, bedId) {
    ev.preventDefault();
    loadDb();
    const bedIdx = (db.masterBeds || []).findIndex(b => b.Bed_ID === bedId);
    const bed = bedIdx >= 0 ? db.masterBeds[bedIdx] : null;
    if (!bed || bed.Status_Operasional !== 'Aktif') return alert('Bed tidak aktif.');
    const shift = (document.getElementById('relBookingShift')?.value || currentShiftWib()).toUpperCase();
    const rawNote = (document.getElementById('relBookingNote')?.value || '').trim();
    const note = rawNote || 'Bed dibooking';
    db.manualBookings[bedId] = {
      bedId,
      bedNum: bedIdx >= 0 ? bedIdx + 1 : 999,
      bedLabel: bedId === 'ISOLASI' ? 'Bed 41 (Isolasi)' : `Bed ${bedId} (${bed.Kode_Kamar})`,
      colName: shift,
      fromNameCol: false,
      rawLabel: 'BOOKING',
      text: note,
      isManual: true,
      createdAt: nowWibStr()
    };
    saveDb();
    closeModal();
    renderMainTab();
    if (typeof showToast === 'function') showToast(`Bed ${bedId} ditandai Booking (Shift ${shift}).`, 'success');
  }

  function cancelBooking(bedId) {
    loadDb();
    if (db.manualBookings && db.manualBookings[bedId]) {
      delete db.manualBookings[bedId];
      saveDb();
    }
    closeModal();
    renderMainTab();
    if (typeof showToast === 'function') showToast(`Booking Bed ${bedId} dibatalkan.`, 'info');
  }

  function normalizeGenderLabel(rawGender, fallbackBedId) {
    const g = String(rawGender || '').trim().toLowerCase();
    if (g === 'l' || g === 'laki-laki' || g === 'pria' || g === 'lk') return 'Laki-laki';
    if (g === 'p' || g === 'perempuan' || g === 'wanita' || g === 'pr') return 'Perempuan';
    if (fallbackBedId) {
      const bedDef = (db.masterBeds || []).find(b => b.Bed_ID === fallbackBedId);
      if (bedDef && (bedDef.Kategori_Gender === 'Laki-laki' || bedDef.Kategori_Gender === 'Perempuan')) {
        return bedDef.Kategori_Gender;
      }
    }
    return '';
  }

  function openTransferModal(epId) {
    const st = getEnrichedState();
    const pt = st.activeEpisodes.find(e => e.ID_Episode === epId);
    if (!pt) return;
    const ptGender = normalizeGenderLabel(pt.Gender, pt.Bed_Saat_Ini);
    const avail = st.beds.filter(b =>
      b.Status_Operasional === 'Aktif' &&
      !b.patient &&
      (b.Kategori_Gender === 'Isolasi' || !ptGender || b.Kategori_Gender === ptGender)
    );
    openModal(`⇄ Pindah Bed — ${esc(pt.Nama_Pasien)}`, `
      <form onsubmit="window.KakapRelasional.submitTransfer(event,'${esc(epId)}')" style="display:flex;flex-direction:column;gap:10px;font-size:0.85rem;">
        <div>Bed saat ini: <strong>Bed ${esc(pt.Bed_Saat_Ini)}</strong> (${esc(ptGender || pt.Gender || '-')})</div>
        <div><label style="font-weight:700;">Pilih Bed Tujuan (Otomatis Tervalidasi Gender)</label>
          <select id="relNewBed" required style="width:100%;padding:8px;border-radius:8px;border:1px solid var(--border-color);margin-top:4px;">
            ${avail.length ? avail.map(b => `<option value="${esc(b.Bed_ID)}">Bed ${esc(b.Bed_ID)} (${esc(b.Kode_Kamar)} - ${esc(b.Kategori_Gender)})</option>`).join('') : '<option value="">Tidak ada bed kosong sesuai gender</option>'}
          </select>
        </div>
        <button type="submit" class="btn btn-primary" style="padding:10px;font-weight:700;">⇄ Konfirmasi Pindah Bed</button>
      </form>
    `);
  }

  function submitTransfer(ev, epId) {
    ev.preventDefault();
    const newBed = document.getElementById('relNewBed').value;
    if (!newBed) return;
    const ep = db.episodes.find(e => e.ID_Episode === epId);
    let oldBedId = '';
    if (ep) {
      oldBedId = ep.Bed_Saat_Ini;
      ep.Bed_Saat_Ini = newBed;
      ep.Updated_At = nowWibStr();
      if (db.manualBookings && db.manualBookings[newBed]) {
        delete db.manualBookings[newBed];
      }
      saveDb();
    }
    closeModal();
    renderMainTab();
    if (typeof showToast === 'function') showToast(`Pasien dipindahkan ke Bed ${newBed}.`, 'success');
    pushCloudAction('transfer', { ID_Episode: epId, oldBedId, newBedId: newBed });
  }

  function openDischargeModal(epId) {
    const ep = db.episodes.find(e => e.ID_Episode === epId);
    if (!ep) return;
    openModal(`Mutasi Keluar — ${esc(ep.Nama_Pasien)}`, `
      <form onsubmit="window.KakapRelasional.submitDischarge(event,'${esc(epId)}')" style="display:flex;flex-direction:column;gap:10px;font-size:0.85rem;">
        <div><label style="font-weight:700;">Status Keluar</label>
          <select id="relDisStatus" style="width:100%;padding:8px;border-radius:8px;border:1px solid var(--border-color);margin-top:4px;">
            <option value="Pulang BLPL">Pulang BLPL (Sembuh/Perbaikan)</option>
            <option value="Pulang APS">Pulang APS (Atas Permintaan Sendiri)</option>
            <option value="Pindah Ruangan">Pindah Ruangan (ICU/HCU/Lainnya)</option>
            <option value="Meninggal">Meninggal</option>
          </select>
        </div>
        <div><label style="font-weight:700;">Catatan Keluar (opsional)</label><input id="relDisNote" style="width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid var(--border-color);margin-top:4px;"></div>
        <button type="submit" style="padding:10px;border-radius:8px;border:none;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;">✓ Konfirmasi Pasien Keluar</button>
      </form>
    `);
  }

  function submitDischarge(ev, epId) {
    ev.preventDefault();
    const ep = db.episodes.find(e => e.ID_Episode === epId);
    if (ep) {
      ep.Status_Rawat = document.getElementById('relDisStatus').value;
      ep.Tgl_Jam_Keluar = nowWibStr();
      ep.Catatan_Keluar = document.getElementById('relDisNote').value.trim();
      ep.Updated_At = nowWibStr();
      saveDb();
      pushCloudAction('discharge', { ID_Episode: epId, bedId: ep.Bed_Saat_Ini, Status_Rawat: ep.Status_Rawat, Catatan_Keluar: ep.Catatan_Keluar, shift: currentShiftWib() });
    }
    closeModal();
    renderMainTab();
    if (typeof showToast === 'function') showToast('Status pasien keluar berhasil dicatat.', 'success');
  }

  function openHandoverModal(epId, bedId) {
    loadDb();
    const ep = db.episodes.find(e => e.ID_Episode === epId);
    const prevLogs = db.logs.filter(l => l.ID_Episode === epId).slice().reverse();

    // Kumpulkan hingga 3 catatan shift sebelumnya (gabungan db.logs + fallback spreadsheet lintas tanggal)
    const shiftEntries = [];
    const seenShiftKeys = new Set();
    const normStr = (v) => String(v || '').trim().toUpperCase();

    for (let i = 0; i < prevLogs.length && shiftEntries.length < 3; i++) {
      const lg = prevLogs[i];
      const key = `${normStr(lg.Tanggal)}|${normStr(lg.Shift)}`;
      seenShiftKeys.add(key);
      const pendingItems = [];
      [
        { key: 'Lab', label: 'Cek Lab' },
        { key: 'Konsul', label: 'Konsul/Lapor DPJP' },
        { key: 'Advis', label: 'Balasan/Advis DPJP' },
        { key: 'Tindakan', label: 'Tindakan Khusus' }
      ].forEach(it => {
        if (lg[it.key + '_Status'] === 'Pending' && lg[it.key + '_Desc']) {
          pendingItems.push(`[${it.label}] ${lg[it.key + '_Desc']}`);
        }
      });
      if (Array.isArray(lg.Extra_Tasks)) {
        lg.Extra_Tasks.forEach(ex => {
          if (ex && ex.status === 'Pending' && ex.desc) {
            pendingItems.push(`[${ex.label || 'Instruksi Lain'}] ${ex.desc}`);
          }
        });
      }
      shiftEntries.push({
        tanggal: lg.Tanggal || '-',
        shift: lg.Shift || '-',
        perawat: lg.Perawat_Jaga || '-',
        sbar: lg.Ringkasan_SBAR || '-',
        pendingItems
      });
    }

    // Lengkapi sampai 3 shift dari data spreadsheet (mundur lintas hari) untuk pasien yang sama
    if (shiftEntries.length < 3 && window.state && window.state.data && window.state.data.recentDays) {
      const dates = Object.keys(window.state.data.recentDays).sort().reverse();
      const epRm = ep ? normStr(ep.No_RM) : '';
      const epName = ep ? normStr(ep.Nama_Pasien) : '';
      const targetBed = normStr(bedId);
      const order = [
        { k: 'malam', label: 'Malam' },
        { k: 'sore', label: 'Sore' },
        { k: 'pagi', label: 'Pagi' }
      ];

      for (let d = 0; d < dates.length && shiftEntries.length < 3; d++) {
        const dt = dates[d];
        const dayObj = window.state.data.recentDays[dt];
        if (!dayObj || !Array.isArray(dayObj.patients)) continue;
        const ptRow = dayObj.patients.find(p => {
          if (!p || p.isEmpty) return false;
          if (epRm && epRm !== '-' && normStr(p.mr) === epRm) return true;
          if (epName && normStr(p.name) === epName) return true;
          return d === 0 && normStr(p.bed) === targetBed;
        });
        if (!ptRow || !ptRow.notes) continue;
        for (let s = 0; s < order.length && shiftEntries.length < 3; s++) {
          const txt = String(ptRow.notes[order[s].k] || '').trim();
          if (!txt) continue;
          const key = `${normStr(dt)}|${normStr(order[s].label)}`;
          if (seenShiftKeys.has(key)) continue;
          seenShiftKeys.add(key);
          shiftEntries.push({
            tanggal: dt,
            shift: order[s].label,
            perawat: 'Catatan Spreadsheet',
            sbar: txt,
            pendingItems: []
          });
        }
      }
    }

    let prevNoteBoxHtml = '';
    if (shiftEntries.length > 0) {
      const cardsHtml = shiftEntries.map((item, idx) => `
        <div style="padding:8px 10px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border-subtle);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;flex-wrap:wrap;">
            <strong style="font-size:0.78rem;color:var(--pill-blue-ink);">${idx === 0 ? 'Shift Terakhir' : `Shift -${idx + 1}`} &bull; ${esc(item.tanggal)} (Shift ${esc(item.shift)})</strong>
            <span style="font-size:0.71rem;color:var(--text-muted);">${esc(item.perawat)}</span>
          </div>
          <div style="font-size:0.79rem;color:var(--text-primary);white-space:pre-line;line-height:1.45;">${esc(item.sbar)}</div>
          ${item.pendingItems && item.pendingItems.length ? `<div style="margin-top:6px;font-size:0.74rem;color:var(--pill-amber-ink);background:var(--pill-amber-bg);padding:4px 8px;border-radius:6px;border:1px solid var(--pill-amber-border);"><strong>Pending:</strong> ${esc(item.pendingItems.join(' • '))}</div>` : ''}
        </div>
      `).join('');

      prevNoteBoxHtml = `
        <div style="padding:10px 12px;border-radius:10px;background:var(--pill-blue-bg);border:1px solid var(--pill-blue-border);color:var(--text-primary);margin-bottom:4px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:7px;flex-wrap:wrap;">
            <strong style="font-size:0.82rem;color:var(--pill-blue-ink);">Catatan 3 Shift Sebelumnya</strong>
            <span style="font-size:0.72rem;color:var(--text-secondary);font-weight:600;">Menampilkan ${shiftEntries.length} shift terakhir</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:7px;max-height:220px;overflow-y:auto;padding-right:2px;">
            ${cardsHtml}
          </div>
        </div>
      `;
    }

    openModal(`Catat SBAR & Checklist — Bed ${esc(bedId)}${ep ? ' (' + esc(ep.Nama_Pasien) + ')' : ''}`, `
      <form onsubmit="window.KakapRelasional.submitHandover(event,'${esc(epId)}','${esc(bedId)}')" style="display:flex;flex-direction:column;gap:12px;font-size:0.85rem;">
        ${prevNoteBoxHtml}
        <div>
          <label for="relSbar" style="display:block;font-weight:700;margin-bottom:6px;color:var(--text-primary);">Ringkasan SBAR (Kondisi Objektif / Keluhan)</label>
          <textarea id="relSbar" rows="7" required placeholder="Tuliskan kondisi objektif, keluhan, TTV, terapi, atau perkembangan pasien secara lengkap…" style="width:100%;min-height:175px;resize:vertical;box-sizing:border-box;padding:12px 14px;border-radius:10px;border:1px solid var(--border-medium);background:var(--bg-surface);color:var(--text-primary);font-family:var(--font-body);font-size:0.88rem;line-height:1.6;"></textarea>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:2px;">
          <div style="font-weight:700;color:var(--accent-amber);">Checklist Tugas Pending Baru (kosongkan jika tidak ada):</div>
          <button type="button" class="btn btn-secondary btn-sm" id="relAddChecklistRowBtn" onclick="window.KakapRelasional.addChecklistRow()" style="padding:5px 11px;font-size:0.78rem;font-weight:700;">+ Tambah Baris</button>
        </div>
        <input id="relLab" placeholder="Cek Lab (mis: Cek DR & Elektrolit besok pagi)" style="padding:9px 12px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-surface);color:var(--text-primary);">
        <input id="relKonsul" placeholder="Konsul / Lapor DPJP (mis: Konsul Jantung)" style="padding:9px 12px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-surface);color:var(--text-primary);">
        <input id="relAdvis" placeholder="Balasan / Advis DPJP (mis: Tunggu acc pulang)" style="padding:9px 12px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-surface);color:var(--text-primary);">
        <input id="relTind" placeholder="Tindakan Khusus (mis: Transfusi PRC 2 kolf / HD)" style="padding:9px 12px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-surface);color:var(--text-primary);">
        <div id="relExtraChecklistRows" style="display:flex;flex-direction:column;gap:7px;"></div>
        <button type="submit" class="btn btn-primary" style="padding:11px;font-weight:700;margin-top:2px;">Simpan SBAR Shift ${esc(currentShiftWib())}</button>
      </form>
    `, '740px');
  }

  function addChecklistRow() {
    const container = document.getElementById('relExtraChecklistRows');
    if (!container) return;
    const row = document.createElement('div');
    row.className = 'rel-extra-task-row';
    row.style.cssText = 'display:flex;gap:6px;align-items:center;';
    row.innerHTML = `
      <select class="rel-extra-task-cat" aria-label="Kategori instruksi" style="padding:8px 6px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-surface);color:var(--text-primary);font-size:0.78rem;flex:0 0 132px;max-width:42%;">
        <option value="Instruksi Lain">Instruksi Lain</option>
        <option value="Cek Lab">Cek Lab</option>
        <option value="Konsul/Lapor DPJP">Konsul/Lapor DPJP</option>
        <option value="Balasan/Advis DPJP">Balasan/Advis DPJP</option>
        <option value="Tindakan Khusus">Tindakan Khusus</option>
        <option value="Obat / Terapi">Obat / Terapi</option>
      </select>
      <input type="text" class="rel-extra-task-desc" placeholder="Tulis instruksi / tugas pending tambahan…" style="flex:1;min-width:0;padding:8px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-surface);color:var(--text-primary);">
      <button type="button" onclick="this.parentElement.remove()" title="Hapus baris" aria-label="Hapus baris" style="flex:0 0 auto;width:32px;height:34px;border-radius:8px;border:1px solid var(--danger-border);background:var(--danger-bg);color:var(--danger-ink);font-weight:700;cursor:pointer;">&times;</button>
    `;
    container.appendChild(row);
    const inp = row.querySelector('.rel-extra-task-desc');
    if (inp) inp.focus();
  }

  function submitHandover(ev, epId, bedId) {
    ev.preventDefault();
    const lab = document.getElementById('relLab').value.trim();
    const konsul = document.getElementById('relKonsul').value.trim();
    const advis = document.getElementById('relAdvis').value.trim();
    const tind = document.getElementById('relTind').value.trim();
    const extraTasks = [];
    document.querySelectorAll('#relExtraChecklistRows .rel-extra-task-row').forEach((row, idx) => {
      const catEl = row.querySelector('.rel-extra-task-cat');
      const descEl = row.querySelector('.rel-extra-task-desc');
      const desc = descEl ? descEl.value.trim() : '';
      if (desc) {
        extraTasks.push({
          id: `EX-${Date.now()}-${idx}`,
          label: catEl ? catEl.value : 'Instruksi Lain',
          desc,
          status: 'Pending',
          doneInfo: ''
        });
      }
    });
    const newLog = {
      ID_Log: 'LOG-' + Date.now(),
      Tanggal: todayWibStr(),
      Shift: currentShiftWib(),
      ID_Episode: epId,
      Bed_Saat_Log: bedId,
      Perawat_Jaga: getActiveNurseName(),
      Ringkasan_SBAR: document.getElementById('relSbar').value.trim(),
      Lab_Desc: lab, Lab_Status: lab ? 'Pending' : 'Tidak Ada', Lab_Done_Info: '',
      Konsul_Desc: konsul, Konsul_Status: konsul ? 'Pending' : 'Tidak Ada', Konsul_Done_Info: '',
      Advis_Desc: advis, Advis_Status: advis ? 'Pending' : 'Tidak Ada', Advis_Done_Info: '',
      Tindakan_Desc: tind, Tindakan_Status: tind ? 'Pending' : 'Tidak Ada', Tindakan_Done_Info: '',
      Extra_Tasks: extraTasks,
      Created_At: nowWibStr()
    };
    db.logs.push(newLog);
    saveDb();
    closeModal();
    renderMainTab();
    if (typeof showToast === 'function') showToast('Catatan SBAR & checklist berhasil disimpan.', 'success');
    pushCloudAction('handover', newLog);
  }

  function completeTask(logId, field) {
    const lg = db.logs.find(l => l.ID_Log === logId);
    if (!lg) return;
    if (String(field).startsWith('Extra:')) {
      const idx = parseInt(String(field).split(':')[1], 10);
      if (Array.isArray(lg.Extra_Tasks) && lg.Extra_Tasks[idx]) {
        lg.Extra_Tasks[idx].status = 'Selesai';
        lg.Extra_Tasks[idx].doneInfo = `${nowWibStr()} WIB oleh ${getActiveNurseName()}`;
      }
    } else {
      lg[field + '_Status'] = 'Selesai';
      lg[field + '_Done_Info'] = `${nowWibStr()} WIB oleh ${getActiveNurseName()}`;
    }
    saveDb();
    renderMainTab();
    if (typeof showToast === 'function') showToast('Tugas ditandai Selesai!', 'success');
    pushCloudAction('complete_task', { logId, field, bedId: lg.Bed_Saat_Log, perawat: getActiveNurseName() });
  }

  function toggleBed(bedId, statusOp) {
    const b = db.masterBeds.find(x => x.Bed_ID === bedId);
    if (!b) return;
    const reason = statusOp === 'Aktif' ? '' : (prompt('Alasan bed non-aktif / rusak:', 'Perbaikan fasilitas') || 'Maintenance');
    b.Status_Operasional = statusOp;
    b.Alasan_NonAktif = reason;
    b.Tgl_Update_Status = nowWibStr();
    if (statusOp !== 'Aktif' && db.manualBookings && db.manualBookings[bedId]) {
      delete db.manualBookings[bedId];
    }
    saveDb();
    renderMainTab();
    pushCloudAction('toggle_bed', b);
  }

  function openLockCensusModal() {
    const st = getEnrichedState();
    const a = st.analytics;
    const shiftKey = currentShiftWib().toLowerCase();
    let actualNurseCnt = '';
    if (window.state && window.state.data && window.state.data.today && window.state.data.today.sensus && window.state.data.today.sensus.perawat) {
      const list = window.state.data.today.sensus.perawat[shiftKey];
      if (Array.isArray(list) && list.length > 0) actualNurseCnt = String(list.length);
    }
    openModal(`🔒 Kunci Sensus Shift ${currentShiftWib()}`, `
      <form onsubmit="window.KakapRelasional.submitLockCensus(event)" style="display:flex;flex-direction:column;gap:10px;font-size:0.85rem;">
        <div>Pasien aktif saat ini: <strong>${a.occupiedCount} pasien</strong> (BOR Siap Pakai: <strong>${a.borReady}%</strong>)</div>
        <div><label style="font-weight:700;">Jumlah Perawat Jaga Aktual Shift Ini</label><input id="relNurseCnt" type="number" min="1" max="22" value="${actualNurseCnt}" placeholder="Isi jumlah perawat jaga aktual" required style="width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid var(--border-color);margin-top:4px;"></div>
        <button type="submit" class="btn btn-primary" style="padding:10px;font-weight:700;">🔒 Kunci ke Sensus_Harian_Otomatis</button>
      </form>
    `);
  }

  function submitLockCensus(ev) {
    ev.preventDefault();
    const st = getEnrichedState();
    const a = st.analytics;
    const nCnt = Math.max(1, Number(document.getElementById('relNurseCnt').value || 4));
    const ratio = `1 : ${Math.round((a.occupiedCount / nCnt) * 10) / 10}`;
    const shift = currentShiftWib();
    const today = todayWibStr();
    const cenRec = {
      ID_Sensus: `SEN-${today.replace(/-/g, '')}-${shift.toUpperCase()}`,
      Tanggal: today,
      Shift: shift,
      Bed_Total: a.totalBeds,
      Bed_Siap_Pakai: a.readyBeds,
      Bed_Rusak: a.brokenBeds,
      Pasien_Awal: Math.max(0, a.occupiedCount - a.todaySummary.baru + a.todaySummary.blpl + a.todaySummary.aps + a.todaySummary.pindah + a.todaySummary.meninggal),
      Pasien_Baru: a.todaySummary.baru,
      Pulang_BLPL: a.todaySummary.blpl,
      Pulang_APS: a.todaySummary.aps,
      Pindah_Ruangan: a.todaySummary.pindah,
      Meninggal: a.todaySummary.meninggal,
      Pasien_Akhir: a.occupiedCount,
      Bed_Kosong_Siap: a.emptyReadyBeds,
      Jumlah_Perawat_Jaga: nCnt,
      Rasio_Pasien_Perawat: ratio,
      BOR_Siap_Pakai_Pct: a.borReady,
      Dikunci_Oleh: getActiveNurseName(),
      Locked_At: nowWibStr()
    };
    db.census.push(cenRec);
    saveDb();
    closeModal();
    subTab = 'analytics';
    renderMainTab();
    if (typeof showToast === 'function') showToast(`Sensus Shift ${shift} berhasil dikunci!`, 'success');
    pushCloudAction('lock_census', cenRec);
  }

  function exportTableCsv(key, fileName) {
    loadDb();
    let rows = db[key] || [];
    if (!rows.length) {
      if (typeof showToast === 'function') showToast(`Tabel ${fileName} masih kosong.`, 'info');
      return;
    }
    if (key === 'shiftMutations') {
      rows = rows.map(r => ({
        ID_Shift: r.ID_Shift,
        Tanggal: r.Tanggal,
        Shift: r.Shift,
        Status_Shift: r.Status_Shift,
        Terisi_Akhir: r.Terisi_Akhir != null ? r.Terisi_Akhir : '',
        Kosong_Siap: r.Kosong_Siap != null ? r.Kosong_Siap : '',
        Booking_Count: r.Booking_Count || 0,
        Rusak_Count: r.Rusak_Count || 0,
        Baru_Count: r.Baru_Count || 0,
        Pulang_Count: r.Pulang_Count || 0,
        Pindah_Count: r.Pindah_Count || 0,
        Meninggal_Count: r.Meninggal_Count || 0,
        Baru_Beds: Array.isArray(r.Baru_Beds) ? r.Baru_Beds.join(', ') : '',
        Pulang_Beds: Array.isArray(r.Pulang_Beds) ? r.Pulang_Beds.join(', ') : '',
        Pindah_Beds: Array.isArray(r.Pindah_Beds) ? r.Pindah_Beds.join(', ') : '',
        Meninggal_Beds: Array.isArray(r.Meninggal_Beds) ? r.Meninggal_Beds.join(', ') : '',
        Booking_Beds: Array.isArray(r.Booking_Beds) ? r.Booking_Beds.join(', ') : '',
        Pindah_Posisi: Array.isArray(r.Pindah_Posisi) ? r.Pindah_Posisi.map(m => `${m.from}->${m.to} (${m.name})`).join('; ') : '',
        Jumlah_Bed_Snapshot: r.Bed_Snapshot ? Object.keys(r.Bed_Snapshot).length : 0,
        Updated_At: r.Updated_At || '',
        Locked_At: r.Locked_At || ''
      }));
    }
    const headers = Object.keys(rows[0]);
    const csvEsc = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lines = [headers.map(csvEsc).join(',')];
    rows.forEach(r => lines.push(headers.map(h => csvEsc(r[h])).join(',')));
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileName}_Ruang_Kakap_${todayWibStr()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function resyncFromSpreadsheet() {
    if (getGasUrl()) {
      await pullFromCloudSheets(false);
      return;
    }
    if (typeof showToast === 'function') showToast('Mode Mandiri aktif (penyimpanan lokal perangkat).', 'info');
  }

  // Ekstrak instruksi pending (Lab / Konsul / Advis DPJP / Tindakan) dari teks catatan shift live
  function extractLivePendingTasks(noteText) {
    const clean = String(noteText || '').trim();
    if (!clean) return { lab: '', konsul: '', advis: '', tindakan: '' };
    const segments = clean
      .split(/\n+|;\s*/)
      .map(s => s.replace(/^[-•*]\s*/, '').replace(/[;]+$/, '').trim())
      .filter(s => s.length >= 4);

    const buckets = { lab: [], konsul: [], advis: [], tindakan: [] };
    segments.forEach(seg => {
      if (/\b(lab|darah|hb|dl\b|kimia|urine|kultur|rontgen|ro\b|thorax|usg|ct\s*scan|ekg|gds|elektrolit|swab|ureum|kreatinin|trombosit)\b/i.test(seg)) {
        buckets.lab.push(seg);
      } else if (/\b(konsul|rujuk|alih\s*rawat|rawat\s*bersama|balasan\s*konsul)\b/i.test(seg)) {
        buckets.konsul.push(seg);
      } else if (/\b(advis|visite|visit|acc\s*pulang|rencana\s*pulang|blpl|pro\s*op|jadwal\s*op|puasa|transfusi|prc|wb|tunggu\s*hasil)\b/i.test(seg)) {
        buckets.advis.push(seg);
      } else if (/\b(pasang|aff|ganti|rawat\s*luka|gv\b|nebu|injeksi|infus|kateter|dc\b|ngt|observasi|monitor|ttv|balance|edukasi|mobilisasi|hemodialisa|hd\b|oksigen|o2|nasal)\b/i.test(seg)) {
        buckets.tindakan.push(seg);
      }
    });

    return {
      lab: buckets.lab.slice(0, 3).join('; '),
      konsul: buckets.konsul.slice(0, 3).join('; '),
      advis: buckets.advis.slice(0, 3).join('; '),
      tindakan: buckets.tindakan.slice(0, 3).join('; ')
    };
  }

  // Parser tanggal masuk fleksibel (DD/MM/YYYY, YYYY-MM-DD, DD MMM YYYY, Date(y,m,d), DD/MM, atau fallback dashboard_data.json)
  function parseAdmissionDateIso(rawTgl, bedId, todayStr) {
    const parseRaw = (s) => {
      if (!s) return null;
      const clean = String(s).trim();
      if (!clean || clean === '-') return null;
      // Google gviz Date(YYYY,M,D) (month 0-based)
      const mGviz = clean.match(/^Date\(\s*(\d{4})\s*,\s*(\d{1,2})\s*,\s*(\d{1,2})/i);
      if (mGviz) {
        return `${mGviz[1]}-${pad2(parseInt(mGviz[2], 10) + 1)}-${pad2(parseInt(mGviz[3], 10))} 08:00`;
      }
      // ISO YYYY-MM-DD
      const mIso = clean.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
      if (mIso) {
        return `${mIso[1]}-${pad2(mIso[2])}-${pad2(mIso[3])} 08:00`;
      }
      // DD/MM/YYYY or DD-MM-YY
      const mDmy = clean.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
      if (mDmy) {
        const yy = mDmy[3].length === 2 ? '20' + mDmy[3] : mDmy[3];
        return `${yy}-${pad2(mDmy[2])}-${pad2(mDmy[1])} 08:00`;
      }
      // DD MMM YYYY (Indonesia / Inggris)
      const bulanMap = { jan:1, feb:2, mar:3, apr:4, mei:5, may:5, jun:6, jul:7, agu:8, ags:8, aug:8, sep:9, okt:10, oct:10, nov:11, nop:11, des:12, dec:12 };
      const mTxt = clean.match(/^(\d{1,2})\s+([A-Za-z]{3,})\s*(\d{2,4})?/);
      if (mTxt) {
        const key = mTxt[2].slice(0, 3).toLowerCase();
        if (bulanMap[key]) {
          const yr = mTxt[3] ? (mTxt[3].length === 2 ? '20' + mTxt[3] : mTxt[3]) : todayStr.slice(0, 4);
          return `${yr}-${pad2(bulanMap[key])}-${pad2(mTxt[1])} 08:00`;
        }
      }
      // DD/MM tanpa tahun
      const mDm = clean.match(/^(\d{1,2})[\/\-](\d{1,2})$/);
      if (mDm) {
        const yr = todayStr.slice(0, 4);
        return `${yr}-${pad2(mDm[2])}-${pad2(mDm[1])} 08:00`;
      }
      return null;
    };

    const parsed = parseRaw(rawTgl);
    if (parsed) return parsed;

    // Fallback: cek admissionDate dari dashboard_data.json untuk bed yang sama
    try {
      const pats = window.state && window.state.data && window.state.data.today && window.state.data.today.patients;
      if (Array.isArray(pats)) {
        const hit = pats.find(p => String(p.bed || '').trim().toUpperCase() === String(bedId || '').trim().toUpperCase() && !p.isEmpty);
        if (hit && hit.admissionDate) {
          const fromData = parseRaw(hit.admissionDate);
          if (fromData) return fromData;
        }
      }
    } catch (e) {}
    return null;
  }

  // Sinkronkan data pasien + SBAR + instruksi pending + bed booking dari pembacaan live Google Sheets (read-only)
  function syncLiveSheetPatients(liveByBed, dominantColName, liveBookingByBed, liveTabDateIso, liveDischargedByBed) {
    if (!liveByBed || typeof liveByBed !== 'object') return;
    loadDb();
    if (liveBookingByBed && typeof liveBookingByBed === 'object') {
      db.bookings = liveBookingByBed;
    }
    const todayStr = (liveTabDateIso && /^\d{4}-\d{2}-\d{2}$/.test(liveTabDateIso)) ? liveTabDateIso : todayWibStr();
    const ts = nowWibStr();
    const liveBedIds = Object.keys(liveByBed).filter(id => liveByBed[id] && liveByBed[id].name);
    if (!liveBedIds.length) return;
    const liveBedSet = new Set(liveBedIds);
    const disMap = (liveDischargedByBed && typeof liveDischargedByBed === 'object') ? liveDischargedByBed : {};
    const disStatusLabel = {
      blpl: 'Pulang BLPL',
      aps: 'Pulang APS',
      pindah: 'Pindah Ruangan',
      meninggal: 'Meninggal'
    };

    const shiftMap = { PAGI: 'Pagi', SORE: 'Sore', MALAM: 'Malam' };
    let changed = false;

    // Migrasi otomatis bila sebelumnya sempat tersimpan Status_Rawat = 'Aktif' -> 'Dirawat'
    db.episodes.forEach(e => {
      if (e && e.Status_Rawat === 'Aktif') {
        e.Status_Rawat = 'Dirawat';
        changed = true;
      }
    });

    // 0. Rekonsiliasi: tutup episode aktif lama yang bed-nya sudah KOSONG/keluar di spreadsheet live,
    //    serta pastikan tidak ada 2 episode aktif pada bed yang sama agar angka "Terisi Aktif" 100% cocok.
    const seenActiveBeds = new Set();
    db.episodes.forEach(e => {
      if (!e || e.Status_Rawat !== 'Dirawat') return;
      if (!liveBedSet.has(e.Bed_Saat_Ini) || seenActiveBeds.has(e.Bed_Saat_Ini)) {
        const dRec = disMap[e.Bed_Saat_Ini];
        e.Status_Rawat = (dRec && disStatusLabel[dRec.type]) ? disStatusLabel[dRec.type] : 'Keluar (Sinkron Live)';
        if (!e.Tgl_Jam_Keluar) e.Tgl_Jam_Keluar = ts;
        e.Updated_At = ts;
        changed = true;
      } else {
        seenActiveBeds.add(e.Bed_Saat_Ini);
      }
    });

    // 1. Tambah / perbarui pasien aktif dari live spreadsheet + SBAR & instruksi pending
    liveBedIds.forEach(bedId => {
      const lp = liveByBed[bedId];
      if (!lp || !lp.name) return;

      let ep = db.episodes.find(e => (e.Status_Rawat === 'Dirawat' || e.Status_Rawat === 'Antrian/Titipan') && e.Bed_Saat_Ini === bedId);
      // Jika pasien di bed ini berganti orang di spreadsheet, tutup episode lama agar data pasien baru bersih
      if (ep) {
        const oldKey = patIdentityKey(ep);
        const newKey = patIdentityKey(lp);
        if (oldKey && newKey && oldKey !== newKey) {
          ep.Status_Rawat = 'Keluar (Ganti Pasien Live)';
          if (!ep.Tgl_Jam_Keluar) ep.Tgl_Jam_Keluar = ts;
          ep.Updated_At = ts;
          ep = null;
          changed = true;
        }
      }
      const parsedTglIso = (lp.tglMasukIso && /^\d{4}-\d{2}-\d{2}$/.test(lp.tglMasukIso))
        ? `${lp.tglMasukIso} 08:00`
        : parseAdmissionDateIso(lp.tglMasuk, bedId, todayStr);
      const isTrulyNewToday = !lp.alreadyInPrevDay && !!(parsedTglIso && parsedTglIso.slice(0, 10) === todayStr);
      const tglIso = parsedTglIso || '';
      const detectShiftMasuk = () => {
        const hasMalamToday = !!(lp.notes && lp.notes.malam && lp.notes.malam.trim());
        const hasSoreToday = !!(lp.notes && lp.notes.sore && lp.notes.sore.trim());
        const hasPagiToday = !!(lp.notes && lp.notes.pagi && lp.notes.pagi.trim());
        if (lp.admittedShift && (lp.admittedShift !== 'Malam' || hasMalamToday)) return lp.admittedShift;
        // Prioritaskan kolom pertama kemunculan pasien pada tab shift (paling akurat secara struktural)
        if (!hasPagiToday && !hasSoreToday && hasMalamToday) return 'Malam';
        if (!hasPagiToday && hasSoreToday) return 'Sore';
        const allTxt = `${(lp.notes && lp.notes.malam) || ''} ${(lp.notes && lp.notes.sore) || ''} ${(lp.notes && lp.notes.pagi) || ''} ${lp.text || ''}`;
        if (hasMalamToday && /(?:\bpb\b|p\/b|px\s*baru|pasien\s*baru|baru\s*igd|masuk\s*igd)[^\n]{0,40}(?:malam|jam\s*(?:2[0-3]|0?[0-6])[.:]\d{2})/i.test(allTxt)) return 'Malam';
        if (hasSoreToday && /(?:\bpb\b|p\/b|px\s*baru|pasien\s*baru|baru\s*igd|masuk\s*igd)[^\n]{0,40}(?:sore|jam\s*1[4-9][.:]\d{2})/i.test(allTxt)) return 'Sore';
        if (hasPagiToday && /(?:\bpb\b|p\/b|px\s*baru|pasien\s*baru|baru\s*igd|masuk\s*igd)[^\n]{0,40}(?:pagi|jam\s*(?:0?[7-9]|1[0-3])[.:]\d{2})/i.test(allTxt)) return 'Pagi';
        if (hasPagiToday) return 'Pagi';
        if (hasSoreToday) return 'Sore';
        if (hasMalamToday) return 'Malam';
        return shiftMap[String(lp.colName || dominantColName || 'PAGI').toUpperCase()] || currentShiftWib();
      };
      const firstShiftNote = detectShiftMasuk();

      if (!ep) {
        const epId = `EP-LIVE-${bedId.replace('.', '')}-${String(lp.mrNo || '0').replace(/\D/g, '') || Date.now()}`;
        const bedDef = db.masterBeds.find(b => b.Bed_ID === bedId);
        const gender = /\b(ny\.|nn\.|sdri\.|ibu)\b/i.test(lp.name)
          ? 'Perempuan'
          : (/\b(tn\.|sdr\.|bpk\.)\b/i.test(lp.name) ? 'Laki-laki' : (bedDef && bedDef.Kategori_Gender === 'Perempuan' ? 'Perempuan' : 'Laki-laki'));
        ep = {
          ID_Episode: epId,
          No_RM: lp.mrNo || '-',
          Nama_Pasien: lp.name,
          Inisial_Pasien: makeInitials(lp.name),
          Gender: gender,
          Tgl_Jam_Masuk: tglIso,
          Is_Pasien_Baru_Hari_Ini: isTrulyNewToday,
          Already_In_Prev_Day: !!lp.alreadyInPrevDay,
          Shift_Masuk: firstShiftNote,
          Penjamin: normalizePayer(lp.jaminan),
          DPJP_Utama: lp.dpjp || '-',
          Diagnosa_Medis: lp.diagnosa || '-',
          Bed_Saat_Ini: bedId,
          Status_Rawat: 'Dirawat',
          Sheet_Status_Tag: '',
          Tgl_Jam_Keluar: '',
          Catatan_Keluar: '',
          Source_Live: true,
          Updated_At: ts
        };
        db.episodes.push(ep);
        changed = true;
      } else {
        if (lp.name && ep.Nama_Pasien !== lp.name) { ep.Nama_Pasien = lp.name; ep.Inisial_Pasien = makeInitials(lp.name); changed = true; }
        if (lp.mrNo && lp.mrNo !== '-' && ep.No_RM !== lp.mrNo) { ep.No_RM = lp.mrNo; changed = true; }
        if (parsedTglIso) {
          if (ep.Tgl_Jam_Masuk !== parsedTglIso) { ep.Tgl_Jam_Masuk = parsedTglIso; changed = true; }
        } else if (ep.Source_Live && ep.Tgl_Jam_Masuk === `${todayStr} 08:00`) {
          ep.Tgl_Jam_Masuk = '';
          changed = true;
        }
        if (!ep.Manual_Local && ep.Is_Pasien_Baru_Hari_Ini !== isTrulyNewToday) {
          ep.Is_Pasien_Baru_Hari_Ini = isTrulyNewToday;
          changed = true;
        }
        if (ep.Already_In_Prev_Day !== !!lp.alreadyInPrevDay) {
          ep.Already_In_Prev_Day = !!lp.alreadyInPrevDay;
          changed = true;
        }
        if (!ep.Manual_Local && ep.Shift_Masuk !== firstShiftNote && (isTrulyNewToday || ep.Shift_Masuk === 'Malam')) {
          ep.Shift_Masuk = firstShiftNote;
          changed = true;
        }
        if (lp.dpjp && lp.dpjp !== '-' && ep.DPJP_Utama !== lp.dpjp) { ep.DPJP_Utama = lp.dpjp; changed = true; }
        if (lp.diagnosa && lp.diagnosa !== '-' && ep.Diagnosa_Medis !== lp.diagnosa) { ep.Diagnosa_Medis = lp.diagnosa; changed = true; }
        if (lp.jaminan && lp.jaminan !== '-') {
          const normP = normalizePayer(lp.jaminan);
          if (ep.Penjamin !== normP) { ep.Penjamin = normP; changed = true; }
        }
        const normG = normalizeGenderLabel(ep.Gender, bedId);
        if (normG && ep.Gender !== normG) { ep.Gender = normG; changed = true; }
      }

      // Perbarui atau buat log SBAR & instruksi pending live untuk pasien ini
      if (lp.text) {
        const liveLogId = `LOG-LIVE-${ep.ID_Episode}`;
        const existingLog = db.logs.find(l => l.ID_Log === liveLogId);
        const shiftLabel = shiftMap[String(lp.colName || dominantColName || 'PAGI').toUpperCase()] || currentShiftWib();
        const extracted = extractLivePendingTasks(lp.text);

        if (!existingLog) {
          db.logs.push({
            ID_Log: liveLogId,
            Tanggal: todayStr,
            Shift: shiftLabel,
            ID_Episode: ep.ID_Episode,
            Bed_Saat_Log: bedId,
            Perawat_Jaga: `Live Spreadsheet (${lp.colName || dominantColName || 'PAGI'})`,
            Ringkasan_SBAR: lp.text,
            Lab_Desc: extracted.lab,
            Lab_Status: extracted.lab ? 'Pending' : 'Tidak Ada',
            Lab_Done_Info: '',
            Konsul_Desc: extracted.konsul,
            Konsul_Status: extracted.konsul ? 'Pending' : 'Tidak Ada',
            Konsul_Done_Info: '',
            Advis_Desc: extracted.advis,
            Advis_Status: extracted.advis ? 'Pending' : 'Tidak Ada',
            Advis_Done_Info: '',
            Tindakan_Desc: extracted.tindakan,
            Tindakan_Status: extracted.tindakan ? 'Pending' : 'Tidak Ada',
            Tindakan_Done_Info: '',
            Created_At: ts
          });
          changed = true;
        } else if (existingLog.Ringkasan_SBAR !== lp.text || existingLog.Shift !== shiftLabel || existingLog.Tanggal !== todayStr) {
          existingLog.Tanggal = todayStr;
          existingLog.Shift = shiftLabel;
          existingLog.Perawat_Jaga = `Live Spreadsheet (${lp.colName || dominantColName || 'PAGI'})`;
          existingLog.Ringkasan_SBAR = lp.text;
          // Pertahankan status "Selesai" jika perawat sudah mencentangnya; perbarui deskripsi & status lain sesuai catatan terbaru
          if (existingLog.Lab_Status !== 'Selesai') { existingLog.Lab_Desc = extracted.lab; existingLog.Lab_Status = extracted.lab ? 'Pending' : 'Tidak Ada'; }
          if (existingLog.Konsul_Status !== 'Selesai') { existingLog.Konsul_Desc = extracted.konsul; existingLog.Konsul_Status = extracted.konsul ? 'Pending' : 'Tidak Ada'; }
          if (existingLog.Advis_Status !== 'Selesai') { existingLog.Advis_Desc = extracted.advis; existingLog.Advis_Status = extracted.advis ? 'Pending' : 'Tidak Ada'; }
          if (existingLog.Tindakan_Status !== 'Selesai') { existingLog.Tindakan_Desc = extracted.tindakan; existingLog.Tindakan_Status = extracted.tindakan ? 'Pending' : 'Tidak Ada'; }
          changed = true;
        }
      } else {
        const liveLogId = `LOG-LIVE-${ep.ID_Episode}`;
        const existingLog = db.logs.find(l => l.ID_Log === liveLogId);
        if (existingLog && existingLog.Ringkasan_SBAR) {
          existingLog.Ringkasan_SBAR = '';
          ['Lab', 'Konsul', 'Advis', 'Tindakan'].forEach(k => {
            if (existingLog[k + '_Status'] !== 'Selesai') {
              existingLog[k + '_Desc'] = '';
              existingLog[k + '_Status'] = 'Tidak Ada';
            }
          });
          changed = true;
        }
      }
    });

    if (changed) saveDb();
  }

  function shiftIsoDate(iso, deltaDays) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
    const parts = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }

  function classifyTabNewBeds(byBedMap, tabIso, bookingBedSet) {
    const res = { Pagi: [], Sore: [], Malam: [] };
    if (!byBedMap || !tabIso) return res;
    const nextIso = shiftIsoDate(tabIso, 1);
    Object.values(byBedMap).forEach(rec => {
      if (!rec || !rec.bedId || !rec.name) return;
      if (bookingBedSet && bookingBedSet.has(rec.bedId)) return;
      if (rec.alreadyInPrevDay) return;

      const hasP = !!(rec.notes && rec.notes.pagi && rec.notes.pagi.trim());
      const hasS = !!(rec.notes && rec.notes.sore && rec.notes.sore.trim());
      const hasM = !!(rec.notes && rec.notes.malam && rec.notes.malam.trim());

      const rawIso = rec.tglMasukIso || toIsoDateOnly(parseAdmissionDateIso(rec.tglMasuk, rec.bedId, tabIso));
      const isTabDate = Boolean(rawIso && rawIso === tabIso);
      // Pasien masuk dini hari (00.00–07.00) saat Shift Malam ditulis di kolom MALAM tab kemarin
      const isCrossMidnightMalam = Boolean(!hasP && !hasS && hasM && rawIso && rawIso === nextIso);
      if (!isTabDate && !isCrossMidnightMalam) return;

      let sh = '';
      if (!hasP && !hasS && hasM) {
        sh = 'Malam';
      } else if (!hasP && hasS) {
        sh = 'Sore';
      } else if (hasP) {
        sh = 'Pagi';
      } else {
        const allTxt = `${(rec.notes && rec.notes.malam) || ''} ${(rec.notes && rec.notes.sore) || ''} ${(rec.notes && rec.notes.pagi) || ''} ${rec.text || ''}`;
        if (/(?:\bpb\b|p\/b|px\s*baru|pasien\s*baru|baru\s*igd|masuk\s*igd)[^\n]{0,40}(?:malam|jam\s*(?:2[0-3]|0?[0-6])[.:]\d{2})/i.test(allTxt)) sh = 'Malam';
        else if (/(?:\bpb\b|p\/b|px\s*baru|pasien\s*baru|baru\s*igd|masuk\s*igd)[^\n]{0,40}(?:sore|jam\s*1[4-9][.:]\d{2})/i.test(allTxt)) sh = 'Sore';
        else if (/(?:\bpb\b|p\/b|px\s*baru|pasien\s*baru|baru\s*igd|masuk\s*igd)[^\n]{0,40}(?:pagi|jam\s*(?:0?[7-9]|1[0-3])[.:]\d{2})/i.test(allTxt)) sh = 'Pagi';
        else sh = String(rec.colName || 'PAGI').toUpperCase() === 'MALAM' ? 'Malam' : (String(rec.colName || 'PAGI').toUpperCase() === 'SORE' ? 'Sore' : 'Pagi');
      }
      if (res[sh]) res[sh].push(rec.bedId);
    });
    ['Pagi', 'Sore', 'Malam'].forEach(k => {
      res[k].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    });
    return res;
  }

  function resolveLastShiftSource(curSh, todayStr, liveStMut) {
    const lastShift = curSh === 'Sore' ? 'Pagi' : (curSh === 'Malam' ? 'Sore' : 'Malam');
    const liveReady = !!(liveStMut && liveStMut.status === 'ready' && liveStMut.byBed && Object.keys(liveStMut.byBed).length > 0);
    const activeTabIso = (liveReady && liveStMut.tabDateIso) ? liveStMut.tabDateIso : todayStr;
    const usePrevDayForLastShift = Boolean(
      liveReady &&
      lastShift === 'Malam' &&
      activeTabIso === todayStr &&
      liveStMut.prevDay &&
      liveStMut.prevDay.byBed &&
      Object.keys(liveStMut.prevDay.byBed).length > 0
    );
    return {
      lastShift,
      liveReady,
      activeTabIso,
      usePrevDayForLastShift,
      sourceByBed: usePrevDayForLastShift ? liveStMut.prevDay.byBed : (liveReady ? liveStMut.byBed : null),
      sourceDis: usePrevDayForLastShift ? (liveStMut.prevDay.dischargedByBed || {}) : ((liveStMut && liveStMut.dischargedByBed) ? liveStMut.dischargedByBed : {}),
      sourceDateIso: usePrevDayForLastShift ? liveStMut.prevDay.tabDateIso : activeTabIso
    };
  }

  function unlockLastShift(key) {
    loadDb();
    if (Array.isArray(db.shiftMutations)) {
      db.shiftMutations = db.shiftMutations.filter(s => !(s && s.ID_Shift === key));
      saveDb();
    }
    pushedShiftCloudIds.delete(key);
    try {
      const all = JSON.parse(localStorage.getItem('kakap_last_shift_lock_v1') || '{}') || {};
      delete all[key];
      localStorage.setItem('kakap_last_shift_lock_v1', JSON.stringify(all));
    } catch (e) { /* abaikan */ }
    renderMainTab();
  }

  function getLatestBedPatients() {
    const st = getEnrichedState();
    const liveMod = window.KakapLiveLastCol;
    const out = {};
    (st.beds || []).forEach((b) => {
      const bedKey = String(b.Bed_ID || '').trim().toUpperCase();
      if (!bedKey) return;
      const isBroken = b.Status_Operasional !== 'Aktif';
      const pt = b.patient || null;
      const livePt = (!isBroken && liveMod && typeof liveMod.getForBed === 'function')
        ? liveMod.getForBed(b.Bed_ID)
        : null;
      const hasPatient = !isBroken && Boolean(pt || livePt);
      const dispName = (livePt && livePt.name) ? livePt.name : (pt ? pt.Nama_Pasien : '');
      const dispMr = (livePt && livePt.mrNo && livePt.mrNo !== '-') ? livePt.mrNo : (pt ? pt.No_RM : '');
      const dispPayer = (livePt && livePt.jaminan && livePt.jaminan !== '-') ? normalizePayer(livePt.jaminan) : (pt ? pt.Penjamin : '');
      const dispDpjp = (livePt && livePt.dpjp && livePt.dpjp !== '-') ? livePt.dpjp : (pt ? pt.DPJP_Utama : '');
      const dispDx = (livePt && livePt.diagnosa && livePt.diagnosa !== '-') ? livePt.diagnosa : (pt ? pt.Diagnosa_Medis : '');
      const bedDisplay = b.Bed_ID === 'ISOLASI' ? 'Isolasi' : b.Bed_ID;
      out[bedKey] = {
        bed: bedDisplay,
        room: b.Kode_Kamar || '',
        isBroken,
        isEmpty: !hasPatient,
        status: isBroken ? (b.Alasan_NonAktif || 'Non-aktif') : (hasPatient ? 'Dirawat' : 'Tersedia'),
        name: hasPatient ? (dispName || 'Pasien Baru') : (isBroken ? 'Bed Non-Aktif' : 'Bed Kosong'),
        mrNo: hasPatient ? (dispMr || '') : '',
        insurance: hasPatient ? (dispPayer || '-') : '',
        doctor: hasPatient ? (dispDpjp || '-') : '',
        doctorPrimary: hasPatient ? (String(dispDpjp || '-').split('/')[0].trim() || '-') : '',
        diagnosis: hasPatient ? (dispDx || '-') : '',
        los: pt ? (pt.los || 0) : 0,
        admissionDate: pt && pt.Tgl_Jam_Masuk ? String(pt.Tgl_Jam_Masuk).slice(0, 10) : '-',
        gender: pt && pt.Jenis_Kelamin ? pt.Jenis_Kelamin : (b.Kategori_Gender === 'Laki-laki' ? 'L' : (b.Kategori_Gender === 'Perempuan' ? 'P' : '-')),
        fromRelasional: true
      };
    });
    return out;
  }

  window.KakapRelasional = {
    renderMainTab,
    renderHandoverInto,
    getLatestBedPatients,
    unlockLastShift,
    getShiftMutations: () => { loadDb(); return (db.shiftMutations || []).slice(); },
    getCensusRecords: () => { loadDb(); return (db.census || []).slice(); },
    setSubTab: (t) => { subTab = t; renderMainTab(); },
    resyncFromSpreadsheet,
    syncLiveSheetPatients,
    classifyTabNewBeds,
    resolveLastShiftSource,
    pullFromCloudSheets,
    cycleNewPatientShift,
    openAdmitModal, submitAdmit,
    openBookingModal, submitBooking, cancelBooking,
    openTransferModal, submitTransfer,
    openDischargeModal, submitDischarge,
    openHandoverModal, addChecklistRow, submitHandover,
    completeTask, toggleBed,
    openBedContextMenu, closeBedContextMenu, setRoomGender,
    openLockCensusModal, submitLockCensus,
    closeModal,
    exportTableCsv
  };
})();

