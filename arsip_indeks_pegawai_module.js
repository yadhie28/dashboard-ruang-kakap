/**
 * Modul Arsip Indeks Pegawai, STR & SIPP Perawat Ruang Kakap
 * (STR, SIP/SIPP, SPK & RKK, Ijazah, Bukti Masa Kerja, Pangkat/Golongan, Sertifikat Fungsional, CV, Pasfoto)
 *
 * Sumber berkas:
 * 1. Google Drive Folder "Update Data Indeks Pegawai Enggang Gading 2 (File responses)"
 * 2. Google Sheet "FORM YANKEP RSDS 2026 (Jawaban)" (disaring khusus 22 perawat aktif Ruang Kakap)
 */
(function (window, document) {
  'use strict';

  const DEFAULT_FOLDER_ID = '1HmtALcTQKh8MhAfh2N27U-JPuxogVGlvwN-YZ5taGpp9qb9_BAbmFT4scexPMSZpoWnxD4F_';
  const DEFAULT_FOLDER_URL = `https://drive.google.com/drive/folders/${DEFAULT_FOLDER_ID}`;
  const DEFAULT_YANKEP_URL = 'https://docs.google.com/spreadsheets/d/1OD05WHIryjlLySV3RbPqtivBd05mNM66NIG9cSm1N6w/edit?usp=sharing';
  const DATA_URL = 'arsip_indeks_pegawai_data.json';

  const CATEGORIES = [
    { key: 'str', label: 'STR' },
    { key: 'sipp', label: 'SIP / SIPP' },
    { key: 'spkRkk', label: 'SPK & RKK' },
    { key: 'ijazah', label: 'Ijazah Terakhir' },
    { key: 'masaKerja', label: 'Bukti Masa Kerja / Pengalaman' },
    { key: 'pangkat', label: 'Pangkat / Golongan' },
    { key: 'sertifikat', label: 'Sertifikat Fungsional' },
    { key: 'cv', label: 'Curriculum Vitae (CV)' },
    { key: 'pasfoto', label: 'Pasfoto Terbaru' },
  ];

  const PRIMARY_CAT_KEYS = new Set(['str', 'sipp']);

  const state = {
    initialized: false,
    loading: false,
    folderUrl: DEFAULT_FOLDER_URL,
    yankepSheetUrl: DEFAULT_YANKEP_URL,
    updatedAt: '2026-12-31',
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

  function getSippStatus(item) {
    const y = item && item.yankep;
    if (!y || !y.sippBerakhirIso) {
      return { code: 'NONE', label: 'Belum ada data SIPP', dateText: '' };
    }
    const expDate = new Date(`${y.sippBerakhirIso}T00:00:00`);
    if (Number.isNaN(expDate.getTime())) {
      return { code: 'UNKNOWN', label: `SIPP: ${y.sippBerakhir || '-'}`, dateText: y.sippBerakhir || '' };
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diffDays = Math.floor((expDate.getTime() - today.getTime()) / 86400000);
    if (diffDays < 0) {
      return { code: 'EXPIRED', label: `SIPP Habis (${y.sippBerakhir})`, dateText: y.sippBerakhir, diffDays };
    }
    if (diffDays <= 180) {
      return { code: 'EXPIRING', label: `SIPP Segera Habis (${y.sippBerakhir})`, dateText: y.sippBerakhir, diffDays };
    }
    return { code: 'ACTIVE', label: `SIPP s.d. ${y.sippBerakhir}`, dateText: y.sippBerakhir, diffDays };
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
      : 19;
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
          state.yankepSheetUrl = json.yankepSheetUrl || DEFAULT_YANKEP_URL;
          state.updatedAt = json.updatedAt || '2026-12-31';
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
      const sippSt = getSippStatus(item);
      if (state.filterStatus === 'AVAILABLE' && !hasFiles) return false;
      if (state.filterStatus === 'MISSING' && hasFiles) return false;
      if (state.filterStatus === 'SIPP_ALERT' && sippSt.code !== 'EXPIRED' && sippSt.code !== 'EXPIRING') return false;
      if (state.filterKepegawaian !== 'ALL' && item.statusKepegawaian !== state.filterKepegawaian) return false;
      if (state.filterCategory !== 'ALL') {
        const catFiles = (item.docs && item.docs[state.filterCategory]) || [];
        if (catFiles.length === 0) return false;
      }
      if (!q) return true;
      const allNames = Object.values(item.docs || {}).flat().map(f => f.name).join(' ');
      const y = item.yankep || {};
      const hay = `${item.name} ${item.shortName} ${item.nip} ${item.role} ${y.pendidikan || ''} ${y.peminatan || ''} ${y.statusStr || ''} ${y.sippBerakhir || ''} ${allNames}`.toLowerCase();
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
    const strReady = state.items.filter(i => ((i.docs && i.docs.str) || []).length > 0);
    const sippReady = state.items.filter(i => ((i.docs && i.docs.sipp) || []).length > 0);
    const sippAlerts = state.items
      .map(i => ({ item: i, st: getSippStatus(i) }))
      .filter(x => x.st.code === 'EXPIRED' || x.st.code === 'EXPIRING');

    const lines = [
      `*REKAP ARSIP INDEKS PEGAWAI, STR & SIPP PERAWAT RUANG KAKAP*`,
      `RSUD dr. Soedarso Pontianak`,
      `Kelengkapan Berkas: *${ready.length}/${state.items.length} Perawat*`,
      `STR Tersedia: *${strReady.length}/${state.items.length}* | SIP/SIPP Tersedia: *${sippReady.length}/${state.items.length}*`,
      ``,
    ];
    if (missing.length > 0) {
      lines.push(`*Belum Terdata di Form Yankep (${missing.length}):*`);
      missing.forEach((m, idx) => {
        lines.push(`${idx + 1}. ${m.name} (${m.role})`);
      });
      lines.push('');
    }
    if (sippAlerts.length > 0) {
      lines.push(`*Perhatian Masa Berlaku SIPP (${sippAlerts.length}):*`);
      sippAlerts.forEach((x, idx) => {
        lines.push(`${idx + 1}. ${x.item.shortName} — ${x.st.label}`);
      });
      lines.push('');
    }
    lines.push(`Sheet Form Yankep RSDS 2026:`);
    lines.push(state.yankepSheetUrl);
    lines.push(`Folder Indeks Pegawai Google Drive:`);
    lines.push(state.folderUrl);
    copyText(lines.join('\n'), 'Rekap kelengkapan Indeks Pegawai, STR & SIPP berhasil disalin untuk WhatsApp.');
  }

  function roleBadgeStyle(role) {
    if (role === 'KaRu') return 'background:rgba(14,165,233,0.14);color:#0369a1;border:1px solid rgba(14,165,233,0.3);';
    if (role && role.startsWith('KaTim')) return 'background:rgba(16,185,129,0.14);color:#047857;border:1px solid rgba(16,185,129,0.3);';
    return 'background:rgba(100,116,139,0.12);color:#475569;border:1px solid rgba(100,116,139,0.22);';
  }

  function renderLegalitasPills(item) {
    const y = item.yankep;
    if (!y) {
      return `<div style="font-size:0.74rem;color:#92400e;margin-bottom:6px;">Belum terdata pada Form Yankep RSDS 2026</div>`;
    }
    const strUpper = String(y.statusStr || '').toUpperCase();
    const strStyle = strUpper.includes('SEUMUR HIDUP')
      ? 'background:#dcfce7;color:#166534;'
      : 'background:#fef3c7;color:#92400e;';
    const strLabel = strUpper.includes('SEUMUR HIDUP') ? 'STR Seumur Hidup' : (y.statusStr || 'STR');

    const sippSt = getSippStatus(item);
    let sippStyle = 'background:#e2e8f0;color:#475569;';
    if (sippSt.code === 'ACTIVE') sippStyle = 'background:#dcfce7;color:#166534;';
    else if (sippSt.code === 'EXPIRING') sippStyle = 'background:#fef3c7;color:#92400e;';
    else if (sippSt.code === 'EXPIRED') sippStyle = 'background:#fee2e2;color:#991b1b;';

    const metaParts = [y.pendidikan, y.peminatan ? `Minat ${y.peminatan}` : '', y.tmtPegawai ? `TMT ${y.tmtPegawai}` : ''].filter(Boolean);

    return `
      <div style="display:flex;flex-wrap:wrap;gap:5px;margin:6px 0 4px 0;">
        <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.71rem;font-weight:700;${strStyle}">${esc(strLabel)}</span>
        <span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.71rem;font-weight:700;${sippStyle}">${esc(sippSt.label)}</span>
      </div>
      ${metaParts.length ? `<div style="font-size:0.74rem;color:var(--text-muted);margin-bottom:4px;">${esc(metaParts.join(' • '))}</div>` : ''}
    `;
  }

  function renderFileChips(item, catKey) {
    const files = (item.docs && item.docs[catKey]) || [];
    if (!files.length) {
      return `<div style="font-size:0.74rem;color:var(--text-muted);font-style:italic;">Belum ada berkas</div>`;
    }
    const isPrimary = PRIMARY_CAT_KEYS.has(catKey);
    return files.map((f, idx) => {
      const isRestricted = Boolean(f.restricted);
      const chipBg = isRestricted
        ? 'rgba(245,158,11,0.09)'
        : (isPrimary ? 'rgba(14,165,233,0.09)' : 'rgba(20,184,166,0.08)');
      const chipColor = isRestricted ? '#92400e' : (isPrimary ? '#0369a1' : '#0f766e');
      const actions = isRestricted
        ? `<a href="${esc(driveViewUrl(f.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="padding:2px 7px;font-size:0.72rem;text-decoration:none;" title="Berkas tersimpan privat di Google Drive bidangkeperawatanrsds2026@gmail.com">🔒 Buka Drive</a>`
        : `<button type="button" class="btn btn-primary btn-sm" style="padding:2px 7px;font-size:0.72rem;"
            data-aip-action="preview" data-staff-id="${esc(item.staffId)}" data-cat="${esc(catKey)}" data-idx="${idx}">Lihat</button>
          <a href="${esc(driveDownloadUrl(f.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="padding:2px 7px;font-size:0.72rem;text-decoration:none;">Unduh</a>`;
      return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px;border-radius:7px;background:${chipBg};margin-top:4px;">
        <span style="font-size:0.75rem;color:${chipColor};word-break:break-word;flex:1;">${isRestricted ? '🔒' : '📄'} ${esc(f.name)}${f.size && f.size !== 'Google Drive' ? ` <small style="color:var(--text-muted);">(${esc(f.size)})</small>` : ''}</span>
        <div style="display:flex;gap:4px;flex-shrink:0;">
          ${actions}
        </div>
      </div>
    `;
    }).join('');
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

      const missingOptionalLabels = [];
      const catBlocks = state.categories
        .filter(c => state.filterCategory === 'ALL' || c.key === state.filterCategory)
        .map(c => {
          const files = (item.docs && item.docs[c.key]) || [];
          if (state.filterCategory === 'ALL' && !PRIMARY_CAT_KEYS.has(c.key) && files.length === 0) {
            missingOptionalLabels.push(c.label);
            return '';
          }
          return `
            <div style="margin-top:8px;padding-top:6px;border-top:1px dashed var(--border-color);">
              <div style="font-size:0.73rem;font-weight:700;color:var(--text-secondary);">${esc(c.label)}</div>
              ${renderFileChips(item, c.key)}
            </div>
          `;
        }).join('');

      const missingFooter = missingOptionalLabels.length
        ? `<div style="margin-top:8px;padding-top:6px;border-top:1px dashed var(--border-color);font-size:0.72rem;color:var(--text-muted);">Belum ada: ${esc(missingOptionalLabels.join(', '))}</div>`
        : '';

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
            <div style="font-size:0.78rem;color:var(--text-muted);margin-bottom:2px;">
              NIP/Status: <strong style="color:var(--text-secondary);">${esc(item.nip)}</strong>
            </div>
            ${renderLegalitasPills(item)}
            ${catBlocks}
            ${missingFooter}
          </div>
        </article>
      `;
    }).join('');

    return `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(350px,1fr));gap:14px;">${cards}</div>`;
  }

  function renderTable(filtered) {
    if (filtered.length === 0) {
      return `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--border-color);border-radius:12px;background:var(--bg-surface);color:var(--text-muted);">
          Tidak ada berkas perawat yang cocok dengan filter pencarian.
        </div>
      `;
    }

    const otherCats = [
      { key: 'spkRkk', short: 'SPK/RKK' },
      { key: 'pangkat', short: 'Pangkat' },
      { key: 'sertifikat', short: 'Sertifikat' },
      { key: 'cv', short: 'CV' },
      { key: 'pasfoto', short: 'Foto' },
    ];

    const rows = filtered.map((item, idx) => {
      const cellFiles = (catKey, labelOverride) => {
        const list = (item.docs && item.docs[catKey]) || [];
        if (!list.length) return `<span style="color:#92400e;font-size:0.76rem;">—</span>`;
        return list.map((f, fIdx) => f.restricted
          ? `<a href="${esc(driveViewUrl(f.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="margin:2px;padding:2px 7px;font-size:0.72rem;text-decoration:none;" title="${esc(f.name)} (Akses privat Drive bidangkeperawatanrsds2026@gmail.com)">🔒 ${esc(labelOverride || 'Drive')}</a>`
          : `<button type="button" class="btn btn-secondary btn-sm" style="margin:2px;padding:2px 7px;font-size:0.72rem;"
            data-aip-action="preview" data-staff-id="${esc(item.staffId)}" data-cat="${esc(catKey)}" data-idx="${fIdx}" title="${esc(f.name)}">
            📄 ${esc(labelOverride || (f.size && f.size !== 'Google Drive' ? f.size : 'Lihat'))}
          </button>`
        ).join('');
      };

      const sippSt = getSippStatus(item);
      let sippNoteColor = 'var(--text-muted)';
      if (sippSt.code === 'EXPIRED') sippNoteColor = '#b91c1c';
      else if (sippSt.code === 'EXPIRING') sippNoteColor = '#b45309';
      else if (sippSt.code === 'ACTIVE') sippNoteColor = '#15803d';

      const otherButtons = otherCats.map(oc => {
        const list = (item.docs && item.docs[oc.key]) || [];
        return list.map((f, fIdx) => f.restricted
          ? `<a href="${esc(driveViewUrl(f.id))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="margin:2px;padding:2px 6px;font-size:0.7rem;text-decoration:none;" title="${esc(f.name)} (Akses privat Drive bidangkeperawatanrsds2026@gmail.com)">🔒 ${esc(oc.short)}</a>`
          : `<button type="button" class="btn btn-secondary btn-sm" style="margin:2px;padding:2px 6px;font-size:0.7rem;"
            data-aip-action="preview" data-staff-id="${esc(item.staffId)}" data-cat="${esc(oc.key)}" data-idx="${fIdx}" title="${esc(f.name)}">
            ${esc(oc.short)}
          </button>`
        ).join('');
      }).join('') || `<span style="color:#92400e;font-size:0.76rem;">—</span>`;

      const strStatusText = item.yankep && item.yankep.statusStr ? item.yankep.statusStr : '';

      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>
            <div style="font-weight:700;color:var(--text-primary);">${esc(item.name)}</div>
            <div style="font-size:0.76rem;color:var(--text-muted);">${esc(item.nip)}${item.gol ? ` &bull; Gol ${esc(item.gol)}` : ''}${item.yankep && item.yankep.pendidikan ? ` &bull; ${esc(item.yankep.pendidikan)}` : ''}</div>
          </td>
          <td><span style="display:inline-flex;padding:2px 8px;border-radius:999px;font-size:0.74rem;font-weight:700;${roleBadgeStyle(item.role)}">${esc(item.role)}</span></td>
          <td>
            ${cellFiles('str', 'STR')}
            ${strStatusText ? `<div style="font-size:0.7rem;color:var(--text-muted);margin-top:2px;">${esc(strStatusText)}</div>` : ''}
          </td>
          <td>
            ${cellFiles('sipp', 'SIPP')}
            ${sippSt.dateText ? `<div style="font-size:0.7rem;font-weight:600;color:${sippNoteColor};margin-top:2px;">s.d. ${esc(sippSt.dateText)}</div>` : ''}
          </td>
          <td>${cellFiles('ijazah', 'Ijazah')}</td>
          <td>${cellFiles('masaKerja', 'Masa Kerja')}</td>
          <td>${otherButtons}</td>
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
              <th>STR</th>
              <th>SIP / SIPP</th>
              <th>Ijazah</th>
              <th>Masa Kerja</th>
              <th>Berkas Lain</th>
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
              <div style="font-size:0.78rem;color:var(--text-muted);">${esc(f.name)}${f.size ? ` &bull; ${esc(f.size)}` : ''}</div>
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
    const strReadyCount = state.items.filter(i => ((i.docs && i.docs.str) || []).length > 0).length;
    const sippReadyCount = state.items.filter(i => ((i.docs && i.docs.sipp) || []).length > 0).length;
    const sippAlertCount = state.items.filter(i => {
      const st = getSippStatus(i);
      return st.code === 'EXPIRED' || st.code === 'EXPIRING';
    }).length;
    const totalFiles = state.items.reduce((sum, i) => sum + (Number(i.totalFiles) || 0), 0);
    const filtered = getFilteredItems();

    container.innerHTML = `
      <div class="sk-wrap">
        <div class="sk-header-card">
          <div>
            <div class="sk-title-row">
              <h2>Arsip Indeks Pegawai, STR &amp; SIPP Perawat Ruang Kakap</h2>
              <span class="sk-pill sk-pill-live">${readyItems.length}/${total} Perawat (${totalFiles} Berkas)</span>
            </div>
            <p class="sk-subtitle">
              Arsip legalitas praktik &amp; kepegawaian (STR, SIP/SIPP, SPK &amp; RKK, Ijazah, Bukti Masa Kerja, Pangkat, Sertifikat, CV, Pasfoto) khusus 22 perawat aktif Ruang Kakap.
            </p>
            <div class="sk-sync-time">Pemutakhiran indeks: ${esc(state.updatedAt)} &bull; Sumber: Form Yankep RSDS 2026 &amp; Google Drive Indeks Pegawai</div>
          </div>
          <div class="sk-header-actions">
            <a href="${esc(state.yankepSheetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="text-decoration:none;">
              Buka Sheet Form Yankep
            </a>
            <a href="${esc(state.folderUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">
              Folder Drive Indeks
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
            <div class="sk-kpi-label">STR &amp; SIP/SIPP Tersedia</div>
            <div class="sk-kpi-val" style="color:#059669;">${strReadyCount}/${total}</div>
            <div class="sk-kpi-sub">STR ${strReadyCount} &bull; SIPP ${sippReadyCount} (${Math.round((strReadyCount / (total || 1)) * 100)}%)</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Perhatian Masa Berlaku SIPP</div>
            <div class="sk-kpi-val" style="color:${sippAlertCount > 0 ? '#dc2626' : '#059669'};">${sippAlertCount}</div>
            <div class="sk-kpi-sub">SIPP habis / &le; 6 bulan lagi</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Belum Ada Berkas</div>
            <div class="sk-kpi-val" style="color:${missingItems.length > 0 ? '#d97706' : '#059669'};">${missingItems.length}</div>
            <div class="sk-kpi-sub">Perlu pengisian Form Yankep</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Berkas Tersimpan</div>
            <div class="sk-kpi-val">${totalFiles}</div>
            <div class="sk-kpi-sub">${state.categories.length} kategori dokumen</div>
          </div>
        </div>

        <div style="background:#fffbeb;border:1px solid #fcd34d;border-radius:10px;padding:10px 14px;margin-bottom:14px;font-size:0.8rem;color:#92400e;line-height:1.45;">
          <strong>Info Akses Berkas Form Yankep 2026 (🔒):</strong> Data teks &amp; status STR/SIPP sudah terbaca dari spreadsheet, namun file PDF/foto unggahan Form Yankep tersimpan <strong>privat</strong> di Google Drive <code>bidangkeperawatanrsds2026@gmail.com</code>. Agar bisa dibuka langsung tanpa <em>"You need access"</em>, pemilik Drive perlu mengubah izin folder <em>File responses</em> menjadi <strong>Siapa saja yang memiliki link (Pelihat)</strong>. Berkas berikon 📄 (Drive Indeks Pegawai EG2) dapat langsung dipratinjau &amp; diunduh.
        </div>

        <div style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:12px;padding:12px 14px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex:1;min-width:260px;">
            <input type="search" id="aipSearchInput" class="sk-input" placeholder="Cari nama perawat, NIP, pendidikan, STR/SIPP..." value="${esc(state.search)}" style="min-width:230px;flex:1;max-width:340px;" />
            <select id="aipFilterStatus" class="sk-select" aria-label="Filter status berkas">
              <option value="ALL" ${state.filterStatus === 'ALL' ? 'selected' : ''}>Semua Status (${total})</option>
              <option value="AVAILABLE" ${state.filterStatus === 'AVAILABLE' ? 'selected' : ''}>Sudah Unggah (${readyItems.length})</option>
              <option value="MISSING" ${state.filterStatus === 'MISSING' ? 'selected' : ''}>Belum Unggah (${missingItems.length})</option>
              <option value="SIPP_ALERT" ${state.filterStatus === 'SIPP_ALERT' ? 'selected' : ''}>SIPP Habis / Segera Habis (${sippAlertCount})</option>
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
