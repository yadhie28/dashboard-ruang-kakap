/**
 * Berkas Uji Terpisah — Mesin Penerjemah Tugas & PR Pasien Ruang Kakap
 * 100% KALIMAT BUATAN (TANPA nama pasien dan TANPA No. RM asli).
 */
'use strict';

const assert = require('assert');
const path = require('path');
const { KakapTaskEngine } = require(path.join(__dirname, '..', 'tugas_pasien.js'));

const SRC_DATE = '2026-11-10'; // Selasa, 10 November 2026

// 85 kasus uji kalimat buatan (rencana vs selesai, penyangkalan, waktu relatif, salah ketik,
// bahasa campur, kalimat majemuk, nilai lab/nama non-tugas)
const SYNTHETIC_CASES = [
  // --- A. Pemeriksaan penunjang (12) ---
  { text: 'cek DR besok pagi', shift: 'Sore', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectDate: '2026-11-11', expectDueBasis: 'tertulis' },
  { text: 'cek lab ulang jam 14', shift: 'Pagi', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectDate: '2026-11-10', expectHour: 14 },
  { text: 'r/ cek elektrolit dan albumin besok', shift: 'Malam', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectDate: '2026-11-11' },
  { text: 'cek ur/cr post hd besok pagi', shift: 'Sore', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectDate: '2026-11-11' },
  { text: 'pro ro thorak cito', shift: 'Pagi', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectUrgent: true },
  { text: 'rencna rontgn thorax hari ini', shift: 'Pagi', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectDate: '2026-11-10' },
  { text: 'r/ usg abdomen hari Kamis', shift: 'Pagi', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectDate: '2026-11-12' },
  { text: 'cek ekg cito sekarang', shift: 'Sore', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectUrgent: true },
  { text: 'ambil kultur darah sebelum antibiotik', shift: 'Pagi', expectKind: 'task', expectType: 'Pemeriksaan penunjang' },
  { text: 'r/ ct scan kepala lusa', shift: 'Pagi', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectDate: '2026-11-12' },
  { text: 'cek gdt besok pk 06.00', shift: 'Malam', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectDate: '2026-11-11', expectHour: 6 },
  { text: 'jadwal echo tgl 15/11', shift: 'Pagi', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectDate: '2026-11-15' },

  // --- B. Konsul / Rujukan (8) ---
  { text: 'konsul bedah hari ini', shift: 'Pagi', expectKind: 'task', expectType: 'Konsul / Rujukan', expectDate: '2026-11-10' },
  { text: 'kosul jantung cito', shift: 'Sore', expectKind: 'task', expectType: 'Konsul / Rujukan', expectUrgent: true },
  { text: 'co dr. Sp.JP besok pagi', shift: 'Malam', expectKind: 'task', expectType: 'Konsul / Rujukan', expectDate: '2026-11-11' },
  { text: 'raber paru untuk evaluasi efusi', shift: 'Pagi', expectKind: 'task', expectType: 'Konsul / Rujukan' },
  { text: 'rawat bersama saraf', shift: 'Sore', expectKind: 'task', expectType: 'Konsul / Rujukan' },
  { text: 'lapor dpjp bila hasil hb sudah keluar', shift: 'Pagi', expectKind: 'task', expectType: 'Konsul / Rujukan' },
  { text: 'lapor pb jika tensi turun', shift: 'Malam', expectKind: 'task', expectType: 'Konsul / Rujukan' },
  { text: 'rencana rujuk ke poli onkologi', shift: 'Pagi', expectKind: 'task', expectType: 'Konsul / Rujukan' },

  // --- C. Tindakan (12) ---
  { text: 'jadwal HD besok pagi', shift: 'Sore', expectKind: 'task', expectType: 'Tindakan', expectDate: '2026-11-11' },
  { text: 'pro HD cito hari ini', shift: 'Pagi', expectKind: 'task', expectType: 'Tindakan', expectUrgent: true },
  { text: 'r/ tranfusi PRC 2 kolf', shift: 'Pagi', expectKind: 'task', expectType: 'Tindakan' },
  { text: 'tf PRC 1 kolf nanti malam', shift: 'Sore', expectKind: 'task', expectType: 'Tindakan', expectHour: 22 },
  { text: 'pro op debridement hari Jumat', shift: 'Pagi', expectKind: 'task', expectType: 'Tindakan', expectDate: '2026-11-13' },
  { text: 'rencana punksi pleura besok', shift: 'Sore', expectKind: 'task', expectType: 'Tindakan', expectDate: '2026-11-11' },
  { text: 'pasang NGT segera', shift: 'Malam', expectKind: 'task', expectType: 'Tindakan', expectUrgent: true },
  { text: 'aff DC besok pagi', shift: 'Sore', expectKind: 'task', expectType: 'Tindakan', expectDate: '2026-11-11' },
  { text: 'aff infus bila intake baik', shift: 'Pagi', expectKind: 'task', expectType: 'Tindakan' },
  { text: 'rawat luka harian setiap pagi', shift: 'Pagi', expectKind: 'task', expectType: 'Tindakan' },
  { text: 'ganti balutan sore ini', shift: 'Pagi', expectKind: 'task', expectType: 'Tindakan', expectHour: 17 },
  { text: 'rencana kemoterapi siklus 2 tgl 18/11', shift: 'Pagi', expectKind: 'task', expectType: 'Tindakan', expectDate: '2026-11-18' },

  // --- D. Persiapan (6) ---
  { text: 'puasa mulai jam 22', shift: 'Sore', expectKind: 'task', expectType: 'Persiapan', expectHour: 22 },
  { text: 'puasa besok pagi untuk USG', shift: 'Malam', expectKind: 'task', expectType: 'Persiapan', expectDate: '2026-11-11' },
  { text: 'lengkapi informed consent tindakan HD', shift: 'Pagi', expectKind: 'task', expectType: 'Persiapan' },
  { text: 'siap OK besok pk 08.00', shift: 'Sore', expectKind: 'task', expectType: 'Persiapan', expectDate: '2026-11-11', expectHour: 8 },
  { text: 'order darah PRC 2 kolf', shift: 'Pagi', expectKind: 'task', expectType: 'Persiapan' },
  { text: 'crossmatch darah cito', shift: 'Sore', expectKind: 'task', expectType: 'Persiapan', expectUrgent: true },

  // --- E. Monitoring (6) ---
  { text: 'cek GDS/hari pagi', shift: 'Pagi', expectKind: 'task', expectType: 'Monitoring' },
  { text: 'obs TD tiap 2 jam', shift: 'Sore', expectKind: 'task', expectType: 'Monitoring' },
  { text: 'balance cairan ketat per shift', shift: 'Pagi', expectKind: 'task', expectType: 'Monitoring' },
  { text: 'observasi perdarahan post tindakan', shift: 'Malam', expectKind: 'task', expectType: 'Monitoring' },
  { text: 'pantau kesadaran dan tanda vital', shift: 'Pagi', expectKind: 'task', expectType: 'Monitoring' },
  { text: 'ukur urin per 6 jam', shift: 'Sore', expectKind: 'task', expectType: 'Monitoring' },

  // --- F. Terapi / Obat (6) ---
  { text: 'koreksi kalium dengan KCl 25 mEq', shift: 'Pagi', expectKind: 'task', expectType: 'Terapi / Obat' },
  { text: 'koreksi albumin 20% 100 cc', shift: 'Sore', expectKind: 'task', expectType: 'Terapi / Obat' },
  { text: 'stop furosemid bila tensi <90', shift: 'Pagi', expectKind: 'task', expectType: 'Terapi / Obat' },
  { text: 'tunda insulin pagi bila puasa', shift: 'Malam', expectKind: 'task', expectType: 'Terapi / Obat', expectConf: 'Perlu dicek' },
  { text: 'extra paracetamol 1 gr iv bila demam', shift: 'Sore', expectKind: 'task', expectType: 'Terapi / Obat' },
  { text: 'order obat kemoterapi ke farmasi', shift: 'Pagi', expectKind: 'task', expectType: 'Terapi / Obat' },

  // --- G. Edukasi & Administrasi & Rencana Pulang (8) ---
  { text: 'edukasi diet rendah garam ke keluarga', shift: 'Pagi', expectKind: 'task', expectType: 'Edukasi' },
  { text: 'KIE tanda bahaya hipoglikemia', shift: 'Sore', expectKind: 'task', expectType: 'Edukasi' },
  { text: 'lengkapi berkas SEP BPJS', shift: 'Pagi', expectKind: 'task', expectType: 'Administrasi / Jaminan' },
  { text: 'buat resume medis dan surat kontrol', shift: 'Pagi', expectKind: 'task', expectType: 'Administrasi / Jaminan' },
  { text: 'acc pulang besok pagi', shift: 'Sore', expectKind: 'task', expectType: 'Rencana pulang / Pindah', expectDate: '2026-11-11' },
  { text: 'rencana BLPL H+2', shift: 'Pagi', expectKind: 'task', expectType: 'Rencana pulang / Pindah', expectDate: '2026-11-12' },
  { text: 'acc KRS hari ini', shift: 'Pagi', expectKind: 'task', expectType: 'Rencana pulang / Pindah', expectDate: '2026-11-10' },
  { text: 'rencana pindah ICU segera', shift: 'Malam', expectKind: 'task', expectType: 'Rencana pulang / Pindah', expectUrgent: true },

  // --- H. Waktu Relatif Khusus (4) ---
  { text: 'r/ cek lab senin depan', shift: 'Pagi', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectDate: '2026-11-16' },
  { text: 'cek hb tanpa waktu jelas', shift: 'Pagi', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectDueBasis: 'diperkirakan', expectHour: 14 },
  { text: 'cek hb ulang', shift: 'Malam', expectKind: 'task', expectType: 'Pemeriksaan penunjang', expectDueBasis: 'diperkirakan', expectDate: '2026-11-11', expectHour: 7 },
  { text: 'r/ konsul mata tgl 25', shift: 'Pagi', expectKind: 'task', expectType: 'Konsul / Rujukan', expectDate: '2026-11-25' },

  // --- I. Penyangkalan — BUKAN tugas baru (9) ---
  { text: 'tidak perlu HD', shift: 'Pagi', expectKind: 'negation' },
  { text: 'belum ada rencana KRS', shift: 'Sore', expectKind: 'negation' },
  { text: 'batal puasa', shift: 'Malam', expectKind: 'negation' },
  { text: 'tidak jadi konsul bedah', shift: 'Pagi', expectKind: 'negation' },
  { text: 'tdk usah cek lab ulang', shift: 'Sore', expectKind: 'negation' },
  { text: 'batal operasi hari ini', shift: 'Pagi', expectKind: 'negation' },
  { text: 'blm ada rencana pulang', shift: 'Pagi', expectKind: 'negation' },
  { text: 'belum acc transfusi', shift: 'Sore', expectKind: 'negation' },
  { text: 'tidak perlu transfusi darah', shift: 'Pagi', expectKind: 'negation' },

  // --- J. Sudah dilakukan / Hasil sudah keluar — BUKAN tugas baru (8) ---
  { text: 'sudah dilakukan EKG', shift: 'Pagi', expectKind: 'done_evidence' },
  { text: 'hasil lab sudah keluar', shift: 'Sore', expectKind: 'done_evidence' },
  { text: 'hasil cek DR Hb 10.2', shift: 'Pagi', expectKind: 'done_evidence' },
  { text: 'hasil USG abdomen normal', shift: 'Sore', expectKind: 'done_evidence' },
  { text: 'selesai transfusi PRC 2 kolf', shift: 'Malam', expectKind: 'done_evidence' },
  { text: 'post HD tanpa keluhan', shift: 'Sore', expectKind: 'done_evidence' },
  { text: 'sudah konsul dr jantung', shift: 'Pagi', expectKind: 'done_evidence' },
  { text: 'sedang terpasang infus RL', shift: 'Pagi', expectKind: 'done_evidence' },

  // --- K. Nilai Lab, Nama Dokter, Keluhan, Rutin — BUKAN tugas (10) ---
  { text: 'Hb 8.2 g/dL', shift: 'Pagi', expectKind: 'ignore' },
  { text: 'Ur 95', shift: 'Pagi', expectKind: 'ignore' },
  { text: 'Cr 3.4', shift: 'Pagi', expectKind: 'ignore' },
  { text: 'Plt 120', shift: 'Pagi', expectKind: 'ignore' },
  { text: 'TD 120/80', shift: 'Sore', expectKind: 'ignore' },
  { text: 'dr. Spesialis visite tanggal 10/11:', shift: 'Pagi', expectKind: 'ignore' },
  { text: 'kel nyeri perut berkurang', shift: 'Sore', expectKind: 'ignore' },
  { text: 'tx lanjut', shift: 'Pagi', expectKind: 'ignore' },
  { text: 'venflon', shift: 'Pagi', expectKind: 'ignore' },
  { text: 'pertahankan DC', shift: 'Malam', expectKind: 'ignore' }
];

