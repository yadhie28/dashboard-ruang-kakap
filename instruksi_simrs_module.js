/**
 * Modul Adopsi Pola Pencatatan Instruksi & Tugas Klinis:
 *   1. Pola SIMRS Khanza & Standar RME Kemenkes (CPPT SOAP, TBAK 24 jam, Verifikasi DPJP, Delegasi Shift)
 *   2. Pola Bahmni / OpenMRS (Order Entry -> Ward Task Matrix, Quick-Action Held/Skipped, Alert Perubahan Order)
 *   3. Perbandingan Efektivitas & Efisiensi untuk Ruang Kakap
 *
 * Penyimpanan lokal di browser PC nurse station (localStorage), tidak mengubah data sensus spreadsheet.
 */
(function () {
  'use strict';

  const STORAGE_KEY_KHANZA = 'kakap_simrs_khanza_cppt_v1';
  const STORAGE_KEY_BAHMNI = 'kakap_simrs_bahmni_orders_v1';
  const STORAGE_KEY_SIMRS_EXEC = 'kakap_simrs_cppt_exec_v1';

  const state = {
    mode: 'auto', // 'auto' | 'khanza' | 'bahmni' | 'compare'
    khanzaRecords: [],
    bahmniOrders: [],
    simrsData: null,
    simrsLoading: false,
    simrsExecMap: {},
    simrsFilterRole: 'dokter', // 'dokter' | 'all'
    loaded: false,
    filterSearch: '',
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
      const k = localStorage.getItem(STORAGE_KEY_KHANZA);
      const b = localStorage.getItem(STORAGE_KEY_BAHMNI);
      const ex = localStorage.getItem(STORAGE_KEY_SIMRS_EXEC);
      if (k) state.khanzaRecords = JSON.parse(k);
      if (b) state.bahmniOrders = JSON.parse(b);
      if (ex) state.simrsExecMap = JSON.parse(ex);
    } catch {
      state.khanzaRecords = [];
      state.bahmniOrders = [];
      state.simrsExecMap = {};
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

  function saveSimrsExec() {
    try { localStorage.setItem(STORAGE_KEY_SIMRS_EXEC, JSON.stringify(state.simrsExecMap)); } catch {}
  }

  function saveKhanza() {
    try { localStorage.setItem(STORAGE_KEY_KHANZA, JSON.stringify(state.khanzaRecords)); } catch {}
  }

  function saveBahmni() {
    try { localStorage.setItem(STORAGE_KEY_BAHMNI, JSON.stringify(state.bahmniOrders)); } catch {}
  }

  function isClinicalUnlocked() {
    return !window.KakapPortalAuth || typeof window.KakapPortalAuth.isUnlocked !== 'function' || window.KakapPortalAuth.isUnlocked();
  }

  function getActivePatients() {
    const data = window.__KAKAP_DATA__;
    if (!data || !data.recentDays) return [];
    const dates = Object.keys(data.recentDays).sort();
    if (!dates.length) return [];
    const latest = data.recentDays[dates[dates.length - 1]];
    const pts = (latest && latest.patients) ? latest.patients : [];
    const unlocked = isClinicalUnlocked();
    return pts
      .filter((p) => !p.isDischargedToday && !p.dischargeType)
      .map((p) => ({
        bed: String(p.bed || p.noBed || '-'),
        name: unlocked ? String(p.name || p.nama || 'Pasien') : `Pasien Bed ${p.bed || '-'}`,
        mrNo: unlocked ? String(p.mrNo || p.noMr || '-') : 'Terkunci',
        dpjp: String(p.dpjp || '-'),
      }));
  }

  function buildScheduleSlots(freq) {
    if (freq === 'Tiap 4 Jam') return ['06:00', '10:00', '14:00', '18:00', '22:00', '02:00'];
    if (freq === 'Tiap 6 Jam') return ['06:00', '12:00', '18:00', '00:00'];
    if (freq === 'Tiap 8 Jam') return ['06:00', '14:00', '22:00'];
    if (freq === 'Tiap Shift') return ['Pagi (08:00)', 'Sore (15:00)', 'Malam (22:00)'];
    if (freq === 'PRN') return ['PRN (Bila Perlu)'];
    return ['Segera (STAT)'];
  }

  function seedDemoData() {
    const pts = getActivePatients();
    const p1 = pts[0] || { bed: '1.1', name: 'Contoh Pasien A', mrNo: '00000001', dpjp: 'dr. DPJP Sp.PD' };
    const p2 = pts[1] || { bed: '2.3', name: 'Contoh Pasien B', mrNo: '00000002', dpjp: 'dr. DPJP Sp.S' };

    if (!state.khanzaRecords.length) {
      state.khanzaRecords = [
        {
          id: 'kh_' + Date.now() + '_1',
          createdAt: nowWibStr(),
          createdMs: Date.now() - 3 * 3600 * 1000,
          bed: p1.bed,
          patientName: p1.name,
          profesi: 'DPJP',
          metode: 'Lisan/Telepon (TBAK)',
          s: 'Pasien mengeluh sesak berkurang, batuk masih ada.',
          o: 'TD 130/80, N 88x/m, RR 22x/m, SpO2 97% NK 3 lpm.',
          a: 'Observasi perbaikan klinis respirasi.',
          p: 'Lanjut Ceftriaxone 2x1g IV, cek ulang elektrolit & DPL besok pagi, titrasi O2 bila SpO2 >= 96%.',
          delegasiShift: 'Shift Pagi & Sore',
          perawatEksekusi: 'PPJA Tim I',
          executed: true,
          executedAt: nowWibStr(),
          verifiedDpjp: false,
          verifiedAt: '',
          isDemo: true,
        },
        {
          id: 'kh_' + Date.now() + '_2',
          createdAt: nowWibStr(),
          createdMs: Date.now() - 8 * 3600 * 1000,
          bed: p2.bed,
          patientName: p2.name,
          profesi: 'PPJA',
          metode: 'Tertulis CPPT',
          s: 'Pasien post mobilisasi miring kanan-kiri.',
          o: 'Skala nyeri 2/10, IV line paten tanpa tanda flebitis.',
          a: 'Risiko infeksi terpantau.',
          p: 'Pertahankan rawat luka steril, pantau balans cairan per shift.',
          delegasiShift: 'Shift Malam',
          perawatEksekusi: 'Perawat Pelaksana',
          executed: false,
          executedAt: '',
          verifiedDpjp: true,
          verifiedAt: nowWibStr(),
          isDemo: true,
        },
      ];
      saveKhanza();
    }

    if (!state.bahmniOrders.length) {
      state.bahmniOrders = [
        {
          id: 'bh_' + Date.now() + '_1',
          createdAt: nowWibStr(),
          bed: p1.bed,
          patientName: p1.name,
          kategori: 'Obat / Injeksi',
          orderName: 'Ceftriaxone 1g IV',
          frekuensi: 'Tiap 12 Jam / Shift',
          catatan: 'Berikan pelan 15 menit, pantau reaksi alergi',
          orderState: 'active', // 'active' | 'modified' | 'cancelled'
          slots: [
            { id: 's1', label: '08:00', status: 'Diberikan', reason: '', at: nowWibStr() },
            { id: 's2', label: '20:00', status: 'Pending', reason: '', at: '' },
          ],
          isDemo: true,
        },
        {
          id: 'bh_' + Date.now() + '_2',
          createdAt: nowWibStr(),
          bed: p2.bed,
          patientName: p2.name,
          kategori: 'TTV / Observasi',
          orderName: 'Pantau TTV & SpO2 + Balans Cairan',
          frekuensi: 'Tiap 6 Jam',
          catatan: 'Lapor DPJP jika SpO2 < 94%',
          orderState: 'modified',
          slots: [
            { id: 's1', label: '06:00', status: 'Diberikan', reason: '', at: nowWibStr() },
            { id: 's2', label: '12:00', status: 'Ditunda (Held)', reason: 'Pasien sedang menjalani pemeriksaan radiologi', at: nowWibStr() },
            { id: 's3', label: '18:00', status: 'Pending', reason: '', at: '' },
            { id: 's4', label: '00:00', status: 'Pending', reason: '', at: '' },
          ],
          isDemo: true,
        },
      ];
      saveBahmni();
    }
  }

  function switchMode(newMode) {
    state.mode = newMode;
    render();
  }

  function renderPatientOptions() {
    const pts = getActivePatients();
    if (!pts.length) {
      return '<option value="Bed 1.1|Pasien Simulasi">Bed 1.1 — Pasien Simulasi</option>';
    }
    return pts.map((p) => `<option value="${esc(p.bed)}|${esc(p.name)}">Bed ${esc(p.bed)} — ${esc(p.name)} (${esc(p.dpjp)})</option>`).join('');
  }

  function getSimrsFlatEntries() {
    const pts = state.simrsData?.patients || [];
    const activePts = getActivePatients();
    const byBed = new Map(activePts.map((p) => [p.bed, p]));
    const rows = [];
    pts.forEach((p) => {
      const localPt = byBed.get(p.bed);
      const displayName = localPt ? localPt.name : `Pasien Bed ${p.bed || '-'}`;
      (p.cppt || []).forEach((c) => {
        const isDoc = /dokter/i.test(String(c.jenisPegawai || ''));
        if (state.simrsFilterRole === 'dokter' && !isDoc) return;
        const det = c.detail || {};
        const hay = `${p.bed} ${displayName} ${p.dpjp} ${c.pemeriksa} ${c.jenisPegawai} ${det.planning || ''} ${det.asesmen || ''} ${c.subjekRingkas || ''}`.toLowerCase();
        if (state.filterSearch.trim() && !hay.includes(state.filterSearch.trim().toLowerCase())) return;
        rows.push({
          id: String(c.idCPPT || `${p.bed}_${c.tglCPPT}`),
          bed: p.bed || '-',
          patientName: displayName,
          dpjp: p.dpjp || '-',
          tglCPPT: c.tglCPPT || '-',
          pemeriksa: c.pemeriksa || '-',
          jenisPegawai: c.jenisPegawai || '-',
          isDoc,
          statusVerifikasi: Number(c.statusVerifikasi || 0),
          subjek: det.subjek || c.subjekRingkas || '',
          objek: det.objek || '',
          asesmen: det.asesmen || '',
          planning: det.planning || '',
          verifikasiText: det.verifikasi || (Number(c.statusVerifikasi) === 1 ? 'SUDAH DI VERIFIKASI' : 'BELUM DI VERIFIKASI'),
        });
      });
    });
    return rows;
  }

  function renderSimrsCpptSection() {
    if (state.simrsLoading && !state.simrsData) {
      return `<div class="panel-card" style="padding:14px;margin-bottom:14px;color:var(--text-secondary);">Memuat data CPPT &amp; Instruksi Dokter dari SIMRS (simrs_cppt_instruksi.json)...</div>`;
    }
    if (!state.simrsData) return '';
    const rows = getSimrsFlatEntries();
    const fetchedAt = state.simrsData.fetchedAt ? String(state.simrsData.fetchedAt).slice(0, 16).replace('T', ' ') + ' UTC' : '—';
    return `
      <div class="panel-card" style="padding:14px 16px;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <div>
            <h4 style="margin:0 0 2px;font-size:0.96rem;">Data Nyata SIMRS Rawat Inap (192.168.234.100) — ${state.simrsData.totalPatients || 0} Pasien Aktif</h4>
            <div style="font-size:0.78rem;color:var(--text-secondary);">Ditarik: ${esc(fetchedAt)} • Menampilkan ${rows.length} entri CPPT (Identitas pasien disamarkan sesuai UU PDP)</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm ${state.simrsFilterRole === 'dokter' ? 'btn-primary' : 'btn-secondary'}" data-simrs-role="dokter">Instruksi Dokter / DPJP</button>
            <button type="button" class="btn btn-sm ${state.simrsFilterRole === 'all' ? 'btn-primary' : 'btn-secondary'}" data-simrs-role="all">Semua PPA</button>
          </div>
        </div>
        <div style="overflow-x:auto;max-height:460px;overflow-y:auto;">
          <table class="data-table" style="width:100%;font-size:0.82rem;">
            <thead>
              <tr>
                <th>Bed &amp; Waktu</th>
                <th>PPA / Pemeriksa</th>
                <th>Ringkasan CPPT &amp; Instruksi Dokter (Planning)</th>
                <th>Verifikasi SIMRS</th>
                <th>Tindak Lanjut Perawat</th>
              </tr>
            </thead>
            <tbody>
              ${rows.length ? rows.map((r) => {
                const execInfo = state.simrsExecMap[r.id];
                return `
                  <tr>
                    <td style="white-space:nowrap;">
                      <strong>Bed ${esc(r.bed)}</strong><br>
                      <span style="font-size:0.76rem;">${esc(r.patientName)}</span><br>
                      <span style="font-size:0.72rem;color:var(--text-secondary);">${esc(r.tglCPPT)}</span>
                    </td>
                    <td>
                      <span class="badge ${r.isDoc ? 'badge-primary' : 'badge-outline'}">${esc(r.jenisPegawai)}</span><br>
                      <span style="font-size:0.78rem;font-weight:600;">${esc(r.pemeriksa)}</span>
                    </td>
                    <td style="min-width:280px;">
                      ${r.subjek ? `<div style="font-size:0.78rem;"><strong>S:</strong> ${esc(r.subjek.slice(0, 180))}</div>` : ''}
                      ${r.asesmen ? `<div style="font-size:0.78rem;"><strong>A:</strong> ${esc(r.asesmen.slice(0, 160))}</div>` : ''}
                      ${r.planning ? `<div style="margin-top:4px;padding:6px 8px;border-radius:6px;background:var(--bg-muted);border-left:3px solid #0284c7;"><strong>P / Instruksi:</strong> ${esc(r.planning)}</div>` : '<div style="font-size:0.76rem;color:var(--text-secondary);font-style:italic;">(Rincian planning tidak terlampir)</div>'}
                    </td>
                    <td>
                      <span class="badge badge-outline" style="color:${r.statusVerifikasi === 1 ? '#059669' : '#d97706'};">${esc(r.verifikasiText)}</span>
                    </td>
                    <td style="white-space:nowrap;">
                      <div style="display:flex;flex-direction:column;gap:4px;">
                        <button type="button" class="btn btn-sm ${execInfo ? 'btn-primary' : 'btn-secondary'}" data-simrs-exec="${esc(r.id)}">
                          ${execInfo ? '✅ Dikerjakan' : '⏳ Tandai Selesai'}
                        </button>
                        ${r.planning ? `<button type="button" class="btn btn-sm btn-secondary" data-simrs-to-bahmni="${esc(r.id)}" title="Pindahkan instruksi ini ke Ward Task Matrix (Pola Bahmni)">⚡ Ke Task Matrix</button>` : ''}
                      </div>
                    </td>
                  </tr>`;
              }).join('') : `<tr><td colspan="5" style="text-align:center;padding:1.2rem;color:var(--text-secondary);">Tidak ada entri CPPT SIMRS yang cocok dengan filter.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function renderKhanzaView() {
    const recs = state.khanzaRecords.filter((r) => {
      if (!state.filterSearch.trim()) return true;
      const q = state.filterSearch.toLowerCase();
      return `${r.bed} ${r.patientName} ${r.p} ${r.profesi} ${r.metode}`.toLowerCase().includes(q);
    });

    const unverifiedTbak = state.khanzaRecords.filter((r) => r.metode.includes('TBAK') && !r.verifiedDpjp).length;
    const pendingExec = state.khanzaRecords.filter((r) => !r.executed).length;

    return `
      <div class="panel-card" style="padding:16px 18px;margin-bottom:14px;border-left:4px solid #0284c7;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;">
          <div>
            <h3 style="margin:0 0 4px;font-size:1.05rem;">Pola 1: SIMRS Khanza &amp; Standar RME Kemenkes (CPPT • TBAK • Verifikasi DPJP)</h3>
            <p style="margin:0;font-size:0.83rem;color:var(--text-secondary);">
              Berbasis catatan perkembangan terintegrasi (SOAP), penanda komunikasi efektif <strong>TBAK 1×24 jam</strong>, delegasi PPJA ke Perawat Pelaksana, dan tombol verifikasi DPJP.
            </p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <span class="badge badge-outline">TBAK Belum Verifikasi: <strong style="color:#d97706;">${unverifiedTbak}</strong></span>
            <span class="badge badge-outline">Delegasi Belum Eksekusi: <strong>${pendingExec}</strong></span>
            <button type="button" class="btn btn-sm btn-secondary" id="btnSeedSimrsDemo">Muat Contoh Kasus</button>
          </div>
        </div>
      </div>

      <div class="panel-card" style="padding:14px 16px;margin-bottom:14px;">
        <h4 style="margin:0 0 10px;font-size:0.95rem;">+ Catat CPPT &amp; Instruksi PPA Baru</h4>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;margin-bottom:10px;">
          <select id="khPatient" style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
            ${renderPatientOptions()}
          </select>
          <select id="khProfesi" style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
            <option value="DPJP">Profesi: DPJP (Dokter)</option>
            <option value="PPJA">Profesi: PPJA (Perawat Primer)</option>
            <option value="Perawat Pelaksana">Profesi: Perawat Pelaksana</option>
            <option value="Apoteker">Profesi: Apoteker (Farmasi)</option>
            <option value="Ahli Gizi">Profesi: Ahli Gizi</option>
          </select>
          <select id="khMetode" style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
            <option value="Tertulis CPPT">Metode: Tertulis di CPPT</option>
            <option value="Lisan/Telepon (TBAK)">Metode: Lisan/Telepon (TBAK 24 Jam)</option>
          </select>
          <select id="khShift" style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
            <option value="Shift Pagi">Delegasi: Shift Pagi</option>
            <option value="Shift Sore">Delegasi: Shift Sore</option>
            <option value="Shift Malam">Delegasi: Shift Malam</option>
          </select>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-bottom:10px;">
          <input type="text" id="khS" placeholder="S (Subjektif / Keluhan)..." style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
          <input type="text" id="khO" placeholder="O (Objektif / TTV / Lab)..." style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
          <input type="text" id="khA" placeholder="A (Asesmen / Diagnosis)..." style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
          <input type="text" id="khP" placeholder="P / Instruksi PPA (Wajib diisi)..." style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <input type="text" id="simrsSearchInput" value="${esc(state.filterSearch)}" placeholder="Cari bed, pasien, atau isi instruksi..." style="min-width:240px;padding:6px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.83rem;">
          <button type="button" class="btn btn-sm btn-primary" id="btnAddKhanza">Simpan ke CPPT</button>
        </div>
      </div>

      <div class="panel-card" style="overflow-x:auto;padding:12px;">
        <table class="data-table" style="width:100%;font-size:0.83rem;">
          <thead>
            <tr>
              <th>Waktu &amp; Bed</th>
              <th>PPA &amp; Metode</th>
              <th>Catatan SOAP &amp; Instruksi PPA</th>
              <th>Delegasi &amp; Eksekusi Perawat</th>
              <th>Verifikasi DPJP</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            ${recs.length ? recs.map((r) => {
              const isTbak = r.metode.includes('TBAK');
              const hoursLeft = Math.max(0, Math.round(24 - (Date.now() - (r.createdMs || Date.now())) / 3600000));
              return `
                <tr>
                  <td style="white-space:nowrap;">
                    <strong>Bed ${esc(r.bed)}</strong><br>
                    <span style="font-size:0.78rem;">${esc(r.patientName)}</span><br>
                    <span style="font-size:0.73rem;color:var(--text-secondary);">${esc(r.createdAt)}</span>
                  </td>
                  <td>
                    <span class="badge badge-primary">${esc(r.profesi)}</span><br>
                    <span style="display:inline-block;margin-top:4px;font-size:0.74rem;padding:2px 6px;border-radius:6px;background:${isTbak ? 'rgba(245,158,11,0.16)' : 'var(--bg-muted)'};color:${isTbak ? '#d97706' : 'var(--text-secondary)'};font-weight:600;">
                      ${esc(r.metode)}
                    </span>
                    ${isTbak && !r.verifiedDpjp ? `<div style="font-size:0.71rem;color:#dc2626;margin-top:2px;">Batas TBAK: ~${hoursLeft} jam lagi</div>` : ''}
                  </td>
                  <td style="min-width:260px;">
                    ${r.s ? `<div><strong>S:</strong> ${esc(r.s)}</div>` : ''}
                    ${r.o ? `<div><strong>O:</strong> ${esc(r.o)}</div>` : ''}
                    ${r.a ? `<div><strong>A:</strong> ${esc(r.a)}</div>` : ''}
                    <div style="margin-top:3px;padding:4px 8px;border-radius:6px;background:var(--bg-muted);"><strong>P / Instruksi:</strong> ${esc(r.p)}</div>
                  </td>
                  <td>
                    <div style="font-size:0.78rem;color:var(--text-secondary);margin-bottom:4px;">${esc(r.delegasiShift)}</div>
                    <button type="button" class="btn btn-sm ${r.executed ? 'btn-primary' : 'btn-secondary'}" data-kh-exec="${esc(r.id)}">
                      ${r.executed ? '✅ Sudah Dikerjakan' : '⏳ Tandai Selesai'}
                    </button>
                    ${r.executedAt ? `<div style="font-size:0.7rem;color:#059669;margin-top:2px;">${esc(r.executedAt)}</div>` : ''}
                  </td>
                  <td>
                    <button type="button" class="btn btn-sm ${r.verifiedDpjp ? 'btn-primary' : 'btn-secondary'}" data-kh-verify="${esc(r.id)}">
                      ${r.verifiedDpjp ? '✔ Terverifikasi DPJP' : '✍ Verifikasi DPJP'}
                    </button>
                    ${r.verifiedAt ? `<div style="font-size:0.7rem;color:#059669;margin-top:2px;">${esc(r.verifiedAt)}</div>` : ''}
                  </td>
                  <td>
                    <button type="button" class="btn btn-sm btn-secondary" data-kh-del="${esc(r.id)}" title="Hapus entri">✕</button>
                  </td>
                </tr>`;
            }).join('') : `<tr><td colspan="6" style="text-align:center;padding:1.5rem;color:var(--text-secondary);">Belum ada catatan CPPT/Instruksi. Klik "Muat Contoh Kasus" atau tambah entri baru.</td></tr>`}
          </tbody>
        </table>
      </div>
      ${renderSimrsCpptSection()}`;
  }

  function renderBahmniView() {
    const orders = state.bahmniOrders.filter((o) => {
      if (!state.filterSearch.trim()) return true;
      const q = state.filterSearch.toLowerCase();
      return `${o.bed} ${o.patientName} ${o.orderName} ${o.kategori}`.toLowerCase().includes(q);
    });

    const totalSlots = state.bahmniOrders.reduce((acc, o) => acc + (o.slots || []).length, 0);
    const pendingSlots = state.bahmniOrders.reduce((acc, o) => acc + (o.slots || []).filter((s) => s.status === 'Pending').length, 0);
    const alertOrders = state.bahmniOrders.filter((o) => o.orderState !== 'active').length;

    return `
      <div class="panel-card" style="padding:16px 18px;margin-bottom:14px;border-left:4px solid #7c3aed;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;">
          <div>
            <h3 style="margin:0 0 4px;font-size:1.05rem;">Pola 2: Bahmni / OpenMRS (Order Entry → Ward Task Matrix &amp; Quick-Action)</h3>
            <p style="margin:0;font-size:0.83rem;color:var(--text-secondary);">
              Instruksi dokter/order langsung dipecah menjadi <strong>slot tugas berjadwal per bed</strong> dengan aksi cepat (<em>Diberikan / Ditunda / Tidak Diberikan + alasan</em>) dan <strong>peringatan perubahan order</strong>.
            </p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <span class="badge badge-outline">Slot Pending: <strong style="color:#d97706;">${pendingSlots}/${totalSlots}</strong></span>
            <span class="badge badge-outline">Alert Perubahan Order: <strong style="color:#dc2626;">${alertOrders}</strong></span>
            <button type="button" class="btn btn-sm btn-secondary" id="btnSeedSimrsDemo">Muat Contoh Kasus</button>
          </div>
        </div>
      </div>

      <div class="panel-card" style="padding:14px 16px;margin-bottom:14px;">
        <h4 style="margin:0 0 10px;font-size:0.95rem;">+ Order Entry Baru (Otomatis Dijadwalkan ke Matrix Perawat)</h4>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;margin-bottom:10px;">
          <select id="bhPatient" style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
            ${renderPatientOptions()}
          </select>
          <select id="bhKategori" style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
            <option value="Obat / Injeksi">Obat / Injeksi (e-MAR)</option>
            <option value="TTV / Observasi">TTV / Observasi Khusus</option>
            <option value="Lab / Penunjang">Lab / Radiologi</option>
            <option value="Tindakan Keperawatan">Tindakan Keperawatan</option>
          </select>
          <select id="bhFreq" style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
            <option value="Sekali (STAT)">Sekali (STAT / Segera)</option>
            <option value="Tiap Shift">Tiap Shift (Pagi, Sore, Malam)</option>
            <option value="Tiap 8 Jam">Tiap 8 Jam (06, 14, 22)</option>
            <option value="Tiap 6 Jam">Tiap 6 Jam (06, 12, 18, 00)</option>
            <option value="Tiap 4 Jam">Tiap 4 Jam</option>
            <option value="PRN">PRN (Bila Perlu)</option>
          </select>
        </div>
        <div style="display:grid;grid-template-columns:2fr 2fr auto;gap:8px;align-items:center;">
          <input type="text" id="bhOrderName" placeholder="Nama obat / tindakan / instruksi..." style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
          <input type="text" id="bhNote" placeholder="Catatan / syarat khusus (opsional)..." style="padding:7px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
          <button type="button" class="btn btn-sm btn-primary" id="btnAddBahmni">Jadwalkan Order</button>
        </div>
      </div>

      <div style="margin-bottom:10px;">
        <input type="text" id="simrsSearchInput" value="${esc(state.filterSearch)}" placeholder="Cari bed, pasien, atau nama order..." style="min-width:260px;padding:6px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.83rem;">
      </div>

      ${orders.length ? orders.map((o) => {
        const alertBanner = o.orderState === 'modified'
          ? '<span style="padding:2px 8px;border-radius:6px;background:#fef3c7;color:#92400e;font-size:0.74rem;font-weight:700;">⚠ ORDER DIUBAH DOKTER — CEK ULANG DOSIS/INSTRUKSI</span>'
          : (o.orderState === 'cancelled'
            ? '<span style="padding:2px 8px;border-radius:6px;background:#fee2e2;color:#991b1b;font-size:0.74rem;font-weight:700;">⛔ ORDER DIBATALKAN — JANGAN EKSEKUSI</span>'
            : '');
        return `
          <div class="panel-card" style="padding:14px 16px;margin-bottom:12px;border-left:4px solid ${o.orderState === 'cancelled' ? '#dc2626' : (o.orderState === 'modified' ? '#d97706' : '#059669')};">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
              <div>
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong>Bed ${esc(o.bed)} — ${esc(o.patientName)}</strong>
                  <span class="badge badge-outline">${esc(o.kategori)}</span>
                  <span class="badge badge-primary">${esc(o.frekuensi)}</span>
                  ${alertBanner}
                </div>
                <div style="font-size:0.95rem;font-weight:700;margin-top:4px;${o.orderState === 'cancelled' ? 'text-decoration:line-through;opacity:0.7;' : ''}">${esc(o.orderName)}</div>
                ${o.catatan ? `<div style="font-size:0.8rem;color:var(--text-secondary);">Catatan: ${esc(o.catatan)}</div>` : ''}
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-sm btn-secondary" data-bh-state="${esc(o.id)}|modified">Simulasi Ubah Order</button>
                <button type="button" class="btn btn-sm btn-secondary" data-bh-state="${esc(o.id)}|cancelled">Batalkan</button>
                <button type="button" class="btn btn-sm btn-secondary" data-bh-del="${esc(o.id)}">✕</button>
              </div>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px;">
              ${(o.slots || []).map((s) => {
                let bg = 'var(--bg-muted)';
                let border = 'var(--border-color)';
                if (s.status === 'Diberikan') { bg = 'rgba(16,185,129,0.12)'; border = '#10b981'; }
                else if (s.status.includes('Ditunda')) { bg = 'rgba(245,158,11,0.14)'; border = '#f59e0b'; }
                else if (s.status.includes('Tidak')) { bg = 'rgba(239,68,68,0.12)'; border = '#ef4444'; }
                return `
                  <div style="padding:10px;border-radius:8px;border:1px solid ${border};background:${bg};">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                      <strong style="font-size:0.84rem;">⏰ ${esc(s.label)}</strong>
                      <span style="font-size:0.75rem;font-weight:700;">${esc(s.status)}</span>
                    </div>
                    ${s.reason ? `<div style="font-size:0.74rem;color:var(--text-secondary);margin-bottom:6px;">Alasan: ${esc(s.reason)}</div>` : ''}
                    <div style="display:flex;gap:4px;flex-wrap:wrap;">
                      <button type="button" class="btn btn-sm btn-primary" style="padding:3px 7px;font-size:0.72rem;" data-bh-slot="${esc(o.id)}|${esc(s.id)}|Diberikan">✓ Berikan</button>
                      <button type="button" class="btn btn-sm btn-secondary" style="padding:3px 7px;font-size:0.72rem;" data-bh-slot="${esc(o.id)}|${esc(s.id)}|Ditunda (Held)">⏸ Tunda</button>
                      <button type="button" class="btn btn-sm btn-secondary" style="padding:3px 7px;font-size:0.72rem;" data-bh-slot="${esc(o.id)}|${esc(s.id)}|Tidak Diberikan">✕ Lewati</button>
                    </div>
                  </div>`;
              }).join('')}
            </div>
          </div>`;
      }).join('') : `<div class="panel-card" style="padding:1.5rem;text-align:center;color:var(--text-secondary);">Belum ada order terjadwal. Klik "Muat Contoh Kasus" atau buat order baru di atas.</div>`}`;
  }

  function renderCompareView() {
    return `
      <div class="panel-card" style="padding:16px 18px;margin-bottom:14px;border-left:4px solid #059669;">
        <h3 style="margin:0 0 6px;font-size:1.05rem;">Perbandingan Efektivitas &amp; Efisiensi: SIMRS Khanza / RME Kemenkes vs Bahmni / OpenMRS</h3>
        <p style="margin:0;font-size:0.84rem;color:var(--text-secondary);">
          Evaluasi langsung berdasarkan alur kerja perawat Ruang Kakap (41 bed, 3 shift, integrasi CPPT &amp; sensus harian).
        </p>
      </div>

      <div class="panel-card" style="overflow-x:auto;padding:14px;margin-bottom:14px;">
        <table class="data-table" style="width:100%;font-size:0.84rem;">
          <thead>
            <tr>
              <th>Kriteria Evaluasi</th>
              <th>Pola 1: SIMRS Khanza / RME Kemenkes (CPPT-Sentris)</th>
              <th>Pola 2: Bahmni / OpenMRS (Order &amp; Task-Matrix Sentris)</th>
              <th>Lebih Unggul</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Efisiensi Input &amp; Adaptasi Staf</strong></td>
              <td>Tinggi di RS Indonesia karena format <code>S-O-A-P</code> sudah familiar bagi perawat dan dokter.</td>
              <td>Membutuhkan pemecahan order terstruktur (dosis, frekuensi, rute) saat input awal.</td>
              <td><span class="badge badge-primary">Khanza / RME</span></td>
            </tr>
            <tr>
              <td><strong>Efektivitas Mencegah Tugas Terlewat Antar-Shift</strong></td>
              <td>Sedang — instruksi sering tenggelam dalam paragraf teks panjang CPPT sehingga rawan terlewat saat operan.</td>
              <td><strong>Sangat Tinggi</strong> — instruksi berkala otomatis menjadi daftar tugas berjadwal per jam/shift dengan status <em>Pending / Held / Done</em>.</td>
              <td><span class="badge badge-primary">Bahmni / OpenMRS</span></td>
            </tr>
            <tr>
              <td><strong>Kepatuhan Akreditasi &amp; Regulasi RI</strong></td>
              <td><strong>Sangat Tinggi</strong> — memiliki alur resmi <strong>TBAK 1×24 jam</strong>, verifikasi DPJP, dan bukti kolaborasi antar-PPA.</td>
              <td>Tidak memiliki konsep TBAK/Verifikasi DPJP bawaan standar Kemenkes tanpa kustomisasi.</td>
              <td><span class="badge badge-primary">Khanza / RME</span></td>
            </tr>
            <tr>
              <td><strong>Keselamatan Saat Instruksi Berubah</strong></td>
              <td>Perawat harus membaca ulang CPPT terbaru untuk tahu apakah instruksi lama diubah atau dihentikan.</td>
              <td><strong>Sangat Tinggi</strong> — perubahan/pembatalan order langsung memunculkan <em>alert</em> di slot tugas perawat.</td>
              <td><span class="badge badge-primary">Bahmni / OpenMRS</span></td>
            </tr>
            <tr>
              <td><strong>Beban Klik Perawat di Nurse Station</strong></td>
              <td>Rendah untuk dokumentasi naratif, tetapi lambat untuk melacak status eksekusi per jam.</td>
              <td>Sangat cepat saat eksekusi (1 klik per slot jam), tetapi lebih banyak layar jika dipakai untuk narasi panjang.</td>
              <td><span class="badge badge-outline">Imbang (Tergantung Tugas)</span></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="panel-card" style="padding:16px 18px;">
        <h4 style="margin:0 0 8px;font-size:0.96rem;">Kesimpulan &amp; Rekomendasi untuk Ruang Kakap</h4>
        <ul style="margin:0;padding-left:18px;font-size:0.85rem;line-height:1.6;">
          <li><strong>Paling Efektif (Keselamatan &amp; Ketepatan Eksekusi):</strong> Pola <strong>Bahmni / OpenMRS</strong> lebih efektif mencegah instruksi terlewat antar-shift dan salah eksekusi saat order berubah, karena setiap instruksi dipecah menjadi slot waktu yang jelas.</li>
          <li><strong>Paling Efisien (Kepatuhan Hukum &amp; Kecepatan Dokumentasi Lokal):</strong> Pola <strong>SIMRS Khanza / RME Kemenkes</strong> lebih efisien untuk pelaporan legal/akreditasi RS Indonesia karena langsung menyatu dengan CPPT, TBAK, dan Verifikasi DPJP.</li>
          <li><strong>Model Terbaik (Hybrid di Dashboard Ruang Kakap):</strong> Gunakan <strong>CPPT + TBAK + Verifikasi DPJP (Pola Khanza)</strong> sebagai sumber legal pencatatan klinis, lalu turunkan instruksi berulang/berwaktu ke <strong>Ward Task Matrix (Pola Bahmni)</strong> untuk eksekusi cepat per shift oleh Perawat Pelaksana.</li>
        </ul>
      </div>`;
  }

  function render() {
    loadStorage();
    const hub = document.getElementById('simrsPatternHubRoot');
    const prRoot = document.getElementById('prTasksTabRoot');
    if (!hub) return;

    if (prRoot) {
      prRoot.style.display = state.mode === 'auto' ? 'block' : 'none';
    }

    const navHtml = `
      <div class="panel-card" style="padding:10px 14px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;">
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          <button type="button" class="btn btn-sm ${state.mode === 'auto' ? 'btn-primary' : 'btn-secondary'}" data-simrs-mode="auto">📋 Tugas Otomatis Sensus</button>
          <button type="button" class="btn btn-sm ${state.mode === 'khanza' ? 'btn-primary' : 'btn-secondary'}" data-simrs-mode="khanza">🏥 Pola SIMRS Khanza / RME (${state.khanzaRecords.length})</button>
          <button type="button" class="btn btn-sm ${state.mode === 'bahmni' ? 'btn-primary' : 'btn-secondary'}" data-simrs-mode="bahmni">⚡ Pola Bahmni / OpenMRS (${state.bahmniOrders.length})</button>
          <button type="button" class="btn btn-sm ${state.mode === 'compare' ? 'btn-primary' : 'btn-secondary'}" data-simrs-mode="compare">⚖️ Perbandingan Efektivitas</button>
        </div>
        <span style="font-size:0.76rem;color:var(--text-secondary);">Simpan lokal di browser PC ini</span>
      </div>`;

    let detailHtml = '';
    if (state.mode === 'khanza') detailHtml = renderKhanzaView();
    else if (state.mode === 'bahmni') detailHtml = renderBahmniView();
    else if (state.mode === 'compare') detailHtml = renderCompareView();

    hub.innerHTML = navHtml + detailHtml;

    hub.querySelectorAll('[data-simrs-mode]').forEach((btn) => {
      btn.addEventListener('click', () => switchMode(btn.getAttribute('data-simrs-mode')));
    });

    const seedBtn = document.getElementById('btnSeedSimrsDemo');
    if (seedBtn) {
      seedBtn.addEventListener('click', () => {
        seedDemoData();
        render();
      });
    }

    const searchEl = document.getElementById('simrsSearchInput');
    if (searchEl) {
      searchEl.addEventListener('input', (e) => {
        state.filterSearch = e.target.value;
        render();
        const el = document.getElementById('simrsSearchInput');
        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      });
    }

    const addKh = document.getElementById('btnAddKhanza');
    if (addKh) {
      addKh.addEventListener('click', () => {
        const pVal = (document.getElementById('khPatient')?.value || '1.1|Pasien').split('|');
        const pText = (document.getElementById('khP')?.value || '').trim();
        if (!pText) { alert('Isi kolom P / Instruksi PPA terlebih dahulu.'); return; }
        state.khanzaRecords.unshift({
          id: 'kh_' + Date.now(),
          createdAt: nowWibStr(),
          createdMs: Date.now(),
          bed: pVal[0],
          patientName: pVal[1] || 'Pasien',
          profesi: document.getElementById('khProfesi')?.value || 'DPJP',
          metode: document.getElementById('khMetode')?.value || 'Tertulis CPPT',
          s: (document.getElementById('khS')?.value || '').trim(),
          o: (document.getElementById('khO')?.value || '').trim(),
          a: (document.getElementById('khA')?.value || '').trim(),
          p: pText,
          delegasiShift: document.getElementById('khShift')?.value || 'Shift Pagi',
          executed: false,
          executedAt: '',
          verifiedDpjp: false,
          verifiedAt: '',
        });
        saveKhanza();
        render();
      });
    }

    hub.querySelectorAll('[data-kh-exec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-kh-exec');
        const rec = state.khanzaRecords.find((r) => r.id === id);
        if (rec) {
          rec.executed = !rec.executed;
          rec.executedAt = rec.executed ? nowWibStr() : '';
          saveKhanza();
          render();
        }
      });
    });

    hub.querySelectorAll('[data-kh-verify]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-kh-verify');
        const rec = state.khanzaRecords.find((r) => r.id === id);
        if (rec) {
          rec.verifiedDpjp = !rec.verifiedDpjp;
          rec.verifiedAt = rec.verifiedDpjp ? nowWibStr() : '';
          saveKhanza();
          render();
        }
      });
    });

    hub.querySelectorAll('[data-kh-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-kh-del');
        state.khanzaRecords = state.khanzaRecords.filter((r) => r.id !== id);
        saveKhanza();
        render();
      });
    });

    const addBh = document.getElementById('btnAddBahmni');
    if (addBh) {
      addBh.addEventListener('click', () => {
        const pVal = (document.getElementById('bhPatient')?.value || '1.1|Pasien').split('|');
        const orderName = (document.getElementById('bhOrderName')?.value || '').trim();
        if (!orderName) { alert('Isi nama order / tindakan terlebih dahulu.'); return; }
        const freq = document.getElementById('bhFreq')?.value || 'Sekali (STAT)';
        const slots = buildScheduleSlots(freq).map((lbl, idx) => ({
          id: 's' + Date.now() + '_' + idx,
          label: lbl,
          status: 'Pending',
          reason: '',
          at: '',
        }));
        state.bahmniOrders.unshift({
          id: 'bh_' + Date.now(),
          createdAt: nowWibStr(),
          bed: pVal[0],
          patientName: pVal[1] || 'Pasien',
          kategori: document.getElementById('bhKategori')?.value || 'Obat / Injeksi',
          orderName,
          frekuensi: freq,
          catatan: (document.getElementById('bhNote')?.value || '').trim(),
          orderState: 'active',
          slots,
        });
        saveBahmni();
        render();
      });
    }

    hub.querySelectorAll('[data-bh-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [oid, sid, newStatus] = btn.getAttribute('data-bh-slot').split('|');
        const ord = state.bahmniOrders.find((o) => o.id === oid);
        const slot = ord?.slots?.find((s) => s.id === sid);
        if (!slot) return;
        let reason = '';
        if (newStatus === 'Ditunda (Held)' || newStatus === 'Tidak Diberikan') {
          reason = window.prompt(`Masukkan alasan "${newStatus}" untuk ${ord.orderName} (${slot.label}):`, slot.reason || '') || '';
          if (!reason.trim()) return;
        }
        slot.status = newStatus;
        slot.reason = reason.trim();
        slot.at = nowWibStr();
        saveBahmni();
        render();
      });
    });

    hub.querySelectorAll('[data-bh-state]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [oid, st] = btn.getAttribute('data-bh-state').split('|');
        const ord = state.bahmniOrders.find((o) => o.id === oid);
        if (ord) {
          ord.orderState = ord.orderState === st ? 'active' : st;
          saveBahmni();
          render();
        }
      });
    });

    hub.querySelectorAll('[data-bh-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const oid = btn.getAttribute('data-bh-del');
        state.bahmniOrders = state.bahmniOrders.filter((o) => o.id !== oid);
        saveBahmni();
        render();
      });
    });

    hub.querySelectorAll('[data-simrs-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.simrsFilterRole = btn.getAttribute('data-simrs-role') || 'dokter';
        render();
      });
    });

    hub.querySelectorAll('[data-simrs-exec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-simrs-exec');
        if (state.simrsExecMap[id]) delete state.simrsExecMap[id];
        else state.simrsExecMap[id] = nowWibStr();
        saveSimrsExec();
        render();
      });
    });

    hub.querySelectorAll('[data-simrs-to-bahmni]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-simrs-to-bahmni');
        const entry = getSimrsFlatEntries().find((r) => r.id === id);
        if (!entry) return;
        const slots = buildScheduleSlots('Tiap Shift').map((lbl, idx) => ({
          id: 's' + Date.now() + '_' + idx,
          label: lbl,
          status: 'Pending',
          reason: '',
          at: '',
        }));
        state.bahmniOrders.unshift({
          id: 'bh_simrs_' + Date.now(),
          createdAt: nowWibStr(),
          bed: entry.bed,
          patientName: entry.patientName,
          kategori: 'Instruksi Dokter (SIMRS)',
          orderName: entry.planning.slice(0, 220),
          frekuensi: 'Tiap Shift',
          catatan: `Dari CPPT ${entry.pemeriksa} (${entry.tglCPPT})`,
          orderState: 'active',
          slots,
        });
        saveBahmni();
        state.mode = 'bahmni';
        render();
      });
    });
  }

  window.KakapSimrsPatterns = {
    init: render,
    render,
    switchMode,
  };
})();
