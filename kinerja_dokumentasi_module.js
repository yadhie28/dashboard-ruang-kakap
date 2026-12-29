/**
 * ============================================================================
 * MODUL PENGUKURAN KINERJA DOKUMENTASI e-RM PERAWAT RUANG KAKAP
 * Sumber: jadwal_dinas_data.json + simrs_cppt_instruksi.json + simrs_erm_status.json
 * ============================================================================
 */
(function (window, document) {
  'use strict';

  const DEFAULT_STAFF = [
    { id: 'restu_utami', name: 'RESTU UTAMI, A.Md.Kep', role: 'Pelaksana' },
    { id: 'dipo_wibisono', name: 'DIPO WIBISONO, S.Kep.,Ns', role: 'Pelaksana' },
    { id: 'khairunnisa', name: 'KHAIRUNNISA, S.Kep.,Ns', role: 'Pelaksana' },
    { id: 'rillis_arumy', name: 'RILLIS ARUMY SUSANTO, S.Kep.,Ns', role: 'Pelaksana' },
    { id: 'a_harkel', name: 'A. HARKEL, A.Md.Kep', role: 'Pelaksana' },
    { id: 'bernado', name: 'BERNADO, A.Md.Kep', role: 'Pelaksana' },
    { id: 'ruqayyah', name: 'RUQAYYAH, A.Md.Kep', role: 'Pelaksana' },
    { id: 'bella_adhitya', name: 'BELLA ADHITYA, S.Tr.Kep.,Ns', role: 'Pelaksana' },
    { id: 'fatimah', name: 'FATIMAH, S.Kep.,Ns', role: 'Pelaksana' },
    { id: 'fitri_retno', name: 'FITRI RETNO WIDIHASTUTI, A.Md.Kep.', role: 'Pelaksana' },
    { id: 'ignasius', name: 'IGNASIUS, S.Kep.,Ns', role: 'Pelaksana' },
    { id: 'lita_sahara', name: 'LITA SAHARA, A.Md.Kep', role: 'Pelaksana' },
    { id: 'mega_mardhatillah', name: 'MEGA MARDHATILLAH, A.Md.Kep', role: 'Pelaksana' },
    { id: 'monika_oktaviani', name: 'MONIKA OKTAVIANI, S.Kep.,Ns', role: 'Pelaksana' },
    { id: 'neni_kurnia', name: 'NENI KURNIA, S.Kep.,Ns', role: 'Pelaksana' },
    { id: 'nensi_astarina', name: 'NENSI ASTARINA, S.Tr.Kep.,Ns', role: 'Pelaksana' },
    { id: 'nur_rahmah', name: 'NUR RAHMAH TIANAWATI, A.Md.Kep', role: 'Pelaksana' },
    { id: 'stepanny_reno', name: 'STEPANNY RENO P., A.Md.Kep', role: 'Pelaksana' },
    { id: 'yuni_hardiyanti', name: 'YUNI HARDIYANTI, S.Kep.,Ns', role: 'Pelaksana' },
  ];

  const SIMRS_ALIASES = {
    'RILIS A S': 'RILLIS ARUMY SUSANTO',
    'RILIS ARUMY': 'RILLIS ARUMY SUSANTO',
    'STEFANNY RENO': 'STEPANNY RENO P',
  };

  const MONTHS_ID = [
    '', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  const state = {
    loading: false,
    loaded: false,
    jadwal: null,
    cppt: null,
    erm: null,
    history: null,
    loginLog: [],
    formations: {},
    search: '',
    filter: 'all', // 'all' | 'cppt_today' | 'dinas_belum' | 'dinas_today'
    periodMode: 'since_nov3', // 'since_nov3' | 'today' | 'dec_2026' | 'nov_2026' | 'custom'
    startDate: '2026-11-03',
    endDate: '',
    selectedNurseId: null,
  };

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeName(raw) {
    let s = String(raw || '').toUpperCase();
    s = s.replace(/\b(?:NS|NERS|S\.?\s*KEP|S\.?\s*TR\.?\s*KEP|A\.?\s*MD\.?\s*KEP|AMD\.?\s*KEP|M\.?\s*A\.?\s*R\.?\s*S|MARS|M\.?\s*KES|DR|SP\.?\s*PD)\b\.?/g, ' ');
    s = s.replace(/[^A-Z0-9]+/g, ' ');
    return s.replace(/\s+/g, ' ').trim();
  }

  function matchNurseStaff(pemeriksa, staffList) {
    let norm = normalizeName(pemeriksa);
    if (!norm) return null;
    norm = SIMRS_ALIASES[norm] || norm;
    const tokens = norm.split(' ').filter(Boolean);

    for (let i = 0; i < staffList.length; i++) {
      const st = staffList[i];
      const base = st._normName;
      if (!base) continue;
      if (norm === base) return st;
      const baseTokens = base.split(' ').filter(Boolean);
      if (baseTokens.length >= 2 && tokens.length >= baseTokens.length) {
        if (baseTokens.every((t, idx) => tokens[idx] === t)) return st;
      }
      if (baseTokens.length === 1 && tokens.length > 0 && tokens[0] === baseTokens[0]) {
        return st;
      }
      if (tokens.length >= 2 && baseTokens.length >= 2 && tokens[0] === baseTokens[0] && tokens[1] === baseTokens[1]) {
        return st;
      }
    }
    return null;
  }

  function isKakapNurseCppt(c) {
    const role = String(c.jenisPegawai || '').toLowerCase();
    const ruangan = String(c.namaRuangan || '').toLowerCase();
    if (!role || !ruangan.includes('kakap')) return false;
    if (/(dokter|gizi|nutri|apoteker|farmasi|fisio|rawat jalan|\bird\b|\bigd\b)/.test(role)) return false;
    return /(perawat|paramedis|ners|bidan)/.test(role);
  }

  function getTodayWibInfo() {
    const now = new Date();
    const utc = now.getTime() + now.getTimezoneOffset() * 60000;
    const wib = new Date(utc + 7 * 3600000);
    const dd = wib.getDate();
    const mm = wib.getMonth() + 1;
    const yyyy = wib.getFullYear();
    return {
      day: dd,
      label: `${dd} ${MONTHS_ID[mm]} ${yyyy}`,
      iso: `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`,
    };
  }

  function formatShiftCode(code) {
    const c = String(code || '').trim().toUpperCase();
    if (c === 'P') return { label: 'Pagi', badge: 'background:rgba(59,130,246,0.12);color:#1d4ed8;border:1px solid rgba(59,130,246,0.3);', onDuty: true };
    if (c === 'S') return { label: 'Sore', badge: 'background:rgba(245,158,11,0.12);color:#b45309;border:1px solid rgba(245,158,11,0.3);', onDuty: true };
    if (c === 'M') return { label: 'Malam', badge: 'background:rgba(99,102,241,0.12);color:#4338ca;border:1px solid rgba(99,102,241,0.3);', onDuty: true };
    if (c === 'L' || c === 'LF') return { label: c === 'LF' ? 'Libur Fakultatif' : 'Libur', badge: 'background:var(--bg-muted);color:var(--text-muted);border:1px solid var(--border-color);', onDuty: false };
    if (c === 'CB' || c === 'CT') return { label: c, badge: 'background:rgba(168,85,247,0.12);color:#7e22ce;border:1px solid rgba(168,85,247,0.3);', onDuty: false };
    return { label: c || '-', badge: 'background:var(--bg-muted);color:var(--text-muted);border:1px solid var(--border-color);', onDuty: false };
  }

  function parseTglCpptIso(tglStr) {
    const s = String(tglStr || '').trim();
    const isoM = s.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (isoM) return `${isoM[1]}-${isoM[2]}-${isoM[3]}`;
    const idM = s.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
    if (idM) {
      const mName = idM[2].toLowerCase();
      const idx = MONTHS_ID.findIndex(m => m && (m.toLowerCase() === mName || m.toLowerCase().slice(0, 3) === mName.slice(0, 3)));
      if (idx > 0) {
        return `${idM[3]}-${String(idx).padStart(2, '0')}-${String(parseInt(idM[1], 10)).padStart(2, '0')}`;
      }
    }
    return '';
  }

  function getActivePeriodRange(todayIso) {
    if (state.periodMode === 'today') return { start: todayIso, end: todayIso, label: 'Hari Ini' };
    if (state.periodMode === 'dec_2026') return { start: '2026-12-01', end: '2026-12-31', label: 'Desember 2026' };
    if (state.periodMode === 'nov_2026') return { start: '2026-11-03', end: '2026-11-30', label: 'November 2026 (mulai 3 Nov)' };
    if (state.periodMode === 'custom') {
      const s = state.startDate || '2026-11-03';
      const e = state.endDate || todayIso;
      return { start: s <= e ? s : e, end: s <= e ? e : s, label: `${s} s/d ${e}` };
    }
    return { start: '2026-11-03', end: todayIso, label: '3 Nov 2026 – Sekarang' };
  }

  async function loadData(force = false) {
    if (state.loading) return;
    if (state.loaded && !force) {
      render();
      return;
    }
    state.loading = true;
    render();
    try {
      const ts = Date.now();
      const host = (window.location && window.location.hostname) || '';
      const isStaticCloud = host.endsWith('github.io') || host === '';
      const loginLogUrl = isStaticCloud ? `portal_login_log.json?t=${ts}` : `/api/portal/login-log?t=${ts}`;
      const formasiUrl = isStaticCloud ? `kakap_formasi_shift.json?t=${ts}` : `/api/pembagian/formasi?t=${ts}`;
      const [jdRes, cpptRes, ermRes, histRes, loginRes, formasiRes] = await Promise.all([
        fetch(`jadwal_dinas_data.json?t=${ts}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`simrs_cppt_instruksi.json?t=${ts}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`simrs_erm_status.json?t=${ts}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`simrs_erm_history.json?t=${ts}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
        fetch(loginLogUrl, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
        fetch(formasiUrl, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      state.jadwal = jdRes;
      state.cppt = cpptRes;
      state.erm = ermRes;
      state.history = histRes;

      const mergedFormations = Object.assign({}, (formasiRes && formasiRes.formations) ? formasiRes.formations : {});
      try {
        const localF = JSON.parse(localStorage.getItem('kakap_formasi_shift_v1') || '{}');
        if (localF && typeof localF === 'object') {
          Object.keys(localF).forEach(dt => {
            if (localF[dt] && typeof localF[dt] === 'object') mergedFormations[dt] = localF[dt];
          });
        }
      } catch (_) {}
      state.formations = mergedFormations;

      const mergedLog = [];
      const seenLogKeys = new Set();
      const pushLog = (arr) => {
        (arr || []).forEach(item => {
          if (!item || !item.userId || !item.dateIso) return;
          const k = `${item.userId}|${item.dateIso}|${item.shift || ''}`;
          if (seenLogKeys.has(k)) return;
          seenLogKeys.add(k);
          mergedLog.push(item);
        });
      };
      if (loginRes && Array.isArray(loginRes.entries)) pushLog(loginRes.entries);
      try {
        const localLog = JSON.parse(localStorage.getItem('kakap_portal_login_log_v1') || '[]');
        if (Array.isArray(localLog)) pushLog(localLog);
      } catch (_) {}
      state.loginLog = mergedLog;
      state.loaded = true;
    } finally {
      state.loading = false;
      render();
    }
  }

  function computeNurseMetrics() {
    const todayInfo = getTodayWibInfo();
    const period = getActivePeriodRange(todayInfo.iso);
    const rawStaff = ((state.jadwal && Array.isArray(state.jadwal.staff) && state.jadwal.staff.length > 0)
      ? state.jadwal.staff
      : DEFAULT_STAFF).filter(s => !/^(?:karu|kepala ruang|katim|ketua tim)/i.test(String(s.role || '').trim()));

    const staffList = rawStaff.map(s => ({
      id: s.id || normalizeName(s.name).toLowerCase().replace(/\s+/g, '_'),
      name: s.name || '-',
      role: s.role || 'Pelaksana',
      nip: s.nip || '',
      shifts: Array.isArray(s.shifts) ? s.shifts : [],
      _normName: normalizeName(s.name),
    }));

    const hasEduFn = (p) => {
      const e = (p && p.hasFormEdukasi) || {};
      const c = (p && p.ermCounts) || {};
      return Boolean(e.any || e.asesmen || e.kebutuhan || e.perencanaan || (e.materiCount || 0) > 0 || (c['55'] || 0) > 0);
    };

    // Peta edukasi dari pasien aktif + historis
    const ermByMr = {};
    const ermByName = {};
    let wardEduFilled = 0;
    let wardErmTotal = 0;
    const countedPatients = new Set();

    const registerErmPatient = (p, inPeriod) => {
      if (!p) return;
      const hasEdu = hasEduFn(p);
      const pKey = p.noPendHash || p.mrHash || p.nameHash || '';
      if (p.mrHash) ermByMr[String(p.mrHash)] = Boolean(ermByMr[String(p.mrHash)] || hasEdu);
      if (p.nameHash) ermByName[String(p.nameHash)] = Boolean(ermByName[String(p.nameHash)] || hasEdu);
      if (inPeriod && pKey && !countedPatients.has(pKey)) {
        countedPatients.add(pKey);
        wardErmTotal += 1;
        if (hasEdu) wardEduFilled += 1;
      }
    };

    if (state.erm && Array.isArray(state.erm.patients)) {
      const ermInPeriod = todayInfo.iso >= period.start && todayInfo.iso <= period.end;
      state.erm.patients.forEach(p => registerErmPatient(p, ermInPeriod));
    }
    if (state.history && Array.isArray(state.history.patients)) {
      state.history.patients.forEach(p => {
        const dIn = p.tglMasukIso || '';
        const dOut = p.tglKeluarIso || '';
        const overlaps = (!dIn && !dOut) || ((dOut || '9999-12-31') >= period.start && (dIn || '0000-01-01') <= period.end);
        registerErmPatient(p, overlaps);
      });
    }

    const metricsMap = {};
    staffList.forEach(st => {
      const shiftCode = st.shifts[todayInfo.day - 1] || '';
      const shiftMeta = formatShiftCode(shiftCode);
      metricsMap[st.id] = {
        ...st,
        shiftCode,
        shiftMeta,
        cpptToday: 0,
        cpptTotal: 0,
        eduGivenCount: 0,
        eduGivenToday: 0,
        patientSet: new Set(),
        eduPatientsSet: new Set(),
        entries: [],
        eduEntries: [],
      };
    });

    const seenEduKeys = new Set();
    const processEduEntries = (list) => {
      (list || []).forEach(p => {
        const pKey = p.noPendHash || p.mrHash || p.nameHash || p.bed || '';
        const entries = (p.hasFormEdukasi && Array.isArray(p.hasFormEdukasi.entries)) ? p.hasFormEdukasi.entries : [];
        entries.forEach(edu => {
          if (!edu || !edu.isKakap) return;
          const dateIso = edu.dateIso || '';
          if (dateIso && (dateIso < period.start || dateIso > period.end)) return;
          const matched = matchNurseStaff(edu.pemberi, staffList);
          if (!matched) return;
          const dedupEduKey = `${matched.id}|${p.mrHash || pKey}|${edu.tglPembuatan || dateIso}`;
          if (seenEduKeys.has(dedupEduKey)) return;
          seenEduKeys.add(dedupEduKey);

          const m = metricsMap[matched.id];
          if (!m) return;
          m.eduGivenCount += 1;
          if (dateIso === todayInfo.iso) m.eduGivenToday += 1;
          m.eduEntries.push({
            bed: p.bed || '-',
            tglPembuatan: edu.tglPembuatan || dateIso || '-',
            dateIso,
            ruangan: edu.ruangan || 'Ruang Kakap',
            pemberi: edu.pemberi || matched.name,
          });
          if (pKey) {
            m.patientSet.add(pKey);
            m.eduPatientsSet.add(pKey);
          }
          if (dateIso) documentedDatesByNurse[matched.id].add(dateIso);
        });
      });
    };

    const documentedDatesByNurse = {};
    staffList.forEach(st => { documentedDatesByNurse[st.id] = new Set(); });

    const seenCpptKeys = new Set();
    const processCpptPatientList = (list) => {
      (list || []).forEach(p => {
        const pKey = p.noPendHash || p.mrHash || p.nameHash || p.bed || '';
        const pHasEdu = Boolean(hasEduFn(p) || (p.mrHash && ermByMr[String(p.mrHash)]) || (p.nameHash && ermByName[String(p.nameHash)]));
        (p.cppt || []).forEach(c => {
          if (!isKakapNurseCppt(c)) return;
          const matched = matchNurseStaff(c.pemeriksa, staffList);
          if (!matched) return;
          const tgl = String(c.tglCPPT || '');
          const dateIso = c.dateIso || parseTglCpptIso(tgl);
          if (dateIso && (dateIso < period.start || dateIso > period.end)) return;

          const dedupKey = `${matched.id}|${c.idCPPT || `${p.mrHash || ''}|${tgl}`}`;
          if (seenCpptKeys.has(dedupKey)) return;
          seenCpptKeys.add(dedupKey);

          const m = metricsMap[matched.id];
          if (!m) return;
          const isToday = dateIso ? (dateIso === todayInfo.iso) : tgl.toLowerCase().includes(todayInfo.label.toLowerCase());
          m.cpptTotal += 1;
          if (isToday) m.cpptToday += 1;
          if (dateIso) documentedDatesByNurse[matched.id].add(dateIso);
          if (pKey) {
            m.patientSet.add(pKey);
            if (pHasEdu) m.eduPatientsSet.add(pKey);
          }
          m.entries.push({
            bed: p.bed || '-',
            tglCPPT: tgl,
            dateIso,
            isToday,
            pemeriksa: c.pemeriksa || matched.name,
            namaRuangan: c.namaRuangan || 'Ruang Kakap',
            detail: c.detail || {},
          });
        });
      });
    };

    processCpptPatientList(state.cppt && state.cppt.patients);
    processCpptPatientList(state.history && state.history.patients);
    processEduEntries(state.erm && state.erm.patients);
    processEduEntries(state.history && state.history.patients);

    const loginByUser = {};
    (state.loginLog || []).forEach(ev => {
      if (!ev || !ev.userId || !ev.dateIso) return;
      if (ev.dateIso < period.start || ev.dateIso > period.end || ev.dateIso > todayInfo.iso) return;
      if (!loginByUser[ev.userId]) loginByUser[ev.userId] = [];
      loginByUser[ev.userId].push(ev);
    });

    const formasiByUser = {};
    Object.keys(state.formations || {}).forEach(dt => {
      const f = state.formations[dt];
      const dateIso = (f && f.dateIso) || dt;
      if (!dateIso || dateIso < period.start || dateIso > period.end || dateIso > todayInfo.iso) return;
      (f && Array.isArray(f.nurseIds) ? f.nurseIds : []).forEach(uid => {
        if (!formasiByUser[uid]) formasiByUser[uid] = [];
        formasiByUser[uid].push({ dateIso, shift: f.shift || 'P', source: 'Formasi Pagi' });
      });
    });

    const rows = Object.values(metricsMap).map(m => {
      m.entries.sort((a, b) => (b.dateIso || '').localeCompare(a.dateIso || '') || b.tglCPPT.localeCompare(a.tglCPPT));
      m.eduEntries.sort((a, b) => (b.dateIso || '').localeCompare(a.dateIso || '') || b.tglPembuatan.localeCompare(a.tglPembuatan));
      const documentedDates = documentedDatesByNurse[m.id] || new Set(m.entries.map(e => e.dateIso).filter(Boolean));
      const loginShifts = (loginByUser[m.id] || []).slice().sort((a, b) => a.dateIso.localeCompare(b.dateIso));
      const formasiShifts = (formasiByUser[m.id] || []).slice().sort((a, b) => a.dateIso.localeCompare(b.dateIso));
      const missedLoginDates = [];
      const seenMissedKey = new Set();
      let didLoginToday = false;
      let inFormasiToday = false;

      formasiShifts.forEach(ev => {
        if (ev.dateIso === todayInfo.iso) inFormasiToday = true;
        if (!documentedDates.has(ev.dateIso)) {
          const mk = `${ev.dateIso}|${ev.shift}`;
          if (!seenMissedKey.has(mk)) {
            seenMissedKey.add(mk);
            const parts = ev.dateIso.split('-');
            missedLoginDates.push({
              dateIso: ev.dateIso,
              dayLabel: parts.length === 3 ? `${parseInt(parts[2], 10)}/${parseInt(parts[1], 10)}` : ev.dateIso,
              shiftCode: 'Formasi P',
            });
          }
        }
      });

      loginShifts.forEach(ev => {
        if (ev.dateIso === todayInfo.iso) didLoginToday = true;
        if (!documentedDates.has(ev.dateIso)) {
          const mk = `${ev.dateIso}|${ev.shift || 'P'}`;
          if (!seenMissedKey.has(mk)) {
            seenMissedKey.add(mk);
            const parts = ev.dateIso.split('-');
            missedLoginDates.push({
              dateIso: ev.dateIso,
              dayLabel: parts.length === 3 ? `${parseInt(parts[2], 10)}/${parseInt(parts[1], 10)}` : ev.dateIso,
              shiftCode: `Login ${ev.shift || '-'}`,
            });
          }
        }
      });

      const patientCount = m.patientSet.size;
      const eduPatientCount = m.eduPatientsSet.size;
      const score = m.cpptTotal + m.eduGivenCount;
      return {
        ...m,
        patientCount,
        eduPatientCount,
        score,
        didLoginToday: didLoginToday || inFormasiToday,
        loginShiftCount: loginShifts.length + formasiShifts.length,
        missedLoginDates,
      };
    });

    rows.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.cpptTotal !== a.cpptTotal) return b.cpptTotal - a.cpptTotal;
      if (b.eduPatientCount !== a.eduPatientCount) return b.eduPatientCount - a.eduPatientCount;
      if (b.cpptToday !== a.cpptToday) return b.cpptToday - a.cpptToday;
      if (b.patientCount !== a.patientCount) return b.patientCount - a.patientCount;
      return a.name.localeCompare(b.name);
    });

    const maxScore = rows.length > 0 ? Math.max(1, rows[0].score) : 1;
    rows.forEach((r, idx) => {
      r.rank = idx + 1;
      r.pctOfTop = Math.round((r.score / maxScore) * 100);
    });

    return {
      todayInfo,
      period,
      rows,
      wardEduFilled,
      wardErmTotal,
      cpptFetchedAt: (state.cppt && state.cppt.fetchedAtWib) || '-',
      ermFetchedAt: (state.erm && state.erm.fetchedAtWib) || '-',
      histFetchedAt: (state.history && state.history.fetchedAtWib) || '-',
    };
  }

  function render() {
    const root = document.getElementById('kinerjaDokumentasiRoot');
    if (!root) return;

    if (state.loading && !state.loaded) {
      root.innerHTML = `<div class="analytics-card" style="padding:28px;text-align:center;">⏳ Memuat data kinerja dokumentasi e-RM perawat Ruang Kakap...</div>`;
      return;
    }

    const { todayInfo, period, rows, wardEduFilled, wardErmTotal, cpptFetchedAt, ermFetchedAt, histFetchedAt } = computeNurseMetrics();
    const totalNurses = rows.length;
    const onDutyToday = rows.filter(r => r.shiftMeta.onDuty).length;
    const totalCpptToday = rows.reduce((s, r) => s + r.cpptToday, 0);
    const activeDocToday = rows.filter(r => r.cpptToday > 0).length;
    const totalCpptArchive = rows.reduce((s, r) => s + r.cpptTotal, 0);
    const totalEduGiven = rows.reduce((s, r) => s + r.eduGivenCount, 0);
    const activeEduNurses = rows.filter(r => r.eduGivenCount > 0).length;
    const zeroDocNurses = rows.filter(r => r.cpptTotal === 0 && r.eduGivenCount === 0);
    const nonDocRecords = rows.filter(r => (r.cpptTotal === 0 && r.eduGivenCount === 0) || r.missedLoginDates.length > 0);

    const q = state.search.trim().toLowerCase();
    const filtered = rows.filter(r => {
      if (q && !`${r.name} ${r.role} ${r.nip}`.toLowerCase().includes(q)) return false;
      if (state.filter === 'cppt_today') return r.cpptToday > 0;
      if (state.filter === 'dinas_belum') return r.didLoginToday && r.cpptToday === 0;
      if (state.filter === 'dinas_today') return r.didLoginToday || r.shiftMeta.onDuty;
      if (state.filter === 'zero_doc') return r.cpptTotal === 0;
      return true;
    });

    const selectedNurse = state.selectedNurseId ? rows.find(r => r.id === state.selectedNurseId) : null;

    root.innerHTML = `
      <div class="analytics-card" style="margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px;">
              <span class="badge badge-primary">KINERJA DOKUMENTASI e-RM</span>
              <span class="badge badge-outline">${totalNurses} Perawat Pelaksana Ruang Kakap</span>
            </div>
            <h2 style="margin:0 0 4px 0;font-size:1.25rem;font-weight:800;">Pengukuran Kinerja Dokumentasi e-RM (CPPT &amp; Edukasi)</h2>
            <p class="chart-subtitle" style="margin:0;">
              Periode: <strong>${esc(period.label)}</strong> &bull;
              Sync Aktif: <strong>${esc(cpptFetchedAt)}</strong> &bull;
              Sync Historis (sejak 3 Nov): <strong>${esc(histFetchedAt)}</strong>
            </p>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="btnKdRefresh">
            ${state.loading ? '⏳ Memuat...' : '🔄 Muat Ulang Data'}
          </button>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin-top:16px;">
          <div class="analytics-card" style="padding:12px 14px;background:var(--bg-muted);">
            <div style="font-size:0.75rem;color:var(--text-muted);font-weight:600;">Total Perawat Kakap</div>
            <div style="font-size:1.45rem;font-weight:800;margin-top:2px;">${totalNurses} Perawat</div>
            <div style="font-size:0.76rem;color:var(--text-muted);">${onDutyToday} terjadwal dinas hari ini</div>
          </div>
          <div class="analytics-card" style="padding:12px 14px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.25);">
            <div style="font-size:0.75rem;color:#059669;font-weight:700;">CPPT Perawat Hari Ini</div>
            <div style="font-size:1.45rem;font-weight:800;color:#059669;margin-top:2px;">${totalCpptToday} Entri</div>
            <div style="font-size:0.76rem;color:#047857;">Oleh ${activeDocToday} perawat Kakap</div>
          </div>
          <div class="analytics-card" style="padding:12px 14px;background:rgba(59,130,246,0.08);border:1px solid rgba(59,130,246,0.25);">
            <div style="font-size:0.75rem;color:#1d4ed8;font-weight:700;">Total CPPT Terpantau</div>
            <div style="font-size:1.45rem;font-weight:800;color:#1d4ed8;margin-top:2px;">${totalCpptArchive} Entri</div>
            <div style="font-size:0.76rem;color:#1e40af;">Riwayat aktif pasien Kakap</div>
          </div>
          <div class="analytics-card" style="padding:12px 14px;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.25);">
            <div style="font-size:0.75rem;color:#b45309;font-weight:700;">Total Edukasi Diberikan</div>
            <div style="font-size:1.45rem;font-weight:800;color:#b45309;margin-top:2px;">${totalEduGiven} Edukasi</div>
            <div style="font-size:0.76rem;color:#92400e;">Oleh ${activeEduNurses} perawat &bull; Bangsal: ${wardEduFilled}/${wardErmTotal} pasien</div>
          </div>
        </div>
      </div>

      <div class="analytics-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <label for="kdPeriodSelect" style="font-size:0.82rem;font-weight:700;">Periode:</label>
            <select id="kdPeriodSelect" class="lb-select" style="min-width:210px;">
              <option value="since_nov3" ${state.periodMode === 'since_nov3' ? 'selected' : ''}>3 Nov 2026 – Sekarang (Semua)</option>
              <option value="today" ${state.periodMode === 'today' ? 'selected' : ''}>Hari Ini (${esc(todayInfo.label)})</option>
              <option value="dec_2026" ${state.periodMode === 'dec_2026' ? 'selected' : ''}>Desember 2026</option>
              <option value="nov_2026" ${state.periodMode === 'nov_2026' ? 'selected' : ''}>November 2026 (mulai 3 Nov)</option>
              <option value="custom" ${state.periodMode === 'custom' ? 'selected' : ''}>Rentang Tanggal Kustom</option>
            </select>
            ${state.periodMode === 'custom' ? `
              <input type="date" id="kdStartDate" class="lb-input" value="${esc(state.startDate || '2026-11-03')}" min="2026-11-03" style="width:auto;">
              <span>s/d</span>
              <input type="date" id="kdEndDate" class="lb-input" value="${esc(state.endDate || todayInfo.iso)}" min="2026-11-03" style="width:auto;">
            ` : ''}
          </div>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
          <input type="text" id="kdSearchInput" class="lb-input" value="${esc(state.search)}"
            placeholder="Cari nama perawat atau jabatan..." style="max-width:280px;flex:1;" aria-label="Cari nama perawat">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="filter-chip ${state.filter === 'all' ? 'active' : ''}" data-kd-filter="all">Semua (${totalNurses})</button>
            <button type="button" class="filter-chip ${state.filter === 'cppt_today' ? 'active' : ''}" data-kd-filter="cppt_today">Sudah CPPT Hari Ini (${activeDocToday})</button>
            <button type="button" class="filter-chip ${state.filter === 'dinas_today' ? 'active' : ''}" data-kd-filter="dinas_today">Dinas Hari Ini (${onDutyToday})</button>
            <button type="button" class="filter-chip ${state.filter === 'dinas_belum' ? 'active' : ''}" data-kd-filter="dinas_belum">Dinas Belum CPPT</button>
            <button type="button" class="filter-chip ${state.filter === 'zero_doc' ? 'active' : ''}" data-kd-filter="zero_doc">Tanpa Dokumentasi (${zeroDocNurses.length})</button>
          </div>
        </div>

        <div style="overflow-x:auto;">
          <table class="data-table" style="width:100%;border-collapse:collapse;">
            <thead>
              <tr>
                <th style="width:72px;text-align:center;">Ranking</th>
                <th>Nama Perawat Ruang Kakap</th>
                <th style="text-align:center;">Dinas Hari Ini</th>
                <th style="text-align:center;">CPPT Hari Ini</th>
                <th style="text-align:center;">Total CPPT</th>
                <th style="text-align:center;">Edukasi Pasien</th>
                <th style="min-width:140px;">Skor &amp; Grafik Kinerja</th>
                <th style="text-align:center;">Status</th>
                <th style="text-align:center;">Rincian</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.length === 0
                ? `<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--text-muted);">Tidak ada perawat yang cocok dengan filter.</td></tr>`
                : filtered.map((r) => {
                  const rankMedal = r.rank === 1 ? '🥇' : (r.rank === 2 ? '🥈' : (r.rank === 3 ? '🥉' : ''));
                  const rankBadgeStyle = r.rank === 1
                    ? 'background:rgba(234,179,8,0.18);color:#a16207;border:1px solid rgba(234,179,8,0.45);font-weight:800;'
                    : (r.rank === 2
                      ? 'background:rgba(148,163,184,0.22);color:#334155;border:1px solid rgba(148,163,184,0.45);font-weight:800;'
                      : (r.rank === 3
                        ? 'background:rgba(217,119,6,0.16);color:#9a3412;border:1px solid rgba(217,119,6,0.4);font-weight:800;'
                        : 'background:var(--bg-muted);color:var(--text-muted);border:1px solid var(--border-color);font-weight:700;'));
                  const statusBadge = r.cpptToday > 0
                    ? `<span class="badge" style="background:rgba(16,185,129,0.14);color:#059669;border:1px solid rgba(16,185,129,0.35);">✅ Aktif Hari Ini</span>`
                    : (r.didLoginToday
                      ? `<span class="badge" style="background:rgba(245,158,11,0.14);color:#b45309;border:1px solid rgba(245,158,11,0.35);">🕒 Login Belum CPPT</span>`
                      : `<span class="badge badge-outline" style="color:var(--text-muted);">— Belum Login</span>`);
                  const eduText = r.eduGivenCount > 0
                    ? `${r.eduGivenCount} Edukasi`
                    : '0';
                  const totalDocItems = r.cpptTotal + r.eduGivenCount;
                  const isSelected = state.selectedNurseId === r.id;
                  const barColor = r.rank <= 3 ? '#10b981' : (r.score > 0 ? '#3b82f6' : '#cbd5e1');
                  return `
                    <tr style="${isSelected ? 'background:rgba(59,130,246,0.06);' : ''}">
                      <td style="text-align:center;">
                        <span class="badge" style="${rankBadgeStyle}">${rankMedal ? `${rankMedal} ` : ''}#${r.rank}</span>
                      </td>
                      <td>
                        <div style="font-weight:700;color:var(--text-primary);">${esc(r.name)}</div>
                        <div style="font-size:0.75rem;color:var(--text-muted);">${esc(r.role)}${r.nip ? ` • NIP ${esc(r.nip)}` : ''}</div>
                      </td>
                      <td style="text-align:center;">
                        <span class="badge" style="${r.shiftMeta.badge}">${esc(r.shiftMeta.label)}</span>
                      </td>
                      <td style="text-align:center;font-weight:800;color:${r.cpptToday > 0 ? '#059669' : 'var(--text-muted)'};">${r.cpptToday}</td>
                      <td style="text-align:center;font-weight:700;">${r.cpptTotal}</td>
                      <td style="text-align:center;">
                        <span class="badge ${r.eduGivenCount > 0 ? 'badge-primary' : 'badge-outline'}">${esc(eduText)}</span>
                      </td>
                      <td>
                        <div style="display:flex;align-items:center;gap:8px;">
                          <div style="flex:1;height:8px;border-radius:999px;background:var(--bg-muted);overflow:hidden;">
                            <div style="width:${r.score > 0 ? Math.max(4, r.pctOfTop) : 0}%;height:100%;background:${barColor};border-radius:999px;"></div>
                          </div>
                          <span style="font-size:0.78rem;font-weight:800;min-width:34px;text-align:right;">${r.score}</span>
                        </div>
                      </td>
                      <td style="text-align:center;">${statusBadge}</td>
                      <td style="text-align:center;">
                        <button type="button" class="btn btn-secondary btn-sm kd-detail-btn" data-nurse-id="${esc(r.id)}" ${totalDocItems === 0 ? 'disabled' : ''}>
                          ${isSelected ? 'Tutup' : `Lihat (${totalDocItems})`}
                        </button>
                      </td>
                    </tr>
                  `;
                }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="analytics-card" style="margin-top:16px;border-left:4px solid #dc2626;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
          <div>
            <h3 style="margin:0 0 2px 0;font-size:1.05rem;color:#991b1b;">⚠️ Catatan Kinerja Perawat Tanpa Dokumentasi e-RM</h3>
            <span style="font-size:0.78rem;color:var(--text-muted);">
              Berdasarkan akun e-RM yang login per shift (Periode ${esc(period.label)}) &bull; ${zeroDocNurses.length} perawat 0 CPPT &bull; ${nonDocRecords.length} perawat masuk daftar pantauan
            </span>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="btnKdCopyNonDoc">📋 Salin Catatan</button>
        </div>
        ${nonDocRecords.length === 0
          ? `<div style="padding:14px;border-radius:8px;background:rgba(16,185,129,0.08);color:#059669;font-weight:600;">✅ Seluruh perawat yang login shift aktif membuat dokumentasi pada periode ini.</div>`
          : `<div style="overflow-x:auto;">
              <table class="data-table" style="width:100%;border-collapse:collapse;">
                <thead>
                  <tr>
                    <th style="width:42px;text-align:center;">No.</th>
                    <th>Nama Perawat</th>
                    <th style="text-align:center;">Total CPPT Periode</th>
                    <th style="text-align:center;">Shift Login Akun</th>
                    <th style="text-align:center;">Login Tanpa CPPT</th>
                    <th>Tanggal &amp; Shift Login Tanpa Dokumentasi</th>
                  </tr>
                </thead>
                <tbody>
                  ${nonDocRecords.map((r, i) => {
                    const missedPreview = r.missedLoginDates.length > 0
                      ? r.missedLoginDates.map(m => `${m.dayLabel} (${m.shiftCode})`).join(', ')
                      : (r.loginShiftCount === 0 ? 'Belum ada catatan login akun pada periode ini' : '-');
                    return `
                      <tr>
                        <td style="text-align:center;font-weight:700;">${i + 1}</td>
                        <td>
                          <div style="font-weight:700;">${esc(r.name)}</div>
                          <div style="font-size:0.74rem;color:var(--text-muted);">${esc(r.role)}${r.nip ? ` • NIP ${esc(r.nip)}` : ''}</div>
                        </td>
                        <td style="text-align:center;font-weight:800;color:${r.cpptTotal === 0 ? '#dc2626' : 'var(--text-primary)'};">${r.cpptTotal}</td>
                        <td style="text-align:center;">${r.loginShiftCount} shift</td>
                        <td style="text-align:center;">
                          <span class="badge" style="background:rgba(220,38,38,0.12);color:#991b1b;border:1px solid rgba(220,38,38,0.3);">${r.missedLoginDates.length} shift</span>
                        </td>
                        <td style="font-size:0.78rem;color:var(--text-muted);">${esc(missedPreview)}</td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>`}
      </div>

      ${selectedNurse ? `
        <div class="analytics-card" style="margin-top:16px;border-left:4px solid #2563eb;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;">
            <div>
              <h3 style="margin:0;font-size:1.05rem;">📋 Rincian Dokumentasi CPPT &amp; Edukasi — ${esc(selectedNurse.name)}</h3>
              <span style="font-size:0.78rem;color:var(--text-muted);">${selectedNurse.cpptToday} CPPT hari ini &bull; ${selectedNurse.cpptTotal} CPPT terpantau &bull; ${selectedNurse.eduGivenCount} Edukasi Form 55</span>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" id="btnKdCloseDetail">Tutup</button>
          </div>
          ${selectedNurse.eduEntries.length > 0 ? `
            <div style="margin-bottom:14px;">
              <div style="font-size:0.82rem;font-weight:700;color:#b45309;margin-bottom:6px;">📘 Pemberian Informasi &amp; Edukasi Terintegrasi (${selectedNurse.eduEntries.length} entri)</div>
              <div style="display:flex;flex-direction:column;gap:6px;">
                ${selectedNurse.eduEntries.map(ed => `
                  <div style="padding:8px 10px;border-radius:8px;border:1px solid rgba(245,158,11,0.3);background:rgba(245,158,11,0.06);font-size:0.8rem;">
                    <strong>Bed ${esc(ed.bed)}</strong> &bull; ${esc(ed.tglPembuatan)} &bull; <span style="color:var(--text-muted);">${esc(ed.ruangan)}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
          <div style="display:flex;flex-direction:column;gap:10px;">
            ${selectedNurse.entries.map(e => `
              <div style="padding:10px 12px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-muted);">
                <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
                  <strong>Bed ${esc(e.bed)} • ${esc(e.tglCPPT)}</strong>
                  <span class="badge ${e.isToday ? 'badge-primary' : 'badge-outline'}">${e.isToday ? 'Hari Ini' : 'Riwayat'}</span>
                </div>
                <div style="font-size:0.82rem;line-height:1.45;">
                  <div><strong>S:</strong> ${esc((e.detail && e.detail.subjek) || '-')}</div>
                  <div><strong>O:</strong> ${esc((e.detail && e.detail.objek) || '-')}</div>
                  <div><strong>A:</strong> ${esc((e.detail && e.detail.asesmen) || '-')}</div>
                  <div><strong>P:</strong> ${esc((e.detail && e.detail.planning) || '-')}</div>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}
    `;

    const refreshBtn = document.getElementById('btnKdRefresh');
    if (refreshBtn) refreshBtn.onclick = () => loadData(true);

    const periodSelect = document.getElementById('kdPeriodSelect');
    if (periodSelect) {
      periodSelect.onchange = (ev) => {
        state.periodMode = ev.target.value || 'since_nov3';
        render();
      };
    }
    const startInput = document.getElementById('kdStartDate');
    if (startInput) {
      startInput.onchange = (ev) => {
        state.startDate = ev.target.value || '2026-11-03';
        render();
      };
    }
    const endInput = document.getElementById('kdEndDate');
    if (endInput) {
      endInput.onchange = (ev) => {
        state.endDate = ev.target.value || '';
        render();
      };
    }

    const searchInput = document.getElementById('kdSearchInput');
    if (searchInput) {
      searchInput.oninput = (ev) => {
        state.search = ev.target.value || '';
        render();
        const el = document.getElementById('kdSearchInput');
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      };
    }

    root.querySelectorAll('[data-kd-filter]').forEach(btn => {
      btn.onclick = () => {
        state.filter = btn.getAttribute('data-kd-filter') || 'all';
        render();
      };
    });

    root.querySelectorAll('.kd-detail-btn').forEach(btn => {
      btn.onclick = () => {
        const nid = btn.getAttribute('data-nurse-id');
        state.selectedNurseId = (state.selectedNurseId === nid) ? null : nid;
        render();
      };
    });

    const closeBtn = document.getElementById('btnKdCloseDetail');
    if (closeBtn) {
      closeBtn.onclick = () => {
        state.selectedNurseId = null;
        render();
      };
    }

    const copyNonDocBtn = document.getElementById('btnKdCopyNonDoc');
    if (copyNonDocBtn) {
      copyNonDocBtn.onclick = () => {
        const lines = [
          `CATATAN KINERJA PERAWAT TANPA DOKUMENTASI e-RM - RUANG KAKAP`,
          `Periode: ${period.label}`,
          `------------------------------------------------------------`,
        ];
        if (nonDocRecords.length === 0) {
          lines.push('Seluruh perawat pelaksana aktif mendokumentasikan CPPT pada hari dinasnya.');
        } else {
          nonDocRecords.forEach((r, i) => {
            const missedStr = r.missedLoginDates.length > 0
              ? r.missedLoginDates.map(m => `${m.dayLabel} (${m.shiftCode})`).join(', ')
              : (r.loginShiftCount === 0 ? 'belum ada log login' : '-');
            lines.push(`${i + 1}. ${r.name} | Total CPPT: ${r.cpptTotal} | Login Shift: ${r.loginShiftCount} | Login Tanpa CPPT: ${r.missedLoginDates.length} (${missedStr})`);
          });
        }
        navigator.clipboard.writeText(lines.join('\n')).then(() => {
          if (typeof window.showToast === 'function') {
            window.showToast('Catatan kinerja perawat tanpa dokumentasi berhasil disalin!', 'success');
          }
        }).catch(() => {});
      };
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const tabBtn = document.getElementById('btnTabKinerjaDokumentasi');
    if (tabBtn) {
      tabBtn.addEventListener('click', () => loadData(false));
    }
  });

  window.KinerjaDokumentasiModule = {
    refresh: () => loadData(true),
    render,
  };
})(window, document);

