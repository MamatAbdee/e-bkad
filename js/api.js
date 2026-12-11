/**
 * ============================================================================
 * E-BKAD — TURBO API CLIENT, INDEXEDDB SWR CACHE & LOCAL PREVIEW ENGINE
 * Memenuhi: GAS-PRO-API (CORS-safe text/plain) + Scale Turbo (Dedup, Batch, SWR)
 * ============================================================================
 */
const EBKAD_API = (function () {
  const SESSION_KEY = 'ebkad_session_v2';
  const IDB_NAME = 'ebkad_turbo_store_v2';
  const IDB_VERSION = 1;

  // Deteksi apakah GAS_URL sudah diisi URL deployment real
  function isLiveMode() {
    return typeof GAS_URL === 'string' &&
      /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec/.test(GAS_URL.trim());
  }

  // --------------------------------------------------------------------------
  // 1. INDEXEDDB STORAGE (Kapasitas 50MB+ untuk 16.853 baris RKA & multi-snapshot)
  // --------------------------------------------------------------------------
  let _idbPromise = null;

  function openIDB() {
    if (_idbPromise) return _idbPromise;
    _idbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = function (e) {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv');
        }
      };
      req.onsuccess = function (e) { resolve(e.target.result); };
      req.onerror = function () { resolve(null); };
    });
    return _idbPromise;
  }

  async function idbGet(key) {
    const db = await openIDB();
    if (!db) return null;
    return new Promise(function (resolve) {
      try {
        const tx = db.transaction('kv', 'readonly');
        const req = tx.objectStore('kv').get(key);
        req.onsuccess = function () { resolve(req.result === undefined ? null : req.result); };
        req.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }

  async function idbSet(key, val) {
    const db = await openIDB();
    if (!db) return false;
    return new Promise(function (resolve) {
      try {
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(val, key);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
      } catch (e) { resolve(false); }
    });
  }

  async function idbDel(key) {
    const db = await openIDB();
    if (!db) return false;
    return new Promise(function (resolve) {
      try {
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').delete(key);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
      } catch (e) { resolve(false); }
    });
  }

  // --------------------------------------------------------------------------
  // 2. MANAJEMEN SESI (Token disimpan di sessionStorage/localStorage, tanpa password)
  // --------------------------------------------------------------------------
  function getSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      if (s.exp && s.exp < Date.now()) {
        clearSession();
        return null;
      }
      return s;
    } catch (e) {
      return null;
    }
  }

  function saveSession(sessionObj, remember) {
    clearSession();
    const raw = JSON.stringify(sessionObj);
    if (remember) localStorage.setItem(SESSION_KEY, raw);
    else sessionStorage.setItem(SESSION_KEY, raw);
  }

  function clearSession() {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
  }

  // --------------------------------------------------------------------------
  // 3. DEDUPLIKASI IN-FLIGHT + EPOCH TULIS + BATCHER (GAS Scale Turbo 4.1 & 4.2)
  // --------------------------------------------------------------------------
  const _inflight = {};
  let _writeEpoch = 0;
  let _batchQueue = [];
  let _batchTimer = null;

  function isReadAction(action) {
    return /^(boot|version\.check|snapshot\.list|snapshot\.bundle|snapshot\.rkaChunk|audit\.list|rahasia\.status|auth\.me|ping)$/i.test(action);
  }

  async function rawPost(action, data, tokenOverride) {
    const session = getSession();
    const payload = {
      action: action,
      data: data || {},
      token: tokenOverride !== undefined ? tokenOverride : (session ? session.token : '')
    };

    const res = await fetch(GAS_URL, {
      method: 'POST',
      // WAJIB text/plain;charset=utf-8 agar bebas CORS preflight OPTIONS di GAS
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      throw new Error('HTTP ' + res.status + ' dari server GAS.');
    }
    const json = await res.json();
    if (json && json.code === 'UNAUTHORIZED') {
      clearSession();
      window.dispatchEvent(new CustomEvent('ebkad:unauthorized', { detail: json.message }));
    }
    return json;
  }

  function enqueueBatchRead(action, data) {
    return new Promise(function (resolve, reject) {
      _batchQueue.push({ action: action, data: data || {}, resolve: resolve, reject: reject });
      if (!_batchTimer) {
        _batchTimer = setTimeout(flushBatchQueue, 0);
      }
    });
  }

  async function flushBatchQueue() {
    const batch = _batchQueue.slice();
    _batchQueue = [];
    _batchTimer = null;
    if (!batch.length) return;

    if (batch.length === 1) {
      const item = batch[0];
      try {
        item.resolve(await rawPost(item.action, item.data));
      } catch (err) {
        item.reject(err);
      }
      return;
    }

    try {
      const calls = batch.map(function (b) { return { action: b.action, data: b.data }; });
      const res = await rawPost('batch', { calls: calls });
      if (!res.success || !Array.isArray(res.data)) {
        const msg = (res && res.message) || 'Batch request gagal.';
        batch.forEach(function (b) { b.resolve({ success: false, message: msg }); });
        return;
      }
      batch.forEach(function (b, idx) {
        b.resolve(res.data[idx] || { success: false, message: 'Kosong' });
      });
    } catch (err) {
      batch.forEach(function (b) { b.reject(err); });
    }
  }

  async function call(action, data, opts) {
    opts = opts || {};
    const sess = getSession();
    if (!isLiveMode() || (sess && sess.localMode)) {
      return localDispatch(action, data || {});
    }

    if (!isReadAction(action)) {
      _writeEpoch++;
      return rawPost(action, data, opts.token);
    }

    const key = _writeEpoch + '|' + action + '|' + JSON.stringify(data || {});
    if (_inflight[key]) return _inflight[key];

    const promise = opts.noBatch
      ? rawPost(action, data, opts.token)
      : enqueueBatchRead(action, data);

    _inflight[key] = promise;
    promise.finally(function () { delete _inflight[key]; });
    return promise;
  }

  // --------------------------------------------------------------------------
  // 4. LOCAL PREVIEW ENGINE (Aktif hanya bila GAS_URL belum diisi — 100% IndexedDB)
  // --------------------------------------------------------------------------
  const LOCAL_CATALOG_KEY = 'local_catalog_v2';
  const LOCAL_TREND_KEY = 'local_trend_v2';
  const LOCAL_AUDIT_KEY = 'local_audit_v2';

  async function localPushAudit(aktivitas, detail, status) {
    const list = (await idbGet(LOCAL_AUDIT_KEY)) || [];
    list.unshift({
      timestamp: new Date().toISOString(),
      aktivitas: aktivitas,
      detail: typeof detail === 'object' ? JSON.stringify(detail) : String(detail || ''),
      status: status || 'OK'
    });
    await idbSet(LOCAL_AUDIT_KEY, list.slice(0, 100));
  }

  async function localDispatch(action, data) {
    const t0 = performance.now();
    const wrap = function (payload, extra) {
      return Object.assign({ success: true, data: payload, ms: Math.round(performance.now() - t0), v: 'local-preview' }, extra || {});
    };

    if (action === 'ping') {
      return wrap({ app: 'E-BKAD', version: 'local-preview', configured: false });
    }
    if (action === 'auth.loginLocal') {
      const s = {
        token: 'LOCAL_PREVIEW_SESSION',
        localMode: true,
        user: { username: 'kepala.bkad', nama: 'Kepala BKAD (Pratinjau Lokal)', role: 'EXECUTIVE_ADMIN', darurat: false },
        exp: Date.now() + 12 * 3600000
      };
      await localPushAudit('LOGIN_LOCAL', 'Masuk Mode Pratinjau Lokal (IndexedDB)', 'OK');
      return wrap(s);
    }
    if (action === 'auth.logout') {
      await localPushAudit('LOGOUT', 'Keluar Mode Pratinjau Lokal', 'OK');
      return wrap({ loggedOut: true });
    }
    if (action === 'auth.changePass') {
      return { success: false, message: 'Ubah password hanya tersedia saat terhubung ke backend Google Apps Script (GAS_URL).' };
    }
    if (action === 'version.check') {
      const ver = String((await idbGet('local_ver_snap')) || '1');
      return wrap({ verSnap: ver, verGlobal: '1' });
    }
    if (action === 'boot') {
      const snapshots = (await idbGet(LOCAL_CATALOG_KEY)) || [];
      const trend = (await idbGet(LOCAL_TREND_KEY)) || [];
      const reqId = data.snapshotId || '';
      const activeMeta = (reqId ? snapshots.find(function (s) { return s.snapshot_id === reqId; }) : null) ||
        snapshots.find(function (s) { return s.is_active; }) || snapshots[0] || null;
      const activeBundle = activeMeta ? await idbGet('local_bundle_' + activeMeta.snapshot_id) : null;
      const padTrend5y = (await idbGet('pad_trend_5y')) || null;
      return wrap({
        verSnap: String((await idbGet('local_ver_snap')) || '1'),
        snapshots: snapshots,
        trend: trend,
        activeMeta: activeMeta,
        activeBundle: activeBundle,
        padTrend5y: padTrend5y
      }, { cached: true });
    }
    if (action === 'pad.saveTrend') {
      await idbSet('pad_trend_5y', data.padTrend5y || null);
      const newVer = String(Date.now());
      await idbSet('local_ver_snap', newVer);
      await localPushAudit('UPLOAD_PAD_TREND', { fileName: (data.padTrend5y && data.padTrend5y.fileName) || 'Tren PAD 5 Tahun' }, 'OK');
      return wrap({ saved: true, verSnap: newVer, padTrend5y: data.padTrend5y });
    }
    if (action === 'snapshot.bundle') {
      const snapshots = (await idbGet(LOCAL_CATALOG_KEY)) || [];
      const meta = snapshots.find(function (s) { return s.snapshot_id === data.snapshotId; });
      if (!meta) return { success: false, message: 'Snapshot lokal tidak ditemukan.' };
      const bundle = await idbGet('local_bundle_' + meta.snapshot_id);
      return wrap({ meta: meta, bundle: bundle }, { cached: true });
    }
    if (action === 'snapshot.rkaChunk') {
      const chunk = await idbGet('local_chunk_' + data.driveFolderId + '_' + data.chunkIndex);
      if (!chunk) return { success: false, message: 'Chunk RKA lokal tidak ditemukan.' };
      return wrap(chunk, { cached: true });
    }
    if (action === 'upload.init') {
      const snapId = (data.mode === 'overwrite')
        ? ('SNAP_' + data.tahun + '_' + String(data.tahapan).replace(/\W+/g, '').toUpperCase() + '_' + String(data.tanggal_cutoff).replace(/-/g, ''))
        : ('SNAP_' + data.tahun + '_' + String(data.tanggal_cutoff).replace(/-/g, '') + '_' + Math.random().toString(36).slice(2, 7).toUpperCase());
      return wrap({
        snapshotId: snapId,
        driveFolderId: snapId,
        tahun: data.tahun,
        tahapan: data.tahapan,
        tanggal_cutoff: data.tanggal_cutoff
      });
    }
    if (action === 'upload.chunk') {
      const folderId = data.driveFolderId;
      const fname = data.fileName;
      if (/^rka_chunk_(\d+)\.json$/.test(fname)) {
        const idx = Number(fname.match(/^rka_chunk_(\d+)\.json$/)[1]);
        await idbSet('local_chunk_' + folderId + '_' + idx, data.payload);
      } else {
        const b = (await idbGet('local_bundle_' + folderId)) || {};
        if (fname === 'summary_dashboard.json') b.summary = data.payload;
        if (fname === 'lra_hierarchy.json') b.lra = data.payload;
        if (fname === 'pendapatan_detail.json') b.pendapatan = data.payload;
        if (fname === 'rka_meta.json') { b.rkaMeta = data.payload; b.rkaChunks = data.payload.totalChunks || 0; }
        await idbSet('local_bundle_' + folderId, b);
      }
      return wrap({ fileName: fname, savedLocal: true });
    }
    if (action === 'upload.commit') {
      const snapshots = (await idbGet(LOCAL_CATALOG_KEY)) || [];
      const trend = (await idbGet(LOCAL_TREND_KEY)) || [];
      const base = data.baseline || {};
      if (data.setActive !== false) {
        snapshots.forEach(function (s) { s.is_active = false; });
      }
      const row = {
        snapshot_id: data.snapshotId,
        tahun: String(data.tahun),
        tahapan: String(data.tahapan),
        tanggal_cutoff: String(data.tanggal_cutoff),
        is_active: data.setActive !== false,
        uploaded_at: new Date().toISOString(),
        drive_folder_id: data.driveFolderId,
        status_kelengkapan: data.status_kelengkapan || 'Anggaran • Pendapatan • LRA',
        total_pendapatan_angg: Number(base.pendapatanAngg) || 0,
        total_pendapatan_real: Number(base.pendapatanReal) || 0,
        total_belanja_angg: Number(base.belanjaAngg) || 0,
        total_belanja_real: Number(base.belanjaReal) || 0,
        total_pembiayaan_angg: Number(base.pembiayaanAngg) || 0,
        total_pembiayaan_real: Number(base.pembiayaanReal) || 0,
        silpa_berjalan: Number(base.silpaReal) || 0,
        rka_chunks: Number(data.rkaChunks) || 0,
        total_rows: Number(data.totalRows) || 0
      };
      const idx = snapshots.findIndex(function (s) { return s.snapshot_id === row.snapshot_id; });
      if (idx > -1) snapshots[idx] = row; else snapshots.unshift(row);
      snapshots.sort(function (a, b) { return b.tanggal_cutoff.localeCompare(a.tanggal_cutoff); });

      const tRow = {
        snapshot_id: row.snapshot_id,
        tahun: row.tahun,
        tahapan: row.tahapan,
        tanggal_cutoff: row.tanggal_cutoff,
        pendapatan_realisasi: row.total_pendapatan_real,
        belanja_realisasi: row.total_belanja_real,
        pembiayaan_realisasi: row.total_pembiayaan_real,
        silpa_realisasi: row.silpa_berjalan
      };
      const ti = trend.findIndex(function (t) { return t.snapshot_id === row.snapshot_id; });
      if (ti > -1) trend[ti] = tRow; else trend.push(tRow);
      trend.sort(function (a, b) { return a.tanggal_cutoff.localeCompare(b.tanggal_cutoff); });

      const newVer = String(Date.now());
      await idbSet(LOCAL_CATALOG_KEY, snapshots);
      await idbSet(LOCAL_TREND_KEY, trend);
      await idbSet('local_ver_snap', newVer);
      await localPushAudit('UPLOAD_COMMIT', { snapshotId: row.snapshot_id, cutoff: row.tanggal_cutoff }, 'OK');
      return wrap({ snapshot: row, verSnap: newVer });
    }
    if (action === 'snapshot.activate') {
      const snapshots = (await idbGet(LOCAL_CATALOG_KEY)) || [];
      snapshots.forEach(function (s) { s.is_active = s.snapshot_id === data.snapshotId; });
      const newVer = String(Date.now());
      await idbSet(LOCAL_CATALOG_KEY, snapshots);
      await idbSet('local_ver_snap', newVer);
      await localPushAudit('ACTIVATE_SNAPSHOT', { snapshotId: data.snapshotId }, 'OK');
      return wrap({ snapshotId: data.snapshotId, verSnap: newVer });
    }
    if (action === 'snapshot.delete') {
      let snapshots = (await idbGet(LOCAL_CATALOG_KEY)) || [];
      let trend = (await idbGet(LOCAL_TREND_KEY)) || [];
      const target = snapshots.find(function (s) { return s.snapshot_id === data.snapshotId; });
      snapshots = snapshots.filter(function (s) { return s.snapshot_id !== data.snapshotId; });
      trend = trend.filter(function (t) { return t.snapshot_id !== data.snapshotId; });
      if (snapshots.length && !snapshots.some(function (s) { return s.is_active; })) {
        snapshots[0].is_active = true;
      }
      await idbDel('local_bundle_' + data.snapshotId);
      if (target && target.rka_chunks) {
        for (let i = 1; i <= target.rka_chunks; i++) {
          await idbDel('local_chunk_' + target.drive_folder_id + '_' + i);
        }
      }
      const newVer = String(Date.now());
      await idbSet(LOCAL_CATALOG_KEY, snapshots);
      await idbSet(LOCAL_TREND_KEY, trend);
      await idbSet('local_ver_snap', newVer);
      await localPushAudit('DELETE_SNAPSHOT', { snapshotId: data.snapshotId }, 'OK');
      return wrap({ deleted: data.snapshotId, verSnap: newVer });
    }
    if (action === 'audit.list') {
      const list = (await idbGet(LOCAL_AUDIT_KEY)) || [];
      return wrap(list.slice(0, data.limit || 40));
    }
    if (action === 'rahasia.status') {
      return wrap({ items: [], sessionSecretConfigured: false, emergencyConfigured: false, localMode: true });
    }
    if (action === 'migrasi.pindai' || action === 'migrasi.eksekusi') {
      return { success: false, message: 'Utilitas Migrasi Antar-Spreadsheet memerlukan koneksi backend GAS aktif (isi GAS_URL di js/config.js).' };
    }
    return { success: false, message: 'Action lokal tidak dikenal: ' + action };
  }

  return {
    isLiveMode: isLiveMode,
    call: call,
    getSession: getSession,
    saveSession: saveSession,
    clearSession: clearSession,
    idbGet: idbGet,
    idbSet: idbSet,
    idbDel: idbDel
  };
})();
