/**
 * Modul Arsip STR, SIP, SPK & RKK Dokter (DPJP & Dokter Umum Ruang Kakap)
 * RSUD dr. Soedarso Provinsi Kalimantan Barat
 *
 * Sumber berkas: Google Drive Folder "SIP, SPK, RKK Dokter Enggang Gading 2"
 * https://drive.google.com/drive/folders/1YkxpG-Kk2kstjGC66XQ_Qk1_C_nCnOcI
 */
(function (window, document) {
  'use strict';

  const DEFAULT_FOLDER_ID = '1YkxpG-Kk2kstjGC66XQ_Qk1_C_nCnOcI';
  const DEFAULT_FOLDER_URL = `https://drive.google.com/drive/folders/${DEFAULT_FOLDER_ID}`;
  const DEFAULT_UMUM_FOLDER_URL = 'https://drive.google.com/drive/folders/1RD8_JePmF_DVgzv58dn0nlcyZPufpe6C';
  const DEFAULT_SPK_FOLDER_URL = 'https://drive.google.com/drive/folders/1Hcb3h6xt-mhpniN-J-L_WBKUwNNlNkB-';
  const DATA_URL = 'arsip_dokter_data.json';

  const state = {
    initialized: false,
    loading: false,
    error: '',
    folderUrl: DEFAULT_FOLDER_URL,
    dokterUmumFolderUrl: DEFAULT_UMUM_FOLDER_URL,
    spkRkkFolderUrl: DEFAULT_SPK_FOLDER_URL,
    updatedAt: '2026-12-24',
    doctors: [],
    search: '',
    filterKategori: 'ALL', // 'ALL' | 'DPJP' | 'Dokter Umum'
    filterSpesialisasi: 'ALL',
    filterStatus: 'ALL', // 'ALL' | 'COMPLETE' | 'PARTIAL' | 'MISSING'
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

  function docCompletenessCount(doc) {
    return (doc.strFile ? 1 : 0) + (doc.sipFile ? 1 : 0) + (doc.spkRkkFile ? 1 : 0);
  }

  function updateSidebarBadge() {
    const badge = document.getElementById('arsipDokterCountBadge');
    if (!badge) return;
    const total = state.doctors.length || 36;
    const ready = state.doctors.length
      ? state.doctors.filter(d => docCompletenessCount(d) > 0).length
      : 33;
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
      state.dokterUmumFolderUrl = json.dokterUmumFolderUrl || DEFAULT_UMUM_FOLDER_URL;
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
      const count = docCompletenessCount(doc);
      if (state.filterKategori !== 'ALL' && (doc.kategori || 'DPJP') !== state.filterKategori) return false;
      if (state.filterStatus === 'COMPLETE' && count < 3) return false;
      if (state.filterStatus === 'PARTIAL' && (count === 0 || count === 3)) return false;
      if (state.filterStatus === 'MISSING' && count === 3) return false;
      if (state.filterSpesialisasi !== 'ALL' && doc.subFolder !== state.filterSpesialisasi) return false;
      if (!q) return true;
      const hay = `${doc.name} ${doc.kategori || ''} ${doc.spesialisasi} ${doc.strFile?.name || ''} ${doc.sipFile?.name || ''} ${doc.spkRkkFile?.name || ''}`.toLowerCase();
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
    const dpjp = state.doctors.filter(d => (d.kategori || 'DPJP') === 'DPJP');
    const umum = state.doctors.filter(d => d.kategori === 'Dokter Umum');
    const lines = [
      `*REKAP ARSIP STR, SIP, SPK & RKK DOKTER PRAKTIK RUANG KAKAP*`,
      `RSUD dr. Soedarso Pontianak`,
      `Total PPA Dokter: *${state.doctors.length} Dokter* (${dpjp.length} DPJP, ${umum.length} Dokter Umum)`,
      ``,
    ];
    state.doctors.forEach((doc, idx) => {
      const strStatus = doc.strFile ? 'Ada' : 'Belum';
      const sipStatus = doc.sipFile ? 'Ada' : 'Belum';
      const spkStatus = doc.spkRkkFile ? 'Ada' : 'Belum';
      lines.push(`${idx + 1}. ${doc.name} [${doc.kategori || 'DPJP'}]`);
      lines.push(`   STR: ${strStatus} | SIP: ${sipStatus} | SPK & RKK: ${spkStatus}`);
    });
    lines.push('');
    lines.push(`Folder Google Drive Dokter:`);
    lines.push(state.folderUrl);
    copyText(lines.join('\n'), 'Rekap berkas STR, SIP, SPK & RKK dokter berhasil disalin untuk WhatsApp.');
  }

  function renderDocSlot(doc, label, fileObj, docType, emptyFolderUrl) {
    if (!fileObj) {
      return `
        <div style="border:1px dashed var(--border-color);border-radius:9px;padding:8px 10px;display:flex;align-items:center;justify-content:space-between;gap:8px;background:rgba(248,250,252,0.7);">
          <div>
            <div style="font-size:0.73rem;font-weight:700;color:var(--text-secondary);">${esc(label)}</div>
            <div style="font-size:0.73rem;color:#92400e;">Belum ada berkas terpisah di Drive</div>
          </div>
          <a href="${esc(emptyFolderUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;white-space:nowrap;">Unggah</a>
        </div>
      `;
    }

    return `
      <div style="border:1px solid var(--border-color);border-radius:9px;padding:8px 10px;background:rgba(20,184,166,0.05);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
          <span style="font-size:0.73rem;font-weight:700;color:#0f766e;">${esc(label)}</span>
          <span style="font-size:0.7rem;color:var(--text-muted);">${esc(fileObj.size)}</span>
        </div>
        <div style="font-size:0.76rem;color:var(--text-primary);font-weight:600;margin-bottom:7px;word-break:break-word;">📄 ${esc(fileObj.name)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          <button type="button" class="btn btn-primary btn-sm" data-dok-action="preview" data-dok-id="${esc(doc.id)}" data-doc-type="${esc(docType)}">Pratinjau</button>
          <a href="${esc(driveViewUrl(fileObj.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Drive</a>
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
          Memuat arsip DPJP &amp; Dokter Umum Ruang Kakap...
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
      const count = docCompletenessCount(doc);
      const isUmum = doc.kategori === 'Dokter Umum';
      const katStyle = isUmum
        ? 'background:rgba(16,185,129,0.14);color:#047857;'
        : 'background:rgba(14,165,233,0.13);color:#0369a1;';
      const badge = count === 3
        ? `<span style="display:inline-flex;padding:3px 9px;border-radius:999px;font-size:0.71rem;font-weight:700;background:#dcfce7;color:#166534;">Lengkap (3/3)</span>`
        : count > 0
          ? `<span style="display:inline-flex;padding:3px 9px;border-radius:999px;font-size:0.71rem;font-weight:700;background:#e0f2fe;color:#0369a1;">Parsial (${count}/3)</span>`
          : `<span style="display:inline-flex;padding:3px 9px;border-radius:999px;font-size:0.71rem;font-weight:700;background:#fef3c7;color:#92400e;">Belum Ada Berkas</span>`;
      const sipFolder = isUmum ? state.dokterUmumFolderUrl : state.folderUrl;

      return `
        <article style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:9px;box-shadow:0 1px 2px rgba(15,23,42,0.04);">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
            <div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
                <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.71rem;font-weight:700;${katStyle}">${esc(doc.kategori || 'DPJP')}</span>
                <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.71rem;font-weight:600;background:var(--bg-muted,#f1f5f9);color:var(--text-secondary);">${esc(doc.subFolder)}</span>
              </div>
              <h3 style="margin:0;font-size:0.94rem;font-weight:700;color:var(--text-primary);line-height:1.35;">${esc(doc.name)}</h3>
              <div style="font-size:0.76rem;color:var(--text-muted);margin-top:2px;">${esc(doc.spesialisasi)}</div>
            </div>
            ${badge}
          </div>
          ${renderDocSlot(doc, 'STR (Surat Tanda Registrasi)', doc.strFile, 'str', sipFolder)}
          ${renderDocSlot(doc, 'SIP (Surat Izin Praktik)', doc.sipFile, 'sip', sipFolder)}
          ${renderDocSlot(doc, 'SPK & RKK Dokter 2026', doc.spkRkkFile, 'spkRkk', state.spkRkkFolderUrl)}
        </article>
      `;
    }).join('');

    return `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:14px;">${cards}</div>`;
  }

  function renderFileCell(doc, fileObj, docType, emptyUrl) {
    if (!fileObj) {
      return `<a href="${esc(emptyUrl)}" target="_blank" rel="noopener noreferrer" style="color:#92400e;font-size:0.78rem;font-weight:600;text-decoration:underline;">Belum ada</a>`;
    }
    return `<div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;">
      <button type="button" class="btn btn-primary btn-sm" data-dok-action="preview" data-dok-id="${esc(doc.id)}" data-doc-type="${esc(docType)}">Pratinjau</button>
      <a href="${esc(driveViewUrl(fileObj.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Drive</a>
      <a href="${esc(driveDownloadUrl(fileObj.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">Unduh</a>
    </div>`;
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
      const sipFolder = doc.kategori === 'Dokter Umum' ? state.dokterUmumFolderUrl : state.folderUrl;
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>
            <div style="font-weight:700;color:var(--text-primary);">${esc(doc.name)}</div>
            <div style="font-size:0.75rem;color:var(--text-muted);">${esc(doc.kategori || 'DPJP')} &bull; ${esc(doc.spesialisasi)}</div>
          </td>
          <td>${renderFileCell(doc, doc.strFile, 'str', sipFolder)}</td>
          <td>${renderFileCell(doc, doc.sipFile, 'sip', sipFolder)}</td>
          <td>${renderFileCell(doc, doc.spkRkkFile, 'spkRkk', state.spkRkkFolderUrl)}</td>
        </tr>
      `;
    }).join('');

    return `
      <div class="table-responsive" style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;overflow:auto;">
        <table class="data-table" style="width:100%;border-collapse:collapse;">
          <thead>
            <tr>
              <th style="width:48px;text-align:center;">No</th>
              <th>Nama Dokter Praktik Kakap</th>
              <th>STR</th>
              <th>SIP</th>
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
    const dpjpCount = state.doctors.filter(d => (d.kategori || 'DPJP') === 'DPJP').length;
    const umumCount = state.doctors.filter(d => d.kategori === 'Dokter Umum').length;
    const strReady = state.doctors.filter(d => Boolean(d.strFile)).length;
    const sipReady = state.doctors.filter(d => Boolean(d.sipFile)).length;
    const spkReady = state.doctors.filter(d => Boolean(d.spkRkkFile)).length;
    const anyReady = state.doctors.filter(d => docCompletenessCount(d) > 0).length;
    const completeReady = state.doctors.filter(d => docCompletenessCount(d) === 3).length;
    const filtered = getFilteredDoctors();
    const specs = Array.from(new Set(state.doctors.map(d => d.subFolder).filter(Boolean))).sort();

    container.innerHTML = `
      <div class="sk-wrap">
        <div class="sk-header-card">
          <div>
            <div class="sk-title-row">
              <h2>Arsip STR, SIP, SPK &amp; RKK Dokter (DPJP &amp; Dokter Umum Kakap)</h2>
              <span class="sk-pill sk-pill-live">${anyReady}/${total} Dokter Terarsip</span>
            </div>
            <p class="sk-subtitle">
              Kelengkapan berkas kredensial wajib (STR, SIP, SPK &amp; RKK) bagi seluruh PPA Dokter (${dpjpCount} DPJP &amp; ${umumCount} Dokter Umum) yang praktik di Ruang Kakap.
            </p>
            <div class="sk-sync-time">Pemutakhiran indeks: ${esc(state.updatedAt)} &bull; Sumber: Google Drive DPJP, Dokter Umum &amp; SPK/RKK 2026</div>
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
            <div class="sk-kpi-label">Total PPA Dokter Kakap</div>
            <div class="sk-kpi-val">${total}</div>
            <div class="sk-kpi-sub">${dpjpCount} DPJP &bull; ${umumCount} Dokter Umum</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Berkas STR Tersedia</div>
            <div class="sk-kpi-val" style="color:${strReady === total ? '#059669' : '#d97706'};">${strReady}/${total}</div>
            <div class="sk-kpi-sub">Arsip STR terpisah di Drive</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Berkas SIP Tersedia</div>
            <div class="sk-kpi-val" style="color:#059669;">${sipReady}/${total}</div>
            <div class="sk-kpi-sub">Folder Spesialis &amp; Dokter Umum</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">SPK &amp; RKK 2026</div>
            <div class="sk-kpi-val" style="color:#0284c7;">${spkReady}/${total}</div>
            <div class="sk-kpi-sub">${completeReady}/${total} lengkap seluruhnya</div>
          </div>
        </div>

        <div style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:12px 14px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex:1;min-width:260px;">
            <input type="search" id="dokSearchInput" class="sk-input" placeholder="Cari nama dokter, spesialisasi, atau berkas..." value="${esc(state.search)}" style="min-width:220px;flex:1;max-width:320px;" />
            <select id="dokFilterKat" class="sk-select" aria-label="Filter kategori dokter">
              <option value="ALL" ${state.filterKategori === 'ALL' ? 'selected' : ''}>Semua PPA (${total})</option>
              <option value="DPJP" ${state.filterKategori === 'DPJP' ? 'selected' : ''}>DPJP (${dpjpCount})</option>
              <option value="Dokter Umum" ${state.filterKategori === 'Dokter Umum' ? 'selected' : ''}>Dokter Umum (${umumCount})</option>
            </select>
            <select id="dokFilterSpec" class="sk-select" aria-label="Filter spesialisasi">
              <option value="ALL" ${state.filterSpesialisasi === 'ALL' ? 'selected' : ''}>Semua Bidang/Subspesialisasi</option>
              ${specs.map(s => `<option value="${esc(s)}" ${state.filterSpesialisasi === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
            </select>
            <select id="dokFilterStatus" class="sk-select" aria-label="Filter kelengkapan">
              <option value="ALL" ${state.filterStatus === 'ALL' ? 'selected' : ''}>Semua Status</option>
              <option value="COMPLETE" ${state.filterStatus === 'COMPLETE' ? 'selected' : ''}>Lengkap 3/3 (${completeReady})</option>
              <option value="PARTIAL" ${state.filterStatus === 'PARTIAL' ? 'selected' : ''}>Parsial (${anyReady - completeReady})</option>
              <option value="MISSING" ${state.filterStatus === 'MISSING' ? 'selected' : ''}>Perlu Dilengkapi (${total - completeReady})</option>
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

    const katEl = container.querySelector('#dokFilterKat');
    if (katEl) {
      katEl.addEventListener('change', e => {
        state.filterKategori = e.target.value;
        render();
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
        const fileObj = docType === 'spkRkk' ? doc.spkRkkFile : (docType === 'str' ? doc.strFile : doc.sipFile);
        if (!fileObj) return;

        const docTypeLabel = docType === 'spkRkk'
          ? 'SPK & RKK Dokter 2026'
          : (docType === 'str' ? 'STR Dokter' : 'SIP Dokter');

        if (action === 'preview') {
          state.previewFile = {
            doctorName: doc.name,
            docType: docTypeLabel,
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
