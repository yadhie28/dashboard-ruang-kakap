/**
 * Modul "Tugas & PR Pasien" — Dashboard Ruang Kakap
 * RSUD dr. Soedarso Pontianak (Rawat Inap Penyakit Dalam • 41 Bed)
 *
 * PRINSIP:
 * - Sangat sederhana: tambah tugas <= 10 detik (<= 3 ketukan), selesai 1 ketukan + Urungkan.
 * - 100% Data Asli: nol tugas/nama/angka contoh.
 * - Privasi: hanya mengikat ke No. RM & Bed (TANPA nama pasien), dilindungi Mode Klinis (PIN).
 * - Zona waktu selalu WIB (UTC+7) walau jam perangkat berbeda.
 * - Penyimpanan bersama via Google Apps Script (tab PR_Pasien) + antrean offline otomatis.
 */
(function (window) {
  'use strict';

  const PR_VERSION = '2026-11-30-pr-v1';
  const KEY_VERSION = 'kakap_pr_version';
  const KEY_TASKS = 'kakap_pr_tasks_v1';
  const KEY_OUTBOX = 'kakap_pr_outbox_v1';
  const KEY_CHIPS = 'kakap_pr_quick_chips_v1';
  const KEY_SYNC_URL = 'kakap_pr_gas_url_v1';
  const KEY_LAST_SYNC = 'kakap_pr_last_sync_v1';
  const KEY_LAST_CREATOR = 'kakap_pr_last_creator_v1';
  const KEY_SOUND = 'kakap_pr_sound_v1';

  const TASK_TYPES = [
    'Instruksi DPJP',
    'Pemeriksaan penunjang',
    'Konsul',
    'Tindakan keperawatan',
    'Obat/terapi',
    'Edukasi',
    'Administrasi/jaminan',
    'Rencana pulang',
    'Lain-lain'
  ];

  // Tombol cepat umum (kerangka kalimat, BUKAN data pasien; bisa diubah Kepala Ruang setelah PIN)
  const DEFAULT_QUICK_CHIPS = [
    { id: 'qc_lab', label: 'Cek lab ulang', type: 'Pemeriksaan penunjang' },
    { id: 'qc_ekg', label: 'EKG', type: 'Pemeriksaan penunjang' },
    { id: 'qc_rad', label: 'Foto/CT scan/USG', type: 'Pemeriksaan penunjang' },
    { id: 'qc_konsul', label: 'Konsul poli/dokter lain', type: 'Konsul' },
    { id: 'qc_edu', label: 'Edukasi pasien/keluarga', type: 'Edukasi' },
    { id: 'qc_hd', label: 'Persiapan hemodialisa', type: 'Tindakan keperawatan' },
    { id: 'qc_tf', label: 'Persiapan transfusi', type: 'Tindakan keperawatan' },
    { id: 'qc_op', label: 'Persiapan operasi', type: 'Tindakan keperawatan' },
    { id: 'qc_gds', label: 'Monitoring GDS', type: 'Tindakan keperawatan' },
    { id: 'qc_bc', label: 'Balance cairan', type: 'Tindakan keperawatan' },
    { id: 'qc_krs', label: 'Rencana pulang / ACC KRS', type: 'Rencana pulang' },
    { id: 'qc_res', label: 'Resume medis & surat kontrol', type: 'Rencana pulang' },
    { id: 'qc_bpjs', label: 'Urus jaminan (BPJS/SEP)', type: 'Administrasi/jaminan' },
    { id: 'qc_lain', label: 'Lain-lain', type: 'Lain-lain' }
  ];

  const prState = {
    filterStatus: 'belum',       // 'belum' | 'terlambat' | 'hari_ini' | 'shift_ini' | 'semua' | 'selesai'
    filterWing: 'all',           // 'all' | 'Tim I' | 'Tim II'
    filterNurse: 'all',
    filterType: 'all',
    searchQuery: '',
    editingTaskId: null,
    lastSyncError: '',
    isSyncing: false,
    notifiedMap: {},             // cegah spam pengingat untuk tugas yg sama
    undoTimer: null,
    undoSnapshot: null,
    reminderInterval: null,
    syncInterval: null,
    soundEnabled: localStorage.getItem(KEY_SOUND) !== 'off'
  };

  // =========================================================================
  // UTILITAS WAKTU WIB & KEAMANAN
  // =========================================================================
  function esc(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function getWibNow() {
    if (typeof window.getWIBTime === 'function') return window.getWIBTime();
    const now = new Date();
    const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
    return new Date(utc + (7 * 3600000));
  }

  function toWibIso(wibDate) {
    return `${wibDate.getFullYear()}-${pad(wibDate.getMonth() + 1)}-${pad(wibDate.getDate())}T${pad(wibDate.getHours())}:${pad(wibDate.getMinutes())}:00+07:00`;
  }

  function getWibDateStr(wibDate) {
    const d = wibDate || getWibNow();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function getWibTimeStr(wibDate) {
    const d = wibDate || getWibNow();
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function parseIsoToMs(iso) {
    if (!iso) return null;
    const ms = Date.parse(iso);
    return Number.isNaN(ms) ? null : ms;
  }

  function getNowMs() {
    return Date.now();
  }

  // Shift resmi Ruang Kakap: Pagi 07-14, Sore 14-20, Malam 20-07 WIB
  function getCurrentShiftInfo(wib) {
    const d = wib || getWibNow();
    const h = d.getHours();
    if (h >= 7 && h < 14) return { key: 'pagi', label: 'Shift Pagi', startH: 7, endH: 14 };
    if (h >= 14 && h < 20) return { key: 'sore', label: 'Shift Sore', startH: 14, endH: 20 };
    return { key: 'malam', label: 'Shift Malam', startH: 20, endH: 7 };
  }

  function computeDueFromPreset(preset, customVal) {
    const wib = getWibNow();
    const sh = getCurrentShiftInfo(wib);
    const target = new Date(wib.getTime());

    if (preset === 'custom' && customVal) {
      // customVal format: YYYY-MM-DDTHH:MM (dianggap WIB)
      const clean = String(customVal).trim();
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(clean)) {
        const iso = `${clean.slice(0, 16)}:00+07:00`;
        return { dueIso: iso, dueLabel: formatDueShort(iso) };
      }
    }

    if (preset === 'shift_ini') {
      if (sh.key === 'pagi') {
        target.setHours(14, 0, 0, 0);
      } else if (sh.key === 'sore') {
        target.setHours(20, 0, 0, 0);
      } else {
        // Malam: jika >= 20:00 maka akhir shift adalah besok 07:00; jika < 07:00 maka hari ini 07:00
        if (wib.getHours() >= 20) target.setDate(target.getDate() + 1);
        target.setHours(7, 0, 0, 0);
      }
      return { dueIso: toWibIso(target), dueLabel: `Akhir ${sh.label} (${pad(target.getHours())}.00 WIB)` };
    }

    if (preset === 'shift_berikutnya') {
      if (sh.key === 'pagi') {
        target.setHours(20, 0, 0, 0);
        return { dueIso: toWibIso(target), dueLabel: 'Akhir Shift Sore (20.00 WIB)' };
      } else if (sh.key === 'sore') {
        target.setDate(target.getDate() + 1);
        target.setHours(7, 0, 0, 0);
        return { dueIso: toWibIso(target), dueLabel: 'Akhir Shift Malam (07.00 WIB)' };
      } else {
        if (wib.getHours() >= 20) target.setDate(target.getDate() + 1);
        target.setHours(14, 0, 0, 0);
        return { dueIso: toWibIso(target), dueLabel: 'Akhir Shift Pagi (14.00 WIB)' };
      }
    }

    if (preset === 'hari_ini') {
      target.setHours(23, 59, 0, 0);
      return { dueIso: toWibIso(target), dueLabel: 'Hari ini (23.59 WIB)' };
    }

    if (preset === 'besok') {
      target.setDate(target.getDate() + 1);
      target.setHours(14, 0, 0, 0);
      return { dueIso: toWibIso(target), dueLabel: `Besok (${pad(target.getDate())}/${pad(target.getMonth() + 1)} 14.00 WIB)` };
    }

    return computeDueFromPreset('shift_ini');
  }

  function formatDueShort(iso) {
    if (!iso) return '—';
    const ms = parseIsoToMs(iso);
    if (!ms) return iso;
    const d = new Date(ms + 7 * 3600000);
    const dd = pad(d.getUTCDate());
    const mm = pad(d.getUTCMonth() + 1);
    const hh = pad(d.getUTCHours());
    const mi = pad(d.getUTCMinutes());
    const todayWib = getWibDateStr();
    const targetDay = `${d.getUTCFullYear()}-${mm}-${dd}`;
    if (targetDay === todayWib) return `Hari ini ${hh}.${mi} WIB`;
    return `${dd}/${mm} ${hh}.${mi} WIB`;
  }

  function formatWibTimestamp(iso) {
    if (!iso) return '—';
    const ms = parseIsoToMs(iso);
    if (!ms) return iso;
    const d = new Date(ms + 7 * 3600000);
    return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}.${pad(d.getUTCMinutes())} WIB`;
  }

  function isClinicalUnlocked() {
    return Boolean(window.state && window.state.role === 'clinical');
  }

  function requireClinicalPin(onUnlockedMsg) {
    if (isClinicalUnlocked()) return true;
    toast(onUnlockedMsg || 'Fitur ini dilindungi Mode Klinis. Masukkan PIN terlebih dahulu.', 'warning');
    if (typeof window.openPinModal === 'function') window.openPinModal();
    return false;
  }

  function toast(msg, type = 'info') {
    if (typeof window.showToast === 'function') window.showToast(msg, type);
  }

  function normalizeMr(mr) {
    return String(mr || '').replace(/\D/g, '').trim();
  }

  function generateId(prefix = 'PR') {
    const rnd = Math.random().toString(36).slice(2, 7).toUpperCase();
    return `${prefix}-${Date.now()}-${rnd}`;
  }

  // =========================================================================
  // PENYIMPANAN LOKAL + PEMBERSIH VERSI + ANTREAN OFFLINE (OUTBOX)
  // =========================================================================
  function initStorageVersion() {
    try {
      const prev = localStorage.getItem(KEY_VERSION);
      if (prev !== PR_VERSION) {
        // Hanya hapus cache versi lama yang kedaluwarsa, jangan hapus tugas asli
        localStorage.setItem(KEY_VERSION, PR_VERSION);
      }
    } catch (_) {}
  }

  function loadTasks() {
    try {
      const raw = localStorage.getItem(KEY_TASKS);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function saveTasks(list) {
    try {
      localStorage.setItem(KEY_TASKS, JSON.stringify(list));
    } catch (e) {
      console.error('Gagal menyimpan tugas lokal:', e);
    }
  }

  function loadOutbox() {
    try {
      const raw = localStorage.getItem(KEY_OUTBOX);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function saveOutbox(list) {
    try {
      localStorage.setItem(KEY_OUTBOX, JSON.stringify(list));
    } catch (_) {}
  }

  function loadQuickChips() {
    try {
      const raw = localStorage.getItem(KEY_CHIPS);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr) && arr.length > 0) return arr;
      }
    } catch (_) {}
    return DEFAULT_QUICK_CHIPS.map(c => ({ ...c }));
  }

  function saveQuickChips(list) {
    try {
      localStorage.setItem(KEY_CHIPS, JSON.stringify(list));
    } catch (_) {}
  }

  function getSyncUrl() {
    return (localStorage.getItem(KEY_SYNC_URL) || '').trim();
  }

  function setSyncUrl(url) {
    const clean = String(url || '').trim();
    if (!clean) localStorage.removeItem(KEY_SYNC_URL);
    else localStorage.setItem(KEY_SYNC_URL, clean);
  }

  function getLastSyncLabel() {
    return localStorage.getItem(KEY_LAST_SYNC) || '';
  }

  function setLastSyncNow() {
    const hhmm = getWibTimeStr();
    localStorage.setItem(KEY_LAST_SYNC, hhmm);
    return hhmm;
  }

  function isPendingInOutbox(taskId) {
    return loadOutbox().some(op => op.id === taskId || (op.task && op.task.id === taskId));
  }

  function enqueueOutbox(op) {
    const box = loadOutbox();
    // Ganti operasi sebelumnya untuk ID yang sama agar ringkas
    const filtered = box.filter(item => !(item.aksi === op.aksi && item.id === op.id));
    filtered.push({ ...op, queuedAt: Date.now() });
    saveOutbox(filtered);
  }

  // =========================================================================
  // SINKRONISASI BERSAMA (GOOGLE APPS SCRIPT TAB PR_PASIEN)
  // =========================================================================
  async function flushOutbox(showFeedback = false) {
    const url = getSyncUrl();
    const box = loadOutbox();
    if (!url || box.length === 0) return true;
    if (!navigator.onLine) {
      prState.lastSyncError = 'Perangkat sedang offline. Tugas tersimpan sementara dan akan terkirim otomatis saat internet kembali.';
      updateSyncStatusUI();
      return false;
    }

    prState.isSyncing = true;
    updateSyncStatusUI();

    try {
      const upserts = box.filter(o => o.aksi === 'upsert' && o.task).map(o => o.task);
      const deletes = box.filter(o => o.aksi === 'delete' && o.id);
      const chipOps = box.filter(o => o.aksi === 'save_chips' && o.quickChips);

      if (upserts.length > 0) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ aksi: 'upsert', tasks: upserts })
        });
        if (!res.ok) throw new Error('Server sinkronisasi menolak pengiriman');
      }

      for (const del of deletes) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ aksi: 'delete', id: del.id })
        });
        if (!res.ok) throw new Error('Gagal menghapus tugas di server bersama');
      }

      for (const ch of chipOps) {
        await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ aksi: 'save_chips', quickChips: ch.quickChips })
        });
      }

      saveOutbox([]);
      setLastSyncNow();
      prState.lastSyncError = '';
      if (showFeedback) toast('Semua tugas berhasil tersinkron ke penyimpanan bersama!', 'success');
      return true;
    } catch (err) {
      prState.lastSyncError = 'Gagal mengirim ke penyimpanan bersama. Periksa koneksi internet lalu ketuk Coba lagi.';
      if (showFeedback) toast(prState.lastSyncError, 'error');
      return false;
    } finally {
      prState.isSyncing = false;
      updateSyncStatusUI();
      refreshAllViews();
    }
  }

  async function syncFromCloud(showFeedback = false) {
    const url = getSyncUrl();
    if (!url) {
      updateSyncStatusUI();
      return false;
    }
    if (!navigator.onLine) {
      prState.lastSyncError = 'Sedang offline — menampilkan data tersimpan sementara di perangkat.';
      updateSyncStatusUI();
      return false;
    }

    // Kirim dulu antrean lokal agar tidak hilang
    await flushOutbox(false);

    prState.isSyncing = true;
    updateSyncStatusUI();
    try {
      const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('Gagal membaca penyimpanan bersama');
      const data = await res.json();
      if (!data || !data.ok) throw new Error((data && data.message) || 'Respon server tidak valid');

      const remoteTasks = Array.isArray(data.tasks) ? data.tasks : [];
      const localTasks = loadTasks();
      const pendingIds = new Set(loadOutbox().map(o => o.id));
      const deletedPendingIds = new Set(loadOutbox().filter(o => o.aksi === 'delete').map(o => o.id));

      // Gabungkan berdasarkan ID (data terbaru berdasarkan updatedAt menang, antrean lokal tidak ditimpa)
      const byId = {};
      remoteTasks.forEach(t => {
        if (!deletedPendingIds.has(t.id)) byId[t.id] = t;
      });
      localTasks.forEach(lt => {
        if (pendingIds.has(lt.id)) {
          byId[lt.id] = lt;
        } else if (!byId[lt.id]) {
          // Hanya simpan lokal jika belum pernah disinkron; jika sudah dihapus di server, ikuti server
          if (pendingIds.has(lt.id)) byId[lt.id] = lt;
        } else {
          const rMs = parseIsoToMs(byId[lt.id].updatedAt) || 0;
          const lMs = parseIsoToMs(lt.updatedAt) || 0;
          if (lMs > rMs) byId[lt.id] = lt;
        }
      });

      saveTasks(Object.values(byId));

      if (Array.isArray(data.quickChips) && data.quickChips.length > 0 && !loadOutbox().some(o => o.aksi === 'save_chips')) {
        saveQuickChips(data.quickChips);
      }

      setLastSyncNow();
      prState.lastSyncError = '';
      if (showFeedback) toast('Data Tugas & PR Pasien berhasil disinkronkan!', 'success');
      refreshAllViews();
      return true;
    } catch (err) {
      prState.lastSyncError = 'Gagal sinkron dengan penyimpanan bersama. Ketuk "Coba lagi".';
      if (showFeedback) toast(prState.lastSyncError, 'error');
      return false;
    } finally {
      prState.isSyncing = false;
      updateSyncStatusUI();
    }
  }

  // =========================================================================
  // DATA PASIEN, PERAWAT, & DPJP ASLI DARI GOOGLE SHEETS
  // =========================================================================
  function getActivePatients() {
    const d = window.state && window.state.data;
    if (!d) return [];
    const day = d.today || (d.recentDays && d.metadata && d.recentDays[d.metadata.latestDate]);
    if (!day) return [];
    const raw = (Array.isArray(day.patients) && day.patients.length > 0)
      ? day.patients
      : [...(day.tim1 || day.eg2a || []), ...(day.tim2 || day.eg2b || [])];
    return raw.filter(p => p && !p.isEmpty);
  }

  function getActivePatientByMrMap() {
    const map = {};
    getActivePatients().forEach(p => {
      const k = normalizeMr(p.mrNo);
      if (k) {
        const wing = (p.wing && /2|II/i.test(p.wing)) || (p.room && /KAKAP\s*(6|7|8|9|10)\b/i.test(p.room)) ? 'Tim II' : 'Tim I';
        map[k] = {
          mrNo: String(p.mrNo || '').trim(),
          normMr: k,
          bed: String(p.bed || '-').trim(),
          room: String(p.room || '').replace(/\s*\(.*?\)/g, '').trim(),
          wing: wing,
          doctorPrimary: String(p.doctorPrimary || p.doctor || '').trim(),
          isDischargedToday: Boolean(p.isDischargedToday)
        };
      }
    });
    return map;
  }

  function getRealNursesList() {
    const set = new Set();
    const d = window.state && window.state.data;
    if (d && d.metadata && Array.isArray(d.metadata.nurseList)) {
      d.metadata.nurseList.forEach(n => {
        const c = String(n || '').trim();
        if (c.length > 2) set.add(c);
      });
    }
    if (d && d.recentDays) {
      Object.values(d.recentDays).forEach(day => {
        const p = day && day.sensus && day.sensus.perawat;
        if (p) {
          ['pagi', 'sore', 'malam'].forEach(sh => {
            (p[sh] || []).forEach(n => {
              const c = String(n || '').trim();
              if (c.length > 2) set.add(c);
            });
          });
        }
      });
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }

  function getRealDpjpList() {
    const set = new Set();
    getActivePatients().forEach(p => {
      const doc = String(p.doctorPrimary || '').trim();
      if (doc && doc !== '-') set.add(doc);
    });
    const d = window.state && window.state.data;
    if (d && d.analytics && Array.isArray(d.analytics.topDoctors)) {
      d.analytics.topDoctors.forEach(item => {
        const doc = String(item.name || '').trim();
        if (doc && doc !== '-') set.add(doc);
      });
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }

  // =========================================================================
  // EKSTRAKSI OTOMATIS TUGAS & PR DARI CATATAN SHIFT GOOGLE SPREADSHEET
  // =========================================================================
  const SS_ACTION_RULES = [
    { type: 'Rencana pulang', rx: /\b(ACC\s+PULANG|ACC\s+BLPL|ACC\s+KRS|RENCANA\s+PULANG|PULANG\s+HARI\s+INI|RESUME|SURAT\s+KONTROL|OBAT\s+PULANG|EDUKASI\s+PULANG)\b/i },
    { type: 'Konsul', rx: /\b(KONSUL|RABER|RAWAT\s+BERSAMA|JAWABAN\s+KONSUL)\b/i },
    { type: 'Pemeriksaan penunjang', rx: /\b(CEK\s+LAB|LAB\s+ULANG|CEK\s+HB|CEK\s+GDS|CEK\s+DL|CEK\s+DR|CEK\s+ELEKTROLIT|CEK\s+UR|CEK\s+CR|CEK\s+ALBUMIN|CEK\s+KULTUR|CEK\s+AGD|EKG|FOTO\s+THORAX|RO\s+THORAX|CT\s*SCAN|USG|ECHO|MRI|ENDOSKOPI)\b/i },
    { type: 'Tindakan keperawatan', rx: /\b(JADWAL\s+HD|RENCANA\s+HD|PRO\s+HD|HD\s+BESOK|HD\s+HARI\s+INI|HD\s+CITO|PERSIAPAN\s+HD|PASANG\s+CDL|TRANSFUSI|PRC|CROSSMATCH|ORDER\s+DARAH|MINTA\s+DARAH|OPERASI|PRO\s+OP|DEBRIDEMENT|BIOPSI|PUNGSI|WSD|PASANG\s+NGT|PASANG\s+DC|AFF\s+INFUS|AFF\s+DC|RAWAT\s+LUKA|GANTI\s+BALUTAN|BALANCE\s+CAIRAN)\b/i },
    { type: 'Instruksi DPJP', rx: /\b(PR\b|RENCANA|RENC\.?|PLAN\b|ADVIS|ADVICE|INSTRUKSI|PRO\s+|ANTRI|TUNGGU|MENUNGGU|FOLLOW\s*UP|KOREKSI\s+)\b/i },
    { type: 'Administrasi/jaminan', rx: /\b(BPJS|SEP\b|JAMINAN|SURAT\s+RUJUKAN|KRONOLOGIS)\b/i }
  ];
  const SS_DONE_SKIP = /\b(SUDAH\s+SELESAI|SUDAH\s+PULANG|SUDAH\s+DILAKUKAN|SUDAH\s+KELUAR|SUDAH\s+PINDAH|MENINGGAL)\b/i;
  const SS_URGENT_RX = /\b(CITO|SEGERA|URGENT|DARURAT|HARI\s+INI|SEKARANG)\b/i;

  function simpleHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36).toUpperCase();
  }

  function getSpreadsheetPrSummaryMeta() {
    const d = window.state && window.state.data;
    return (d && d.metadata && d.metadata.prSummary) ? d.metadata.prSummary : null;
  }

  function extractSpreadsheetTasks() {
    // Hanya diekstrak saat Mode Klinis terbuka (catatan shift sudah didekripsi dari clinicalVault)
    if (!isClinicalUnlocked()) return [];
    const d = window.state && window.state.data;
    if (!d) return [];
    const latestDate = (d.metadata && d.metadata.latestDate) || getWibDateStr();
    const patients = getActivePatients();
    const { dueIso, dueLabel } = computeDueFromPreset('shift_ini');
    const createdAtIso = (d.metadata && d.metadata.lastUpdatedIso) || toWibIso(getWibNow());
    const extracted = [];

    patients.forEach(p => {
      const normMr = normalizeMr(p.mrNo);
      if (!normMr) return;
      const notesObj = p.notes || {};
      const wing = (p.wing && /2|II/i.test(p.wing)) || (p.room && /KAKAP\s*(6|7|8|9|10)\b/i.test(p.room)) ? 'Tim II' : 'Tim I';
      const seen = new Set();

      const shiftsOrder = [
        { key: 'malam', label: 'Shift Malam' },
        { key: 'sore', label: 'Shift Sore' },
        { key: 'pagi', label: 'Shift Pagi' }
      ];

      shiftsOrder.forEach(sh => {
        const raw = String(notesObj[sh.key] || '');
        if (!raw.trim()) return;
        raw.split(/[\n;]+/).forEach(line => {
          const clean = line.replace(/^[\s\-\*\•\d\.\)]+/, '').trim();
          if (clean.length < 4 || SS_DONE_SKIP.test(clean)) return;
          for (const rule of SS_ACTION_RULES) {
            if (rule.rx.test(clean)) {
              const dedupKey = clean.toLowerCase().replace(/\s+/g, ' ').slice(0, 60);
              if (!seen.has(dedupKey)) {
                seen.add(dedupKey);
                const title = clean.length > 140 ? clean.slice(0, 137) + '...' : clean;
                const id = `SS-${normMr}-${latestDate.replace(/-/g, '')}-${simpleHash(dedupKey)}`;
                extracted.push({
                  id,
                  mrNo: String(p.mrNo || '').trim(),
                  bed: String(p.bed || '-').trim(),
                  wing,
                  title,
                  type: rule.type,
                  priority: SS_URGENT_RX.test(clean) ? 'Segera' : 'Hari ini',
                  dueIso,
                  dueLabel,
                  assignee: 'Perawat jaga shift itu',
                  dpjp: rule.type === 'Instruksi DPJP' ? String(p.doctorPrimary || '').trim() : '',
                  isVerbalOrder: false,
                  tbakConfirmed: false,
                  repeatRule: 'none',
                  repeatUntil: '',
                  notes: '',
                  status: 'Belum',
                  cancelReason: '',
                  createdBy: `Google Sheets (${sh.label})`,
                  createdAt: createdAtIso,
                  completedBy: '',
                  completedAt: '',
                  updatedAt: createdAtIso,
                  source: 'spreadsheet',
                  sourceShift: sh.label
                });
              }
              break;
            }
          }
        });
      });
    });

    return extracted;
  }

  // Enrich tugas dengan lokasi bed terbaru pasien (ikut pindah bed jika No. RM sama)
  // menggabungkan tugas otomatis dari Google Sheets + tugas manual/override status
  function getEnrichedTasks() {
    const manualTasks = loadTasks();
    const ssTasks = extractSpreadsheetTasks();

    // Gabungkan: jika tugas spreadsheet sudah pernah di-override (Selesai/Dibatalkan/Diubah), pakai versi tersimpan
    const byId = {};
    ssTasks.forEach(st => { byId[st.id] = st; });
    manualTasks.forEach(mt => {
      if (byId[mt.id]) {
        byId[mt.id] = { ...byId[mt.id], ...mt, source: 'spreadsheet', sourceShift: byId[mt.id].sourceShift };
      } else {
        byId[mt.id] = mt;
      }
    });
    const tasks = Object.values(byId);

    const activeMap = getActivePatientByMrMap();
    const hasPatientData = Object.keys(activeMap).length > 0;
    const nowMs = getNowMs();

    return tasks.map(t => {
      const normMr = normalizeMr(t.mrNo);
      const activePt = normMr ? activeMap[normMr] : null;
      const dueMs = parseIsoToMs(t.dueIso);
      const isBelum = t.status === 'Belum';
      const isOverdue = Boolean(isBelum && dueMs && dueMs < nowMs);
      const isDueSoon = Boolean(isBelum && dueMs && dueMs >= nowMs && (dueMs - nowMs) <= 60 * 60 * 1000);
      const isDue30Min = Boolean(isBelum && dueMs && dueMs >= nowMs && (dueMs - nowMs) <= 30 * 60 * 1000);

      // Pasien sudah keluar jika data sensus sudah dimuat dan No. RM tidak ada di pasien aktif hari ini (atau ditandai pulang)
      const isPatientDischarged = Boolean(hasPatientData && normMr && (!activePt || activePt.isDischargedToday));
      const currentBed = activePt ? activePt.bed : (t.bed || '-');
      const currentWing = activePt ? activePt.wing : (t.wing || 'Tim I');
      const movedBed = Boolean(activePt && t.bed && activePt.bed !== t.bed);

      return {
        ...t,
        normMr,
        currentBed,
        currentWing,
        movedBed,
        isPatientDischarged,
        isOverdue,
        isDueSoon,
        isDue30Min,
        dueMs,
        pendingSync: isPendingInOutbox(t.id)
      };
    });
  }

  function sortTasks(list) {
    const prioRank = { 'Segera': 0, 'Hari ini': 1, 'Biasa': 2 };
    return [...list].sort((a, b) => {
      // Belum dulu sebelum Selesai/Dibatalkan
      if ((a.status === 'Belum') !== (b.status === 'Belum')) return a.status === 'Belum' ? -1 : 1;
      // Terlambat paling atas
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
      // Prioritas Segera dulu
      const pa = prioRank[a.priority] ?? 1;
      const pb = prioRank[b.priority] ?? 1;
      if (pa !== pb) return pa - pb;
      // Tenggat terdekat
      const da = a.dueMs || Number.MAX_SAFE_INTEGER;
      const db = b.dueMs || Number.MAX_SAFE_INTEGER;
      return da - db;
    });
  }

  // =========================================================================
  // OPERASI CRUD TUGAS (TAMBAH, SELESAI + URUNGKAN, BATALKAN, HAPUS, BERULANG)
  // =========================================================================
  function createNextRecurringTask(task) {
    if (!task.repeatRule || task.repeatRule === 'none') return null;
    const baseMs = parseIsoToMs(task.dueIso) || getNowMs();
    const baseWib = new Date(baseMs + 7 * 3600000);
    const nextWib = new Date(baseWib.getTime());

    if (task.repeatRule === 'shift') {
      const h = nextWib.getUTCHours();
      if (h < 14) {
        nextWib.setUTCHours(20, 0, 0, 0);
      } else if (h < 20) {
        nextWib.setUTCDate(nextWib.getUTCDate() + 1);
        nextWib.setUTCHours(7, 0, 0, 0);
      } else {
        nextWib.setUTCDate(nextWib.getUTCDate() + 1);
        nextWib.setUTCHours(14, 0, 0, 0);
      }
    } else if (task.repeatRule === 'daily') {
      nextWib.setUTCDate(nextWib.getUTCDate() + 1);
    } else {
      return null;
    }

    const nextDateStr = `${nextWib.getUTCFullYear()}-${pad(nextWib.getUTCMonth() + 1)}-${pad(nextWib.getUTCDate())}`;
    if (task.repeatUntil && nextDateStr > task.repeatUntil) {
      return null;
    }

    const nextIso = `${nextDateStr}T${pad(nextWib.getUTCHours())}:${pad(nextWib.getUTCMinutes())}:00+07:00`;
    const nowIso = toWibIso(getWibNow());
    return {
      ...task,
      id: generateId('PR'),
      dueIso: nextIso,
      dueLabel: formatDueShort(nextIso),
      status: 'Belum',
      cancelReason: '',
      completedBy: '',
      completedAt: '',
      createdAt: nowIso,
      updatedAt: nowIso
    };
  }

  async function saveTaskFromForm(ev) {
    if (ev) ev.preventDefault();
    if (!requireClinicalPin('Menambah atau mengubah tugas memerlukan Mode Klinis (PIN).')) return;

    const mrVal = (document.getElementById('prPatientSelect') || {}).value || '';
    const title = ((document.getElementById('prTitleInput') || {}).value || '').trim();
    const type = ((document.getElementById('prTypeSelect') || {}).value || 'Tindakan keperawatan');
    const priority = ((document.getElementById('prPrioritySelect') || {}).value || 'Hari ini');
    const duePreset = ((document.getElementById('prDuePreset') || {}).value || 'shift_ini');
    const dueCustom = ((document.getElementById('prDueCustom') || {}).value || '');
    const assignee = ((document.getElementById('prAssigneeSelect') || {}).value || 'Perawat jaga shift itu');
    const dpjp = ((document.getElementById('prDpjpSelect') || {}).value || '');
    const isVerbalOrder = Boolean((document.getElementById('prVerbalCheck') || {}).checked);
    const tbakConfirmed = Boolean((document.getElementById('prTbakCheck') || {}).checked);
    const repeatRule = ((document.getElementById('prRepeatSelect') || {}).value || 'none');
    const repeatUntil = ((document.getElementById('prRepeatUntil') || {}).value || '');
    const notes = ((document.getElementById('prNotesInput') || {}).value || '').trim();
    let createdBy = ((document.getElementById('prCreatorSelect') || {}).value || '').trim();
    if (createdBy === '__OTHER__') {
      createdBy = ((document.getElementById('prCreatorCustom') || {}).value || '').trim();
    }

    if (!mrVal) return toast('Pilih pasien (No. RM & Bed) terlebih dahulu.', 'warning');
    if (!title) return toast('Isi tugas pendek atau ketuk salah satu Tombol Cepat.', 'warning');
    if (type === 'Instruksi DPJP' && isVerbalOrder && !tbakConfirmed) {
      return toast('Untuk instruksi lisan/telepon, centang konfirmasi baca ulang (TBaK) terlebih dahulu.', 'warning');
    }

    const activeMap = getActivePatientByMrMap();
    const ptInfo = activeMap[normalizeMr(mrVal)] || { mrNo: mrVal, bed: '-', wing: 'Tim I' };
    const { dueIso, dueLabel } = computeDueFromPreset(duePreset, dueCustom);
    const nowIso = toWibIso(getWibNow());

    if (createdBy) localStorage.setItem(KEY_LAST_CREATOR, createdBy);

    const tasks = loadTasks();
    let savedTask;

    if (prState.editingTaskId) {
      const idx = tasks.findIndex(t => t.id === prState.editingTaskId);
      if (idx >= 0) {
        savedTask = {
          ...tasks[idx],
          mrNo: ptInfo.mrNo,
          bed: ptInfo.bed,
          wing: ptInfo.wing,
          title,
          type,
          priority,
          dueIso,
          dueLabel,
          assignee,
          dpjp: type === 'Instruksi DPJP' ? dpjp : '',
          isVerbalOrder: type === 'Instruksi DPJP' ? isVerbalOrder : false,
          tbakConfirmed: (type === 'Instruksi DPJP' && isVerbalOrder) ? tbakConfirmed : false,
          repeatRule,
          repeatUntil: repeatRule === 'daily' ? repeatUntil : '',
          notes,
          updatedAt: nowIso
        };
        tasks[idx] = savedTask;
      }
      prState.editingTaskId = null;
    }

    if (!savedTask) {
      savedTask = {
        id: generateId('PR'),
        mrNo: ptInfo.mrNo,
        bed: ptInfo.bed,
        wing: ptInfo.wing,
        title,
        type,
        priority,
        dueIso,
        dueLabel,
        assignee,
        dpjp: type === 'Instruksi DPJP' ? dpjp : '',
        isVerbalOrder: type === 'Instruksi DPJP' ? isVerbalOrder : false,
        tbakConfirmed: (type === 'Instruksi DPJP' && isVerbalOrder) ? tbakConfirmed : false,
        repeatRule,
        repeatUntil: repeatRule === 'daily' ? repeatUntil : '',
        notes,
        status: 'Belum',
        cancelReason: '',
        createdBy: createdBy || 'Perawat jaga',
        createdAt: nowIso,
        completedBy: '',
        completedAt: '',
        updatedAt: nowIso
      };
      tasks.unshift(savedTask);
    }

    saveTasks(tasks);
    enqueueOutbox({ aksi: 'upsert', id: savedTask.id, task: savedTask });
    closeQuickAddModal();
    refreshAllViews();
    toast(`✅ Tugas disimpan untuk Bed ${savedTask.bed} (No. RM ${savedTask.mrNo}).`, 'success');
    flushOutbox(false);
  }

  function completeTask(taskId) {
    if (!requireClinicalPin('Menyelesaikan tugas memerlukan Mode Klinis (PIN).')) return;
    const tasks = loadTasks();
    let idx = tasks.findIndex(t => t.id === taskId);
    let prevTask = null;

    if (idx >= 0) {
      prevTask = { ...tasks[idx] };
    } else {
      // Tugas berasal otomatis dari Google Sheets -> simpan override status ke daftar lokal/sync
      const ssTask = extractSpreadsheetTasks().find(t => t.id === taskId);
      if (!ssTask) return;
      prevTask = { ...ssTask };
      tasks.unshift(prevTask);
      idx = 0;
    }

    const nowIso = toWibIso(getWibNow());
    const actor = localStorage.getItem(KEY_LAST_CREATOR) || 'Perawat jaga';

    tasks[idx] = {
      ...prevTask,
      status: 'Selesai',
      completedBy: actor,
      completedAt: nowIso,
      updatedAt: nowIso
    };

    const nextRecurring = createNextRecurringTask(prevTask);
    if (nextRecurring) {
      tasks.unshift(nextRecurring);
      enqueueOutbox({ aksi: 'upsert', id: nextRecurring.id, task: nextRecurring });
    }

    saveTasks(tasks);
    enqueueOutbox({ aksi: 'upsert', id: tasks[idx].id, task: tasks[idx] });
    refreshAllViews();

    showUndoBar(
      nextRecurring
        ? `✅ Tugas selesai & jadwal ulang otomatis dibuat (${nextRecurring.dueLabel}).`
        : '✅ Tugas ditandai selesai.',
      { prevTask, spawnedId: nextRecurring ? nextRecurring.id : null }
    );
    flushOutbox(false);
  }

  function undoLastComplete() {
    if (!prState.undoSnapshot) return;
    const { prevTask, spawnedId } = prState.undoSnapshot;
    prState.undoSnapshot = null;
    hideUndoBar();

    let tasks = loadTasks();
    if (spawnedId) {
      tasks = tasks.filter(t => t.id !== spawnedId);
      enqueueOutbox({ aksi: 'delete', id: spawnedId });
    }
    const idx = tasks.findIndex(t => t.id === prevTask.id);
    if (idx >= 0) {
      tasks[idx] = { ...prevTask, updatedAt: toWibIso(getWibNow()) };
      enqueueOutbox({ aksi: 'upsert', id: tasks[idx].id, task: tasks[idx] });
    }
    saveTasks(tasks);
    refreshAllViews();
    toast('↩️ Status tugas dikembalikan ke "Belum".', 'info');
    flushOutbox(false);
  }

  function cancelTask(taskId) {
    if (!requireClinicalPin('Membatalkan tugas memerlukan Mode Klinis (PIN).')) return;
    const reason = prompt('Tulis 1 alasan singkat pembatalan (wajib):');
    if (reason === null) return;
    const cleanReason = reason.trim();
    if (!cleanReason) {
      toast('Alasan pembatalan wajib diisi.', 'warning');
      return;
    }

    const tasks = loadTasks();
    let idx = tasks.findIndex(t => t.id === taskId);
    if (idx < 0) {
      const ssTask = extractSpreadsheetTasks().find(t => t.id === taskId);
      if (!ssTask) return;
      tasks.unshift({ ...ssTask });
      idx = 0;
    }

    const nowIso = toWibIso(getWibNow());
    const actor = localStorage.getItem(KEY_LAST_CREATOR) || 'Perawat jaga';
    tasks[idx] = {
      ...tasks[idx],
      status: 'Dibatalkan',
      cancelReason: cleanReason,
      completedBy: actor,
      completedAt: nowIso,
      updatedAt: nowIso
    };
    saveTasks(tasks);
    enqueueOutbox({ aksi: 'upsert', id: tasks[idx].id, task: tasks[idx] });
    refreshAllViews();
    toast('Tugas ditandai Dibatalkan/Tidak jadi.', 'info');
    flushOutbox(false);
  }

  function closeAllDischargedTasks() {
    if (!requireClinicalPin('Menutup tugas pasien keluar memerlukan Mode Klinis (PIN).')) return;
    const enriched = getEnrichedTasks().filter(t => t.status === 'Belum' && t.isPatientDischarged);
    if (enriched.length === 0) return;
    if (!confirm(`Yakin ingin menutup ${enriched.length} tugas milik pasien yang sudah keluar? Semua akan dicatat dengan alasan "pasien keluar".`)) return;

    const nowIso = toWibIso(getWibNow());
    const actor = localStorage.getItem(KEY_LAST_CREATOR) || 'Perawat jaga';
    const idsToClose = new Set(enriched.map(t => t.id));
    const tasks = loadTasks().map(t => {
      if (!idsToClose.has(t.id)) return t;
      const updated = {
        ...t,
        status: 'Dibatalkan',
        cancelReason: 'pasien keluar',
        completedBy: actor,
        completedAt: nowIso,
        updatedAt: nowIso
      };
      enqueueOutbox({ aksi: 'upsert', id: updated.id, task: updated });
      return updated;
    });

    saveTasks(tasks);
    refreshAllViews();
    toast(`✅ ${enriched.length} tugas pasien keluar berhasil ditutup.`, 'success');
    flushOutbox(false);
  }

  function deleteTask(taskId) {
    if (!requireClinicalPin('Menghapus tugas memerlukan Mode Klinis (PIN).')) return;
    if (!confirm('Yakin ingin menghapus permanen tugas ini? (Disarankan pakai "Batal/Tidak jadi" agar riwayat tetap tersimpan.)')) return;
    const tasks = loadTasks().filter(t => t.id !== taskId);
    saveTasks(tasks);
    enqueueOutbox({ aksi: 'delete', id: taskId });
    refreshAllViews();
    toast('Tugas dihapus.', 'info');
    flushOutbox(false);
  }

  // =========================================================================
  // PENGINGAT, BUNYI PELAN, & NOTIFIKASI BROWSER (POIN D)
  // =========================================================================
  function playGentleBeep() {
    if (!prState.soundEnabled) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch (_) {}
  }

  function toggleSound() {
    prState.soundEnabled = !prState.soundEnabled;
    localStorage.setItem(KEY_SOUND, prState.soundEnabled ? 'on' : 'off');
    updateReminderControlsUI();
    if (prState.soundEnabled) playGentleBeep();
    toast(prState.soundEnabled ? '🔔 Bunyi pengingat pelan AKTIF.' : '🔕 Bunyi pengingat dimatikan.', 'info');
  }

  function requestBrowserNotification() {
    if (!('Notification' in window)) {
      toast('Peramban ini tidak mendukung notifikasi desktop.', 'warning');
      return;
    }
    Notification.requestPermission().then(perm => {
      updateReminderControlsUI();
      if (perm === 'granted') toast('Notifikasi peramban diizinkan.', 'success');
      else toast('Notifikasi peramban tidak diizinkan.', 'info');
    });
  }

  function checkDueReminders() {
    const openTasks = getEnrichedTasks().filter(t => t.status === 'Belum' && !t.isPatientDischarged);
    const overdue = openTasks.filter(t => t.isOverdue);
    const dueSoon = openTasks.filter(t => t.isDueSoon);
    const due30 = openTasks.filter(t => t.isDue30Min);
    const ssMeta = getSpreadsheetPrSummaryMeta();
    const navOpenCount = (!isClinicalUnlocked() && ssMeta && openTasks.length === 0) ? (ssMeta.totalOpen || 0) : openTasks.length;

    renderGlobalReminderBanner(overdue.length, dueSoon.length);
    updateNavBadge(navOpenCount, overdue.length);

    // Pemicu pengingat saat dashboard terbuka (tanpa nama pasien)
    let triggered = false;
    overdue.forEach(t => {
      const k = `ov_${t.id}`;
      if (!prState.notifiedMap[k]) {
        prState.notifiedMap[k] = true;
        triggered = true;
        if ('Notification' in window && Notification.permission === 'granted' && isClinicalUnlocked()) {
          new Notification('⚠️ Tugas Pasien Terlambat — Ruang Kakap', {
            body: `Bed ${t.currentBed} (No. RM ${t.mrNo}): ${t.title}`
          });
        }
      }
    });
    due30.forEach(t => {
      const k = `soon_${t.id}`;
      if (!prState.notifiedMap[k]) {
        prState.notifiedMap[k] = true;
        triggered = true;
        if ('Notification' in window && Notification.permission === 'granted' && isClinicalUnlocked()) {
          new Notification('⏰ Tugas Jatuh Tempo < 30 Menit — Ruang Kakap', {
            body: `Bed ${t.currentBed} (No. RM ${t.mrNo}): ${t.title}`
          });
        }
      }
    });
    if (triggered && (overdue.length > 0 || due30.length > 0)) {
      playGentleBeep();
    }
  }

  function renderGlobalReminderBanner(overdueCount, dueSoonCount) {
    let banner = document.getElementById('globalTaskReminderBanner');
    if (!banner) {
      const mainEl = document.querySelector('main');
      if (!mainEl) return;
      banner = document.createElement('div');
      banner.id = 'globalTaskReminderBanner';
      banner.style.cssText = 'display:none;margin:0 0 12px 0;padding:10px 14px;border-radius:10px;cursor:pointer;font-size:0.86rem;font-weight:700;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;';
      banner.onclick = () => {
        prState.filterStatus = overdueCount > 0 ? 'terlambat' : 'hari_ini';
        openTasksTab();
      };
      mainEl.insertBefore(banner, mainEl.firstChild);
    }

    if (overdueCount === 0 && dueSoonCount === 0) {
      banner.style.display = 'none';
      return;
    }

    const isDanger = overdueCount > 0;
    banner.style.display = 'flex';
    banner.style.background = isDanger ? '#fef2f2' : '#fffbeb';
    banner.style.border = isDanger ? '1.5px solid #ef4444' : '1.5px solid #f59e0b';
    banner.style.color = isDanger ? '#991b1b' : '#92400e';
    banner.innerHTML = `
      <span>${isDanger ? '🚨' : '⏰'} Pengingat Tugas &amp; PR Pasien: <strong>${overdueCount} terlambat</strong> &bull; <strong>${dueSoonCount} jatuh tempo dalam 1 jam</strong></span>
      <span style="text-decoration:underline;font-size:0.8rem;">Ketuk untuk buka daftar ➔</span>
    `;
  }

  function updateNavBadge(openCount, overdueCount) {
    const badge = document.getElementById('navTasksBadge');
    if (!badge) return;
    if (openCount <= 0) {
      badge.style.display = 'none';
      return;
    }
    badge.style.display = 'inline-flex';
    badge.textContent = overdueCount > 0 ? `${openCount} (!${overdueCount})` : `${openCount}`;
    badge.style.background = overdueCount > 0 ? '#dc2626' : '#0284c7';
    badge.style.color = '#fff';
  }

  // =========================================================================
  // TAMPILAN MENU UTAMA "TUGAS & PR PASIEN"
  // =========================================================================
  function openTasksTab() {
    const btn = document.getElementById('btnTabTugasPasien');
    if (btn) btn.click();
    renderMainTasksTab();
  }

  function updateSyncStatusUI() {
    const el = document.getElementById('prSyncStatusText');
    const retryBtn = document.getElementById('prSyncRetryBtn');
    if (!el) return;
    const url = getSyncUrl();
    const outboxLen = loadOutbox().length;
    const last = getLastSyncLabel();

    if (!url) {
      el.innerHTML = `<span style="color:var(--text-muted);">💾 Mode perangkat lokal (belum terhubung link penyimpanan bersama)</span>`;
      if (retryBtn) retryBtn.style.display = 'none';
      return;
    }
    if (prState.isSyncing) {
      el.innerHTML = `<span>⏳ Menyinkronkan dengan penyimpanan bersama...</span>`;
      if (retryBtn) retryBtn.style.display = 'none';
      return;
    }
    if (prState.lastSyncError) {
      el.innerHTML = `<span style="color:#dc2626;font-weight:700;">⚠️ ${esc(prState.lastSyncError)}${outboxLen > 0 ? ` (${outboxLen} menunggu terkirim)` : ''}</span>`;
      if (retryBtn) retryBtn.style.display = 'inline-flex';
      return;
    }
    if (outboxLen > 0) {
      el.innerHTML = `<span style="color:#b45309;font-weight:700;">⏳ ${outboxLen} tugas menunggu terkirim</span>`;
      if (retryBtn) retryBtn.style.display = 'inline-flex';
      return;
    }
    el.innerHTML = `<span style="color:#059669;font-weight:600;">✅ Tersinkron pukul ${esc(last || getWibTimeStr())} WIB</span>`;
    if (retryBtn) retryBtn.style.display = 'none';
  }

  function updateReminderControlsUI() {
    const sndBtn = document.getElementById('prToggleSoundBtn');
    if (sndBtn) sndBtn.textContent = prState.soundEnabled ? '🔔 Bunyi: Aktif' : '🔕 Bunyi: Mati';
    const notifBtn = document.getElementById('prNotifBtn');
    if (notifBtn && 'Notification' in window) {
      if (Notification.permission === 'granted') {
        notifBtn.textContent = '✓ Notifikasi Aktif';
        notifBtn.disabled = true;
      } else {
        notifBtn.textContent = '🔔 Izinkan Notifikasi';
        notifBtn.disabled = false;
      }
    }
  }

  function renderMainTasksTab() {
    const root = document.getElementById('prTasksTabRoot');
    if (!root) return;

    const all = getEnrichedTasks();
    const activeOpen = all.filter(t => t.status === 'Belum' && !t.isPatientDischarged);
    const dischargedOpen = all.filter(t => t.status === 'Belum' && t.isPatientDischarged);
    const overdueCount = activeOpen.filter(t => t.isOverdue).length;
    const todayIso = getWibDateStr();
    const doneTodayCount = all.filter(t => t.status === 'Selesai' && String(t.completedAt || '').startsWith(todayIso)).length;

    const unlocked = isClinicalUnlocked();
    const ssMeta = getSpreadsheetPrSummaryMeta();
    const displayOpenCount = (!unlocked && ssMeta && activeOpen.length === 0) ? (ssMeta.totalOpen || 0) : activeOpen.length;

    // Header + Ringkasan Angka (selalu boleh terlihat)
    let html = `
      <div class="pr-header-card" style="background:var(--bg-card);border:1px solid var(--border-color);border-radius:12px;padding:16px;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;">
          <div>
            <h2 style="margin:0;font-size:1.25rem;">📋 Tugas &amp; PR Pasien Ruang Kakap</h2>
            <p style="margin:4px 0 0 0;font-size:0.82rem;color:var(--text-muted);">Ditarik otomatis dari catatan shift Google Sheets <strong>Laporan_Kakap Nov_2026</strong> + tugas tambahan perawat (per No. RM, tanpa nama pasien &bull; zona waktu WIB).</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="btn btn-primary" style="min-height:42px;font-weight:700;" onclick="KakapTasks.openQuickAddModal()">+ Tambah Tugas</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="KakapTasks.openSyncModal()">☁️ Sinkron Bersama</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="KakapTasks.openChipsManagerModal()">⚡ Atur Tombol Cepat</button>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin-top:14px;">
          <div style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:10px;padding:10px 12px;">
            <div style="font-size:0.75rem;color:var(--text-muted);font-weight:600;">BELUM SELESAI</div>
            <div style="font-size:1.6rem;font-weight:800;color:#0284c7;">${displayOpenCount}</div>
          </div>
          <div style="background:${overdueCount > 0 ? '#fef2f2' : 'var(--bg-surface)'};border:1px solid ${overdueCount > 0 ? '#ef4444' : 'var(--border-color)'};border-radius:10px;padding:10px 12px;">
            <div style="font-size:0.75rem;color:${overdueCount > 0 ? '#991b1b' : 'var(--text-muted)'};font-weight:700;">⚠️ TERLAMBAT</div>
            <div style="font-size:1.6rem;font-weight:800;color:${overdueCount > 0 ? '#dc2626' : 'var(--text-main)'};">${overdueCount}</div>
          </div>
          <div style="background:var(--bg-surface);border:1px solid var(--border-color);border-radius:10px;padding:10px 12px;">
            <div style="font-size:0.75rem;color:var(--text-muted);font-weight:600;">SELESAI HARI INI</div>
            <div style="font-size:1.6rem;font-weight:800;color:#059669;">${doneTodayCount}</div>
          </div>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-top:12px;padding-top:10px;border-top:1px solid var(--border-color);font-size:0.8rem;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span id="prSyncStatusText">Memeriksa sinkronisasi...</span>
            <button type="button" id="prSyncRetryBtn" class="btn btn-xs btn-secondary" style="display:none;" onclick="KakapTasks.syncFromCloud(true)">🔄 Coba lagi</button>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" id="prToggleSoundBtn" class="btn btn-xs btn-secondary" onclick="KakapTasks.toggleSound()"></button>
            <button type="button" id="prNotifBtn" class="btn btn-xs btn-secondary" onclick="KakapTasks.requestBrowserNotification()"></button>
            <button type="button" class="btn btn-xs btn-secondary" onclick="KakapTasks.printShiftTasksPdf()">🖨️ Cetak Shift (PDF)</button>
            <button type="button" class="btn btn-xs btn-secondary" onclick="KakapTasks.exportTasksCsv()">📥 Unduh CSV</button>
          </div>
        </div>
        <div style="margin-top:8px;font-size:0.76rem;color:var(--text-muted);">
          ℹ️ <strong>Catatan jujur:</strong> Pengingat browser tidak dapat berbunyi saat halaman dashboard ditutup; pengingat saat tertutup dibantu ringkasan angka di Laporan Sensus WhatsApp 3 shift.
        </div>
      </div>
    `;

    // Kunci Mode Klinis: isi tugas & nama petugas tersembunyi saat terkunci!
    if (!unlocked) {
      html += `
        <div style="background:var(--bg-card);border:1.5px dashed var(--border-color);border-radius:12px;padding:28px 18px;text-align:center;">
          <div style="font-size:2rem;margin-bottom:8px;">🔒</div>
          <h3 style="margin:0 0 6px 0;">Isi Tugas &amp; PR Pasien Dilindungi Mode Klinis</h3>
          <p style="margin:0 0 14px 0;font-size:0.86rem;color:var(--text-muted);">Untuk menjaga privasi klinis, daftar isi tugas dan nama petugas hanya terbuka setelah memasukkan PIN Mode Klinis.</p>
          <button type="button" class="btn btn-primary" onclick="openPinModal()">🔓 Buka Mode Klinis (PIN)</button>
        </div>
      `;
      root.innerHTML = html;
      updateSyncStatusUI();
      updateReminderControlsUI();
      return;
    }

    // Panel Pasien Sudah Keluar (terpisah, tidak dihapus otomatis)
    if (dischargedOpen.length > 0) {
      html += `
        <div style="background:#fffbeb;border:1.5px solid #f59e0b;border-radius:12px;padding:12px 14px;margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
            <strong style="color:#92400e;">🚪 Pasien sudah keluar, tutup tugas? (${dischargedOpen.length} tugas)</strong>
            <button type="button" class="btn btn-xs btn-primary" style="background:#d97706;border-color:#d97706;" onclick="KakapTasks.closeAllDischargedTasks()">✓ Tutup semua</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${dischargedOpen.map(t => `
              <div style="background:#fff;border:1px solid #fde68a;border-radius:8px;padding:8px 10px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:0.84rem;">
                <div>
                  <strong>No. RM ${esc(t.mrNo)}</strong> (Bed terakhir: ${esc(t.bed)}) &mdash; ${esc(t.title)}
                </div>
                <div style="display:flex;gap:6px;">
                  <button type="button" class="btn btn-xs btn-primary" onclick="KakapTasks.completeTask('${esc(t.id)}')">✓ Selesai</button>
                  <button type="button" class="btn btn-xs btn-secondary" onclick="KakapTasks.cancelTask('${esc(t.id)}')">Tutup</button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    // Filter Bar (mobile-friendly)
    const nurses = getRealNursesList();
    const filterPills = [
      { key: 'belum', label: `Belum Selesai (${activeOpen.length})` },
      { key: 'terlambat', label: `⚠️ Terlambat (${overdueCount})` },
      { key: 'shift_ini', label: 'Shift Ini' },
      { key: 'hari_ini', label: 'Hari Ini' },
      { key: 'semua', label: 'Semua' },
      { key: 'selesai', label: 'Riwayat Selesai' }
    ];

    html += `
      <div style="background:var(--bg-card);border:1px solid var(--border-color);border-radius:12px;padding:12px;margin-bottom:14px;">
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
          ${filterPills.map(fp => `
            <button type="button" class="btn btn-xs ${prState.filterStatus === fp.key ? 'btn-primary' : 'btn-secondary'}" style="min-height:36px;padding:6px 12px;font-weight:700;" onclick="KakapTasks.setFilter('filterStatus','${fp.key}')">${fp.label}</button>
          `).join('')}
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;">
          <select class="form-control" onchange="KakapTasks.setFilter('filterWing', this.value)" style="min-height:38px;">
            <option value="all" ${prState.filterWing === 'all' ? 'selected' : ''}>Semua Tim (I &amp; II)</option>
            <option value="Tim I" ${prState.filterWing === 'Tim I' ? 'selected' : ''}>Tim I (Bed 1–5 &amp; Isolasi)</option>
            <option value="Tim II" ${prState.filterWing === 'Tim II' ? 'selected' : ''}>Tim II (Bed 6–10)</option>
          </select>
          <select class="form-control" onchange="KakapTasks.setFilter('filterNurse', this.value)" style="min-height:38px;">
            <option value="all">Semua Perawat</option>
            <option value="Perawat jaga shift itu" ${prState.filterNurse === 'Perawat jaga shift itu' ? 'selected' : ''}>Perawat jaga shift itu</option>
            ${nurses.map(n => `<option value="${esc(n)}" ${prState.filterNurse === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}
          </select>
          <select class="form-control" onchange="KakapTasks.setFilter('filterType', this.value)" style="min-height:38px;">
            <option value="all">Semua Jenis Tugas</option>
            ${TASK_TYPES.map(tp => `<option value="${esc(tp)}" ${prState.filterType === tp ? 'selected' : ''}>${esc(tp)}</option>`).join('')}
          </select>
          <input type="text" class="form-control" placeholder="Cari No. RM / Bed / tugas..." value="${esc(prState.searchQuery)}" oninput="KakapTasks.setFilter('searchQuery', this.value)" style="min-height:38px;">
        </div>
      </div>
    `;

    // Terapkan filter
    const shNow = getCurrentShiftInfo();
    const curShiftEnd = parseIsoToMs(computeDueFromPreset('shift_ini').dueIso);
    let filtered = all.filter(t => !t.isPatientDischarged || t.status !== 'Belum');

    if (prState.filterStatus === 'belum') filtered = filtered.filter(t => t.status === 'Belum');
    else if (prState.filterStatus === 'terlambat') filtered = filtered.filter(t => t.status === 'Belum' && t.isOverdue);
    else if (prState.filterStatus === 'hari_ini') filtered = filtered.filter(t => t.status === 'Belum' && String(t.dueIso || '').startsWith(todayIso));
    else if (prState.filterStatus === 'shift_ini') filtered = filtered.filter(t => t.status === 'Belum' && t.dueMs && t.dueMs <= curShiftEnd);
    else if (prState.filterStatus === 'selesai') filtered = filtered.filter(t => t.status === 'Selesai' || t.status === 'Dibatalkan');

    if (prState.filterWing !== 'all') filtered = filtered.filter(t => t.currentWing === prState.filterWing);
    if (prState.filterNurse !== 'all') filtered = filtered.filter(t => t.assignee === prState.filterNurse);
    if (prState.filterType !== 'all') filtered = filtered.filter(t => t.type === prState.filterType);
    if (prState.searchQuery.trim()) {
      const q = prState.searchQuery.trim().toLowerCase();
      filtered = filtered.filter(t =>
        String(t.mrNo).toLowerCase().includes(q) ||
        String(t.currentBed).toLowerCase().includes(q) ||
        String(t.title).toLowerCase().includes(q) ||
        String(t.notes || '').toLowerCase().includes(q)
      );
    }

    const sorted = sortTasks(filtered);

    if (sorted.length === 0) {
      html += `
        <div style="background:var(--bg-card);border:1px solid var(--border-color);border-radius:12px;padding:30px 16px;text-align:center;color:var(--text-muted);">
          <div style="font-size:1.8rem;margin-bottom:6px;">✨</div>
          <strong>Belum ada tugas</strong>
          <p style="margin:4px 0 12px 0;font-size:0.84rem;">Belum ada tugas yang cocok dengan filter ini.</p>
          <button type="button" class="btn btn-primary btn-sm" onclick="KakapTasks.openQuickAddModal()">+ Tambah Tugas Sekarang</button>
        </div>
      `;
    } else {
      html += `<div style="display:flex;flex-direction:column;gap:10px;">${sorted.map(renderTaskCardHtml).join('')}</div>`;
    }

    root.innerHTML = html;
    updateSyncStatusUI();
    updateReminderControlsUI();
  }

  function renderTaskCardHtml(t) {
    const isBelum = t.status === 'Belum';
    const borderCol = t.isOverdue ? '#ef4444' : (t.priority === 'Segera' && isBelum ? '#f59e0b' : 'var(--border-color)');
    const prioBadge = t.priority === 'Segera'
      ? '<span style="background:#fee2e2;color:#b91c1c;padding:2px 7px;border-radius:999px;font-size:0.72rem;font-weight:800;">⚡ SEGERA</span>'
      : (t.priority === 'Hari ini'
        ? '<span style="background:#e0f2fe;color:#0369a1;padding:2px 7px;border-radius:999px;font-size:0.72rem;font-weight:700;">Hari ini</span>'
        : '<span style="background:var(--bg-surface);color:var(--text-muted);padding:2px 7px;border-radius:999px;font-size:0.72rem;">Biasa</span>');

    const statusBadge = t.isOverdue
      ? '<span style="background:#dc2626;color:#fff;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:800;">⚠️ TERLAMBAT</span>'
      : (t.status === 'Selesai'
        ? '<span style="background:#d1fae5;color:#065f46;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:700;">✓ Selesai</span>'
        : (t.status === 'Dibatalkan'
          ? '<span style="background:#f3f4f6;color:#4b5563;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:700;">✕ Dibatalkan</span>'
          : ''));

    return `
      <div style="background:var(--bg-card);border:1.5px solid ${borderCol};border-radius:12px;padding:12px 14px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span style="background:#0f172a;color:#fff;padding:3px 9px;border-radius:6px;font-size:0.76rem;font-weight:800;">BED ${esc(t.currentBed)}</span>
            <span style="font-size:0.78rem;font-weight:700;color:var(--text-muted);">No. RM: ${esc(t.mrNo)} &bull; ${esc(t.currentWing)}</span>
            ${t.movedBed ? `<span style="font-size:0.7rem;background:#e0e7ff;color:#3730a3;padding:2px 6px;border-radius:4px;">↪ Pindah dari Bed ${esc(t.bed)}</span>` : ''}
            ${prioBadge}
            ${statusBadge}
            ${t.source === 'spreadsheet' ? `<span style="background:#ecfdf5;color:#047857;padding:2px 7px;border-radius:999px;font-size:0.7rem;font-weight:700;">📊 Google Sheets${t.sourceShift ? ' • ' + esc(t.sourceShift) : ''}</span>` : '<span style="background:#f1f5f9;color:#475569;padding:2px 7px;border-radius:999px;font-size:0.7rem;font-weight:600;">✏️ Manual</span>'}
            ${t.pendingSync ? '<span style="background:#fef3c7;color:#92400e;padding:2px 7px;border-radius:999px;font-size:0.7rem;font-weight:700;">⏳ Menunggu terkirim</span>' : ''}
          </div>
          <span style="font-size:0.76rem;font-weight:700;color:${t.isOverdue ? '#dc2626' : 'var(--text-muted)'};">⏰ ${esc(formatDueShort(t.dueIso))}</span>
        </div>

        <div style="margin:8px 0 6px 0;font-size:0.98rem;font-weight:700;color:var(--text-main);${!isBelum ? 'text-decoration:line-through;opacity:0.75;' : ''}">
          ${esc(t.title)}
        </div>

        <div style="display:flex;gap:10px;flex-wrap:wrap;font-size:0.78rem;color:var(--text-muted);">
          <span>🏷️ ${esc(t.type)}</span>
          <span>👩‍⚕️ PJ: <strong>${esc(t.assignee)}</strong></span>
          ${t.dpjp ? `<span>🩺 DPJP: <strong>${esc(t.dpjp)}</strong>${t.isVerbalOrder ? (t.tbakConfirmed ? ' (TBaK ✓)' : ' (Lisan)') : ''}</span>` : ''}
          ${t.repeatRule && t.repeatRule !== 'none' ? `<span>🔁 Ulang: ${t.repeatRule === 'shift' ? 'Tiap shift' : `Tiap hari${t.repeatUntil ? ' s/d ' + esc(t.repeatUntil) : ''}`}</span>` : ''}
        </div>

        ${t.notes ? `<div style="margin-top:6px;padding:6px 8px;border-radius:6px;background:var(--bg-surface);font-size:0.8rem;">📝 ${esc(t.notes)}</div>` : ''}
        ${t.cancelReason ? `<div style="margin-top:6px;font-size:0.78rem;color:#6b7280;">Alasan batal: <em>${esc(t.cancelReason)}</em></div>` : ''}

        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-top:10px;padding-top:8px;border-top:1px solid var(--border-color);">
          <span style="font-size:0.72rem;color:var(--text-muted);">
            Dibuat: ${esc(t.createdBy || '-')} (${esc(formatWibTimestamp(t.createdAt))})
            ${t.completedAt ? ` &bull; ${t.status}: ${esc(t.completedBy || '-')} (${esc(formatWibTimestamp(t.completedAt))})` : ''}
          </span>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${isBelum ? `
              <button type="button" class="btn btn-primary btn-xs" style="min-height:36px;padding:6px 14px;font-weight:800;" onclick="KakapTasks.completeTask('${esc(t.id)}')">✓ Selesai</button>
              <button type="button" class="btn btn-secondary btn-xs" style="min-height:36px;" onclick="KakapTasks.openQuickAddModal({ editId: '${esc(t.id)}' })">✏️ Ubah</button>
              <button type="button" class="btn btn-secondary btn-xs" style="min-height:36px;" onclick="KakapTasks.cancelTask('${esc(t.id)}')">✕ Batal</button>
            ` : ''}
            <button type="button" class="btn btn-secondary btn-xs" style="min-height:36px;color:#dc2626;" onclick="KakapTasks.deleteTask('${esc(t.id)}')" title="Hapus permanen (PIN)">🗑️</button>
          </div>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // MODAL TAMBAH / UBAH TUGAS CEPAT (<= 10 DETIK, <= 3 KETUKAN)
  // =========================================================================
  function ensureModalsExist() {
    if (document.getElementById('prQuickAddModal')) return;

    const container = document.createElement('div');
    container.innerHTML = `
      <!-- MODAL TAMBAH / UBAH TUGAS CEPAT -->
      <div class="modal-overlay" id="prQuickAddModal" style="display:none;z-index:1060;" role="dialog" aria-modal="true">
        <div class="modal-dialog modal-dialog-md" style="max-width:560px;width:95%;">
          <div class="modal-header">
            <h2 id="prQuickAddTitle" class="modal-title" style="font-size:1.1rem;margin:0;">+ Tambah Tugas &amp; PR Pasien</h2>
            <button type="button" class="modal-close-btn" onclick="KakapTasks.closeQuickAddModal()">&times;</button>
          </div>
          <form id="prQuickAddForm" onsubmit="KakapTasks.saveTaskFromForm(event)" style="padding:14px 16px;max-height:78vh;overflow-y:auto;">
            <div style="margin-bottom:10px;">
              <label style="display:block;font-size:0.78rem;font-weight:700;margin-bottom:4px;">1. Pasien (No. RM &amp; Bed — tanpa nama) *</label>
              <select id="prPatientSelect" class="form-control" required style="min-height:42px;font-weight:600;"></select>
            </div>

            <div style="margin-bottom:10px;">
              <label style="display:block;font-size:0.78rem;font-weight:700;margin-bottom:4px;">2. Ketuk Tombol Cepat atau ketik tugas singkat *</label>
              <div id="prQuickChipsContainer" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;"></div>
              <input type="text" id="prTitleInput" class="form-control" required maxlength="140" placeholder="Tulis 1 baris tugas singkat..." style="min-height:42px;">
              <div style="font-size:0.73rem;color:#b45309;margin-top:3px;font-weight:600;">⚠️ Jangan tulis nama pasien.</div>
            </div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
              <div>
                <label style="display:block;font-size:0.76rem;font-weight:700;margin-bottom:3px;">Jenis</label>
                <select id="prTypeSelect" class="form-control" onchange="KakapTasks.onTypeChange()" style="min-height:40px;">
                  ${TASK_TYPES.map(tp => `<option value="${esc(tp)}">${esc(tp)}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="display:block;font-size:0.76rem;font-weight:700;margin-bottom:3px;">Prioritas</label>
                <select id="prPrioritySelect" class="form-control" style="min-height:40px;">
                  <option value="Segera">⚡ Segera</option>
                  <option value="Hari ini" selected>Hari ini</option>
                  <option value="Biasa">Biasa</option>
                </select>
              </div>
            </div>

            <div id="prDpjpBox" style="display:none;background:var(--bg-surface);border:1px solid var(--border-color);border-radius:8px;padding:10px;margin-bottom:10px;">
              <label style="display:block;font-size:0.76rem;font-weight:700;margin-bottom:4px;">DPJP Pemberi Instruksi</label>
              <select id="prDpjpSelect" class="form-control" style="min-height:38px;margin-bottom:8px;"></select>
              <label style="display:flex;align-items:center;gap:8px;font-size:0.8rem;cursor:pointer;">
                <input type="checkbox" id="prVerbalCheck" onchange="KakapTasks.onVerbalToggle()">
                <span>Ini instruksi lisan / lewat telepon</span>
              </label>
              <label id="prTbakRow" style="display:none;align-items:center;gap:8px;font-size:0.8rem;margin-top:6px;padding:6px 8px;border-radius:6px;background:#fef3c7;color:#92400e;font-weight:700;cursor:pointer;">
                <input type="checkbox" id="prTbakCheck">
                <span>Instruksi lisan/telepon sudah dibaca ulang &amp; dikonfirmasi (TBaK)</span>
              </label>
            </div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
              <div>
                <label style="display:block;font-size:0.76rem;font-weight:700;margin-bottom:3px;">Tenggat (WIB)</label>
                <select id="prDuePreset" class="form-control" onchange="KakapTasks.onDuePresetChange()" style="min-height:40px;">
                  <option value="shift_ini" selected>Akhir shift ini</option>
                  <option value="shift_berikutnya">Akhir shift berikutnya</option>
                  <option value="hari_ini">Hari ini (23.59 WIB)</option>
                  <option value="besok">Besok (14.00 WIB)</option>
                  <option value="custom">Pilih tanggal &amp; jam...</option>
                </select>
                <input type="datetime-local" id="prDueCustom" class="form-control" style="display:none;margin-top:6px;min-height:38px;">
              </div>
              <div>
                <label style="display:block;font-size:0.76rem;font-weight:700;margin-bottom:3px;">Penanggung Jawab</label>
                <select id="prAssigneeSelect" class="form-control" style="min-height:40px;"></select>
              </div>
            </div>

            <details style="margin-bottom:12px;background:var(--bg-surface);border:1px solid var(--border-color);border-radius:8px;padding:8px 10px;">
              <summary style="cursor:pointer;font-size:0.8rem;font-weight:700;">Opsi tambahan (pengulangan, pembuat, catatan)</summary>
              <div style="margin-top:8px;display:flex;flex-direction:column;gap:8px;">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                  <div>
                    <label style="display:block;font-size:0.74rem;font-weight:700;margin-bottom:3px;">Ulangi otomatis</label>
                    <select id="prRepeatSelect" class="form-control" onchange="KakapTasks.onRepeatChange()" style="min-height:38px;">
                      <option value="none" selected>Tidak berulang</option>
                      <option value="shift">Tiap shift</option>
                      <option value="daily">Tiap hari sampai tanggal...</option>
                    </select>
                  </div>
                  <div id="prRepeatUntilWrap" style="display:none;">
                    <label style="display:block;font-size:0.74rem;font-weight:700;margin-bottom:3px;">Sampai tanggal</label>
                    <input type="date" id="prRepeatUntil" class="form-control" style="min-height:38px;">
                  </div>
                </div>
                <div>
                  <label style="display:block;font-size:0.74rem;font-weight:700;margin-bottom:3px;">Dibuat oleh (Perawat)</label>
                  <select id="prCreatorSelect" class="form-control" onchange="KakapTasks.onCreatorChange()" style="min-height:38px;"></select>
                  <input type="text" id="prCreatorCustom" class="form-control" placeholder="Ketik nama perawat..." style="display:none;margin-top:6px;min-height:38px;">
                </div>
                <div>
                  <label style="display:block;font-size:0.74rem;font-weight:700;margin-bottom:3px;">Catatan singkat (opsional — jangan tulis nama pasien)</label>
                  <textarea id="prNotesInput" class="form-control" rows="2" placeholder="Catatan tambahan singkat..."></textarea>
                </div>
              </div>
            </details>

            <div style="display:flex;justify-content:flex-end;gap:8px;">
              <button type="button" class="btn btn-secondary" style="min-height:42px;" onclick="KakapTasks.closeQuickAddModal()">Batal</button>
              <button type="submit" class="btn btn-primary" style="min-height:42px;font-weight:800;padding:0 20px;">💾 Simpan Tugas</button>
            </div>
          </form>
        </div>
      </div>

      <!-- MODAL PENGATURAN SINKRONISASI BERSAMA -->
      <div class="modal-overlay" id="prSyncModal" style="display:none;z-index:1060;" role="dialog" aria-modal="true">
        <div class="modal-dialog modal-dialog-md" style="max-width:520px;width:95%;">
          <div class="modal-header">
            <h2 class="modal-title" style="font-size:1.1rem;margin:0;">☁️ Sinkronisasi Bersama (Semua HP &amp; Komputer)</h2>
            <button type="button" class="modal-close-btn" onclick="KakapTasks.closeSyncModal()">&times;</button>
          </div>
          <div style="padding:14px 16px;font-size:0.84rem;">
            <p style="margin:0 0 10px 0;color:var(--text-muted);">
              Tempel URL <strong>Google Apps Script Web App</strong> (berakhiran <code>/exec</code>) dari skrip <code>PR_Pasien.gs</code> agar semua HP &amp; komputer perawat Ruang Kakap melihat daftar tugas yang sama. Data disimpan di tab <strong>PR_Pasien</strong> (hanya No. RM &amp; Bed, tanpa nama pasien).
            </p>
            <label style="display:block;font-weight:700;margin-bottom:4px;">URL Web App Penyimpanan Bersama:</label>
            <input type="url" id="prSyncUrlInput" class="form-control" placeholder="https://script.google.com/macros/s/.../exec" style="min-height:40px;margin-bottom:10px;">
            <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-secondary btn-sm" onclick="KakapTasks.closeSyncModal()">Tutup</button>
              <button type="button" class="btn btn-primary btn-sm" onclick="KakapTasks.saveSyncUrlFromModal()">💾 Simpan &amp; Sinkron Sekarang</button>
            </div>
          </div>
        </div>
      </div>

      <!-- MODAL ATUR TOMBOL CEPAT (KEPALA RUANG / PIN) -->
      <div class="modal-overlay" id="prChipsModal" style="display:none;z-index:1060;" role="dialog" aria-modal="true">
        <div class="modal-dialog modal-dialog-md" style="max-width:540px;width:95%;">
          <div class="modal-header">
            <h2 class="modal-title" style="font-size:1.1rem;margin:0;">⚡ Atur Tombol Cepat Tugas (Kepala Ruang)</h2>
            <button type="button" class="modal-close-btn" onclick="KakapTasks.closeChipsManagerModal()">&times;</button>
          </div>
          <div style="padding:14px 16px;max-height:75vh;overflow-y:auto;">
            <div style="display:flex;gap:6px;margin-bottom:12px;flex-wrap:wrap;">
              <input type="text" id="prNewChipLabel" class="form-control" placeholder="Nama tombol cepat baru..." style="flex:1;min-width:160px;min-height:38px;">
              <select id="prNewChipType" class="form-control" style="width:170px;min-height:38px;">
                ${TASK_TYPES.map(tp => `<option value="${esc(tp)}">${esc(tp)}</option>`).join('')}
              </select>
              <button type="button" class="btn btn-primary btn-sm" onclick="KakapTasks.addQuickChip()">+ Tambah</button>
            </div>
            <div id="prChipsManageList" style="display:flex;flex-direction:column;gap:6px;"></div>
            <div style="display:flex;justify-content:space-between;margin-top:12px;">
              <button type="button" class="btn btn-secondary btn-xs" onclick="KakapTasks.resetQuickChips()">Kembalikan Bawaan</button>
              <button type="button" class="btn btn-primary btn-sm" onclick="KakapTasks.closeChipsManagerModal()">Selesai</button>
            </div>
          </div>
        </div>
      </div>

      <!-- FLOATING UNDO BAR -->
      <div id="prUndoBar" style="display:none;position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:2000;background:#0f172a;color:#fff;padding:10px 16px;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,0.3);align-items:center;gap:12px;font-size:0.86rem;max-width:92vw;">
        <span id="prUndoText"></span>
        <button type="button" class="btn btn-xs btn-primary" style="font-weight:800;" onclick="KakapTasks.undoLastComplete()">↩️ Urungkan</button>
      </div>
    `;
    document.body.appendChild(container);
  }

  function showUndoBar(text, snapshot) {
    ensureModalsExist();
    prState.undoSnapshot = snapshot;
    const bar = document.getElementById('prUndoBar');
    const txt = document.getElementById('prUndoText');
    if (txt) txt.textContent = text;
    if (bar) bar.style.display = 'flex';
    if (prState.undoTimer) clearTimeout(prState.undoTimer);
    prState.undoTimer = setTimeout(() => {
      prState.undoSnapshot = null;
      hideUndoBar();
    }, 8000);
  }

  function hideUndoBar() {
    const bar = document.getElementById('prUndoBar');
    if (bar) bar.style.display = 'none';
  }

  function openQuickAddModal(opts = {}) {
    if (!requireClinicalPin('Menambah atau mengubah tugas memerlukan Mode Klinis (PIN).')) return;
    ensureModalsExist();

    prState.editingTaskId = opts.editId || null;
    const editTask = prState.editingTaskId ? loadTasks().find(t => t.id === prState.editingTaskId) : null;

    document.getElementById('prQuickAddTitle').textContent = editTask ? '✏️ Ubah Tugas Pasien' : '+ Tambah Tugas & PR Pasien';

    // Populate pasien aktif (No. RM & Bed saja, TANPA nama pasien)
    const ptSel = document.getElementById('prPatientSelect');
    const activePts = getActivePatients();
    let ptHtml = '<option value="">-- Pilih Pasien Dirawat (Bed &amp; No. RM) --</option>';
    activePts.forEach(p => {
      const mr = String(p.mrNo || '').trim();
      if (!mr) return;
      ptHtml += `<option value="${esc(mr)}">Bed ${esc(p.bed)} &bull; No. RM ${esc(mr)}</option>`;
    });
    if (editTask && editTask.mrNo && !activePts.some(p => normalizeMr(p.mrNo) === normalizeMr(editTask.mrNo))) {
      ptHtml += `<option value="${esc(editTask.mrNo)}">Bed ${esc(editTask.bed)} &bull; No. RM ${esc(editTask.mrNo)} (Keluar)</option>`;
    }
    ptSel.innerHTML = ptHtml;
    const targetMr = (editTask && editTask.mrNo) || opts.mrNo || '';
    if (targetMr) {
      const matched = Array.from(ptSel.options).find(o => normalizeMr(o.value) === normalizeMr(targetMr));
      if (matched) ptSel.value = matched.value;
    }

    // Populate tombol cepat
    const chipsBox = document.getElementById('prQuickChipsContainer');
    const chips = loadQuickChips();
    chipsBox.innerHTML = chips.map(c => `
      <button type="button" class="btn btn-xs btn-secondary" style="padding:5px 10px;border-radius:999px;font-size:0.76rem;" onclick="KakapTasks.applyQuickChip('${esc(c.label)}','${esc(c.type)}')">${esc(c.label)}</button>
    `).join('');

    // Populate perawat asli & DPJP asli
    const nurses = getRealNursesList();
    const assSel = document.getElementById('prAssigneeSelect');
    assSel.innerHTML = '<option value="Perawat jaga shift itu">Perawat jaga shift itu</option>' +
      (nurses.length > 0
        ? nurses.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('')
        : '<option value="" disabled>-- Belum ada daftar perawat (Tambah nama) --</option>');

    const crSel = document.getElementById('prCreatorSelect');
    const lastCreator = localStorage.getItem(KEY_LAST_CREATOR) || '';
    crSel.innerHTML = '<option value="">-- Pilih nama pembuat --</option>' +
      nurses.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('') +
      '<option value="__OTHER__">+ Tambah nama...</option>';
    if (lastCreator && nurses.includes(lastCreator)) crSel.value = lastCreator;

    const dpjpSel = document.getElementById('prDpjpSelect');
    const dpjps = getRealDpjpList();
    dpjpSel.innerHTML = '<option value="">-- Pilih DPJP --</option>' +
      dpjps.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('');

    // Isi nilai form
    document.getElementById('prTitleInput').value = editTask ? editTask.title : '';
    document.getElementById('prTypeSelect').value = editTask ? editTask.type : 'Tindakan keperawatan';
    document.getElementById('prPrioritySelect').value = editTask ? editTask.priority : 'Hari ini';
    document.getElementById('prAssigneeSelect').value = editTask ? (editTask.assignee || 'Perawat jaga shift itu') : 'Perawat jaga shift itu';
    document.getElementById('prDpjpSelect').value = editTask ? (editTask.dpjp || '') : '';
    document.getElementById('prVerbalCheck').checked = editTask ? Boolean(editTask.isVerbalOrder) : false;
    document.getElementById('prTbakCheck').checked = editTask ? Boolean(editTask.tbakConfirmed) : false;
    document.getElementById('prRepeatSelect').value = editTask ? (editTask.repeatRule || 'none') : 'none';
    document.getElementById('prRepeatUntil').value = editTask ? (editTask.repeatUntil || '') : '';
    document.getElementById('prNotesInput').value = editTask ? (editTask.notes || '') : '';
    document.getElementById('prDuePreset').value = editTask ? 'custom' : 'shift_ini';
    if (editTask && editTask.dueIso) {
      document.getElementById('prDueCustom').value = editTask.dueIso.slice(0, 16);
    }

    onTypeChange();
    onVerbalToggle();
    onDuePresetChange();
    onRepeatChange();
    onCreatorChange();

    document.getElementById('prQuickAddModal').style.display = 'flex';
  }

  function closeQuickAddModal() {
    const m = document.getElementById('prQuickAddModal');
    if (m) m.style.display = 'none';
    prState.editingTaskId = null;
  }

  function applyQuickChip(label, type) {
    const inp = document.getElementById('prTitleInput');
    const typeSel = document.getElementById('prTypeSelect');
    if (inp) {
      inp.value = label === 'Lain-lain' ? '' : label;
      inp.focus();
    }
    if (typeSel && type) {
      typeSel.value = type;
      onTypeChange();
    }
  }

  function onTypeChange() {
    const type = (document.getElementById('prTypeSelect') || {}).value;
    const box = document.getElementById('prDpjpBox');
    if (box) box.style.display = type === 'Instruksi DPJP' ? 'block' : 'none';
  }

  function onVerbalToggle() {
    const checked = Boolean((document.getElementById('prVerbalCheck') || {}).checked);
    const row = document.getElementById('prTbakRow');
    if (row) row.style.display = checked ? 'flex' : 'none';
  }

  function onDuePresetChange() {
    const v = (document.getElementById('prDuePreset') || {}).value;
    const inp = document.getElementById('prDueCustom');
    if (inp) inp.style.display = v === 'custom' ? 'block' : 'none';
  }

  function onRepeatChange() {
    const v = (document.getElementById('prRepeatSelect') || {}).value;
    const wrap = document.getElementById('prRepeatUntilWrap');
    if (wrap) wrap.style.display = v === 'daily' ? 'block' : 'none';
  }

  function onCreatorChange() {
    const v = (document.getElementById('prCreatorSelect') || {}).value;
    const inp = document.getElementById('prCreatorCustom');
    if (inp) inp.style.display = v === '__OTHER__' ? 'block' : 'none';
  }

  function openSyncModal() {
    if (!requireClinicalPin('Pengaturan sinkronisasi bersama memerlukan Mode Klinis (PIN).')) return;
    ensureModalsExist();
    document.getElementById('prSyncUrlInput').value = getSyncUrl();
    document.getElementById('prSyncModal').style.display = 'flex';
  }

  function closeSyncModal() {
    const m = document.getElementById('prSyncModal');
    if (m) m.style.display = 'none';
  }

  async function saveSyncUrlFromModal() {
    const val = (document.getElementById('prSyncUrlInput') || {}).value || '';
    setSyncUrl(val);
    closeSyncModal();
    if (val.trim()) {
      await syncFromCloud(true);
    } else {
      prState.lastSyncError = '';
      updateSyncStatusUI();
      toast('Link sinkronisasi dihapus (kembali ke mode perangkat lokal).', 'info');
    }
  }

  function openChipsManagerModal() {
    if (!requireClinicalPin('Mengubah tombol cepat memerlukan Mode Klinis (PIN).')) return;
    ensureModalsExist();
    renderChipsManageList();
    document.getElementById('prChipsModal').style.display = 'flex';
  }

  function closeChipsManagerModal() {
    const m = document.getElementById('prChipsModal');
    if (m) m.style.display = 'none';
  }

  function renderChipsManageList() {
    const box = document.getElementById('prChipsManageList');
    if (!box) return;
    const chips = loadQuickChips();
    box.innerHTML = chips.map((c, idx) => `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 10px;border:1px solid var(--border-color);border-radius:8px;font-size:0.84rem;">
        <div><strong>${esc(c.label)}</strong> <span style="color:var(--text-muted);font-size:0.76rem;">(${esc(c.type)})</span></div>
        <button type="button" class="btn btn-xs btn-secondary" style="color:#dc2626;" onclick="KakapTasks.removeQuickChip(${idx})">Hapus</button>
      </div>
    `).join('');
  }

  function addQuickChip() {
    const lbl = ((document.getElementById('prNewChipLabel') || {}).value || '').trim();
    const tp = ((document.getElementById('prNewChipType') || {}).value || 'Lain-lain');
    if (!lbl) return toast('Masukkan nama tombol cepat.', 'warning');
    const chips = loadQuickChips();
    chips.push({ id: generateId('QC'), label: lbl, type: tp });
    saveQuickChips(chips);
    enqueueOutbox({ aksi: 'save_chips', id: 'chips', quickChips: chips });
    document.getElementById('prNewChipLabel').value = '';
    renderChipsManageList();
    flushOutbox(false);
  }

  function removeQuickChip(idx) {
    const chips = loadQuickChips();
    chips.splice(idx, 1);
    saveQuickChips(chips);
    enqueueOutbox({ aksi: 'save_chips', id: 'chips', quickChips: chips });
    renderChipsManageList();
    flushOutbox(false);
  }

  function resetQuickChips() {
    if (!confirm('Yakin mengembalikan 14 tombol cepat bawaan?')) return;
    const chips = DEFAULT_QUICK_CHIPS.map(c => ({ ...c }));
    saveQuickChips(chips);
    enqueueOutbox({ aksi: 'save_chips', id: 'chips', quickChips: chips });
    renderChipsManageList();
    flushOutbox(false);
  }

  // =========================================================================
  // INTEGRASI: DENAH BED, MODAL DETAIL PASIEN, OPERAN JAGA, SBAR, WA, CETAK, CSV
  // =========================================================================
  function getOpenTasksForMr(mrNo) {
    const k = normalizeMr(mrNo);
    if (!k) return [];
    return sortTasks(getEnrichedTasks().filter(t => t.normMr === k && t.status === 'Belum'));
  }

  function getHistoryTasksForMr(mrNo) {
    const k = normalizeMr(mrNo);
    if (!k) return [];
    return getEnrichedTasks().filter(t => t.normMr === k && t.status !== 'Belum');
  }

  // Lencana kecil pada Kartu Bed (saat Mode Klinis terkunci hanya angka & TERLAMBAT!)
  function renderBedBadgeHtml(pt) {
    if (!pt || pt.isEmpty) return '';
    const open = pt.mrNo ? getOpenTasksForMr(pt.mrNo) : [];
    const ssMeta = getSpreadsheetPrSummaryMeta();
    const ssBedCount = (!isClinicalUnlocked() && ssMeta && ssMeta.byBed && pt.bed) ? (ssMeta.byBed[String(pt.bed).trim()] || 0) : 0;
    const count = open.length > 0 ? open.length : ssBedCount;
    const overdue = open.filter(t => t.isOverdue).length;
    const mrEsc = esc(pt.mrNo || '');
    const bedEsc = esc(pt.bed || '');

    if (count === 0) {
      if (!isClinicalUnlocked()) return '';
      return `<button type="button" class="btn btn-xs" style="padding:2px 6px;font-size:0.68rem;border:1px dashed var(--border-color);background:transparent;color:var(--text-muted);" onclick="event.stopPropagation(); KakapTasks.openQuickAddModal({ mrNo: '${mrEsc}', bed: '${bedEsc}' })" title="Tambah Tugas/PR untuk pasien ini">+ PR</button>`;
    }

    const bg = overdue > 0 ? '#dc2626' : '#0284c7';
    const label = overdue > 0 ? `⚠️ ${count} PR (TERLAMBAT)` : `📋 ${count} PR`;
    return `<button type="button" style="border:none;border-radius:999px;padding:2px 8px;font-size:0.68rem;font-weight:800;background:${bg};color:#fff;cursor:pointer;" onclick="event.stopPropagation(); KakapTasks.openPatientTasksFromBed('${mrEsc}')" title="${overdue > 0 ? 'Ada tugas terlambat' : 'Tugas belum selesai'}">${label}</button>`;
  }

  function openPatientTasksFromBed(mrNo) {
    if (!requireClinicalPin('Buka Mode Klinis (PIN) untuk melihat isi tugas pasien ini.')) return;
    prState.filterStatus = 'belum';
    prState.searchQuery = String(mrNo || '');
    openTasksTab();
  }

  // Panel "Tugas pasien ini" di dalam Jendela Detail Pasien
  function renderPatientModalPanel(pt) {
    const panel = document.getElementById('modalPatientTasksPanel');
    if (!panel || !pt) return;
    const open = getOpenTasksForMr(pt.mrNo);
    const hist = getHistoryTasksForMr(pt.mrNo);

    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
        <strong style="font-size:0.9rem;">📋 Tugas &amp; PR Pasien Ini (${open.length} belum selesai)</strong>
        <button type="button" class="btn btn-primary btn-xs" style="font-weight:700;" onclick="KakapTasks.openQuickAddModal({ mrNo: '${esc(pt.mrNo)}', bed: '${esc(pt.bed)}' })">+ Tugas</button>
      </div>
      ${open.length === 0
        ? '<p style="margin:0;font-size:0.8rem;color:var(--text-muted);">Belum ada tugas untuk pasien ini.</p>'
        : `<div style="display:flex;flex-direction:column;gap:6px;">
            ${open.map(t => `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 10px;border-radius:8px;border:1px solid ${t.isOverdue ? '#ef4444' : 'var(--border-color)'};background:var(--bg-surface);font-size:0.82rem;">
                <div>
                  ${t.isOverdue ? '<span style="color:#dc2626;font-weight:800;">⚠️ TERLAMBAT</span> ' : ''}
                  <strong>${esc(t.title)}</strong>
                  <div style="font-size:0.73rem;color:var(--text-muted);">${esc(t.type)} &bull; ⏰ ${esc(formatDueShort(t.dueIso))} &bull; PJ: ${esc(t.assignee)}</div>
                </div>
                <button type="button" class="btn btn-primary btn-xs" onclick="KakapTasks.completeTask('${esc(t.id)}')">✓ Selesai</button>
              </div>
            `).join('')}
          </div>`}
      ${hist.length > 0 ? `
        <details style="margin-top:8px;font-size:0.78rem;color:var(--text-muted);">
          <summary style="cursor:pointer;font-weight:600;">Riwayat selesai / dibatalkan (${hist.length})</summary>
          <div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;">
            ${hist.slice(0, 10).map(h => `<div>• [${esc(h.status)}] ${esc(h.title)} — ${esc(h.completedBy || '-')} (${esc(formatWibTimestamp(h.completedAt))})</div>`).join('')}
          </div>
        </details>
      ` : ''}
    `;
  }

  // Panel di Papan Operan Jaga Shift
  function renderHandoverPanel() {
    const panel = document.getElementById('handoverTasksPanel');
    if (!panel) return;
    const allOpen = sortTasks(getEnrichedTasks().filter(t => t.status === 'Belum' && !t.isPatientDischarged));
    const overdue = allOpen.filter(t => t.isOverdue);

    if (!isClinicalUnlocked()) {
      panel.innerHTML = `
        <div style="background:var(--bg-card);border:1px solid var(--border-color);border-radius:10px;padding:12px 14px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <span>📋 <strong>PR Operan Jaga:</strong> ${allOpen.length} tugas belum selesai (${overdue.length} terlambat). Buka Mode Klinis (PIN) untuk melihat detail.</span>
          <button type="button" class="btn btn-xs btn-primary" onclick="openPinModal()">🔓 Buka PIN</button>
        </div>
      `;
      return;
    }

    panel.innerHTML = `
      <div style="background:var(--bg-card);border:1.5px solid ${overdue.length > 0 ? '#ef4444' : 'var(--border-color)'};border-radius:12px;padding:14px;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
          <div>
            <strong style="font-size:0.95rem;">📋 PR untuk Shift Ini &amp; PR Belum Selesai dari Shift Sebelumnya</strong>
            <div style="font-size:0.78rem;color:var(--text-muted);">${allOpen.length} belum selesai &bull; ${overdue.length} terlambat (otomatis ikut tersalin di Ringkasan Shift &amp; SBAR)</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-primary btn-xs" onclick="KakapTasks.openQuickAddModal()">+ Tugas</button>
            <button type="button" class="btn btn-secondary btn-xs" onclick="KakapTasks.openTasksTab()">Lihat Semua</button>
          </div>
        </div>
        ${allOpen.length === 0
          ? '<p style="margin:0;font-size:0.82rem;color:var(--text-muted);">Belum ada PR yang tertunda untuk diserahterimakan.</p>'
          : `<div style="display:flex;flex-direction:column;gap:6px;">
              ${allOpen.slice(0, 12).map(t => `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 10px;border-radius:8px;background:var(--bg-surface);border-left:3px solid ${t.isOverdue ? '#dc2626' : '#0284c7'};font-size:0.82rem;">
                  <div>
                    <strong>Bed ${esc(t.currentBed)}</strong> (RM ${esc(t.mrNo)}) &mdash;
                    ${t.isOverdue ? '<span style="color:#dc2626;font-weight:800;">[TERLAMBAT]</span> ' : ''}
                    ${esc(t.title)}
                    <span style="color:var(--text-muted);font-size:0.74rem;"> • ⏰ ${esc(formatDueShort(t.dueIso))} • PJ: ${esc(t.assignee)}</span>
                  </div>
                  <button type="button" class="btn btn-primary btn-xs" onclick="KakapTasks.completeTask('${esc(t.id)}')">✓ Selesai</button>
                </div>
              `).join('')}
            </div>`}
      </div>
    `;
  }

  function getSbarRecommendationText(pt) {
    if (!pt || !pt.mrNo) return '';
    const open = getOpenTasksForMr(pt.mrNo);
    if (open.length === 0) return '';
    const lines = open.map((t, i) =>
      `${i + 1}. ${t.isOverdue ? '[TERLAMBAT] ' : ''}${t.title} (${t.type} • Tenggat: ${formatDueShort(t.dueIso)} • PJ: ${t.assignee})`
    );
    return `\nPR / Tugas Belum Selesai:\n${lines.join('\n')}`;
  }

  function getHandoverSummaryText() {
    const open = sortTasks(getEnrichedTasks().filter(t => t.status === 'Belum' && !t.isPatientDischarged));
    if (open.length === 0) return '';
    let out = `\n=====================================================\n`;
    out += `DAFTAR PR / TUGAS BELUM SELESAI (${open.length} TUGAS)\n`;
    out += `=====================================================\n`;
    open.forEach((t, i) => {
      out += `${i + 1}. Bed ${t.currentBed} (RM: ${t.mrNo} | ${t.currentWing}) ${t.isOverdue ? '[TERLAMBAT] ' : ''}- ${t.title} | Tenggat: ${formatDueShort(t.dueIso)} | PJ: ${t.assignee}\n`;
    });
    return out;
  }

  // Ringkasan WA 3 shift: HANYA angka & nomor bed (TANPA nama pasien & TANPA isi tugas!)
  function getWhatsAppSummaryLines() {
    const open = getEnrichedTasks().filter(t => t.status === 'Belum' && !t.isPatientDischarged);
    const ssMeta = getSpreadsheetPrSummaryMeta();

    if (!isClinicalUnlocked() && open.length === 0 && ssMeta) {
      const b1 = (ssMeta.bedsTim1 || []).join(', ');
      const b2 = (ssMeta.bedsTim2 || []).join(', ');
      let txt = `\n📋 *PR / Tugas Pasien Belum Selesai (Google Sheets):*\n`;
      txt += `• Tim I : ${ssMeta.tim1Count || 0} (terlambat: 0)${b1 ? ` [Bed ${b1}]` : ''}\n`;
      txt += `• Tim II: ${ssMeta.tim2Count || 0} (terlambat: 0)${b2 ? ` [Bed ${b2}]` : ''}`;
      return txt;
    }

    const t1 = open.filter(t => t.currentWing === 'Tim I');
    const t2 = open.filter(t => t.currentWing === 'Tim II');
    const t1Ov = t1.filter(t => t.isOverdue).length;
    const t2Ov = t2.filter(t => t.isOverdue).length;
    const beds1 = [...new Set(t1.map(t => t.currentBed))].join(', ');
    const beds2 = [...new Set(t2.map(t => t.currentBed))].join(', ');

    let txt = `\n📋 *PR / Tugas Pasien Belum Selesai:*\n`;
    txt += `• Tim I : ${t1.length} (terlambat: ${t1Ov})${beds1 ? ` [Bed ${beds1}]` : ''}\n`;
    txt += `• Tim II: ${t2.length} (terlambat: ${t2Ov})${beds2 ? ` [Bed ${beds2}]` : ''}`;
    return txt;
  }

  function printShiftTasksPdf() {
    if (!requireClinicalPin('Mencetak daftar tugas memerlukan Mode Klinis (PIN).')) return;
    const open = sortTasks(getEnrichedTasks().filter(t => t.status === 'Belum' && !t.isPatientDischarged));
    const printBox = document.getElementById('printContainer');
    if (!printBox) return;
    const wib = getWibNow();
    const sh = getCurrentShiftInfo(wib);

    printBox.innerHTML = `
      <div style="font-family:Arial,sans-serif;padding:12px;color:#000;">
        <h2 style="margin:0 0 4px 0;font-size:14pt;">DAFTAR TUGAS &amp; PR PASIEN — RUANG KAKAP</h2>
        <div style="font-size:9pt;margin-bottom:10px;">RSUD dr. Soedarso Pontianak &bull; ${sh.label} &bull; Dicetak: ${formatWibTimestamp(toWibIso(wib))} &bull; Tanpa Nama Pasien (UU PDP)</div>
        ${open.length === 0
          ? '<p>Belum ada tugas belum selesai.</p>'
          : `<table style="width:100%;border-collapse:collapse;font-size:9pt;">
              <thead>
                <tr style="background:#f1f5f9;">
                  <th style="border:1px solid #000;padding:5px;">No</th>
                  <th style="border:1px solid #000;padding:5px;">Bed / Tim</th>
                  <th style="border:1px solid #000;padding:5px;">No. RM</th>
                  <th style="border:1px solid #000;padding:5px;">Tugas &amp; PR</th>
                  <th style="border:1px solid #000;padding:5px;">Jenis / Prioritas</th>
                  <th style="border:1px solid #000;padding:5px;">Tenggat (WIB)</th>
                  <th style="border:1px solid #000;padding:5px;">PJ</th>
                  <th style="border:1px solid #000;padding:5px;">Paraf</th>
                </tr>
              </thead>
              <tbody>
                ${open.map((t, idx) => `
                  <tr>
                    <td style="border:1px solid #000;padding:5px;text-align:center;">${idx + 1}</td>
                    <td style="border:1px solid #000;padding:5px;">Bed ${esc(t.currentBed)} (${esc(t.currentWing)})</td>
                    <td style="border:1px solid #000;padding:5px;">${esc(t.mrNo)}</td>
                    <td style="border:1px solid #000;padding:5px;">${t.isOverdue ? '<strong>[TERLAMBAT]</strong> ' : ''}${esc(t.title)}${t.notes ? '<br><em>' + esc(t.notes) + '</em>' : ''}</td>
                    <td style="border:1px solid #000;padding:5px;">${esc(t.type)} (${esc(t.priority)})</td>
                    <td style="border:1px solid #000;padding:5px;">${esc(formatDueShort(t.dueIso))}</td>
                    <td style="border:1px solid #000;padding:5px;">${esc(t.assignee)}</td>
                    <td style="border:1px solid #000;padding:5px;width:55px;"></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>`}
      </div>
    `;
    window.print();
  }

  function exportTasksCsv() {
    if (!requireClinicalPin('Mengunduh CSV tugas memerlukan Mode Klinis (PIN).')) return;
    const all = sortTasks(getEnrichedTasks());
    const headers = ['ID', 'No_RM', 'Bed', 'Tim', 'Tugas', 'Jenis', 'Prioritas', 'Tenggat_WIB', 'PJ', 'DPJP', 'TBaK', 'Ulang', 'Status', 'Alasan_Batal', 'Dibuat_Oleh', 'Dibuat_Waktu', 'Selesai_Oleh', 'Selesai_Waktu', 'Catatan'];
    const csvCell = v => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`;
    const rows = all.map(t => [
      t.id, t.mrNo, t.currentBed, t.currentWing, t.title, t.type, t.priority,
      formatWibTimestamp(t.dueIso), t.assignee, t.dpjp || '', t.tbakConfirmed ? 'Ya' : '',
      t.repeatRule || 'none', t.status, t.cancelReason || '',
      t.createdBy || '', formatWibTimestamp(t.createdAt),
      t.completedBy || '', formatWibTimestamp(t.completedAt), t.notes || ''
    ].map(csvCell).join(','));

    // UTF-8 BOM agar Excel membuka huruf Indonesia dengan rapi
    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Tugas_PR_Pasien_Kakap_${getWibDateStr()}.csv`;
    a.click();
    toast('📥 File CSV Tugas & PR Pasien berhasil diunduh.', 'success');
  }

  function setFilter(key, val) {
    prState[key] = val;
    renderMainTasksTab();
  }

  function refreshAllViews() {
    renderMainTasksTab();
    renderHandoverPanel();
    checkDueReminders();
    if (window.state && window.state.selectedPatient) {
      renderPatientModalPanel(window.state.selectedPatient);
    }
    if (typeof window.renderBedMap === 'function' && window.state && window.state.data) {
      try { window.renderBedMap(); } catch (_) {}
    }
  }

  function init() {
    initStorageVersion();
    ensureModalsExist();
    refreshAllViews();

    if (getSyncUrl()) {
      syncFromCloud(false);
    }

    if (prState.reminderInterval) clearInterval(prState.reminderInterval);
    prState.reminderInterval = setInterval(checkDueReminders, 60 * 1000);

    if (prState.syncInterval) clearInterval(prState.syncInterval);
    prState.syncInterval = setInterval(() => {
      if (getSyncUrl()) syncFromCloud(false);
    }, 60 * 1000);

    window.addEventListener('online', () => {
      if (getSyncUrl()) flushOutbox(true);
    });
  }

  window.KakapTasks = {
    init,
    openTasksTab,
    renderMainTasksTab,
    renderBedBadgeHtml,
    renderPatientModalPanel,
    renderHandoverPanel,
    getSbarRecommendationText,
    getHandoverSummaryText,
    getWhatsAppSummaryLines,
    openQuickAddModal,
    closeQuickAddModal,
    saveTaskFromForm,
    applyQuickChip,
    onTypeChange,
    onVerbalToggle,
    onDuePresetChange,
    onRepeatChange,
    onCreatorChange,
    completeTask,
    undoLastComplete,
    cancelTask,
    closeAllDischargedTasks,
    deleteTask,
    openPatientTasksFromBed,
    openSyncModal,
    closeSyncModal,
    saveSyncUrlFromModal,
    syncFromCloud,
    flushOutbox,
    openChipsManagerModal,
    closeChipsManagerModal,
    addQuickChip,
    removeQuickChip,
    resetQuickChips,
    toggleSound,
    requestBrowserNotification,
    printShiftTasksPdf,
    exportTasksCsv,
    setFilter,
    refreshAllViews,
    // Helper untuk pengujian otomatis (tanpa data dummy bawaan)
    _getEnrichedTasks: getEnrichedTasks,
    _computeDueFromPreset: computeDueFromPreset
  };
})(window);

