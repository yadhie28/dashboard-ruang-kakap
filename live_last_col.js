/**
 * ============================================================================
 * LIVE READ-ONLY KOLOM TERAKHIR SPREADSHEET RUANG KAKAP (PAGI / SORE / MALAM)
 * ============================================================================
 * - Hanya membaca (read-only) dari Google Sheets laporan shift Ruang Kakap
 *   via Google Visualization JSONP (tanpa mengubah/menulis ke spreadsheet).
 * - Otomatis memilih tab hari ini (WIB); jika belum ada atau kosong,
 *   mundur otomatis ke tab terbaru yang berisi data pasien.
 * - Mengabaikan kolom kosong di kanan, sel rumus kosong, dan baris rekap/perawat bawah.
 * - Auto-refresh tiap 3 menit + tombol "Muat ulang data", "Salin", dan "Salin semua".
 * ============================================================================
 */
(function () {
  'use strict';

  const SPREADSHEET_ID = '1-5y9GuHIFbHE0OwS5_tfvdC9j9DMLO55i7uQyKpAKhY';
  const FALLBACK_GID = '847513458';
  const AUTO_REFRESH_MS = 3 * 60 * 1000; // 3 menit
  const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

  const DAY_NAMES_ID = ['MINGGU', 'SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU'];
  const DAY_NAMES_TITLE = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const MONTH_NAMES_ID = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  const liveState = {
    status: 'idle', // idle | loading | ready | error
    errorMessage: '',
    tabName: '',
    tabDateLabel: '',
    tabDateIso: '',
    isFallbackDate: false,
    dominantColName: '',
    lastUpdatedWib: '',
    lastFetchTs: 0,
    byBed: {},          // { '1.1': { bedId, bedNum, bedLabel, colName, text, name, notes } }
    bookingByBed: {},   // { '4.1': { bedId, bedNum, bedLabel, colName, rawLabel, text } }
    dischargedByBed: {}, // { '7.3': { bedId, type: 'aps'|'blpl'|'pindah'|'meninggal', label } }
    prevDay: null,      // { tabName, tabDateIso, byBed, dischargedByBed } untuk Shift Malam kemarin saat Shift Pagi
    orderedBeds: [],    // array terurut Bed 1..40, Bed 41 Isolasi
    timer: null
  };

  function getWibDate(offsetDays) {
    const now = new Date();
    const utcMs = now.getTime() + (now.getTimezoneOffset() * 60000);
    const wib = new Date(utcMs + WIB_OFFSET_MS);
    if (offsetDays) wib.setDate(wib.getDate() + offsetDays);
    return wib;
  }

  function formatJamWib() {
    const w = getWibDate(0);
    const hh = String(w.getHours()).padStart(2, '0');
    const mm = String(w.getMinutes()).padStart(2, '0');
    return `${hh}:${mm} WIB`;
  }

  function formatTanggalIndo(d) {
    return `${DAY_NAMES_TITLE[d.getDay()]}, ${d.getDate()} ${MONTH_NAMES_ID[d.getMonth()]} ${d.getFullYear()}`;
  }

  function bedIdToNumber(bedId) {
    const up = String(bedId || '').trim().toUpperCase();
    if (up === 'ISOLASI' || up === 'KAKAP ISOLASI') return 41;
    const m = up.match(/^K?(\d{1,2})\.([1-4])$/);
    if (!m) return 999;
    const room = parseInt(m[1], 10);
    const slot = parseInt(m[2], 10);
    if (room >= 1 && room <= 10 && slot >= 1 && slot <= 4) {
      return (room - 1) * 4 + slot;
    }
    return 999;
  }

  function normalizeBedId(rawBed, rawKamar) {
    const b = String(rawBed || '').replace(/\s+/g, ' ').trim();
    const k = String(rawKamar || '').replace(/\s+/g, ' ').trim();
    if (!b && !k) return '';
    if (/isolasi/i.test(b) || (/isolasi/i.test(k) && !/\d/.test(b))) return 'ISOLASI';

    // Format langsung: K1.1, K.5.4, 1.1, K10.4, 10.4
    const m = b.match(/^(?:K\.?\s*|KAKAP\.?\s*|BED\.?\s*)?(\d{1,2})\s*[.,\-]\s*([1-4])$/i);
    if (m) {
      const room = parseInt(m[1], 10);
      const slot = parseInt(m[2], 10);
      if (room >= 1 && room <= 10 && slot >= 1 && slot <= 4) {
        return `${room}.${slot}`;
      }
    }
    return '';
  }

  function cellText(cell) {
    if (!cell) return '';
    if (cell.f !== undefined && cell.f !== null && String(cell.f).trim() !== '') {
      // Gunakan formatted string jika cell berupa tanggal/angka, atau value string asli
      if (typeof cell.v === 'string' && cell.v.trim().length >= String(cell.f).trim().length) {
        return cell.v.trim();
      }
      return String(cell.f).trim();
    }
    if (cell.v === undefined || cell.v === null) return '';
    return String(cell.v).trim();
  }

  // JSONP loader untuk Google Sheets gviz/tq (bebas CORS, 100% read-only)
  let jsonpSeq = 0;
  function fetchGvizJsonp(queryParams, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const cbName = `__kakapGvizCb_${Date.now()}_${++jsonpSeq}`;
      let settled = false;
      const script = document.createElement('script');

      const cleanup = () => {
        if (timerId) clearTimeout(timerId);
        try { delete window[cbName]; } catch (e) { window[cbName] = undefined; }
        if (script.parentNode) script.parentNode.removeChild(script);
      };

      const timerId = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Waktu tunggu habis'));
      }, timeoutMs);

      window[cbName] = (resp) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (resp && resp.status === 'ok' && resp.table) {
          resolve(resp.table);
        } else {
          reject(new Error('Respons spreadsheet tidak valid'));
        }
      };

      script.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Gagal terhubung ke Google Sheets'));
      };

      const parts = [`tqx=${encodeURIComponent(`out:json;responseHandler:${cbName}`)}`];
      if (queryParams.sheet) parts.push(`sheet=${encodeURIComponent(queryParams.sheet)}`);
      if (queryParams.gid) parts.push(`gid=${encodeURIComponent(queryParams.gid)}`);
      parts.push(`_t=${Date.now()}`);

      script.src = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/gviz/tq?${parts.join('&')}`;
      script.async = true;
      document.head.appendChild(script);
    });
  }

  // Buat sidik jari ringan tabel gviz untuk mendeteksi fallback diam-diam ke sheet pertama
  function getTableFingerprint(table) {
    const rawRows = (table && Array.isArray(table.rows)) ? table.rows : [];
    const tokens = [`len:${rawRows.length}`];
    for (let i = 0; i < Math.min(6, rawRows.length) && tokens.length < 9; i++) {
      const cells = rawRows[i].c || [];
      for (let j = 0; j < cells.length && tokens.length < 9; j++) {
        const t = cellText(cells[j]);
        if (t) tokens.push(`${i}:${j}:${t.slice(0, 60)}`);
      }
    }
    return tokens.join('|');
  }

  // Parse tabel gviz -> objek pasien & kolom terakhir terisi
  function parseGvizTable(table, expectedDateObj, options) {
    const rawRows = (table && Array.isArray(table.rows)) ? table.rows : [];
    const colsMeta = (table && Array.isArray(table.cols)) ? table.cols : [];
    if (rawRows.length < 5) return null;

    if (options && options.fallbackFingerprint && getTableFingerprint(table) === options.fallbackFingerprint) {
      return null; // Identik dengan sheet pertama (fallback diam-diam saat nama tab tidak ditemukan)
    }

    // Cek baris judul tanggal di 3 baris pertama (untuk memastikan bukan tab template "Contoh")
    const topTexts = [];
    for (let i = 0; i < Math.min(4, rawRows.length); i++) {
      const cells = rawRows[i].c || [];
      cells.forEach(c => {
        const t = cellText(c);
        if (t) topTexts.push(t);
      });
    }
    const topJoined = topTexts.join(' ');
    if (/Ny\.\s*S\s*\/\s*No\.\s*MR\s*:\s*00123456/i.test(topJoined)) {
      return null; // Ini tab template "Contoh" (fallback ketika nama tab tidak ditemukan)
    }

    // Catat tanggal di sel A1 bila ada.
    // PENTING: Perawat sering menduplikasi tab kemarin dan lupa mengganti sel A1 (mis. tab "SABTU 05/12/2026"
    // masih bertuliskan "Jumat 4/12/2026" di A1). Jangan menolak tab hanya karena sel A1 basi;
    // tandai isStaleHeaderDate agar probeDateTab memverifikasi bahwa tab bukan fallback sheet pertama.
    let extractedDateStr = '';
    for (let i = 0; i < Math.min(3, rawRows.length); i++) {
      const c0 = cellText((rawRows[i].c || [])[0]);
      if (/\d{1,2}\s*\/\s*\d{1,2}\s*\/\s*\d{2,4}/.test(c0)) {
        extractedDateStr = c0;
        break;
      }
    }
    let isStaleHeaderDate = false;
    if (expectedDateObj && extractedDateStr) {
      const mDt = extractedDateStr.match(/(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{2,4})/);
      if (mDt) {
        const dNum = parseInt(mDt[1], 10);
        const mNum = parseInt(mDt[2], 10);
        if (dNum !== expectedDateObj.getDate() || mNum !== (expectedDateObj.getMonth() + 1)) {
          isStaleHeaderDate = true;
        }
      }
    }

    // Temukan baris header (mengandung BED & PAGI/SORE/MALAM)
    let headerRowIdx = -1;
    let headers = colsMeta.map(c => String(c.label || '').trim());
    for (let i = 0; i < Math.min(6, rawRows.length); i++) {
      const rowTexts = (rawRows[i].c || []).map(cellText);
      const upper = rowTexts.join(' ').toUpperCase();
      if (upper.includes('BED') && (upper.includes('PAGI') || upper.includes('DIAGNOSA') || upper.includes('NAMA'))) {
        headerRowIdx = i;
        headers = rowTexts;
        break;
      }
    }

    // Identifikasi indeks kolom shift (PAGI, SORE, MALAM) atau kolom paling kanan
    const colBed = headers.findIndex(h => /^BED$/i.test(h)) !== -1 ? headers.findIndex(h => /^BED$/i.test(h)) : 1;
    const colTglMasuk = headers.findIndex(h => /TGL\s*MASUK/i.test(h)) !== -1 ? headers.findIndex(h => /TGL\s*MASUK/i.test(h)) : 2;
    const colNama = headers.findIndex(h => /NAMA/i.test(h)) !== -1 ? headers.findIndex(h => /NAMA/i.test(h)) : 3;
    const colJaminan = headers.findIndex(h => /JAMINAN/i.test(h)) !== -1 ? headers.findIndex(h => /JAMINAN/i.test(h)) : 4;
    const colDpjp = headers.findIndex(h => /DOKTER|DPJP/i.test(h)) !== -1 ? headers.findIndex(h => /DOKTER|DPJP/i.test(h)) : 5;
    const colDiag = headers.findIndex(h => /DIAGNOSA/i.test(h)) !== -1 ? headers.findIndex(h => /DIAGNOSA/i.test(h)) : 6;
    const colPagi = headers.findIndex(h => /^PAGI$/i.test(h)) !== -1 ? headers.findIndex(h => /^PAGI$/i.test(h)) : 7;
    const colSore = headers.findIndex(h => /^SORE$/i.test(h)) !== -1 ? headers.findIndex(h => /^SORE$/i.test(h)) : 8;
    const colMalam = headers.findIndex(h => /^MALAM$/i.test(h)) !== -1 ? headers.findIndex(h => /^MALAM$/i.test(h)) : 9;

    const shiftCols = [
      { idx: colPagi, name: headers[colPagi] || 'PAGI' },
      { idx: colSore, name: headers[colSore] || 'SORE' },
      { idx: colMalam, name: headers[colMalam] || 'MALAM' }
    ].filter(s => s.idx >= 0);

    // Tambah kolom lain di sebelah kanan MALAM bila suatu saat ada kolom baru berisi data pasien
    for (let ci = Math.max(colPagi, colSore, colMalam) + 1; ci < headers.length; ci++) {
      if (headers[ci]) shiftCols.push({ idx: ci, name: headers[ci] });
    }

    const byBed = {};
    const bookingByBed = {};
    const dischargedByBed = {};
    const colCounts = {};
    let validBedRows = 0;
    let filledPatientNotes = 0;

    for (let r = headerRowIdx + 1; r < rawRows.length; r++) {
      const cells = rawRows[r].c || [];
      const rawKamar = cellText(cells[0]);
      const rawBed = cellText(cells[colBed]);

      // Berhenti / lewati bagian bawah rekap Perawat / Total / Sensus
      if (/perawat\s*\d|pasien\s*awal|bed\s*kosong|total/i.test(rawKamar) || /perawat\s*\d/i.test(cellText(cells[6]))) {
        continue;
      }

      const bedId = normalizeBedId(rawBed, rawKamar);
      if (!bedId) continue;
      validBedRows++;

      const rawName = cellText(cells[colNama]).replace(/\s+/g, ' ').trim();
      const tglCell = cells[colTglMasuk];
      const tglMasuk = cellText(tglCell);
      const tglMasukIso = (() => {
        const rawV = tglCell && typeof tglCell.v === 'string' ? tglCell.v.trim() : '';
        const mGviz = rawV.match(/^Date\(\s*(\d{4})\s*,\s*(\d{1,2})\s*,\s*(\d{1,2})/i);
        if (mGviz) {
          return `${mGviz[1]}-${String(parseInt(mGviz[2], 10) + 1).padStart(2, '0')}-${String(parseInt(mGviz[3], 10)).padStart(2, '0')}`;
        }
        const mIso = tglMasuk.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
        if (mIso) return `${mIso[1]}-${String(mIso[2]).padStart(2, '0')}-${String(mIso[3]).padStart(2, '0')}`;
        const mDmy = tglMasuk.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
        if (mDmy) {
          const yy = mDmy[3].length === 2 ? '20' + mDmy[3] : mDmy[3];
          return `${yy}-${String(mDmy[2]).padStart(2, '0')}-${String(mDmy[1]).padStart(2, '0')}`;
        }
        return '';
      })();
      const jaminan = cellText(cells[colJaminan]).replace(/\s+/g, ' ').trim();
      const dpjp = cellText(cells[colDpjp]).replace(/\s+/g, ' ').trim();
      const diagnosa = cellText(cells[colDiag]).replace(/\s+/g, ' ').trim();
      const pagiTxt = cellText(cells[colPagi]);
      const soreTxt = cellText(cells[colSore]);
      const malamTxt = cellText(cells[colMalam]);

      // Cek apakah bed kosong / rusak / booking
      const isBedEmpty = !rawName || /^(bed\s*kosong|kosong|rusak|bau|-)$/i.test(rawName) || /kosong|rusak|bau/i.test(rawBed);
      const combinedShiftNotes = `${pagiTxt} ${soreTxt} ${malamTxt}`.trim();
      const bookingRx = /booking|boking|book\s*bed|pesan\s*bed/i;
      const isBookingInName = bookingRx.test(rawName);
      const isBookingRow = isBookingInName || (isBedEmpty && bookingRx.test(combinedShiftNotes));
      if (isBookingRow) {
        const bedNum = bedIdToNumber(bedId);
        const bkCol = malamTxt ? 'MALAM' : (soreTxt ? 'SORE' : 'PAGI');
        const bkText = combinedShiftNotes || rawName;
        bookingByBed[bedId] = {
          bedId,
          bedNum,
          bedLabel: bedId === 'ISOLASI' ? 'Bed 41 (Isolasi)' : `Bed ${bedNum} (K${bedId})`,
          colName: bkCol,
          fromNameCol: isBookingInName,
          rawLabel: rawName || bkText,
          text: bkText,
          tglMasuk: tglMasuk || '-',
          dpjp: dpjp || '-',
          diagnosa: diagnosa || '-'
        };
        continue; // Bed Booking belum terisi pasien aktif — dipisahkan ke sensus Booking
      }
      if (isBedEmpty) continue;

      // Pisahkan No. MR dari nama bila tergabung
      const mrMatch = rawName.match(/(?:NO\.?\s*MR|MR|RM)\s*[:.]?\s*([0-9]{4,10})/i) || rawName.match(/\b([0-9]{6,9})\b/);
      const mrNo = mrMatch ? mrMatch[1] : '-';
      const cleanName = rawName
        .replace(/(?:NO\.?\s*MR|MR|RM)\s*[:.]?\s*[0-9]{4,10}/ig, '')
        .replace(/\s{2,}/g, ' ')
        .trim() || rawName;

      // Cari kolom paling kanan yang benar-benar berisi teks (abaikan kolom kosong / rumus kosong)
      let chosenColName = '';
      let chosenText = '';
      for (let si = shiftCols.length - 1; si >= 0; si--) {
        const sc = shiftCols[si];
        const val = cellText(cells[sc.idx]);
        if (val && val !== '-' && val !== '0') {
          chosenColName = sc.name;
          chosenText = val;
          break;
        }
      }

      if (chosenText) {
        filledPatientNotes++;
        colCounts[chosenColName] = (colCounts[chosenColName] || 0) + 1;
      }

      // Deteksi pasien sudah pulang / APS / meninggal dari catatan shift (meski warna sel belum terbaca di gviz)
      const noteUpper = combinedShiftNotes.toUpperCase();
      let liveDischargeType = null;
      if (/\b(MENINGGAL|EXPIRED|WAFAT|TUTUP\s*USIA)\b/.test(noteUpper)) {
        liveDischargeType = 'meninggal';
      } else if (/\b(TTD\s*APS\s*\(\+\)|APS\s*,\s*TTD\s*APS|PULANG\s*APS|SUDAH\s*APS)\b/.test(noteUpper)) {
        liveDischargeType = 'aps';
      } else if (/\b(BLPL\s*=+>|BLPL\s+JAM\s*\d|BLPL\s+\d{1,2}[:.]\d{2}|SUDAH\s*PULANG|PULANG\s*BLPL|SUDAH\s*BLPL)/i.test(noteUpper)) {
        liveDischargeType = 'blpl';
      }
      // Tanpa arsiran sel spreadsheet = pasien masih dirawat / bed kosong. Teks catatan TIDAK cukup untuk
      // menyatakan pulang/pindah/meninggal; status keluar hanya valid dari sel berarsir (direkonsiliasi lewat dashboard_data.json).
      liveDischargeType = null;
      if (liveDischargeType) {
        dischargedByBed[bedId] = {
          bedId,
          type: liveDischargeType,
          name: cleanName,
          colName: chosenColName || 'PAGI',
          text: chosenText || combinedShiftNotes,
          notes: { pagi: pagiTxt, sore: soreTxt, malam: malamTxt }
        };
        continue; // Pasien sudah pulang/keluar -> bed sekarang kosong, bukan terisi aktif
      }

      const bedNum = bedIdToNumber(bedId);
      byBed[bedId] = {
        bedId,
        bedNum,
        bedLabel: bedId === 'ISOLASI' ? 'Bed 41 (Isolasi)' : `Bed ${bedNum} (K${bedId})`,
        colName: chosenColName,
        text: chosenText,
        name: cleanName,
        mrNo,
        tglMasuk: tglMasuk || '-',
        tglMasukIso: tglMasukIso || '',
        jaminan: jaminan || '-',
        dpjp: dpjp || '-',
        diagnosa: diagnosa || '-',
        notes: { pagi: pagiTxt, sore: soreTxt, malam: malamTxt }
      };
    }

    if (validBedRows < 5) return null;

    // Tentukan kolom terakhir dominan (prioritas paling kanan: MALAM > SORE > PAGI jika terisi)
    let dominantColName = '';
    for (let si = shiftCols.length - 1; si >= 0; si--) {
      const nm = shiftCols[si].name;
      if (colCounts[nm] > 0) {
        dominantColName = nm;
        break;
      }
    }
    const finalDomCol = (dominantColName || 'PAGI').toUpperCase();

    // Saring booking dari catatan shift lama: jika nama kosong dan teks BOOKING hanya ada di kolom shift sebelumnya
    // (mis. hanya di PAGI padahal shift aktif sudah SORE/MALAM dan kolom shift aktif kosong), maka booking lama tidak dihitung aktif.
    Object.keys(bookingByBed).forEach(bid => {
      const bk = bookingByBed[bid];
      if (bk && !bk.fromNameCol && String(bk.colName || '').toUpperCase() !== finalDomCol) {
        delete bookingByBed[bid];
      }
    });

    const orderedBeds = Object.values(byBed)
      .filter(b => b.text)
      .sort((a, b) => a.bedNum - b.bedNum);

    return {
      extractedDateStr,
      isStaleHeaderDate,
      dominantColName: dominantColName || 'PAGI',
      filledPatientNotes,
      byBed,
      bookingByBed,
      dischargedByBed,
      orderedBeds
    };
  }

  // Buat kandidat nama tab sesuai pola penamaan di spreadsheet Ruang Kakap
  function buildTabCandidatesForDate(d) {
    const day = DAY_NAMES_ID[d.getDay()];
    const dd = String(d.getDate()).padStart(2, '0');
    const dNoPad = String(d.getDate());
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const mNoPad = String(d.getMonth() + 1);
    const yyyy = String(d.getFullYear());
    const yy = yyyy.slice(-2);

    const list = [
      `${day} ${dd}/${mm}/${yyyy}`,
      `${day} ${dNoPad}/${mm}/${yyyy}`,
      `${day} ${dd}/${mm}/${yy}`,
      `${day} ${dNoPad}/${mm}/${yy}`,
      `${day} ${dd}/${mNoPad}/${yyyy}`,
      `${day} ${dNoPad}/${mNoPad}/${yyyy}`,
      `${day} ${dd} /${mm}/${yyyy}`,
      `${day} ${dNoPad} /${mm}/${yyyy}`
    ];
    return Array.from(new Set(list));
  }

  async function probeDateTab(dateObj, getFallbackFp) {
    const candidates = buildTabCandidatesForDate(dateObj);
    // Uji 2 pola utama dulu (DD/MM/YYYY & D/MM/YYYY) agar sangat cepat & tidak kena batas koneksi Google
    const batches = [candidates.slice(0, 2), candidates.slice(2)];
    for (const batch of batches) {
      if (!batch.length) continue;
      const results = await Promise.all(
        batch.map(async (tabName) => {
          try {
            const table = await fetchGvizJsonp({ sheet: tabName }, 10000);
            const parsed = parseGvizTable(table, dateObj);
            if (parsed && parsed.filledPatientNotes > 0) {
              if (parsed.isStaleHeaderDate && typeof getFallbackFp === 'function') {
                const fbFp = await getFallbackFp();
                if (fbFp && getTableFingerprint(table) === fbFp) {
                  return null; // Ternyata hanya fallback sheet pertama
                }
              }
              return { tabName, parsed };
            }
          } catch (e) {}
          return null;
        })
      );
      const hit = results.find(Boolean);
      if (hit) return hit;
    }
    return null;
  }

  async function refresh(manual = false) {
    if (liveState.status === 'loading') return;
    liveState.status = 'loading';
    liveState.errorMessage = '';
    renderStatusBar();

    let cachedFallbackFpPromise = null;
    const getFallbackFp = () => {
      if (!cachedFallbackFpPromise) {
        cachedFallbackFpPromise = fetchGvizJsonp({ sheet: '__KAKAP_NONEXISTENT_TAB__' }, 8000)
          .then(tbl => getTableFingerprint(tbl))
          .catch(() => '');
      }
      return cachedFallbackFpPromise;
    };

    try {
      let found = null;
      let foundDateObj = null;
      let isFallback = false;

      // 1. Cek tab hari ini (offset 0), lalu mundur hingga 7 hari ke belakang bila hari ini belum ada/kosong
      for (let offset = 0; offset >= -7; offset--) {
        const dObj = getWibDate(offset);
        const hit = await probeDateTab(dObj, getFallbackFp);
        if (hit) {
          found = hit;
          foundDateObj = dObj;
          isFallback = offset < 0;
          break;
        }
      }

      // 2. Fallback terakhir: gunakan gid tab contoh terbaru yang diketahui
      if (!found) {
        const table = await fetchGvizJsonp({ gid: FALLBACK_GID }, 10000);
        const parsed = parseGvizTable(table, null);
        if (parsed && parsed.filledPatientNotes > 0) {
          found = { tabName: parsed.extractedDateStr || 'Tab Terbaru', parsed };
          isFallback = true;
        }
      }

      if (!found) {
        throw new Error('Data belum bisa diambil, coba muat ulang');
      }

      liveState.status = 'ready';
      liveState.tabName = found.tabName;
      liveState.tabDateLabel = foundDateObj
        ? formatTanggalIndo(foundDateObj)
        : (found.parsed.extractedDateStr || found.tabName);
      liveState.tabDateIso = foundDateObj
        ? `${foundDateObj.getFullYear()}-${String(foundDateObj.getMonth() + 1).padStart(2, '0')}-${String(foundDateObj.getDate()).padStart(2, '0')}`
        : '';
      liveState.isFallbackDate = isFallback;
      liveState.dominantColName = found.parsed.dominantColName;
      liveState.byBed = found.parsed.byBed;
      liveState.bookingByBed = found.parsed.bookingByBed || {};
      liveState.dischargedByBed = found.parsed.dischargedByBed || {};
      liveState.prevDay = null;
      liveState.orderedBeds = found.parsed.orderedBeds;
      liveState.lastUpdatedWib = formatJamWib();
      liveState.lastFetchTs = Date.now();

      // Sinkronkan juga status keluar berbasis warna sel dari dashboard_data.json (karena gviz tidak membawa warna sel):
      // Jika bed sudah bertanda Pulang/APS/Pindah/Meninggal (warna sel) di hari yang sama, keluarkan dari byBed (bed sudah kosong).
      try {
        const sheetToday = window.state && window.state.data && window.state.data.today;
        if (foundDateObj && sheetToday && Array.isArray(sheetToday.patients)) {
          const dd = String(foundDateObj.getDate()).padStart(2, '0');
          const mm = String(foundDateObj.getMonth() + 1).padStart(2, '0');
          const yyyy = String(foundDateObj.getFullYear());
          const foundIso = `${yyyy}-${mm}-${dd}`;
          if (sheetToday.date === foundIso) {
            reconcileDischargedFromDashboard(liveState.byBed, liveState.dischargedByBed, sheetToday.patients, foundIso);
            liveState.orderedBeds = Object.values(liveState.byBed)
              .filter(b => b.text)
              .sort((a, b) => a.bedNum - b.bedNum);
          }
        }
      } catch (disErr) {}

      // Ambil juga tab hari sebelumnya (H-1) untuk:
      // 1) Mendeteksi pasien yang sudah tercatat di kolom MALAM kemarin (agar tidak dihitung ganda sebagai pasien baru hari ini),
      // 2) Menyediakan data Shift Malam kemarin secara akurat saat Shift Pagi hari ini sudah berjalan (tab hari ini sudah dibuat).
      try {
        if (foundDateObj && liveState.byBed) {
          const dd = String(foundDateObj.getDate()).padStart(2, '0');
          const dNo = String(foundDateObj.getDate());
          const mm = String(foundDateObj.getMonth() + 1).padStart(2, '0');
          const mNo = String(foundDateObj.getMonth() + 1);
          const yyyy = String(foundDateObj.getFullYear());
          const m0 = String(foundDateObj.getMonth());
          const foundIso = `${yyyy}-${mm}-${dd}`;
          const isTodayTgl = (tglStr, tglIso) => {
            if (tglIso && tglIso === foundIso) return true;
            const s = String(tglStr || '').trim();
            return new RegExp(`^(?:${dd}|${dNo})[\\/\\-](?:${mm}|${mNo})[\\/\\-](?:${yyyy}|${yyyy.slice(-2)})\\b`).test(s)
              || s.startsWith(foundIso)
              || new RegExp(`^Date\\(\\s*${yyyy}\\s*,\\s*${m0}\\s*,\\s*(?:${dNo}|${dd})\\b`, 'i').test(s);
          };
          const prevDateObj = new Date(foundDateObj.getTime() - 86400000);
          const prevIso = `${prevDateObj.getFullYear()}-${String(prevDateObj.getMonth() + 1).padStart(2, '0')}-${String(prevDateObj.getDate()).padStart(2, '0')}`;
          const prevHit = await probeDateTab(prevDateObj, getFallbackFp);
          if (prevHit && prevHit.parsed && prevHit.parsed.byBed) {
            const prevByBed = prevHit.parsed.byBed;
            liveState.prevDay = {
              tabName: prevHit.tabName,
              tabDateIso: prevIso,
              byBed: prevByBed,
              dischargedByBed: prevHit.parsed.dischargedByBed || {}
            };
            const newTodayBeds = Object.values(liveState.byBed).filter(b => b && isTodayTgl(b.tglMasuk, b.tglMasukIso));
            newTodayBeds.forEach(b => {
              const pb = prevByBed[b.bedId];
              if (!pb) return;
              const sameTgl = isTodayTgl(pb.tglMasuk, pb.tglMasukIso);
              const sameMr = b.mrNo && b.mrNo !== '-' && pb.mrNo === b.mrNo;
              const sameName = b.name && pb.name && b.name.toLowerCase() === pb.name.toLowerCase();
              const hasPrevMalam = !!(pb.notes && pb.notes.malam && pb.notes.malam.trim());
              if (hasPrevMalam && (sameTgl || sameMr || sameName)) {
                // Pasien sudah tercatat di kolom MALAM tab kemarin -> bukan pasien baru hari ini (dan bukan Baru Malam hari ini)
                b.alreadyInPrevDay = true;
                b.prevMalamNote = pb.notes.malam;
              }
            });
          }
        }
      } catch (prevErr) {}

      renderStatusBar();
      // Perbarui tampilan kedua Denah Bed secara aman (terpisah dari catch jaringan)
      try {
        if (typeof window.renderBedGrids === 'function' && window.state && window.state.data) {
          window.renderBedGrids();
        }
      } catch (uiErr) {}
      try {
        if (window.KakapRelasional && typeof window.KakapRelasional.syncLiveSheetPatients === 'function') {
          window.KakapRelasional.syncLiveSheetPatients(liveState.byBed, liveState.dominantColName, liveState.bookingByBed, liveState.tabDateIso, liveState.dischargedByBed);
        }
        if (window.KakapRelasional && typeof window.KakapRelasional.renderMainTab === 'function') {
          window.KakapRelasional.renderMainTab();
        }
        if (typeof window.renderBedGrids === 'function' && window.state && window.state.data) {
          window.renderBedGrids();
        }
      } catch (uiErr) {}
      if (manual && typeof window.showToast === 'function') {
        window.showToast(`Data kolom terakhir (${liveState.dominantColName}) diperbarui dari tab ${liveState.tabDateLabel}.`, 'success');
      }
    } catch (err) {
      liveState.status = 'error';
      liveState.errorMessage = 'Data belum bisa diambil, coba muat ulang';
      renderStatusBar();
      if (window.KakapRelasional && typeof window.KakapRelasional.renderMainTab === 'function') {
        window.KakapRelasional.renderMainTab();
      }
      if (manual && typeof window.showToast === 'function') {
        window.showToast('Data belum bisa diambil, coba muat ulang.', 'warning');
      }
    }
  }

  function getForBed(bedId, fallbackNotes) {
    const key = normalizeBedId(bedId, '');
    if (!key) return null;
    const hit = liveState.byBed[key];
    if (hit) {
      return {
        bedId: hit.bedId,
        bedNum: hit.bedNum,
        bedLabel: hit.bedLabel,
        colName: hit.colName || liveState.dominantColName || 'PAGI',
        text: hit.text || '',
        name: hit.name,
        mrNo: hit.mrNo,
        tglMasuk: hit.tglMasuk,
        jaminan: hit.jaminan,
        dpjp: hit.dpjp,
        diagnosa: hit.diagnosa,
        tabDateLabel: liveState.tabDateLabel,
        notes: hit.notes,
        isLive: true
      };
    }
    // Jika live belum selesai dimuat (masih loading awal), pakai fallback dari data lokal bila ada
    if (liveState.status !== 'ready' && fallbackNotes) {
      const m = String(fallbackNotes.malam || '').trim();
      const s = String(fallbackNotes.sore || '').trim();
      const p = String(fallbackNotes.pagi || '').trim();
      if (m) return { bedId: key, bedNum: bedIdToNumber(key), colName: 'MALAM', text: m, isLive: false };
      if (s) return { bedId: key, bedNum: bedIdToNumber(key), colName: 'SORE', text: s, isLive: false };
      if (p) return { bedId: key, bedNum: bedIdToNumber(key), colName: 'PAGI', text: p, isLive: false };
    }
    return null;
  }

  function escapeHtmlSimple(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderInlineStatusBarHtml() {
    const occupiedCount = Object.keys(liveState.byBed || {}).length;
    const bookingCount = Object.keys(liveState.bookingByBed || {}).length;
    const noteCount = liveState.orderedBeds.length;
    const countParts = [`${occupiedCount} bed terisi`];
    if (bookingCount > 0) countParts.push(`${bookingCount} booking`);
    if (noteCount > 0 && noteCount !== occupiedCount) countParts.push(`${noteCount} catatan`);
    const countLabel = countParts.join(', ');
    let infoHtml = `<span class="live-col-spinner" aria-hidden="true"></span> <span>Memuat isi kolom terakhir dari spreadsheet…</span>`;
    let extraClass = 'is-loading';
    if (liveState.status === 'ready') {
      extraClass = '';
      const fallbackNote = liveState.isFallbackDate ? ' (tab terbaru yang terisi)' : '';
      infoHtml = `
        <span class="live-col-dot" aria-hidden="true"></span>
        <span>
          Data dari tab tanggal <strong>${escapeHtmlSimple(liveState.tabDateLabel)}</strong>${fallbackNote}
          &bull; Kolom terakhir: <strong>${escapeHtmlSimple(liveState.dominantColName)}</strong> (${countLabel})
          &bull; Terakhir diperbarui jam <strong>${escapeHtmlSimple(liveState.lastUpdatedWib)}</strong>
        </span>
      `;
    } else if (liveState.status === 'error') {
      extraClass = 'is-error';
      const keptNote = liveState.lastUpdatedWib ? ` (menampilkan data jam ${escapeHtmlSimple(liveState.lastUpdatedWib)})` : '';
      infoHtml = `<span>⚠️ ${escapeHtmlSimple(liveState.errorMessage)}${keptNote}</span>`;
    }
    return `
      <div class="live-last-col-bar ${extraClass}" style="margin-bottom:12px;">
        <div class="live-last-col-info">${infoHtml}</div>
        <div class="live-last-col-actions">
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.KakapLiveLastCol.refresh(true)" ${liveState.status === 'loading' ? 'disabled' : ''}>🔄 Muat ulang data</button>
          <button type="button" class="btn btn-primary btn-sm" onclick="window.KakapLiveLastCol.copyAll(this)" ${noteCount === 0 ? 'disabled' : ''}>📋 Salin semua</button>
        </div>
      </div>
    `;
  }

  function openDetailModal(bedId) {
    const info = getForBed(bedId);
    if (!info || !info.text) return;
    let overlay = document.getElementById('kakapLiveDetailOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'kakapLiveDetailOverlay';
      overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;';
      overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.style.display = 'none'; });
      document.body.appendChild(overlay);
    }
    overlay.innerHTML = `
      <div style="background:var(--bg-surface,#fff);color:var(--text-primary,#0f172a);border-radius:14px;max-width:640px;width:100%;max-height:85vh;overflow:auto;padding:18px 20px;box-shadow:0 20px 50px rgba(0,0,0,0.3);border:1px solid var(--border-color,#cbd5e1);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;border-bottom:1px solid var(--border-color,#e2e8f0);padding-bottom:10px;margin-bottom:12px;">
          <div>
            <strong style="font-size:1.02rem;color:#0d5f5b;">${escapeHtmlSimple(info.bedLabel)} — ${escapeHtmlSimple(info.name || '')}</strong>
            <div style="font-size:0.78rem;color:var(--text-muted,#64748b);margin-top:2px;">
              Kolom Terakhir: <strong>${escapeHtmlSimple(info.colName)}</strong>${info.tabDateLabel ? ' • ' + escapeHtmlSimple(info.tabDateLabel) : ''}
            </div>
          </div>
          <button type="button" onclick="document.getElementById('kakapLiveDetailOverlay').style.display='none'" style="border:none;background:transparent;font-size:1.4rem;cursor:pointer;color:var(--text-muted,#64748b);line-height:1;">&times;</button>
        </div>
        <div style="font-size:0.82rem;color:var(--text-secondary,#334155);margin-bottom:10px;">
          <strong>RM:</strong> ${escapeHtmlSimple(info.mrNo || '-')} &bull;
          <strong>Penjamin:</strong> ${escapeHtmlSimple(info.jaminan || '-')} &bull;
          <strong>DPJP:</strong> ${escapeHtmlSimple(info.dpjp || '-')}<br>
          <strong>Diagnosa:</strong> ${escapeHtmlSimple(info.diagnosa || '-')}
        </div>
        <div class="modal-last-col-box" style="margin:0;">
          <div class="modal-last-col-header">
            <span class="modal-last-col-title">Isi Lengkap Kolom ${escapeHtmlSimple(info.colName)}</span>
            <button type="button" class="bed-last-col-copy-btn" onclick="window.KakapLiveLastCol.copyOne(this, '${escapeHtmlSimple(info.bedId)}')">Salin</button>
          </div>
          <div class="modal-last-col-body">${escapeHtmlSimple(info.text)}</div>
        </div>
      </div>
    `;
    overlay.style.display = 'flex';
  }

  async function writeTextToClipboard(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      return true;
    } catch (e) {
      return false;
    }
  }

  function flashButtonCopied(btnEl, defaultLabel) {
    if (!btnEl) return;
    const prev = btnEl.dataset.origLabel || defaultLabel || btnEl.textContent;
    btnEl.dataset.origLabel = prev;
    btnEl.textContent = 'Tersalin ✓';
    btnEl.classList.add('is-copied');
    clearTimeout(btnEl._copyTimer);
    btnEl._copyTimer = setTimeout(() => {
      btnEl.textContent = prev;
      btnEl.classList.remove('is-copied');
    }, 1800);
  }

  async function copyOne(btnEl, bedId, fallbackText) {
    const info = getForBed(bedId);
    const txt = (info && info.text) ? info.text : String(fallbackText || '').trim();
    if (!txt) return;
    const ok = await writeTextToClipboard(txt);
    if (ok) {
      flashButtonCopied(btnEl, 'Salin');
      if (typeof window.showToast === 'function') {
        window.showToast('Tersalin ke clipboard', 'success');
      }
    }
  }

  async function copyAll(btnEl) {
    const list = liveState.orderedBeds || [];
    if (!list.length) {
      if (typeof window.showToast === 'function') {
        window.showToast('Belum ada isi kolom terakhir yang tersedia untuk disalin.', 'warning');
      }
      return;
    }
    const lines = list.map(item => {
      const singleLine = item.text.replace(/\r?\n+/g, ' | ').replace(/\s{2,}/g, ' ').trim();
      return `${item.bedLabel} - ${singleLine}`;
    });
    const ok = await writeTextToClipboard(lines.join('\n'));
    if (ok) {
      flashButtonCopied(btnEl, 'Salin semua');
      if (typeof window.showToast === 'function') {
        window.showToast(`Tersalin (${lines.length} bed)`, 'success');
      }
    }
  }

  function renderStatusBar() {
    const bar = document.getElementById('liveSheetLastColBar');
    const infoEl = document.getElementById('liveSheetStatusInfo');
    const reloadBtn = document.getElementById('liveSheetReloadBtn');
    const copyAllBtn = document.getElementById('liveSheetCopyAllBtn');
    if (!bar || !infoEl) return;

    if (liveState.status === 'loading') {
      bar.classList.remove('is-error');
      bar.classList.add('is-loading');
      infoEl.innerHTML = `<span class="live-col-spinner" aria-hidden="true"></span> <span>Memuat isi kolom terakhir dari spreadsheet…</span>`;
      if (reloadBtn) reloadBtn.disabled = true;
    } else if (liveState.status === 'ready') {
      bar.classList.remove('is-error', 'is-loading');
      const occupiedCount = Object.keys(liveState.byBed || {}).length;
      const bookingCount = Object.keys(liveState.bookingByBed || {}).length;
      const noteCount = liveState.orderedBeds.length;
      const countParts = [`${occupiedCount} bed terisi`];
      if (bookingCount > 0) countParts.push(`${bookingCount} booking`);
      if (noteCount > 0 && noteCount !== occupiedCount) countParts.push(`${noteCount} catatan`);
      const countLabel = countParts.join(', ');
      const fallbackNote = liveState.isFallbackDate ? ' (tab terbaru yang terisi)' : '';
      infoEl.innerHTML = `
        <span class="live-col-dot" aria-hidden="true"></span>
        <span>
          Data dari tab tanggal <strong>${liveState.tabDateLabel}</strong>${fallbackNote}
          &bull; Kolom terakhir: <strong>${liveState.dominantColName}</strong> (${countLabel})
          &bull; Terakhir diperbarui jam <strong>${liveState.lastUpdatedWib}</strong>
        </span>
      `;
      if (reloadBtn) reloadBtn.disabled = false;
      if (copyAllBtn) copyAllBtn.disabled = noteCount === 0;
    } else if (liveState.status === 'error') {
      bar.classList.remove('is-loading');
      bar.classList.add('is-error');
      const keptNote = liveState.lastUpdatedWib ? ` (menampilkan data jam ${liveState.lastUpdatedWib})` : '';
      infoEl.innerHTML = `<span>⚠️ ${liveState.errorMessage}${keptNote}</span>`;
      if (reloadBtn) reloadBtn.disabled = false;
    }
  }

  function init() {
    const reloadBtn = document.getElementById('liveSheetReloadBtn');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => refresh(true));
    }
    const copyAllBtn = document.getElementById('liveSheetCopyAllBtn');
    if (copyAllBtn) {
      copyAllBtn.addEventListener('click', () => copyAll(copyAllBtn));
    }

    refresh(false);

    if (liveState.timer) clearInterval(liveState.timer);
    liveState.timer = setInterval(() => refresh(false), AUTO_REFRESH_MS);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - liveState.lastFetchTs > 120000) {
        refresh(false);
      }
    });
  }

  function reconcileDischargedFromDashboard(byBed, dischargedByBed, sheetPatients, foundIso) {
    if (!byBed || !Array.isArray(sheetPatients) || !foundIso) return;
    const getFirstToken = (s) => {
      const cleaned = String(s || '')
        .replace(/^(?:tn|ny|nn|an|by|sdr|sdri|bpk|ibu)\.?\s+/i, '')
        .replace(/(?:no\.?\s*mr|mr|rm)\s*[:.]?\s*[0-9]+/ig, '')
        .trim()
        .toLowerCase();
      const m = cleaned.match(/[a-z]+/);
      return m ? m[0] : '';
    };
    const normDateIso = (s) => {
      const str = String(s || '').trim();
      const mIso = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (mIso) return `${mIso[1]}-${mIso[2]}-${mIso[3]}`;
      const mDmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
      if (mDmy) return `${mDmy[3].length === 2 ? '20' + mDmy[3] : mDmy[3]}-${String(mDmy[2]).padStart(2, '0')}-${String(mDmy[1]).padStart(2, '0')}`;
      return '';
    };
    sheetPatients.forEach(p => {
      if (!p || !p.isDischargedToday) return;
      const bid = String(p.bed || '').trim().toUpperCase();
      const liveRec = byBed[bid];
      if (!liveRec) return;
      // Jangan hapus pasien BARU yang baru masuk menempati bed kosong setelah pasien sebelumnya pulang/meninggal di shift sebelumnya
      const pAdmIso = normDateIso(p.admissionDate);
      const lAdmIso = liveRec.tglMasukIso || normDateIso(liveRec.tglMasuk);
      const isLiveNewerReplacement = Boolean(
        (lAdmIso && lAdmIso === foundIso && pAdmIso && pAdmIso !== foundIso) ||
        (!(liveRec.notes && liveRec.notes.pagi && liveRec.notes.pagi.trim()) &&
          ((liveRec.notes && liveRec.notes.malam && liveRec.notes.malam.trim()) || (liveRec.notes && liveRec.notes.sore && liveRec.notes.sore.trim())) &&
          p.notes && p.notes.pagi && String(p.notes.pagi).trim())
      );
      if (isLiveNewerReplacement) return;
      const pTok = getFirstToken(p.name);
      const lTok = getFirstToken(liveRec.name);
      const sameInitial = Boolean(pTok && lTok && pTok[0] === lTok[0]);
      const sameAdm = Boolean(pAdmIso && lAdmIso && pAdmIso === lAdmIso);
      if (sameAdm || sameInitial) {
        const dtype = String(p.dischargeColor || '').toUpperCase() === 'FFEAD1DC'
          ? 'blpl'
          : (p.dischargeType || 'blpl');
        dischargedByBed[bid] = {
          bedId: bid,
          type: dtype,
          name: liveRec.name,
          colName: liveRec.colName || 'PAGI',
          text: liveRec.text || '',
          notes: liveRec.notes || null
        };
        delete byBed[bid];
      }
    });
  }

  function pruneDischargedBeds(bedIdSet) {
    if (!bedIdSet || !bedIdSet.size || !liveState.byBed) return false;
    let removed = false;
    bedIdSet.forEach(bid => {
      if (liveState.byBed[bid]) {
        delete liveState.byBed[bid];
        removed = true;
      }
    });
    if (removed) {
      liveState.orderedBeds = Object.values(liveState.byBed)
        .filter(b => b.text)
        .sort((a, b) => a.bedNum - b.bedNum);
      renderStatusBar();
    }
    return removed;
  }

  window.KakapLiveLastCol = {
    init,
    refresh,
    parseGvizTable,
    getTableFingerprint,
    pruneDischargedBeds,
    reconcileDischargedFromDashboard,
    getForBed,
    copyOne,
    copyAll,
    openDetailModal,
    renderInlineStatusBarHtml,
    getState: () => liveState
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
