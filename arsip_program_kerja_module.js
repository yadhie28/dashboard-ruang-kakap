/**
 * Modul Arsip Program Kerja Ruang Kakap
 * RSUD dr. Soedarso Provinsi Kalimantan Barat
 *
 * Sumber berkas: Google Drive Folder "Program Kerja 2026"
 * https://drive.google.com/drive/folders/13BnG8EVsXO4cAjJaJAdwQugpf4v3m8JA
 */
(function (window, document) {
  'use strict';

  const DEFAULT_FOLDER_ID = '13BnG8EVsXO4cAjJaJAdwQugpf4v3m8JA';
  const DEFAULT_FOLDER_URL = `https://drive.google.com/drive/folders/${DEFAULT_FOLDER_ID}`;
  const DATA_URL = 'arsip_program_kerja_data.json';

  const state = {
    initialized: false,
    loading: false,
    folderUrl: DEFAULT_FOLDER_URL,
    updatedAt: '2026-12-28',
    items: [],
    selectedId: '',
    search: '',
    showInlinePreview: true,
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
    const badge = document.getElementById('arsipProgramKerjaCountBadge');
    if (!badge) return;
    const count = state.items.length || 1;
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
          if (state.items.length && !state.items.some(i => i.id === state.selectedId)) {
            state.selectedId = state.items[0].id;
          }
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

  function render() {
    const container = document.getElementById('tabArsipProgramKerja');
    if (!container) return;

    const q = state.search.trim().toLowerCase();
    const filtered = state.items.filter(item => {
      if (!q) return true;
      return `${item.title || ''} ${item.name || ''} ${item.year || ''}`.toLowerCase().includes(q);
    });
    const activeItem = filtered.find(i => i.id === state.selectedId) || filtered[0] || null;

    const cardsHtml = filtered.map(item => {
      const isSelected = activeItem && activeItem.id === item.id;
      const viewUrl = driveViewUrl(item.id);
      const dlUrl = driveDownloadUrl(item.id);
      return `
        <article style="background:var(--bg-surface);border:${isSelected ? '2px solid #2563eb' : '1px solid var(--border-color)'};border-radius:12px;padding:14px 16px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">
          <div style="min-width:240px;flex:1;">
            <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
              <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:700;background:#dbeafe;color:#1d4ed8;">Tahun ${esc(item.year || '2026')}</span>
              <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:700;background:#dcfce7;color:#166534;">PDF &bull; ${esc(item.size)}</span>
            </div>
            <h3 style="margin:0 0 4px 0;font-size:0.98rem;font-weight:700;color:var(--text-primary);">${esc(item.title || item.name)}</h3>
            <div style="font-size:0.78rem;color:var(--text-muted);">📄 ${esc(item.name)}</div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
            <button type="button" class="btn btn-primary btn-sm" data-apk-action="select" data-id="${esc(item.id)}">
              ${isSelected && state.showInlinePreview ? 'Sedang Ditampilkan' : 'Pratinjau PDF'}
            </button>
            <a href="${esc(viewUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Buka Drive</a>
            <a href="${esc(dlUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Unduh</a>
            <button type="button" class="btn btn-secondary btn-sm" data-apk-action="copy" data-id="${esc(item.id)}">Salin Link</button>
          </div>
        </article>
      `;
    }).join('');

    container.innerHTML = `
      <div class="sk-wrap">
        <div class="sk-header-card">
          <div>
            <div class="sk-title-row">
              <h2>Arsip Program Kerja Ruang Kakap</h2>
              <span class="sk-pill sk-pill-live">${state.items.length} Dokumen</span>
            </div>
            <p class="sk-subtitle">
              Dokumen Program Kerja Tahun 2026 Ruang Kakap / Enggang Gading 2 RSUD dr. Soedarso.
            </p>
            <div class="sk-sync-time">Pemutakhiran indeks: ${esc(state.updatedAt)} &bull; Sumber: Google Drive Program Kerja 2026</div>
          </div>
          <div class="sk-header-actions">
            <a href="${esc(state.folderUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="text-decoration:none;">
              Buka Folder Google Drive
            </a>
            <button type="button" class="btn btn-secondary btn-sm" id="apkTogglePreviewBtn">
              ${state.showInlinePreview ? 'Sembunyikan Pratinjau' : 'Tampilkan Pratinjau'}
            </button>
            <button type="button" class="btn btn-secondary btn-sm" id="apkReloadBtn" ${state.loading ? 'disabled' : ''}>
              Muat Ulang
            </button>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:12px;margin-bottom:14px;">
          ${cardsHtml || '<div class="card" style="padding:24px;text-align:center;color:var(--text-muted);">Belum ada dokumen Program Kerja.</div>'}
        </div>

        ${activeItem && state.showInlinePreview ? `
          <div class="card" style="padding:0;overflow:hidden;border-radius:12px;border:1px solid var(--border-color);">
            <div style="padding:10px 14px;border-bottom:1px solid var(--border-color);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;background:var(--bg-surface);">
              <strong style="font-size:0.88rem;">📄 Pratinjau: ${esc(activeItem.name)}</strong>
              <a href="${esc(driveViewUrl(activeItem.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Buka Layar Penuh di Drive</a>
            </div>
            <div style="height:76vh;min-height:520px;background:#f8fafc;">
              <iframe src="${esc(drivePreviewUrl(activeItem.id))}" title="Pratinjau ${esc(activeItem.name)}" style="width:100%;height:100%;border:0;" allow="autoplay"></iframe>
            </div>
          </div>
        ` : ''}
      </div>
    `;

    bindEvents(container);
  }

  function bindEvents(container) {
    const reloadBtn = container.querySelector('#apkReloadBtn');
    if (reloadBtn) reloadBtn.addEventListener('click', () => loadData(true));

    const toggleBtn = container.querySelector('#apkTogglePreviewBtn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        state.showInlinePreview = !state.showInlinePreview;
        render();
      });
    }

    container.querySelectorAll('[data-apk-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-apk-action');
        const id = btn.getAttribute('data-id');
        const item = state.items.find(i => i.id === id);
        if (!item) return;

        if (action === 'select') {
          state.selectedId = item.id;
          state.showInlinePreview = true;
          render();
        } else if (action === 'copy') {
          copyText(driveViewUrl(item.id), `Tautan ${item.name} disalin.`);
        }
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

  window.ArsipProgramKerjaModule = {
    init,
    refresh: () => loadData(true),
    render,
    getState: () => state
  };

  function bootstrap() {
    updateSidebarBadge();
    loadData(false);
    const btn = document.getElementById('btnTabArsipProgramKerja');
    if (btn && !btn.dataset.apkBound) {
      btn.dataset.apkBound = '1';
      btn.addEventListener('click', () => init(false));
    }
    const panel = document.getElementById('tabArsipProgramKerja');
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
