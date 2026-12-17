/**
 * ============================================================================
 * MODUL PPRA (PENGENDALIAN RESISTENSI ANTIMIKROBA) — RUANG KAKAP
 * Sumber: https://ppra.sehatlink.cloud/ppra/permintaan (via ppra_data.json)
 * ============================================================================
 */
(function (window, document) {
  'use strict';

  const state = {
    loaded: false,
    loading: false,
    data: null,
    error: null,
    activeTab: 'aktif', // 'aktif' | 'arsip'
    search: '',
    statusFilter: '',
    showLoginForm: false,
    loginBusy: false,
    loginMsg: '',
  };

  function esc(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isStaticCloudHost() {
    const h = (window.location && window.location.hostname) || '';
    return h.endsWith('github.io') || h === '';
  }

  function updateTabBadge() {
    const badge = document.getElementById('ppraCountBadge');
    if (!badge) return;
    const count = state.data && state.data.summary ? Number(state.data.summary.count_aktif || 0) : 0;
    if (count > 0) {
      badge.textContent = String(count);
      badge.style.display = 'inline-flex';
    } else {
      badge.style.display = 'none';
    }
  }

  async function ensureDataLoaded(force = false) {
    if ((state.loaded && !force) || state.loading) return;
    state.loading = true;
    render();
    try {
      const res = await fetch('ppra_data.json?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      state.data = await res.json();
      state.loaded = true;
      state.error = null;
      if (state.data && state.data.status === 'needs_auth' && !isStaticCloudHost()) {
        state.showLoginForm = true;
      }
      updateTabBadge();
    } catch (err) {
      state.error = (err && err.message) ? err.message : 'Gagal memuat ppra_data.json';
    } finally {
      state.loading = false;
      render();
    }
  }

  function statusBadgeHtml(row) {
    const key = row.status_key || 'other';
    const label = esc(row.status_label || '-');
    if (key === 'approved') {
      return `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.75rem;font-weight:700;background:rgba(16,185,129,0.14);color:#047857;">${label}</span>`;
    }
    if (key === 'pending') {
      return `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.75rem;font-weight:700;background:rgba(245,158,11,0.16);color:#b45309;">${label}</span>`;
    }
    if (key === 'adjusted') {
      return `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.75rem;font-weight:700;background:rgba(239,68,68,0.14);color:#b91c1c;">${label}</span>`;
    }
    return `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.75rem;font-weight:600;background:rgba(100,116,139,0.14);color:var(--text-secondary);">${label}</span>`;
  }

  function getFilteredRows() {
    if (!state.data) return [];
    const list = state.activeTab === 'arsip'
      ? (state.data.arsip || [])
      : (state.activeTab === 'aso' ? (state.data.aso || []) : (state.data.aktif || []));
    const q = state.search.trim().toLowerCase();
    const sf = state.statusFilter;
    return list.filter((r) => {
      if (state.activeTab !== 'aso' && sf && r.status_key !== sf) return false;
      if (!q) return true;
      const hay = `${r.nomor_permintaan || ''} ${r.pasien || ''} ${r.diagnosis || ''} ${r.dpjp_ruangan || ''} ${r.dokter || ''} ${r.regimen || ''} ${r.nama_antimikroba || ''} ${r.status_label || ''} ${r.status_aso_label || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }

  async function submitPpraLogin(ev) {
    ev.preventDefault();
    const emailEl = document.getElementById('ppraLoginEmail');
    const passEl = document.getElementById('ppraLoginPassword');
    const email = emailEl ? emailEl.value.trim() : '';
    const password = passEl ? passEl.value.trim() : '';
    if (!email || !password) {
      state.loginMsg = '⚠️ Email/username dan password PPRA wajib diisi.';
      render();
      return;
    }
    state.loginBusy = true;
    state.loginMsg = '⏳ Menghubungkan ke ppra.sehatlink.cloud dan menarik data Ruang Kakap...';
    render();
    try {
      const resp = await fetch('/api/ppra-login-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, publish: true }),
      });
      const json = await resp.json();
      if (!resp.ok || !json.success) {
        state.loginMsg = '❌ ' + (json.error || 'Gagal login PPRA.');
      } else {
        state.loginMsg = `✅ Berhasil menarik data PPRA (${json.fetchedAtWib || 'terbaru'}).${json.published ? ' Otomatis dipublikasikan ke GitHub Pages.' : ''}`;
        state.showLoginForm = false;
        await ensureDataLoaded(true);
      }
    } catch (err) {
      state.loginMsg = '❌ Endpoint lokal tidak tersedia. Jalankan server.py di PC lokal untuk login & tarik otomatis.';
    } finally {
      state.loginBusy = false;
      render();
    }
  }

  function render() {
    const root = document.getElementById('tabPpra');
    if (!root) return;

    const d = state.data || {};
    const sum = d.summary || { total: 0, pending: 0, approved: 0, adjusted_or_rejected: 0, count_aktif: 0, count_arsip: 0 };
    const asoSum = d.aso_summary || { total_terapi_dipantau: 0, aktif_berjalan: 0, perlu_evaluasi: 0, auto_stopped_selesai: 0 };
    const rows = getFilteredRows();
    const isLocal = !isStaticCloudHost();

    root.innerHTML = `
      <div class="analytics-card" style="padding:18px;margin-bottom:16px;">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;gap:12px;">
          <div>
            <h2 style="margin:0 0 4px 0;font-size:1.18rem;">💊 Konsultasi Antimikroba (PPRA) — Ruang Kakap</h2>
            <p style="margin:0;font-size:0.84rem;color:var(--text-secondary);">
              Sumber: <a href="${esc(d.sourceUrl || 'https://ppra.sehatlink.cloud/ppra/permintaan')}" target="_blank" rel="noopener">ppra.sehatlink.cloud/ppra/permintaan</a>
              &bull; Sinkron terakhir: <strong>${esc(d.fetchedAtWib || 'Belum pernah ditarik')}</strong>
              ${d.scopeNote ? `&bull; <span>${esc(d.scopeNote)}</span>` : ''}
            </p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${isLocal ? `<button type="button" class="btn btn-secondary btn-sm" id="btnPpraToggleLogin">${state.showLoginForm ? 'Tutup Form Akun' : '🔐 Login & Tarik PPRA'}</button>` : ''}
            <button type="button" class="btn btn-primary btn-sm" id="btnPpraRefresh" ${state.loading ? 'disabled' : ''}>${state.loading ? '⏳ Memuat...' : '🔄 Muat Ulang'}</button>
          </div>
        </div>

        ${state.error ? `<div style="margin-top:12px;padding:10px 12px;border-radius:8px;background:rgba(239,68,68,0.1);color:#b91c1c;font-size:0.84rem;">⚠️ ${esc(state.error)}</div>` : ''}

        ${state.showLoginForm && isLocal ? `
          <form id="ppraLoginForm" style="margin-top:14px;padding:14px;border-radius:10px;border:1px solid var(--border-color);background:var(--bg-muted,#f8fafc);display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;align-items:end;">
            <div>
              <label for="ppraLoginEmail" style="display:block;font-size:0.78rem;font-weight:600;margin-bottom:4px;">Email / Username Akun PPRA Ruang Kakap</label>
              <input id="ppraLoginEmail" type="text" class="form-control" placeholder="contoh: kakap@rsudsoedarso.id" autocomplete="username" />
            </div>
            <div>
              <label for="ppraLoginPassword" style="display:block;font-size:0.78rem;font-weight:600;margin-bottom:4px;">Password PPRA</label>
              <input id="ppraLoginPassword" type="password" class="form-control" placeholder="Masukkan password" autocomplete="current-password" />
            </div>
            <div>
              <button type="submit" class="btn btn-primary btn-sm" ${state.loginBusy ? 'disabled' : ''} style="width:100%;">${state.loginBusy ? '⏳ Menarik Data...' : 'Simpan Sesi & Tarik Data'}</button>
            </div>
            ${state.loginMsg ? `<div style="grid-column:1/-1;font-size:0.82rem;color:var(--text-primary);">${esc(state.loginMsg)}</div>` : ''}
          </form>
        ` : (state.loginMsg ? `<div style="margin-top:10px;font-size:0.82rem;color:var(--text-primary);">${esc(state.loginMsg)}</div>` : '')}

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-top:16px;">
          <div style="padding:12px 14px;border-radius:10px;border:1px solid var(--border-color);background:var(--bg-surface);">
            <div style="font-size:0.74rem;color:var(--text-secondary);font-weight:600;">TOTAL KONSULTASI</div>
            <div style="font-size:1.55rem;font-weight:800;margin-top:4px;">${sum.total || 0}</div>
          </div>
          <div style="padding:12px 14px;border-radius:10px;border:1px solid rgba(245,158,11,0.35);background:rgba(245,158,11,0.06);">
            <div style="font-size:0.74rem;color:#b45309;font-weight:600;">MENUNGGU VERIFIKASI</div>
            <div style="font-size:1.55rem;font-weight:800;margin-top:4px;color:#b45309;">${sum.pending || 0}</div>
          </div>
          <div style="padding:12px 14px;border-radius:10px;border:1px solid rgba(16,185,129,0.35);background:rgba(16,185,129,0.06);">
            <div style="font-size:0.74rem;color:#047857;font-weight:600;">DISETUJUI PENUH</div>
            <div style="font-size:1.55rem;font-weight:800;margin-top:4px;color:#047857;">${sum.approved || 0}</div>
          </div>
          <div style="padding:12px 14px;border-radius:10px;border:1px solid rgba(239,68,68,0.3);background:rgba(239,68,68,0.06);">
            <div style="font-size:0.74rem;color:#b91c1c;font-weight:600;">DISESUAIKAN / DITOLAK / DITUNDA</div>
            <div style="font-size:1.55rem;font-weight:800;margin-top:4px;color:#b91c1c;">${sum.adjusted_or_rejected || 0}</div>
          </div>
        </div>
      </div>

      <div class="analytics-card" style="padding:16px;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm ${state.activeTab === 'aktif' ? 'btn-primary' : 'btn-secondary'}" data-ppra-tab="aktif">Pengajuan Aktif (${sum.count_aktif || 0})</button>
            <button type="button" class="btn btn-sm ${state.activeTab === 'arsip' ? 'btn-primary' : 'btn-secondary'}" data-ppra-tab="arsip">Arsip (${sum.count_arsip || 0})</button>
            <button type="button" class="btn btn-sm ${state.activeTab === 'aso' ? 'btn-primary' : 'btn-secondary'}" data-ppra-tab="aso">⏱️ Auto-Stop Order (${asoSum.total_terapi_dipantau || 0})</button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <input id="ppraSearchInput" type="search" class="form-control" placeholder="Cari No. Permintaan, Obat, Diagnosis, DPJP..." value="${esc(state.search)}" style="min-width:220px;" />
            ${state.activeTab !== 'aso' ? `
              <select id="ppraStatusSelect" class="form-control" style="min-width:170px;">
                <option value="" ${state.statusFilter === '' ? 'selected' : ''}>Semua Status</option>
                <option value="pending" ${state.statusFilter === 'pending' ? 'selected' : ''}>Menunggu Verifikasi</option>
                <option value="approved" ${state.statusFilter === 'approved' ? 'selected' : ''}>Disetujui</option>
                <option value="adjusted" ${state.statusFilter === 'adjusted' ? 'selected' : ''}>Disesuaikan / Ditolak / Ditunda</option>
              </select>
            ` : ''}
          </div>
        </div>

        ${state.activeTab === 'aso' ? `
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px;font-size:0.8rem;">
            <span style="padding:4px 10px;border-radius:999px;background:var(--bg-muted,#f1f5f9);">Dipantau: <strong>${asoSum.total_terapi_dipantau || 0}</strong></span>
            <span style="padding:4px 10px;border-radius:999px;background:rgba(16,185,129,0.12);color:#047857;">Aktif Berjalan: <strong>${asoSum.aktif_berjalan || 0}</strong></span>
            <span style="padding:4px 10px;border-radius:999px;background:rgba(245,158,11,0.14);color:#b45309;">Perlu Evaluasi: <strong>${asoSum.perlu_evaluasi || 0}</strong></span>
            <span style="padding:4px 10px;border-radius:999px;background:rgba(100,116,139,0.14);">Auto-Stopped / Selesai: <strong>${asoSum.auto_stopped_selesai || 0}</strong></span>
          </div>
          <div style="overflow-x:auto;">
            <table class="data-table" style="width:100%;border-collapse:collapse;font-size:0.84rem;">
              <thead>
                <tr>
                  <th style="text-align:center;width:44px;">No</th>
                  <th>No. Permintaan</th>
                  <th>Pasien &amp; Diagnosis</th>
                  <th>Antimikroba &amp; Dosis</th>
                  <th>Mulai → Stop Order</th>
                  <th>Status ASO</th>
                  <th style="text-align:center;">Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${rows.length === 0 ? `
                  <tr><td colspan="7" style="text-align:center;padding:24px;color:var(--text-secondary);">Belum ada data Auto-Stop Order untuk Ruang Kakap.</td></tr>
                ` : rows.map((r, idx) => `
                  <tr>
                    <td style="text-align:center;">${idx + 1}</td>
                    <td><strong>${esc(r.nomor_permintaan || '-')}</strong></td>
                    <td>
                      <div><strong>${esc(r.pasien || '-')}</strong></div>
                      <div style="font-size:0.78rem;color:var(--text-secondary);">${esc(r.diagnosis || '-')}</div>
                    </td>
                    <td>
                      <div><strong>${esc(r.nama_antimikroba || '-')}</strong> — ${esc(r.dosis || '-')}</div>
                      <div style="font-size:0.78rem;color:var(--text-secondary);">Lama: ${esc(r.lama_hari || '-')} hari &bull; ${esc(r.dokter || '-')}</div>
                    </td>
                    <td>${esc(r.mulai || '-')} &rarr; <strong>${esc(r.stop_order || '-')}</strong></td>
                    <td><span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.75rem;font-weight:700;background:rgba(100,116,139,0.15);color:var(--text-primary);">${esc(r.status_aso_label || r.status_aso || '-')}</span></td>
                    <td style="text-align:center;">
                      ${r.detail_url ? `<a href="${esc(r.detail_url)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">Detail</a>` : '-'}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : `
        <div style="overflow-x:auto;">
          <table class="data-table" style="width:100%;border-collapse:collapse;font-size:0.84rem;">
            <thead>
              <tr>
                <th style="text-align:center;width:44px;">No</th>
                <th>No. Permintaan</th>
                <th>Pasien &amp; Diagnosis</th>
                <th>DPJP &amp; Ruangan</th>
                <th>Regimen &amp; Indikasi</th>
                <th>Otorisasi &amp; Catatan PPRA</th>
                <th>Gyssens</th>
                <th style="text-align:center;">Aksi</th>
              </tr>
            </thead>
            <tbody>
              ${rows.length === 0 ? `
                <tr>
                  <td colspan="8" style="text-align:center;padding:24px;color:var(--text-secondary);">
                    ${d.status === 'needs_auth'
                      ? 'Belum ada data PPRA Ruang Kakap. Silakan login menggunakan akun PPRA Ruang Kakap pada tombol <strong>Login &amp; Tarik PPRA</strong> di atas (atau set GitHub Secrets <code>PPRA_EMAIL</code> &amp; <code>PPRA_PASSWORD</code>).'
                      : 'Tidak ada data konsultasi PPRA yang cocok pada tab ini.'}
                  </td>
                </tr>
              ` : rows.map((r, idx) => `
                <tr>
                  <td style="text-align:center;">${idx + 1}</td>
                  <td>
                    <div><strong>${esc(r.nomor_permintaan || '-')}</strong></div>
                    ${r.tanggal_permintaan ? `<div style="font-size:0.76rem;color:var(--text-secondary);">${esc(r.tanggal_permintaan)}</div>` : ''}
                  </td>
                  <td>
                    <div><strong>${esc(r.pasien || '-')}</strong></div>
                    ${r.diagnosis ? `<div style="font-size:0.78rem;color:var(--text-secondary);">${esc(r.diagnosis)}</div>` : ''}
                    ${r.komorbid ? `<div style="font-size:0.75rem;color:var(--text-muted);">Komorbid: ${esc(r.komorbid)}</div>` : ''}
                  </td>
                  <td style="font-size:0.8rem;">${esc(r.dpjp_ruangan || '-')}</td>
                  <td>
                    <div><strong>${esc(r.regimen || '-')}</strong></div>
                    ${r.indikasi ? `<div style="font-size:0.77rem;color:var(--text-secondary);">${esc(r.indikasi)}</div>` : ''}
                    ${r.status_aso_label ? `<div style="font-size:0.74rem;margin-top:2px;"><span style="padding:1px 6px;border-radius:6px;background:rgba(100,116,139,0.14);">ASO: ${esc(r.status_aso_label)}</span></div>` : ''}
                  </td>
                  <td>
                    <div>${statusBadgeHtml(r)}</div>
                    ${r.verifikator ? `<div style="font-size:0.76rem;color:var(--text-secondary);margin-top:3px;">${esc(r.verifikator)}</div>` : ''}
                    ${r.catatan_tim_ppra ? `<div style="font-size:0.76rem;color:#0369a1;margin-top:3px;">💬 ${esc(r.catatan_tim_ppra)}</div>` : ''}
                  </td>
                  <td>${esc(r.gyssens || '-')}</td>
                  <td style="text-align:center;white-space:nowrap;">
                    ${r.pdf_url ? `<a href="${esc(r.pdf_url)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm" style="margin-right:4px;">PDF</a>` : ''}
                    ${r.detail_url ? `<a href="${esc(r.detail_url)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">Detail</a>` : '-'}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        `}
      </div>
    `;

    // Bind events
    const refreshBtn = document.getElementById('btnPpraRefresh');
    if (refreshBtn) refreshBtn.addEventListener('click', () => ensureDataLoaded(true));

    const toggleLoginBtn = document.getElementById('btnPpraToggleLogin');
    if (toggleLoginBtn) {
      toggleLoginBtn.addEventListener('click', () => {
        state.showLoginForm = !state.showLoginForm;
        render();
      });
    }

    const loginForm = document.getElementById('ppraLoginForm');
    if (loginForm) loginForm.addEventListener('submit', submitPpraLogin);

    root.querySelectorAll('[data-ppra-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.getAttribute('data-ppra-tab') || 'aktif';
        render();
      });
    });

    const searchInput = document.getElementById('ppraSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        state.search = e.target.value || '';
        render();
        const el = document.getElementById('ppraSearchInput');
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    }

    const statusSel = document.getElementById('ppraStatusSelect');
    if (statusSel) {
      statusSel.addEventListener('change', (e) => {
        state.statusFilter = e.target.value || '';
        render();
      });
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const tabBtn = document.getElementById('btnTabPpra');
    if (tabBtn) {
      tabBtn.addEventListener('click', () => ensureDataLoaded(false));
    }
    ensureDataLoaded(false);
  });

  window.PpraModule = {
    init: ensureDataLoaded,
    refresh: () => ensureDataLoaded(true),
    render,
  };
})(window, document);

