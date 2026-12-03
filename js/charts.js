/**
 * ============================================================================
 * E-BKAD — ZERO-FLICKER CHART.JS RENDERER (Scale Turbo In-Place Updates)
 * Palet Soft Glassmorphism (Indigo, Sky, Violet, Rose, Emerald, Amber)
 * ============================================================================
 */
const EBKAD_CHARTS = (function () {
  const instances = {};

  const PALETTE = [
    '#4f46e5', '#38bdf8', '#8b5cf6', '#ec4899', '#10b981',
    '#f59e0b', '#06b6d4', '#6366f1', '#f43f5e', '#14b8a6'
  ];

  function fmtRpShort(v) {
    const abs = Math.abs(v || 0);
    const sign = v < 0 ? '-' : '';
    if (abs >= 1e12) return sign + 'Rp ' + (abs / 1e12).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' T';
    if (abs >= 1e9)  return sign + 'Rp ' + (abs / 1e9).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' M';
    if (abs >= 1e6)  return sign + 'Rp ' + (abs / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' Jt';
    return sign + 'Rp ' + abs.toLocaleString('id-ID', { maximumFractionDigits: 0 });
  }

  function fmtRpFull(v) {
    return 'Rp ' + (Number(v) || 0).toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function thresholdColor(pct) {
    if (pct === null || pct === undefined || isNaN(pct)) return '#3b82f6';
    if (pct >= 80) return '#10b981';
    if (pct >= 50) return '#f59e0b';
    return '#ef4444';
  }

  function escapeHtml(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function upsertChart(id, config) {
    const canvas = document.getElementById(id);
    if (!canvas || typeof Chart === 'undefined') return null;

    if (instances[id]) {
      const ch = instances[id];
      if (ch.config.type === config.type) {
        ch.data = config.data;
        ch.options = config.options;
        ch.update('none');
        return ch;
      }
      ch.destroy();
    }
    instances[id] = new Chart(canvas.getContext('2d'), config);
    return instances[id];
  }

  /**
   * Donut Chart dengan teks Total di tengah + custom legend di samping
   */
  function renderDonut(canvasId, legendId, centerValId, centerSubId, items, centerLabel) {
    const clean = (items || []).filter(function (x) { return (x.value || 0) > 0; });
    const top = clean.slice(0, 6);
    if (clean.length > 6) {
      const rest = clean.slice(6).reduce(function (s, x) { return s + x.value; }, 0);
      top.push({ name: 'Lainnya (' + (clean.length - 6) + ' item)', value: rest });
    }
    const total = top.reduce(function (s, x) { return s + x.value; }, 0);

    const cVal = document.getElementById(centerValId);
    const cSub = document.getElementById(centerSubId);
    if (cVal) cVal.textContent = fmtRpShort(total);
    if (cSub) cSub.textContent = centerLabel || 'Total';

    const colors = top.map(function (_, i) { return PALETTE[i % PALETTE.length]; });

    upsertChart(canvasId, {
      type: 'doughnut',
      data: {
        labels: top.map(function (x) { return x.name; }),
        datasets: [{
          data: top.map(function (x) { return x.value; }),
          backgroundColor: colors,
          borderColor: 'rgba(255,255,255,0.9)',
          borderWidth: 2,
          hoverOffset: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '66%',
        animation: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#0f172a',
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: function (ctx) {
                const v = ctx.raw || 0;
                const p = total > 0 ? ((v / total) * 100).toFixed(2) : '0.00';
                return ' ' + fmtRpFull(v) + ' (' + p + '%)';
              }
            }
          }
        }
      }
    });

    const leg = document.getElementById(legendId);
    if (leg) {
      leg.innerHTML = top.map(function (x, i) {
        const p = total > 0 ? ((x.value / total) * 100).toFixed(1) : '0.0';
        return '<div class="legend-item">' +
          '<div class="legend-left">' +
            '<span class="legend-dot" style="background:' + colors[i] + '"></span>' +
            '<span class="legend-name" title="' + escapeHtml(x.name) + '">' + escapeHtml(x.name) + '</span>' +
          '</div>' +
          '<span class="legend-val tabular">' + p + '% · ' + fmtRpShort(x.value) + '</span>' +
        '</div>';
      }).join('') || '<div class="legend-name">Belum ada data</div>';
    }
  }

  /**
   * Kurva S Tren Realisasi Pendapatan vs Belanja (Januari - Hari Ini)
   */
  function renderTrendCurve(canvasId, trendPoints, fallbackBaseline, fallbackCutoff) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || typeof Chart === 'undefined') return;
    const ctx = canvas.getContext('2d');

    let pts = (trendPoints || []).slice();
    if (pts.length === 1 && fallbackBaseline) {
      // Tambahkan titik awal 01 Jan agar kurva garis tetap terbaca elegan pada snapshot tunggal
      const yr = String(pts[0].tahun || '2026');
      pts.unshift({
        tanggal_cutoff: yr + '-01-01',
        pendapatan_realisasi: 0,
        belanja_realisasi: 0
      });
    } else if (!pts.length && fallbackBaseline) {
      const cut = fallbackCutoff || 'Hari Ini';
      pts = [
        { tanggal_cutoff: 'Awal Tahun', pendapatan_realisasi: 0, belanja_realisasi: 0 },
        { tanggal_cutoff: cut, pendapatan_realisasi: fallbackBaseline.pendapatanReal, belanja_realisasi: fallbackBaseline.belanjaReal }
      ];
    }

    const gradIndigo = ctx.createLinearGradient(0, 0, 0, 260);
    gradIndigo.addColorStop(0, 'rgba(79, 70, 229, 0.28)');
    gradIndigo.addColorStop(1, 'rgba(79, 70, 229, 0.01)');

    const gradSky = ctx.createLinearGradient(0, 0, 0, 260);
    gradSky.addColorStop(0, 'rgba(56, 189, 248, 0.24)');
    gradSky.addColorStop(1, 'rgba(56, 189, 248, 0.01)');

    upsertChart(canvasId, {
      type: 'line',
      data: {
        labels: pts.map(function (p) { return p.tanggal_cutoff; }),
        datasets: [
          {
            label: 'Realisasi Pendapatan',
            data: pts.map(function (p) { return p.pendapatan_realisasi / 1e9; }),
            borderColor: '#4f46e5',
            backgroundColor: gradIndigo,
            fill: true,
            tension: 0.36,
            borderWidth: 2.5,
            pointRadius: 4,
            pointBackgroundColor: '#ffffff',
            pointBorderColor: '#4f46e5',
            pointBorderWidth: 2.5
          },
          {
            label: 'Realisasi Belanja',
            data: pts.map(function (p) { return p.belanja_realisasi / 1e9; }),
            borderColor: '#0ea5e9',
            backgroundColor: gradSky,
            fill: true,
            tension: 0.36,
            borderWidth: 2.5,
            pointRadius: 4,
            pointBackgroundColor: '#ffffff',
            pointBorderColor: '#0ea5e9',
            pointBorderWidth: 2.5
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            align: 'end',
            labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Plus Jakarta Sans', size: 11.5, weight: '600' } }
          },
          tooltip: {
            backgroundColor: '#0f172a',
            padding: 12,
            cornerRadius: 12,
            callbacks: {
              label: function (c) {
                return ' ' + c.dataset.label + ': Rp ' + Number(c.raw).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' M';
              }
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            grid: { color: 'rgba(203, 213, 225, 0.35)' },
            ticks: {
              font: { size: 11 },
              callback: function (v) { return 'Rp ' + v + ' M'; }
            }
          },
          x: {
            grid: { display: false },
            ticks: { font: { size: 11 } }
          }
        }
      }
    });
  }

  /**
   * Grouped Bar Chart: Anggaran vs Realisasi Kelompok Akun LRA (4.1–6.1)
   */
  function renderGroupedBar(canvasId, groups) {
    const list = groups || [];
    upsertChart(canvasId, {
      type: 'bar',
      data: {
        labels: list.map(function (g) { return g.kode + ' ' + g.nama.replace(/Pendapatan |Belanja |Daerah|\(.*?\)/gi, '').trim().slice(0, 14); }),
        datasets: [
          {
            label: 'Anggaran (Miliar)',
            data: list.map(function (g) { return (g.angg || 0) / 1e9; }),
            backgroundColor: 'rgba(148, 163, 184, 0.45)',
            borderColor: '#94a3b8',
            borderWidth: 1,
            borderRadius: 6
          },
          {
            label: 'Realisasi (Miliar)',
            data: list.map(function (g) { return (g.real || 0) / 1e9; }),
            backgroundColor: list.map(function (g) { return thresholdColor(g.pct); }),
            borderRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: {
          legend: { position: 'top', align: 'end', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11.5 } } },
          tooltip: {
            backgroundColor: '#0f172a',
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: function (c) { return ' ' + c.dataset.label + ': Rp ' + Number(c.raw).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' M'; }
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            grid: { color: 'rgba(203, 213, 225, 0.35)' },
            ticks: { callback: function (v) { return v + ' M'; }, font: { size: 11 } }
          },
          x: { grid: { display: false }, ticks: { font: { size: 10.5 } } }
        }
      }
    });
  }

  /**
   * Horizontal Bar Ranking % Serapan SKPD
   */
  function renderHorizontalRanking(canvasId, items) {
    const top = (items || []).slice(0, 14);
    upsertChart(canvasId, {
      type: 'bar',
      data: {
        labels: top.map(function (x) {
          return x.name.length > 26 ? x.name.slice(0, 26) + '…' : x.name;
        }),
        datasets: [{
          label: '% Serapan Belanja',
          data: top.map(function (x) { return Number((x.pct || 0).toFixed(2)); }),
          backgroundColor: top.map(function (x) { return thresholdColor(x.pct); }),
          borderRadius: 6,
          barThickness: 14
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#0f172a',
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              title: function (itemsCtx) { return top[itemsCtx[0].dataIndex].name; },
              label: function (c) {
                const it = top[c.dataIndex];
                return ' Serapan: ' + c.raw + '% (' + fmtRpShort(it.real) + ' / ' + fmtRpShort(it.angg) + ')';
              }
            }
          }
        },
        scales: {
          x: {
            beginAtZero: true,
            max: 110,
            grid: { color: 'rgba(203, 213, 225, 0.35)' },
            ticks: { callback: function (v) { return v + '%'; }, font: { size: 11 } }
          },
          y: { grid: { display: false }, ticks: { font: { size: 10.5 } } }
        }
      }
    });
  }

  /**
   * Pendapatan Target vs Realisasi per Kategori (Pajak, Retribusi, Transfer)
   */
  function renderRevCategoryBar(canvasId, categories) {
    const list = categories || [];
    upsertChart(canvasId, {
      type: 'bar',
      data: {
        labels: list.map(function (c) { return c.label; }),
        datasets: [
          {
            label: 'Target (Miliar)',
            data: list.map(function (c) { return c.target / 1e9; }),
            backgroundColor: 'rgba(199, 210, 254, 0.85)',
            borderColor: '#6366f1',
            borderWidth: 1,
            borderRadius: 6
          },
          {
            label: 'Realisasi LRA (Miliar)',
            data: list.map(function (c) { return c.realisasi / 1e9; }),
            backgroundColor: '#4f46e5',
            borderRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: {
          legend: { position: 'top', align: 'end', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11.5 } } },
          tooltip: {
            backgroundColor: '#0f172a',
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: function (c) { return ' ' + c.dataset.label + ': Rp ' + Number(c.raw).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' M'; }
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            grid: { color: 'rgba(203, 213, 225, 0.35)' },
            ticks: { callback: function (v) { return v + ' M'; }, font: { size: 11 } }
          },
          x: { grid: { display: false }, ticks: { font: { size: 10.5 } } }
        }
      }
    });
  }

  return {
    renderDonut: renderDonut,
    renderTrendCurve: renderTrendCurve,
    renderGroupedBar: renderGroupedBar,
    renderHorizontalRanking: renderHorizontalRanking,
    renderRevCategoryBar: renderRevCategoryBar,
    fmtRpShort: fmtRpShort,
    fmtRpFull: fmtRpFull,
    thresholdColor: thresholdColor
  };
})();
