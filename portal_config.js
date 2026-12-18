/**
 * ============================================================================
 * KONFIGURASI PUBLIK PORTAL LOGIN — RUANG KAKAP (RSUD dr. Soedarso Pontianak)
 * ============================================================================
 * File ini dimuat otomatis oleh seluruh browser (HP, PC Nurse Station, Laptop)
 * baik di GitHub Pages maupun di server lokal.
 *
 * Agar perubahan password oleh perawat langsung tersimpan di Cloud & berlaku
 * di SEMUA perangkat (tidak hanya di PC lokal):
 *   1. Deploy `apps-script/Portal_Auth_Kakap.gs` (atau `Relasional_Bridge_Kakap.gs`)
 *      sebagai Google Apps Script Web App (Execute as: Me, Who has access: Anyone).
 *   2. Tempel URL Web App yang berakhiran `/exec` ke `AUTH_GAS_URL` di bawah.
 *   3. Commit & push ke GitHub — seluruh perangkat otomatis tersinkron!
 * ============================================================================
 */
(function (window) {
  'use strict';

  window.KAKAP_PORTAL_CONFIG = {
    // URL Web App Google Apps Script (/exec) aktif secara global di semua HP & PC:
    AUTH_GAS_URL: 'https://script.google.com/macros/s/AKfycbwYp1vB6NkBKxXVWLVZTW-XXRTwxRyz_HMZpyUKuVA3TzBqvtEFuQj8J7IcYRSscpyt/exec'
  };
})(window);