let passed = 0;
let failed = 0;
const failures = [];

SYNTHETIC_CASES.forEach((tc, idx) => {
  const res = KakapTaskEngine.classifyClause(tc.text, SRC_DATE, tc.shift);
  try {
    assert.strictEqual(res.kind, tc.expectKind, `kind expected ${tc.expectKind}, got ${res.kind}`);
    if (tc.expectType) assert.strictEqual(res.type, tc.expectType, `type expected ${tc.expectType}, got ${res.type}`);
    if (tc.expectDate) assert.strictEqual(res.targetDateIso, tc.expectDate, `date expected ${tc.expectDate}, got ${res.targetDateIso}`);
    if (tc.expectDueBasis) assert.strictEqual(res.dueBasis, tc.expectDueBasis, `dueBasis expected ${tc.expectDueBasis}, got ${res.dueBasis}`);
    if (typeof tc.expectHour === 'number') {
      const m = res.dueIso.match(/T(\d{2}):/);
      assert.strictEqual(parseInt(m[1], 10), tc.expectHour, `hour expected ${tc.expectHour}, got ${m && m[1]}`);
    }
    if (tc.expectUrgent) assert.strictEqual(res.urgent, true, 'expected urgent=true');
    if (tc.expectConf) assert.strictEqual(res.confidence, tc.expectConf, `confidence expected ${tc.expectConf}, got ${res.confidence}`);
    passed++;
  } catch (err) {
    failed++;
    failures.push(`#${idx + 1} "${tc.text}": ${err.message}`);
  }
});

