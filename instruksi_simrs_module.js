/**
 * Model Hybrid Pencatatan Klinis & Eksekusi Shift Ruang Kakap:
 *   1. Sumber Legal (CPPT + TBAK + Verifikasi DPJP) dari data nyata SIMRS (simrs_cppt_instruksi.json)
 *      serta pencatatan instruksi lisan/telepon (TBAK 1x24 jam) lokal di nurse station.
 *   2. Eksekusi Cepat Per Shift (Ward Task Matrix): menurunkan instruksi dokter/CPPT menjadi
 *      slot jadwal per shift/jam dengan aksi cepat (Berikan/Selesai, Tunda/Held, Lewati + alasan)
 *      serta penanda perubahan/pembatalan order.
 */
(function () {
  'use strict';

  const STORAGE_KEY_TBAK = 'kakap_hybrid_tbak_cppt_v1';
  const STORAGE_KEY_SLOTS = 'kakap_hybrid_slot_status_v1';
  const STORAGE_KEY_ORDER_ALERTS = 'kakap_hybrid_order_alerts_v1';

  const state = {
    tab: 'matrix', // 'matrix' | 'cppt' | 'sensus'
    simrsData: null,
    simrsLoading: false,
    tbakRecords: [],
    slotStatusMap: {}, // key: taskKey|slotLabel -> { status, reason, at }
    orderAlertMap: {}, // key: taskKey -> 'modified' | 'cancelled'
    loaded: false,
    search: '',
    filterStatus: 'ALL', // 'ALL' | 'pending' | 'done' | 'held'
    filterRole: 'dokter', // 'dokter' | 'all'
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function nowWibStr() {
    try {
      return new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date()) + ' WIB';
    } catch {
      return new Date().toISOString().slice(0, 16).replace('T', ' ');
    }
  }

  function loadStorage() {
    if (state.loaded) return;
    state.loaded = true;
    try {
      state.tbakRecords = JSON.parse(localStorage.getItem(STORAGE_KEY_TBAK) || '[]');
      state.slotStatusMap = JSON.parse(localStorage.getItem(STORAGE_KEY_SLOTS) || '{}');
      state.orderAlertMap = JSON.parse(localStorage.getItem(STORAGE_KEY_ORDER_ALERTS) || '{}');
    } catch {
      state.tbakRecords = [];
      state.slotStatusMap = {};
      state.orderAlertMap = {};
    }
    if (!state.simrsData && !state.simrsLoading) {
      state.simrsLoading = true;
      fetch('simrs_cppt_instruksi.json?t=' + Date.now(), { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && Array.isArray(d.patients)) state.simrsData = d;
        })
        .catch(() => {})
        .finally(() => {
          state.simrsLoading = false;
          render();
        });
    }
  }

  function saveTbak() {
    try { localStorage.setItem(STORAGE_KEY_TBAK, JSON.stringify(state.tbakRecords)); } catch {}
  }
  function saveSlots() {
    try { localStorage.setItem(STORAGE_KEY_SLOTS, JSON.stringify(state.slotStatusMap)); } catch {}
  }
  function saveAlerts() {
    try { localStorage.setItem(STORAGE_KEY_ORDER_ALERTS, JSON.stringify(state.orderAlertMap)); } catch {}
  }

  function isClinicalUnlocked() {
    return !window.KakapPortalAuth || typeof window.KakapPortalAuth.isUnlocked !== 'function' || window.KakapPortalAuth.isUnlocked();
  }

  function getActivePatientsFromSensus() {
    const data = window.__KAKAP_DATA__;
    if (!data || !data.recentDays) return [];
    const dates = Object.keys(data.recentDays).sort();
    if (!dates.length) return [];
    const latest = data.recentDays[dates[dates.length - 1]];
    const pts = (latest && latest.patients) ? latest.patients : [];
    const unlocked = isClinicalUnlocked();
    return pts
      .filter((p) => !p.isDischargedToday && !p.dischargeType && !p.isEmpty)
      .map((p) => ({
        bed: String(p.bed || p.noBed || '-'),
        name: unlocked ? String(p.name || p.nama || 'Pasien') : `Pasien Bed ${p.bed || '-'}`,
        dpjp: String(p.dpjp || '-'),
        mrHash: String(p.mrHash || ''),
        nameHash: String(p.nameHash || ''),
      }));
  }

  function buildSensusLookup() {
    const pts = getActivePatientsFromSensus();
    const byMrHash = new Map();
    const byNameHash = new Map();
    pts.forEach((p) => {
      if (p.mrHash) byMrHash.set(p.mrHash, p);
      if (p.nameHash) byNameHash.set(p.nameHash, p);
    });
    return { pts, byMrHash, byNameHash };
  }

  function resolveSimrsPatient(simrsPt, lookup) {
    // Pencocokan identitas HANYA berdasarkan No. RM (mrHash) dan Nama (nameHash), BUKAN nomor bed.
    let sp = (simrsPt.mrHash && lookup.byMrHash.get(simrsPt.mrHash)) || null;
    let matchedBy = sp ? 'mrHash' : '';
    if (!sp && simrsPt.nameHash) {
      sp = lookup.byNameHash.get(simrsPt.nameHash) || null;
      if (sp) matchedBy = 'nameHash';
    }
    const simrsBed = String(simrsPt.simrsBed || simrsPt.bed || '').trim();
    if (sp) {
      return {
        bed: sp.bed, // Nomor bed resmi HANYA dari data spreadsheet
        patientName: sp.name,
        dpjp: sp.dpjp && sp.dpjp !== '-' ? sp.dpjp : (simrsPt.dpjp || '-'),
        matchedBy,
        simrsBed,
        bedMismatch: Boolean(simrsBed && sp.bed !== simrsBed),
      };
    }
    return {
      bed: 'Belum di Sensus',
      patientName: simrsBed ? `Belum di Sensus (SIMRS Bed ${simrsBed})` : 'Belum di Sensus',
      dpjp: simrsPt.dpjp || '-',
      matchedBy: 'unmatched',
      simrsBed,
      bedMismatch: true,
    };
  }

  function inferScheduleFromLine(lineText, freqOverride = '') {
    const t = String(freqOverride || lineText || '').toLowerCase();
    if (freqOverride === 'Tiap 4 Jam' || /\/\s*4\s*jam|\b6x\s*1\b/.test(t)) {
      return { freq: 'Tiap 4 Jam', slots: ['06:00', '10:00', '14:00', '18:00', '22:00', '02:00'] };
    }
    if (freqOverride === 'Tiap 6 Jam' || /\/\s*6\s*jam|\b4x\s*1\b/.test(t)) {
      return { freq: 'Tiap 6 Jam', slots: ['06:00', '12:00', '18:00', '00:00'] };
    }
    if (freqOverride === 'Tiap 8 Jam' || /\/\s*8\s*jam|\b3\s*x\s*\d/.test(t)) {
      return { freq: '3x / Tiap 8 Jam', slots: ['06:00', '14:00', '22:00'] };
    }
    if (freqOverride === 'Tiap 12 Jam' || /\/\s*12\s*jam|\b2\s*x\s*\d/.test(t)) {
      return { freq: '2x / Tiap 12 Jam', slots: ['08:00', '20:00'] };
    }
    if (freqOverride === '1x Sehari' || /\b1\s*x\s*\d/.test(t)) {
      return { freq: '1x Sehari', slots: ['08:00'] };
    }
    if (freqOverride === 'PRN' || /\bk\/p\b|\bprn\b|bila\s+perlu|jika\s+demam|jika\s+nyeri/.test(t)) {
      return { freq: 'PRN (Bila Perlu)', slots: ['PRN'] };
    }
    if (freqOverride === 'Tiap Shift' || /\btpm\b|\bivfd\b|\binf\.?\b|\bdiet\b|\bbalans\b|\bttv\b|\bo2\b/.test(t)) {
      return { freq: 'Tiap Shift', slots: ['Pagi', 'Sore', 'Malam'] };
    }
    return { freq: 'Instruksi / Tindakan', slots: ['Eksekusi'] };
  }

  function buildHybridTasks() {
    const lookup = buildSensusLookup();
    const tasks = [];

    // 1. Instruksi lokal TBAK (CPPT lisan/telepon atau instruksi tambahan perawat)
    state.tbakRecords.forEach((r) => {
      const lines = String(r.p || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      lines.forEach((line, idx) => {
        const sched = inferScheduleFromLine(line, r.frekuensi || '');
        tasks.push({
          key: `tbak_${r.id}_${idx}`,
          sourceType: r.metode,
          bed: r.bed,
          patientName: r.patientName,
          dpjp: r.profesi,
          pemeriksa: r.profesi,
          tglCPPT: r.createdAt,
          text: line,
          freq: sched.freq,
          slots: sched.slots,
          verifiedDpjp: Boolean(r.verifiedDpjp),
          verifiedText: r.verifiedDpjp ? `Terverifikasi (${r.verifiedAt})` : 'Menunggu Verifikasi DPJP (TBAK)',
          isTbak: r.metode.includes('TBAK'),
          createdMs: r.createdMs || Date.now(),
        });
      });
    });

    // 2. Data nyata dari SIMRS (simrs_cppt_instruksi.json) -> dicocokkan via mrHash/nameHash, bed dari spreadsheet
    const simrsPts = state.simrsData?.patients || [];
    simrsPts.forEach((p) => {
      const resolved = resolveSimrsPatient(p, lookup);
      const docEntries = (p.cppt || []).filter((c) => /dokter/i.test(String(c.jenisPegawai || '')) && c.detail && c.detail.planning);
      const latestDoc = docEntries[0];
      if (!latestDoc) return;

      const lines = String(latestDoc.detail.planning || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 3);

      lines.forEach((line, idx) => {
        const sched = inferScheduleFromLine(line);
        tasks.push({
          key: `simrs_${latestDoc.idCPPT}_${idx}`,
          sourceType: 'CPPT Dokter (SIMRS)',
          bed: resolved.bed,
          patientName: resolved.patientName,
          dpjp: resolved.dpjp,
          pemeriksa: latestDoc.pemeriksa || '-',
          tglCPPT: latestDoc.tglCPPT || '-',
          text: line,
          freq: sched.freq,
          slots: sched.slots,
          verifiedDpjp: Number(latestDoc.statusVerifikasi) === 1,
          verifiedText: latestDoc.detail.verifikasi || (Number(latestDoc.statusVerifikasi) === 1 ? 'SUDAH DI VERIFIKASI' : 'BELUM DI VERIFIKASI'),
          isTbak: false,
          createdMs: 0,
        });
      });
    });

    // 3. Hasil ekstraksi catatan shift dari Sensus Spreadsheet (tugas_pasien.js)
    const sensusExt = getSensusExtractedTasks();
    if (!sensusExt.locked && sensusExt.tasks.length) {
      sensusExt.tasks.forEach((t) => {
        if (t.status === 'Selesai' || t.status === 'Tutup (pasien keluar)') return;
        const sched = inferScheduleFromLine(t.summary);
        tasks.push({
          key: `sensus_${t.id}`,
          sourceType: 'Sensus Spreadsheet',
          bed: String(t.bed || '-'),
          patientName: String(t.patientName || `Pasien Bed ${t.bed || '-'}`),
          dpjp: String(t.type || 'Catatan Shift'),
          pemeriksa: t.nurse && t.nurse !== '-' ? t.nurse : `Shift ${t.sourceShift || ''}`,
          tglCPPT: `${t.sourceDate || '-'} (${t.sourceShift || '-'})`,
          text: String(t.summary || t.quote || ''),
          freq: `${sched.freq} • Sensus`,
          slots: sched.slots,
          verifiedDpjp: false,
          verifiedText: `Sensus (${t.status || 'Aktif'})`,
          isTbak: false,
          createdMs: 0,
        });
      });
    }

    return tasks;
  }

  function getSensusExtractedTasks() {
    try {
      if (window.KakapTasks && typeof window.KakapTasks.getCachedExtraction === 'function') {
        const ext = window.KakapTasks.getCachedExtraction(false);
        if (ext && ext.ok) {
          return {
            locked: Boolean(ext.locked),
            latestDate: ext.latestDate || '',
            tasks: Array.isArray(ext.activeTasks) ? ext.activeTasks : [],
          };
        }
      }
    } catch {}
    return { locked: !isClinicalUnlocked(), latestDate: '', tasks: [] };
  }

  function getSlotState(taskKey, slotLabel) {
    return state.slotStatusMap[`${taskKey}|${slotLabel}`] || { status: 'Pending', reason: '', at: '' };
  }

  function renderPatientOptions() {
    const list = getActivePatientsFromSensus();
    if (!list.length) return '<option value="-|Pasien">Memuat daftar pasien sensus...</option>';
    return list.map((p) => `<option value="${esc(p.bed)}|${esc(p.name)}">Bed ${esc(p.bed)} — ${esc(p.name)} (${esc(p.dpjp)})</option>`).join('');
  }

  function renderMatrixView() {
    if (state.simrsLoading && !state.simrsData) {
      return `<div class="panel-card" style="padding:1.5rem;text-align:center;color:var(--text-secondary);">Memuat data CPPT &amp; Instruksi Dokter SIMRS...</div>`;
    }

    const allTasks = buildHybridTasks();
    const q = state.search.trim().toLowerCase();

    const filtered = allTasks.filter((t) => {
      if (q) {
        const hay = `${t.bed} ${t.patientName} ${t.dpjp} ${t.text} ${t.freq}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (state.filterStatus !== 'ALL') {
        const statuses = t.slots.map((s) => getSlotState(t.key, s).status);
        if (state.filterStatus === 'pending' && !statuses.some((s) => s === 'Pending')) return false;
        if (state.filterStatus === 'done' && !statuses.every((s) => s === 'Diberikan')) return false;
        if (state.filterStatus === 'held' && !statuses.some((s) => s !== 'Pending' && s !== 'Diberikan')) return false;
      }
      return true;
    });

    // Group by Bed
    const grouped = new Map();
    filtered.forEach((t) => {
      const k = `${t.bed}|${t.patientName}`;
      if (!grouped.has(k)) grouped.set(k, { bed: t.bed, patientName: t.patientName, dpjp: t.dpjp, tglCPPT: t.tglCPPT, verifiedDpjp: t.verifiedDpjp, verifiedText: t.verifiedText, items: [] });
      grouped.get(k).items.push(t);
    });
    const bedGroups = Array.from(grouped.values()).sort((a, b) => a.bed.localeCompare(b.bed, 'id', { numeric: true }));

    let totalSlots = 0;
    let doneSlots = 0;
    let pendingSlots = 0;
    allTasks.forEach((t) => {
      t.slots.forEach((s) => {
        totalSlots += 1;
        const st = getSlotState(t.key, s).status;
        if (st === 'Diberikan') doneSlots += 1;
        else if (st === 'Pending') pendingSlots += 1;
      });
    });
    const unverifiedTbak = state.tbakRecords.filter((r) => r.metode.includes('TBAK') && !r.verifiedDpjp).length;

    const kpiHtml = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(195px,1fr));gap:10px;margin-bottom:14px;">
        <div class="kpi-card card-glow-primary" style="padding:12px 14px;">
          <div style="font-size:0.76rem;color:var(--text-secondary);font-weight:600;">Pasien Aktif SIMRS</div>
          <div style="font-size:1.4rem;font-weight:800;">${state.simrsData?.totalPatients || 0} <span style="font-size:0.8rem;font-weight:500;color:var(--text-secondary);">pasien</span></div>
        </div>
        <div class="kpi-card card-glow-accent" style="padding:12px 14px;">
          <div style="font-size:0.76rem;color:var(--text-secondary);font-weight:600;">Instruksi Dokter / CPPT</div>
          <div style="font-size:1.4rem;font-weight:800;">${allTasks.length} <span style="font-size:0.8rem;font-weight:500;color:var(--text-secondary);">butir aktif</span></div>
        </div>
        <div class="kpi-card card-glow-emerald" style="padding:12px 14px;">
          <div style="font-size:0.76rem;color:var(--text-secondary);font-weight:600;">Eksekusi Shift (Slot)</div>
          <div style="font-size:1.4rem;font-weight:800;color:#059669;">${doneSlots} <span style="font-size:0.8rem;font-weight:500;color:var(--text-secondary);">/ ${totalSlots} selesai (${pendingSlots} pending)</span></div>
        </div>
        <div class="kpi-card card-glow-orange" style="padding:12px 14px;">
          <div style="font-size:0.76rem;color:var(--text-secondary);font-weight:600;">TBAK Menunggu Verifikasi DPJP</div>
          <div style="font-size:1.4rem;font-weight:800;color:${unverifiedTbak > 0 ? '#d97706' : 'var(--text-primary)'};">${unverifiedTbak} <span style="font-size:0.8rem;font-weight:500;color:var(--text-secondary);">instruksi lisan</span></div>
        </div>
      </div>`;

    const filterHtml = `
      <div class="panel-card" style="padding:10px 14px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex:1;">
          <input type="text" id="hybridSearchInput" value="${esc(state.search)}" placeholder="Cari bed, nama pasien, DPJP, obat, atau tindakan..." style="min-width:240px;flex:1;max-width:360px;padding:6px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
          <select id="hybridStatusSelect" style="padding:6px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
            <option value="ALL" ${state.filterStatus === 'ALL' ? 'selected' : ''}>Semua Status</option>
            <option value="pending" ${state.filterStatus === 'pending' ? 'selected' : ''}>Masih Ada Pending</option>
            <option value="done" ${state.filterStatus === 'done' ? 'selected' : ''}>Semua Slot Selesai</option>
            <option value="held" ${state.filterStatus === 'held' ? 'selected' : ''}>Ada Ditunda / Dilewati</option>
          </select>
        </div>
        <span style="font-size:0.78rem;color:var(--text-secondary);">Klik tombol pada setiap slot jam/shift untuk mencatat pelaksanaan.</span>
      </div>`;

    const cardsHtml = bedGroups.length
      ? bedGroups.map((g) => `
          <div class="panel-card" style="padding:14px 16px;margin-bottom:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding-bottom:8px;margin-bottom:10px;border-bottom:1px solid var(--border-color);">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="font-weight:800;font-size:1rem;">Bed ${esc(g.bed)} — ${esc(g.patientName)}</span>
                <span class="badge badge-outline">${esc(g.dpjp)}</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;font-size:0.76rem;color:var(--text-secondary);">
                <span>CPPT: ${esc(g.tglCPPT)}</span>
                <span class="badge badge-outline" style="color:${g.verifiedDpjp ? '#059669' : '#d97706'};">${esc(g.verifiedText)}</span>
              </div>
            </div>
            ${g.items.map((t) => {
              const alertSt = state.orderAlertMap[t.key] || '';
              return `
                <div style="padding:10px 12px;margin-bottom:8px;border-radius:8px;background:var(--bg-surface);border-left:4px solid ${alertSt === 'cancelled' ? '#dc2626' : (alertSt === 'modified' ? '#d97706' : '#0284c7')};">
                  <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
                    <div>
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <strong style="font-size:0.9rem;${alertSt === 'cancelled' ? 'text-decoration:line-through;opacity:0.7;' : ''}">${esc(t.text)}</strong>
                        <span class="badge badge-primary" style="font-size:0.72rem;">${esc(t.freq)}</span>
                        ${t.isTbak ? `<span class="badge badge-outline" style="color:#d97706;font-size:0.71rem;">TBAK</span>` : ''}
                        ${alertSt === 'modified' ? `<span style="padding:2px 6px;border-radius:4px;background:#fef3c7;color:#92400e;font-size:0.72rem;font-weight:700;">⚠ ORDER DIUBAH</span>` : ''}
                        ${alertSt === 'cancelled' ? `<span style="padding:2px 6px;border-radius:4px;background:#fee2e2;color:#991b1b;font-size:0.72rem;font-weight:700;">⛔ DIBATALKAN</span>` : ''}
                      </div>
                    </div>
                    <div style="display:flex;gap:4px;">
                      <button type="button" class="btn btn-sm btn-secondary" style="padding:2px 7px;font-size:0.71rem;" data-alert-toggle="${esc(t.key)}|modified">Ubah Order</button>
                      <button type="button" class="btn btn-sm btn-secondary" style="padding:2px 7px;font-size:0.71rem;" data-alert-toggle="${esc(t.key)}|cancelled">Stop/Batal</button>
                    </div>
                  </div>
                  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px;">
                    ${t.slots.map((s) => {
                      const st = getSlotState(t.key, s);
                      let bg = 'var(--bg-card)';
                      let bd = 'var(--border-color)';
                      if (st.status === 'Diberikan') { bg = 'rgba(16,185,129,0.12)'; bd = '#10b981'; }
                      else if (st.status.includes('Ditunda')) { bg = 'rgba(245,158,11,0.14)'; bd = '#f59e0b'; }
                      else if (st.status.includes('Tidak')) { bg = 'rgba(239,68,68,0.12)'; bd = '#ef4444'; }
                      return `
                        <div style="padding:8px 10px;border-radius:8px;border:1px solid ${bd};background:${bg};">
                          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
                            <strong style="font-size:0.82rem;">⏰ ${esc(s)}</strong>
                            <span style="font-size:0.73rem;font-weight:700;">${esc(st.status)}</span>
                          </div>
                          ${st.at ? `<div style="font-size:0.69rem;color:var(--text-secondary);margin-bottom:4px;">${esc(st.at)}</div>` : ''}
                          ${st.reason ? `<div style="font-size:0.72rem;color:var(--text-secondary);margin-bottom:5px;">Alasan: ${esc(st.reason)}</div>` : ''}
                          <div style="display:flex;gap:4px;flex-wrap:wrap;">
                            <button type="button" class="btn btn-sm btn-primary" style="padding:2px 7px;font-size:0.71rem;" data-slot-act="${esc(t.key)}|${esc(s)}|Diberikan">✓ Selesai</button>
                            <button type="button" class="btn btn-sm btn-secondary" style="padding:2px 7px;font-size:0.71rem;" data-slot-act="${esc(t.key)}|${esc(s)}|Ditunda (Held)">⏸ Tunda</button>
                            <button type="button" class="btn btn-sm btn-secondary" style="padding:2px 7px;font-size:0.71rem;" data-slot-act="${esc(t.key)}|${esc(s)}|Tidak Diberikan">✕ Lewati</button>
                          </div>
                        </div>`;
                    }).join('')}
                  </div>
                </div>`;
            }).join('')}
          </div>`).join('')
      : `<div class="panel-card" style="padding:1.5rem;text-align:center;color:var(--text-secondary);">Tidak ada instruksi yang cocok dengan filter.</div>`;

    return kpiHtml + filterHtml + cardsHtml;
  }

  function renderCpptView() {
    const lookup = buildSensusLookup();
    const q = state.search.trim().toLowerCase();

    const simrsRows = [];
    (state.simrsData?.patients || []).forEach((p) => {
      const resolved = resolveSimrsPatient(p, lookup);
      (p.cppt || []).forEach((c) => {
        const isDoc = /dokter/i.test(String(c.jenisPegawai || ''));
        if (state.filterRole === 'dokter' && !isDoc) return;
        const det = c.detail || {};
        const hay = `${resolved.bed} ${resolved.patientName} ${c.pemeriksa} ${det.planning || ''} ${det.asesmen || ''} ${c.subjekRingkas || ''}`.toLowerCase();
        if (q && !hay.includes(q)) return;
        simrsRows.push({
          bed: resolved.bed,
          patientName: resolved.patientName,
          tglCPPT: c.tglCPPT,
          pemeriksa: c.pemeriksa,
          jenisPegawai: c.jenisPegawai,
          isDoc,
          subjek: det.subjek || c.subjekRingkas || '',
          asesmen: det.asesmen || '',
          planning: det.planning || '',
          verified: Number(c.statusVerifikasi) === 1,
          verifText: det.verifikasi || (Number(c.statusVerifikasi) === 1 ? 'SUDAH DI VERIFIKASI' : 'BELUM DI VERIFIKASI'),
        });
      });
    });

    return `
      <div class="panel-card" style="padding:14px 16px;margin-bottom:14px;border-left:4px solid #0284c7;">
        <h4 style="margin:0 0 8px;font-size:0.96rem;">+ Catat Instruksi Lisan / Telepon (TBAK) atau CPPT Tambahan</h4>
        <p style="margin:0 0 10px;font-size:0.8rem;color:var(--text-secondary);">Instruksi yang dicatat di sini otomatis diturunkan ke <strong>Ward Task Matrix</strong> untuk eksekusi shift perawat.</p>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px;margin-bottom:8px;">
          <select id="tbakPatient" style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
            ${renderPatientOptions()}
          </select>
          <select id="tbakProfesi" style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
            <option value="DPJP (TBAK Telepon)">DPJP (TBAK Telepon)</option>
            <option value="DPJP (Visite)">DPJP (Visite)</option>
            <option value="PPJA">PPJA</option>
          </select>
          <select id="tbakFreq" style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
            <option value="">Deteksi Jadwal Otomatis</option>
            <option value="Tiap 8 Jam">Tiap 8 Jam (06, 14, 22)</option>
            <option value="Tiap 12 Jam">Tiap 12 Jam (08, 20)</option>
            <option value="Tiap Shift">Tiap Shift (Pagi, Sore, Malam)</option>
            <option value="1x Sehari">1x Sehari (08:00)</option>
            <option value="PRN">PRN (Bila Perlu)</option>
          </select>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <input type="text" id="tbakPlan" placeholder="Isi instruksi dokter / TBAK (misal: Inj. Ondansetron 3x4 mg iv, cek DPL ulang besok pagi)..." style="flex:1;min-width:260px;padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
          <button type="button" class="btn btn-sm btn-primary" id="btnAddTbak">Simpan &amp; Turunkan ke Matrix</button>
        </div>
      </div>

      ${state.tbakRecords.length ? `
        <div class="panel-card" style="padding:12px 16px;margin-bottom:14px;">
          <h4 style="margin:0 0 8px;font-size:0.94rem;">Instruksi TBAK / Lokal Tercatat (${state.tbakRecords.length})</h4>
          <table class="data-table" style="width:100%;font-size:0.82rem;">
            <thead><tr><th>Bed &amp; Waktu</th><th>Pemberi Instruksi</th><th>Instruksi</th><th>Verifikasi DPJP (≤24 jam)</th><th>Aksi</th></tr></thead>
            <tbody>
              ${state.tbakRecords.map((r) => {
                const hoursLeft = Math.max(0, Math.round(24 - (Date.now() - (r.createdMs || Date.now())) / 3600000));
                return `
                  <tr>
                    <td><strong>Bed ${esc(r.bed)}</strong><br><span style="font-size:0.75rem;">${esc(r.patientName)}</span><br><span style="font-size:0.72rem;color:var(--text-secondary);">${esc(r.createdAt)}</span></td>
                    <td><span class="badge badge-primary">${esc(r.profesi)}</span></td>
                    <td><strong>${esc(r.p)}</strong></td>
                    <td>
                      <button type="button" class="btn btn-sm ${r.verifiedDpjp ? 'btn-primary' : 'btn-secondary'}" data-tbak-verif="${esc(r.id)}">
                        ${r.verifiedDpjp ? `✔ Terverifikasi (${esc(r.verifiedAt)})` : `✍ Verifikasi DPJP (sisa ~${hoursLeft}j)`}
                      </button>
                    </td>
                    <td><button type="button" class="btn btn-sm btn-secondary" data-tbak-del="${esc(r.id)}">✕</button></td>
                  </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>` : ''}

      <div class="panel-card" style="padding:14px 16px;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <div>
            <h4 style="margin:0 0 2px;font-size:0.95rem;">Sumber Legal CPPT SIMRS Rawat Inap (192.168.234.100)</h4>
            <div style="font-size:0.78rem;color:var(--text-secondary);">${state.simrsData?.totalPatients || 0} pasien aktif • ${simrsRows.length} entri CPPT ditampilkan (identitas pasien disamarkan sesuai UU PDP)</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <input type="text" id="hybridSearchInput" value="${esc(state.search)}" placeholder="Cari bed, DPJP, atau instruksi..." style="padding:5px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.82rem;">
            <button type="button" class="btn btn-sm ${state.filterRole === 'dokter' ? 'btn-primary' : 'btn-secondary'}" data-cppt-role="dokter">Instruksi Dokter / DPJP</button>
            <button type="button" class="btn btn-sm ${state.filterRole === 'all' ? 'btn-primary' : 'btn-secondary'}" data-cppt-role="all">Semua PPA</button>
          </div>
        </div>
        <div style="overflow-x:auto;max-height:420px;overflow-y:auto;">
          <table class="data-table" style="width:100%;font-size:0.82rem;">
            <thead>
              <tr>
                <th>Bed &amp; Waktu</th>
                <th>PPA / Pemeriksa</th>
                <th>Catatan CPPT &amp; Instruksi (Planning)</th>
                <th>Verifikasi SIMRS</th>
              </tr>
            </thead>
            <tbody>
              ${simrsRows.length ? simrsRows.map((r) => `
                <tr>
                  <td style="white-space:nowrap;"><strong>Bed ${esc(r.bed)}</strong><br><span style="font-size:0.76rem;">${esc(r.patientName)}</span><br><span style="font-size:0.72rem;color:var(--text-secondary);">${esc(r.tglCPPT)}</span></td>
                  <td><span class="badge ${r.isDoc ? 'badge-primary' : 'badge-outline'}">${esc(r.jenisPegawai)}</span><br><span style="font-size:0.78rem;font-weight:600;">${esc(r.pemeriksa)}</span></td>
                  <td style="min-width:280px;">
                    ${r.subjek ? `<div style="font-size:0.78rem;"><strong>S:</strong> ${esc(r.subjek.slice(0, 180))}</div>` : ''}
                    ${r.asesmen ? `<div style="font-size:0.78rem;"><strong>A:</strong> ${esc(r.asesmen.slice(0, 160))}</div>` : ''}
                    ${r.planning ? `<div style="margin-top:4px;padding:6px 8px;border-radius:6px;background:var(--bg-muted);border-left:3px solid #0284c7;"><strong>P / Instruksi:</strong> ${esc(r.planning)}</div>` : '<span style="font-size:0.76rem;color:var(--text-secondary);">(Rincian planning tidak terlampir)</span>'}
                  </td>
                  <td><span class="badge badge-outline" style="color:${r.verified ? '#059669' : '#d97706'};">${esc(r.verifText)}</span></td>
                </tr>`).join('') : `<tr><td colspan="4" style="text-align:center;padding:1.2rem;color:var(--text-secondary);">Tidak ada data CPPT SIMRS yang cocok.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
      ${renderSensusSourceSection(q)}`;
  }

  function renderSensusSourceSection(q) {
    const ext = getSensusExtractedTasks();
    if (ext.locked) {
      return `
        <div class="panel-card" style="padding:14px 16px;border-left:4px solid #d97706;">
          <h4 style="margin:0 0 4px;font-size:0.95rem;">Sumber Catatan Sensus Spreadsheet</h4>
          <p style="margin:0;font-size:0.82rem;color:var(--text-secondary);">
            Buka <strong>PIN Mode Klinis</strong> pada Portal Perawat untuk menggabungkan tugas otomatis dari catatan shift spreadsheet ke dalam sumber &amp; Ward Task Matrix.
          </p>
        </div>`;
    }
    const rows = ext.tasks.filter((t) => {
      if (!q) return true;
      return `${t.bed} ${t.patientName} ${t.summary} ${t.quote} ${t.type}`.toLowerCase().includes(q);
    });
    return `
      <div class="panel-card" style="padding:14px 16px;">
        <div style="margin-bottom:10px;">
          <h4 style="margin:0 0 2px;font-size:0.95rem;">Sumber Catatan Shift Sensus Spreadsheet (${rows.length} tugas aktif)</h4>
          <div style="font-size:0.78rem;color:var(--text-secondary);">Otomatis diekstrak dari Google Sheets Laporan Kakap (tab terakhir: ${esc(ext.latestDate || '—')}) dan digabungkan ke Ward Task Matrix.</div>
        </div>
        <div style="overflow-x:auto;max-height:380px;overflow-y:auto;">
          <table class="data-table" style="width:100%;font-size:0.82rem;">
            <thead>
              <tr>
                <th>Bed &amp; Pasien</th>
                <th>Jenis</th>
                <th>Ringkasan &amp; Kutipan Catatan Shift</th>
                <th>Tenggat</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${rows.length ? rows.map((t) => `
                <tr>
                  <td style="white-space:nowrap;"><strong>Bed ${esc(t.bed)}</strong><br><span style="font-size:0.76rem;">${esc(t.patientName)}</span></td>
                  <td><span class="badge badge-outline">${esc(t.type)}</span></td>
                  <td>
                    <strong>${esc(t.summary)}</strong>
                    <div style="font-size:0.74rem;color:var(--text-secondary);margin-top:2px;">"${esc(String(t.quote || '').slice(0, 140))}" (${esc(t.sourceDate)} • ${esc(t.sourceShift)})</div>
                  </td>
                  <td style="white-space:nowrap;">${esc(t.dueLabel || '-')}</td>
                  <td><span class="badge badge-outline">${esc(t.status)}</span></td>
                </tr>`).join('') : `<tr><td colspan="5" style="text-align:center;padding:1rem;color:var(--text-secondary);">Tidak ada tugas sensus aktif yang cocok.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function render() {
    loadStorage();
    const hub = document.getElementById('simrsPatternHubRoot');
    const prRoot = document.getElementById('prTasksTabRoot');
    if (!hub) return;

    if (prRoot) {
      prRoot.style.display = 'none';
    }

    const navHtml = `
      <div class="panel-card" style="padding:10px 14px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;">
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          <button type="button" class="btn btn-sm ${state.tab === 'matrix' ? 'btn-primary' : 'btn-secondary'}" data-hybrid-tab="matrix">⚡ Eksekusi Shift (Ward Task Matrix)</button>
          <button type="button" class="btn btn-sm ${state.tab === 'cppt' ? 'btn-primary' : 'btn-secondary'}" data-hybrid-tab="cppt">📝 Sumber CPPT, TBAK &amp; Sensus</button>
        </div>
        <span style="font-size:0.76rem;color:var(--text-secondary);">Sumber: SIMRS 192.168.234.100 &amp; Sensus Spreadsheet • Eksekusi lokal PC nurse station</span>
      </div>`;

    let bodyHtml = '';
    if (state.tab === 'matrix') bodyHtml = renderMatrixView();
    else if (state.tab === 'cppt') bodyHtml = renderCpptView();

    hub.innerHTML = navHtml + bodyHtml;

    hub.querySelectorAll('[data-hybrid-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tab = btn.getAttribute('data-hybrid-tab') || 'matrix';
        render();
      });
    });

    const searchEl = document.getElementById('hybridSearchInput');
    if (searchEl) {
      searchEl.addEventListener('input', (e) => {
        state.search = e.target.value;
        render();
        const el = document.getElementById('hybridSearchInput');
        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      });
    }

    const stSel = document.getElementById('hybridStatusSelect');
    if (stSel) stSel.addEventListener('change', (e) => { state.filterStatus = e.target.value; render(); });

    hub.querySelectorAll('[data-slot-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [taskKey, slotLabel, newStatus] = btn.getAttribute('data-slot-act').split('|');
        const mapKey = `${taskKey}|${slotLabel}`;
        const prev = state.slotStatusMap[mapKey] || {};
        let reason = '';
        if (newStatus === 'Ditunda (Held)' || newStatus === 'Tidak Diberikan') {
          reason = window.prompt(`Alasan "${newStatus}" untuk slot ${slotLabel}:`, prev.reason || '') || '';
          if (!reason.trim()) return;
        }
        state.slotStatusMap[mapKey] = { status: newStatus, reason: reason.trim(), at: nowWibStr() };
        saveSlots();
        render();
      });
    });

    hub.querySelectorAll('[data-alert-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [taskKey, st] = btn.getAttribute('data-alert-toggle').split('|');
        if (state.orderAlertMap[taskKey] === st) delete state.orderAlertMap[taskKey];
        else state.orderAlertMap[taskKey] = st;
        saveAlerts();
        render();
      });
    });

    hub.querySelectorAll('[data-cppt-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filterRole = btn.getAttribute('data-cppt-role') || 'dokter';
        render();
      });
    });

    const addTbak = document.getElementById('btnAddTbak');
    if (addTbak) {
      addTbak.addEventListener('click', () => {
        const pVal = (document.getElementById('tbakPatient')?.value || '-|Pasien').split('|');
        const pText = (document.getElementById('tbakPlan')?.value || '').trim();
        if (!pText) { alert('Isi instruksi dokter / TBAK terlebih dahulu.'); return; }
        const prof = document.getElementById('tbakProfesi')?.value || 'DPJP (TBAK Telepon)';
        state.tbakRecords.unshift({
          id: 'tbak_' + Date.now(),
          createdAt: nowWibStr(),
          createdMs: Date.now(),
          bed: pVal[0],
          patientName: pVal[1] || 'Pasien',
          profesi: prof,
          metode: prof.includes('TBAK') ? 'TBAK' : 'CPPT',
          frekuensi: document.getElementById('tbakFreq')?.value || '',
          p: pText,
          verifiedDpjp: false,
          verifiedAt: '',
        });
        saveTbak();
        render();
      });
    }

    hub.querySelectorAll('[data-tbak-verif]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-tbak-verif');
        const rec = state.tbakRecords.find((r) => r.id === id);
        if (rec) {
          rec.verifiedDpjp = !rec.verifiedDpjp;
          rec.verifiedAt = rec.verifiedDpjp ? nowWibStr() : '';
          saveTbak();
          render();
        }
      });
    });

    hub.querySelectorAll('[data-tbak-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-tbak-del');
        state.tbakRecords = state.tbakRecords.filter((r) => r.id !== id);
        saveTbak();
        render();
      });
    });
  }

  function refreshSimrsData() {
    if (state.simrsLoading) return;
    state.simrsLoading = true;
    fetch('simrs_cppt_instruksi.json?t=' + Date.now(), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.patients)) state.simrsData = d;
      })
      .catch(() => {})
      .finally(() => {
        state.simrsLoading = false;
        render();
      });
  }

  window.KakapSimrsPatterns = {
    init: render,
    refresh: refreshSimrsData,
    render,
  };
})();
