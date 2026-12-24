/**
 * Modul Arsip SPO & Alur Pelayanan Ruang Kakap
 * RSUD dr. Soedarso Provinsi Kalimantan Barat
 *
 * Sumber berkas: Google Drive Folder "SPO & Alur"
 * https://drive.google.com/drive/folders/18yFXBO5s8kqYWNrJUqqXriEjWGP6tOpK
 */
(function (window, document) {
  'use strict';

  const DEFAULT_FOLDER_ID = '18yFXBO5s8kqYWNrJUqqXriEjWGP6tOpK';
  const DEFAULT_FOLDER_URL = `https://drive.google.com/drive/folders/${DEFAULT_FOLDER_ID}`;
  const DATA_URL = 'spo_alur_data.json';

  const state = {
    initialized: false,
    loading: false,
    error: '',
    folderUrl: DEFAULT_FOLDER_URL,
    updatedAt: '2026-12-24',
    categories: [],
    items: [],
    search: '',
    filterCategory: 'ALL',
    viewMode: 'grid', // 'grid' | 'table'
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
    const badge = document.getElementById('arsipSpoAlurCountBadge');
    if (!badge) return;
    const total = state.items.length;
    if (total > 0) {
      badge.textContent = String(total);
      badge.style.display = 'inline-flex';
    } else {
      badge.textContent = '147';
      badge.style.display = 'inline-flex';
    }
  }

  async function loadData() {
    state.loading = true;
    state.error = '';
    render();
    try {
      const resp = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      state.folderUrl = json.folderUrl || DEFAULT_FOLDER_URL;
      state.updatedAt = json.updatedAt || '2026-12-24';
      state.categories = Array.isArray(json.categories) ? json.categories : [];
      state.items = Array.isArray(json.items) ? json.items : [];
    } catch (err) {
      state.error = `Gagal memuat indeks SPO & Alur (${err.message || 'error'}).`;
    } finally {
      state.loading = false;
      updateSidebarBadge();
      render();
    }
  }

  function getCategoryCounts() {
    const counts = {};
    state.items.forEach(item => {
      const cat = item.category || 'LAINNYA';
      counts[cat] = (counts[cat] || 0) + 1;
    });
    return counts;
  }

  function getFilteredItems() {
    const q = state.search.trim().toLowerCase();
    return state.items.filter(item => {
      if (state.filterCategory !== 'ALL' && item.category !== state.filterCategory) return false;
      if (!q) return true;
      const hay = `${item.name} ${item.category} ${item.path || ''}`.toLowerCase();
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
    const counts = getCategoryCounts();
    const lines = [
      `*ARSIP SPO & ALUR PELAYANAN RUANG KAKAP*`,
      `RSUD dr. Soedarso Pontianak`,
      `Total Dokumen: *${state.items.length} berkas* (${Object.keys(counts).length} kategori)`,
      ``,
    ];
    Object.keys(counts).sort().forEach((cat, idx) => {
      lines.push(`${idx + 1}. ${cat}: ${counts[cat]} berkas`);
    });
    lines.push('');
    lines.push(`Folder Google Drive:`);
    lines.push(state.folderUrl);
    copyText(lines.join('\n'), 'Daftar kategori SPO & Alur berhasil disalin untuk WhatsApp.');
  }

  function categoryBadgeStyle(category) {
    if (category === 'ALUR') return 'background:rgba(14,165,233,0.14);color:#0369a1;border:1px solid rgba(14,165,233,0.3);';
    if (category.includes('CODE BLUE') || category.includes('GADAR') || category.includes('BENCANA')) {
      return 'background:rgba(239,68,68,0.12);color:#b91c1c;border:1px solid rgba(239,68,68,0.28);';
    }
    if (category.includes('PPI') || category.includes('ISOLASI')) {
      return 'background:rgba(16,185,129,0.14);color:#047857;border:1px solid rgba(16,185,129,0.3);';
    }
    if (category.includes('KEPERAWATAN')) {
      return 'background:rgba(99,102,241,0.13);color:#4338ca;border:1px solid rgba(99,102,241,0.28);';
    }
    return 'background:rgba(100,116,139,0.12);color:#475569;border:1px solid rgba(100,116,139,0.22);';
  }

  function fileExtLabel(name, mimeType) {
    const m = String(name || '').match(/\.([a-zA-Z0-9]+)$/);
    if (m) return m[1].toUpperCase();
    if (String(mimeType || '').includes('pdf')) return 'PDF';
    return 'FILE';
  }

  function renderGrid(filtered) {
    if (state.loading) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:12px;background:var(--bg-surface);color:var(--text-muted);">
          Memuat indeks berkas SPO &amp; Alur...
        </div>
      `;
    }
    if (filtered.length === 0) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:12px;background:var(--bg-surface);color:var(--text-muted);">
          Tidak ada berkas SPO atau Alur yang cocok dengan kata kunci pencarian.
        </div>
      `;
    }

    const cards = filtered.map(item => {
      const viewUrl = driveViewUrl(item.id);
      const dlUrl = driveDownloadUrl(item.id);
      const ext = fileExtLabel(item.name, item.mimeType);

      return `
        <article style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 1px 2px rgba(15,23,42,0.04);">
          <div>
            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin-bottom:8px;">
              <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.71rem;font-weight:700;${categoryBadgeStyle(item.category)}">${esc(item.category)}</span>
              <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.71rem;font-weight:600;background:var(--bg-muted, #f1f5f9);color:var(--text-secondary);white-space:nowrap;">${esc(ext)} &bull; ${esc(item.size)}</span>
            </div>
            <h3 style="margin:0 0 6px 0;font-size:0.92rem;font-weight:700;color:var(--text-primary);line-height:1.38;word-break:break-word;">${esc(item.name)}</h3>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:12px;">
            <button type="button" class="btn btn-primary btn-sm" data-spo-action="preview" data-file-id="${esc(item.id)}" style="flex:1;min-width:90px;">
              Pratinjau
            </button>
            <a href="${esc(viewUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">
              Buka Drive
            </a>
            <a href="${esc(dlUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">
              Unduh
            </a>
            <button type="button" class="btn btn-secondary btn-sm" data-spo-action="copy" data-file-id="${esc(item.id)}" title="Salin tautan Google Drive">
              Salin Link
            </button>
          </div>
        </article>
      `;
    }).join('');

    return `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(305px,1fr));gap:14px;">${cards}</div>`;
  }

  function renderTable(filtered) {
    if (filtered.length === 0) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:12px;background:var(--bg-surface);color:var(--text-muted);">
          Tidak ada berkas SPO atau Alur yang cocok dengan kata kunci pencarian.
        </div>
      `;
    }

    const rows = filtered.map((item, idx) => {
      const viewUrl = driveViewUrl(item.id);
      const dlUrl = driveDownloadUrl(item.id);
      const ext = fileExtLabel(item.name, item.mimeType);
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td><span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:700;${categoryBadgeStyle(item.category)}">${esc(item.category)}</span></td>
          <td style="font-weight:600;color:var(--text-primary);word-break:break-word;">${esc(item.name)}</td>
          <td style="white-space:nowrap;">${esc(ext)} &bull; ${esc(item.size)}</td>
          <td style="white-space:nowrap;">
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary btn-sm" data-spo-action="preview" data-file-id="${esc(item.id)}">Pratinjau</button>
              <a href="${esc(viewUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Drive</a>
              <a href="${esc(dlUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Unduh</a>
              <button type="button" class="btn btn-secondary btn-sm" data-spo-action="copy" data-file-id="${esc(item.id)}">Link</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    return `
      <div class="table-responsive" style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;overflow:auto;">
        <table class="data-table" style="width:100%;border-collapse:collapse;">
          <thead>
            <tr>
              <th style="width:48px;text-align:center;">No</th>
              <th>Kategori</th>
              <th>Nama Dokumen SPO / Alur</th>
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
    const previewUrl = drivePreviewUrl(item.id);
    const viewUrl = driveViewUrl(item.id);
    const dlUrl = driveDownloadUrl(item.id);

    return `
      <div id="arsipSpoAlurModal" style="position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.68);display:flex;align-items:center;justify-content:center;padding:16px;" data-spo-backdrop="true">
        <div style="background:var(--bg-surface, #ffffff);border-radius:14px;width:min(1040px,100%);height:min(88vh,860px);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 48px rgba(15,23,42,0.28);border:1px solid var(--border-color);">
          <div style="padding:12px 16px;border-bottom:1px solid var(--border-color);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div>
              <div style="font-weight:700;font-size:0.96rem;color:var(--text-primary);">${esc(item.name)}</div>
              <div style="font-size:0.78rem;color:var(--text-muted);">${esc(item.category)} &bull; ${esc(item.size)}</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <a href="${esc(viewUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Buka di Tab Baru</a>
              <a href="${esc(dlUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="text-decoration:none;">Unduh</a>
              <button type="button" class="btn btn-secondary btn-sm" data-spo-action="close-modal">Tutup</button>
            </div>
          </div>
          <div style="flex:1;background:#f8fafc;">
            <iframe src="${esc(previewUrl)}" title="Pratinjau ${esc(item.name)}" style="width:100%;height:100%;border:0;" allow="autoplay"></iframe>
          </div>
        </div>
      </div>
    `;
  }

  function render() {
    const container = document.getElementById('tabArsipSpoAlur');
    if (!container) return;

    const counts = getCategoryCounts();
    const catNames = Object.keys(counts).sort();
    const total = state.items.length;
    const totalMb = state.items.reduce((sum, i) => sum + (Number(i.sizeMb) || 0), 0);
    const alurCount = counts.ALUR || 0;
    const filtered = getFilteredItems();

    const quickCats = ['ALL', 'ALUR', 'SOP KEPERAWATAN', 'SOP TINDAKAN KEPERAWATAN', 'SOP PPI', 'SOP CODE BLUE', 'SOP FARMASI', 'SOP GADAR', 'SOP PELAYANAN'];
    const quickPills = quickCats
      .filter(cat => cat === 'ALL' || counts[cat])
      .map(cat => {
        const active = state.filterCategory === cat;
        const label = cat === 'ALL' ? `Semua (${total})` : `${cat} (${counts[cat]})`;
        return `<button type="button" class="btn btn-sm ${active ? 'btn-primary' : 'btn-secondary'}" data-spo-cat="${esc(cat)}" style="font-size:0.76rem;padding:4px 10px;">${esc(label)}</button>`;
      }).join('');

    container.innerHTML = `
      <div class="sk-wrap">
        <div class="sk-header-card">
          <div>
            <div class="sk-title-row">
              <h2>Arsip SPO &amp; Alur Ruang Kakap</h2>
              <span class="sk-pill sk-pill-live">${total} Berkas</span>
            </div>
            <p class="sk-subtitle">
              Kumpulan Standar Prosedur Operasional (SPO) klinis, PPI, farmasi, kegawatdaruratan, dan alur pelayanan Ruang Kakap.
            </p>
            <div class="sk-sync-time">Pemutakhiran indeks: ${esc(state.updatedAt)} &bull; Sumber: Folder Google Drive SPO &amp; Alur</div>
          </div>
          <div class="sk-header-actions">
            <a href="${esc(state.folderUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="text-decoration:none;">
              Buka Folder Google Drive
            </a>
            <button type="button" class="btn btn-secondary btn-sm" id="spoCopyWaBtn">
              Salin Daftar WA
            </button>
          </div>
        </div>

        ${state.error ? `<div class="sk-alert-err">${esc(state.error)}</div>` : ''}

        <div class="sk-kpi-grid">
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Berkas Arsip</div>
            <div class="sk-kpi-val">${total}</div>
            <div class="sk-kpi-sub">Dokumen SPO &amp; Alur aktif</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Kategori Layanan</div>
            <div class="sk-kpi-val" style="color:#0284c7;">${catNames.length}</div>
            <div class="sk-kpi-sub">Kelompok folder Google Drive</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Alur Pelayanan</div>
            <div class="sk-kpi-val" style="color:#059669;">${alurCount}</div>
            <div class="sk-kpi-sub">Alur penerimaan &amp; pajanan</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Ukuran Arsip</div>
            <div class="sk-kpi-val">${totalMb.toFixed(1)} MB</div>
            <div class="sk-kpi-sub">Tersimpan aman di Drive</div>
          </div>
        </div>

        <div style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:12px 14px;margin-bottom:14px;display:flex;flex-direction:column;gap:10px;">
          <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
            <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex:1;min-width:260px;">
              <input type="search" id="spoSearchInput" class="sk-input" placeholder="Cari judul SPO, tindakan, atau alur..." value="${esc(state.search)}" style="min-width:230px;flex:1;max-width:360px;" />
              <select id="spoFilterCategory" class="sk-select" aria-label="Filter kategori SPO & Alur">
                <option value="ALL" ${state.filterCategory === 'ALL' ? 'selected' : ''}>Semua Kategori (${total})</option>
                ${catNames.map(cat => `<option value="${esc(cat)}" ${state.filterCategory === cat ? 'selected' : ''}>${esc(cat)} (${counts[cat]})</option>`).join('')}
              </select>
            </div>
            <div style="display:flex;gap:6px;align-items:center;">
              <span style="font-size:0.78rem;color:var(--text-muted);margin-right:4px;">Menampilkan <strong>${filtered.length}</strong> berkas</span>
              <button type="button" class="btn btn-sm ${state.viewMode === 'grid' ? 'btn-primary' : 'btn-secondary'}" data-spo-view="grid">Kartu</button>
              <button type="button" class="btn btn-sm ${state.viewMode === 'table' ? 'btn-primary' : 'btn-secondary'}" data-spo-view="table">Tabel</button>
            </div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${quickPills}
          </div>
        </div>

        ${state.viewMode === 'grid' ? renderGrid(filtered) : renderTable(filtered)}
        ${renderPreviewModal()}
      </div>
    `;

    bindEvents(container);
  }

  function bindEvents(container) {
    const searchEl = container.querySelector('#spoSearchInput');
    if (searchEl) {
      searchEl.addEventListener('input', e => {
        state.search = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const nextInput = document.getElementById('spoSearchInput');
        if (nextInput) {
          nextInput.focus();
          if (typeof pos === 'number') nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    const catEl = container.querySelector('#spoFilterCategory');
    if (catEl) {
      catEl.addEventListener('change', e => {
        state.filterCategory = e.target.value;
        render();
      });
    }

    const waBtn = container.querySelector('#spoCopyWaBtn');
    if (waBtn) {
      waBtn.addEventListener('click', copyWhatsappSummary);
    }

    container.querySelectorAll('[data-spo-cat]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.filterCategory = btn.getAttribute('data-spo-cat') || 'ALL';
        render();
      });
    });

    container.querySelectorAll('[data-spo-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.viewMode = btn.getAttribute('data-spo-view') || 'grid';
        render();
      });
    });

    container.querySelectorAll('[data-spo-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-spo-action');
        if (action === 'close-modal') {
          state.previewItem = null;
          render();
          return;
        }
        const fileId = btn.getAttribute('data-file-id');
        const item = state.items.find(i => i.id === fileId);
        if (!item) return;

        if (action === 'preview') {
          state.previewItem = item;
          render();
        } else if (action === 'copy') {
          copyText(driveViewUrl(item.id), `Tautan "${item.name}" disalin.`);
        }
      });
    });

    const backdrop = container.querySelector('[data-spo-backdrop="true"]');
    if (backdrop) {
      backdrop.addEventListener('click', e => {
        if (e.target === backdrop) {
          state.previewItem = null;
          render();
        }
      });
    }
  }

  function init() {
    updateSidebarBadge();
    if (!state.initialized) {
      state.initialized = true;
      loadData();
      return;
    }
    render();
  }

  window.ArsipSpoAlurModule = {
    init,
    render,
  };

  function bootstrap() {
    updateSidebarBadge();
    const btn = document.getElementById('btnTabArsipSpoAlur');
    if (btn && !btn.dataset.arsipSpoBound) {
      btn.dataset.arsipSpoBound = '1';
      btn.addEventListener('click', () => {
        init();
      });
    }
    const panel = document.getElementById('tabArsipSpoAlur');
    if (panel && panel.classList.contains('active')) {
      init();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(window, document);

