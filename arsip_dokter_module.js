/**
 * Modul Arsip SIP, SPK & RKK Dokter (DPJP Ruang Kakap)
 * RSUD dr. Soedarso Provinsi Kalimantan Barat
 *
 * Sumber berkas: Google Drive Folder "SIP, SPK, RKK Dokter Enggang Gading 2"
 * https://drive.google.com/drive/folders/1YkxpG-Kk2kstjGC66XQ_Qk1_C_nCnOcI
 */
(function (window, document) {
  'use strict';

  const DEFAULT_FOLDER_ID = '1YkxpG-Kk2kstjGC66XQ_Qk1_C_nCnOcI';
  const DEFAULT_FOLDER_URL = `https://drive.google.com/drive/folders/${DEFAULT_FOLDER_ID}`;
  const DEFAULT_SPK_FOLDER_URL = 'https://drive.google.com/drive/folders/1Hcb3h6xt-mhpniN-J-L_WBKUwNNlNkB-';
  const DATA_URL = 'arsip_dokter_data.json';

  const state = {
    initialized: false,
    loading: false,
    error: '',
    folderUrl: DEFAULT_FOLDER_URL,
    spkRkkFolderUrl: DEFAULT_SPK_FOLDER_URL,
    updatedAt: '2026-12-24',
    doctors: [],
    search: '',
    filterSpesialisasi: 'ALL',
    filterStatus: 'ALL', // 'ALL' | 'HAS_ANY' | 'MISSING_ANY'
    viewMode: 'grid', // 'grid' | 'table'
    previewFile: null, // { doctorName, docType, id, name, size }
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
    const badge = document.getElementById('arsipDokterCountBadge');
    if (!badge) return;
    const total = state.doctors.length || 8;
    const ready = state.doctors.length
      ? state.doctors.filter(d => Boolean(d.sipFile || d.spkRkkFile)).length
      : 7;
    badge.textContent = `${ready}/${total}`;
    badge.style.display = 'inline-flex';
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
      state.spkRkkFolderUrl = json.spkRkkFolderUrl || DEFAULT_SPK_FOLDER_URL;
      state.updatedAt = json.updatedAt || '2026-12-24';
      state.doctors = Array.isArray(json.doctors) ? json.doctors : [];
    } catch (err) {
      state.error = `Gagal memuat indeks berkas dokter (${err.message || 'error'}).`;
    } finally {
      state.loading = false;
      updateSidebarBadge();
      render();
    }
  }

  function getFilteredDoctors() {
    const q = state.search.trim().toLowerCase();
    return state.doctors.filter(doc => {
      const hasAny = Boolean(doc.sipFile || doc.spkRkkFile);
      const isComplete = Boolean(doc.sipFile && doc.spkRkkFile);
      if (state.filterStatus === 'HAS_ANY' && !hasAny) return false;
      if (state.filterStatus === 'MISSING_ANY' && isComplete) return false;
      if (state.filterSpesialisasi !== 'ALL' && doc.subFolder !== state.filterSpesialisasi) return false;
      if (!q) return true;
      const hay = `${doc.name} ${doc.spesialisasi} ${doc.sipFile?.name || ''} ${doc.spkRkkFile?.name || ''}`.toLowerCase();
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
      `*REKAP ARSIP SIP, SPK & RKK DPJP RUANG KAKAP*`,
      `RSUD dr. Soedarso Pontianak`,
      `Total DPJP Kakap: *${state.doctors.length} Dokter*`,
      ``,
    ];
    state.doctors.forEach((doc, idx) => {
      const sipStatus = doc.sipFile ? 'Ada' : 'Belum ada';
      const spkStatus = doc.spkRkkFile ? 'Ada' : 'Belum ada';
      lines.push(`${idx + 1}. ${doc.name}`);
      lines.push(`   SIP/Berkas: ${sipStatus} | SPK & RKK: ${spkStatus}`);
    });
    lines.push('');
    lines.push(`Folder Google Drive Dokter:`);
    lines.push(state.folderUrl);
    copyText(lines.join('\n'), 'Rekap berkas DPJP Ruang Kakap berhasil disalin untuk WhatsApp.');
  }

  function renderDocSlot(doc, label, fileObj, docType, emptyFolderUrl) {
    if (!fileObj) {
      return `
        <div style="border:1px dashed var(--border-color);border-radius:9px;padding:9px 11px;display:flex;align-items:center;justify-content:space-between;gap:8px;background:rgba(248,250,252,0.7);">
          <div>
            <div style="font-size:0.74rem;font-weight:700;color:var(--text-secondary);">${esc(label)}</div>
            <div style="font-size:0.75rem;color:#92400e;">Belum ada berkas di folder Drive</div>
          </div>
          <a href="${esc(emptyFolderUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;white-space:nowrap;">Cek Drive</a>
        </div>
      `;
    }

    return `
      <div style="border:1px solid var(--border-color);border-radius:9px;padding:9px 11px;background:rgba(20,184,166,0.05);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
          <span style="font-size:0.74rem;font-weight:700;color:#0f766e;">${esc(label)}</span>
          <span style="font-size:0.71rem;color:var(--text-muted);">${esc(fileObj.size)}</span>
        </div>
        <div style="font-size:0.77rem;color:var(--text-primary);font-weight:600;margin-bottom:8px;word-break:break-word;">📄 ${esc(fileObj.name)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          <button type="button" class="btn btn-primary btn-sm" data-dok-action="preview" data-dok-id="${esc(doc.id)}" data-doc-type="${esc(docType)}">Pratinjau</button>
          <a href="${esc(driveViewUrl(fileObj.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Buka Drive</a>
          <a href="${esc(driveDownloadUrl(fileObj.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Unduh</a>
          <button type="button" class="btn btn-secondary btn-sm" data-dok-action="copy" data-dok-id="${esc(doc.id)}" data-doc-type="${esc(docType)}">Salin Link</button>
        </div>
      </div>
    `;
  }

  function renderGrid(filtered) {
    if (state.loading) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:12px;background:var(--bg-surface);color:var(--text-muted);">
          Memuat arsip DPJP Ruang Kakap...
        </div>
      `;
    }
    if (filtered.length === 0) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:12px;background:var(--bg-surface);color:var(--text-muted);">
          Tidak ada dokter yang cocok dengan filter pencarian.
        </div>
      `;
    }

    const cards = filtered.map(doc => {
      const hasSip = Boolean(doc.sipFile);
      const hasSpk = Boolean(doc.spkRkkFile);
      const badge = (hasSip && hasSpk)
        ? `<span style="display:inline-flex;padding:3px 9px;border-radius:999px;font-size:0.71rem;font-weight:700;background:#dcfce7;color:#166534;">Lengkap (2/2)</span>`
        : (hasSip || hasSpk)
          ? `<span style="display:inline-flex;padding:3px 9px;border-radius:999px;font-size:0.71rem;font-weight:700;background:#e0f2fe;color:#0369a1;">Parsial (1/2)</span>`
          : `<span style="display:inline-flex;padding:3px 9px;border-radius:999px;font-size:0.71rem;font-weight:700;background:#fef3c7;color:#92400e;">Belum Ada Berkas</span>`;

      return `
        <article style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:10px;box-shadow:0 1px 2px rgba(15,23,42,0.04);">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
            <div>
              <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.71rem;font-weight:700;background:rgba(14,165,233,0.13);color:#0369a1;margin-bottom:6px;">${esc(doc.subFolder)}</span>
              <h3 style="margin:0;font-size:0.95rem;font-weight:700;color:var(--text-primary);line-height:1.35;">${esc(doc.name)}</h3>
              <div style="font-size:0.77rem;color:var(--text-muted);margin-top:2px;">${esc(doc.spesialisasi)}</div>
            </div>
            ${badge}
          </div>
          ${renderDocSlot(doc, 'SIP / Berkas Dokter', doc.sipFile, 'sip', state.folderUrl)}
          ${renderDocSlot(doc, 'SPK & RKK Dokter 2026', doc.spkRkkFile, 'spkRkk', state.spkRkkFolderUrl)}
        </article>
      `;
    }).join('');

    return `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:14px;">${cards}</div>`;
  }

  function renderTable(filtered) {
    if (filtered.length === 0) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:12px;background:var(--bg-surface);color:var(--text-muted);">
          Tidak ada dokter yang cocok dengan filter pencarian.
        </div>
      `;
    }

    const rows = filtered.map((doc, idx) => {
      const sipCell = doc.sipFile
        ? `<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary btn-sm" data-dok-action="preview" data-dok-id="${esc(doc.id)}" data-doc-type="sip">Pratinjau</button>
            <a href="${esc(driveViewUrl(doc.sipFile.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Drive</a>
            <a href="${esc(driveDownloadUrl(doc.sipFile.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Unduh</a>
          </div>`
        : `<span style="color:#92400e;font-size:0.8rem;font-weight:600;">Belum ada</span>`;

      const spkCell = doc.spkRkkFile
        ? `<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary btn-sm" data-dok-action="preview" data-dok-id="${esc(doc.id)}" data-doc-type="spkRkk">Pratinjau</button>
            <a href="${esc(driveViewUrl(doc.spkRkkFile.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Drive</a>
            <a href="${esc(driveDownloadUrl(doc.spkRkkFile.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Unduh</a>
          </div>`
        : `<span style="color:#92400e;font-size:0.8rem;font-weight:600;">Belum ada</span>`;

      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>
            <div style="font-weight:700;color:var(--text-primary);">${esc(doc.name)}</div>
            <div style="font-size:0.76rem;color:var(--text-muted);">${esc(doc.spesialisasi)}</div>
          </td>
          <td>${sipCell}</td>
          <td>${spkCell}</td>
        </tr>
      `;
    }).join('');

    return `
      <div class="table-responsive" style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;overflow:auto;">
        <table class="data-table" style="width:100%;border-collapse:collapse;">
          <thead>
            <tr>
              <th style="width:48px;text-align:center;">No</th>
              <th>Nama DPJP Ruang Kakap</th>
              <th>SIP / Berkas Dokter</th>
              <th>SPK &amp; RKK 2026</th>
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
    return `
      <div id="arsipDokterModal" style="position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.68);display:flex;align-items:center;justify-content:center;padding:16px;" data-dok-backdrop="true">
        <div style="background:var(--bg-surface, #ffffff);border-radius:14px;width:min(1040px,100%);height:min(88vh,860px);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 48px rgba(15,23,42,0.28);border:1px solid var(--border-color);">
          <div style="padding:12px 16px;border-bottom:1px solid var(--border-color);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div>
              <div style="font-weight:700;font-size:0.96rem;color:var(--text-primary);">${esc(f.doctorName)}</div>
              <div style="font-size:0.78rem;color:var(--text-muted);">${esc(f.docType)} &bull; ${esc(f.name)} (${esc(f.size)})</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <a href="${esc(driveViewUrl(f.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Buka di Tab Baru</a>
              <a href="${esc(driveDownloadUrl(f.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="text-decoration:none;">Unduh PDF</a>
              <button type="button" class="btn btn-secondary btn-sm" data-dok-action="close-modal">Tutup</button>
            </div>
          </div>
          <div style="flex:1;background:#f8fafc;">
            <iframe src="${esc(drivePreviewUrl(f.id))}" title="Pratinjau ${esc(f.name)}" style="width:100%;height:100%;border:0;" allow="autoplay"></iframe>
          </div>
        </div>
      </div>
    `;
  }

  function render() {
    const container = document.getElementById('tabArsipDokter');
    if (!container) return;

    const total = state.doctors.length;
    const sipReady = state.doctors.filter(d => Boolean(d.sipFile)).length;
    const spkReady = state.doctors.filter(d => Boolean(d.spkRkkFile)).length;
    const anyReady = state.doctors.filter(d => Boolean(d.sipFile || d.spkRkkFile)).length;
    const filtered = getFilteredDoctors();
    const specs = Array.from(new Set(state.doctors.map(d => d.subFolder).filter(Boolean))).sort();

    container.innerHTML = `
      <div class="sk-wrap">
        <div class="sk-header-card">
          <div>
            <div class="sk-title-row">
              <h2>Arsip SIP, SPK &amp; RKK Dokter (DPJP Kakap)</h2>
              <span class="sk-pill sk-pill-live">${anyReady}/${total} Dokter Terarsip</span>
            </div>
            <p class="sk-subtitle">
              Berkas kredensial (SIP, SPK &amp; RKK) khusus untuk dokter spesialis Penyakit Dalam (DPJP) yang praktik di Ruang Kakap.
            </p>
            <div class="sk-sync-time">Pemutakhiran indeks: ${esc(state.updatedAt)} &bull; Sumber: Folder Google Drive SIP, SPK, RKK Dokter</div>
          </div>
          <div class="sk-header-actions">
            <a href="${esc(state.folderUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="text-decoration:none;">
              Buka Folder Google Drive
            </a>
            <button type="button" class="btn btn-secondary btn-sm" id="dokCopyWaBtn">
              Salin Rekap WA
            </button>
          </div>
        </div>

        ${state.error ? `<div class="sk-alert-err">${esc(state.error)}</div>` : ''}

        <div class="sk-kpi-grid">
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">DPJP Ruang Kakap</div>
            <div class="sk-kpi-val">${total}</div>
            <div class="sk-kpi-sub">Dokter yang praktik di Kakap</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Berkas SIP / Profil Ada</div>
            <div class="sk-kpi-val" style="color:#059669;">${sipReady}/${total}</div>
            <div class="sk-kpi-sub">Dari folder spesialisasi</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">SPK &amp; RKK 2026 Ada</div>
            <div class="sk-kpi-val" style="color:#0284c7;">${spkReady}/${total}</div>
            <div class="sk-kpi-sub">Dari folder SPK &amp; RKK 2026</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Perlu Dilengkapi</div>
            <div class="sk-kpi-val" style="color:${total - spkReady > 0 ? '#d97706' : '#059669'};">${total - spkReady}</div>
            <div class="sk-kpi-sub">Dokter belum ada SPK &amp; RKK 2026</div>
          </div>
        </div>

        <div style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:12px 14px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex:1;min-width:260px;">
            <input type="search" id="dokSearchInput" class="sk-input" placeholder="Cari nama dokter atau spesialisasi..." value="${esc(state.search)}" style="min-width:220px;flex:1;max-width:340px;" />
            <select id="dokFilterSpec" class="sk-select" aria-label="Filter spesialisasi">
              <option value="ALL" ${state.filterSpesialisasi === 'ALL' ? 'selected' : ''}>Semua Subspesialisasi</option>
              ${specs.map(s => `<option value="${esc(s)}" ${state.filterSpesialisasi === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
            </select>
            <select id="dokFilterStatus" class="sk-select" aria-label="Filter kelengkapan">
              <option value="ALL" ${state.filterStatus === 'ALL' ? 'selected' : ''}>Semua Status</option>
              <option value="HAS_ANY" ${state.filterStatus === 'HAS_ANY' ? 'selected' : ''}>Ada Berkas (${anyReady})</option>
              <option value="MISSING_ANY" ${state.filterStatus === 'MISSING_ANY' ? 'selected' : ''}>Belum Lengkap</option>
            </select>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="btn btn-sm ${state.viewMode === 'grid' ? 'btn-primary' : 'btn-secondary'}" data-dok-view="grid">Kartu</button>
            <button type="button" class="btn btn-sm ${state.viewMode === 'table' ? 'btn-primary' : 'btn-secondary'}" data-dok-view="table">Tabel</button>
          </div>
        </div>

        ${state.viewMode === 'grid' ? renderGrid(filtered) : renderTable(filtered)}
        ${renderPreviewModal()}
      </div>
    `;

    bindEvents(container);
  }

  function bindEvents(container) {
    const searchEl = container.querySelector('#dokSearchInput');
    if (searchEl) {
      searchEl.addEventListener('input', e => {
        state.search = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const nextInput = document.getElementById('dokSearchInput');
        if (nextInput) {
          nextInput.focus();
          if (typeof pos === 'number') nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    const specEl = container.querySelector('#dokFilterSpec');
    if (specEl) {
      specEl.addEventListener('change', e => {
        state.filterSpesialisasi = e.target.value;
        render();
      });
    }

    const statusEl = container.querySelector('#dokFilterStatus');
    if (statusEl) {
      statusEl.addEventListener('change', e => {
        state.filterStatus = e.target.value;
        render();
      });
    }

    const waBtn = container.querySelector('#dokCopyWaBtn');
    if (waBtn) {
      waBtn.addEventListener('click', copyWhatsappSummary);
    }

    container.querySelectorAll('[data-dok-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.viewMode = btn.getAttribute('data-dok-view') || 'grid';
        render();
      });
    });

    container.querySelectorAll('[data-dok-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-dok-action');
        if (action === 'close-modal') {
          state.previewFile = null;
          render();
          return;
        }
        const dokId = btn.getAttribute('data-dok-id');
        const docType = btn.getAttribute('data-doc-type');
        const doc = state.doctors.find(d => d.id === dokId);
        if (!doc) return;
        const fileObj = docType === 'spkRkk' ? doc.spkRkkFile : doc.sipFile;
        if (!fileObj) return;

        if (action === 'preview') {
          state.previewFile = {
            doctorName: doc.name,
            docType: docType === 'spkRkk' ? 'SPK & RKK Dokter 2026' : 'SIP / Berkas Dokter',
            id: fileObj.id,
            name: fileObj.name,
            size: fileObj.size,
          };
          render();
        } else if (action === 'copy') {
          copyText(driveViewUrl(fileObj.id), `Tautan ${fileObj.name} disalin.`);
        }
      });
    });

    const backdrop = container.querySelector('[data-dok-backdrop="true"]');
    if (backdrop) {
      backdrop.addEventListener('click', e => {
        if (e.target === backdrop) {
          state.previewFile = null;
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

  window.ArsipDokterModule = {
    init,
    render,
  };

  function bootstrap() {
    updateSidebarBadge();
    const btn = document.getElementById('btnTabArsipDokter');
    if (btn && !btn.dataset.arsipDokterBound) {
      btn.dataset.arsipDokterBound = '1';
      btn.addEventListener('click', () => {
        init();
      });
    }
    const panel = document.getElementById('tabArsipDokter');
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

