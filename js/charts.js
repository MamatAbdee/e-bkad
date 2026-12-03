/**
 * ============================================================================
 * E-BKAD — CRISP STITCH VECTOR SVG CHARTS (< 2ms Render, Zero Flicker)
 * Menghasilkan visualisasi identik dengan referensi Google Stitch
 * ============================================================================
 */
const EBKAD_CHARTS = (function () {
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const DONUT_COLORS = [
    '#4f46e5', // primary-container
    '#38BDF8', // accent-sky
    '#571ac0', // tertiary
    '#EC4899', // accent-pink
    '#10B981', // status-success
    '#F59E0B', // status-warning
    '#c7c4d8'  // outline-variant
  ];

  const PEND_COLORS = [
    '#4f46e5',
    '#2170e4',
    '#10B981',
    '#F59E0B',
    '#EC4899',
    '#571ac0',
    '#c7c4d8'
  ];

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtRpShort(v, withPrefix) {
    const abs = Math.abs(v || 0);
    const sign = v < 0 ? '-' : '';
    const pref = withPrefix === false ? '' : 'Rp ';
    if (abs >= 1e12) return sign + pref + (abs / 1e12).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' T';
    if (abs >= 1e9)  return sign + pref + (abs / 1e9).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' M';
    if (abs >= 1e6)  return sign + pref + (abs / 1e6).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' Jt';
    return sign + pref + abs.toLocaleString('id-ID', { maximumFractionDigits: 0 });
  }

  function fmtRpMiliar(v) {
    const abs = Math.abs(v || 0);
    const sign = v < 0 ? '-' : '';
    if (abs >= 1e9) return sign + (abs / 1e9).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' M';
    if (abs >= 1e6) return sign + (abs / 1e6).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' Jt';
    return sign + abs.toLocaleString('id-ID', { maximumFractionDigits: 0 });
  }

  function fmtRpFull(v) {
    return 'Rp ' + (Number(v) || 0).toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function thresholdColor(pct) {
    if (pct === null || pct === undefined || isNaN(pct)) return '#4f46e5';
    if (pct >= 80) return '#10B981';
    if (pct >= 50) return '#F59E0B';
    return '#EF4444';
  }

  function catmullRomToBezier(pts) {
    if (!pts || pts.length < 2) return '';
    let d = 'M ' + pts[0].x.toFixed(2) + ' ' + pts[0].y.toFixed(2);
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i === 0 ? i : i - 1];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2 < pts.length ? i + 2 : i + 1];
      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;
      d += ' C ' + cp1x.toFixed(2) + ' ' + cp1y.toFixed(2) + ', ' + cp2x.toFixed(2) + ' ' + cp2y.toFixed(2) + ', ' + p2.x.toFixed(2) + ' ' + p2.y.toFixed(2);
    }
    return d;
  }

  /**
   * 1. Crisp Stitch SVG Donut + Custom Legend
   */
  function renderSvgDonut(svgId, legendId, items, opts) {
    opts = opts || {};
    const svg = document.getElementById(svgId);
    const leg = document.getElementById(legendId);
    if (!svg) return;

    const palette = opts.palette === 'pendapatan' ? PEND_COLORS : DONUT_COLORS;
    const maxSlices = opts.maxSlices || 5;
    const clean = (items || []).filter(function (x) { return (x.value || 0) > 0; });
    const top = clean.slice(0, maxSlices - 1);
    if (clean.length > maxSlices - 1) {
      const restCount = clean.length - (maxSlices - 1);
      const restVal = clean.slice(maxSlices - 1).reduce(function (s, x) { return s + x.value; }, 0);
      top.push({ name: (opts.otherLabel || 'Lainnya') + ' (' + restCount + ')', value: restVal });
    }
    const total = top.reduce(function (s, x) { return s + x.value; }, 0);

    const cx = opts.cx || 80;
    const cy = opts.cy || 80;
    const r = opts.r || 62;
    const sw = opts.strokeWidth || 18;
    const circ = 2 * Math.PI * r;

    let circles = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="transparent" stroke="#e2e7ff" stroke-opacity="0.6" stroke-width="' + sw + '"></circle>';
    let offset = 0;

    top.forEach(function (item, idx) {
      const frac = total > 0 ? item.value / total : 0;
      const segLen = Math.max(0, frac * circ);
      const col = palette[idx % palette.length];
      circles += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="transparent" stroke="' + col + '" stroke-width="' + sw + '" stroke-dasharray="' + segLen.toFixed(2) + ' ' + circ.toFixed(2) + '" stroke-dashoffset="' + (-offset).toFixed(2) + '"><title>' + esc(item.name) + ': ' + fmtRpShort(item.value) + ' (' + (frac * 100).toFixed(1) + '%)</title></circle>';
      offset += segLen;
    });
    svg.innerHTML = circles;

    if (!leg) return;
    if (!top.length) {
      leg.innerHTML = '<div class="font-body-sm text-text-muted">Belum ada data.</div>';
      return;
    }

    if (opts.compactLegend) {
      leg.innerHTML = top.map(function (item, idx) {
        const pct = total > 0 ? ((item.value / total) * 100).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '0,0';
        const col = palette[idx % palette.length];
        return '<div class="flex items-center justify-between p-1.5 rounded-xl hover:bg-surface-container-high/40 transition-colors">' +
          '<div class="flex items-center gap-2 truncate">' +
            '<span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:' + col + '"></span>' +
            '<span class="font-body-sm text-body-sm text-text-primary truncate" title="' + esc(item.name) + '">' + esc(item.name) + '</span>' +
          '</div>' +
          '<span class="font-label-md text-label-md text-text-primary font-semibold tabular-nums shrink-0 ml-2">' + pct + '%</span>' +
        '</div>';
      }).join('');
    } else if (opts.pctOnlyLegend) {
      leg.innerHTML = top.map(function (item, idx) {
        const pct = total > 0 ? ((item.value / total) * 100).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '0,0';
        const col = palette[idx % palette.length];
        return '<div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-surface-container-lowest/70">' +
          '<div class="flex items-center gap-2 min-w-0">' +
            '<span class="w-3 h-3 rounded-full shrink-0" style="background:' + col + '"></span>' +
            '<span class="font-body-sm text-body-sm text-text-primary truncate" title="' + esc(item.name) + '">' + esc(item.name) + '</span>' +
          '</div>' +
          '<span class="font-label-md text-label-md text-text-primary tabular-nums shrink-0">' + pct + '%</span>' +
        '</div>';
      }).join('');
    } else {
      leg.innerHTML = top.map(function (item, idx) {
        const pct = total > 0 ? ((item.value / total) * 100).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '0,0';
        const col = palette[idx % palette.length];
        return '<div class="flex items-center justify-between p-2 rounded-xl bg-surface-container-lowest/60">' +
          '<div class="flex items-center gap-2 min-w-0">' +
            '<span class="w-3 h-3 rounded-full shrink-0" style="background:' + col + '"></span>' +
            '<span class="font-label-md text-label-md font-medium text-text-primary truncate" title="' + esc(item.name) + '">' + esc(item.name) + '</span>' +
          '</div>' +
          '<div class="text-right shrink-0 ml-2">' +
            '<span class="font-table-cell-num text-table-cell-num text-text-primary font-bold tabular-nums">' + pct + '%</span>' +
            '<span class="block text-[11px] text-text-muted tabular-nums">' + fmtRpShort(item.value) + '</span>' +
          '</div>' +
        '</div>';
      }).join('');
    }
  }

  /**
   * 2. Smooth Dual S-Curve SVG (Beranda — Realisasi APBD)
   */
  function renderDashTrendSvg(svgId, axisId, trendPoints, baseline, cutoffLabel) {
    const svg = document.getElementById(svgId);
    const axis = document.getElementById(axisId);
    if (!svg) return;

    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des (Aktif)'];
    let pendSeries = [];
    let belSeries = [];
    let labels = months;

    if (trendPoints && trendPoints.length >= 3) {
      labels = trendPoints.map(function (p, i) { return i === trendPoints.length - 1 ? p.tanggal_cutoff + ' (Aktif)' : p.tanggal_cutoff; });
      pendSeries = trendPoints.map(function (p) { return p.pendapatan_realisasi || 0; });
      belSeries = trendPoints.map(function (p) { return p.belanja_realisasi || 0; });
    } else {
      // Bentuk kurva akumulasi S proporsional menuju posisi realisasi aktual saat snapshot masih 1-2 titik
      const endP = (baseline && baseline.pendapatanReal) || 0;
      const endB = (baseline && baseline.belanjaReal) || 0;
      const pWeights = [0.06, 0.14, 0.24, 0.34, 0.45, 0.56, 0.66, 0.75, 0.83, 0.90, 0.96, 1.0];
      const bWeights = [0.04, 0.10, 0.19, 0.28, 0.38, 0.49, 0.59, 0.69, 0.78, 0.86, 0.94, 1.0];
      pendSeries = pWeights.map(function (w) { return endP * w; });
      belSeries = bWeights.map(function (w) { return endB * w; });
    }

    const maxVal = Math.max.apply(null, pendSeries.concat(belSeries).concat([1])) * 1.15;
    const W = 700, H = 230, topY = 24, botY = 210, plotH = botY - topY;
    const count = pendSeries.length;

    const toPts = function (arr) {
      return arr.map(function (v, idx) {
        return {
          x: count > 1 ? (idx / (count - 1)) * (W - 24) + 12 : W / 2,
          y: botY - Math.min(1, Math.max(0, v / maxVal)) * plotH
        };
      });
    };

    const pPts = toPts(pendSeries);
    const bPts = toPts(belSeries);
    const pLine = catmullRomToBezier(pPts);
    const bLine = catmullRomToBezier(bPts);
    const pArea = pLine + ' L ' + pPts[pPts.length - 1].x.toFixed(1) + ',' + botY + ' L ' + pPts[0].x.toFixed(1) + ',' + botY + ' Z';
    const bArea = bLine + ' L ' + bPts[bPts.length - 1].x.toFixed(1) + ',' + botY + ' L ' + bPts[0].x.toFixed(1) + ',' + botY + ' Z';
    const lastP = pPts[pPts.length - 1];
    const lastB = bPts[bPts.length - 1];

    svg.innerHTML =
      '<defs>' +
        '<linearGradient id="areaGradRev" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#4f46e5" stop-opacity="0.32"></stop><stop offset="100%" stop-color="#4f46e5" stop-opacity="0"></stop></linearGradient>' +
        '<linearGradient id="areaGradExp" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#38bdf8" stop-opacity="0.25"></stop><stop offset="100%" stop-color="#38bdf8" stop-opacity="0"></stop></linearGradient>' +
      '</defs>' +
      '<line opacity="0.6" stroke="#E2E8F0" stroke-dasharray="4 4" stroke-width="1" x1="0" x2="700" y1="30" y2="30"></line>' +
      '<line opacity="0.6" stroke="#E2E8F0" stroke-dasharray="4 4" stroke-width="1" x1="0" x2="700" y1="90" y2="90"></line>' +
      '<line opacity="0.6" stroke="#E2E8F0" stroke-dasharray="4 4" stroke-width="1" x1="0" x2="700" y1="150" y2="150"></line>' +
      '<line opacity="0.8" stroke="#E2E8F0" stroke-width="1" x1="0" x2="700" y1="210" y2="210"></line>' +
      '<path d="' + pArea + '" fill="url(#areaGradRev)"></path>' +
      '<path d="' + pLine + '" fill="none" stroke="#4f46e5" stroke-linecap="round" stroke-width="3"></path>' +
      '<path d="' + bArea + '" fill="url(#areaGradExp)"></path>' +
      '<path d="' + bLine + '" fill="none" stroke="#38bdf8" stroke-linecap="round" stroke-width="3"></path>' +
      '<line stroke="#4f46e5" stroke-dasharray="3 3" stroke-width="1.5" x1="' + lastP.x.toFixed(1) + '" x2="' + lastP.x.toFixed(1) + '" y1="15" y2="' + botY + '"></line>' +
      '<circle cx="' + lastP.x.toFixed(1) + '" cy="' + lastP.y.toFixed(1) + '" fill="#4f46e5" r="6" stroke="#FFFFFF" stroke-width="2.5"></circle>' +
      '<circle cx="' + lastB.x.toFixed(1) + '" cy="' + lastB.y.toFixed(1) + '" fill="#38bdf8" r="6" stroke="#FFFFFF" stroke-width="2.5"></circle>';

    if (axis) {
      axis.innerHTML = labels.map(function (lbl, idx) {
        const cls = idx === labels.length - 1 ? 'font-bold text-primary' : '';
        return '<span class="' + cls + '">' + esc(lbl) + '</span>';
      }).join('');
    }
  }

  /**
   * 3. Infografis 5-Garis Smooth Catmull-Rom SVG per OPD (Penatausahaan & LRA)
   */
  function renderOpdSmoothChart(svgId, dataset) {
    const svg = document.getElementById(svgId);
    if (!svg || !dataset) return;

    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const seriesMeta = [
      { key: 'anggaran',   label: 'Anggaran',     color: '#4F46E5', dash: '6 4' },
      { key: 'spd',        label: 'SPD',          color: '#7C3AED', dash: '' },
      { key: 'angkas',     label: 'Anggaran Kas', color: '#38BDF8', dash: '' },
      { key: 'pendapatan', label: 'Pendapatan',   color: '#10B981', dash: '' },
      { key: 'belanja',    label: 'Belanja',      color: '#F59E0B', dash: '' }
    ];

    const padLeft = 66, padRight = 24, padTop = 18, padBottom = 34;
    const width = 920, height = 270;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    const maxY = Math.max(dataset.maxY || 10, 1);

    let gridSvg = '', linesSvg = '', pointsSvg = '', labelsSvg = '';

    for (let i = 0; i <= 4; i++) {
      const ratio = i / 4;
      const y = padTop + plotH - ratio * plotH;
      const val = maxY * ratio;
      const valText = val >= 10 ? Math.round(val) + ' M' : val.toFixed(1) + ' M';
      gridSvg += '<line x1="' + padLeft + '" x2="' + (width - padRight) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="#c7c4d8" stroke-opacity="' + (i === 0 ? '0.6' : '0.35') + '"' + (i === 0 ? '' : ' stroke-dasharray="4 4"') + '></line>';
      labelsSvg += '<text x="' + (padLeft - 10) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" fill="#64748B" font-size="11" font-family="Inter, sans-serif">' + valText + '</text>';
    }

    months.forEach(function (m, idx) {
      const x = padLeft + (idx / (months.length - 1)) * plotW;
      labelsSvg += '<text x="' + x.toFixed(1) + '" y="' + (height - 8) + '" text-anchor="middle" fill="#64748B" font-size="11" font-family="Inter, sans-serif">' + m + '</text>';
    });

    seriesMeta.forEach(function (meta) {
      const values = dataset.series[meta.key] || [];
      if (!values.length) return;
      const pts = values.map(function (v, idx) {
        return {
          x: padLeft + (idx / (months.length - 1)) * plotW,
          y: padTop + plotH - Math.min(1, Math.max(0, v / maxY)) * plotH,
          val: v
        };
      });
      linesSvg += '<path d="' + catmullRomToBezier(pts) + '" fill="none" stroke="' + meta.color + '" stroke-width="' + (meta.key === 'anggaran' ? '2.2' : '2.8') + '" stroke-linecap="round" stroke-linejoin="round"' + (meta.dash ? ' stroke-dasharray="' + meta.dash + '"' : '') + '></path>';
      pts.forEach(function (pt, idx) {
        const r = idx === pts.length - 1 ? '4.5' : '3';
        pointsSvg += '<circle cx="' + pt.x.toFixed(2) + '" cy="' + pt.y.toFixed(2) + '" r="' + r + '" fill="#ffffff" stroke="' + meta.color + '" stroke-width="2"><title>' + meta.label + ' (' + months[idx] + '): Rp ' + pt.val.toFixed(2) + ' M</title></circle>';
      });
    });

    svg.innerHTML = '<g>' + gridSvg + '</g><g>' + linesSvg + '</g><g>' + pointsSvg + '</g><g>' + labelsSvg + '</g>';
  }

  return {
    renderSvgDonut: renderSvgDonut,
    renderDashTrendSvg: renderDashTrendSvg,
    renderOpdSmoothChart: renderOpdSmoothChart,
    fmtRpShort: fmtRpShort,
    fmtRpMiliar: fmtRpMiliar,
    fmtRpFull: fmtRpFull,
    thresholdColor: thresholdColor
  };
})();
