/**
 * Modul Insiden Keselamatan Pasien (IKP) — Sumber: SIDEKAP RSUD dr. Soedarso
 * Merender ringkasan KPI, grafik batang bulanan 2026, filter, dan tabel insiden
 * ke dalam elemen #sidekapIkpRoot pada tab PPI & Mutu.
 */
(function (window, document) {
  'use strict';

  function esc(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function typeBadgeStyle(type) {
    const t = String(type || '').toUpperCase();
    if (t === 'SENTINEL') return 'background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;';
    if (t === 'KTD') return 'background:#ffedd5;color:#9a3412;border:1px solid #fdba74;';
    if (t === 'KTC') return 'background:#fef3c7;color:#92400e;border:1px solid #fcd34d;';
    if (t === 'KNC') return 'background:#e0f2fe;color:#075985;border:1px solid #7dd3fc;';
    return 'background:#ecfdf5;color:#065f46;border:1px solid #6ee7b7;';
  }

  function outcomeColor(outcome) {
    const o = String(outcome || '').toLowerCase();
    if (o.includes('kematian') || o.includes('berat')) return '#dc2626';
    if (o.includes('sedang') || o.includes('ringan')) return '#d97706';
    return 'var(--text-muted, #64748b)';
  }

  let cachedData = null;
  let activeFilter = 'all';

  function renderPanel(root, data) {
    const u = data.unit_summary || {};
    const rs = data.hospital_summary_2026 || {};
    const incidents = Array.isArray(data.incidents) ? data.incidents : [];
    const monthly = Array.isArray(data.monthly_2026) ? data.monthly_2026 : [];
    const notes = Array.isArray(data.related_chronology_notes) ? data.related_chronology_notes : [];

    const filtered = incidents.filter(item => {
      if (activeFilter === 'all') return true;
      if (activeFilter === 'pelapor') return item.role === 'pelapor' || item.role === 'keduanya';
      if (activeFilter === 'lokasi') return item.role === 'lokasi' || item.role === 'keduanya';
      if (activeFilter === 'explicit') return Boolean(item.explicit_sub_unit);
      return String(item.type || '').toUpperCase() === activeFilter;
    });

    const maxUnitMonth = Math.max(...monthly.map(m => m.unit_involved || 0), 1);
    const barsHtml = monthly.map(m => {
      const v = m.unit_involved || 0;
      const pct = v > 0 ? Math.max(18, Math.round((v / maxUnitMonth) * 100)) : 4;
      const bg = v > 0 ? 'linear-gradient(180deg, #0d9488, #0f766e)' : 'rgba(148,163,184,0.22)';
      return `
        <div style="flex:1;min-width:26px;display:flex;flex-direction:column;align-items:center;gap:4px;" title="${esc(m.label)} 2026: ${v} insiden unit · ${m.rs_total || 0} total RS">
          <span style="font-size:11px;font-weight:700;font-variant-numeric:tabular-nums;color:${v > 0 ? 'var(--text-main, #0f172a)' : 'var(--text-muted, #94a3b8)'};">${v}</span>
          <div style="width:100%;max-width:28px;height:68px;display:flex;align-items:flex-end;justify-content:center;">
            <div style="width:100%;height:${pct}%;border-radius:6px 6px 2px 2px;background:${bg};transition:height 0.2s ease;"></div>
          </div>
          <span style="font-size:10px;font-weight:600;color:var(--text-muted, #64748b);">${esc(m.label)}</span>
        </div>
      `;
    }).join('');

    const hasExplicitToggle = incidents.some(i => i.explicit_sub_unit);
    const explicitChipLabel = String(data.unit_display || '').includes('Enggang Gading 2') ? 'Eksplisit EG 2' : 'Eksplisit Unit';
    const chipBtn = (key, label) => {
      const isAct = activeFilter === key;
      return `<button type="button" data-ikp-filter="${esc(key)}" style="padding:5px 11px;border-radius:999px;font-size:12px;font-weight:600;cursor:pointer;border:1px solid ${isAct ? '#0d9488' : 'var(--border-color, #cbd5e1)'};background:${isAct ? '#0d9488' : 'transparent'};color:${isAct ? '#ffffff' : 'var(--text-main, #334155)'};">${esc(label)}</button>`;
    };

    const rowsHtml = filtered.length ? filtered.map((item, idx) => `
      <tr style="border-bottom:1px solid var(--border-color, #e2e8f0);">
        <td style="padding:10px 8px;font-variant-numeric:tabular-nums;color:var(--text-muted,#64748b);font-size:12px;">${idx + 1}</td>
        <td style="padding:10px 8px;font-family:monospace;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;">
          <strong>#${esc(item.id)}</strong><br>
          <span style="color:var(--text-muted,#64748b);">${esc(item.incident_date || item.report_month)}</span>
        </td>
        <td style="padding:10px 8px;font-size:12px;">
          <span style="display:inline-block;padding:2px 8px;border-radius:999px;font-weight:700;font-size:11px;${typeBadgeStyle(item.type)}">${esc(item.type)}</span>
          <div style="margin-top:4px;font-weight:600;font-size:11px;color:${outcomeColor(item.outcome)};">${esc(item.outcome)}</div>
        </td>
        <td style="padding:10px 8px;font-size:12.5px;line-height:1.45;">
          <div style="font-weight:700;color:var(--text-main,#0f172a);">${esc(item.title)}</div>
          ${item.sub_unit_note ? `<div style="font-size:11px;color:var(--text-muted,#64748b);margin-top:2px;">Catatan unit: ${esc(item.sub_unit_note)}</div>` : ''}
        </td>
        <td style="padding:10px 8px;font-size:12px;">
          <div><strong>Pelapor:</strong> ${esc(item.reporter_unit)}</div>
          <div><strong>Lokasi/Terkait:</strong> ${esc(item.location_unit)}</div>
        </td>
        <td style="padding:10px 8px;font-size:12px;text-align:center;">${esc(item.recurring || '-')}</td>
      </tr>
    `).join('') : `
      <tr>
        <td colspan="6" style="padding:20px;text-align:center;color:var(--text-muted,#64748b);font-size:13px;">
          Tidak ada insiden untuk filter yang dipilih.
        </td>
      </tr>
    `;

    const notesHtml = notes.length ? `
      <div style="margin-top:14px;padding:12px 14px;border-radius:10px;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.28);font-size:12px;line-height:1.5;">
        <div style="font-weight:700;margin-bottom:4px;color:var(--text-main,#0f172a);">Catatan Tambahan (Disebut di Kronologi Laporan Unit Lain)</div>
        ${notes.map(n => `
          <div style="margin-top:4px;color:var(--text-main,#334155);">
            <strong>#${esc(n.id)}</strong> (${esc(n.report_month)} · Pelapor: ${esc(n.reporter_unit)} · ${esc(n.type)} / ${esc(n.outcome)}):
            "${esc(n.title)}" — <span style="color:var(--text-muted,#64748b);">${esc(n.note)}</span>
          </div>
        `).join('')}
      </div>
    ` : '';

    root.innerHTML = `
      <div class="analytics-card" style="padding:20px;border-radius:16px;border:1px solid var(--border-color,#e2e8f0);background:var(--bg-card,#ffffff);">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
          <div>
            <h3 style="margin:0;font-size:1.08rem;font-weight:800;color:var(--text-main,#0f172a);text-wrap:balance;">
              Insiden Keselamatan Pasien (IKP) — ${esc(data.unit_display)} (${esc(data.year)})
            </h3>
            <p style="margin:4px 0 0;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.45;">
              ${esc(data.unit_scope_note)}
            </p>
          </div>
          <a href="${esc(data.source_url)}" target="_blank" rel="noopener noreferrer"
             style="display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;font-size:12px;font-weight:700;text-decoration:none;background:rgba(13,148,136,0.1);color:#0f766e;border:1px solid rgba(13,148,136,0.28);white-space:nowrap;">
            Sumber: SIDEKAP (${esc(data.as_of_label)}) &#8599;
          </a>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin-bottom:16px;">
          <div style="padding:12px;border-radius:12px;border:1px solid var(--border-color,#e2e8f0);background:var(--bg-subtle,rgba(15,23,42,0.02));">
            <div style="font-size:11px;font-weight:600;color:var(--text-muted,#64748b);">Total Insiden Unit</div>
            <div style="font-size:1.45rem;font-weight:800;font-variant-numeric:tabular-nums;color:var(--text-main,#0f172a);margin-top:2px;">${esc(u.total_unique ?? 0)}</div>
            <div style="font-size:11px;color:var(--text-muted,#64748b);">Pelapor: ${esc(u.as_reporter ?? 0)} · Lokasi: ${esc(u.as_location ?? 0)}</div>
          </div>
          <div style="padding:12px;border-radius:12px;border:1px solid var(--border-color,#e2e8f0);background:var(--bg-subtle,rgba(15,23,42,0.02));">
            <div style="font-size:11px;font-weight:600;color:var(--text-muted,#64748b);">KTD / Sentinel Unit</div>
            <div style="font-size:1.45rem;font-weight:800;font-variant-numeric:tabular-nums;color:${(u.by_type?.KTD || 0) + (u.by_type?.Sentinel || 0) > 0 ? '#dc2626' : '#059669'};margin-top:2px;">${esc(u.by_type?.KTD ?? 0)} / ${esc(u.by_type?.Sentinel ?? 0)}</div>
            <div style="font-size:11px;color:var(--text-muted,#64748b);">KTC: ${esc(u.by_type?.KTC ?? 0)} · KNC: ${esc(u.by_type?.KNC ?? 0)} · KPCS: ${esc(u.by_type?.KPCS ?? 0)}</div>
          </div>
          <div style="padding:12px;border-radius:12px;border:1px solid var(--border-color,#e2e8f0);background:var(--bg-subtle,rgba(15,23,42,0.02));">
            <div style="font-size:11px;font-weight:600;color:var(--text-muted,#64748b);">Benchmark RSUD Soedarso</div>
            <div style="font-size:1.45rem;font-weight:800;font-variant-numeric:tabular-nums;color:var(--text-main,#0f172a);margin-top:2px;">${Number(rs.total_entries || 0).toLocaleString('id-ID')}</div>
            <div style="font-size:11px;color:var(--text-muted,#64748b);">KPCS ${esc(rs.by_type?.KPCS ?? 0)} · KTD ${esc(rs.by_type?.KTD ?? 0)} · Sentinel ${esc(rs.by_type?.Sentinel ?? 0)}</div>
          </div>
          <div style="padding:12px;border-radius:12px;border:1px solid var(--border-color,#e2e8f0);background:var(--bg-subtle,rgba(15,23,42,0.02));">
            <div style="font-size:11px;font-weight:600;color:var(--text-muted,#64748b);">Dampak Pasien (RS 2026)</div>
            <div style="font-size:1.45rem;font-weight:800;font-variant-numeric:tabular-nums;color:#0f766e;margin-top:2px;">${esc(rs.by_outcome?.['Tidak Ada Cedera'] ?? 0)}</div>
            <div style="font-size:11px;color:var(--text-muted,#64748b);">Nihil cedera · Ringan ${esc(rs.by_outcome?.['Cedera Ringan'] ?? 0)} · Sedang/Berat ${esc((rs.by_outcome?.['Cedera Sedang'] || 0) + (rs.by_outcome?.['Cedera Berat'] || 0))}</div>
          </div>
        </div>

        <div style="margin-bottom:16px;padding:12px 14px;border-radius:12px;border:1px solid var(--border-color,#e2e8f0);">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:6px;">
            <span style="font-size:12px;font-weight:700;color:var(--text-main,#0f172a);">Tren Bulanan Insiden Unit (${esc(data.year)})</span>
            <span style="font-size:11px;color:var(--text-muted,#64748b);">Des* = data s.d. ${esc(data.as_of_label)}</span>
          </div>
          <div style="display:flex;align-items:flex-end;gap:6px;overflow-x:auto;padding-bottom:2px;">
            ${barsHtml}
          </div>
        </div>

        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
          ${chipBtn('all', `Semua (${incidents.length})`)}
          ${chipBtn('pelapor', `Unit Pelapor (${u.as_reporter ?? 0})`)}
          ${chipBtn('lokasi', `Ruangan Terkait (${u.as_location ?? 0})`)}
          ${hasExplicitToggle ? chipBtn('explicit', explicitChipLabel) : ''}
          ${chipBtn('KTD', `KTD (${u.by_type?.KTD ?? 0})`)}
          ${chipBtn('KTC', `KTC (${u.by_type?.KTC ?? 0})`)}
          ${chipBtn('KNC', `KNC (${u.by_type?.KNC ?? 0})`)}
          ${chipBtn('KPCS', `KPCS (${u.by_type?.KPCS ?? 0})`)}
        </div>

        <div style="overflow-x:auto;border:1px solid var(--border-color,#e2e8f0);border-radius:10px;">
          <table style="width:100%;border-collapse:collapse;min-width:620px;">
            <thead>
              <tr style="background:var(--bg-subtle,rgba(15,23,42,0.03));border-bottom:1px solid var(--border-color,#e2e8f0);text-align:left;font-size:11.5px;color:var(--text-muted,#475569);">
                <th style="padding:9px 8px;width:32px;">#</th>
                <th style="padding:9px 8px;width:110px;">ID / Tgl</th>
                <th style="padding:9px 8px;width:130px;">Jenis &amp; Dampak</th>
                <th style="padding:9px 8px;">Ringkasan Insiden</th>
                <th style="padding:9px 8px;width:200px;">Unit Pelapor &amp; Lokasi</th>
                <th style="padding:9px 8px;width:72px;text-align:center;">Berulang</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>

        ${notesHtml}
      </div>
    `;

    root.querySelectorAll('[data-ikp-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeFilter = btn.getAttribute('data-ikp-filter') || 'all';
        renderPanel(root, data);
      });
    });
  }

  function renderSummaryStrip(stripEl, data) {
    if (!stripEl) return;
    const u = data.unit_summary || {};
    const bt = u.by_type || {};
    const incidents = Array.isArray(data.incidents) ? data.incidents : [];
    const latest = incidents.length ? incidents[incidents.length - 1] : null;
    const ktdSent = (bt.KTD || 0) + (bt.Sentinel || 0);

    stripEl.innerHTML = `
      <div class="analytics-card" style="padding:12px 16px;border-radius:14px;border:1px solid var(--border-color,#e2e8f0);background:var(--bg-card,#ffffff);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12.5px;line-height:1.4;">
          <span style="display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-weight:800;font-size:11.5px;background:${ktdSent > 0 ? '#ffedd5' : 'rgba(13,148,136,0.12)'};color:${ktdSent > 0 ? '#9a3412' : '#0f766e'};border:1px solid ${ktdSent > 0 ? '#fdba74' : 'rgba(13,148,136,0.28)'};">
            IKP SIDEKAP ${esc(data.year)}
          </span>
          <span style="font-weight:700;color:var(--text-main,#0f172a);">
            Insiden Keselamatan Pasien (${esc(data.unit_display)}): ${esc(u.total_unique ?? 0)} insiden
          </span>
          <span style="color:var(--text-muted,#475569);font-variant-numeric:tabular-nums;">
            (KTD ${esc(bt.KTD ?? 0)} · KTC ${esc(bt.KTC ?? 0)} · KNC ${esc(bt.KNC ?? 0)} · KPCS ${esc(bt.KPCS ?? 0)} · Sentinel ${esc(bt.Sentinel ?? 0)})
          </span>
          ${latest ? `<span style="color:var(--text-muted,#64748b);">· Terbaru #${esc(latest.id)}: ${esc(latest.title)}</span>` : ''}
        </div>
        <button type="button" data-ikp-jump="1" style="padding:6px 12px;border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;border:1px solid rgba(13,148,136,0.35);background:rgba(13,148,136,0.1);color:#0f766e;white-space:nowrap;">
          Lihat Rincian IKP &rarr;
        </button>
      </div>
    `;

    const jumpBtn = stripEl.querySelector('[data-ikp-jump]');
    if (jumpBtn) {
      jumpBtn.addEventListener('click', () => {
        const tabBtn = document.getElementById('btnTabPpiMutu');
        if (tabBtn) tabBtn.click();
        setTimeout(() => {
          const target = document.getElementById('sidekapIkpRoot');
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 120);
      });
    }
  }

  async function initSidekapIkp(force = false) {
    const root = document.getElementById('sidekapIkpRoot');
    const strip = document.getElementById('sidekapIkpSummaryStrip');
    if (!root && !strip) return;
    if (cachedData && !force) {
      if (strip) renderSummaryStrip(strip, cachedData);
      if (root) renderPanel(root, cachedData);
      return;
    }
    try {
      const resp = await fetch('sidekap_ikp_data.json?t=' + Date.now(), { cache: 'no-store' });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      cachedData = await resp.json();
      if (strip) renderSummaryStrip(strip, cachedData);
      if (root) renderPanel(root, cachedData);
    } catch (err) {
      if (root) {
        root.innerHTML = `<div class="analytics-card" style="padding:16px;color:var(--text-muted,#64748b);font-size:13px;">Data Insiden Keselamatan Pasien (SIDEKAP) belum dapat dimuat (${esc(err && err.message ? err.message : err)}).</div>`;
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSidekapIkp);
  } else {
    initSidekapIkp();
  }
  window.initSidekapIkp = initSidekapIkp;
})(window, document);
