/**
 * Modul Amprah Logistik, ATIK & Farmasi (BHP)
 * Membaca amprah_data.json (hasil sinkronisasi dari 192.168.234.14 & 192.168.234.100/rawatinap/pesanbarang)
 * dan menampilkannya pada tab #tabAmprah di Dashboard.
 */
(function () {
  'use strict';

  const state = {
    loaded: false,
    loading: false,
    error: null,
    data: null,
    subTab: 'logistik', // 'logistik' | 'farmasi' | 'top'
    viewMode: 'dokumen', // 'dokumen' | 'item'
    search: '',
    kategori: 'ALL',
    status: 'ALL',
    bulan: 'ALL',
    farmasiSearch: '',
    farmasiStatus: 'ALL',
    expandedDocs: new Set(),
    expandedFarmasi: new Set(),
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtNum(n) {
    const num = Number(n || 0);
    if (!Number.isFinite(num)) return '0';
    return Number.isInteger(num) ? num.toLocaleString('id-ID') : num.toLocaleString('id-ID', { maximumFractionDigits: 2 });
  }

  function statusBadge(status) {
    const s = String(status || '').toLowerCase();
    let bg = 'rgba(100,116,139,0.15)';
    let color = 'var(--text-secondary)';
    if (s.includes('keluar') || s.includes('sudah dikirim')) {
      bg = 'rgba(16,185,129,0.16)';
      color = '#059669';
    } else if (s.includes('menunggu') || s.includes('belum dikirim')) {
      bg = 'rgba(245,158,11,0.18)';
      color = '#d97706';
    } else if (s.includes('batal')) {
      bg = 'rgba(239,68,68,0.16)';
      color = '#dc2626';
    } else if (s.includes('sebagian')) {
      bg = 'rgba(14,165,233,0.16)';
      color = '#0284c7';
    }
    return `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.75rem;font-weight:600;background:${bg};color:${color};white-space:nowrap;">${esc(status)}</span>`;
  }

  function kategoriBadge(kat) {
    const k = String(kat || '');
    let bg = 'rgba(2,132,199,0.12)';
    let color = '#0284c7';
    if (k.includes('ATIK') || k.includes('Komputer')) {
      bg = 'rgba(124,58,237,0.14)';
      color = '#7c3aed';
    } else if (k.includes('Cetakan')) {
      bg = 'rgba(14,165,233,0.14)';
      color = '#0369a1';
    } else if (k.includes('Kebersihan')) {
      bg = 'rgba(16,185,129,0.14)';
      color = '#047857';
    }
    return `<span style="display:inline-block;padding:2px 8px;border-radius:6px;font-size:0.74rem;font-weight:600;background:${bg};color:${color};white-space:nowrap;">${esc(k)}</span>`;
  }

  async function ensureDataLoaded(force = false) {
    if ((state.loaded && !force) || state.loading) return;
    state.loading = true;
    render();
    try {
      const res = await fetch('amprah_data.json?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state.data = await res.json();
      state.loaded = true;
      state.error = null;
      // Auto-expand first 2 documents for immediate visibility
      const firstDocs = (state.data.logistik_dokumen || []).slice(0, 2);
      firstDocs.forEach((d) => state.expandedDocs.add(d.nomor_request));
      const firstFarmasi = (state.data.farmasi_dokumen || []).slice(0, 2);
      firstFarmasi.forEach((d) => state.expandedFarmasi.add(d.no_pesan + '|' + d.status));
    } catch (err) {
      state.error = err.message || 'Gagal memuat amprah_data.json';
    } finally {
      state.loading = false;
      render();
    }
  }

  function getFilteredLogistikItems() {
    const items = state.data?.logistik_items || [];
    const q = state.search.trim().toLowerCase();
    return items.filter((it) => {
      if (state.kategori !== 'ALL' && it.kategori !== state.kategori) return false;
      if (state.status !== 'ALL' && it.status !== state.status) return false;
      if (state.bulan !== 'ALL' && !String(it.tanggal || '').startsWith(state.bulan)) return false;
      if (q) {
        const hay = `${it.nomor_request} ${it.kode_barang} ${it.nama_barang} ${it.kategori} ${it.bidang_permintaan}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function getFilteredLogistikDocs() {
    const docs = state.data?.logistik_dokumen || [];
    const q = state.search.trim().toLowerCase();
    return docs.filter((d) => {
      if (state.bulan !== 'ALL' && !String(d.tanggal || '').startsWith(state.bulan)) return false;
      if (state.status !== 'ALL' && !d.items.some((it) => it.status === state.status)) return false;
      if (state.kategori !== 'ALL' && !d.items.some((it) => it.kategori === state.kategori)) return false;
      if (q) {
        const hay = `${d.nomor_request} ${d.bidang_permintaan} ${d.pembuat} ${d.items.map((i) => i.nama_barang + ' ' + i.kode_barang).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function getFilteredFarmasiDocs() {
    const docs = state.data?.farmasi_dokumen || [];
    const q = state.farmasiSearch.trim().toLowerCase();
    return docs.filter((d) => {
      if (state.farmasiStatus !== 'ALL' && d.status !== state.farmasiStatus) return false;
      if (q) {
        const hay = `${d.no_pesan} ${d.no_kirim} ${d.no_konfirmasi} ${(d.items || []).map((i) => i.nama_barang + ' ' + i.kd_barang).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function exportLogistikCsv() {
    const items = getFilteredLogistikItems();
    const header = ['Tanggal', 'Nomor Request', 'Ruangan', 'Kategori', 'Bidang Permintaan', 'Kode Barang', 'Nama Barang', 'Satuan', 'Qty Request', 'Qty Keluar', 'Status'];
    const lines = [header.join(',')];
    items.forEach((it) => {
      const row = [
        it.tanggal,
        it.nomor_request,
        it.ruangan,
        it.kategori,
        it.bidang_permintaan,
        it.kode_barang,
        it.nama_barang,
        it.satuan,
        it.jumlah_request,
        it.jumlah_keluar,
        it.status,
      ].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`);
      lines.push(row.join(','));
    });
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `amprah_logistik_${state.data?.meta?.room_key || 'ruangan'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function render() {
    const container = document.getElementById('tabAmprah');
    if (!container) return;

    if (state.loading && !state.data) {
      container.innerHTML = `
        <div class="panel-card" style="padding:2rem;text-align:center;">
          <p style="margin:0;color:var(--text-secondary);">Memuat data amprah Logistik, ATIK, dan Farmasi...</p>
        </div>`;
      return;
    }

    if (state.error) {
      container.innerHTML = `
        <div class="panel-card" style="padding:1.5rem;border-left:4px solid #dc2626;">
          <h3 style="margin:0 0 6px;">Gagal Memuat Data Amprah</h3>
          <p style="margin:0;color:var(--text-secondary);">${esc(state.error)}</p>
        </div>`;
      return;
    }

    if (!state.data) return;

    const meta = state.data.meta || {};
    const sumLog = state.data.summary?.logistik || {};
    const sumFar = state.data.summary?.farmasi || {};
    const months = Array.from(new Set((state.data.logistik_items || []).map((i) => String(i.tanggal || '').slice(0, 7)).filter(Boolean))).sort().reverse();
    const kategoris = Object.keys(sumLog.by_kategori || {}).sort();

    const kpiHtml = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin-bottom:16px;">
        <div class="kpi-card card-glow-primary" style="padding:14px 16px;">
          <div style="font-size:0.78rem;color:var(--text-secondary);font-weight:600;">Amprah Logistik &amp; ATIK</div>
          <div style="font-size:1.55rem;font-weight:800;margin:4px 0;">${fmtNum(sumLog.total_dokumen)} <span style="font-size:0.85rem;font-weight:500;color:var(--text-secondary);">dokumen</span></div>
          <div style="font-size:0.76rem;color:var(--text-secondary);">${fmtNum(sumLog.total_item_baris)} baris item • ${fmtNum(sumLog.total_qty_request)} total unit diminta</div>
        </div>
        <div class="kpi-card card-glow-emerald" style="padding:14px 16px;">
          <div style="font-size:0.78rem;color:var(--text-secondary);font-weight:600;">Realisasi Barang Keluar</div>
          <div style="font-size:1.55rem;font-weight:800;margin:4px 0;color:#059669;">${fmtNum(sumLog.barang_keluar_baris)} <span style="font-size:0.85rem;font-weight:500;color:var(--text-secondary);">baris</span></div>
          <div style="font-size:0.76rem;color:var(--text-secondary);">${fmtNum(sumLog.total_qty_keluar)} unit telah direalisasikan</div>
        </div>
        <div class="kpi-card card-glow-orange" style="padding:14px 16px;">
          <div style="font-size:0.78rem;color:var(--text-secondary);font-weight:600;">Menunggu Realisasi</div>
          <div style="font-size:1.55rem;font-weight:800;margin:4px 0;color:${(sumLog.menunggu_realisasi_baris || 0) > 0 ? '#d97706' : 'var(--text-primary)'};">${fmtNum(sumLog.menunggu_realisasi_baris)} <span style="font-size:0.85rem;font-weight:500;color:var(--text-secondary);">baris</span></div>
          <div style="font-size:0.76rem;color:var(--text-secondary);">Sumber: 192.168.234.14/logistik</div>
        </div>
        <div class="kpi-card card-glow-purple" style="padding:14px 16px;">
          <div style="font-size:0.78rem;color:var(--text-secondary);font-weight:600;">Amprah Farmasi / BHP (SIMRS)</div>
          <div style="font-size:1.55rem;font-weight:800;margin:4px 0;color:#7c3aed;">${sumFar.available ? fmtNum(sumFar.total_dokumen) : '—'} <span style="font-size:0.85rem;font-weight:500;color:var(--text-secondary);">${sumFar.available ? 'dokumen' : 'perlu akun unit'}</span></div>
          <div style="font-size:0.76rem;color:var(--text-secondary);">${sumFar.available ? `${fmtNum(sumFar.sudah_dikirim)} terkirim • ${fmtNum(sumFar.belum_dikirim)} pending • ${fmtNum(sumFar.total_item_baris)} item` : 'Sumber: 192.168.234.100/rawatinap/pesanbarang'}</div>
        </div>
      </div>`;

    const headerHtml = `
      <div class="panel-card" style="padding:16px 18px;margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px;">
          <div>
            <h2 style="margin:0 0 4px;font-size:1.15rem;">Monitoring Amprah Logistik, ATIK &amp; Farmasi — ${esc(meta.room_label || '')}</h2>
            <p style="margin:0;font-size:0.82rem;color:var(--text-secondary);">
              Periode data: <strong>${esc(meta.period_start || '—')}</strong> s.d. <strong>${esc(meta.period_end || '—')}</strong> •
              ${meta.transition_note ? `${esc(meta.transition_note)} • ` : ''}
              Sinkronisasi terakhir: <strong>${esc(meta.generated_at || '—')}</strong>
            </p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm ${state.subTab === 'logistik' ? 'btn-primary' : 'btn-secondary'}" data-amprah-subtab="logistik">Logistik &amp; ATIK (${fmtNum(sumLog.total_item_baris)})</button>
            <button type="button" class="btn btn-sm ${state.subTab === 'farmasi' ? 'btn-primary' : 'btn-secondary'}" data-amprah-subtab="farmasi">Farmasi / BHP (${sumFar.available ? fmtNum(sumFar.total_dokumen) : '0'})</button>
            <button type="button" class="btn btn-sm ${state.subTab === 'top' ? 'btn-primary' : 'btn-secondary'}" data-amprah-subtab="top">Top Barang Diamprah</button>
          </div>
        </div>
      </div>`;

    let bodyHtml = '';

    if (state.subTab === 'logistik') {
      const filteredDocs = getFilteredLogistikDocs();
      const filteredItems = getFilteredLogistikItems();

      const filterBar = `
        <div class="panel-card" style="padding:12px 16px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex:1;">
            <input type="text" id="amprahSearchInput" value="${esc(state.search)}" placeholder="Cari no. request, kode, atau nama barang..." style="min-width:220px;flex:1;max-width:300px;padding:6px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
            <select id="amprahKatSelect" style="padding:6px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
              <option value="ALL">Semua Kategori</option>
              ${kategoris.map((k) => `<option value="${esc(k)}" ${state.kategori === k ? 'selected' : ''}>${esc(k)} (${sumLog.by_kategori[k]})</option>`).join('')}
            </select>
            <select id="amprahStatusSelect" style="padding:6px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
              <option value="ALL">Semua Status</option>
              <option value="Barang Keluar" ${state.status === 'Barang Keluar' ? 'selected' : ''}>Barang Keluar</option>
              <option value="Menunggu Realisasi" ${state.status === 'Menunggu Realisasi' ? 'selected' : ''}>Menunggu Realisasi</option>
            </select>
            <select id="amprahBulanSelect" style="padding:6px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
              <option value="ALL">Semua Bulan</option>
              ${months.map((m) => `<option value="${esc(m)}" ${state.bulan === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}
            </select>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="btn btn-sm ${state.viewMode === 'dokumen' ? 'btn-primary' : 'btn-secondary'}" data-amprah-mode="dokumen">Per Dokumen (${filteredDocs.length})</button>
            <button type="button" class="btn btn-sm ${state.viewMode === 'item' ? 'btn-primary' : 'btn-secondary'}" data-amprah-mode="item">Per Item (${filteredItems.length})</button>
            <button type="button" class="btn btn-sm btn-secondary" id="btnAmprahExportCsv">Unduh CSV</button>
          </div>
        </div>`;

      if (state.viewMode === 'dokumen') {
        const docsHtml = filteredDocs.length
          ? filteredDocs.map((d) => {
              const isOpen = state.expandedDocs.has(d.nomor_request);
              const itemsRows = d.items
                .filter((it) => (state.kategori === 'ALL' || it.kategori === state.kategori) && (state.status === 'ALL' || it.status === state.status))
                .map((it) => `
                  <tr>
                    <td style="font-family:monospace;font-size:0.78rem;">${esc(it.kode_barang)}</td>
                    <td><strong>${esc(it.nama_barang)}</strong></td>
                    <td>${kategoriBadge(it.kategori)}</td>
                    <td>${esc(it.satuan)}</td>
                    <td style="text-align:right;font-weight:600;">${fmtNum(it.jumlah_request)}</td>
                    <td style="text-align:right;font-weight:600;">${it.jumlah_keluar > 0 ? fmtNum(it.jumlah_keluar) : '—'}</td>
                    <td>${statusBadge(it.status)}</td>
                  </tr>`).join('');

              return `
                <div class="panel-card" style="margin-bottom:10px;overflow:hidden;">
                  <div data-toggle-doc="${esc(d.nomor_request)}" style="padding:12px 16px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;cursor:pointer;background:var(--bg-muted);">
                    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                      <span style="font-weight:700;font-family:monospace;font-size:0.9rem;">${isOpen ? '▾' : '▸'} ${esc(d.nomor_request)}</span>
                      <span style="font-size:0.82rem;color:var(--text-secondary);">📅 ${esc(d.tanggal)}</span>
                      ${statusBadge(d.status)}
                      <span style="font-size:0.78rem;color:var(--text-secondary);">Bidang: <strong>${esc(d.bidang_permintaan)}</strong></span>
                    </div>
                    <div style="display:flex;align-items:center;gap:10px;font-size:0.8rem;color:var(--text-secondary);">
                      <span>${fmtNum(d.total_item)} item</span>
                      <span>Req: <strong>${fmtNum(d.total_qty_request)}</strong></span>
                      <span>Keluar: <strong>${fmtNum(d.total_qty_keluar)}</strong></span>
                    </div>
                  </div>
                  ${isOpen ? `
                    <div style="overflow-x:auto;padding:8px 14px 12px;">
                      ${d.pembuat ? `<div style="font-size:0.78rem;color:var(--text-secondary);margin-bottom:6px;">Pembuat: <strong>${esc(d.pembuat)}</strong>${d.catatan ? ` • Catatan: ${esc(d.catatan)}` : ''}</div>` : ''}
                      <table class="data-table" style="width:100%;font-size:0.82rem;">
                        <thead>
                          <tr>
                            <th>Kode Barang</th>
                            <th>Nama Barang</th>
                            <th>Kategori</th>
                            <th>Satuan</th>
                            <th style="text-align:right;">Diminta</th>
                            <th style="text-align:right;">Keluar</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>${itemsRows}</tbody>
                      </table>
                    </div>` : ''}
                </div>`;
            }).join('')
          : `<div class="panel-card" style="padding:1.5rem;text-align:center;color:var(--text-secondary);">Tidak ada dokumen amprah logistik/ATIK yang cocok dengan filter.</div>`;

        bodyHtml = filterBar + docsHtml;
      } else {
        const tableRows = filteredItems.length
          ? filteredItems.map((it) => `
              <tr>
                <td style="white-space:nowrap;">${esc(it.tanggal)}</td>
                <td style="font-family:monospace;font-size:0.78rem;white-space:nowrap;">${esc(it.nomor_request)}</td>
                <td>${kategoriBadge(it.kategori)}</td>
                <td style="font-family:monospace;font-size:0.78rem;">${esc(it.kode_barang)}</td>
                <td><strong>${esc(it.nama_barang)}</strong></td>
                <td>${esc(it.satuan)}</td>
                <td style="text-align:right;font-weight:600;">${fmtNum(it.jumlah_request)}</td>
                <td style="text-align:right;font-weight:600;">${it.jumlah_keluar > 0 ? fmtNum(it.jumlah_keluar) : '—'}</td>
                <td>${statusBadge(it.status)}</td>
              </tr>`).join('')
          : `<tr><td colspan="9" style="text-align:center;color:var(--text-secondary);padding:1.5rem;">Tidak ada item yang cocok dengan filter.</td></tr>`;

        bodyHtml = filterBar + `
          <div class="panel-card" style="overflow-x:auto;padding:12px;">
            <table class="data-table" style="width:100%;font-size:0.82rem;">
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>No. Request</th>
                  <th>Kategori</th>
                  <th>Kode Barang</th>
                  <th>Nama Barang</th>
                  <th>Satuan</th>
                  <th style="text-align:right;">Diminta</th>
                  <th style="text-align:right;">Keluar</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>${tableRows}</tbody>
            </table>
          </div>`;
      }
    } else if (state.subTab === 'farmasi') {
      if (!sumFar.available) {
        bodyHtml = `
          <div class="panel-card" style="padding:1.5rem;border-left:4px solid #d97706;">
            <h3 style="margin:0 0 6px;font-size:1rem;">Data Amprah Farmasi / BHP Belum Tersedia untuk Unit Ini</h3>
            <p style="margin:0;color:var(--text-secondary);font-size:0.86rem;">${esc(sumFar.note || 'Login SIMRS Rawat Inap (192.168.234.100/rawatinap/pesanbarang) diperlukan untuk menarik data unit ini.')}</p>
          </div>`;
      } else {
        const fDocs = getFilteredFarmasiDocs();
        const fFilter = `
          <div class="panel-card" style="padding:12px 16px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
            <input type="text" id="amprahFarmasiSearch" value="${esc(state.farmasiSearch)}" placeholder="Cari no. pesan, no. kirim, atau nama BHP/obat..." style="min-width:240px;flex:1;max-width:340px;padding:6px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
            <select id="amprahFarmasiStatus" style="padding:6px 10px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.84rem;">
              <option value="ALL">Semua Status (${(state.data.farmasi_dokumen || []).length})</option>
              <option value="Sudah Dikirim" ${state.farmasiStatus === 'Sudah Dikirim' ? 'selected' : ''}>Sudah Dikirim</option>
              <option value="Belum Dikirim" ${state.farmasiStatus === 'Belum Dikirim' ? 'selected' : ''}>Belum Dikirim</option>
              <option value="Dibatalkan" ${state.farmasiStatus === 'Dibatalkan' ? 'selected' : ''}>Dibatalkan</option>
            </select>
          </div>`;

        const fList = fDocs.length
          ? fDocs.map((d) => {
              const key = d.no_pesan + '|' + d.status;
              const isOpen = state.expandedFarmasi.has(key);
              const itemsRows = (d.items || []).length
                ? d.items.map((it) => `
                    <tr>
                      <td>${esc(it.no)}</td>
                      <td><span class="badge badge-outline">${esc(it.jenis_barang)}</span></td>
                      <td style="font-family:monospace;font-size:0.78rem;">${esc(it.kd_barang)}</td>
                      <td><strong>${esc(it.nama_barang)}</strong></td>
                      <td>${esc(it.satuan)}</td>
                      <td style="text-align:right;font-weight:600;">${fmtNum(it.jumlah_pesan)}</td>
                      <td style="text-align:right;font-weight:600;">${it.jumlah_konfirmasi != null ? fmtNum(it.jumlah_konfirmasi) : '—'}</td>
                      <td style="font-size:0.78rem;color:var(--text-secondary);">${esc(it.tgl_terima ? String(it.tgl_terima).slice(0, 16) : '—')}</td>
                    </tr>`).join('')
                : `<tr><td colspan="8" style="text-align:center;color:var(--text-secondary);padding:10px;">${d.error ? esc(d.error) : 'Tidak ada rincian item.'}</td></tr>`;

              return `
                <div class="panel-card" style="margin-bottom:10px;overflow:hidden;">
                  <div data-toggle-farmasi="${esc(key)}" style="padding:12px 16px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;cursor:pointer;background:var(--bg-muted);">
                    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                      <span style="font-weight:700;font-family:monospace;font-size:0.9rem;">${isOpen ? '▾' : '▸'} No. Pesan: ${esc(d.no_pesan)}</span>
                      <span style="font-size:0.82rem;color:var(--text-secondary);">📅 ${esc(d.tanggal_waktu)}</span>
                      ${statusBadge(d.status)}
                      <span style="font-size:0.78rem;color:var(--text-secondary);">Tujuan: <strong>${esc(d.ruangan_tujuan)}</strong></span>
                    </div>
                    <div style="display:flex;align-items:center;gap:10px;font-size:0.8rem;color:var(--text-secondary);">
                      ${d.no_kirim ? `<span>Kirim: <code>${esc(d.no_kirim)}</code></span>` : ''}
                      ${d.no_konfirmasi ? `<span>Konf: <code>${esc(d.no_konfirmasi)}</code></span>` : ''}
                      <span>${fmtNum(d.total_item)} item</span>
                    </div>
                  </div>
                  ${isOpen ? `
                    <div style="overflow-x:auto;padding:8px 14px 12px;">
                      <table class="data-table" style="width:100%;font-size:0.82rem;">
                        <thead>
                          <tr>
                            <th>No</th>
                            <th>Jenis</th>
                            <th>Kode</th>
                            <th>Nama Barang</th>
                            <th>Satuan</th>
                            <th style="text-align:right;">Jml Pesan</th>
                            <th style="text-align:right;">Jml Konfirmasi</th>
                            <th>Tgl Terima</th>
                          </tr>
                        </thead>
                        <tbody>${itemsRows}</tbody>
                      </table>
                    </div>` : ''}
                </div>`;
            }).join('')
          : `<div class="panel-card" style="padding:1.5rem;text-align:center;color:var(--text-secondary);">Tidak ada amprah farmasi yang cocok dengan filter.</div>`;

        bodyHtml = fFilter + fList;
      }
    } else if (state.subTab === 'top') {
      const topList = state.data.top_logistik_barang || [];
      const rows = topList.map((t, i) => `
        <tr>
          <td>${i + 1}</td>
          <td style="font-family:monospace;font-size:0.78rem;">${esc(t.kode_barang)}</td>
          <td><strong>${esc(t.nama_barang)}</strong></td>
          <td>${kategoriBadge(t.kategori)}</td>
          <td>${esc(t.satuan)}</td>
          <td style="text-align:right;font-weight:700;">${fmtNum(t.frekuensi)}x</td>
          <td style="text-align:right;">${fmtNum(t.total_request)}</td>
          <td style="text-align:right;color:#059669;font-weight:600;">${fmtNum(t.total_keluar)}</td>
        </tr>`).join('');

      bodyHtml = `
        <div class="panel-card" style="overflow-x:auto;padding:14px;">
          <h3 style="margin:0 0 10px;font-size:1rem;">15 Barang Logistik &amp; ATIK Paling Sering Diamprah</h3>
          <table class="data-table" style="width:100%;font-size:0.82rem;">
            <thead>
              <tr>
                <th>#</th>
                <th>Kode Barang</th>
                <th>Nama Barang</th>
                <th>Kategori</th>
                <th>Satuan</th>
                <th style="text-align:right;">Frekuensi</th>
                <th style="text-align:right;">Total Diminta</th>
                <th style="text-align:right;">Total Keluar</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    }

    container.innerHTML = headerHtml + kpiHtml + bodyHtml;

    // Bind events
    container.querySelectorAll('[data-amprah-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.subTab = btn.getAttribute('data-amprah-subtab');
        render();
      });
    });

    container.querySelectorAll('[data-amprah-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.viewMode = btn.getAttribute('data-amprah-mode');
        render();
      });
    });

    container.querySelectorAll('[data-toggle-doc]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.getAttribute('data-toggle-doc');
        if (state.expandedDocs.has(id)) state.expandedDocs.delete(id);
        else state.expandedDocs.add(id);
        render();
      });
    });

    container.querySelectorAll('[data-toggle-farmasi]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.getAttribute('data-toggle-farmasi');
        if (state.expandedFarmasi.has(id)) state.expandedFarmasi.delete(id);
        else state.expandedFarmasi.add(id);
        render();
      });
    });

    const sInput = document.getElementById('amprahSearchInput');
    if (sInput) {
      sInput.addEventListener('input', (e) => {
        state.search = e.target.value;
        render();
        const el = document.getElementById('amprahSearchInput');
        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      });
    }
    const kSel = document.getElementById('amprahKatSelect');
    if (kSel) kSel.addEventListener('change', (e) => { state.kategori = e.target.value; render(); });
    const stSel = document.getElementById('amprahStatusSelect');
    if (stSel) stSel.addEventListener('change', (e) => { state.status = e.target.value; render(); });
    const bSel = document.getElementById('amprahBulanSelect');
    if (bSel) bSel.addEventListener('change', (e) => { state.bulan = e.target.value; render(); });
    const expBtn = document.getElementById('btnAmprahExportCsv');
    if (expBtn) expBtn.addEventListener('click', exportLogistikCsv);

    const fSearch = document.getElementById('amprahFarmasiSearch');
    if (fSearch) {
      fSearch.addEventListener('input', (e) => {
        state.farmasiSearch = e.target.value;
        render();
        const el = document.getElementById('amprahFarmasiSearch');
        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      });
    }
    const fStatus = document.getElementById('amprahFarmasiStatus');
    if (fStatus) fStatus.addEventListener('change', (e) => { state.farmasiStatus = e.target.value; render(); });
  }

  window.AmprahModule = {
    init: ensureDataLoaded,
    refresh: () => ensureDataLoaded(true),
    render,
  };
})();

