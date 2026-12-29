/**
 * ============================================================================
 * PORTAL LOGIN PERAWAT & MENU SETTING — RUANG KAKAP RSUD dr. Soedarso
 * ============================================================================
 * - 22 akun resmi sesuai Jadwal Dinas Perawat Ruang Kakap (1 KaRu + 21 Perawat)
 * - Password awal: '2026', dapat diganti masing-masing petugas di Menu Setting
 * - Menggantikan sistem Mode Klinis (PIN): setelah login, seluruh data klinis
 *   (Denah Bed, Operan Shift, Tugas & PR Pasien, Kronologi, CP, E-Logbook, CPPT)
 *   langsung terbuka otomatis.
 * ============================================================================
 */

(function () {
  'use strict';

  const STAFF_DIRECTORY = [
    { id: 'rusmulyadi', name: 'Ns. RUSMULYADI, S.Kep.,MARS', shortName: 'Ns. Rusmulyadi', role: 'KaRu' },
    { id: 'tri_herda', name: 'TRI HERDA PERMANASARI, A.Md.Kep', shortName: 'Tri Herda P.', role: 'KaTim I' },
    { id: 'warisya_mifta', name: 'WARISYA MIFTA AMANDA, S.Kep.,Ns', shortName: 'Warisya Mifta A.', role: 'KaTim II' },
    { id: 'restu_utami', name: 'RESTU UTAMI, A.Md.Kep', shortName: 'Restu Utami', role: 'Pelaksana' },
    { id: 'dipo_wibisono', name: 'DIPO WIBISONO, S.Kep.,Ns', shortName: 'Dipo Wibisono', role: 'Pelaksana' },
    { id: 'khairunnisa', name: 'KHAIRUNNISA, S.Kep.,Ns', shortName: 'Khairunnisa', role: 'Pelaksana' },
    { id: 'rillis_arumy', name: 'RILLIS ARUMY SUSANTO, S.Kep.,Ns', shortName: 'Rillis Arumy S.', role: 'Pelaksana' },
    { id: 'a_harkel', name: 'A. HARKEL, A.Md.Kep', shortName: 'A. Harkel', role: 'Pelaksana' },
    { id: 'bernado', name: 'BERNADO, A.Md.Kep', shortName: 'Bernado', role: 'Pelaksana' },
    { id: 'ruqayyah', name: 'RUQAYYAH, A.Md.Kep', shortName: 'Ruqayyah', role: 'Pelaksana' },
    { id: 'bella_adhitya', name: 'BELLA ADHITYA, S.Tr.Kep.,Ns', shortName: 'Bella Adhitya', role: 'Pelaksana' },
    { id: 'fatimah', name: 'FATIMAH, S.Kep.,Ns', shortName: 'Fatimah', role: 'Pelaksana' },
    { id: 'fitri_retno', name: 'FITRI RETNO WIDIHASTUTI, A.Md.Kep.', shortName: 'Fitri Retno W.', role: 'Pelaksana' },
    { id: 'ignasius', name: 'IGNASIUS, S.Kep.,Ns', shortName: 'Ignasius', role: 'Pelaksana' },
    { id: 'lita_sahara', name: 'LITA SAHARA, A.Md.Kep', shortName: 'Lita Sahara', role: 'Pelaksana' },
    { id: 'mega_mardhatillah', name: 'MEGA MARDHATILLAH, A.Md.Kep', shortName: 'Mega Mardhatillah', role: 'Pelaksana' },
    { id: 'monika_oktaviani', name: 'MONIKA OKTAVIANI, S.Kep.,Ns', shortName: 'Monika Oktaviani', role: 'Pelaksana' },
    { id: 'neni_kurnia', name: 'NENI KURNIA, S.Kep.,Ns', shortName: 'Neni Kurnia', role: 'Pelaksana' },
    { id: 'nensi_astarina', name: 'NENSI ASTARINA, S.Tr.Kep.,Ns', shortName: 'Nensi Astarina', role: 'Pelaksana' },
    { id: 'nur_rahmah', name: 'NUR RAHMAH TIANAWATI, A.Md.Kep', shortName: 'Nur Rahmah T.', role: 'Pelaksana' },
    { id: 'stepanny_reno', name: 'STEPANNY RENO P., A.Md.Kep', shortName: 'Stepanny Reno P.', role: 'Pelaksana' },
    { id: 'yuni_hardiyanti', name: 'YUNI HARDIYANTI, S.Kep.,Ns', shortName: 'Yuni Hardiyanti', role: 'Pelaksana' }
  ];

  const SESSION_KEY = 'kakap_portal_session_v1';
  const LAST_ACTIVITY_KEY = 'kakap_portal_last_activity_v1';
  const PASSWORDS_KEY = 'kakap_portal_passwords_v1';
  const AUTH_GAS_URL_KEY = 'kakap_portal_auth_gas_url_v1';
  const RELASIONAL_GAS_URL_KEY = 'kakap_relasional_gas_url_v1';
  const IDLE_TIMEOUT_MS = 15 * 60 * 1000; // Standar keamanan stasiun perawat: 15 menit tidak aktif
  const IDLE_WARN_MS = 14 * 60 * 1000;    // Peringatan 1 menit sebelum keluar otomatis
  const MAX_LOGIN_ATTEMPTS = 5;
  const LOCKOUT_MS = 60 * 1000;           // Kunci sementara 60 detik setelah 5x gagal login
  // SHA-256('2026') agar kata sandi awal tidak tertulis langsung sebagai teks biasa
  const DEFAULT_PASS_HASH = '158a323a7ba44870f23d96f1516dd70aa48e9a72db4ebb026b0a89e212a208ab';
  const DEFAULT_VAULT_CODES = [50, 48, 50, 54]; // kode pembuka brankas bawaan server

  const LOCKOUT_STORAGE_KEY = 'kakap_portal_lockout_v1';
  const LOGIN_LOG_STORAGE_KEY = 'kakap_portal_login_log_v1';
  let currentUser = null;
  let currentUserPassHash = null; // Hanya disimpan di memori closure selama sesi aktif
  let vaultUnlocked = false;
  let failedAttempts = 0;
  let lockoutUntil = 0;

  function loadLockoutState() {
    try {
      const raw = JSON.parse(localStorage.getItem(LOCKOUT_STORAGE_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        failedAttempts = Number(raw.failedAttempts || 0) || 0;
        lockoutUntil = Number(raw.lockoutUntil || 0) || 0;
        if (lockoutUntil && Date.now() >= lockoutUntil) {
          lockoutUntil = 0;
          failedAttempts = 0;
          localStorage.removeItem(LOCKOUT_STORAGE_KEY);
        }
      }
    } catch (_) {}
  }

  function saveLockoutState() {
    try {
      if (!failedAttempts && !lockoutUntil) {
        localStorage.removeItem(LOCKOUT_STORAGE_KEY);
      } else {
        localStorage.setItem(LOCKOUT_STORAGE_KEY, JSON.stringify({
          failedAttempts,
          lockoutUntil
        }));
      }
    } catch (_) {}
  }
  loadLockoutState();
  let lastActivityWrite = 0;
  let idleWarned = false;
  let idleWatcherStarted = false;
  let systemPasswordsMap = null;
  let lastPasswordSyncAt = 0;
  let activePasswordSource = 'local'; // 'server' | 'apps_script' | 'static_json' | 'local'
  let syncInFlightPromise = null;

  function sha256PureJs(bytes) {
    const K = [
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ];
    let H0 = 0x6a09e667, H1 = 0xbb67ae85, H2 = 0x3c6ef372, H3 = 0xa54ff53a;
    let H4 = 0x510e527f, H5 = 0x9b05688c, H6 = 0x1f83d9ab, H7 = 0x5be0cd19;
    const bitLen = bytes.length * 8;
    const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
    const buf = new Uint8Array(paddedLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const view = new DataView(buf.buffer);
    view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(paddedLen - 4, bitLen >>> 0, false);
    const W = new Uint32Array(64);
    const rrot = (v, n) => (v >>> n) | (v << (32 - n));
    for (let off = 0; off < paddedLen; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = view.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rrot(W[i - 15], 7) ^ rrot(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = rrot(W[i - 2], 17) ^ rrot(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let a = H0, b = H1, c = H2, d = H3, e = H4, f = H5, g = H6, h = H7;
      for (let i = 0; i < 64; i++) {
        const S1 = rrot(e, 6) ^ rrot(e, 11) ^ rrot(e, 25);
        const ch = (e & f) ^ ((~e) & g);
        const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        const S0 = rrot(a, 2) ^ rrot(a, 13) ^ rrot(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H0 = (H0 + a) >>> 0; H1 = (H1 + b) >>> 0; H2 = (H2 + c) >>> 0; H3 = (H3 + d) >>> 0;
      H4 = (H4 + e) >>> 0; H5 = (H5 + f) >>> 0; H6 = (H6 + g) >>> 0; H7 = (H7 + h) >>> 0;
    }
    return [H0, H1, H2, H3, H4, H5, H6, H7].map(x => x.toString(16).padStart(8, '0')).join('');
  }

  async function sha256Hex(str) {
    const data = new TextEncoder().encode(String(str || ''));
    if (window.crypto && window.crypto.subtle) {
      const buf = await window.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    // Fallback SHA-256 murni agar hash konsisten antara HTTP LAN & HTTPS GitHub Pages
    return sha256PureJs(data);
  }

  function normalizePasswordsMap(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    Object.keys(raw).forEach((uid) => {
      const val = raw[uid];
      if (typeof val === 'string' && val.trim()) {
        out[uid] = { hash: val.trim().toLowerCase(), updatedAt: '', updatedBy: uid };
      } else if (val && typeof val === 'object' && typeof val.hash === 'string' && val.hash.trim()) {
        out[uid] = {
          hash: val.hash.trim().toLowerCase(),
          updatedAt: String(val.updatedAt || ''),
          updatedBy: String(val.updatedBy || uid)
        };
      }
    });
    return out;
  }

  function parseTimestampMs(ts) {
    const s = String(ts || '').trim();
    if (!s) return 0;
    // Format SQLite / Apps Script WIB: "YYYY-MM-DD HH:mm:ss" -> tafsirkan sebagai +07:00
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s)) {
      const iso = s.replace(' ', 'T') + (s.length === 16 ? ':00' : '') + '+07:00';
      const ms = Date.parse(iso);
      return Number.isFinite(ms) ? ms : 0;
    }
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : 0;
  }

  function mergePasswordsMaps(baseMap, incomingMap) {
    const merged = Object.assign({}, baseMap);
    Object.keys(incomingMap).forEach((uid) => {
      const inc = incomingMap[uid];
      const cur = merged[uid];
      if (!cur) {
        merged[uid] = inc;
        return;
      }
      const incMs = parseTimestampMs(inc.updatedAt);
      const curMs = parseTimestampMs(cur.updatedAt);
      if (incMs > 0 && incMs >= curMs) {
        merged[uid] = inc;
      }
    });
    return merged;
  }

  function getGlobalAuthGasUrl() {
    try {
      const cfg = window.KAKAP_PORTAL_CONFIG;
      if (cfg && typeof cfg.AUTH_GAS_URL === 'string') {
        return cfg.AUTH_GAS_URL.trim();
      }
    } catch (e) {}
    return '';
  }

  function getAuthGasUrl() {
    try {
      const dedicated = String(localStorage.getItem(AUTH_GAS_URL_KEY) || '').trim();
      if (dedicated) return dedicated;
      const globalUrl = getGlobalAuthGasUrl();
      if (globalUrl) return globalUrl;
      return String(localStorage.getItem(RELASIONAL_GAS_URL_KEY) || '').trim();
    } catch (e) {
      return getGlobalAuthGasUrl();
    }
  }

  function setAuthGasUrl(url) {
    try {
      const clean = String(url || '').trim();
      if (clean) localStorage.setItem(AUTH_GAS_URL_KEY, clean);
      else localStorage.removeItem(AUTH_GAS_URL_KEY);
    } catch (e) {}
  }

  function getLocalPasswordsMap() {
    try {
      const raw = JSON.parse(localStorage.getItem(PASSWORDS_KEY) || '{}');
      return normalizePasswordsMap(raw);
    } catch (e) {
      return {};
    }
  }

  function getSavedPasswordsMap() {
    if (systemPasswordsMap !== null) return systemPasswordsMap;
    return getLocalPasswordsMap();
  }

  function savePasswordsMap(map) {
    const normalized = normalizePasswordsMap(map);
    systemPasswordsMap = normalized;
    try {
      localStorage.setItem(PASSWORDS_KEY, JSON.stringify(normalized));
    } catch (e) {}
  }

  async function fetchJsonWithTimeout(url, options, timeoutMs) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs || 6000) : null;
    try {
      const opts = Object.assign({ cache: 'no-store' }, options || {});
      if (controller) opts.signal = controller.signal;
      const res = await fetch(url, opts);
      let data = null;
      try { data = await res.json(); } catch (_) { data = null; }
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      return { ok: false, status: 0, data: null, error: err };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function syncPasswordsFromSystem(opts) {
    const force = Boolean(opts && opts.force);
    const now = Date.now();
    if (!force && systemPasswordsMap !== null && (now - lastPasswordSyncAt < 10000)) {
      return { source: activePasswordSource, passwords: systemPasswordsMap };
    }
    if (syncInFlightPromise) return syncInFlightPromise;

    syncInFlightPromise = (async () => {
      let resolvedMap = null;
      let resolvedSource = 'local';

      // 1. Coba server lokal/LAN (/api/portal/passwords)
      const srv = await fetchJsonWithTimeout(`/api/portal/passwords?t=${Date.now()}`, {}, 3500);
      if (srv.ok && srv.data && srv.data.ok && srv.data.passwords && typeof srv.data.passwords === 'object') {
        resolvedMap = normalizePasswordsMap(srv.data.passwords);
        resolvedSource = 'server';
      }

      // 2. Coba Cloud Apps Script jika URL terpasang (lintas perangkat via GitHub Pages)
      // PENTING: Merge dengan localMap agar password lokal yang lebih baru atau belum sempat
      // tersinkron ke Cloud tidak terhapus ketika Cloud belum memiliki entri akun tersebut.
      const gasUrl = getAuthGasUrl();
      if (gasUrl) {
        const sep = gasUrl.includes('?') ? '&' : '?';
        const cloud = await fetchJsonWithTimeout(`${gasUrl}${sep}action=get_portal_passwords&t=${Date.now()}`, {}, 7000);
        if (cloud.ok && cloud.data && cloud.data.ok && cloud.data.passwords && typeof cloud.data.passwords === 'object') {
          const cloudMap = normalizePasswordsMap(cloud.data.passwords);
          if (resolvedMap) {
            resolvedMap = mergePasswordsMaps(resolvedMap, cloudMap);
          } else {
            const localMap = getLocalPasswordsMap();
            resolvedMap = mergePasswordsMaps(localMap, cloudMap);
            resolvedSource = 'apps_script';
          }
        }
      }

      // 3. Fallback ke snapshot statis sistem (portal_passwords.json di GitHub Pages / server)
      // PENTING: Snapshot statis bersifat read-only, jadi HARUS di-merge dengan localStorage
      // agar password yang baru diganti di browser (mode statis) tidak terhapus oleh snapshot kosong!
      if (resolvedMap === null) {
        const snap = await fetchJsonWithTimeout(`portal_passwords.json?t=${Date.now()}`, {}, 3500);
        if (snap.ok && snap.data && snap.data.passwords && typeof snap.data.passwords === 'object') {
          const snapMap = normalizePasswordsMap(snap.data.passwords);
          const localMap = getLocalPasswordsMap();
          resolvedMap = mergePasswordsMaps(localMap, snapMap);
          resolvedSource = 'static_json';
        }
      }

      if (resolvedMap !== null) {
        activePasswordSource = resolvedSource;
        lastPasswordSyncAt = Date.now();
        savePasswordsMap(resolvedMap);
      } else {
        activePasswordSource = 'local';
        systemPasswordsMap = getLocalPasswordsMap();
      }

      return { source: activePasswordSource, passwords: systemPasswordsMap };
    })();

    try {
      return await syncInFlightPromise;
    } finally {
      syncInFlightPromise = null;
    }
  }

  async function verifyUserPassword(userId, plainPassword, opts) {
    const entered = String(plainPassword || '').trim();
    if (!entered) return false;
    if (!opts || opts.sync !== false) {
      await syncPasswordsFromSystem({ force: Boolean(opts && opts.forceSync) });
    }
    const enteredHash = (await sha256Hex(entered)).toLowerCase();
    const savedMap = getSavedPasswordsMap();
    const entry = savedMap[userId];
    if (entry && entry.hash) {
      return entry.hash.toLowerCase() === enteredHash;
    }
    // Bandingkan dengan hash password awal
    const defaultHash = (await sha256Hex(String.fromCharCode.apply(null, DEFAULT_VAULT_CODES))).toLowerCase();
    return enteredHash === defaultHash || enteredHash === DEFAULT_PASS_HASH;
  }

  function getVaultUnlockSecret() {
    return String.fromCharCode.apply(null, DEFAULT_VAULT_CODES);
  }

  function getLastActivityAt() {
    try {
      const v = Number(sessionStorage.getItem(LAST_ACTIVITY_KEY) || 0);
      return Number.isFinite(v) ? v : 0;
    } catch (e) {
      return 0;
    }
  }

  function touchActivity(force) {
    const now = Date.now();
    if (!force && now - lastActivityWrite < 5000) return;
    lastActivityWrite = now;
    idleWarned = false;
    try {
      sessionStorage.setItem(LAST_ACTIVITY_KEY, String(now));
    } catch (e) {}
  }

  function getSession() {
    try {
      try { localStorage.removeItem(SESSION_KEY); } catch (_) {}
      const raw = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
      if (raw && raw.id) {
        const lastAt = getLastActivityAt();
        if (lastAt && (Date.now() - lastAt >= IDLE_TIMEOUT_MS)) {
          clearSession();
          return null;
        }
        const found = STAFF_DIRECTORY.find(s => s.id === raw.id);
        if (found) return found;
      }
    } catch (e) {}
    return null;
  }

  function saveSession(user) {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({
        id: user.id,
        loginAt: new Date().toISOString()
      }));
      touchActivity(true);
    } catch (e) {}
  }

  function clearSession() {
    try {
      sessionStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(LAST_ACTIVITY_KEY);
      localStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }

  async function unlockDashboardDataForLoggedInUser() {
    if (!currentUser) return false;
    if (typeof window.state === 'undefined' || !window.state || !window.state.data) return false;

    try {
      if (typeof window.decryptClinicalVault === 'function' && window.state.data.clinicalVault) {
        if (!window.state.clinicalVaultData) {
          const decrypted = await window.decryptClinicalVault(getVaultUnlockSecret());
          if (decrypted) {
            window.state.clinicalVaultData = decrypted;
          }
        }
        if (window.state.clinicalVaultData && typeof window.hydrateClinicalVaultData === 'function') {
          window.hydrateClinicalVaultData(window.state.clinicalVaultData);
        }
      }
      window.state.role = 'clinical';
      vaultUnlocked = true;
      applyMenuRoleVisibility();
      if (typeof window.updateRoleUI === 'function') window.updateRoleUI();
      if (typeof window.ensureChronologySimrsArchiveLoaded === 'function') {
        try { window.ensureChronologySimrsArchiveLoaded(true); } catch (_) {}
      }
      if (typeof window.initChronologyModule === 'function') {
        try { window.initChronologyModule(); } catch (_) {}
      }
      if (window.KakapTasks && typeof window.KakapTasks.refreshAllViews === 'function') {
        window.KakapTasks.refreshAllViews();
      }
      if (window.KakapRelasional && typeof window.KakapRelasional.renderMainTab === 'function') {
        window.KakapRelasional.renderMainTab();
      }
      return true;
    } catch (err) {
      console.error('Gagal membuka data klinis setelah login:', err);
      return false;
    }
  }

  function isKepalaRuang(user) {
    const u = user || currentUser;
    if (!u || !u.role) return false;
    const role = String(u.role).trim().toLowerCase();
    return role === 'karu' || role === 'kepala ruang';
  }

  function isRusmulyadi(user) {
    const u = user || currentUser;
    if (!u || !u.id) return false;
    return String(u.id).trim().toLowerCase() === 'rusmulyadi';
  }

  function canAccessSuratKeluar(user) {
    return isKepalaRuang(user);
  }

  function canAccessRosterDinas(user) {
    return isRusmulyadi(user);
  }

  function canAccessArsipKronologi(user) {
    return isRusmulyadi(user);
  }

  function canAccessIndeksPegawai(user) {
    return isRusmulyadi(user);
  }

  function setMenuLockVisual(btn, locked, label, ownerLabel = 'Kepala Ruang') {
    if (!btn) return;
    // Judul menu tetap terlihat oleh semua staf
    btn.style.display = '';
    btn.hidden = false;
    btn.removeAttribute('aria-hidden');
    btn.setAttribute('aria-disabled', locked ? 'true' : 'false');
    btn.classList.toggle('is-karu-locked', Boolean(locked));
    btn.title = locked ? `${label} (Terkunci — Khusus ${ownerLabel})` : `${label} (Khusus ${ownerLabel})`;
    let lockEl = btn.querySelector('.kr-menu-lock-icon');
    if (locked) {
      if (!lockEl) {
        lockEl = document.createElement('span');
        lockEl.className = 'kr-menu-lock-icon';
        lockEl.textContent = '🔒';
        lockEl.style.cssText = 'margin-left:auto;font-size:0.72rem;opacity:0.8;';
        btn.appendChild(lockEl);
      }
    } else if (lockEl) {
      lockEl.remove();
    }
  }

  function applyMenuRoleVisibility() {
    const allowedSurat = canAccessSuratKeluar(currentUser);
    const allowedRoster = canAccessRosterDinas(currentUser);
    const allowedKronologi = canAccessArsipKronologi(currentUser);
    const allowedIndeks = canAccessIndeksPegawai(currentUser);
    const btnSurat = document.getElementById('btnTabSuratKeluar');
    const panelSurat = document.getElementById('tabSuratKeluar');
    const badgeSurat = document.getElementById('suratKeluarCountBadge');
    const btnRoster = document.getElementById('btnTabRosterDinas');
    const panelRoster = document.getElementById('tabRosterDinas');
    const btnKronologi = document.getElementById('btnTabArsipKronologi');
    const panelKronologi = document.getElementById('tabArsipKronologi');
    const badgeKronologi = document.getElementById('arsipKronologiCountBadge');
    const btnIndeks = document.getElementById('btnTabArsipIndeksPegawai');
    const panelIndeks = document.getElementById('tabArsipIndeksPegawai');
    const badgeIndeks = document.getElementById('arsipIndeksPegawaiCountBadge');

    setMenuLockVisual(btnSurat, !allowedSurat, 'Surat Keluar', 'Kepala Ruang');
    setMenuLockVisual(btnRoster, !allowedRoster, 'Pembuatan Roster Dinas', 'Rusmulyadi');
    setMenuLockVisual(btnKronologi, !allowedKronologi, 'Kronologi', 'Rusmulyadi');
    setMenuLockVisual(btnIndeks, !allowedIndeks, 'Indeks Pegawai', 'Rusmulyadi');

    const closeLockedPanel = (btn, panel) => {
      if (btn) btn.classList.remove('active');
      if (panel) {
        const wasActive = panel.classList.contains('active');
        panel.classList.remove('active');
        panel.innerHTML = '';
        if (wasActive) {
          const fallbackBtn =
            document.querySelector('.tab-btn[data-tab="tabOverview"]') ||
            document.querySelector('.tab-btn:not([hidden]):not(.is-karu-locked)');
          if (fallbackBtn && fallbackBtn !== btn) {
            fallbackBtn.click();
          }
        }
      }
    };

    if (!allowedSurat) {
      if (badgeSurat) badgeSurat.style.display = 'none';
      closeLockedPanel(btnSurat, panelSurat);
    } else if (window.SuratKeluarModule && typeof window.SuratKeluarModule.refresh === 'function') {
      // Muat badge surat keluar begitu Kepala Ruang berhasil masuk
      const badgeText = badgeSurat ? String(badgeSurat.textContent || '').trim() : '';
      if (!badgeSurat || badgeSurat.style.display === 'none' || badgeText === '' || badgeText === '0') {
        try { window.SuratKeluarModule.init(); } catch (_) {}
      }
    }

    if (!allowedRoster) {
      closeLockedPanel(btnRoster, panelRoster);
    }

    if (!allowedKronologi) {
      if (badgeKronologi) badgeKronologi.style.display = 'none';
      closeLockedPanel(btnKronologi, panelKronologi);
    } else if (window.ArsipKronologiModule && typeof window.ArsipKronologiModule.init === 'function') {
      try { window.ArsipKronologiModule.init(false); } catch (_) {}
    }

    if (!allowedIndeks) {
      if (badgeIndeks) badgeIndeks.style.display = 'none';
      closeLockedPanel(btnIndeks, panelIndeks);
    } else if (window.ArsipIndeksPegawaiModule && typeof window.ArsipIndeksPegawaiModule.init === 'function') {
      try { window.ArsipIndeksPegawaiModule.init(false); } catch (_) {}
    }
  }

  function updateHeaderUserUI() {
    const slot = document.getElementById('portalUserSlot');
    if (!slot) return;
    if (!currentUser) {
      slot.innerHTML = `
        <button type="button" class="btn btn-primary btn-sm" onclick="window.KakapPortalAuth.showLoginPortal()">
          🔐 Masuk Portal Perawat
        </button>
      `;
      return;
    }
    slot.innerHTML = `
      <div class="portal-user-wrap">
        <div class="portal-user-chip" title="Sesi aman: otomatis keluar jika tidak ada aktivitas selama 15 menit">
          <div>
            <div class="portal-user-name">${escapeHtml(currentUser.shortName)}</div>
            <div class="portal-user-role">${escapeHtml(currentUser.role)} &bull; Auto-keluar 15m</div>
          </div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="btnPortalSettings" onclick="window.KakapPortalAuth.openSettingsModal()" title="Pengaturan Akun &amp; Ganti Password">
          Setting
        </button>
        <button type="button" class="btn btn-secondary btn-sm portal-btn-logout" id="btnPortalLogout" onclick="window.KakapPortalAuth.logout()" title="Keluar dari akun">
          Keluar
        </button>
      </div>
    `;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderLoginPortalOverlay() {
    let overlay = document.getElementById('kakapLoginPortalOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'kakapLoginPortalOverlay';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:100000;background:linear-gradient(135deg,#0f172a 0%,#1e3a8a 55%,#0f766e 100%);display:flex;align-items:center;justify-content:center;padding:20px;overflow-y:auto;';
      document.body.appendChild(overlay);
    }
    overlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';
    overlay.innerHTML = `
      <div style="width:100%;max-width:440px;background:#ffffff;color:#0f172a;border-radius:18px;box-shadow:0 24px 60px rgba(0,0,0,0.35);padding:28px 26px;">
        <div style="text-align:center;margin-bottom:20px;">
          <img src="logo_kakap.png" alt="Logo Ruang Kakap" style="width:68px;height:68px;object-fit:contain;margin-bottom:10px;border-radius:14px;">
          <h2 style="margin:0 0 4px 0;font-size:1.35rem;font-weight:800;color:#0f172a;">Portal Login Ruang Kakap</h2>
          <p style="margin:0;font-size:0.86rem;color:#475569;">RSUD dr. Soedarso Pontianak • Khusus Perawat &amp; Kepala Ruang</p>
        </div>

        <form id="kakapPortalLoginForm" autocomplete="off">
          <div style="margin-bottom:14px;">
            <label for="portalStaffSearch" style="display:block;font-size:0.82rem;font-weight:700;color:#334155;margin-bottom:5px;">Cari / Pilih Nama Petugas (22 Petugas)</label>
            <input type="text" id="portalStaffSearch" placeholder="Ketik sebagian nama untuk menyaring..." style="width:100%;box-sizing:border-box;padding:8px 11px;border-radius:8px;border:1px solid #cbd5e1;font-size:0.86rem;margin-bottom:6px;background:#f8fafc;color:#0f172a;">
            <select id="portalStaffSelect" required aria-label="Pilih Nama Petugas" style="width:100%;box-sizing:border-box;padding:10px 11px;border-radius:8px;border:1px solid #94a3b8;font-size:0.9rem;font-weight:600;background:#ffffff;color:#0f172a;">
              <option value="">-- Pilih Nama Anda --</option>
              ${STAFF_DIRECTORY.map(s => `<option value="${s.id}">${escapeHtml(s.name)} (${escapeHtml(s.role)})</option>`).join('')}
            </select>
          </div>

          <div style="margin-bottom:14px;">
            <label for="portalPasswordInput" style="display:block;font-size:0.82rem;font-weight:700;color:#334155;margin-bottom:5px;">Password</label>
            <div style="display:flex;gap:6px;">
              <input type="password" id="portalPasswordInput" required autocomplete="current-password" placeholder="Masukkan password..." style="flex:1;padding:10px 12px;border-radius:8px;border:1px solid #94a3b8;font-size:0.95rem;background:#ffffff;color:#0f172a;">
              <button type="button" id="portalTogglePwBtn" aria-label="Tampilkan password" aria-pressed="false" style="padding:0 12px;border-radius:8px;border:1px solid #cbd5e1;background:#f1f5f9;cursor:pointer;font-size:0.95rem;" title="Lihat/Sembunyikan Password">👁️</button>
            </div>
            <div style="font-size:0.75rem;color:#64748b;margin-top:4px;">Gunakan password awal dari Kepala Ruang. Dapat diganti di menu <strong>⚙️ Setting</strong> setelah masuk.</div>
          </div>

          <div id="portalLoginError" style="display:none;margin-bottom:12px;padding:9px 11px;border-radius:8px;background:#fef2f2;border:1px solid #fca5a5;color:#991b1b;font-size:0.83rem;font-weight:600;"></div>

          <button type="submit" id="portalLoginSubmitBtn" style="width:100%;padding:12px;border-radius:10px;border:none;background:#1d4ed8;color:#ffffff;font-size:0.98rem;font-weight:700;cursor:pointer;">
            🔓 Masuk Dashboard Ruang Kakap
          </button>
        </form>
      </div>
    `;

    const searchInput = document.getElementById('portalStaffSearch');
    const selectEl = document.getElementById('portalStaffSelect');
    const pwInput = document.getElementById('portalPasswordInput');
    const toggleBtn = document.getElementById('portalTogglePwBtn');
    const form = document.getElementById('kakapPortalLoginForm');
    const errEl = document.getElementById('portalLoginError');

    if (searchInput && selectEl) {
      searchInput.addEventListener('input', () => {
        const q = searchInput.value.trim().toLowerCase();
        const filtered = STAFF_DIRECTORY.filter(s => `${s.name} ${s.role}`.toLowerCase().includes(q));
        selectEl.innerHTML = `<option value="">-- Pilih Nama Anda (${filtered.length}) --</option>` +
          filtered.map(s => `<option value="${s.id}">${escapeHtml(s.name)} (${escapeHtml(s.role)})</option>`).join('');
        if (filtered.length === 1) selectEl.value = filtered[0].id;
      });
    }

    if (toggleBtn && pwInput) {
      toggleBtn.addEventListener('click', () => {
        const showPlain = pwInput.type === 'password';
        pwInput.type = showPlain ? 'text' : 'password';
        toggleBtn.setAttribute('aria-pressed', showPlain ? 'true' : 'false');
        toggleBtn.setAttribute('aria-label', showPlain ? 'Sembunyikan password' : 'Tampilkan password');
        toggleBtn.textContent = showPlain ? '🙈' : '👁️';
      });
    }

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (errEl) errEl.style.display = 'none';
        const nowMs = Date.now();
        if (lockoutUntil > nowMs) {
          const waitSec = Math.ceil((lockoutUntil - nowMs) / 1000);
          if (errEl) {
            errEl.textContent = `Terlalu banyak percobaan gagal. Coba lagi dalam ${waitSec} detik.`;
            errEl.style.display = 'block';
          }
          return;
        }
        const userId = selectEl ? selectEl.value : '';
        const pw = pwInput ? pwInput.value.trim() : '';
        const user = STAFF_DIRECTORY.find(s => s.id === userId);
        if (!user) {
          if (errEl) { errEl.textContent = 'Silakan pilih nama petugas terlebih dahulu.'; errEl.style.display = 'block'; }
          return;
        }
        const ok = await verifyUserPassword(user.id, pw, { forceSync: true });
        if (!ok) {
          failedAttempts++;
          if (failedAttempts >= MAX_LOGIN_ATTEMPTS) {
            lockoutUntil = Date.now() + LOCKOUT_MS;
            failedAttempts = 0;
            saveLockoutState();
            if (errEl) {
              errEl.textContent = 'Terlalu banyak percobaan gagal (5x). Akun dikunci sementara 60 detik.';
              errEl.style.display = 'block';
            }
          } else {
            saveLockoutState();
            if (errEl) {
              const sisa = MAX_LOGIN_ATTEMPTS - failedAttempts;
              errEl.textContent = `Password salah. Sisa percobaan sebelum kunci sementara: ${sisa}x.`;
              errEl.style.display = 'block';
            }
          }
          return;
        }

        failedAttempts = 0;
        lockoutUntil = 0;
        saveLockoutState();
        currentUser = user;
        currentUserPassHash = (await sha256Hex(pw)).toLowerCase();
        saveSession(user);
        recordLoginAttendance(user);
        overlay.style.display = 'none';
        updateHeaderUserUI();
        applyMenuRoleVisibility();
        await unlockDashboardDataForLoggedInUser();
        if (typeof window.showToast === 'function') {
          window.showToast(`Selamat bertugas, ${user.shortName} (${user.role})! Sesi keluar otomatis jika 15 menit tidak aktif.`, 'success');
        }
        if (typeof window.triggerAutoSyncOnLogin === 'function') {
          window.triggerAutoSyncOnLogin(user);
        } else if (typeof window.triggerAutoSyncOnOpen === 'function') {
          window.triggerAutoSyncOnOpen(`on_login:${user.id}`, { force: true, user, reloadStatic: true });
        }
      });
    }
  }

  function hideLoginPortal() {
    const overlay = document.getElementById('kakapLoginPortalOverlay');
    if (overlay) overlay.style.display = 'none';
    document.body.style.overflow = '';
  }

  function openSettingsModal() {
    if (!currentUser) {
      renderLoginPortalOverlay();
      return;
    }
    let modal = document.getElementById('kakapPortalSettingsModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'kakapPortalSettingsModal';
      modal.style.cssText = 'position:fixed;inset:0;z-index:100001;background:rgba(15,23,42,0.65);display:flex;align-items:center;justify-content:center;padding:16px;';
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeSettingsModal();
      });
      document.body.appendChild(modal);
    }

    const savedMap = getSavedPasswordsMap();
    const isCustomPw = Boolean(savedMap[currentUser.id] && savedMap[currentUser.id].hash);
    const isKaRu = String(currentUser.role || '').trim().toLowerCase() === 'karu';
    const sourceBadgeMap = {
      server: '🟢 Tersinkron ke Sistem (Server Lokal/LAN)',
      apps_script: '☁️ Tersinkron ke Cloud (Google Sheets — Lintas HP/PC)',
      static_json: '📄 Mode Snapshot Sistem (GitHub Pages — Belum Tersambung Cloud)',
      local: '⚠️ Mode Lokal Browser (Hanya PC Ini)'
    };
    const sourceBadge = sourceBadgeMap[activePasswordSource] || sourceBadgeMap.local;
    const customCount = STAFF_DIRECTORY.filter(s => savedMap[s.id] && savedMap[s.id].hash).length;
    const karuPanelHtml = isKaRu ? `
        <details style="margin-top:12px;padding:9px 11px;border-radius:10px;background:var(--bg-surface,#f8fafc);border:1px solid var(--border-color,#e2e8f0);font-size:0.8rem;">
          <summary style="cursor:pointer;font-weight:700;color:var(--text-primary,#0f172a);">👑 Kelola Password Perawat (${customCount}/${STAFF_DIRECTORY.length} sudah ganti)</summary>
          <div style="margin-top:8px;color:var(--text-muted);line-height:1.4;margin-bottom:8px;">
            Reset password petugas ke sandi awal jika ada perawat yang lupa password. Perubahan langsung dikirim ke Cloud/Server.
          </div>
          <div style="max-height:210px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;">
            ${STAFF_DIRECTORY.map(s => {
              const rec = savedMap[s.id];
              const hasCustom = Boolean(rec && rec.hash);
              const updInfo = hasCustom && rec.updatedAt ? ` • ${escapeHtml(String(rec.updatedAt).slice(0, 16))}` : '';
              return `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:8px;background:var(--bg-card,#fff);border:1px solid var(--border-color,#e2e8f0);">
                  <div style="min-width:0;">
                    <div style="font-weight:700;font-size:0.78rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(s.shortName)} <span style="font-weight:500;color:var(--text-muted);">(${escapeHtml(s.role)})</span></div>
                    <div style="font-size:0.72rem;color:${hasCustom ? '#15803d' : '#64748b'};">${hasCustom ? '🔒 Sandi pribadi' + updInfo : '🔓 Sandi awal'}</div>
                  </div>
                  ${hasCustom ? `<button type="button" class="btn btn-secondary btn-sm" style="padding:3px 8px;font-size:0.72rem;flex-shrink:0;" onclick="window.KakapPortalAuth.resetUserPasswordByAdmin('${escapeHtml(s.id)}')">↺ Reset</button>` : '<span style="font-size:0.72rem;color:#94a3b8;flex-shrink:0;">Default</span>'}
                </div>
              `;
            }).join('')}
          </div>
        </details>
    ` : '';

    modal.style.display = 'flex';
    modal.innerHTML = `
      <div style="width:100%;max-width:460px;max-height:92vh;overflow-y:auto;background:var(--bg-card,#ffffff);color:var(--text-primary,#0f172a);border-radius:16px;border:1px solid var(--border-color,#cbd5e1);box-shadow:0 20px 50px rgba(0,0,0,0.3);padding:22px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;border-bottom:1px solid var(--border-color,#e2e8f0);padding-bottom:10px;">
          <h3 style="margin:0;font-size:1.1rem;">⚙️ Setting Akun &amp; Ganti Password</h3>
          <button type="button" onclick="window.KakapPortalAuth.closeSettingsModal()" style="border:none;background:transparent;font-size:1.4rem;cursor:pointer;color:var(--text-muted);">&times;</button>
        </div>

        <div style="padding:10px 12px;border-radius:10px;background:var(--bg-surface,#f8fafc);border:1px solid var(--border-color,#e2e8f0);margin-bottom:14px;font-size:0.86rem;">
          <div style="font-weight:800;">${escapeHtml(currentUser.name)}</div>
          <div style="color:var(--text-muted);margin-top:2px;">Jabatan: <strong>${escapeHtml(currentUser.role)}</strong> • Status Password: <strong>${isCustomPw ? 'Sudah diganti (pribadi)' : 'Password awal'}</strong></div>
          <div style="color:var(--text-muted);margin-top:4px;font-size:0.78rem;display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
            <span>Status Sinkronisasi: <strong>${escapeHtml(sourceBadge)}</strong></span>
            <button type="button" id="settingRefreshSyncBtn" class="btn btn-secondary btn-sm" style="padding:2px 8px;font-size:0.72rem;">🔄 Sinkronkan</button>
          </div>
        </div>

        <form id="portalChangePwForm">
          <div style="margin-bottom:10px;">
            <label for="settingOldPw" style="display:block;font-size:0.82rem;font-weight:700;margin-bottom:4px;">Password Saat Ini</label>
            <input type="password" id="settingOldPw" required autocomplete="current-password" style="width:100%;box-sizing:border-box;padding:9px 11px;border-radius:8px;border:1px solid var(--border-color,#cbd5e1);background:var(--bg-surface,#fff);color:var(--text-primary,#0f172a);">
          </div>
          <div style="margin-bottom:10px;">
            <label for="settingNewPw" style="display:block;font-size:0.82rem;font-weight:700;margin-bottom:4px;">Password Baru (min. 4 karakter)</label>
            <input type="password" id="settingNewPw" required minlength="4" autocomplete="new-password" style="width:100%;box-sizing:border-box;padding:9px 11px;border-radius:8px;border:1px solid var(--border-color,#cbd5e1);background:var(--bg-surface,#fff);color:var(--text-primary,#0f172a);">
          </div>
          <div style="margin-bottom:12px;">
            <label for="settingConfirmPw" style="display:block;font-size:0.82rem;font-weight:700;margin-bottom:4px;">Konfirmasi Password Baru</label>
            <input type="password" id="settingConfirmPw" required minlength="4" autocomplete="new-password" style="width:100%;box-sizing:border-box;padding:9px 11px;border-radius:8px;border:1px solid var(--border-color,#cbd5e1);background:var(--bg-surface,#fff);color:var(--text-primary,#0f172a);">
          </div>

          <div id="settingPwFeedback" style="display:none;margin-bottom:10px;padding:8px 10px;border-radius:8px;font-size:0.82rem;font-weight:600;"></div>

          <button type="submit" id="settingSavePwBtn" class="btn btn-primary" style="width:100%;padding:10px;font-weight:700;">💾 Simpan Password ke Sistem</button>
        </form>
        ${karuPanelHtml}

        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:14px;padding-top:12px;border-top:1px solid var(--border-color,#e2e8f0);">
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.KakapPortalAuth.resetCurrentUserPassword()">↺ Reset ke Awal</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.KakapPortalAuth.logout()" style="color:#dc2626;border-color:#fca5a5;">🚪 Keluar (Logout)</button>
        </div>
        <div style="font-size:0.74rem;color:var(--text-muted);margin-top:8px;">
          ℹ️ Password disimpan dalam bentuk hash terenkripsi (SHA-256) di database sistem &amp; disinkronkan lintas perangkat (tidak pernah menyimpan kata sandi teks biasa).
        </div>
      </div>
    `;

    const pwForm = document.getElementById('portalChangePwForm');
    const fb = document.getElementById('settingPwFeedback');
    const saveBtn = document.getElementById('settingSavePwBtn');
    const refreshSyncBtn = document.getElementById('settingRefreshSyncBtn');

    if (refreshSyncBtn) {
      refreshSyncBtn.addEventListener('click', async () => {
        refreshSyncBtn.disabled = true;
        refreshSyncBtn.textContent = '⏳...';
        await syncPasswordsFromSystem({ force: true });
        openSettingsModal();
      });
    }

    const showFb = (msg, statusType) => {
      if (!fb) return;
      fb.style.display = 'block';
      if (statusType === 'ok') {
        fb.style.background = '#dcfce7';
        fb.style.color = '#166534';
        fb.style.border = '1px solid #86efac';
      } else if (statusType === 'warn') {
        fb.style.background = '#fefce8';
        fb.style.color = '#854d0e';
        fb.style.border = '1px solid #fde047';
      } else {
        fb.style.background = '#fef2f2';
        fb.style.color = '#991b1b';
        fb.style.border = '1px solid #fca5a5';
      }
      fb.textContent = msg;
    };

    if (pwForm) {
      pwForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const oldPw = document.getElementById('settingOldPw').value.trim();
        const newPw = document.getElementById('settingNewPw').value.trim();
        const confPw = document.getElementById('settingConfirmPw').value.trim();

        if (newPw.length < 6) {
          showFb('Password baru minimal 6 karakter demi keamanan akun.', 'err');
          return;
        }
        if (newPw === '2026' || newPw === '123456' || newPw === oldPw) {
          showFb('Gunakan password baru yang unik (bukan password awal atau sama dengan sebelumnya).', 'err');
          return;
        }
        if (newPw !== confPw) {
          showFb('Konfirmasi password baru tidak sama.', 'err');
          return;
        }

        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.textContent = '⏳ Menyimpan ke sistem...';
        }

        try {
          if (!(await verifyUserPassword(currentUser.id, oldPw, { forceSync: true }))) {
            showFb('Password saat ini tidak sesuai.', 'err');
            return;
          }

          const oldHash = (await sha256Hex(oldPw)).toLowerCase();
          const newHash = (await sha256Hex(newPw)).toLowerCase();

          let savedServer = false;
          let publishedGithub = false;
          let serverPublishMsg = '';
          let savedCloud = false;

          // 1. Simpan ke server sistem (/api/portal/change-password)
          const srvRes = await fetchJsonWithTimeout('/api/portal/change-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId: currentUser.id,
              oldHash,
              newHash,
              updatedBy: currentUser.id,
              publish: true
            })
          }, 15000);

          if (srvRes.status === 401) {
            showFb((srvRes.data && srvRes.data.error) || 'Password saat ini tidak sesuai di server.', 'err');
            return;
          }
          if (srvRes.ok && srvRes.data && srvRes.data.ok) {
            savedServer = true;
            publishedGithub = Boolean(srvRes.data.published);
            serverPublishMsg = String(srvRes.data.publishMessage || '');
            activePasswordSource = 'server';
            if (srvRes.data.passwords) {
              savePasswordsMap(srvRes.data.passwords);
            }
          }

          // 2. Simpan juga ke Cloud Apps Script jika URL terpasang
          const gasUrl = getAuthGasUrl();
          if (gasUrl) {
            const cloudRes = await fetchJsonWithTimeout(gasUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain;charset=utf-8' },
              body: JSON.stringify({
                action: 'change_portal_password',
                payload: {
                  userId: currentUser.id,
                  oldHash,
                  newHash,
                  updatedBy: currentUser.id
                }
              })
            }, 12000);
            if (cloudRes.ok && cloudRes.data && cloudRes.data.ok) {
              savedCloud = true;
              if (!savedServer) activePasswordSource = 'apps_script';
              if (cloudRes.data.passwords) {
                savePasswordsMap(cloudRes.data.passwords);
              }
            } else if (!savedServer && cloudRes.data && cloudRes.data.error) {
              showFb('Gagal menyimpan ke Cloud: ' + cloudRes.data.error, 'err');
              return;
            }
          }

          // Perbarui cache lokal jika backend belum mengembalikan peta password lengkap
          const curMap = getSavedPasswordsMap();
          if (!(savedServer || savedCloud) || !curMap[currentUser.id] || curMap[currentUser.id].hash !== newHash) {
            const updatedMap = Object.assign({}, curMap);
            updatedMap[currentUser.id] = {
              hash: newHash,
              updatedAt: new Date().toISOString(),
              updatedBy: currentUser.id
            };
            savePasswordsMap(updatedMap);
          }
          lastPasswordSyncAt = Date.now();
          currentUserPassHash = newHash;
          pwForm.reset();

          if (savedServer && publishedGithub) {
            showFb('✅ Password baru berhasil disimpan di sistem (server & dipublikasikan lintas perangkat)!', 'ok');
          } else if (savedServer && savedCloud) {
            showFb('✅ Password baru berhasil disimpan di server & Cloud Google Sheets (berlaku di semua perangkat)!', 'ok');
          } else if (savedCloud) {
            showFb('✅ Password baru berhasil disimpan di sistem Cloud (Google Sheets) & berlaku di semua perangkat!', 'ok');
          } else if (savedServer) {
            showFb(`✅ Password baru tersimpan di sistem server (${serverPublishMsg || 'berlaku di semua perangkat yang terhubung ke server ini'}).`, 'ok');
          } else {
            showFb('⚠️ Koneksi ke sistem Cloud sedang terganggu — password tersimpan sementara di perangkat ini. Coba klik Sinkronkan saat koneksi stabil.', 'warn');
          }
        } finally {
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = '💾 Simpan Password ke Sistem';
          }
        }
      });
    }
  }

  function closeSettingsModal() {
    const modal = document.getElementById('kakapPortalSettingsModal');
    if (modal) modal.style.display = 'none';
  }

  async function resetCurrentUserPassword() {
    if (!currentUser) return;
    if (typeof window.confirm === 'function' && !window.confirm('Kembalikan password akun Anda ke password awal di seluruh sistem?')) {
      return;
    }
    let actorHash = currentUserPassHash;
    if (!actorHash && typeof window.prompt === 'function') {
      const confirmPw = window.prompt('Masukkan password Anda saat ini untuk konfirmasi reset:');
      if (!confirmPw) return;
      actorHash = (await sha256Hex(confirmPw.trim())).toLowerCase();
    }
    let savedSystem = false;

    const srvRes = await fetchJsonWithTimeout('/api/portal/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: currentUser.id,
        actorUserId: currentUser.id,
        actorHash: actorHash || '',
        updatedBy: currentUser.id,
        publish: true
      })
    }, 15000);
    if (srvRes.status === 401 || srvRes.status === 403) {
      if (typeof window.showToast === 'function') {
        window.showToast((srvRes.data && srvRes.data.error) || 'Verifikasi password untuk reset gagal.', 'error');
      }
      return;
    }
    if (srvRes.ok && srvRes.data && srvRes.data.ok) {
      savedSystem = true;
      if (srvRes.data.passwords) savePasswordsMap(srvRes.data.passwords);
    }

    const gasUrl = getAuthGasUrl();
    if (gasUrl) {
      const cloudRes = await fetchJsonWithTimeout(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'reset_portal_password',
          payload: { userId: currentUser.id, updatedBy: currentUser.id }
        })
      }, 12000);
      if (cloudRes.ok && cloudRes.data && cloudRes.data.ok) {
        savedSystem = true;
        if (cloudRes.data.passwords) savePasswordsMap(cloudRes.data.passwords);
      }
    }

    const map = Object.assign({}, getSavedPasswordsMap());
    delete map[currentUser.id];
    savePasswordsMap(map);
    if (typeof window.showToast === 'function') {
      window.showToast(
        savedSystem
          ? 'Password akun Anda dikembalikan ke password awal di seluruh sistem.'
          : 'Password akun Anda dikembalikan ke password awal (lokal browser).',
        'info'
      );
    }
    openSettingsModal();
  }

  async function resetUserPasswordByAdmin(targetUserId) {
    if (!currentUser || String(currentUser.role || '').trim().toLowerCase() !== 'karu') return;
    const target = STAFF_DIRECTORY.find(s => s.id === targetUserId);
    if (!target) return;
    if (typeof window.confirm === 'function' && !window.confirm(`Kembalikan password ${target.shortName} (${target.role}) ke password awal di seluruh sistem?`)) {
      return;
    }
    let actorHash = currentUserPassHash;
    if (!actorHash && typeof window.prompt === 'function') {
      const confirmPw = window.prompt('Masukkan password Kepala Ruang untuk konfirmasi reset:');
      if (!confirmPw) return;
      actorHash = (await sha256Hex(confirmPw.trim())).toLowerCase();
    }
    let savedSystem = false;

    const srvRes = await fetchJsonWithTimeout('/api/portal/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: target.id,
        actorUserId: currentUser.id,
        actorHash: actorHash || '',
        updatedBy: currentUser.id,
        publish: true
      })
    }, 15000);
    if (srvRes.status === 401 || srvRes.status === 403) {
      if (typeof window.showToast === 'function') {
        window.showToast((srvRes.data && srvRes.data.error) || 'Verifikasi admin untuk reset gagal.', 'error');
      }
      return;
    }
    if (srvRes.ok && srvRes.data && srvRes.data.ok) {
      savedSystem = true;
      if (srvRes.data.passwords) savePasswordsMap(srvRes.data.passwords);
    }

    const gasUrl = getAuthGasUrl();
    if (gasUrl) {
      const cloudRes = await fetchJsonWithTimeout(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'reset_portal_password',
          payload: { userId: target.id, updatedBy: currentUser.id }
        })
      }, 12000);
      if (cloudRes.ok && cloudRes.data && cloudRes.data.ok) {
        savedSystem = true;
        if (cloudRes.data.passwords) savePasswordsMap(cloudRes.data.passwords);
      }
    }

    const map = Object.assign({}, getSavedPasswordsMap());
    delete map[target.id];
    savePasswordsMap(map);
    if (typeof window.showToast === 'function') {
      window.showToast(
        savedSystem
          ? `Password ${target.shortName} berhasil direset ke sandi awal di seluruh sistem.`
          : `Password ${target.shortName} direset secara lokal saja (Cloud belum terhubung).`,
        savedSystem ? 'success' : 'warning'
      );
    }
    openSettingsModal();
  }

  function checkIdleTimeout() {
    if (!currentUser) return;
    const lastAt = getLastActivityAt();
    if (!lastAt) {
      touchActivity(true);
      return;
    }
    const elapsed = Date.now() - lastAt;
    if (elapsed >= IDLE_TIMEOUT_MS) {
      logout('idle');
    } else if (elapsed >= IDLE_WARN_MS && !idleWarned) {
      idleWarned = true;
      if (typeof window.showToast === 'function') {
        window.showToast('⏳ Tidak ada aktivitas. Sesi akan keluar otomatis dalam 1 menit.', 'warning');
      }
    }
  }

  function startIdleWatcher() {
    if (idleWatcherStarted) return;
    idleWatcherStarted = true;
    const onAct = () => { if (currentUser) touchActivity(false); };
    ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'].forEach(ev => {
      document.addEventListener(ev, onAct, { passive: true });
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) checkIdleTimeout();
    });
    window.addEventListener('focus', checkIdleTimeout);
    setInterval(checkIdleTimeout, 15000);
  }

  function logout(reason) {
    closeSettingsModal();
    clearSession();
    currentUser = null;
    currentUserPassHash = null;
    vaultUnlocked = false;
    idleWarned = false;
    if (typeof window.clearClinicalVaultData === 'function') {
      window.clearClinicalVaultData();
    }
    if (typeof window.state !== 'undefined' && window.state) {
      window.state.role = 'management';
      if (typeof window.updateRoleUI === 'function') window.updateRoleUI();
    }
    if (typeof window.initChronologyModule === 'function') {
      try { window.initChronologyModule(); } catch (_) {}
    }
    if (window.KakapTasks && typeof window.KakapTasks.refreshAllViews === 'function') {
      window.KakapTasks.refreshAllViews();
    }
    if (window.KakapRelasional && typeof window.KakapRelasional.renderMainTab === 'function') {
      window.KakapRelasional.renderMainTab();
    }
    updateHeaderUserUI();
    applyMenuRoleVisibility();
    renderLoginPortalOverlay();
    if (reason === 'idle' && typeof window.showToast === 'function') {
      window.showToast('🔒 Sesi berakhir otomatis karena tidak aktif selama 15 menit. Silakan masuk kembali.', 'warning');
    }
  }

  async function onDataLoaded() {
    if (currentUser) {
      await unlockDashboardDataForLoggedInUser();
    }
  }

  function recordLoginAttendance(user) {
    if (!user || !user.id) return;
    try {
      const now = new Date();
      const utc = now.getTime() + now.getTimezoneOffset() * 60000;
      const wib = new Date(utc + 7 * 3600000);
      const hh = wib.getHours();
      let shift = 'M';
      let shiftDate = new Date(wib.getTime());
      if (hh >= 7 && hh < 14) shift = 'P';
      else if (hh >= 14 && hh < 21) shift = 'S';
      else if (hh < 7) shiftDate.setDate(shiftDate.getDate() - 1);

      const yyyy = shiftDate.getFullYear();
      const mm = String(shiftDate.getMonth() + 1).padStart(2, '0');
      const dd = String(shiftDate.getDate()).padStart(2, '0');
      const dateIso = `${yyyy}-${mm}-${dd}`;
      const loginAtWib = `${wib.getFullYear()}-${String(wib.getMonth() + 1).padStart(2, '0')}-${String(wib.getDate()).padStart(2, '0')} ${String(hh).padStart(2, '0')}:${String(wib.getMinutes()).padStart(2, '0')}:${String(wib.getSeconds()).padStart(2, '0')} WIB`;

      let entries = [];
      try {
        const raw = JSON.parse(localStorage.getItem(LOGIN_LOG_STORAGE_KEY) || '[]');
        if (Array.isArray(raw)) entries = raw;
      } catch (_) {}
      const key = `${user.id}|${dateIso}|${shift}`;
      const existing = entries.find(e => e && `${e.userId}|${e.dateIso}|${e.shift}` === key);
      if (!existing) {
        entries.push({
          userId: user.id,
          name: user.shortName || user.name || user.id,
          dateIso,
          shift,
          loginAtWib
        });
        if (entries.length > 500) entries = entries.slice(-500);
        localStorage.setItem(LOGIN_LOG_STORAGE_KEY, JSON.stringify(entries));
      }

      const host = (window.location && window.location.hostname) || '';
      if (!host.endsWith('github.io') && host !== '') {
        fetch('/api/portal/login-log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: user.id, name: user.shortName || user.name || user.id })
        }).catch(() => {});
      }
    } catch (_) {}
  }

  function init() {
    startIdleWatcher();
    syncPasswordsFromSystem({ force: true });
    currentUser = getSession();
    updateHeaderUserUI();
    applyMenuRoleVisibility();
    if (currentUser) {
      touchActivity(true);
      recordLoginAttendance(currentUser);
      hideLoginPortal();
      unlockDashboardDataForLoggedInUser();
    } else {
      renderLoginPortalOverlay();
    }
  }

  window.KakapPortalAuth = {
    STAFF_DIRECTORY,
    init,
    onDataLoaded,
    syncPasswordsFromSystem,
    getSyncSource: () => activePasswordSource,
    isUnlocked: () => Boolean(currentUser && vaultUnlocked),
    isKepalaRuang,
    isRusmulyadi,
    canAccessSuratKeluar,
    canAccessRosterDinas,
    canAccessArsipKronologi,
    canAccessIndeksPegawai,
    applyMenuRoleVisibility,
    getCurrentUser: () => currentUser,
    showLoginPortal: renderLoginPortalOverlay,
    openSettingsModal,
    closeSettingsModal,
    resetCurrentUserPassword,
    resetUserPasswordByAdmin,
    logout
  };
})();

