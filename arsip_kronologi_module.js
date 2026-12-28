/**
 * Modul Arsip Kronologi Kejadian Ruang Kakap
 * RSUD dr. Soedarso Provinsi Kalimantan Barat
 */
(function (window, document) {
  'use strict';

  const DATA_URL = 'arsip_kronologi_data.json';

  const state = {
    initialized: false,
    loading: false,
    updatedAt: '',
    periods: [],
    items: [],
    search: '',
    filterPeriod: 'ALL',
    viewMode: 'grid',
    previewItem: null,
  };

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function hasAccess() {
    return Boolean(
      window.KakapPortalAuth &&
      typeof window.KakapPortalAuth.canAccessArsipKronologi === 'function' &&
      window.KakapPortalAuth.canAccessArsipKronologi()
    );
  }

  function updateSidebarBadge() {
    const badge = document.getElementById('arsipKronologiCountBadge');
    if (!badge) return;
    if (!hasAccess()) {
      badge.style.display = 'none';
      return;
    }
    const count = state.items.length || 3;
    badge.textContent = String(count);
    badge.style.display = 'inline-flex';
  }

  async function loadData(force = false) {
    if (!hasAccess()) return;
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
          state.periods = Array.isArray(json.periods) ? json.periods : [];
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
      if (state.filterPeriod !== 'ALL' && item.periodId !== state.filterPeriod) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.fileName} ${item.periodLabel}`.toLowerCase();
      return hay.includes(q);
    });
  }

  function renderGrid(filtered) {
    if (!filtered.length) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:14px;background:var(--bg-surface);color:var(--text-muted);">
          Tidak ada dokumen kronologi yang cocok dengan pencarian.
        </div>
      `;
    }

    const cards = filtered.map(item => `
      <article style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 1px 2px rgba(15,23,42,0.04);">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
            <span style="display:inline-flex;padding:2px 9px;border-radius:999px;font-size:0.72rem;font-weight:700;background:#fff0f3;color:#e00b41;">${esc(item.periodLabel)}</span>
            <span style="display:inline-flex;padding:2px 9px;border-radius:999px;font-size:0.72rem;font-weight:700;background:#dcfce7;color:#166534;">${esc(item.format)} &bull; ${esc(item.size)}</span>
          </div>
          <h3 style="margin:0 0 6px 0;font-size:0.95rem;font-weight:700;color:var(--text-primary);line-height:1.35;">${esc(item.title)}</h3>
          <div style="font-size:0.76rem;color:var(--text-muted);background:rgba(15,23,42,0.03);padding:6px 8px;border-radius:8px;word-break:break-word;">📄 ${esc(item.fileName)}</div>
        </div>
        <div style="margin-top:12px;display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary btn-sm" style="flex:1;min-width:96px;" data-ak-action="preview" data-id="${esc(item.id)}">
            Pratinjau PDF
          </button>
          <a href="${esc(item.filePath)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Buka Tab Baru</a>
          <a href="${esc(item.filePath)}" download="${esc(item.fileName)}" class="btn btn-secondary btn-sm" style="text-decoration:none;">Unduh</a>
        </div>
      </article>
    `).join('');

    return `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:14px;">${cards}</div>`;
  }

  function renderTable(filtered) {
    if (!filtered.length) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:14px;background:var(--bg-surface);color:var(--text-muted);">
          Tidak ada dokumen kronologi yang cocok dengan pencarian.
        </div>
      `;
    }

    const rows = filtered.map((item, idx) => `
      <tr>
        <td style="text-align:center;">${idx + 1}</td>
        <td><span style="padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:700;background:#fff0f3;color:#e00b41;">${esc(item.periodLabel)}</span></td>
        <td>
          <div style="font-weight:700;color:var(--text-primary);">${esc(item.title)}</div>
          <div style="font-size:0.75rem;color:var(--text-muted);">${esc(item.fileName)}</div>
        </td>
        <td>${esc(item.size)}</td>
        <td style="white-space:nowrap;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary btn-sm" data-ak-action="preview" data-id="${esc(item.id)}">Pratinjau</button>
            <a href="${esc(item.filePath)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Tab Baru</a>
            <a href="${esc(item.filePath)}" download="${esc(item.fileName)}" class="btn btn-secondary btn-sm" style="text-decoration:none;">Unduh</a>
          </div>
        </td>
      </tr>
    `).join('');

    return `
      <div class="table-responsive" style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:14px;overflow:auto;">
        <table class="data-table" style="width:100%;border-collapse:collapse;">
          <thead>
            <tr>
              <th style="width:44px;text-align:center;">No</th>
              <th>Periode</th>
              <th>Nama Dokumen Kronologi</th>
              <th>Ukuran</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  function renderPreviewModal() {
    if (!state.previewItem) return '';
    const item = state.previewItem;
    return `
      <div id="arsipKronologiModal" role="dialog" aria-modal="true" aria-label="Pratinjau ${esc(item.fileName)}" style="position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.68);display:flex;align-items:center;justify-content:center;padding:16px;" data-ak-backdrop="true">
        <div style="background:var(--bg-surface, #ffffff);border-radius:14px;width:min(1040px,100%);height:min(88vh,860px);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 48px rgba(15,23,42,0.28);border:1px solid var(--border-color);">
          <div style="padding:12px 16px;border-bottom:1px solid var(--border-color);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div>
              <div style="font-weight:700;font-size:0.98rem;color:var(--text-primary);">${esc(item.title)}</div>
              <div style="font-size:0.78rem;color:var(--text-muted);">${esc(item.periodLabel)} &bull; ${esc(item.fileName)} &bull; ${esc(item.size)}</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <a href="${esc(item.filePath)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Buka di Tab Baru</a>
              <a href="${esc(item.filePath)}" download="${esc(item.fileName)}" class="btn btn-primary btn-sm" style="text-decoration:none;">Unduh PDF</a>
              <button type="button" class="btn btn-secondary btn-sm" data-ak-action="close-modal">Tutup</button>
            </div>
          </div>
          <div style="flex:1;background:#f7f7f7;">
            <iframe src="${esc(item.filePath)}" title="Pratinjau ${esc(item.fileName)}" style="width:100%;height:100%;border:0;"></iframe>
          </div>
        </div>
      </div>
    `;
  }

  function render() {
    const container = document.getElementById('tabArsipKronologi');
    if (!container) return;
    if (!hasAccess()) {
      container.innerHTML = '';
      return;
    }

    const filtered = getFilteredItems();
    const totalKb = state.items.reduce((sum, i) => sum + ((Number(i.sizeBytes) || 0) / 1024), 0);

    container.innerHTML = `
      <div class="sk-wrap">
        <div class="sk-header-card">
          <div>
            <div class="sk-title-row">
              <h2>Arsip Surat Kronologi Ruang Kakap</h2>
              <span class="sk-pill sk-pill-live">${state.items.length} Berkas</span>
            </div>
            <p class="sk-subtitle">
              Arsip rapi surat dan dokumen kronologi kejadian per bulan di Ruang Kakap (tersimpan lokal di arsip_kronologi/).
            </p>
            <div class="sk-sync-time">${state.updatedAt ? `Pemutakhiran indeks: ${esc(state.updatedAt)} &bull; ` : ''}Periode: ${state.periods.map(p => esc(p.label)).join(', ') || 'Desember 2026'}</div>
          </div>
          <div class="sk-header-actions">
            <button type="button" class="btn btn-secondary btn-sm" id="akReloadBtn" ${state.loading ? 'disabled' : ''}>
              🔄 Muat Ulang
            </button>
          </div>
        </div>

        <div class="sk-kpi-grid">
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Berkas Kronologi</div>
            <div class="sk-kpi-val">${state.items.length}</div>
            <div class="sk-kpi-sub">${state.periods.length || 1} periode bulan</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Ukuran Arsip</div>
            <div class="sk-kpi-val">${(totalKb / 1024).toFixed(2)} MB</div>
            <div class="sk-kpi-sub">Format dokumen PDF</div>
          </div>
        </div>

        <div style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:14px;padding:12px 14px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex:1;min-width:260px;">
            <input type="search" id="akSearchInput" class="sk-input" placeholder="Cari nama perawat atau dokumen kronologi..." value="${esc(state.search)}" style="min-width:230px;flex:1;max-width:340px;" />
            <select id="akFilterPeriod" class="sk-select" aria-label="Filter periode kronologi">
              <option value="ALL" ${state.filterPeriod === 'ALL' ? 'selected' : ''}>Semua Bulan (${state.items.length})</option>
              ${state.periods.map(p => `<option value="${esc(p.id)}" ${state.filterPeriod === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}
            </select>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="btn btn-sm ${state.viewMode === 'grid' ? 'btn-primary' : 'btn-secondary'}" data-ak-view="grid">Kartu</button>
            <button type="button" class="btn btn-sm ${state.viewMode === 'table' ? 'btn-primary' : 'btn-secondary'}" data-ak-view="table">Tabel</button>
          </div>
        </div>

        ${state.viewMode === 'grid' ? renderGrid(filtered) : renderTable(filtered)}
        ${renderPreviewModal()}
      </div>
    `;

    bindEvents(container);
  }

  function bindEvents(container) {
    const searchEl = container.querySelector('#akSearchInput');
    if (searchEl) {
      searchEl.addEventListener('input', e => {
        state.search = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const nextInput = document.getElementById('akSearchInput');
        if (nextInput) {
          nextInput.focus();
          if (typeof pos === 'number') nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    const periodEl = container.querySelector('#akFilterPeriod');
    if (periodEl) {
      periodEl.addEventListener('change', e => {
        state.filterPeriod = e.target.value;
        render();
      });
    }

    const reloadBtn = container.querySelector('#akReloadBtn');
    if (reloadBtn) reloadBtn.addEventListener('click', () => loadData(true));

    container.querySelectorAll('[data-ak-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.viewMode = btn.getAttribute('data-ak-view') || 'grid';
        render();
      });
    });

    container.querySelectorAll('[data-ak-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-ak-action');
        if (action === 'close-modal') {
          state.previewItem = null;
          render();
          return;
        }
        if (action === 'preview') {
          const id = btn.getAttribute('data-id');
          const item = state.items.find(i => i.id === id);
          if (!item) return;
          state.previewItem = item;
          render();
        }
      });
    });

    const backdrop = container.querySelector('[data-ak-backdrop="true"]');
    if (backdrop) {
      backdrop.addEventListener('click', e => {
        if (e.target === backdrop) {
          state.previewItem = null;
          render();
        }
      });
    }
  }

  function init(force = false) {
    updateSidebarBadge();
    if (!hasAccess()) return;
    if (!state.initialized || force) {
      state.initialized = true;
      loadData(force);
      return;
    }
    render();
  }

  window.ArsipKronologiModule = {
    init,
    refresh: () => loadData(true),
    render,
    getState: () => state
  };

  function bootstrap() {
    updateSidebarBadge();
    loadData(false);
    const btn = document.getElementById('btnTabArsipKronologi');
    if (btn && !btn.dataset.akBound) {
      btn.dataset.akBound = '1';
      btn.addEventListener('click', () => init(false));
    }
    if (!document.body.dataset.akEscBound) {
      document.body.dataset.akEscBound = '1';
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && state.previewItem) {
          state.previewItem = null;
          render();
        }
      });
    }
    const panel = document.getElementById('tabArsipKronologi');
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

