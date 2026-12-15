/**
 * Modul Tingkat Ketergantungan Pasien & Hitung Kebutuhan Tenaga (Rumus Douglas)
 * Ruang Rawat Inap Kakap — RSUD dr. Soedarso Pontianak
 *
 * Terhubung langsung ke tab "Tingkat Ketergantungan" pada Google Sheets Laporan_Kakap:
 * https://docs.google.com/spreadsheets/d/1-5y9GuHIFbHE0OwS5_tfvdC9j9DMLO55i7uQyKpAKhY/edit
 *
 * Prinsip kejujuran data:
 * - Pasien yang belum diverifikasi perawat hanya diberi label "Estimasi Awal" (tidak dicampur sebagai data resmi).
 * - Perawat / KaTim memverifikasi 1 klik (Minimal Care / Partial Care / Total Care) per pasien per shift.
 * - Kebutuhan tenaga Pagi, Sore, dan Malam dihitung otomatis dengan Rumus Douglas (1984).
 * - Zero PII: data yang disalin/disinkron ke Google Sheets tidak memuat nama pasien atau No. RM.
 */
(function (window, document) {
  'use strict';

  const SPREADSHEET_ID = '1-5y9GuHIFbHE0OwS5_tfvdC9j9DMLO55i7uQyKpAKhY';
  const SHEET_NAME = 'Tingkat Ketergantungan';
  const SHEET_GVIZ_URL = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/gviz/tq?sheet=${encodeURIComponent(SHEET_NAME)}&tqx=out:json`;
  const SHEET_EDIT_BASE = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/edit`;
  const LOCAL_KEY = 'kakap_ketergantungan_v1';

  // Koefisien Rumus Douglas (1984) per pasien per shift
  const DOUGLAS = {
    'Minimal Care': { pagi: 0.17, sore: 0.14, malam: 0.07 },
    'Partial Care': { pagi: 0.27, sore: 0.15, malam: 0.10 },
    'Total Care':   { pagi: 0.36, sore: 0.30, malam: 0.20 },
  };

  const state = {
    initialized: false,
    loading: false,
    syncSource: '', // 'live' | 'snapshot'
    syncedAt: '',
    sheetGid: '471022259',
    sheetRecords: [],
    localMap: {}, // key: `${date}|${shift}|${bed}` -> { kategori, keterangan, verifikator, waktu_verifikasi }
    selectedDate: '',
    selectedShift: 'Pagi',
    filterTim: 'ALL',
    filterStatus: 'ALL', // 'ALL' | 'VERIFIED' | 'ESTIMATE'
    includeEstimateInDouglas: true,
    showGuide: false,
    actualStaff: { pagi: 6, sore: 4, malam: 3 },
  };

  function esc(v) {
    return String(v ?? '')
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
    const c = document.getElementById('toastContainer');
    if (!c) return;
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = msg;
    c.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  function formatNowWib() {
    try {
      return new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date()) + ' WIB';
    } catch (_) {
      return new Date().toLocaleString('id-ID');
    }
  }

  function getActiveStaffName() {
    try {
      if (window.KakapPortalAuth && typeof window.KakapPortalAuth.getCurrentUser === 'function') {
        const u = window.KakapPortalAuth.getCurrentUser();
        if (u && u.name) return u.name;
      }
    } catch (_) {}
    return 'Perawat Ruang Kakap';
  }

  function loadLocal() {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      state.localMap = raw ? JSON.parse(raw) : {};
    } catch (_) {
      state.localMap = {};
    }
  }

  function saveLocal() {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(state.localMap));
    } catch (_) {
      showToast('Gagal menyimpan ke penyimpanan lokal.', 'error');
    }
  }

  function normalizeKat(val) {
    const u = String(val || '').trim().toLowerCase();
    if (u.includes('total')) return 'Total Care';
    if (u.includes('partial') || u.includes('parsial')) return 'Partial Care';
    if (u.includes('minimal')) return 'Minimal Care';
    return '';
  }

  function getDashboardData() {
    if (window.state && window.state.data) return window.state.data;
    return null;
  }

  function getAvailableDates() {
    const d = getDashboardData();
    if (!d || !Array.isArray(d.allDates)) return [];
    return [...d.allDates].sort().reverse();
  }

  function getPatientsForDate(isoDate) {
    const d = getDashboardData();
    if (!d) return [];
    const dayObj = (d.recentDays && d.recentDays[isoDate]) || (d.today && d.today.date === isoDate ? d.today : null);
    if (!dayObj || !Array.isArray(dayObj.patients)) return [];
    return dayObj.patients.filter((p) => !p.isEmpty);
  }

  /**
   * Skrining/Estimasi awal berbasis data klinis yang ada (EWS, diagnosa, tag).
   * Selalu ditandai "Estimasi" sampai diverifikasi perawat.
   */
  function estimateCategory(pt) {
    const ewsScore = Number(pt?.ews?.score || 0);
    const dx = String(pt?.diagnosis || '').toUpperCase();
    const tags = (pt?.tags || []).map((t) => String(t.label || '').toLowerCase());

    const totalHints = [
      'PENURUNAN KESADARAN', 'KOMA', 'SYOK', 'SEPSIS', 'GAGAL NAFAS', 'GAGAL NAPAS',
      'ALO', 'EDEMA PARU', 'KAD', 'HHS', 'ENSEFALOPATI', 'CARDIAC ARREST', 'STROKE', 'PERDARAHAN MASIF'
    ];
    if (ewsScore >= 5 || tags.some((t) => t.includes('isolasi')) || totalHints.some((k) => dx.includes(k))) {
      return {
        kategori: 'Total Care',
        reason: ewsScore >= 5 ? `EWS ${ewsScore} (>=5)` : (tags.some((t) => t.includes('isolasi')) ? 'Bed Isolasi' : 'Diagnosa risiko tinggi/kritis'),
      };
    }

    const partialHints = [
      'CKD', 'HD', 'HEMODIALIS', 'ANEMIA', 'TRANSFUSI', 'MELENA', 'HEMATEMESIS',
      'DM', 'ULKUS', 'ABSES', 'CA ', 'KANKER', 'CHEMO', 'KEMO', 'EFUSI', 'CHF', 'AKI', 'HIPOKALEMIA', 'HIPONATREMIA'
    ];
    if (
      ewsScore >= 2 ||
      tags.some((t) => t.includes('hemodialisa') || t.includes('transfusi') || t.includes('onkologi') || t.includes('dpjp bedah')) ||
      partialHints.some((k) => dx.includes(k))
    ) {
      return {
        kategori: 'Partial Care',
        reason: ewsScore >= 2 ? `EWS ${ewsScore}` : 'Pemantauan klinis/terapi khusus (HD/TF/Onko/Kronik)',
      };
    }

    return {
      kategori: 'Minimal Care',
      reason: 'Kondisi relatif stabil / rencana pulang',
    };
  }

  function parseGviz(rawText) {
    const s = rawText.indexOf('{');
    const e = rawText.lastIndexOf('}');
    if (s === -1 || e === -1) throw new Error('Format gviz tidak valid');
    const json = JSON.parse(rawText.slice(s, e + 1));
    if (json.status && json.status !== 'ok') throw new Error('Status gviz error');
    const rows = json.table?.rows || [];
    const cellVal = (c) => {
      if (!c) return '';
      if (c.f !== undefined && c.f !== null && String(c.f).trim() !== '') return String(c.f).trim();
      return c.v !== undefined && c.v !== null ? String(c.v).trim() : '';
    };
    const out = [];
    rows.forEach((r, idx) => {
      const c = r.c || [];
      const tanggal = cellVal(c[0]);
      const shift = cellVal(c[1]) || 'Pagi';
      const bed = cellVal(c[2]);
      const tim = cellVal(c[3]);
      const kategori = normalizeKat(cellVal(c[4]));
      if (!tanggal && !bed && !kategori) return;
      out.push({
        row_number: idx + 2,
        tanggal,
        shift,
        bed,
        tim,
        kategori,
        ews: cellVal(c[5]),
        diagnosa_ringkas: cellVal(c[6]),
        keterangan: cellVal(c[7]),
        verifikator: cellVal(c[8]),
        waktu_verifikasi: cellVal(c[9]),
        source: 'google_sheets',
      });
    });
    return out;
  }

  async function syncFromSheets(notify = false) {
    if (state.loading) return;
    state.loading = true;
    render();
    try {
      const res = await fetch(`${SHEET_GVIZ_URL}&_=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const txt = await res.text();
      state.sheetRecords = parseGviz(txt);
      state.syncSource = 'live';
      state.syncedAt = formatNowWib();
      if (notify) showToast(`Tersinkron ${state.sheetRecords.length} entri dari tab Tingkat Ketergantungan.`, 'success');
    } catch (_) {
      try {
        const resSnap = await fetch(`ketergantungan_data.json?t=${Date.now()}`, { cache: 'no-store' });
        if (resSnap.ok) {
          const snap = await resSnap.json();
          state.sheetRecords = Array.isArray(snap.records) ? snap.records : [];
          state.syncSource = 'snapshot';
          state.syncedAt = snap.synced_at || 'Snapshot lokal';
          if (snap.sheet_gid) state.sheetGid = String(snap.sheet_gid);
        }
      } catch (_) {}
      if (notify) showToast('Menampilkan snapshot lokal (Google Sheets sedang tidak terjangkau).', 'warning');
    } finally {
      state.loading = false;
      state.initialized = true;
      render();
    }
  }

  function getRecordKey(date, shift, bed) {
    return `${date}|${shift}|${bed}`;
  }

  function buildEvaluatedRows() {
    const pts = getPatientsForDate(state.selectedDate);
    const sheetIdx = new Map();
    state.sheetRecords.forEach((r) => {
      if (r.tanggal === state.selectedDate && r.shift === state.selectedShift && r.bed) {
        sheetIdx.set(String(r.bed).trim(), r);
      }
    });

    return pts.map((pt) => {
      const bed = String(pt.bed || '').trim();
      const key = getRecordKey(state.selectedDate, state.selectedShift, bed);
      const localRec = state.localMap[key];
      const sheetRec = sheetIdx.get(bed);
      const est = estimateCategory(pt);

      let status = 'estimate'; // 'sheet' | 'local' | 'estimate'
      let kategori = est.kategori;
      let verifikator = '';
      let waktu = '';
      let keterangan = est.reason;

      if (localRec && localRec.kategori) {
        status = 'local';
        kategori = localRec.kategori;
        verifikator = localRec.verifikator || getActiveStaffName();
        waktu = localRec.waktu_verifikasi || '';
        keterangan = localRec.keterangan || est.reason;
      } else if (sheetRec && sheetRec.kategori) {
        status = 'sheet';
        kategori = sheetRec.kategori;
        verifikator = sheetRec.verifikator || 'Google Sheets';
        waktu = sheetRec.waktu_verifikasi || '';
        keterangan = sheetRec.keterangan || est.reason;
      }

      return {
        bed,
        room: pt.room || '',
        tim: pt.team || 'Tim I',
        dx: String(pt.diagnosis || '-').slice(0, 90),
        ews: Number(pt?.ews?.score || 0),
        tags: (pt.tags || []).map((t) => t.label),
        estKategori: est.kategori,
        estReason: est.reason,
        kategori,
        status,
        verifikator,
        waktu,
        keterangan,
      };
    });
  }

  function calcDouglas(rows) {
    const targetRows = state.includeEstimateInDouglas
      ? rows
      : rows.filter((r) => r.status === 'sheet' || r.status === 'local');

    const counts = { 'Minimal Care': 0, 'Partial Care': 0, 'Total Care': 0 };
    targetRows.forEach((r) => {
      if (counts[r.kategori] !== undefined) counts[r.kategori] += 1;
    });

    const pagi =
      counts['Minimal Care'] * DOUGLAS['Minimal Care'].pagi +
      counts['Partial Care'] * DOUGLAS['Partial Care'].pagi +
      counts['Total Care'] * DOUGLAS['Total Care'].pagi;
    const sore =
      counts['Minimal Care'] * DOUGLAS['Minimal Care'].sore +
      counts['Partial Care'] * DOUGLAS['Partial Care'].sore +
      counts['Total Care'] * DOUGLAS['Total Care'].sore;
    const malam =
      counts['Minimal Care'] * DOUGLAS['Minimal Care'].malam +
      counts['Partial Care'] * DOUGLAS['Partial Care'].malam +
      counts['Total Care'] * DOUGLAS['Total Care'].malam;

    return {
      totalEvaluated: targetRows.length,
      counts,
      pagi,
      sore,
      malam,
      total24: pagi + sore + malam,
    };
  }

  function setPatientCategory(bed, kategori) {
    const key = getRecordKey(state.selectedDate, state.selectedShift, bed);
    const existing = state.localMap[key] || {};
    state.localMap[key] = {
      ...existing,
      kategori,
      verifikator: getActiveStaffName(),
      waktu_verifikasi: formatNowWib(),
    };
    saveLocal();
    render();
  }

  function verifyAllEstimates() {
    const rows = buildEvaluatedRows();
    const unverified = rows.filter((r) => r.status === 'estimate');
    if (!unverified.length) {
      showToast('Seluruh pasien pada tanggal & shift ini sudah terverifikasi.', 'info');
      return;
    }
    if (!window.confirm(`Setujui dan verifikasi ${unverified.length} pasien menggunakan kategori estimasi awal? (Anda tetap bisa mengubah per pasien setelahnya.)`)) {
      return;
    }
    const staff = getActiveStaffName();
    const now = formatNowWib();
    unverified.forEach((r) => {
      const key = getRecordKey(state.selectedDate, state.selectedShift, r.bed);
      state.localMap[key] = {
        kategori: r.estKategori,
        keterangan: r.estReason,
        verifikator: staff,
        waktu_verifikasi: now,
      };
    });
    saveLocal();
    render();
    showToast(`${unverified.length} pasien berhasil diverifikasi. Klik "Salin TSV ke Sheets" untuk menyimpan ke Google Sheets.`, 'success');
  }

  function copyVerifiedTsv() {
    const rows = buildEvaluatedRows().filter((r) => r.status === 'local' || r.status === 'sheet');
    if (!rows.length) {
      showToast('Belum ada pasien yang diverifikasi pada tanggal & shift ini. Klik kategori pasien terlebih dahulu.', 'warning');
      return;
    }
    const lines = rows.map((r) =>
      [
        state.selectedDate,
        state.selectedShift,
        r.bed,
        r.tim,
        r.kategori,
        String(r.ews),
        r.dx.replace(/[\t\r\n]+/g, ' '),
        (r.keterangan || '').replace(/[\t\r\n]+/g, ' '),
        r.verifikator || getActiveStaffName(),
        r.waktu || formatNowWib(),
      ].join('\t')
    );
    const text = lines.join('\n');
    const done = () => showToast(`${rows.length} baris terverifikasi disalin (TSV). Tempel di tab "Tingkat Ketergantungan" Google Sheets.`, 'success');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, cb) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      cb();
    } catch (_) {
      showToast('Gagal menyalin otomatis.', 'error');
    }
    ta.remove();
  }

  function exportCsv() {
    const rows = buildEvaluatedRows();
    const header = ['TANGGAL', 'SHIFT', 'BED', 'TIM', 'KATEGORI', 'STATUS', 'EWS', 'DIAGNOSA_RINGKAS', 'KETERANGAN', 'VERIFIKATOR', 'WAKTU_VERIFIKASI'];
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [header.join(',')];
    rows.forEach((r) => {
      lines.push([
        state.selectedDate,
        state.selectedShift,
        r.bed,
        r.tim,
        r.kategori,
        r.status === 'estimate' ? 'Estimasi (Belum Diverifikasi)' : 'Terverifikasi',
        r.ews,
        r.dx,
        r.keterangan,
        r.verifikator,
        r.waktu,
      ].map(q).join(','));
    });
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tingkat_ketergantungan_kakap_${state.selectedDate}_${state.selectedShift}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Berhasil mengekspor ${rows.length} baris ke CSV.`, 'success');
  }

  function printDouglasA4() {
    const rows = buildEvaluatedRows();
    const d = calcDouglas(rows);
    const verifiedCnt = rows.filter((r) => r.status !== 'estimate').length;
    const win = window.open('', '_blank', 'width=1024,height=760');
    if (!win) {
      showToast('Pop-up cetak diblokir browser.', 'warning');
      return;
    }
    const trRows = rows.map((r) => `
      <tr>
        <td style="text-align:center;font-weight:700;">${esc(r.bed)}</td>
        <td style="text-align:center;">${esc(r.tim)}</td>
        <td>${esc(r.dx)}</td>
        <td style="text-align:center;">${r.ews}</td>
        <td style="text-align:center;font-weight:700;">${esc(r.kategori)}</td>
        <td style="text-align:center;">${r.status === 'estimate' ? 'Estimasi' : 'Terverifikasi'}</td>
        <td>${esc(r.verifikator || '-')}</td>
      </tr>`).join('');

    win.document.write(`<!DOCTYPE html>
<html lang="id"><head><meta charset="UTF-8"><title>Rekap Tingkat Ketergantungan Pasien — Ruang Kakap</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 10.5px; margin: 0; }
  .kop { border-bottom: 2px solid #0f172a; padding-bottom: 6px; margin-bottom: 10px; display: flex; justify-content: space-between; }
  h2 { margin: 0; font-size: 14px; text-transform: uppercase; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #334155; padding: 5px 6px; vertical-align: top; }
  th { background: #e2e8f0; font-size: 10px; text-transform: uppercase; }
  .box { border: 1px solid #334155; padding: 8px 10px; margin: 8px 0; background: #f8fafc; }
</style></head><body>
  <div class="kop">
    <div>
      <h2>Rekap Tingkat Ketergantungan Pasien &amp; Rumus Douglas</h2>
      <div>Ruang Rawat Inap Kakap &bull; RSUD dr. Soedarso Pontianak</div>
    </div>
    <div style="text-align:right;">
      Tanggal: <strong>${esc(state.selectedDate)}</strong> &bull; Shift: <strong>${esc(state.selectedShift)}</strong><br>
      Terverifikasi: <strong>${verifiedCnt}/${rows.length}</strong> pasien
    </div>
  </div>
  <div class="box">
    <strong>Ringkasan Klasifikasi (${state.includeEstimateInDouglas ? 'Termasuk Estimasi' : 'Hanya Terverifikasi'}):</strong>
    Minimal Care: <strong>${d.counts['Minimal Care']}</strong> &bull;
    Partial Care: <strong>${d.counts['Partial Care']}</strong> &bull;
    Total Care: <strong>${d.counts['Total Care']}</strong><br>
    <strong>Kebutuhan Perawat (Rumus Douglas):</strong>
    Pagi: <strong>${d.pagi.toFixed(2)} (${Math.ceil(d.pagi)} org)</strong> |
    Sore: <strong>${d.sore.toFixed(2)} (${Math.ceil(d.sore)} org)</strong> |
    Malam: <strong>${d.malam.toFixed(2)} (${Math.ceil(d.malam)} org)</strong> |
    Total 24 Jam: <strong>${d.total24.toFixed(2)} (${Math.ceil(d.total24)} org)</strong>
  </div>
  <table>
    <thead><tr><th style="width:48px;">Bed</th><th style="width:52px;">Tim</th><th>Diagnosa Ringkas (Tanpa Identitas)</th><th style="width:38px;">EWS</th><th style="width:92px;">Kategori</th><th style="width:82px;">Status</th><th style="width:125px;">Verifikator</th></tr></thead>
    <tbody>${trRows}</tbody>
  </table>
  <script>window.onload=function(){window.print();};</script>
</body></html>`);
    win.document.close();
  }

  function render() {
    const container = document.getElementById('tabKetergantungan');
    if (!container) return;

    const dates = getAvailableDates();
    if (!state.selectedDate && dates.length) {
      state.selectedDate = (window.state && window.state.currentDate) || dates[0];
    }

    const allRows = buildEvaluatedRows();
    const verifiedCount = allRows.filter((r) => r.status !== 'estimate').length;
    const sheetCount = allRows.filter((r) => r.status === 'sheet').length;
    const localCount = allRows.filter((r) => r.status === 'local').length;
    const douglas = calcDouglas(allRows);

    const tim1 = allRows.filter((r) => r.tim === 'Tim I');
    const tim2 = allRows.filter((r) => r.tim === 'Tim II');
    const countKat = (arr, k) => arr.filter((r) => r.kategori === k).length;

    const filtered = allRows.filter((r) => {
      if (state.filterTim !== 'ALL' && r.tim !== state.filterTim) return false;
      if (state.filterStatus === 'VERIFIED' && r.status === 'estimate') return false;
      if (state.filterStatus === 'ESTIMATE' && r.status !== 'estimate') return false;
      return true;
    });

    const sheetLink = state.sheetGid ? `${SHEET_EDIT_BASE}#gid=${state.sheetGid}` : SHEET_EDIT_BASE;
    const syncBadge =
      state.syncSource === 'live'
        ? `<span class="sk-pill sk-pill-live">● Live Tab Google Sheets</span>`
        : `<span class="sk-pill sk-pill-snap">● Snapshot / Lokal</span>`;

    const diffStr = (need, act) => {
      const gap = act - Math.ceil(need);
      if (gap < 0) return `<span style="color:#dc2626;font-weight:800;">Kurang ${Math.abs(gap)} org</span>`;
      if (gap === 0) return `<span style="color:#059669;font-weight:700;">Pas</span>`;
      return `<span style="color:#0284c7;font-weight:700;">+${gap} org</span>`;
    };

    const guideHtml = state.showGuide
      ? `<div class="kt-guide-box">
          <strong>Panduan Singkat Kriteria Tingkat Ketergantungan (Douglas, 1984):</strong>
          <ul>
            <li><strong>Minimal Care (Pagi 0,17 | Sore 0,14 | Malam 0,07):</strong> Pasien mandiri dalam kebersihan diri, makan/minum, dan ambulasi; observasi TTV tiap shift; persiapan pulang/edukasi rutin.</li>
            <li><strong>Partial Care (Pagi 0,27 | Sore 0,15 | Malam 0,10):</strong> Memerlukan bantuan sebagian untuk makan/eliminasi/mobilisasi; observasi TTV tiap 4 jam; terpasang infus, transfusi darah, program HD, atau kemoterapi.</li>
            <li><strong>Total Care (Pagi 0,36 | Sore 0,30 | Malam 0,20):</strong> Ketergantungan penuh (tirah baring total, perubahan posisi tiap 2 jam); observasi ketat/EWS tinggi (&ge;5), oksigenasi intensif, penurunan kesadaran, atau perawatan isolasi penuh.</li>
          </ul>
        </div>`
      : '';

    const rowsHtml = filtered.length
      ? filtered.map((r) => {
          const btnCls = (k) => `kt-kat-btn ${r.kategori === k ? 'active kt-' + k.split(' ')[0].toLowerCase() : ''}`;
          const statusBadge =
            r.status === 'sheet'
              ? `<span class="sk-badge sk-badge-ok">Sheets</span>`
              : r.status === 'local'
                ? `<span class="sk-badge sk-badge-local" style="display:inline-block;margin:0;">Terverifikasi (Lokal)</span>`
                : `<span class="sk-badge sk-badge-pending">Estimasi</span>`;
          return `
            <tr>
              <td class="sk-col-no"><strong>${esc(r.bed)}</strong><div style="font-size:0.72rem;color:var(--text-muted);">${esc(r.tim)}</div></td>
              <td>
                <div style="font-weight:600;line-height:1.35;">${esc(r.dx)}</div>
                <div style="font-size:0.74rem;color:var(--text-muted);margin-top:2px;">
                  EWS: <strong>${r.ews}</strong> &bull; ${esc(r.estReason)}
                </div>
              </td>
              <td>
                <div class="kt-btn-group">
                  <button type="button" class="${btnCls('Minimal Care')}" data-kt-bed="${esc(r.bed)}" data-kt-val="Minimal Care">Minimal</button>
                  <button type="button" class="${btnCls('Partial Care')}" data-kt-bed="${esc(r.bed)}" data-kt-val="Partial Care">Partial</button>
                  <button type="button" class="${btnCls('Total Care')}" data-kt-bed="${esc(r.bed)}" data-kt-val="Total Care">Total</button>
                </div>
              </td>
              <td style="text-align:center;">${statusBadge}</td>
              <td style="font-size:0.78rem;color:var(--text-secondary);">
                ${r.verifikator ? `<strong>${esc(r.verifikator)}</strong><br><span style="font-size:0.72rem;color:var(--text-muted);">${esc(r.waktu)}</span>` : '<span style="color:var(--text-muted);">Belum diverifikasi</span>'}
              </td>
            </tr>`;
        }).join('')
      : `<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--text-muted);">Tidak ada pasien aktif pada tanggal/filter yang dipilih.</td></tr>`;

    container.innerHTML = `
      <div class="sk-wrap">
        <div class="sk-header-card">
          <div class="sk-header-left">
            <div class="sk-title-row">
              <h2>Tingkat Ketergantungan Pasien &amp; Rumus Douglas</h2>
              ${syncBadge}
            </div>
            <p class="sk-subtitle">
              Klasifikasi Minimal, Partial, dan Total Care per shift (tanpa identitas pasien) terhubung ke tab <strong>Tingkat Ketergantungan</strong> pada Google Sheets Laporan Kakap.
              ${state.syncedAt ? `<span class="sk-sync-time">&bull; Sinkron: ${esc(state.syncedAt)}</span>` : ''}
            </p>
          </div>
          <div class="sk-header-actions">
            <button type="button" class="btn btn-secondary btn-sm" id="btnKtGuide">${state.showGuide ? 'Tutup Panduan' : '📖 Kriteria Douglas'}</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btnKtRefresh" ${state.loading ? 'disabled' : ''}>${state.loading ? '⏳ Sinkron...' : '🔄 Sinkron Sheets'}</button>
            <a href="${esc(sheetLink)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">📊 Buka Tab Sheets &#8599;</a>
          </div>
        </div>

        ${guideHtml}

        <div class="sk-kpi-grid">
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Minimal Care</div>
            <div class="sk-kpi-val" style="color:#059669;">${douglas.counts['Minimal Care']}</div>
            <div class="sk-kpi-sub">Tim I: ${countKat(tim1, 'Minimal Care')} &bull; Tim II: ${countKat(tim2, 'Minimal Care')}</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Partial Care</div>
            <div class="sk-kpi-val" style="color:#d97706;">${douglas.counts['Partial Care']}</div>
            <div class="sk-kpi-sub">Tim I: ${countKat(tim1, 'Partial Care')} &bull; Tim II: ${countKat(tim2, 'Partial Care')}</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Total Care</div>
            <div class="sk-kpi-val" style="color:#dc2626;">${douglas.counts['Total Care']}</div>
            <div class="sk-kpi-sub">Tim I: ${countKat(tim1, 'Total Care')} &bull; Tim II: ${countKat(tim2, 'Total Care')}</div>
          </div>
          <div class="sk-kpi-card">
            <div class="sk-kpi-label">Status Verifikasi Shift</div>
            <div class="sk-kpi-val" style="color:#0284c7;">${verifiedCount}/${allRows.length}</div>
            <div class="sk-kpi-sub">${sheetCount} di Sheets &bull; ${localCount} lokal &bull; ${allRows.length - verifiedCount} estimasi</div>
          </div>
        </div>

        <div class="kt-douglas-card">
          <div class="kt-douglas-head">
            <div>
              <h3 style="margin:0;font-size:1rem;font-weight:800;">Hitung Kebutuhan Perawat per Shift (Rumus Douglas)</h3>
              <p style="margin:3px 0 0;font-size:0.8rem;color:var(--text-muted);">
                Basis hitung: <strong>${douglas.totalEvaluated} pasien</strong>
                (${state.includeEstimateInDouglas ? 'termasuk estimasi awal — verifikasi perawat tetap diperlukan untuk laporan resmi' : 'hanya pasien yang sudah diverifikasi perawat'}).
              </p>
            </div>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:0.8rem;font-weight:600;cursor:pointer;">
              <input type="checkbox" id="chkKtIncludeEst" ${state.includeEstimateInDouglas ? 'checked' : ''} />
              Sertakan estimasi awal
            </label>
          </div>
          <div class="sk-table-scroll">
            <table class="sk-table" style="min-width:640px;">
              <thead>
                <tr>
                  <th>Shift Dinas</th>
                  <th style="text-align:center;">Minimal (&times; Koef)</th>
                  <th style="text-align:center;">Partial (&times; Koef)</th>
                  <th style="text-align:center;">Total (&times; Koef)</th>
                  <th style="text-align:center;">Kebutuhan Douglas</th>
                  <th style="text-align:center;">Tenaga Jaga Aktual</th>
                  <th style="text-align:center;">Selisih</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><strong>Pagi (07.00-15.30)</strong></td>
                  <td style="text-align:center;">${(douglas.counts['Minimal Care'] * 0.17).toFixed(2)}</td>
                  <td style="text-align:center;">${(douglas.counts['Partial Care'] * 0.27).toFixed(2)}</td>
                  <td style="text-align:center;">${(douglas.counts['Total Care'] * 0.36).toFixed(2)}</td>
                  <td style="text-align:center;"><strong>${douglas.pagi.toFixed(2)}</strong> (&approx; ${Math.ceil(douglas.pagi)} org)</td>
                  <td style="text-align:center;"><input type="number" min="1" max="22" id="ktActPagi" class="kt-num-in" value="${state.actualStaff.pagi}" /></td>
                  <td style="text-align:center;">${diffStr(douglas.pagi, state.actualStaff.pagi)}</td>
                </tr>
                <tr>
                  <td><strong>Sore (13.00-21.30)</strong></td>
                  <td style="text-align:center;">${(douglas.counts['Minimal Care'] * 0.14).toFixed(2)}</td>
                  <td style="text-align:center;">${(douglas.counts['Partial Care'] * 0.15).toFixed(2)}</td>
                  <td style="text-align:center;">${(douglas.counts['Total Care'] * 0.30).toFixed(2)}</td>
                  <td style="text-align:center;"><strong>${douglas.sore.toFixed(2)}</strong> (&approx; ${Math.ceil(douglas.sore)} org)</td>
                  <td style="text-align:center;"><input type="number" min="1" max="22" id="ktActSore" class="kt-num-in" value="${state.actualStaff.sore}" /></td>
                  <td style="text-align:center;">${diffStr(douglas.sore, state.actualStaff.sore)}</td>
                </tr>
                <tr>
                  <td><strong>Malam (21.00-07.30)</strong></td>
                  <td style="text-align:center;">${(douglas.counts['Minimal Care'] * 0.07).toFixed(2)}</td>
                  <td style="text-align:center;">${(douglas.counts['Partial Care'] * 0.10).toFixed(2)}</td>
                  <td style="text-align:center;">${(douglas.counts['Total Care'] * 0.20).toFixed(2)}</td>
                  <td style="text-align:center;"><strong>${douglas.malam.toFixed(2)}</strong> (&approx; ${Math.ceil(douglas.malam)} org)</td>
                  <td style="text-align:center;"><input type="number" min="1" max="22" id="ktActMalam" class="kt-num-in" value="${state.actualStaff.malam}" /></td>
                  <td style="text-align:center;">${diffStr(douglas.malam, state.actualStaff.malam)}</td>
                </tr>
                <tr style="background:var(--bg-muted,rgba(15,23,42,0.03));font-weight:700;">
                  <td>Total 24 Jam (3 Shift)</td>
                  <td colspan="3" style="text-align:center;">Total tenaga dinas per hari (belum termasuk faktor libur/cuti)</td>
                  <td style="text-align:center;">${douglas.total24.toFixed(2)} (&approx; ${Math.ceil(douglas.total24)} org)</td>
                  <td style="text-align:center;">${state.actualStaff.pagi + state.actualStaff.sore + state.actualStaff.malam} org</td>
                  <td style="text-align:center;">${diffStr(douglas.total24, state.actualStaff.pagi + state.actualStaff.sore + state.actualStaff.malam)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="sk-toolbar">
          <div class="sk-toolbar-filters">
            <select id="ktDateSelect" class="sk-select" aria-label="Pilih Tanggal">
              ${dates.map((d) => `<option value="${esc(d)}" ${state.selectedDate === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}
            </select>
            <select id="ktShiftSelect" class="sk-select" aria-label="Pilih Shift">
              <option value="Pagi" ${state.selectedShift === 'Pagi' ? 'selected' : ''}>Shift Pagi</option>
              <option value="Sore" ${state.selectedShift === 'Sore' ? 'selected' : ''}>Shift Sore</option>
              <option value="Malam" ${state.selectedShift === 'Malam' ? 'selected' : ''}>Shift Malam</option>
            </select>
            <select id="ktTimSelect" class="sk-select" aria-label="Pilih Tim">
              <option value="ALL" ${state.filterTim === 'ALL' ? 'selected' : ''}>Semua Tim</option>
              <option value="Tim I" ${state.filterTim === 'Tim I' ? 'selected' : ''}>Tim I (Bed 1-20 &amp; Isolasi)</option>
              <option value="Tim II" ${state.filterTim === 'Tim II' ? 'selected' : ''}>Tim II (Bed 21-40)</option>
            </select>
            <select id="ktStatusSelect" class="sk-select" aria-label="Filter Verifikasi">
              <option value="ALL" ${state.filterStatus === 'ALL' ? 'selected' : ''}>Semua Status</option>
              <option value="VERIFIED" ${state.filterStatus === 'VERIFIED' ? 'selected' : ''}>Sudah Terverifikasi</option>
              <option value="ESTIMATE" ${state.filterStatus === 'ESTIMATE' ? 'selected' : ''}>Belum Diverifikasi (Estimasi)</option>
            </select>
          </div>
          <div class="sk-toolbar-actions">
            <button type="button" class="btn btn-primary btn-sm" id="btnKtVerifyAll">✓ Verifikasi Semua Estimasi</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btnKtCopyTsv" title="Salin seluruh pasien terverifikasi agar langsung bisa ditempel ke tab Tingkat Ketergantungan di Google Sheets">📋 Salin TSV ke Sheets</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btnKtCsv">⬇️ CSV</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btnKtPrint">🖨️ Cetak A4</button>
          </div>
        </div>

        <div class="sk-table-card">
          <div class="sk-table-scroll">
            <table class="sk-table" style="min-width:780px;">
              <thead>
                <tr>
                  <th style="width:76px;">Bed / Tim</th>
                  <th>Diagnosa Ringkas &amp; Sinyal Klinis (Tanpa PII)</th>
                  <th style="width:240px;text-align:center;">Klasifikasi Ketergantungan (Klik untuk Verifikasi)</th>
                  <th style="width:128px;text-align:center;">Status</th>
                  <th style="width:165px;">Verifikator</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
          <div class="sk-table-footer">
            <span>Menampilkan <strong>${filtered.length}</strong> pasien aktif (${esc(state.selectedDate)} &bull; Shift ${esc(state.selectedShift)}).</span>
            <span>Tab Google Sheets: <a href="${esc(sheetLink)}" target="_blank" rel="noopener noreferrer">Tingkat Ketergantungan</a></span>
          </div>
        </div>
      </div>
    `;

    bindEvents(container);
  }

  function bindEvents(container) {
    const byId = (id) => document.getElementById(id);

    const btnGuide = byId('btnKtGuide');
    if (btnGuide) btnGuide.addEventListener('click', () => { state.showGuide = !state.showGuide; render(); });

    const btnRefresh = byId('btnKtRefresh');
    if (btnRefresh) btnRefresh.addEventListener('click', () => syncFromSheets(true));

    const chkEst = byId('chkKtIncludeEst');
    if (chkEst) chkEst.addEventListener('change', (e) => { state.includeEstimateInDouglas = e.target.checked; render(); });

    const bindNum = (id, key) => {
      const el = byId(id);
      if (el) el.addEventListener('change', (e) => { state.actualStaff[key] = Math.max(1, parseInt(e.target.value, 10) || 1); render(); });
    };
    bindNum('ktActPagi', 'pagi');
    bindNum('ktActSore', 'sore');
    bindNum('ktActMalam', 'malam');

    const dSel = byId('ktDateSelect');
    if (dSel) dSel.addEventListener('change', (e) => { state.selectedDate = e.target.value; render(); });

    const sSel = byId('ktShiftSelect');
    if (sSel) sSel.addEventListener('change', (e) => { state.selectedShift = e.target.value; render(); });

    const tSel = byId('ktTimSelect');
    if (tSel) tSel.addEventListener('change', (e) => { state.filterTim = e.target.value; render(); });

    const stSel = byId('ktStatusSelect');
    if (stSel) stSel.addEventListener('change', (e) => { state.filterStatus = e.target.value; render(); });

    const btnVerifyAll = byId('btnKtVerifyAll');
    if (btnVerifyAll) btnVerifyAll.addEventListener('click', verifyAllEstimates);

    const btnCopy = byId('btnKtCopyTsv');
    if (btnCopy) btnCopy.addEventListener('click', copyVerifiedTsv);

    const btnCsv = byId('btnKtCsv');
    if (btnCsv) btnCsv.addEventListener('click', exportCsv);

    const btnPrint = byId('btnKtPrint');
    if (btnPrint) btnPrint.addEventListener('click', printDouglasA4);

    container.querySelectorAll('[data-kt-bed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setPatientCategory(btn.getAttribute('data-kt-bed'), btn.getAttribute('data-kt-val'));
      });
    });
  }

  function init() {
    loadLocal();
    if (!state.initialized) {
      syncFromSheets(false);
    } else {
      render();
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    loadLocal();
    const tabBtn = document.getElementById('btnTabKetergantungan');
    if (tabBtn) tabBtn.addEventListener('click', () => init());
  });

  window.KetergantunganModule = {
    init,
    refresh: () => syncFromSheets(true),
    render,
  };
})(window, document);
