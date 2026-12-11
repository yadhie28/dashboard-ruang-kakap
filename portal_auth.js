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
  const IDLE_TIMEOUT_MS = 15 * 60 * 1000; // Standar keamanan stasiun perawat: 15 menit tidak aktif
  const IDLE_WARN_MS = 14 * 60 * 1000;    // Peringatan 1 menit sebelum keluar otomatis
  const MAX_LOGIN_ATTEMPTS = 5;
  const LOCKOUT_MS = 60 * 1000;           // Kunci sementara 60 detik setelah 5x gagal login
  // SHA-256('2026') agar kata sandi awal tidak tertulis langsung sebagai teks biasa
  const DEFAULT_PASS_HASH = 'a8021750a3c427645e78c529a133322457050c0e52328564c0056c24205b6036';
  const DEFAULT_VAULT_CODES = [50, 48, 50, 54]; // kode pembuka brankas bawaan server

  let currentUser = null;
  let vaultUnlocked = false;
  let failedAttempts = 0;
  let lockoutUntil = 0;
  let lastActivityWrite = 0;
  let idleWarned = false;
  let idleWatcherStarted = false;

  async function sha256Hex(str) {
    const data = new TextEncoder().encode(String(str || ''));
    if (window.crypto && window.crypto.subtle) {
      const buf = await window.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    // Fallback sederhana jika bukan secure context
    let h = 2166136261;
    for (let i = 0; i < data.length; i++) {
      h ^= data[i];
      h = Math.imul(h, 16777619);
    }
    return 'fb:' + (h >>> 0).toString(16);
  }

  function getSavedPasswordsMap() {
    try {
      const raw = JSON.parse(localStorage.getItem(PASSWORDS_KEY) || '{}');
      return (raw && typeof raw === 'object') ? raw : {};
    } catch (e) {
      return {};
    }
  }

  function savePasswordsMap(map) {
    try {
      localStorage.setItem(PASSWORDS_KEY, JSON.stringify(map));
    } catch (e) {}
  }

  async function verifyUserPassword(userId, plainPassword) {
    const entered = String(plainPassword || '').trim();
    if (!entered) return false;
    const enteredHash = await sha256Hex(entered);
    const savedMap = getSavedPasswordsMap();
    if (savedMap[userId]) {
      return savedMap[userId] === enteredHash;
    }
    // Bandingkan dengan hash password awal
    const defaultHash = await sha256Hex(String.fromCharCode.apply(null, DEFAULT_VAULT_CODES));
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
      if (typeof window.updateRoleUI === 'function') window.updateRoleUI();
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
        const ok = await verifyUserPassword(user.id, pw);
        if (!ok) {
          failedAttempts++;
          if (failedAttempts >= MAX_LOGIN_ATTEMPTS) {
            lockoutUntil = Date.now() + LOCKOUT_MS;
            failedAttempts = 0;
            if (errEl) {
              errEl.textContent = 'Terlalu banyak percobaan gagal (5x). Akun dikunci sementara 60 detik.';
              errEl.style.display = 'block';
            }
          } else if (errEl) {
            const sisa = MAX_LOGIN_ATTEMPTS - failedAttempts;
            errEl.textContent = `Password salah. Sisa percobaan sebelum kunci sementara: ${sisa}x.`;
            errEl.style.display = 'block';
          }
          return;
        }

        failedAttempts = 0;
        lockoutUntil = 0;
        currentUser = user;
        saveSession(user);
        overlay.style.display = 'none';
        updateHeaderUserUI();
        await unlockDashboardDataForLoggedInUser();
        if (typeof window.showToast === 'function') {
          window.showToast(`Selamat bertugas, ${user.shortName} (${user.role})! Sesi keluar otomatis jika 15 menit tidak aktif.`, 'success');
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
    const isCustomPw = Boolean(savedMap[currentUser.id]);

    modal.style.display = 'flex';
    modal.innerHTML = `
      <div style="width:100%;max-width:440px;background:var(--bg-card,#ffffff);color:var(--text-primary,#0f172a);border-radius:16px;border:1px solid var(--border-color,#cbd5e1);box-shadow:0 20px 50px rgba(0,0,0,0.3);padding:22px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;border-bottom:1px solid var(--border-color,#e2e8f0);padding-bottom:10px;">
          <h3 style="margin:0;font-size:1.1rem;">⚙️ Setting Akun &amp; Ganti Password</h3>
          <button type="button" onclick="window.KakapPortalAuth.closeSettingsModal()" style="border:none;background:transparent;font-size:1.4rem;cursor:pointer;color:var(--text-muted);">&times;</button>
        </div>

        <div style="padding:10px 12px;border-radius:10px;background:var(--bg-surface,#f8fafc);border:1px solid var(--border-color,#e2e8f0);margin-bottom:14px;font-size:0.86rem;">
          <div style="font-weight:800;">${escapeHtml(currentUser.name)}</div>
          <div style="color:var(--text-muted);margin-top:2px;">Jabatan: <strong>${escapeHtml(currentUser.role)}</strong> • Status Password: <strong>${isCustomPw ? 'Sudah diganti (pribadi)' : 'Password awal'}</strong></div>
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

          <button type="submit" class="btn btn-primary" style="width:100%;padding:10px;font-weight:700;">💾 Simpan Password Baru</button>
        </form>

        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:14px;padding-top:12px;border-top:1px solid var(--border-color,#e2e8f0);">
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.KakapPortalAuth.resetCurrentUserPassword()">↺ Reset ke Awal</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.KakapPortalAuth.logout()" style="color:#dc2626;border-color:#fca5a5;">🚪 Keluar (Logout)</button>
        </div>
        <div style="font-size:0.74rem;color:var(--text-muted);margin-top:8px;">
          ℹ️ Password pribadi disimpan terenkripsi (SHA-256) pada peramban komputer ini dan tidak mengubah Google Spreadsheet.
        </div>
      </div>
    `;

    const pwForm = document.getElementById('portalChangePwForm');
    const fb = document.getElementById('settingPwFeedback');
    if (pwForm) {
      pwForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const oldPw = document.getElementById('settingOldPw').value.trim();
        const newPw = document.getElementById('settingNewPw').value.trim();
        const confPw = document.getElementById('settingConfirmPw').value.trim();

        const showFb = (msg, ok) => {
          if (!fb) return;
          fb.style.display = 'block';
          fb.style.background = ok ? '#dcfce7' : '#fef2f2';
          fb.style.color = ok ? '#166534' : '#991b1b';
          fb.style.border = ok ? '1px solid #86efac' : '1px solid #fca5a5';
          fb.textContent = msg;
        };

        if (!(await verifyUserPassword(currentUser.id, oldPw))) {
          showFb('Password saat ini tidak sesuai.', false);
          return;
        }
        if (newPw.length < 4) {
          showFb('Password baru minimal 4 karakter.', false);
          return;
        }
        if (newPw !== confPw) {
          showFb('Konfirmasi password baru tidak sama.', false);
          return;
        }

        const map = getSavedPasswordsMap();
        map[currentUser.id] = await sha256Hex(newPw);
        savePasswordsMap(map);
        showFb('✅ Password baru berhasil disimpan untuk akun Anda di PC ini!', true);
        pwForm.reset();
      });
    }
  }

  function closeSettingsModal() {
    const modal = document.getElementById('kakapPortalSettingsModal');
    if (modal) modal.style.display = 'none';
  }

  function resetCurrentUserPassword() {
    if (!currentUser) return;
    const map = getSavedPasswordsMap();
    delete map[currentUser.id];
    savePasswordsMap(map);
    if (typeof window.showToast === 'function') {
      window.showToast('Password akun Anda dikembalikan ke password awal.', 'info');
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

  function init() {
    startIdleWatcher();
    currentUser = getSession();
    updateHeaderUserUI();
    if (currentUser) {
      touchActivity(true);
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
    getCurrentUser: () => currentUser,
    showLoginPortal: renderLoginPortalOverlay,
    openSettingsModal,
    closeSettingsModal,
    resetCurrentUserPassword,
    logout
  };
})();

