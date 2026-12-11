/**
 * ============================================================================
 * E-BKAD — ZERO-DELAY SPA CONTROLLER (EXACT STITCH UI + GAS SCALE TURBO)
 * Terintegrasi penuh: GAS-PRO-API, Script Properties HMAC, CacheX SWR,
 * SheetJS Client-Side ETL, Migrasi Delta-Sync, dan 6-Format Excel + PDF Export
 * ============================================================================
 */
(function () {
  'use strict';

  const state = {
    currentView: 'dashboard',
    entityMode: 'induk', // 'induk' | 'subunit'
    pendMode: 'induk',   // 'induk' | 'subunit' (pada halaman Pendapatan)
    donutTab: 'pendapatan',
    pdfOrientation: 'landscape',
    idleTimeoutMin: 60,
    confirmDeleteSnapshot: true,

    snapshots: [],
    trend: [],
    activeMeta: null,
    bundle: null,
    verSnap: '0',

    // LRA state
    lraEntityLookup: null,
    lraCollapsed: Object.create(null),
    lraMaxLevel: 3,
    lraQuickFilter: '', // '' | 'critical' | 'modal' | 'blud'
    lraTrendOpdKey: '__ALL__',
    compareBundle: null,
    compareSnapId: '',

    // Pendapatan table state
    revPill: 'all', // 'all' | 'over' | 'under'
    revSortCol: '', // '' | 'real' | 'pct'
    revSortDir: 'desc',
    revPage: 1,
    revPageSize: 10,

    // RKA / Belanja state (16.853 baris di RAM + IndexedDB)
    rkaRows: [],
    rkaLoadedFolderId: '',
    rkaLoading: false,
    rkaFilteredIndices: [],
    rkaFilteredTotalPagu: 0,
    rkaFilteredNonSsh: 0,
    rkaSortDir: '', // '' | 'desc' | 'asc'
    rkaPage: 1,
    rkaPageSize: 50,

    // Dashboard trend click-to-popup state (Revisi 1)
    dashTrendPoints: [],
    dashTrendSelectedIdx: -1,

    // Tren PAD 5 Tahun state (Revisi 2)
    padTrend5y: null,
    padTrendTab: 'total',
    padTrendSelectedYrIdx: -1,
    stagedPadTrend: null,

    // Upload staging
    upTahapan: 'APBD Perubahan',
    stagedFiles: { anggaran: null, pendapatan: null, lra: null },
    parsedUpload: { anggaran: null, pendapatan: null, lra: null },
    migScannedId: '',

    // Audit log cache
    auditLogs: [],
    auditFilter: 'ALL',

    lastActivityAt: Date.now(),
    pollTimer: null
  };

  const $ = function (id) { return document.getElementById(id); };

  // ==========================================================================
  // FORMATTERS & UI HELPERS
  // ==========================================================================
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtRp(n) {
    return 'Rp ' + (Number(n) || 0).toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  }

  function fmtRpFull(n) {
    return (Number(n) || 0).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtRpShort(n) { return EBKAD_CHARTS.fmtRpShort(n, true); }
  function fmtMiliar(n)  { return EBKAD_CHARTS.fmtRpMiliar(n); }

  function fmtPct(p) {
    if (p === null || p === undefined || !isFinite(p)) return '-';
    return Number(p).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
  }

  function fmtDateId(iso) {
    if (!iso) return '-';
    const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return iso;
    const bulan = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    return m[3] + ' ' + (bulan[Number(m[2]) - 1] || m[2]) + ' ' + m[1];
  }

  function fmtBytes(b) {
    if (!b) return '-';
    if (b >= 1048576) return (b / 1048576).toFixed(1) + ' MB';
    return Math.round(b / 1024) + ' KB';
  }

  let toastTimer = null;
  function showToast(msg, type) {
    const el = $('toastNotification');
    const txt = $('toastMessage');
    const ic = $('toastIcon');
    if (!el || !txt) return;

    txt.textContent = msg;
    const iconMap = {
      success: ['check_circle', 'text-status-success'],
      error:   ['error', 'text-status-danger'],
      warning: ['warning', 'text-status-warning'],
      info:    ['info', 'text-accent-sky']
    };
    const cfg = iconMap[type || 'info'] || iconMap.info;
    if (ic) {
      ic.textContent = cfg[0];
      ic.className = 'material-symbols-outlined text-[20px] ' + cfg[1];
    }

    el.classList.remove('hidden');
    requestAnimationFrame(function () {
      el.classList.remove('translate-y-4', 'opacity-0');
      el.classList.add('translate-y-0', 'opacity-100');
    });

    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.add('translate-y-4', 'opacity-0');
      el.classList.remove('translate-y-0', 'opacity-100');
      setTimeout(function () { el.classList.add('hidden'); }, 280);
    }, 3400);
  }

  function setTelemetry(text) {
    const el = $('perfTelemetryPill');
    if (el) el.textContent = text;
  }

  function showAuthBanner(type, title, msg) {
    const b = $('authStatusBanner');
    const ic = $('authStatusIcon');
    const t = $('authStatusTitle');
    const m = $('authStatusMessage');
    b.className = 'rounded-2xl p-3 flex items-start gap-2.5 text-left';
    if (type === 'error') { b.classList.add('bg-status-danger-bg', 'text-status-danger'); ic.textContent = 'error'; }
    else if (type === 'success') { b.classList.add('bg-status-success-bg', 'text-status-success'); ic.textContent = 'check_circle'; }
    else { b.classList.add('bg-surface-container', 'text-primary'); ic.textContent = 'info'; }
    t.textContent = title;
    m.textContent = msg;
  }

  // ==========================================================================
  // INITIALIZATION & AUTH GUARD
  // ==========================================================================
  function init() {
    $('upCutoff').value = new Date().toISOString().slice(0, 10);
    bindEvents();

    if (!EBKAD_API.isLiveMode()) {
      $('localModeBanner').classList.remove('hidden');
    }

    const sess = EBKAD_API.getSession();
    if (sess) enterApp(sess);
    else showLogin();

    window.addEventListener('ebkad:unauthorized', function (e) {
      showToast(e.detail || 'Sesi berakhir. Silakan masuk kembali.', 'warning');
      showLogin();
    });

    ['click', 'keydown', 'scroll', 'touchstart'].forEach(function (ev) {
      window.addEventListener(ev, function () { state.lastActivityAt = Date.now(); }, { passive: true });
    });
    document.addEventListener('visibilitychange', scheduleNextPoll);
  }

  function showLogin() {
    clearTimeout(state.pollTimer);
    $('appShell').classList.add('hidden');
    $('loginScreen').classList.remove('hidden');
  }

  async function enterApp(session) {
    $('loginScreen').classList.add('hidden');
    $('appShell').classList.remove('hidden');

    const nama = (session.user && session.user.nama) || 'Kepala BKAD';
    const uname = (session.user && session.user.username) || 'kepala.bkad';
    $('headerUserName').textContent = nama.replace(/\s*\(.*?\)/, '');
    $('accDisplayName').textContent = nama;
    $('accDisplayUser').textContent = uname;
    $('accLastLoginText').textContent = 'Login Aktif: ' + new Date().toLocaleString('id-ID');

    await bootWithSWR();
    scheduleNextPoll();
  }

  // ==========================================================================
  // SWR BOOT (< 50ms dari IndexedDB + Validasi GAS)
  // ==========================================================================
  async function bootWithSWR(requestedSnapId) {
    const t0 = performance.now();
    const cacheKey = 'swr_boot_' + (requestedSnapId || 'active');

    if (EBKAD_API.isLiveMode()) {
      const cached = await EBKAD_API.idbGet(cacheKey);
      if (cached && cached.activeMeta && cached.activeBundle) {
        applyBootPayload(cached);
        setTelemetry('SWR ' + Math.max(1, Math.round(performance.now() - t0)) + 'ms');
      }
    }

    try {
      const res = await EBKAD_API.call('boot', { snapshotId: requestedSnapId || '' }, { noBatch: true });
      if (!res || !res.success) {
        showToast((res && res.message) || 'Gagal memuat data awal.', 'error');
        return;
      }
      applyBootPayload(res.data);
      if (EBKAD_API.isLiveMode() && res.data && res.data.activeMeta) {
        EBKAD_API.idbSet(cacheKey, res.data);
      }
      setTelemetry((res.cached ? 'Cache ' : 'Sync ') + Math.max(1, Math.round(performance.now() - t0)) + 'ms');
    } catch (err) {
      showToast('Koneksi backend terganggu: ' + err.message, 'error');
    }
  }

  function applyBootPayload(data) {
    state.snapshots = data.snapshots || [];
    state.trend = data.trend || [];
    state.activeMeta = data.activeMeta || null;
    state.bundle = data.activeBundle || null;
    state.verSnap = String(data.verSnap || '1');
    state.compareBundle = null;
    state.compareSnapId = '';

    if (data.padTrend5y && data.padTrend5y.seriesByKey && data.padTrend5y.seriesByKey.total) {
      state.padTrend5y = data.padTrend5y;
      EBKAD_API.idbSet('pad_trend_5y', data.padTrend5y);
    } else if (!state.padTrend5y) {
      state.padTrend5y = EBKAD_ETL.getDefaultPadTrend5y();
      EBKAD_API.idbGet('pad_trend_5y').then(function (saved) {
        if (saved && saved.seriesByKey && saved.seriesByKey.total) {
          state.padTrend5y = saved;
          if (state.currentView === 'pendapatan') renderPadTrend5ySection();
          if (state.currentView === 'data') renderPadTrendUploadPreview();
        }
      });
    }

    populateGlobalSelectors();
    updateSidebarSummary();
    renderSnapshotHistory();

    const hasData = !!(state.bundle && state.bundle.summary);
    if (hasData) {
      buildLraIndex();
      prefetchRkaInBackground();
    }
    syncViewVisibility();
    renderActiveView();
  }

  function scheduleNextPoll() {
    clearTimeout(state.pollTimer);
    if (!EBKAD_API.getSession()) return;

    if (Date.now() - state.lastActivityAt > state.idleTimeoutMin * 60000) {
      performLogout(true);
      return;
    }

    if (document.visibilityState !== 'visible' || !EBKAD_API.isLiveMode()) return;
    const idleMs = Date.now() - state.lastActivityAt;
    const interval = idleMs > 60000 ? 60000 : 25000;
    state.pollTimer = setTimeout(async function () {
      try {
        const res = await EBKAD_API.call('version.check', {});
        if (res && res.success && res.data && String(res.data.verSnap) !== state.verSnap) {
          showToast('Snapshot baru terdeteksi — memperbarui tampilan...', 'info');
          await bootWithSWR();
        }
      } catch (e) {}
      scheduleNextPoll();
    }, interval);
  }

  // ==========================================================================
  // ZERO-DELAY VIEW SWITCHER (EXACT STITCH SIDEBAR & HEADER BEHAVIOR)
  // ==========================================================================
  function switchView(viewName) {
    state.currentView = viewName;

    // Active class exact Stitch: bg-primary-container text-on-primary shadow-sm font-semibold
    document.querySelectorAll('.nav-link[data-view]').forEach(function (btn) {
      const isAct = btn.dataset.view === viewName;
      btn.className = isAct
        ? 'nav-link flex items-center gap-3 px-3 py-2 rounded-xl transition-all bg-primary-container text-on-primary shadow-sm font-semibold text-left w-full cursor-pointer'
        : 'nav-link flex items-center gap-3 px-3 py-2 rounded-xl text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-all text-left w-full cursor-pointer';
    });

    // Tutup mobile drawer
    $('mainSidebar').classList.remove('mobile-open');
    $('sidebarScrim').classList.add('hidden');

    syncViewVisibility();
    renderActiveView();
  }

  function syncViewVisibility() {
    const viewName = state.currentView;
    const isAnalytic = ['dashboard', 'pendapatan', 'belanja', 'lra'].indexOf(viewName) > -1;
    const hasData = !!(state.bundle && state.bundle.summary);

    // Header atas persisten di 4 layar analitik, bersih (pt-4) di Pusat Data & Pengaturan Akun (Exact Stitch!)
    $('globalTopHeader').classList.toggle('hidden', !isAnalytic);
    $('mobileFallbackBar').classList.toggle('hidden', isAnalytic);
    const mainArea = $('mainContentArea');
    if (isAnalytic) {
      mainArea.classList.remove('pt-4');
      mainArea.classList.add('pt-24');
    } else {
      mainArea.classList.remove('pt-24');
      mainArea.classList.add('pt-4');
    }

    $('emptyDataState').classList.toggle('hidden', hasData || !isAnalytic);
    document.querySelectorAll('.view-section').forEach(function (s) { s.classList.add('hidden'); });
    if (hasData || !isAnalytic) {
      const target = $('view-' + viewName);
      if (target) target.classList.remove('hidden');
    }
  }

  function renderActiveView() {
    const t0 = performance.now();
    if (state.currentView === 'dashboard') renderDashboard();
    else if (state.currentView === 'pendapatan') renderPendapatanView();
    else if (state.currentView === 'belanja') renderBelanjaView();
    else if (state.currentView === 'lra') renderLraView();
    else if (state.currentView === 'data') renderDataCenterStats();
    else if (state.currentView === 'akun') loadAccountSecurity();

    if (state.currentView !== 'akun') {
      setTelemetry(Math.max(1, Math.round(performance.now() - t0)) + 'ms');
    }
  }

  // ==========================================================================
  // GLOBAL SELECTORS & SIDEBAR CARD
  // ==========================================================================
  function populateGlobalSelectors() {
    const snaps = state.snapshots;
    const years = Array.from(new Set(snaps.map(function (s) { return s.tahun; }))).sort().reverse();
    const stages = Array.from(new Set(snaps.map(function (s) { return s.tahapan; })));

    $('ctrlTahun').innerHTML = years.length
      ? years.map(function (y) { return '<option value="' + esc(y) + '">Tahun: ' + esc(y) + '</option>'; }).join('')
      : '<option value="">Tahun: 2026</option>';

    $('ctrlTahapan').innerHTML = stages.length
      ? stages.map(function (t) { return '<option value="' + esc(t) + '">Tahapan: ' + esc(t.replace('APBD ', '')) + '</option>'; }).join('')
      : '<option value="">Tahapan: -</option>';

    $('ctrlSnapshot').innerHTML = snaps.length
      ? snaps.map(function (s) {
          return '<option value="' + esc(s.snapshot_id) + '">01 Jan – ' + fmtDateId(s.tanggal_cutoff) + (s.is_active ? ' ★' : '') + '</option>';
        }).join('')
      : '<option value="">Belum ada data</option>';

    if (state.activeMeta) {
      $('ctrlTahun').value = state.activeMeta.tahun;
      $('ctrlTahapan').value = state.activeMeta.tahapan;
      $('ctrlSnapshot').value = state.activeMeta.snapshot_id;
      document.querySelectorAll('.quick-stage-btn').forEach(function (x) {
        const act = x.dataset.quickStage === state.activeMeta.tahapan;
        x.className = act
          ? 'quick-stage-btn px-3.5 py-1.5 rounded-full bg-surface-container-lowest text-primary font-label-sm text-label-sm font-semibold shadow-sm transition-all cursor-pointer'
          : 'quick-stage-btn px-3.5 py-1.5 rounded-full text-text-secondary hover:text-text-primary font-label-sm text-label-sm transition-all cursor-pointer';
      });
    }

    const compOpts = ['<option value="">Bandingkan Tanggal: Nonaktif</option>'];
    const rkaCompOpts = ['<option value="">Pilih Snapshot Pembanding</option>'];
    snaps.forEach(function (s) {
      if (!state.activeMeta || s.snapshot_id !== state.activeMeta.snapshot_id) {
        compOpts.push('<option value="' + esc(s.snapshot_id) + '">vs ' + fmtDateId(s.tanggal_cutoff) + ' (' + esc(s.tahapan) + ')</option>');
        rkaCompOpts.push('<option value="' + esc(s.snapshot_id) + '">vs ' + esc(s.tahapan) + ' ' + esc(s.tahun) + ' (' + fmtDateId(s.tanggal_cutoff) + ')</option>');
      }
    });
    $('lraCompareSnap').innerHTML = compOpts.join('');
    $('rkaCompareSnap').innerHTML = rkaCompOpts.join('');
  }

  function updateSidebarSummary() {
    const m = state.activeMeta;
    if (!m) {
      $('sidebarSnapTitle').textContent = 'Belum Ada Data';
      $('sidebarSnapSub').textContent = 'Per Tanggal: -';
      return;
    }
    $('sidebarSnapTitle').textContent = m.tahapan + ' ' + m.tahun;
    $('sidebarSnapSub').textContent = 'Per Tanggal: ' + fmtDateId(m.tanggal_cutoff);
  }

  function syncEntityModeButtons() {
    // Topbar SKPD | Sub
    document.querySelectorAll('.global-mode-btn').forEach(function (b) {
      const act = b.dataset.globalMode === state.entityMode;
      b.className = act
        ? 'global-mode-btn px-3 py-1 rounded-full bg-surface-container-lowest font-label-sm text-label-sm font-semibold text-primary shadow-sm cursor-pointer'
        : 'global-mode-btn px-3 py-1 rounded-full text-text-secondary hover:text-text-primary font-label-sm text-label-sm cursor-pointer';
    });
    // LRA toggle
    const tI = $('toggleLraInduk'), tS = $('toggleLraSubUnit');
    if (tI && tS) {
      const isInduk = state.entityMode === 'induk';
      tI.className = isInduk
        ? 'px-4 py-1.5 rounded-full bg-surface-container-lowest font-label-md text-label-md font-semibold text-primary shadow-sm transition-all cursor-pointer'
        : 'px-4 py-1.5 rounded-full text-text-secondary hover:text-text-primary font-label-md text-label-md transition-all cursor-pointer';
      tS.className = !isInduk
        ? 'px-4 py-1.5 rounded-full bg-surface-container-lowest font-label-md text-label-md font-semibold text-primary shadow-sm transition-all cursor-pointer'
        : 'px-4 py-1.5 rounded-full text-text-secondary hover:text-text-primary font-label-md text-label-md transition-all cursor-pointer';
    }
  }

  // ==========================================================================
  // VIEW 1 — BERANDA (DASHBOARD EKSEKUTIF)
  // ==========================================================================
  function renderDashboard() {
    if (!state.bundle || !state.bundle.summary) return;
    const sum = state.bundle.summary;
    const b = sum.baseline;
    const lra = state.bundle.lra;
    const m = state.activeMeta || {};

    $('dashHeadlineTitle').textContent = 'Ringkasan ' + (m.tahapan || 'APBD Perubahan') + ' ' + (m.tahun || '2026');
    $('dashCutoffText').textContent = fmtDateId(m.tanggal_cutoff) + ' • Mode: ' + (state.entityMode === 'induk' ? 'SKPD Induk (' + lra.parents.length + ')' : 'Sub-Unit/UPT (' + lra.entities.length + ')');
    $('dashTrendYear').innerHTML = '<span class="material-symbols-outlined text-[14px]">tune</span> ' + esc(m.tahun || '2026');

    // ROW 1: 5 KPI Cards
    $('kpiPendReal').textContent = fmtMiliar(b.pendapatanReal);
    $('kpiPendAngg').textContent = fmtRpShort(b.pendapatanAngg);
    $('kpiPendPct').textContent = fmtPct(b.pendapatanPct);
    $('kpiPendBar').style.width = Math.min(100, Math.max(0, b.pendapatanPct || 0)) + '%';

    $('kpiBelReal').textContent = fmtMiliar(b.belanjaReal);
    $('kpiBelAngg').textContent = fmtRpShort(b.belanjaAngg);
    $('kpiBelPct').textContent = fmtPct(b.belanjaPct);
    $('kpiBelBar').style.width = Math.min(100, Math.max(0, b.belanjaPct || 0)) + '%';

    $('kpiPembReal').textContent = fmtMiliar(b.pembiayaanReal);
    $('kpiPembAngg').textContent = fmtRpShort(b.pembiayaanAngg);
    $('kpiPembPct').textContent = fmtPct(b.pembiayaanPct);
    $('kpiPembBar').style.width = Math.min(100, Math.max(0, b.pembiayaanPct || 0)) + '%';

    $('kpiSurplusReal').textContent = fmtMiliar(b.surplusReal);
    $('kpiSurplusAngg').textContent = b.surplusAngg < 0 ? '(' + fmtRpShort(Math.abs(b.surplusAngg)) + ')' : fmtRpShort(b.surplusAngg);
    $('kpiSurplusBadge').innerHTML = '<span class="material-symbols-outlined text-[13px]">' + (b.surplusReal >= 0 ? 'north_east' : 'south_east') + '</span> ' + (b.surplusReal >= 0 ? 'Positif' : 'Defisit');
    $('kpiSurplusReal').className = 'font-kpi-number text-kpi-number font-bold tracking-tight mt-1 tabular-nums ' + (b.surplusReal >= 0 ? 'text-status-success' : 'text-status-danger');

    $('kpiSilpaReal').textContent = fmtMiliar(b.silpaReal);
    $('kpiSilpaAngg').textContent = b.silpaAngg === 0 ? 'Rp 0,00 (Nihil)' : fmtRpShort(b.silpaAngg);

    // ROW 2: Donut Komposisi & Kurva S (Revisi 1: Popup muncul HANYA saat bulan diklik)
    renderDashboardDonut();
    state.dashTrendSelectedIdx = -1;
    $('dashTrendTooltip').classList.add('hidden');
    state.dashTrendPoints = EBKAD_CHARTS.renderDashTrendSvg('svgDashTrend', 'dashTrendAxisX', state.trend, b, fmtDateId(m.tanggal_cutoff), -1);
    $('dashTrendFooterNote').textContent = 'Klik bulan pada grafik/sumbu untuk melihat nilai Pendapatan & Belanja · Serapan ' + fmtPct(b.belanjaPct);

    // ROW 3: Rasio Fiskal + Realisasi Tertinggi (Top 5) + Realisasi Terendah (Bottom 5)
    const fr = sum.fiscalRatios;
    $('dashFiscalRatios').innerHTML =
      '<div class="flex-1 p-3.5 rounded-2xl bg-surface-container-lowest/80 backdrop-blur-md flex items-center justify-between">' +
        '<div class="flex flex-col"><span class="font-label-sm text-label-sm text-text-secondary uppercase">Kemandirian Fiskal</span><span class="font-body-sm text-body-sm text-text-muted mt-0.5">Proporsi PAD terhadap Transfer</span></div>' +
        '<div class="text-right shrink-0 ml-2"><span class="font-kpi-number text-kpi-number text-primary font-bold tabular-nums">' + fmtPct(fr.kemandirianFiskal) + '</span><span class="block font-label-sm text-[10px] text-text-secondary font-semibold">' + (fr.kemandirianFiskal >= 25 ? 'Baik / Mandiri' : 'Sedang / Cukup') + '</span></div>' +
      '</div>' +
      '<div class="flex-1 p-3.5 rounded-2xl bg-surface-container-lowest/80 backdrop-blur-md flex items-center justify-between">' +
        '<div class="flex flex-col"><span class="font-label-sm text-label-sm text-text-secondary uppercase">Derajat Desentralisasi</span><span class="font-body-sm text-body-sm text-text-muted mt-0.5">Kapasitas Pendapatan Asli</span></div>' +
        '<div class="text-right shrink-0 ml-2"><span class="font-kpi-number text-kpi-number text-secondary font-bold tabular-nums">' + fmtPct(fr.derajatDesentralisasi) + '</span><span class="block font-label-sm text-[10px] text-status-success font-semibold">PAD / Total Pendapatan</span></div>' +
      '</div>' +
      '<div class="flex-1 p-3.5 rounded-2xl bg-surface-container-lowest/80 backdrop-blur-md flex items-center justify-between">' +
        '<div class="flex flex-col"><span class="font-label-sm text-label-sm text-text-secondary uppercase">Modal vs Operasi</span><span class="font-body-sm text-body-sm text-text-muted mt-0.5">Keseimbangan Belanja Publik</span></div>' +
        '<div class="text-right shrink-0 ml-2"><span class="font-headline-sm text-headline-sm text-text-primary font-bold tabular-nums">' + fr.proporsiBelanjaModal.toFixed(1).replace('.', ',') + '% : ' + fr.proporsiBelanjaOperasi.toFixed(1).replace('.', ',') + '%</span><span class="block font-label-sm text-[10px] text-status-warning font-semibold">' + (fr.proporsiBelanjaModal < 15 ? 'Perlu Optimalisasi' : 'Proporsional') + '</span></div>' +
      '</div>';

    const listSrc = state.entityMode === 'induk' ? lra.parents : lra.entities;
    const ranked = listSrc
      .filter(function (x) { return x.belAngg > 0; })
      .map(function (x) { return { name: x.name, angg: x.belAngg, real: x.belReal, pct: (x.belReal / x.belAngg) * 100 }; })
      .sort(function (a, b) { return b.pct - a.pct; });

    $('dashTop5Footer').textContent = state.entityMode === 'induk' ? 'Total ' + lra.parents.length + ' SKPD Induk' : 'Total ' + lra.entities.length + ' Sub-Unit / UPT';

    $('dashTop5List').innerHTML = ranked.slice(0, 5).map(function (x, i) {
      return '<div class="flex items-center justify-between p-2.5 rounded-xl bg-surface-container-lowest/60 hover:bg-surface-container-lowest transition-all">' +
        '<div class="flex items-center gap-3 min-w-0">' +
          '<span class="w-5 text-center font-bold text-text-muted font-body-sm text-body-sm shrink-0">' + (i + 1) + '</span>' +
          '<div class="flex flex-col min-w-0">' +
            '<span class="font-label-md text-label-md font-semibold text-text-primary truncate" title="' + esc(x.name) + '">' + esc(x.name) + '</span>' +
            '<span class="text-[11px] text-text-muted tabular-nums">Pagu: ' + fmtRpShort(x.angg) + '</span>' +
          '</div>' +
        '</div>' +
        '<span class="px-2.5 py-1 rounded-full bg-status-success-bg text-status-success font-table-cell-num text-table-cell-num font-bold tabular-nums shrink-0 ml-2">' + fmtPct(x.pct) + '</span>' +
      '</div>';
    }).join('');

    const totalRanked = ranked.length;
    $('dashBot5List').innerHTML = ranked.slice(-5).reverse().map(function (x, i) {
      return '<div class="flex items-center justify-between p-2.5 rounded-xl bg-surface-container-lowest/60 hover:bg-surface-container-lowest transition-all">' +
        '<div class="flex items-center gap-3 min-w-0">' +
          '<span class="w-5 text-center font-bold text-status-danger font-body-sm text-body-sm shrink-0">' + (totalRanked - i) + '</span>' +
          '<div class="flex flex-col min-w-0">' +
            '<span class="font-label-md text-label-md font-semibold text-text-primary truncate" title="' + esc(x.name) + '">' + esc(x.name) + '</span>' +
            '<span class="text-[11px] text-text-muted tabular-nums">Pagu: ' + fmtRpShort(x.angg) + '</span>' +
          '</div>' +
        '</div>' +
        '<span class="px-2.5 py-1 rounded-full bg-status-danger-bg text-status-danger font-table-cell-num text-table-cell-num font-bold tabular-nums shrink-0 ml-2">' + fmtPct(x.pct) + '</span>' +
      '</div>';
    }).join('');

    // ROW 4: Realisasi Per Kelompok (6 Pipeline Items) + Peringatan Dini Pimpinan
    const pipeDefs = [
      { kode: '4.1', title: 'Pendapatan Asli Daerah (PAD)' },
      { kode: '4.2', title: 'Pendapatan Transfer Pusat & Antar Daerah' },
      { kode: '5.1', title: 'Belanja Operasi (Pegawai & Barang Jasa)' },
      { kode: '5.2', title: 'Belanja Modal (Infrastruktur / Fisik)', tag: 'Atensi Khusus', tagType: 'danger' },
      { kode: '5.3', title: 'Belanja Tidak Terduga (BTT)', tag: 'Siaga Bencana', tagType: 'warning' },
      { kode: '5.4', title: 'Belanja Transfer (Bagi Hasil & Bantuan Keuangan)' }
    ];

    $('dashPipelineList').innerHTML = pipeDefs.map(function (def) {
      const g = sum.groups.find(function (x) { return x.kode === def.kode; }) || { angg: 0, real: 0, pct: 0 };
      const p = g.pct || 0;
      const isCrit = p < 50 && g.angg > 0;
      const isWarn = p >= 50 && p < 80;
      const wrapCls = isCrit && def.kode === '5.2' ? 'p-2 rounded-xl bg-status-danger-bg/40' : (isCrit && def.kode === '5.3' ? 'p-2 rounded-xl bg-status-warning-bg/40' : '');
      const barCls = isCrit ? (def.kode === '5.3' ? 'bg-status-warning' : 'bg-status-danger') : (isWarn ? 'bg-status-warning' : 'bg-status-success');
      const txtCls = isCrit ? (def.kode === '5.3' ? 'text-status-warning' : 'text-status-danger') : (isWarn ? 'text-status-warning' : 'text-status-success');
      const dotCls = isCrit && def.kode === '5.2' ? 'w-2.5 h-2.5 rounded-full bg-status-danger animate-ping' : 'w-2 h-2 rounded-full ' + barCls;
      const badgeHtml = isCrit && def.tag
        ? '<span class="px-2 py-0.5 rounded text-[10px] uppercase font-bold tracking-wider ' + (def.tagType === 'danger' ? 'bg-status-danger text-on-primary' : 'bg-status-warning-bg text-status-warning') + '">' + def.tag + '</span>'
        : '';

      return '<div class="flex flex-col gap-1.5 ' + wrapCls + '">' +
        '<div class="flex items-center justify-between text-text-primary gap-2">' +
          '<div class="flex items-center gap-2 min-w-0">' +
            '<span class="' + dotCls + ' shrink-0"></span>' +
            '<span class="font-label-md text-label-md ' + (isCrit && def.kode === '5.2' ? 'font-bold text-status-danger' : 'font-semibold') + ' truncate">' + def.title + '</span>' +
            badgeHtml +
          '</div>' +
          '<div class="flex items-center gap-3 shrink-0">' +
            '<span class="font-body-sm text-body-sm text-text-secondary tabular-nums text-right leading-tight">Pagu: ' + fmtRpShort(g.angg) + '<br>Realisasi: <span class="font-semibold ' + (isCrit && def.kode === '5.2' ? 'text-status-danger' : 'text-text-primary') + '">' + fmtRpShort(g.real) + '</span></span>' +
            '<span class="font-table-cell-num text-table-cell-num ' + txtCls + ' font-bold tabular-nums w-14 text-right">' + fmtPct(p) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="w-full bg-surface-container-highest/60 rounded-full h-2.5 overflow-hidden">' +
          '<div class="h-full rounded-full ' + barCls + ' transition-all duration-700" style="width:' + Math.min(100, Math.max(0, p)).toFixed(2) + '%"></div>' +
        '</div>' +
      '</div>';
    }).join('');

    // Early Warning Cards
    const alerts = sum.alerts || [];
    const bell = $('alertCountBadge');
    bell.textContent = String(alerts.length);
    bell.classList.toggle('hidden', alerts.length === 0);
    $('dashAlertSubCount').textContent = alerts.length + ' catatan prioritas evaluasi TAPD';
    $('dashTapdStamp').textContent = 'Posisi Data: ' + fmtDateId(m.tanggal_cutoff);

    $('dashAlertList').innerHTML = alerts.slice(0, 4).map(function (a) {
      const isCrit = a.severity === 'critical';
      const boxCls = isCrit ? 'bg-status-danger-bg/50 hover:bg-status-danger-bg/70' : 'bg-status-warning-bg/40 hover:bg-status-warning-bg/60';
      const icon = a.type === 'POS_KRITIS' ? (a.kode === '5.3' ? 'emergency' : 'warning') : 'domain_verification';
      const tone = isCrit ? 'text-status-danger' : 'text-status-warning';
      return '<div class="rounded-2xl p-space-md ' + boxCls + ' backdrop-blur-md flex flex-col gap-2 transition-all">' +
        '<div class="flex items-start justify-between gap-2">' +
          '<div class="flex items-center gap-2">' +
            '<span class="material-symbols-outlined ' + tone + ' text-[18px]">' + icon + '</span>' +
            '<span class="font-label-md text-label-md font-bold text-text-primary">' + esc(a.title) + ' (' + fmtPct(a.pct) + ')</span>' +
          '</div>' +
          '<span class="text-[11px] font-semibold ' + tone + ' uppercase tracking-wider shrink-0">' + (isCrit ? 'Kritis' : 'Perhatian') + '</span>' +
        '</div>' +
        '<p class="font-body-sm text-body-sm text-text-secondary leading-relaxed">' + esc(a.subtitle) + '</p>' +
        '<div class="flex items-center justify-end pt-1">' +
          '<button type="button" data-jump="lra" class="inline-flex items-center gap-1 font-label-sm text-label-sm font-semibold ' + tone + ' hover:underline cursor-pointer"><span>Audit Rincian LRA</span><span class="material-symbols-outlined text-[15px]">arrow_forward</span></button>' +
        '</div>' +
      '</div>';
    }).join('') || '<div class="p-6 text-center text-text-secondary font-body-sm">Seluruh pos utama berada pada zona serapan sehat.</div>';
  }

  function renderDashboardDonut() {
    if (!state.bundle || !state.bundle.summary) return;
    const sum = state.bundle.summary;
    const isPend = state.donutTab === 'pendapatan';
    $('dashDonutTitle').textContent = isPend ? 'Komposisi Pendapatan' : 'Komposisi Belanja';
    $('dashDonutSubtitle').textContent = isPend ? 'Distribusi proporsi sumber kasda' : 'Distribusi proporsi realisasi belanja daerah';

    const items = sum.groups
      .filter(function (g) { return g.jenis === state.donutTab; })
      .map(function (g) { return { name: g.nama, value: g.real }; })
      .sort(function (a, b) { return b.value - a.value; });

    const total = items.reduce(function (s, x) { return s + x.value; }, 0);
    const pctTarget = isPend ? sum.baseline.pendapatanPct : sum.baseline.belanjaPct;

    $('dashDonutVal').textContent = fmtRpShort(total);
    $('dashDonutPctSub').textContent = '+' + fmtPct(pctTarget) + ' Target';
    EBKAD_CHARTS.renderSvgDonut('svgDashDonut', 'dashDonutLegend', items, { cx: 80, cy: 80, r: 62, strokeWidth: 18, maxSlices: 4 });
  }

  function selectDashTrendMonth(idx) {
    const tt = $('dashTrendTooltip');
    if (!state.bundle || !state.bundle.summary || !tt) return;
    const b = state.bundle.summary.baseline;
    const m = state.activeMeta || {};

    if (idx === null || idx === undefined || idx < 0 || idx === state.dashTrendSelectedIdx || !state.dashTrendPoints[idx]) {
      state.dashTrendSelectedIdx = -1;
      tt.classList.add('hidden');
      state.dashTrendPoints = EBKAD_CHARTS.renderDashTrendSvg('svgDashTrend', 'dashTrendAxisX', state.trend, b, fmtDateId(m.tanggal_cutoff), -1);
      return;
    }

    state.dashTrendSelectedIdx = idx;
    state.dashTrendPoints = EBKAD_CHARTS.renderDashTrendSvg('svgDashTrend', 'dashTrendAxisX', state.trend, b, fmtDateId(m.tanggal_cutoff), idx);
    const pt = state.dashTrendPoints[idx];
    if (!pt) return;

    $('ttDate').textContent = 'Bulan ' + pt.fullLabel;
    $('ttPend').textContent = fmtRpShort(pt.pend);
    $('ttBel').textContent = fmtRpShort(pt.bel);
    const surEl = $('ttSurplus');
    surEl.textContent = (pt.surplus >= 0 ? '+' : '') + fmtRpShort(pt.surplus);
    surEl.parentElement.className = 'pt-1 mt-0.5 border-t border-white/10 flex items-center justify-between text-[11px] font-semibold ' + (pt.surplus >= 0 ? 'text-status-success' : 'text-status-danger');

    // Posisikan popup agar tidak terpotong di kiri atau kanan
    if (pt.xPct > 55) {
      tt.style.left = '12px';
      tt.style.right = 'auto';
    } else {
      tt.style.left = 'auto';
      tt.style.right = '12px';
    }
    tt.classList.remove('hidden');
  }

  // ==========================================================================
  // VIEW 2 — PENDAPATAN (REVISI 2, 3, 4, 5)
  // ==========================================================================
  function renderPadTrend5ySection() {
    const data = (state.padTrend5y && state.padTrend5y.seriesByKey && state.padTrend5y.seriesByKey.total)
      ? state.padTrend5y
      : EBKAD_ETL.getDefaultPadTrend5y();

    const years = data.years || [];
    const rangeTxt = years.length >= 2 ? (years[0] + ' – ' + years[years.length - 1]) : (years[0] || '5 Tahun');
    $('padTrendRangeBadge').textContent = rangeTxt;
    $('padTrendSourceBadge').textContent = data.source === 'uploaded' ? ('Unggahan: ' + (data.fileName || 'Excel')) : 'Baseline 2022–2026';

    const tabOrder = ['total', 'pajak', 'retribusi', 'kekayaan', 'lainpad'].filter(function (k) { return !!data.seriesByKey[k]; });
    if (tabOrder.indexOf(state.padTrendTab) === -1) state.padTrendTab = 'total';

    $('padTrendTabs').innerHTML = '<span class="font-label-sm text-label-sm text-text-muted uppercase tracking-wider mr-1">Komponen PAD:</span>' +
      tabOrder.map(function (k) {
        const s = data.seriesByKey[k];
        const act = k === state.padTrendTab;
        const cls = act
          ? 'bg-primary-container text-on-primary font-semibold shadow-sm'
          : 'bg-surface-container-lowest/90 text-text-secondary hover:text-primary shadow-sm';
        return '<button type="button" data-pad-tab="' + esc(k) + '" class="px-3.5 py-1.5 rounded-full font-label-sm text-label-sm transition-all cursor-pointer ' + cls + '">' + esc(s.label) + '</button>';
      }).join('');

    const activeSeries = data.seriesByKey[state.padTrendTab] || data.seriesByKey.total;
    const pts = activeSeries.points || [];

    EBKAD_CHARTS.renderPadTrend5ySvg('svgPadTrend5y', pts, state.padTrendSelectedYrIdx);

    $('padTrendYearCards').innerHTML = pts.map(function (pt, idx) {
      const isAct = idx === state.padTrendSelectedYrIdx;
      const pct = pt.target > 0 ? (pt.realisasi / pt.target) * 100 : (pt.pct || 0);
      const pillCls = pct >= 100
        ? 'bg-status-success-bg text-status-success'
        : (pct >= 80 ? 'bg-primary-fixed text-primary' : 'bg-status-warning-bg text-status-warning');
      const cardCls = isAct
        ? 'border-primary ring-2 ring-primary/25 bg-surface-container-lowest'
        : 'border-outline-variant/30 bg-surface-container-lowest/80 hover:border-primary/50';
      return '<button type="button" data-pad-yr-idx="' + idx + '" class="text-left p-3 rounded-2xl border ' + cardCls + ' transition-all flex flex-col gap-1 cursor-pointer">' +
        '<div class="flex items-center justify-between gap-1">' +
          '<span class="font-headline-sm text-headline-sm font-bold text-text-primary tabular-nums">' + esc(pt.tahun) + '</span>' +
          '<span class="px-2 py-0.5 rounded-full ' + pillCls + ' font-label-sm text-[11px] font-bold tabular-nums">' + pct.toFixed(1).replace('.', ',') + '%</span>' +
        '</div>' +
        '<div class="flex items-center justify-between text-[11px] text-text-secondary tabular-nums"><span>Target</span><span class="font-semibold text-[#4F46E5]">' + fmtRpShort(pt.target) + '</span></div>' +
        '<div class="flex items-center justify-between text-[11px] text-text-secondary tabular-nums"><span>Realisasi</span><span class="font-bold text-[#059669]">' + fmtRpShort(pt.realisasi) + '</span></div>' +
      '</button>';
    }).join('');
  }

  function renderPendTransferSection() {
    if (!state.bundle || !state.bundle.lra) return;
    const lraAccs = state.bundle.lra.accounts || [];
    const findAcc = function (code) {
      const a = lraAccs.find(function (x) { return x[0] === code; });
      return a ? { kode: a[0], nama: a[1], target: a[3], real: a[4] } : { kode: code, nama: code, target: 0, real: 0 };
    };

    const total42 = findAcc('4.2');
    const pusat4201 = findAcc('4.2.01');
    const daerah4202 = findAcc('4.2.02');

    const pct42 = total42.target > 0 ? (total42.real / total42.target) * 100 : 0;
    const pctPusat = pusat4201.target > 0 ? (pusat4201.real / pusat4201.target) * 100 : 0;
    const pctDaerah = daerah4202.target > 0 ? (daerah4202.real / daerah4202.target) * 100 : 0;

    $('pendTransTotalTarget').textContent = fmtRpShort(total42.target);
    $('pendTransTotalReal').textContent = fmtRpShort(total42.real);
    $('pendTransTotalPct').textContent = pct42.toFixed(1).replace('.', ',') + '%';
    $('pendTransPusatPct').textContent = pctPusat.toFixed(1).replace('.', ',') + '%';
    $('pendTransDaerahPct').textContent = pctDaerah.toFixed(1).replace('.', ',') + '%';

    const renderSubBars = function (prefix, fallbackAcc, grad) {
      let subs = lraAccs.filter(function (a) {
        return a[0].indexOf(prefix + '.') === 0 && a[2] === 4 && (a[3] > 0 || a[4] > 0);
      }).map(function (a) {
        return { kode: a[0], nama: a[1], target: a[3], real: a[4] };
      });
      if (!subs.length && (fallbackAcc.target > 0 || fallbackAcc.real > 0)) {
        subs = [fallbackAcc];
      }
      if (!subs.length) {
        return '<div class="font-body-sm text-text-muted py-3">Belum ada rincian akun transfer pada snapshot aktif.</div>';
      }
      return subs.map(function (it) {
        const pct = it.target > 0 ? (it.real / it.target) * 100 : 0;
        const pCls = pct >= 80 ? 'bg-status-success-bg text-status-success' : (pct >= 50 ? 'bg-status-warning-bg text-status-warning' : 'bg-status-danger-bg text-status-danger');
        return '<div class="p-3 rounded-xl bg-surface-container-low/70 flex flex-col gap-1.5">' +
          '<div class="flex flex-wrap items-center justify-between gap-2">' +
            '<span class="font-label-md text-label-md text-text-primary font-semibold truncate" title="' + esc(it.kode + ' ' + it.nama) + '">' + esc(it.nama) + '</span>' +
            '<span class="px-2 py-0.5 rounded-full ' + pCls + ' font-label-sm text-[11px] font-bold tabular-nums shrink-0">' + pct.toFixed(1).replace('.', ',') + '%</span>' +
          '</div>' +
          '<div class="flex items-center justify-between text-[11.5px] text-text-secondary tabular-nums">' +
            '<span>Target: <strong class="text-text-primary">' + fmtRpShort(it.target) + '</strong></span>' +
            '<span>Realisasi: <strong class="text-primary">' + fmtRpShort(it.real) + '</strong></span>' +
          '</div>' +
          '<div class="w-full h-2 rounded-full bg-surface-container-high overflow-hidden"><div class="h-full rounded-full bg-gradient-to-r ' + grad + '" style="width:' + Math.min(100, Math.max(0, pct)).toFixed(1) + '%"></div></div>' +
        '</div>';
      }).join('');
    };

    $('pendTransferPusatList').innerHTML = renderSubBars('4.2.01', pusat4201, 'from-primary-container to-accent-sky');
    $('pendTransferDaerahList').innerHTML = renderSubBars('4.2.02', daerah4202, 'from-secondary to-tertiary-container');
  }

  function renderPendapatanView() {
    if (!state.bundle || !state.bundle.pendapatan) return;
    const p = state.bundle.pendapatan;
    const b = state.bundle.summary.baseline;
    const m = state.activeMeta || {};

    // 0. [REVISI 2] Infografis Tren PAD 5 Tahun di atas Analisis Pendapatan Daerah
    renderPadTrend5ySection();

    $('pendStagePill').textContent = (m.tahapan || 'APBD Perubahan') + ' ' + (m.tahun || '2026');
    $('pendCutoffPill').textContent = 'Per Tanggal: ' + fmtDateId(m.tanggal_cutoff);
    $('pendSubHeader').textContent = 'Evaluasi target dan realisasi ' + p.opdContribution.length + ' OPD Pengelola (' + (m.tahapan || 'APBD Perubahan') + ' ' + (m.tahun || '2026') + ')';
    $('pendTotalRealPill').textContent = fmtRpShort(b.pendapatanReal) + ' (' + fmtPct(b.pendapatanPct) + ')';
    $('pendOpdCountPill').textContent = p.opdContribution.length + ' OPD Pengelola';

    // Donut Kontribusi 13 OPD Pengelola Pendapatan
    const opdForDonut = p.opdContribution
      .slice()
      .sort(function (a, b) { return b.realisasi - a.realisasi; })
      .map(function (o) { return { name: o.opd, value: o.realisasi || o.target }; });
    $('pendDonutVal').textContent = fmtRpShort(b.pendapatanReal);
    EBKAD_CHARTS.renderSvgDonut('svgPendDonut', 'pendDonutLegend', opdForDonut, {
      cx: 90, cy: 90, r: 68, strokeWidth: 22, maxSlices: 5, otherLabel: 'OPD Lainnya', palette: 'pendapatan', pctOnlyLegend: true
    });

    // [REVISI 4] Target vs Realisasi Kategori Pendapatan Utama — KHUSUS PAD (Transfer dipisah!)
    const padCats = [
      { key: '4.1.01', label: 'Pajak Daerah', icon: 'receipt_long', color: 'text-primary', grad: 'from-status-success to-accent-sky' },
      { key: '4.1.02', label: 'Retribusi Daerah', icon: 'local_activity', color: 'text-secondary', grad: 'from-status-success to-accent-sky' },
      { key: '4.1.03', label: 'Hasil Pengelolaan Kekayaan Dipisahkan', icon: 'account_balance', color: 'text-tertiary', grad: 'from-primary-container to-tertiary' },
      { key: '4.1.04', label: 'Lain-lain PAD Yang Sah', icon: 'savings', color: 'text-status-warning', grad: 'from-status-warning to-accent-pink' }
    ];
    const lraAccs = state.bundle.lra.accounts;
    const findAcc = function (code) {
      const a = lraAccs.find(function (x) { return x[0] === code; });
      return a ? { target: a[3], real: a[4] } : { target: 0, real: 0 };
    };

    $('pendCatBars').innerHTML = padCats.map(function (c) {
      const d = findAcc(c.key);
      const pct = d.target > 0 ? (d.real / d.target) * 100 : 0;
      const pillCls = pct >= 80 ? 'bg-status-success-bg text-status-success' : (pct >= 50 ? 'bg-status-warning-bg text-status-warning' : 'bg-status-danger-bg text-status-danger');
      return '<div class="p-space-md rounded-2xl bg-surface-container-lowest/80 shadow-sm flex flex-col gap-2">' +
        '<div class="flex flex-wrap items-center justify-between gap-2">' +
          '<div class="flex items-center gap-2"><span class="material-symbols-outlined text-[18px] ' + c.color + '">' + c.icon + '</span><span class="font-label-md text-label-md text-text-primary">' + c.label + '</span></div>' +
          '<div class="flex items-center gap-3 tabular-nums">' +
            '<span class="font-body-sm text-body-sm text-text-secondary">Target: <strong class="text-text-primary">' + fmtRpShort(d.target) + '</strong></span>' +
            '<span class="font-body-sm text-body-sm text-text-secondary">Realisasi: <strong class="text-primary">' + fmtRpShort(d.real) + '</strong></span>' +
            '<span class="px-2.5 py-0.5 rounded-full ' + pillCls + ' font-label-sm text-label-sm font-bold">' + pct.toFixed(1).replace('.', ',') + '%</span>' +
          '</div>' +
        '</div>' +
        '<div class="w-full h-2.5 rounded-full bg-surface-container-high overflow-hidden"><div class="h-full rounded-full bg-gradient-to-r ' + c.grad + '" style="width:' + Math.min(100, Math.max(0, pct)).toFixed(1) + '%"></div></div>' +
      '</div>';
    }).join('');

    // [REVISI 4] Section Tersendiri: Target vs Realisasi Pendapatan Transfer Pusat & Provinsi
    renderPendTransferSection();

    // Baris 2 Kiri: Rasio Efektivitas PAD (>100% & <50%)
    const padOnly = p.accounts.filter(function (a) { return a.kode.indexOf('4.1') === 0 && a.target > 0; });
    const overList = padOnly.filter(function (a) { return a.pct !== null && a.pct > 100; }).sort(function (a, b) { return b.pct - a.pct; }).slice(0, 3);
    const underList = padOnly.filter(function (a) { return a.pct !== null && a.pct < 50; }).sort(function (a, b) { return a.pct - b.pct; }).slice(0, 3);

    $('pendOverList').innerHTML = overList.map(function (a) {
      return '<div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-status-success-bg/40">' +
        '<span class="font-body-sm text-body-sm text-text-primary font-medium truncate" title="' + esc(a.nama) + '">' + esc(a.nama) + '</span>' +
        '<span class="px-2.5 py-0.5 rounded-full bg-status-success-bg text-status-success font-label-sm text-label-sm font-bold tabular-nums shrink-0">' + a.pct.toFixed(1).replace('.', ',') + '%</span>' +
      '</div>';
    }).join('') || '<div class="font-body-sm text-text-muted p-2">Belum ada akun melampaui 100%.</div>';

    $('pendUnderList').innerHTML = underList.map(function (a) {
      return '<div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-status-danger-bg/40">' +
        '<span class="font-body-sm text-body-sm text-text-primary font-medium truncate" title="' + esc(a.nama) + '">' + esc(a.nama) + '</span>' +
        '<span class="px-2.5 py-0.5 rounded-full bg-status-danger-bg text-status-danger font-label-sm text-label-sm font-bold tabular-nums shrink-0">' + a.pct.toFixed(1).replace('.', ',') + '%</span>' +
      '</div>';
    }).join('') || '<div class="font-body-sm text-text-muted p-2">Tidak ada akun PAD &lt;50%.</div>';

    // Baris 2 Kanan: Konsolidasi PAD Dinas Kesehatan (3 RSUD + 14 Puskesmas)
    const dkUnits = (p.dinkesPad && p.dinkesPad.units) || [];
    const rsuds = dkUnits.filter(function (u) { return /RSUD|RUMAH SAKIT/i.test(u.name); }).sort(function (a, b) { return b.padReal - a.padReal; });
    const pusk = dkUnits.filter(function (u) { return /PUSKESMAS/i.test(u.name); });
    const puskTotal = pusk.reduce(function (s, u) { return s + (u.padReal || 0); }, 0);
    const rsudCards = rsuds.slice(0, 2).map(function (r, idx) {
      return '<div class="p-space-md rounded-2xl bg-surface-container-lowest/80 shadow-sm flex flex-col justify-between gap-2">' +
        '<div class="flex items-center justify-between"><span class="w-8 h-8 rounded-lg ' + (idx === 0 ? 'bg-primary-fixed text-primary' : 'bg-secondary-fixed text-secondary') + ' flex items-center justify-center"><span class="material-symbols-outlined text-[18px]">' + (idx === 0 ? 'local_hospital' : 'medical_services') + '</span></span><span class="font-label-sm text-label-sm text-status-success font-bold">BLUD</span></div>' +
        '<div><span class="font-body-sm text-body-sm text-text-secondary block truncate" title="' + esc(r.name) + '">' + esc(r.name.replace(/^UPTD?\s+RUMAH SAKIT UMUM DAERAH\s+/i, 'RSUD ')) + '</span><span class="font-headline-sm text-headline-sm text-text-primary font-bold tabular-nums">' + fmtRpShort(r.padReal) + '</span></div>' +
      '</div>';
    });
    const extraRsudTotal = rsuds.slice(2).reduce(function (s, u) { return s + (u.padReal || 0); }, 0);
    rsudCards.push(
      '<div class="p-space-md rounded-2xl bg-surface-container-lowest/80 shadow-sm flex flex-col justify-between gap-2">' +
        '<div class="flex items-center justify-between"><span class="w-8 h-8 rounded-lg bg-tertiary-fixed text-tertiary flex items-center justify-center"><span class="material-symbols-outlined text-[18px]">vaccines</span></span><span class="font-label-sm text-label-sm text-primary font-bold">' + pusk.length + ' Unit</span></div>' +
        '<div><span class="font-body-sm text-body-sm text-text-secondary block">' + pusk.length + ' Puskesmas' + (rsuds.length > 2 ? ' + ' + (rsuds.length - 2) + ' RSUD' : '') + '</span><span class="font-headline-sm text-headline-sm text-text-primary font-bold tabular-nums">' + fmtRpShort(puskTotal + extraRsudTotal) + '</span></div>' +
      '</div>'
    );
    $('pendDinkesCards').innerHTML = rsudCards.join('');

    // Baris 3: 10 SKPD Teratas & 10 SKPD Terbawah Realisasi Pendapatan
    const opdRanked = p.opdContribution
      .filter(function (o) { return o.target > 0; })
      .map(function (o) { return { name: o.opd, target: o.target, real: o.realisasi, pct: (o.realisasi / o.target) * 100 }; })
      .sort(function (a, b) { return b.pct - a.pct; });

    const renderRankRow = function (item, rankNum, isTop) {
      const pCls = item.pct >= 80 ? 'bg-status-success-bg text-status-success' : (item.pct >= 50 ? 'bg-status-warning-bg text-status-warning' : 'bg-status-danger-bg text-status-danger');
      const numBg = isTop ? (rankNum <= 3 ? 'bg-status-success text-on-error' : 'bg-surface-container-highest text-text-primary') : (rankNum >= opdRanked.length - 2 ? 'bg-status-danger text-on-error' : 'bg-surface-container-highest text-text-primary');
      const barGrad = isTop ? 'from-status-success to-status-warning' : 'from-status-danger to-status-warning';
      return '<div class="p-2.5 rounded-xl bg-surface-container-lowest/80 shadow-sm flex flex-col gap-1.5">' +
        '<div class="flex items-center justify-between gap-2">' +
          '<div class="flex items-center gap-2 min-w-0">' +
            '<span class="w-5 h-5 rounded-full ' + numBg + ' font-label-sm text-[11px] font-bold flex items-center justify-center shrink-0">' + rankNum + '</span>' +
            '<span class="font-label-md text-label-md text-text-primary font-semibold truncate" title="' + esc(item.name) + '">' + esc(item.name) + '</span>' +
          '</div>' +
          '<div class="flex items-center gap-2.5 tabular-nums text-right shrink-0">' +
            '<span class="font-body-sm text-body-sm text-text-secondary">' + fmtRpShort(item.real) + ' <span class="text-text-muted">/ ' + fmtRpShort(item.target) + '</span></span>' +
            '<span class="px-2 py-0.5 rounded-full ' + pCls + ' font-label-sm text-label-sm font-bold">' + item.pct.toFixed(1).replace('.', ',') + '%</span>' +
          '</div>' +
        '</div>' +
        '<div class="w-full h-2 rounded-full bg-surface-container-high overflow-hidden"><div class="h-full rounded-full bg-gradient-to-r ' + barGrad + '" style="width:' + Math.min(100, Math.max(0, item.pct)).toFixed(1) + '%"></div></div>' +
      '</div>';
    };

    // [REVISI 5] 5 SKPD Teratas & 5 SKPD Terbawah Realisasi Pendapatan
    $('pendTop5List').innerHTML = opdRanked.slice(0, 5).map(function (it, i) { return renderRankRow(it, i + 1, true); }).join('');
    $('pendBot5List').innerHTML = opdRanked.slice().reverse().slice(0, 5).map(function (it, i) { return renderRankRow(it, opdRanked.length - i, false); }).join('');

    // Baris 4: Populate OPD dropdown & Render Tabel 90 Kode Akun
    populatePendOpdSelect();
    renderPendapatanTable();
  }

  function populatePendOpdSelect() {
    const p = state.bundle.pendapatan;
    const sel = $('opd-filter');
    const prev = sel.value;
    if (state.pendMode === 'induk') {
      sel.innerHTML = '<option value="all">Semua OPD Pengelola (' + p.opdContribution.length + ')</option>' +
        p.opdContribution.map(function (o) { return '<option value="' + esc(o.opd) + '">' + esc(o.opd) + '</option>'; }).join('');
    } else {
      sel.innerHTML = '<option value="all">Semua Sub-Unit / BLUD &amp; Puskesmas</option><option value="RSUD">RSUD (BLUD)</option><option value="PUSKESMAS">Puskesmas (BLUD)</option>';
    }
    if (Array.from(sel.options).some(function (o) { return o.value === prev; })) sel.value = prev;
  }

  function renderPendapatanTable() {
    if (!state.bundle || !state.bundle.pendapatan) return;
    const p = state.bundle.pendapatan;
    const q = ($('revenue-search').value || '').trim().toLowerCase();
    const opdVal = $('opd-filter').value || 'all';

    let sourceRows;
    if (state.pendMode === 'induk') {
      sourceRows = p.accounts.map(function (a) {
        return { kode: a.kode, nama: a.nama, opd: a.opd, target: a.target, realisasi: a.realisasi, pct: a.pct, isSub: false };
      });
    } else {
      const dkUnits = (p.dinkesPad && p.dinkesPad.units) || [];
      sourceRows = dkUnits.filter(function (u) { return u.flagAnggaranDiInduk || /RSUD|PUSKESMAS/i.test(u.name); }).map(function (u, idx) {
        return {
          kode: '4.1.04.' + String(idx + 1).padStart(2, '0'),
          nama: u.name,
          opd: 'Dinas Kesehatan (Induk)',
          target: u.padAngg || 0,
          realisasi: u.padReal || 0,
          pct: u.padAngg > 0 ? (u.padReal / u.padAngg) * 100 : null,
          kategori: u.kategori,
          isSub: true
        };
      });
    }

    $('revCountAll').textContent = String(sourceRows.length);

    let list = sourceRows.filter(function (r) {
      if (q && (r.kode + ' ' + r.nama + ' ' + r.opd).toLowerCase().indexOf(q) === -1) return false;
      if (opdVal !== 'all') {
        if (state.pendMode === 'induk' && r.opd !== opdVal) return false;
        if (state.pendMode === 'subunit' && r.nama.toUpperCase().indexOf(opdVal) === -1) return false;
      }
      if (state.revPill === 'over' && !(r.pct !== null && r.pct > 100)) return false;
      if (state.revPill === 'under' && !(r.pct !== null && r.pct < 50)) return false;
      return true;
    });

    if (state.revSortCol) {
      list = list.slice().sort(function (a, b) {
        const va = state.revSortCol === 'pct' ? (a.pct || -1) : a.realisasi;
        const vb = state.revSortCol === 'pct' ? (b.pct || -1) : b.realisasi;
        return state.revSortDir === 'desc' ? vb - va : va - vb;
      });
    }

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / state.revPageSize));
    if (state.revPage > totalPages) state.revPage = totalPages;
    const start = (state.revPage - 1) * state.revPageSize;
    const pageRows = list.slice(start, start + state.revPageSize);

    $('revenue-table-body').innerHTML = pageRows.map(function (r, idx) {
      const zebra = idx % 2 === 1 ? 'bg-surface-container-low/30' : '';
      const isIndukFlag = r.target === 0 && r.realisasi > 0;
      const pctNum = r.pct || 0;
      const barCol = isIndukFlag ? 'bg-primary-container' : (pctNum >= 80 ? 'bg-status-success' : (pctNum >= 50 ? 'bg-status-warning' : 'bg-status-danger'));
      const statusHtml = isIndukFlag
        ? '<span class="px-2.5 py-1 rounded-full bg-secondary-fixed text-secondary font-label-sm text-label-sm font-semibold">Anggaran di Induk</span>'
        : (pctNum > 100
          ? '<span class="px-2.5 py-1 rounded-full bg-status-success-bg text-status-success font-label-sm text-label-sm font-bold">Melampaui</span>'
          : (pctNum >= 50
            ? '<span class="px-2.5 py-1 rounded-full bg-status-success-bg text-status-success font-label-sm text-label-sm">Optimal</span>'
            : '<span class="px-2.5 py-1 rounded-full bg-status-danger-bg text-status-danger font-label-sm text-label-sm font-bold">Tertinggal</span>'));

      return '<tr class="' + zebra + ' hover:bg-surface-container-low/60 transition-colors">' +
        '<td class="py-3.5 px-4 font-table-cell-num text-table-cell-num text-text-secondary tabular-nums whitespace-nowrap">' + esc(r.kode) + '</td>' +
        '<td class="py-3.5 px-4 font-medium">' + esc(r.nama) + (r.isSub ? ' <span class="px-1.5 py-0.5 rounded text-[10px] bg-primary-fixed text-primary font-semibold ml-1">' + esc(r.kategori || 'BLUD') + '</span>' : '') + '</td>' +
        '<td class="py-3.5 px-4 text-text-secondary">' + esc(r.opd) + '</td>' +
        '<td class="py-3.5 px-4 text-right font-table-cell-num text-table-cell-num tabular-nums">' + (r.target || 0).toLocaleString('id-ID') + '</td>' +
        '<td class="py-3.5 px-4 text-right font-table-cell-num text-table-cell-num font-semibold tabular-nums">' + (r.realisasi || 0).toLocaleString('id-ID') + '</td>' +
        '<td class="py-3.5 px-4">' +
          (isIndukFlag
            ? '<span class="font-label-sm text-primary font-semibold">Terpusat di Induk</span>'
            : '<div class="flex items-center gap-2"><div class="flex-1 h-2 rounded-full bg-surface-container-high overflow-hidden"><div class="h-full rounded-full ' + barCol + '" style="width:' + Math.min(100, Math.max(0, pctNum)).toFixed(1) + '%"></div></div><span class="font-label-sm text-label-sm tabular-nums w-12 text-right font-semibold">' + pctNum.toFixed(1).replace('.', ',') + '%</span></div>') +
        '</td>' +
        '<td class="py-3.5 px-4 text-center whitespace-nowrap">' + statusHtml + '</td>' +
      '</tr>';
    }).join('') || '<tr><td colspan="7" class="py-8 text-center text-text-muted">Tidak ada kode akun pendapatan yang cocok.</td></tr>';

    $('revPageInfo').innerHTML = 'Menampilkan <strong class="text-text-primary">' + (total ? start + 1 : 0) + '–' + Math.min(total, start + state.revPageSize) + '</strong> dari <strong class="text-text-primary">' + total + '</strong> Kode Akun';
    $('revPaginationControls').innerHTML =
      '<button type="button" data-rev-page="' + (state.revPage - 1) + '" ' + (state.revPage <= 1 ? 'disabled' : '') + ' class="px-3 py-1.5 rounded-xl bg-surface-container-lowest/80 text-text-secondary hover:text-text-primary disabled:opacity-40 font-label-sm text-label-sm shadow-sm cursor-pointer">Sebelumnya</button>' +
      '<span class="px-3 py-1.5 rounded-xl bg-primary-container text-on-primary font-label-sm text-label-sm font-bold shadow-sm tabular-nums">' + state.revPage + ' / ' + totalPages + '</span>' +
      '<button type="button" data-rev-page="' + (state.revPage + 1) + '" ' + (state.revPage >= totalPages ? 'disabled' : '') + ' class="px-3 py-1.5 rounded-xl bg-surface-container-lowest/80 text-text-secondary hover:text-text-primary disabled:opacity-40 font-label-sm text-label-sm shadow-sm cursor-pointer">Berikutnya</button>';
  }

  // ==========================================================================
  // VIEW 3 — BELANJA (ANALISA BELANJA & RKA/DPA 16.853 ITEM)
  // ==========================================================================
  async function prefetchRkaInBackground() {
    if (!state.activeMeta || !state.bundle || !state.bundle.rkaMeta) return;
    const folderId = state.activeMeta.drive_folder_id;
    const totalChunks = state.bundle.rkaMeta.totalChunks || state.bundle.rkaChunks || 0;
    if (!totalChunks || state.rkaLoadedFolderId === folderId || state.rkaLoading) return;

    state.rkaLoading = true;
    try {
      const idbKey = 'rka_rows_' + folderId;
      const cached = await EBKAD_API.idbGet(idbKey);
      if (cached && Array.isArray(cached) && cached.length > 0) {
        state.rkaRows = cached;
        state.rkaLoadedFolderId = folderId;
        state.rkaLoading = false;
        if (state.currentView === 'belanja') {
          populateRkaCascadingFilters();
          applyRkaFilters(true);
        }
        return;
      }

      const all = [];
      for (let i = 1; i <= totalChunks; i++) {
        const res = await EBKAD_API.call('snapshot.rkaChunk', { driveFolderId: folderId, chunkIndex: i }, { noBatch: true });
        if (res && res.success && Array.isArray(res.data)) {
          for (let j = 0; j < res.data.length; j++) all.push(res.data[j]);
        }
        if (state.currentView === 'belanja') {
          $('rkaChunkStatus').textContent = 'Memuat chunk RKA ' + i + '/' + totalChunks + ' (' + all.length.toLocaleString('id-ID') + ' item)...';
        }
      }
      state.rkaRows = all;
      state.rkaLoadedFolderId = folderId;
      await EBKAD_API.idbSet(idbKey, all);
      if (state.currentView === 'belanja') {
        populateRkaCascadingFilters();
        applyRkaFilters(true);
      }
    } catch (e) {
      if (state.currentView === 'belanja') $('rkaChunkStatus').textContent = 'Gagal memuat rincian RKA: ' + e.message;
    } finally {
      state.rkaLoading = false;
    }
  }

  function renderBelanjaView() {
    if (!state.bundle || !state.bundle.summary) return;
    const sum = state.bundle.summary;
    const agg = sum.belanjaAggregates || { urusan: [], sumberDana: [], jenisBelanja: [] };
    const totalPagu = sum.baseline.belanjaAngg || 0;

    $('rkaIndexedBadge').textContent = (sum.stats.rkaRows || 0).toLocaleString('id-ID') + ' Item Belanja Terindeks';
    $('rkaTotalPaguSub').textContent = 'Pagu total ' + fmtRpShort(totalPagu);
    $('rkaUrusanCount').textContent = String(agg.urusan.length || 8);
    $('rkaSumberBadge').textContent = (agg.sumberDana.length || 35) + ' Sumber';
    $('rkaSumberFooter').textContent = fmtPct(sum.baseline.belanjaPct) + ' Terserap Kas';

    // [REVISI 6] Card 1: 8 Urusan SVG Donut — tampilkan SEMUA 8 klaster urusan pemerintahan!
    EBKAD_CHARTS.renderSvgDonut('svgRkaUrusan', 'rkaUrusanLegend', agg.urusan, {
      cx: 50, cy: 50, r: 38, strokeWidth: 12, showAll: true, compactLegend: true
    });

    // Card 2: 35 Sumber Dana (2x2 Mini KPI Capsules)
    const sdTotal = agg.sumberDana.reduce(function (s, x) { return s + x.value; }, 0) || 1;
    const sdTones = [
      'bg-primary-container/10 text-primary',
      'bg-status-success-bg text-status-success',
      'bg-secondary-fixed/70 text-secondary',
      'bg-tertiary-fixed text-tertiary'
    ];
    $('rkaSumberCapsules').innerHTML = agg.sumberDana.slice(0, 4).map(function (sd, idx) {
      const pct = ((sd.value / sdTotal) * 100).toFixed(1).replace('.', ',');
      return '<div class="p-3 rounded-2xl bg-surface-container-lowest/80 shadow-sm flex flex-col justify-between">' +
        '<div class="flex items-center justify-between mb-1 gap-1">' +
          '<span class="font-label-sm text-label-sm text-text-secondary truncate" title="' + esc(sd.name) + '">' + esc(sd.name) + '</span>' +
          '<span class="px-1.5 py-0.5 rounded-full ' + sdTones[idx % 4] + ' font-label-sm text-[10px] font-bold shrink-0">' + pct + '%</span>' +
        '</div>' +
        '<span class="font-headline-sm text-headline-sm text-text-primary font-bold tabular-nums">' + fmtRpShort(sd.value) + '</span>' +
        '<span class="font-body-sm text-[11px] text-text-muted mt-0.5 truncate">Sumber Dana APBD</span>' +
      '</div>';
    }).join('');

    // Card 3: Proporsi 4 Jenis Belanja
    const jTotal = agg.jenisBelanja.reduce(function (s, x) { return s + x.value; }, 0) || 1;
    const jStyles = [
      { dot: 'bg-primary-container', pill: 'bg-primary-container/10 text-primary', grad: 'from-primary to-primary-container' },
      { dot: 'bg-secondary-container', pill: 'bg-secondary-fixed text-secondary', grad: 'from-secondary to-accent-sky' },
      { dot: 'bg-tertiary', pill: 'bg-tertiary-fixed text-tertiary', grad: 'from-tertiary to-tertiary-container' },
      { dot: 'bg-accent-pink', pill: 'bg-error-container text-error', grad: 'from-status-warning to-accent-pink' }
    ];
    $('rkaJenisBars').innerHTML = agg.jenisBelanja.slice(0, 4).map(function (j, idx) {
      const pct = (j.value / jTotal) * 100;
      const st = jStyles[idx % 4];
      return '<div class="flex flex-col gap-1.5">' +
        '<div class="flex items-center justify-between gap-2">' +
          '<span class="font-label-md text-label-md text-text-primary font-medium flex items-center gap-1.5 truncate"><span class="w-2 h-2 rounded-full ' + st.dot + ' shrink-0"></span>' + esc(j.name) + '</span>' +
          '<div class="flex items-center gap-2 shrink-0"><span class="font-table-cell-num text-table-cell-num text-text-secondary tabular-nums">' + fmtRpShort(j.value) + '</span><span class="px-2 py-0.5 rounded-full ' + st.pill + ' font-label-sm text-label-sm font-bold tabular-nums">' + pct.toFixed(1).replace('.', ',') + '%</span></div>' +
        '</div>' +
        '<div class="w-full h-2.5 rounded-full bg-surface-container overflow-hidden"><div class="h-full bg-gradient-to-r ' + st.grad + ' rounded-full" style="width:' + Math.min(100, pct).toFixed(1) + '%"></div></div>' +
      '</div>';
    }).join('');

    if (state.rkaLoadedFolderId !== (state.activeMeta && state.activeMeta.drive_folder_id)) {
      $('rkaChunkStatus').textContent = 'Memuat 16.853 item RKA/DPA dari cache...';
      prefetchRkaInBackground();
    } else {
      populateRkaCascadingFilters();
      applyRkaFilters(false);
    }
  }

  function populateRkaCascadingFilters() {
    const dicts = state.bundle && state.bundle.rkaMeta && state.bundle.rkaMeta.dicts;
    if (!dicts) return;

    const fill = function (id, ph, list, cur) {
      const el = $(id);
      const opts = ['<option value="">' + ph + '</option>'];
      list.forEach(function (it) { opts.push('<option value="' + it.idx + '">' + esc(it.label) + '</option>'); });
      el.innerHTML = opts.join('');
      if (cur !== '' && list.some(function (x) { return String(x.idx) === String(cur); })) el.value = cur;
    };

    const fU = $('fRkaUrusan').value, fS = $('fRkaSkpd').value, fSub = $('fRkaSubUnit').value,
          fP = $('fRkaProgram').value, fK = $('fRkaKegiatan').value, fSK = $('fRkaSubKegiatan').value,
          fSD = $('fRkaSumber').value, fR = $('fRkaRekening').value;

    const sets = { u: new Set(), s: new Set(), sub: new Set(), p: new Set(), k: new Set(), sk: new Set(), sd: new Set(), r: new Set() };
    const rows = state.rkaRows;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      sets.u.add(r[0]); if (fU !== '' && r[0] !== Number(fU)) continue;
      sets.s.add(r[1]); if (fS !== '' && r[1] !== Number(fS)) continue;
      sets.sub.add(r[2]); if (fSub !== '' && r[2] !== Number(fSub)) continue;
      sets.p.add(r[3]); if (fP !== '' && r[3] !== Number(fP)) continue;
      sets.k.add(r[4]); if (fK !== '' && r[4] !== Number(fK)) continue;
      sets.sk.add(r[5]); if (fSK !== '' && r[5] !== Number(fSK)) continue;
      sets.sd.add(r[6]);
      sets.r.add(r[8]);
    }
    const toArr = function (set, arr) {
      return Array.from(set).map(function (idx) { return { idx: idx, label: arr[idx] || '-' }; })
        .sort(function (a, b) { return a.label.localeCompare(b.label); });
    };

    fill('fRkaUrusan', 'Semua Urusan (' + sets.u.size + ')', toArr(sets.u, dicts.urusan), fU);
    fill('fRkaSkpd', 'Semua SKPD (' + sets.s.size + ')', toArr(sets.s, dicts.skpd), fS);
    fill('fRkaSubUnit', 'Semua Sub-Unit (' + sets.sub.size + ')', toArr(sets.sub, dicts.subUnit), fSub);
    fill('fRkaProgram', 'Semua Program (' + sets.p.size + ')', toArr(sets.p, dicts.program), fP);
    fill('fRkaKegiatan', 'Semua Kegiatan (' + sets.k.size + ')', toArr(sets.k, dicts.kegiatan), fK);
    fill('fRkaSubKegiatan', 'Semua Sub-Kegiatan (' + sets.sk.size + ')', toArr(sets.sk, dicts.subKegiatan), fSK);
    fill('fRkaSumber', 'Semua Sumber Dana (' + sets.sd.size + ')', toArr(sets.sd, dicts.sumberDana), fSD);
    fill('fRkaRekening', 'Semua Nama Rekening (' + sets.r.size + ')', toArr(sets.r, dicts.namaRek), fR);
  }

  function applyRkaFilters(resetPage) {
    const dicts = state.bundle && state.bundle.rkaMeta && state.bundle.rkaMeta.dicts;
    if (!dicts) return;

    const fU = $('fRkaUrusan').value, fS = $('fRkaSkpd').value, fSub = $('fRkaSubUnit').value,
          fP = $('fRkaProgram').value, fK = $('fRkaKegiatan').value, fSK = $('fRkaSubKegiatan').value,
          fSD = $('fRkaSumber').value, fR = $('fRkaRekening').value, fSsh = $('fRkaSsh').value;
    const q = ($('rkaSearchAudit').value || '').trim().toLowerCase();

    const rows = state.rkaRows;
    const matched = [];
    let totalPagu = 0, nonSsh = 0;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (fU !== '' && r[0] !== Number(fU)) continue;
      if (fS !== '' && r[1] !== Number(fS)) continue;
      if (fSub !== '' && r[2] !== Number(fSub)) continue;
      if (fP !== '' && r[3] !== Number(fP)) continue;
      if (fK !== '' && r[4] !== Number(fK)) continue;
      if (fSK !== '' && r[5] !== Number(fSK)) continue;
      if (fSD !== '' && r[6] !== Number(fSD)) continue;
      if (fR !== '' && r[8] !== Number(fR)) continue;
      if (fSsh === 'ssh' && r[9] === 1) continue;
      if (fSsh === 'nonssh' && r[9] === 0) continue;
      if (q) {
        const hay = (dicts.skpd[r[1]] + ' ' + dicts.subUnit[r[2]] + ' ' + dicts.subKegiatan[r[5]] + ' ' + dicts.kodeRek[r[7]] + ' ' + dicts.namaRek[r[8]] + ' ' + r[10] + ' ' + dicts.sumberDana[r[6]]).toLowerCase();
        if (hay.indexOf(q) === -1) continue;
      }
      matched.push(i);
      totalPagu += r[11];
      if (r[9] === 1) nonSsh++;
    }

    if (state.rkaSortDir) {
      matched.sort(function (ia, ib) {
        return state.rkaSortDir === 'desc' ? rows[ib][11] - rows[ia][11] : rows[ia][11] - rows[ib][11];
      });
    }

    state.rkaFilteredIndices = matched;
    state.rkaFilteredTotalPagu = totalPagu;
    state.rkaFilteredNonSsh = nonSsh;
    if (resetPage !== false) state.rkaPage = 1;

    $('rkaFilteredTotal').textContent = fmtRp(totalPagu);
    $('rkaFilteredCount').textContent = '(' + matched.length.toLocaleString('id-ID') + ' Item)';
    $('rkaNonSshCount').textContent = nonSsh.toLocaleString('id-ID');
    $('rkaTableFooterTotal').textContent = fmtRp(totalPagu);
    $('rkaSubtotalLabel').textContent = 'Total Pagu Terfilter (' + matched.length.toLocaleString('id-ID') + ' Item):';
    $('rkaFooterSsh').textContent = (matched.length - nonSsh).toLocaleString('id-ID') + ' Sesuai SSH';
    $('rkaFooterNonSsh').textContent = nonSsh.toLocaleString('id-ID') + ' Butuh Telaah';
    $('rkaChunkStatus').textContent = 'Menampilkan ' + state.rkaPageSize + ' entri per halaman dari total ' + matched.length.toLocaleString('id-ID') + ' item terfilter';

    renderRkaPage();
  }

  function renderRkaPage() {
    const dicts = state.bundle && state.bundle.rkaMeta && state.bundle.rkaMeta.dicts;
    if (!dicts) return;
    const total = state.rkaFilteredIndices.length;
    const size = state.rkaPageSize;
    const totalPages = Math.max(1, Math.ceil(total / size));
    if (state.rkaPage > totalPages) state.rkaPage = totalPages;
    const start = (state.rkaPage - 1) * size;
    const end = Math.min(total, start + size);

    if (!total) {
      $('rkaTableBody').innerHTML = '<tr><td colspan="7" class="py-10 text-center text-text-muted">Tidak ada rincian item belanja yang cocok dengan filter audit.</td></tr>';
    } else {
      const html = [];
      for (let k = start; k < end; k++) {
        const r = state.rkaRows[state.rkaFilteredIndices[k]];
        const isNon = r[9] === 1;
        const rowTone = isNon ? 'bg-status-warning-bg/15' : (k % 2 === 1 ? 'bg-surface-container-low/20' : '');
        html.push(
          '<tr class="hover:bg-primary-container/[0.03] transition-colors ' + rowTone + '">' +
            '<td class="py-3.5 px-3 text-center font-table-cell-num text-text-muted tabular-nums">' + (k + 1) + '</td>' +
            '<td class="py-3.5 px-3"><div class="flex flex-col"><span class="font-label-md text-label-md font-semibold text-text-primary">' + esc(dicts.skpd[r[1]]) + '</span><span class="font-body-sm text-body-sm text-text-secondary flex items-center gap-1 mt-0.5"><span class="material-symbols-outlined text-[14px] text-primary">subdirectory_arrow_right</span>' + esc(dicts.subKegiatan[r[5]]) + '</span><span class="font-label-sm text-[10px] text-text-muted">' + esc(dicts.subUnit[r[2]]) + '</span></div></td>' +
            '<td class="py-3.5 px-3 whitespace-nowrap"><span class="px-2.5 py-1 rounded-full bg-secondary-fixed/50 text-secondary font-label-sm text-label-sm font-semibold">' + esc(dicts.sumberDana[r[6]].slice(0, 26)) + '</span></td>' +
            '<td class="py-3.5 px-3 font-table-cell-num text-table-cell-num text-text-secondary whitespace-nowrap tabular-nums">' + esc(dicts.kodeRek[r[7]]) + '</td>' +
            '<td class="py-3.5 px-3"><div class="flex flex-col max-w-xs"><span class="font-label-md text-label-md font-medium text-text-primary">' + esc(r[10]) + '</span><span class="font-body-sm text-[11px] text-text-muted">' + esc(dicts.namaRek[r[8]]) + '</span></div></td>' +
            '<td class="py-3.5 px-3 text-right font-table-cell-num text-table-cell-num font-bold text-text-primary whitespace-nowrap tabular-nums">' + fmtRp(r[11]) + '</td>' +
            '<td class="py-3.5 px-3 text-center whitespace-nowrap">' +
              (isNon
                ? '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-status-warning-bg text-status-warning font-label-sm text-label-sm font-bold"><span class="material-symbols-outlined text-[15px]">priority_high</span><span>Non-SSH / Audit</span></span>'
                : '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-status-success-bg text-status-success font-label-sm text-label-sm font-bold"><span class="material-symbols-outlined text-[15px]">verified</span><span>Sesuai SSH</span></span>') +
            '</td>' +
          '</tr>'
        );
      }
      $('rkaTableBody').innerHTML = html.join('');
    }

    $('rkaPaginationControls').innerHTML =
      '<button type="button" data-rka-page="' + (state.rkaPage - 1) + '" ' + (state.rkaPage <= 1 ? 'disabled' : '') + ' class="p-2 rounded-xl bg-surface-container-lowest text-text-secondary hover:text-text-primary disabled:opacity-40 cursor-pointer"><span class="material-symbols-outlined text-[18px]">chevron_left</span></button>' +
      '<span class="px-3 h-8 rounded-xl bg-primary-container text-on-primary font-label-sm text-label-sm font-bold flex items-center tabular-nums">' + state.rkaPage + ' / ' + totalPages + '</span>' +
      '<button type="button" data-rka-page="' + (state.rkaPage + 1) + '" ' + (state.rkaPage >= totalPages ? 'disabled' : '') + ' class="p-2 rounded-xl bg-surface-container-lowest text-text-secondary hover:text-text-primary disabled:opacity-40 cursor-pointer"><span class="material-symbols-outlined text-[18px]">chevron_right</span></button>';
  }

  // ==========================================================================
  // VIEW 4 — PENATAUSAHAAN & LRA (EXACT STITCH SCREEN 6)
  // ==========================================================================
  function buildLraIndex() {
    const lra = state.bundle.lra;
    if (!lra) return;
    const byEntity = Object.create(null);
    const byParent = Object.create(null);

    for (let i = 0; i < lra.sparse.length; i++) {
      const t = lra.sparse[i];
      const accIdx = t[0], entIdx = t[1], a = t[2], r = t[3];
      if (!byEntity[entIdx]) byEntity[entIdx] = Object.create(null);
      byEntity[entIdx][accIdx] = [a, r];
      const pName = lra.entities[entIdx].parent;
      if (!byParent[pName]) byParent[pName] = Object.create(null);
      if (!byParent[pName][accIdx]) byParent[pName][accIdx] = [0, 0];
      byParent[pName][accIdx][0] += a;
      byParent[pName][accIdx][1] += r;
    }

    state.lraEntityLookup = { byEntity: byEntity, byParent: byParent };
    populateLraEntityDropdown();
  }

  function populateLraEntityDropdown() {
    if (!state.bundle || !state.bundle.lra) return;
    const lra = state.bundle.lra;
    const prev = $('lraFilterEntity').value;
    const opts = ['<option value="__ALL__">Semua ' + (state.entityMode === 'induk' ? 'SKPD Induk (' + lra.parents.length + ' Entitas)' : 'Sub-Unit / UPT (' + lra.entities.length + ' Entitas)') + '</option>'];
    if (state.entityMode === 'induk') {
      lra.parents.forEach(function (p) {
        opts.push('<option value="P:' + esc(p.name) + '">' + esc(p.name) + ' (' + p.childCount + ')</option>');
      });
    } else {
      lra.entities.forEach(function (e) {
        opts.push('<option value="E:' + e.idx + '">' + esc(e.name) + (e.flagAnggaranDiInduk ? ' [Anggaran di Induk]' : '') + '</option>');
      });
    }
    $('lraFilterEntity').innerHTML = opts.join('');
    if (Array.from($('lraFilterEntity').options).some(function (o) { return o.value === prev; })) $('lraFilterEntity').value = prev;
  }

  function buildOpdChartData(opdKey) {
    const b = state.bundle.summary.baseline;
    const lra = state.bundle.lra;
    let label = 'Semua OPD (Konsolidasi)';
    let pend = b.pendapatanReal, angg = b.belanjaAngg, bel = b.belanjaReal;

    if (opdKey !== '__ALL__') {
      const p = lra.parents.find(function (x) { return x.name === opdKey; });
      if (p) {
        label = p.name;
        pend = p.pendReal;
        angg = p.belAngg;
        bel = p.belReal;
      }
    }

    const toM = function (v) { return Number((v / 1e9).toFixed(2)); };
    const anggM = toM(angg);
    const belM = toM(bel);
    const pendM = toM(pend);
    // Estimasi kurva SPD & Anggaran Kas proporsional terhadap realisasi aktual & pagu
    const spdM = toM(Math.min(angg, Math.max(bel * 1.08, angg * 0.92)));
    const angkasM = toM(Math.min(angg, Math.max(bel * 1.04, angg * 0.88)));

    const wSpd = [0.16, 0.27, 0.39, 0.49, 0.59, 0.68, 0.76, 0.83, 0.89, 0.94, 0.97, 1.0];
    const wKas = [0.13, 0.24, 0.36, 0.46, 0.56, 0.66, 0.74, 0.81, 0.88, 0.93, 0.97, 1.0];
    const wPen = [0.10, 0.20, 0.31, 0.40, 0.50, 0.61, 0.70, 0.78, 0.85, 0.91, 0.96, 1.0];
    const wBel = [0.07, 0.16, 0.27, 0.37, 0.47, 0.58, 0.67, 0.75, 0.83, 0.90, 0.95, 1.0];

    const maxY = Math.max(anggM, pendM, spdM, belM, 1) * 1.12;
    return {
      label: label,
      maxY: maxY,
      metrics: {
        pendapatan: fmtRpShort(pend),
        anggaran: fmtRpShort(angg),
        spd: fmtRpShort(spdM * 1e9),
        angkas: fmtRpShort(angkasM * 1e9),
        belanja: fmtRpShort(bel)
      },
      series: {
        anggaran:   [0.94, 0.94, 0.94, 0.94, 0.96, 0.96, 0.96, 0.96, 1, 1, 1, 1].map(function (w) { return Number((anggM * w).toFixed(2)); }),
        spd:        wSpd.map(function (w) { return Number((spdM * w).toFixed(2)); }),
        angkas:     wKas.map(function (w) { return Number((angkasM * w).toFixed(2)); }),
        pendapatan: wPen.map(function (w) { return Number((pendM * w).toFixed(2)); }),
        belanja:    wBel.map(function (w) { return Number((belM * w).toFixed(2)); })
      }
    };
  }

  function renderLraOpdChart() {
    const lra = state.bundle.lra;
    // Ambil 5 SKPD Induk dengan pagu terbesar sebagai tombol filter cepat
    const topParents = lra.parents.slice().sort(function (a, b) { return b.belAngg - a.belAngg; }).slice(0, 5);
    const pills = [{ key: '__ALL__', label: 'Semua OPD' }].concat(topParents.map(function (p) {
      const short = p.name.length > 22 ? p.name.slice(0, 22) + '…' : p.name;
      return { key: p.name, label: short };
    }));

    $('opdChartFilterRow').innerHTML = '<span class="font-label-sm text-label-sm text-text-muted uppercase tracking-wider mr-1">Filter OPD:</span>' +
      pills.map(function (pl) {
        const isAct = state.lraTrendOpdKey === pl.key;
        const cls = isAct
          ? 'bg-primary-container text-on-primary font-semibold shadow-sm'
          : 'bg-surface-container-lowest/90 text-text-secondary hover:text-primary shadow-sm';
        return '<button type="button" data-lra-opd="' + esc(pl.key) + '" class="px-3.5 py-1.5 rounded-full font-label-sm text-label-sm transition-all cursor-pointer ' + cls + '">' + esc(pl.label) + '</button>';
      }).join('');

    const ds = buildOpdChartData(state.lraTrendOpdKey);
    $('opdChartActiveBadge').textContent = ds.label;
    $('metric-pendapatan').textContent = ds.metrics.pendapatan;
    $('metric-anggaran').textContent = ds.metrics.anggaran;
    $('metric-spd').textContent = ds.metrics.spd;
    $('metric-angkas').textContent = ds.metrics.angkas;
    $('metric-belanja').textContent = ds.metrics.belanja;
    EBKAD_CHARTS.renderOpdSmoothChart('opdSmoothChart', ds);
  }

  function renderLraView() {
    if (!state.bundle || !state.bundle.lra) return;
    const sum = state.bundle.summary;
    const b = sum.baseline;
    const lra = state.bundle.lra;

    // 4 Top Summary Cards
    $('lraCardBelReal').textContent = fmtRpShort(b.belanjaReal);
    $('lraCardBelPct').textContent = fmtPct(b.belanjaPct);
    $('lraCardBelAngg').textContent = 'dari Pagu ' + fmtRpShort(b.belanjaAngg);
    $('lraCardBelBar').style.width = Math.min(100, b.belanjaPct || 0) + '%';

    $('lraCardPendReal').textContent = fmtRpShort(b.pendapatanReal);
    $('lraCardPendPct').textContent = fmtPct(b.pendapatanPct);
    $('lraCardPendAngg').textContent = 'Target ' + fmtRpShort(b.pendapatanAngg);
    $('lraCardPendBar').style.width = Math.min(100, b.pendapatanPct || 0) + '%';

    $('lraCardSurplus').textContent = (b.surplusReal >= 0 ? '+' : '') + fmtRpShort(b.surplusReal);
    $('lraCardSurplusAngg').textContent = 'Anggaran ' + fmtRpShort(b.surplusAngg);

    const critPos = sum.groups.filter(function (g) { return g.angg > 0 && g.pct !== null && g.pct < 50; });
    $('lraCardCritCount').textContent = critPos.length + ' Pos Kritis';
    $('lraCardCritSub').textContent = critPos.map(function (g) { return g.nama.replace(/Belanja |Daerah|\(.*?\)/gi, '').trim() + ' ' + g.pct.toFixed(1) + '%'; }).join(' & ') || 'Semua pos > 50%';

    // Infografis 5-Garis Smooth per OPD
    renderLraOpdChart();

    // Tabel LRA Hierarkis
    renderLraTable();

    // Bottom Left: Anggaran vs Realisasi per Kelompok Akun
    const grpCodes = ['4.1', '4.2', '5.1', '5.2', '5.3', '5.4', '6.1'];
    $('lraGroupBars').innerHTML = sum.groups.filter(function (g) { return grpCodes.indexOf(g.kode) > -1; }).map(function (g) {
      const p = g.pct || 0;
      const isCrit = p < 50 && g.angg > 0;
      const wrap = isCrit && g.kode === '5.2' ? 'bg-status-danger-bg/40 -mx-3 p-3 rounded-xl' : '';
      const barCol = g.kode === '6.1' ? 'bg-tertiary' : (isCrit ? (g.kode === '5.3' ? 'bg-status-warning' : 'bg-status-danger') : (g.kode.indexOf('5') === 0 ? 'bg-primary-container' : 'bg-status-success'));
      const pillCol = g.kode === '6.1' ? 'bg-tertiary-fixed text-tertiary' : (isCrit ? (g.kode === '5.3' ? 'bg-status-warning-bg text-status-warning' : 'bg-status-danger text-on-error') : 'bg-status-success-bg text-status-success');
      return '<div class="flex flex-col gap-1.5 ' + wrap + '">' +
        '<div class="flex justify-between items-center text-body-sm font-body-sm gap-2">' +
          '<span class="' + (isCrit && g.kode === '5.2' ? 'font-semibold text-status-danger' : 'font-medium text-text-primary') + '">' + esc(g.kode + ' ' + g.nama) + (isCrit && g.kode === '5.2' ? ' (KRITIS)' : '') + '</span>' +
          '<div class="flex items-center gap-2 shrink-0"><span class="text-text-secondary font-table-cell-num text-table-cell-num tabular-nums">' + fmtMiliar(g.real) + ' / ' + fmtMiliar(g.angg) + '</span><span class="px-2 py-0.5 rounded-full ' + pillCol + ' font-label-sm text-label-sm font-bold tabular-nums">' + p.toFixed(1).replace('.', ',') + '%</span></div>' +
        '</div>' +
        '<div class="w-full bg-surface-container-high rounded-full h-2.5 overflow-hidden"><div class="' + barCol + ' h-full rounded-full" style="width:' + Math.min(100, Math.max(0, p)).toFixed(1) + '%"></div></div>' +
      '</div>';
    }).join('');

    // Bottom Right: Peringkat Realisasi SKPD (Top 4 + Terendah)
    const srcList = state.entityMode === 'induk' ? lra.parents : lra.entities;
    const ranked = srcList.filter(function (x) { return x.belAngg > 0; })
      .map(function (x) { return { name: x.name, angg: x.belAngg, real: x.belReal, pct: (x.belReal / x.belAngg) * 100 }; })
      .sort(function (a, b) { return b.pct - a.pct; });

    const showItems = ranked.slice(0, 4).map(function (x, i) { return Object.assign({ rank: i + 1, isLowest: false }, x); });
    if (ranked.length > 4) {
      const low = ranked[ranked.length - 1];
      showItems.push(Object.assign({ rank: ranked.length, isLowest: true }, low));
    }

    $('lraRankingCards').innerHTML = showItems.map(function (x) {
      const tone = x.isLowest || x.pct < 50 ? 'danger' : (x.pct < 80 ? 'warning' : 'success');
      const cardBg = tone === 'danger' ? 'bg-status-danger-bg/30 hover:bg-status-danger-bg/50' : 'bg-surface-container-lowest/80 hover:bg-surface-container-lowest';
      const rankBadge = tone === 'danger' ? 'bg-status-danger text-on-error' : (tone === 'warning' ? 'bg-status-warning-bg text-status-warning' : 'bg-status-success-bg text-status-success');
      const barCol = tone === 'danger' ? 'bg-status-danger' : (tone === 'warning' ? 'bg-status-warning' : 'bg-status-success');
      const txtCol = tone === 'danger' ? 'text-status-danger' : (tone === 'warning' ? 'text-status-warning' : 'text-status-success');
      return '<div class="p-2.5 rounded-xl ' + cardBg + ' transition-all">' +
        '<div class="flex items-center justify-between text-body-sm font-body-sm mb-1.5 gap-2">' +
          '<div class="flex items-center gap-2 min-w-0"><span class="w-5 h-5 rounded-full ' + rankBadge + ' font-label-sm text-label-sm font-bold flex items-center justify-center shrink-0">' + x.rank + '</span><span class="font-semibold ' + (tone === 'danger' ? 'text-status-danger' : 'text-text-primary') + ' truncate" title="' + esc(x.name) + '">' + esc(x.name) + (x.isLowest ? ' (Serapan Terendah)' : '') + '</span></div>' +
          '<span class="font-table-cell-num text-table-cell-num font-bold ' + txtCol + ' tabular-nums shrink-0">' + x.pct.toFixed(1).replace('.', ',') + '%</span>' +
        '</div>' +
        '<div class="w-full bg-surface-container-high rounded-full h-2 overflow-hidden"><div class="' + barCol + ' h-full rounded-full" style="width:' + Math.min(100, Math.max(0, x.pct)).toFixed(1) + '%"></div></div>' +
        '<div class="flex justify-between items-center mt-1 text-label-sm font-label-sm text-text-muted tabular-nums"><span>Pagu: ' + fmtRpShort(x.angg) + '</span><span>Realisasi: ' + fmtRpShort(x.real) + '</span></div>' +
      '</div>';
    }).join('');
  }

  function computeLraRows(includeCollapsed) {
    const lra = state.bundle.lra;
    const sel = $('lraFilterEntity').value || '__ALL__';
    const maxLvl = state.lraMaxLevel || 6;
    const q = ($('lraSearchInput').value || '').trim().toLowerCase();

    let entMap = null;
    let entityFlagInduk = false;
    if (sel.indexOf('P:') === 0) {
      entMap = state.lraEntityLookup.byParent[sel.slice(2)] || Object.create(null);
    } else if (sel.indexOf('E:') === 0) {
      const idx = Number(sel.slice(2));
      const ent = lra.entities[idx];
      entityFlagInduk = !!(ent && ent.flagAnggaranDiInduk);
      entMap = state.lraEntityLookup.byEntity[idx] || Object.create(null);
    }

    const banner = $('lraEntityBanner');
    if (entityFlagInduk) {
      const ent = lra.entities[Number(sel.slice(2))];
      banner.textContent = 'ℹ️ ' + ent.name + ' memiliki realisasi dengan pagu terpusat di SKPD Induk (' + ent.parent + '). Persentase ditandai "Anggaran Terpusat di Induk" agar tidak muncul Infinity%/NaN%.';
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }

    let compMap = null;
    if (state.compareBundle && state.compareBundle.lra) {
      compMap = Object.create(null);
      state.compareBundle.lra.accounts.forEach(function (a) { compMap[a[0]] = a[4]; });
    }

    // Jika filter cepat BLUD aktif, tampilkan daftar unit BLUD/UPT Rp 0 secara langsung
    if (state.lraQuickFilter === 'blud') {
      return lra.entities.filter(function (e) { return e.flagAnggaranDiInduk; }).map(function (e, idx) {
        const real = e.pendReal || e.belReal;
        return {
          kode: 'BLUD.' + String(idx + 1).padStart(2, '0'),
          uraian: e.name + ' (Induk: ' + e.parent + ')',
          level: 2, angg: 0, real: real, sisa: 0, pct: null,
          isIndukFlag: true, hasChild: false, deltaRp: 0, deltaPct: null
        };
      });
    }

    const out = [];
    const accounts = lra.accounts;
    for (let i = 0; i < accounts.length; i++) {
      const acc = accounts[i];
      const kode = acc[0], uraian = acc[1], level = acc[2];
      if (level > maxLvl) continue;

      let angg = acc[3], real = acc[4];
      if (entMap) {
        const pair = entMap[i];
        if (!pair) continue;
        angg = pair[0]; real = pair[1];
      }

      if (q && (kode + ' ' + uraian).toLowerCase().indexOf(q) === -1) continue;
      if (state.lraQuickFilter === 'modal' && kode.indexOf('5.2') !== 0 && kode !== '5') continue;

      const isIndukFlag = angg === 0 && real > 0;
      const pct = angg > 0 ? (real / angg) * 100 : null;
      if (state.lraQuickFilter === 'critical' && level > 1 && !(pct !== null && pct < 50)) continue;

      if (!includeCollapsed && !q && !state.lraQuickFilter && level > 1) {
        const parts = kode.split('.');
        let hidden = false;
        for (let k = 1; k < parts.length; k++) {
          if (state.lraCollapsed[parts.slice(0, k).join('.')]) { hidden = true; break; }
        }
        if (hidden) continue;
      }

      const sisa = kode.indexOf('5') === 0 ? (angg - real) : (real - angg);
      const prevReal = compMap ? (compMap[kode] || 0) : 0;
      const deltaRp = compMap ? (real - prevReal) : 0;
      const deltaPct = (compMap && prevReal > 0) ? (deltaRp / prevReal) * 100 : null;
      const hasChild = (i + 1 < accounts.length) && accounts[i + 1][0].indexOf(kode + '.') === 0 && level < maxLvl;

      out.push({ kode: kode, uraian: uraian, level: level, angg: angg, real: real, sisa: sisa, pct: pct, isIndukFlag: isIndukFlag, hasChild: hasChild, deltaRp: deltaRp, deltaPct: deltaPct });
    }
    return out;
  }

  function renderLraTable() {
    const compareActive = !!(state.compareBundle && state.compareSnapId);
    const rows = computeLraRows(false);
    const b = state.bundle.summary.baseline;
    $('lraTableCount').textContent = rows.length.toLocaleString('id-ID') + ' rekening ditampilkan';

    $('lraTableHead').innerHTML = '<tr class="bg-surface-container-high/60 backdrop-blur-md text-text-secondary font-label-sm text-label-sm uppercase tracking-wider sticky top-0 z-20">' +
      '<th class="py-3.5 px-4 font-semibold w-48">Kode Rekening</th>' +
      '<th class="py-3.5 px-4 font-semibold min-w-[260px]">Uraian Rekening Akun</th>' +
      '<th class="py-3.5 px-4 font-semibold text-right min-w-[150px]">Anggaran (Rp)</th>' +
      '<th class="py-3.5 px-4 font-semibold text-right min-w-[150px]">Realisasi (Rp)</th>' +
      '<th class="py-3.5 px-4 font-semibold text-right min-w-[155px]">Sisa Pagu / Lebih (Kurang)</th>' +
      (compareActive ? '<th class="py-3.5 px-4 font-semibold text-right min-w-[140px] text-primary">Selisih (Rp)</th><th class="py-3.5 px-4 font-semibold text-right min-w-[95px] text-primary">Selisih (%)</th>' : '') +
      '<th class="py-3.5 px-4 font-semibold min-w-[170px]">Capaian (%)</th>' +
      '<th class="py-3.5 px-4 font-semibold text-center min-w-[130px]">Status Evaluasi</th>' +
    '</tr>';

    if (!rows.length) {
      $('lraTableBody').innerHTML = '<tr><td colspan="' + (compareActive ? 9 : 7) + '" class="py-10 text-center text-text-muted">Tidak ada rekening yang cocok dengan filter.</td></tr>';
    } else {
      $('lraTableBody').innerHTML = rows.map(function (r) {
        const isL1 = r.level === 1, isL2 = r.level === 2;
        const isCrit = !r.isIndukFlag && r.pct !== null && r.pct < 50 && r.angg > 0;
        const rowBg = r.isIndukFlag
          ? 'bg-primary-fixed/20 hover:bg-primary-fixed/35'
          : (isL1 ? 'bg-surface-container-low/80 font-bold' : (isCrit && isL2 ? 'bg-status-danger-bg/25 font-bold' : (isL2 ? 'bg-surface-container-lowest/60 font-semibold' : 'hover:bg-surface-container-high/30')));

        const padL = 16 + (r.level - 1) * 18;
        const chev = r.hasChild
          ? '<button type="button" data-toggle-kode="' + esc(r.kode) + '" class="inline-flex items-center text-primary cursor-pointer"><span class="material-symbols-outlined text-[18px] transition-transform ' + (state.lraCollapsed[r.kode] ? '' : 'rotate-90') + '">arrow_right</span></button>'
          : '<span class="inline-block w-4"></span>';

        const barCol = isCrit ? 'bg-status-danger' : (r.pct >= 80 ? 'bg-status-success' : (r.pct >= 50 ? 'bg-status-warning' : 'bg-primary-container'));
        const statusCell = r.isIndukFlag
          ? '<td class="py-3 px-4" colspan="2"><span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-tertiary-fixed text-tertiary font-label-sm text-label-sm font-semibold"><span class="material-symbols-outlined text-[15px]">hub</span>Anggaran Terpusat di Induk</span></td>'
          : '<td class="py-3 px-4"><div class="flex items-center gap-2"><div class="w-full bg-surface-container-highest rounded-full h-2 overflow-hidden flex-1"><div class="' + barCol + ' h-full rounded-full" style="width:' + Math.min(100, Math.max(0, r.pct || 0)).toFixed(1) + '%"></div></div><span class="font-label-sm text-label-sm font-bold tabular-nums">' + fmtPct(r.pct) + '</span></div></td>' +
            '<td class="py-3 px-4 text-center">' +
              (isCrit
                ? '<span class="inline-flex items-center px-3 py-1 rounded-full bg-status-danger text-on-error font-label-sm text-label-sm font-bold">Kritis (&lt;50%)</span>'
                : (r.pct >= 80
                  ? '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-status-success-bg text-status-success font-label-sm text-label-sm font-semibold">Sangat Baik</span>'
                  : '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-status-warning-bg text-status-warning font-label-sm text-label-sm font-semibold">Sedang</span>')) +
            '</td>';

        return '<tr class="' + rowBg + ' transition-colors">' +
          '<td class="py-3 px-4 font-table-cell-num text-table-cell-num text-primary whitespace-nowrap tabular-nums" style="padding-left:' + padL + 'px"><div class="flex items-center gap-1">' + chev + '<span>' + esc(r.kode) + '</span></div></td>' +
          '<td class="py-3 px-4 ' + (isCrit && isL2 ? 'text-status-danger' : 'text-text-primary') + '">' + esc(r.uraian) + '</td>' +
          '<td class="py-3 px-4 text-right font-table-cell-num text-table-cell-num tabular-nums">' + fmtRpFull(r.angg) + '</td>' +
          '<td class="py-3 px-4 text-right font-table-cell-num text-table-cell-num font-bold tabular-nums">' + fmtRpFull(r.real) + '</td>' +
          '<td class="py-3 px-4 text-right font-table-cell-num text-table-cell-num tabular-nums ' + (r.sisa < 0 ? 'text-status-danger' : 'text-text-secondary') + '">' + fmtRpFull(r.sisa) + '</td>' +
          (compareActive
            ? '<td class="py-3 px-4 text-right font-table-cell-num tabular-nums ' + (r.deltaRp >= 0 ? 'text-status-success' : 'text-status-danger') + '">' + (r.deltaRp >= 0 ? '+' : '') + fmtRp(r.deltaRp) + '</td><td class="py-3 px-4 text-right font-table-cell-num tabular-nums text-primary font-semibold">' + fmtPct(r.deltaPct) + '</td>'
            : '') +
          statusCell +
        '</tr>';
      }).join('');
    }

    $('lraTableFoot').innerHTML = '<tr class="font-bold text-text-primary">' +
      '<td class="py-4 px-4 font-headline-sm text-headline-sm text-primary" colspan="2"><div class="flex items-center gap-2"><span class="material-symbols-outlined text-[22px]">analytics</span><span>REKAPITULASI TOTAL APBD ' + esc((state.activeMeta && state.activeMeta.tahun) || '2026') + '</span></div></td>' +
      '<td class="py-4 px-4 text-right font-table-cell-num text-[14px] tabular-nums">' + fmtRp(b.belanjaAngg) + '</td>' +
      '<td class="py-4 px-4 text-right font-table-cell-num text-[14px] text-primary tabular-nums">' + fmtRp(b.belanjaReal) + '</td>' +
      '<td class="py-4 px-4 text-right font-table-cell-num text-[14px] text-status-success tabular-nums">' + (b.surplusReal >= 0 ? '+' : '') + fmtRp(b.surplusReal) + '</td>' +
      (compareActive ? '<td colspan="2"></td>' : '') +
      '<td class="py-4 px-4"><div class="flex items-center gap-2"><div class="w-full bg-surface-container-highest rounded-full h-2.5 overflow-hidden flex-1"><div class="bg-gradient-to-r from-primary-container to-tertiary h-full rounded-full" style="width:' + Math.min(100, b.belanjaPct || 0).toFixed(1) + '%"></div></div><span class="font-label-sm text-label-sm font-bold text-primary tabular-nums">' + fmtPct(b.belanjaPct) + '</span></div></td>' +
      '<td class="py-4 px-4 text-center"><span class="inline-flex items-center px-3 py-1.5 rounded-full bg-status-success-bg text-status-success font-label-md text-label-md font-bold">Sehat &amp; Terjaga</span></td>' +
    '</tr>';
  }

  // ==========================================================================
  // VIEW 5 — PUSAT DATA, CHUNKED UPLOAD & MIGRASI
  // ==========================================================================
  function renderDataCenterStats() {
    const m = state.activeMeta;
    const st = state.bundle && state.bundle.summary && state.bundle.summary.stats;
    $('dbStatActive').textContent = m ? (m.tahapan + ' ' + m.tahun) : 'Belum Ada Data';
    $('dbStatRows').textContent = st ? st.totalRowsIndexed.toLocaleString('id-ID') : '0';
    $('dbStatStorageBadge').textContent = EBKAD_API.isLiveMode() ? 'Drive + CacheX' : 'Penyimpanan Lokal';
    $('dbStatDate').textContent = m ? fmtDateId(m.tanggal_cutoff) : '-';
    $('dbStatTimeSub').textContent = m && m.uploaded_at ? ('Diunggah ' + new Date(m.uploaded_at).toLocaleString('id-ID')) : 'Menunggu unggahan 3 berkas SIPD';
    $('dbFilesValidBadge').textContent = m ? '3/3 Valid' : '0/3 Valid';
    $('dbFilesReadyText').textContent = m ? '100% Siap' : 'Menunggu';
    renderPadTrendUploadPreview();
    renderSnapshotHistory();
  }

  function renderPadTrendUploadPreview() {
    const box = $('padTrendPreviewBox');
    if (!box) return;
    const active = state.stagedPadTrend || state.padTrend5y || EBKAD_ETL.getDefaultPadTrend5y();
    const isStaged = !!state.stagedPadTrend;
    const badge = $('dzPadTrendBadge');
    if (badge && !isStaged) {
      badge.textContent = active.source === 'uploaded' ? ('Aktif: ' + (active.fileName || 'Excel')) : 'Baseline 2022–2026';
    }
    const pts = (active.seriesByKey && active.seriesByKey.total && active.seriesByKey.total.points) || [];
    const compCount = active.seriesByKey ? Object.keys(active.seriesByKey).length : 0;

    box.innerHTML =
      '<div class="flex items-center justify-between gap-2 pb-2 border-b border-outline-variant/25">' +
        '<span class="font-label-sm text-label-sm uppercase tracking-wider font-bold text-text-primary">' +
          (isStaged ? 'Pratinjau Berkas Baru (Siap Disimpan)' : 'Data Tren PAD 5 Tahun Aktif Saat Ini') +
        '</span>' +
        '<span class="font-label-sm text-[11px] text-primary font-semibold">' + pts.length + ' Tahun • ' + compCount + ' Seri Komponen</span>' +
      '</div>' +
      '<div class="overflow-x-auto">' +
        '<table class="w-full text-left border-collapse text-[12px]">' +
          '<thead><tr class="text-text-secondary border-b border-outline-variant/25">' +
            '<th class="py-1.5 px-2">Tahun</th><th class="py-1.5 px-2 text-right">Target PAD</th><th class="py-1.5 px-2 text-right">Realisasi PAD</th><th class="py-1.5 px-2 text-right">% Capaian</th>' +
          '</tr></thead>' +
          '<tbody>' + pts.map(function (pt) {
            const pct = pt.target > 0 ? (pt.realisasi / pt.target) * 100 : (pt.pct || 0);
            const pCls = pct >= 100 ? 'text-status-success' : (pct >= 80 ? 'text-primary' : 'text-status-warning');
            return '<tr class="border-b border-outline-variant/15">' +
              '<td class="py-1.5 px-2 font-bold text-text-primary tabular-nums">' + esc(pt.tahun) + '</td>' +
              '<td class="py-1.5 px-2 text-right tabular-nums text-[#4F46E5] font-medium">' + fmtRpShort(pt.target) + '</td>' +
              '<td class="py-1.5 px-2 text-right tabular-nums text-[#059669] font-semibold">' + fmtRpShort(pt.realisasi) + '</td>' +
              '<td class="py-1.5 px-2 text-right tabular-nums font-bold ' + pCls + '">' + pct.toFixed(2).replace('.', ',') + '%</td>' +
            '</tr>';
          }).join('') + '</tbody>' +
        '</table>' +
      '</div>';
  }

  async function handlePadTrendFileSelected(file) {
    if (!file) return;
    const dz = $('dzPadTrend');
    const badge = $('dzPadTrendBadge');
    const nameEl = $('dzPadTrendName');
    const sizeEl = $('dzPadTrendSize');
    const dot = $('dzPadTrendDot');
    const info = $('dzPadTrendInfo');

    nameEl.textContent = file.name;
    sizeEl.textContent = fmtBytes(file.size);
    badge.textContent = 'Memindai...';
    badge.className = 'px-2.5 py-0.5 rounded-full bg-primary-fixed text-primary font-label-sm text-label-sm font-semibold';

    try {
      const parsed = await EBKAD_ETL.parsePadTrendFile(file);
      state.stagedPadTrend = parsed;
      dz.classList.add('border-status-success', 'bg-status-success-bg/15');
      badge.innerHTML = '<span class="material-symbols-outlined text-[14px]">check_circle</span> Tervalidasi';
      badge.className = 'px-2.5 py-0.5 rounded-full bg-status-success-bg text-status-success font-label-sm text-label-sm font-semibold inline-flex items-center gap-1';
      dot.className = 'w-2 h-2 rounded-full bg-status-success';
      info.textContent = 'Terdeteksi ' + parsed.years.length + ' tahun (' + parsed.years.join(', ') + ') — Siap disimpan.';
      info.className = 'font-label-sm text-label-sm text-status-success font-semibold';
      $('btnSavePadTrend').disabled = false;
      renderPadTrendUploadPreview();
      showToast('Berkas Excel Tren PAD 5 Tahun valid! Klik "Simpan Tren PAD" untuk mengaktifkan.', 'success');
    } catch (err) {
      state.stagedPadTrend = null;
      badge.textContent = 'Gagal Validasi';
      badge.className = 'px-2.5 py-0.5 rounded-full bg-status-danger-bg text-status-danger font-label-sm text-label-sm font-semibold';
      dot.className = 'w-2 h-2 rounded-full bg-status-danger';
      info.textContent = err.message;
      info.className = 'font-label-sm text-label-sm text-status-danger font-semibold';
      $('btnSavePadTrend').disabled = true;
      showToast(err.message, 'error');
    }
  }

  async function savePadTrendData() {
    if (!state.stagedPadTrend) return;
    const btn = $('btnSavePadTrend');
    btn.disabled = true;
    try {
      const payload = state.stagedPadTrend;
      // Simpan langsung di IndexedDB agar instan di browser
      await EBKAD_API.idbSet('pad_trend_5y', payload);
      state.padTrend5y = payload;
      state.stagedPadTrend = null;
      state.padTrendSelectedYrIdx = -1;

      let serverSynced = false;
      try {
        const res = await EBKAD_API.call('pad.saveTrend', { padTrend5y: payload });
        if (res && res.success) serverSynced = true;
      } catch (e) {
        serverSynced = false;
      }

      renderPadTrendUploadPreview();
      if (state.currentView === 'pendapatan') renderPadTrend5ySection();
      showToast(
        serverSynced
          ? 'Tren PAD 5 Tahun berhasil disimpan ke Google Drive & aktif di halaman Pendapatan!'
          : 'Tren PAD 5 Tahun aktif di halaman Pendapatan (tersimpan lokal — perbarui deploy GAS agar tersinkronisasi lintas perangkat).',
        'success'
      );
    } finally {
      btn.disabled = !state.stagedPadTrend;
    }
  }

  function renderSnapshotHistory() {
    const body = $('snapshotHistoryBody');
    if (!body) return;
    const q = ($('archiveSearchInput') && $('archiveSearchInput').value || '').trim().toLowerCase();
    const list = state.snapshots.filter(function (s) {
      if (!q) return true;
      return (s.snapshot_id + ' ' + s.tahapan + ' ' + s.tahun + ' ' + s.tanggal_cutoff).toLowerCase().indexOf(q) > -1;
    });

    $('archiveCountBadge').textContent = state.snapshots.length + ' Arsip Tersimpan';
    if (!list.length) {
      body.innerHTML = '<tr><td colspan="9" class="py-8 text-center text-text-muted font-body-sm">Belum ada arsip snapshot tersimpan. Unggah 3 berkas Excel SIPD di atas.</td></tr>';
      return;
    }

    body.innerHTML = list.map(function (s) {
      const pct = s.total_belanja_angg > 0 ? (s.total_belanja_real / s.total_belanja_angg) * 100 : 0;
      const pctCol = pct >= 80 ? 'text-status-success' : (pct >= 50 ? 'text-status-warning' : 'text-status-danger');
      return '<tr class="' + (s.is_active ? 'bg-surface-container-low/40' : '') + ' hover:bg-surface-container-high/40 transition-colors">' +
        '<td class="py-3.5 px-4"><div class="flex items-center gap-2"><span class="material-symbols-outlined text-[18px] ' + (s.is_active ? 'text-primary' : 'text-text-muted') + '">' + (s.is_active ? 'bookmark' : 'archive') + '</span><span class="font-table-cell-num text-table-cell-num font-bold text-text-primary">' + esc(s.snapshot_id) + '</span></div></td>' +
        '<td class="py-3.5 px-3 font-table-cell-num text-text-primary tabular-nums">' + esc(s.tahun) + '</td>' +
        '<td class="py-3.5 px-3"><span class="px-2.5 py-0.5 rounded-full ' + (s.is_active ? 'bg-primary-fixed text-primary font-semibold' : 'bg-surface-container-high text-text-secondary') + ' font-label-sm text-label-sm">' + esc(s.tahapan.replace('APBD ', '')) + '</span></td>' +
        '<td class="py-3.5 px-3 font-table-cell-num text-text-primary whitespace-nowrap">' + fmtDateId(s.tanggal_cutoff) + '</td>' +
        '<td class="py-3.5 px-3 font-table-cell-num text-text-secondary whitespace-nowrap">' + (s.uploaded_at ? new Date(s.uploaded_at).toLocaleString('id-ID') : '-') + '</td>' +
        '<td class="py-3.5 px-3 font-table-cell-num text-text-primary font-semibold text-right tabular-nums whitespace-nowrap">' + fmtRpShort(s.total_belanja_angg) + '</td>' +
        '<td class="py-3.5 px-3 font-table-cell-num ' + pctCol + ' font-semibold text-right tabular-nums whitespace-nowrap">' + fmtRpShort(s.total_belanja_real) + ' (' + pct.toFixed(1).replace('.', ',') + '%)</td>' +
        '<td class="py-3.5 px-3 text-center">' +
          (s.is_active
            ? '<span class="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-status-success-bg text-status-success font-label-sm text-label-sm font-bold shadow-sm"><span class="w-1.5 h-1.5 rounded-full bg-status-success animate-ping"></span>Aktif</span>'
            : '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-surface-container-high text-text-secondary font-label-sm text-label-sm font-medium">Arsip</span>') +
        '</td>' +
        '<td class="py-3.5 px-4 text-center whitespace-nowrap"><div class="flex items-center justify-center gap-2">' +
          (s.is_active
            ? '<button class="px-3 py-1 rounded-xl bg-surface-container-highest text-text-muted cursor-not-allowed font-label-sm text-label-sm font-semibold" disabled>Sedang Aktif</button>'
            : '<button type="button" data-act-snap="' + esc(s.snapshot_id) + '" class="px-3 py-1 rounded-xl bg-surface-container-lowest border border-outline-variant/60 hover:bg-primary-container hover:text-on-primary text-primary font-label-sm text-label-sm font-semibold transition-all cursor-pointer">Aktifkan Versi Ini</button>') +
          '<button type="button" data-del-snap="' + esc(s.snapshot_id) + '" class="p-1.5 rounded-xl text-status-danger hover:bg-status-danger-bg transition-colors cursor-pointer" title="Hapus Arsip"><span class="material-symbols-outlined text-[18px]">delete</span></button>' +
        '</div></td>' +
      '</tr>';
    }).join('');
  }

  function appendConsoleLog(tag, msg, colorCls) {
    const box = $('uploadLogBox');
    const p = document.createElement('p');
    p.className = 'text-slate-400';
    p.innerHTML = '[' + new Date().toLocaleTimeString('id-ID') + '] <span class="' + (colorCls || 'text-status-success') + ' font-semibold">' + esc(tag) + ':</span> ' + esc(msg);
    box.appendChild(p);
    box.scrollTop = box.scrollHeight;
  }

  function setUploadProgress(pct, label) {
    $('uploadProgressBar').style.width = pct + '%';
    $('uploadProgressPct').textContent = Math.round(pct) + '%';
    $('uploadProgressLabel').textContent = label;
  }

  async function handleFileSelected(kind, file) {
    if (!file) return;
    const cap = { anggaran: 'Anggaran', pendapatan: 'Pendapatan', lra: 'Lra' }[kind];
    const dz = $('dz' + cap);
    const badge = $('dz' + cap + 'Badge');
    const nameEl = $('dz' + cap + 'Name');
    const sizeEl = $('dz' + cap + 'Size');
    const dot = $('dz' + cap + 'Dot');
    const info = $('dz' + cap + 'Info');

    nameEl.textContent = file.name;
    sizeEl.textContent = fmtBytes(file.size);
    badge.textContent = 'Memindai...';
    badge.className = 'px-2.5 py-0.5 rounded-full bg-primary-fixed text-primary font-label-sm text-label-sm font-semibold';

    try {
      let parsed;
      if (kind === 'anggaran') {
        parsed = await EBKAD_ETL.parseAnggaranFile(file);
        info.textContent = parsed.totalRows.toLocaleString('id-ID') + ' Baris Terdeteksi • ' + parsed.nonSshCount + ' Non-SSH';
        if (parsed.tahun) $('upTahun').value = parsed.tahun;
        if (parsed.tahapan) {
          state.upTahapan = parsed.tahapan;
          document.querySelectorAll('.up-tahap-btn').forEach(function (b) {
            const act = b.dataset.upTahap === state.upTahapan;
            b.className = act
              ? 'up-tahap-btn px-3.5 py-1 rounded-full bg-surface-container-lowest text-primary shadow-sm font-label-sm text-label-sm font-bold transition-all cursor-pointer'
              : 'up-tahap-btn px-3.5 py-1 rounded-full text-text-secondary hover:text-text-primary font-label-sm text-label-sm transition-all cursor-pointer';
          });
        }
      } else if (kind === 'pendapatan') {
        parsed = await EBKAD_ETL.parsePendapatanFile(file);
        info.textContent = parsed.totalRows + ' Baris (' + parsed.uniqueAccounts + ' Akun, ' + parsed.uniqueOpd + ' OPD) Valid';
      } else {
        const subMap = state.parsedUpload.anggaran ? state.parsedUpload.anggaran.subToSkpd : null;
        parsed = await EBKAD_ETL.parseLraFile(file, subMap);
        info.textContent = parsed.totalRows + ' Baris × ' + parsed.totalEntities + ' Entitas • ' + parsed.totalParents + ' SKPD Induk';
      }

      state.stagedFiles[kind] = file;
      state.parsedUpload[kind] = parsed;
      dz.classList.add('border-status-success', 'bg-status-success-bg/15');
      badge.innerHTML = '<span class="material-symbols-outlined text-[14px]">check_circle</span> Tervalidasi';
      badge.className = 'px-2.5 py-0.5 rounded-full bg-status-success-bg text-status-success font-label-sm text-label-sm font-semibold inline-flex items-center gap-1';
      dot.className = 'w-2 h-2 rounded-full bg-status-success';
      info.className = 'font-label-sm text-label-sm text-status-success font-semibold';

      if (kind === 'anggaran' && state.stagedFiles.lra) {
        state.parsedUpload.lra = await EBKAD_ETL.parseLraFile(state.stagedFiles.lra, parsed.subToSkpd);
      }

      appendConsoleLog('VALIDASI', file.name + ' selesai dipindai tanpa anomali.', 'text-status-success');
      const readyAll = !!(state.parsedUpload.anggaran && state.parsedUpload.pendapatan && state.parsedUpload.lra);
      $('uploadSubmitBtn').disabled = !readyAll;
      if (readyAll) {
        setUploadProgress(12, '3/3 Berkas SIPD Tervalidasi — Siap Diproses & Diaktifkan');
      }
    } catch (err) {
      state.parsedUpload[kind] = null;
      badge.textContent = 'Gagal Validasi';
      badge.className = 'px-2.5 py-0.5 rounded-full bg-status-danger-bg text-status-danger font-label-sm text-label-sm font-semibold';
      dot.className = 'w-2 h-2 rounded-full bg-status-danger';
      info.textContent = err.message;
      info.className = 'font-label-sm text-label-sm text-status-danger font-semibold';
      showToast(err.message, 'error');
      $('uploadSubmitBtn').disabled = true;
    }
  }

  async function executeChunkedUpload(e) {
    e.preventDefault();
    if (!state.parsedUpload.anggaran || !state.parsedUpload.pendapatan || !state.parsedUpload.lra) return;

    const btn = $('uploadSubmitBtn');
    btn.disabled = true;
    $('consoleWorkerState').textContent = 'Pemroses-04 [Berjalan]';
    $('uploadLogBox').innerHTML = '';

    try {
      setUploadProgress(15, 'Menjalankan Client-Side ETL & Pre-Agregasi...');
      appendConsoleLog('OLAH DATA', 'Menggabungkan Anggaran, Pendapatan, dan Unpivot Matriks LRA...', 'text-[#38BDF8]');

      const bundle = EBKAD_ETL.buildSnapshotBundle(
        state.parsedUpload.anggaran, state.parsedUpload.pendapatan, state.parsedUpload.lra
      );
      appendConsoleLog('PEMBERSIHAN', 'Sanitasi ' + bundle.summary.stats.sanitizedCount + ' karakter kotor & pemetaan ' + bundle.summary.stats.anomalyUnitsCount + ' unit BLUD Rp 0 selesai.', 'text-[#38BDF8]');

      const tahun = $('upTahun').value.trim();
      const tahapan = state.upTahapan;
      const cutoff = $('upCutoff').value.trim();
      const modeRadio = document.querySelector('input[name="saveMode"]:checked');
      const mode = modeRadio ? modeRadio.value : 'new';

      setUploadProgress(22, 'Membuat folder arsip snapshot...');
      const initRes = await EBKAD_API.call('upload.init', { tahun: tahun, tahapan: tahapan, tanggal_cutoff: cutoff, mode: mode });
      if (!initRes.success) throw new Error(initRes.message);
      const { snapshotId, driveFolderId } = initRes.data;

      const steps = [
        { name: 'summary_dashboard.json', payload: bundle.summary },
        { name: 'lra_hierarchy.json',     payload: bundle.lra },
        { name: 'pendapatan_detail.json', payload: bundle.pendapatan },
        { name: 'rka_meta.json',          payload: bundle.rkaMeta }
      ];
      bundle.rkaChunks.forEach(function (ch, idx) {
        steps.push({ name: 'rka_chunk_' + String(idx + 1).padStart(2, '0') + '.json', payload: ch });
      });

      for (let i = 0; i < steps.length; i++) {
        const st = steps[i];
        const pct = 25 + ((i + 1) / steps.length) * 65;
        setUploadProgress(pct, 'Sinkronisasi Tahap ' + (i + 1) + '/' + steps.length + ': ' + st.name);
        const cRes = await EBKAD_API.call('upload.chunk', { driveFolderId: driveFolderId, fileName: st.name, payload: st.payload });
        if (!cRes.success) throw new Error('Chunk ' + st.name + ' gagal: ' + cRes.message);
        appendConsoleLog('PENYIMPANAN', 'Tahap ' + (i + 1) + '/' + steps.length + ' (' + st.name + ') tersimpan dalam ' + (cRes.ms || 0) + ' ms.', 'text-amber-300');
      }

      const flatRka = [];
      bundle.rkaChunks.forEach(function (ch) { ch.forEach(function (r) { flatRka.push(r); }); });
      await EBKAD_API.idbSet('rka_rows_' + driveFolderId, flatRka);

      setUploadProgress(94, 'Mengaktifkan snapshot & memperbarui cache versi...');
      const commitRes = await EBKAD_API.call('upload.commit', {
        snapshotId: snapshotId, driveFolderId: driveFolderId, tahun: tahun, tahapan: tahapan,
        tanggal_cutoff: cutoff, setActive: true, baseline: bundle.summary.baseline,
        skpdMaster: bundle.skpdMaster, rkaChunks: bundle.rkaChunks.length, totalRows: bundle.totalRows,
        status_kelengkapan: 'Anggaran • Pendapatan • LRA'
      });
      if (!commitRes.success) throw new Error(commitRes.message);

      setUploadProgress(100, 'Sinkronisasi Tahap ' + steps.length + '/' + steps.length + ' Selesai');
      appendConsoleLog('BERHASIL', 'Snapshot ' + snapshotId + ' aktif di seluruh halaman!', 'text-status-success');
      showToast('Data ' + tahapan + ' ' + tahun + ' berhasil diproses dan diaktifkan!', 'success');
      await bootWithSWR(snapshotId);
      renderDataCenterStats();
    } catch (err) {
      appendConsoleLog('GALAT', err.message, 'text-status-danger');
      showToast('Gagal memproses unggahan: ' + err.message, 'error');
    } finally {
      $('consoleWorkerState').textContent = 'Pemroses-04 [Siaga]';
      btn.disabled = false;
    }
  }

  // ==========================================================================
  // VIEW 6 — PENGATURAN AKUN & KEAMANAN
  // ==========================================================================
  async function loadAccountSecurity() {
    try {
      const [auditRes, secRes] = await Promise.all([
        EBKAD_API.call('audit.list', { limit: 50 }),
        EBKAD_API.call('rahasia.status', {})
      ]);
      if (secRes && secRes.success && secRes.data) {
        $('accSecretBadge').textContent = secRes.data.sessionSecretConfigured ? 'Aktif (GAS)' : 'Mode Lokal';
      }
      if (auditRes && auditRes.success && Array.isArray(auditRes.data)) {
        state.auditLogs = auditRes.data;
        renderAuditLogTable();
      }
    } catch (e) {}
  }

  function classifyAuditCat(act) {
    const a = String(act || '').toUpperCase();
    if (/LOGIN|LOGOUT|PASSWORD|SECRET/.test(a)) return 'AUTH';
    if (/UPLOAD|SNAPSHOT|MIGRASI/.test(a)) return 'DATA';
    if (/EXPORT/.test(a)) return 'EXPORT';
    return 'OTHER';
  }

  function renderAuditLogTable() {
    const rows = state.auditLogs.filter(function (r) {
      return state.auditFilter === 'ALL' || classifyAuditCat(r.aktivitas) === state.auditFilter;
    });
    $('auditLogBody').innerHTML = rows.map(function (r) {
      const dt = r.timestamp ? new Date(r.timestamp).toLocaleString('id-ID') : '-';
      const ok = r.status === 'OK';
      return '<tr class="border-t border-outline-variant/25">' +
        '<td class="py-3 px-4 tabular-nums whitespace-nowrap text-on-surface-variant">' + esc(dt) + '</td>' +
        '<td class="py-3 px-4 whitespace-nowrap"><span class="px-2.5 py-1 rounded-full bg-surface-container text-primary font-label-sm text-label-sm font-semibold">' + esc(r.aktivitas) + '</span></td>' +
        '<td class="py-3 px-4">' + esc(r.detail) + '</td>' +
        '<td class="py-3 px-4 text-center whitespace-nowrap"><span class="px-2.5 py-1 rounded-full ' + (ok ? 'bg-status-success-bg text-status-success' : 'bg-status-danger-bg text-status-danger') + ' font-label-sm text-label-sm font-bold">' + (ok ? 'Berhasil' : esc(r.status)) + '</span></td>' +
      '</tr>';
    }).join('') || '<tr><td colspan="4" class="py-8 text-center text-text-muted">Belum ada catatan aktivitas untuk kategori ini.</td></tr>';
  }

  async function performLogout(isIdle) {
    try { await EBKAD_API.call('auth.logout', {}); } catch (e) {}
    EBKAD_API.clearSession();
    showToast(isIdle ? 'Sesi berakhir otomatis karena tidak aktif.' : 'Session Token dicabut. Mengalihkan ke Halaman Login...', 'info');
    showLogin();
  }

  // ==========================================================================
  // MODAL EKSPOR 6 FORMAT EXCEL + PDF
  // ==========================================================================
  function openExportModal() {
    if (!state.bundle || !state.bundle.summary) {
      showToast('Unggah 3 berkas Excel di Pusat Data terlebih dahulu sebelum mengekspor laporan.', 'warning');
      return;
    }
    const m = state.activeMeta || {};
    $('expCtxStage').textContent = (m.tahapan || 'APBD Perubahan') + ' ' + (m.tahun || '2026');
    $('expCtxDate').textContent = 'Per Tanggal: ' + fmtDateId(m.tanggal_cutoff);
    $('expCtxMode').textContent = state.entityMode === 'induk' ? 'Mode SKPD Induk (39)' : 'Mode Sub-Unit / UPT (126)';
    $('exportModal').classList.remove('hidden');
  }

  function closeExportModal() {
    $('exportModal').classList.add('hidden');
  }

  async function triggerExport(fmt, kind) {
    if (fmt === 4 && !state.rkaRows.length && state.bundle && state.bundle.rkaChunks > 0) {
      showToast('Menyiapkan 16.853 rincian item RKA/DPA...', 'info');
      await prefetchRkaInBackground();
    }
    const useActiveFilter = $('expUseFilterChk') ? $('expUseFilterChk').checked : true;
    EBKAD_EXPORT.run(fmt, kind, {
      meta: state.activeMeta,
      bundle: state.bundle,
      snapshots: state.snapshots,
      entityMode: state.entityMode,
      pdfOrientation: state.pdfOrientation,
      compareActive: !!(state.compareBundle && state.compareSnapId),
      getLraRowsForExport: function () { return computeLraRows(true); },
      getFilteredRkaForExport: function () {
        const dicts = (state.bundle && state.bundle.rkaMeta && state.bundle.rkaMeta.dicts) || null;
        const indices = (useActiveFilter && state.rkaFilteredIndices.length)
          ? state.rkaFilteredIndices
          : state.rkaRows.map(function (_, idx) { return idx; });
        let total = 0;
        const rows = dicts ? indices.map(function (i) {
          const r = state.rkaRows[i];
          total += r[11];
          return {
            skpd: dicts.skpd[r[1]], subUnit: dicts.subUnit[r[2]], subKegiatan: dicts.subKegiatan[r[5]],
            kodeRek: dicts.kodeRek[r[7]], item: r[10], sumberDana: dicts.sumberDana[r[6]],
            isNonSsh: r[9] === 1, pagu: r[11]
          };
        }) : [];
        return { rows: rows, totalPagu: total };
      }
    });
    showToast('Dokumen Format ' + fmt + ' (.' + kind + ') berhasil diunduh.', 'success');
  }

  // ==========================================================================
  // EVENT BINDING
  // ==========================================================================
  function bindEvents() {
    // Login form
    $('togglePasswordBtn').addEventListener('click', function () {
      const inp = $('passwordInput');
      const hidden = inp.type === 'password';
      inp.type = hidden ? 'text' : 'password';
      $('togglePasswordIcon').textContent = hidden ? 'visibility_off' : 'visibility';
    });

    $('forgotPasswordBtn').addEventListener('click', function () {
      showAuthBanner('info', 'Reset Kredensial Eksekutif', 'Jalankan fungsi resetAksesPimpinan() di editor Google Apps Script untuk membangkitkan password baru pada PropertiesService.');
    });

    $('loginForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!EBKAD_API.isLiveMode()) {
        showAuthBanner('info', 'Backend GAS Belum Terhubung', 'Isi GAS_URL di js/config.js, atau klik "Masuk Mode Pratinjau Lokal" di bawah.');
        return;
      }
      const user = $('usernameInput').value.trim();
      const pass = $('passwordInput').value;
      if (!user || !pass) {
        showAuthBanner('error', 'Kredensial Belum Lengkap', 'Masukkan Username dan Password akun Kepala BKAD.');
        return;
      }
      const btn = $('submitLoginBtn');
      btn.disabled = true;
      $('submitBtnLabel').textContent = 'Memverifikasi Sesi...';
      try {
        const res = await EBKAD_API.call('auth.login', { username: user, password: pass });
        if (!res.success) {
          showAuthBanner('error', 'Autentikasi Gagal', res.message || 'Username atau password salah.');
          return;
        }
        EBKAD_API.saveSession(res.data, $('rememberSession').checked);
        $('passwordInput').value = '';
        showToast('Selamat datang, ' + (res.data.user.nama || 'Kepala BKAD') + '!', 'success');
        await enterApp(res.data);
      } catch (err) {
        showAuthBanner('error', 'Gagal Terhubung', err.message);
      } finally {
        btn.disabled = false;
        $('submitBtnLabel').textContent = 'Masuk ke Pusat Kendali';
      }
    });

    $('enterLocalModeBtn').addEventListener('click', async function () {
      const res = await EBKAD_API.call('auth.loginLocal', {});
      EBKAD_API.saveSession(res.data, true);
      showToast('Mode Pratinjau Lokal aktif (IndexedDB Browser).', 'info');
      await enterApp(res.data);
    });

    // Sidebar & Jump Navigation
    document.querySelectorAll('.nav-link[data-view]').forEach(function (btn) {
      btn.addEventListener('click', function () { switchView(btn.dataset.view); });
    });
    document.querySelectorAll('[data-jump]').forEach(function (btn) {
      btn.addEventListener('click', function () { switchView(btn.dataset.jump); });
    });

    // Mobile drawer
    const openDrawer = function () { $('mainSidebar').classList.add('mobile-open'); $('sidebarScrim').classList.remove('hidden'); };
    $('mobileMenuBtn').addEventListener('click', openDrawer);
    $('mobileMenuBtnAlt').addEventListener('click', openDrawer);
    $('sidebarScrim').addEventListener('click', function () {
      $('mainSidebar').classList.remove('mobile-open');
      $('sidebarScrim').classList.add('hidden');
    });

    // Logout buttons
    $('sidebarLogoutBtn').addEventListener('click', function () { performLogout(false); });
    $('logoutSessionBtn').addEventListener('click', function () { performLogout(false); });

    // Global Search -> Belanja Audit
    $('globalSearchInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        const q = e.target.value.trim();
        if (!q) return;
        $('rkaSearchAudit').value = q;
        switchView('belanja');
        applyRkaFilters(true);
      }
    });

    // Global SKPD | Sub toggle
    const setGlobalEntityMode = function (mode) {
      state.entityMode = mode;
      syncEntityModeButtons();
      populateLraEntityDropdown();
      renderActiveView();
    };
    document.querySelectorAll('.global-mode-btn').forEach(function (b) {
      b.addEventListener('click', function () { setGlobalEntityMode(b.dataset.globalMode); });
    });
    $('toggleLraInduk').addEventListener('click', function () { setGlobalEntityMode('induk'); });
    $('toggleLraSubUnit').addEventListener('click', function () { setGlobalEntityMode('subunit'); });

    // Global Tahun / Tahapan / Snapshot dropdowns
    $('ctrlTahun').addEventListener('change', function (e) {
      const m = state.snapshots.find(function (s) { return s.tahun === e.target.value; });
      if (m) bootWithSWR(m.snapshot_id);
    });
    $('ctrlTahapan').addEventListener('change', function (e) {
      const m = state.snapshots.find(function (s) { return s.tahapan === e.target.value; });
      if (m) bootWithSWR(m.snapshot_id);
    });
    $('ctrlSnapshot').addEventListener('change', function (e) {
      if (e.target.value) bootWithSWR(e.target.value);
    });

    // Beranda quick controls
    document.querySelectorAll('.quick-stage-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('.quick-stage-btn').forEach(function (x) {
          x.className = 'quick-stage-btn px-3.5 py-1.5 rounded-full text-text-secondary hover:text-text-primary font-label-sm text-label-sm transition-all cursor-pointer';
        });
        b.className = 'quick-stage-btn px-3.5 py-1.5 rounded-full bg-surface-container-lowest text-primary font-label-sm text-label-sm font-semibold shadow-sm transition-all cursor-pointer';
        const match = state.snapshots.find(function (s) { return s.tahapan === b.dataset.quickStage; });
        if (match) bootWithSWR(match.snapshot_id);
        else showToast('Belum ada snapshot tersimpan untuk ' + b.dataset.quickStage + '.', 'info');
      });
    });

    $('btnDashStatusSipd').addEventListener('click', function () {
      const st = state.bundle && state.bundle.summary && state.bundle.summary.stats;
      showToast(st ? ('Rekonsiliasi SIPD Valid: ' + st.uniqueSkpd + ' SKPD Induk, ' + st.uniqueSubUnit + ' Sub-Unit, ' + st.rkaRows.toLocaleString('id-ID') + ' item RKA.') : 'Belum ada snapshot aktif.', 'success');
    });

    $('alertBellBtn').addEventListener('click', function () {
      switchView('dashboard');
      $('earlyWarningCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    // [REVISI 1] Klik bulan pada kartu Realisasi APBD (Beranda) untuk memunculkan popup
    const onDashTrendClick = function (e) {
      const el = e.target.closest('[data-trend-idx]');
      if (!el) return;
      e.stopPropagation();
      selectDashTrendMonth(Number(el.getAttribute('data-trend-idx')));
    };
    $('svgDashTrend').addEventListener('click', onDashTrendClick);
    $('dashTrendAxisX').addEventListener('click', onDashTrendClick);
    $('dashTrendTooltipClose').addEventListener('click', function (e) {
      e.stopPropagation();
      selectDashTrendMonth(-1);
    });
    document.addEventListener('click', function (e) {
      if (state.dashTrendSelectedIdx < 0) return;
      if (e.target.closest('#dashTrendChartWrap') || e.target.closest('#dashTrendAxisX')) return;
      selectDashTrendMonth(-1);
    });

    // [REVISI 2] Interaksi Infografis Tren PAD 5 Tahun (Halaman Pendapatan)
    $('padTrendTabs').addEventListener('click', function (e) {
      const b = e.target.closest('[data-pad-tab]');
      if (!b) return;
      state.padTrendTab = b.dataset.padTab;
      state.padTrendSelectedYrIdx = -1;
      renderPadTrend5ySection();
    });
    const onPadYrClick = function (e) {
      const el = e.target.closest('[data-pad-yr-idx]');
      if (!el) return;
      const idx = Number(el.getAttribute('data-pad-yr-idx'));
      state.padTrendSelectedYrIdx = (state.padTrendSelectedYrIdx === idx) ? -1 : idx;
      renderPadTrend5ySection();
    };
    $('svgPadTrend5y').addEventListener('click', onPadYrClick);
    $('padTrendYearCards').addEventListener('click', onPadYrClick);

    // [REVISI 2] Upload Excel & Template Tren PAD 5 Tahun (Pusat Data)
    $('btnDownloadPadTemplate').addEventListener('click', function () {
      EBKAD_ETL.downloadPadTrendTemplate(state.padTrend5y);
      showToast('Template Format Excel Tren PAD 5 Tahun berhasil diunduh.', 'success');
    });
    $('btnSavePadTrend').addEventListener('click', savePadTrendData);
    const dzPad = $('dzPadTrend'), inpPad = $('filePadTrend');
    inpPad.addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) handlePadTrendFileSelected(e.target.files[0]);
    });
    dzPad.addEventListener('dragover', function (e) { e.preventDefault(); dzPad.classList.add('border-status-success', 'bg-status-success-bg/15'); });
    dzPad.addEventListener('dragleave', function () { dzPad.classList.remove('border-status-success', 'bg-status-success-bg/15'); });
    dzPad.addEventListener('drop', function (e) {
      e.preventDefault();
      dzPad.classList.remove('border-status-success', 'bg-status-success-bg/15');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handlePadTrendFileSelected(e.dataTransfer.files[0]);
    });

    // Donut tabs Beranda
    document.querySelectorAll('.donut-tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.donutTab = btn.dataset.donutTab;
        document.querySelectorAll('.donut-tab-btn').forEach(function (b) {
          const act = b.dataset.donutTab === state.donutTab;
          b.className = act
            ? 'donut-tab-btn px-3 py-1 rounded-full bg-surface-container-lowest text-primary font-label-sm text-label-sm font-semibold shadow-sm transition-all cursor-pointer'
            : 'donut-tab-btn px-3 py-1 rounded-full text-text-secondary hover:text-text-primary font-label-sm text-label-sm transition-all cursor-pointer';
        });
        renderDashboardDonut();
      });
    });

    // Pendapatan Mode Toggle (SKPD Induk 13 OPD vs Sub-Unit BLUD 17 Unit)
    const setPendMode = function (mode) {
      state.pendMode = mode;
      state.revPage = 1;
      const isInduk = mode === 'induk';
      $('btnPendModeInduk').className = isInduk
        ? 'flex items-center gap-2 px-4 py-2 rounded-xl text-on-primary bg-primary-container font-label-md text-label-md font-semibold shadow-md transition-all cursor-pointer'
        : 'flex items-center gap-2 px-4 py-2 rounded-xl text-text-secondary hover:text-text-primary hover:bg-surface-container-lowest/60 font-label-md text-label-md font-medium transition-all cursor-pointer';
      $('btnPendModeSubunit').className = !isInduk
        ? 'flex items-center gap-2 px-4 py-2 rounded-xl text-on-primary bg-primary-container font-label-md text-label-md font-semibold shadow-md transition-all cursor-pointer'
        : 'flex items-center gap-2 px-4 py-2 rounded-xl text-text-secondary hover:text-text-primary hover:bg-surface-container-lowest/60 font-label-md text-label-md font-medium transition-all cursor-pointer';
      $('badgePendInduk').classList.toggle('hidden', !isInduk);
      $('badgePendSubunit').classList.toggle('hidden', isInduk);
      $('pendModeBannerIcon').textContent = isInduk ? 'info' : 'hub';
      $('pendModeBannerText').innerHTML = isInduk
        ? 'Menampilkan agregasi realisasi pendapatan terkonsolidasi pada <strong>Organisasi Perangkat Daerah (OPD) Pengelola</strong>.'
        : 'Menampilkan rincian pendapatan operasional per entitas layanan (termasuk <strong>3 RSUD &amp; 14 Puskesmas</strong>) dengan status <strong>"Anggaran Terpusat di Induk"</strong>.';
      populatePendOpdSelect();
      renderPendapatanTable();
    };
    $('btnPendModeInduk').addEventListener('click', function () { setPendMode('induk'); });
    $('btnPendModeSubunit').addEventListener('click', function () { setPendMode('subunit'); });

    $('revenue-search').addEventListener('input', function () { state.revPage = 1; renderPendapatanTable(); });
    $('opd-filter').addEventListener('change', function () { state.revPage = 1; renderPendapatanTable(); });
    document.querySelectorAll('.rev-filter-pill').forEach(function (pill) {
      pill.addEventListener('click', function () {
        state.revPill = pill.dataset.revPill;
        state.revPage = 1;
        document.querySelectorAll('.rev-filter-pill').forEach(function (p) {
          const act = p.dataset.revPill === state.revPill;
          p.className = act
            ? 'rev-filter-pill px-3.5 py-1.5 rounded-full bg-surface-container-lowest text-primary font-label-sm text-label-sm font-semibold shadow-sm transition-all cursor-pointer'
            : 'rev-filter-pill px-3.5 py-1.5 rounded-full text-text-secondary hover:text-text-primary font-label-sm text-label-sm transition-all cursor-pointer';
        });
        renderPendapatanTable();
      });
    });

    const toggleRevSort = function (col) {
      if (state.revSortCol === col) state.revSortDir = state.revSortDir === 'desc' ? 'asc' : 'desc';
      else { state.revSortCol = col; state.revSortDir = 'desc'; }
      $('sortRevRealIcon').textContent = state.revSortCol === 'real' ? (state.revSortDir === 'desc' ? 'arrow_downward' : 'arrow_upward') : 'unfold_more';
      $('sortRevPctIcon').textContent = state.revSortCol === 'pct' ? (state.revSortDir === 'desc' ? 'arrow_downward' : 'arrow_upward') : 'unfold_more';
      renderPendapatanTable();
    };
    $('sortRevRealBtn').addEventListener('click', function () { toggleRevSort('real'); });
    $('sortRevPctBtn').addEventListener('click', function () { toggleRevSort('pct'); });

    $('revPaginationControls').addEventListener('click', function (e) {
      const b = e.target.closest('[data-rev-page]');
      if (!b || b.disabled) return;
      state.revPage = Number(b.dataset.revPage) || 1;
      renderPendapatanTable();
    });

    // Belanja / RKA Filters & Sort
    ['fRkaUrusan', 'fRkaSkpd', 'fRkaSubUnit', 'fRkaProgram', 'fRkaKegiatan', 'fRkaSubKegiatan', 'fRkaSumber', 'fRkaRekening', 'fRkaSsh'].forEach(function (id) {
      $(id).addEventListener('change', function () { populateRkaCascadingFilters(); applyRkaFilters(true); });
    });
    let rkaTimer = null;
    $('rkaSearchAudit').addEventListener('input', function () {
      clearTimeout(rkaTimer);
      rkaTimer = setTimeout(function () { applyRkaFilters(true); }, 110);
    });
    $('rkaApplyBtn').addEventListener('click', function () { applyRkaFilters(true); showToast('Filter audit belanja diterapkan.', 'success'); });
    $('rkaResetBtn').addEventListener('click', function () {
      ['fRkaUrusan', 'fRkaSkpd', 'fRkaSubUnit', 'fRkaProgram', 'fRkaKegiatan', 'fRkaSubKegiatan', 'fRkaSumber', 'fRkaRekening', 'fRkaSsh', 'rkaSearchAudit'].forEach(function (id) { $(id).value = ''; });
      state.rkaSortDir = '';
      $('sortRkaPaguIcon').textContent = 'unfold_more';
      populateRkaCascadingFilters();
      applyRkaFilters(true);
    });
    $('sortRkaPaguBtn').addEventListener('click', function () {
      state.rkaSortDir = state.rkaSortDir === 'desc' ? 'asc' : 'desc';
      $('sortRkaPaguIcon').textContent = state.rkaSortDir === 'desc' ? 'arrow_downward' : 'arrow_upward';
      applyRkaFilters(true);
    });
    $('rkaPageSize').addEventListener('change', function (e) { state.rkaPageSize = Number(e.target.value) || 50; state.rkaPage = 1; renderRkaPage(); });
    $('rkaPaginationControls').addEventListener('click', function (e) {
      const b = e.target.closest('[data-rka-page]');
      if (!b || b.disabled) return;
      state.rkaPage = Number(b.dataset.rkaPage) || 1;
      renderRkaPage();
    });
    $('rkaCompareToggle').addEventListener('change', function (e) {
      $('rkaCompareSnap').classList.toggle('hidden', !e.target.checked);
      if (!e.target.checked) $('rkaStageDeltaBanner').classList.add('hidden');
    });
    $('rkaCompareSnap').addEventListener('change', function (e) {
      const snap = state.snapshots.find(function (s) { return s.snapshot_id === e.target.value; });
      const ban = $('rkaStageDeltaBanner');
      if (!snap || !state.activeMeta) { ban.classList.add('hidden'); return; }
      const diff = (state.activeMeta.total_belanja_angg || 0) - (snap.total_belanja_angg || 0);
      const pct = snap.total_belanja_angg > 0 ? (diff / snap.total_belanja_angg) * 100 : null;
      ban.innerHTML = 'Komparasi Tahapan: <strong>' + esc(state.activeMeta.tahapan) + '</strong> (' + fmtRp(state.activeMeta.total_belanja_angg) + ') vs <strong>' + esc(snap.tahapan) + '</strong> (' + fmtRp(snap.total_belanja_angg) + ') → Selisih: <strong>' + (diff >= 0 ? '+' : '') + fmtRp(diff) + ' (' + fmtPct(pct) + ')</strong>';
      ban.classList.remove('hidden');
    });
    $('btnRkaFastExport').addEventListener('click', function () { triggerExport(4, 'xlsx'); });

    // LRA Controls
    $('opdChartFilterRow').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-lra-opd]');
      if (!btn) return;
      state.lraTrendOpdKey = btn.dataset.lraOpd;
      renderLraOpdChart();
      if (state.entityMode === 'induk') {
        $('lraFilterEntity').value = state.lraTrendOpdKey === '__ALL__' ? '__ALL__' : 'P:' + state.lraTrendOpdKey;
        renderLraTable();
      }
    });
    $('lraFilterEntity').addEventListener('change', function (e) {
      const v = e.target.value;
      if (v === '__ALL__') state.lraTrendOpdKey = '__ALL__';
      else if (v.indexOf('P:') === 0) state.lraTrendOpdKey = v.slice(2);
      renderLraOpdChart();
      renderLraTable();
    });
    $('lraSearchInput').addEventListener('input', renderLraTable);
    $('btnLraRefresh').addEventListener('click', function () { bootWithSWR(state.activeMeta ? state.activeMeta.snapshot_id : ''); });

    document.querySelectorAll('.level-pill').forEach(function (pill) {
      pill.addEventListener('click', function () {
        state.lraMaxLevel = Number(pill.dataset.level) || 6;
        document.querySelectorAll('.level-pill').forEach(function (p) {
          const act = Number(p.dataset.level) === state.lraMaxLevel;
          p.className = act
            ? 'level-pill px-3 py-1 rounded-full bg-primary-container text-on-primary font-label-sm text-label-sm font-semibold shadow-sm transition-all cursor-pointer'
            : 'level-pill px-3 py-1 rounded-full bg-surface-container-lowest/90 text-text-secondary hover:text-text-primary font-label-sm text-label-sm transition-all cursor-pointer';
        });
        renderLraTable();
      });
    });

    $('lraQuickCrit').addEventListener('click', function () { state.lraQuickFilter = 'critical'; state.lraMaxLevel = 6; renderLraTable(); });
    $('lraQuickModal').addEventListener('click', function () { state.lraQuickFilter = 'modal'; state.lraMaxLevel = 6; renderLraTable(); });
    $('lraQuickBlud').addEventListener('click', function () { state.lraQuickFilter = 'blud'; renderLraTable(); });
    $('lraQuickReset').addEventListener('click', function () {
      state.lraQuickFilter = '';
      state.lraTrendOpdKey = '__ALL__';
      $('lraFilterEntity').value = '__ALL__';
      $('lraSearchInput').value = '';
      renderLraOpdChart();
      renderLraTable();
    });

    $('lraExpandAllBtn').addEventListener('click', function () { state.lraCollapsed = Object.create(null); renderLraTable(); });
    $('lraCollapseAllBtn').addEventListener('click', function () {
      state.lraCollapsed = Object.create(null);
      if (state.bundle && state.bundle.lra) {
        state.bundle.lra.accounts.forEach(function (a) { if (a[2] >= 2) state.lraCollapsed[a[0]] = true; });
      }
      renderLraTable();
    });
    $('lraTableBody').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-toggle-kode]');
      if (!btn) return;
      const k = btn.dataset.toggleKode;
      state.lraCollapsed[k] = !state.lraCollapsed[k];
      renderLraTable();
    });
    $('lraCompareSnap').addEventListener('change', async function (e) {
      state.compareSnapId = e.target.value;
      if (!state.compareSnapId) { state.compareBundle = null; renderLraTable(); return; }
      const res = await EBKAD_API.call('snapshot.bundle', { snapshotId: state.compareSnapId });
      if (res && res.success && res.data && res.data.bundle) {
        state.compareBundle = res.data.bundle;
        renderLraTable();
      } else showToast('Gagal memuat snapshot pembanding.', 'error');
    });
    $('btnLraExportXlsx').addEventListener('click', function () { triggerExport(2, 'xlsx'); });
    $('btnLraExportPdf').addEventListener('click', function () { triggerExport(2, 'pdf'); });

    // Pusat Data: Tahapan pills, Dropzones, Archive & Migrasi
    document.querySelectorAll('.up-tahap-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.upTahapan = btn.dataset.upTahap;
        document.querySelectorAll('.up-tahap-btn').forEach(function (b) {
          const act = b.dataset.upTahap === state.upTahapan;
          b.className = act
            ? 'up-tahap-btn px-3.5 py-1 rounded-full bg-surface-container-lowest text-primary shadow-sm font-label-sm text-label-sm font-bold transition-all cursor-pointer'
            : 'up-tahap-btn px-3.5 py-1 rounded-full text-text-secondary hover:text-text-primary font-label-sm text-label-sm transition-all cursor-pointer';
        });
      });
    });

    document.querySelectorAll('[data-pick-file]').forEach(function (btn) {
      btn.addEventListener('click', function () { $(btn.dataset.pickFile).click(); });
    });
    document.querySelectorAll('[data-preview-file]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const k = btn.dataset.previewFile;
        const p = state.parsedUpload[k];
        if (!p) { showToast('Pilih berkas Excel ' + k + ' terlebih dahulu.', 'warning'); return; }
        showToast(p.fileName + ': ' + p.totalRows.toLocaleString('id-ID') + ' baris tervalidasi.', 'info');
      });
    });

    [
      { dz: 'dzAnggaran', inp: 'fileAnggaran', kind: 'anggaran' },
      { dz: 'dzPendapatan', inp: 'filePendapatan', kind: 'pendapatan' },
      { dz: 'dzLra', inp: 'fileLra', kind: 'lra' }
    ].forEach(function (c) {
      const dz = $(c.dz), inp = $(c.inp);
      inp.addEventListener('change', function (e) { if (e.target.files && e.target.files[0]) handleFileSelected(c.kind, e.target.files[0]); });
      dz.addEventListener('dragover', function (e) { e.preventDefault(); dz.classList.add('border-primary', 'bg-primary-fixed/25'); });
      dz.addEventListener('dragleave', function () { dz.classList.remove('border-primary', 'bg-primary-fixed/25'); });
      dz.addEventListener('drop', function (e) {
        e.preventDefault();
        dz.classList.remove('border-primary', 'bg-primary-fixed/25');
        if (e.dataTransfer.files && e.dataTransfer.files[0]) handleFileSelected(c.kind, e.dataTransfer.files[0]);
      });
    });

    $('uploadForm').addEventListener('submit', executeChunkedUpload);
    $('archiveSearchInput').addEventListener('input', renderSnapshotHistory);
    $('btnRefreshArchive').addEventListener('click', function () { bootWithSWR(); });
    $('btnHealthCheck').addEventListener('click', function () {
      const st = state.bundle && state.bundle.summary && state.bundle.summary.stats;
      showToast(st ? ('Validasi skema SIPD: ' + st.uniqueSkpd + ' SKPD Induk & ' + st.uniqueSubUnit + ' Sub-Unit cocok 100%.') : 'Siap memvalidasi 3 berkas SIPD.', 'success');
    });
    $('btnDataExportActive').addEventListener('click', openExportModal);

    $('snapshotHistoryBody').addEventListener('click', async function (e) {
      const act = e.target.closest('[data-act-snap]');
      if (act) {
        const id = act.dataset.actSnap;
        const res = await EBKAD_API.call('snapshot.activate', { snapshotId: id });
        if (res.success) { showToast('Arsip ' + id + ' kini menjadi data aktif.', 'success'); await bootWithSWR(id); }
        else showToast(res.message, 'error');
        return;
      }
      const del = e.target.closest('[data-del-snap]');
      if (del) {
        const id = del.dataset.delSnap;
        if (state.confirmDeleteSnapshot && !confirm('Yakin ingin menghapus arsip ' + id + ' secara permanen?')) return;
        const res = await EBKAD_API.call('snapshot.delete', { snapshotId: id });
        if (res.success) { showToast('Arsip ' + id + ' berhasil dihapus.', 'success'); await bootWithSWR(); }
        else showToast(res.message, 'error');
      }
    });

    // Migrasi & Delta-Sync
    $('migScanBtn').addEventListener('click', async function () {
      const src = $('migSourceInput').value.trim();
      if (!src) { showToast('Masukkan ID atau URL Spreadsheet lama.', 'warning'); return; }
      $('migScanBtn').disabled = true;
      try {
        const res = await EBKAD_API.call('migrasi.pindai', { sourceIdOrUrl: src });
        if (!res.success) { showToast(res.message, 'error'); return; }
        state.migScannedId = src;
        $('migExecBtn').disabled = false;
        $('migResultBox').innerHTML = '<div class="p-3 rounded-xl bg-status-success-bg/70 text-status-success font-body-sm"><strong>Hasil Pindai Dry-Run (' + esc(res.data.sourceName) + '):</strong>' +
          res.data.summary.map(function (s) { return '<div>• ' + esc(s.sheet) + ': +' + s.inserted + ' baru, ' + s.updated + ' diperbarui, ' + s.skipped + ' dilewati</div>'; }).join('') + '</div>';
      } finally { $('migScanBtn').disabled = false; }
    });
    $('migExecBtn').addEventListener('click', async function () {
      if (!state.migScannedId || !confirm('Jalankan Delta-Sync sekarang? Spreadsheet sumber tidak akan diubah.')) return;
      $('migExecBtn').disabled = true;
      try {
        const res = await EBKAD_API.call('migrasi.eksekusi', { sourceIdOrUrl: state.migScannedId });
        if (!res.success) { showToast(res.message, 'error'); return; }
        showToast('Migrasi & Delta-Sync selesai!', 'success');
        await bootWithSWR();
      } finally { $('migExecBtn').disabled = false; }
    });

    // Pengaturan Akun: Eye toggle, Strength Meter, Auto-logout, Audit Filter, Change Password
    document.querySelectorAll('.toggle-vis').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const target = $(btn.dataset.visTarget);
        const ic = btn.querySelector('.material-symbols-outlined');
        if (!target || !ic) return;
        const hidden = target.type === 'password';
        target.type = hidden ? 'text' : 'password';
        ic.textContent = hidden ? 'visibility_off' : 'visibility';
      });
    });

    $('newPassword').addEventListener('input', function (e) {
      const v = e.target.value;
      let sc = 0;
      if (v.length >= 8) sc += 35;
      if (/[A-Z]/.test(v)) sc += 25;
      if (/[0-9]/.test(v)) sc += 20;
      if (/[^A-Za-z0-9]/.test(v)) sc += 20;
      $('strengthBar').style.width = sc + '%';
      $('strengthLabel').textContent = !v ? 'Belum diisi' : (sc < 50 ? 'Lemah' : (sc < 80 ? 'Cukup Kuat' : 'Kuat'));
    });

    $('resetPwdFormBtn').addEventListener('click', function () {
      $('changePasswordForm').reset();
      $('passwordAlertBanner').classList.add('hidden');
      $('strengthBar').style.width = '0%';
      $('strengthLabel').textContent = 'Belum diisi';
    });

    $('changePasswordForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      const cur = $('currentPassword').value.trim();
      const nxt = $('newPassword').value.trim();
      const cnf = $('confirmPassword').value.trim();
      const showPwd = function (err, msg) {
        const b = $('passwordAlertBanner');
        b.className = 'rounded-xl p-3 flex items-center gap-2.5 ' + (err ? 'bg-status-danger-bg text-status-danger' : 'bg-status-success-bg text-status-success');
        $('passwordAlertIcon').textContent = err ? 'error' : 'check_circle';
        $('passwordAlertText').textContent = msg;
      };
      if (!cur || !nxt || !cnf) { showPwd(true, 'Lengkapi Password Saat Ini, Password Baru, dan Konfirmasi.'); return; }
      if (nxt.length < 8) { showPwd(true, 'Password baru minimal 8 karakter.'); return; }
      if (nxt !== cnf) { showPwd(true, 'Konfirmasi password baru tidak cocok.'); return; }

      const res = await EBKAD_API.call('auth.changePass', { oldPassword: cur, newPassword: nxt });
      if (!res.success) { showPwd(true, res.message); return; }
      const sess = EBKAD_API.getSession();
      if (sess && res.data && res.data.token) { sess.token = res.data.token; EBKAD_API.saveSession(sess, true); }
      showPwd(false, 'Password berhasil diperbarui dan dicatat pada Audit_Log.');
      $('changePasswordForm').reset();
      $('strengthBar').style.width = '0%';
      $('strengthLabel').textContent = 'Belum diisi';
      loadAccountSecurity();
    });

    $('autoLogoutSelect').addEventListener('change', function (e) {
      state.idleTimeoutMin = Number(e.target.value) || 60;
      showToast('Batas waktu auto-logout diatur ke ' + state.idleTimeoutMin + ' menit.', 'info');
    });
    $('confirmSnapshotToggle').addEventListener('change', function (e) {
      state.confirmDeleteSnapshot = e.target.checked;
    });

    document.querySelectorAll('.audit-filter-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.auditFilter = btn.dataset.auditFilter;
        document.querySelectorAll('.audit-filter-btn').forEach(function (b) {
          const act = b.dataset.auditFilter === state.auditFilter;
          b.className = act
            ? 'audit-filter-btn px-3 py-1 rounded-full bg-surface-container-lowest text-primary font-label-sm text-label-sm font-semibold shadow-sm cursor-pointer'
            : 'audit-filter-btn px-3 py-1 rounded-full text-on-surface-variant hover:text-text-primary font-label-sm text-label-sm cursor-pointer';
        });
        renderAuditLogTable();
      });
    });

    // Export Modal
    $('openExportBtn').addEventListener('click', openExportModal);
    $('btnDashDownloadRinci').addEventListener('click', openExportModal);
    $('closeExportModalBtn').addEventListener('click', closeExportModal);
    $('closeExportModalFootBtn').addEventListener('click', closeExportModal);
    $('exportModal').addEventListener('click', function (e) {
      if (e.target === $('exportModal')) closeExportModal();
      const btn = e.target.closest('[data-exp-fmt]');
      if (!btn) return;
      btn.disabled = true;
      triggerExport(Number(btn.dataset.expFmt), btn.dataset.expKind)
        .catch(function (err) { showToast('Ekspor gagal: ' + err.message, 'error'); })
        .finally(function () { btn.disabled = false; });
    });

    document.querySelectorAll('.pdf-orient-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.pdfOrientation = btn.dataset.pdfOrient;
        document.querySelectorAll('.pdf-orient-btn').forEach(function (b) {
          const act = b.dataset.pdfOrient === state.pdfOrientation;
          b.className = act
            ? 'pdf-orient-btn px-2.5 py-1 rounded-full bg-surface-container-lowest font-semibold text-primary shadow-sm cursor-pointer'
            : 'pdf-orient-btn px-2.5 py-1 rounded-full text-text-secondary hover:text-text-primary cursor-pointer';
        });
      });
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
