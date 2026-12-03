/**
 * ============================================================================
 * E-BKAD — ZERO-DELAY SPA CONTROLLER (SWR + RAM Index + Adaptive Polling)
 * ============================================================================
 */
(function () {
  'use strict';

  const IDLE_LOGOUT_MS = 60 * 60 * 1000; // Auto-logout 60 menit tidak aktif

  const PAGE_META = {
    dashboard:  { eye: 'Command Center APBD',   title: 'Dashboard Eksekutif',         sub: 'Ringkasan postur APBD, serapan LRA, dan deteksi dini pos anggaran kritis.' },
    lra:        { eye: 'Akuntabilitas Anggaran', title: 'Penatausahaan & LRA',        sub: 'Perbandingan anggaran vs realisasi hierarkis Level 1–6 lintas 39 SKPD Induk / 126 Sub-Unit.' },
    belanja:    { eye: 'Audit Rincian 16.853+',  title: 'Eksplorasi Belanja RKA/DPA', sub: 'Filter bertingkat 9 level, audit kata kunci lintas SKPD, dan identifikasi Non-SSH.' },
    pendapatan: { eye: 'Optimalisasi PAD',       title: 'Analisa Pendapatan Daerah',  sub: 'Kontribusi 13 OPD pengelola, efektivitas PAD, dan integrasi 3 RSUD + 14 Puskesmas.' },
    data:       { eye: 'Client-Side ETL & Sync', title: 'Pusat Data & Migrasi',       sub: 'Upload otomatis 3 file Excel SIPD, manajemen arsip snapshot, dan delta-sync database.' },
    akun:       { eye: 'Script Properties Auth', title: 'Pengaturan Akun & Keamanan', sub: 'Ubah password Kepala BKAD, pantau status sesi HMAC, dan audit aktivitas.' }
  };

  // State Memori Instan (0ms antar menu & toggle)
  const state = {
    currentView: 'dashboard',
    entityMode: 'induk', // 'induk' | 'subunit'
    donutTab: 'pendapatan',
    padTab: 'over',
    pdfOrientation: 'landscape',
    snapshots: [],
    trend: [],
    activeMeta: null,
    bundle: null,
    verSnap: '0',

    // Indeks LRA yang sudah dibangun di RAM agar filter/expand < 5ms
    lraEntityLookup: null,
    lraCollapsed: Object.create(null),
    compareBundle: null,
    compareSnapId: '',

    // RKA 16.853 baris dimuat sekali ke RAM + IndexedDB
    rkaRows: [],
    rkaLoadedFolderId: '',
    rkaLoading: false,
    rkaFilteredIndices: [],
    rkaFilteredTotalPagu: 0,
    rkaFilteredNonSsh: 0,
    rkaPage: 1,
    rkaPageSize: 50,

    // Staging file upload Excel
    stagedFiles: { anggaran: null, pendapatan: null, lra: null },
    parsedUpload: { anggaran: null, pendapatan: null, lra: null },
    migScannedId: '',

    // Adaptive polling & idle timer
    lastActivityAt: Date.now(),
    pollTimer: null
  };

  // ==========================================================================
  // HELPERS FORMAT & UI
  // ==========================================================================
  const $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtRp(n) {
    return 'Rp ' + (Number(n) || 0).toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function fmtRpShort(n) {
    return EBKAD_CHARTS.fmtRpShort(n);
  }

  function fmtPct(p) {
    if (p === null || p === undefined || !isFinite(p)) return '-';
    return Number(p).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
  }

  function pipeClass(p) {
    if (p === null || p === undefined || !isFinite(p)) return 'pipe-indigo';
    if (p >= 80) return 'pipe-good';
    if (p >= 50) return 'pipe-warn';
    return 'pipe-crit';
  }

  function pillClass(p) {
    if (p === null || p === undefined || !isFinite(p)) return 'pill-info';
    if (p >= 80) return 'pill-success';
    if (p >= 50) return 'pill-warning';
    return 'pill-danger';
  }

  function toast(msg, type) {
    const stack = $('toastStack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (type || 'info');
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(function () { el.remove(); }, 260);
    }, 3600);
  }

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  function setTelemetry(text, isCached) {
    const el = $('perfTelemetryPill');
    if (!el) return;
    el.textContent = text;
    el.className = 'pill tabular ' + (isCached ? 'pill-success' : 'pill-info');
  }

  // ==========================================================================
  // INITIALIZATION & AUTH GUARD
  // ==========================================================================
  function init() {
    $('upCutoff').value = new Date().toISOString().slice(0, 10);
    bindEvents();
    refreshIcons();

    if (!EBKAD_API.isLiveMode()) {
      $('localModeBanner').classList.remove('hidden');
    }

    const sess = EBKAD_API.getSession();
    if (sess) {
      enterApp(sess);
    } else {
      showLogin();
    }

    // Tangkap event token kadaluarsa dari API
    window.addEventListener('ebkad:unauthorized', function (e) {
      toast(e.detail || 'Sesi berakhir. Silakan login kembali.', 'warning');
      showLogin();
    });

    // Deteksi aktivitas untuk auto-logout 60 menit & adaptive polling
    ['click', 'keydown', 'scroll', 'touchstart'].forEach(function (ev) {
      window.addEventListener(ev, function () { state.lastActivityAt = Date.now(); }, { passive: true });
    });
    document.addEventListener('visibilitychange', scheduleNextPoll);
  }

  function showLogin() {
    clearTimeout(state.pollTimer);
    $('appShell').classList.add('hidden');
    $('loginScreen').classList.remove('hidden');
    refreshIcons();
  }

  async function enterApp(session) {
    $('loginScreen').classList.add('hidden');
    $('appShell').classList.remove('hidden');

    const nama = (session.user && session.user.nama) || 'Kepala BKAD';
    const uname = (session.user && session.user.username) || 'kepala.bkad';
    $('headerUserName').textContent = nama;
    $('headerUserRole').textContent = session.localMode ? 'Pratinjau Lokal (IDB)' : 'Executive Admin';
    $('accDisplayName').textContent = nama;
    $('accDisplayUser').textContent = uname;
    $('sidebarModeTag').textContent = session.localMode ? 'Mode Lokal' : 'GAS Turbo';

    refreshIcons();
    await bootWithSWR();
    scheduleNextPoll();
  }

  // ==========================================================================
  // BOOT SWR (Instan < 50ms dari IndexedDB + Validasi Latar Belakang GAS)
  // ==========================================================================
  async function bootWithSWR(requestedSnapId) {
    const t0 = performance.now();
    const cacheKey = 'swr_boot_' + (requestedSnapId || 'active');

    // 1. Tampilkan cache IndexedDB secara instan bila tersedia
    if (EBKAD_API.isLiveMode()) {
      const cached = await EBKAD_API.idbGet(cacheKey);
      if (cached && cached.activeMeta && cached.activeBundle) {
        applyBootPayload(cached);
        setTelemetry('SWR ' + Math.max(1, Math.round(performance.now() - t0)) + ' ms', true);
      }
    }

    // 2. Sinkronkan dengan server GAS (atau IndexedDB lokal)
    try {
      const res = await EBKAD_API.call('boot', { snapshotId: requestedSnapId || '' }, { noBatch: true });
      if (!res || !res.success) {
        toast((res && res.message) || 'Gagal memuat data awal.', 'error');
        return;
      }
      applyBootPayload(res.data);
      if (EBKAD_API.isLiveMode() && res.data && res.data.activeMeta) {
        EBKAD_API.idbSet(cacheKey, res.data);
      }
      const ms = Math.max(1, Math.round(performance.now() - t0));
      setTelemetry((res.cached ? 'Cache ' : 'Sync ') + ms + ' ms', !!res.cached);
    } catch (err) {
      toast('Koneksi backend terganggu: ' + err.message, 'error');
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

    populateGlobalSelectors();
    updateSidebarSummary();
    renderSnapshotHistory();

    if (!state.bundle || !state.bundle.summary) {
      $('emptyDataState').classList.remove('hidden');
      if (state.currentView !== 'data' && state.currentView !== 'akun') {
        document.querySelectorAll('.view-section').forEach(function (s) { s.classList.add('hidden'); });
      }
      return;
    }

    $('emptyDataState').classList.add('hidden');
    buildLraIndex();
    renderActiveView();
    // Mulai prefetch chunk RKA secara senyap di latar belakang agar klik menu Belanja 0ms!
    prefetchRkaInBackground();
  }

  // Adaptive Polling (Scale Turbo 4.3): berhenti saat tab tersembunyi, 60s saat diam
  function scheduleNextPoll() {
    clearTimeout(state.pollTimer);
    const sess = EBKAD_API.getSession();
    if (!sess) return;

    // Auto-logout jika diam > 60 menit
    if (Date.now() - state.lastActivityAt > IDLE_LOGOUT_MS) {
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
          toast('Snapshot terbaru terdeteksi — memperbarui tampilan...', 'info');
          await bootWithSWR();
        }
      } catch (e) {}
      scheduleNextPoll();
    }, interval);
  }

  // ==========================================================================
  // NAVIGASI ZERO-DELAY ANTAR MENU (< 10ms)
  // ==========================================================================
  function switchView(viewName) {
    if (!PAGE_META[viewName]) return;
    state.currentView = viewName;

    // Update tombol sidebar
    document.querySelectorAll('#sidebarNav .nav-item, .sidebar-footer .nav-item[data-view]').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    // Tutup drawer mobile bila terbuka
    $('sidebar').classList.remove('mobile-open');
    $('sidebarScrim').classList.remove('open');

    // Update header teks
    const meta = PAGE_META[viewName];
    $('pageEyebrow').textContent = meta.eye;
    $('pageTitle').textContent = meta.title;
    $('pageSubtitle').textContent = meta.sub;

    // Tampilkan / sembunyikan Global Control Bar pada halaman non-analitik
    const isAnalytic = ['dashboard', 'lra', 'belanja', 'pendapatan'].indexOf(viewName) > -1;
    $('globalControlBar').classList.toggle('hidden', !isAnalytic);

    const hasData = !!(state.bundle && state.bundle.summary);
    $('emptyDataState').classList.toggle('hidden', hasData || !isAnalytic);

    document.querySelectorAll('.view-section').forEach(function (sec) {
      sec.classList.add('hidden');
    });

    if (hasData || !isAnalytic) {
      const target = $('view-' + viewName);
      if (target) target.classList.remove('hidden');
      renderActiveView();
    }
  }

  function renderActiveView() {
    const t0 = performance.now();
    if (state.currentView === 'dashboard') renderDashboard();
    else if (state.currentView === 'lra') renderLraView();
    else if (state.currentView === 'belanja') renderBelanjaView();
    else if (state.currentView === 'pendapatan') renderPendapatanView();
    else if (state.currentView === 'data') renderDataCenterStats();
    else if (state.currentView === 'akun') loadAccountSecurity();

    const ms = Math.max(1, Math.round(performance.now() - t0));
    if (state.currentView !== 'akun') {
      setTelemetry('Render ' + ms + ' ms', true);
    }
  }

  // ==========================================================================
  // GLOBAL SELECTORS & SIDEBAR SUMMARY
  // ==========================================================================
  function populateGlobalSelectors() {
    const snaps = state.snapshots;
    const years = Array.from(new Set(snaps.map(function (s) { return s.tahun; }))).sort().reverse();
    const stages = Array.from(new Set(snaps.map(function (s) { return s.tahapan; })));

    $('ctrlTahun').innerHTML = years.length
      ? years.map(function (y) { return '<option value="' + esc(y) + '">Tahun ' + esc(y) + '</option>'; }).join('')
      : '<option value="">Tahun: -</option>';

    $('ctrlTahapan').innerHTML = stages.length
      ? stages.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t) + '</option>'; }).join('')
      : '<option value="">Tahapan: -</option>';

    $('ctrlSnapshot').innerHTML = snaps.length
      ? snaps.map(function (s) {
          return '<option value="' + esc(s.snapshot_id) + '">' + esc(s.tanggal_cutoff) + ' · ' + esc(s.tahapan) + (s.is_active ? ' ★' : '') + '</option>';
        }).join('')
      : '<option value="">Cut-Off: Kosong</option>';

    if (state.activeMeta) {
      $('ctrlTahun').value = state.activeMeta.tahun;
      $('ctrlTahapan').value = state.activeMeta.tahapan;
      $('ctrlSnapshot').value = state.activeMeta.snapshot_id;
    }

    // Dropdown komparasi tanggal LRA & Komparasi Tahapan RKA
    const compOpts = ['<option value="">Komparasi Tanggal: Nonaktif</option>'];
    const stageOpts = ['<option value="">Komparasi Tahapan: Nonaktif</option>'];
    snaps.forEach(function (s) {
      if (!state.activeMeta || s.snapshot_id !== state.activeMeta.snapshot_id) {
        compOpts.push('<option value="' + esc(s.snapshot_id) + '">vs ' + esc(s.tanggal_cutoff) + ' (' + esc(s.tahapan) + ')</option>');
        stageOpts.push('<option value="' + esc(s.snapshot_id) + '">vs ' + esc(s.tahapan) + ' ' + esc(s.tahun) + ' (' + esc(s.tanggal_cutoff) + ')</option>');
      }
    });
    $('lraCompareSnap').innerHTML = compOpts.join('');
    if ($('rkaCompareStage')) $('rkaCompareStage').innerHTML = stageOpts.join('');
    $('navBadgeSnap').textContent = String(snaps.length);
  }

  function updateSidebarSummary() {
    const m = state.activeMeta;
    const st = state.bundle && state.bundle.summary && state.bundle.summary.stats;
    if (!m) {
      $('sidebarSnapTitle').textContent = 'Belum Ada Snapshot';
      $('sidebarSnapSub').textContent = 'Unggah 3 file Excel SIPD untuk memulai pemantauan.';
      $('navBadgeRka').textContent = '0';
      return;
    }
    $('sidebarSnapTitle').textContent = m.tahapan + ' ' + m.tahun;
    $('sidebarSnapSub').textContent = 'Cut-Off: ' + m.tanggal_cutoff + ' · ' + (st ? st.rkaRows.toLocaleString('id-ID') : m.total_rows) + ' item RKA';
    $('navBadgeRka').textContent = st ? st.rkaRows.toLocaleString('id-ID') : String(m.total_rows || 0);
    $('navBadgeLra').textContent = state.entityMode === 'induk' ? String(st ? st.uniqueSkpd : 39) : String(st ? st.uniqueSubUnit : 126);
  }

  // ==========================================================================
  // VIEW 1 — DASHBOARD EKSEKUTIF
  // ==========================================================================
  function renderDashboard() {
    if (!state.bundle || !state.bundle.summary) return;
    const sum = state.bundle.summary;
    const b = sum.baseline;
    const lra = state.bundle.lra;

    // 1. 5 KPI Cards
    $('kpiPendReal').textContent = fmtRpShort(b.pendapatanReal);
    $('kpiPendAngg').textContent = fmtRpShort(b.pendapatanAngg);
    $('kpiPendPct').textContent = fmtPct(b.pendapatanPct);
    $('kpiPendPct').className = 'pill tabular ' + pillClass(b.pendapatanPct);
    $('kpiPendBar').style.width = Math.min(100, Math.max(0, b.pendapatanPct || 0)) + '%';
    $('kpiPendBar').className = 'kpi-mini-bar-fill ' + pipeClass(b.pendapatanPct);

    $('kpiBelReal').textContent = fmtRpShort(b.belanjaReal);
    $('kpiBelAngg').textContent = fmtRpShort(b.belanjaAngg);
    $('kpiBelPct').textContent = fmtPct(b.belanjaPct);
    $('kpiBelPct').className = 'pill tabular ' + pillClass(b.belanjaPct);
    $('kpiBelBar').style.width = Math.min(100, Math.max(0, b.belanjaPct || 0)) + '%';
    $('kpiBelBar').className = 'kpi-mini-bar-fill ' + pipeClass(b.belanjaPct);

    $('kpiPembReal').textContent = fmtRpShort(b.pembiayaanReal);
    $('kpiPembAngg').textContent = fmtRpShort(b.pembiayaanAngg);
    $('kpiPembPct').textContent = fmtPct(b.pembiayaanPct);
    $('kpiPembBar').style.width = Math.min(100, Math.max(0, b.pembiayaanPct || 0)) + '%';

    $('kpiSurplusReal').textContent = fmtRpShort(b.surplusReal);
    $('kpiSurplusAngg').textContent = b.surplusAngg < 0 ? '(' + fmtRpShort(Math.abs(b.surplusAngg)) + ')' : fmtRpShort(b.surplusAngg);
    $('kpiSurplusBadge').textContent = b.surplusReal >= 0 ? 'Surplus' : 'Defisit';
    $('kpiSurplusBadge').className = 'pill ' + (b.surplusReal >= 0 ? 'pill-success' : 'pill-danger');

    $('kpiSilpaReal').textContent = fmtRpShort(b.silpaReal);
    $('kpiSilpaAngg').textContent = fmtRpShort(b.silpaAngg);

    // 2. Pipa Serapan (6 Pos Utama: PAD, Transfer, Operasi, Modal, BTT, Belanja Transfer)
    const pipeCodes = ['4.1', '4.2', '5.1', '5.2', '5.3', '5.4'];
    const pipeGroups = sum.groups.filter(function (g) { return pipeCodes.indexOf(g.kode) > -1; });
    $('dashPipelineList').innerHTML = pipeGroups.map(function (g) {
      const w = Math.min(100, Math.max(0, g.pct || 0)).toFixed(1);
      return '<div class="pipeline-row">' +
        '<div class="pipeline-meta">' +
          '<strong>' + esc(g.nama) + '</strong>' +
          '<span class="tabular">' + fmtRpShort(g.real) + ' / ' + fmtRpShort(g.angg) + '</span>' +
        '</div>' +
        '<div class="pipe-track"><div class="pipe-fill ' + pipeClass(g.pct) + '" style="width:' + w + '%"></div></div>' +
        '<div class="pipe-pct tabular" style="color:' + EBKAD_CHARTS.thresholdColor(g.pct) + '">' + fmtPct(g.pct) + '</div>' +
      '</div>';
    }).join('');

    // 3. Early Warning Panel
    const alerts = sum.alerts || [];
    $('earlyWarningBadge').textContent = alerts.length + ' Alert';
    const bellBadge = $('alertCountBadge');
    bellBadge.textContent = String(alerts.length);
    bellBadge.classList.toggle('hidden', alerts.length === 0);

    $('dashAlertList').innerHTML = alerts.length
      ? alerts.map(function (a) {
          return '<div class="alert-item ' + (a.severity === 'warning' ? 'warn-tone' : '') + '">' +
            '<div><strong>' + esc(a.title) + '</strong><span>' + esc(a.subtitle) + '</span></div>' +
            '<span class="pill tabular ' + (a.severity === 'warning' ? 'pill-warning' : 'pill-danger') + '">' + fmtPct(a.pct) + '</span>' +
          '</div>';
        }).join('')
      : '<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:13px">Tidak ada pos anggaran kritis (&lt;50%) terdeteksi.</div>';

    // 4. Donut Komposisi
    renderDashboardDonut();

    // 5. Kurva S Tren Realisasi
    EBKAD_CHARTS.renderTrendCurve('chartDashTrend', state.trend, b, state.activeMeta ? state.activeMeta.tanggal_cutoff : '');

    // 6. Rasio Fiskal Daerah
    const fr = sum.fiscalRatios;
    $('dashFiscalRatios').innerHTML = [
      { title: 'Rasio Kemandirian Fiskal', sub: 'PAD terhadap Dana Transfer', val: fmtPct(fr.kemandirianFiskal) },
      { title: 'Derajat Desentralisasi', sub: 'Kontribusi PAD terhadap Pendapatan', val: fmtPct(fr.derajatDesentralisasi) },
      { title: 'Proporsi Belanja Modal vs Operasi', sub: 'Modal ' + fmtPct(fr.proporsiBelanjaModal) + ' · Operasi ' + fmtPct(fr.proporsiBelanjaOperasi), val: fmtPct(fr.proporsiBelanjaModal) }
    ].map(function (x) {
      return '<div class="ratio-tile"><div><strong>' + x.title + '</strong><span>' + x.sub + '</span></div><div class="ratio-num tabular">' + x.val + '</div></div>';
    }).join('');

    // 7. Top 5 & Bottom 5 SKPD (mengikuti toggle SKPD Induk vs Sub-Unit secara instan!)
    const sourceList = state.entityMode === 'induk' ? lra.parents : lra.entities;
    const modeLabel = state.entityMode === 'induk' ? 'Mode SKPD Induk (39)' : 'Mode Sub-Unit / UPT (126)';
    $('top5SubLabel').textContent = modeLabel;
    $('bot5SubLabel').textContent = modeLabel;

    const ranked = sourceList
      .filter(function (x) { return x.belAngg > 0; })
      .map(function (x) { return { name: x.name, pct: (x.belReal / x.belAngg) * 100, real: x.belReal, angg: x.belAngg }; })
      .sort(function (a, b) { return b.pct - a.pct; });

    const renderMiniRows = function (arr, isTop) {
      return arr.map(function (x, i) {
        return '<tr>' +
          '<td class="tabular" style="font-weight:700;color:var(--text-muted)">' + (i + 1) + '</td>' +
          '<td title="' + esc(x.name) + '" style="max-width:190px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(x.name) + '</td>' +
          '<td class="num"><span class="pill tabular ' + (isTop ? 'pill-success' : pillClass(x.pct)) + '">' + fmtPct(x.pct) + '</span></td>' +
        '</tr>';
      }).join('') || '<tr><td colspan="3" style="text-align:center;color:var(--text-muted)">Tidak ada data</td></tr>';
    };

    $('dashTop5Body').innerHTML = renderMiniRows(ranked.slice(0, 5), true);
    $('dashBot5Body').innerHTML = renderMiniRows(ranked.slice(-5).reverse(), false);
  }

  function renderDashboardDonut() {
    if (!state.bundle || !state.bundle.summary) return;
    const groups = state.bundle.summary.groups;
    const filtered = groups
      .filter(function (g) { return g.jenis === state.donutTab; })
      .map(function (g) { return { name: g.nama, value: g.real }; });
    EBKAD_CHARTS.renderDonut(
      'chartDashDonut', 'dashDonutLegend', 'dashDonutVal', 'dashDonutSub',
      filtered, state.donutTab === 'pendapatan' ? 'Real. Pendapatan' : 'Real. Belanja'
    );
  }

  // ==========================================================================
  // VIEW 2 — PENATAUSAHAAN & LRA INTERAKTIF
  // ==========================================================================
  function buildLraIndex() {
    const lra = state.bundle.lra;
    if (!lra) return;

    // Map sparse tuple per entitas & per parent agar switch entitas < 3ms!
    const byEntity = Object.create(null);
    const byParent = Object.create(null);

    for (let i = 0; i < lra.sparse.length; i++) {
      const t = lra.sparse[i]; // [accIdx, entIdx, angg, real]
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
    const opts = ['<option value="__ALL__">Konsolidasi Seluruh Daerah</option>'];

    if (state.entityMode === 'induk') {
      lra.parents.forEach(function (p) {
        opts.push('<option value="P:' + esc(p.name) + '">' + esc(p.name) + ' (' + p.childCount + ' unit)</option>');
      });
    } else {
      lra.entities.forEach(function (e) {
        const tag = e.flagAnggaranDiInduk ? ' [Anggaran di Induk]' : '';
        opts.push('<option value="E:' + e.idx + '">' + esc(e.name) + tag + '</option>');
      });
    }
    $('lraFilterEntity').innerHTML = opts.join('');
    if (Array.from($('lraFilterEntity').options).some(function (o) { return o.value === prev; })) {
      $('lraFilterEntity').value = prev;
    } else {
      $('lraFilterEntity').value = '__ALL__';
    }
  }

  function renderLraView() {
    if (!state.bundle || !state.bundle.lra) return;
    const lra = state.bundle.lra;

    // 1. Grouped Bar Kelompok Akun
    EBKAD_CHARTS.renderGroupedBar('chartLraGroup', state.bundle.summary.groups);

    // 2. Horizontal Bar Ranking SKPD
    const sourceList = state.entityMode === 'induk' ? lra.parents : lra.entities;
    const order = $('lraRankOrder').value || 'desc';
    $('lraRankSub').textContent = state.entityMode === 'induk'
      ? 'Menampilkan 39 SKPD Induk (Terkonsolidasi seluruh UPT/RSUD/Puskesmas/Bagian/Kelurahan)'
      : 'Menampilkan 126 Sub-Unit / UPT / Kelurahan individual';

    const ranked = sourceList
      .filter(function (x) { return x.belAngg > 0; })
      .map(function (x) { return { name: x.name, angg: x.belAngg, real: x.belReal, pct: (x.belReal / x.belAngg) * 100 }; })
      .sort(function (a, b) { return order === 'desc' ? b.pct - a.pct : a.pct - b.pct; });

    EBKAD_CHARTS.renderHorizontalRanking('chartLraRank', ranked);

    // 3. Tabel LRA Hierarkis
    renderLraTable();
  }

  function computeLraRows(includeHiddenByCollapse) {
    const lra = state.bundle.lra;
    const sel = $('lraFilterEntity').value || '__ALL__';
    const maxLvl = Number($('lraFilterLevel').value) || 6;
    const q = ($('lraSearchInput').value || '').trim().toLowerCase();

    let entMap = null;
    let entityFlagInduk = false;
    let selectedLabel = '';

    if (sel.indexOf('P:') === 0) {
      selectedLabel = sel.slice(2);
      entMap = state.lraEntityLookup.byParent[selectedLabel] || Object.create(null);
    } else if (sel.indexOf('E:') === 0) {
      const idx = Number(sel.slice(2));
      const ent = lra.entities[idx];
      selectedLabel = ent ? ent.name : '';
      entityFlagInduk = !!(ent && ent.flagAnggaranDiInduk);
      entMap = state.lraEntityLookup.byEntity[idx] || Object.create(null);
    }

    // Banner khusus unit BLUD/UPT beranggaran Rp 0
    const banner = $('lraEntityBanner');
    if (entityFlagInduk) {
      const ent = lra.entities[Number(sel.slice(2))];
      banner.textContent = 'ℹ️ ' + ent.name + ' memiliki realisasi dengan pagu terpusat di SKPD Induk (' + ent.parent + '). Persentase ditandai "Anggaran Terpusat di Induk" untuk mencegah error Infinity%/NaN%.';
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }

    // Komparasi snapshot tanggal lain (opsional)
    let compMap = null;
    if (state.compareBundle && state.compareBundle.lra) {
      compMap = Object.create(null);
      state.compareBundle.lra.accounts.forEach(function (a) { compMap[a[0]] = a[4]; });
    }

    const out = [];
    const accounts = lra.accounts;

    for (let i = 0; i < accounts.length; i++) {
      const acc = accounts[i]; // [kode, uraian, level, konsAngg, konsReal]
      const kode = acc[0], uraian = acc[1], level = acc[2];
      if (level > maxLvl) continue;

      let angg = acc[3], real = acc[4];
      if (entMap) {
        const pair = entMap[i];
        if (!pair) continue;
        angg = pair[0];
        real = pair[1];
      }

      if (q && kode.toLowerCase().indexOf(q) === -1 && uraian.toLowerCase().indexOf(q) === -1) {
        continue;
      }

      // Cek apakah ancestor sedang di-collapse (kecuali saat sedang mencari kata kunci)
      if (!includeHiddenByCollapse && !q && level > 1) {
        const parts = kode.split('.');
        let hidden = false;
        for (let k = 1; k < parts.length; k++) {
          const anc = parts.slice(0, k).join('.');
          if (state.lraCollapsed[anc]) { hidden = true; break; }
        }
        if (hidden) continue;
      }

      const isIndukFlag = angg === 0 && real > 0;
      const pct = angg > 0 ? (real / angg) * 100 : null;
      const sisa = kode.indexOf('5') === 0 ? (angg - real) : (real - angg);

      const prevReal = compMap ? (compMap[kode] || 0) : 0;
      const deltaRp = compMap ? (real - prevReal) : 0;
      const deltaPct = (compMap && prevReal > 0) ? (deltaRp / prevReal) * 100 : null;

      // Cek apakah punya child pada baris berikutnya
      const hasChild = (i + 1 < accounts.length) && accounts[i + 1][0].indexOf(kode + '.') === 0 && level < maxLvl;

      out.push({
        kode: kode, uraian: uraian, level: level, angg: angg, real: real,
        sisa: sisa, pct: pct, isIndukFlag: isIndukFlag, hasChild: hasChild,
        deltaRp: deltaRp, deltaPct: deltaPct
      });
    }
    return out;
  }

  function renderLraTable() {
    const compareActive = !!(state.compareBundle && state.compareSnapId);
    const rows = computeLraRows(false);
    $('lraTableCount').textContent = rows.length.toLocaleString('id-ID') + ' rekening ditampilkan';

    $('lraTableHead').innerHTML = '<tr>' +
      '<th>Kode Rekening</th><th>Uraian</th><th class="num">Anggaran (Rp)</th><th class="num">Realisasi (Rp)</th>' +
      '<th class="num">Sisa / Lebih-(Kurang)</th><th style="width:170px">Pipa &amp; % Capaian</th>' +
      (compareActive ? '<th class="num">Delta Δ Rp</th><th class="num">Δ %</th>' : '') +
    '</tr>';

    if (!rows.length) {
      $('lraTableBody').innerHTML = '<tr><td colspan="' + (compareActive ? 8 : 6) + '" style="text-align:center;padding:30px;color:var(--text-muted)">Tidak ada rekening yang cocok dengan filter.</td></tr>';
      return;
    }

    const html = rows.map(function (r) {
      const indent = (r.level - 1) * 16;
      const toggleBtn = r.hasChild
        ? '<button type="button" class="tree-btn" data-toggle-kode="' + esc(r.kode) + '">' + (state.lraCollapsed[r.kode] ? '+' : '−') + '</button>'
        : '<span style="display:inline-block;width:28px"></span>';

      const pctCell = r.isIndukFlag
        ? '<span class="pill pill-info">Anggaran Terpusat di Induk</span>'
        : '<div style="display:flex;align-items:center;gap:8px">' +
            '<div class="pipe-track" style="flex:1;height:8px"><div class="pipe-fill ' + pipeClass(r.pct) + '" style="width:' + Math.min(100, Math.max(0, r.pct || 0)).toFixed(1) + '%"></div></div>' +
            '<span class="pill tabular ' + pillClass(r.pct) + '">' + fmtPct(r.pct) + '</span>' +
          '</div>';

      const cls = r.level === 1 ? 'lvl-1' : (r.level === 2 ? 'lvl-2' : '');
      return '<tr class="' + cls + '">' +
        '<td class="tabular" style="white-space:nowrap;padding-left:' + (12 + indent) + 'px">' + toggleBtn + esc(r.kode) + '</td>' +
        '<td>' + esc(r.uraian) + '</td>' +
        '<td class="num">' + fmtRp(r.angg) + '</td>' +
        '<td class="num">' + fmtRp(r.real) + '</td>' +
        '<td class="num" style="color:' + (r.sisa < 0 ? '#dc2626' : 'inherit') + '">' + fmtRp(r.sisa) + '</td>' +
        '<td>' + pctCell + '</td>' +
        (compareActive
          ? '<td class="num" style="color:' + (r.deltaRp >= 0 ? '#166534' : '#dc2626') + '">' + (r.deltaRp >= 0 ? '+' : '') + fmtRp(r.deltaRp) + '</td>' +
            '<td class="num"><span class="pill pill-info tabular">' + fmtPct(r.deltaPct) + '</span></td>'
          : '') +
      '</tr>';
    }).join('');

    $('lraTableBody').innerHTML = html;
  }

  // ==========================================================================
  // VIEW 3 — EKSPLORASI BELANJA & RKA/DPA (16.853 ITEM + 9 CASCADING FILTER)
  // ==========================================================================
  async function prefetchRkaInBackground() {
    if (!state.activeMeta || !state.bundle || !state.bundle.rkaMeta) return;
    const folderId = state.activeMeta.drive_folder_id;
    const totalChunks = state.bundle.rkaMeta.totalChunks || state.bundle.rkaChunks || 0;
    if (!totalChunks || state.rkaLoadedFolderId === folderId || state.rkaLoading) return;

    state.rkaLoading = true;
    try {
      // Cek cache IndexedDB dulu (0ms load pada kunjungan berikutnya!)
      const idbKey = 'rka_rows_' + folderId;
      const cached = await EBKAD_API.idbGet(idbKey);
      if (cached && Array.isArray(cached) && cached.length > 0) {
        state.rkaRows = cached;
        state.rkaLoadedFolderId = folderId;
        state.rkaLoading = false;
        if (state.currentView === 'belanja') {
          populateRkaCascadingFilters();
          applyRkaFilters();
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
          $('rkaChunkStatus').textContent = 'Memuat chunk RKA ' + i + '/' + totalChunks + ' (' + all.length.toLocaleString('id-ID') + ' baris)...';
        }
      }
      state.rkaRows = all;
      state.rkaLoadedFolderId = folderId;
      await EBKAD_API.idbSet(idbKey, all);
      if (state.currentView === 'belanja') {
        populateRkaCascadingFilters();
        applyRkaFilters();
      }
    } catch (e) {
      if (state.currentView === 'belanja') {
        $('rkaChunkStatus').textContent = 'Gagal memuat rincian RKA: ' + e.message;
      }
    } finally {
      state.rkaLoading = false;
    }
  }

  function renderBelanjaView() {
    if (!state.bundle || !state.bundle.summary) return;
    const agg = state.bundle.summary.belanjaAggregates || { urusan: [], sumberDana: [], jenisBelanja: [] };

    EBKAD_CHARTS.renderDonut('chartRkaUrusan', 'rkaUrusanLegend', 'rkaUrusanVal', 'rkaUrusanSub', agg.urusan, '8 Urusan');
    EBKAD_CHARTS.renderDonut('chartRkaSumber', 'rkaSumberLegend', 'rkaSumberVal', 'rkaSumberSub', agg.sumberDana, 'Sumber Dana');

    const totalJenis = agg.jenisBelanja.reduce(function (s, x) { return s + x.value; }, 0) || 1;
    $('rkaJenisPipeline').innerHTML = agg.jenisBelanja.map(function (j) {
      const p = (j.value / totalJenis) * 100;
      return '<div class="pipeline-row" style="grid-template-columns:160px 1fr 56px">' +
        '<div class="pipeline-meta"><strong>' + esc(j.name) + '</strong><span class="tabular">' + fmtRpShort(j.value) + '</span></div>' +
        '<div class="pipe-track"><div class="pipe-fill pipe-indigo" style="width:' + p.toFixed(1) + '%"></div></div>' +
        '<div class="pipe-pct tabular">' + p.toFixed(1) + '%</div>' +
      '</div>';
    }).join('');

    if (state.rkaLoadedFolderId !== (state.activeMeta && state.activeMeta.drive_folder_id)) {
      $('rkaChunkStatus').textContent = 'Mengambil rincian 16.853 item RKA/DPA dari cache...';
      prefetchRkaInBackground();
    } else {
      populateRkaCascadingFilters();
      applyRkaFilters();
    }
  }

  function populateRkaCascadingFilters() {
    const dicts = state.bundle && state.bundle.rkaMeta && state.bundle.rkaMeta.dicts;
    if (!dicts) return;

    const fillSelect = function (id, placeholder, list, currentVal) {
      const el = $(id);
      const opts = ['<option value="">' + placeholder + '</option>'];
      list.forEach(function (item) {
        opts.push('<option value="' + item.idx + '">' + esc(item.label) + '</option>');
      });
      el.innerHTML = opts.join('');
      if (currentVal !== '' && list.some(function (x) { return String(x.idx) === String(currentVal); })) {
        el.value = currentVal;
      }
    };

    const fU = $('fRkaUrusan').value;
    const fS = $('fRkaSkpd').value;
    const fSub = $('fRkaSubUnit').value;
    const fP = $('fRkaProgram').value;
    const fK = $('fRkaKegiatan').value;
    const fSK = $('fRkaSubKegiatan').value;
    const fSD = $('fRkaSumber').value;
    const fR = $('fRkaRekening').value;

    const sets = { u: new Set(), s: new Set(), sub: new Set(), p: new Set(), k: new Set(), sk: new Set(), sd: new Set(), r: new Set() };
    const rows = state.rkaRows;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      sets.u.add(r[0]);
      if (fU !== '' && r[0] !== Number(fU)) continue;
      sets.s.add(r[1]);
      if (fS !== '' && r[1] !== Number(fS)) continue;
      sets.sub.add(r[2]);
      if (fSub !== '' && r[2] !== Number(fSub)) continue;
      sets.p.add(r[3]);
      if (fP !== '' && r[3] !== Number(fP)) continue;
      sets.k.add(r[4]);
      if (fK !== '' && r[4] !== Number(fK)) continue;
      sets.sk.add(r[5]);
      if (fSK !== '' && r[5] !== Number(fSK)) continue;
      sets.sd.add(r[6]);
      sets.r.add(r[7]);
    }

    const toArr = function (set, dictArr) {
      return Array.from(set).map(function (idx) { return { idx: idx, label: dictArr[idx] || '-' }; })
        .sort(function (a, b) { return a.label.localeCompare(b.label); });
    };

    fillSelect('fRkaUrusan', '1. Semua Urusan (' + sets.u.size + ')', toArr(sets.u, dicts.urusan), fU);
    fillSelect('fRkaSkpd', '2. Semua SKPD (' + sets.s.size + ')', toArr(sets.s, dicts.skpd), fS);
    fillSelect('fRkaSubUnit', '3. Semua Sub-Unit (' + sets.sub.size + ')', toArr(sets.sub, dicts.subUnit), fSub);
    fillSelect('fRkaProgram', '4. Semua Program (' + sets.p.size + ')', toArr(sets.p, dicts.program), fP);
    fillSelect('fRkaKegiatan', '5. Semua Kegiatan (' + sets.k.size + ')', toArr(sets.k, dicts.kegiatan), fK);
    fillSelect('fRkaSubKegiatan', '6. Semua Sub-Kegiatan (' + sets.sk.size + ')', toArr(sets.sk, dicts.subKegiatan), fSK);
    fillSelect('fRkaSumber', '7. Semua Sumber Dana (' + sets.sd.size + ')', toArr(sets.sd, dicts.sumberDana), fSD);
    fillSelect('fRkaRekening', '8. Semua Kode Rekening (' + sets.r.size + ')', toArr(sets.r, dicts.kodeRek), fR);
  }

  function applyRkaFilters(resetPage) {
    const dicts = state.bundle && state.bundle.rkaMeta && state.bundle.rkaMeta.dicts;
    if (!dicts) return;

    const fU = $('fRkaUrusan').value;
    const fS = $('fRkaSkpd').value;
    const fSub = $('fRkaSubUnit').value;
    const fP = $('fRkaProgram').value;
    const fK = $('fRkaKegiatan').value;
    const fSK = $('fRkaSubKegiatan').value;
    const fSD = $('fRkaSumber').value;
    const fR = $('fRkaRekening').value;
    const fSsh = $('fRkaSsh').value;
    const q = ($('rkaSearchAudit').value || '').trim().toLowerCase();

    const rows = state.rkaRows;
    const matched = [];
    let totalPagu = 0;
    let nonSsh = 0;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (fU !== '' && r[0] !== Number(fU)) continue;
      if (fS !== '' && r[1] !== Number(fS)) continue;
      if (fSub !== '' && r[2] !== Number(fSub)) continue;
      if (fP !== '' && r[3] !== Number(fP)) continue;
      if (fK !== '' && r[4] !== Number(fK)) continue;
      if (fSK !== '' && r[5] !== Number(fSK)) continue;
      if (fSD !== '' && r[6] !== Number(fSD)) continue;
      if (fR !== '' && r[7] !== Number(fR)) continue;
      if (fSsh === 'ssh' && r[9] === 1) continue;
      if (fSsh === 'nonssh' && r[9] === 0) continue;

      if (q) {
        const hay = (
          dicts.skpd[r[1]] + ' ' + dicts.subUnit[r[2]] + ' ' + dicts.subKegiatan[r[5]] + ' ' +
          dicts.kodeRek[r[7]] + ' ' + dicts.namaRek[r[8]] + ' ' + r[10] + ' ' + dicts.sumberDana[r[6]]
        ).toLowerCase();
        if (hay.indexOf(q) === -1) continue;
      }

      matched.push(i);
      totalPagu += r[11];
      if (r[9] === 1) nonSsh++;
    }

    state.rkaFilteredIndices = matched;
    state.rkaFilteredTotalPagu = totalPagu;
    state.rkaFilteredNonSsh = nonSsh;
    if (resetPage !== false) state.rkaPage = 1;

    $('rkaFilteredTotal').textContent = fmtRp(totalPagu);
    $('rkaTableFooterTotal').textContent = fmtRp(totalPagu);
    $('rkaFilteredCountPill').textContent = matched.length.toLocaleString('id-ID') + ' Item';
    $('rkaNonSshPill').textContent = nonSsh.toLocaleString('id-ID') + ' Non-SSH';
    $('rkaChunkStatus').textContent = 'Terindeks di memori: ' + rows.length.toLocaleString('id-ID') + ' item (Filter < 15ms)';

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
      $('rkaTableBody').innerHTML = '<tr><td colspan="8" style="text-align:center;padding:30px;color:var(--text-muted)">Tidak ada rincian belanja yang sesuai filter.</td></tr>';
    } else {
      const parts = [];
      for (let k = start; k < end; k++) {
        const r = state.rkaRows[state.rkaFilteredIndices[k]];
        parts.push(
          '<tr>' +
            '<td class="tabular" style="color:var(--text-muted)">' + (k + 1) + '</td>' +
            '<td><strong style="display:block;font-size:12px">' + esc(dicts.skpd[r[1]]) + '</strong><span style="font-size:11px;color:var(--text-muted)">' + esc(dicts.subUnit[r[2]]) + '</span></td>' +
            '<td style="max-width:210px;font-size:12px">' + esc(dicts.subKegiatan[r[5]]) + '</td>' +
            '<td class="tabular" style="white-space:nowrap;font-size:11.5px">' + esc(dicts.kodeRek[r[7]]) + '</td>' +
            '<td style="max-width:250px"><strong style="display:block;font-size:12px">' + esc(r[10]) + '</strong><span style="font-size:11px;color:var(--text-muted)">' + esc(dicts.namaRek[r[8]]) + '</span></td>' +
            '<td style="font-size:11.5px">' + esc(dicts.sumberDana[r[6]]) + '</td>' +
            '<td><span class="pill ' + (r[9] === 1 ? 'pill-warning' : 'pill-success') + '">' + (r[9] === 1 ? 'Non-SSH' : 'SSH') + '</span></td>' +
            '<td class="num">' + fmtRp(r[11]) + '</td>' +
          '</tr>'
        );
      }
      $('rkaTableBody').innerHTML = parts.join('');
    }

    $('rkaPageInfo').textContent = 'Menampilkan ' + (total ? (start + 1) : 0).toLocaleString('id-ID') + '–' + end.toLocaleString('id-ID') + ' dari ' + total.toLocaleString('id-ID') + ' item (Hal. ' + state.rkaPage + '/' + totalPages + ')';

    $('rkaPaginationControls').innerHTML =
      '<button type="button" class="btn btn-secondary btn-sm" data-rka-page="1" ' + (state.rkaPage <= 1 ? 'disabled' : '') + '>«</button>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-rka-page="' + (state.rkaPage - 1) + '" ' + (state.rkaPage <= 1 ? 'disabled' : '') + '>Prev</button>' +
      '<span class="pill pill-info tabular">' + state.rkaPage + ' / ' + totalPages + '</span>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-rka-page="' + (state.rkaPage + 1) + '" ' + (state.rkaPage >= totalPages ? 'disabled' : '') + '>Next</button>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-rka-page="' + totalPages + '" ' + (state.rkaPage >= totalPages ? 'disabled' : '') + '>»</button>';
  }

  // ==========================================================================
  // VIEW 4 — ANALISA PENDAPATAN DAERAH
  // ==========================================================================
  function renderPendapatanView() {
    if (!state.bundle || !state.bundle.pendapatan) return;
    const p = state.bundle.pendapatan;

    EBKAD_CHARTS.renderDonut(
      'chartPendOpd', 'pendOpdLegend', 'pendOpdVal', 'pendOpdSub',
      p.opdContribution.map(function (o) { return { name: o.opd, value: o.target }; }),
      p.opdContribution.length + ' OPD'
    );
    EBKAD_CHARTS.renderRevCategoryBar('chartPendCat', p.revCategories);

    // Efektivitas PAD (>100% vs <50%)
    renderPadEffectiveness();

    // Integrasi 3 RSUD + 14 Puskesmas Dinkes
    const dk = p.dinkesPad || { targetInduk: 0, realisasiKonsolidasi: 0, units: [] };
    const dkPct = dk.targetInduk > 0 ? (dk.realisasiKonsolidasi / dk.targetInduk) * 100 : 0;
    $('dinkesSummaryText').textContent = 'Target Induk Dinkes: ' + fmtRpShort(dk.targetInduk) + ' · Realisasi Terkonsolidasi (' + dk.units.length + ' unit): ' + fmtRpShort(dk.realisasiKonsolidasi);
    $('dinkesPctPill').textContent = fmtPct(dkPct);
    $('dinkesPctPill').className = 'pill tabular ' + pillClass(dkPct);

    $('pendDinkesBody').innerHTML = dk.units
      .slice().sort(function (a, b) { return b.padReal - a.padReal; })
      .map(function (u) {
        return '<tr>' +
          '<td style="font-weight:600">' + esc(u.name) + '</td>' +
          '<td><span class="pill pill-neutral">' + esc(u.kategori) + '</span></td>' +
          '<td class="num">' + fmtRp(u.padReal) + '</td>' +
          '<td>' + (u.flagAnggaranDiInduk ? '<span class="pill pill-info">Anggaran di Induk</span>' : '<span class="pill pill-success">Induk</span>') + '</td>' +
        '</tr>';
      }).join('') || '<tr><td colspan="4" style="text-align:center;color:var(--text-muted)">Tidak ada data unit kesehatan</td></tr>';

    // Dropdown filter OPD
    const prevOpd = $('pendFilterOpd').value;
    $('pendFilterOpd').innerHTML = '<option value="">Semua OPD Pengelola (' + p.opdContribution.length + ')</option>' +
      p.opdContribution.map(function (o) { return '<option value="' + esc(o.opd) + '">' + esc(o.opd) + '</option>'; }).join('');
    if (prevOpd) $('pendFilterOpd').value = prevOpd;

    renderPendapatanTable();
  }

  function renderPadEffectiveness() {
    const accounts = (state.bundle && state.bundle.pendapatan && state.bundle.pendapatan.accounts) || [];
    const padOnly = accounts.filter(function (a) { return a.kode.indexOf('4.1') === 0 && a.target > 0; });
    const filtered = state.padTab === 'over'
      ? padOnly.filter(function (a) { return a.pct !== null && a.pct >= 100; }).sort(function (a, b) { return b.pct - a.pct; })
      : padOnly.filter(function (a) { return a.pct !== null && a.pct < 50; }).sort(function (a, b) { return a.pct - b.pct; });

    $('pendEffectBody').innerHTML = filtered.map(function (a) {
      return '<tr>' +
        '<td><strong style="display:block;font-size:12px">' + esc(a.nama) + '</strong><span style="font-size:11px;color:var(--text-muted)">' + esc(a.kode) + '</span></td>' +
        '<td style="font-size:11.5px">' + esc(a.opd) + '</td>' +
        '<td class="num">' + fmtRpShort(a.target) + '</td>' +
        '<td class="num">' + fmtRpShort(a.realisasi) + '</td>' +
        '<td class="num"><span class="pill tabular ' + (state.padTab === 'over' ? 'pill-success' : 'pill-danger') + '">' + fmtPct(a.pct) + '</span></td>' +
      '</tr>';
    }).join('') || '<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--text-muted)">Tidak ada akun PAD pada kategori ini.</td></tr>';
  }

  function renderPendapatanTable() {
    const accounts = (state.bundle && state.bundle.pendapatan && state.bundle.pendapatan.accounts) || [];
    const opd = $('pendFilterOpd').value;
    const q = ($('pendSearchInput').value || '').trim().toLowerCase();

    const list = accounts.filter(function (a) {
      if (opd && a.opd !== opd) return false;
      if (q && (a.kode + ' ' + a.nama + ' ' + a.opd).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });

    $('pendAccCount').textContent = list.length + ' dari ' + accounts.length + ' kode akun pendapatan';
    $('pendTableBody').innerHTML = list.map(function (a) {
      const w = Math.min(100, Math.max(0, a.pct || 0)).toFixed(1);
      return '<tr>' +
        '<td class="tabular" style="white-space:nowrap">' + esc(a.kode) + '</td>' +
        '<td><strong>' + esc(a.nama) + '</strong></td>' +
        '<td style="font-size:12px">' + esc(a.opd) + '</td>' +
        '<td class="num">' + fmtRp(a.target) + '</td>' +
        '<td class="num">' + fmtRp(a.realisasi) + '</td>' +
        '<td><div style="display:flex;align-items:center;gap:8px">' +
          '<div class="pipe-track" style="flex:1;height:8px"><div class="pipe-fill ' + pipeClass(a.pct) + '" style="width:' + w + '%"></div></div>' +
          '<span class="pill tabular ' + pillClass(a.pct) + '">' + fmtPct(a.pct) + '</span>' +
        '</div></td>' +
        '<td style="font-size:11.5px;color:var(--text-muted);max-width:190px">' + esc(a.keterangan) + '</td>' +
      '</tr>';
    }).join('') || '<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--text-muted)">Tidak ada akun pendapatan yang cocok.</td></tr>';
  }

  // ==========================================================================
  // VIEW 5 — PUSAT DATA, CHUNKED UPLOAD & MIGRASI DATABASE
  // ==========================================================================
  function renderDataCenterStats() {
    const m = state.activeMeta;
    const st = state.bundle && state.bundle.summary && state.bundle.summary.stats;
    $('dbStatActive').textContent = m ? (m.tahapan + ' ' + m.tahun) : 'Belum ada';
    $('dbStatCutoff').textContent = m ? ('Cut-Off: ' + m.tanggal_cutoff) : 'Silakan unggah 3 file Excel';
    $('dbStatRows').textContent = st ? st.totalRowsIndexed.toLocaleString('id-ID') : '0';
    $('dbStatClean').textContent = st ? st.sanitizedCount.toLocaleString('id-ID') : '0';
    $('dbStatAnomaly').textContent = st ? (st.anomalyUnitsCount + ' unit BLUD Rp 0 · ' + st.nonSshCount + ' Non-SSH') : '-';
    $('dbStatStorage').textContent = EBKAD_API.isLiveMode() ? 'Drive + Sheets + CacheX' : 'IndexedDB Lokal';
    $('dbStatSnapCount').textContent = state.snapshots.length + ' arsip snapshot tersimpan';
    renderSnapshotHistory();
  }

  function renderSnapshotHistory() {
    const body = $('snapshotHistoryBody');
    if (!body) return;
    if (!state.snapshots.length) {
      body.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--text-muted)">Belum ada arsip snapshot tersimpan.</td></tr>';
      return;
    }
    body.innerHTML = state.snapshots.map(function (s) {
      return '<tr>' +
        '<td><strong>' + esc(s.tahun) + '</strong> · ' + esc(s.tahapan) + '</td>' +
        '<td class="tabular">' + esc(s.tanggal_cutoff) + '</td>' +
        '<td class="num">' + fmtRpShort(s.total_belanja_real) + '</td>' +
        '<td><span class="pill ' + (s.is_active ? 'pill-success' : 'pill-neutral') + '">' + (s.is_active ? 'Aktif' : 'Arsip') + '</span></td>' +
        '<td style="white-space:nowrap">' +
          (!s.is_active ? '<button type="button" class="btn btn-secondary btn-sm" data-act-snap="' + esc(s.snapshot_id) + '">Aktifkan</button> ' : '') +
          '<button type="button" class="btn btn-outline-danger btn-sm" data-del-snap="' + esc(s.snapshot_id) + '">Hapus</button>' +
        '</td>' +
      '</tr>';
    }).join('');
  }

  function appendUploadLog(msg) {
    const box = $('uploadLogBox');
    box.classList.remove('hidden');
    const line = document.createElement('div');
    line.textContent = '[' + new Date().toLocaleTimeString('id-ID') + '] ' + msg;
    box.appendChild(line);
    box.scrollTop = box.scrollHeight;
  }

  function setUploadProgress(pct, label) {
    $('uploadProgressBar').style.width = pct + '%';
    $('uploadProgressPct').textContent = Math.round(pct) + '%';
    $('uploadProgressLabel').textContent = label;
  }

  async function handleFileSelected(kind, file) {
    if (!file) return;
    const mapId = { anggaran: 'Anggaran', pendapatan: 'Pendapatan', lra: 'Lra' }[kind];
    const dz = $('dz' + mapId);
    const txt = $('dz' + mapId + 'Text');
    const badge = $('dz' + mapId + 'Badge');

    badge.textContent = 'Memvalidasi...';
    badge.className = 'pill pill-info';
    txt.textContent = file.name;

    try {
      let parsed;
      if (kind === 'anggaran') {
        parsed = await EBKAD_ETL.parseAnggaranFile(file);
        badge.textContent = parsed.totalRows.toLocaleString('id-ID') + ' baris · ' + parsed.nonSshCount + ' Non-SSH OK';
        if (parsed.tahun) $('upTahun').value = parsed.tahun;
        if (parsed.tahapan) $('upTahapan').value = parsed.tahapan;
      } else if (kind === 'pendapatan') {
        parsed = await EBKAD_ETL.parsePendapatanFile(file);
        badge.textContent = parsed.totalRows + ' baris · ' + parsed.uniqueAccounts + ' akun OK';
      } else {
        const subMap = state.parsedUpload.anggaran ? state.parsedUpload.anggaran.subToSkpd : null;
        parsed = await EBKAD_ETL.parseLraFile(file, subMap);
        badge.textContent = parsed.totalParents + ' Induk / ' + parsed.totalEntities + ' Unit · ' + parsed.anomalyUnitsCount + ' BLUD Rp0 OK';
      }

      state.stagedFiles[kind] = file;
      state.parsedUpload[kind] = parsed;
      dz.classList.add('ready');
      badge.className = 'pill pill-success';

      // Re-parse LRA bila anggaran dipilih belakangan agar subToSkpd mapping 100% sinkron
      if (kind === 'anggaran' && state.stagedFiles.lra) {
        state.parsedUpload.lra = await EBKAD_ETL.parseLraFile(state.stagedFiles.lra, parsed.subToSkpd);
      }

      const readyAll = !!(state.parsedUpload.anggaran && state.parsedUpload.pendapatan && state.parsedUpload.lra);
      $('uploadSubmitBtn').disabled = !readyAll;
      if (readyAll) {
        setUploadProgress(10, '3 file tervalidasi! Klik "Proses ETL & Simpan Snapshot" untuk sinkronisasi.');
      }
    } catch (err) {
      state.parsedUpload[kind] = null;
      dz.classList.remove('ready');
      badge.textContent = 'Gagal Validasi';
      badge.className = 'pill pill-danger';
      txt.textContent = err.message;
      toast(err.message, 'error');
      $('uploadSubmitBtn').disabled = true;
    }
  }

  async function executeChunkedUpload(e) {
    e.preventDefault();
    if (!state.parsedUpload.anggaran || !state.parsedUpload.pendapatan || !state.parsedUpload.lra) {
      toast('Pilih dan validasi ketiga file Excel terlebih dahulu.', 'warning');
      return;
    }

    const btn = $('uploadSubmitBtn');
    btn.disabled = true;
    $('uploadLogBox').innerHTML = '';

    try {
      setUploadProgress(15, 'Menggabungkan 3 sumber & pre-agregasi dashboard...');
      appendUploadLog('Memulai Client-Side ETL & pre-agregasi 3 file SIPD...');
      const bundle = EBKAD_ETL.buildSnapshotBundle(
        state.parsedUpload.anggaran,
        state.parsedUpload.pendapatan,
        state.parsedUpload.lra
      );
      appendUploadLog('Baseline terverifikasi: Pendapatan ' + fmtPct(bundle.summary.baseline.pendapatanPct) + ', Belanja ' + fmtPct(bundle.summary.baseline.belanjaPct) + ', SILPA ' + fmtRpShort(bundle.summary.baseline.silpaReal));

      const tahun = $('upTahun').value.trim();
      const tahapan = $('upTahapan').value.trim();
      const cutoff = $('upCutoff').value.trim();
      const mode = $('upMode').value;

      setUploadProgress(22, 'Inisialisasi folder arsip snapshot...');
      const initRes = await EBKAD_API.call('upload.init', {
        tahun: tahun, tahapan: tahapan, tanggal_cutoff: cutoff, mode: mode
      });
      if (!initRes.success) throw new Error(initRes.message);
      const { snapshotId, driveFolderId } = initRes.data;
      appendUploadLog('Folder arsip siap: ' + snapshotId);

      // Daftar payload chunk yang akan dikirim bertahap
      const uploadSteps = [
        { name: 'summary_dashboard.json', payload: bundle.summary },
        { name: 'lra_hierarchy.json',     payload: bundle.lra },
        { name: 'pendapatan_detail.json', payload: bundle.pendapatan },
        { name: 'rka_meta.json',          payload: bundle.rkaMeta }
      ];
      bundle.rkaChunks.forEach(function (chunkRows, idx) {
        const num = String(idx + 1).padStart(2, '0');
        uploadSteps.push({ name: 'rka_chunk_' + num + '.json', payload: chunkRows });
      });

      for (let i = 0; i < uploadSteps.length; i++) {
        const st = uploadSteps[i];
        const pct = 25 + ((i + 1) / uploadSteps.length) * 65;
        setUploadProgress(pct, 'Mengirim chunk ' + (i + 1) + '/' + uploadSteps.length + ': ' + st.name);
        const cRes = await EBKAD_API.call('upload.chunk', {
          driveFolderId: driveFolderId,
          fileName: st.name,
          payload: st.payload
        });
        if (!cRes.success) throw new Error('Chunk ' + st.name + ' gagal: ' + cRes.message);
        appendUploadLog('Tersimpan: ' + st.name + ' (' + (cRes.ms || 0) + ' ms)');
      }

      // Simpan langsung RKA ke IndexedDB lokal agar klik menu Belanja langsung 0ms!
      const flatRka = [];
      bundle.rkaChunks.forEach(function (ch) { ch.forEach(function (r) { flatRka.push(r); }); });
      await EBKAD_API.idbSet('rka_rows_' + driveFolderId, flatRka);

      setUploadProgress(94, 'Mencatat katalog, tren, & invalidasi cache versi...');
      const commitRes = await EBKAD_API.call('upload.commit', {
        snapshotId: snapshotId,
        driveFolderId: driveFolderId,
        tahun: tahun,
        tahapan: tahapan,
        tanggal_cutoff: cutoff,
        setActive: true,
        baseline: bundle.summary.baseline,
        skpdMaster: bundle.skpdMaster,
        rkaChunks: bundle.rkaChunks.length,
        totalRows: bundle.totalRows,
        status_kelengkapan: 'Anggaran • Pendapatan • LRA'
      });
      if (!commitRes.success) throw new Error(commitRes.message);

      setUploadProgress(100, 'Sinkronisasi 100% selesai! Snapshot aktif diperbarui.');
      appendUploadLog('✅ SELESAI! Snapshot ' + snapshotId + ' aktif & cache diperbarui.');
      toast('Snapshot ' + tahapan + ' ' + tahun + ' (' + cutoff + ') berhasil disimpan & diaktifkan!', 'success');

      await bootWithSWR(snapshotId);
      renderDataCenterStats();
    } catch (err) {
      appendUploadLog('❌ ERROR: ' + err.message);
      toast('Upload gagal: ' + err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  // ==========================================================================
  // VIEW 6 — PENGATURAN AKUN & AUDIT LOG
  // ==========================================================================
  async function loadAccountSecurity() {
    try {
      const [auditRes, secRes] = await Promise.all([
        EBKAD_API.call('audit.list', { limit: 35 }),
        EBKAD_API.call('rahasia.status', {})
      ]);

      if (secRes && secRes.success && secRes.data) {
        const d = secRes.data;
        $('secStatusStrip').innerHTML =
          '<span class="pill ' + (d.sessionSecretConfigured ? 'pill-success' : 'pill-warning') + '">HMAC Secret: ' + (d.sessionSecretConfigured ? 'Aktif' : 'Lokal') + '</span>' +
          '<span class="pill ' + (d.emergencyConfigured ? 'pill-info' : 'pill-neutral') + '">Akses Darurat: ' + (d.emergencyConfigured ? 'Terkonfigurasi' : 'Lokal') + '</span>' +
          '<span class="pill pill-violet">Lockout Brute-Force: 5× / 15m</span>';
      }

      if (auditRes && auditRes.success && Array.isArray(auditRes.data)) {
        $('auditLogBody').innerHTML = auditRes.data.map(function (r) {
          const dt = r.timestamp ? new Date(r.timestamp).toLocaleString('id-ID') : '-';
          return '<tr>' +
            '<td class="tabular" style="white-space:nowrap;font-size:11.5px">' + esc(dt) + '</td>' +
            '<td><strong style="font-size:12px">' + esc(r.aktivitas) + '</strong><div style="font-size:11px;color:var(--text-muted);max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(r.detail) + '</div></td>' +
            '<td><span class="pill ' + (r.status === 'OK' ? 'pill-success' : (r.status === 'WARN' ? 'pill-warning' : 'pill-danger')) + '">' + esc(r.status) + '</span></td>' +
          '</tr>';
        }).join('') || '<tr><td colspan="3" style="text-align:center;color:var(--text-muted)">Belum ada log aktivitas.</td></tr>';
      }
    } catch (e) {}
  }

  async function performLogout(isIdle) {
    try { await EBKAD_API.call('auth.logout', {}); } catch (e) {}
    EBKAD_API.clearSession();
    toast(isIdle ? 'Sesi otomatis berakhir karena tidak aktif 60 menit.' : 'Anda telah keluar dari E-BKAD.', 'info');
    showLogin();
  }

  // ==========================================================================
  // EVENT BINDING
  // ==========================================================================
  function bindEvents() {
    // Toggle visibility password
    $('togglePassBtn').addEventListener('click', function () {
      const inp = $('loginPassword');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    // Submit Login
    $('loginForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      $('loginError').classList.add('hidden');
      if (!EBKAD_API.isLiveMode()) {
        $('loginError').textContent = 'GAS_URL di js/config.js belum diisi. Gunakan tombol "Masuk Mode Pratinjau Lokal" di bawah atau isi URL Web App GAS terlebih dahulu.';
        $('loginError').classList.remove('hidden');
        return;
      }
      const btn = $('loginSubmitBtn');
      btn.disabled = true;
      try {
        const res = await EBKAD_API.call('auth.login', {
          username: $('loginUsername').value.trim(),
          password: $('loginPassword').value
        });
        if (!res.success) {
          $('loginError').textContent = res.message || 'Login gagal.';
          $('loginError').classList.remove('hidden');
          return;
        }
        EBKAD_API.saveSession(res.data, $('loginRemember').checked);
        $('loginPassword').value = '';
        toast('Selamat datang, ' + (res.data.user.nama || 'Kepala BKAD') + '!', 'success');
        await enterApp(res.data);
      } catch (err) {
        $('loginError').textContent = 'Gagal menghubungi server GAS: ' + err.message;
        $('loginError').classList.remove('hidden');
      } finally {
        btn.disabled = false;
      }
    });

    // Masuk Mode Pratinjau Lokal (tanpa password hardcoded)
    $('enterLocalModeBtn').addEventListener('click', async function () {
      const res = await EBKAD_API.call('auth.loginLocal', {});
      EBKAD_API.saveSession(res.data, true);
      toast('Mode Pratinjau Lokal aktif (penyimpanan IndexedDB browser).', 'info');
      await enterApp(res.data);
    });

    // Navigasi Sidebar & tombol jump
    document.querySelectorAll('[data-view]').forEach(function (btn) {
      btn.addEventListener('click', function () { switchView(btn.dataset.view); });
    });
    document.querySelectorAll('[data-jump]').forEach(function (btn) {
      btn.addEventListener('click', function () { switchView(btn.dataset.jump); });
    });

    // Collapse Sidebar & Mobile Drawer
    $('collapseSidebarBtn').addEventListener('click', function () {
      $('sidebar').classList.toggle('collapsed');
    });
    $('mobileMenuBtn').addEventListener('click', function () {
      $('sidebar').classList.add('mobile-open');
      $('sidebarScrim').classList.add('open');
    });
    $('sidebarScrim').addEventListener('click', function () {
      $('sidebar').classList.remove('mobile-open');
      $('sidebarScrim').classList.remove('open');
    });

    // Logout
    $('logoutBtn').addEventListener('click', function () { performLogout(false); });
    $('akunLogoutBtn').addEventListener('click', function () { performLogout(false); });

    // Global Search -> langsung lompat ke RKA/DPA Audit
    $('globalSearchInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        const q = e.target.value.trim();
        if (!q) return;
        $('rkaSearchAudit').value = q;
        switchView('belanja');
        applyRkaFilters(true);
      }
    });

    // Bell Early Warning -> gulir ke panel alert dashboard
    $('alertBellBtn').addEventListener('click', function () {
      switchView('dashboard');
      const card = $('earlyWarningCard');
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    // Toggle Mode Entitas (SKPD Induk 39 | Sub-Unit 126) -> INSTAN 0ms!
    document.querySelectorAll('[data-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.entityMode = btn.dataset.mode;
        document.querySelectorAll('[data-mode]').forEach(function (b) {
          b.classList.toggle('active', b.dataset.mode === state.entityMode);
        });
        updateSidebarSummary();
        populateLraEntityDropdown();
        renderActiveView();
      });
    });

    // Ganti Tahun / Tahapan / Snapshot di Global Control Bar
    $('ctrlTahun').addEventListener('change', function (e) {
      const y = e.target.value;
      const match = state.snapshots.find(function (s) { return s.tahun === y; });
      if (match) bootWithSWR(match.snapshot_id);
    });
    $('ctrlTahapan').addEventListener('change', function (e) {
      const t = e.target.value;
      const y = $('ctrlTahun').value;
      const match = state.snapshots.find(function (s) { return s.tahapan === t && (!y || s.tahun === y); }) ||
        state.snapshots.find(function (s) { return s.tahapan === t; });
      if (match) bootWithSWR(match.snapshot_id);
    });
    $('ctrlSnapshot').addEventListener('change', function (e) {
      if (e.target.value) bootWithSWR(e.target.value);
    });

    // Komparasi Tahapan Belanja (Pokok vs Pergeseran vs Perubahan)
    if ($('rkaCompareStage')) {
      $('rkaCompareStage').addEventListener('change', function (e) {
        const compId = e.target.value;
        const banner = $('rkaStageDeltaBanner');
        if (!compId || !state.activeMeta) {
          banner.classList.add('hidden');
          return;
        }
        const compSnap = state.snapshots.find(function (s) { return s.snapshot_id === compId; });
        if (!compSnap) { banner.classList.add('hidden'); return; }
        const curPagu = state.activeMeta.total_belanja_angg || 0;
        const oldPagu = compSnap.total_belanja_angg || 0;
        const diff = curPagu - oldPagu;
        const diffPct = oldPagu > 0 ? (diff / oldPagu) * 100 : null;
        banner.innerHTML = '📊 Komparasi Tahapan: <strong>' + esc(state.activeMeta.tahapan) + ' ' + esc(state.activeMeta.tahun) + '</strong> (' + fmtRp(curPagu) + ') vs <strong>' + esc(compSnap.tahapan) + ' ' + esc(compSnap.tahun) + '</strong> (' + fmtRp(oldPagu) + ') &nbsp;→&nbsp; Selisih: <strong>' + (diff >= 0 ? '+' : '') + fmtRp(diff) + ' (' + fmtPct(diffPct) + ')</strong>';
        banner.classList.remove('hidden');
      });
    }

    // Dashboard Donut Tab
    document.querySelectorAll('[data-donut-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.donutTab = btn.dataset.donutTab;
        document.querySelectorAll('[data-donut-tab]').forEach(function (b) {
          b.classList.toggle('active', b.dataset.donutTab === state.donutTab);
        });
        renderDashboardDonut();
      });
    });

    // LRA Controls
    $('lraRankOrder').addEventListener('change', renderLraView);
    $('lraFilterEntity').addEventListener('change', renderLraTable);
    $('lraFilterLevel').addEventListener('change', renderLraTable);
    $('lraSearchInput').addEventListener('input', renderLraTable);

    $('lraExpandAllBtn').addEventListener('click', function () {
      state.lraCollapsed = Object.create(null);
      renderLraTable();
    });
    $('lraCollapseAllBtn').addEventListener('click', function () {
      if (!state.bundle || !state.bundle.lra) return;
      state.lraCollapsed = Object.create(null);
      state.bundle.lra.accounts.forEach(function (a) {
        if (a[2] >= 2) state.lraCollapsed[a[0]] = true;
      });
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
      const snapId = e.target.value;
      state.compareSnapId = snapId;
      if (!snapId) {
        state.compareBundle = null;
        renderLraTable();
        return;
      }
      const res = await EBKAD_API.call('snapshot.bundle', { snapshotId: snapId });
      if (res && res.success && res.data && res.data.bundle) {
        state.compareBundle = res.data.bundle;
        renderLraTable();
      } else {
        toast('Gagal memuat snapshot pembanding.', 'error');
      }
    });

    // RKA/DPA 9-Level Cascading Filter
    ['fRkaUrusan', 'fRkaSkpd', 'fRkaSubUnit', 'fRkaProgram', 'fRkaKegiatan', 'fRkaSubKegiatan', 'fRkaSumber', 'fRkaRekening', 'fRkaSsh'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        populateRkaCascadingFilters();
        applyRkaFilters(true);
      });
    });

    let rkaDebounce = null;
    $('rkaSearchAudit').addEventListener('input', function () {
      clearTimeout(rkaDebounce);
      rkaDebounce = setTimeout(function () { applyRkaFilters(true); }, 110);
    });

    $('rkaResetBtn').addEventListener('click', function () {
      ['fRkaUrusan', 'fRkaSkpd', 'fRkaSubUnit', 'fRkaProgram', 'fRkaKegiatan', 'fRkaSubKegiatan', 'fRkaSumber', 'fRkaRekening', 'fRkaSsh', 'rkaSearchAudit'].forEach(function (id) {
        $(id).value = '';
      });
      populateRkaCascadingFilters();
      applyRkaFilters(true);
    });

    $('rkaPageSize').addEventListener('change', function (e) {
      state.rkaPageSize = Number(e.target.value) || 50;
      state.rkaPage = 1;
      renderRkaPage();
    });

    $('rkaPaginationControls').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-rka-page]');
      if (!btn || btn.disabled) return;
      state.rkaPage = Number(btn.dataset.rkaPage) || 1;
      renderRkaPage();
    });

    // Pendapatan Tabs & Filters
    document.querySelectorAll('[data-pad-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.padTab = btn.dataset.padTab;
        document.querySelectorAll('[data-pad-tab]').forEach(function (b) {
          b.classList.toggle('active', b.dataset.padTab === state.padTab);
        });
        renderPadEffectiveness();
      });
    });
    $('pendFilterOpd').addEventListener('change', renderPendapatanTable);
    $('pendSearchInput').addEventListener('input', renderPendapatanTable);

    // 3 Dropzones Upload Excel
    [
      { dz: 'dzAnggaran', inp: 'fileAnggaran', kind: 'anggaran' },
      { dz: 'dzPendapatan', inp: 'filePendapatan', kind: 'pendapatan' },
      { dz: 'dzLra', inp: 'fileLra', kind: 'lra' }
    ].forEach(function (cfg) {
      const dz = $(cfg.dz);
      const inp = $(cfg.inp);
      dz.addEventListener('click', function () { inp.click(); });
      inp.addEventListener('change', function (e) {
        if (e.target.files && e.target.files[0]) handleFileSelected(cfg.kind, e.target.files[0]);
      });
      dz.addEventListener('dragover', function (e) { e.preventDefault(); dz.classList.add('dragover'); });
      dz.addEventListener('dragleave', function () { dz.classList.remove('dragover'); });
      dz.addEventListener('drop', function (e) {
        e.preventDefault();
        dz.classList.remove('dragover');
        if (e.dataTransfer.files && e.dataTransfer.files[0]) handleFileSelected(cfg.kind, e.dataTransfer.files[0]);
      });
    });

    $('uploadForm').addEventListener('submit', executeChunkedUpload);

    // Aksi Riwayat Snapshot (Aktifkan / Hapus)
    $('snapshotHistoryBody').addEventListener('click', async function (e) {
      const actBtn = e.target.closest('[data-act-snap]');
      if (actBtn) {
        const id = actBtn.dataset.actSnap;
        const res = await EBKAD_API.call('snapshot.activate', { snapshotId: id });
        if (res.success) {
          toast('Snapshot berhasil diaktifkan!', 'success');
          await bootWithSWR(id);
        } else toast(res.message, 'error');
        return;
      }
      const delBtn = e.target.closest('[data-del-snap]');
      if (delBtn) {
        const id = delBtn.dataset.delSnap;
        if (!confirm('Hapus snapshot ini dari arsip secara permanen?')) return;
        const res = await EBKAD_API.call('snapshot.delete', { snapshotId: id });
        if (res.success) {
          toast('Snapshot berhasil dihapus.', 'success');
          await bootWithSWR();
        } else toast(res.message, 'error');
      }
    });

    // Migrasi Database Antar-Spreadsheet (Dry-Run Pindai + Delta-Sync)
    $('migScanBtn').addEventListener('click', async function () {
      const src = $('migSourceInput').value.trim();
      if (!src) { toast('Masukkan ID atau URL Spreadsheet lama.', 'warning'); return; }
      $('migScanBtn').disabled = true;
      try {
        const res = await EBKAD_API.call('migrasi.pindai', { sourceIdOrUrl: src });
        if (!res.success) { toast(res.message, 'error'); return; }
        state.migScannedId = src;
        $('migExecBtn').disabled = false;
        const lines = res.data.summary.map(function (s) {
          return '<div><strong>' + esc(s.sheet) + '</strong>: +' + s.inserted + ' baru, ' + s.updated + ' diperbarui, ' + s.skipped + ' dilewati (dari ' + s.sourceCount + ')</div>';
        }).join('');
        $('migResultBox').innerHTML = '<div style="padding:10px;border-radius:10px;background:var(--success-bg);color:var(--success-text)">' +
          '<strong>Hasil Pindai (Dry-Run) — ' + esc(res.data.sourceName) + '</strong>' + lines + '</div>';
      } finally {
        $('migScanBtn').disabled = false;
      }
    });

    $('migExecBtn').addEventListener('click', async function () {
      if (!state.migScannedId) return;
      if (!confirm('Jalankan Delta-Sync migrasi data sekarang? Spreadsheet sumber tidak akan diubah.')) return;
      $('migExecBtn').disabled = true;
      try {
        const res = await EBKAD_API.call('migrasi.eksekusi', { sourceIdOrUrl: state.migScannedId });
        if (!res.success) { toast(res.message, 'error'); return; }
        toast('Migrasi & Delta-Sync berhasil dijalankan!', 'success');
        await bootWithSWR();
      } finally {
        $('migExecBtn').disabled = false;
      }
    });

    // Ubah Password Pimpinan
    $('changePassForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      const oldP = $('cpOld').value;
      const newP = $('cpNew').value;
      const confP = $('cpConf').value;
      if (newP !== confP) { toast('Konfirmasi password baru tidak sama.', 'error'); return; }
      const res = await EBKAD_API.call('auth.changePass', { oldPassword: oldP, newPassword: newP });
      if (!res.success) { toast(res.message, 'error'); return; }
      const sess = EBKAD_API.getSession();
      if (sess && res.data && res.data.token) {
        sess.token = res.data.token;
        EBKAD_API.saveSession(sess, true);
      }
      $('changePassForm').reset();
      toast('Password berhasil diperbarui!', 'success');
      loadAccountSecurity();
    });

    // Modal Export 6 Format Excel + PDF
    $('openExportBtn').addEventListener('click', function () {
      if (!state.bundle || !state.bundle.summary) {
        toast('Unggah data snapshot terlebih dahulu sebelum mengekspor laporan.', 'warning');
        return;
      }
      const m = state.activeMeta || {};
      $('exportContextLabel').textContent = (m.tahapan || '') + ' ' + (m.tahun || '') + ' · Cut-Off ' + (m.tanggal_cutoff || '-') + ' · Mode ' + (state.entityMode === 'induk' ? 'SKPD Induk (39)' : 'Sub-Unit/UPT (126)');
      $('exportModal').classList.remove('hidden');
      refreshIcons();
    });
    $('closeExportModalBtn').addEventListener('click', function () { $('exportModal').classList.add('hidden'); });
    $('exportModal').addEventListener('click', function (e) {
      if (e.target === $('exportModal')) $('exportModal').classList.add('hidden');
    });

    document.querySelectorAll('[data-pdf-orient]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.pdfOrientation = btn.dataset.pdfOrient;
        document.querySelectorAll('[data-pdf-orient]').forEach(function (b) {
          b.classList.toggle('active', b.dataset.pdfOrient === state.pdfOrientation);
        });
      });
    });

    $('exportModal').addEventListener('click', async function (e) {
      const btn = e.target.closest('[data-exp-fmt]');
      if (!btn) return;
      const fmt = Number(btn.dataset.expFmt);
      const kind = btn.dataset.expKind;
      btn.disabled = true;
      try {
        // Pastikan chunk RKA sudah terisi jika user mengekspor Format 4 sebelum membuka tab Belanja
        if (fmt === 4 && !state.rkaRows.length && state.bundle && state.bundle.rkaChunks > 0) {
          toast('Menyiapkan rincian 16.853 item RKA/DPA...', 'info');
          await prefetchRkaInBackground();
        }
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
            const hasAnyFilter = ['fRkaUrusan', 'fRkaSkpd', 'fRkaSubUnit', 'fRkaProgram', 'fRkaKegiatan', 'fRkaSubKegiatan', 'fRkaSumber', 'fRkaRekening', 'fRkaSsh', 'rkaSearchAudit']
              .some(function (id) { return $(id) && $(id).value !== ''; });
            const indices = hasAnyFilter
              ? state.rkaFilteredIndices
              : (state.rkaFilteredIndices.length ? state.rkaFilteredIndices : state.rkaRows.map(function (_, idx) { return idx; }));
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
        toast('Berhasil mengunduh Format ' + fmt + ' (.' + kind + ')', 'success');
      } catch (err) {
        toast('Export gagal: ' + err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