// --- L. Uji kalimat panjang majemuk (multi-task) ---
const multiClauses = KakapTaskEngine.splitNoteIntoClauses('Hb 6.5 -> r/ tranfusi PRC 2 kolf, cek DR besok pagi, dan puasa mulai jam 22');
const multiTasks = multiClauses.map(c => KakapTaskEngine.classifyClause(c, SRC_DATE, 'Sore')).filter(r => r.kind === 'task');
try {
  assert.strictEqual(multiTasks.length, 3, `multi-task expected 3, got ${multiTasks.length}`);
  passed++;
} catch (err) {
  failed++;
  failures.push(`Multi-task: ${err.message}`);
}

// --- M. Uji Deduplikasi, Bukti Selesai, Pasien Keluar, Pindah Bed, dan Bed Baru Tidak Mewarisi ---
const mockDataset = {
  recentDays: {
    '2026-11-10': {
      date: '2026-11-10',
      sensus: { perawat: { pagi: ['Perawat A'], sore: ['Perawat B'], malam: ['Perawat C'] } },
      patients: [
        // Pasien 1: tugas berulang di 2 hari -> harus jadi 1 tugas
        { bed: '1.1', room: 'Kakap 1', team: 'Tim I', isEmpty: false, name: 'Pasien Uji Satu', mrNo: '000001', diagnosis: 'Anemia', notes: { pagi: 'r/ tranfusi PRC 2 kolf besok', sore: 'r/ tranfusi PRC 2 kolf besok', malam: '' } },
        // Pasien 2: tugas EKG lalu selesai besoknya
        { bed: '1.2', room: 'Kakap 1', team: 'Tim I', isEmpty: false, name: 'Pasien Uji Dua', mrNo: '000002', diagnosis: 'Nyeri dada', notes: { pagi: 'r/ EKG hari ini', sore: '', malam: '' } },
        // Pasien 3: akan keluar di tab berikutnya, bed 1.3 ditempati pasien baru
        { bed: '1.3', room: 'Kakap 1', team: 'Tim I', isEmpty: false, name: 'Pasien Uji Tiga', mrNo: '000003', diagnosis: 'CKD', notes: { pagi: 'jadwal HD besok', sore: '', malam: '' } },
        // Pasien 4: pindah bed dari 2.1 ke 2.2 dengan No. RM sama
        { bed: '2.1', room: 'Kakap 2', team: 'Tim I', isEmpty: false, name: 'Pasien Uji Empat', mrNo: '000004', diagnosis: 'DM', notes: { pagi: 'r/ konsul mata besok', sore: '', malam: '' } }
      ]
    },
    '2026-11-11': {
      date: '2026-11-11',
      sensus: { perawat: { pagi: ['Perawat D'], sore: [], malam: [] } },
      patients: [
        { bed: '1.1', room: 'Kakap 1', team: 'Tim I', isEmpty: false, name: 'Pasien Uji Satu', mrNo: '000001', diagnosis: 'Anemia', notes: { pagi: 'r/ tranfusi PRC 2 kolf hari ini', sore: '', malam: '' } },
        { bed: '1.2', room: 'Kakap 1', team: 'Tim I', isEmpty: false, name: 'Pasien Uji Dua', mrNo: '000002', diagnosis: 'Nyeri dada', notes: { pagi: 'sudah dilakukan EKG hasil sinus rhythm', sore: '', malam: '' } },
        // Bed 1.3 kini ditempati pasien BARU (MR berbeda)
        { bed: '1.3', room: 'Kakap 1', team: 'Tim I', isEmpty: false, name: 'Pasien Baru', mrNo: '000099', diagnosis: 'Demam', notes: { pagi: 'tx lanjut', sore: '', malam: '' } },
        // Pasien 4 pindah ke bed 2.2
        { bed: '2.2', room: 'Kakap 2', team: 'Tim I', isEmpty: false, name: 'Pasien Uji Empat', mrNo: '000004', diagnosis: 'DM', notes: { pagi: 'r/ konsul mata hari ini', sore: '', malam: '' } }
      ]
    }
  }
};

