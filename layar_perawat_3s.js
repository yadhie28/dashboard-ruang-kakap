/**
 * Layar Perawat Terintegrasi (ERD Relasional + 3S + EWS + CPPT + Handover SBAR)
 * Terhubung ke SQLite backend (kakap_clinical.db) via server.py
 */
(function (window) {
  'use strict';

  const lpState = {
    master: null,
    patients: [],
    selectedNoRawat: '',
    activeSubTab: 'closedloop',
    activeStep: 1,
    activeSikiGroup: 'Observasi',
    selectedGejalaIds: new Set(),
    recommendations: [],
    selectedSdkiId: null,
    selectedEtiologi: '',
    selectedSlkiId: null,
    slkiScores: {},
    selectedTindakanIds: new Set(),
    latestAsesmen: null,
    askepList: [],
    cpptList: [],
    wardHandover: { handovers: [], latest_asesmen: {} },
    sbarDrawerOpen: false,
    sbarDraft: null,
    sbarActiveHandoverId: null,
    localSimrsCpptByNr: {},
    localAsesmenByNr: {}
  };

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function currentNurseName() {
    const u = window.KakapPortalAuth && typeof window.KakapPortalAuth.getCurrentUser === 'function'
      ? window.KakapPortalAuth.getCurrentUser()
      : null;
    return u ? u.name : 'Perawat Jaga';
  }

  function getRelasionalBedList() {
    if (!window.KakapRelasional || typeof window.KakapRelasional.getLatestBedPatients !== 'function') return [];
    try {
      const raw = window.KakapRelasional.getLatestBedPatients();
      if (Array.isArray(raw)) return raw;
      if (raw && typeof raw === 'object') return Object.values(raw);
    } catch (_) {}
    return [];
  }

  function collectActivePatients() {
    const out = [];
    // Prioritas 1: Posisi bed & pasien dari Pencatatan Relasional / Spreadsheet
    const relBeds = getRelasionalBedList();
    for (const b of relBeds) {
      if (!b || b.isEmpty || b.isBroken) continue;
      const bedNo = String(b.bedNumber || b.bed || '').trim();
      const nr = String(b.mrNo || bedNo || '').trim();
      if (!nr) continue;
      out.push({
        no_rawat: nr,
        nama: b.name || `Pasien Bed ${bedNo}`,
        bed: bedNo || '-',
        usia_jk: `${b.gender || '-'} • LOS ${b.los || 0}h`,
        dpjp: b.doctorPrimary || b.doctor || '-',
        source: 'Spreadsheet / Relasional'
      });
    }

    // Prioritas 2 (Fallback): Data sensus harian dashboard_data.json
    if (out.length === 0) {
      const data = window.state && window.state.data;
      const curDate = window.state && window.state.currentDate;
      const dayObj = (data && data.recentDays && curDate && data.recentDays[curDate]) || (data && data.today) || null;
      const beds = dayObj && Array.isArray(dayObj.beds) ? dayObj.beds : [];

      for (const b of beds) {
        if (!b || b.isEmpty) continue;
        const nr = String(b.mrNumber || b.bedNumber || b.mrHash || '').trim();
        if (!nr) continue;
        out.push({
          no_rawat: nr,
          nama: b.patientName || `Pasien Bed ${b.bedNumber}`,
          bed: b.bedNumber || '-',
          usia_jk: `${b.age || '-'} / ${b.gender || '-'}`,
          dpjp: b.dpjp || '-',
          source: 'Arsip Sensus'
        });
      }
    }

    if (out.length === 0) {
      out.push(
        { no_rawat: 'RM-2026-001', nama: 'Pasien Kakap Bed 1.1', bed: '1.1', usia_jk: '54 th / L', dpjp: 'dr. Sp.PD' },
        { no_rawat: 'RM-2026-002', nama: 'Pasien Kakap Bed 2.2', bed: '2.2', usia_jk: '46 th / P', dpjp: 'dr. Sp.S' }
      );
    }
    lpState.patients = out;
    if (!lpState.selectedNoRawat || !out.some((p) => p.no_rawat === lpState.selectedNoRawat)) {
      lpState.selectedNoRawat = out[0].no_rawat;
    }
    return out;
  }

  function getSelectedPatient() {
    collectActivePatients();
    return lpState.patients.find((p) => p.no_rawat === lpState.selectedNoRawat) || lpState.patients[0];
  }

  function computeLocalEws(tdSis, nadi, rr, suhu, spo2) {
    let total = 0;
    const pts = { td: 0, nadi: 0, rr: 0, suhu: 0, spo2: 0 };
    if (rr !== null && !Number.isNaN(rr)) {
      pts.rr = (rr <= 8 || rr >= 25) ? 3 : (rr >= 21 ? 2 : (rr <= 11 ? 1 : 0));
      total += pts.rr;
    }
    if (spo2 !== null && !Number.isNaN(spo2)) {
      pts.spo2 = spo2 <= 91 ? 3 : (spo2 <= 93 ? 2 : (spo2 <= 95 ? 1 : 0));
      total += pts.spo2;
    }
    if (tdSis !== null && !Number.isNaN(tdSis)) {
      pts.td = (tdSis <= 90 || tdSis >= 220) ? 3 : (tdSis <= 100 ? 2 : (tdSis <= 110 ? 1 : 0));
      total += pts.td;
    }
    if (nadi !== null && !Number.isNaN(nadi)) {
      pts.nadi = (nadi <= 40 || nadi >= 131) ? 3 : (nadi >= 111 ? 2 : (nadi <= 50 || nadi >= 91 ? 1 : 0));
      total += pts.nadi;
    }
    if (suhu !== null && !Number.isNaN(suhu)) {
      pts.suhu = suhu <= 35.0 ? 3 : (suhu >= 39.1 ? 2 : (suhu <= 36.0 || suhu >= 38.1 ? 1 : 0));
      total += pts.suhu;
    }
    const maxSingle = Math.max(pts.td, pts.nadi, pts.rr, pts.suhu, pts.spo2);
    const risk = total >= 7 ? 'Tinggi' : (total >= 5 || maxSingle >= 3 ? 'Sedang' : 'Rendah');
    return { total, risk, pts };
  }

  function badgeColorForEws(risk) {
    if (risk === 'Tinggi') return 'lp-badge-red';
    if (risk === 'Sedang') return 'lp-badge-amber';
    return 'lp-badge-green';
  }

  function vitalsDotClass(pt) {
    if (pt >= 3) return 'lp-dot-red';
    if (pt >= 1) return 'lp-dot-amber';
    return 'lp-dot-green';
  }

  async function syncSimrsClientFallback(relasionalBeds) {
    const res = await fetch('simrs_cppt_instruksi.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status} saat membaca simrs_cppt_instruksi.json`);
    const simrsData = await res.json();
    const bedList = Array.isArray(relasionalBeds)
      ? relasionalBeds
      : (relasionalBeds && typeof relasionalBeds === 'object' ? Object.values(relasionalBeds) : []);
    const byBed = {};
    for (const rb of bedList) {
      const bedNo = rb ? String(rb.bedNumber || rb.bed || '').trim() : '';
      if (rb && !rb.isEmpty && !rb.isBroken && bedNo) {
        byBed[bedNo.toLowerCase()] = String(rb.mrNo || bedNo).trim();
      }
    }
    let cpptCount = 0;
    let asCount = 0;
    for (const pt of (simrsData.patients || [])) {
      const bedKey = String(pt.bed || pt.simrsBed || '').trim().toLowerCase();
      const nr = byBed[bedKey] || (pt.bed ? String(pt.bed).trim() : String(pt.mrHash || '').slice(0, 12));
      if (!nr) continue;
      const cppts = Array.isArray(pt.cppt) ? pt.cppt : [];
      lpState.localSimrsCpptByNr[nr] = cppts.map((c) => {
        const det = c.detail || {};
        const jp = String(c.jenisPegawai || '').toLowerCase();
        const profesi = jp.includes('perawat') ? 'Perawat' : (jp.includes('apoteker') || jp.includes('farmasi') ? 'Apoteker' : (jp.includes('gizi') ? 'Gizi' : 'Dokter'));
        return {
          waktu_catat: c.tglCPPT || '-',
          profesi,
          user_id: c.pemeriksa || 'PPA SIMRS',
          subjektif: det.subjek || c.subjekRingkas || '',
          objektif: det.objek || '',
          asesmen: det.asesmen || '',
          plan: det.planning || ''
        };
      });
      cpptCount += lpState.localSimrsCpptByNr[nr].length;
      if (cppts.length) {
        let bestC = cppts[0];
        let bestTtv = null;
        for (const cCand of cppts) {
          const obj = String((cCand.detail && cCand.detail.objek) || '');
          const mTd = obj.match(/(?:TD|Tekanan\s*Darah|BP)\s*[:=]?\s*(\d{2,3})\s*\/\s*(\d{2,3})/i);
          const mN = obj.match(/(?:Nadi|HR|N)\s*[:=]?\s*(\d{2,3})/i);
          const mR = obj.match(/(?:RR|Pernapasan|Napas|Resp)\s*[:=]?\s*(\d{1,2})/i);
          const mS = obj.match(/(?:Suhu|Temp|T)\s*[:=]?\s*(\d{2}(?:[.,]\d)?)/i);
          const mSp = obj.match(/(?:SpO2|Sat|O2)\s*[:=]?\s*(\d{2,3})\s*%?/i);
          if (mTd || mN || mR || mS || mSp) {
            bestC = cCand;
            bestTtv = {
              tdSis: mTd ? Number(mTd[1]) : null,
              tdDia: mTd ? Number(mTd[2]) : null,
              nadi: mN ? Number(mN[1]) : null,
              rr: mR ? Number(mR[1]) : null,
              suhu: mS ? Number(mS[1].replace(',', '.')) : null,
              spo2: mSp ? Number(mSp[1]) : null
            };
            break;
          }
        }
        if (bestTtv) {
          const det = bestC.detail || {};
          const ews = computeLocalEws(bestTtv.tdSis, bestTtv.nadi, bestTtv.rr, bestTtv.suhu, bestTtv.spo2);
          lpState.localAsesmenByNr[nr] = {
            keluhan_utama: det.subjek || bestC.subjekRingkas || '',
            td_sistolik: bestTtv.tdSis, td_diastolik: bestTtv.tdDia,
            nadi: bestTtv.nadi, rr: bestTtv.rr, suhu: bestTtv.suhu, spo2: bestTtv.spo2,
            skor_nyeri: 0, skor_risiko_jatuh: 0,
            skor_ews: ews.total, ews_risk_level: ews.risk,
            alergi: 'Tidak ada', status_puasa: 'Tidak Puasa'
          };
          asCount += 1;
        }
      }
    }
    return { ok: true, imported_cppt: cpptCount, imported_asesmen: asCount, fetched_at: simrsData.fetchedAtWib || '-' };
  }

  async function ensureMasterLoaded() {
    if (lpState.master) return lpState.master;
    try {
      const res = await fetch('/api/erd/master');
      if (res.ok) {
        lpState.master = await res.json();
        return lpState.master;
      }
    } catch (_) {}
    const cat = Array.isArray(window.SDKI_CATALOG) ? window.SDKI_CATALOG : [];
    lpState.master = {
      checklist: [],
      master_sdki: cat.map((c, idx) => ({ id: idx + 1, kode_sdki: c.code, nama_diagnosis: c.name, kategori: c.category, subkategori: c.subcategory })),
      master_sdki_etiologi: [],
      master_slki: [],
      master_slki_kriteria: [],
      master_siki_tindakan: [],
      map_sdki_slki_siki: []
    };
    return lpState.master;
  }

  async function loadPatientClinicalData() {
    const pt = getSelectedPatient();
    if (!pt) return;
    const nr = encodeURIComponent(pt.no_rawat);
    const [asRes, akRes, cpRes, wdRes] = await Promise.all([
      fetch(`/api/asesmen/${nr}`).then((r) => (r.ok ? r.json() : { items: [] })).catch(() => ({ items: [] })),
      fetch(`/api/askep/${nr}`).then((r) => (r.ok ? r.json() : { items: [] })).catch(() => ({ items: [] })),
      fetch(`/api/cppt/${nr}`).then((r) => (r.ok ? r.json() : { items: [] })).catch(() => ({ items: [] })),
      fetch('/api/handover/ward').then((r) => (r.ok ? r.json() : { handovers: [], latest_asesmen: {} })).catch(() => ({ handovers: [], latest_asesmen: {} }))
    ]);
    lpState.latestAsesmen = (asRes.items && asRes.items[0]) || lpState.localAsesmenByNr[pt.no_rawat] || null;
    lpState.askepList = akRes.items || [];
    lpState.cpptList = (cpRes.items && cpRes.items.length) ? cpRes.items : (lpState.localSimrsCpptByNr[pt.no_rawat] || []);
    lpState.wardHandover = wdRes;
  }

  function renderStickyBanner(pt) {
    const as = lpState.latestAsesmen;
    const alergi = as ? as.alergi : 'Tidak ada';
    const jatuh = as ? Number(as.skor_risiko_jatuh || 0) : 0;
    const ewsScore = as ? Number(as.skor_ews || 0) : 0;
    const ewsRisk = as ? as.ews_risk_level : 'Rendah';
    const puasa = as ? as.status_puasa : 'Tidak Puasa';

    const options = lpState.patients
      .map((p) => `<option value="${esc(p.no_rawat)}" ${p.no_rawat === pt.no_rawat ? 'selected' : ''}>Bed ${esc(p.bed)} — ${esc(p.nama)} (${esc(p.no_rawat)})</option>`)
      .join('');

    return `
      <div class="lp-sticky-banner" id="lpStickyBanner">
        <div class="lp-banner-left">
          <div class="lp-patient-picker-row">
            <label for="lpPatientSelect" class="sr-only">Pilih Pasien Ruang Kakap</label>
            <select id="lpPatientSelect" class="lp-patient-select">${options}</select>
          </div>
          <div class="lp-patient-meta">
            <strong>${esc(pt.nama)}</strong>
            <span>No. RM: <code>${esc(pt.no_rawat)}</code></span>
            <span>Usia/JK: ${esc(pt.usia_jk)}</span>
            <span>Bed: <strong>${esc(pt.bed)}</strong></span>
            <span>DPJP: ${esc(pt.dpjp)}</span>
          </div>
        </div>
        <div class="lp-banner-badges">
          <button type="button" id="lpPullSimrsBtn" class="btn btn-primary btn-sm">🔄 Tarik SIMRS &amp; Spreadsheet</button>
          <span class="lp-badge ${alergi && alergi.toLowerCase() !== 'tidak ada' ? 'lp-badge-red' : 'lp-badge-neutral'}">
            Alergi: ${esc(alergi)}
          </span>
          <span class="lp-badge ${jatuh >= 45 ? 'lp-badge-amber' : 'lp-badge-neutral'}">
            Risiko Jatuh: ${jatuh}
          </span>
          <span class="lp-badge ${badgeColorForEws(ewsRisk)}">
            EWS: ${ewsScore} (${esc(ewsRisk)})
          </span>
          <span class="lp-badge ${puasa === 'Puasa' ? 'lp-badge-amber' : 'lp-badge-neutral'}">
            Status: ${esc(puasa)}
          </span>
        </div>
      </div>
    `;
  }

  function renderSubTabs() {
    const clMetrics = window.KakapClosedLoopCpoe && typeof window.KakapClosedLoopCpoe.getMetrics === 'function'
      ? window.KakapClosedLoopCpoe.getMetrics()
      : null;
    const clBadge = clMetrics && clMetrics.newCount > 0
      ? ` <span style="background:${clMetrics.citoNew > 0 || clMetrics.escalatedCount > 0 ? '#dc2626' : '#0f766e'};color:#fff;font-size:0.72rem;font-weight:800;padding:1px 6px;border-radius:999px;margin-left:4px;">${clMetrics.newCount}</span>`
      : '';
    const tabs = [
      { id: 'closedloop', label: `1. Closed-Loop Instruksi DPJP${clBadge}` },
      { id: 'asesmen', label: '2. Asesmen & EWS' },
      { id: 'askep', label: '3. Asuhan Keperawatan (3S)' },
      { id: 'cppt', label: '4. CPPT Terintegrasi' }
    ];
    return `
      <div class="lp-subtabs" role="tablist" aria-label="Alur Kerja Perawat" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${tabs
            .map(
              (t) => `<button type="button" class="lp-subtab-btn ${lpState.activeSubTab === t.id ? 'active' : ''}" data-lp-tab="${t.id}">${t.label}</button>`
            )
            .join('')}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.KakapOperasional && window.KakapOperasional.goToTab('tabTugasPasien')" title="Lanjut ke Langkah 4: Tugas &amp; PR Pasien">✅ 4. Tugas &amp; PR →</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.KakapOperasional && window.KakapOperasional.goToTab('tabHandover')" title="Lanjut ke Langkah 5: Operan Jaga &amp; SBAR">📋 5. Operan &amp; SBAR →</button>
        </div>
      </div>
    `;
  }

  function renderTab1Asesmen() {
    const as = lpState.latestAsesmen || {};
    const checklist = (lpState.master && lpState.master.checklist) || [];
    const grouped = {};
    for (const item of checklist) {
      if (!grouped[item.system]) grouped[item.system] = [];
      grouped[item.system].push(item);
    }

    return `
      <div class="lp-grid-2">
        <div class="lp-card">
          <div class="lp-card-head">
            <h3>Tanda Vital &amp; Kalkulasi EWS Real-Time</h3>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <button type="button" id="lpPullTtvSimrsBtn" class="btn btn-secondary btn-sm">🔄 Tarik TTV SIMRS</button>
              <span id="lpLiveEwsBadge" class="lp-badge lp-badge-green">EWS: 0 (Rendah)</span>
            </div>
          </div>
          <div id="lpEwsHighAlert" class="lp-alert-danger" style="display:none;"></div>
          <form id="lpAsesmenForm" class="lp-form-stack">
            <div class="lp-field">
              <label for="lpKeluhan">Keluhan Utama</label>
              <input type="text" id="lpKeluhan" value="${esc(as.keluhan_utama || '')}" placeholder="Contoh: Sesak napas sejak pagi, nyeri dada..." />
            </div>
            <div class="lp-vitals-grid">
              <div class="lp-vital-item">
                <label for="lpTdSis">TD Sistolik (mmHg) <span id="dotTd" class="lp-dot lp-dot-green"></span></label>
                <input type="number" id="lpTdSis" value="${esc(as.td_sistolik ?? 120)}" min="40" max="260" />
              </div>
              <div class="lp-vital-item">
                <label for="lpTdDia">TD Diastolik (mmHg)</label>
                <input type="number" id="lpTdDia" value="${esc(as.td_diastolik ?? 80)}" min="30" max="160" />
              </div>
              <div class="lp-vital-item">
                <label for="lpNadi">Nadi (x/mnt) <span id="dotNadi" class="lp-dot lp-dot-green"></span></label>
                <input type="number" id="lpNadi" value="${esc(as.nadi ?? 84)}" min="20" max="220" />
              </div>
              <div class="lp-vital-item">
                <label for="lpRr">RR (x/mnt) <span id="dotRr" class="lp-dot lp-dot-green"></span></label>
                <input type="number" id="lpRr" value="${esc(as.rr ?? 20)}" min="4" max="60" />
              </div>
              <div class="lp-vital-item">
                <label for="lpSuhu">Suhu (°C) <span id="dotSuhu" class="lp-dot lp-dot-green"></span></label>
                <input type="number" step="0.1" id="lpSuhu" value="${esc(as.suhu ?? 36.8)}" min="32" max="43" />
              </div>
              <div class="lp-vital-item">
                <label for="lpSpo2">SpO2 (%) <span id="dotSpo2" class="lp-dot lp-dot-green"></span></label>
                <input type="number" id="lpSpo2" value="${esc(as.spo2 ?? 98)}" min="50" max="100" />
              </div>
              <div class="lp-vital-item">
                <label for="lpNyeri">Skor Nyeri (0–10)</label>
                <input type="number" id="lpNyeri" value="${esc(as.skor_nyeri ?? 0)}" min="0" max="10" />
              </div>
              <div class="lp-vital-item">
                <label for="lpJatuh">Skor Risiko Jatuh</label>
                <input type="number" id="lpJatuh" value="${esc(as.skor_risiko_jatuh ?? 0)}" min="0" max="125" />
              </div>
            </div>
            <div class="lp-vitals-grid">
              <div class="lp-vital-item">
                <label for="lpAlergi">Riwayat Alergi</label>
                <input type="text" id="lpAlergi" value="${esc(as.alergi || 'Tidak ada')}" />
              </div>
              <div class="lp-vital-item">
                <label for="lpPuasa">Status Puasa</label>
                <select id="lpPuasa">
                  <option value="Tidak Puasa" ${as.status_puasa !== 'Puasa' ? 'selected' : ''}>Tidak Puasa</option>
                  <option value="Puasa" ${as.status_puasa === 'Puasa' ? 'selected' : ''}>Puasa</option>
                </select>
              </div>
            </div>
            <button type="submit" class="btn btn-primary">💾 Simpan Asesmen &amp; Rekomendasikan SDKI</button>
          </form>
        </div>

        <div class="lp-card">
          <div class="lp-card-head">
            <h3>Pemeriksaan Fisik per Sistem Tubuh</h3>
            <span class="lp-muted-sm">${lpState.selectedGejalaIds.size} tanda dipilih</span>
          </div>
          <div class="lp-systems-wrap">
            ${Object.entries(grouped)
              .map(
                ([sys, items]) => `
                <div class="lp-system-group">
                  <div class="lp-system-title">${esc(sys)}</div>
                  <div class="lp-chip-grid">
                    ${items
                      .map((it) => {
                        const checked = lpState.selectedGejalaIds.has(it.id);
                        return `
                          <button type="button" class="lp-check-pill ${checked ? 'active' : ''}" data-gejala-id="${esc(it.id)}">
                            <span>${checked ? '✓' : '+'} [${esc(it.tipe_data)}/${esc(it.kategori_tanda)}] ${esc(it.deskripsi)}</span>
                          </button>`;
                      })
                      .join('')}
                  </div>
                </div>`
              )
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  function renderTab2Askep() {
    const master = lpState.master || { master_sdki: [], master_sdki_etiologi: [], master_slki: [], master_slki_kriteria: [], master_siki_tindakan: [], map_sdki_slki_siki: [] };
    const selectedSdki = master.master_sdki.find((s) => s.id === lpState.selectedSdkiId) || master.master_sdki[0];
    if (selectedSdki && !lpState.selectedSdkiId) lpState.selectedSdkiId = selectedSdki.id;

    const maps = master.map_sdki_slki_siki.filter((m) => m.sdki_id === (selectedSdki ? selectedSdki.id : -1));
    const defaultSlkiId = maps[0]?.slki_id || master.master_slki[0]?.id;
    const currentSlkiId = lpState.selectedSlkiId || defaultSlkiId;
    const currentSlki = master.master_slki.find((l) => l.id === currentSlkiId);
    const kriteriaList = master.master_slki_kriteria.filter((k) => k.slki_id === currentSlkiId);
    const etiologiList = master.master_sdki_etiologi.filter((e) => e.sdki_id === (selectedSdki ? selectedSdki.id : -1));

    const mappedSikiIds = new Set(maps.map((m) => m.siki_id));
    const tindakanPool = master.master_siki_tindakan.filter((t) => mappedSikiIds.has(t.siki_id));
    const tindakanFiltered = tindakanPool.filter((t) => t.kelompok === lpState.activeSikiGroup);

    return `
      <div class="lp-stepper-wrap">
        <!-- Langkah 1: SDKI -->
        <div class="lp-card lp-step-card">
          <div class="lp-card-head">
            <h3>Langkah 1 (SDKI): Rekomendasi Diagnosis &amp; Pencarian Manual</h3>
            <input type="text" id="lpSdkiSearchInput" class="lp-search-sm" placeholder="Cari kode/nama SDKI..." aria-label="Cari SDKI" />
          </div>
          <div class="lp-rec-grid" id="lpSdkiRecGrid">
            ${(lpState.recommendations.length
              ? lpState.recommendations
              : master.master_sdki.slice(0, 6).map((s) => ({
                  sdki_id: s.id,
                  kode_sdki: s.kode_sdki,
                  nama_diagnosis: s.nama_diagnosis,
                  kategori: s.kategori,
                  mayor_match_pct: 0,
                  rekomendasi_kuat: false,
                  badge: 'Katalog'
                })))
              .map((rec) => {
                const isSel = rec.sdki_id === lpState.selectedSdkiId;
                return `
                  <div class="lp-rec-card ${isSel ? 'selected' : ''} ${rec.rekomendasi_kuat ? 'strong' : ''}" data-select-sdki="${rec.sdki_id}">
                    <div class="lp-rec-top">
                      <strong>${esc(rec.kode_sdki)}</strong>
                      <span class="lp-badge ${rec.rekomendasi_kuat ? 'lp-badge-green' : 'lp-badge-neutral'}">
                        ${rec.mayor_match_pct ? `${rec.mayor_match_pct}% • ` : ''}${esc(rec.badge)}
                      </span>
                    </div>
                    <div class="lp-rec-name">${esc(rec.nama_diagnosis)}</div>
                  </div>`;
              })
              .join('')}
          </div>
          ${etiologiList.length ? `
            <div class="lp-field" style="margin-top:10px;">
              <label for="lpEtiologiSelect">Etiologi Terpilih (${esc(selectedSdki?.kode_sdki || '')})</label>
              <select id="lpEtiologiSelect">
                ${etiologiList.map((et) => `<option value="${esc(et.deskripsi)}">[${esc(et.jenis_penyebab)}] ${esc(et.deskripsi)}</option>`).join('')}
              </select>
            </div>` : ''}
        </div>

        <!-- Langkah 2: SLKI -->
        <div class="lp-card lp-step-card">
          <div class="lp-card-head">
            <h3>Langkah 2 (SLKI): ${esc(currentSlki ? `${currentSlki.kode_slki} — ${currentSlki.nama_luaran}` : 'Kriteria Luaran')}</h3>
            <span class="lp-badge lp-badge-neutral">Ekspektasi: ${esc(currentSlki?.ekspektasi || 'Meningkat')}</span>
          </div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr><th>Kriteria Hasil</th><th>Skor Awal (1–5)</th><th>Skor Target (1–5)</th></tr>
              </thead>
              <tbody>
                ${kriteriaList
                  .map((k) => {
                    const sc = lpState.slkiScores[k.id] || { awal: 2, target: 5 };
                    return `
                      <tr>
                        <td><strong>${esc(k.nama_kriteria)}</strong><br><small class="lp-muted-sm">1: ${esc(k.label_skor_1)} | 5: ${esc(k.label_skor_5)}</small></td>
                        <td>
                          <div class="lp-radio-scale">
                            ${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="slki_awal_${k.id}" value="${n}" ${sc.awal === n ? 'checked' : ''} data-slki-awal="${k.id}"> ${n}</label>`).join('')}
                          </div>
                        </td>
                        <td>
                          <div class="lp-radio-scale">
                            ${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="slki_target_${k.id}" value="${n}" ${sc.target === n ? 'checked' : ''} data-slki-target="${k.id}"> ${n}</label>`).join('')}
                          </div>
                        </td>
                      </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>

        <!-- Langkah 3: SIKI O-T-E-K -->
        <div class="lp-card lp-step-card">
          <div class="lp-card-head">
            <h3>Langkah 3 (SIKI): Intervensi Terkelompok (O - T - E - K)</h3>
            <button type="button" id="lpSelectAllSikiBtn" class="btn btn-secondary btn-sm">✓ Pilih Semua Tindakan Rutin</button>
          </div>
          <div class="lp-otek-tabs">
            ${['Observasi', 'Terapeutik', 'Edukasi', 'Kolaborasi']
              .map(
                (grp) => `<button type="button" class="lp-otek-btn ${lpState.activeSikiGroup === grp ? 'active' : ''}" data-otek-grp="${grp}">${grp[0]} — ${grp}</button>`
              )
              .join('')}
          </div>
          <div class="lp-tindakan-list">
            ${tindakanFiltered.length
              ? tindakanFiltered
                  .map((t) => {
                    const chk = lpState.selectedTindakanIds.has(t.id);
                    return `
                      <label class="lp-tindakan-row">
                        <input type="checkbox" data-tindakan-id="${t.id}" ${chk ? 'checked' : ''} />
                        <span>${esc(t.deskripsi_tindakan)}</span>
                      </label>`;
                  })
                  .join('')
              : '<p class="lp-muted-sm">Tidak ada tindakan pada kelompok ini. Pilih tab O-T-E-K lainnya.</p>'}
          </div>
          <div style="margin-top:12px;">
            <button type="button" id="lpSaveAskepBtn" class="btn btn-primary">💾 Simpan Rencana Asuhan (3S)</button>
          </div>
        </div>

        <!-- Panel Implementasi Harian -->
        <div class="lp-card lp-step-card">
          <div class="lp-card-head">
            <h3>Panel Implementasi Harian (Klik "Kerjakan" per Rencana SIKI)</h3>
          </div>
          ${lpState.askepList.length
            ? lpState.askepList
                .map(
                  (h) => `
                  <div class="lp-askep-block">
                    <div class="lp-askep-title"><strong>${esc(h.kode_sdki)} ${esc(h.nama_diagnosis)}</strong> • Target: ${esc(h.kode_slki)} (${esc(h.status)})</div>
                    ${(h.siki_rencana || [])
                      .map(
                        (r) => `
                        <div class="lp-impl-row">
                          <div>
                            <span class="lp-badge lp-badge-neutral">${esc(r.kelompok)}</span>
                            <span>${esc(r.deskripsi_tindakan)}</span>
                            ${(r.implementasi || []).map((im) => `<div class="lp-impl-log">✓ ${esc(im.waktu_pelaksanaan)} (${esc(im.perawat_id)}): ${esc(im.respon_pasien)}</div>`).join('')}
                          </div>
                          <div class="lp-impl-action">
                            <input type="text" class="lp-impl-input" id="implResp_${r.id}" placeholder="Respon singkat pasien..." aria-label="Respon pasien" />
                            <button type="button" class="btn btn-primary btn-sm" data-kerjakan-id="${r.id}">▶ Kerjakan</button>
                          </div>
                        </div>`
                      )
                      .join('')}
                  </div>`
                )
                .join('')
            : '<p class="lp-muted-sm">Belum ada rencana 3S tersimpan untuk pasien ini. Simpan Langkah 1–3 terlebih dahulu.</p>'}
        </div>
      </div>
    `;
  }

  function renderTab3Cppt() {
    const profColor = { Perawat: 'lp-prof-blue', Dokter: 'lp-prof-green', Apoteker: 'lp-prof-orange', Gizi: 'lp-prof-purple' };
    return `
      <div class="lp-grid-2">
        <div class="lp-card">
          <div class="lp-card-head">
            <h3>Form Input CPPT Terintegrasi</h3>
            <button type="button" id="lpPullCpptDraftBtn" class="btn btn-secondary btn-sm">🔄 Tarik Data TTV &amp; Implementasi Terakhir</button>
          </div>
          <form id="lpCpptForm" class="lp-form-stack">
            <div class="lp-field">
              <label for="lpCpptProfesi">Profesi (PPA)</label>
              <select id="lpCpptProfesi">
                <option value="Perawat">Perawat</option>
                <option value="Dokter">Dokter</option>
                <option value="Apoteker">Apoteker</option>
                <option value="Gizi">Gizi</option>
              </select>
            </div>
            <div class="lp-field"><label for="lpCpptS">Subjektif (S)</label><textarea id="lpCpptS" rows="2"></textarea></div>
            <div class="lp-field"><label for="lpCpptO">Objektif (O)</label><textarea id="lpCpptO" rows="2"></textarea></div>
            <div class="lp-field"><label for="lpCpptA">Asesmen (A)</label><textarea id="lpCpptA" rows="2"></textarea></div>
            <div class="lp-field"><label for="lpCpptP">Planning (P)</label><textarea id="lpCpptP" rows="2"></textarea></div>
            <button type="submit" class="btn btn-primary">💾 Simpan Catatan CPPT</button>
          </form>
        </div>

        <div class="lp-card">
          <div class="lp-card-head">
            <h3>Timeline Kronologis Multi-Profesi</h3>
          </div>
          <div class="lp-timeline">
            ${lpState.cpptList.length
              ? lpState.cpptList
                  .map(
                    (c) => `
                    <div class="lp-timeline-item ${profColor[c.profesi] || 'lp-prof-blue'}">
                      <div class="lp-timeline-meta">
                        <strong>${esc(c.profesi)} — ${esc(c.user_id)}</strong>
                        <span>${esc(c.waktu_catat)}</span>
                      </div>
                      <div class="lp-timeline-soap">
                        <div><strong>S:</strong> ${esc(c.subjektif)}</div>
                        <div><strong>O:</strong> ${esc(c.objektif)}</div>
                        <div><strong>A:</strong> ${esc(c.asesmen)}</div>
                        <div><strong>P:</strong> ${esc(c.plan)}</div>
                      </div>
                    </div>`
                  )
                  .join('')
              : '<p class="lp-muted-sm">Belum ada catatan CPPT untuk pasien ini.</p>'}
          </div>
        </div>
      </div>
    `;
  }

  function renderTab4Handover() {
    const latestMap = lpState.wardHandover.latest_asesmen || {};
    const handovers = lpState.wardHandover.handovers || [];
    const byNr = {};
    for (const h of handovers) {
      if (!byNr[h.no_rawat]) byNr[h.no_rawat] = h;
    }

    return `
      <div class="lp-card">
        <div class="lp-card-head">
          <h3>Daftar Pasien Ruangan &amp; Operan Shift (SBAR)</h3>
          <span class="lp-muted-sm">Klik pasien untuk membuka Drawer SBAR otomatis (80% terisi)</span>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr><th>Bed</th><th>No. RM &amp; Pasien</th><th>DPJP</th><th>EWS Terakhir</th><th>Status Operan</th><th>Aksi</th></tr>
            </thead>
            <tbody>
              ${lpState.patients
                .map((p) => {
                  const ewsInfo = latestMap[p.no_rawat];
                  const ho = byNr[p.no_rawat];
                  const ewsTxt = ewsInfo ? `${ewsInfo.skor_ews} (${ewsInfo.ews_risk_level})` : 'Belum diukur';
                  const stTxt = ho ? `${ho.status} (${ho.shift_asal} → ${ho.shift_tujuan})` : 'Belum dikirim';
                  return `
                    <tr>
                      <td><strong>${esc(p.bed)}</strong></td>
                      <td><strong>${esc(p.nama)}</strong><br><small>${esc(p.no_rawat)}</small></td>
                      <td>${esc(p.dpjp)}</td>
                      <td><span class="lp-badge ${ewsInfo ? badgeColorForEws(ewsInfo.ews_risk_level) : 'lp-badge-neutral'}">${esc(ewsTxt)}</span></td>
                      <td>${esc(stTxt)}</td>
                      <td><button type="button" class="btn btn-primary btn-sm" data-open-sbar="${esc(p.no_rawat)}">📋 Buka SBAR</button></td>
                    </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>

      ${lpState.sbarDrawerOpen && lpState.sbarDraft ? `
        <div class="lp-sbar-drawer" id="lpSbarDrawer">
          <div class="lp-card-head">
            <h3>Drawer SBAR Otomatis — ${esc(lpState.sbarDraft.no_rawat)}</h3>
            <button type="button" id="lpCloseSbarBtn" class="btn btn-secondary btn-sm">Tutup</button>
          </div>
          <div class="lp-grid-2">
            <div class="lp-field">
              <label for="lpShiftAsal">Shift Asal</label>
              <select id="lpShiftAsal"><option>Pagi</option><option>Sore</option><option>Malam</option></select>
            </div>
            <div class="lp-field">
              <label for="lpShiftTujuan">Shift Tujuan</label>
              <select id="lpShiftTujuan"><option>Sore</option><option>Malam</option><option>Pagi</option></select>
            </div>
          </div>
          <div class="lp-form-stack" style="margin-top:10px;">
            <div class="lp-field"><label for="lpSbarS">Situation (S)</label><textarea id="lpSbarS" rows="2">${esc(lpState.sbarDraft.sbar_situation)}</textarea></div>
            <div class="lp-field"><label for="lpSbarB">Background (B)</label><textarea id="lpSbarB" rows="2">${esc(lpState.sbarDraft.sbar_background)}</textarea></div>
            <div class="lp-field"><label for="lpSbarA">Assessment (A)</label><textarea id="lpSbarA" rows="2">${esc(lpState.sbarDraft.sbar_assessment)}</textarea></div>
            <div class="lp-field"><label for="lpSbarR">Recommendation (R)</label><textarea id="lpSbarR" rows="3">${esc(lpState.sbarDraft.sbar_recommendation)}</textarea></div>
            <div class="lp-sbar-footer">
              <div class="lp-field" style="flex:1;">
                <label for="lpHandoverPin">PIN / Password Validasi Perawat</label>
                <input type="password" id="lpHandoverPin" autocomplete="current-password" placeholder="Masukkan PIN/Password..." />
              </div>
              <button type="button" id="lpSendHandoverBtn" class="btn btn-primary">✓ Validasi &amp; Kirim Operan</button>
              ${lpState.sbarActiveHandoverId ? `<button type="button" id="lpReceiveHandoverBtn" class="btn btn-secondary">🤝 Konfirmasi Terima</button>` : ''}
            </div>
          </div>
        </div>` : ''}
    `;
  }

  function updateLiveEwsInDom() {
    const td = Number(document.getElementById('lpTdSis')?.value);
    const nadi = Number(document.getElementById('lpNadi')?.value);
    const rr = Number(document.getElementById('lpRr')?.value);
    const suhu = Number(document.getElementById('lpSuhu')?.value);
    const spo2 = Number(document.getElementById('lpSpo2')?.value);
    const res = computeLocalEws(td, nadi, rr, suhu, spo2);

    const badge = document.getElementById('lpLiveEwsBadge');
    if (badge) {
      badge.className = `lp-badge ${badgeColorForEws(res.risk)}`;
      badge.textContent = `EWS: ${res.total} (${res.risk})`;
    }
    const alertBox = document.getElementById('lpEwsHighAlert');
    if (alertBox) {
      if (res.risk === 'Tinggi') {
        alertBox.style.display = 'block';
        alertBox.textContent = `⚠️ EWS RISIKO TINGGI (Skor ${res.total}): Segera lapor DPJP & catatan peringatan akan disisipkan otomatis ke draf handover!`;
      } else {
        alertBox.style.display = 'none';
      }
    }
    const mapDots = { dotTd: res.pts.td, dotNadi: res.pts.nadi, dotRr: res.pts.rr, dotSuhu: res.pts.suhu, dotSpo2: res.pts.spo2 };
    for (const [id, pt] of Object.entries(mapDots)) {
      const el = document.getElementById(id);
      if (el) el.className = `lp-dot ${vitalsDotClass(pt)}`;
    }
  }

  function bindEvents(root) {
    const pullSimrsBtn = root.querySelector('#lpPullSimrsBtn');
    if (pullSimrsBtn) {
      pullSimrsBtn.addEventListener('click', async () => {
        pullSimrsBtn.disabled = true;
        pullSimrsBtn.textContent = '⏳ Menarik SIMRS & Sheet...';
        try {
          if (window.KakapRelasional && typeof window.KakapRelasional.syncLiveSheetPatients === 'function') {
            try { await window.KakapRelasional.syncLiveSheetPatients(true); } catch (_) {}
          }
          const relasional_beds = getRelasionalBedList().map((b) => ({
            ...b,
            bedNumber: String(b.bedNumber || b.bed || '').trim()
          }));
          let data = null;
          try {
            const res = await fetch('/api/simrs/sync-to-erd', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ relasional_beds })
            });
            if (res.ok) data = await res.json();
          } catch (_) {
            // Fallback ke pembacaan langsung simrs_cppt_instruksi.json (mis. GitHub Pages / server lama)
          }
          if (!data || !data.ok) {
            data = await syncSimrsClientFallback(relasional_beds);
          }
          collectActivePatients();
          await loadPatientClinicalData();
          if (typeof window.showToast === 'function') {
            window.showToast(
              `Sinkron SIMRS + Relasional selesai (${relasional_beds.length} bed): ${data.imported_cppt || 0} CPPT & ${data.imported_asesmen || 0} Asesmen/EWS baru`,
              'success'
            );
          }
          render();
        } catch (err) {
          if (typeof window.showToast === 'function') window.showToast('Gagal sinkron SIMRS: ' + err.message, 'error');
        } finally {
          pullSimrsBtn.disabled = false;
          pullSimrsBtn.textContent = '🔄 Tarik SIMRS & Spreadsheet';
        }
      });
    }

    const pullTtvBtn = root.querySelector('#lpPullTtvSimrsBtn');
    if (pullTtvBtn && pullSimrsBtn) {
      pullTtvBtn.addEventListener('click', () => pullSimrsBtn.click());
    }

    const ptSel = root.querySelector('#lpPatientSelect');
    if (ptSel) {
      ptSel.addEventListener('change', async () => {
        lpState.selectedNoRawat = ptSel.value;
        lpState.sbarDrawerOpen = false;
        await loadPatientClinicalData();
        render();
      });
    }

    root.querySelectorAll('[data-lp-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        lpState.activeSubTab = btn.dataset.lpTab;
        render();
      });
    });

    root.querySelectorAll('[data-gejala-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const gid = btn.dataset.gejalaId;
        if (lpState.selectedGejalaIds.has(gid)) lpState.selectedGejalaIds.delete(gid);
        else lpState.selectedGejalaIds.add(gid);
        render();
      });
    });

    ['lpTdSis', 'lpNadi', 'lpRr', 'lpSuhu', 'lpSpo2'].forEach((id) => {
      const inp = root.querySelector(`#${id}`);
      if (inp) inp.addEventListener('input', updateLiveEwsInDom);
    });
    updateLiveEwsInDom();

    const asesmenForm = root.querySelector('#lpAsesmenForm');
    if (asesmenForm) {
      asesmenForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pt = getSelectedPatient();
        const payload = {
          no_rawat: pt.no_rawat,
          perawat_id: currentNurseName(),
          keluhan_utama: root.querySelector('#lpKeluhan').value,
          td_sistolik: root.querySelector('#lpTdSis').value,
          td_diastolik: root.querySelector('#lpTdDia').value,
          nadi: root.querySelector('#lpNadi').value,
          rr: root.querySelector('#lpRr').value,
          suhu: root.querySelector('#lpSuhu').value,
          spo2: root.querySelector('#lpSpo2').value,
          skor_nyeri: root.querySelector('#lpNyeri').value,
          skor_risiko_jatuh: root.querySelector('#lpJatuh').value,
          alergi: root.querySelector('#lpAlergi').value,
          status_puasa: root.querySelector('#lpPuasa').value,
          gejala_ids: [...lpState.selectedGejalaIds]
        };
        const res = await fetch('/api/asesmen', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (data.ok) {
          lpState.recommendations = data.recommendations || [];
          if (lpState.recommendations[0]) {
            lpState.selectedSdkiId = lpState.recommendations[0].sdki_id;
            lpState.selectedSlkiId = null;
          }
          await loadPatientClinicalData();
          if (typeof window.showToast === 'function') {
            window.showToast(`Asesmen tersimpan (EWS ${data.ews.total_score} - ${data.ews.risk_level}). ${lpState.recommendations.length} rekomendasi SDKI ditemukan.`, 'success');
          }
          lpState.activeSubTab = 'askep';
          render();
        }
      });
    }

    const sdkiSearch = root.querySelector('#lpSdkiSearchInput');
    if (sdkiSearch) {
      sdkiSearch.addEventListener('input', () => {
        const q = sdkiSearch.value.trim().toLowerCase();
        const cards = root.querySelectorAll('#lpSdkiRecGrid .lp-rec-card');
        cards.forEach((c) => {
          c.style.display = c.textContent.toLowerCase().includes(q) ? '' : 'none';
        });
      });
    }

    root.querySelectorAll('[data-select-sdki]').forEach((card) => {
      card.addEventListener('click', () => {
        lpState.selectedSdkiId = Number(card.dataset.selectSdki);
        lpState.selectedSlkiId = null;
        lpState.selectedTindakanIds.clear();
        render();
      });
    });

    root.querySelectorAll('[data-slki-awal]').forEach((r) => {
      r.addEventListener('change', () => {
        const kid = Number(r.dataset.slkiAwal);
        lpState.slkiScores[kid] = lpState.slkiScores[kid] || { awal: 2, target: 5 };
        lpState.slkiScores[kid].awal = Number(r.value);
      });
    });

    root.querySelectorAll('[data-slki-target]').forEach((r) => {
      r.addEventListener('change', () => {
        const kid = Number(r.dataset.slkiTarget);
        lpState.slkiScores[kid] = lpState.slkiScores[kid] || { awal: 2, target: 5 };
        lpState.slkiScores[kid].target = Number(r.value);
      });
    });

    root.querySelectorAll('[data-otek-grp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        lpState.activeSikiGroup = btn.dataset.otekGrp;
        render();
      });
    });

    root.querySelectorAll('[data-tindakan-id]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const tid = Number(chk.dataset.tindakanId);
        if (chk.checked) lpState.selectedTindakanIds.add(tid);
        else lpState.selectedTindakanIds.delete(tid);
      });
    });

    const selAllSiki = root.querySelector('#lpSelectAllSikiBtn');
    if (selAllSiki) {
      selAllSiki.addEventListener('click', () => {
        const maps = (lpState.master?.map_sdki_slki_siki || []).filter((m) => m.sdki_id === lpState.selectedSdkiId);
        const sikiIds = new Set(maps.map((m) => m.siki_id));
        (lpState.master?.master_siki_tindakan || []).forEach((t) => {
          if (sikiIds.has(t.siki_id)) lpState.selectedTindakanIds.add(t.id);
        });
        render();
      });
    }

    const saveAskepBtn = root.querySelector('#lpSaveAskepBtn');
    if (saveAskepBtn) {
      saveAskepBtn.addEventListener('click', async () => {
        const pt = getSelectedPatient();
        const maps = (lpState.master?.map_sdki_slki_siki || []).filter((m) => m.sdki_id === lpState.selectedSdkiId);
        const slkiId = lpState.selectedSlkiId || maps[0]?.slki_id || lpState.master?.master_slki[0]?.id;
        const kList = (lpState.master?.master_slki_kriteria || []).filter((k) => k.slki_id === slkiId);
        const slki_details = kList.map((k) => {
          const sc = lpState.slkiScores[k.id] || { awal: 2, target: 5 };
          return { kriteria_id: k.id, skor_awal: sc.awal, skor_target: sc.target };
        });
        const etiologi = root.querySelector('#lpEtiologiSelect')?.value || '';
        const res = await fetch('/api/askep', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            no_rawat: pt.no_rawat,
            sdki_id: lpState.selectedSdkiId,
            etiologi_terpilih: etiologi,
            slki_id: slkiId,
            slki_details,
            tindakan_ids: [...lpState.selectedTindakanIds],
            created_by: currentNurseName()
          })
        });
        const data = await res.json();
        if (data.ok) {
          await loadPatientClinicalData();
          if (typeof window.showToast === 'function') window.showToast('Rencana Asuhan 3S tersimpan!', 'success');
          render();
        }
      });
    }

    root.querySelectorAll('[data-kerjakan-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const rid = Number(btn.dataset.kerjakanId);
        const respInput = root.querySelector(`#implResp_${rid}`);
        const respon_pasien = (respInput && respInput.value.trim()) || 'Tindakan dilakukan, pasien kooperatif';
        const res = await fetch('/api/askep/implementasi', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rencana_siki_id: rid, respon_pasien, perawat_id: currentNurseName() })
        });
        const data = await res.json();
        if (data.ok) {
          await loadPatientClinicalData();
          if (typeof window.showToast === 'function') window.showToast('Implementasi SIKI tercatat.', 'success');
          render();
        }
      });
    });

    const pullCpptBtn = root.querySelector('#lpPullCpptDraftBtn');
    if (pullCpptBtn) {
      pullCpptBtn.addEventListener('click', async () => {
        const pt = getSelectedPatient();
        const res = await fetch(`/api/cppt/draft/${encodeURIComponent(pt.no_rawat)}`);
        const draft = await res.json();
        root.querySelector('#lpCpptS').value = draft.subjektif || '';
        root.querySelector('#lpCpptO').value = draft.objektif || '';
        root.querySelector('#lpCpptA').value = draft.asesmen || '';
        root.querySelector('#lpCpptP').value = draft.plan || '';
        if (typeof window.showToast === 'function') window.showToast('Data TTV, 3S & Implementasi ditarik ke CPPT.', 'info');
      });
    }

    const cpptForm = root.querySelector('#lpCpptForm');
    if (cpptForm) {
      cpptForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pt = getSelectedPatient();
        const res = await fetch('/api/cppt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            no_rawat: pt.no_rawat,
            profesi: root.querySelector('#lpCpptProfesi').value,
            user_id: currentNurseName(),
            subjektif: root.querySelector('#lpCpptS').value,
            objektif: root.querySelector('#lpCpptO').value,
            asesmen: root.querySelector('#lpCpptA').value,
            plan: root.querySelector('#lpCpptP').value
          })
        });
        const data = await res.json();
        if (data.ok) {
          await loadPatientClinicalData();
          if (typeof window.showToast === 'function') window.showToast('Catatan CPPT tersimpan.', 'success');
          render();
        }
      });
    }

    root.querySelectorAll('[data-open-sbar]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nr = btn.dataset.openSbar;
        const pt = lpState.patients.find((p) => p.no_rawat === nr) || getSelectedPatient();
        const qs = new URLSearchParams({ nama: pt.nama, bed: pt.bed, dpjp: pt.dpjp });
        const res = await fetch(`/api/handover/generate/${encodeURIComponent(nr)}?${qs.toString()}`);
        lpState.sbarDraft = await res.json();
        const existingHo = (lpState.wardHandover.handovers || []).find((h) => h.no_rawat === nr && h.status === 'Terkirim');
        lpState.sbarActiveHandoverId = existingHo ? existingHo.id : null;
        lpState.sbarDrawerOpen = true;
        render();
      });
    });

    const closeSbarBtn = root.querySelector('#lpCloseSbarBtn');
    if (closeSbarBtn) {
      closeSbarBtn.addEventListener('click', () => {
        lpState.sbarDrawerOpen = false;
        render();
      });
    }

    const sendHoBtn = root.querySelector('#lpSendHandoverBtn');
    if (sendHoBtn) {
      sendHoBtn.addEventListener('click', async () => {
        const pin = root.querySelector('#lpHandoverPin')?.value || '';
        if (!pin.trim()) {
          if (typeof window.showToast === 'function') window.showToast('Masukkan PIN/Password perawat untuk validasi.', 'warning');
          return;
        }
        const res = await fetch('/api/handover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'send',
            no_rawat: lpState.sbarDraft.no_rawat,
            shift_asal: root.querySelector('#lpShiftAsal').value,
            shift_tujuan: root.querySelector('#lpShiftTujuan').value,
            sbar_situation: root.querySelector('#lpSbarS').value,
            sbar_background: root.querySelector('#lpSbarB').value,
            sbar_assessment: root.querySelector('#lpSbarA').value,
            sbar_recommendation: root.querySelector('#lpSbarR').value,
            perawat_id: currentNurseName(),
            pin
          })
        });
        const data = await res.json();
        if (data.ok) {
          lpState.sbarActiveHandoverId = data.handover_id;
          await loadPatientClinicalData();
          if (typeof window.showToast === 'function') window.showToast('Operan Shift SBAR divalidasi & dikirim.', 'success');
          render();
        }
      });
    }

    const recvHoBtn = root.querySelector('#lpReceiveHandoverBtn');
    if (recvHoBtn) {
      recvHoBtn.addEventListener('click', async () => {
        const pin = root.querySelector('#lpHandoverPin')?.value || '';
        if (!pin.trim()) {
          if (typeof window.showToast === 'function') window.showToast('Masukkan PIN/Password perawat penerima.', 'warning');
          return;
        }
        const res = await fetch('/api/handover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'receive',
            no_rawat: lpState.sbarDraft.no_rawat,
            handover_id: lpState.sbarActiveHandoverId,
            perawat_id: currentNurseName(),
            pin
          })
        });
        const data = await res.json();
        if (data.ok) {
          await loadPatientClinicalData();
          if (typeof window.showToast === 'function') window.showToast('Operan Shift dikonfirmasi diterima!', 'success');
          render();
        }
      });
    }
  }

  function render() {
    const root = document.getElementById('layarPerawatRoot');
    if (!root) return;
    const pt = getSelectedPatient();

    let bodyHtml = '';
    if (lpState.activeSubTab === 'asesmen') bodyHtml = renderTab1Asesmen();
    else if (lpState.activeSubTab === 'askep') bodyHtml = renderTab2Askep();
    else if (lpState.activeSubTab === 'cppt') bodyHtml = renderTab3Cppt();
    else if (lpState.activeSubTab === 'closedloop' && window.KakapClosedLoopCpoe) bodyHtml = window.KakapClosedLoopCpoe.renderTabHtml(pt);
    else bodyHtml = renderTab4Handover();

    const alertStripHtml = (lpState.activeSubTab !== 'closedloop' && window.KakapClosedLoopCpoe)
      ? window.KakapClosedLoopCpoe.renderTopAlertStrip()
      : '';

    root.innerHTML = `
      ${renderStickyBanner(pt)}
      ${alertStripHtml}
      ${renderSubTabs()}
      <div class="lp-tab-body">${bodyHtml}</div>
    `;
    bindEvents(root);
    root.querySelectorAll('[data-cl-open-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        lpState.activeSubTab = 'closedloop';
        render();
      });
    });
    if (lpState.activeSubTab === 'closedloop' && window.KakapClosedLoopCpoe) {
      window.KakapClosedLoopCpoe.bindEvents(root);
    }
  }

  let clInitialized = false;
  async function init() {
    if (!clInitialized && window.KakapClosedLoopCpoe && typeof window.KakapClosedLoopCpoe.init === 'function') {
      clInitialized = true;
      window.KakapClosedLoopCpoe.init(() => {
        render();
        if (window.KakapOperasional && typeof window.KakapOperasional.syncWorkflowProgress === 'function') {
          window.KakapOperasional.syncWorkflowProgress();
        }
      });
    }
    await ensureMasterLoaded();
    await loadPatientClinicalData();
    render();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('btnTabLayarPerawat');
    if (btn) {
      btn.addEventListener('click', () => {
        init();
      });
    }
    init();
  });

  window.KakapLayarPerawat = { init, render };
})(window);

