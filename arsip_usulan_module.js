/**
 * Modul Arsip Usulan Pengadaan, Akrilik/Stiker, & Alkes/BMHP/ATK Ruang Kakap
 * RSUD dr. Soedarso Provinsi Kalimantan Barat
 */
(function (window, document) {
  'use strict';

  const DATA_URL = 'arsip_usulan_data.json';

  const state = {
    initialized: false,
    loading: false,
    updatedAt: '',
    categories: [],
    items: [],
    search: '',
    filterCategory: 'ALL',
    filterFormat: 'ALL',
    viewMode: 'grid',
  };

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function updateSidebarBadge() {
    const badge = document.getElementById('arsipUsulanCountBadge');
    if (!badge) return;
    const count = state.items.length || 11;
    badge.textContent = String(count);
    badge.style.display = 'inline-flex';
  }

  async function loadData(force = false) {
    if (state.loading) return;
    if (state.items.length && !force) {
      render();
      return;
    }
    state.loading = true;
    render();
    try {
      const resp = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
      if (resp.ok) {
        const json = await resp.json();
        if (json && Array.isArray(json.items)) {
          state.items = json.items;
          state.categories = Array.isArray(json.categories) ? json.categories : [];
          state.updatedAt = json.updatedAt || '';
        }
      }
    } catch (_err) {
      // Abaikan jika offline
    } finally {
      state.loading = false;
      updateSidebarBadge();
      render();
    }
  }

  function getFilteredItems() {
    const q = state.search.trim().toLowerCase();
    return state.items.filter(item => {
      if (state.filterCategory !== 'ALL' && item.categoryKey !== state.filterCategory) return false;
      if (state.filterFormat !== 'ALL' && item.format !== state.filterFormat) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.fileName} ${item.categoryLabel} ${item.date}`.toLowerCase();
      return hay.includes(q);
    });
  }

  function formatBadgeStyle(fmt) {
    if (fmt === 'DOCX') return 'background:#dbeafe;color:#1d4ed8;';
    if (fmt === 'XLSX') return 'background:#dcfce7;color:#15803d;';
    return 'background:#f1f5f9;color:#475569;';
  }

  function renderGrid(filtered) {
    if (!filtered.length) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:12px;background:var(--bg-surface);color:var(--text-muted);">
          Tidak ada dokumen usulan yang cocok dengan filter pencarian.
        </div>
      `;
    }

    const cards = filtered.map(item => `
      <article style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 1px 2px rgba(15,23,42,0.04);">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
            <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:700;${formatBadgeStyle(item.format)}">${esc(item.format)} &bull; ${esc(item.size)}</span>
            <div style="display:flex;gap:4px;align-items:center;">
              ${item.isFinal ? '<span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.7rem;font-weight:700;background:#fef3c7;color:#b45309;">FINAL</span>' : ''}
              <span style="font-size:0.74rem;color:var(--text-muted);">${esc(item.date)}</span>
            </div>
          </div>
          <div style="font-size:0.74rem;font-weight:700;color:#0f766e;margin-bottom:4px;">${esc(item.categoryLabel)}</div>
          <h3 style="margin:0 0 6px 0;font-size:0.94rem;font-weight:700;color:var(--text-primary);line-height:1.35;">${esc(item.title)}</h3>
          <div style="font-size:0.76rem;color:var(--text-muted);background:rgba(15,23,42,0.03);padding:6px 8px;border-radius:8px;word-break:break-word;">📄 ${esc(item.fileName)}</div>
        </div>
        <div style="margin-top:12px;display:flex;gap:6px;">
          <a href="${esc(item.filePath)}" download="${esc(item.fileName)}" class="btn btn-primary btn-sm" style="flex:1;text-align:center;text-decoration:none;">
            📥 Unduh ${esc(item.format)}
          </a>
        </div>
      </article>
    `).join('');

    return `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:14px;">${cards}</div>`;
  }

  function renderTable(filtered) {
    if (!filtered.length) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:12px;background:var(--bg-surface);color:var(--text-muted);">
          Tidak ada dokumen usulan yang cocok dengan filter pencarian.
        </div>
      `;
    }

    const rows = filtered.map((item, idx) => `
      <tr>
        <td style="text-align:center;">${idx + 1}</td>
        <td style="font-size:0.78rem;">${esc(item.categoryLabel)}</td>
        <td>
          <div style="font-weight:700;color:var(--text-primary);">${esc(item.title)} ${item.isFinal ? '<span style="padding:1px 6px;border-radius:999px;font-size:0.68rem;background:#fef3c7;color:#b45309;font-weight:700;">FINAL</span>' : ''}</div>
          <div style="font-size:0.75rem;color:var(--text-muted);">${esc(item.fileName)}</div>
        </td>
        <td><span style="padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:700;${formatBadgeStyle(item.format)}">${esc(item.format)}</span></td>
        <td>${esc(item.size)}</td>
        <td>${esc(item.date)}</td>
        <td>
          <a href="${esc(item.filePath)}" download="${esc(item.fileName)}" class="btn btn-primary btn-sm" style="text-decoration:none;">Unduh</a>
        </td>
      </tr>
    `).join('');

    return `
      <div class="table-responsive" style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;overflow:auto;">
        <table class="data-table" style="width:100%;border-collapse:collapse;">
          <thead>
            <tr>
              <th style="width:44px;text-align:center;">No</th>
              <th>Kategori</th>
              <th>Nama Dokumen</th>
              <th>Format</th>
              <th>Ukuran</th>
              <th>Tanggal</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  function render() {
    const container = document.getElementById('tabArsipUsulan');
    if (!container) return;

    const filtered = getFilteredItems();
    const totalMb = state.items.reduce((sum, i) => sum + ((Number(i.sizeBytes) || 0) / (1024 * 1024)), 0);
    const docxCount = state.items.filter(i => i.format === 'DOCX').length;
    const xlsxCount = state.items.filter(i => i.format === 'XLSX').length;

    container.innerHTML = `
      <div class="sk-wrap">
        <div class="sk-header-card">
          <div>
            <div class="sk-title-row">
              <h2>Arsip Usulan Ruang Kakap</h2>
              <span class="sk-pill sk-pill-live">${state.items.length} Berkas</span>
            </div>
            <p class="sk-subtitle">
              Arsip rapi seluruh berkas usulan pengadaan barang/nota dinas, akrilik &amp; stiker, serta usulan Alkes, BMHP &amp; ATK Ruang Kakap.
            </p>
            <div class="sk-sync-time">${state.updatedAt ? `Pemutakhiran indeks: ${esc(state.updatedAt)} &bull; ` : ''}Lokasi lokal: arsip_usulan_kakap/</div>
          </div>
          <div class="sk-header-actions">
            <button type="button" class="btn btn-secondary btn-sm" id="auReloadBtn" ${state.loading ? 'disabled' : ''}>
              🔄 Muat Ulang
            </button>
          </div>
        </div>

        <div class="sk-kpi-grid">
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Berkas Usulan</div>
            <div class="sk-kpi-val">${state.items.length}</div>
            <div class="sk-kpi-sub">${state.categories.length || 3} kelompok arsip</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Dokumen Word (.docx)</div>
            <div class="sk-kpi-val" style="color:#1d4ed8;">${docxCount}</div>
            <div class="sk-kpi-sub">Nota dinas &amp; usulan barang</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Spreadsheet (.xlsx)</div>
            <div class="sk-kpi-val" style="color:#15803d;">${xlsxCount}</div>
            <div class="sk-kpi-sub">Usulan Alkes, BMHP &amp; ATK 2027</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Ukuran Arsip</div>
            <div class="sk-kpi-val">${totalMb.toFixed(1)} MB</div>
            <div class="sk-kpi-sub">Siap unduh kapan saja</div>
          </div>
        </div>

        <div style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:12px 14px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex:1;min-width:260px;">
            <input type="search" id="auSearchInput" class="sk-input" placeholder="Cari judul usulan atau nama berkas..." value="${esc(state.search)}" style="min-width:230px;flex:1;max-width:340px;" />
            <select id="auFilterCat" class="sk-select" aria-label="Filter kategori usulan">
              <option value="ALL" ${state.filterCategory === 'ALL' ? 'selected' : ''}>Semua Kategori (${state.items.length})</option>
              ${state.categories.map(c => `<option value="${esc(c.key)}" ${state.filterCategory === c.key ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
            </select>
            <select id="auFilterFormat" class="sk-select" aria-label="Filter format berkas">
              <option value="ALL" ${state.filterFormat === 'ALL' ? 'selected' : ''}>Semua Format</option>
              <option value="DOCX" ${state.filterFormat === 'DOCX' ? 'selected' : ''}>Word (.docx)</option>
              <option value="XLSX" ${state.filterFormat === 'XLSX' ? 'selected' : ''}>Excel (.xlsx)</option>
            </select>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="btn btn-sm ${state.viewMode === 'grid' ? 'btn-primary' : 'btn-secondary'}" data-au-view="grid">Kartu</button>
            <button type="button" class="btn btn-sm ${state.viewMode === 'table' ? 'btn-primary' : 'btn-secondary'}" data-au-view="table">Tabel</button>
          </div>
        </div>

        ${state.viewMode === 'grid' ? renderGrid(filtered) : renderTable(filtered)}
      </div>
    `;

    bindEvents(container);
  }

  function bindEvents(container) {
    const searchEl = container.querySelector('#auSearchInput');
    if (searchEl) {
      searchEl.addEventListener('input', e => {
        state.search = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const nextInput = document.getElementById('auSearchInput');
        if (nextInput) {
          nextInput.focus();
          if (typeof pos === 'number') nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    const catEl = container.querySelector('#auFilterCat');
    if (catEl) {
      catEl.addEventListener('change', e => {
        state.filterCategory = e.target.value;
        render();
      });
    }

    const fmtEl = container.querySelector('#auFilterFormat');
    if (fmtEl) {
      fmtEl.addEventListener('change', e => {
        state.filterFormat = e.target.value;
        render();
      });
    }

    const reloadBtn = container.querySelector('#auReloadBtn');
    if (reloadBtn) reloadBtn.addEventListener('click', () => loadData(true));

    container.querySelectorAll('[data-au-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.viewMode = btn.getAttribute('data-au-view') || 'grid';
        render();
      });
    });
  }

  function init(force = false) {
    updateSidebarBadge();
    if (!state.initialized || force) {
      state.initialized = true;
      loadData(force);
      return;
    }
    render();
  }

  window.ArsipUsulanModule = {
    init,
    refresh: () => loadData(true),
    render,
    getState: () => state
  };

  function bootstrap() {
    updateSidebarBadge();
    loadData(false);
    const btn = document.getElementById('btnTabArsipUsulan');
    if (btn && !btn.dataset.auBound) {
      btn.dataset.auBound = '1';
      btn.addEventListener('click', () => init(false));
    }
    const panel = document.getElementById('tabArsipUsulan');
    if (panel && panel.classList.contains('active')) {
      init(false);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(window, document);

