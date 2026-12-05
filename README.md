# Dashboard Ruang Kakap

RSUD dr. Soedarso Pontianak — Instalasi Rawat Inap (Tim I & Tim II, 41 bed).

Dashboard web untuk memantau sensus harian rawat inap, keterisian 41 bed, triase EWS/NEWS2, operan shift SBAR, indikator mutu rumah sakit (BOR, AVLOS, TOI, BTO, NDR, GDR, grafik Barber-Johnson), dan kepatuhan Clinical Pathway pagi (PMKP). Data sudah disiapkan mengikuti struktur HL7 FHIR Release 4 (SatuSehat).

## Akses Online

- Live dashboard (GitHub Pages): [https://yadhie28.github.io/dashboard-ruang-kakap/](https://yadhie28.github.io/dashboard-ruang-kakap/)
- Repositori GitHub: [https://github.com/yadhie28/dashboard-ruang-kakap](https://github.com/yadhie28/dashboard-ruang-kakap)

## Menjalankan Secara Lokal

### 1. Klik ganda di Mac

Buka folder proyek ini, lalu klik ganda `start_server.command` (atau shortcut di Desktop). Server lokal Python akan menyala dan membuka `http://localhost:3000` di browser.

### 2. Lewat Terminal

```bash
cd /Users/rusmulyadiiskandar/.gemini/antigravity/scratch/dashboard-ruang-kakap
python3 server.py
```

Setelah server aktif, buka `http://localhost:3000`.

### 3. Lewat Antigravity IDE / VS Code

Pilih **File > Open Folder...**, arahkan ke `/Users/rusmulyadiiskandar/.gemini/antigravity/scratch/dashboard-ruang-kakap`, lalu jadikan folder tersebut sebagai workspace aktif.

## Modul Utama

1. **Sensus harian & keseimbangan shift (Pagi, Sore, Malam)**
   Menghitung keseimbangan bangsal dengan rumus $\text{Free Bed} + \text{Px Sekarang} = \text{Px Awal} + \text{Px Baru} - \text{Px Meninggal} - \text{Px Pulang} - \text{Px Pindah}$, lengkap dengan format ringkasan WhatsApp untuk kepala ruangan dan grup jaga.
2. **Denah bed (41 bed) & operan SBAR**
   Menampilkan kamar Tim I (21 bed) dan Tim II (20 bed) dengan status keterisian langsung dari spreadsheet, skor EWS/NEWS2, serta catatan SBAR per pasien.
3. **Indikator mutu rawat inap & grafik Barber-Johnson**
   Menghitung BOR, AVLOS, TOI, BTO, NDR, dan GDR bulanan maupun tahunan.
4. **Kepatuhan Clinical Pathway harian pagi (PMKP)**
   Diukur sekali sehari pada jam 07.00 WIB dari seluruh tab spreadsheet dengan rumus $\text{Kepatuhan CP} = \frac{\text{Nominator (Pasien Sesuai Seluruh Aspek)}}{\text{Denominator (Pasien Inklusi CP)}} \times 100\%$. Penilaian mencakup 6 aspek: kontrol LOS ($\le 7$ hari), diagnostik/penunjang, farmakoterapi, asuhan medis dan keperawatan, nutrisi/diet, serta edukasi dan discharge planning, disertai penapisan inklusi dan eksklusi dari 41 pasien bangsal.
5. **Analitik bangsal (semua tab)**
   Menampilkan Top 10 DPJP (basis 41 pasien unik), Top 10 diagnosa medis terstandarisasi, dan sebaran penjamin (BPJS Kelas 1, 2, 3).

## Struktur Kamar & Bed (41 Bed)

- **Tim I (21 Bed)**
  - Kamar Kakap 1 (Pria): Bed 1.1, 1.2, 1.3, 1.4
  - Kamar Kakap 2 (Wanita): Bed 2.1, 2.2, 2.3, 2.4
  - Kamar Kakap 3 (Wanita): Bed 3.1, 3.2, 3.3, 3.4
  - Kamar Kakap 4 (Wanita): Bed 4.1, 4.2, 4.3, 4.4
  - Kamar Kakap 5 (Pria): Bed 5.1, 5.2, 5.3, 5.4
  - Kamar Bed Isolasi (Khusus): Bed Isolasi (Bed 41)
- **Tim II (20 Bed)**
  - Kamar Kakap 6 (Pria): Bed 6.1, 6.2, 6.3, 6.4
  - Kamar Kakap 7 (Pria): Bed 7.1, 7.2, 7.3, 7.4
  - Kamar Kakap 8 (Wanita): Bed 8.1, 8.2, 8.3, 8.4
  - Kamar Kakap 9 (Pria): Bed 9.1, 9.2, 9.3, 9.4
  - Kamar Kakap 10 (Wanita): Bed 10.1, 10.2, 10.3, 10.4

## Sinkronisasi Data & Pengujian

Tarik dan olah data manual dari Google Sheets:

```bash
python3 run_build_data.py --download
```

Hitung sensus shift atau audit Clinical Pathway secara terpisah:

```bash
python3 shift_census_calculator.py
python3 cp_mvp_engine.py
```

Jalankan pengujian otomatis untuk logika mutasi shift dan daftar tugas pasien:

```bash
node tests/test_shift_mutasi.js
node tests/test_tugas_pasien.js
```

Hak cipta &copy; 2026 Ns. Rusmulyadi, S.Kep., M.A.R.S. — Ruang Kakap RSUD dr. Soedarso Pontianak.
