/**
 * ============================================================================
 * TUGAS & PR PASIEN RUANG KAKAP — RSUD dr. Soedarso Pontianak
 * ============================================================================
 * Rancangan 100% BACA-SAJA (Read-Only) & Deterministik:
 * - Menerjemahkan seluruh teks bebas di Google Spreadsheet Laporan Ruang Kakap
 *   (kolom Diagnosa, Catatan Shift Pagi, Sore, Malam di seluruh tab tanggal)
 *   menjadi daftar tugas/PR per pasien secara otomatis.
 * - TIDAK menulis ke Google Sheets, TIDAK pakai Apps Script, TIDAK ada formulir
 *   input manual, TIDAK mengirim data ke layanan AI online.
 * - Semua PC nurse station menghasilkan daftar tugas yang IDENTIK karena
 *   menggunakan data, aturan kamus, dan jam server yang sama.
 * - Privasi UU PDP: mengikuti Mode Klinis (PIN). Saat terkunci hanya tampil
 *   nomor bed dan jumlah tugas. Setelah PIN dibuka, tampil nama, tugas, dan
 *   kutipan catatan asli.
 * ============================================================================
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    const api = factory();
    root.KakapTaskEngine = api.KakapTaskEngine;
    root.KakapTasks = api.KakapTasks;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const APP_BUILD_VERSION = '20261201-pr28';
  const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
  const LOCAL_HIDE_STORAGE_KEY = 'kakap_pr_hidden_local_v1';
  const LOCAL_CHECKED_STORAGE_KEY = 'kakap_pr_checked_local_v1';

  const TASK_TYPES = [
    'Pemeriksaan penunjang',
    'Konsul / Rujukan',
    'Tindakan',
    'Persiapan',
    'Monitoring',
    'Terapi / Obat',
    'Edukasi',
    'Administrasi / Jaminan',
    'Rencana pulang / Pindah',
    'Instruksi DPJP'
  ];

  // =========================================================================
  // 1. UTILITAS WAKTU WIB & JAM SERVER
  // =========================================================================
  function getServerNowMs(overrideNowMs) {
    if (typeof overrideNowMs === 'number' && !Number.isNaN(overrideNowMs)) {
      return overrideNowMs;
    }
    const offset = (typeof window !== 'undefined' && typeof window.__KAKAP_SERVER_CLOCK_OFFSET_MS === 'number')
      ? window.__KAKAP_SERVER_CLOCK_OFFSET_MS
      : 0;
    return Date.now() + offset;
  }

  function getWibParts(ms) {
    const d = new Date(ms + WIB_OFFSET_MS);
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      dow: d.getUTCDay() // 0=Minggu .. 6=Sabtu
    };
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function makeWibIso(year, month, day, hour, minute) {
    return `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:00+07:00`;
  }

  function makeWibDateStr(year, month, day) {
    return `${year}-${pad2(month)}-${pad2(day)}`;
  }

  function parseIsoDateParts(isoDateStr) {
    const m = String(isoDateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    return { year: parseInt(m[1], 10), month: parseInt(m[2], 10), day: parseInt(m[3], 10) };
  }

  function addDaysToIsoDate(isoDateStr, deltaDays) {
    const p = parseIsoDateParts(isoDateStr);
    if (!p) return isoDateStr;
    const dt = new Date(Date.UTC(p.year, p.month - 1, p.day + deltaDays));
    return makeWibDateStr(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }

  function getIsoDow(isoDateStr) {
    const p = parseIsoDateParts(isoDateStr);
    if (!p) return 0;
    return new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  }

  function getCurrentWibDateStr(nowMs) {
    const p = getWibParts(getServerNowMs(nowMs));
    return makeWibDateStr(p.year, p.month, p.day);
  }

  function getCurrentShiftWib(nowMs) {
    const p = getWibParts(getServerNowMs(nowMs));
    if (p.hour >= 7 && p.hour < 14) return 'Pagi';
    if (p.hour >= 14 && p.hour < 20) return 'Sore';
    return 'Malam';
  }

  function formatWibDateShort(isoDateStr) {
    const p = parseIsoDateParts(isoDateStr);
    if (!p) return isoDateStr || '-';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    return `${p.day} ${months[p.month - 1] || p.month}`;
  }

  function formatDueLabel(dueIso, dueBasis) {
    if (!dueIso) return '-';
    const ms = Date.parse(dueIso);
    if (Number.isNaN(ms)) return dueIso;
    const p = getWibParts(ms);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const base = `${p.day} ${months[p.month - 1]} ${pad2(p.hour)}.${pad2(p.minute)} WIB`;
    return dueBasis === 'tertulis' ? `${base} (tertulis)` : `${base} (diperkirakan)`;
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function stableHash(str) {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  // =========================================================================
  // 2. KAMUS & NORMALISASI BAHASA CATATAN PERAWAT RUANG KAKAP
  // =========================================================================
  function normalizeForMatching(raw) {
    let s = String(raw || '').toLowerCase();
    // Normalisasi salah ketik & singkatan nyata dari catatan Ruang Kakap
    const replacements = [
      [/\btr[ae]?n?sf?usi\b|\btrf\b/g, 'transfusi'],
      [/\btranfusi\b/g, 'transfusi'],
      [/\btf\s+(?=(prc|tc|wb|ffp|darah|\d+\s*kolf))/g, 'transfusi '],
      [/\bkosul\b|\bkonusl\b|\bkonsult\b/g, 'konsul'],
      [/\bco\.?\s+(?=dr|sp|bedah|ipd|paru|jantung|saraf|neuro|mata|tht|kulit|obgyn|uro|ortho|anestesi|gizi|rehab|jiwa|psikiatri|onkologi|kgh|khom|kge?h)/g, 'konsul '],
      [/\brontgn\b|\brongen\b|\bro\s+thorak\b|\bro\s+torax\b|\bro\s+toraks\b|\bthorak\b/g, 'ro thorax'],
      [/\brencna\b|\brncana\b|\brenc\.?\s+|\brec\.?\s+/g, 'rencana '],
      [/(^|[\s,(:\->])r\/\s*/g, '$1rencana '],
      [/\bpsg\.?\s+/g, 'pasang '],
      [/\bpunksi\b/g, 'pungsi'],
      [/\bobserfasi\b|\bobsevasi\b/g, 'observasi'],
      [/\bcreatinin\b|\bcr\b/g, 'kreatinin'],
      [/\bhemodalisa\b|\bhemodialisis\b/g, 'hemodialisa'],
      [/\bpuasaa\b/g, 'puasa'],
      [/\beduksai\b/g, 'edukasi'],
      [/\bbalnce\b/g, 'balance'],
      [/\btdk\b/g, 'tidak'],
      [/\bblm\b/g, 'belum'],
      [/\bsdh\b/g, 'sudah'],
      [/\bcek\s+dr\b/g, 'cek darah rutin'],
      [/\bcek\s+dl\b/g, 'cek darah lengkap'],
      [/\bcek\s+gdt\b/g, 'cek gambaran darah tepi'],
      [/\bobs\.?\s+/g, 'observasi '],
      [/\bf\/u\b/g, 'follow up']
    ];
    for (let i = 0; i < replacements.length; i++) {
      s = s.replace(replacements[i][0], replacements[i][1]);
    }
    return s.replace(/\s+/g, ' ').trim();
  }

  // Pola penyangkalan (bukan tugas baru, sekaligus membatalkan tugas lama jika cocok)
  const NEGATION_RX = /\b(tidak\s+(?:perlu|usah|jadi|ada\s+rencana|dilakukan|usah\s+cek)|batal(?:\s+|$)|belum\s+(?:ada\s+rencana|perlu|acc)|bukan\s+rencana|tidak\s+rencana|cancel|dibatalkan)\b/i;

  // Pola sudah dilakukan / hasil sudah keluar (bukan tugas baru, menjadi bukti selesai)
  // Termasuk konvensi perawat Ruang Kakap: "(+)" = sudah dikerjakan, "SSH" = sudah selesai hasil, "terlampir di status"
  const DONE_RX = /\b(sudah\s+(?:dilakukan|selesai|keluar|masuk|diberikan|pasang|terpasang|diambil|konsul|visit|visite|hd|transfusi|pulang|blpl|krs|pindah|cek|diperiksa|dikerjakan|dikirim|acc\s+dan\s+pulang|edukasi|diambil\s+sampel)|selesai\s+(?:transfusi|hd|tindakan|operasi|cek|pungsi|konsul|kemo|kemoterapi)|hasil\s+(?:cek|lab|darah|usg|ro|rontgen|thorax|ekg|ct\s*scan|kultur|echo|endoskopi|pa|biopsi|agd|elektrolit|gds|ur|kreatinin|hb|albumin)|post\s+(?:hd|op|operasi|transfusi|pungsi|kemo)|sedang\s+terpasang|sudah\s+terpasang|telah\s+(?:dilakukan|selesai|diberikan|terpasang)|terlampir\s+di\s+status|\bssh\b|\(nr\))\b/i;
  const PLUS_DONE_RX = /\(\+\)(?!\s*(?:blsn|balasan|hasil|input)\s*[:=]?\s*\(-\))/i;
  const MINUS_PENDING_RX = /\(-\)/;

  // Pola pemicu rencana / instruksi masa depan (bisa memisahkan klausa campuran "hasil ... -> rencana ...")
  const FUTURE_CUE_RX = /\b(rencana|pro\s+|acc\s+(?:pulang|blpl|krs|hd|transfusi|op|operasi|pindah|rawat|tindakan)|cek\s+ulang|cek\s+(?:lab|darah|hb|gds|elektrolit|ur|kreatinin|albumin|kultur|agd|gambaran|sputum|bilirubin|sgot|sgpt|fungsi|koagulasi|pt|aptt|inr|feritin|asam\s+urat|kolesterol|hba1c|tsh|ft4)|jadwal\s+|siap\s+ok|puasa\b|persiapan\s+|order\s+|minta\s+darah|crossmatch|konsul\b|raber\b|rawat\s+bersama|rujuk\b|pasang\s+|aff\s+|rawat\s+luka|ganti\s+balutan|koreksi\s+|stop\s+|tunda\s+|extra\s+|loading\s+|edukasi\b|kie\b|lapor\s+(?:hasil|dpjp|dr|pb|jika|bila)|follow\s*up|pr\s*:|pr\b|observasi\s+|monitor\s+|monitoring\s+|pantau\s+|balance\s+cairan|ukur\s+urin|siapkan\s+|lengkapi\s+|urus\s+|buat\s+(?:resume|surat|sep))\b/i;

  // Pola noise klinis (nilai lab berdiri sendiri, header visite dokter, keluhan, terapi rutin lanjut)
  const NOISE_ONLY_RX = /^(?:dr\.?\s+[a-z.\s,-]+(?:sp\.?\s*[a-z-]+)?(?:\s*(?:visite|visit|tanggal|tgl)?\s*[\d/.-]*)?:?|visite\s+(?:tanggal|tgl)?\s*[\d/.-]*:?|kel(?:uhan)?\.?\s*:?.*|(?:td|n|nadi|rr|s|suhu|spo2|gcs|bb|tb|ku)\s*[:=]?\s*[\d/.,%°c\s-]+|(?:hb|ht|wbc|plt|leukosit|trombosit|ur|ureum|cr|kreatinin|egfr|na|k|cl|kalium|natrium|albumin|alb|sgot|sgpt|gds|gdp|gd2pp|bilirubin|crp|pct|lactat|ph|pco2|po2|hco3)\s*[:=]?\s*[\d.,<>-]+\s*(?:g\/dl|mg\/dl|mmol\/l|u\/l|%|\/ul|x10\^?\d)?|tx\s+lanjut|terapi\s+lanjut|lanjut\s+terapi|venflon|vemflon|pertahankan\s+(?:dc|infus|ngt|o2)|riw(?:ayat)?\s*:.*|rujukan\s+dari\s+.*|lain2\s+sesuai\s+.*|planning\s*:|radiologi\s*:|a\/i\s*:|di\s+simrs|di\s+status)$/i;

  // Kata kunci ambigu -> tingkat keyakinan "Perlu dicek"
  const AMBIGUOUS_RX = /\b(tunda|ditunda|menunggu|tunggu|belum\s+bisa|pertimbangkan|kalo|kalau|bila\s+perlu|jika\s+perlu|evaluasi\s+ulang|rencana\s*\?|\?)\b/i;

  // Kata kunci prioritas SEGERA
  const URGENT_RX = /\b(cito|segera|urgent|stat\b|emergency|darurat|secepatnya)\b/i;

  // Aturan klasifikasi 10 jenis tugas (urutan spesifik ke umum)
  const TYPE_RULES = [
    {
      type: 'Rencana pulang / Pindah',
      rx: /\b(rencana\s+pulang|rencana\s+blpl|rencana\s+krs|acc\s+pulang|acc\s+blpl|acc\s+krs|pulang\s+(?:hari\s+ini|besok|lusa|pagi|sore|malam)|boleh\s+pulang|siap\s+pulang|edukasi\s+pulang|obat\s+pulang|rencana\s+pindah|pindah\s+(?:ruang|icu|hcu|pjt|picu|nicu|kelas|kamar)|transfer\s+ke|siap\s+pindah)\b/i,
      targetExtractor: (norm) => {
        if (/pindah|transfer/.test(norm)) return 'pindah ruang';
        if (/obat\s+pulang/.test(norm)) return 'obat pulang';
        return 'rencana pulang';
      }
    },
    {
      type: 'Persiapan',
      rx: /\b(puasa|informed\s+consent|\bic\b|siap\s+ok|persiapan\s+(?:hd|transfusi|op|operasi|tindakan|endoskopi|usg|ct\s*scan|kemo|pulang)|order\s+darah|minta\s+darah|crossmatch|siapkan\s+(?:darah|prc|tc|alat|berkas|ok))\b/i,
      targetExtractor: (norm) => {
        if (/puasa/.test(norm)) return 'puasa';
        if (/informed\s+consent|\bic\b/.test(norm)) return 'informed consent';
        if (/order\s+darah|minta\s+darah|crossmatch|siapkan\s+(?:darah|prc|tc)/.test(norm)) return 'order darah';
        if (/siap\s+ok|persiapan\s+op/.test(norm)) return 'persiapan ok';
        if (/persiapan\s+hd/.test(norm)) return 'persiapan hd';
        return 'persiapan tindakan';
      }
    },
    {
      type: 'Konsul / Rujukan',
      rx: /\b(konsul\b|raber\b|rawat\s+bersama|jawaban\s+konsul|rujuk\s+ke|rencana\s+rujuk|lapor\s+(?:dpjp|dr\.?|pb|dokter\s+jaga))\b/i,
      targetExtractor: (norm) => {
        const cleaned = norm.replace(/\b(besok|lusa|hari\s+ini|nanti\s+malam|pagi|sore|malam|cito|segera|urgent|stat|tgl\.?\s*\d+(?:\/\d+)?|tanggal\s+\d+)\b/g, '').replace(/\s+/g, ' ').trim();
        const mSpec = cleaned.match(/(?:konsul|raber|rawat\s+bersama|rujuk\s+ke)\s+(?:dr\.?\s+)?([a-z0-9.\s-]{2,25})/);
        if (mSpec) return 'konsul ' + mSpec[1].trim().split(/\s+/).slice(0, 2).join(' ');
        if (/lapor/.test(cleaned)) return 'lapor dpjp';
        return 'konsul';
      }
    },
    {
      type: 'Pemeriksaan penunjang',
      rx: /\b(cek\s+(?:lab|darah\s+rutin|darah\s+lengkap|gambaran\s+darah\s+tepi|hb|ur|ureum|kreatinin|elektrolit|albumin|kultur|agd|sputum|bilirubin|sgot|sgpt|fungsi\s+hati|fungsi\s+ginjal|koagulasi|pt|aptt|inr|feritin|asam\s+urat|kolesterol|lipid|hba1c|tsh|ft4|ulang|urin|feses|bta|tcm|hiv|hbsag|anti\s+hcv)|lab\s+ulang|ambil\s+(?:sampel|darah|kultur|sputum|agd)|ekg\b|ro\s+thorax|rontgen|foto\s+(?:thorax|abdomen|pedis|polos|bno|genu|pelvis|wrist|cruris)|usg\b|ct\s*scan|mri\b|echo\b|ekokardiografi|endoskopi|kolonoskopi|bronkoskopi|biopsi\s+pa)\b/i,
      targetExtractor: (norm) => {
        const tests = [
          [/ekg/, 'ekg'],
          [/ro\s+thorax|foto\s+thorax|rontgen/, 'ro thorax'],
          [/usg\s+abdomen/, 'usg abdomen'],
          [/usg/, 'usg'],
          [/ct\s*scan/, 'ct scan'],
          [/mri/, 'mri'],
          [/echo|ekokardiografi/, 'echo'],
          [/endoskopi|kolonoskopi/, 'endoskopi'],
          [/kultur/, 'kultur'],
          [/agd/, 'agd'],
          [/elektrolit/, 'cek elektrolit'],
          [/albumin/, 'cek albumin'],
          [/kreatinin|ureum|\bur\b/, 'cek ur/cr'],
          [/darah\s+rutin|darah\s+lengkap|\bhb\b/, 'cek darah rutin/hb'],
          [/gambaran\s+darah\s+tepi/, 'cek gdt'],
          [/sputum|bta|tcm/, 'cek sputum'],
          [/lab/, 'cek lab']
        ];
        for (let i = 0; i < tests.length; i++) {
          if (tests[i][0].test(norm)) return tests[i][1];
        }
        return 'pemeriksaan penunjang';
      }
    },
    {
      type: 'Tindakan',
      rx: /\b(jadwal\s+hd|rencana\s+hd|pro\s+hd|hd\s+(?:selanjutnya|besok|lusa|hari\s+ini|cito|pagi|sore|malam|senin|selasa|rabu|kamis|jumat|sabtu|minggu|tgl|tanggal)|hemodialisa|transfusi\b|prc\s+\d+\s*kolf|\btc\b\s+\d+\s*kolf|pro\s+op\b|rencana\s+op\b|jadwal\s+op\b|operasi\b|debridement|biopsi\b|pungsi\b|wsd\b|pasang\s+(?:ngt|dc|kateter|cdl|infus|cvc|wsd|oksigen|o2|tampon)|aff\s+(?:infus|dc|kateter|ngt|cdl|wsd|drain|jahitan|hecting|tampon)|rawat\s+luka|ganti\s+balutan|kemoterapi|\bkemo\b|nebulizer|nebul\b|suction|bilas\s+lambung|enema|lavement)\b/i,
      targetExtractor: (norm) => {
        if (/hd|hemodialisa/.test(norm)) return 'hemodialisa';
        if (/transfusi|prc|kolf|\btc\b/.test(norm)) return 'transfusi darah';
        if (/debridement|operasi|pro\s+op|jadwal\s+op/.test(norm)) return 'operasi';
        if (/pungsi/.test(norm)) return 'pungsi';
        if (/biopsi/.test(norm)) return 'biopsi';
        if (/kemoterapi|\bkemo\b/.test(norm)) return 'kemoterapi';
        if (/rawat\s+luka|ganti\s+balutan/.test(norm)) return 'rawat luka';
        const mPas = norm.match(/(pasang|aff)\s+([a-z0-9]+)/);
        if (mPas) return `${mPas[1]} ${mPas[2]}`;
        return 'tindakan';
      }
    },
    {
      type: 'Monitoring',
      rx: /\b(cek\s+gds|gds\s*\/|gds\s+(?:per|tiap|pagi|sore|malam|besok|ulang|\d+x)|monitoring\s+|monitor\s+|observasi\s+(?:td|ttv|tanda\s+vital|ketat|perdarahan|kesadaran|sesak|nyeri|spo2|suhu|urin|diuresis|cairan|post)|obs\s+td|balance\s+cairan|\bbc\b\s+(?:ketat|per|tiap|harian)|ukur\s+(?:urin|diuresis|lingkar|ttv)|pantau\s+(?:td|ttv|perdarahan|kesadaran|urin|gds|spo2|sesak|reaksi)|cek\s+ttv)\b/i,
      targetExtractor: (norm) => {
        if (/gds/.test(norm)) return 'monitoring gds';
        if (/balance\s+cairan|\bbc\b|urin|diuresis/.test(norm)) return 'balance cairan/urin';
        if (/perdarahan/.test(norm)) return 'observasi perdarahan';
        if (/td|ttv|tanda\s+vital/.test(norm)) return 'observasi ttv/td';
        return 'monitoring';
      }
    },
    {
      type: 'Terapi / Obat',
      rx: /\b(koreksi\s+(?:kalium|kcl|natrium|nacl|ns|rl|albumin|hb|cairan|hipokalemia|hiponatremia|hipoglikemia|asidosis)|stop\s+(?:infus|cairan|obat|antibiotik|insulin|furosemid|heparin|aspilet|clopidogrel|terapi|[a-z]+)|tunda\s+(?:obat|dosis|insulin|furosemid|heparin|kemo|[a-z]+)|extra\s+|loading\s+|drip\s+|bolus\s+|ganti\s+(?:cairan|infus|antibiotik|obat)|order\s+obat|ambil\s+obat|resep\s+obat|mulai\s+(?:minum|terapi|oat|insulin|antibiotik))\b/i,
      targetExtractor: (norm) => {
        const mKor = norm.match(/(koreksi|stop|tunda|drip|extra|loading|ganti)\s+([a-z0-9]+)/);
        if (mKor) return `${mKor[1]} ${mKor[2]}`;
        return 'terapi obat';
      }
    },
    {
      type: 'Edukasi',
      rx: /\b(edukasi\b|kie\b|penkes\b|konseling\b|ajarkan\s+(?:pasien|keluarga))\b/i,
      targetExtractor: () => 'edukasi pasien/keluarga'
    },
    {
      type: 'Administrasi / Jaminan',
      rx: /\b(\bsep\b|kelengkapan\s+berkas|berkas\s+(?:bpjs|klaim|rujukan|pulang)|surat\s+(?:kontrol|rujukan|keterangan|istirahat)|resume\s+(?:medis|pulang)|urus\s+(?:bpjs|jaminan|sep|berkas)|kronologis\s+(?:bpjs|kecelakaan)|acc\s+admin|jaminan\s+belum)\b/i,
      targetExtractor: (norm) => {
        if (/surat\s+kontrol/.test(norm)) return 'surat kontrol';
        if (/resume/.test(norm)) return 'resume medis';
        if (/\bsep\b|bpjs|jaminan/.test(norm)) return 'administrasi bpjs/sep';
        return 'administrasi berkas';
      }
    },
    {
      type: 'Instruksi DPJP',
      rx: /\b(pr\s*:|\bpr\s+(?!\d)|rencana\s+|pro\s+(?!\d)|follow\s*up|advis\s+|advice\s+|instruksi\s+|plan\s*:)\b/i,
      targetExtractor: (norm) => {
        const clean = norm.replace(/\b(rencana|pro|pr|advis|advice|instruksi|follow\s*up|besok|lusa|hari\s+ini|pagi|sore|malam|cito|segera)\b/g, '').trim();
        return clean.split(/\s+/).slice(0, 3).join(' ') || 'instruksi dpjp';
      }
    }
  ];

  // =========================================================================
  // 3. PARSER WAKTU RELATIF TERHADAP TANGGAL TAB
  // =========================================================================
  const WEEKDAY_MAP = {
    minggu: 0, ahad: 0,
    senin: 1,
    selasa: 2,
    rabu: 3,
    kamis: 4,
    jumat: 5, "jum'at": 5,
    sabtu: 6
  };

  function parseRelativeDue(normText, sourceDateIso, sourceShift) {
    const srcParts = parseIsoDateParts(sourceDateIso) || getWibParts(getServerNowMs());
    const baseDateIso = makeWibDateStr(srcParts.year, srcParts.month, srcParts.day);
    let targetDateIso = baseDateIso;
    let explicitDate = false;
    let explicitTime = false;
    let hour = null;
    let minute = 0;

    // 1. Cek tanggal eksplisit: "tgl 5/11", "tanggal 12/11", "5/11"
    const mDateSlash = normText.match(/\b(?:tgl\.?|tanggal)?\s*(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{2,4}))?\b/);
    // Hindari menangkap nilai TD seperti 120/80 atau dosis 1/2
    if (mDateSlash) {
      const dNum = parseInt(mDateSlash[1], 10);
      const mNum = parseInt(mDateSlash[2], 10);
      if (dNum >= 1 && dNum <= 31 && mNum >= 1 && mNum <= 12) {
        let yNum = srcParts.year;
        if (mDateSlash[3]) {
          yNum = parseInt(mDateSlash[3], 10);
          if (yNum < 100) yNum += 2000;
          if (yNum < 2020 || yNum > 2035) yNum = srcParts.year;
        } else if (mNum === 1 && srcParts.month === 12) {
          yNum += 1;
        }
        targetDateIso = makeWibDateStr(yNum, mNum, dNum);
        explicitDate = true;
      }
    }

    // 2. Cek "tgl 5" / "tanggal 27" tanpa bulan
    if (!explicitDate) {
      const mTglOnly = normText.match(/\b(?:tgl\.?|tanggal)\s+(\d{1,2})\b/);
      if (mTglOnly) {
        const dNum = parseInt(mTglOnly[1], 10);
        if (dNum >= 1 && dNum <= 31) {
          let yNum = srcParts.year;
          let mNum = srcParts.month;
          // Jika tanggal lebih kecil banyak dari tanggal tab (misal tab 30 Nov, tgl 2 -> 2 Des)
          if (dNum < srcParts.day - 15) {
            mNum += 1;
            if (mNum > 12) { mNum = 1; yNum += 1; }
          }
          targetDateIso = makeWibDateStr(yNum, mNum, dNum);
          explicitDate = true;
        }
      }
    }

    // 3. Cek "H+2", "H+1"
    if (!explicitDate) {
      const mHPlus = normText.match(/\bh\s*\+\s*(\d{1,2})\b/);
      if (mHPlus) {
        targetDateIso = addDaysToIsoDate(baseDateIso, parseInt(mHPlus[1], 10));
        explicitDate = true;
      }
    }

    // 4. Cek "lusa", "besok", "hari ini", "nanti malam"
    if (!explicitDate) {
      if (/\blusa\b/.test(normText)) {
        targetDateIso = addDaysToIsoDate(baseDateIso, 2);
        explicitDate = true;
      } else if (/\bbesok\b/.test(normText)) {
        targetDateIso = addDaysToIsoDate(baseDateIso, 1);
        explicitDate = true;
      } else if (/\bhari\s+ini\b/.test(normText)) {
        targetDateIso = baseDateIso;
        explicitDate = true;
      } else if (/\bnanti\s+malam\b/.test(normText)) {
        targetDateIso = baseDateIso;
        explicitDate = true;
        hour = 22;
        minute = 0;
        explicitTime = true;
      }
    }

    // 5. Cek nama hari ("hari Selasa", "senin depan", "rabu")
    if (!explicitDate) {
      const mDay = normText.match(/\b(?:hari\s+)?(senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu|ahad)(\s+depan)?\b/);
      if (mDay) {
        const targetDow = WEEKDAY_MAP[mDay[1]];
        const srcDow = getIsoDow(baseDateIso);
        let diff = (targetDow - srcDow + 7) % 7;
        if (diff === 0 && mDay[2]) diff = 7;
        else if (diff === 0) diff = 0; // hari yang sama pada tab tersebut
        targetDateIso = addDaysToIsoDate(baseDateIso, diff);
        explicitDate = true;
      }
    }

    // 6. Cek jam eksplisit: "jam 14", "jam 06.00", "pk 06.00", "pukul 14:30", "08.00 wib"
    const mClock = normText.match(/\b(?:jam|pk\.?|pukul)\s*(\d{1,2})(?:[.:](\d{2}))?\b/) ||
      normText.match(/\b(\d{1,2})[.:](\d{2})\s*wib\b/);
    if (mClock) {
      const hh = parseInt(mClock[1], 10);
      const mm = mClock[2] ? parseInt(mClock[2], 10) : 0;
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
        hour = hh;
        minute = mm;
        explicitTime = true;
      }
    }

    // 7. Cek kata shift bila jam belum eksplisit
    if (!explicitTime) {
      if (/\bpagi\b/.test(normText)) {
        hour = 10; minute = 0; explicitTime = true;
      } else if (/\bsiang\b/.test(normText)) {
        hour = 13; minute = 0; explicitTime = true;
      } else if (/\bsore\b/.test(normText)) {
        hour = 17; minute = 0; explicitTime = true;
      } else if (/\bmalam\b/.test(normText)) {
        hour = 22; minute = 0; explicitTime = true;
      }
    }

    // 8. Jika waktu tidak disebutkan -> jatuh tempo akhir shift catatan
    const dueBasis = (explicitDate || explicitTime) ? 'tertulis' : 'diperkirakan';
    if (hour === null) {
      if (explicitDate) {
        // Tanggal disebutkan tanpa jam -> akhir shift pagi (14:00) bila bukan hari yang sama, atau akhir shift sumber
        hour = (targetDateIso !== baseDateIso) ? 14 : (sourceShift === 'Pagi' ? 14 : sourceShift === 'Sore' ? 20 : 23);
        minute = 0;
      } else {
        if (sourceShift === 'Pagi') {
          hour = 14; minute = 0;
        } else if (sourceShift === 'Sore') {
          hour = 20; minute = 0;
        } else if (sourceShift === 'Malam') {
          targetDateIso = addDaysToIsoDate(baseDateIso, 1);
          hour = 7; minute = 0;
        } else {
          hour = 20; minute = 0;
        }
      }
    }

    const tp = parseIsoDateParts(targetDateIso) || srcParts;
    const dueIso = makeWibIso(tp.year, tp.month, tp.day, hour, minute);
    return { dueIso, targetDateIso, dueBasis };
  }

  // =========================================================================
  // 4. PEMECAH KLAUSA & PENERJEMAH SATU KALIMAT CATATAN
  // =========================================================================
  function splitNoteIntoClauses(rawText) {
    const out = [];
    if (!rawText) return out;
    const rawLines = String(rawText).split(/[\r\n;]+/);
    for (let i = 0; i < rawLines.length; i++) {
      let line = rawLines[i].replace(/^[\s\-\*\•\+\d\.\)]+/, '').trim();
      if (line.length < 4) continue;

      // Jika baris memuat hasil/riwayat diikuti tanda panah ke rencana ("Hb 6.5 -> r/ tranfusi PRC 2 kolf")
      const arrowSplit = line.split(/\s*(?:->|=>|==>)\s*/);
      for (let a = 0; a < arrowSplit.length; a++) {
        let seg = arrowSplit[a].trim();
        if (seg.length < 4) continue;

        // Jika dalam satu segmen ada beberapa tugas dipisah koma atau " dan " atau " & "
        const subParts = seg.split(/\s*(?:,\s+(?=(?:r\/|rencana|cek|konsul|kosul|co\s+dr|puasa|pasang|aff|koreksi|stop|tunda|edukasi|kie|pro\s+|jadwal|order|minta|observasi|obs\s+|balance|rawat\s+luka|ganti\s+balutan|acc\s+|pindah|siap|ekg|ro\s+|usg|ct\s*scan|transfusi|tranfusi|hd\b))|\s+(?:dan|&)\s+(?=(?:r\/|rencana|cek|konsul|kosul|co\s+dr|puasa|pasang|aff|koreksi|stop|tunda|edukasi|kie|pro\s+|jadwal|order|minta|observasi|obs\s+|balance|rawat\s+luka|ganti\s+balutan|acc\s+|pindah|siap|ekg|ro\s+|usg|ct\s*scan|transfusi|tranfusi|hd\b)))/i);
        for (let s = 0; s < subParts.length; s++) {
          const piece = subParts[s].trim();
          if (piece.length >= 4) out.push(piece);
        }
      }
    }
    return out;
  }

  function classifyClause(rawClause, sourceDateIso, sourceShift) {
    const original = String(rawClause || '').trim();
    if (original.length < 4) return { kind: 'ignore' };
    const norm = normalizeForMatching(original);

    // 1. Cek noise klinis murni (nilai lab, header dokter, keluhan, TTV, fragmen 1 kata)
    if (NOISE_ONLY_RX.test(original) || NOISE_ONLY_RX.test(norm)) {
      return { kind: 'ignore' };
    }
    if (norm.replace(/[^a-z0-9\s]/g, '').trim().split(/\s+/).length < 2 && !MINUS_PENDING_RX.test(original)) {
      return { kind: 'ignore' };
    }
    // Cek hasil monitoring/radiologi yang sudah terisi nilai atau kesan hasil
    if (/^(?:cek\s+(?:gds|gdp)\s*\/\s*hari|obs(?:ervasi)?\.?\s+td)\s*[:=(]\s*.*(?:\d{2,3}|\bssh\b)/i.test(original)) {
      return { kind: 'done_evidence', type: 'Monitoring', target: /td/i.test(original) ? 'observasi ttv/td' : 'monitoring gds', quote: original };
    }
    if (/^(?:ro\.?\s*thorax|ro\.?\s*thorak|ro\.?\s*pedis|usg|ekg|ct\s*scan)\b.*["“].+["”]/i.test(original)) {
      return { kind: 'done_evidence', type: 'Pemeriksaan penunjang', target: 'pemeriksaan penunjang', quote: original };
    }
    if (/^ssh\b/i.test(original)) {
      const mSsh = detectTypeAndTarget(norm);
      return { kind: 'done_evidence', type: mSsh ? mSsh.type : null, target: mSsh ? mSsh.target : null, quote: original };
    }

    // 2. Cek apakah kalimat campuran: ada "post hd / hasil hb / (+)" TETAPI punya instruksi/rencana jelas
    let effectiveNorm = norm;
    let hasMixedPlan = false;
    const isPlusDone = PLUS_DONE_RX.test(original) && !MINUS_PENDING_RX.test(original);
    const hasDoneMarker = DONE_RX.test(norm) || isPlusDone;
    if (hasDoneMarker) {
      const mDone = norm.match(DONE_RX);
      const startsWithAction = !isPlusDone && /^(?:rencana|pro\s+|cek\s+|lapor\s+|observasi\s+|obs\s+|pantau\s+|monitor\s+|monitoring\s+|konsul\s+|pasang\s+|aff\s+|koreksi\s+|stop\s+|tunda\s+|puasa\b|rawat\s+luka|ganti\s+balutan|edukasi\b|kie\b|order\s+|siapkan\s+|buat\s+|lengkapi\s+|acc\s+)/i.test(norm);
      if (startsWithAction && mDone && mDone.index > 3) {
        hasMixedPlan = true;
      } else {
        const afterIdx = isPlusDone ? (original.indexOf('(+)') + 3) : (mDone ? mDone.index + mDone[0].length : 0);
        const afterDone = normalizeForMatching(original.slice(afterIdx));
        const mAfterPlan = afterDone.match(/\b(hd\s+selanjutnya|rencana|pro\s+|acc\s+(?:pulang|blpl|krs|hd|transfusi|op|operasi|pindah)|cek\s+ulang|cek\s+(?:lab|darah|hb|gds|elektrolit|ur|kreatinin|albumin)|puasa\b|konsul\b|order\s+|lapor\s+|pasang\s+|aff\s+|koreksi\s+|stop\s+|tunda\s+|edukasi\b|kontrol\s+poli)\b/i);
        if (mAfterPlan) {
          effectiveNorm = afterDone.slice(mAfterPlan.index).trim();
          hasMixedPlan = true;
        }
      }
    }

    // 3. Cek penyangkalan ("tidak perlu HD", "batal puasa", "belum ada rencana KRS")
    if (NEGATION_RX.test(effectiveNorm)) {
      const matchedNegType = detectTypeAndTarget(effectiveNorm);
      return {
        kind: 'negation',
        type: matchedNegType ? matchedNegType.type : null,
        target: matchedNegType ? matchedNegType.target : null,
        quote: original
      };
    }

    // 4. Cek sudah selesai / hasil sudah keluar / tanda "(+)" (bukan campuran rencana)
    if (!hasMixedPlan && hasDoneMarker) {
      const matchedDoneType = detectTypeAndTarget(effectiveNorm);
      return {
        kind: 'done_evidence',
        type: matchedDoneType ? matchedDoneType.type : null,
        target: matchedDoneType ? matchedDoneType.target : null,
        quote: original
      };
    }

    // 5. Hindari membaca dosis obat rutin harian biasa sebagai tugas jika tidak ada kata aksi
    if (/^(?:inf\.?|ivfd|inj\.?|po\b|tab\.?|syr\.?|drip\s+rutin)\b/i.test(original) && !FUTURE_CUE_RX.test(effectiveNorm)) {
      return { kind: 'ignore' };
    }

    // 6. Klasifikasi jenis tugas & sasaran
    const detected = detectTypeAndTarget(effectiveNorm);
    if (!detected) return { kind: 'ignore' };

    // 7. Pastikan bukan sekadar nama penyakit di kolom Diagnosa tanpa kata rencana/tindakan
    if (sourceShift === 'Diagnosa' && !/\b(rencana|pro\s+|pre\s+op|post\s+op\s+rencana|jadwal|siap|puasa|acc\s+)\b/i.test(effectiveNorm)) {
      return { kind: 'ignore' };
    }

    // 8. Parse tenggat relatif terhadap tanggal tab
    const dueInfo = parseRelativeDue(effectiveNorm, sourceDateIso, sourceShift);

    // 9. Tingkat keyakinan
    let confidence = 'Sedang';
    if (AMBIGUOUS_RX.test(effectiveNorm)) {
      confidence = 'Perlu dicek';
    } else if (FUTURE_CUE_RX.test(effectiveNorm) && (dueInfo.dueBasis === 'tertulis' || detected.type !== 'Instruksi DPJP')) {
      confidence = 'Tinggi';
    } else if (detected.type === 'Instruksi DPJP' && dueInfo.dueBasis === 'diperkirakan') {
      confidence = 'Perlu dicek';
    }

    // 10. Ringkasan singkat tugas (bersih, tidak mengarang)
    const summary = buildShortSummary(original, detected.type);

    return {
      kind: 'task',
      type: detected.type,
      target: detected.target,
      summary,
      quote: original,
      dueIso: dueInfo.dueIso,
      targetDateIso: dueInfo.targetDateIso,
      dueBasis: dueInfo.dueBasis,
      urgent: URGENT_RX.test(effectiveNorm),
      confidence
    };
  }

  function detectTypeAndTarget(norm) {
    // Prioritaskan Terapi / Obat bila kalimat diawali aksi obat eksplisit (tunda/stop/order obat/koreksi)
    if (/^(?:tunda|stop|koreksi|order\s+obat|ambil\s+obat|resep\s+obat|extra|loading|ganti\s+(?:cairan|infus|obat|antibiotik))\b/i.test(norm)) {
      const terapiRule = TYPE_RULES.find(r => r.type === 'Terapi / Obat');
      if (terapiRule && terapiRule.rx.test(norm)) {
        return { type: terapiRule.type, target: terapiRule.targetExtractor(norm) };
      }
    }
    for (let i = 0; i < TYPE_RULES.length; i++) {
      const rule = TYPE_RULES[i];
      if (rule.rx.test(norm)) {
        return {
          type: rule.type,
          target: rule.targetExtractor(norm)
        };
      }
    }
    return null;
  }

  function buildShortSummary(originalQuote, type) {
    let s = String(originalQuote || '').replace(/\s+/g, ' ').trim();
    if (s.length > 95) {
      s = s.slice(0, 92).trim() + '...';
    }
    return s || type;
  }

  // =========================================================================
  // 5. MESIN EKSTRAKSI LINTAS-TAB & DEDUPLIKASI & STATUS OTOMATIS
  // =========================================================================
  function getPatientIdentityKey(pt) {
    const mr = String(pt && pt.mrNo || '').replace(/\D/g, '');
    if (mr && mr.length >= 4) return 'MR:' + mr;
    const nm = String(pt && pt.name || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const bed = String(pt && pt.bed || '').toUpperCase().trim();
    return `BED:${bed}|${nm}`;
  }

  function checkNotesColumnIntegrity(data) {
    if (!data || !data.recentDays || typeof data.recentDays !== 'object') {
      return { ok: false, reason: 'Data sensus harian tidak ditemukan.' };
    }
    const dates = Object.keys(data.recentDays).sort();
    if (!dates.length) {
      return { ok: false, reason: 'Belum ada tab tanggal yang tercatat.' };
    }
    const latestDay = data.recentDays[dates[dates.length - 1]];
    const pts = (latestDay && Array.isArray(latestDay.patients)) ? latestDay.patients : [];
    const occupied = pts.filter(p => p && !p.isEmpty);
    if (!occupied.length) {
      return { ok: true, hasAnyNoteCol: true };
    }
    const hasNotesObj = occupied.some(p => p.notes && typeof p.notes === 'object' && ('pagi' in p.notes || 'sore' in p.notes || 'malam' in p.notes));
    if (!hasNotesObj) {
      return { ok: false, reason: 'Kolom catatan tidak ditemukan pada data spreadsheet.' };
    }
    return { ok: true, hasAnyNoteCol: true };
  }

  function extractAllTasksFromDataset(data, options) {
    const opts = options || {};
    const nowMs = getServerNowMs(opts.nowMs);
    const todayWib = getCurrentWibDateStr(nowMs);
    const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();

    const integrity = checkNotesColumnIntegrity(data);
    if (!integrity.ok) {
      return {
        ok: false,
        error: integrity.reason,
        activeTasks: [],
        historyTasks: [],
        allTasks: [],
        latestDate: null,
        computeMs: 0
      };
    }

    const dates = Object.keys(data.recentDays).sort();
    const latestDate = dates[dates.length - 1];
    const latestDay = data.recentDays[latestDate];
    const latestPatients = (latestDay && Array.isArray(latestDay.patients)) ? latestDay.patients : [];

    // Peta pasien aktif saat ini (berdasarkan tab terbaru, tidak kosong & tidak keluar hari ini)
    const activePatientMap = new Map();
    const latestPatientNotesMap = new Map();
    for (let i = 0; i < latestPatients.length; i++) {
      const p = latestPatients[i];
      if (!p || p.isEmpty) continue;
      const pKey = getPatientIdentityKey(p);
      const isOut = Boolean(p.isDischargedToday || p.dischargeType || /pulang|meninggal|pindah|aps|blpl/i.test(String(p.status || '')));
      if (!isOut) {
        activePatientMap.set(pKey, p);
        const combinedLatest = [
          p.diagnosis || '',
          (p.notes && p.notes.pagi) || '',
          (p.notes && p.notes.sore) || '',
          (p.notes && p.notes.malam) || ''
        ].join('\n');
        latestPatientNotesMap.set(pKey, normalizeForMatching(combinedLatest));
      }
    }

    // Kumpulkan semua tugas & bukti selesai secara kronologis dari tab paling awal s/d terbaru
    const taskMap = new Map(); // dedupKey -> task
    const evidenceByPatient = new Map(); // pKey -> [{ date, shift, type, target, quote, kind }]

    const shiftOrder = [
      { key: 'diagnosis', label: 'Diagnosa', ord: 0 },
      { key: 'pagi', label: 'Pagi', ord: 1 },
      { key: 'sore', label: 'Sore', ord: 2 },
      { key: 'malam', label: 'Malam', ord: 3 }
    ];

    for (let di = 0; di < dates.length; di++) {
      const isoDate = dates[di];
      const dayObj = data.recentDays[isoDate];
      if (!dayObj || !Array.isArray(dayObj.patients)) continue;
      const sensusPerawat = (dayObj.sensus && dayObj.sensus.perawat) ? dayObj.sensus.perawat : {};

      for (let pi = 0; pi < dayObj.patients.length; pi++) {
        const pt = dayObj.patients[pi];
        if (!pt || pt.isEmpty) continue;
        const pKey = getPatientIdentityKey(pt);
        const notesObj = pt.notes || {};

        for (let si = 0; si < shiftOrder.length; si++) {
          const sh = shiftOrder[si];
          const rawField = sh.key === 'diagnosis' ? (pt.diagnosis || '') : (notesObj[sh.key] || '');
          if (!rawField || !String(rawField).trim()) continue;

          const nurseArr = (sh.key !== 'diagnosis' && Array.isArray(sensusPerawat[sh.key])) ? sensusPerawat[sh.key] : [];
          const nurseStr = nurseArr.filter(Boolean).join(', ');
          const clauses = splitNoteIntoClauses(rawField);

          for (let ci = 0; ci < clauses.length; ci++) {
            const res = classifyClause(clauses[ci], isoDate, sh.label);
            if (res.kind === 'ignore') continue;

            if (res.kind === 'done_evidence' || res.kind === 'negation') {
              if (!evidenceByPatient.has(pKey)) evidenceByPatient.set(pKey, []);
              evidenceByPatient.get(pKey).push({
                date: isoDate,
                shiftOrd: sh.ord,
                shift: sh.label,
                kind: res.kind,
                type: res.type,
                target: res.target,
                quote: res.quote
              });
              continue;
            }

            if (res.kind === 'task') {
              const dateKeyPart = (res.dueBasis === 'tertulis') ? res.targetDateIso : 'carryover';
              const dedupKey = `${pKey}|${res.type}|${res.target}|${dateKeyPart}`;
              const occ = {
                date: isoDate,
                shift: sh.label,
                shiftOrd: sh.ord,
                quote: res.quote,
                nurse: nurseStr
              };

              if (taskMap.has(dedupKey)) {
                const existing = taskMap.get(dedupKey);
                // Hindari duplikat kemunculan yang persis sama
                const dupOcc = existing.occurrences.some(o => o.date === occ.date && o.shift === occ.shift && o.quote === occ.quote);
                if (!dupOcc) existing.occurrences.push(occ);
                // Perbarui informasi terbaru (misal pindah bed dengan No. RM sama)
                existing.lastSeenDate = isoDate;
                existing.lastSeenShiftOrd = sh.ord;
                if (res.dueBasis === 'tertulis' && existing.dueBasis !== 'tertulis') {
                  existing.dueIso = res.dueIso;
                  existing.dueBasis = 'tertulis';
                }
                if (res.urgent) existing.urgent = true;
                if (res.confidence === 'Tinggi') existing.confidence = 'Tinggi';
              } else {
                const latestPt = activePatientMap.get(pKey) || pt;
                const teamStr = /II/i.test(String(latestPt.team || '')) || /KAKAP\s*(6|7|8|9|10)\b/i.test(String(latestPt.room || ''))
                  ? 'Tim II'
                  : 'Tim I';

                taskMap.set(dedupKey, {
                  id: 'PR-' + stableHash(dedupKey),
                  patientKey: pKey,
                  patientName: latestPt.name || pt.name || '-',
                  bed: latestPt.bed || pt.bed || '-',
                  mrNo: latestPt.mrNo || pt.mrNo || '-',
                  team: teamStr,
                  nurse: nurseStr || '-',
                  type: res.type,
                  target: res.target,
                  summary: res.summary,
                  quote: res.quote,
                  sourceDate: isoDate,
                  sourceShift: sh.label,
                  sourceShiftOrd: sh.ord,
                  lastSeenDate: isoDate,
                  lastSeenShiftOrd: sh.ord,
                  occurrences: [occ],
                  dueIso: res.dueIso,
                  targetDateIso: res.targetDateIso,
                  dueBasis: res.dueBasis,
                  dueLabel: formatDueLabel(res.dueIso, res.dueBasis),
                  urgent: res.urgent,
                  priority: res.urgent ? 'Segera' : (res.targetDateIso === todayWib ? 'Hari ini' : 'Biasa'),
                  confidence: res.confidence,
                  isActivePatient: activePatientMap.has(pKey),
                  status: 'Baru',
                  statusReason: '',
                  statusEvidence: ''
                });
              }
            }
          }
        }
      }
    }

    // Evaluasi status otomatis untuk setiap tugas
    const activeTasks = [];
    const historyTasks = [];
    const allTasks = [];

    taskMap.forEach((task) => {
      // Update bed/name/team dari tab terbaru jika pasien pindah bed dengan No. RM sama
      const activePt = activePatientMap.get(task.patientKey);
      if (activePt) {
        task.bed = activePt.bed || task.bed;
        task.patientName = activePt.name || task.patientName;
        task.mrNo = activePt.mrNo || task.mrNo;
        task.team = /II/i.test(String(activePt.team || '')) ? 'Tim II' : 'Tim I';
        task.isActivePatient = true;
      } else {
        task.isActivePatient = false;
      }

      // Cari bukti selesai / pembatalan yang muncul SETELAH tugas dicatat
      const evList = evidenceByPatient.get(task.patientKey) || [];
      let matchedEvidence = null;
      for (let i = evList.length - 1; i >= 0; i--) {
        const ev = evList[i];
        const isAfter = (ev.date > task.sourceDate) || (ev.date === task.sourceDate && ev.shiftOrd >= task.sourceShiftOrd);
        if (!isAfter) continue;
        const sameTarget = (ev.target && ev.target === task.target) || (ev.type && ev.type === task.type);
        if (sameTarget) {
          matchedEvidence = ev;
          break;
        }
      }

      // Evaluasi status final
      if (!task.isActivePatient) {
        task.status = 'Tutup (pasien keluar)';
        task.statusReason = 'Pasien sudah keluar/pindah atau tidak lagi tercatat pada tab sensus terbaru.';
        task.statusEvidence = '';
        historyTasks.push(task);
      } else if (matchedEvidence) {
        task.status = 'Selesai';
        task.statusReason = matchedEvidence.kind === 'negation'
          ? `Dibatalkan/tidak diperlukan lagi pada catatan ${formatWibDateShort(matchedEvidence.date)} shift ${matchedEvidence.shift}.`
          : `Ada bukti selesai/hasil pada catatan ${formatWibDateShort(matchedEvidence.date)} shift ${matchedEvidence.shift}.`;
        task.statusEvidence = matchedEvidence.quote;
        historyTasks.push(task);
      } else {
        // Cek apakah tugas dari tab sebelumnya sudah tidak lagi disebut di tab terbaru
        const latestNorm = latestPatientNotesMap.get(task.patientKey) || '';
        const targetWords = String(task.target || '').split(/\s+/).filter(w => w.length >= 3);
        const stillMentionedInLatest = task.lastSeenDate === latestDate ||
          (targetWords.length > 0 && targetWords.every(w => latestNorm.includes(w)));

        if (task.lastSeenDate < latestDate && !stillMentionedInLatest && task.targetDateIso < latestDate) {
          task.status = 'Tampaknya selesai';
          task.statusReason = 'Tidak lagi disebut pada catatan terbaru; perlu dicek.';
          task.statusEvidence = `Terakhir disebut ${formatWibDateShort(task.lastSeenDate)} (${task.occurrences.length}x).`;
          historyTasks.push(task);
        } else {
          applyTimeStatus(task, nowMs, latestDate, todayWib);
          activeTasks.push(task);
        }
      }

      allTasks.push(task);
    });

    sortTasksInPlace(activeTasks);
    sortTasksInPlace(historyTasks);

    const t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    return {
      ok: true,
      error: null,
      activeTasks,
      historyTasks,
      allTasks,
      latestDate,
      computeMs: Math.round((t1 - t0) * 100) / 100
    };
  }

  function applyTimeStatus(task, nowMs, latestDate, todayWib) {
    const dueMs = Date.parse(task.dueIso);
    task.priority = task.urgent ? 'Segera' : (task.targetDateIso === todayWib ? 'Hari ini' : 'Biasa');

    if (!Number.isNaN(dueMs) && dueMs < nowMs) {
      task.status = 'Terlambat';
      const diffMin = Math.max(1, Math.round((nowMs - dueMs) / 60000));
      const diffStr = diffMin >= 60 ? `${Math.floor(diffMin / 60)} jam ${diffMin % 60} mnt` : `${diffMin} menit`;
      task.statusReason = `Melewati tenggat sekitar ${diffStr} (${task.dueBasis}).`;
    } else if (!Number.isNaN(dueMs) && (dueMs - nowMs) <= 3600000) {
      task.status = 'Jatuh tempo segera';
      const remMin = Math.max(1, Math.round((dueMs - nowMs) / 60000));
      task.statusReason = `Jatuh tempo dalam ${remMin} menit (${task.dueBasis}).`;
    } else if (task.sourceDate === latestDate) {
      task.status = 'Baru';
      task.statusReason = `Terdeteksi dari catatan tab terbaru (${formatWibDateShort(task.sourceDate)} shift ${task.sourceShift}).`;
    } else {
      task.status = 'Berjalan';
      task.statusReason = `Tercatat sejak ${formatWibDateShort(task.sourceDate)} (${task.occurrences.length}x disebut) dan belum ada bukti selesai.`;
    }
  }

  function sortTasksInPlace(list) {
    const statusWeight = {
      'Terlambat': 1,
      'Jatuh tempo segera': 2,
      'Baru': 3,
      'Berjalan': 4,
      'Tampaknya selesai': 5,
      'Selesai': 6,
      'Tutup (pasien keluar)': 7
    };
    const prioWeight = { 'Segera': 1, 'Hari ini': 2, 'Biasa': 3 };

    list.sort((a, b) => {
      const sa = statusWeight[a.status] || 9;
      const sb = statusWeight[b.status] || 9;
      if (sa !== sb) return sa - sb;
      const pa = prioWeight[a.priority] || 9;
      const pb = prioWeight[b.priority] || 9;
      if (pa !== pb) return pa - pb;
      const da = Date.parse(a.dueIso) || 0;
      const db = Date.parse(b.dueIso) || 0;
      if (da !== db) return da - db;
      return String(a.bed || '').localeCompare(String(b.bed || ''), 'id', { numeric: true });
    });
    return list;
  }

  // =========================================================================
  // 6. ANTARMUKA PENGGUNA (UI) & PENGINGAT BROWSER
  // =========================================================================
  const uiState = {
    filterQuick: 'semua', // semua | terlambat | hari_ini | shift_ini | tim1 | tim2 | perlu_dicek | riwayat
    filterType: 'semua',
    search: '',
    showHiddenLocal: false,
    expandedTaskId: null,
    focusSkipIndex: 0,
    soundEnabled: false,
    wakeLockActive: false,
    wakeLockSentinel: null,
    boardModeOpen: false,
    alertedIds: new Set(),
    lastSignature: null,
    cachedResult: null,
    timerId: null
  };

  function getAppState() {
    if (typeof window !== 'undefined' && window.state) return window.state;
    if (typeof state !== 'undefined') return state;
    return null;
  }

  function isClinicalUnlocked() {
    const st = getAppState();
    return Boolean(st && st.role === 'clinical');
  }

  function getLoadedData() {
    const st = getAppState();
    return st ? st.data : null;
  }

  function getLocalHiddenMap() {
    if (typeof localStorage === 'undefined') return {};
    try {
      const raw = JSON.parse(localStorage.getItem(LOCAL_HIDE_STORAGE_KEY) || '{}');
      const today = getCurrentWibDateStr();
      const cleaned = {};
      let changed = false;
      Object.keys(raw).forEach((k) => {
        if (raw[k] && raw[k] > today) {
          cleaned[k] = raw[k];
        } else {
          changed = true;
        }
      });
      if (changed) localStorage.setItem(LOCAL_HIDE_STORAGE_KEY, JSON.stringify(cleaned));
      return cleaned;
    } catch (e) {
      return {};
    }
  }

  function hideTaskLocallyUntilTomorrow(taskId) {
    if (typeof localStorage === 'undefined') return;
    const map = getLocalHiddenMap();
    const tomorrow = addDaysToIsoDate(getCurrentWibDateStr(), 1);
    map[taskId] = tomorrow;
    try {
      localStorage.setItem(LOCAL_HIDE_STORAGE_KEY, JSON.stringify(map));
    } catch (e) {}
    refreshAllViews();
  }

  function unhideTaskLocally(taskId) {
    if (typeof localStorage === 'undefined') return;
    const map = getLocalHiddenMap();
    delete map[taskId];
    try {
      localStorage.setItem(LOCAL_HIDE_STORAGE_KEY, JSON.stringify(map));
    } catch (e) {}
    refreshAllViews();
  }

  function getLocalCheckedMap() {
    if (typeof localStorage === 'undefined') return {};
    try {
      const raw = JSON.parse(localStorage.getItem(LOCAL_CHECKED_STORAGE_KEY) || '{}');
      return (raw && typeof raw === 'object') ? raw : {};
    } catch (e) {
      return {};
    }
  }

  function getActiveNurseLabel() {
    try {
      if (typeof window !== 'undefined' && window.KakapPortalAuth && typeof window.KakapPortalAuth.getCurrentUser === 'function') {
        const u = window.KakapPortalAuth.getCurrentUser();
        if (u && (u.shortName || u.name)) return u.shortName || u.name;
      }
    } catch (e) {}
    return '';
  }

  function toggleTaskCheckedLocally(taskId) {
    if (typeof localStorage === 'undefined') return;
    const map = getLocalCheckedMap();
    if (map[taskId]) {
      delete map[taskId];
    } else {
      const p = getWibParts(getServerNowMs());
      map[taskId] = {
        atWib: `${pad2(p.hour)}.${pad2(p.minute)} WIB`,
        date: makeWibDateStr(p.year, p.month, p.day),
        by: getActiveNurseLabel()
      };
    }
    try {
      localStorage.setItem(LOCAL_CHECKED_STORAGE_KEY, JSON.stringify(map));
    } catch (e) {}
    refreshAllViews();
    if (typeof window !== 'undefined' && window.KakapOperasional && typeof window.KakapOperasional.syncWorkflowProgress === 'function') {
      window.KakapOperasional.syncWorkflowProgress();
    }
  }

  function completeAndNext(taskId) {
    const map = getLocalCheckedMap();
    if (!map[taskId]) {
      const p = getWibParts(getServerNowMs());
      map[taskId] = {
        atWib: `${pad2(p.hour)}.${pad2(p.minute)} WIB`,
        date: makeWibDateStr(p.year, p.month, p.day),
        by: getActiveNurseLabel()
      };
      try {
        localStorage.setItem(LOCAL_CHECKED_STORAGE_KEY, JSON.stringify(map));
      } catch (e) {}
    }
    uiState.focusSkipIndex = 0;
    refreshAllViews();
    if (typeof window !== 'undefined' && window.KakapOperasional && typeof window.KakapOperasional.syncWorkflowProgress === 'function') {
      window.KakapOperasional.syncWorkflowProgress();
    }
    if (typeof showToast === 'function') {
      showToast('✅ Tugas selesai dicatat. Melanjutkan ke tugas prioritas berikutnya.', 'success');
    }
  }

  function skipFocusTask() {
    uiState.focusSkipIndex = (uiState.focusSkipIndex || 0) + 1;
    renderMainTasksTab();
  }

  function getWorkflowProgress() {
    const ext = getCachedExtraction(false);
    if (!ext || !ext.ok) return { total: 0, done: 0, remaining: 0, pct: 0, overdue: 0 };
    const checkedMap = getLocalCheckedMap();
    const visible = getVisibleActiveTasks();
    const total = visible.length;
    const done = visible.filter(t => Boolean(checkedMap[t.id])).length;
    const remaining = Math.max(0, total - done);
    const overdue = visible.filter(t => t.status === 'Terlambat' && !checkedMap[t.id]).length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 100;
    return { total, done, remaining, pct, overdue };
  }

  function getCachedExtraction(forceRecompute) {
    const data = getLoadedData();
    const unlocked = isClinicalUnlocked();
    const updatedIso = (data && data.metadata && data.metadata.lastUpdatedIso) ? data.metadata.lastUpdatedIso : 'none';
    const sig = `${updatedIso}|${unlocked ? 'clinical' : 'locked'}`;

    if (!forceRecompute && uiState.cachedResult && uiState.lastSignature === sig) {
      // Hanya perbarui status berbasis waktu (sangat cepat <1ms)
      const nowMs = getServerNowMs();
      const todayWib = getCurrentWibDateStr(nowMs);
      if (uiState.cachedResult.ok) {
        uiState.cachedResult.activeTasks.forEach(t => applyTimeStatus(t, nowMs, uiState.cachedResult.latestDate, todayWib));
        sortTasksInPlace(uiState.cachedResult.activeTasks);
      }
      return uiState.cachedResult;
    }

    if (!data) {
      uiState.lastSignature = sig;
      uiState.cachedResult = { ok: false, loading: !window.__KAKAP_DATA_LOAD_ERROR, error: window.__KAKAP_DATA_LOAD_ERROR || null, activeTasks: [], historyTasks: [], allTasks: [], computeMs: 0 };
      return uiState.cachedResult;
    }

    if (!unlocked) {
      // Mode Klinis TERKUNCI: tidak ada ekstraksi teks klinis, hanya ringkasan angka & bed dari metadata.prSummary
      uiState.lastSignature = sig;
      uiState.cachedResult = { ok: true, locked: true, activeTasks: [], historyTasks: [], allTasks: [], latestDate: data.metadata && data.metadata.latestDate, computeMs: 0 };
      return uiState.cachedResult;
    }

    const res = extractAllTasksFromDataset(data);
    uiState.lastSignature = sig;
    uiState.cachedResult = res;
    return res;
  }

  function getPrSummaryMeta() {
    const data = getLoadedData();
    return (data && data.metadata && data.metadata.prSummary) ? data.metadata.prSummary : null;
  }

  function getVisibleActiveTasks() {
    const ext = getCachedExtraction(false);
    if (!ext.ok || ext.locked) return [];
    const hiddenMap = getLocalHiddenMap();
    return uiState.showHiddenLocal
      ? ext.activeTasks
      : ext.activeTasks.filter(t => !hiddenMap[t.id]);
  }

  // =========================================================================
  // 7. PENGINGAT, SUARA, WAKE LOCK, AUTO-VERSION CHECK
  // =========================================================================
  function playGentleBeep() {
    if (!uiState.soundEnabled || typeof window === 'undefined') return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.45);
    } catch (e) {}
  }

  function toggleSound() {
    uiState.soundEnabled = !uiState.soundEnabled;
    if (uiState.soundEnabled) playGentleBeep();
    renderMainTasksTab();
  }

  async function toggleWakeLock() {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
      if (typeof showToast === 'function') showToast('Peramban ini belum mendukung fitur Jaga Layar Tetap Menyala.', 'info');
      return;
    }
    try {
      if (uiState.wakeLockActive && uiState.wakeLockSentinel) {
        await uiState.wakeLockSentinel.release();
        uiState.wakeLockSentinel = null;
        uiState.wakeLockActive = false;
      } else {
        uiState.wakeLockSentinel = await navigator.wakeLock.request('screen');
        uiState.wakeLockActive = true;
        uiState.wakeLockSentinel.addEventListener('release', () => {
          uiState.wakeLockActive = false;
          renderMainTasksTab();
        });
      }
    } catch (e) {
      uiState.wakeLockActive = false;
    }
    renderMainTasksTab();
  }

  function checkDueReminders() {
    const ext = getCachedExtraction(false);
    const unlocked = isClinicalUnlocked();
    let overdueCount = 0;
    let dueSoonCount = 0;
    let totalOpen = 0;

    if (unlocked && ext.ok) {
      const checkedMap = getLocalCheckedMap();
      const visible = getVisibleActiveTasks();
      const unDoneVisible = visible.filter(t => !checkedMap[t.id]);
      totalOpen = unDoneVisible.length;
      const nowMs = getServerNowMs();
      let shouldBeep = false;

      unDoneVisible.forEach((t) => {
        const dueMs = Date.parse(t.dueIso);
        if (t.status === 'Terlambat') {
          overdueCount++;
          const key = t.id + ':overdue';
          if (!uiState.alertedIds.has(key)) {
            uiState.alertedIds.add(key);
            shouldBeep = true;
          }
        } else if (t.status === 'Jatuh tempo segera') {
          dueSoonCount++;
          if (!Number.isNaN(dueMs) && (dueMs - nowMs) <= 30 * 60 * 1000) {
            const key = t.id + ':30m';
            if (!uiState.alertedIds.has(key)) {
              uiState.alertedIds.add(key);
              shouldBeep = true;
            }
          }
        }
      });

      if (shouldBeep) playGentleBeep();
    } else {
      const meta = getPrSummaryMeta();
      if (meta && typeof meta.totalOpen === 'number') {
        totalOpen = meta.totalOpen;
      }
    }

    updateNavBadge(totalOpen, overdueCount);
    renderGlobalReminderBanner(overdueCount, dueSoonCount);
    if (typeof window !== 'undefined' && window.KakapOperasional && typeof window.KakapOperasional.syncWorkflowProgress === 'function') {
      window.KakapOperasional.syncWorkflowProgress();
    }
    if (uiState.boardModeOpen) renderBoardModeOverlay();
  }

  function updateNavBadge(openCount, overdueCount) {
    if (typeof document === 'undefined') return;
    const btn = document.getElementById('btnTabTugasPasien');
    if (!btn) return;
    let badge = btn.querySelector('.pr-nav-badge');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'pr-nav-badge';
      badge.style.cssText = 'margin-left:6px;padding:1px 7px;border-radius:999px;font-size:0.72rem;font-weight:700;';
      btn.appendChild(badge);
    }
    badge.textContent = String(openCount);
    if (overdueCount > 0) {
      badge.style.background = '#dc2626';
      badge.style.color = '#ffffff';
    } else if (openCount > 0) {
      badge.style.background = '#2563eb';
      badge.style.color = '#ffffff';
    } else {
      badge.style.background = '#94a3b8';
      badge.style.color = '#ffffff';
    }
  }

  function renderGlobalReminderBanner(overdueCount, dueSoonCount) {
    if (typeof document === 'undefined') return;
    // Menu Tugas & PR Pasien telah dihapus -> jangan tampilkan spanduk pengingat global
    const banner = document.getElementById('prGlobalReminderBanner');
    if (banner) banner.style.display = 'none';
    return;
  }

  function openTasksTab() {
    if (typeof document === 'undefined') return;
    const btn = document.getElementById('btnTabTugasPasien');
    if (btn) {
      btn.click();
    } else {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      const tab = document.getElementById('tabTugasPasien');
      if (tab) tab.classList.add('active');
    }
    renderMainTasksTab();
  }

  async function checkAppVersionUpdate() {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return;
    try {
      const res = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) return;
      const v = await res.json();
      if (v && v.version && v.version !== APP_BUILD_VERSION) {
        window.location.reload();
      }
    } catch (e) {}
  }

  // =========================================================================
  // 8. RENDER TAB UTAMA "TUGAS & PR PASIEN"
  // =========================================================================
  function getFreshnessInfo() {
    const data = getLoadedData();
    const meta = (data && data.metadata) ? data.metadata : {};
    const updatedWib = meta.lastUpdatedWib || meta.lastUpdated || '-';
    let isStale = false;
    if (meta.lastUpdatedIso) {
      const diffMs = getServerNowMs() - Date.parse(meta.lastUpdatedIso);
      if (!Number.isNaN(diffMs) && diffMs > 24 * 60 * 60 * 1000) isStale = true;
    }
    return { updatedWib, isStale };
  }

  function renderMainTasksTab() {
    if (typeof document === 'undefined') return;
    const root = document.getElementById('prTasksTabRoot');
    if (!root) return;

    const ext = getCachedExtraction(false);
    const unlocked = isClinicalUnlocked();
    const fresh = getFreshnessInfo();

    // Header kesegaran data & catatan jujur (selalu tampil)
    const headerBannerHtml = `
      <div style="margin-bottom:14px;padding:12px 16px;border-radius:10px;border:1px solid var(--border-color);background:var(--bg-card);display:flex;flex-direction:column;gap:6px;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <div style="font-size:0.92rem;font-weight:600;">
            📊 Berdasarkan data spreadsheet sampai <strong>${escapeHtml(fresh.updatedWib)}</strong>
            ${fresh.isStale ? '<span style="margin-left:8px;padding:2px 8px;border-radius:999px;background:#fef3c7;color:#92400e;font-weight:700;font-size:0.8rem;">⚠️ Data lebih tua dari 1 hari</span>' : ''}
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <button type="button" onclick="window.KakapTasks.copyWhatsAppSummary()"
              title="Salin daftar PR ke format pesan WhatsApp siap kirim untuk grup perawat (menyertakan nama pasien saat Mode Klinis terbuka)"
              style="display:inline-flex;align-items:center;gap:6px;padding:6px 13px;border-radius:999px;border:1px solid #16a34a;background:#16a34a;color:#ffffff;font-weight:700;font-size:0.82rem;cursor:pointer;box-shadow:0 1px 3px rgba(22,163,74,0.28);">
              💬 Salin PR ke WhatsApp (Siap Kirim)
            </button>
            <span style="font-size:0.8rem;color:var(--text-muted);">
              Penarikan otomatis: 07.00, 14.00, 20.00 WIB atau klik <strong>Sinkron Data</strong>
            </span>
          </div>
        </div>
        <div style="font-size:0.83rem;padding:8px 10px;border-radius:8px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;">
          ℹ️ <strong>Catatan jujur:</strong> Pengingat otomatis dari catatan spreadsheet (hanya baca, tidak mengubah spreadsheet); <strong>bukan pengganti instruksi dokter/order SIMRS</strong>. Selalu periksa kutipan catatan asli. Pengingat berjalan selama dashboard terbuka di PC, dan tugas baru muncul setelah penarikan data.
        </div>
      </div>
    `;

    // Kondisi error / memuat
    if (window.__KAKAP_DATA_LOAD_ERROR) {
      root.innerHTML = headerBannerHtml + `
        <div style="padding:24px;border-radius:12px;border:1px solid #fca5a5;background:#fef2f2;color:#991b1b;text-align:center;">
          <h3 style="margin:0 0 8px 0;">⚠️ Gagal Membaca Data Spreadsheet</h3>
          <p style="margin:0;">${escapeHtml(window.__KAKAP_DATA_LOAD_ERROR)}. Daftar tugas lama tidak ditampilkan agar tidak menyesatkan.</p>
        </div>
      `;
      return;
    }

    if (ext.loading) {
      root.innerHTML = headerBannerHtml + `<div style="padding:24px;text-align:center;color:var(--text-muted);">⏳ Memuat dan menerjemahkan catatan spreadsheet...</div>`;
      return;
    }

    // Mode Klinis TERKUNCI -> hanya nomor bed & jumlah tugas (UU PDP)
    if (!unlocked) {
      const meta = getPrSummaryMeta();
      const byBed = (meta && meta.byBed) ? meta.byBed : {};
      const bedEntries = Object.keys(byBed).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
      const totalOpen = meta ? (meta.totalOpen || 0) : 0;

      root.innerHTML = headerBannerHtml + `
        <div style="padding:20px;border-radius:12px;border:1px solid var(--border-color);background:var(--bg-card);margin-bottom:16px;">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:14px;">
            <div>
              <h2 style="margin:0 0 4px 0;font-size:1.25rem;">🔒 Akses Terkunci — Ringkasan Jumlah Tugas per Bed</h2>
              <p style="margin:0;font-size:0.88rem;color:var(--text-muted);">Untuk menjaga privasi pasien, saat belum masuk portal hanya nomor bed dan jumlah tugas yang ditampilkan. Masuk Portal Perawat untuk melihat nama pasien, rincian tugas, dan kutipan catatan asli.</p>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary" onclick="if(window.KakapPortalAuth) window.KakapPortalAuth.showLoginPortal();">🔓 Masuk Portal Perawat</button>
              <button type="button" class="btn btn-secondary" onclick="window.KakapTasks.copyWhatsAppSummary()">📋 Salin Ringkasan Tugas (Tanpa Nama)</button>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:16px;">
            <div style="padding:12px;border-radius:10px;background:var(--bg-surface);border:1px solid var(--border-color);">
              <div style="font-size:0.8rem;color:var(--text-muted);">Total Tugas Terdeteksi</div>
              <div style="font-size:1.6rem;font-weight:800;">${totalOpen}</div>
            </div>
            <div style="padding:12px;border-radius:10px;background:var(--bg-surface);border:1px solid var(--border-color);">
              <div style="font-size:0.8rem;color:var(--text-muted);">Tim I (Kakap 1–5 & Isolasi)</div>
              <div style="font-size:1.6rem;font-weight:800;">${meta ? (meta.tim1Count || 0) : 0}</div>
            </div>
            <div style="padding:12px;border-radius:10px;background:var(--bg-surface);border:1px solid var(--border-color);">
              <div style="font-size:0.8rem;color:var(--text-muted);">Tim II (Kakap 6–10)</div>
              <div style="font-size:1.6rem;font-weight:800;">${meta ? (meta.tim2Count || 0) : 0}</div>
            </div>
          </div>

          ${bedEntries.length ? `
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              ${bedEntries.map(b => `<span style="padding:6px 12px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border-color);font-weight:700;font-size:0.9rem;">Bed ${escapeHtml(b)}: ${byBed[b]} tugas</span>`).join('')}
            </div>
          ` : `<p style="margin:0;color:var(--text-muted);">Belum ada tugas yang terdeteksi dari catatan.</p>`}
        </div>
      `;
      return;
    }

    // Jika kolom catatan tidak ditemukan
    if (!ext.ok) {
      root.innerHTML = headerBannerHtml + `
        <div style="padding:24px;border-radius:12px;border:1px solid #fcd34d;background:#fffbeb;color:#92400e;">
          <h3 style="margin:0 0 6px 0;">⚠️ ${escapeHtml(ext.error || 'Kolom catatan tidak ditemukan')}</h3>
          <p style="margin:0;">Periksa susunan kolom di Google Spreadsheet sebelum menerjemahkan tugas.</p>
        </div>
      `;
      return;
    }

    const hiddenMap = getLocalHiddenMap();
    const checkedMap = getLocalCheckedMap();
    const hiddenCount = ext.activeTasks.filter(t => hiddenMap[t.id]).length;
    const activeVisible = getVisibleActiveTasks();
    const checkedCount = activeVisible.filter(t => checkedMap[t.id]).length;
    const overdueCount = activeVisible.filter(t => t.status === 'Terlambat' && !checkedMap[t.id]).length;
    const dueSoonCount = activeVisible.filter(t => t.status === 'Jatuh tempo segera' && !checkedMap[t.id]).length;
    const checkCount = activeVisible.filter(t => t.confidence === 'Perlu dicek').length;

    // Filter list
    const todayWib = getCurrentWibDateStr();
    const curShift = getCurrentShiftWib();
    const baseList = uiState.filterQuick === 'riwayat' ? ext.historyTasks : activeVisible;
    const q = uiState.search.trim().toLowerCase();

    const filtered = baseList.filter((t) => {
      if (uiState.filterQuick === 'terlambat' && t.status !== 'Terlambat') return false;
      if (uiState.filterQuick === 'hari_ini' && t.targetDateIso !== todayWib) return false;
      if (uiState.filterQuick === 'shift_ini' && !(t.sourceShift === curShift || t.status === 'Terlambat' || t.status === 'Jatuh tempo segera')) return false;
      if (uiState.filterQuick === 'tim1' && t.team !== 'Tim I') return false;
      if (uiState.filterQuick === 'tim2' && t.team !== 'Tim II') return false;
      if (uiState.filterQuick === 'perlu_dicek' && t.confidence !== 'Perlu dicek') return false;
      if (uiState.filterType !== 'semua' && t.type !== uiState.filterType) return false;
      if (q) {
        const hay = `${t.bed} ${t.patientName} ${t.mrNo} ${t.summary} ${t.quote} ${t.type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const quickPills = [
      { id: 'semua', label: `Semua Aktif (${activeVisible.length})` },
      { id: 'terlambat', label: `⚠️ Terlambat (${overdueCount})` },
      { id: 'hari_ini', label: 'Hari Ini' },
      { id: 'shift_ini', label: `Shift ${curShift}` },
      { id: 'tim1', label: 'Tim I' },
      { id: 'tim2', label: 'Tim II' },
      { id: 'perlu_dicek', label: `🔍 Perlu Dicek (${checkCount})` },
      { id: 'riwayat', label: `Riwayat / Selesai (${ext.historyTasks.length})` }
    ];

    const pendingFiltered = uiState.filterQuick === 'riwayat'
      ? []
      : filtered.filter(t => !checkedMap[t.id]);
    const doneFiltered = uiState.filterQuick === 'riwayat'
      ? filtered
      : filtered.filter(t => Boolean(checkedMap[t.id]));

    const totalVisible = activeVisible.length;
    const remainingVisible = Math.max(0, totalVisible - checkedCount);
    const progressPct = totalVisible > 0 ? Math.round((checkedCount / totalVisible) * 100) : 100;

    // Fokus Kerjakan Satu per Satu (Antrean Prioritas)
    let focusCardHtml = '';
    if (uiState.filterQuick !== 'riwayat') {
      if (pendingFiltered.length > 0) {
        const focusIdx = (uiState.focusSkipIndex || 0) % pendingFiltered.length;
        const ft = pendingFiltered[focusIdx];
        const ftPrio = ft.status === 'Terlambat'
          ? '<span class="pr-focus-tag pr-focus-tag--danger">TERLAMBAT</span>'
          : (ft.status === 'Jatuh tempo segera'
            ? '<span class="pr-focus-tag pr-focus-tag--warn">SEGERA ≤1 JAM</span>'
            : (ft.priority === 'Segera' ? '<span class="pr-focus-tag pr-focus-tag--danger">SEGERA</span>' : '<span class="pr-focus-tag pr-focus-tag--info">PRIORITAS</span>'));
        focusCardHtml = `
          <div class="pr-focus-card" aria-label="Fokus Kerjakan Satu per Satu">
            <div class="pr-focus-head">
              <div class="pr-focus-title-row">
                <span class="pr-focus-step">KERJAKAN SEKARANG #${focusIdx + 1} / ${pendingFiltered.length}</span>
                ${ftPrio}
                <span class="pr-focus-meta">Bed ${escapeHtml(ft.bed)} (${escapeHtml(ft.team)}) &bull; ${escapeHtml(ft.patientName)} (RM: ${escapeHtml(ft.mrNo)})</span>
              </div>
              <div class="pr-focus-due">⏱ ${escapeHtml(ft.dueLabel)} &bull; ${escapeHtml(ft.type)}</div>
            </div>
            <div class="pr-focus-body">
              <div class="pr-focus-summary">${escapeHtml(ft.summary)}</div>
              <div class="pr-focus-quote">📝 Catatan asli (${escapeHtml(formatWibDateShort(ft.sourceDate))} · ${escapeHtml(ft.sourceShift)}): "${escapeHtml(ft.quote)}"</div>
            </div>
            <div class="pr-focus-actions">
              <button type="button" class="btn btn-primary btn-sm" onclick="window.KakapTasks.completeAndNext('${ft.id}')">
                ✅ Tandai Selesai &amp; Lanjut Berikutnya
              </button>
              ${pendingFiltered.length > 1 ? `
                <button type="button" class="btn btn-secondary btn-sm" onclick="window.KakapTasks.skipFocusTask()">
                  ⏭️ Lewati Sementara (${focusIdx + 1}/${pendingFiltered.length})
                </button>
              ` : ''}
            </div>
          </div>
        `;
      } else if (totalVisible > 0 && remainingVisible === 0) {
        focusCardHtml = `
          <div class="pr-focus-card pr-focus-card--done">
            <div class="pr-focus-head">
              <div class="pr-focus-title-row">
                <span class="pr-focus-step pr-focus-step--done">✓ SEMUA PR SELESAI (${checkedCount}/${totalVisible})</span>
                <span class="pr-focus-meta">Seluruh tugas &amp; PR shift ini sudah ditandai selesai. Siap lanjut ke serah terima shift.</span>
              </div>
              <button type="button" class="btn btn-primary btn-sm" onclick="window.KakapOperasional && window.KakapOperasional.goToTab('tabHandover')">
                Lanjut ke 4. Operan &amp; SBAR →
              </button>
            </div>
          </div>
        `;
      }
    }

    const progressStripHtml = `
      <div class="pr-progress-strip">
        <div class="pr-progress-top">
          <div class="pr-progress-label">
            <strong>Progress Pengerjaan PR Shift Ini:</strong>
            <span class="pr-progress-nums">${checkedCount} / ${totalVisible} selesai (${progressPct}%)</span>
            <span class="pr-progress-rem">${remainingVisible > 0 ? `• Sisa ${remainingVisible} tugas belum dikerjakan` : '• Semua tugas tuntas'}</span>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.KakapOperasional && window.KakapOperasional.goToTab('tabHandover')">
            Lanjut ke Operan Shift →
          </button>
        </div>
        <div class="pr-progress-track" role="progressbar" aria-valuenow="${progressPct}" aria-valuemin="0" aria-valuemax="100">
          <div class="pr-progress-fill" style="width:${progressPct}%;"></div>
        </div>
      </div>
    `;

    root.innerHTML = headerBannerHtml + progressStripHtml + focusCardHtml + `
      <!-- KPI Ringkasan -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:14px;">
        <div style="padding:12px 14px;border-radius:10px;background:var(--bg-card);border:1px solid var(--border-color);">
          <div style="font-size:0.8rem;color:var(--text-muted);">Belum Dikerjakan</div>
          <div style="font-size:1.7rem;font-weight:800;color:#1d4ed8;font-variant-numeric:tabular-nums;">${remainingVisible}</div>
        </div>
        <div style="padding:12px 14px;border-radius:10px;background:${overdueCount ? '#fef2f2' : 'var(--bg-card)'};border:1px solid ${overdueCount ? '#fca5a5' : 'var(--border-color)'};">
          <div style="font-size:0.8rem;color:${overdueCount ? '#991b1b' : 'var(--text-muted)'};">⚠️ Terlambat</div>
          <div style="font-size:1.7rem;font-weight:800;color:#dc2626;font-variant-numeric:tabular-nums;">${overdueCount}</div>
        </div>
        <div style="padding:12px 14px;border-radius:10px;background:${dueSoonCount ? '#fffbeb' : 'var(--bg-card)'};border:1px solid ${dueSoonCount ? '#fcd34d' : 'var(--border-color)'};">
          <div style="font-size:0.8rem;color:${dueSoonCount ? '#92400e' : 'var(--text-muted)'};">⏰ Jatuh Tempo ≤1 Jam</div>
          <div style="font-size:1.7rem;font-weight:800;color:#d97706;font-variant-numeric:tabular-nums;">${dueSoonCount}</div>
        </div>
        <div style="padding:12px 14px;border-radius:10px;background:var(--bg-card);border:1px solid var(--border-color);">
          <div style="font-size:0.8rem;color:var(--text-muted);">✅ Sudah Dikerjakan</div>
          <div style="font-size:1.7rem;font-weight:800;color:#15803d;font-variant-numeric:tabular-nums;">${checkedCount}</div>
        </div>
      </div>

      <!-- Toolbar Aksi (Tanpa Tombol Duplikat) -->
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;margin-bottom:12px;padding:12px;border-radius:10px;background:var(--bg-card);border:1px solid var(--border-color);">
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${quickPills.map(p => `
            <button type="button" onclick="window.KakapTasks.setFilter('filterQuick','${p.id}')"
              style="padding:6px 12px;border-radius:8px;font-size:0.85rem;font-weight:600;cursor:pointer;border:1px solid ${uiState.filterQuick === p.id ? '#2563eb' : 'var(--border-color)'};background:${uiState.filterQuick === p.id ? '#2563eb' : 'var(--bg-surface)'};color:${uiState.filterQuick === p.id ? '#fff' : 'var(--text-primary)'};">
              ${p.label}
            </button>
          `).join('')}
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
          <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapTasks.toggleSound()" title="Aktifkan/matikan bunyi pengingat pelan">
            ${uiState.soundEnabled ? '🔊 Suara: Aktif' : '🔇 Suara Pengingat'}
          </button>
          <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapTasks.toggleWakeLock()" title="Jaga layar komputer tetap menyala selama shift">
            ${uiState.wakeLockActive ? '☀️ Layar Menyala: Aktif' : '🌙 Jaga Layar'}
          </button>
          <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapTasks.openBoardMode()">📺 Mode Papan</button>
          <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapTasks.printShiftTasksPdf()">🖨️ Cetak PDF</button>
          <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapTasks.exportTasksCsv()">📥 Unduh CSV</button>
        </div>
      </div>

      <!-- Filter Jenis & Pencarian -->
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:12px;">
        <input type="text" id="prTasksSearchInput" value="${escapeHtml(uiState.search)}"
          placeholder="Cari nama pasien, No. RM, nomor bed, atau isi tugas..."
          oninput="window.KakapTasks.setFilter('search', this.value)"
          style="flex:1;min-width:240px;padding:9px 12px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.92rem;">
        <select onchange="window.KakapTasks.setFilter('filterType', this.value)"
          style="padding:9px 12px;border-radius:8px;border:1px solid var(--border-color);background:var(--bg-card);color:var(--text-primary);font-size:0.9rem;">
          <option value="semua" ${uiState.filterType === 'semua' ? 'selected' : ''}>Semua Jenis Tugas</option>
          ${TASK_TYPES.map(tp => `<option value="${escapeHtml(tp)}" ${uiState.filterType === tp ? 'selected' : ''}>${escapeHtml(tp)}</option>`).join('')}
        </select>
        ${hiddenCount > 0 ? `
          <label style="font-size:0.83rem;display:flex;align-items:center;gap:5px;cursor:pointer;">
            <input type="checkbox" ${uiState.showHiddenLocal ? 'checked' : ''} onchange="window.KakapTasks.setFilter('showHiddenLocal', this.checked)">
            Tampilkan ${hiddenCount} disembunyikan (hanya di PC ini)
          </label>
        ` : ''}
      </div>

      <!-- BAGIAN A: ANTREAN BELUM DIKERJAKAN (BERNOMOR URUT SATU PER SATU) -->
      ${uiState.filterQuick !== 'riwayat' ? `
        <div style="overflow-x:auto;border-radius:10px;border:1px solid var(--border-color);background:var(--bg-card);margin-bottom:12px;">
          <div style="padding:10px 14px;border-bottom:1px solid var(--border-color);background:var(--bg-surface);display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="font-size:0.88rem;">📌 Antrean Belum Dikerjakan — Urut Prioritas (${pendingFiltered.length})</strong>
            <span style="font-size:0.76rem;color:var(--text-muted);">Klik baris untuk kutipan asli • Centang untuk memindahkan ke Selesai</span>
          </div>
          ${pendingFiltered.length === 0 ? `
            <div style="padding:24px;text-align:center;color:var(--text-muted);font-size:0.9rem;">
              ${totalVisible > 0 && remainingVisible === 0 ? '🎉 Seluruh tugas pada filter ini sudah selesai dikerjakan.' : `Tidak ada tugas aktif belum dikerjakan${q || uiState.filterQuick !== 'semua' || uiState.filterType !== 'semua' ? ' untuk filter yang dipilih.' : '.'}`}
            </div>
          ` : `
            <table style="width:100%;border-collapse:collapse;font-size:0.9rem;min-width:920px;">
              <thead>
                <tr style="background:var(--bg-surface);text-align:left;border-bottom:2px solid var(--border-color);">
                  <th style="padding:9px 10px;width:44px;text-align:center;">#</th>
                  <th style="padding:9px 10px;width:85px;">Bed / Tim</th>
                  <th style="padding:9px 10px;width:180px;">Pasien &amp; No. RM</th>
                  <th style="padding:9px 10px;">Tugas &amp; Ringkasan</th>
                  <th style="padding:9px 10px;width:135px;">Jenis</th>
                  <th style="padding:9px 10px;width:155px;">Tenggat</th>
                  <th style="padding:9px 10px;width:125px;">Status</th>
                  <th style="padding:9px 10px;width:130px;text-align:center;">Kerjakan</th>
                  <th style="padding:9px 10px;width:100px;">Keyakinan</th>
                  <th style="padding:9px 10px;width:105px;">Tampilan</th>
                </tr>
              </thead>
              <tbody>
                ${pendingFiltered.map((t, i) => renderTaskTableRow(t, hiddenMap, checkedMap, i + 1)).join('')}
              </tbody>
            </table>
          `}
        </div>
      ` : ''}

      <!-- BAGIAN B: SUDAH SELESAI DIKERJAKAN / RIWAYAT -->
      ${(doneFiltered.length > 0 || uiState.filterQuick === 'riwayat') ? `
        <details class="pr-done-accordion" ${uiState.filterQuick === 'riwayat' ? 'open' : ''}>
          <summary class="pr-done-summary">
            <span>✅ ${uiState.filterQuick === 'riwayat' ? 'Riwayat Tugas Selesai' : 'Sudah Dikerjakan Shift Ini'} (${doneFiltered.length})</span>
            <span style="font-size:0.76rem;color:var(--text-muted);font-weight:500;">Klik untuk melihat rincian / membatalkan centang</span>
          </summary>
          <div style="overflow-x:auto;">
            ${doneFiltered.length === 0 ? `
              <div style="padding:20px;text-align:center;color:var(--text-muted);font-size:0.88rem;">Belum ada riwayat tugas selesai.</div>
            ` : `
              <table style="width:100%;border-collapse:collapse;font-size:0.88rem;min-width:920px;">
                <thead>
                  <tr style="background:var(--bg-surface);text-align:left;border-bottom:1px solid var(--border-color);">
                    <th style="padding:8px 10px;width:44px;text-align:center;">#</th>
                    <th style="padding:8px 10px;width:85px;">Bed / Tim</th>
                    <th style="padding:8px 10px;width:180px;">Pasien &amp; No. RM</th>
                    <th style="padding:8px 10px;">Tugas &amp; Ringkasan</th>
                    <th style="padding:8px 10px;width:135px;">Jenis</th>
                    <th style="padding:8px 10px;width:155px;">Tenggat</th>
                    <th style="padding:8px 10px;width:125px;">Status</th>
                    <th style="padding:8px 10px;width:130px;text-align:center;">Selesai</th>
                    <th style="padding:8px 10px;width:100px;">Keyakinan</th>
                    <th style="padding:8px 10px;width:105px;">Tampilan</th>
                  </tr>
                </thead>
                <tbody>
                  ${doneFiltered.map((t, i) => renderTaskTableRow(t, hiddenMap, checkedMap, i + 1)).join('')}
                </tbody>
              </table>
            `}
          </div>
        </details>
      ` : ''}
    `;
  }

  function renderTaskTableRow(t, hiddenMap, checkedMap, orderNum) {
    const isExpanded = uiState.expandedTaskId === t.id;
    const isHidden = Boolean(hiddenMap[t.id]);
    const checkedInfo = (checkedMap && checkedMap[t.id]) ? checkedMap[t.id] : null;
    const isChecked = Boolean(checkedInfo);
    const statusBadge = isChecked ? renderStatusPill('Selesai') : renderStatusPill(t.status);
    const confBadge = renderConfidencePill(t.confidence);
    const prioTag = t.priority === 'Segera'
      ? '<span style="margin-right:6px;padding:2px 6px;border-radius:4px;background:#dc2626;color:#fff;font-size:0.74rem;font-weight:800;">SEGERA</span>'
      : (t.priority === 'Hari ini' ? '<span style="margin-right:6px;padding:2px 6px;border-radius:4px;background:#2563eb;color:#fff;font-size:0.74rem;font-weight:700;">HARI INI</span>' : '');

    let detailRow = '';
    if (isExpanded) {
      detailRow = `
        <tr style="background:var(--bg-surface);border-bottom:1px solid var(--border-color);">
          <td colspan="10" style="padding:12px 16px;">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;font-size:0.86rem;">
              <div>
                <div style="font-weight:700;margin-bottom:4px;">📝 Kutipan Catatan Asli (Spreadsheet):</div>
                <blockquote style="margin:0 0 8px 0;padding:8px 12px;border-left:4px solid #2563eb;background:var(--bg-card);border-radius:4px;font-family:inherit;">
                  "${escapeHtml(t.quote)}"
                </blockquote>
                <div style="color:var(--text-muted);">
                  Asal: Tab <strong>${escapeHtml(formatWibDateShort(t.sourceDate))}</strong> • Kolom/Shift <strong>${escapeHtml(t.sourceShift)}</strong>
                  ${t.nurse && t.nurse !== '-' ? ` • Perawat jaga: ${escapeHtml(t.nurse)}` : ''}
                </div>
              </div>
              <div>
                <div style="font-weight:700;margin-bottom:4px;">📌 Alasan Status Otomatis:</div>
                <div style="margin-bottom:6px;">${escapeHtml(t.statusReason)}</div>
                ${t.statusEvidence ? `<div style="padding:6px 10px;border-radius:6px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;margin-bottom:6px;">Bukti: "${escapeHtml(t.statusEvidence)}"</div>` : ''}
                ${t.occurrences && t.occurrences.length > 1 ? `
                  <div style="font-weight:700;margin-top:6px;">Riwayat Kemunculan (${t.occurrences.length}x):</div>
                  <ul style="margin:4px 0 0 18px;padding:0;">
                    ${t.occurrences.slice(-4).map(o => `<li>${escapeHtml(formatWibDateShort(o.date))} (${escapeHtml(o.shift)}): "${escapeHtml(o.quote.slice(0, 80))}"</li>`).join('')}
                  </ul>
                ` : ''}
              </div>
            </div>
          </td>
        </tr>
      `;
    }

    return `
      <tr onclick="window.KakapTasks.toggleExpand('${t.id}')" style="cursor:pointer;border-bottom:1px solid var(--border-color);${isChecked ? 'background:rgba(22,163,74,0.06);' : ''}${isHidden ? 'opacity:0.55;' : ''}">
        <td style="padding:9px 10px;text-align:center;font-weight:700;font-variant-numeric:tabular-nums;color:var(--text-muted);">${orderNum ? '#' + orderNum : '•'}</td>
        <td style="padding:9px 10px;font-weight:800;">
          <div>Bed ${escapeHtml(t.bed)}</div>
          <div style="font-size:0.75rem;font-weight:600;color:var(--text-muted);">${escapeHtml(t.team)}</div>
        </td>
        <td style="padding:10px 12px;">
          <div style="font-weight:700;">${escapeHtml(t.patientName)}</div>
          <div style="font-size:0.78rem;color:var(--text-muted);">RM: ${escapeHtml(t.mrNo)}</div>
        </td>
        <td style="padding:10px 12px;">
          <div style="${isChecked ? 'text-decoration:line-through;opacity:0.75;' : ''}">${prioTag}<strong>${escapeHtml(t.summary)}</strong></div>
          <div style="font-size:0.78rem;color:var(--text-muted);margin-top:2px;">Tab ${escapeHtml(formatWibDateShort(t.sourceDate))} • ${escapeHtml(t.sourceShift)}${t.occurrences.length > 1 ? ` • ${t.occurrences.length}x disebut` : ''}</div>
        </td>
        <td style="padding:10px 12px;font-size:0.84rem;">${escapeHtml(t.type)}</td>
        <td style="padding:10px 12px;font-size:0.84rem;">${escapeHtml(t.dueLabel)}</td>
        <td style="padding:10px 12px;">${statusBadge}</td>
        <td style="padding:10px 12px;text-align:center;" onclick="event.stopPropagation();">
          <label style="display:inline-flex;flex-direction:column;align-items:center;gap:2px;cursor:pointer;user-select:none;">
            <span style="display:inline-flex;align-items:center;gap:6px;font-size:0.82rem;font-weight:700;color:${isChecked ? '#15803d' : 'var(--text-primary)'};">
              <input type="checkbox" ${isChecked ? 'checked' : ''} onchange="window.KakapTasks.toggleTaskCheckedLocally('${t.id}')" style="width:18px;height:18px;accent-color:#16a34a;cursor:pointer;">
              ${isChecked ? 'Sudah' : 'Belum'}
            </span>
            ${isChecked && checkedInfo.atWib ? `<span style="font-size:0.7rem;color:#15803d;">${escapeHtml(checkedInfo.atWib)}${checkedInfo.by ? ' · ' + escapeHtml(checkedInfo.by) : ''}</span>` : ''}
          </label>
        </td>
        <td style="padding:10px 12px;">${confBadge}</td>
        <td style="padding:10px 12px;" onclick="event.stopPropagation();">
          ${isHidden
            ? `<button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapTasks.unhideTaskLocally('${t.id}')" style="font-size:0.74rem;padding:4px 8px;">Tampilkan</button>`
            : `<button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapTasks.hideTaskLocally('${t.id}')" title="Sembunyikan tugas ini sampai besok (hanya di PC ini, tidak mengubah spreadsheet)" style="font-size:0.74rem;padding:4px 8px;">Sembunyikan<br><span style="font-size:0.66rem;opacity:0.8;">(hanya di PC ini)</span></button>`
          }
        </td>
      </tr>
      ${detailRow}
    `;
  }

  function renderStatusPill(status) {
    const styles = {
      'Terlambat': 'background:#fee2e2;color:#991b1b;border:1px solid #f87171;',
      'Jatuh tempo segera': 'background:#fef3c7;color:#92400e;border:1px solid #fbbf24;',
      'Baru': 'background:#dbeafe;color:#1e40af;border:1px solid #93c5fd;',
      'Berjalan': 'background:#e0e7ff;color:#3730a3;border:1px solid #a5b4fc;',
      'Tampaknya selesai': 'background:#f3e8ff;color:#6b21a8;border:1px solid #d8b4fe;',
      'Selesai': 'background:#dcfce7;color:#166534;border:1px solid #86efac;',
      'Tutup (pasien keluar)': 'background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;'
    };
    const icon = status === 'Terlambat' ? '⚠️ ' : (status === 'Jatuh tempo segera' ? '⏰ ' : (status === 'Selesai' ? '✅ ' : ''));
    return `<span style="display:inline-block;padding:3px 8px;border-radius:999px;font-size:0.76rem;font-weight:700;${styles[status] || ''}">${icon}${escapeHtml(status)}</span>`;
  }

  function renderConfidencePill(conf) {
    if (conf === 'Perlu dicek') {
      return '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.75rem;font-weight:700;background:#fef3c7;color:#92400e;border:1px solid #f59e0b;">🔍 Perlu dicek</span>';
    }
    if (conf === 'Tinggi') {
      return '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.75rem;font-weight:700;background:#dcfce7;color:#166534;">Tinggi</span>';
    }
    return '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.75rem;font-weight:600;background:#f1f5f9;color:#334155;">Sedang</span>';
  }

  // =========================================================================
  // 9. INTEGRASI DENAH BED, MODAL DETAIL PASIEN, PAPAN OPERAN, SBAR, WA
  // =========================================================================
  function renderBedBadgeHtml(pt) {
    if (!pt || pt.isEmpty) return '';
    const unlocked = isClinicalUnlocked();
    if (!unlocked) {
      const meta = getPrSummaryMeta();
      const cnt = (meta && meta.byBed && meta.byBed[String(pt.bed)]) ? meta.byBed[String(pt.bed)] : 0;
      if (!cnt) return '';
      return `<div class="tp-bed-badge-wrap"><span class="tp-bed-badge tp-bed-badge--normal">${cnt} Tugas</span></div>`;
    }

    const pKey = getPatientIdentityKey(pt);
    const active = getVisibleActiveTasks().filter(t => t.patientKey === pKey || String(t.bed) === String(pt.bed));
    if (!active.length) return '';
    const hasOverdue = active.some(t => t.status === 'Terlambat');
    const cls = hasOverdue ? 'tp-bed-badge--overdue' : 'tp-bed-badge--normal';
    return `
      <div class="tp-bed-badge-wrap">
        <span class="tp-bed-badge ${cls}">
          ${active.length} Tugas${hasOverdue ? ' • Terlambat' : ''}
        </span>
      </div>
    `;
  }

  function renderPatientModalPanel(pt) {
    if (typeof document === 'undefined') return;
    const panel = document.getElementById('modalPatientTasksPanel');
    if (!panel || !pt) return;

    if (!isClinicalUnlocked()) {
      const meta = getPrSummaryMeta();
      const cnt = (meta && meta.byBed && meta.byBed[String(pt.bed)]) ? meta.byBed[String(pt.bed)] : 0;
      panel.innerHTML = `
        <div style="font-weight:700;margin-bottom:4px;">📋 Tugas Pasien Ini (Bed ${escapeHtml(pt.bed)})</div>
        <div style="font-size:0.85rem;color:var(--text-muted);">Terdeteksi <strong>${cnt}</strong> tugas. Masuk Portal Perawat untuk melihat rincian tugas dan kutipan catatan asli.</div>
      `;
      return;
    }

    const ext = getCachedExtraction(false);
    const pKey = getPatientIdentityKey(pt);
    const active = getVisibleActiveTasks().filter(t => t.patientKey === pKey);
    const history = (ext.ok ? ext.historyTasks : []).filter(t => t.patientKey === pKey);

    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
        <h4 style="margin:0;font-size:0.98rem;">📋 Tugas Pasien Ini (${active.length} aktif${history.length ? `, ${history.length} riwayat` : ''})</h4>
        <div style="display:flex;align-items:center;gap:6px;">
          <button type="button" onclick="window.KakapTasks.copyBedWhatsAppSummary('${escapeHtml(pt.bed)}')"
            style="display:inline-flex;align-items:center;gap:4px;padding:3px 10px;border-radius:999px;border:1px solid #16a34a;background:#dcfce7;color:#166534;font-weight:700;font-size:0.75rem;cursor:pointer;">
            💬 Salin PR Bed (WA)
          </button>
          <span style="font-size:0.75rem;color:var(--text-muted);">Otomatis dari spreadsheet</span>
        </div>
      </div>
      ${active.length === 0 ? `<p style="margin:0;font-size:0.86rem;color:var(--text-muted);">Belum ada tugas aktif yang terdeteksi dari catatan pasien ini.</p>` : `
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${active.map(t => `
            <div style="padding:8px 10px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border-color);font-size:0.85rem;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
                <strong>${escapeHtml(t.summary)}</strong>
                <span>${renderStatusPill(t.status)} ${renderConfidencePill(t.confidence)}</span>
              </div>
              <div style="font-size:0.78rem;color:var(--text-muted);margin-top:3px;">
                ${escapeHtml(t.type)} • Tenggat: ${escapeHtml(t.dueLabel)} • Tab ${escapeHtml(formatWibDateShort(t.sourceDate))} (${escapeHtml(t.sourceShift)})
              </div>
              <div style="font-size:0.78rem;margin-top:4px;padding:4px 8px;border-left:3px solid #2563eb;background:var(--bg-card);">
                "${escapeHtml(t.quote)}"
              </div>
            </div>
          `).join('')}
        </div>
      `}
      ${history.length > 0 ? `
        <details style="margin-top:10px;font-size:0.83rem;">
          <summary style="cursor:pointer;font-weight:600;color:var(--text-muted);">Lihat riwayat / selesai (${history.length})</summary>
          <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
            ${history.slice(0, 10).map(t => `
              <div style="padding:6px 8px;border-radius:6px;background:var(--bg-surface);border:1px solid var(--border-color);">
                <div><strong>${escapeHtml(t.summary)}</strong> — ${renderStatusPill(t.status)}</div>
                <div style="font-size:0.76rem;color:var(--text-muted);">${escapeHtml(t.statusReason)}</div>
              </div>
            `).join('')}
          </div>
        </details>
      ` : ''}
    `;
  }

  function renderHandoverPanel() {
    if (typeof document === 'undefined') return;
    const container = document.getElementById('handoverUnlockedContent');
    if (!container) return;

    let box = document.getElementById('handoverPrTasksSection');
    if (!box) {
      box = document.createElement('div');
      box.id = 'handoverPrTasksSection';
      box.style.cssText = 'margin:12px 0 16px 0;padding:14px 16px;border-radius:12px;border:1px solid var(--border-color);background:var(--bg-card);';
      container.insertBefore(box, container.firstChild);
    }

    if (!isClinicalUnlocked()) {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'block';

    const active = getVisibleActiveTasks();
    const curShift = getCurrentShiftWib();
    const overdue = active.filter(t => t.status === 'Terlambat');
    const dueSoonOrShift = active.filter(t => t.status !== 'Terlambat' && (t.status === 'Jatuh tempo segera' || t.sourceShift === curShift || t.priority !== 'Biasa'));

    box.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
        <h3 style="margin:0;font-size:1.02rem;">📋 PR untuk Shift Ini (${curShift}) &amp; PR Belum Selesai dari Shift Sebelumnya</h3>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <button type="button" onclick="window.KakapTasks.copyWhatsAppSummary()"
            style="display:inline-flex;align-items:center;gap:5px;padding:5px 12px;border-radius:999px;border:1px solid #16a34a;background:#16a34a;color:#ffffff;font-weight:700;font-size:0.8rem;cursor:pointer;">
            💬 Salin PR ke WhatsApp
          </button>
          <button type="button" class="btn btn-sm btn-secondary" onclick="window.KakapTasks.openTasksTab()">Lihat Semua (${active.length}) &rarr;</button>
        </div>
      </div>
      ${active.length === 0 ? `<p style="margin:0;font-size:0.88rem;color:var(--text-muted);">Belum ada tugas yang terdeteksi dari catatan.</p>` : `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:10px;">
          <div style="padding:10px 12px;border-radius:8px;background:var(--pill-rose-bg);border:1px solid var(--pill-rose-border);color:var(--text-primary);">
            <div style="font-weight:700;color:var(--pill-rose-ink);margin-bottom:6px;">⚠️ PR Belum Selesai / Terlambat (${overdue.length})</div>
            ${overdue.length === 0 ? '<div style="font-size:0.84rem;color:var(--pill-rose-ink);">Tidak ada tugas terlambat.</div>' : `
              <ul style="margin:0;padding-left:18px;font-size:0.85rem;color:var(--text-primary);">
                ${overdue.slice(0, 8).map(t => `<li style="margin-bottom:4px;"><strong>Bed ${escapeHtml(t.bed)} (${escapeHtml(t.patientName)})</strong>: ${escapeHtml(t.summary)} <em>[${escapeHtml(t.type)}]</em></li>`).join('')}
              </ul>
            `}
          </div>
          <div style="padding:10px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border-color);">
            <div style="font-weight:700;margin-bottom:6px;">⏰ PR Aktif Shift Ini &amp; Hari Ini (${dueSoonOrShift.length})</div>
            ${dueSoonOrShift.length === 0 ? '<div style="font-size:0.84rem;color:var(--text-muted);">Tidak ada PR tambahan untuk shift ini.</div>' : `
              <ul style="margin:0;padding-left:18px;font-size:0.85rem;">
                ${dueSoonOrShift.slice(0, 8).map(t => `<li style="margin-bottom:4px;"><strong>Bed ${escapeHtml(t.bed)} (${escapeHtml(t.patientName)})</strong>: ${escapeHtml(t.summary)} <em>[${escapeHtml(t.dueLabel)}]</em></li>`).join('')}
              </ul>
            `}
          </div>
        </div>
      `}
    `;
  }

  function getSbarRecommendationText(pt) {
    if (!pt || !isClinicalUnlocked()) return '';
    const pKey = getPatientIdentityKey(pt);
    const active = getVisibleActiveTasks().filter(t => t.patientKey === pKey);
    if (!active.length) return '';
    return '\nPR / Tugas Aktif (dari catatan):\n' + active.map((t, idx) =>
      `${idx + 1}. [${t.type}] ${t.summary} (Tenggat: ${t.dueLabel}, Status: ${t.status})`
    ).join('\n');
  }

  function getHandoverSummaryText() {
    if (!isClinicalUnlocked()) return '';
    const active = getVisibleActiveTasks();
    if (!active.length) return '';
    const lines = ['\n\n--- R (REKOMENDASI / TUGAS & PR PASIEN AKTIF) ---'];
    active.slice(0, 20).forEach((t, i) => {
      lines.push(`${i + 1}. Bed ${t.bed} (${t.patientName}): ${t.summary} [${t.status} | ${t.dueLabel}]`);
    });
    if (active.length > 20) lines.push(`... dan ${active.length - 20} tugas lainnya di tab Tugas & PR Pasien.`);
    return lines.join('\n');
  }

  // Format WhatsApp siap kirim untuk grup internal perawat:
  // - Saat Mode Klinis TERBUKA: menyertakan nomor bed, NAMA PASIEN ASLI, dan rincian PR per Tim agar tidak salah pasien.
  // - Saat Mode Klinis TERKUNCI: hanya angka & nomor bed (buka PIN untuk menyalin beserta nama pasien).
  function getWhatsAppSummaryLines() {
    const unlocked = isClinicalUnlocked();
    const fresh = getFreshnessInfo();
    const curShift = getCurrentShiftWib();

    if (unlocked) {
      const checkedMap = getLocalCheckedMap();
      const active = getVisibleActiveTasks().filter(t => !checkedMap[t.id]);
      if (!active.length) {
        return `*📋 DAFTAR PR PASIEN — RUANG KAKAP*\nShift ${curShift} • ${formatWibDateShort(getCurrentWibDateStr())}\n\nBelum ada tugas yang terdeteksi dari catatan.\n_Khusus grup internal perawat Ruang Kakap._`;
      }
      const totalOverdue = active.filter(t => t.status === 'Terlambat').length;
      const lines = [
        `*📋 DAFTAR PR PASIEN — RUANG KAKAP*`,
        `Shift ${curShift} • Data s/d ${fresh.updatedWib}`,
        `Total Aktif: *${active.length} PR* (⚠️ Terlambat: *${totalOverdue}*)`,
        ``
      ];

      ['Tim I', 'Tim II'].forEach((teamName) => {
        const teamTasks = active.filter(t => t.team === teamName);
        if (!teamTasks.length) return;
        const teamOv = teamTasks.filter(t => t.status === 'Terlambat').length;
        lines.push(`*━━ ${teamName.toUpperCase()} (${teamTasks.length} PR${teamOv ? `, ${teamOv} terlambat` : ''}) ━━*`);

        // Kelompokkan per pasien/bed agar perawat mudah membaca dan tidak salah pasien
        const byPatient = new Map();
        teamTasks.forEach((t) => {
          const key = `${t.bed}|${t.patientKey}`;
          if (!byPatient.has(key)) {
            byPatient.set(key, { bed: t.bed, name: t.patientName, mrNo: t.mrNo, items: [] });
          }
          byPatient.get(key).items.push(t);
        });

        const sortedGroups = Array.from(byPatient.values()).sort((a, b) =>
          String(a.bed || '').localeCompare(String(b.bed || ''), 'id', { numeric: true })
        );

        sortedGroups.forEach((g) => {
          const rmPart = g.mrNo && g.mrNo !== '-' ? ` (RM: ${g.mrNo})` : '';
          lines.push(`🛏️ *Bed ${g.bed} — ${g.name}*${rmPart}`);
          g.items.forEach((t, idx) => {
            const flag = t.status === 'Terlambat' ? '⚠️ ' : (t.status === 'Jatuh tempo segera' ? '⏰ ' : '• ');
            lines.push(`   ${flag}${idx + 1}. [${t.type}] ${t.summary} _(${t.dueLabel})_`);
          });
        });
        lines.push(``);
      });

      lines.push(`_Khusus grup internal perawat Ruang Kakap. Cek kutipan catatan asli & order SIMRS sebelum tindakan._`);
      return lines.join('\n');
    }

    const meta = getPrSummaryMeta();
    if (!meta || !meta.totalOpen) {
      return `*📋 RINGKASAN PR PASIEN — RUANG KAKAP*\nShift ${curShift}\n\nBelum ada tugas yang terdeteksi dari catatan.`;
    }
    return [
      `*📋 RINGKASAN PR PASIEN — RUANG KAKAP*`,
      `Shift ${curShift} • Data s/d ${fresh.updatedWib}`,
      ``,
      `• *Total PR Terdeteksi:* ${meta.totalOpen} tugas`,
      `• *Tim I :* ${meta.tim1Count || 0} tugas${(meta.bedsTim1 && meta.bedsTim1.length) ? `\n  Bed: ${meta.bedsTim1.join(', ')}` : ''}`,
      `• *Tim II:* ${meta.tim2Count || 0} tugas${(meta.bedsTim2 && meta.bedsTim2.length) ? `\n  Bed: ${meta.bedsTim2.join(', ')}` : ''}`,
      ``,
      `_Mode Klinis sedang terkunci. Buka PIN Mode Klinis terlebih dahulu untuk menyalin daftar PR lengkap beserta nama pasien._`
    ].join('\n');
  }

  async function copyWhatsAppSummary() {
    const text = getWhatsAppSummaryLines();
    const unlocked = isClinicalUnlocked();
    try {
      await navigator.clipboard.writeText(text);
      if (typeof showToast === 'function') {
        showToast(
          unlocked
            ? 'Pesan WhatsApp daftar PR lengkap (beserta nama pasien & bed) berhasil disalin!'
            : 'Ringkasan angka per bed disalin. Buka PIN Mode Klinis jika ingin menyalin beserta nama pasien.',
          'success'
        );
      }
    } catch (e) {
      if (typeof showToast === 'function') showToast('Gagal menyalin otomatis. Silakan salin manual.', 'error');
    }
  }

  async function copyBedWhatsAppSummary(bedStr) {
    const bed = String(bedStr || '').trim();
    const curShift = getCurrentShiftWib();
    const unlocked = isClinicalUnlocked();
    const active = unlocked ? getVisibleActiveTasks().filter(t => String(t.bed) === bed) : [];
    const ptName = active.length ? active[0].patientName : '';
    const ptMr = (active.length && active[0].mrNo && active[0].mrNo !== '-') ? ` (RM: ${active[0].mrNo})` : '';

    const lines = [
      unlocked && ptName
        ? `*📋 PR PASIEN BED ${bed} — ${ptName}*${ptMr}`
        : `*📋 PENGINGAT PR BED ${bed} — RUANG KAKAP*`,
      `Ruang Kakap • Shift ${curShift} • ${formatWibDateShort(getCurrentWibDateStr())}`,
      ``
    ];
    if (unlocked && active.length) {
      lines.push(`• *Jumlah PR aktif:* ${active.length} tugas (Terlambat: ${active.filter(t => t.status === 'Terlambat').length})`);
      active.forEach((t, i) => {
        const flag = t.status === 'Terlambat' ? '⚠️ ' : (t.status === 'Jatuh tempo segera' ? '⏰ ' : '');
        lines.push(`${i + 1}. ${flag}[${t.type}] ${t.summary} — _${t.dueLabel} (${t.status})_`);
      });
    } else if (unlocked) {
      lines.push(`• Belum ada PR aktif terdeteksi untuk bed ini.`);
    } else {
      const meta = getPrSummaryMeta();
      const cnt = (meta && meta.byBed && meta.byBed[bed]) ? meta.byBed[bed] : 0;
      lines.push(cnt > 0 ? `• *Jumlah PR terdeteksi:* ${cnt} tugas (buka PIN Mode Klinis untuk nama & rincian)` : `• Belum ada PR aktif terdeteksi.`);
    }
    lines.push(``);
    lines.push(`_Khusus grup internal perawat Ruang Kakap. Cek kutipan catatan asli & order SIMRS sebelum tindakan._`);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      if (typeof showToast === 'function') showToast(`Format WhatsApp PR Bed ${bed}${unlocked && ptName ? ' (' + ptName + ')' : ''} berhasil disalin!`, 'success');
    } catch (e) {
      if (typeof showToast === 'function') showToast('Gagal menyalin otomatis.', 'error');
    }
  }

  // =========================================================================
  // 10. CETAK PDF, UNDUH CSV (UTF-8 BOM EXCEL-SAFE), & MODE PAPAN
  // =========================================================================
  function printShiftTasksPdf() {
    const unlocked = isClinicalUnlocked();
    const fresh = getFreshnessInfo();
    const active = unlocked ? getVisibleActiveTasks() : [];
    const meta = getPrSummaryMeta();

    const win = window.open('', '_blank', 'width=1024,height=768');
    if (!win) {
      if (typeof showToast === 'function') showToast('Popup cetak diblokir peramban. Izinkan popup untuk mencetak.', 'error');
      return;
    }

    const rowsHtml = unlocked
      ? active.map(t => `
          <tr>
            <td>Bed ${escapeHtml(t.bed)} (${escapeHtml(t.team)})</td>
            <td>${escapeHtml(t.patientName)}<br><small>RM: ${escapeHtml(t.mrNo)}</small></td>
            <td><strong>${escapeHtml(t.summary)}</strong><br><small>"${escapeHtml(t.quote)}"</small></td>
            <td>${escapeHtml(t.type)}</td>
            <td>${escapeHtml(t.dueLabel)}</td>
            <td>${escapeHtml(t.status)}</td>
          </tr>
        `).join('')
      : Object.keys((meta && meta.byBed) || {}).map(b => `
          <tr><td>Bed ${escapeHtml(b)}</td><td colspan="5">${meta.byBed[b]} tugas (Mode Klinis terkunci — nama & kutipan disembunyikan)</td></tr>
        `).join('');

    win.document.write(`<!DOCTYPE html><html lang="id"><head><meta charset="UTF-8"><title>Daftar Tugas Shift Ruang Kakap</title>
      <style>
        body{font-family:Arial,sans-serif;font-size:12px;color:#111;margin:20px;}
        h2{margin:0 0 4px 0;} .sub{color:#555;margin-bottom:12px;font-size:11px;}
        table{width:100%;border-collapse:collapse;} th,td{border:1px solid #cbd5e1;padding:6px 8px;vertical-align:top;text-align:left;}
        th{background:#f1f5f9;}
      </style></head><body>
      <h2>Daftar Tugas &amp; PR Pasien — Ruang Kakap RSUD dr. Soedarso</h2>
      <div class="sub">Data spreadsheet sampai ${escapeHtml(fresh.updatedWib)} • Shift ${escapeHtml(getCurrentShiftWib())} • Pengingat otomatis dari catatan, bukan pengganti order SIMRS.</div>
      <table>
        <thead><tr><th>Bed</th><th>Pasien</th><th>Tugas &amp; Kutipan</th><th>Jenis</th><th>Tenggat</th><th>Status</th></tr></thead>
        <tbody>${rowsHtml || '<tr><td colspan="6">Belum ada tugas yang terdeteksi dari catatan.</td></tr>'}</tbody>
      </table>
      <script>window.onload=function(){window.print();};</script>
    </body></html>`);
    win.document.close();
  }

  function csvEscape(v) {
    const s = String(v == null ? '' : v).replace(/"/g, '""');
    return `"${s}"`;
  }

  function exportTasksCsv() {
    const unlocked = isClinicalUnlocked();
    const lines = [];
    if (unlocked) {
      lines.push(['Bed', 'Tim', 'Nama Pasien', 'No RM', 'Jenis', 'Ringkasan Tugas', 'Kutipan Catatan Asli', 'Asal Tab', 'Shift', 'Tenggat', 'Status', 'Keyakinan', 'Alasan Status'].map(csvEscape).join(','));
      getVisibleActiveTasks().forEach((t) => {
        lines.push([t.bed, t.team, t.patientName, t.mrNo, t.type, t.summary, t.quote, t.sourceDate, t.sourceShift, t.dueLabel, t.status, t.confidence, t.statusReason].map(csvEscape).join(','));
      });
    } else {
      lines.push(['Bed', 'Jumlah Tugas', 'Keterangan'].map(csvEscape).join(','));
      const byBed = (getPrSummaryMeta() && getPrSummaryMeta().byBed) || {};
      Object.keys(byBed).forEach((b) => {
        lines.push([b, byBed[b], 'Mode Klinis terkunci (tanpa nama/kutipan)'].map(csvEscape).join(','));
      });
    }

    // UTF-8 BOM agar huruf Indonesia tidak rusak di Microsoft Excel
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Tugas_PR_Pasien_Kakap_${getCurrentWibDateStr()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function openBoardMode() {
    uiState.boardModeOpen = true;
    renderBoardModeOverlay();
  }

  function closeBoardMode() {
    uiState.boardModeOpen = false;
    const el = document.getElementById('prBoardModeOverlay');
    if (el) el.remove();
  }

  function renderBoardModeOverlay() {
    if (typeof document === 'undefined' || !uiState.boardModeOpen) return;
    let el = document.getElementById('prBoardModeOverlay');
    if (!el) {
      el = document.createElement('div');
      el.id = 'prBoardModeOverlay';
      el.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#0f172a;color:#f8fafc;padding:24px;overflow-y:auto;font-family:inherit;';
      document.body.appendChild(el);
    }
    const unlocked = isClinicalUnlocked();
    const urgentList = unlocked
      ? getVisibleActiveTasks().filter(t => t.status === 'Terlambat' || t.status === 'Jatuh tempo segera' || t.priority === 'Segera')
      : [];

    el.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;border-bottom:2px solid #334155;padding-bottom:12px;">
        <div>
          <h1 style="margin:0;font-size:1.8rem;">📺 Mode Papan — Tugas Terlambat &amp; Segera (Ruang Kakap)</h1>
          <div style="color:#94a3b8;font-size:1rem;">Shift ${escapeHtml(getCurrentShiftWib())} • Diperbarui otomatis tiap menit</div>
        </div>
        <button type="button" onclick="window.KakapTasks.closeBoardMode()" style="padding:10px 18px;border-radius:8px;border:none;background:#ef4444;color:#fff;font-weight:700;font-size:1rem;cursor:pointer;">✕ Tutup Mode Papan</button>
      </div>
      ${!unlocked ? '<p style="font-size:1.2rem;">Buka PIN Mode Klinis terlebih dahulu untuk menampilkan rincian tugas di Mode Papan.</p>' : (
        urgentList.length === 0
          ? '<p style="font-size:1.3rem;color:#4ade80;">✅ Tidak ada tugas terlambat atau jatuh tempo segera saat ini.</p>'
          : `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:16px;">
              ${urgentList.map(t => `
                <div style="padding:16px;border-radius:12px;background:#1e293b;border-left:6px solid ${t.status === 'Terlambat' ? '#ef4444' : '#f59e0b'};">
                  <div style="font-size:1.3rem;font-weight:800;margin-bottom:6px;">Bed ${escapeHtml(t.bed)} — ${escapeHtml(t.patientName)}</div>
                  <div style="font-size:1.1rem;font-weight:700;color:#fef08a;margin-bottom:6px;">${escapeHtml(t.summary)}</div>
                  <div style="font-size:0.95rem;color:#cbd5e1;">${escapeHtml(t.status)} • ${escapeHtml(t.dueLabel)}</div>
                </div>
              `).join('')}
            </div>`
      )}
    `;
  }

  // =========================================================================
  // 11. LIFECYCLE & PUBLIC API
  // =========================================================================
  function setFilter(key, val) {
    uiState[key] = val;
    renderMainTasksTab();
  }

  function toggleExpand(taskId) {
    uiState.expandedTaskId = (uiState.expandedTaskId === taskId) ? null : taskId;
    renderMainTasksTab();
  }

  function refreshAllViews() {
    getCachedExtraction(false);
    checkDueReminders();
    renderMainTasksTab();
    renderHandoverPanel();
  }

  function init() {
    if (typeof window === 'undefined') return;
    if (uiState.timerId) clearInterval(uiState.timerId);
    uiState.timerId = setInterval(() => {
      checkDueReminders();
    }, 60 * 1000);

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        checkDueReminders();
        renderMainTasksTab();
        checkAppVersionUpdate();
      }
    });
    window.addEventListener('focus', () => {
      checkDueReminders();
    });

    checkAppVersionUpdate();
    refreshAllViews();
  }

  const KakapTaskEngine = {
    APP_BUILD_VERSION,
    TASK_TYPES,
    normalizeForMatching,
    parseRelativeDue,
    splitNoteIntoClauses,
    classifyClause,
    extractAllTasksFromDataset,
    checkNotesColumnIntegrity,
    getServerNowMs,
    getCurrentWibDateStr,
    getCurrentShiftWib
  };

  const KakapTasks = {
    init,
    refreshAllViews,
    renderMainTasksTab,
    renderHandoverPanel,
    renderBedBadgeHtml,
    renderPatientModalPanel,
    getSbarRecommendationText,
    getHandoverSummaryText,
    getWhatsAppSummaryLines,
    copyWhatsAppSummary,
    copyBedWhatsAppSummary,
    printShiftTasksPdf,
    exportTasksCsv,
    setFilter,
    toggleExpand,
    toggleSound,
    toggleWakeLock,
    openBoardMode,
    closeBoardMode,
    openTasksTab,
    hideTaskLocally: hideTaskLocallyUntilTomorrow,
    unhideTaskLocally,
    toggleTaskCheckedLocally,
    completeAndNext,
    skipFocusTask,
    getWorkflowProgress,
    getCachedExtraction
  };

  return { KakapTaskEngine, KakapTasks };
});
