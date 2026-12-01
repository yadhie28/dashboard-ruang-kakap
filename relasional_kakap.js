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
              Ringkasan_SBAR: latestNote ? latestNote.slice(0, 220) : `Diagnosa: ${p.diagnosis || '-'}`,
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
      });
      const latestLog = epLogs[0] || null;
      const enriched = Object.assign({}, ep, {
        los,
        isProlongedLos: los > 7,
        pendingTasks,
        pendingCount: pendingTasks.length,
        latestSbar: latestLog ? latestLog.Ringkasan_SBAR : '',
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
      { id: 'bedmap', label: '🛏️ Visual Bed Map (41 Bed)' },
      { id: 'handover', label: `📋 Timbang Terima 1-Klik (${totalPending} Pending)` },
      { id: 'analytics', label: '📊 Analitik Mutu & Akuntansi Unit' },
      { id: 'tables', label: '🗄️ 4 Tabel Relasional & Ekspor' }
    ];

    root.innerHTML = `
      <!-- Header Modul -->
      <div style="margin-bottom:14px;padding:14px 16px;border-radius:12px;border:1px solid var(--border-color);background:var(--bg-card);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;">
        <div>
          <h2 style="margin:0 0 4px 0;font-size:1.18rem;">🏥 Sistem Pencatatan Relasional &amp; Analitik Keperawatan Ruang Kakap</h2>
          <div style="font-size:0.82rem;color:var(--text-muted);display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
            <span>Petugas: <strong>${esc(getActiveNurseName())}</strong> • Shift <strong>${esc(currentShiftWib())}</strong></span>
            ${getGasUrl()
              ? `<span style="padding:2px 8px;border-radius:999px;background:#dcfce7;color:#166534;font-weight:700;font-size:0.74rem;">☁️ Terhubung Laporan_Kakap (Dual-Write: 4 Tab + Tab Harian${lastCloudSyncAt ? ' • ' + lastCloudSyncAt : ''})</span>`
              : `<span style="padding:2px 8px;border-radius:999px;background:#fef3c7;color:#92400e;font-weight:700;font-size:0.74rem;">💾 Mode Lokal PC (Belum tersambung Sheets)</span>`
            }
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapRelasional.openCloudConfigModal()">☁️ Sambungkan Sheets</button>
          <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapRelasional.resyncFromSpreadsheet()" title="Tarik data terbaru dari Google Sheets bersama / sensus spreadsheet">🔄 ${getGasUrl() ? 'Tarik Data Bersama' : 'Sinkron dari Sensus'}</button>
          <button type="button" onclick="window.KakapRelasional.openWaModal()" style="padding:6px 12px;border-radius:8px;border:1px solid #16a34a;background:#16a34a;color:#fff;font-weight:700;font-size:0.82rem;cursor:pointer;">💬 Laporan WA / PDF</button>
          <button type="button" class="btn btn-sm btn-primary" onclick="window.KakapRelasional.openLockCensusModal()">🔒 Kunci Sensus Shift</button>
        </div>
      </div>

      <!-- Sub-Navigasi -->
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
        ${subBtns.map(b => `
          <button type="button" onclick="window.KakapRelasional.setSubTab('${b.id}')"
            style="padding:8px 14px;border-radius:9px;font-weight:700;font-size:0.86rem;cursor:pointer;border:1px solid ${subTab === b.id ? '#1d4ed8' : 'var(--border-color)'};background:${subTab === b.id ? '#1d4ed8' : 'var(--bg-card)'};color:${subTab === b.id ? '#fff' : 'var(--text-primary)'};">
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
          <div style="margin-bottom:14px;padding:10px 14px;border-radius:10px;background:var(--bg-card);border:1px solid var(--border-color);display:flex;flex-direction:column;gap:8px;font-size:0.84rem;">
            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
              <strong style="color:var(--text-primary);">📊 Ringkasan Mutasi Shift Terakhir (Shift ${esc(lastShift)})</strong>
              <div style="display:flex;flex-wrap:wrap;gap:6px;font-size:0.75rem;font-weight:700;">
                <span style="padding:2px 8px;border-radius:999px;background:#d1fae5;color:#065f46;">Baru Pagi: ${pagiNew.length}</span>
                <span style="padding:2px 8px;border-radius:999px;background:#ffedd5;color:#9a3412;">Baru Sore: ${soreNew.length}</span>
                <span style="padding:2px 8px;border-radius:999px;background:#e0e7ff;color:#3730a3;">Baru Malam: ${malamNew.length}</span>
              </div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <span style="padding:5px 11px;border-radius:8px;background:#ecfdf5;border:1px solid #6ee7b7;color:#065f46;font-weight:700;">
                🆕 Baru: ${cntBaru} pasien<span style="font-weight:500;">${esc(fmtBeds(lastShiftNew))}</span>
              </span>
              <span style="padding:5px 11px;border-radius:8px;background:#eff6ff;border:1px solid #93c5fd;color:#1e40af;font-weight:700;">
                🏠 Pulang: ${cntPulang} pasien<span style="font-weight:500;">${esc(fmtBeds(pulangList))}</span>
              </span>
              <span style="padding:5px 11px;border-radius:8px;background:#fefce8;border:1px solid #fde047;color:#854d0e;font-weight:700;">
                ⇄ Pindah: ${cntPindah} pasien<span style="font-weight:500;">${esc(fmtBeds(pindahList))}</span>
              </span>
              <span style="padding:5px 11px;border-radius:8px;background:#fef2f2;border:1px solid #fca5a5;color:#991b1b;font-weight:700;">
                🕊️ Meninggal: ${cntMeninggal} pasien<span style="font-weight:500;">${esc(fmtBeds(meninggalList))}</span>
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

  function kpiCard(title, val, sub, color) {
    return `<div style="padding:12px 14px;border-radius:10px;background:var(--bg-card);border:1px solid var(--border-color);"><div style="font-size:0.78rem;color:var(--text-muted);font-weight:600;">${title}</div><div style="font-size:1.5rem;font-weight:800;color:${color};">${val}</div><div style="font-size:0.73rem;color:var(--text-muted);">${sub}</div></div>`;
  }

  function renderBedMapView(el, st) {
    const a = st.analytics;
    el.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:12px;">
        ${kpiCard('Terisi Aktif', `${a.occupiedCount} / ${a.readyBeds}`, 'Bed siap pakai', '#1d4ed8')}
        ${kpiCard('BOR Siap Pakai', `${a.borReady}%`, `Total 41 bed: ${a.borTotal}%`, a.borReady > 85 ? '#dc2626' : '#15803d')}
        ${kpiCard('Bed Kosong Siap', a.emptyReadyBeds, `Non-aktif/Rusak: ${a.brokenBeds}`, '#15803d')}
        ${kpiCard('Tugas Pending', st.activeEpisodes.reduce((s, e) => s + e.pendingCount, 0), 'Terbawa lintas shift', '#d97706')}
        ${kpiCard('LOS > 7 Hari', a.prolongedPatients.length, 'Peringatan INA-CBGs', '#dc2626')}
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px;padding:10px 12px;border-radius:10px;background:var(--bg-card);border:1px solid var(--border-color);font-size:0.78rem;font-weight:700;">
        <span style="padding:3px 10px;border-radius:999px;background:#e0f2fe;color:#0369a1;border:1px solid #7dd3fc;">🔵 Laki-laki (Kakap 1,5,6,7,9)</span>
        <span style="padding:3px 10px;border-radius:999px;background:#fce7f3;color:#be185d;border:1px solid #f9a8d4;">🩷 Perempuan (Kakap 2,3,4,8,10)</span>
        <span style="padding:3px 10px;border-radius:999px;background:#f3e8ff;color:#6b21a8;border:1px solid #d8b4fe;">🟣 Isolasi (Bed 41)</span>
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
          let bg = '#f0f9ff', bd = '#7dd3fc';
          if (isBroken) { bg = '#e2e8f0'; bd = '#94a3b8'; }
          else if (b.Kategori_Gender === 'Perempuan') { bg = '#fdf2f8'; bd = '#f9a8d4'; }
          else if (b.Kategori_Gender === 'Isolasi') { bg = '#faf5ff'; bd = '#c084fc'; }

          return `
            <div style="border-radius:12px;border:2px solid ${bd};background:${bg};color:#0f172a;padding:11px;display:flex;flex-direction:column;justify-content:space-between;${isBroken ? 'opacity:0.82;' : ''}">
              <div>
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                  <strong style="font-size:0.9rem;">Bed ${esc(b.Bed_ID)} <span style="font-weight:500;font-size:0.75rem;color:#475569;">(${esc(b.Kode_Kamar)})</span></strong>
                  <span style="font-size:0.7rem;font-weight:700;padding:2px 7px;border-radius:999px;background:#fff;border:1px solid #cbd5e1;">${esc(b.Kategori_Gender)}</span>
                </div>
                ${isBroken ? `
                  <div style="font-size:0.78rem;color:#475569;padding:12px 4px;font-weight:600;">🔧 ${esc(b.Alasan_NonAktif || 'Rusak-Maintenance')}</div>
                ` : pt ? `
                  <div style="background:#ffffff;border-radius:8px;padding:8px 9px;border:1px solid #e2e8f0;font-size:0.78rem;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">
                      <strong style="font-size:0.85rem;color:#0f172a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(pt.Nama_Pasien)}</strong>
                      <span style="flex-shrink:0;padding:1px 6px;border-radius:6px;font-weight:800;font-size:0.7rem;background:${pt.isProlongedLos ? '#fee2e2' : '#dbeafe'};color:${pt.isProlongedLos ? '#b91c1c' : '#1d4ed8'};">LOS ${pt.los}h</span>
                    </div>
                    <div style="color:#475569;margin-top:2px;">RM: ${esc(pt.No_RM)} • <strong>${esc(pt.Penjamin)}</strong></div>
                    <div style="color:#334155;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">DPJP: ${esc(pt.DPJP_Utama)}</div>
                    <div style="color:#64748b;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Dx: ${esc(pt.Diagnosa_Medis)}</div>
                    ${(pt.Is_Pasien_Baru_Hari_Ini || isSameDateStr(pt.Tgl_Jam_Masuk, todayWibStr())) ? (() => {
                      const sh = pt.Shift_Masuk || '';
                      const stStyle = sh === 'Malam'
                        ? 'background:#e0e7ff;color:#3730a3;border:1px solid #818cf8;'
                        : (sh === 'Sore' ? 'background:#ffedd5;color:#9a3412;border:1px solid #fb923c;' : 'background:#d1fae5;color:#065f46;border:1px solid #34d399;');
                      const shIcon = sh === 'Malam' ? '🌙' : (sh === 'Sore' ? '🌇' : '🆕');
                      return `<button type="button" onclick="window.KakapRelasional.cycleNewPatientShift('${esc(pt.ID_Episode)}')" title="Klik untuk ubah shift masuk (Pagi / Sore / Malam)" style="display:inline-block;margin-top:5px;margin-right:4px;padding:2px 8px;border-radius:999px;${stStyle}font-weight:800;font-size:0.72rem;cursor:pointer;">${shIcon} Pasien Baru${sh ? ' • Shift ' + esc(sh) : ' Hari Ini'}</button>`;
                    })() : ''}
                    ${pt.Sheet_Status_Tag ? `<div style="display:inline-block;margin-top:5px;margin-right:4px;padding:2px 8px;border-radius:999px;background:#dcfce7;color:#166534;border:1px solid #86efac;font-weight:700;font-size:0.72rem;">🏷️ ${esc(pt.Sheet_Status_Tag)}</div>` : ''}
                    ${pt.pendingCount > 0 ? `<div style="display:inline-block;margin-top:5px;padding:2px 8px;border-radius:999px;background:#fef3c7;color:#92400e;border:1px solid #f59e0b;font-weight:700;font-size:0.72rem;">⏳ ${pt.pendingCount} Tugas Pending</div>` : ''}
                  </div>
                ` : `
                  <div style="text-align:center;padding:14px 6px;border-radius:8px;background:rgba(255,255,255,0.65);border:1px dashed #34d399;color:#047857;font-weight:700;font-size:0.8rem;">✅ Bed Kosong Siap Pakai</div>
                `}
              </div>
              <div style="display:flex;gap:5px;margin-top:8px;">
                ${isBroken ? `
                  <button type="button" onclick="window.KakapRelasional.toggleBed('${esc(b.Bed_ID)}','Aktif')" style="flex:1;padding:5px;border-radius:7px;border:none;background:#334155;color:#fff;font-weight:700;font-size:0.75rem;cursor:pointer;">Aktifkan Kembali</button>
                ` : pt ? `
                  <button type="button" onclick="window.KakapRelasional.openHandoverModal('${esc(pt.ID_Episode)}','${esc(b.Bed_ID)}')" style="flex:1;padding:5px;border-radius:7px;border:none;background:#1d4ed8;color:#fff;font-weight:700;font-size:0.75rem;cursor:pointer;">📝 SBAR</button>
                  <button type="button" onclick="window.KakapRelasional.openTransferModal('${esc(pt.ID_Episode)}')" style="padding:5px 8px;border-radius:7px;border:none;background:#d97706;color:#fff;font-weight:700;font-size:0.75rem;cursor:pointer;">⇄ Pindah</button>
                  <button type="button" onclick="window.KakapRelasional.openDischargeModal('${esc(pt.ID_Episode)}')" style="padding:5px 8px;border-radius:7px;border:none;background:#dc2626;color:#fff;font-weight:700;font-size:0.75rem;cursor:pointer;">Pulang</button>
                ` : `
                  <button type="button" onclick="window.KakapRelasional.openAdmitModal('${esc(b.Bed_ID)}','${esc(b.Kategori_Gender)}')" style="flex:1;padding:5px;border-radius:7px;border:none;background:#059669;color:#fff;font-weight:700;font-size:0.75rem;cursor:pointer;">+ Pasien Baru</button>
                  <button type="button" onclick="window.KakapRelasional.toggleBed('${esc(b.Bed_ID)}','Rusak-Maintenance')" title="Tandai Bed Rusak / Maintenance" style="padding:5px 8px;border-radius:7px;border:none;background:#64748b;color:#fff;font-weight:700;font-size:0.75rem;cursor:pointer;">🔧</button>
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
            <div style="margin-top:16px;padding-top:12px;border-top:2px dashed var(--border-color);">
              <div style="font-size:0.82rem;font-weight:800;color:#6b21a8;margin-bottom:6px;">🟣 Kamar Isolasi Khusus (1 Bed)</div>
              <div class="rel-bed-iso-row">${isoBeds.map(renderCard).join('')}</div>
            </div>
          ` : ''}
        `;
      })()}
    `;
  }

  function renderHandoverView(el, st) {
    if (!st.activeEpisodes.length) {
      el.innerHTML = `<div style="padding:28px;text-align:center;border-radius:12px;background:var(--bg-card);border:1px solid var(--border-color);color:var(--text-muted);">Belum ada pasien aktif dirawat. Klik <strong>Sinkron dari Sensus</strong> atau tambahkan di Visual Bed Map.</div>`;
      return;
    }
    el.innerHTML = `<div style="display:flex;flex-direction:column;gap:10px;">
      ${st.activeEpisodes.map(pt => `
        <div style="padding:14px;border-radius:12px;background:var(--bg-card);border:1px solid var(--border-color);">
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;border-bottom:1px solid var(--border-color);padding-bottom:8px;margin-bottom:8px;">
            <div>
              <strong style="color:#1d4ed8;">Bed ${esc(pt.Bed_Saat_Ini)}</strong> —
              <strong>${esc(pt.Nama_Pasien)}</strong>
              <span style="font-size:0.8rem;color:var(--text-muted);">(RM: ${esc(pt.No_RM)} • ${esc(pt.Penjamin)} • LOS ${pt.los}h)</span>
            </div>
            <button type="button" class="btn btn-sm btn-primary" onclick="window.KakapRelasional.openHandoverModal('${esc(pt.ID_Episode)}','${esc(pt.Bed_Saat_Ini)}')">+ Catat SBAR Shift ${esc(currentShiftWib())}</button>
          </div>
          <div style="font-size:0.82rem;margin-bottom:6px;"><strong>DPJP:</strong> ${esc(pt.DPJP_Utama)} | <strong>Diagnosa:</strong> ${esc(pt.Diagnosa_Medis)}</div>
          ${pt.latestSbar ? `<div style="font-size:0.8rem;padding:8px 10px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border-color);margin-bottom:8px;"><strong>SBAR Terakhir (${esc(pt.latestLogDate)}):</strong> ${esc(pt.latestSbar)}</div>` : ''}
          <div style="font-size:0.8rem;font-weight:700;color:#b45309;margin-bottom:5px;">Checklist Tugas Pending (${pt.pendingCount}):</div>
          ${pt.pendingCount === 0 ? `<div style="font-size:0.8rem;color:#15803d;">✅ Tidak ada tugas pending.</div>` : `
            <div style="display:flex;flex-direction:column;gap:6px;">
              ${pt.pendingTasks.map(tk => `
                <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:8px;background:#fffbeb;border:1px solid #fcd34d;color:#0f172a;font-size:0.82rem;">
                  <div><strong>[${esc(tk.label)}]</strong> ${esc(tk.desc)} <span style="color:#64748b;font-size:0.75rem;">(${esc(tk.tanggal)} ${esc(tk.shift)})</span></div>
                  <button type="button" onclick="window.KakapRelasional.completeTask('${esc(tk.logId)}','${esc(tk.field)}')" style="padding:5px 10px;border-radius:7px;border:none;background:#16a34a;color:#fff;font-weight:700;font-size:0.76rem;cursor:pointer;">✓ Tandai Selesai</button>
                </div>
              `).join('')}
            </div>
          `}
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
  function openModal(title, bodyHtml) {
    let m = document.getElementById('relasionalActionModal');
    if (!m) {
      m = document.createElement('div');
      m.id = 'relasionalActionModal';
      m.style.cssText = 'position:fixed;inset:0;z-index:99998;background:rgba(15,23,42,0.65);display:flex;align-items:center;justify-content:center;padding:16px;';
      m.addEventListener('click', (e) => { if (e.target === m) closeModal(); });
      document.body.appendChild(m);
    }
    m.style.display = 'flex';
    m.innerHTML = `
      <div style="width:100%;max-width:500px;max-height:90vh;overflow-y:auto;background:var(--bg-card,#fff);color:var(--text-primary,#0f172a);border-radius:14px;border:1px solid var(--border-color);padding:20px;box-shadow:0 20px 50px rgba(0,0,0,0.3);">
        <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--border-color);padding-bottom:10px;margin-bottom:12px;">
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

    // Fallback: ambil catatan shift terakhir dari data spreadsheet live bila belum ada di db.logs
    let fallbackSheetNote = null;
    if (!prevLogs.length && window.state && window.state.data && window.state.data.recentDays) {
      const dates = Object.keys(window.state.data.recentDays).sort();
      const latestDate = dates[dates.length - 1];
      const latestDay = latestDate ? window.state.data.recentDays[latestDate] : null;
      const ptRow = (latestDay && Array.isArray(latestDay.patients))
        ? latestDay.patients.find(p => String(p.bed || '').toUpperCase() === String(bedId || '').toUpperCase() && !p.isEmpty)
        : null;
      if (ptRow && ptRow.notes) {
        const order = [
          { k: 'malam', label: 'Malam' },
          { k: 'sore', label: 'Sore' },
          { k: 'pagi', label: 'Pagi' }
        ];
        for (let i = 0; i < order.length; i++) {
          const txt = String(ptRow.notes[order[i].k] || '').trim();
          if (txt) {
            fallbackSheetNote = { tanggal: latestDate, shift: order[i].label, perawat: 'Catatan Spreadsheet', sbar: txt };
            break;
          }
        }
      }
    }

    let prevNoteBoxHtml = '';
    if (prevLogs.length > 0) {
      const latest = prevLogs[0];
      const pendingItems = [];
      [
        { key: 'Lab', label: 'Cek Lab' },
        { key: 'Konsul', label: 'Konsul/Lapor DPJP' },
        { key: 'Advis', label: 'Balasan/Advis DPJP' },
        { key: 'Tindakan', label: 'Tindakan Khusus' }
      ].forEach(it => {
        if (latest[it.key + '_Status'] === 'Pending' && latest[it.key + '_Desc']) {
          pendingItems.push(`[${it.label}] ${latest[it.key + '_Desc']}`);
        }
      });

      prevNoteBoxHtml = `
        <div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1px solid #93c5fd;color:#0f172a;margin-bottom:4px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;flex-wrap:wrap;">
            <strong style="font-size:0.8rem;color:#1e40af;">📌 Catatan Shift Sebelumnya (${esc(latest.Tanggal)} • Shift ${esc(latest.Shift)})</strong>
            <span style="font-size:0.72rem;color:#475569;">${esc(latest.Perawat_Jaga || '-')}</span>
          </div>
          <div style="font-size:0.8rem;white-space:pre-line;line-height:1.45;background:#ffffff;padding:8px 10px;border-radius:7px;border:1px solid #dbeafe;max-height:130px;overflow-y:auto;">${esc(latest.Ringkasan_SBAR || '-')}</div>
          ${pendingItems.length ? `<div style="margin-top:6px;font-size:0.75rem;color:#92400e;background:#fffbeb;padding:5px 8px;border-radius:6px;border:1px solid #fde68a;"><strong>⏳ Pending sebelumnya:</strong> ${esc(pendingItems.join(' • '))}</div>` : ''}
          ${prevLogs.length > 1 ? `
            <details style="margin-top:6px;font-size:0.75rem;">
              <summary style="cursor:pointer;color:#1d4ed8;font-weight:600;">Lihat ${Math.min(3, prevLogs.length - 1)} catatan shift lebih lama</summary>
              <div style="display:flex;flex-direction:column;gap:5px;margin-top:5px;">
                ${prevLogs.slice(1, 4).map(lg => `<div style="padding:6px 8px;border-radius:6px;background:#fff;border:1px solid #e2e8f0;"><strong>${esc(lg.Tanggal)} (${esc(lg.Shift)}) — ${esc(lg.Perawat_Jaga || '-')}:</strong><div style="white-space:pre-line;margin-top:2px;">${esc(lg.Ringkasan_SBAR || '-')}</div></div>`).join('')}
              </div>
            </details>
          ` : ''}
        </div>
      `;
    } else if (fallbackSheetNote) {
      prevNoteBoxHtml = `
        <div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1px solid #93c5fd;color:#0f172a;margin-bottom:4px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;flex-wrap:wrap;">
            <strong style="font-size:0.8rem;color:#1e40af;">📌 Catatan Shift Sebelumnya (${esc(fallbackSheetNote.tanggal)} • Shift ${esc(fallbackSheetNote.shift)})</strong>
            <span style="font-size:0.72rem;color:#475569;">${esc(fallbackSheetNote.perawat)}</span>
          </div>
          <div style="font-size:0.8rem;white-space:pre-line;line-height:1.45;background:#ffffff;padding:8px 10px;border-radius:7px;border:1px solid #dbeafe;max-height:130px;overflow-y:auto;">${esc(fallbackSheetNote.sbar)}</div>
        </div>
      `;
    }

    openModal(`📝 Catat SBAR & Checklist — Bed ${esc(bedId)}${ep ? ' (' + esc(ep.Nama_Pasien) + ')' : ''}`, `
      <form onsubmit="window.KakapRelasional.submitHandover(event,'${esc(epId)}','${esc(bedId)}')" style="display:flex;flex-direction:column;gap:9px;font-size:0.84rem;">
        ${prevNoteBoxHtml}
        <div><label style="font-weight:700;">Ringkasan SBAR (Kondisi Objektif / Keluhan)</label><textarea id="relSbar" rows="3" required style="width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid var(--border-color);margin-top:3px;"></textarea></div>
        <div style="font-weight:700;color:#b45309;">Checklist Tugas Pending Baru (kosongkan jika tidak ada):</div>
        <input id="relLab" placeholder="Cek Lab (mis: Cek DR & Elektrolit besok pagi)" style="padding:8px;border-radius:8px;border:1px solid var(--border-color);">
        <input id="relKonsul" placeholder="Konsul / Lapor DPJP (mis: Konsul Jantung)" style="padding:8px;border-radius:8px;border:1px solid var(--border-color);">
        <input id="relAdvis" placeholder="Balasan / Advis DPJP (mis: Tunggu acc pulang)" style="padding:8px;border-radius:8px;border:1px solid var(--border-color);">
        <input id="relTind" placeholder="Tindakan Khusus (mis: Transfusi PRC 2 kolf / HD)" style="padding:8px;border-radius:8px;border:1px solid var(--border-color);">
        <button type="submit" class="btn btn-primary" style="padding:10px;font-weight:700;">💾 Simpan SBAR Shift ${esc(currentShiftWib())}</button>
      </form>
    `);
  }

  function submitHandover(ev, epId, bedId) {
    ev.preventDefault();
    const lab = document.getElementById('relLab').value.trim();
    const konsul = document.getElementById('relKonsul').value.trim();
    const advis = document.getElementById('relAdvis').value.trim();
    const tind = document.getElementById('relTind').value.trim();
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
    lg[field + '_Status'] = 'Selesai';
    lg[field + '_Done_Info'] = `${nowWibStr()} WIB oleh ${getActiveNurseName()}`;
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

  window.KakapRelasional = {
    renderMainTab,
    setSubTab: (t) => { subTab = t; renderMainTab(); },
    resyncFromSpreadsheet,
    openCloudConfigModal,
    saveCloudConfig,
    disconnectCloud,
    pullFromCloudSheets,
    cycleNewPatientShift,
    openAdmitModal, submitAdmit,
    openTransferModal, submitTransfer,
    openDischargeModal, submitDischarge,
    openHandoverModal, submitHandover,
    completeTask, toggleBed,
    openLockCensusModal, submitLockCensus,
    openWaModal, closeModal,
    exportTableCsv
  };
})();

