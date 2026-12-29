/**
 * ============================================================================
 * MODUL PENGUKURAN KINERJA DOKUMENTASI e-RM PERAWAT RUANG KAKAP
 * Sumber: jadwal_dinas_data.json + simrs_cppt_instruksi.json + simrs_erm_status.json
 * ============================================================================
 */
(function (window, document) {
  'use strict';

  const DEFAULT_STAFF = [
    { id: 'rusmulyadi', name: 'Ns. RUSMULYADI, S.Kep.,MARS', role: 'KaRu' },
    { id: 'tri_herda', name: 'TRI HERDA PERMANASARI, A.Md.Kep', role: 'KaTim I' },
    { id: 'warisya_mifta', name: 'WARISYA MIFTA AMANDA, S.Kep.,Ns', role: 'KaTim II' },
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
    search: '',
    filter: 'all', // 'all' | 'cppt_today' | 'dinas_belum' | 'dinas_today'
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
      const [jdRes, cpptRes, ermRes] = await Promise.all([
        fetch(`jadwal_dinas_data.json?t=${ts}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`simrs_cppt_instruksi.json?t=${ts}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`simrs_erm_status.json?t=${ts}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      state.jadwal = jdRes;
      state.cppt = cpptRes;
      state.erm = ermRes;
      state.loaded = true;
    } finally {
      state.loading = false;
      render();
    }
  }

  function computeNurseMetrics() {
    const todayInfo = getTodayWibInfo();
    const rawStaff = (state.jadwal && Array.isArray(state.jadwal.staff) && state.jadwal.staff.length > 0)
      ? state.jadwal.staff
      : DEFAULT_STAFF;

    const staffList = rawStaff.map(s => ({
      id: s.id || normalizeName(s.name).toLowerCase().replace(/\s+/g, '_'),
      name: s.name || '-',
      role: s.role || 'Pelaksana',
      nip: s.nip || '',
      shifts: Array.isArray(s.shifts) ? s.shifts : [],
      _normName: normalizeName(s.name),
    }));

    // Peta edukasi per mrHash / nameHash dari simrs_erm_status.json
    const ermByMr = {};
    const ermByName = {};
    let wardEduFilled = 0;
    let wardErmTotal = 0;
    if (state.erm && Array.isArray(state.erm.patients)) {
      wardErmTotal = state.erm.patients.length;
      state.erm.patients.forEach(p => {
        const e = p.hasFormEdukasi || {};
        const c = p.ermCounts || {};
        const hasEdu = Boolean(e.any || e.asesmen || e.kebutuhan || e.perencanaan || (e.materiCount || 0) > 0 || (c['55'] || 0) > 0);
        if (hasEdu) wardEduFilled += 1;
        if (p.mrHash) ermByMr[String(p.mrHash)] = hasEdu;
        if (p.nameHash) ermByName[String(p.nameHash)] = hasEdu;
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
        patientSet: new Set(),
        eduPatientsSet: new Set(),
        entries: [],
      };
    });

    const cpptPatients = (state.cppt && Array.isArray(state.cppt.patients)) ? state.cppt.patients : [];
    cpptPatients.forEach(p => {
      const pKey = p.mrHash || p.nameHash || p.bed || '';
      const pHasEdu = Boolean((p.mrHash && ermByMr[String(p.mrHash)]) || (p.nameHash && ermByName[String(p.nameHash)]));
      (p.cppt || []).forEach(c => {
        if (!isKakapNurseCppt(c)) return;
        const matched = matchNurseStaff(c.pemeriksa, staffList);
        if (!matched) return;
        const m = metricsMap[matched.id];
        if (!m) return;
        const tgl = String(c.tglCPPT || '');
        const isToday = tgl.toLowerCase().includes(todayInfo.label.toLowerCase());
        m.cpptTotal += 1;
        if (isToday) m.cpptToday += 1;
        if (pKey) {
          m.patientSet.add(pKey);
          if (pHasEdu) m.eduPatientsSet.add(pKey);
        }
        m.entries.push({
          bed: p.bed || '-',
          tglCPPT: tgl,
          isToday,
          pemeriksa: c.pemeriksa || matched.name,
          namaRuangan: c.namaRuangan || 'Ruang Kakap',
          detail: c.detail || {},
        });
      });
    });

    const rows = Object.values(metricsMap).map(m => ({
      ...m,
      patientCount: m.patientSet.size,
      eduPatientCount: m.eduPatientsSet.size,
    }));

    rows.sort((a, b) => {
      if (b.cpptToday !== a.cpptToday) return b.cpptToday - a.cpptToday;
      if (b.cpptTotal !== a.cpptTotal) return b.cpptTotal - a.cpptTotal;
      if (a.shiftMeta.onDuty !== b.shiftMeta.onDuty) return a.shiftMeta.onDuty ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return {
      todayInfo,
      rows,
      wardEduFilled,
      wardErmTotal,
      cpptFetchedAt: (state.cppt && state.cppt.fetchedAtWib) || '-',
      ermFetchedAt: (state.erm && state.erm.fetchedAtWib) || '-',
    };
  }

  function render() {
    const root = document.getElementById('kinerjaDokumentasiRoot');
    if (!root) return;

    if (state.loading && !state.loaded) {
      root.innerHTML = `<div class="analytics-card" style="padding:28px;text-align:center;">⏳ Memuat data kinerja dokumentasi e-RM perawat Ruang Kakap...</div>`;
      return;
    }

    const { todayInfo, rows, wardEduFilled, wardErmTotal, cpptFetchedAt, ermFetchedAt } = computeNurseMetrics();
    const totalNurses = rows.length;
    const onDutyToday = rows.filter(r => r.shiftMeta.onDuty).length;
    const totalCpptToday = rows.reduce((s, r) => s + r.cpptToday, 0);
    const activeDocToday = rows.filter(r => r.cpptToday > 0).length;
    const totalCpptArchive = rows.reduce((s, r) => s + r.cpptTotal, 0);

    const q = state.search.trim().toLowerCase();
    const filtered = rows.filter(r => {
      if (q && !`${r.name} ${r.role} ${r.nip}`.toLowerCase().includes(q)) return false;
      if (state.filter === 'cppt_today') return r.cpptToday > 0;
      if (state.filter === 'dinas_belum') return r.shiftMeta.onDuty && r.cpptToday === 0;
      if (state.filter === 'dinas_today') return r.shiftMeta.onDuty;
      return true;
    });

    const selectedNurse = state.selectedNurseId ? rows.find(r => r.id === state.selectedNurseId) : null;

    root.innerHTML = `
      <div class="analytics-card" style="margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px;">
              <span class="badge badge-primary">KINERJA DOKUMENTASI e-RM</span>
              <span class="badge badge-outline">22 Perawat Ruang Kakap</span>
            </div>
            <h2 style="margin:0 0 4px 0;font-size:1.25rem;font-weight:800;">Pengukuran Kinerja Dokumentasi e-RM (CPPT &amp; Edukasi)</h2>
            <p class="chart-subtitle" style="margin:0;">
              Tanggal: <strong>${esc(todayInfo.label)}</strong> &bull;
              Sync CPPT SIMRS: <strong>${esc(cpptFetchedAt)}</strong> &bull;
              Sync Edukasi e-RM: <strong>${esc(ermFetchedAt)}</strong>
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
            <div style="font-size:0.75rem;color:#b45309;font-weight:700;">Edukasi SIMRS Bangsal</div>
            <div style="font-size:1.45rem;font-weight:800;color:#b45309;margin-top:2px;">${wardEduFilled} / ${wardErmTotal}</div>
            <div style="font-size:0.76rem;color:#92400e;">Pemberian Informasi &amp; Edukasi</div>
          </div>
        </div>
      </div>

      <div class="analytics-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
          <input type="text" id="kdSearchInput" class="lb-input" value="${esc(state.search)}"
            placeholder="Cari nama perawat atau jabatan..." style="max-width:280px;flex:1;" aria-label="Cari nama perawat">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="filter-chip ${state.filter === 'all' ? 'active' : ''}" data-kd-filter="all">Semua (${totalNurses})</button>
            <button type="button" class="filter-chip ${state.filter === 'cppt_today' ? 'active' : ''}" data-kd-filter="cppt_today">Sudah CPPT Hari Ini (${activeDocToday})</button>
            <button type="button" class="filter-chip ${state.filter === 'dinas_today' ? 'active' : ''}" data-kd-filter="dinas_today">Dinas Hari Ini (${onDutyToday})</button>
            <button type="button" class="filter-chip ${state.filter === 'dinas_belum' ? 'active' : ''}" data-kd-filter="dinas_belum">Dinas Belum CPPT</button>
          </div>
        </div>

        <div style="overflow-x:auto;">
          <table class="data-table" style="width:100%;border-collapse:collapse;">
            <thead>
              <tr>
                <th style="width:42px;text-align:center;">No.</th>
                <th>Nama Perawat Ruang Kakap</th>
                <th style="text-align:center;">Dinas Hari Ini</th>
                <th style="text-align:center;">CPPT Hari Ini</th>
                <th style="text-align:center;">Total CPPT</th>
                <th style="text-align:center;">Edukasi Pasien Ditangani</th>
                <th style="text-align:center;">Status Kinerja</th>
                <th style="text-align:center;">Rincian</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.length === 0
                ? `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--text-muted);">Tidak ada perawat yang cocok dengan filter.</td></tr>`
                : filtered.map((r, idx) => {
                  const statusBadge = r.cpptToday > 0
                    ? `<span class="badge" style="background:rgba(16,185,129,0.14);color:#059669;border:1px solid rgba(16,185,129,0.35);">✅ Aktif Hari Ini</span>`
                    : (r.shiftMeta.onDuty
                      ? `<span class="badge" style="background:rgba(245,158,11,0.14);color:#b45309;border:1px solid rgba(245,158,11,0.35);">🕒 Belum CPPT Hari Ini</span>`
                      : `<span class="badge badge-outline" style="color:var(--text-muted);">— Tidak Dinas</span>`);
                  const eduText = r.patientCount > 0
                    ? `${r.eduPatientCount} / ${r.patientCount} Pasien`
                    : '-';
                  const isSelected = state.selectedNurseId === r.id;
                  return `
                    <tr style="${isSelected ? 'background:rgba(59,130,246,0.06);' : ''}">
                      <td style="text-align:center;font-weight:700;">${idx + 1}</td>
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
                        <span class="badge ${r.eduPatientCount > 0 ? 'badge-primary' : 'badge-outline'}">${esc(eduText)}</span>
                      </td>
                      <td style="text-align:center;">${statusBadge}</td>
                      <td style="text-align:center;">
                        <button type="button" class="btn btn-secondary btn-sm kd-detail-btn" data-nurse-id="${esc(r.id)}" ${r.cpptTotal === 0 ? 'disabled' : ''}>
                          ${isSelected ? 'Tutup' : `Lihat (${r.cpptTotal})`}
                        </button>
                      </td>
                    </tr>
                  `;
                }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      ${selectedNurse ? `
        <div class="analytics-card" style="margin-top:16px;border-left:4px solid #2563eb;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;">
            <div>
              <h3 style="margin:0;font-size:1.05rem;">📋 Rincian Dokumentasi CPPT — ${esc(selectedNurse.name)}</h3>
              <span style="font-size:0.78rem;color:var(--text-muted);">${selectedNurse.cpptToday} entri hari ini • ${selectedNurse.cpptTotal} entri terpantau</span>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" id="btnKdCloseDetail">Tutup</button>
          </div>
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
