/**
 * ============================================================================
 * MODUL CLOSED-LOOP INSTRUKSI DPJP (CPOE / CPPT RME -> NURSE STATION -> eMAR)
 * Terintegrasi pada Layar Perawat Dashboard Ruang Kakap RSUD dr. Soedarso
 * ============================================================================
 * 5 Tahap Alur Closed-Loop:
 * 1. Input terstruktur (CPOE) & ekstraksi otomatis CPPT DPJP dari RME/SIMRS
 *    + klasifikasi urgensi (CITO/STAT, Urgent, Rutin) & cek High Alert/LASA/Alergi
 * 2. Notifikasi real-time ke layar nurse station (visual + audio khusus CITO/Eskalasi)
 * 3. Verifikasi penerimaan (Acknowledgment) oleh perawat jaga + Klarifikasi TBaK
 * 4. Eskalasi otomatis berbasis waktu (SLA: CITO 5 mnt, Urgent 15 mnt, Rutin 30 mnt)
 * 5. Eksekusi & penutupan siklus (eMAR & CPPT) + metrik mutu (order-to-ack / exec)
 * ============================================================================
 */
(function (window) {
  'use strict';

  const STORAGE_STATE_KEY = 'kakap_closed_loop_state_v1';
  const STORAGE_CUSTOM_ORDERS_KEY = 'kakap_closed_loop_custom_orders_v1';
  const POLL_INTERVAL_MS = 30000;

  const SLA_MINUTES = {
    CITO: 5,
    URGENT: 15,
    RUTIN: 30
  };

  const CITO_REGEX = /\b(cito|stat|segera|koreksi|kcl|d40|mgso4|bolus|loading|drip|syringe\s*pump|transfusi|prc|wb|nrm|intubasi|gda\s*cito|agda|ekg\s*cito|kejang|hipoglikemia|hipokalemia|hiponatremia|code\s*blue)\b/i;
  const URGENT_REGEX = /\b(ubah|ganti|stop|tunda|pasang|infus|kateter|dc|ngt|konsul|ct\s*scan|mri|usg|ro\s*thorax|foto\s*thorax|kultur|siapkan|puasa|operasi|pre[\s-]*op|naikkan|turunkan|injeksi|iv)\b/i;
  const HIGH_ALERT_REGEX = /\b(kcl|nacl\s*3%|insulin|novorapid|levemir|lantus|heparin|lovenox|warfarin|mgso4|norepinefrin|vascon|dopamin|dobutamin|midazolam|fentanyl|morfin|digoxin|amiodaron|d40%|dextrose\s*40|epinefrin|adrenalin|lidokain)\b/i;
  const LASA_REGEX = /\b(ceftriaxone|cefotaxime|dobutamin|dopamin|epinefrin|efedrin|novorapid|levemir|omeprazole|ondansetron|kcl|nacl|amlodipine|amiodarone|tramadol|toradol|ketorolac)\b/i;

  const clState = {
    simrsData: null,
    loading: false,
    lastSyncWib: '-',
    orders: [], // merged CPPT DPJP + structured CPOE orders
    stateMap: {}, // orderId -> { status, ingestedAtMs, ackAtMs, ackAtWib, ackBy, clarifyNote, clarifyAtWib, clarifyBy, execAtMs, execAtWib, execBy, execNote, escalatedAtWib }
    customOrders: [],
    filterUrgency: 'ALL', // 'ALL' | 'CITO' | 'URGENT' | 'RUTIN'
    filterStatus: 'ACTIVE', // 'ACTIVE' | 'ALL' | 'NEW' | 'ACKNOWLEDGED' | 'CLARIFY' | 'DONE' | 'ESCALATED'
    filterBedOnly: false,
    search: '',
    soundEnabled: true,
    privacyMode: true,
    showCpoeModal: false,
    lastChimedIds: new Set(),
    pollTimer: null,
    tickTimer: null,
    onChangeCallback: null
  };

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function nowWibStr(dateObj) {
    try {
      return new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      }).format(dateObj || new Date()) + ' WIB';
    } catch (_) {
      return new Date().toISOString().slice(0, 19).replace('T', ' ') + ' WIB';
    }
  }

  function getCurrentNurse() {
    const u = window.KakapPortalAuth && typeof window.KakapPortalAuth.getCurrentUser === 'function'
      ? window.KakapPortalAuth.getCurrentUser()
      : null;
    return u ? { name: u.name, shortName: u.shortName || u.name, role: u.role || 'Perawat' } : { name: 'Perawat Jaga', shortName: 'Perawat Jaga', role: 'Pelaksana' };
  }

  function toInitials(name) {
    const clean = String(name || '').replace(/^(Tn\.|Ny\.|Nn\.|An\.|By\.|Sdr\.)\s*/i, '').trim();
    if (!clean) return 'P.';
    return clean.split(/\s+/).filter(Boolean).slice(0, 3).map(w => w[0].toUpperCase() + '.').join(' ');
  }

  function loadLocal() {
    try {
      clState.stateMap = JSON.parse(localStorage.getItem(STORAGE_STATE_KEY) || '{}') || {};
    } catch (_) {
      clState.stateMap = {};
    }
    try {
      clState.customOrders = JSON.parse(localStorage.getItem(STORAGE_CUSTOM_ORDERS_KEY) || '[]') || [];
    } catch (_) {
      clState.customOrders = [];
    }
  }

  function saveLocal() {
    try {
      localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(clState.stateMap));
      localStorage.setItem(STORAGE_CUSTOM_ORDERS_KEY, JSON.stringify(clState.customOrders));
    } catch (_) {}
  }

  function playAlertTone(isEscalation) {
    if (!clState.soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const freqs = isEscalation ? [880, 660, 880] : [784, 1046];
      let t = ctx.currentTime;
      freqs.forEach((f) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, t);
        gain.gain.setValueAtTime(0.08, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.19);
        t += 0.2;
      });
    } catch (_) {}
  }

  function classifyUrgency(text) {
    if (CITO_REGEX.test(text)) return 'CITO';
    if (URGENT_REGEX.test(text)) return 'URGENT';
    return 'RUTIN';
  }

  function extractSafetyFlags(text, allergyNote) {
    const flags = [];
    const highMatch = String(text || '').match(HIGH_ALERT_REGEX);
    if (highMatch) flags.push({ type: 'HIGH_ALERT', label: `HIGH ALERT (${highMatch[0].toUpperCase()})` });
    const lasaMatch = String(text || '').match(LASA_REGEX);
    if (lasaMatch) flags.push({ type: 'LASA', label: `LASA (${lasaMatch[0]})` });
    if (allergyNote && String(allergyNote).trim() && !/^(tidak ada|-|none)$/i.test(String(allergyNote).trim())) {
      flags.push({ type: 'ALERGI', label: `Alergi: ${String(allergyNote).trim()}` });
    }
    return flags;
  }

  function buildSensusPatientMap() {
    const byMrHash = new Map();
    const byNameHash = new Map();
    const byBed = new Map();
    const data = (window.state && window.state.data) || window.__KAKAP_DATA__;
    if (data && data.recentDays) {
      const dates = Object.keys(data.recentDays).sort();
      const latest = dates.length ? data.recentDays[dates[dates.length - 1]] : null;
      const pts = (latest && (latest.patients || latest.beds)) || [];
      pts.forEach((p) => {
        if (!p || p.isEmpty || p.isDischargedToday) return;
        const bed = String(p.bed || p.bedNumber || p.noBed || '').trim();
        const name = String(p.name || p.patientName || p.nama || '').trim();
        const dpjp = String(p.dpjp || p.doctorPrimary || '').trim();
        const obj = { bed, name, dpjp, mrHash: p.mrHash || '', nameHash: p.nameHash || '' };
        if (obj.mrHash) byMrHash.set(obj.mrHash, obj);
        if (obj.nameHash) byNameHash.set(obj.nameHash, obj);
        if (bed) byBed.set(bed.toLowerCase(), obj);
      });
    }
    return { byMrHash, byNameHash, byBed };
  }

  function isDoctorCppt(entry) {
    const jp = String(entry.jenisPegawai || '').toLowerCase();
    const pm = String(entry.pemeriksa || '').toLowerCase();
    return jp.includes('dokter') || jp.includes('dpjp') || jp.includes('spesialis') || /\bdr\.?\b/.test(pm);
  }

  function rebuildOrders() {
    const lookup = buildSensusPatientMap();
    const list = [];
    const nowMs = Date.now();

    // 1. Custom CPOE / TBaK orders (paling atas)
    for (const co of clState.customOrders) {
      const st = clState.stateMap[co.id] || { status: 'NEW', ingestedAtMs: co.createdAtMs || nowMs };
      if (!clState.stateMap[co.id]) {
        clState.stateMap[co.id] = st;
      }
      list.push({
        ...co,
        safetyFlags: extractSafetyFlags(co.instructionText, co.allergyNote),
        state: st
      });
    }

    // 2. Instruksi DPJP dari CPPT RME/SIMRS (simrs_cppt_instruksi.json)
    const simrsPatients = (clState.simrsData && Array.isArray(clState.simrsData.patients)) ? clState.simrsData.patients : [];
    for (const sp of simrsPatients) {
      const matched = (sp.mrHash && lookup.byMrHash.get(sp.mrHash))
        || (sp.nameHash && lookup.byNameHash.get(sp.nameHash))
        || (sp.bed && lookup.byBed.get(String(sp.bed).toLowerCase()))
        || null;
      const bed = (matched && matched.bed) || sp.bed || sp.simrsBed || '-';
      const patientName = (matched && matched.name) || `Pasien Bed ${bed}`;

      const cppts = Array.isArray(sp.cppt) ? sp.cppt : [];
      // Ambil maksimal 2 CPPT dokter terbaru per pasien agar fokus & anti-alert-fatigue
      const docCppts = cppts.filter(isDoctorCppt).slice(0, 2);
      for (const c of docCppts) {
        const det = c.detail || {};
        const instr = String(det.instruksi || '').trim();
        const plan = String(det.planning || '').trim();
        const combined = [instr, plan].filter(Boolean).join('\n').trim();
        if (!combined) continue;

        const orderId = `SIMRS-${c.idCPPT || (sp.mrHash + '-' + c.tglCPPT)}`;
        const urgency = classifyUrgency(combined);
        let st = clState.stateMap[orderId];
        if (!st) {
          st = {
            status: 'NEW',
            ingestedAtMs: nowMs
          };
          clState.stateMap[orderId] = st;
        }
        list.push({
          id: orderId,
          source: 'CPPT RME / SIMRS',
          bed: String(bed || '-'),
          patientName,
          patientInitials: toInitials(patientName),
          dpjp: String(c.pemeriksa || sp.dpjp || (matched && matched.dpjp) || 'DPJP'),
          dpjpRole: String(c.jenisPegawai || 'DPJP'),
          orderTimeLabel: String(c.tglCPPT || '-'),
          category: instr ? 'Instruksi DPJP (CPPT)' : 'Planning Terapi (CPPT)',
          urgency,
          instructionText: combined,
          asesmen: String(det.asesmen || '').trim(),
          allergyNote: '',
          safetyFlags: extractSafetyFlags(combined, ''),
          state: st
        });
      }
    }

    // Urutkan: Eskalasi / CITO aktif di atas, lalu URGENT, lalu RUTIN, lalu DONE di bawah
    const urgRank = { CITO: 0, URGENT: 1, RUTIN: 2 };
    const stRank = (o) => {
      if (o.state.status === 'DONE') return 10;
      if (isEscalated(o)) return 0;
      if (o.state.status === 'CLARIFY') return 1;
      if (o.state.status === 'NEW') return 2;
      return 3; // ACKNOWLEDGED
    };
    list.sort((a, b) => {
      const sr = stRank(a) - stRank(b);
      if (sr !== 0) return sr;
      return (urgRank[a.urgency] ?? 9) - (urgRank[b.urgency] ?? 9);
    });

    clState.orders = list;
    saveLocal();
    checkAudioAlerts();
  }

  function getElapsedSec(order) {
    const st = order.state || {};
    if (st.status !== 'NEW') return 0;
    const base = Number(st.ingestedAtMs || Date.now());
    return Math.max(0, Math.floor((Date.now() - base) / 1000));
  }

  function isEscalated(order) {
    const st = order.state || {};
    if (st.status !== 'NEW') return false;
    const slaSec = (SLA_MINUTES[order.urgency] || 30) * 60;
    return getElapsedSec(order) >= slaSec;
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    if (m >= 60) {
      const h = Math.floor(m / 60);
      return `${h}j ${m % 60}m`;
    }
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function checkAudioAlerts() {
    let shouldChimeCito = false;
    let shouldChimeEscalation = false;
    for (const o of clState.orders) {
      if (o.state.status !== 'NEW') continue;
      if (isEscalated(o)) {
        if (!o.state.escalatedAtWib) {
          o.state.escalatedAtWib = nowWibStr();
          saveLocal();
        }
        const escKey = 'ESC-' + o.id;
        if (!clState.lastChimedIds.has(escKey)) {
          clState.lastChimedIds.add(escKey);
          shouldChimeEscalation = true;
        }
      } else if (o.urgency === 'CITO' && o.source === 'CPOE Terstruktur') {
        const citoKey = 'CITO-' + o.id;
        if (!clState.lastChimedIds.has(citoKey)) {
          clState.lastChimedIds.add(citoKey);
          shouldChimeCito = true;
        }
      }
    }
    if (shouldChimeEscalation) playAlertTone(true);
    else if (shouldChimeCito) playAlertTone(false);
  }

  async function fetchSimrsCppt(force) {
    if (clState.loading && !force) return;
    clState.loading = true;
    try {
      const res = await fetch('simrs_cppt_instruksi.json?t=' + Date.now(), { cache: 'no-store' });
      if (res.ok) {
        const d = await res.json();
        if (d && Array.isArray(d.patients)) {
          clState.simrsData = d;
          clState.lastSyncWib = d.fetchedAtWib || nowWibStr();
        }
      }
    } catch (_) {}
    clState.loading = false;
    rebuildOrders();
    notifyChange();
  }

  function notifyChange() {
    if (typeof clState.onChangeCallback === 'function') {
      clState.onChangeCallback();
    }
  }

  function getMetrics() {
    let total = clState.orders.length;
    let newCount = 0;
    let citoNew = 0;
    let ackCount = 0;
    let clarifyCount = 0;
    let doneCount = 0;
    let escalatedCount = 0;
    let ackDurSum = 0;
    let ackDurN = 0;

    for (const o of clState.orders) {
      const s = o.state.status;
      if (s === 'NEW') {
        newCount++;
        if (o.urgency === 'CITO') citoNew++;
        if (isEscalated(o)) escalatedCount++;
      } else if (s === 'ACKNOWLEDGED') {
        ackCount++;
      } else if (s === 'CLARIFY') {
        clarifyCount++;
      } else if (s === 'DONE') {
        doneCount++;
      }
      if (o.state.ackAtMs && o.state.ingestedAtMs && o.state.ackAtMs >= o.state.ingestedAtMs) {
        ackDurSum += (o.state.ackAtMs - o.state.ingestedAtMs) / 1000;
        ackDurN++;
      }
    }
    const avgAckMin = ackDurN ? (ackDurSum / ackDurN / 60).toFixed(1) : '-';
    return { total, newCount, citoNew, ackCount, clarifyCount, doneCount, escalatedCount, avgAckMin };
  }

  // === AKSI CLOSED-LOOP ===
  function acknowledgeOrder(orderId) {
    const o = clState.orders.find(x => x.id === orderId);
    if (!o) return;
    const nurse = getCurrentNurse();
    o.state.status = 'ACKNOWLEDGED';
    o.state.ackAtMs = Date.now();
    o.state.ackAtWib = nowWibStr();
    o.state.ackBy = `${nurse.shortName} (${nurse.role})`;
    saveLocal();
    rebuildOrders();
    if (typeof window.showToast === 'function') {
      window.showToast(`Order Bed ${o.bed} diverifikasi diterima oleh ${nurse.shortName}.`, 'success');
    }
    notifyChange();
  }

  function clarifyOrderTbak(orderId) {
    const o = clState.orders.find(x => x.id === orderId);
    if (!o) return;
    const note = window.prompt(
      `Klarifikasi TBaK ke ${o.dpjp} (Bed ${o.bed}):\nTuliskan hal yang diklarifikasi (mis. dosis, alergi, kontraindikasi, atau konfirmasi TBaK):`,
      o.state.clarifyNote || ''
    );
    if (note === null) return;
    const clean = String(note).trim();
    if (!clean) return;
    const nurse = getCurrentNurse();
    o.state.status = 'CLARIFY';
    o.state.clarifyNote = clean;
    o.state.clarifyAtWib = nowWibStr();
    o.state.clarifyBy = `${nurse.shortName} (${nurse.role})`;
    saveLocal();
    rebuildOrders();
    if (typeof window.showToast === 'function') {
      window.showToast(`Klarifikasi TBaK dicatat untuk Bed ${o.bed}.`, 'warning');
    }
    notifyChange();
  }

  function executeOrderEmar(orderId) {
    const o = clState.orders.find(x => x.id === orderId);
    if (!o) return;
    const note = window.prompt(
      `Catat Eksekusi eMAR & CPPT (Bed ${o.bed} — ${o.category}):\nCatatan realisasi pemberian obat/tindakan:`,
      'Telah diberikan/dilaksanakan sesuai instruksi DPJP, respons pasien baik.'
    );
    if (note === null) return;
    const nurse = getCurrentNurse();
    const now = Date.now();
    if (!o.state.ackAtMs) {
      o.state.ackAtMs = now;
      o.state.ackAtWib = nowWibStr();
      o.state.ackBy = `${nurse.shortName} (${nurse.role})`;
    }
    o.state.status = 'DONE';
    o.state.execAtMs = now;
    o.state.execAtWib = nowWibStr();
    o.state.execBy = `${nurse.shortName} (${nurse.role})`;
    o.state.execNote = String(note || '').trim() || 'Dilaksanakan sesuai instruksi DPJP.';
    saveLocal();
    rebuildOrders();
    if (typeof window.showToast === 'function') {
      window.showToast(`Siklus Closed-Loop SELESAI dicatat (eMAR & CPPT) untuk Bed ${o.bed}.`, 'success');
    }
    notifyChange();
  }

  function addStructuredCpoeOrder(payload) {
    const id = 'CPOE-' + Date.now();
    const nowMs = Date.now();
    const text = [
      payload.itemName,
      payload.dose ? `Dosis: ${payload.dose}` : '',
      payload.route ? `Rute: ${payload.route}` : '',
      payload.freq ? `Frekuensi: ${payload.freq}` : '',
      payload.notes ? `Catatan: ${payload.notes}` : ''
    ].filter(Boolean).join(' • ');

    // Cek duplikasi terapi sederhana pada bed yang sama
    const dup = clState.orders.find(
      x => x.state.status !== 'DONE' &&
        String(x.bed).toLowerCase() === String(payload.bed).toLowerCase() &&
        payload.itemName &&
        x.instructionText.toLowerCase().includes(payload.itemName.toLowerCase())
    );
    if (dup && !window.confirm(`Peringatan Duplikasi Terapi: Instruksi serupa ("${payload.itemName}") sudah aktif di Bed ${payload.bed}. Tetap kirim order?`)) {
      return false;
    }

    const order = {
      id,
      source: 'CPOE Terstruktur',
      bed: String(payload.bed || '-').trim(),
      patientName: String(payload.patientName || `Pasien Bed ${payload.bed || '-'}`).trim(),
      patientInitials: toInitials(payload.patientName || `Pasien Bed ${payload.bed || '-'}`),
      dpjp: String(payload.dpjp || 'DPJP / Dokter Jaga').trim(),
      dpjpRole: 'Dokter (CPOE)',
      orderTimeLabel: nowWibStr(),
      category: String(payload.category || 'Terapi Obat'),
      urgency: payload.urgency || 'RUTIN',
      instructionText: text,
      asesmen: '',
      allergyNote: String(payload.allergyNote || '').trim(),
      createdAtMs: nowMs
    };

    clState.customOrders.unshift(order);
    clState.stateMap[id] = { status: 'NEW', ingestedAtMs: nowMs };
    saveLocal();
    rebuildOrders();
    if (order.urgency === 'CITO') playAlertTone(false);
    clState.showCpoeModal = false;
    if (typeof window.showToast === 'function') {
      window.showToast(`Order ${order.urgency} Bed ${order.bed} terkirim ke Layar Nurse Station!`, order.urgency === 'CITO' ? 'warning' : 'success');
    }
    notifyChange();
    return true;
  }

  // === RENDER LIVE ALERT BAR DI ATAS LAYAR PERAWAT ===
  function renderTopAlertStrip() {
    const m = getMetrics();
    if (m.escalatedCount === 0 && m.citoNew === 0 && m.newCount === 0) return '';
    const isDanger = m.escalatedCount > 0 || m.citoNew > 0;
    return `
      <div class="cl-top-strip ${isDanger ? 'cl-top-strip--danger' : 'cl-top-strip--info'}" role="status" aria-live="polite">
        <div class="cl-top-strip-left">
          <span class="cl-pulse-dot ${isDanger ? 'cl-pulse-dot--red' : 'cl-pulse-dot--teal'}"></span>
          <span>
            <strong>Monitor Closed-Loop DPJP (CPPT RME):</strong>
            ${m.escalatedCount > 0 ? `<span class="cl-pill cl-pill--esc">🚨 ${m.escalatedCount} Eskalasi Lewat SLA</span>` : ''}
            ${m.citoNew > 0 ? `<span class="cl-pill cl-pill--cito">🔴 ${m.citoNew} CITO Belum Verifikasi</span>` : ''}
            <span class="cl-pill cl-pill--new">📋 ${m.newCount} Order Baru</span>
            <span class="cl-pill cl-pill--done">✅ ${m.doneCount} Selesai</span>
          </span>
        </div>
        <button type="button" class="btn btn-sm ${isDanger ? 'btn-primary' : 'btn-secondary'}" data-cl-open-tab="1">
          Buka Layar Closed-Loop →
        </button>
      </div>
    `;
  }

  // === RENDER SUB-TAB 5: CLOSED-LOOP INSTRUKSI DPJP ===
  function renderTabHtml(selectedPatient) {
    const m = getMetrics();
    const selBed = selectedPatient ? String(selectedPatient.bed || '').trim().toLowerCase() : '';
    const q = clState.search.trim().toLowerCase();

    const filtered = clState.orders.filter((o) => {
      if (clState.filterBedOnly && selBed && String(o.bed).toLowerCase() !== selBed) return false;
      if (clState.filterUrgency !== 'ALL' && o.urgency !== clState.filterUrgency) return false;
      if (clState.filterStatus === 'ACTIVE' && o.state.status === 'DONE') return false;
      if (clState.filterStatus === 'ESCALATED' && !isEscalated(o)) return false;
      if (['NEW', 'ACKNOWLEDGED', 'CLARIFY', 'DONE'].includes(clState.filterStatus) && o.state.status !== clState.filterStatus) return false;
      if (q) {
        const hay = `${o.bed} ${o.patientName} ${o.dpjp} ${o.instructionText} ${o.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const cardsHtml = filtered.length === 0
      ? `<div class="cl-empty">Tidak ada instruksi DPJP pada filter saat ini. Klik <strong>🔄 Sinkron CPPT RME</strong> atau <strong>+ Input Order CPOE</strong>.</div>`
      : filtered.map((o) => {
          const st = o.state;
          const escNow = isEscalated(o);
          const elapsed = getElapsedSec(o);
          const slaMin = SLA_MINUTES[o.urgency] || 30;
          const displayName = clState.privacyMode ? `${esc(o.patientInitials)} (Privasi Layar)` : esc(o.patientName);

          const urgClass = o.urgency === 'CITO' ? 'cl-card--cito' : (o.urgency === 'URGENT' ? 'cl-card--urgent' : 'cl-card--rutin');
          const urgBadge = o.urgency === 'CITO'
            ? '<span class="cl-urg cl-urg--cito">🔴 CITO / STAT</span>'
            : (o.urgency === 'URGENT' ? '<span class="cl-urg cl-urg--urgent">🟡 URGENT</span>' : '<span class="cl-urg cl-urg--rutin">🔵 RUTIN</span>');

          const statusMap = {
            NEW: escNow ? '<span class="cl-st cl-st--esc">🚨 ESKALASI (KaTim/KaRu)</span>' : '<span class="cl-st cl-st--new">⏳ Menunggu Verifikasi Perawat</span>',
            ACKNOWLEDGED: '<span class="cl-st cl-st--ack">👍 Diverifikasi • Siap Eksekusi</span>',
            CLARIFY: '<span class="cl-st cl-st--clarify">📞 Klarifikasi TBaK</span>',
            DONE: '<span class="cl-st cl-st--done">✅ Selesai (eMAR &amp; CPPT)</span>'
          };

          const flagsHtml = (o.safetyFlags || []).map(f => {
            const cls = f.type === 'HIGH_ALERT' ? 'cl-flag--high' : (f.type === 'LASA' ? 'cl-flag--lasa' : 'cl-flag--alergi');
            return `<span class="cl-flag ${cls}">⚠️ ${esc(f.label)}</span>`;
          }).join('');

          // 5-Step mini progress bar
          const stepNum = st.status === 'DONE' ? 5 : (st.status === 'ACKNOWLEDGED' || st.status === 'CLARIFY' ? 3 : (escNow ? 4 : 2));
          const stepsBar = `
            <div class="cl-steps-bar" aria-label="Tahap Closed-Loop">
              <span class="cl-step done">1. CPOE/CPPT</span>
              <span class="cl-step done">2. Notif Station</span>
              <span class="cl-step ${stepNum >= 3 ? 'done' : ''}">3. Verifikasi</span>
              <span class="cl-step ${escNow ? 'warn' : (stepNum >= 5 ? 'done' : '')}">4. SLA ${slaMin}m</span>
              <span class="cl-step ${stepNum >= 5 ? 'done' : ''}">5. eMAR/CPPT</span>
            </div>
          `;

          const timerHtml = st.status === 'NEW'
            ? `<span class="cl-timer ${escNow ? 'cl-timer--over' : ''}" data-cl-timer-id="${esc(o.id)}">⏱️ ${formatDuration(elapsed)} / SLA ${slaMin} mnt</span>`
            : '';

          let auditHtml = '';
          if (st.ackAtWib) {
            auditHtml += `<div>✓ <strong>Diverifikasi:</strong> ${esc(st.ackBy)} (${esc(st.ackAtWib)})</div>`;
          }
          if (st.clarifyNote) {
            auditHtml += `<div style="color:#9a3412;">📞 <strong>Klarifikasi TBaK (${esc(st.clarifyBy)}):</strong> ${esc(st.clarifyNote)} (${esc(st.clarifyAtWib)})</div>`;
          }
          if (st.execAtWib) {
            auditHtml += `<div style="color:#065f46;">💉 <strong>Eksekusi eMAR/CPPT:</strong> ${esc(st.execBy)} (${esc(st.execAtWib)}) — ${esc(st.execNote)}</div>`;
          }

          let actionsHtml = '';
          if (st.status === 'NEW') {
            actionsHtml = `
              <button type="button" class="btn btn-primary btn-sm" data-cl-ack="${esc(o.id)}">✅ Terima / Verifikasi Order</button>
              <button type="button" class="btn btn-secondary btn-sm" data-cl-clarify="${esc(o.id)}">📞 Klarifikasi TBaK</button>
            `;
          } else if (st.status === 'ACKNOWLEDGED' || st.status === 'CLARIFY') {
            actionsHtml = `
              <button type="button" class="btn btn-primary btn-sm" data-cl-exec="${esc(o.id)}">💉 Catat Eksekusi (eMAR &amp; CPPT)</button>
              <button type="button" class="btn btn-secondary btn-sm" data-cl-clarify="${esc(o.id)}">📞 Catat TBaK</button>
            `;
          }

          return `
            <article class="cl-card ${urgClass} ${escNow ? 'cl-card--escalated' : ''} ${st.status === 'DONE' ? 'cl-card--done' : ''}">
              <div class="cl-card-top">
                <div class="cl-card-id">
                  <span class="cl-bed-badge">Bed ${esc(o.bed)}</span>
                  <strong class="cl-pt-name">${displayName}</strong>
                  ${urgBadge}
                  ${statusMap[st.status] || ''}
                </div>
                <div class="cl-card-meta-right">
                  ${timerHtml}
                  <span class="cl-src-tag">${esc(o.source)}</span>
                </div>
              </div>

              <div class="cl-dpjp-row">
                <span>👨‍⚕️ <strong>${esc(o.dpjp)}</strong> (${esc(o.dpjpRole)})</span>
                <span>🕒 ${esc(o.orderTimeLabel)}</span>
              </div>

              ${flagsHtml ? `<div class="cl-flags-row">${flagsHtml}</div>` : ''}

              <div class="cl-instr-body">${esc(o.instructionText).replace(/\n/g, '<br>')}</div>

              ${stepsBar}
              ${auditHtml ? `<div class="cl-audit-log">${auditHtml}</div>` : ''}
              ${actionsHtml ? `<div class="cl-actions">${actionsHtml}</div>` : ''}
            </article>
          `;
        }).join('');

    const modalHtml = clState.showCpoeModal ? `
      <div class="cl-modal-backdrop" id="clCpoeModal">
        <div class="cl-modal-card">
          <div class="cl-modal-head">
            <h3>➕ Input Instruksi Terstruktur (CPOE / TBaK Darurat)</h3>
            <button type="button" class="btn btn-secondary btn-sm" data-cl-close-modal="1">✕</button>
          </div>
          <form id="clCpoeForm" class="cl-modal-form">
            <div class="cl-form-grid">
              <div>
                <label>Bed Pasien *</label>
                <input type="text" name="bed" required value="${esc(selectedPatient ? selectedPatient.bed : '')}" placeholder="mis. 1.1" />
              </div>
              <div>
                <label>Nama Pasien *</label>
                <input type="text" name="patientName" required value="${esc(selectedPatient ? selectedPatient.nama : '')}" placeholder="Nama pasien" />
              </div>
              <div>
                <label>DPJP / Dokter Pemberi Instruksi *</label>
                <input type="text" name="dpjp" required value="${esc(selectedPatient ? selectedPatient.dpjp : '')}" placeholder="dr. ..., Sp..." />
              </div>
              <div>
                <label>Kategori Order *</label>
                <select name="category">
                  <option value="Terapi Obat (CPOE)">Terapi Obat (CPOE)</option>
                  <option value="Pemeriksaan Lab / Radiologi">Pemeriksaan Lab / Radiologi</option>
                  <option value="Tindakan Keperawatan">Tindakan Keperawatan</option>
                  <option value="Diet & Nutrisi">Diet &amp; Nutrisi</option>
                  <option value="Konsultasi Antar-Spesialis">Konsultasi Antar-Spesialis</option>
                </select>
              </div>
              <div>
                <label>Tingkat Urgensi *</label>
                <select name="urgency">
                  <option value="CITO">🔴 CITO / STAT (SLA 5 menit + Audio)</option>
                  <option value="URGENT">🟡 URGENT / Perubahan Terapi (SLA 15 menit)</option>
                  <option value="RUTIN" selected>🔵 RUTIN (SLA 30 menit)</option>
                </select>
              </div>
              <div>
                <label>Riwayat Alergi Pasien</label>
                <input type="text" name="allergyNote" placeholder="Tidak ada / sebutkan alergi obat" />
              </div>
            </div>
            <div>
              <label>Nama Obat / Pemeriksaan / Tindakan *</label>
              <input type="text" name="itemName" required placeholder="Contoh: Koreksi KCl 25 mEq dalam NaCl 0,9% 500 ml / Lab AGDA Cito" />
            </div>
            <div class="cl-form-grid-3">
              <div><label>Dosis</label><input type="text" name="dose" placeholder="mis. 25 mEq / 1 gram" /></div>
              <div><label>Rute</label><input type="text" name="route" placeholder="mis. IV drip / PO / IM" /></div>
              <div><label>Frekuensi</label><input type="text" name="freq" placeholder="mis. Cito 1x / tiap 8 jam" /></div>
            </div>
            <div>
              <label>Catatan Klinis Tambahan</label>
              <textarea name="notes" rows="2" placeholder="Indikasi klinis atau instruksi monitoring..."></textarea>
            </div>
            <div class="cl-modal-actions">
              <button type="button" class="btn btn-secondary" data-cl-close-modal="1">Batal</button>
              <button type="submit" class="btn btn-primary">🚀 Kirim ke Layar Nurse Station</button>
            </div>
          </form>
        </div>
      </div>
    ` : '';

    return `
      <div class="cl-shell">
        <div class="cl-kpi-bar">
          <div class="cl-kpi"><span class="cl-kpi-val">${m.total}</span><span class="cl-kpi-lbl">Total Order CPPT/CPOE</span></div>
          <div class="cl-kpi cl-kpi--warn"><span class="cl-kpi-val">${m.newCount}</span><span class="cl-kpi-lbl">Menunggu Verifikasi</span></div>
          <div class="cl-kpi cl-kpi--danger"><span class="cl-kpi-val">${m.escalatedCount}</span><span class="cl-kpi-lbl">Eskalasi Lewat SLA</span></div>
          <div class="cl-kpi cl-kpi--info"><span class="cl-kpi-val">${m.ackCount + m.clarifyCount}</span><span class="cl-kpi-lbl">Diverifikasi / TBaK</span></div>
          <div class="cl-kpi cl-kpi--ok"><span class="cl-kpi-val">${m.doneCount}</span><span class="cl-kpi-lbl">Selesai (eMAR/CPPT)</span></div>
          <div class="cl-kpi"><span class="cl-kpi-val">${m.avgAckMin} mnt</span><span class="cl-kpi-lbl">Rata-rata Respon (IMP)</span></div>
        </div>

        <div class="cl-toolbar">
          <div class="cl-toolbar-group">
            <button type="button" class="btn btn-primary btn-sm" data-cl-open-modal="1">➕ Input Order CPOE</button>
            <button type="button" class="btn btn-secondary btn-sm" data-cl-sync="1">🔄 Sinkron CPPT RME</button>
            <button type="button" class="btn btn-secondary btn-sm" data-cl-toggle-sound="1">${clState.soundEnabled ? '🔊 Audio CITO: Aktif' : '🔇 Audio CITO: Bisu'}</button>
            <button type="button" class="btn btn-secondary btn-sm" data-cl-toggle-privacy="1">${clState.privacyMode ? '🔒 Privasi Layar: Inisial' : '👁️ Tampilkan Nama'}</button>
          </div>
          <div class="cl-toolbar-group">
            <label class="cl-check-inline">
              <input type="checkbox" data-cl-bed-only="1" ${clState.filterBedOnly ? 'checked' : ''} />
              Hanya Bed Terpilih (${esc(selectedPatient ? selectedPatient.bed : '-')})
            </label>
            <select data-cl-filter-urg="1">
              <option value="ALL" ${clState.filterUrgency === 'ALL' ? 'selected' : ''}>Semua Urgensi</option>
              <option value="CITO" ${clState.filterUrgency === 'CITO' ? 'selected' : ''}>🔴 CITO / STAT</option>
              <option value="URGENT" ${clState.filterUrgency === 'URGENT' ? 'selected' : ''}>🟡 URGENT</option>
              <option value="RUTIN" ${clState.filterUrgency === 'RUTIN' ? 'selected' : ''}>🔵 RUTIN</option>
            </select>
            <select data-cl-filter-st="1">
              <option value="ACTIVE" ${clState.filterStatus === 'ACTIVE' ? 'selected' : ''}>Aktif (Belum Selesai)</option>
              <option value="ALL" ${clState.filterStatus === 'ALL' ? 'selected' : ''}>Semua Status</option>
              <option value="NEW" ${clState.filterStatus === 'NEW' ? 'selected' : ''}>Menunggu Verifikasi</option>
              <option value="ESCALATED" ${clState.filterStatus === 'ESCALATED' ? 'selected' : ''}>🚨 Eskalasi SLA</option>
              <option value="ACKNOWLEDGED" ${clState.filterStatus === 'ACKNOWLEDGED' ? 'selected' : ''}>Diverifikasi</option>
              <option value="CLARIFY" ${clState.filterStatus === 'CLARIFY' ? 'selected' : ''}>Klarifikasi TBaK</option>
              <option value="DONE" ${clState.filterStatus === 'DONE' ? 'selected' : ''}>✅ Selesai</option>
            </select>
            <input type="search" data-cl-search="1" value="${esc(clState.search)}" placeholder="Cari bed, DPJP, obat..." />
          </div>
        </div>

        <div class="cl-sync-meta">
          Sumber utama: <strong>CPPT DPJP RME/SIMRS</strong> (<code>simrs_cppt_instruksi.json</code>) • Pembaruan otomatis tiap 30 detik • Terakhir sinkron: <strong>${esc(clState.lastSyncWib)}</strong> • SLA Eskalasi: CITO 5 mnt | Urgent 15 mnt | Rutin 30 mnt.
        </div>

        <div class="cl-list">${cardsHtml}</div>
        ${modalHtml}
      </div>
    `;
  }

  function bindEvents(root) {
    root.querySelectorAll('[data-cl-ack]').forEach(btn => {
      btn.addEventListener('click', () => acknowledgeOrder(btn.dataset.clAck));
    });
    root.querySelectorAll('[data-cl-clarify]').forEach(btn => {
      btn.addEventListener('click', () => clarifyOrderTbak(btn.dataset.clClarify));
    });
    root.querySelectorAll('[data-cl-exec]').forEach(btn => {
      btn.addEventListener('click', () => executeOrderEmar(btn.dataset.clExec));
    });
    const syncBtn = root.querySelector('[data-cl-sync]');
    if (syncBtn) syncBtn.addEventListener('click', () => fetchSimrsCppt(true));

    const soundBtn = root.querySelector('[data-cl-toggle-sound]');
    if (soundBtn) soundBtn.addEventListener('click', () => { clState.soundEnabled = !clState.soundEnabled; notifyChange(); });

    const privBtn = root.querySelector('[data-cl-toggle-privacy]');
    if (privBtn) privBtn.addEventListener('click', () => { clState.privacyMode = !clState.privacyMode; notifyChange(); });

    const openModalBtn = root.querySelector('[data-cl-open-modal]');
    if (openModalBtn) openModalBtn.addEventListener('click', () => { clState.showCpoeModal = true; notifyChange(); });

    root.querySelectorAll('[data-cl-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => { clState.showCpoeModal = false; notifyChange(); });
    });

    const bedOnly = root.querySelector('[data-cl-bed-only]');
    if (bedOnly) bedOnly.addEventListener('change', () => { clState.filterBedOnly = bedOnly.checked; notifyChange(); });

    const fUrg = root.querySelector('[data-cl-filter-urg]');
    if (fUrg) fUrg.addEventListener('change', () => { clState.filterUrgency = fUrg.value; notifyChange(); });

    const fSt = root.querySelector('[data-cl-filter-st]');
    if (fSt) fSt.addEventListener('change', () => { clState.filterStatus = fSt.value; notifyChange(); });

    const searchEl = root.querySelector('[data-cl-search]');
    if (searchEl) searchEl.addEventListener('input', () => { clState.search = searchEl.value; notifyChange(); });

    const cpoeForm = root.querySelector('#clCpoeForm');
    if (cpoeForm) {
      cpoeForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(cpoeForm);
        addStructuredCpoeOrder({
          bed: fd.get('bed'),
          patientName: fd.get('patientName'),
          dpjp: fd.get('dpjp'),
          category: fd.get('category'),
          urgency: fd.get('urgency'),
          allergyNote: fd.get('allergyNote'),
          itemName: fd.get('itemName'),
          dose: fd.get('dose'),
          route: fd.get('route'),
          freq: fd.get('freq'),
          notes: fd.get('notes')
        });
      });
    }
  }

  function startTimers() {
    if (!clState.pollTimer) {
      clState.pollTimer = setInterval(() => fetchSimrsCppt(false), POLL_INTERVAL_MS);
    }
    if (!clState.tickTimer) {
      clState.tickTimer = setInterval(() => {
        // Update live SLA timer text in-place without full re-render
        document.querySelectorAll('[data-cl-timer-id]').forEach((el) => {
          const id = el.getAttribute('data-cl-timer-id');
          const o = clState.orders.find(x => x.id === id);
          if (!o || o.state.status !== 'NEW') return;
          const slaMin = SLA_MINUTES[o.urgency] || 30;
          const over = isEscalated(o);
          el.textContent = `⏱️ ${formatDuration(getElapsedSec(o))} / SLA ${slaMin} mnt`;
          el.classList.toggle('cl-timer--over', over);
        });
        checkAudioAlerts();
      }, 1000);
    }
  }

  function init(onChange) {
    clState.onChangeCallback = onChange;
    loadLocal();
    startTimers();
    fetchSimrsCppt(false);
  }

  window.KakapClosedLoopCpoe = {
    init,
    fetchSimrsCppt,
    renderTopAlertStrip,
    renderTabHtml,
    bindEvents,
    getMetrics
  };
})(window);
