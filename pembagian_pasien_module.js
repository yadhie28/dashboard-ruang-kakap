/**
 * ============================================================================
 * MODUL PEMBAGIAN PASIEN SHIFT PAGI (HARI KERJA) — RUANG KAKAP
 * RSUD dr. Soedarso Provinsi Kalimantan Barat
 * ============================================================================
 * - Membaca jadwal dinas resmi bulanan dari jadwal_dinas_data.json
 * - Otomatis membagi 41 bed (Kakap 1.1–10.4 + ISOLASI) secara merata ke
 *   perawat pelaksana yang bertugas Shift Pagi (P) pada hari kerja
 * - Mendukung penyesuaian cepat (tukar dinas, ubah PJ Katim, ubah urutan bed)
 * - Integrasi status keterisian bed langsung dari dashboard_data.json
 * - Ekspor 1-klik Format WhatsApp (rapi/detail) & Cetak Poster A4 Nurse Station
 * ============================================================================
 */
(function (window, document) {
  'use strict';

  const STORAGE_OVERRIDES_KEY = 'kakap_pembagian_pagi_overrides_v1';
  const DATA_URL = 'jadwal_dinas_data.json';

  const DAY_FULL_MAP = {
    SN: 'SENIN',
    SL: 'SELASA',
    RB: 'RABU',
    KM: 'KAMIS',
    JM: 'JUMAT',
    SB: 'SABTU',
    MG: 'MINGGU',
  };

  const CARD_THEMES = [
    { name: 'blue',    accent: '#2563eb', soft: 'rgba(37,99,235,0.10)',  border: 'rgba(37,99,235,0.28)',  text: '#1d4ed8' },
    { name: 'teal',    accent: '#0d9488', soft: 'rgba(13,148,136,0.10)', border: 'rgba(13,148,136,0.28)', text: '#0f766e' },
    { name: 'indigo',  accent: '#4f46e5', soft: 'rgba(79,70,229,0.10)',  border: 'rgba(79,70,229,0.28)',  text: '#4338ca' },
    { name: 'emerald', accent: '#059669', soft: 'rgba(5,150,105,0.10)',  border: 'rgba(5,150,105,0.28)',  text: '#047857' },
    { name: 'amber',   accent: '#d97706', soft: 'rgba(217,119,6,0.11)',  border: 'rgba(217,119,6,0.30)',  text: '#b45309' },
    { name: 'rose',    accent: '#e11d48', soft: 'rgba(225,29,72,0.10)',  border: 'rgba(225,29,72,0.28)',  text: '#be123c' },
  ];

  const REMINDER_ITEMS = [
    'Setiap PJ bertanggung jawab terhadap seluruh bed yang menjadi pembagiannya.',
    'Pasien baru ditempatkan sesuai pembagian PJ dan ketersediaan bed.',
    'Penerimaan pasien baru memperhatikan jenis kelamin, kondisi pasien, dan ketersediaan tempat tidur.',
    'Setiap perubahan kondisi pasien wajib dikomunikasikan kepada PJ Katim.',
    'Serah terima pasien dilakukan secara lengkap dan berkesinambungan.',
    'PJ wajib melakukan pemantauan kondisi pasien, pelaksanaan tindakan keperawatan, dan dokumentasi.',
    'CPPT wajib diisi lengkap, benar, dan tepat waktu.',
    'Lembar edukasi pasien wajib dilengkapi.',
    'PJ Katim bertanggung jawab melakukan koordinasi dan supervisi pelaksanaan tugas.',
  ];

  // Bangun daftar 40 bed reguler (Kakap 1.1 .. 10.4) + ISOLASI
  const REGULAR_BEDS = [];
  for (let room = 1; room <= 10; room++) {
    for (let slot = 1; slot <= 4; slot++) {
      REGULAR_BEDS.push({
        id: `${room}.${slot}`,
        label: `Kakap ${room}.${slot}`,
        room: room,
        roomLabel: `Kakap ${room}`,
        isIsolation: false,
      });
    }
  }
  const ISOLATION_BED = {
    id: 'ISOLASI',
    label: 'ISOLASI',
    room: 11,
    roomLabel: 'Isolasi',
    isIsolation: true,
  };

  const state = {
    schedule: null,
    selectedDay: 18,
    includeNonWorkdays: false,
    waStyle: 'pretty', // 'pretty' | 'detail'
    showWaPreview: false,
    loading: false,
    error: '',
    initialized: false,
  };

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getInitials(name) {
    const clean = String(name || '')
      .replace(/^Ns\.\s*/i, '')
      .replace(/,.*$/, '')
      .trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    if (!parts.length) return 'PJ';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  function loadAllOverrides() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_OVERRIDES_KEY) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch (e) {
      return {};
    }
  }

  function saveDayOverride(dayKey, overrideObj) {
    try {
      const all = loadAllOverrides();
      if (overrideObj) all[dayKey] = overrideObj;
      else delete all[dayKey];
      localStorage.setItem(STORAGE_OVERRIDES_KEY, JSON.stringify(all));
    } catch (e) {}
  }

  function getDayKey(dayNum) {
    const month = (state.schedule && state.schedule.month) || '2026-12';
    return `${month}-${String(dayNum).padStart(2, '0')}`;
  }

  function isWorkday(dayNum) {
    if (!state.schedule) return true;
    const nonWork = state.schedule.nonWorkdays || [];
    return !nonWork.includes(dayNum);
  }

  function getWorkdayList() {
    if (!state.schedule) return [];
    const days = [];
    for (let d = 1; d <= (state.schedule.daysInMonth || 31); d++) {
      if (state.includeNonWorkdays || isWorkday(d)) {
        days.push(d);
      }
    }
    return days;
  }

  function getTodayWibDayInMonth() {
    const now = new Date();
    const wib = new Date(now.getTime() + (now.getTimezoneOffset() + 420) * 60000);
    const ym = `${wib.getFullYear()}-${String(wib.getMonth() + 1).padStart(2, '0')}`;
    if (state.schedule && state.schedule.month === ym) {
      return wib.getDate();
    }
    return null;
  }

  function pickDefaultDay() {
    if (!state.schedule) return 1;
    const todayDay = getTodayWibDayInMonth();
    const workdays = getWorkdayList();
    if (todayDay && workdays.includes(todayDay)) return todayDay;
    if (todayDay) {
      // Pilih hari kerja terdekat
      const next = workdays.find((d) => d >= todayDay);
      if (next) return next;
      if (workdays.length) return workdays[workdays.length - 1];
    }
    return workdays.length ? workdays[0] : 1;
  }

  function getStaffById(id) {
    if (!state.schedule || !Array.isArray(state.schedule.staff)) return null;
    return state.schedule.staff.find((s) => s.id === id) || null;
  }

  function getDefaultAssignmentForDay(dayNum) {
    const idx = dayNum - 1;
    const staff = (state.schedule && state.schedule.staff) || [];
    const karu = staff.find((s) => s.role === 'KaRu') || null;
    const katim1Obj = staff.find((s) => s.role === 'KaTim I') || null;
    const katim2Obj = staff.find((s) => s.role === 'KaTim II') || null;

    const pelaksanaPagi = staff.filter(
      (s) => s.role === 'Pelaksana' && s.shifts && s.shifts[idx] === 'P'
    );

    let pjKatim1Id = katim1Obj && katim1Obj.shifts[idx] === 'P' ? katim1Obj.id : '';
    let pjKatim2Id = katim2Obj && katim2Obj.shifts[idx] === 'P' ? katim2Obj.id : '';
    let pjKatim1IsSub = false;
    let pjKatim2IsSub = false;

    const remainingPelaksana = pelaksanaPagi.map((s) => s.id);

    // Jika KaTim I tidak dinas pagi (mis. habis malam / libur), tunjuk perawat pagi senior sebagai PJ Katim 1 pengganti
    if (!pjKatim1Id && remainingPelaksana.length > 0) {
      pjKatim1Id = remainingPelaksana.shift();
      pjKatim1IsSub = true;
    }
    if (!pjKatim2Id && remainingPelaksana.length > 0) {
      pjKatim2Id = remainingPelaksana.shift();
      pjKatim2IsSub = true;
    }

    return {
      karuId: karu ? karu.id : '',
      karuShift: karu && karu.shifts ? (karu.shifts[idx] || '-') : '-',
      pjKatim1Id,
      pjKatim2Id,
      pjKatim1IsSub,
      pjKatim2IsSub,
      nurseIds: remainingPelaksana,
      isCustomized: false,
    };
  }

  function getActiveAssignment(dayNum) {
    const base = getDefaultAssignmentForDay(dayNum);
    const overrides = loadAllOverrides();
    const ov = overrides[getDayKey(dayNum)];
    if (!ov) return base;

    const katim1Obj = (state.schedule.staff || []).find((s) => s.role === 'KaTim I');
    const katim2Obj = (state.schedule.staff || []).find((s) => s.role === 'KaTim II');
    const pj1 = ov.pjKatim1Id !== undefined ? ov.pjKatim1Id : base.pjKatim1Id;
    const pj2 = ov.pjKatim2Id !== undefined ? ov.pjKatim2Id : base.pjKatim2Id;

    return {
      karuId: base.karuId,
      karuShift: base.karuShift,
      pjKatim1Id: pj1,
      pjKatim2Id: pj2,
      pjKatim1IsSub: Boolean(pj1 && katim1Obj && pj1 !== katim1Obj.id),
      pjKatim2IsSub: Boolean(pj2 && katim2Obj && pj2 !== katim2Obj.id),
      nurseIds: Array.isArray(ov.nurseIds) ? ov.nurseIds.filter((id) => Boolean(getStaffById(id))) : base.nurseIds,
      isCustomized: true,
    };
  }

  /**
   * Membagi 40 bed reguler (Kakap 1.1..10.4) secara merata & berurutan ke N perawat,
   * lalu menambahkan bed ISOLASI ke perawat terakhir (yang memegang Kakap 10).
   */
  function distributeBeds(nurseIds) {
    const list = Array.isArray(nurseIds) ? nurseIds.filter(Boolean) : [];
    const n = list.length;
    if (n === 0) return [];

    const totalReg = REGULAR_BEDS.length; // 40
    const baseCount = Math.floor(totalReg / n);
    const remainder = totalReg % n;

    const groups = [];
    let cursor = 0;

    for (let i = 0; i < n; i++) {
      const count = baseCount + (i < remainder ? 1 : 0);
      const beds = REGULAR_BEDS.slice(cursor, cursor + count);
      cursor += count;
      const hasIsolation = i === n - 1;
      if (hasIsolation) {
        beds.push(ISOLATION_BED);
      }

      const staffObj = getStaffById(list[i]);
      const regularCount = beds.filter((b) => !b.isIsolation).length;
      const rooms = [];
      beds.forEach((b) => {
        let rm = rooms.find((r) => r.room === b.room);
        if (!rm) {
          rm = { room: b.room, roomLabel: b.roomLabel, isIsolation: b.isIsolation, beds: [] };
          rooms.push(rm);
        }
        rm.beds.push(b);
      });

      const regRooms = rooms.filter((r) => !r.isIsolation);
      const rangeText = regRooms.length
        ? (regRooms.length === 1
            ? regRooms[0].roomLabel
            : `${regRooms[0].roomLabel} – ${regRooms[regRooms.length - 1].roomLabel}`)
        : 'Isolasi';

      groups.push({
        index: i,
        nurseId: list[i],
        nurseName: staffObj ? staffObj.shortName : list[i],
        nurseFullName: staffObj ? staffObj.name : list[i],
        theme: CARD_THEMES[i % CARD_THEMES.length],
        beds,
        rooms,
        regularCount,
        hasIsolation,
        countLabel: hasIsolation ? `${regularCount} bed + 1 isolasi` : `${regularCount} bed`,
        rangeLabel: hasIsolation ? `${rangeText} + Isolasi` : rangeText,
      });
    }

    return groups;
  }

  /**
   * Ambil peta keterisian bed real-time dari dashboard_data.json (jika tersedia).
   */
  function getLiveOccupancyMap() {
    const map = {};
    try {
      const d = window.state && window.state.data;
      const dayData = d && (d.today || (d.recentDays && d.recentDays[window.state.currentDate]));
      const beds = dayData && Array.isArray(dayData.beds) ? dayData.beds : [];
      beds.forEach((b) => {
        const rawBed = String(b.bed || b.bedId || '').toUpperCase().trim();
        let key = rawBed;
        const m = rawBed.match(/(\d{1,2}\.\d)/);
        if (m) key = m[1];
        else if (rawBed.includes('ISOLASI')) key = 'ISOLASI';

        const occupied = Boolean(
          b.occupied ||
          b.status === 'occupied' ||
          (b.patient && (b.patient.name || b.patient.initials || b.patient.mrn))
        );
        map[key] = {
          occupied,
          label: occupied
            ? ((b.patient && (b.patient.initials || b.patient.name)) || 'Terisi')
            : 'Kosong',
          dpjp: (b.patient && b.patient.dpjp) || '',
        };
      });
    } catch (_) {}
    return map;
  }

  function formatDateHeader(dayNum) {
    if (!state.schedule) return `Tanggal ${dayNum}`;
    const code = (state.schedule.dayNames && state.schedule.dayNames[dayNum - 1]) || '';
    const dayFull = DAY_FULL_MAP[code] || code;
    const monthUpper = String(state.schedule.monthLabel || 'DESEMBER 2026').toUpperCase();
    return `${dayFull}, ${dayNum} ${monthUpper}`;
  }

  function buildWhatsAppText(dayNum, assignment, groups) {
    const dateHeader = formatDateHeader(dayNum);
    const pj1 = getStaffById(assignment.pjKatim1Id);
    const pj2 = getStaffById(assignment.pjKatim2Id);
    const pj1Name = pj1 ? pj1.shortName.toUpperCase() : '-';
    const pj2Name = pj2 ? pj2.shortName.toUpperCase() : '-';

    const lines = [];
    if (state.waStyle === 'pretty') {
      lines.push('🏥 *PEMBAGIAN TUGAS PJ PASIEN RUANG KAKAP*');
      lines.push(`📅 *${dateHeader}* • Shift Pagi (07.00–15.30 WIB)`);
      lines.push('━━━━━━━━━━━━━━━━━━━━');
      lines.push('👩‍⚕️ *PJ KETUA TIM (KATIM)*');
      lines.push(`• PJ Katim 1 : *${pj1Name}*${assignment.pjKatim1IsSub ? ' _(PJ Pengganti)_' : ''}`);
      lines.push(`• PJ Katim 2 : *${pj2Name}*${assignment.pjKatim2IsSub ? ' _(PJ Pengganti)_' : ''}`);
      lines.push('');
      lines.push('🛏️ *PEMBAGIAN PJ PASIEN (41 BED)*');

      groups.forEach((g, idx) => {
        lines.push('');
        lines.push(`*${idx + 1}. ${g.nurseName.toUpperCase()}* (${g.countLabel})`);
        g.rooms.forEach((rm) => {
          if (rm.isIsolation) {
            lines.push('   ▸ *ISOLASI* (1 bed)');
          } else {
            const slots = rm.beds.map((b) => b.id).join(', ');
            lines.push(`   ▸ ${rm.roomLabel} : ${slots}`);
          }
        });
      });

      lines.push('');
      lines.push('━━━━━━━━━━━━━━━━━━━━');
      lines.push('📌 *PENGINGAT & TANGGUNG JAWAB*');
      REMINDER_ITEMS.forEach((item, i) => {
        lines.push(`${i + 1}. ${item}`);
      });
      lines.push('');
      lines.push('Terima kasih 🙏');
      lines.push('_Selamat bertugas dan tetap semangat._');
    } else {
      // Format Detail per Bed (sama persis dengan contoh WA Ruang Kakap)
      lines.push('🏥 PEMBAGIAN TUGAS PJ PASIEN RUANG KAKAP');
      lines.push(`📅 ${dateHeader}`);
      lines.push('PJ KATIM');
      lines.push(`PJ Katim 1: ${pj1Name}`);
      lines.push(`PJ Katim 2: ${pj2Name}`);
      lines.push('PEMBAGIAN PJ PASIEN');

      groups.forEach((g) => {
        lines.push('');
        lines.push(g.nurseName.toUpperCase());
        g.beds.forEach((b) => {
          lines.push(b.label);
        });
        lines.push(`Jumlah: ${g.countLabel}`);
      });

      lines.push('');
      lines.push('PENGINGAT DAN TANGGUNG JAWAB');
      REMINDER_ITEMS.forEach((item) => {
        lines.push(item);
      });
      lines.push('Terima kasih 🙏');
      lines.push('Selamat bertugas dan tetap semangat.');
    }

    return lines.join('\n');
  }

  async function copyWhatsAppText() {
    const assignment = getActiveAssignment(state.selectedDay);
    const groups = distributeBeds(assignment.nurseIds);
    const text = buildWhatsAppText(state.selectedDay, assignment, groups);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      if (typeof window.showToast === 'function') {
        window.showToast('✅ Pembagian pasien berhasil disalin! Siap ditempel ke grup WhatsApp.', 'success');
      }
    } catch (e) {
      if (typeof window.showToast === 'function') {
        window.showToast('⚠️ Gagal menyalin otomatis. Buka Pratinjau WA untuk menyalin manual.', 'warning');
      }
    }
  }

  function printPosterA4() {
    const assignment = getActiveAssignment(state.selectedDay);
    const groups = distributeBeds(assignment.nurseIds);
    const dateHeader = formatDateHeader(state.selectedDay);
    const karu = getStaffById(assignment.karuId);
    const pj1 = getStaffById(assignment.pjKatim1Id);
    const pj2 = getStaffById(assignment.pjKatim2Id);

    const cardsHtml = groups
      .map(
        (g, i) => `
      <div class="p-card" style="border-top:4px solid ${g.theme.accent};">
        <div class="p-card-head">
          <div>
            <div class="p-card-num">PJ PASIEN #${i + 1}</div>
            <div class="p-card-name">${esc(g.nurseName.toUpperCase())}</div>
          </div>
          <div class="p-card-badge" style="background:${g.theme.accent};">${esc(g.countLabel)}</div>
        </div>
        <div class="p-rooms">
          ${g.rooms
            .map((rm) =>
              rm.isIsolation
                ? `<div class="p-room-row"><span class="p-room-name">Isolasi</span><div class="p-beds"><span class="p-bed iso">ISOLASI</span></div></div>`
                : `<div class="p-room-row"><span class="p-room-name">${esc(rm.roomLabel)}</span><div class="p-beds">${rm.beds
                    .map((b) => `<span class="p-bed">${esc(b.id)}</span>`)
                    .join('')}</div></div>`
            )
            .join('')}
        </div>
      </div>`
      )
      .join('');

    const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>Pembagian Tugas PJ Pasien — ${esc(dateHeader)}</title>
  <style>
    @page { size: A4 portrait; margin: 11mm; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 11px; }
    .banner { background: linear-gradient(135deg, #0f172a, #1e3a8a 60%, #0f766e); color: #fff; padding: 14px 18px; border-radius: 12px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .banner h1 { margin: 0; font-size: 16px; letter-spacing: 0.3px; }
    .banner .sub { opacity: 0.88; font-size: 11px; margin-top: 3px; }
    .banner .date-box { text-align: right; background: rgba(255,255,255,0.14); padding: 7px 12px; border-radius: 8px; }
    .banner .date-box strong { display: block; font-size: 13px; }
    .leaders { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px; }
    .leader-box { border: 1px solid #cbd5e1; border-radius: 9px; padding: 8px 11px; background: #f8fafc; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .leader-label { font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.4px; color: #475569; font-weight: 700; }
    .leader-name { font-size: 12px; font-weight: 800; color: #0f172a; margin-top: 2px; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 9px; margin-bottom: 12px; }
    .p-card { border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 12px; background: #fff; break-inside: avoid; }
    .p-card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 8px; padding-bottom: 6px; border-bottom: 1px dashed #e2e8f0; }
    .p-card-num { font-size: 9px; font-weight: 700; color: #64748b; letter-spacing: 0.4px; }
    .p-card-name { font-size: 12.5px; font-weight: 800; color: #0f172a; }
    .p-card-badge { color: #fff; font-size: 10px; font-weight: 700; padding: 3px 8px; border-radius: 999px; white-space: nowrap; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .p-room-row { display: flex; align-items: center; justify-content: space-between; padding: 3px 0; border-bottom: 1px solid #f1f5f9; }
    .p-room-row:last-child { border-bottom: none; }
    .p-room-name { font-weight: 700; color: #334155; font-size: 10.5px; min-width: 68px; }
    .p-beds { display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-end; }
    .p-bed { background: #eff6ff; color: #1e3a8a; border: 1px solid #bfdbfe; border-radius: 5px; padding: 2px 7px; font-weight: 700; font-size: 10.5px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .p-bed.iso { background: #fef3c7; color: #92400e; border-color: #fcd34d; }
    .reminder { border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 14px; background: #f8fafc; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .reminder h3 { margin: 0 0 6px 0; font-size: 11.5px; color: #0f172a; text-transform: uppercase; letter-spacing: 0.4px; }
    .reminder ol { margin: 0; padding-left: 16px; display: grid; grid-template-columns: 1fr 1fr; gap: 3px 16px; font-size: 10px; color: #334155; line-height: 1.4; }
    .footer { margin-top: 8px; display: flex; justify-content: space-between; font-size: 9.5px; color: #64748b; }
  </style>
</head>
<body>
  <div class="banner">
    <div>
      <h1>PEMBAGIAN TUGAS PJ PASIEN — RUANG KAKAP</h1>
      <div class="sub">RSUD dr. Soedarso Provinsi Kalimantan Barat • Shift Pagi (07.00–15.30 WIB)</div>
    </div>
    <div class="date-box">
      <strong>${esc(dateHeader)}</strong>
      <span>41 Bed (40 Reguler + 1 Isolasi)</span>
    </div>
  </div>

  <div class="leaders">
    <div class="leader-box">
      <div class="leader-label">PJ Katim 1 (Tim I)</div>
      <div class="leader-name">${esc(pj1 ? pj1.shortName.toUpperCase() : '-')}${assignment.pjKatim1IsSub ? ' • Pengganti' : ''}</div>
    </div>
    <div class="leader-box">
      <div class="leader-label">PJ Katim 2 (Tim II)</div>
      <div class="leader-name">${esc(pj2 ? pj2.shortName.toUpperCase() : '-')}${assignment.pjKatim2IsSub ? ' • Pengganti' : ''}</div>
    </div>
  </div>

  <div class="grid">${cardsHtml}</div>

  <div class="reminder">
    <h3>Pengingat &amp; Tanggung Jawab Shift Pagi</h3>
    <ol>${REMINDER_ITEMS.map((item) => `<li>${esc(item)}</li>`).join('')}</ol>
  </div>

  <div class="footer">
    <span>Dicetak dari Dashboard Ruang Kakap • Terima kasih, selamat bertugas dan tetap semangat.</span>
    <span>Total PJ Pelaksana: ${groups.length} Perawat</span>
  </div>
  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=900,height=1050');
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
    } else if (typeof window.showToast === 'function') {
      window.showToast('⚠️ Pop-up diblokir browser. Izinkan pop-up untuk mencetak poster A4.', 'warning');
    }
  }

  function injectStyles() {
    if (document.getElementById('pp-pagi-styles')) return;
    const style = document.createElement('style');
    style.id = 'pp-pagi-styles';
    style.textContent = `
      .pp-wrap { display: flex; flex-direction: column; gap: 16px; }
      .pp-hero {
        position: relative;
        border-radius: 18px;
        padding: 20px 22px;
        color: #ffffff;
        background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 58%, #0f766e 100%);
        box-shadow: 0 12px 28px rgba(15, 23, 42, 0.22);
        overflow: hidden;
      }
      .pp-hero-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px; }
      .pp-hero-title { margin: 0; font-size: 1.32rem; font-weight: 800; letter-spacing: -0.01em; display: flex; align-items: center; gap: 10px; }
      .pp-hero-sub { margin: 4px 0 0 0; font-size: 0.85rem; color: rgba(255,255,255,0.85); }
      .pp-hero-kpis { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
      .pp-kpi-pill {
        background: rgba(255,255,255,0.13);
        border: 1px solid rgba(255,255,255,0.22);
        backdrop-filter: blur(6px);
        border-radius: 10px;
        padding: 7px 12px;
        min-width: 120px;
      }
      .pp-kpi-label { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.05em; color: rgba(255,255,255,0.78); font-weight: 600; }
      .pp-kpi-val { font-size: 0.98rem; font-weight: 800; margin-top: 2px; }

      .pp-toolbar-card {
        background: var(--bg-card, #ffffff);
        border: 1px solid var(--border-color, #e2e8f0);
        border-radius: 16px;
        padding: 14px 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .pp-toolbar-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
      .pp-date-nav { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .pp-date-select {
        padding: 8px 12px;
        border-radius: 10px;
        border: 1px solid var(--border-color, #cbd5e1);
        background: var(--bg-surface, #f8fafc);
        color: var(--text-primary, #0f172a);
        font-weight: 700;
        font-size: 0.88rem;
      }
      .pp-day-strip {
        display: flex;
        gap: 6px;
        overflow-x: auto;
        padding-bottom: 4px;
        scrollbar-width: thin;
      }
      .pp-day-chip {
        flex: 0 0 auto;
        min-width: 48px;
        padding: 6px 8px;
        border-radius: 10px;
        border: 1px solid var(--border-color, #cbd5e1);
        background: var(--bg-surface, #f8fafc);
        color: var(--text-primary, #0f172a);
        cursor: pointer;
        text-align: center;
        transition: all 0.15s ease;
      }
      .pp-day-chip:hover { border-color: #2563eb; transform: translateY(-1px); }
      .pp-day-chip.active { background: #1d4ed8; color: #ffffff; border-color: #1d4ed8; box-shadow: 0 4px 12px rgba(29,78,216,0.28); }
      .pp-day-chip.non-work { opacity: 0.72; border-style: dashed; }
      .pp-day-chip .d-code { display: block; font-size: 0.66rem; font-weight: 700; opacity: 0.78; }
      .pp-day-chip .d-num { display: block; font-size: 0.92rem; font-weight: 800; line-height: 1.2; }

      .pp-leaders-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 12px; }
      .pp-leader-card {
        background: var(--bg-card, #ffffff);
        border: 1px solid var(--border-color, #e2e8f0);
        border-radius: 14px;
        padding: 13px 15px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .pp-leader-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .pp-leader-role { font-size: 0.74rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted, #64748b); }
      .pp-leader-badge { font-size: 0.7rem; font-weight: 700; padding: 2px 8px; border-radius: 999px; }
      .pp-leader-select {
        width: 100%;
        padding: 7px 10px;
        border-radius: 9px;
        border: 1px solid var(--border-color, #cbd5e1);
        background: var(--bg-surface, #f8fafc);
        color: var(--text-primary, #0f172a);
        font-weight: 700;
        font-size: 0.86rem;
      }

      .pp-cards-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
        gap: 14px;
      }
      .pp-nurse-card {
        background: var(--bg-card, #ffffff);
        border: 1px solid var(--border-color, #e2e8f0);
        border-radius: 16px;
        overflow: hidden;
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.05);
        display: flex;
        flex-direction: column;
        transition: transform 0.16s ease, box-shadow 0.16s ease;
      }
      .pp-nurse-card:hover { transform: translateY(-2px); box-shadow: 0 10px 24px rgba(15, 23, 42, 0.10); }
      .pp-nurse-head {
        padding: 13px 15px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        border-bottom: 1px solid var(--border-color, #e2e8f0);
      }
      .pp-nurse-id { display: flex; align-items: center; gap: 10px; min-width: 0; }
      .pp-avatar {
        width: 40px;
        height: 40px;
        border-radius: 12px;
        color: #ffffff;
        font-weight: 800;
        font-size: 0.9rem;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        box-shadow: 0 4px 10px rgba(0,0,0,0.14);
      }
      .pp-nurse-name { font-size: 0.95rem; font-weight: 800; color: var(--text-primary, #0f172a); line-height: 1.25; }
      .pp-nurse-meta { font-size: 0.74rem; color: var(--text-muted, #64748b); margin-top: 2px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
      .pp-card-actions { display: flex; gap: 4px; flex-shrink: 0; }
      .pp-icon-btn {
        width: 26px;
        height: 26px;
        border-radius: 7px;
        border: 1px solid var(--border-color, #cbd5e1);
        background: var(--bg-card, #ffffff);
        color: var(--text-primary, #334155);
        cursor: pointer;
        font-size: 0.78rem;
        font-weight: 700;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .pp-icon-btn:hover { background: var(--bg-surface, #e2e8f0); }
      .pp-icon-btn.danger:hover { background: #fee2e2; color: #dc2626; border-color: #fca5a5; }

      .pp-nurse-body { padding: 12px 15px 14px; display: flex; flex-direction: column; gap: 8px; flex: 1; }
      .pp-room-group {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 7px 10px;
        border-radius: 10px;
        background: var(--bg-surface, #f8fafc);
        border: 1px solid var(--border-color, #e2e8f0);
      }
      .pp-room-title { font-size: 0.78rem; font-weight: 800; color: var(--text-primary, #334155); min-width: 68px; }
      .pp-bed-chips { display: flex; flex-wrap: wrap; gap: 5px; justify-content: flex-end; }
      .pp-bed-chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 8px;
        border-radius: 7px;
        font-size: 0.76rem;
        font-weight: 700;
        border: 1px solid var(--border-color, #cbd5e1);
        background: var(--bg-card, #ffffff);
        color: var(--text-primary, #0f172a);
      }
      .pp-bed-chip.occupied {
        border-color: rgba(16, 185, 129, 0.45);
        background: rgba(16, 185, 129, 0.10);
      }
      .pp-bed-chip .dot { width: 6px; height: 6px; border-radius: 999px; background: #94a3b8; }
      .pp-bed-chip.occupied .dot { background: #10b981; }
      .pp-bed-chip.iso {
        border-color: rgba(217, 119, 6, 0.55);
        background: rgba(245, 158, 11, 0.14);
        color: #b45309;
      }

      .pp-nurse-foot {
        padding: 8px 15px;
        border-top: 1px dashed var(--border-color, #e2e8f0);
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 0.75rem;
        color: var(--text-muted, #64748b);
        background: var(--bg-surface, #f8fafc);
      }
      .pp-card-swap-bar {
        padding: 8px 15px;
        border-top: 1px solid var(--border-color, #e2e8f0);
        background: var(--bg-card, #ffffff);
        display: flex;
        align-items: center;
        gap: 7px;
      }
      .pp-swap-badge {
        font-size: 0.7rem;
        font-weight: 800;
        padding: 3px 8px;
        border-radius: 999px;
        background: rgba(37, 99, 235, 0.10);
        color: #1d4ed8;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .pp-swap-select {
        flex: 1;
        min-width: 0;
        padding: 5px 8px;
        border-radius: 8px;
        border: 1px solid var(--border-color, #cbd5e1);
        background: var(--bg-surface, #f8fafc);
        color: var(--text-primary, #0f172a);
        font-size: 0.76rem;
        font-weight: 600;
        cursor: pointer;
      }

      .pp-manage-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(310px, 1fr));
        gap: 12px;
      }
      .pp-add-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding: 12px 15px;
        border-radius: 14px;
        border: 1px dashed var(--border-color, #cbd5e1);
        background: var(--bg-surface, #f8fafc);
      }
      .pp-remove-bar {
        border-color: rgba(220, 38, 38, 0.35);
        background: rgba(254, 242, 242, 0.55);
      }
      .pp-manage-status {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 8px;
        font-size: 0.76rem;
        color: var(--text-muted);
        padding: 0 4px;
      }
      .pp-reminder-card {
        background: var(--bg-card, #ffffff);
        border: 1px solid var(--border-color, #e2e8f0);
        border-radius: 16px;
        padding: 16px 18px;
      }
      .pp-reminder-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
        gap: 8px 18px;
        margin-top: 10px;
      }
      .pp-reminder-item {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        font-size: 0.82rem;
        line-height: 1.45;
        color: var(--text-primary, #334155);
      }
      .pp-reminder-num {
        width: 20px;
        height: 20px;
        border-radius: 6px;
        background: rgba(37, 99, 235, 0.12);
        color: #1d4ed8;
        font-weight: 800;
        font-size: 0.72rem;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        margin-top: 1px;
      }
      .pp-wa-preview {
        width: 100%;
        min-height: 220px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 0.78rem;
        line-height: 1.45;
        padding: 12px;
        border-radius: 12px;
        border: 1px solid var(--border-color, #cbd5e1);
        background: var(--bg-surface, #f8fafc);
        color: var(--text-primary, #0f172a);
        box-sizing: border-box;
      }
    `;
    document.head.appendChild(style);
  }

  function mutateDayOverride(mutator) {
    const current = getActiveAssignment(state.selectedDay);
    const next = {
      pjKatim1Id: current.pjKatim1Id,
      pjKatim2Id: current.pjKatim2Id,
      nurseIds: current.nurseIds.slice(),
    };
    mutator(next);
    saveDayOverride(getDayKey(state.selectedDay), next);
    render();
  }

  function render() {
    const container = document.getElementById('tabPembagianPasien');
    if (!container) return;
    injectStyles();

    if (state.loading && !state.schedule) {
      container.innerHTML = `<div class="analytics-card" style="padding:28px;text-align:center;">⏳ Memuat jadwal dinas perawat Ruang Kakap...</div>`;
      return;
    }

    if (state.error || !state.schedule) {
      container.innerHTML = `
        <div class="analytics-card" style="padding:24px;text-align:center;color:#dc2626;">
          <strong>Gagal memuat jadwal dinas:</strong> ${esc(state.error || 'Data tidak tersedia')}
          <div style="margin-top:12px;"><button type="button" class="btn btn-primary btn-sm" id="ppRetryLoadBtn">Coba Muat Ulang</button></div>
        </div>
      `;
      const retry = document.getElementById('ppRetryLoadBtn');
      if (retry) retry.addEventListener('click', () => loadSchedule(true));
      return;
    }

    const workdays = getWorkdayList();
    if (!workdays.includes(state.selectedDay) && workdays.length) {
      state.selectedDay = workdays[0];
    }

    const dayNum = state.selectedDay;
    const dayIdx = workdays.indexOf(dayNum);
    const dateHeader = formatDateHeader(dayNum);
    const assignment = getActiveAssignment(dayNum);
    const groups = distributeBeds(assignment.nurseIds);
    const occMap = getLiveOccupancyMap();
    const hasLiveOcc = Object.keys(occMap).length > 0;
    const totalOccupied = hasLiveOcc
      ? Object.values(occMap).filter((v) => v.occupied).length
      : null;

    const allStaff = state.schedule.staff || [];
    const activeSelectableStaff = allStaff.filter((s) => s.role !== 'KaRu' && !s.note);
    const karu = getStaffById(assignment.karuId);
    const avgBeds = groups.length ? (41 / groups.length).toFixed(1) : '0';
    const holidayNote = (state.schedule.holidayNotes && state.schedule.holidayNotes[String(dayNum)]) || '';
    const isDayWork = isWorkday(dayNum);
    const waText = state.showWaPreview ? buildWhatsAppText(dayNum, assignment, groups) : '';

    // Daftar petugas yang belum masuk daftar PJ Pelaksana hari ini (untuk dropdown Tambah Petugas)
    const excludedIds = new Set([assignment.pjKatim1Id, assignment.pjKatim2Id, ...assignment.nurseIds]);
    const addableStaff = activeSelectableStaff.filter((s) => !excludedIds.has(s.id));

    container.innerHTML = `
      <div class="pp-wrap">
        <!-- HERO BANNER -->
        <div class="pp-hero">
          <div class="pp-hero-top">
            <div>
              <h2 class="pp-hero-title">🏥 Pembagian Tugas PJ Pasien — Shift Pagi</h2>
              <p class="pp-hero-sub">
                ${esc(state.schedule.unit)} • ${esc(state.schedule.hospital)} • Jadwal Resmi ${esc(state.schedule.monthLabel)}
              </p>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <button type="button" class="btn btn-primary btn-sm" id="ppCopyWaBtn" style="background:#10b981;border-color:#10b981;color:#fff;font-weight:700;">
                📋 Salin Format WA
              </button>
              <button type="button" class="btn btn-secondary btn-sm" id="ppPrintPosterBtn" style="background:rgba(255,255,255,0.16);color:#fff;border-color:rgba(255,255,255,0.3);">
                🖨️ Cetak Poster A4
              </button>
            </div>
          </div>

          <div class="pp-hero-kpis">
            <div class="pp-kpi-pill">
              <div class="pp-kpi-label">Tanggal Aktif</div>
              <div class="pp-kpi-val">${esc(dateHeader)}</div>
            </div>
            <div class="pp-kpi-pill">
              <div class="pp-kpi-label">PJ Pelaksana Pagi</div>
              <div class="pp-kpi-val">${groups.length} Perawat</div>
            </div>
            <div class="pp-kpi-pill">
              <div class="pp-kpi-label">Distribusi Bed</div>
              <div class="pp-kpi-val">41 Bed (~${avgBeds}/PJ)</div>
            </div>
            <div class="pp-kpi-pill">
              <div class="pp-kpi-label">Status Keterisian</div>
              <div class="pp-kpi-val">${totalOccupied !== null ? `${totalOccupied} / 41 Terisi` : '40 Reguler + Isolasi'}</div>
            </div>
          </div>
        </div>

        <!-- NAVIGASI TANGGAL HARI KERJA & OPSI -->
        <div class="pp-toolbar-card">
          <div class="pp-toolbar-row">
            <div class="pp-date-nav">
              <button type="button" class="btn btn-secondary btn-sm" id="ppPrevDayBtn" ${dayIdx <= 0 ? 'disabled' : ''}>← Sebelumnya</button>
              <select id="ppDaySelect" class="pp-date-select" aria-label="Pilih Tanggal Shift Pagi">
                ${workdays
                  .map((d) => {
                    const code = state.schedule.dayNames[d - 1];
                    const full = DAY_FULL_MAP[code] || code;
                    const note = state.schedule.holidayNotes && state.schedule.holidayNotes[String(d)];
                    const tag = !isWorkday(d) ? (note ? ` • ${note}` : ' • Akhir Pekan') : '';
                    return `<option value="${d}" ${d === dayNum ? 'selected' : ''}>${full}, ${d} ${esc(state.schedule.monthLabel)}${esc(tag)}</option>`;
                  })
                  .join('')}
              </select>
              <button type="button" class="btn btn-secondary btn-sm" id="ppNextDayBtn" ${dayIdx >= workdays.length - 1 ? 'disabled' : ''}>Berikutnya →</button>
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:0.8rem;color:var(--text-muted);cursor:pointer;margin-left:4px;">
                <input type="checkbox" id="ppIncludeNonWork" ${state.includeNonWorkdays ? 'checked' : ''} />
                Tampilkan Sabtu/Minggu/Libur
              </label>
            </div>

            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
              <select id="ppWaStyleSelect" class="pp-date-select" style="font-size:0.8rem;padding:6px 10px;" title="Gaya Teks WhatsApp">
                <option value="pretty" ${state.waStyle === 'pretty' ? 'selected' : ''}>WA: Format Rapi per Kamar</option>
                <option value="detail" ${state.waStyle === 'detail' ? 'selected' : ''}>WA: Format Detail per Bed</option>
              </select>
              <button type="button" class="btn btn-secondary btn-sm" id="ppToggleWaPreviewBtn">
                ${state.showWaPreview ? '✕ Tutup Pratinjau WA' : '👁️ Pratinjau WA'}
              </button>
              <button type="button" class="btn btn-primary btn-sm" id="ppSaveFormasiBtn" title="Simpan formasi perawat dinas nyata Shift Pagi untuk cek silang dengan dokumentasi SIMRS">
                💾 Simpan Formasi
              </button>
              ${
                assignment.isCustomized
                  ? `<button type="button" class="btn btn-secondary btn-sm" id="ppResetDayBtn" style="color:#d97706;border-color:#fcd34d;">↺ Reset Jadwal Resmi</button>`
                  : ''
              }
            </div>
          </div>

          <div class="pp-day-strip" role="tablist" aria-label="Daftar Tanggal Hari Kerja">
            ${workdays
              .map((d) => {
                const code = state.schedule.dayNames[d - 1];
                const nonWorkCls = isWorkday(d) ? '' : ' non-work';
                return `
                  <button type="button" class="pp-day-chip${d === dayNum ? ' active' : ''}${nonWorkCls}" data-pp-day="${d}" title="${esc(formatDateHeader(d))}">
                    <span class="d-code">${esc(code)}</span>
                    <span class="d-num">${d}</span>
                  </button>`;
              })
              .join('')}
          </div>

          ${
            !isDayWork
              ? `<div style="padding:8px 12px;border-radius:10px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.35);color:#b45309;font-size:0.8rem;font-weight:600;">
                  ℹ️ Tanggal ${dayNum} ${esc(state.schedule.monthLabel)} adalah ${esc(holidayNote || 'akhir pekan / hari libur')} (bukan hari kerja reguler).
                </div>`
              : ''
          }
        </div>

        <!-- STRUKTUR KOMANDO SHIFT PAGI (PJ KATIM) -->
        <div class="pp-leaders-grid">
          <div class="pp-leader-card" style="border-left:4px solid #2563eb;">
            <div class="pp-leader-top">
              <span class="pp-leader-role">PJ Katim 1 (Tim I)</span>
              <span class="pp-leader-badge" style="background:${assignment.pjKatim1IsSub ? 'rgba(245,158,11,0.16);color:#b45309' : 'rgba(37,99,235,0.12);color:#1d4ed8'};">
                ${assignment.pjKatim1IsSub ? 'PJ Pengganti' : 'KaTim I Resmi'}
              </span>
            </div>
            <select id="ppKatim1Select" class="pp-leader-select" aria-label="Pilih PJ Katim 1">
              <option value="">-- Pilih PJ Katim 1 --</option>
              ${activeSelectableStaff
                .map((s) => {
                  const sh = s.shifts[dayNum - 1] || '-';
                  return `<option value="${s.id}" ${s.id === assignment.pjKatim1Id ? 'selected' : ''}>${esc(s.shortName)} (${esc(s.role)} • ${esc(sh)})</option>`;
                })
                .join('')}
            </select>
            <div style="font-size:0.74rem;color:var(--text-muted);">Supervisi &amp; koordinasi Tim I (Kakap 1–5 &amp; Isolasi)</div>
          </div>

          <div class="pp-leader-card" style="border-left:4px solid #4f46e5;">
            <div class="pp-leader-top">
              <span class="pp-leader-role">PJ Katim 2 (Tim II)</span>
              <span class="pp-leader-badge" style="background:${assignment.pjKatim2IsSub ? 'rgba(245,158,11,0.16);color:#b45309' : 'rgba(79,70,229,0.12);color:#4338ca'};">
                ${assignment.pjKatim2IsSub ? 'PJ Pengganti' : 'KaTim II Resmi'}
              </span>
            </div>
            <select id="ppKatim2Select" class="pp-leader-select" aria-label="Pilih PJ Katim 2">
              <option value="">-- Pilih PJ Katim 2 --</option>
              ${activeSelectableStaff
                .map((s) => {
                  const sh = s.shifts[dayNum - 1] || '-';
                  return `<option value="${s.id}" ${s.id === assignment.pjKatim2Id ? 'selected' : ''}>${esc(s.shortName)} (${esc(s.role)} • ${esc(sh)})</option>`;
                })
                .join('')}
            </select>
            <div style="font-size:0.74rem;color:var(--text-muted);">Supervisi &amp; koordinasi Tim II (Kakap 6–10)</div>
          </div>
        </div>

        <!-- KARTU PEMBAGIAN PJ PASIEN -->
        <div class="pp-cards-grid">
          ${
            groups.length
              ? groups
                  .map((g, idx) => {
                    const occCount = hasLiveOcc
                      ? g.beds.filter((b) => occMap[b.id] && occMap[b.id].occupied).length
                      : null;
                    return `
                      <div class="pp-nurse-card" style="border-top:4px solid ${g.theme.accent};">
                        <div class="pp-nurse-head" style="background:${g.theme.soft};">
                          <div class="pp-nurse-id">
                            <div class="pp-avatar" style="background:${g.theme.accent};">${esc(getInitials(g.nurseName))}</div>
                            <div style="min-width:0;">
                              <div class="pp-nurse-name">${esc(g.nurseName.toUpperCase())}</div>
                              <div class="pp-nurse-meta">
                                <span style="font-weight:700;color:${g.theme.text};">PJ #${idx + 1}</span>
                                <span>•</span>
                                <span>${esc(g.rangeLabel)}</span>
                              </div>
                            </div>
                          </div>
                          <div class="pp-card-actions">
                            <button type="button" class="pp-icon-btn" data-pp-move="${idx}:-1" title="Geser ke atas (tukar blok bed)" ${idx === 0 ? 'disabled' : ''}>↑</button>
                            <button type="button" class="pp-icon-btn" data-pp-move="${idx}:1" title="Geser ke bawah (tukar blok bed)" ${idx === groups.length - 1 ? 'disabled' : ''}>↓</button>
                            <button type="button" class="pp-icon-btn danger" data-pp-remove="${esc(g.nurseId)}" title="Hapus dari daftar PJ Pagi (mis. tukar dinas/izin)">✕</button>
                          </div>
                        </div>

                        <div class="pp-nurse-body">
                          ${g.rooms
                            .map((rm) => {
                              if (rm.isIsolation) {
                                const isoOcc = occMap.ISOLASI;
                                const isoTitle = isoOcc ? `ISOLASI: ${isoOcc.label}` : 'Bed Isolasi';
                                return `
                                  <div class="pp-room-group" style="border-color:rgba(217,119,6,0.35);background:rgba(245,158,11,0.07);">
                                    <span class="pp-room-title" style="color:#b45309;">Isolasi</span>
                                    <div class="pp-bed-chips">
                                      <span class="pp-bed-chip iso${isoOcc && isoOcc.occupied ? ' occupied' : ''}" title="${esc(isoTitle)}">
                                        <span class="dot"></span>ISOLASI
                                      </span>
                                    </div>
                                  </div>`;
                              }
                              return `
                                <div class="pp-room-group">
                                  <span class="pp-room-title">${esc(rm.roomLabel)}</span>
                                  <div class="pp-bed-chips">
                                    ${rm.beds
                                      .map((b) => {
                                        const info = occMap[b.id];
                                        const occCls = info && info.occupied ? ' occupied' : '';
                                        const title = info
                                          ? `${b.label} — ${info.label}${info.dpjp ? ' (' + info.dpjp + ')' : ''}`
                                          : b.label;
                                        return `<span class="pp-bed-chip${occCls}" title="${esc(title)}"><span class="dot"></span>${esc(b.id)}</span>`;
                                      })
                                      .join('')}
                                  </div>
                                </div>`;
                            })
                            .join('')}
                        </div>

                        <div class="pp-card-swap-bar">
                          <span class="pp-swap-badge" title="Ganti petugas jika bertukar shift atau digantikan">🔄 Ganti / Tukar</span>
                          <select class="pp-swap-select" data-pp-swap-idx="${idx}" aria-label="Ganti atau tukar petugas untuk ${esc(g.nurseName)}">
                            <option value="">-- Ganti dengan perawat lain --</option>
                            ${
                              addableStaff.length
                                ? `<optgroup label="Digantikan / Tukar Shift (Petugas Lain)">
                                    ${addableStaff
                                      .map((s) => {
                                        const sh = s.shifts[dayNum - 1] || '-';
                                        return `<option value="replace:${esc(s.id)}">${esc(s.shortName)} (Jadwal: ${esc(sh)})</option>`;
                                      })
                                      .join('')}
                                  </optgroup>`
                                : ''
                            }
                            ${
                              groups.length > 1
                                ? `<optgroup label="Tukar Blok Bed dengan PJ Pagi Lain">
                                    ${groups
                                      .filter((other) => other.index !== idx)
                                      .map((other) => `<option value="swap:${other.index}">⇄ Tukar dengan PJ #${other.index + 1} (${esc(other.nurseName)})</option>`)
                                      .join('')}
                                  </optgroup>`
                                : ''
                            }
                          </select>
                        </div>

                        <div class="pp-nurse-foot">
                          <strong>Jumlah: ${esc(g.countLabel)}</strong>
                          <span>${occCount !== null ? `🟢 ${occCount}/${g.beds.length} bed terisi` : '41 TT • Ruang Kakap'}</span>
                        </div>
                      </div>`;
                  })
                  .join('')
              : `<div class="analytics-card" style="padding:24px;text-align:center;grid-column:1/-1;">Belum ada perawat pelaksana Shift Pagi dipilih. Tambahkan petugas di bawah.</div>`
          }
        </div>

        <!-- TAMBAH & PENGURANGAN PETUGAS PAGI -->
        <div class="pp-manage-grid">
          <div class="pp-add-bar">
            <span style="font-size:0.82rem;font-weight:700;color:var(--text-primary);width:100%;">➕ Tukar Dinas / Tambah Petugas Pagi:</span>
            <select id="ppAddNurseSelect" class="pp-date-select" style="font-size:0.82rem;padding:6px 10px;flex:1;min-width:190px;">
              <option value="">-- Pilih perawat untuk ditambahkan --</option>
              ${addableStaff
                .map((s) => {
                  const sh = s.shifts[dayNum - 1] || '-';
                  return `<option value="${s.id}">${esc(s.shortName)} (Jadwal: ${esc(sh)})</option>`;
                })
                .join('')}
            </select>
            <button type="button" class="btn btn-primary btn-sm" id="ppAddNurseBtn">Tambah ke PJ Pagi</button>
          </div>

          <div class="pp-add-bar pp-remove-bar">
            <span style="font-size:0.82rem;font-weight:700;color:#b91c1c;width:100%;">➖ Pengurangan / Izin Petugas Pagi:</span>
            <select id="ppRemoveNurseSelect" class="pp-date-select" style="font-size:0.82rem;padding:6px 10px;flex:1;min-width:190px;" ${groups.length === 0 ? 'disabled' : ''}>
              <option value="">-- Pilih perawat untuk dikurangi --</option>
              ${groups
                .map((g, idx) => `<option value="${esc(g.nurseId)}">PJ #${idx + 1} • ${esc(g.nurseName)} (${esc(g.countLabel)})</option>`)
                .join('')}
            </select>
            <button type="button" class="btn btn-secondary btn-sm" id="ppRemoveNurseBtn" style="color:#dc2626;border-color:#fca5a5;font-weight:700;" ${groups.length === 0 ? 'disabled' : ''}>Kurangi dari PJ Pagi</button>
          </div>
        </div>
        <div class="pp-manage-status">
          <span>${assignment.isCustomized ? '✏️ Menggunakan penyesuaian manual untuk tanggal ini (tersimpan otomatis).' : '✅ Sesuai jadwal dinas resmi Desember 2026.'}</span>
          <span>Pembagian 41 bed otomatis dihitung ulang setiap ada penambahan atau pengurangan petugas.</span>
        </div>

        ${
          state.showWaPreview
            ? `
            <div class="pp-reminder-card">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                <strong style="font-size:0.92rem;">💬 Pratinjau Pesan WhatsApp (${state.waStyle === 'pretty' ? 'Format Rapi per Kamar' : 'Format Detail per Bed'})</strong>
                <button type="button" class="btn btn-primary btn-sm" id="ppCopyWaPreviewBtn">📋 Salin Teks Ini</button>
              </div>
              <textarea class="pp-wa-preview" readonly>${esc(waText)}</textarea>
            </div>`
            : ''
        }

        <!-- PENGINGAT & TANGGUNG JAWAB -->
        <div class="pp-reminder-card">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
            <strong style="font-size:0.95rem;">📌 Pengingat &amp; Tanggung Jawab Shift Pagi</strong>
            <span style="font-size:0.78rem;color:var(--text-muted);">Standar Operasional Ruang Rawat Inap Kakap • RSUD dr. Soedarso</span>
          </div>
          <div class="pp-reminder-grid">
            ${REMINDER_ITEMS.map(
              (item, idx) => `
                <div class="pp-reminder-item">
                  <span class="pp-reminder-num">${idx + 1}</span>
                  <span>${esc(item)}</span>
                </div>`
            ).join('')}
          </div>
        </div>
      </div>
    `;

    bindEvents(container, workdays);
  }

  function bindEvents(container, workdays) {
    const daySelect = document.getElementById('ppDaySelect');
    if (daySelect) {
      daySelect.addEventListener('change', () => {
        state.selectedDay = Number(daySelect.value) || 1;
        render();
      });
    }

    const prevBtn = document.getElementById('ppPrevDayBtn');
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        const idx = workdays.indexOf(state.selectedDay);
        if (idx > 0) {
          state.selectedDay = workdays[idx - 1];
          render();
        }
      });
    }

    const nextBtn = document.getElementById('ppNextDayBtn');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        const idx = workdays.indexOf(state.selectedDay);
        if (idx >= 0 && idx < workdays.length - 1) {
          state.selectedDay = workdays[idx + 1];
          render();
        }
      });
    }

    const nonWorkCb = document.getElementById('ppIncludeNonWork');
    if (nonWorkCb) {
      nonWorkCb.addEventListener('change', () => {
        state.includeNonWorkdays = Boolean(nonWorkCb.checked);
        render();
      });
    }

    const waStyleSel = document.getElementById('ppWaStyleSelect');
    if (waStyleSel) {
      waStyleSel.addEventListener('change', () => {
        state.waStyle = waStyleSel.value === 'detail' ? 'detail' : 'pretty';
        render();
      });
    }

    const togglePreview = document.getElementById('ppToggleWaPreviewBtn');
    if (togglePreview) {
      togglePreview.addEventListener('click', () => {
        state.showWaPreview = !state.showWaPreview;
        render();
      });
    }

    const copyBtn = document.getElementById('ppCopyWaBtn');
    if (copyBtn) copyBtn.addEventListener('click', copyWhatsAppText);

    const copyPreviewBtn = document.getElementById('ppCopyWaPreviewBtn');
    if (copyPreviewBtn) copyPreviewBtn.addEventListener('click', copyWhatsAppText);

    const printBtn = document.getElementById('ppPrintPosterBtn');
    if (printBtn) printBtn.addEventListener('click', printPosterA4);

    const resetBtn = document.getElementById('ppResetDayBtn');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        saveDayOverride(getDayKey(state.selectedDay), null);
        if (typeof window.showToast === 'function') {
          window.showToast('↺ Pembagian dikembalikan ke jadwal dinas resmi.', 'info');
        }
        render();
      });
    }

    const k1Sel = document.getElementById('ppKatim1Select');
    if (k1Sel) {
      k1Sel.addEventListener('change', () => {
        const val = k1Sel.value;
        mutateDayOverride((ov) => {
          ov.pjKatim1Id = val;
          ov.nurseIds = ov.nurseIds.filter((id) => id !== val);
        });
      });
    }

    const k2Sel = document.getElementById('ppKatim2Select');
    if (k2Sel) {
      k2Sel.addEventListener('change', () => {
        const val = k2Sel.value;
        mutateDayOverride((ov) => {
          ov.pjKatim2Id = val;
          ov.nurseIds = ov.nurseIds.filter((id) => id !== val);
        });
      });
    }

    const addBtn = document.getElementById('ppAddNurseBtn');
    const addSel = document.getElementById('ppAddNurseSelect');
    if (addBtn && addSel) {
      addBtn.addEventListener('click', () => {
        const uid = addSel.value;
        if (!uid) return;
        mutateDayOverride((ov) => {
          if (!ov.nurseIds.includes(uid)) ov.nurseIds.push(uid);
        });
      });
    }

    const saveFormasiBtn = document.getElementById('ppSaveFormasiBtn');
    if (saveFormasiBtn) {
      saveFormasiBtn.addEventListener('click', async () => {
        const dayNum = state.selectedDay;
        const month = (state.schedule && state.schedule.month) || '';
        const dateIso = month ? `${month}-${String(dayNum).padStart(2, '0')}` : new Date().toISOString().slice(0, 10);
        const assignment = getActiveAssignment(dayNum);
        const user = (window.KakapPortalAuth && typeof window.KakapPortalAuth.getCurrentUser === 'function')
          ? window.KakapPortalAuth.getCurrentUser()
          : null;
        const now = new Date();
        const utc = now.getTime() + now.getTimezoneOffset() * 60000;
        const wib = new Date(utc + 7 * 3600000);
        const savedAtWib = `${wib.getFullYear()}-${String(wib.getMonth() + 1).padStart(2, '0')}-${String(wib.getDate()).padStart(2, '0')} ${String(wib.getHours()).padStart(2, '0')}:${String(wib.getMinutes()).padStart(2, '0')}:${String(wib.getSeconds()).padStart(2, '0')} WIB`;

        const payload = {
          dateIso,
          shift: 'P',
          pjKatim1Id: assignment.pjKatim1Id || '',
          pjKatim2Id: assignment.pjKatim2Id || '',
          nurseIds: Array.isArray(assignment.nurseIds) ? assignment.nurseIds.slice() : [],
          nurseNames: (assignment.nurseIds || []).map((uid) => {
            const st = getStaffById(uid);
            return st ? st.name : uid;
          }),
          savedBy: user ? (user.shortName || user.name || user.id) : 'Petugas',
          savedAtWib,
        };

        try {
          const raw = JSON.parse(localStorage.getItem('kakap_formasi_shift_v1') || '{}');
          const store = (raw && typeof raw === 'object') ? raw : {};
          store[dateIso] = payload;
          localStorage.setItem('kakap_formasi_shift_v1', JSON.stringify(store));
        } catch (_) {}

        let savedServer = false;
        const host = (window.location && window.location.hostname) || '';
        if (!host.endsWith('github.io') && host !== '') {
          try {
            saveFormasiBtn.disabled = true;
            saveFormasiBtn.textContent = '⏳ Menyimpan...';
            const resp = await fetch('/api/pembagian/save-formasi', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            });
            if (resp.ok) {
              const j = await resp.json();
              savedServer = Boolean(j && j.ok);
            }
          } catch (_) {
          } finally {
            saveFormasiBtn.disabled = false;
            saveFormasiBtn.textContent = '💾 Simpan Formasi';
          }
        }

        if (window.KinerjaDokumentasiModule && typeof window.KinerjaDokumentasiModule.refresh === 'function') {
          try { window.KinerjaDokumentasiModule.refresh(); } catch (_) {}
        }
        if (typeof window.showToast === 'function') {
          window.showToast(
            `✅ Formasi Shift Pagi (${dateIso}) tersimpan (${payload.nurseIds.length} perawat pelaksana${savedServer ? ' • Server & Lokal' : ' • Lokal'}) untuk cek silang dokumentasi SIMRS.`,
            'success'
          );
        }
      });
    }

    const remBtn = document.getElementById('ppRemoveNurseBtn');
    const remSel = document.getElementById('ppRemoveNurseSelect');
    if (remBtn && remSel) {
      remBtn.addEventListener('click', () => {
        const uid = remSel.value;
        if (!uid) return;
        const staffObj = getStaffById(uid);
        mutateDayOverride((ov) => {
          ov.nurseIds = ov.nurseIds.filter((id) => id !== uid);
        });
        if (typeof window.showToast === 'function' && staffObj) {
          window.showToast(`➖ ${staffObj.shortName} dikurangi dari PJ Pagi. Pembagian bed diperbarui otomatis.`, 'info');
        }
      });
    }

    container.querySelectorAll('[data-pp-day]').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.selectedDay = Number(chip.getAttribute('data-pp-day')) || 1;
        render();
      });
    });

    container.querySelectorAll('[data-pp-move]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [idxStr, dirStr] = String(btn.getAttribute('data-pp-move') || '').split(':');
        const idx = Number(idxStr);
        const dir = Number(dirStr);
        const target = idx + dir;
        mutateDayOverride((ov) => {
          if (target < 0 || target >= ov.nurseIds.length) return;
          const tmp = ov.nurseIds[idx];
          ov.nurseIds[idx] = ov.nurseIds[target];
          ov.nurseIds[target] = tmp;
        });
      });
    });

    container.querySelectorAll('[data-pp-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.getAttribute('data-pp-remove');
        mutateDayOverride((ov) => {
          ov.nurseIds = ov.nurseIds.filter((id) => id !== uid);
        });
      });
    });

    container.querySelectorAll('[data-pp-swap-idx]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const val = String(sel.value || '');
        if (!val) return;
        const idx = Number(sel.getAttribute('data-pp-swap-idx'));
        if (val.startsWith('replace:')) {
          const newUid = val.slice('replace:'.length);
          const oldStaff = getStaffById(getActiveAssignment(state.selectedDay).nurseIds[idx]);
          const newStaff = getStaffById(newUid);
          mutateDayOverride((ov) => {
            if (idx >= 0 && idx < ov.nurseIds.length && newUid) {
              ov.nurseIds[idx] = newUid;
            }
          });
          if (typeof window.showToast === 'function' && newStaff) {
            window.showToast(
              `🔄 ${oldStaff ? oldStaff.shortName : 'Petugas'} digantikan oleh ${newStaff.shortName} pada blok bed yang sama.`,
              'success'
            );
          }
        } else if (val.startsWith('swap:')) {
          const otherIdx = Number(val.slice('swap:'.length));
          mutateDayOverride((ov) => {
            if (idx >= 0 && otherIdx >= 0 && idx < ov.nurseIds.length && otherIdx < ov.nurseIds.length) {
              const tmp = ov.nurseIds[idx];
              ov.nurseIds[idx] = ov.nurseIds[otherIdx];
              ov.nurseIds[otherIdx] = tmp;
            }
          });
          if (typeof window.showToast === 'function') {
            window.showToast('⇄ Blok bed antar PJ Pagi berhasil ditukar.', 'info');
          }
        }
      });
    });
  }

  async function loadSchedule(force) {
    if (state.schedule && !force) {
      render();
      return;
    }
    state.loading = true;
    state.error = '';
    render();
    try {
      const res = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json || !Array.isArray(json.staff)) throw new Error('Format jadwal_dinas_data.json tidak valid.');
      state.schedule = json;
      if (!state.initialized) {
        state.selectedDay = pickDefaultDay();
        state.initialized = true;
      }
    } catch (err) {
      state.error = err && err.message ? err.message : 'Gagal memuat jadwal dinas';
    } finally {
      state.loading = false;
      render();
    }
  }

  function init() {
    loadSchedule(false);
  }

  window.PembagianPasienModule = {
    init,
    refresh: () => loadSchedule(true),
    render,
    distributeBeds,
    buildWhatsAppText,
  };
})(window, document);

