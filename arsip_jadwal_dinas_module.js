/**
 * Modul Arsip Jadwal Dinas Perawat Ruang Kakap
 * RSUD dr. Soedarso Provinsi Kalimantan Barat
 */
(function (window, document) {
  'use strict';

  const DATA_URL = 'arsip_jadwal_dinas_data.json';

  const state = {
    initialized: false,
    loading: false,
    error: '',
    updatedAt: '',
    periods: [],
    selectedPeriodId: '',
    search: '',
    filterGroup: 'ALL',
    highlightDay: ''
  };

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function shiftBadgeStyle(code) {
    const c = String(code || '').trim().toUpperCase();
    switch (c) {
      case 'P':
        return 'background:#dbeafe;color:#1d4ed8;border:1px solid #93c5fd;';
      case 'S':
        return 'background:#fef3c7;color:#b45309;border:1px solid #fcd34d;';
      case 'M':
        return 'background:#ede9fe;color:#6d28d9;border:1px solid #c4b5fd;';
      case 'L':
        return 'background:#f1f5f9;color:#64748b;border:1px solid #cbd5e1;';
      case 'CB':
      case 'CT':
        return 'background:#dcfce7;color:#15803d;border:1px solid #86efac;';
      case 'LF':
        return 'background:#ffe4e6;color:#be123c;border:1px solid #fda4af;';
      case 'DL':
        return 'background:#cffafe;color:#0e7490;border:1px solid #67e8f9;';
      default:
        return c
          ? 'background:#f3f4f6;color:#374151;border:1px solid #d1d5db;'
          : 'background:transparent;color:#94a3b8;';
    }
  }

  function updateSidebarBadge() {
    const badge = document.getElementById('arsipJadwalDinasCountBadge');
    if (!badge) return;
    const count = state.periods.length;
    if (count > 0) {
      badge.textContent = `${count} Bln`;
      badge.style.display = 'inline-flex';
    }
  }

  function getSelectedPeriod() {
    if (!state.periods.length) return null;
    return state.periods.find(p => p.id === state.selectedPeriodId) || state.periods[0];
  }

  async function loadData(force = false) {
    if (state.loading) return;
    if (state.periods.length && !force) {
      render();
      return;
    }
    state.loading = true;
    state.error = '';
    render();
    try {
      const resp = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      state.updatedAt = json.updatedAt || '';
      state.periods = Array.isArray(json.periods) ? json.periods : [];
      if (state.periods.length && !state.periods.some(p => p.id === state.selectedPeriodId)) {
        state.selectedPeriodId = state.periods[0].id;
      }
    } catch (err) {
      state.error = `Gagal memuat arsip jadwal dinas (${err.message || 'error'}).`;
    } finally {
      state.loading = false;
      updateSidebarBadge();
      render();
    }
  }

  function getFilteredStaff(period) {
    if (!period || !Array.isArray(period.staff)) return [];
    const q = state.search.trim().toLowerCase();
    return period.staff.filter(st => {
      if (state.filterGroup !== 'ALL' && st.group !== state.filterGroup) return false;
      if (!q) return true;
      const hay = `${st.nama} ${st.nip} ${st.jabatan} ${st.gol}`.toLowerCase();
      return hay.includes(q);
    });
  }

  function printCurrentSchedule() {
    const period = getSelectedPeriod();
    if (!period) return;
    const rows = getFilteredStaff(period);
    const days = period.days || [];
    const thDays = days.map(d => `<th style="text-align:center;min-width:22px;">${d.day}<br><small>${esc(d.dow)}</small></th>`).join('');
    const bodyRows = rows.map(st => {
      const tds = st.shifts.map(sh => `<td style="text-align:center;font-weight:700;">${esc(sh || '-')}</td>`).join('');
      return `<tr>
        <td style="text-align:center;">${st.no}</td>
        <td style="white-space:nowrap;">${esc(st.nama)}</td>
        <td>${esc(st.jabatan || st.gol)}</td>
        ${tds}
        <td style="text-align:center;">${st.counts?.P || 0}</td>
        <td style="text-align:center;">${st.counts?.S || 0}</td>
        <td style="text-align:center;">${st.counts?.M || 0}</td>
        <td style="text-align:center;">${st.counts?.L || 0}</td>
      </tr>`;
    }).join('');

    const win = window.open('', '_blank');
    if (!win) return;
    win.document.write(`<!doctype html>
      <html><head><meta charset="utf-8"><title>Arsip Jadwal Dinas - ${esc(period.label)}</title>
      <style>
        @page { size: landscape; margin: 8mm; }
        body { font-family: system-ui, -apple-system, sans-serif; font-size: 9px; color: #111; }
        h2, p { margin: 2px 0; text-align: center; }
        table { width: 100%; border-collapse: collapse; margin-top: 8px; }
        th, td { border: 1px solid #333; padding: 2px 3px; }
        th { background: #f1f5f9; }
      </style></head>
      <body>
        <h2>${esc(period.title)}</h2>
        <p>${esc(period.subtitle)}</p>
        <p><strong>${esc(period.monthHeader || period.label)}</strong></p>
        <table>
          <thead><tr><th>NO</th><th>NAMA</th><th>JABATAN</th>${thDays}<th>P</th><th>S</th><th>M</th><th>L</th></tr></thead>
          <tbody>${bodyRows}</tbody>
        </table>
        <script>window.onload=function(){window.print();};</script>
      </body></html>`);
    win.document.close();
  }

  function render() {
    const container = document.getElementById('tabArsipJadwalDinas');
    if (!container) return;

    const period = getSelectedPeriod();
    const staffList = getFilteredStaff(period);
    const days = period ? (period.days || []) : [];

    let totalP = 0;
    let totalS = 0;
    let totalM = 0;
    let totalL = 0;
    staffList.forEach(st => {
      totalP += st.counts?.P || 0;
      totalS += st.counts?.S || 0;
      totalM += st.counts?.M || 0;
      totalL += st.counts?.L || 0;
    });

    const periodTabsHtml = state.periods.map(p => {
      const active = period && p.id === period.id;
      return `<button type="button" class="btn ${active ? 'btn-primary' : 'btn-secondary'} btn-sm ajd-period-btn" data-period-id="${esc(p.id)}" style="font-weight:${active ? '700' : '500'};">
        📅 ${esc(p.label)}
      </button>`;
    }).join('');

    const dayHeadersHtml = days.map(d => {
      const isWeekend = d.dow === 'MG' || d.dow === 'SB';
      const isHighlight = state.highlightDay && String(d.day) === String(state.highlightDay);
      const bg = isHighlight ? '#fef08a' : (isWeekend ? 'rgba(239,68,68,0.08)' : '');
      const col = isWeekend ? '#dc2626' : 'var(--text-secondary, #475569)';
      return `<th style="text-align:center;min-width:34px;padding:6px 4px;font-size:0.74rem;${bg ? `background:${bg};` : ''}color:${col};">
        <div>${d.day}</div>
        <div style="font-size:0.66rem;font-weight:600;opacity:0.85;">${esc(d.dow)}</div>
      </th>`;
    }).join('');

    const rowsHtml = staffList.map(st => {
      const shiftCells = (st.shifts || []).map((sh, idx) => {
        const dayObj = days[idx];
        const isHighlight = state.highlightDay && dayObj && String(dayObj.day) === String(state.highlightDay);
        const isWeekend = dayObj && (dayObj.dow === 'MG' || dayObj.dow === 'SB');
        const cellBg = isHighlight ? 'background:rgba(254,240,138,0.45);' : (isWeekend ? 'background:rgba(239,68,68,0.03);' : '');
        return `<td style="text-align:center;padding:4px 2px;${cellBg}">
          <span style="display:inline-block;min-width:24px;padding:2px 4px;border-radius:5px;font-size:0.72rem;font-weight:700;${shiftBadgeStyle(sh)}">${esc(sh || '-')}</span>
        </td>`;
      }).join('');

      return `<tr>
        <td style="text-align:center;font-weight:600;position:sticky;left:0;background:var(--card-bg, #fff);z-index:1;">${st.no}</td>
        <td style="min-width:210px;position:sticky;left:38px;background:var(--card-bg, #fff);z-index:1;box-shadow:2px 0 4px rgba(0,0,0,0.04);">
          <div style="font-weight:700;font-size:0.82rem;color:var(--text-primary, #0f172a);">${esc(st.nama)}</div>
          <div style="font-size:0.7rem;color:var(--text-muted, #64748b);">${esc(st.nip ? `NIP ${st.nip}` : '')}${st.gol ? ` • ${esc(st.gol)}` : ''}</div>
        </td>
        <td style="white-space:nowrap;font-size:0.76rem;">${esc(st.jabatan || '-')}</td>
        ${shiftCells}
        <td style="text-align:center;font-weight:700;color:#1d4ed8;">${st.counts?.P || 0}</td>
        <td style="text-align:center;font-weight:700;color:#b45309;">${st.counts?.S || 0}</td>
        <td style="text-align:center;font-weight:700;color:#6d28d9;">${st.counts?.M || 0}</td>
        <td style="text-align:center;font-weight:700;color:#64748b;">${st.counts?.L || 0}</td>
      </tr>`;
    }).join('');

    container.innerHTML = `
      <div class="dashboard-header" style="margin-bottom:16px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:12px;">
        <div>
          <h2 style="margin:0 0 4px 0;font-size:1.35rem;font-weight:800;">📅 Arsip Jadwal Dinas Ruang Kakap</h2>
          <p style="margin:0;color:var(--text-muted, #64748b);font-size:0.88rem;">
            Arsip jadwal dinas perawat per bulan beserta unduhan berkas Excel asli (.xlsx)${state.updatedAt ? ` • Diperbarui ${esc(state.updatedAt)}` : ''}
          </p>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
          ${period ? `<a href="${esc(period.filePath)}" download="${esc(period.fileName)}" class="btn btn-primary btn-sm" style="text-decoration:none;display:inline-flex;align-items:center;gap:6px;">
            📥 Unduh Excel (${esc(period.fileName)})
          </a>` : ''}
          <button type="button" id="ajdPrintBtn" class="btn btn-secondary btn-sm" ${!period ? 'disabled' : ''}>🖨️ Cetak</button>
          <button type="button" id="ajdReloadBtn" class="btn btn-secondary btn-sm" ${state.loading ? 'disabled' : ''}>🔄 Muat Ulang</button>
        </div>
      </div>

      ${state.error ? `<div class="card" role="alert" style="padding:14px;border:1px solid rgba(239,68,68,0.45);background:rgba(239,68,68,0.06);margin-bottom:14px;color:#b91c1c;">⚠️ ${esc(state.error)}</div>` : ''}

      <div class="card" style="padding:14px 16px;margin-bottom:16px;">
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px;">
          <span style="font-size:0.82rem;font-weight:700;color:var(--text-secondary, #475569);">Pilih Bulan Arsip:</span>
          ${periodTabsHtml || '<span style="font-size:0.85rem;color:var(--text-muted);">Belum ada arsip jadwal dinas.</span>'}
        </div>

        <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
          <input type="text" id="ajdSearchInput" value="${esc(state.search)}" placeholder="Cari nama perawat, NIP, atau jabatan..."
            style="flex:1;min-width:220px;padding:8px 12px;border-radius:8px;border:1px solid var(--border-color, #cbd5e1);background:var(--input-bg, #fff);color:var(--text-primary, #0f172a);font-size:0.86rem;">
          <select id="ajdGroupSelect" style="padding:8px 10px;border-radius:8px;border:1px solid var(--border-color, #cbd5e1);background:var(--input-bg, #fff);color:var(--text-primary, #0f172a);font-size:0.86rem;">
            <option value="ALL" ${state.filterGroup === 'ALL' ? 'selected' : ''}>Semua Jabatan</option>
            <option value="KEPALA RUANGAN" ${state.filterGroup === 'KEPALA RUANGAN' ? 'selected' : ''}>Kepala Ruangan</option>
            <option value="PERAWAT" ${state.filterGroup === 'PERAWAT' ? 'selected' : ''}>Perawat</option>
          </select>
          <select id="ajdHighlightDaySelect" style="padding:8px 10px;border-radius:8px;border:1px solid var(--border-color, #cbd5e1);background:var(--input-bg, #fff);color:var(--text-primary, #0f172a);font-size:0.86rem;">
            <option value="">Sorot Tanggal (Opsional)</option>
            ${days.map(d => `<option value="${d.day}" ${String(state.highlightDay) === String(d.day) ? 'selected' : ''}>Tgl ${d.day} (${esc(d.dow)})</option>`).join('')}
          </select>
        </div>
      </div>

      ${period ? `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin-bottom:16px;">
          <div class="card" style="padding:12px 14px;">
            <div style="font-size:0.75rem;color:var(--text-muted, #64748b);">Jumlah Petugas</div>
            <div style="font-size:1.35rem;font-weight:800;">${staffList.length}</div>
          </div>
          <div class="card" style="padding:12px 14px;">
            <div style="font-size:0.75rem;color:#1d4ed8;">Total Dinas Pagi (P)</div>
            <div style="font-size:1.35rem;font-weight:800;color:#1d4ed8;">${totalP}</div>
          </div>
          <div class="card" style="padding:12px 14px;">
            <div style="font-size:0.75rem;color:#b45309;">Total Dinas Sore (S)</div>
            <div style="font-size:1.35rem;font-weight:800;color:#b45309;">${totalS}</div>
          </div>
          <div class="card" style="padding:12px 14px;">
            <div style="font-size:0.75rem;color:#6d28d9;">Total Dinas Malam (M)</div>
            <div style="font-size:1.35rem;font-weight:800;color:#6d28d9;">${totalM}</div>
          </div>
          <div class="card" style="padding:12px 14px;">
            <div style="font-size:0.75rem;color:#64748b;">Total Libur (L)</div>
            <div style="font-size:1.35rem;font-weight:800;color:#64748b;">${totalL}</div>
          </div>
        </div>

        <div class="card" style="padding:14px;">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">
            <div>
              <strong style="font-size:0.98rem;">${esc(period.monthHeader || period.label)}</strong>
              <span style="font-size:0.8rem;color:var(--text-muted, #64748b);margin-left:8px;">File: ${esc(period.fileName)}</span>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;font-size:0.74rem;">
              <span style="padding:2px 7px;border-radius:5px;font-weight:700;${shiftBadgeStyle('P')}">P = Pagi</span>
              <span style="padding:2px 7px;border-radius:5px;font-weight:700;${shiftBadgeStyle('S')}">S = Sore</span>
              <span style="padding:2px 7px;border-radius:5px;font-weight:700;${shiftBadgeStyle('M')}">M = Malam</span>
              <span style="padding:2px 7px;border-radius:5px;font-weight:700;${shiftBadgeStyle('L')}">L = Libur</span>
              <span style="padding:2px 7px;border-radius:5px;font-weight:700;${shiftBadgeStyle('CB')}">CB/CT = Cuti</span>
              <span style="padding:2px 7px;border-radius:5px;font-weight:700;${shiftBadgeStyle('LF')}">LF = Ekstra Libur</span>
            </div>
          </div>

          <div style="overflow-x:auto;border:1px solid var(--border-color, #e2e8f0);border-radius:10px;">
            <table class="data-table" style="width:100%;border-collapse:collapse;font-size:0.8rem;">
              <thead>
                <tr>
                  <th style="text-align:center;min-width:38px;position:sticky;left:0;background:var(--table-header-bg, #f8fafc);z-index:2;">NO</th>
                  <th style="min-width:210px;position:sticky;left:38px;background:var(--table-header-bg, #f8fafc);z-index:2;">NAMA PERAWAT</th>
                  <th style="min-width:110px;">JABATAN</th>
                  ${dayHeadersHtml}
                  <th style="text-align:center;min-width:32px;color:#1d4ed8;">∑P</th>
                  <th style="text-align:center;min-width:32px;color:#b45309;">∑S</th>
                  <th style="text-align:center;min-width:32px;color:#6d28d9;">∑M</th>
                  <th style="text-align:center;min-width:32px;color:#64748b;">∑L</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml || `<tr><td colspan="${days.length + 7}" style="text-align:center;padding:20px;color:var(--text-muted);">Tidak ada data perawat yang sesuai filter.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      ` : (state.loading ? '<div class="card" style="padding:24px;text-align:center;">⏳ Memuat arsip jadwal dinas...</div>' : '')}
    `;

    // Bind events
    container.querySelectorAll('.ajd-period-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.selectedPeriodId = btn.getAttribute('data-period-id') || '';
        state.highlightDay = '';
        render();
      });
    });

    const searchInput = document.getElementById('ajdSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        state.search = e.target.value;
        render();
        const el = document.getElementById('ajdSearchInput');
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    }

    const groupSelect = document.getElementById('ajdGroupSelect');
    if (groupSelect) {
      groupSelect.addEventListener('change', (e) => {
        state.filterGroup = e.target.value;
        render();
      });
    }

    const hlSelect = document.getElementById('ajdHighlightDaySelect');
    if (hlSelect) {
      hlSelect.addEventListener('change', (e) => {
        state.highlightDay = e.target.value;
        render();
      });
    }

    const reloadBtn = document.getElementById('ajdReloadBtn');
    if (reloadBtn) reloadBtn.addEventListener('click', () => loadData(true));

    const printBtn = document.getElementById('ajdPrintBtn');
    if (printBtn) printBtn.addEventListener('click', printCurrentSchedule);
  }

  function init(force = false) {
    if (!state.initialized || force) {
      state.initialized = true;
      loadData(force);
    } else {
      render();
    }
  }

  function bootstrap() {
    updateSidebarBadge();
    loadData(false);
    const btn = document.getElementById('btnTabArsipJadwalDinas');
    if (btn && !btn.dataset.arsipJadwalBound) {
      btn.dataset.arsipJadwalBound = '1';
      btn.addEventListener('click', () => init(false));
    }
    const panel = document.getElementById('tabArsipJadwalDinas');
    if (panel && panel.classList.contains('active')) {
      init(false);
    }
  }

  window.ArsipJadwalDinasModule = {
    init,
    refresh: () => loadData(true),
    getState: () => state
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(window, document);

