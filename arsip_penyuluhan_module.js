/**
 * Modul Arsip Materi Penyuluhan Kesehatan (PKRS) Ruang Kakap
 * RSUD dr. Soedarso Provinsi Kalimantan Barat
 *
 * Sumber berkas: Google Drive Folder "MATERI PENYULUHAN KESEHATAN"
 * https://drive.google.com/drive/folders/1R6I_IQ1TsQCG29ahTEiIko0WYe2dqQ85
 */
(function (window, document) {
  'use strict';

  const DEFAULT_FOLDER_ID = '1R6I_IQ1TsQCG29ahTEiIko0WYe2dqQ85';
  const DEFAULT_FOLDER_URL = `https://drive.google.com/drive/folders/${DEFAULT_FOLDER_ID}`;
  const DATA_URL = 'arsip_penyuluhan_data.json';

  const state = {
    initialized: false,
    loading: false,
    folderUrl: DEFAULT_FOLDER_URL,
    updatedAt: '2026-12-28',
    items: [],
    search: '',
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

  function notify(msg, type = 'info') {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, type);
      return;
    }
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  function driveViewUrl(fileId) {
    return fileId ? `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view` : '';
  }

  function drivePreviewUrl(fileId) {
    return fileId ? `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview` : '';
  }

  function driveDownloadUrl(fileId) {
    return fileId ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}` : '';
  }

  function updateSidebarBadge() {
    const badge = document.getElementById('arsipPenyuluhanCountBadge');
    if (!badge) return;
    const count = state.items.length || 4;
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
          state.folderUrl = json.folderUrl || DEFAULT_FOLDER_URL;
          state.updatedAt = json.updatedAt || '2026-12-28';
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
      if (!q) return true;
      const hay = `${item.topic || ''} ${item.title || ''} ${item.source || ''} ${item.name || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text)
        .then(() => notify(successMsg, 'success'))
        .catch(() => fallbackCopy(text, successMsg));
      return;
    }
    fallbackCopy(text, successMsg);
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      notify(successMsg, 'success');
    } catch (_err) {
      notify('Gagal menyalin ke clipboard.', 'error');
    }
    ta.remove();
  }

  function copyWhatsappSummary() {
    const lines = [
      `*ARSIP MATERI PENYULUHAN KESEHATAN (PKRS) RUANG KAKAP*`,
      `RSUD dr. Soedarso Pontianak`,
      `Total Materi: *${state.items.length} Topik*`,
      ``,
    ];
    state.items.forEach((m, idx) => {
      lines.push(`${idx + 1}. *${m.topic || m.title}* — ${driveViewUrl(m.id)}`);
    });
    lines.push('');
    lines.push(`Folder Google Drive: ${state.folderUrl}`);
    copyText(lines.join('\n'), 'Daftar tautan Materi Penyuluhan Kesehatan disalin untuk WhatsApp.');
  }

  function renderGrid(filtered) {
    if (!filtered.length) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:12px;background:var(--bg-surface);color:var(--text-muted);">
          Tidak ada materi penyuluhan yang cocok dengan pencarian.
        </div>
      `;
    }

    const cards = filtered.map(item => {
      const viewUrl = driveViewUrl(item.id);
      const dlUrl = driveDownloadUrl(item.id);
      return `
        <article style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 1px 2px rgba(15,23,42,0.04);">
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
              <span style="display:inline-flex;padding:2px 9px;border-radius:999px;font-size:0.72rem;font-weight:700;background:#dbeafe;color:#1d4ed8;">${esc(item.topic || 'PKRS')}</span>
              <span style="display:inline-flex;padding:2px 9px;border-radius:999px;font-size:0.72rem;font-weight:700;background:#dcfce7;color:#166534;">PDF &bull; ${esc(item.size)}</span>
            </div>
            <h3 style="margin:0 0 4px 0;font-size:0.96rem;font-weight:700;color:var(--text-primary);line-height:1.35;">${esc(item.title || item.name)}</h3>
            <div style="font-size:0.78rem;color:var(--text-muted);margin-bottom:6px;">${esc(item.source || '')}</div>
            <div style="font-size:0.78rem;color:#0f766e;background:rgba(20,184,166,0.08);padding:6px 9px;border-radius:8px;word-break:break-word;">📄 ${esc(item.name)}</div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:12px;">
            <button type="button" class="btn btn-primary btn-sm" data-ap-action="preview" data-id="${esc(item.id)}" style="flex:1;min-width:96px;">
              Pratinjau PDF
            </button>
            <a href="${esc(viewUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Buka Drive</a>
            <a href="${esc(dlUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Unduh</a>
            <button type="button" class="btn btn-secondary btn-sm" data-ap-action="copy" data-id="${esc(item.id)}">Salin Link</button>
          </div>
        </article>
      `;
    }).join('');

    return `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:14px;">${cards}</div>`;
  }

  function renderTable(filtered) {
    if (!filtered.length) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:12px;background:var(--bg-surface);color:var(--text-muted);">
          Tidak ada materi penyuluhan yang cocok dengan pencarian.
        </div>
      `;
    }

    const rows = filtered.map((item, idx) => `
      <tr>
        <td style="text-align:center;">${idx + 1}</td>
        <td><span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.74rem;font-weight:700;background:#dbeafe;color:#1d4ed8;">${esc(item.topic || 'PKRS')}</span></td>
        <td>
          <div style="font-weight:700;color:var(--text-primary);">${esc(item.title || item.name)}</div>
          <div style="font-size:0.76rem;color:var(--text-muted);">${esc(item.name)}</div>
        </td>
        <td>${esc(item.size)}</td>
        <td style="white-space:nowrap;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary btn-sm" data-ap-action="preview" data-id="${esc(item.id)}">Pratinjau</button>
            <a href="${esc(driveViewUrl(item.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Drive</a>
            <a href="${esc(driveDownloadUrl(item.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Unduh</a>
            <button type="button" class="btn btn-secondary btn-sm" data-ap-action="copy" data-id="${esc(item.id)}">Link</button>
          </div>
        </td>
      </tr>
    `).join('');

    return `
      <div class="table-responsive" style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;overflow:auto;">
        <table class="data-table" style="width:100%;border-collapse:collapse;">
          <thead>
            <tr>
              <th style="width:48px;text-align:center;">No</th>
              <th>Topik</th>
              <th>Judul &amp; Berkas Materi</th>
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
      <div id="arsipPenyuluhanModal" role="dialog" aria-modal="true" aria-label="Pratinjau ${esc(item.name)}" style="position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.68);display:flex;align-items:center;justify-content:center;padding:16px;" data-ap-backdrop="true">
        <div style="background:var(--bg-surface, #ffffff);border-radius:14px;width:min(1040px,100%);height:min(88vh,860px);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 48px rgba(15,23,42,0.28);border:1px solid var(--border-color);">
          <div style="padding:12px 16px;border-bottom:1px solid var(--border-color);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div>
              <div style="font-weight:700;font-size:0.98rem;color:var(--text-primary);">${esc(item.title || item.name)}</div>
              <div style="font-size:0.78rem;color:var(--text-muted);">${esc(item.name)} &bull; ${esc(item.size)}</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <a href="${esc(driveViewUrl(item.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Buka di Tab Baru</a>
              <a href="${esc(driveDownloadUrl(item.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="text-decoration:none;">Unduh PDF</a>
              <button type="button" class="btn btn-secondary btn-sm" data-ap-action="close-modal">Tutup</button>
            </div>
          </div>
          <div style="flex:1;background:#f8fafc;">
            <iframe src="${esc(drivePreviewUrl(item.id))}" title="Pratinjau ${esc(item.name)}" style="width:100%;height:100%;border:0;" allow="autoplay"></iframe>
          </div>
        </div>
      </div>
    `;
  }

  function render() {
    const container = document.getElementById('tabArsipPenyuluhan');
    if (!container) return;

    const filtered = getFilteredItems();
    const totalMb = state.items.reduce((sum, i) => sum + ((Number(i.sizeBytes) || 0) / (1024 * 1024)), 0);

    container.innerHTML = `
      <div class="sk-wrap">
        <div class="sk-header-card">
          <div>
            <div class="sk-title-row">
              <h2>Arsip Materi Penyuluhan Kesehatan (PKRS)</h2>
              <span class="sk-pill sk-pill-live">${state.items.length} Materi PDF</span>
            </div>
            <p class="sk-subtitle">
              Kumpulan slide/materi edukasi kesehatan pasien &amp; keluarga di Ruang Kakap (CKD, Diare, Diabetes Mellitus, Hipertensi).
            </p>
            <div class="sk-sync-time">Pemutakhiran indeks: ${esc(state.updatedAt)} &bull; Sumber: Google Drive MATERI PENYULUHAN KESEHATAN</div>
          </div>
          <div class="sk-header-actions">
            <a href="${esc(state.folderUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="text-decoration:none;">
              Buka Folder Google Drive
            </a>
            <button type="button" class="btn btn-secondary btn-sm" id="apCopyWaBtn">
              Salin Daftar WA
            </button>
            <button type="button" class="btn btn-secondary btn-sm" id="apReloadBtn" ${state.loading ? 'disabled' : ''}>
              Muat Ulang
            </button>
          </div>
        </div>

        <div class="sk-kpi-grid">
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Materi Penyuluhan</div>
            <div class="sk-kpi-val">${state.items.length}</div>
            <div class="sk-kpi-sub">Siap digunakan untuk edukasi pasien</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Ukuran Arsip</div>
            <div class="sk-kpi-val">${totalMb.toFixed(1)} MB</div>
            <div class="sk-kpi-sub">Format dokumen PDF</div>
          </div>
        </div>

        <div style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:12px 14px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
          <input type="search" id="apSearchInput" class="sk-input" placeholder="Cari topik penyuluhan (CKD, Diare, DM, Hipertensi)..." value="${esc(state.search)}" style="min-width:240px;flex:1;max-width:420px;" />
          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="btn btn-sm ${state.viewMode === 'grid' ? 'btn-primary' : 'btn-secondary'}" data-ap-view="grid">Kartu</button>
            <button type="button" class="btn btn-sm ${state.viewMode === 'table' ? 'btn-primary' : 'btn-secondary'}" data-ap-view="table">Tabel</button>
          </div>
        </div>

        ${state.viewMode === 'grid' ? renderGrid(filtered) : renderTable(filtered)}
        ${renderPreviewModal()}
      </div>
    `;

    bindEvents(container);
  }

  function bindEvents(container) {
    const searchEl = container.querySelector('#apSearchInput');
    if (searchEl) {
      searchEl.addEventListener('input', e => {
        state.search = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const nextInput = document.getElementById('apSearchInput');
        if (nextInput) {
          nextInput.focus();
          if (typeof pos === 'number') nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    const waBtn = container.querySelector('#apCopyWaBtn');
    if (waBtn) waBtn.addEventListener('click', copyWhatsappSummary);

    const reloadBtn = container.querySelector('#apReloadBtn');
    if (reloadBtn) reloadBtn.addEventListener('click', () => loadData(true));

    container.querySelectorAll('[data-ap-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.viewMode = btn.getAttribute('data-ap-view') || 'grid';
        render();
      });
    });

    container.querySelectorAll('[data-ap-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-ap-action');
        if (action === 'close-modal') {
          state.previewItem = null;
          render();
          return;
        }
        const id = btn.getAttribute('data-id');
        const item = state.items.find(i => i.id === id);
        if (!item) return;

        if (action === 'preview') {
          state.previewItem = item;
          render();
        } else if (action === 'copy') {
          copyText(driveViewUrl(item.id), `Tautan materi ${item.topic || item.name} disalin.`);
        }
      });
    });

    const backdrop = container.querySelector('[data-ap-backdrop="true"]');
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
    if (!state.initialized || force) {
      state.initialized = true;
      loadData(force);
      return;
    }
    render();
  }

  window.ArsipPenyuluhanModule = {
    init,
    refresh: () => loadData(true),
    render,
    getState: () => state
  };

  function bootstrap() {
    updateSidebarBadge();
    loadData(false);
    const btn = document.getElementById('btnTabArsipPenyuluhan');
    if (btn && !btn.dataset.apBound) {
      btn.dataset.apBound = '1';
      btn.addEventListener('click', () => init(false));
    }
    if (!document.body.dataset.apEscBound) {
      document.body.dataset.apEscBound = '1';
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && state.previewItem) {
          state.previewItem = null;
          render();
        }
      });
    }
    const panel = document.getElementById('tabArsipPenyuluhan');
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