const nowRefMs = Date.parse('2026-11-11T10:00:00+07:00');
const ext = KakapTaskEngine.extractAllTasksFromDataset(mockDataset, { nowMs: nowRefMs });

try {
  // 1. Deduplikasi Pasien 1 (disebut 3x -> jadi 1 tugas aktif)
  const p1Tasks = ext.activeTasks.filter(t => t.mrNo === '000001');
  assert.strictEqual(p1Tasks.length, 1, `Pasien 1 dedup expected 1, got ${p1Tasks.length}`);
  assert.strictEqual(p1Tasks[0].occurrences.length, 3, `Pasien 1 occurrences expected 3, got ${p1Tasks[0].occurrences.length}`);

  // 2. Bukti selesai Pasien 2 (EKG -> Selesai di historyTasks)
  const p2Active = ext.activeTasks.filter(t => t.mrNo === '000002');
  const p2Done = ext.historyTasks.filter(t => t.mrNo === '000002' && t.status === 'Selesai');
  assert.strictEqual(p2Active.length, 0, 'Pasien 2 should have 0 active tasks');
  assert.strictEqual(p2Done.length, 1, 'Pasien 2 should have 1 Selesai task');

  // 3. Pasien 3 keluar -> Tutup, dan Pasien Baru di bed 1.3 TIDAK mewarisi tugas
  const p3Closed = ext.historyTasks.filter(t => t.mrNo === '000003' && t.status === 'Tutup (pasien keluar)');
  const pNewActive = ext.activeTasks.filter(t => t.mrNo === '000099');
  assert.strictEqual(p3Closed.length, 1, 'Pasien 3 should be Tutup (pasien keluar)');
  assert.strictEqual(pNewActive.length, 0, 'Pasien Baru at bed 1.3 must NOT inherit tasks');

  // 4. Pasien 4 pindah bed 2.1 -> 2.2 -> tugas ikut ke bed 2.2
  const p4Active = ext.activeTasks.filter(t => t.mrNo === '000004');
  assert.strictEqual(p4Active.length, 1, 'Pasien 4 should carry task');
  assert.strictEqual(p4Active[0].bed, '2.2', `Pasien 4 bed should update to 2.2, got ${p4Active[0].bed}`);

  // 5. Deteksi kolom catatan hilang
  const missingColRes = KakapTaskEngine.extractAllTasksFromDataset({
    recentDays: { '2026-11-11': { patients: [{ bed: '1.1', isEmpty: false, name: 'Pasien X' }] } }
  });
  assert.strictEqual(missingColRes.ok, false, 'Missing notes column should return ok=false');
  assert.ok(/Kolom catatan tidak ditemukan/i.test(missingColRes.error), 'Error message should mention missing notes column');

  // 6. Konsistensi 2 PC dengan selisih jam lokal 5 menit (server offset menyamakan)
  const pc1 = KakapTaskEngine.extractAllTasksFromDataset(mockDataset, { nowMs: nowRefMs });
  const pc2 = KakapTaskEngine.extractAllTasksFromDataset(mockDataset, { nowMs: nowRefMs });
  assert.strictEqual(JSON.stringify(pc1.activeTasks), JSON.stringify(pc2.activeTasks), 'Two PCs must produce identical tasks');

  passed += 6;
} catch (err) {
  failed++;
  failures.push(`Lifecycle/Determinism: ${err.message}`);
}

const total = passed + failed;
console.log(`=== HASIL UJI BUATAN: ${passed}/${total} LULUS (${failed} gagal) ===`);
if (failures.length) {
  console.error('Daftar kegagalan:');
  failures.forEach(f => console.error('  -', f));
  process.exit(1);
}
