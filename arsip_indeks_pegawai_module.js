/**
 * Modul Arsip Indeks Pegawai Perawat Ruang Kakap
 * (Bukti Masa Kerja, Pangkat/Golongan, Ijazah Terakhir, Sertifikat Fungsional Khusus)
 *
 * Sumber berkas: Google Drive Folder "Update Data Indeks Pegawai Enggang Gading 2 (File responses)"
 * https://drive.google.com/drive/folders/1HmtALcTQKh8MhAfh2N27U-JPuxogVGlvwN-YZ5taGpp9qb9_BAbmFT4scexPMSZpoWnxD4F_
 */
(function (window, document) {
  'use strict';

  const DEFAULT_FOLDER_ID = '1HmtALcTQKh8MhAfh2N27U-JPuxogVGlvwN-YZ5taGpp9qb9_BAbmFT4scexPMSZpoWnxD4F_';
  const DEFAULT_FOLDER_URL = `https://drive.google.com/drive/folders/${DEFAULT_FOLDER_ID}`;
  const DATA_URL = 'arsip_indeks_pegawai_data.json';

  const CATEGORIES = [
    { key: 'masaKerja', label: 'Bukti Masa Kerja' },
    { key: 'pangkat', label: 'Pangkat / Golongan' },
    { key: 'ijazah', label: 'Ijazah Terakhir' },
    { key: 'sertifikat', label: 'Sertifikat Fungsional' },
  ];

  const state = {
    initialized: false,
    loading: false,
    folderUrl: DEFAULT_FOLDER_URL,
    updatedAt: '2026-12-28',
    categories: CATEGORIES,
    items: [],
    search: '',
    filterStatus: 'ALL',
    filterCategory: 'ALL',
    filterKepegawaian: 'ALL',
    viewMode: 'grid',
    previewFile: null, // { staffName, categoryLabel, id, name, size }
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

  function hasAccess() {
    return Boolean(
      window.KakapPortalAuth &&
      typeof window.KakapPortalAuth.canAccessIndeksPegawai === 'function' &&
      window.KakapPortalAuth.canAccessIndeksPegawai()
    );
  }

  function updateSidebarBadge() {
    const badge = document.getElementById('arsipIndeksPegawaiCountBadge');
    if (!badge) return;
    if (!hasAccess()) {
      badge.style.display = 'none';
      return;
    }
    const total = state.items.length || 22;
    const ready = state.items.length
      ? state.items.filter(item => Number(item.totalFiles) > 0).length
      : 8;
    badge.textContent = `${ready}/${total}`;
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
          state.folderUrl = json.folderUrl || DEFAULT_FOLDER_URL;
          state.updatedAt = json.updatedAt || '2026-12-28';
          if (Array.isArray(json.categories) && json.categories.length) {
            state.categories = json.categories;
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

  function getFilteredItems() {
    const q = state.search.trim().toLowerCase();
    return state.items.filter(item => {
      const hasFiles = Number(item.totalFiles) > 0;
      if (state.filterStatus === 'AVAILABLE' && !hasFiles) return false;
      if (state.filterStatus === 'MISSING' && hasFiles) return false;
      if (state.filterKepegawaian !== 'ALL' && item.statusKepegawaian !== state.filterKepegawaian) return false;
      if (state.filterCategory !== 'ALL') {
        const catFiles = (item.docs && item.docs[state.filterCategory]) || [];
        if (catFiles.length === 0) return false;
      }
      if (!q) return true;
      const allNames = Object.values(item.docs || {}).flat().map(f => f.name).join(' ');
      const hay = `${item.name} ${item.shortName} ${item.nip} ${item.role} ${allNames}`.toLowerCase();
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
    const ready = state.items.filter(i => Number(i.totalFiles) > 0);
    const missing = state.items.filter(i => Number(i.totalFiles) === 0);
    const lines = [
      `*REKAP ARSIP INDEKS PEGAWAI PERAWAT RUANG KAKAP*`,
      `RSUD dr. Soedarso Pontianak`,
      `Kelengkapan: *${ready.length}/${state.items.length} Perawat*`,
      ``,
    ];
    if (missing.length > 0) {
      lines.push(`*Belum Mengunggah (${missing.length}):*`);
      missing.forEach((m, idx) => {
        lines.push(`${idx + 1}. ${m.name} (${m.role})`);
      });
      lines.push('');
    }
    lines.push(`Folder Arsip Google Drive:`);
    lines.push(state.folderUrl);
    copyText(lines.join('\n'), 'Rekap kelengkapan Indeks Pegawai berhasil disalin untuk WhatsApp.');
  }

  function roleBadgeStyle(role) {
    if (role === 'KaRu') return 'background:rgba(14,165,233,0.14);color:#0369a1;border:1px solid rgba(14,165,233,0.3);';
    if (role && role.startsWith('KaTim')) return 'background:rgba(16,185,129,0.14);color:#047857;border:1px solid rgba(16,185,129,0.3);';
    return 'background:rgba(100,116,139,0.12);color:#475569;border:1px solid rgba(100,116,139,0.22);';
  }

  function renderFileChips(item, catKey, catLabel) {
    const files = (item.docs && item.docs[catKey]) || [];
    if (!files.length) {
      return `<div style="font-size:0.74rem;color:var(--text-muted);font-style:italic;">Belum ada berkas</div>`;
    }
    return files.map((f, idx) => `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px;border-radius:7px;background:rgba(20,184,166,0.08);margin-top:4px;">
        <span style="font-size:0.75rem;color:#0f766e;word-break:break-word;flex:1;">📄 ${esc(f.name)} <small style="color:var(--text-muted);">(${esc(f.size)})</small></span>
        <div style="display:flex;gap:4px;flex-shrink:0;">
          <button type="button" class="btn btn-primary btn-sm" style="padding:2px 7px;font-size:0.72rem;"
            data-aip-action="preview" data-staff-id="${esc(item.staffId)}" data-cat="${esc(catKey)}" data-idx="${idx}">Lihat</button>
          <a href="${esc(driveDownloadUrl(f.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="padding:2px 7px;font-size:0.72rem;text-decoration:none;">Unduh</a>
        </div>
      </div>
    `).join('');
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
      const hasFiles = Number(item.totalFiles) > 0;
      const statusBadge = hasFiles
        ? `<span style="display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border-radius:999px;font-size:0.72rem;font-weight:700;background:#dcfce7;color:#166534;">${item.totalFiles} Berkas</span>`
        : `<span style="display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border-radius:999px;font-size:0.72rem;font-weight:700;background:#fef3c7;color:#92400e;">Belum Unggah</span>`;

      const catBlocks = state.categories
        .filter(c => state.filterCategory === 'ALL' || c.key === state.filterCategory)
        .map(c => `
          <div style="margin-top:8px;padding-top:6px;border-top:1px dashed var(--border-color);">
            <div style="font-size:0.73rem;font-weight:700;color:var(--text-secondary);">${esc(c.label)}</div>
            ${renderFileChips(item, c.key, c.label)}
          </div>
        `).join('');

      return `
        <article style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 1px 2px rgba(15,23,42,0.04);">
          <div>
            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin-bottom:8px;">
              <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:700;${roleBadgeStyle(item.role)}">${esc(item.role)}</span>
                <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:600;background:var(--bg-muted, #f1f5f9);color:var(--text-secondary);">${esc(item.statusKepegawaian)}${item.gol ? ` &bull; ${esc(item.gol)}` : ''}</span>
              </div>
              ${statusBadge}
            </div>
            <h3 style="margin:0 0 4px 0;font-size:0.95rem;font-weight:700;color:var(--text-primary);line-height:1.35;">${esc(item.name)}</h3>
            <div style="font-size:0.78rem;color:var(--text-muted);margin-bottom:4px;">
              NIP/Status: <strong style="color:var(--text-secondary);">${esc(item.nip)}</strong>
            </div>
            ${catBlocks}
          </div>
        </article>
      `;
    }).join('');

    return `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:14px;">${cards}</div>`;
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
      const cellCount = (catKey) => {
        const list = (item.docs && item.docs[catKey]) || [];
        if (!list.length) return `<span style="color:#92400e;font-size:0.76rem;">—</span>`;
        return list.map((f, fIdx) => `
          <button type="button" class="btn btn-secondary btn-sm" style="margin:2px;padding:2px 7px;font-size:0.72rem;"
            data-aip-action="preview" data-staff-id="${esc(item.staffId)}" data-cat="${esc(catKey)}" data-idx="${fIdx}" title="${esc(f.name)}">
            📄 ${esc(f.size)}
          </button>
        `).join('');
      };

      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>
            <div style="font-weight:700;color:var(--text-primary);">${esc(item.name)}</div>
            <div style="font-size:0.76rem;color:var(--text-muted);">${esc(item.nip)}${item.gol ? ` &bull; Gol ${esc(item.gol)}` : ''}</div>
          </td>
          <td><span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.74rem;font-weight:700;${roleBadgeStyle(item.role)}">${esc(item.role)}</span></td>
          <td>${esc(item.statusKepegawaian)}</td>
          <td>${cellCount('masaKerja')}</td>
          <td>${cellCount('pangkat')}</td>
          <td>${cellCount('ijazah')}</td>
          <td>${cellCount('sertifikat')}</td>
        </tr>
      `;
    }).join('');

    return `
      <div class="table-responsive" style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;overflow:auto;">
        <table class="data-table" style="width:100%;border-collapse:collapse;">
          <thead>
            <tr>
              <th style="width:44px;text-align:center;">No</th>
              <th>Nama Perawat</th>
              <th>Jabatan</th>
              <th>Status</th>
              <th>Masa Kerja</th>
              <th>Pangkat / Gol</th>
              <th>Ijazah</th>
              <th>Sertifikat</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  function renderPreviewModal() {
    if (!state.previewFile) return '';
    const f = state.previewFile;
    const previewUrl = drivePreviewUrl(f.id);
    const viewUrl = driveViewUrl(f.id);
    const dlUrl = driveDownloadUrl(f.id);

    return `
      <div id="arsipIndeksPegawaiModal" role="dialog" aria-modal="true" aria-label="Pratinjau ${esc(f.name)}" style="position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.68);display:flex;align-items:center;justify-content:center;padding:16px;" data-aip-backdrop="true">
        <div style="background:var(--bg-surface, #ffffff);border-radius:14px;width:min(1040px,100%);height:min(88vh,860px);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 48px rgba(15,23,42,0.28);border:1px solid var(--border-color);">
          <div style="padding:12px 16px;border-bottom:1px solid var(--border-color);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div>
              <div style="font-weight:700;font-size:0.98rem;color:var(--text-primary);">${esc(f.staffName)} &bull; ${esc(f.categoryLabel)}</div>
              <div style="font-size:0.78rem;color:var(--text-muted);">${esc(f.name)} &bull; ${esc(f.size)}</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <a href="${esc(viewUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Buka di Tab Baru</a>
              <a href="${esc(dlUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="text-decoration:none;">Unduh</a>
              <button type="button" class="btn btn-secondary btn-sm" data-aip-action="close-modal">Tutup</button>
            </div>
          </div>
          <div style="flex:1;background:#f8fafc;">
            <iframe src="${esc(previewUrl)}" title="Pratinjau ${esc(f.name)}" style="width:100%;height:100%;border:0;" allow="autoplay"></iframe>
          </div>
        </div>
      </div>
    `;
  }

  function render() {
    const container = document.getElementById('tabArsipIndeksPegawai');
    if (!container) return;
    if (!hasAccess()) {
      container.innerHTML = '';
      return;
    }

    const total = state.items.length;
    const readyItems = state.items.filter(i => Number(i.totalFiles) > 0);
    const missingItems = state.items.filter(i => Number(i.totalFiles) === 0);
    const totalFiles = state.items.reduce((sum, i) => sum + (Number(i.totalFiles) || 0), 0);
    const filtered = getFilteredItems();

    container.innerHTML = `
      <div class="sk-wrap">
        <div class="sk-header-card">
          <div>
            <div class="sk-title-row">
              <h2>Arsip Indeks Pegawai Perawat Ruang Kakap</h2>
              <span class="sk-pill sk-pill-live">${readyItems.length}/${total} Perawat (${totalFiles} Berkas)</span>
            </div>
            <p class="sk-subtitle">
              Arsip dokumen kepegawaian (Bukti Masa Kerja, Pangkat/Golongan, Ijazah Terakhir, Sertifikat Fungsional) yang sudah disesuaikan dengan 22 perawat Ruang Kakap.
            </p>
            <div class="sk-sync-time">Pemutakhiran indeks: ${esc(state.updatedAt)} &bull; Sumber: Google Drive Update Data Indeks Pegawai</div>
          </div>
          <div class="sk-header-actions">
            <a href="${esc(state.folderUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="text-decoration:none;">
              Buka Folder Google Drive
            </a>
            <button type="button" class="btn btn-secondary btn-sm" id="aipCopyWaBtn">
              Salin Rekap WA
            </button>
            <button type="button" class="btn btn-secondary btn-sm" id="aipReloadBtn" ${state.loading ? 'disabled' : ''}>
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
            <div class="sk-kpi-label">Sudah Mengunggah</div>
            <div class="sk-kpi-val" style="color:#059669;">${readyItems.length}</div>
            <div class="sk-kpi-sub">${Math.round((readyItems.length / (total || 1)) * 100)}% perawat Ruang Kakap</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Belum Mengunggah</div>
            <div class="sk-kpi-val" style="color:${missingItems.length > 0 ? '#d97706' : '#059669'};">${missingItems.length}</div>
            <div class="sk-kpi-sub">Perlu pengisian form indeks</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Berkas Tersimpan</div>
            <div class="sk-kpi-val">${totalFiles}</div>
            <div class="sk-kpi-sub">4 kategori dokumen</div>
          </div>
        </div>

        <div style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:12px 14px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex:1;min-width:260px;">
            <input type="search" id="aipSearchInput" class="sk-input" placeholder="Cari nama perawat, NIP, atau nama berkas..." value="${esc(state.search)}" style="min-width:230px;flex:1;max-width:340px;" />
            <select id="aipFilterStatus" class="sk-select" aria-label="Filter status berkas">
              <option value="ALL" ${state.filterStatus === 'ALL' ? 'selected' : ''}>Semua Status (${total})</option>
              <option value="AVAILABLE" ${state.filterStatus === 'AVAILABLE' ? 'selected' : ''}>Sudah Unggah (${readyItems.length})</option>
              <option value="MISSING" ${state.filterStatus === 'MISSING' ? 'selected' : ''}>Belum Unggah (${missingItems.length})</option>
            </select>
            <select id="aipFilterCategory" class="sk-select" aria-label="Filter kategori dokumen">
              <option value="ALL" ${state.filterCategory === 'ALL' ? 'selected' : ''}>Semua Kategori</option>
              ${state.categories.map(c => `<option value="${esc(c.key)}" ${state.filterCategory === c.key ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
            </select>
            <select id="aipFilterKepegawaian" class="sk-select" aria-label="Filter status kepegawaian">
              <option value="ALL" ${state.filterKepegawaian === 'ALL' ? 'selected' : ''}>Semua Kepegawaian</option>
              <option value="PNS" ${state.filterKepegawaian === 'PNS' ? 'selected' : ''}>PNS</option>
              <option value="PPPK" ${state.filterKepegawaian === 'PPPK' ? 'selected' : ''}>PPPK</option>
              <option value="BLUD" ${state.filterKepegawaian === 'BLUD' ? 'selected' : ''}>BLUD</option>
            </select>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="btn btn-sm ${state.viewMode === 'grid' ? 'btn-primary' : 'btn-secondary'}" data-aip-view="grid">Kartu</button>
            <button type="button" class="btn btn-sm ${state.viewMode === 'table' ? 'btn-primary' : 'btn-secondary'}" data-aip-view="table">Tabel</button>
          </div>
        </div>

        ${state.viewMode === 'grid' ? renderGrid(filtered) : renderTable(filtered)}
        ${renderPreviewModal()}
      </div>
    `;

    bindEvents(container);
  }

  function bindEvents(container) {
    const searchEl = container.querySelector('#aipSearchInput');
    if (searchEl) {
      searchEl.addEventListener('input', e => {
        state.search = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const nextInput = document.getElementById('aipSearchInput');
        if (nextInput) {
          nextInput.focus();
          if (typeof pos === 'number') nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    const statusEl = container.querySelector('#aipFilterStatus');
    if (statusEl) {
      statusEl.addEventListener('change', e => {
        state.filterStatus = e.target.value;
        render();
      });
    }

    const catEl = container.querySelector('#aipFilterCategory');
    if (catEl) {
      catEl.addEventListener('change', e => {
        state.filterCategory = e.target.value;
        render();
      });
    }

    const kepegEl = container.querySelector('#aipFilterKepegawaian');
    if (kepegEl) {
      kepegEl.addEventListener('change', e => {
        state.filterKepegawaian = e.target.value;
        render();
      });
    }

    const waBtn = container.querySelector('#aipCopyWaBtn');
    if (waBtn) waBtn.addEventListener('click', copyWhatsappSummary);

    const reloadBtn = container.querySelector('#aipReloadBtn');
    if (reloadBtn) reloadBtn.addEventListener('click', () => loadData(true));

    container.querySelectorAll('[data-aip-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.viewMode = btn.getAttribute('data-aip-view') || 'grid';
        render();
      });
    });

    container.querySelectorAll('[data-aip-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-aip-action');
        if (action === 'close-modal') {
          state.previewFile = null;
          render();
          return;
        }
        if (action === 'preview') {
          const staffId = btn.getAttribute('data-staff-id');
          const catKey = btn.getAttribute('data-cat');
          const idx = Number(btn.getAttribute('data-idx') || 0);
          const item = state.items.find(i => i.staffId === staffId);
          if (!item || !item.docs || !item.docs[catKey] || !item.docs[catKey][idx]) return;
          const fileObj = item.docs[catKey][idx];
          const catObj = state.categories.find(c => c.key === catKey);
          state.previewFile = {
            staffName: item.name,
            categoryLabel: catObj ? catObj.label : catKey,
            id: fileObj.id,
            name: fileObj.name,
            size: fileObj.size,
          };
          render();
        }
      });
    });

    const backdrop = container.querySelector('[data-aip-backdrop="true"]');
    if (backdrop) {
      backdrop.addEventListener('click', e => {
        if (e.target === backdrop) {
          state.previewFile = null;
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

  window.ArsipIndeksPegawaiModule = {
    init,
    refresh: () => loadData(true),
    render,
    getState: () => state
  };

  function bootstrap() {
    updateSidebarBadge();
    loadData(false);
    const btn = document.getElementById('btnTabArsipIndeksPegawai');
    if (btn && !btn.dataset.aipBound) {
      btn.dataset.aipBound = '1';
      btn.addEventListener('click', () => init(false));
    }
    if (!document.body.dataset.aipEscBound) {
      document.body.dataset.aipEscBound = '1';
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && state.previewFile) {
          state.previewFile = null;
          render();
        }
      });
    }
    const panel = document.getElementById('tabArsipIndeksPegawai');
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
