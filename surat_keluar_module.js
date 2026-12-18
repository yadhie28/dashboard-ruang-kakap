/**
 * Modul Pengarsipan Surat Keluar Ruang Kakap
 * Sumber utama: Google Sheets "Surat Keluar"
 * https://docs.google.com/spreadsheets/d/1H_fvi7ITTqDLs64eyR_53MPf4WTa34N7RWkp5aDQkvo/edit
 *
 * Mendukung:
 * - Tarik data langsung (live) dari Google Sheets via gviz JSON + fallback surat_keluar_data.json
 * - Pencarian, filter bulan/perihal/tujuan/status penyampaian, dan ringkasan KPI
 * - Pencatatan draf lokal (localStorage) dengan penomoran otomatis & salin baris TSV ke Google Sheets
 * - Ekspor CSV dan cetak Buku Agenda Surat Keluar (A4)
 */
(function (window, document) {
  'use strict';

  const SPREADSHEET_ID = '1H_fvi7ITTqDLs64eyR_53MPf4WTa34N7RWkp5aDQkvo';
  const SHEET_EDIT_URL = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/edit?usp=sharing`;
  const SHEET_GVIZ_URL = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/gviz/tq?tqx=out:json`;
  const LOCAL_STORAGE_KEY = 'kakap_surat_keluar_local_v1';
  const DEFAULT_PENYERAH = 'Ns. Rusmulyadi, S.Kep.,MARS';

  const state = {
    initialized: false,
    loading: false,
    syncSource: '', // 'live' | 'snapshot'
    syncedAt: '',
    error: null,
    sheetRecords: [],
    localRecords: [],
    search: '',
    filterBulan: 'ALL',
    filterPerihal: 'ALL',
    filterTujuan: 'ALL',
    filterStatus: 'ALL',
    sortDesc: true,
    showForm: false,
    editingLocalId: null,
    toastMsg: '',
  };

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg, type = 'info') {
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

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function todayDDMMYYYY() {
    const now = new Date();
    return `${pad2(now.getDate())}/${pad2(now.getMonth() + 1)}/${now.getFullYear()}`;
  }

  function todayInputISO() {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  }

  function ddmmyyyyToIso(str) {
    const s = String(str || '').trim();
    if (!s) return '';
    const m1 = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (m1) return `${m1[3]}-${pad2(m1[2])}-${pad2(m1[1])}`;
    const m2 = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m2) return s;
    return '';
  }

  function isoToDDMMYYYY(iso) {
    const s = String(iso || '').trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return s;
    return `${m[3]}/${m[2]}/${m[1]}`;
  }

  function formatGvizCell(cell) {
    if (!cell) return '';
    if (cell.f !== undefined && cell.f !== null && String(cell.f).trim() !== '') {
      return String(cell.f).trim();
    }
    if (cell.v === undefined || cell.v === null) return '';
    const v = String(cell.v).trim();
    const dateMatch = v.match(/^Date\((\d+),(\d+),(\d+)\)$/);
    if (dateMatch) {
      const y = Number(dateMatch[1]);
      const m = Number(dateMatch[2]) + 1;
      const d = Number(dateMatch[3]);
      return `${pad2(d)}/${pad2(m)}/${y}`;
    }
    return v;
  }

  function parseGvizPayload(rawText) {
    const startIdx = rawText.indexOf('{');
    const endIdx = rawText.lastIndexOf('}');
    if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
      throw new Error('Format respons Google Sheets tidak valid');
    }
    const json = JSON.parse(rawText.slice(startIdx, endIdx + 1));
    if (json.status && json.status !== 'ok') {
      throw new Error('Google Sheets mengembalikan status error');
    }
    const table = json.table || {};
    const cols = (table.cols || []).map((c) =>
      String(c.label || '').trim().toUpperCase().replace(/\s+/g, ' ')
    );
    const rows = table.rows || [];

    const findCol = (...names) => {
      for (const n of names) {
        const idx = cols.indexOf(n);
        if (idx !== -1) return idx;
      }
      return -1;
    };

    const iNomor = findCol('NOMOR', 'NO', 'NO SURAT', 'NOMOR SURAT');
    const iTgl = findCol('TANGGAL', 'TGL', 'TANGGAL SURAT');
    const iPerihal = findCol('PERIHAL');
    const iTujuan = findCol('TUJUAN');
    const iTglDis = findCol('TANGGAL DISAMPAIKAN', 'TGL DISAMPAIKAN');
    const iDisKe = findCol('DISAMPAIKAN KE', 'DITERIMA OLEH');
    const iDisOleh = findCol('DISERAHKAN OLEH', 'PENGIRIM');
    const iKet = findCol('KETERANGAN', 'KET');

    const get = (cArr, idx, fallbackIdx) => {
      const useIdx = idx !== -1 ? idx : fallbackIdx;
      return formatGvizCell(cArr[useIdx]);
    };

    const records = [];
    rows.forEach((row, rIdx) => {
      const c = row.c || [];
      const nomor = get(c, iNomor, 0);
      const tanggal = get(c, iTgl, 1);
      const perihal = get(c, iPerihal, 2);
      const tujuan = get(c, iTujuan, 3);
      const tanggal_disampaikan = get(c, iTglDis, 4);
      const disampaikan_ke = get(c, iDisKe, 5);
      const diserahkan_oleh = get(c, iDisOleh, 6);
      const keterangan = get(c, iKet, 7);

      // Abaikan baris template kosong yang hanya terisi kolom DISERAHKAN OLEH
      if (![nomor, tanggal, perihal, tujuan, tanggal_disampaikan, disampaikan_ke, keterangan].some(Boolean)) {
        return;
      }

      records.push({
        id: `sheet-${rIdx + 2}-${nomor}`,
        row_number: rIdx + 2,
        nomor,
        tanggal,
        tanggal_iso: ddmmyyyyToIso(tanggal),
        perihal,
        tujuan,
        tanggal_disampaikan,
        tanggal_disampaikan_iso: ddmmyyyyToIso(tanggal_disampaikan),
        disampaikan_ke,
        diserahkan_oleh,
        keterangan,
        source: 'google_sheets',
      });
    });

    return records;
  }

  function loadLocalRecords() {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveLocalRecords(list) {
    state.localRecords = list;
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(list));
    } catch (_) {
      showToast('Gagal menyimpan draf lokal (penyimpanan penuh).', 'error');
    }
  }

  function getMergedRecords() {
    const sheetNos = new Set(
      state.sheetRecords.map((r) => String(r.nomor || '').trim().toLowerCase()).filter(Boolean)
    );
    const activeLocals = state.localRecords.filter((lr) => {
      const no = String(lr.nomor || '').trim().toLowerCase();
      // Jika nomor surat lokal sudah masuk ke Google Sheets, tidak perlu tampil ganda
      return !no || !sheetNos.has(no);
    });
    return [...state.sheetRecords, ...activeLocals];
  }

  function getNextSuggestedNomor() {
    const all = getMergedRecords();
    let maxNum = 0;
    all.forEach((r) => {
      const m = String(r.nomor || '').match(/\d+/);
      if (m) {
        const n = parseInt(m[0], 10);
        if (n > maxNum) maxNum = n;
      }
    });
    return String(maxNum + 1).padStart(3, '0');
  }

  function isDelivered(r) {
    return Boolean(String(r.tanggal_disampaikan || '').trim() || String(r.disampaikan_ke || '').trim());
  }

  function getMonthKey(r) {
    const iso = r.tanggal_iso || ddmmyyyyToIso(r.tanggal);
    return iso ? iso.slice(0, 7) : '';
  }

  function formatMonthLabel(ym) {
    if (!ym || ym.length < 7) return ym || '-';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const [y, m] = ym.split('-');
    const mIdx = parseInt(m, 10) - 1;
    return `${months[mIdx] || m} ${y}`;
  }

  function getFilteredRecords() {
    const all = getMergedRecords();
    const q = state.search.trim().toLowerCase();
    const filtered = all.filter((r) => {
      if (state.filterBulan !== 'ALL' && getMonthKey(r) !== state.filterBulan) return false;
      if (state.filterPerihal !== 'ALL' && (r.perihal || '') !== state.filterPerihal) return false;
      if (state.filterTujuan !== 'ALL' && (r.tujuan || '') !== state.filterTujuan) return false;
      if (state.filterStatus === 'TERKIRIM' && !isDelivered(r)) return false;
      if (state.filterStatus === 'BELUM' && isDelivered(r)) return false;
      if (q) {
        const hay = [
          r.nomor,
          r.tanggal,
          r.perihal,
          r.tujuan,
          r.tanggal_disampaikan,
          r.disampaikan_ke,
          r.diserahkan_oleh,
          r.keterangan,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      const na = parseInt(String(a.nomor || '').replace(/\D/g, ''), 10) || 0;
      const nb = parseInt(String(b.nomor || '').replace(/\D/g, ''), 10) || 0;
      if (na !== nb) return state.sortDesc ? nb - na : na - nb;
      const da = a.tanggal_iso || '';
      const db = b.tanggal_iso || '';
      return state.sortDesc ? db.localeCompare(da) : da.localeCompare(db);
    });

    return filtered;
  }

  function formatNowWib() {
    try {
      return new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date()) + ' WIB';
    } catch (_) {
      return new Date().toLocaleString('id-ID');
    }
  }

  async function syncFromGoogleSheets(forceNotify = false) {
    if (state.loading) return;
    state.loading = true;
    state.error = null;
    render();

    let liveOk = false;
    try {
      const res = await fetch(`${SHEET_GVIZ_URL}&_=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const txt = await res.text();
      const parsed = parseGvizPayload(txt);
      state.sheetRecords = parsed;
      state.syncSource = 'live';
      state.syncedAt = formatNowWib();
      liveOk = true;
      if (forceNotify) {
        showToast(`Berhasil sinkron ${parsed.length} surat keluar dari Google Sheets.`, 'success');
      }
    } catch (liveErr) {
      // Fallback ke arsip statis surat_keluar_data.json
      try {
        const resLocal = await fetch(`surat_keluar_data.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!resLocal.ok) throw new Error(`HTTP ${resLocal.status}`);
        const snap = await resLocal.json();
        state.sheetRecords = Array.isArray(snap.records)
          ? snap.records.map((r, i) => ({ ...r, id: r.id || `snap-${i + 1}-${r.nomor}` }))
          : [];
        state.syncSource = 'snapshot';
        state.syncedAt = snap.synced_at || 'Arsip lokal';
        if (forceNotify) {
          showToast('Google Sheets sedang tidak terjangkau. Menampilkan arsip snapshot lokal.', 'warning');
        }
      } catch (snapErr) {
        state.error = `Gagal memuat data Surat Keluar (${liveErr.message || snapErr.message})`;
      }
    } finally {
      state.loading = false;
      state.initialized = true;
      updateTabBadge();
      render();
    }
    return liveOk;
  }

  function updateTabBadge() {
    const badge = document.getElementById('suratKeluarCountBadge');
    if (!badge) return;
    const count = getMergedRecords().length;
    if (count > 0) {
      badge.textContent = String(count);
      badge.style.display = 'inline-flex';
    } else {
      badge.style.display = 'none';
    }
  }

  function copyRowTsv(record) {
    const cols = [
      record.nomor || '',
      record.tanggal || '',
      record.perihal || '',
      record.tujuan || '',
      record.tanggal_disampaikan || '',
      record.disampaikan_ke || '',
      record.diserahkan_oleh || '',
      record.keterangan || '',
    ];
    const tsv = cols.join('\t');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(tsv).then(
        () => showToast(`Baris surat #${record.nomor} disalin (siap tempel ke Google Sheets).`, 'success'),
        () => fallbackCopy(tsv, record.nomor)
      );
    } else {
      fallbackCopy(tsv, record.nomor);
    }
  }

  function fallbackCopy(text, nomor) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(`Baris surat #${nomor} disalin (siap tempel ke Google Sheets).`, 'success');
    } catch (_) {
      showToast('Gagal menyalin otomatis ke clipboard.', 'error');
    }
    ta.remove();
  }

  function exportCsv() {
    const rows = getFilteredRecords();
    const headers = [
      'NOMOR',
      'TANGGAL',
      'PERIHAL',
      'TUJUAN',
      'TANGGAL DISAMPAIKAN',
      'DISAMPAIKAN KE',
      'DISERAHKAN OLEH',
      'KETERANGAN',
    ];
    const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [headers.join(',')];
    rows.forEach((r) => {
      lines.push(
        [
          r.nomor,
          r.tanggal,
          r.perihal,
          r.tujuan,
          r.tanggal_disampaikan,
          r.disampaikan_ke,
          r.diserahkan_oleh,
          r.keterangan,
        ]
          .map(csvEsc)
          .join(',')
      );
    });
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `arsip_surat_keluar_kakap_${todayInputISO()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Berhasil mengekspor ${rows.length} baris ke CSV.`, 'success');
  }

  function printRegisterA4() {
    const rows = getFilteredRecords();
    const win = window.open('', '_blank', 'width=1024,height=760');
    if (!win) {
      showToast('Pop-up cetak diblokir browser. Izinkan pop-up untuk mencetak.', 'warning');
      return;
    }
    const trHtml = rows.length
      ? rows
          .map(
            (r) => `
        <tr>
          <td style="text-align:center;font-weight:700;">${esc(r.nomor || '-')}</td>
          <td style="white-space:nowrap;">${esc(r.tanggal || '-')}</td>
          <td>${esc(r.perihal || '-')}</td>
          <td>${esc(r.tujuan || '-')}</td>
          <td style="white-space:nowrap;">${esc(r.tanggal_disampaikan || '-')}</td>
          <td>${esc(r.disampaikan_ke || '-')}</td>
          <td>${esc(r.diserahkan_oleh || '-')}</td>
          <td>${esc(r.keterangan || '-')}</td>
        </tr>`
          )
          .join('')
      : `<tr><td colspan="8" style="text-align:center;padding:16px;">Belum ada data surat keluar.</td></tr>`;

    win.document.write(`<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <title>Buku Agenda Surat Keluar — Ruang Kakap</title>
  <style>
    @page { size: A4 landscape; margin: 14mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 11px; margin: 0; }
    .kop { border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end; }
    .kop h2 { margin: 0; font-size: 15px; text-transform: uppercase; letter-spacing: 0.4px; }
    .kop p { margin: 3px 0 0; font-size: 11px; color: #475569; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #334155; padding: 6px 7px; vertical-align: top; }
    th { background: #e2e8f0; text-align: left; font-size: 10.5px; text-transform: uppercase; }
    .meta { font-size: 10.5px; color: #475569; margin-bottom: 6px; display: flex; justify-content: space-between; }
    .ttd { margin-top: 22px; display: flex; justify-content: flex-end; }
    .ttd-box { text-align: center; width: 240px; font-size: 11px; }
    .ttd-space { height: 54px; }
  </style>
</head>
<body>
  <div class="kop">
    <div>
      <h2>Buku Agenda &amp; Pengarsipan Surat Keluar</h2>
      <p>Instalasi Rawat Inap Ruang Kakap &bull; RSUD dr. Soedarso Pontianak</p>
    </div>
    <div style="text-align:right;font-size:10.5px;">
      Dicetak: ${esc(formatNowWib())}<br>
      Total Arsip Ditampilkan: <strong>${rows.length}</strong> surat
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:52px;text-align:center;">Nomor</th>
        <th style="width:82px;">Tanggal</th>
        <th style="width:105px;">Perihal</th>
        <th style="width:105px;">Tujuan</th>
        <th style="width:92px;">Tgl Disampaikan</th>
        <th style="width:105px;">Disampaikan Ke</th>
        <th style="width:155px;">Diserahkan Oleh</th>
        <th>Keterangan</th>
      </tr>
    </thead>
    <tbody>${trHtml}</tbody>
  </table>
  <div class="ttd">
    <div class="ttd-box">
      Pontianak, ${esc(todayDDMMYYYY())}<br>
      Kepala Ruang Kakap<br>
      <div class="ttd-space"></div>
      <strong>${esc(DEFAULT_PENYERAH)}</strong>
    </div>
  </div>
  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`);
    win.document.close();
  }

  function handleSaveLocalForm(e) {
    e.preventDefault();
    const fNomor = document.getElementById('skInputNomor')?.value.trim() || '';
    const fTglIso = document.getElementById('skInputTanggal')?.value.trim() || '';
    const fPerihal = document.getElementById('skInputPerihal')?.value.trim() || '';
    const fTujuan = document.getElementById('skInputTujuan')?.value.trim() || '';
    const fTglDisIso = document.getElementById('skInputTglDisampaikan')?.value.trim() || '';
    const fDisKe = document.getElementById('skInputDisampaikanKe')?.value.trim() || '';
    const fDisOleh = document.getElementById('skInputDiserahkanOleh')?.value.trim() || DEFAULT_PENYERAH;
    const fKet = document.getElementById('skInputKeterangan')?.value.trim() || '';

    if (!fNomor || !fPerihal || !fTujuan) {
      showToast('Nomor, Perihal, dan Tujuan wajib diisi.', 'warning');
      return;
    }

    const tanggal = isoToDDMMYYYY(fTglIso) || todayDDMMYYYY();
    const tanggal_disampaikan = isoToDDMMYYYY(fTglDisIso);

    const record = {
      id: state.editingLocalId || `local-${Date.now()}`,
      nomor: fNomor,
      tanggal,
      tanggal_iso: fTglIso || ddmmyyyyToIso(tanggal),
      perihal: fPerihal,
      tujuan: fTujuan,
      tanggal_disampaikan,
      tanggal_disampaikan_iso: fTglDisIso || ddmmyyyyToIso(tanggal_disampaikan),
      disampaikan_ke: fDisKe || fTujuan,
      diserahkan_oleh: fDisOleh,
      keterangan: fKet,
      source: 'local_draft',
      created_at: formatNowWib(),
    };

    const nextList = [...state.localRecords];
    if (state.editingLocalId) {
      const idx = nextList.findIndex((x) => x.id === state.editingLocalId);
      if (idx !== -1) nextList[idx] = record;
      else nextList.push(record);
    } else {
      nextList.push(record);
    }

    saveLocalRecords(nextList);
    state.showForm = false;
    state.editingLocalId = null;
    updateTabBadge();
    render();
    showToast(`Surat #${record.nomor} tersimpan di draf lokal. Klik "Salin Baris" untuk menempel ke Google Sheets.`, 'success');
  }

  function deleteLocalRecord(id) {
    const target = state.localRecords.find((r) => r.id === id);
    if (!target) return;
    if (!window.confirm(`Hapus draf lokal Surat Keluar #${target.nomor} (${target.tujuan})?`)) return;
    const nextList = state.localRecords.filter((r) => r.id !== id);
    saveLocalRecords(nextList);
    updateTabBadge();
    render();
    showToast(`Draf lokal #${target.nomor} dihapus.`, 'info');
  }

  function getActiveStaffName() {
    try {
      if (window.KakapPortalAuth && typeof window.KakapPortalAuth.getCurrentUser === 'function') {
        const u = window.KakapPortalAuth.getCurrentUser();
        if (u && u.name) return u.name;
      }
    } catch (_) {}
    return DEFAULT_PENYERAH;
  }

  function canAccessSuratKeluar() {
    if (!window.KakapPortalAuth || typeof window.KakapPortalAuth.canAccessSuratKeluar !== 'function') {
      return false;
    }
    return Boolean(window.KakapPortalAuth.canAccessSuratKeluar());
  }

  function render() {
    const container = document.getElementById('tabSuratKeluar');
    if (!container) return;
    if (!canAccessSuratKeluar()) {
      container.innerHTML = '';
      const badge = document.getElementById('suratKeluarCountBadge');
      if (badge) badge.style.display = 'none';
      return;
    }

    const all = getMergedRecords();
    const filtered = getFilteredRecords();

    const totalSurat = all.length;
    const totalTerkirim = all.filter(isDelivered).length;
    const totalBelum = totalSurat - totalTerkirim;
    const totalDraftLokal = all.filter((r) => r.source === 'local_draft').length;
    const tujuanCounts = {};
    all.forEach((r) => {
      const t = (r.tujuan || '').trim();
      if (t) tujuanCounts[t] = (tujuanCounts[t] || 0) + 1;
    });
    const uniqueTujuanCount = Object.keys(tujuanCounts).length;
    const lastNomor = all.length
      ? [...all].sort((a, b) => (parseInt(String(b.nomor).replace(/\D/g, ''), 10) || 0) - (parseInt(String(a.nomor).replace(/\D/g, ''), 10) || 0))[0].nomor
      : '-';

    const bulanSet = Array.from(new Set(all.map(getMonthKey).filter(Boolean))).sort().reverse();
    const perihalSet = Array.from(new Set(all.map((r) => (r.perihal || '').trim()).filter(Boolean))).sort();
    const tujuanSet = Array.from(new Set(all.map((r) => (r.tujuan || '').trim()).filter(Boolean))).sort();
    const penyerahSet = Array.from(
      new Set([DEFAULT_PENYERAH, ...all.map((r) => (r.diserahkan_oleh || '').trim()).filter(Boolean)])
    );

    const editingRec = state.editingLocalId
      ? state.localRecords.find((r) => r.id === state.editingLocalId) || null
      : null;

    const syncBadge =
      state.syncSource === 'live'
        ? `<span class="sk-pill sk-pill-live">● Live Google Sheets</span>`
        : state.syncSource === 'snapshot'
          ? `<span class="sk-pill sk-pill-snap">● Arsip Snapshot</span>`
          : `<span class="sk-pill sk-pill-snap">Memuat...</span>`;

    const formHtml = state.showForm
      ? `
      <form id="skLocalForm" class="sk-form-card">
        <div class="sk-form-head">
          <div>
            <h4>${editingRec ? `Edit Draf Surat Keluar #${esc(editingRec.nomor)}` : 'Catat Surat Keluar Baru (Draf Lokal)'}</h4>
            <p>Tersimpan langsung di browser ini dan dapat disalin (1 klik) untuk ditempel ke Google Sheets arsip resmi.</p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="btnSkCloseForm">Tutup</button>
        </div>
        <div class="sk-form-grid">
          <div class="sk-field">
            <label for="skInputNomor">Nomor Surat <span style="color:#dc2626">*</span></label>
            <input type="text" id="skInputNomor" required value="${esc(editingRec ? editingRec.nomor : getNextSuggestedNomor())}" placeholder="006" />
          </div>
          <div class="sk-field">
            <label for="skInputTanggal">Tanggal Surat <span style="color:#dc2626">*</span></label>
            <input type="date" id="skInputTanggal" required value="${esc(editingRec ? (editingRec.tanggal_iso || ddmmyyyyToIso(editingRec.tanggal)) : todayInputISO())}" />
          </div>
          <div class="sk-field">
            <label for="skInputPerihal">Perihal <span style="color:#dc2626">*</span></label>
            <input type="text" id="skInputPerihal" list="skPerihalList" required value="${esc(editingRec ? editingRec.perihal : 'Nota Dinas')}" placeholder="Nota Dinas / Usulan / Surat Pengantar" />
            <datalist id="skPerihalList">
              ${perihalSet.map((p) => `<option value="${esc(p)}"></option>`).join('')}
              <option value="Nota Dinas"></option>
              <option value="Surat Pengantar"></option>
              <option value="Usulan Perbaikan"></option>
              <option value="Laporan Insiden"></option>
            </datalist>
          </div>
          <div class="sk-field">
            <label for="skInputTujuan">Tujuan <span style="color:#dc2626">*</span></label>
            <input type="text" id="skInputTujuan" list="skTujuanList" required value="${esc(editingRec ? editingRec.tujuan : '')}" placeholder="BidYanMed / Ka IPFRS / BidKepBid" />
            <datalist id="skTujuanList">
              ${tujuanSet.map((t) => `<option value="${esc(t)}"></option>`).join('')}
            </datalist>
          </div>
          <div class="sk-field">
            <label for="skInputTglDisampaikan">Tanggal Disampaikan</label>
            <input type="date" id="skInputTglDisampaikan" value="${esc(editingRec ? (editingRec.tanggal_disampaikan_iso || ddmmyyyyToIso(editingRec.tanggal_disampaikan)) : todayInputISO())}" />
          </div>
          <div class="sk-field">
            <label for="skInputDisampaikanKe">Disampaikan Ke</label>
            <input type="text" id="skInputDisampaikanKe" list="skTujuanList" value="${esc(editingRec ? editingRec.disampaikan_ke : '')}" placeholder="Unit/pejabat penerima (kosongkan jika sama dgn Tujuan)" />
          </div>
          <div class="sk-field">
            <label for="skInputDiserahkanOleh">Diserahkan Oleh</label>
            <input type="text" id="skInputDiserahkanOleh" list="skPenyerahList" value="${esc(editingRec ? editingRec.diserahkan_oleh : getActiveStaffName())}" placeholder="${esc(DEFAULT_PENYERAH)}" />
            <datalist id="skPenyerahList">
              ${penyerahSet.map((p) => `<option value="${esc(p)}"></option>`).join('')}
            </datalist>
          </div>
          <div class="sk-field">
            <label for="skInputKeterangan">Keterangan</label>
            <input type="text" id="skInputKeterangan" value="${esc(editingRec ? editingRec.keterangan : '')}" placeholder="Ringkasan isi surat, misal: Usulan barang & alkes" />
          </div>
        </div>
        <div class="sk-form-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="btnSkCancelForm">Batal</button>
          <button type="submit" class="btn btn-primary btn-sm">💾 Simpan ke Arsip Lokal</button>
        </div>
      </form>`
      : '';

    const rowsHtml = filtered.length
      ? filtered
          .map((r) => {
            const delivered = isDelivered(r);
            const isLocal = r.source === 'local_draft';
            const statusHtml = delivered
              ? `<span class="sk-badge sk-badge-ok">Disampaikan</span>`
              : `<span class="sk-badge sk-badge-pending">Belum Disampaikan</span>`;
            const sourceTag = isLocal
              ? `<span class="sk-badge sk-badge-local" title="Tersimpan di browser ini. Salin ke Google Sheets untuk arsip pusat.">Draf Lokal</span>`
              : '';
            return `
            <tr class="${isLocal ? 'sk-row-local' : ''}">
              <td class="sk-col-no">
                <strong>${esc(r.nomor || '-')}</strong>
                ${sourceTag}
              </td>
              <td class="sk-col-date">${esc(r.tanggal || '-')}</td>
              <td>
                <span class="sk-perihal-chip">${esc(r.perihal || '-')}</span>
              </td>
              <td><strong>${esc(r.tujuan || '-')}</strong></td>
              <td class="sk-col-date">${esc(r.tanggal_disampaikan || '-')}</td>
              <td>${esc(r.disampaikan_ke || '-')}</td>
              <td>${esc(r.diserahkan_oleh || '-')}</td>
              <td class="sk-col-ket">${esc(r.keterangan || '-')}</td>
              <td style="text-align:center;">${statusHtml}</td>
              <td class="sk-col-act">
                <button type="button" class="sk-icon-btn" data-sk-copy="${esc(r.id)}" title="Salin baris (TSV) untuk ditempel ke Google Sheets">📋</button>
                ${
                  isLocal
                    ? `<button type="button" class="sk-icon-btn" data-sk-edit="${esc(r.id)}" title="Edit draf lokal">✏️</button>
                       <button type="button" class="sk-icon-btn sk-icon-danger" data-sk-del="${esc(r.id)}" title="Hapus draf lokal">🗑️</button>`
                    : ''
                }
              </td>
            </tr>`;
          })
          .join('')
      : `
        <tr>
          <td colspan="10" style="text-align:center;padding:28px 16px;color:var(--text-muted,#64748b);">
            ${state.loading ? 'Memuat arsip Surat Keluar dari Google Sheets...' : 'Tidak ada surat keluar yang sesuai dengan filter.'}
          </td>
        </tr>`;

    container.innerHTML = `
      <div class="sk-wrap">
        <div class="sk-header-card">
          <div class="sk-header-left">
            <div class="sk-title-row">
              <h2>Pengarsipan Surat Keluar Ruang Kakap</h2>
              ${syncBadge}
            </div>
            <p class="sk-subtitle">
              Buku agenda dan arsip surat keluar resmi RSUD dr. Soedarso Pontianak (Ruang Kakap) yang terhubung langsung ke Google Sheets.
              ${state.syncedAt ? `<span class="sk-sync-time">&bull; Sinkron terakhir: ${esc(state.syncedAt)}</span>` : ''}
            </p>
          </div>
          <div class="sk-header-actions">
            <button type="button" class="btn btn-primary btn-sm" id="btnSkToggleForm">
              ${state.showForm ? '✕ Tutup Form' : '＋ Catat Surat Keluar'}
            </button>
            <button type="button" class="btn btn-secondary btn-sm" id="btnSkRefresh" ${state.loading ? 'disabled' : ''}>
              ${state.loading ? '⏳ Menyinkron...' : '🔄 Sinkron Sheets'}
            </button>
            <a href="${esc(SHEET_EDIT_URL)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">
              📊 Buka Google Sheets &#8599;
            </a>
          </div>
        </div>

        ${
          state.error
            ? `<div class="sk-alert-err">⚠️ ${esc(state.error)}</div>`
            : ''
        }

        <div class="sk-kpi-grid">
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Surat Keluar</div>
            <div class="sk-kpi-val">${totalSurat}</div>
            <div class="sk-kpi-sub">${state.sheetRecords.length} di Sheets${totalDraftLokal ? ` &bull; ${totalDraftLokal} draf lokal` : ''}</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Sudah Disampaikan</div>
            <div class="sk-kpi-val" style="color:#059669;">${totalTerkirim}</div>
            <div class="sk-kpi-sub">${totalSurat ? Math.round((totalTerkirim / totalSurat) * 100) : 0}% terkonfirmasi diterima</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Belum Disampaikan</div>
            <div class="sk-kpi-val" style="color:${totalBelum > 0 ? '#d97706' : '#059669'};">${totalBelum}</div>
            <div class="sk-kpi-sub">${totalBelum > 0 ? 'Perlu tindak lanjut pengantaran' : 'Semua surat sudah diserahkan'}</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Nomor Surat Terakhir</div>
            <div class="sk-kpi-val" style="color:#0284c7;">#${esc(lastNomor)}</div>
            <div class="sk-kpi-sub">${uniqueTujuanCount} unit/bidang tujuan &bull; Berikutnya: #${esc(getNextSuggestedNomor())}</div>
          </div>
        </div>

        ${formHtml}

        <div class="sk-toolbar">
          <div class="sk-toolbar-filters">
            <input type="text" id="skSearchInput" class="sk-input" placeholder="Cari nomor, perihal, tujuan, penyerah, keterangan..." value="${esc(state.search)}" />
            <select id="skFilterBulan" class="sk-select" aria-label="Filter Bulan">
              <option value="ALL">Semua Bulan</option>
              ${bulanSet.map((b) => `<option value="${esc(b)}" ${state.filterBulan === b ? 'selected' : ''}>${esc(formatMonthLabel(b))}</option>`).join('')}
            </select>
            <select id="skFilterPerihal" class="sk-select" aria-label="Filter Perihal">
              <option value="ALL">Semua Perihal</option>
              ${perihalSet.map((p) => `<option value="${esc(p)}" ${state.filterPerihal === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
            </select>
            <select id="skFilterTujuan" class="sk-select" aria-label="Filter Tujuan">
              <option value="ALL">Semua Tujuan</option>
              ${tujuanSet.map((t) => `<option value="${esc(t)}" ${state.filterTujuan === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}
            </select>
            <select id="skFilterStatus" class="sk-select" aria-label="Filter Status">
              <option value="ALL" ${state.filterStatus === 'ALL' ? 'selected' : ''}>Semua Status</option>
              <option value="TERKIRIM" ${state.filterStatus === 'TERKIRIM' ? 'selected' : ''}>Sudah Disampaikan</option>
              <option value="BELUM" ${state.filterStatus === 'BELUM' ? 'selected' : ''}>Belum Disampaikan</option>
            </select>
          </div>
          <div class="sk-toolbar-actions">
            <button type="button" class="btn btn-secondary btn-sm" id="btnSkSort" title="Ubah urutan nomor surat">
              ${state.sortDesc ? '↓ Terbaru' : '↑ Terlama'}
            </button>
            <button type="button" class="btn btn-secondary btn-sm" id="btnSkExportCsv">⬇️ Ekspor CSV</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btnSkPrint">🖨️ Cetak A4</button>
          </div>
        </div>

        <div class="sk-table-card">
          <div class="sk-table-scroll">
            <table class="sk-table">
              <thead>
                <tr>
                  <th style="width:78px;">Nomor</th>
                  <th style="width:102px;">Tanggal</th>
                  <th style="width:130px;">Perihal</th>
                  <th style="width:130px;">Tujuan</th>
                  <th style="width:118px;">Tgl Disampaikan</th>
                  <th style="width:130px;">Disampaikan Ke</th>
                  <th style="width:190px;">Diserahkan Oleh</th>
                  <th>Keterangan</th>
                  <th style="width:120px;text-align:center;">Status</th>
                  <th style="width:88px;text-align:center;">Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>
          </div>
          <div class="sk-table-footer">
            <span>Menampilkan <strong>${filtered.length}</strong> dari <strong>${totalSurat}</strong> arsip surat keluar.</span>
            <span>Sumber resmi: <a href="${esc(SHEET_EDIT_URL)}" target="_blank" rel="noopener noreferrer">Google Sheets — Surat Keluar</a></span>
          </div>
        </div>
      </div>
    `;

    bindEvents(container, filtered);
  }

  function bindEvents(container, filtered) {
    const byId = (id) => document.getElementById(id);

    const btnToggle = byId('btnSkToggleForm');
    if (btnToggle) {
      btnToggle.addEventListener('click', () => {
        state.showForm = !state.showForm;
        if (!state.showForm) state.editingLocalId = null;
        render();
      });
    }

    const btnClose = byId('btnSkCloseForm');
    if (btnClose) {
      btnClose.addEventListener('click', () => {
        state.showForm = false;
        state.editingLocalId = null;
        render();
      });
    }

    const btnCancel = byId('btnSkCancelForm');
    if (btnCancel) {
      btnCancel.addEventListener('click', () => {
        state.showForm = false;
        state.editingLocalId = null;
        render();
      });
    }

    const form = byId('skLocalForm');
    if (form) form.addEventListener('submit', handleSaveLocalForm);

    const btnRefresh = byId('btnSkRefresh');
    if (btnRefresh) btnRefresh.addEventListener('click', () => syncFromGoogleSheets(true));

    const btnSort = byId('btnSkSort');
    if (btnSort) {
      btnSort.addEventListener('click', () => {
        state.sortDesc = !state.sortDesc;
        render();
      });
    }

    const btnExport = byId('btnSkExportCsv');
    if (btnExport) btnExport.addEventListener('click', exportCsv);

    const btnPrint = byId('btnSkPrint');
    if (btnPrint) btnPrint.addEventListener('click', printRegisterA4);

    const searchInput = byId('skSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        state.search = e.target.value;
        render();
        const el = byId('skSearchInput');
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    }

    const fBulan = byId('skFilterBulan');
    if (fBulan) fBulan.addEventListener('change', (e) => { state.filterBulan = e.target.value; render(); });

    const fPerihal = byId('skFilterPerihal');
    if (fPerihal) fPerihal.addEventListener('change', (e) => { state.filterPerihal = e.target.value; render(); });

    const fTujuan = byId('skFilterTujuan');
    if (fTujuan) fTujuan.addEventListener('change', (e) => { state.filterTujuan = e.target.value; render(); });

    const fStatus = byId('skFilterStatus');
    if (fStatus) fStatus.addEventListener('change', (e) => { state.filterStatus = e.target.value; render(); });

    const byRecId = new Map(filtered.map((r) => [r.id, r]));

    container.querySelectorAll('[data-sk-copy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rec = byRecId.get(btn.getAttribute('data-sk-copy'));
        if (rec) copyRowTsv(rec);
      });
    });

    container.querySelectorAll('[data-sk-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editingLocalId = btn.getAttribute('data-sk-edit');
        state.showForm = true;
        render();
      });
    });

    container.querySelectorAll('[data-sk-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        deleteLocalRecord(btn.getAttribute('data-sk-del'));
      });
    });
  }

  function init() {
    if (!canAccessSuratKeluar()) {
      const badge = document.getElementById('suratKeluarCountBadge');
      if (badge) badge.style.display = 'none';
      const container = document.getElementById('tabSuratKeluar');
      if (container) container.innerHTML = '';
      return;
    }
    state.localRecords = loadLocalRecords();
    if (!state.initialized) {
      syncFromGoogleSheets(false);
    } else {
      render();
    }
  }

  // Muat jumlah awal di badge tab setelah DOM siap (khusus Kepala Ruang & Ketua Tim)
  document.addEventListener('DOMContentLoaded', () => {
    state.localRecords = loadLocalRecords();
    const tabBtn = document.getElementById('btnTabSuratKeluar');
    if (tabBtn) {
      tabBtn.addEventListener('click', () => init());
    }
    if (canAccessSuratKeluar()) {
      syncFromGoogleSheets(false);
    }
  });

  window.SuratKeluarModule = {
    init,
    refresh: () => syncFromGoogleSheets(true),
    render,
  };
})(window, document);

