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

  const DB_STORAGE_KEY = 'kakap_relasional_db_v1';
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

  async function pushCloudAction(action, payload) {
    const url = getGasUrl();
    if (!url) return null;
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
        if (typeof showToast === 'function') showToast(msg, 'success');
      } else if (json && json.error) {
        if (typeof showToast === 'function') showToast('⚠️ Gagal simpan ke Sheets: ' + json.error, 'error');
      }
      return json;
    } catch (err) {
      if (typeof showToast === 'function') showToast('⚠️ Koneksi Google Sheets terganggu (data aman tersimpan lokal).', 'warning');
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

  function openCloudConfigModal() {
    const cur = getGasUrl();
    openModal('☁️ Sambungkan ke Google Sheets (Laporan_Kakap)', `
      <form onsubmit="window.KakapRelasional.saveCloudConfig(event)" style="display:flex;flex-direction:column;gap:10px;font-size:0.84rem;">
        <div style="padding:10px 12px;border-radius:8px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;">
          <strong>Mode Dual-Write (Adaptasi &amp; Keamanan):</strong><br>
          Setiap simpan/mutasi/SBAR otomatis tercatat di <strong>4 Tab Relasional</strong> (<code>Master_Bed</code>, <code>Registrasi_Pasien</code>, <code>Log_Shift_Handover</code>, <code>Sensus_Harian_Otomatis</code>) <strong>SEKALIGUS</strong> disalin aman ke <strong>Tab Tanggal Harian lama</strong> di file <code>Laporan_Kakap</code>.
        </div>
        <div>
          <label style="font-weight:700;">URL Web App Google Apps Script (berakhiran <code>/exec</code>)</label>
          <input type="url" id="relGasUrlInput" value="${esc(cur)}" placeholder="https://script.google.com/macros/s/.../exec" style="width:100%;box-sizing:border-box;padding:9px;border-radius:8px;border:1px solid var(--border-color);margin-top:4px;">
          <div style="font-size:0.74rem;color:var(--text-muted);margin-top:4px;">Skrip tersedia di <code>apps-script/Relasional_Bridge_Kakap.gs</code>. Kosongkan untuk kembali ke Mode Lokal PC.</div>
        </div>
        <div style="display:flex;gap:8px;">
          <button type="submit" class="btn btn-primary" style="flex:1;padding:9px;font-weight:700;">💾 Simpan &amp; Sambungkan</button>
          ${cur ? `<button type="button" onclick="window.KakapRelasional.disconnectCloud()" class="btn btn-secondary" style="color:#dc2626;">Putuskan</button>` : ''}
        </div>
      </form>
    `);
  }

  async function saveCloudConfig(ev) {
    ev.preventDefault();
    const val = document.getElementById('relGasUrlInput').value.trim();
    setGasUrl(val);
    closeModal();
    if (val) {
      await pullFromCloudSheets(false);
    } else {
      renderMainTab();
      if (typeof showToast === 'function') showToast('Kembali ke Mode Lokal PC.', 'info');
    }
  }

  function disconnectCloud() {
    setGasUrl('');
    lastCloudSyncAt = '';
    closeModal();
    renderMainTab();
    if (typeof showToast === 'function') showToast('Koneksi Google Sheets diputus (Mode Lokal PC).', 'info');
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
        seededFromDate: null
      };
    }
    if (db && Array.isArray(db.masterBeds)) {
      let migrated = false;
      db.masterBeds.forEach(b => {
        if (b.Kode_Kamar === 'Kakap 9') {
          if (b.Kategori_Gender !== 'Laki-laki') { b.Kategori_Gender = 'Laki-laki'; migrated = true; }
          if (b.Alasan_NonAktif === 'Kamar Kakap 9 non-aktif / perbaikan fasilitas') {
            b.Status_Operasional = 'Aktif';
            b.Alasan_NonAktif = '';
            migrated = true;
          }
        }
      });
      if (migrated) saveDb();
    }
    seedFromLiveDashboardData(false);
  }

  function saveDb() {
    try {
      localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(db));
    } catch (e) {}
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
    const st = getEnrichedState();
    const a = st.analytics;
    const totalPending = st.activeEpisodes.reduce((s, e) => s + e.pendingCount, 0);

    const subBtns = [
      { id: 'bedmap', label: 'Visual Bed Map (41 Bed)' },
      { id: 'handover', label: `Timbang Terima 1-Klik (${totalPending} Pending)` },
      { id: 'analytics', label: 'Analitik Mutu & Akuntansi Unit' },
      { id: 'tables', label: '4 Tabel Relasional & Ekspor' }
    ];

    root.innerHTML = `
      <!-- Header Modul -->
      <div class="rel-header-card">
        <div>
          <h2 class="rel-header-title">Sistem Pencatatan Relasional &amp; Analitik Keperawatan Ruang Kakap</h2>
          <div class="rel-header-meta">
            <span>Petugas: <strong>${esc(getActiveNurseName())}</strong> &bull; Shift <strong>${esc(currentShiftWib())}</strong></span>
            ${getGasUrl()
              ? `<span class="rel-status-pill rel-status-pill--cloud">Terhubung Laporan_Kakap (Dual-Write: 4 Tab + Tab Harian${lastCloudSyncAt ? ' • ' + lastCloudSyncAt : ''})</span>`
              : `<span class="rel-status-pill rel-status-pill--local">Mode Lokal PC (Belum tersambung Sheets)</span>`
            }
          </div>
        </div>
        <div class="rel-header-actions">
          <button type="button" class="btn btn-sm btn-primary" onclick="window.KakapRelasional.openPasteImportModal('handover')" title="Copy-paste data langsung dari Google Sheets / Excel ke Pencatatan Relasional & Timbang Terima 1-Klik">📋 Paste Spreadsheet</button>
          <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapRelasional.openCloudConfigModal()">Sambungkan Sheets</button>
          <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapRelasional.resyncFromSpreadsheet()" title="Tarik data terbaru dari Google Sheets bersama / arsip sensus lokal">${getGasUrl() ? 'Tarik Data Bersama' : 'Muat Arsip Sensus'}</button>
          <button type="button" class="rel-btn-wa" onclick="window.KakapRelasional.openWaModal()">Laporan WA / PDF</button>
          <button type="button" class="btn btn-sm btn-primary" onclick="window.KakapRelasional.openLockCensusModal()">Kunci Sensus Shift</button>
        </div>
      </div>

      <!-- Sub-Navigasi -->
      <div class="rel-subtabs">
        ${subBtns.map(b => `
          <button type="button" class="rel-subtab${subTab === b.id ? ' active' : ''}" onclick="window.KakapRelasional.setSubTab('${b.id}')">
            ${b.label}
          </button>
        `).join('')}
      </div>

      <!-- Strip Ringkasan Mutasi Shift Terakhir (Baru, Pulang, Pindah, Meninggal) -->
      ${(() => {
        const curSh = currentShiftWib();
        const lastShift = curSh === 'Sore' ? 'Pagi' : (curSh === 'Malam' ? 'Sore' : 'Malam');
        const lastShKey = lastShift.toLowerCase();
        const todayStr = todayWibStr();

        const newTodayList = st.activeEpisodes.filter(e => e.Is_Pasien_Baru_Hari_Ini || isSameDateStr(e.Tgl_Jam_Masuk, todayStr));
        const lastShiftNew = newTodayList.filter(e => e.Shift_Masuk === lastShift);
        const pagiNew = newTodayList.filter(e => e.Shift_Masuk === 'Pagi');
        const soreNew = newTodayList.filter(e => e.Shift_Masuk === 'Sore');
        const malamNew = newTodayList.filter(e => e.Shift_Masuk === 'Malam');

        const outToday = st.allEpisodes.filter(e => e.Status_Rawat !== 'Dirawat' && e.Status_Rawat !== 'Antrian/Titipan' && isSameDateStr(e.Tgl_Jam_Keluar, todayStr));
        const pulangList = outToday.filter(e => e.Status_Rawat === 'Pulang BLPL' || e.Status_Rawat === 'Pulang APS');
        const pindahList = outToday.filter(e => e.Status_Rawat === 'Pindah Ruangan');
        const meninggalList = outToday.filter(e => e.Status_Rawat === 'Meninggal');

        // Hitung 100% langsung dari baris pasien relasional nyata (bukan angka rumus bawah sheet yang bisa basi/selisih)
        const cntBaru = lastShiftNew.length;
        const cntPulang = pulangList.length;
        const cntPindah = pindahList.length;
        const cntMeninggal = meninggalList.length;

        const fmtBeds = (arr) => arr.length ? ` (${arr.map(e => 'Bed ' + e.Bed_Saat_Ini).join(', ')})` : '';
        return `
          <div class="rel-mutation-strip">
            <div class="rel-mutation-top">
              <strong style="color:var(--text-primary);">Ringkasan Mutasi Shift Terakhir (Shift ${esc(lastShift)})</strong>
              <div class="rel-shift-chips">
                <span class="rel-shift-chip rel-shift-chip--pagi">Baru Pagi: ${pagiNew.length}</span>
                <span class="rel-shift-chip rel-shift-chip--sore">Baru Sore: ${soreNew.length}</span>
                <span class="rel-shift-chip rel-shift-chip--malam">Baru Malam: ${malamNew.length}</span>
              </div>
            </div>
            <div class="rel-mut-pills">
              <span class="rel-mut-pill rel-mut-pill--baru">
                Baru: ${cntBaru} pasien<span>${esc(fmtBeds(lastShiftNew))}</span>
              </span>
              <span class="rel-mut-pill rel-mut-pill--pulang">
                Pulang: ${cntPulang} pasien<span>${esc(fmtBeds(pulangList))}</span>
              </span>
              <span class="rel-mut-pill rel-mut-pill--pindah">
                Pindah: ${cntPindah} pasien<span>${esc(fmtBeds(pindahList))}</span>
              </span>
              <span class="rel-mut-pill rel-mut-pill--meninggal">
                Meninggal: ${cntMeninggal} pasien<span>${esc(fmtBeds(meninggalList))}</span>
              </span>
            </div>
          </div>
        `;
      })()}

      <div id="relasionalSubContent"></div>
    `;

    const sub = document.getElementById('relasionalSubContent');
    if (subTab === 'bedmap') renderBedMapView(sub, st);
    else if (subTab === 'handover') renderHandoverView(sub, st);
    else if (subTab === 'analytics') renderAnalyticsView(sub, st);
    else renderTablesView(sub, st);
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

  function renderBedMapView(el, st) {
    const a = st.analytics;
    el.innerHTML = `
      <div class="rel-kpi-grid">
        ${kpiCard('Terisi Aktif', `${a.occupiedCount} / ${a.readyBeds}`, 'Bed siap pakai', 'primary')}
        ${kpiCard('BOR Siap Pakai', `${a.borReady}%`, `Total 41 bed: ${a.borTotal}%`, a.borReady > 85 ? 'danger' : 'emerald')}
        ${kpiCard('Bed Kosong Siap', a.emptyReadyBeds, `Non-aktif/Rusak: ${a.brokenBeds}`, 'emerald')}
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
          let gKey = 'male';
          if (b.Kategori_Gender === 'Perempuan') gKey = 'female';
          else if (b.Kategori_Gender === 'Isolasi') gKey = 'iso';
          const cardMod = isBroken ? 'rel-bed-card--broken' : `rel-bed-card--${gKey}`;

          return `
            <div class="rel-bed-card ${cardMod}">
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
                      <strong class="rel-pt-name" title="${esc(pt.Nama_Pasien)}">${esc(pt.Nama_Pasien)}</strong>
                      <span class="rel-los-badge${pt.isProlongedLos ? ' rel-los-badge--prolonged' : ''}">LOS ${pt.los}h</span>
                    </div>
                    <div class="rel-pt-meta">RM: ${esc(pt.No_RM)} &bull; <strong>${esc(pt.Penjamin)}</strong></div>
                    <div class="rel-pt-dpjp" title="${esc(pt.DPJP_Utama)}">DPJP: ${esc(pt.DPJP_Utama)}</div>
                    <div class="rel-pt-dx" title="${esc(pt.Diagnosa_Medis)}">Dx: ${esc(pt.Diagnosa_Medis)}</div>
                    <div class="rel-pt-tags">
                      ${(pt.Is_Pasien_Baru_Hari_Ini || isSameDateStr(pt.Tgl_Jam_Masuk, todayWibStr())) ? (() => {
                        const sh = pt.Shift_Masuk || '';
                        const tagMod = sh === 'Malam' ? 'rel-tag--new-malam' : (sh === 'Sore' ? 'rel-tag--new-sore' : 'rel-tag--new-pagi');
                        return `<button type="button" class="rel-tag ${tagMod}" onclick="window.KakapRelasional.cycleNewPatientShift('${esc(pt.ID_Episode)}')" title="Klik untuk ubah shift masuk (Pagi / Sore / Malam)">Pasien Baru${sh ? ' • Shift ' + esc(sh) : ' Hari Ini'}</button>`;
                      })() : ''}
                      ${pt.Sheet_Status_Tag ? `<span class="rel-tag rel-tag--sheet">${esc(pt.Sheet_Status_Tag)}</span>` : ''}
                      ${pt.pendingCount > 0 ? `<span class="rel-tag rel-tag--pending">${pt.pendingCount} Tugas Pending</span>` : ''}
                    </div>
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
    const quickBar = `
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-radius:12px;background:var(--pill-blue-bg);border:1px solid var(--pill-blue-border);margin-bottom:12px;">
        <div style="font-size:0.84rem;color:var(--pill-blue-ink);">
          <strong>⚡ Timbang Terima 1-Klik (Shift ${esc(currentShiftWib())})</strong>
          <div style="font-size:0.76rem;opacity:0.9;margin-top:2px;">Copy baris dari Google Sheets / Excel lalu Paste langsung untuk mengisi SBAR &amp; checklist tugas pending otomatis.</div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          <button type="button" class="btn btn-sm btn-primary" onclick="window.KakapRelasional.openPasteImportModal('handover')">📋 Paste dari Spreadsheet</button>
          <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapRelasional.copyHandoverToClipboard()" title="Salin seluruh ringkasan Timbang Terima 1-Klik dalam format tabel siap tempel ke Spreadsheet / Excel">📄 Salin ke Spreadsheet</button>
        </div>
      </div>
    `;
    if (!st.activeEpisodes.length) {
      el.innerHTML = quickBar + `<div style="padding:28px;text-align:center;border-radius:12px;background:var(--bg-card);border:1px solid var(--border-color);color:var(--text-muted);">Belum ada pasien aktif dirawat. Klik <strong>📋 Paste dari Spreadsheet</strong>, <strong>Muat Arsip Sensus</strong>, atau tambahkan di Visual Bed Map.</div>`;
      return;
    }
    el.innerHTML = quickBar + `<div style="display:flex;flex-direction:column;gap:12px;">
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

      <div style="padding:14px;border-radius:12px;background:var(--bg-card);border:1px solid var(--border-color);">
        <h3 style="margin:0 0 8px 0;font-size:0.95rem;">👩‍⚕️ Riwayat Sensus Terkunci &amp; Rasio Beban Kerja Perawat</h3>
        ${st.census.length === 0 ? '<div style="font-size:0.82rem;color:var(--text-muted);">Belum ada sensus shift yang dikunci. Klik <strong>🔒 Kunci Sensus Shift</strong> di kanan atas.</div>' : `
          <div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:0.84rem;">
            <thead><tr style="background:var(--bg-surface);text-align:left;"><th style="padding:7px;">Tanggal / Shift</th><th style="padding:7px;">Pasien Akhir</th><th style="padding:7px;">Perawat Jaga</th><th style="padding:7px;">Rasio</th><th style="padding:7px;">BOR Siap</th><th style="padding:7px;">Dikunci Oleh</th></tr></thead>
            <tbody>${st.census.map(c => `<tr style="border-top:1px solid var(--border-color);"><td style="padding:7px;">${esc(c.Tanggal)} (${esc(c.Shift)})</td><td style="padding:7px;font-weight:700;">${esc(c.Pasien_Akhir)}</td><td style="padding:7px;">${esc(c.Jumlah_Perawat_Jaga)} org</td><td style="padding:7px;font-weight:800;color:#4f46e5;">${esc(c.Rasio_Pasien_Perawat)}</td><td style="padding:7px;">${esc(c.BOR_Siap_Pakai_Pct)}%</td><td style="padding:7px;">${esc(c.Dikunci_Oleh)}</td></tr>`).join('')}</tbody>
          </table></div>
        `}
      </div>
    `;
  }

  function renderTablesView(el, st) {
    el.innerHTML = `
      <div style="padding:16px;border-radius:12px;background:var(--bg-card);border:1px solid var(--border-color);">
        <h3 style="margin:0 0 6px 0;font-size:1rem;">🗄️ Ekspor 4 Tabel Database Relasional (Format CSV Siap Excel / Audit)</h3>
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
    saveDb();
    closeModal();
    renderMainTab();
    if (typeof showToast === 'function') showToast(`Pasien baru berhasil didaftarkan di Bed ${bedId}.`, 'success');
    pushCloudAction('admit', newEp);
  }

  function openTransferModal(epId) {
    const st = getEnrichedState();
    const pt = st.activeEpisodes.find(e => e.ID_Episode === epId);
    if (!pt) return;
    const avail = st.beds.filter(b => b.Status_Operasional === 'Aktif' && !b.patient && (b.Kategori_Gender === 'Isolasi' || b.Kategori_Gender === pt.Gender));
    openModal(`⇄ Pindah Bed — ${esc(pt.Nama_Pasien)}`, `
      <form onsubmit="window.KakapRelasional.submitTransfer(event,'${esc(epId)}')" style="display:flex;flex-direction:column;gap:10px;font-size:0.85rem;">
        <div>Bed saat ini: <strong>Bed ${esc(pt.Bed_Saat_Ini)}</strong> (${esc(pt.Gender)})</div>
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

  function openWaModal() {
    const st = getEnrichedState();
    const a = st.analytics;
    const buildText = (maskNames) => {
      const lines = [
        `*📋 LAPORAN TIMBANG TERIMA RELASIONAL — RUANG KAKAP*`,
        `Tanggal: ${todayWibStr()} | Shift: *${currentShiftWib()}*`,
        `Terisi: *${a.occupiedCount}/${a.readyBeds}* bed siap pakai (BOR *${a.borReady}%*, Kosong: ${a.emptyReadyBeds}, Rusak: ${a.brokenBeds})`,
        `Mutasi Hari Ini: Baru ${a.todaySummary.baru} | BLPL ${a.todaySummary.blpl} | APS ${a.todaySummary.aps} | Pindah ${a.todaySummary.pindah} | Meninggal ${a.todaySummary.meninggal}`,
        ``
      ];
      const withP = st.activeEpisodes.filter(p => p.pendingCount > 0);
      if (withP.length) {
        lines.push(`*⏳ TUGAS PENDING (${withP.reduce((s, p) => s + p.pendingCount, 0)}):*`);
        withP.forEach(p => {
          const nm = maskNames ? p.Inisial_Pasien : p.Nama_Pasien;
          lines.push(`🛏️ *Bed ${p.Bed_Saat_Ini} — ${nm}* (${p.Penjamin}):`);
          p.pendingTasks.forEach(t => lines.push(`   • [${t.label}] ${t.desc}`));
        });
      } else {
        lines.push('✅ Tidak ada tugas pending.');
      }
      return lines.join('\n');
    };
    window.__kakapRelWaBuild = buildText;
    openModal('💬 Generator Laporan WhatsApp & Cetak PDF', `
      <div style="display:flex;flex-direction:column;gap:10px;font-size:0.84rem;">
        <label style="display:flex;align-items:center;gap:6px;font-weight:700;cursor:pointer;">
          <input type="checkbox" onchange="document.getElementById('relWaText').value = window.__kakapRelWaBuild(this.checked)">
          🔒 Samarkan Nama Lengkap Pasien (hanya inisial)
        </label>
        <textarea id="relWaText" rows="12" style="width:100%;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid var(--border-color);font-family:monospace;font-size:0.78rem;"></textarea>
        <div style="display:flex;gap:8px;">
          <button type="button" onclick="navigator.clipboard.writeText(document.getElementById('relWaText').value); if(typeof showToast==='function') showToast('Laporan WhatsApp berhasil disalin!','success');" style="flex:1;padding:9px;border-radius:8px;border:none;background:#16a34a;color:#fff;font-weight:700;cursor:pointer;">📋 Salin ke WhatsApp</button>
          <button type="button" onclick="window.print()" class="btn btn-secondary">🖨️ Cetak PDF</button>
        </div>
      </div>
    `);
    document.getElementById('relWaText').value = buildText(false);
  }

  function exportTableCsv(key, fileName) {
    loadDb();
    const rows = db[key] || [];
    if (!rows.length) {
      if (typeof showToast === 'function') showToast(`Tabel ${fileName} masih kosong.`, 'info');
      return;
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
    seedFromLiveDashboardData(true);
    renderMainTab();
    if (typeof showToast === 'function') showToast('Data relasional disinkronkan ulang dari sensus spreadsheet terbaru.', 'success');
  }

  // =========================================================================
  // 5. COPY-PASTE SPREADSHEET (GOOGLE SHEETS / EXCEL) -> RELASIONAL & TIMBANG TERIMA 1-KLIK
  // =========================================================================
  let _lastParsedPaste = { rows: [], formatLabel: '' };

  // Parser TSV/CSV standar RFC-4180 yang mendukung teks multiline dalam tanda kutip ("...")
  function parseSpreadsheetTSV(rawText) {
    const text = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          cell += ch;
        }
      } else {
        if (ch === '"' && cell.length === 0) {
          inQuotes = true;
        } else if (ch === '\t') {
          row.push(cell.trim());
          cell = '';
        } else if (ch === '\n') {
          row.push(cell.trim());
          if (row.some(c => c !== '')) rows.push(row);
          row = [];
          cell = '';
        } else {
          cell += ch;
        }
      }
    }
    row.push(cell.trim());
    if (row.some(c => c !== '')) rows.push(row);
    return rows;
  }

  // Normalisasi ID Bed Ruang Kakap (1.1 s/d 10.4 & ISOLASI) termasuk perbaikan auto-date Excel/Sheets
  function normalizePastedBedId(raw, kamarHint) {
    const s = String(raw || '').replace(/\n/g, ' ').trim();
    if (!s) return '';
    if (/isolasi|\biso\b|bed\s*41/i.test(s)) return 'ISOLASI';

    const kHint = String(kamarHint || '').match(/(\d{1,2})/);
    const roomHint = kHint ? parseInt(kHint[1], 10) : 0;

    // 1. Format langsung seperti "1.1", "1,1", "Kakap 2.3", "K2.3", "Bed 10.4"
    const mDirect = s.match(/^(?:kakap|bed|k\.?)?\s*(\d{1,2})\s*[.,\-]\s*([1-4])$/i)
      || s.match(/(?:kakap|bed|k\.?)\s*(\d{1,2})\s*[.,\-]\s*([1-4])\b/i);
    if (mDirect) {
      const room = parseInt(mDirect[1], 10);
      const num = parseInt(mDirect[2], 10);
      if (room >= 1 && room <= 10 && num >= 1 && num <= 4) return `${room}.${num}`;
    }

    // 2. Hanya angka bed 1..4 jika ada petunjuk Kamar (mis. Kolom A = "KAKAP 1", Kolom B = "1" atau "Bed 2")
    if (roomHint >= 1 && roomHint <= 10) {
      const mSingle = s.match(/^(?:bed\s*)?([1-4])$/i);
      if (mSingle) return `${roomHint}.${mSingle[1]}`;
    }

    // Helper pilih pasangan (room, bed) dari 2 angka tanggal
    function resolveDatePair(a, b) {
      if (roomHint >= 1 && roomHint <= 10) {
        if (a === roomHint && b >= 1 && b <= 4) return `${a}.${b}`;
        if (b === roomHint && a >= 1 && a <= 4) return `${b}.${a}`;
      }
      if (a >= 1 && a <= 10 && b >= 1 && b <= 4) return `${a}.${b}`;
      if (b >= 1 && b <= 10 && a >= 1 && a <= 4) return `${b}.${a}`;
      return '';
    }

    // 3. Nomor serial tanggal Excel (mis. 46023 atau 46023.0)
    if (/^\d{5}(?:\.\d+)?$/.test(s)) {
      const numVal = parseFloat(s);
      if (numVal >= 35000 && numVal <= 65000) {
        const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(numVal) * 86400000);
        const res = resolveDatePair(dt.getUTCDate(), dt.getUTCMonth() + 1);
        if (res) return res;
      }
    }

    // 4. Format tanggal numerik Google Sheets/Excel: "1/1/2026", "01/02/2026", "2026-01-01", "1/2"
    const mIso = s.match(/^20\d{2}[-\/.](\d{1,2})[-\/.](\d{1,2})$/);
    if (mIso) {
      const res = resolveDatePair(parseInt(mIso[1], 10), parseInt(mIso[2], 10));
      if (res) return res;
    }
    const mSlash = s.match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](?:20)?\d{2})?$/);
    if (mSlash) {
      const res = resolveDatePair(parseInt(mSlash[1], 10), parseInt(mSlash[2], 10));
      if (res) return res;
    }

    // 5. Format tanggal bulan teks: "01-Jan", "1 Jan 2026", "Jan 1", "Jan-01"
    const months = {
      jan: 1, januari: 1, january: 1,
      feb: 2, februari: 2, february: 2,
      mar: 3, maret: 3, march: 3,
      apr: 4, april: 4,
      mei: 5, may: 5,
      jun: 6, juni: 6, june: 6,
      jul: 7, juli: 7, july: 7,
      agu: 8, agt: 8, aug: 8, agustus: 8, august: 8,
      sep: 9, sept: 9, september: 9,
      okt: 10, oct: 10, oktober: 10, october: 10
    };
    const mDayMon = s.match(/^0?(\d{1,2})[-\s\/]+([a-z]{3,9})(?:[-\s\/,]+\d{2,4})?$/i);
    if (mDayMon && months[mDayMon[2].toLowerCase()]) {
      const res = resolveDatePair(parseInt(mDayMon[1], 10), months[mDayMon[2].toLowerCase()]);
      if (res) return res;
    }
    const mMonDay = s.match(/^([a-z]{3,9})[-\s\/]+0?(\d{1,2})(?:[-\s\/,]+\d{2,4})?$/i);
    if (mMonDay && months[mMonDay[1].toLowerCase()]) {
      const res = resolveDatePair(months[mMonDay[1].toLowerCase()], parseInt(mMonDay[2], 10));
      if (res) return res;
    }

    return '';
  }

  // Pisahkan Nama Pasien & No. RM yang tergabung dalam 1 sel spreadsheet
  function splitNameAndRm(raw) {
    const text = String(raw || '').trim();
    if (!text) return { name: '', rm: '' };
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    let rm = '';
    const rmMatch = text.match(/(?:no\.?\s*rm|mr|rm)\s*[:.]?\s*([0-9]{4,10})/i) || text.match(/\b([0-9]{6,9})\b/);
    if (rmMatch) rm = rmMatch[1];

    let name = lines[0] || text;
    if (rm) {
      name = name
        .replace(new RegExp(`\\(?\\s*(?:no\\.?\\s*rm|mr|rm)?\\s*[:.]?\\s*${rm}\\s*\\)?`, 'ig'), '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    }
    return { name: name || lines[0] || '', rm: rm || '-' };
  }

  // Ekstraksi otomatis tugas pending (Lab / Konsul / Advis DPJP / Tindakan) dari teks SBAR
  function extractPendingFromText(noteText) {
    const clean = String(noteText || '').trim();
    if (!clean) return { lab: '', konsul: '', advis: '', tindakan: '' };
    const segments = clean
      .split(/\n+|;\s*/)
      .map(s => s.replace(/^[-•*]\s*/, '').replace(/[;]+$/, '').trim())
      .filter(s => s.length >= 4);

    const buckets = { lab: [], konsul: [], advis: [], tindakan: [] };
    segments.forEach(seg => {
      if (/\b(lab|darah|hb|dl|kimia|urine|kultur|rontgen|ro\b|thorax|usg|ct\s*scan|ekg|gds|elektrolit|swab)\b/i.test(seg)) {
        buckets.lab.push(seg);
      } else if (/\b(konsul|rujuk|alih\s*rawat|rawat\s*bersama|balasan\s*konsul)\b/i.test(seg)) {
        buckets.konsul.push(seg);
      } else if (/\b(advis|visite|acc\s*pulang|rencana\s*pulang|blpl|pro\s*op|jadwal\s*op|puasa|transfusi|prc|wb|tunggu\s*hasil)\b/i.test(seg)) {
        buckets.advis.push(seg);
      } else if (/\b(pasang|aff|ganti|rawat\s*luka|gv|nebu|injeksi|infus|kateter|dc\b|ngt|observasi|monitor|ttv|balance|edukasi|mobilisasi|hemodialisa|hd\b)\b/i.test(seg)) {
        buckets.tindakan.push(seg);
      }
    });

    return {
      lab: buckets.lab.join('; '),
      konsul: buckets.konsul.join('; '),
      advis: buckets.advis.join('; '),
      tindakan: buckets.tindakan.join('; ')
    };
  }

  function parsePastedKakapRows(rawText, shiftSourceMode) {
    const matrix = parseSpreadsheetTSV(rawText);
    if (!matrix.length) return { rows: [], formatLabel: 'Belum ada data', debugSample: '' };

    const maxCols = matrix.reduce((m, r) => Math.max(m, r.length), 0);
    let formatLabel = 'Format Ringkas (Bed + SBAR)';
    if (maxCols >= 9) formatLabel = 'Format Laporan Kakap (Lengkap 9–10 Kolom)';
    else if (maxCols >= 5) formatLabel = 'Format Tabel Pasien & SBAR (5–8 Kolom)';
    else if (maxCols >= 3) formatLabel = 'Format Ringkas (Bed + Nama + SBAR)';

    const activeEps = (db && Array.isArray(db.episodes)) ? db.episodes.filter(e => e.Status_Rawat === 'Aktif') : [];
    const findActiveByNameOrRm = (rowCols) => {
      if (!activeEps.length) return null;
      const joined = rowCols.join(' ').toLowerCase();
      // Cek No. RM dulu
      const rmMatch = joined.match(/\b(\d{6,9})\b/);
      if (rmMatch) {
        const hit = activeEps.find(e => String(e.No_RM || '').replace(/\D/g, '') === rmMatch[1]);
        if (hit) return hit;
      }
      // Cek nama pasien eksisting
      for (let i = 0; i < Math.min(4, rowCols.length); i++) {
        const cellClean = String(rowCols[i] || '').replace(/^(tn\.|ny\.|nn\.|sdr\.|an\.|by\.)\s*/i, '').trim().toLowerCase();
        if (cellClean.length < 4) continue;
        const firstPart = cellClean.split(/[\n(]/)[0].trim();
        if (firstPart.length < 4) continue;
        const hit = activeEps.find(e => {
          const epName = String(e.Nama_Pasien || '').replace(/^(tn\.|ny\.|nn\.|sdr\.|an\.|by\.)\s*/i, '').trim().toLowerCase();
          return epName && (epName.includes(firstPart) || firstPart.includes(epName));
        });
        if (hit) return hit;
      }
      return null;
    };

    const parsed = [];
    let currentRoom = '';

    matrix.forEach(cols => {
      const joinedUpper = cols.join(' ').toUpperCase();
      // Lewati baris header tabel spreadsheet
      if ((/\bBED\b/.test(joinedUpper) || /\bKAMAR\b/.test(joinedUpper)) && (/\bNAMA\b/.test(joinedUpper) || /\bDIAGNOSA\b/.test(joinedUpper) || /\bPAGI\b/.test(joinedUpper) || /\bSBAR\b/.test(joinedUpper))) {
        return;
      }

      // Perbarui petunjuk kamar jika ada sel bertulis "KAKAP 1" .. "KAKAP 10" atau "ISOLASI"
      for (let i = 0; i < Math.min(3, cols.length); i++) {
        if (/^\s*kakap\s*\d{1,2}\b/i.test(cols[i])) {
          currentRoom = cols[i];
          break;
        }
      }

      let bedId = '';
      let bedIdx = -1;
      let tglMasuk = '';
      let namaRaw = '';
      let jaminan = '';
      let dpjp = '';
      let diagnosa = '';
      let pagi = '';
      let sore = '';
      let malam = '';
      let directNote = '';

      // 1. Pindai 3 kolom pertama: prioritaskan Bed ID eksplisit (1.1..10.4 / ISOLASI / tanggal Excel)
      for (let i = 0; i < Math.min(3, cols.length); i++) {
        if (/^\s*kakap\s*\d{1,2}\s*(?:\([^)]*\))?\s*$/i.test(cols[i])) {
          currentRoom = cols[i];
          continue;
        }
        if (/^(?:bed\s*)?[1-4]$/i.test(cols[i].trim())) continue; // tunda ke pass 2
        const cand = normalizePastedBedId(cols[i], i > 0 ? (cols[i - 1] || currentRoom) : currentRoom);
        if (cand) {
          bedId = cand;
          bedIdx = i;
          break;
        }
      }
      // Pass 2: jika hanya ada angka bed tunggal (1..4) setelah kolom KAKAP
      if (!bedId && currentRoom) {
        for (let i = 0; i < Math.min(3, cols.length); i++) {
          if (/^\s*kakap\s*\d{1,2}\s*(?:\([^)]*\))?\s*$/i.test(cols[i])) continue;
          const cand = normalizePastedBedId(cols[i], currentRoom);
          if (cand) {
            bedId = cand;
            bedIdx = i;
            break;
          }
        }
      }

      // 2. Jika 1 kolom saja (tanpa Tab), coba pecah pola "1.1 Tn. Budi ..." atau "Bed 1.1: ..."
      if (!bedId && cols.length === 1) {
        const mLine = cols[0].match(/^(?:kakap|bed|k\.?)?\s*(\d{1,2}\.[1-4]|isolasi)\s*[:\-–|\t ]+(.+)$/i);
        if (mLine) {
          bedId = mLine[1].toUpperCase();
          directNote = mLine[2].trim();
        }
      }

      // 3. Jika tetap belum ditemukan kolom Bed, coba cocokkan otomatis dengan Nama / No. RM pasien aktif
      if (!bedId) {
        const matchedEp = findActiveByNameOrRm(cols);
        if (matchedEp) {
          bedId = matchedEp.Bed_Saat_Ini;
          namaRaw = matchedEp.Nama_Pasien;
          // Ambil kolom catatan terpanjang sebagai SBAR
          const noteCandidates = cols.filter(c => c && c.length >= 6 && !String(c).toLowerCase().includes(matchedEp.Nama_Pasien.toLowerCase().slice(0, 6)));
          directNote = noteCandidates.join('\n');
        }
      }

      if (!bedId) return;

      if (bedIdx >= 0) {
        const rest = cols.slice(bedIdx + 1);
        if (rest.length >= 7) {
          // Format Laporan Kakap lengkap setelah kolom BED: TGL MASUK | NAMA | JAMINAN | DPJP | DIAGNOSA | PAGI | SORE | MALAM
          tglMasuk = rest[0] || '';
          namaRaw = rest[1] || '';
          jaminan = rest[2] || '';
          dpjp = rest[3] || '';
          diagnosa = rest[4] || '';
          pagi = rest[5] || '';
          sore = rest[6] || '';
          malam = rest[7] || '';
        } else if (rest.length >= 4) {
          // Format menengah (4–6 kolom setelah BED)
          const firstIsDate = /^\d{1,2}[\/\-]\d{1,2}/.test(rest[0]);
          const off = firstIsDate ? 1 : 0;
          if (firstIsDate) tglMasuk = rest[0];
          namaRaw = rest[off] || '';
          if (/\b(bpjs|umum|jkn|asuransi|kis|jamkesda)\b/i.test(rest[off + 1] || '')) {
            jaminan = rest[off + 1] || '';
            dpjp = rest[off + 2] || '';
            diagnosa = rest[off + 3] || '';
            directNote = rest.slice(off + 4).filter(Boolean).join('\n');
          } else {
            dpjp = rest[off + 1] || '';
            diagnosa = rest[off + 2] || '';
            directNote = rest.slice(off + 3).filter(Boolean).join('\n');
          }
        } else if (rest.length === 3) {
          if (/^\d{1,2}[\/\-]\d{1,2}/.test(rest[0])) {
            tglMasuk = rest[0];
            namaRaw = rest[1] || '';
            directNote = rest[2] || '';
          } else {
            namaRaw = rest[0] || '';
            directNote = [rest[1], rest[2]].filter(Boolean).join('\n');
          }
        } else if (rest.length === 2) {
          namaRaw = rest[0] || '';
          directNote = rest[1] || '';
        } else if (rest.length === 1) {
          directNote = rest[0] || '';
        }
      }

      if (/^(bed\s*kosong|kosong|rusak|non.?aktif|-)$/i.test(namaRaw.trim()) && !directNote && !pagi && !sore && !malam) {
        return;
      }

      let sbar = directNote;
      if (!sbar) {
        if (shiftSourceMode === 'pagi') sbar = pagi;
        else if (shiftSourceMode === 'sore') sbar = sore;
        else if (shiftSourceMode === 'malam') sbar = malam;
        else if (shiftSourceMode === 'gabung') {
          const parts = [];
          if (pagi) parts.push(`[Pagi] ${pagi}`);
          if (sore) parts.push(`[Sore] ${sore}`);
          if (malam) parts.push(`[Malam] ${malam}`);
          sbar = parts.join('\n');
        } else {
          // Otomatis: ambil catatan shift terbaru yang terisi
          sbar = malam || sore || pagi || '';
        }
      }

      const { name, rm } = splitNameAndRm(namaRaw);
      if (!name && !sbar) return;

      const pending = extractPendingFromText(sbar);
      const pendingCount = ['lab', 'konsul', 'advis', 'tindakan'].filter(k => pending[k]).length;

      parsed.push({
        bedId,
        tglMasuk,
        name,
        rm,
        jaminan: jaminan ? normalizePayer(jaminan) : '',
        dpjp,
        diagnosa,
        sbar,
        pending,
        pendingCount
      });
    });

    const sampleLine = matrix[0] ? matrix[0].slice(0, 5).map((c, i) => `Kol ${i + 1}: "${c.slice(0, 24)}"`).join(' | ') : '';
    return { rows: parsed, formatLabel, debugSample: sampleLine };
  }

  function openPasteImportModal(defaultTab) {
    loadDb();
    _lastParsedPaste = { rows: [], formatLabel: '' };
    const todayStr = todayWibStr();
    const curShift = currentShiftWib();

    openModal('📋 Copy-Paste Spreadsheet ➔ Pencatatan Relasional & Timbang Terima 1-Klik', `
      <div style="display:flex;flex-direction:column;gap:12px;font-size:0.84rem;">
        <div style="padding:10px 12px;border-radius:10px;background:var(--pill-blue-bg);border:1px solid var(--pill-blue-border);color:var(--pill-blue-ink);line-height:1.5;">
          <strong>Cara Cepat (3 Detik):</strong> Blok baris pasien di <strong>Google Sheets / Excel</strong> (format 10 kolom Laporan Kakap maupun format ringkas <code>Bed | Nama | Catatan SBAR</code>), tekan <strong>Ctrl+C / Cmd+C</strong>, lalu tempel (<strong>Ctrl+V / Cmd+V</strong>) di kotak bawah.
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px;">
          <div>
            <label style="font-weight:700;font-size:0.78rem;">Mode Impor</label>
            <select id="pasteImportMode" onchange="window.KakapRelasional.previewPasteImport()" style="width:100%;padding:7px;border-radius:8px;border:1px solid var(--border-color);margin-top:3px;background:var(--bg-surface);color:var(--text-primary);">
              <option value="both" selected>Update Pasien + Timbang Terima 1-Klik</option>
              <option value="handover_only">Hanya Timbang Terima 1-Klik (SBAR)</option>
            </select>
          </div>
          <div>
            <label style="font-weight:700;font-size:0.78rem;">Kolom Catatan Shift</label>
            <select id="pasteShiftSource" onchange="window.KakapRelasional.previewPasteImport()" style="width:100%;padding:7px;border-radius:8px;border:1px solid var(--border-color);margin-top:3px;background:var(--bg-surface);color:var(--text-primary);">
              <option value="auto" selected>Otomatis (Shift Terbaru)</option>
              <option value="pagi">Kolom Pagi</option>
              <option value="sore">Kolom Sore</option>
              <option value="malam">Kolom Malam</option>
              <option value="gabung">Gabung Pagi + Sore + Malam</option>
            </select>
          </div>
          <div>
            <label style="font-weight:700;font-size:0.78rem;">Tanggal Log</label>
            <input type="date" id="pasteLogDate" value="${esc(todayStr)}" style="width:100%;box-sizing:border-box;padding:7px;border-radius:8px;border:1px solid var(--border-color);margin-top:3px;background:var(--bg-surface);color:var(--text-primary);">
          </div>
          <div>
            <label style="font-weight:700;font-size:0.78rem;">Shift Timbang Terima</label>
            <select id="pasteTargetShift" style="width:100%;padding:7px;border-radius:8px;border:1px solid var(--border-color);margin-top:3px;background:var(--bg-surface);color:var(--text-primary);">
              <option value="Pagi" ${curShift === 'Pagi' ? 'selected' : ''}>Pagi</option>
              <option value="Sore" ${curShift === 'Sore' ? 'selected' : ''}>Sore</option>
              <option value="Malam" ${curShift === 'Malam' ? 'selected' : ''}>Malam</option>
            </select>
          </div>
        </div>

        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
            <label style="font-weight:700;font-size:0.8rem;">Tempel Data dari Spreadsheet (Ctrl+V / Cmd+V)</label>
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapRelasional.pasteFromClipboardBtn()">📋 Tempel Clipboard</button>
              <button type="button" class="btn btn-sm btn-secondary" onclick="document.getElementById('pasteSpreadsheetArea').value='';window.KakapRelasional.previewPasteImport();">Bersihkan</button>
            </div>
          </div>
          <textarea id="pasteSpreadsheetArea" rows="6" oninput="window.KakapRelasional.previewPasteImport()" placeholder="Tempel (Ctrl+V) baris dari Google Sheets / Excel di sini...&#10;Contoh ringkas:&#10;1.1	Tn. Budi Santoso (RM 123456)	KU cukup, cek lab DL besok pagi, advis dr. Sp.PD lanjut infus RL" style="width:100%;box-sizing:border-box;padding:10px;border-radius:8px;border:1.5px solid var(--border-color);font-family:monospace;font-size:0.78rem;background:var(--bg-surface);color:var(--text-primary);"></textarea>
        </div>

        <label style="display:flex;align-items:center;gap:8px;font-size:0.8rem;cursor:pointer;">
          <input type="checkbox" id="pasteAutoChecklist" checked onchange="window.KakapRelasional.previewPasteImport()">
          <span>Otomatis ekstrak <strong>Checklist Tugas Pending</strong> (Lab, Konsul, Advis DPJP, Tindakan) ke Timbang Terima 1-Klik</span>
        </label>

        <div id="pastePreviewBox" style="padding:10px 12px;border-radius:10px;background:var(--bg-surface);border:1px dashed var(--border-color);color:var(--text-muted);font-size:0.8rem;">
          Pratinjau data akan muncul otomatis begitu Anda menempel data dari spreadsheet.
        </div>

        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;">
          <button type="button" class="btn btn-secondary" onclick="window.KakapRelasional.closeModal()">Batal</button>
          <button type="button" id="pasteApplyBtn" class="btn btn-primary" disabled onclick="window.KakapRelasional.applyPasteImport('${esc(defaultTab || 'handover')}')">✅ Terapkan ke Timbang Terima 1-Klik</button>
        </div>
      </div>
    `, '860px');
  }

  async function pasteFromClipboardBtn() {
    const area = document.getElementById('pasteSpreadsheetArea');
    if (!area) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        const text = await navigator.clipboard.readText();
        if (text) {
          area.value = text;
          previewPasteImport();
          return;
        }
      }
      area.focus();
      if (typeof showToast === 'function') showToast('Silakan tekan Ctrl+V / Cmd+V di dalam kotak teks.', 'info');
    } catch (e) {
      area.focus();
      if (typeof showToast === 'function') showToast('Izin clipboard dibatasi browser. Tekan Ctrl+V / Cmd+V langsung di kotak teks.', 'warning');
    }
  }

  function previewPasteImport() {
    const area = document.getElementById('pasteSpreadsheetArea');
    const box = document.getElementById('pastePreviewBox');
    const btn = document.getElementById('pasteApplyBtn');
    const shiftSource = (document.getElementById('pasteShiftSource') || {}).value || 'auto';
    const autoChecklist = (document.getElementById('pasteAutoChecklist') || {}).checked !== false;
    if (!area || !box || !btn) return;

    const raw = area.value;
    if (!raw.trim()) {
      _lastParsedPaste = { rows: [], formatLabel: '' };
      box.innerHTML = 'Pratinjau data akan muncul otomatis begitu Anda menempel data dari spreadsheet.';
      btn.disabled = true;
      btn.textContent = '✅ Terapkan ke Timbang Terima 1-Klik';
      return;
    }

    const res = parsePastedKakapRows(raw, shiftSource);
    _lastParsedPaste = res;

    if (!res.rows.length) {
      const dbg = res.debugSample ? `<div style="margin-top:6px;font-family:monospace;font-size:0.74rem;color:var(--text-muted);">Baris pertama terbaca: ${esc(res.debugSample)}</div>` : '';
      box.innerHTML = `<span style="color:#dc2626;font-weight:700;">⚠️ Tidak ada baris bed/pasien valid yang terdeteksi.</span> Pastikan menyertakan kolom nomor Bed (mis. <code>1.1</code> s/d <code>10.4</code>, <code>ISOLASI</code>) atau Nama/No. RM pasien aktif.${dbg}`;
      btn.disabled = true;
      btn.textContent = '✅ Terapkan ke Timbang Terima 1-Klik';
      return;
    }

    const totalPending = autoChecklist ? res.rows.reduce((s, r) => s + r.pendingCount, 0) : 0;
    const previewRows = res.rows.slice(0, 12).map(r => {
      const chips = [];
      if (autoChecklist) {
        if (r.pending.lab) chips.push('<span style="background:#fef3c7;color:#92400e;padding:1px 6px;border-radius:99px;font-size:0.7rem;font-weight:700;">Lab</span>');
        if (r.pending.konsul) chips.push('<span style="background:#e0e7ff;color:#3730a3;padding:1px 6px;border-radius:99px;font-size:0.7rem;font-weight:700;">Konsul</span>');
        if (r.pending.advis) chips.push('<span style="background:#dcfce7;color:#166534;padding:1px 6px;border-radius:99px;font-size:0.7rem;font-weight:700;">Advis</span>');
        if (r.pending.tindakan) chips.push('<span style="background:#fce7f3;color:#9d174d;padding:1px 6px;border-radius:99px;font-size:0.7rem;font-weight:700;">Tindakan</span>');
      }
      const sbarShort = r.sbar ? (r.sbar.length > 110 ? r.sbar.slice(0, 110) + '…' : r.sbar) : '<em style="color:var(--text-muted);">(tanpa catatan)</em>';
      return `
        <tr style="border-bottom:1px solid var(--border-color);">
          <td style="padding:5px 7px;font-weight:800;white-space:nowrap;color:var(--accent-primary);">Bed ${esc(r.bedId)}</td>
          <td style="padding:5px 7px;"><strong>${esc(r.name || '(Bed eksisting)')}</strong>${r.rm && r.rm !== '-' ? `<div style="font-size:0.72rem;color:var(--text-muted);">RM: ${esc(r.rm)}</div>` : ''}</td>
          <td style="padding:5px 7px;font-size:0.75rem;">${r.sbar ? esc(sbarShort) : sbarShort}</td>
          <td style="padding:5px 7px;white-space:nowrap;">${chips.length ? chips.join(' ') : '<span style="font-size:0.72rem;color:var(--text-muted);">-</span>'}</td>
        </tr>
      `;
    }).join('');

    box.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;margin-bottom:8px;">
        <strong style="color:var(--accent-emerald);">✅ ${res.rows.length} bed/pasien terdeteksi (${esc(res.formatLabel)})</strong>
        <span style="font-size:0.75rem;color:var(--pill-amber-ink);font-weight:700;">${totalPending} checklist tugas pending terdeteksi</span>
      </div>
      <div style="max-height:220px;overflow:auto;border:1px solid var(--border-color);border-radius:8px;">
        <table style="width:100%;border-collapse:collapse;font-size:0.78rem;text-align:left;">
          <thead>
            <tr style="background:var(--bg-card);border-bottom:1px solid var(--border-color);">
              <th style="padding:5px 7px;">Bed</th>
              <th style="padding:5px 7px;">Pasien</th>
              <th style="padding:5px 7px;">Catatan SBAR</th>
              <th style="padding:5px 7px;">Checklist</th>
            </tr>
          </thead>
          <tbody>${previewRows}</tbody>
        </table>
      </div>
      ${res.rows.length > 12 ? `<div style="font-size:0.74rem;color:var(--text-muted);margin-top:5px;">… dan ${res.rows.length - 12} baris lainnya siap diimpor.</div>` : ''}
    `;

    btn.disabled = false;
    btn.textContent = `✅ Terapkan ke Timbang Terima 1-Klik (${res.rows.length} Data)`;
  }

  async function applyPasteImport(targetSubTab) {
    if (!_lastParsedPaste || !_lastParsedPaste.rows.length) return;
    loadDb();

    const mode = (document.getElementById('pasteImportMode') || {}).value || 'both';
    const logDate = (document.getElementById('pasteLogDate') || {}).value || todayWibStr();
    const targetShift = (document.getElementById('pasteTargetShift') || {}).value || currentShiftWib();
    const autoChecklist = (document.getElementById('pasteAutoChecklist') || {}).checked !== false;
    const nurseName = getActiveNurseName();
    const ts = nowWibStr();

    let updatedEpisodes = 0;
    let addedEpisodes = 0;
    let addedLogs = 0;
    let skippedNoActive = 0;
    const newLogsToPush = [];

    _lastParsedPaste.rows.forEach((r, idx) => {
      // Pastikan masterBed aktif jika terisi pasien
      const bedObj = db.masterBeds.find(b => b.Bed_ID === r.bedId);
      if (bedObj && bedObj.Status_Fisik !== 'Aktif' && mode === 'both') {
        bedObj.Status_Fisik = 'Aktif';
      }

      // Cari episode aktif di bed tersebut
      let ep = db.episodes.find(e => e.Status_Rawat === 'Aktif' && e.Bed_Saat_Ini === r.bedId);

      if (mode === 'both') {
        if (ep) {
          if (r.name) {
            ep.Nama_Pasien = r.name;
            ep.Inisial_Pasien = makeInitials(r.name);
          }
          if (r.rm && r.rm !== '-') ep.No_RM = r.rm;
          if (r.jaminan) ep.Penjamin = r.jaminan;
          if (r.dpjp) ep.DPJP_Utama = r.dpjp;
          if (r.diagnosa) ep.Diagnosa_Medis = r.diagnosa;
          ep.Updated_At = ts;
          updatedEpisodes++;
        } else {
          const epId = `EP-${logDate.replace(/-/g, '')}-${r.bedId.replace('.', '')}-${String(db.episodes.length + 1).padStart(3, '0')}`;
          const cleanName = r.name || `Pasien Bed ${r.bedId}`;
          ep = {
            ID_Episode: epId,
            No_RM: r.rm || '-',
            Nama_Pasien: cleanName,
            Inisial_Pasien: makeInitials(cleanName),
            Gender: /\b(ny\.|nn\.|ibu|sdri\.)\b/i.test(cleanName) ? 'P' : 'L',
            Tgl_Jam_Masuk: r.tglMasuk || `${logDate} 08:00`,
            Is_Pasien_Baru_Hari_Ini: false,
            Shift_Masuk: targetShift,
            Penjamin: r.jaminan || 'BPJS Kesehatan',
            DPJP_Utama: r.dpjp || '-',
            Diagnosa_Medis: r.diagnosa || '-',
            Bed_Saat_Ini: r.bedId,
            Status_Rawat: 'Aktif',
            Sheet_Status_Tag: '',
            Tgl_Jam_Keluar: '',
            Catatan_Keluar: '',
            Updated_At: ts
          };
          db.episodes.push(ep);
          addedEpisodes++;
        }
      } else if (!ep) {
        skippedNoActive++;
        return;
      }

      // Tambahkan log SBAR + Checklist ke Log_Shift_Handover (Timbang Terima 1-Klik)
      if (r.sbar) {
        const p = autoChecklist ? r.pending : { lab: '', konsul: '', advis: '', tindakan: '' };
        const logRec = {
          ID_Log: `LOG-${logDate.replace(/-/g, '')}-${String(Date.now()).slice(-4)}${String(idx).padStart(2, '0')}`,
          Tanggal: logDate,
          Shift: targetShift,
          ID_Episode: ep.ID_Episode,
          Bed_Saat_Log: r.bedId,
          Perawat_Jaga: `${nurseName} (Paste Spreadsheet)`,
          Ringkasan_SBAR: r.sbar,
          Lab_Desc: p.lab || '',
          Lab_Status: p.lab ? 'Pending' : 'Tidak Ada',
          Lab_Done_Info: '',
          Konsul_Desc: p.konsul || '',
          Konsul_Status: p.konsul ? 'Pending' : 'Tidak Ada',
          Konsul_Done_Info: '',
          Advis_Desc: p.advis || '',
          Advis_Status: p.advis ? 'Pending' : 'Tidak Ada',
          Advis_Done_Info: '',
          Tindakan_Desc: p.tindakan || '',
          Tindakan_Status: p.tindakan ? 'Pending' : 'Tidak Ada',
          Tindakan_Done_Info: '',
          Created_At: ts
        };
        db.logs.push(logRec);
        newLogsToPush.push(logRec);
        addedLogs++;
      }
    });

    saveDb();
    closeModal();
    subTab = targetSubTab || 'handover';
    renderMainTab();

    // Jika terhubung ke GAS Relasional, sinkronkan ke cloud
    if (getGasUrl()) {
      if (addedEpisodes > 0 || updatedEpisodes > 0) {
        pushCloudAction('seed_bulk', { episodes: db.episodes });
      }
      newLogsToPush.forEach(lg => pushCloudAction('handover', lg));
    }

    const parts = [];
    if (addedEpisodes) parts.push(`${addedEpisodes} pasien baru`);
    if (updatedEpisodes) parts.push(`${updatedEpisodes} pasien diperbarui`);
    if (addedLogs) parts.push(`${addedLogs} log SBAR Timbang Terima`);
    if (skippedNoActive) parts.push(`${skippedNoActive} bed dilewati (belum ada pasien aktif)`);
    if (typeof showToast === 'function') {
      showToast(`✅ Berhasil paste: ${parts.join(', ') || 'selesai'}.`, 'success');
    }
  }

  // Salin 1-Klik seluruh Timbang Terima aktif dalam format TSV siap tempel ke Excel / Google Sheets
  async function copyHandoverToClipboard() {
    const st = getEnrichedState();
    if (!st.activeEpisodes.length) {
      if (typeof showToast === 'function') showToast('Belum ada pasien aktif untuk disalin.', 'warning');
      return;
    }
    const header = ['BED', 'NAMA PASIEN', 'NO RM', 'JAMINAN', 'DPJP', 'DIAGNOSA', 'SBAR TERAKHIR', 'TUGAS PENDING'];
    const cleanCell = (v) => String(v || '').replace(/\t/g, ' ').replace(/\r?\n/g, ' | ').trim();
    const lines = [header.join('\t')];
    st.activeEpisodes.forEach(pt => {
      const pendingStr = (pt.pendingTasks || []).map(t => `[${t.label}] ${t.desc}`).join('; ');
      lines.push([
        pt.Bed_Saat_Ini,
        pt.Nama_Pasien,
        pt.No_RM,
        pt.Penjamin,
        pt.DPJP_Utama,
        pt.Diagnosa_Medis,
        pt.latestSbar || '-',
        pendingStr || 'Tidak ada'
      ].map(cleanCell).join('\t'));
    });
    const tsv = lines.join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      if (typeof showToast === 'function') {
        showToast(`📋 ${st.activeEpisodes.length} baris Timbang Terima disalin! Siap Ctrl+V ke Spreadsheet / Excel.`, 'success');
      }
    } catch (e) {
      openModal('📄 Salin Data Timbang Terima (Format Spreadsheet)', `
        <p style="font-size:0.82rem;margin:0 0 8px 0;">Pilih semua (Ctrl+A) lalu salin (Ctrl+C) untuk ditempel ke Excel / Google Sheets:</p>
        <textarea readonly rows="10" style="width:100%;box-sizing:border-box;padding:8px;font-family:monospace;font-size:0.76rem;border-radius:8px;border:1px solid var(--border-color);">${esc(tsv)}</textarea>
      `, '760px');
    }
  }

  window.KakapRelasional = {
    renderMainTab,
    setSubTab: (t) => { subTab = t; renderMainTab(); },
    resyncFromSpreadsheet,
    openPasteImportModal,
    pasteFromClipboardBtn,
    previewPasteImport,
    applyPasteImport,
    copyHandoverToClipboard,
    openCloudConfigModal,
    saveCloudConfig,
    disconnectCloud,
    pullFromCloudSheets,
    cycleNewPatientShift,
    openAdmitModal, submitAdmit,
    openTransferModal, submitTransfer,
    openDischargeModal, submitDischarge,
    openHandoverModal, addChecklistRow, submitHandover,
    completeTask, toggleBed,
    openLockCensusModal, submitLockCensus,
    openWaModal, closeModal,
    exportTableCsv
  };
})();

