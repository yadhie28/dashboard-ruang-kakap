/**
 * Modul Arsip Uraian Tugas 2026 Perawat Ruang Kakap
 * RSUD dr. Soedarso Provinsi Kalimantan Barat
 *
 * Sumber berkas: Google Drive Folder "URAIAN TUGAS 2026"
 * https://drive.google.com/drive/folders/1kbDW_c1xKM4Y7P5NkqlYx4QZTBNjiHr9
 */
(function (window, document) {
  'use strict';

  const DEFAULT_FOLDER_ID = '1kbDW_c1xKM4Y7P5NkqlYx4QZTBNjiHr9';
  const DEFAULT_FOLDER_URL = `https://drive.google.com/drive/folders/${DEFAULT_FOLDER_ID}`;
  const DATA_URL = 'arsip_uraian_tugas_data.json';

  const state = {
    initialized: false,
    loading: false,
    folderUrl: DEFAULT_FOLDER_URL,
    updatedAt: '2026-12-28',
    items: [],
    search: '',
    filterStatus: 'ALL',
    filterKepegawaian: 'ALL',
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
    const badge = document.getElementById('arsipUraianTugasCountBadge');
    if (!badge) return;
    const total = state.items.length || 22;
    const ready = state.items.length
      ? state.items.filter(item => Boolean(item.fileId)).length
      : 21;
    badge.textContent = `${ready}/${total}`;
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
      const hasFile = Boolean(item.fileId);
      if (state.filterStatus === 'AVAILABLE' && !hasFile) return false;
      if (state.filterStatus === 'MISSING' && hasFile) return false;
      if (state.filterKepegawaian !== 'ALL' && item.statusKepegawaian !== state.filterKepegawaian) return false;
      if (!q) return true;
      const hay = `${item.name} ${item.shortName} ${item.nip} ${item.role} ${item.fileName}`.toLowerCase();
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
    const ready = state.items.filter(i => Boolean(i.fileId));
    const missing = state.items.filter(i => !i.fileId);
    const lines = [
      `*REKAP ARSIP URAIAN TUGAS 2026 PERAWAT RUANG KAKAP*`,
      `RSUD dr. Soedarso Pontianak`,
      `Kelengkapan: *${ready.length}/${state.items.length} Perawat*`,
      ``,
    ];
    if (missing.length > 0) {
      lines.push(`*Belum Terunggah (${missing.length}):*`);
      missing.forEach((m, idx) => {
        lines.push(`${idx + 1}. ${m.name} (${m.role})`);
      });
      lines.push('');
    }
    lines.push(`Folder Arsip Google Drive:`);
    lines.push(state.folderUrl);
    copyText(lines.join('\n'), 'Rekap kelengkapan Uraian Tugas 2026 berhasil disalin untuk WhatsApp.');
  }

  function roleBadgeStyle(role) {
    if (role === 'KaRu') return 'background:rgba(14,165,233,0.14);color:#0369a1;border:1px solid rgba(14,165,233,0.3);';
    if (role && role.startsWith('KaTim')) return 'background:rgba(16,185,129,0.14);color:#047857;border:1px solid rgba(16,185,129,0.3);';
    return 'background:rgba(100,116,139,0.12);color:#475569;border:1px solid rgba(100,116,139,0.22);';
  }

  function renderGrid(filtered) {
    if (filtered.length === 0) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:12px;background:var(--bg-surface);color:var(--text-muted);">
          Tidak ada berkas perawat yang cocok dengan filter pencarian.
        </div>
      `;
    }

    const cards = filtered.map(item => {
      const hasFile = Boolean(item.fileId);
      const viewUrl = driveViewUrl(item.fileId);
      const dlUrl = driveDownloadUrl(item.fileId);
      const statusBadge = hasFile
        ? `<span style="display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border-radius:999px;font-size:0.72rem;font-weight:700;background:#dcfce7;color:#166534;">Tersedia &bull; ${esc(item.fileSize)}</span>`
        : `<span style="display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border-radius:999px;font-size:0.72rem;font-weight:700;background:#fef3c7;color:#92400e;">Belum Ada Berkas</span>`;

      const noteBadge = item.note
        ? `<span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.7rem;font-weight:600;background:#fce7f3;color:#9d174d;">${esc(item.note)}</span>`
        : '';

      const actions = hasFile
        ? `
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:12px;">
            <button type="button" class="btn btn-primary btn-sm" data-aut-action="preview" data-staff-id="${esc(item.staffId)}" style="flex:1;min-width:92px;">
              Pratinjau PDF
            </button>
            <a href="${esc(viewUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">
              Buka Drive
            </a>
            <a href="${esc(dlUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;" title="Unduh PDF">
              Unduh
            </a>
            <button type="button" class="btn btn-secondary btn-sm" data-aut-action="copy" data-staff-id="${esc(item.staffId)}" title="Salin tautan Google Drive">
              Salin Link
            </button>
          </div>
        `
        : `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px;padding-top:10px;border-top:1px dashed var(--border-color);font-size:0.78rem;color:var(--text-muted);">
            <span>Berkas belum diunggah ke folder Drive.</span>
            <a href="${esc(state.folderUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;white-space:nowrap;">
              Unggah di Drive
            </a>
          </div>
        `;

      return `
        <article style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 1px 2px rgba(15,23,42,0.04);">
          <div>
            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin-bottom:8px;">
              <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:700;${roleBadgeStyle(item.role)}">${esc(item.role)}</span>
                <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:600;background:var(--bg-muted, #f1f5f9);color:var(--text-secondary);">${esc(item.statusKepegawaian)}${item.gol ? ` &bull; ${esc(item.gol)}` : ''}</span>
                ${noteBadge}
              </div>
              ${statusBadge}
            </div>
            <h3 style="margin:0 0 4px 0;font-size:0.95rem;font-weight:700;color:var(--text-primary);line-height:1.35;">${esc(item.name)}</h3>
            <div style="font-size:0.78rem;color:var(--text-muted);margin-bottom:6px;">
              NIP/Status: <strong style="color:var(--text-secondary);">${esc(item.nip)}</strong>
            </div>
            ${hasFile ? `<div style="font-size:0.78rem;color:#0f766e;background:rgba(20,184,166,0.08);padding:6px 9px;border-radius:8px;word-break:break-word;">📄 ${esc(item.fileName)}</div>` : ''}
          </div>
          ${actions}
        </article>
      `;
    }).join('');

    return `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:14px;">${cards}</div>`;
  }

  function renderTable(filtered) {
    if (filtered.length === 0) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:12px;background:var(--bg-surface);color:var(--text-muted);">
          Tidak ada berkas perawat yang cocok dengan filter pencarian.
        </div>
      `;
    }

    const rows = filtered.map((item, idx) => {
      const hasFile = Boolean(item.fileId);
      const viewUrl = driveViewUrl(item.fileId);
      const dlUrl = driveDownloadUrl(item.fileId);
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>
            <div style="font-weight:700;color:var(--text-primary);">${esc(item.name)}</div>
            <div style="font-size:0.76rem;color:var(--text-muted);">${esc(item.nip)}${item.gol ? ` &bull; Gol ${esc(item.gol)}` : ''}</div>
          </td>
          <td><span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.74rem;font-weight:700;${roleBadgeStyle(item.role)}">${esc(item.role)}</span></td>
          <td>${esc(item.statusKepegawaian)}</td>
          <td>
            ${hasFile
              ? `<span style="color:#166534;font-weight:600;">${esc(item.fileName)}</span> <span style="font-size:0.75rem;color:var(--text-muted);">(${esc(item.fileSize)})</span>`
              : `<span style="color:#92400e;font-weight:600;">Belum ada berkas</span>`}
          </td>
          <td style="white-space:nowrap;">
            ${hasFile ? `
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-primary btn-sm" data-aut-action="preview" data-staff-id="${esc(item.staffId)}">Pratinjau</button>
                <a href="${esc(viewUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Drive</a>
                <a href="${esc(dlUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Unduh</a>
                <button type="button" class="btn btn-secondary btn-sm" data-aut-action="copy" data-staff-id="${esc(item.staffId)}">Link</button>
              </div>
            ` : `
              <a href="${esc(state.folderUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Unggah</a>
            `}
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
              <th>Nama Perawat</th>
              <th>Jabatan</th>
              <th>Status</th>
              <th>Berkas Uraian Tugas 2026</th>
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
    const previewUrl = drivePreviewUrl(item.fileId);
    const viewUrl = driveViewUrl(item.fileId);
    const dlUrl = driveDownloadUrl(item.fileId);

    return `
      <div id="arsipUraianTugasModal" role="dialog" aria-modal="true" aria-label="Pratinjau ${esc(item.fileName)}" style="position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.68);display:flex;align-items:center;justify-content:center;padding:16px;" data-aut-backdrop="true">
        <div style="background:var(--bg-surface, #ffffff);border-radius:14px;width:min(1040px,100%);height:min(88vh,860px);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 48px rgba(15,23,42,0.28);border:1px solid var(--border-color);">
          <div style="padding:12px 16px;border-bottom:1px solid var(--border-color);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div>
              <div style="font-weight:700;font-size:0.98rem;color:var(--text-primary);">${esc(item.name)}</div>
              <div style="font-size:0.78rem;color:var(--text-muted);">${esc(item.fileName)} &bull; ${esc(item.fileSize)}</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <a href="${esc(viewUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Buka di Tab Baru</a>
              <a href="${esc(dlUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="text-decoration:none;">Unduh PDF</a>
              <button type="button" class="btn btn-secondary btn-sm" data-aut-action="close-modal">Tutup</button>
            </div>
          </div>
          <div style="flex:1;background:#f8fafc;">
            <iframe src="${esc(previewUrl)}" title="Pratinjau ${esc(item.fileName)}" style="width:100%;height:100%;border:0;" allow="autoplay"></iframe>
          </div>
        </div>
      </div>
    `;
  }

  function render() {
    const container = document.getElementById('tabArsipUraianTugas');
    if (!container) return;

    const total = state.items.length;
    const readyItems = state.items.filter(i => Boolean(i.fileId));
    const missingItems = state.items.filter(i => !i.fileId);
    const totalMb = readyItems.reduce((sum, i) => sum + (Number(i.fileSizeMb) || 0), 0);
    const filtered = getFilteredItems();

    container.innerHTML = `
      <div class="sk-wrap">
        <div class="sk-header-card">
          <div>
            <div class="sk-title-row">
              <h2>Arsip Uraian Tugas 2026 Perawat Ruang Kakap</h2>
              <span class="sk-pill sk-pill-live">${readyItems.length}/${total} Berkas Tersedia</span>
            </div>
            <p class="sk-subtitle">
              Dokumen Uraian Tugas Tahun 2026 yang sudah disesuaikan dengan daftar resmi 22 perawat Ruang Kakap.
            </p>
            <div class="sk-sync-time">Pemutakhiran indeks: ${esc(state.updatedAt)} &bull; Sumber: Google Drive URAIAN TUGAS 2026</div>
          </div>
          <div class="sk-header-actions">
            <a href="${esc(state.folderUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="text-decoration:none;">
              Buka Folder Google Drive
            </a>
            <button type="button" class="btn btn-secondary btn-sm" id="autCopyWaBtn">
              Salin Rekap WA
            </button>
            <button type="button" class="btn btn-secondary btn-sm" id="autReloadBtn" ${state.loading ? 'disabled' : ''}>
              Muat Ulang
            </button>
          </div>
        </div>

        <div class="sk-kpi-grid">
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Perawat Kakap</div>
            <div class="sk-kpi-val">${total}</div>
            <div class="sk-kpi-sub">Sesuai daftar dinas ruang</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Uraian Tugas Ada</div>
            <div class="sk-kpi-val" style="color:#059669;">${readyItems.length}</div>
            <div class="sk-kpi-sub">${Math.round((readyItems.length / (total || 1)) * 100)}% terarsip di Drive</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Belum Ada Berkas</div>
            <div class="sk-kpi-val" style="color:${missingItems.length > 0 ? '#d97706' : '#059669'};">${missingItems.length}</div>
            <div class="sk-kpi-sub">Perlu unggah ke folder Drive</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Ukuran Arsip</div>
            <div class="sk-kpi-val">${totalMb.toFixed(1)} MB</div>
            <div class="sk-kpi-sub">Format dokumen PDF</div>
          </div>
        </div>

        <div style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:12px 14px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex:1;min-width:260px;">
            <input type="search" id="autSearchInput" class="sk-input" placeholder="Cari nama perawat, NIP, atau nama berkas..." value="${esc(state.search)}" style="min-width:230px;flex:1;max-width:340px;" />
            <select id="autFilterStatus" class="sk-select" aria-label="Filter status berkas">
              <option value="ALL" ${state.filterStatus === 'ALL' ? 'selected' : ''}>Semua Status (${total})</option>
              <option value="AVAILABLE" ${state.filterStatus === 'AVAILABLE' ? 'selected' : ''}>Tersedia (${readyItems.length})</option>
              <option value="MISSING" ${state.filterStatus === 'MISSING' ? 'selected' : ''}>Belum Ada Berkas (${missingItems.length})</option>
            </select>
            <select id="autFilterKepegawaian" class="sk-select" aria-label="Filter status kepegawaian">
              <option value="ALL" ${state.filterKepegawaian === 'ALL' ? 'selected' : ''}>Semua Kepegawaian</option>
              <option value="PNS" ${state.filterKepegawaian === 'PNS' ? 'selected' : ''}>PNS</option>
              <option value="PPPK" ${state.filterKepegawaian === 'PPPK' ? 'selected' : ''}>PPPK</option>
              <option value="BLUD" ${state.filterKepegawaian === 'BLUD' ? 'selected' : ''}>BLUD</option>
            </select>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="btn btn-sm ${state.viewMode === 'grid' ? 'btn-primary' : 'btn-secondary'}" data-aut-view="grid">Kartu</button>
            <button type="button" class="btn btn-sm ${state.viewMode === 'table' ? 'btn-primary' : 'btn-secondary'}" data-aut-view="table">Tabel</button>
          </div>
        </div>

        ${state.viewMode === 'grid' ? renderGrid(filtered) : renderTable(filtered)}
        ${renderPreviewModal()}
      </div>
    `;

    bindEvents(container);
  }

  function bindEvents(container) {
    const searchEl = container.querySelector('#autSearchInput');
    if (searchEl) {
      searchEl.addEventListener('input', e => {
        state.search = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const nextInput = document.getElementById('autSearchInput');
        if (nextInput) {
          nextInput.focus();
          if (typeof pos === 'number') nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    const statusEl = container.querySelector('#autFilterStatus');
    if (statusEl) {
      statusEl.addEventListener('change', e => {
        state.filterStatus = e.target.value;
        render();
      });
    }

    const kepegEl = container.querySelector('#autFilterKepegawaian');
    if (kepegEl) {
      kepegEl.addEventListener('change', e => {
        state.filterKepegawaian = e.target.value;
        render();
      });
    }

    const waBtn = container.querySelector('#autCopyWaBtn');
    if (waBtn) waBtn.addEventListener('click', copyWhatsappSummary);

    const reloadBtn = container.querySelector('#autReloadBtn');
    if (reloadBtn) reloadBtn.addEventListener('click', () => loadData(true));

    container.querySelectorAll('[data-aut-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.viewMode = btn.getAttribute('data-aut-view') || 'grid';
        render();
      });
    });

    container.querySelectorAll('[data-aut-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-aut-action');
        if (action === 'close-modal') {
          state.previewItem = null;
          render();
          return;
        }
        const staffId = btn.getAttribute('data-staff-id');
        const item = state.items.find(i => i.staffId === staffId);
        if (!item) return;

        if (action === 'preview') {
          state.previewItem = item;
          render();
        } else if (action === 'copy') {
          copyText(driveViewUrl(item.fileId), `Tautan Uraian Tugas 2026 ${item.shortName} disalin.`);
        }
      });
    });

    const backdrop = container.querySelector('[data-aut-backdrop="true"]');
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

  window.ArsipUraianTugasModule = {
    init,
    refresh: () => loadData(true),
    render,
    getState: () => state
  };

  function bootstrap() {
    updateSidebarBadge();
    loadData(false);
    const btn = document.getElementById('btnTabArsipUraianTugas');
    if (btn && !btn.dataset.autBound) {
      btn.dataset.autBound = '1';
      btn.addEventListener('click', () => init(false));
    }
    if (!document.body.dataset.autEscBound) {
      document.body.dataset.autEscBound = '1';
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && state.previewItem) {
          state.previewItem = null;
          render();
        }
      });
    }
    const panel = document.getElementById('tabArsipUraianTugas');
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

