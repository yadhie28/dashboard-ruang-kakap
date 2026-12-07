# Inventaris Sumber Data — Dashboard Ruang Kakap

**Tanggal Audit:** 4 Desember 2026  
**Sumber Nyata:** Google Sheets `Laporan_Kakap Nov_2026` (30 tab tanggal: 3 Nov – 2 Des 2026; 41 bed, 2 tim).  
**Keterangan Status:** **(A)** Langsung dari spreadsheet • **(B)** Dihitung dari data nyata • **(C)** Fakta tetap benar • **(D)** Tidak ada dasar → dihapus/diganti jujur.

| Komponen / Elemen Dashboard | Status | Sumber / Rumus / Tindakan |
|---|---|---|
| **Integrasi SIMRS Rawat Inap Soedarso (`http://192.168.234.100/rawatinap/`)** | **(A/B — Audit 7 Des 2026)** | Ekstraksi *read-only* 257 episode Ruang Kakap (38 aktif + 219 keluar: 173 BLPL, 11 APS, 8 Pindah, 27 Meninggal [`<48j=4`, `>=48j=23`]), Diagnosa ICD-10/ICD-9 resmi (186 exact + 46 fallback), 4 modul PPI (Hand Hygiene 100,0% [866/866], APD 94,34% [100/106], HAIs Aktif 19 IV Line [18 ≥4 hari] / HAIs Lama 218 pasien [0 HAIs]), 3 kasus Lab Kritis (100% terkonfirmasi, 0/3 ≤30 mnt), & audit bukti klinis CP berbasis `simrs_enrichment.json` (0 PII plaintext, identitas penuh terenkripsi AES-256-CTR di `clinicalVault`). |
| **Integrasi Portal Mutu RSDS — SELIMUT HIJAU (`https://mutursds.id/selimuthijau/`)** | **(A/B — Audit 7 Des 2026)** | Ekstraksi *read-only* 11 indikator INM unit gabungan No. 70/119 **`Ruangan Kakap (Enggang Gading)`** + 10 pembanding capaian RS 2026 (`lpinmr.xhtml`, `2026-01..2026-12`, nol PII). Era Kakap (Nov–Des): Hasil Kritis Lab Nov `4/4 (100%)` (kontradiksi dengan log SIMRS 7 Des `0/3 ≤30 mnt`); 9 indikator lain `0/0` (perlu kepatuhan input bulanan). |
| Kapasitas 41 TT (Tim I: bed 1–20 + isolasi 41 = 21 bed; Tim II: bed 21–40 = 20 bed; 4 bed/kamar, tanpa ekstra bed; pemisahan Pria/Wanita; 3 shift WIB; standar Kemenkes) | **(C)** | Fakta tetap yang benar (penyebut BOR = 41 TT) |
| Data pasien (Bed, Tgl Masuk, Nama/No. RM, Jaminan, DPJP, Diagnosa, Catatan Shift) | **(A)** | Tab harian Google Sheets `Laporan_Kakap Nov_2026` (identitas di balik login portal perawat) |
| Hari Perawatan (1.155 HP), Jumlah Hari (30 hari: 3 Nov – 2 Des 2026), Pasien Unik (228), Pasien Keluar (202: BLPL 136, APS 31, Pindah 0, Meninggal 35 [>48j: 31]) | **(B)** | Dihitung dari sensus harian & status keluar nyata |
| BOR (93,90%), **AVLOS (5,72 hari)**, TOI (0,37 hari), BTO (4,93x/30 hr; proyeksi 1 thn ~59,9x), GDR (173,27‰), NDR (153,47‰) | **(B)** | Rumus baku Kemenkes. **Perbaikan kritis:** AVLOS sebelumnya 29,6 hari akibat 1 salah ketik tahun masuk `12/11/2016` (LOS 3.653 hari); kini dibetulkan ke rumus baku `1.155 ÷ 202 = 5,72 hari`. |
| Top 10 DPJP, Diagnosa, dan Jaminan | **(B)** | Dihitung dari **228 pasien unik (deduplikasi No. RM)** di seluruh 30 tab; label salah *"DIUKUR PER HARI DI PAGI HARI (07:00 WIB)"* diperbaiki sesuai kenyataan |
| Label *"LIVE SENSUS"*, *"Hari Ini"*, periode tetap (*"Nov 2026"*, *"November 2026"*, *"Tahun 2026"*) | **(D)** | **Dibersihkan** → mengikuti tanggal data nyata (`LIVE SENSUS` hanya jika data hari ini WIB; periode otomatis dari rentang data) |
| Klaim *"Otomatisasi Cloud GitHub Actions ... 100% bebas pengiriman berulang"* & *"Terjadwal Harian"* × 3 | **(D)** | **Dihapus/diganti jujur** → workflow GitHub Actions saat ini hanya Mode Mandiri (publikasi statis saat push, tanpa jadwal tarik otomatis) |
| Klaim *"Sesuai instruksi Komite Mutu RSUD dr. Soedarso..."* & *"100% Lokal di Browser • Tanpa AI Online"* | **(D)** | **Diganti netral** (tanpa menyebut instruksi tanpa nomor dokumen; keterangan teknis disederhanakan) |
| Menu *Pencatatan Relasional (Mode Mandiri)* | **(A/B)** | Disimpan di `localStorage` PC nurse station & disinkronkan dari data asli `dashboard_data.json` (tidak ada pasien contoh/dummy) |
| Katalog 3S (`sdki_siki_slki_data.js`: 149 SDKI, 98 SIKI, 81 SLKI), Daftar Perawat (dari sheet), 5 Template CP (`cp_master_templates.json`) | **(C/Verifikasi)** | Jumlah SDKI cocok (149); tidak ada entri contoh (0 tindakan); 5 template CP & pemetaan SIKI/SLKI ditandai **perlu verifikasi** terhadap dokumen resmi PPNI/RS; tombol reset CP sudah memakai konfirmasi `"Yakin?"` dan tidak menyentuh data pasien |
| Template CPPT SOAPIER (`cppt_generator.js`) | **(C)** | Kerangka bersih memakai `[ISI]` (tanpa tanda vital rekaan). Alamat SIMRS internal & panduan flag Chrome **tidak diubah** (hanya dilaporkan) |

