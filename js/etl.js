/**
 * ============================================================================
 * E-BKAD — CLIENT-SIDE SHEETJS ETL ENGINE
 * Memproses 3 File SIPD 100% di Browser (Zero GAS 6-Minute Timeout):
 * 1. anggaran.xlsx (16.853+ baris -> dictionary-encoded chunks + 8 Urusan + 35 Sumber Dana + Non-SSH)
 * 2. pendapatan.xlsx (140 baris -> 90 Kode Akun + 13 OPD Pengelola)
 * 3. LRA_SKPD.xlsx (Matriks 687x256 -> Unpivot, buang sel 0, mapping 39 Induk & 126 Sub-Unit, deteksi 18 BLUD Rp 0)
 * ============================================================================
 */
const EBKAD_ETL = (function () {

  function cleanStr(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  }

  function toNum(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    if (v === null || v === undefined || v === '') return 0;
    const s = String(v).trim();
    if (!s) return 0;
    const n = Number(s);
    if (!isNaN(n)) return n;
    // Fallback format angka Indonesia (1.234.567,89)
    const normalized = s.replace(/\./g, '').replace(',', '.').replace(/[^0-9.-]/g, '');
    const n2 = Number(normalized);
    return isNaN(n2) ? 0 : n2;
  }

  function isSubEntityName(name) {
    return /^(UPTD?|BAGIAN|KELURAHAN)\b/i.test(name);
  }

  function classifyEntity(name, isSub) {
    const u = name.toUpperCase();
    if (/RSUD|RUMAH SAKIT/.test(u)) return 'RSUD (BLUD)';
    if (/PUSKESMAS/.test(u)) return 'Puskesmas (BLUD)';
    if (/^KELURAHAN\b/.test(u)) return 'Kelurahan';
    if (/^BAGIAN\b/.test(u)) return 'Bagian Setda';
    if (/^UPTD?\b/.test(u)) return 'UPT / UPTD';
    if (/^KECAMATAN\b/.test(u)) return 'Kecamatan';
    if (/^DINAS\b/.test(u)) return 'Dinas';
    if (/^BADAN\b/.test(u)) return 'Badan';
    if (/^SEKRETARIAT\b/.test(u)) return 'Sekretariat';
    if (/^INSPEKTORAT\b/.test(u)) return 'Inspektorat';
    if (/^SATUAN\b/.test(u)) return 'Satuan';
    return isSub ? 'Sub-Unit' : 'SKPD Induk';
  }

  function readWorkbookFile(file) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function (e) {
        try {
          const data = new Uint8Array(e.target.result);
          const wb = XLSX.read(data, { type: 'array', raw: true });
          resolve(wb);
        } catch (err) {
          reject(new Error('Gagal membaca Excel "' + file.name + '": ' + err.message));
        }
      };
      reader.onerror = function () { reject(new Error('Gagal membaca berkas ' + file.name)); };
      reader.readAsArrayBuffer(file);
    });
  }

  // --------------------------------------------------------------------------
  // 1. PARSER & VALIDATOR ANGGARAN (anggaran.xlsx)
  // --------------------------------------------------------------------------
  async function parseAnggaranFile(file) {
    const wb = await readWorkbookFile(file);
    const sheetName = wb.SheetNames[0];
    const ws = wb.Sheets[sheetName];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
    if (aoa.length < 2) throw new Error('File anggaran kosong.');

    const header = aoa[0].map(function (h) { return cleanStr(h).toUpperCase(); });
    const col = function (candidates) {
      for (let i = 0; i < candidates.length; i++) {
        const idx = header.indexOf(candidates[i]);
        if (idx > -1) return idx;
      }
      return -1;
    };

    const idx = {
      tahapan: col(['TAHAPAN']),
      tahun: col(['TAHUN']),
      urusan: col(['NAMA_URUSAN', 'URUSAN']),
      skpd: col(['NAMA_SKPD', 'SKPD']),
      subUnit: col(['NAMA_SUB_UNIT', 'SUB_UNIT']),
      bidang: col(['NAMA_BIDANG_URUSAN']),
      program: col(['NAMA_PROGRAM', 'PROGRAM']),
      kegiatan: col(['NAMA_KEGIATAN', 'KEGIATAN']),
      subKegiatan: col(['NAMA_SUB_KEGIATAN', 'SUB_KEGIATAN']),
      sumberDana: col(['NAMA_SUMBER_DANA', 'SUMBER_DANA']),
      kodeRek: col(['KODE_REKENING']),
      namaRek: col(['NAMA_REKENING']),
      kodeSsh: col(['KODE_STANDAR_HARGA']),
      namaSsh: col(['NAMA_STANDAR_HARGA']),
      pagu: col(['PAGU', 'ANGGARAN', 'NILAI'])
    };

    if (idx.skpd === -1 || idx.kodeRek === -1 || idx.pagu === -1) {
      throw new Error('Struktur kolom anggaran.xlsx tidak sesuai (wajib ada NAMA_SKPD, KODE_REKENING, PAGU).');
    }

    // Dictionary encoding agar 16.853 baris muat sangat ringan (~1 MB total)
    const dicts = {
      urusan: [], skpd: [], subUnit: [], program: [], kegiatan: [],
      subKegiatan: [], sumberDana: [], kodeRek: [], namaRek: []
    };
    const maps = {};
    Object.keys(dicts).forEach(function (k) { maps[k] = Object.create(null); });

    const intern = function (field, str) {
      const s = str || '-';
      let id = maps[field][s];
      if (id === undefined) {
        id = dicts[field].length;
        dicts[field].push(s);
        maps[field][s] = id;
      }
      return id;
    };

    const rows = [];
    const subToSkpd = Object.create(null);
    const urusanTotals = Object.create(null);
    const sumberDanaTotals = Object.create(null);
    const jenisTotals = Object.create(null);

    let totalPagu = 0;
    let nonSshCount = 0;
    let sanitizedCount = 0;
    let detectedTahun = '';
    let detectedTahapan = '';

    for (let r = 1; r < aoa.length; r++) {
      const line = aoa[r];
      if (!line || line.length === 0) continue;
      const rawSkpd = line[idx.skpd];
      const rawRek = line[idx.kodeRek];
      if (!rawSkpd && !rawRek) continue;

      if (!detectedTahun && idx.tahun > -1 && line[idx.tahun]) detectedTahun = cleanStr(line[idx.tahun]);
      if (!detectedTahapan && idx.tahapan > -1 && line[idx.tahapan]) detectedTahapan = cleanStr(line[idx.tahapan]);

      const checkDirty = function (val) {
        if (typeof val === 'string' && /[\r\n]|\s{2,}/.test(val)) sanitizedCount++;
        return cleanStr(val);
      };

      const urusan = idx.urusan > -1 ? checkDirty(line[idx.urusan]) : '-';
      const skpd = checkDirty(rawSkpd);
      const subUnit = idx.subUnit > -1 ? (checkDirty(line[idx.subUnit]) || skpd) : skpd;
      const program = idx.program > -1 ? checkDirty(line[idx.program]) : '-';
      const kegiatan = idx.kegiatan > -1 ? checkDirty(line[idx.kegiatan]) : '-';
      const subKegiatan = idx.subKegiatan > -1 ? checkDirty(line[idx.subKegiatan]) : '-';
      const sumberDana = idx.sumberDana > -1 ? checkDirty(line[idx.sumberDana]) : '-';
      const kodeRek = checkDirty(rawRek);
      const namaRek = idx.namaRek > -1 ? checkDirty(line[idx.namaRek]) : '-';
      const kodeSsh = idx.kodeSsh > -1 ? checkDirty(line[idx.kodeSsh]) : '';
      const namaSsh = idx.namaSsh > -1 ? checkDirty(line[idx.namaSsh]) : '';
      const pagu = toNum(line[idx.pagu]);

      const isNonSsh = !kodeSsh || kodeSsh === '-' || kodeSsh === '0';
      if (isNonSsh) nonSshCount++;

      if (subUnit && skpd && !subToSkpd[subUnit.toUpperCase()]) {
        subToSkpd[subUnit.toUpperCase()] = skpd;
      }

      totalPagu += pagu;
      urusanTotals[urusan] = (urusanTotals[urusan] || 0) + pagu;
      sumberDanaTotals[sumberDana] = (sumberDanaTotals[sumberDana] || 0) + pagu;

      const jenisLabel = mapJenisBelanja(kodeRek);
      jenisTotals[jenisLabel] = (jenisTotals[jenisLabel] || 0) + pagu;

      // Compact row tuple:
      // [0:u, 1:skpd, 2:sub, 3:prog, 4:keg, 5:subKeg, 6:sd, 7:kodeRek, 8:namaRek, 9:sshFlag(1=NonSSH), 10:sshName, 11:pagu]
      rows.push([
        intern('urusan', urusan),
        intern('skpd', skpd),
        intern('subUnit', subUnit),
        intern('program', program),
        intern('kegiatan', kegiatan),
        intern('subKegiatan', subKegiatan),
        intern('sumberDana', sumberDana),
        intern('kodeRek', kodeRek),
        intern('namaRek', namaRek),
        isNonSsh ? 1 : 0,
        namaSsh || namaRek,
        pagu
      ]);
    }

    const toSortedList = function (obj) {
      return Object.keys(obj).map(function (k) { return { name: k, value: obj[k] }; })
        .sort(function (a, b) { return b.value - a.value; });
    };

    return {
      fileName: file.name,
      tahun: detectedTahun,
      tahapan: detectedTahapan,
      totalRows: rows.length,
      totalPagu: totalPagu,
      uniqueSkpd: dicts.skpd.length,
      uniqueSubUnit: dicts.subUnit.length,
      uniqueUrusan: dicts.urusan.length,
      uniqueSumberDana: dicts.sumberDana.length,
      nonSshCount: nonSshCount,
      sanitizedCount: sanitizedCount,
      subToSkpd: subToSkpd,
      dicts: dicts,
      rows: rows,
      aggregates: {
        urusan: toSortedList(urusanTotals),
        sumberDana: toSortedList(sumberDanaTotals),
        jenisBelanja: toSortedList(jenisTotals)
      }
    };
  }

  function mapJenisBelanja(kode) {
    if (kode.indexOf('5.1.01') === 0) return 'Belanja Pegawai (5.1.01)';
    if (kode.indexOf('5.1.02') === 0) return 'Belanja Barang & Jasa (5.1.02)';
    if (kode.indexOf('5.1.05') === 0 || kode.indexOf('5.1.06') === 0) return 'Hibah & Bansos (5.1.05/06)';
    if (kode.indexOf('5.1') === 0) return 'Belanja Operasi Lainnya (5.1)';
    if (kode.indexOf('5.2') === 0) return 'Belanja Modal (5.2)';
    if (kode.indexOf('5.3') === 0) return 'Belanja Tidak Terduga (5.3)';
    if (kode.indexOf('5.4') === 0) return 'Belanja Transfer (5.4)';
    return 'Belanja Lainnya';
  }

  // --------------------------------------------------------------------------
  // 2. PARSER & VALIDATOR PENDAPATAN (pendapatan.xlsx)
  // --------------------------------------------------------------------------
  async function parsePendapatanFile(file) {
    const wb = await readWorkbookFile(file);
    const ws = wb.Sheets[wb.SheetNames[0]];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
    if (aoa.length < 2) throw new Error('File pendapatan kosong.');

    const header = aoa[0].map(function (h) { return cleanStr(h).toUpperCase(); });
    const col = function (candidates) {
      for (let i = 0; i < candidates.length; i++) {
        const idx = header.indexOf(candidates[i]);
        if (idx > -1) return idx;
      }
      return -1;
    };

    const idx = {
      tahapan: col(['TAHAPAN']),
      tahun: col(['TAHUN']),
      kodeAkun: col(['KODE_AKUN', 'KODE_REKENING']),
      namaAkun: col(['NAMA_AKUN', 'NAMA_REKENING']),
      opd: col(['NAMA_OPD', 'NAMA_SKPD']),
      uraian: col(['URAIAN']),
      ket: col(['KETERANGAN']),
      pagu: col(['PAGU', 'TARGET', 'ANGGARAN'])
    };

    if (idx.kodeAkun === -1 || idx.opd === -1 || idx.pagu === -1) {
      throw new Error('Struktur kolom pendapatan.xlsx tidak sesuai (wajib ada KODE_AKUN, NAMA_OPD, PAGU).');
    }

    const rawItems = [];
    const byAccount = Object.create(null);
    const opdSet = Object.create(null);
    let totalPagu = 0;
    let sanitizedCount = 0;
    let detectedTahun = '';
    let detectedTahapan = '';

    for (let r = 1; r < aoa.length; r++) {
      const line = aoa[r];
      if (!line || !line[idx.kodeAkun]) continue;
      if (!detectedTahun && idx.tahun > -1 && line[idx.tahun]) detectedTahun = cleanStr(line[idx.tahun]);
      if (!detectedTahapan && idx.tahapan > -1 && line[idx.tahapan]) detectedTahapan = cleanStr(line[idx.tahapan]);

      const check = function (v) {
        if (typeof v === 'string' && /[\r\n]|\s{2,}/.test(v)) sanitizedCount++;
        return cleanStr(v);
      };

      const kode = check(line[idx.kodeAkun]);
      const nama = idx.namaAkun > -1 ? check(line[idx.namaAkun]) : kode;
      const opd = check(line[idx.opd]);
      const uraian = idx.uraian > -1 ? check(line[idx.uraian]) : '';
      const ket = idx.ket > -1 ? check(line[idx.ket]) : '';
      const pagu = toNum(line[idx.pagu]);

      totalPagu += pagu;
      opdSet[opd] = (opdSet[opd] || 0) + pagu;
      rawItems.push({ kode: kode, nama: nama, opd: opd, uraian: uraian, ket: ket, pagu: pagu });

      const key = kode + '|' + opd;
      if (!byAccount[key]) {
        byAccount[key] = {
          kode: kode,
          nama: nama,
          opd: opd,
          target: 0,
          realisasi: 0,
          rincianCount: 0,
          keterangan: ket || uraian
        };
      }
      byAccount[key].target += pagu;
      byAccount[key].rincianCount++;
    }

    return {
      fileName: file.name,
      tahun: detectedTahun,
      tahapan: detectedTahapan,
      totalRows: rawItems.length,
      uniqueAccounts: Object.keys(byAccount).length,
      uniqueOpd: Object.keys(opdSet).length,
      totalPagu: totalPagu,
      sanitizedCount: sanitizedCount,
      accountsList: Object.values(byAccount)
    };
  }

  // --------------------------------------------------------------------------
  // 3. PARSER & UNPIVOT MATRIKS LRA (LRA_SKPD.xlsx — 687 baris x 258 kolom)
  // --------------------------------------------------------------------------
  async function parseLraFile(file, subToSkpdFromAnggaran) {
    const wb = await readWorkbookFile(file);
    const ws = wb.Sheets[wb.SheetNames[0]];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
    if (aoa.length < 4) throw new Error('File LRA_SKPD kosong atau tidak memiliki baris data.');

    const row1 = aoa[0] || [];
    const row2 = aoa[1] || [];
    const hKode = cleanStr(row1[2]).toUpperCase();
    const hKons = cleanStr(row1[4]).toUpperCase();
    if (hKode.indexOf('KODE') === -1 || hKons.indexOf('KONSOLIDASI') === -1) {
      throw new Error('Struktur matriks LRA_SKPD.xlsx tidak sesuai (kolom C harus KODE REKENING dan kolom E harus Konsolidasi).');
    }

    const angMap = subToSkpdFromAnggaran || Object.create(null);
    const entities = [];
    let currentParent = '';

    for (let c = 6; c < row1.length; c += 2) {
      const rawName = cleanStr(row1[c]);
      if (!rawName) continue;
      const isSub = isSubEntityName(rawName);
      let parentName = angMap[rawName.toUpperCase()] || '';
      if (!parentName) {
        if (isSub && currentParent) {
          parentName = currentParent;
        } else {
          parentName = rawName;
        }
      }
      if (!isSub) currentParent = parentName;

      const isSelfParent = rawName.toUpperCase() === parentName.toUpperCase();
      entities.push({
        idx: entities.length,
        colAngg: c,
        colReal: c + 1,
        name: rawName,
        parent: parentName,
        isSub: !isSelfParent,
        kategori: classifyEntity(rawName, !isSelfParent),
        // Akumulator ringkas per entitas
        pendAngg: 0, pendReal: 0,
        padAngg: 0, padReal: 0,
        belAngg: 0, belReal: 0,
        opAngg: 0, opReal: 0,
        modAngg: 0, modReal: 0,
        bttAngg: 0, bttReal: 0,
        trfAngg: 0, trfReal: 0,
        pembAngg: 0, pembReal: 0
      });
    }

    const accounts = [];
    const accountIndexByCode = Object.create(null);
    const sparse = []; // Unpivoted tuples: [accIdx, entIdx, angg, real] (sel 0/0 dibuang!)
    let detectedTahun = '';
    let detectedTahapan = '';
    let sanitizedCount = 0;

    for (let r = 2; r < aoa.length; r++) {
      const line = aoa[r];
      if (!line) continue;
      const kode = cleanStr(line[2]);
      const rawUraian = line[3];
      if (typeof rawUraian === 'string' && /[\r\n]|\s{2,}/.test(rawUraian)) sanitizedCount++;
      const uraian = cleanStr(rawUraian);
      if (!kode && !uraian) continue;

      if (!detectedTahun && line[1]) detectedTahun = cleanStr(line[1]);
      if (!detectedTahapan && line[0]) detectedTahapan = cleanStr(line[0]);

      const level = kode ? kode.split('.').length : 1;
      const konsAngg = toNum(line[4]);
      const konsReal = toNum(line[5]);
      const accIdx = accounts.length;
      accountIndexByCode[kode] = accIdx;
      accounts.push([kode, uraian, level, konsAngg, konsReal]);

      // Unpivot kolom SKPD/Sub-Unit (buang sel yang anggaran=0 DAN realisasi=0)
      for (let e = 0; e < entities.length; e++) {
        const ent = entities[e];
        const aVal = toNum(line[ent.colAngg]);
        const rVal = toNum(line[ent.colReal]);
        if (aVal !== 0 || rVal !== 0) {
          sparse.push([accIdx, e, aVal, rVal]);
          if (kode === '4') { ent.pendAngg = aVal; ent.pendReal = rVal; }
          else if (kode === '4.1') { ent.padAngg = aVal; ent.padReal = rVal; }
          else if (kode === '5') { ent.belAngg = aVal; ent.belReal = rVal; }
          else if (kode === '5.1') { ent.opAngg = aVal; ent.opReal = rVal; }
          else if (kode === '5.2') { ent.modAngg = aVal; ent.modReal = rVal; }
          else if (kode === '5.3') { ent.bttAngg = aVal; ent.bttReal = rVal; }
          else if (kode === '5.4') { ent.trfAngg = aVal; ent.trfReal = rVal; }
          else if (kode === '6') { ent.pembAngg = aVal; ent.pembReal = rVal; }
        }
      }
    }

    // Deteksi anomali BLUD/Sub-Unit (Realisasi > 0 tetapi Anggaran = 0 -> Anggaran Terpusat di Induk)
    let anomalyUnitsCount = 0;
    entities.forEach(function (ent) {
      ent.flagAnggaranDiInduk = (ent.pendReal > 0 && ent.pendAngg === 0) || (ent.belReal > 0 && ent.belAngg === 0);
      if (ent.flagAnggaranDiInduk) anomalyUnitsCount++;
    });

    // Konsolidasi ke 39 SKPD Induk
    const parentMap = Object.create(null);
    const parentList = [];
    entities.forEach(function (ent) {
      const pk = ent.parent.toUpperCase();
      if (!parentMap[pk]) {
        parentMap[pk] = {
          idx: parentList.length,
          name: ent.parent,
          kategori: classifyEntity(ent.parent, false),
          childIndices: [],
          childCount: 0,
          pendAngg: 0, pendReal: 0,
          padAngg: 0, padReal: 0,
          belAngg: 0, belReal: 0,
          opAngg: 0, opReal: 0,
          modAngg: 0, modReal: 0,
          bttAngg: 0, bttReal: 0,
          trfAngg: 0, trfReal: 0,
          pembAngg: 0, pembReal: 0
        };
        parentList.push(parentMap[pk]);
      }
      const p = parentMap[pk];
      p.childIndices.push(ent.idx);
      p.childCount++;
      p.pendAngg += ent.pendAngg; p.pendReal += ent.pendReal;
      p.padAngg += ent.padAngg; p.padReal += ent.padReal;
      p.belAngg += ent.belAngg; p.belReal += ent.belReal;
      p.opAngg += ent.opAngg; p.opReal += ent.opReal;
      p.modAngg += ent.modAngg; p.modReal += ent.modReal;
      p.bttAngg += ent.bttAngg; p.bttReal += ent.bttReal;
      p.trfAngg += ent.trfAngg; p.trfReal += ent.trfReal;
      p.pembAngg += ent.pembAngg; p.pembReal += ent.pembReal;
    });

    // Baseline Postur APBD
    const getAcc = function (code) {
      const i = accountIndexByCode[code];
      return i !== undefined ? { angg: accounts[i][3], real: accounts[i][4], uraian: accounts[i][1] } : { angg: 0, real: 0, uraian: code };
    };

    const a4 = getAcc('4'), a41 = getAcc('4.1'), a42 = getAcc('4.2'), a43 = getAcc('4.3');
    const a5 = getAcc('5'), a51 = getAcc('5.1'), a52 = getAcc('5.2'), a53 = getAcc('5.3'), a54 = getAcc('5.4');
    const a6 = getAcc('6'), a61 = getAcc('6.1'), a62 = getAcc('6.2');

    const surplusAngg = a4.angg - a5.angg;
    const surplusReal = a4.real - a5.real;
    const pembNetAngg = (a61.angg || a6.angg) - a62.angg;
    const pembNetReal = (a61.real || a6.real) - a62.real;
    const silpaAngg = surplusAngg + pembNetAngg;
    const silpaReal = surplusReal + pembNetReal;

    const pct = function (r, a) { return a > 0 ? (r / a) * 100 : null; };

    const baseline = {
      pendapatanAngg: a4.angg, pendapatanReal: a4.real, pendapatanPct: pct(a4.real, a4.angg),
      belanjaAngg: a5.angg, belanjaReal: a5.real, belanjaPct: pct(a5.real, a5.angg),
      pembiayaanAngg: a6.angg, pembiayaanReal: a6.real, pembiayaanPct: pct(a6.real, a6.angg),
      surplusAngg: surplusAngg, surplusReal: surplusReal,
      silpaAngg: silpaAngg, silpaReal: silpaReal
    };

    const groups = [
      { kode: '4.1', nama: 'Pendapatan Asli Daerah (PAD)', jenis: 'pendapatan', angg: a41.angg, real: a41.real, pct: pct(a41.real, a41.angg) },
      { kode: '4.2', nama: 'Pendapatan Transfer', jenis: 'pendapatan', angg: a42.angg, real: a42.real, pct: pct(a42.real, a42.angg) },
      { kode: '4.3', nama: 'Lain-lain Pendapatan Sah', jenis: 'pendapatan', angg: a43.angg, real: a43.real, pct: pct(a43.real, a43.angg) },
      { kode: '5.1', nama: 'Belanja Operasi', jenis: 'belanja', angg: a51.angg, real: a51.real, pct: pct(a51.real, a51.angg) },
      { kode: '5.2', nama: 'Belanja Modal', jenis: 'belanja', angg: a52.angg, real: a52.real, pct: pct(a52.real, a52.angg) },
      { kode: '5.3', nama: 'Belanja Tidak Terduga (BTT)', jenis: 'belanja', angg: a53.angg, real: a53.real, pct: pct(a53.real, a53.angg) },
      { kode: '5.4', nama: 'Belanja Transfer', jenis: 'belanja', angg: a54.angg, real: a54.real, pct: pct(a54.real, a54.angg) },
      { kode: '6.1', nama: 'Penerimaan Pembiayaan', jenis: 'pembiayaan', angg: a61.angg || a6.angg, real: a61.real || a6.real, pct: pct(a61.real || a6.real, a61.angg || a6.angg) }
    ];

    // Rasio Fiskal Daerah
    const fiscalRatios = {
      kemandirianFiskal: a42.real > 0 ? (a41.real / a42.real) * 100 : 0, // PAD / Transfer
      derajatDesentralisasi: a4.real > 0 ? (a41.real / a4.real) * 100 : 0, // PAD / Total Pendapatan
      proporsiBelanjaModal: a5.real > 0 ? (a52.real / a5.real) * 100 : 0,
      proporsiBelanjaOperasi: a5.real > 0 ? (a51.real / a5.real) * 100 : 0
    };

    // Early Warning Otomatis (Pos < 50% + SKPD Induk terendah < 70%)
    const alerts = [];
    groups.forEach(function (g) {
      if (g.angg > 0 && g.pct !== null && g.pct < 50) {
        alerts.push({
          type: 'POS_KRITIS',
          severity: 'critical',
          kode: g.kode,
          title: g.nama + ' (' + g.kode + ')',
          subtitle: 'Realisasi Rp ' + formatCompactRp(g.real) + ' dari Rp ' + formatCompactRp(g.angg),
          pct: g.pct
        });
      }
    });
    parentList
      .filter(function (p) { return p.belAngg > 0; })
      .map(function (p) { return { name: p.name, angg: p.belAngg, real: p.belReal, pct: (p.belReal / p.belAngg) * 100 }; })
      .sort(function (a, b) { return a.pct - b.pct; })
      .slice(0, 5)
      .forEach(function (p) {
        if (p.pct < 75) {
          alerts.push({
            type: 'SKPD_RENDAH',
            severity: p.pct < 50 ? 'critical' : 'warning',
            kode: p.name,
            title: p.name,
            subtitle: 'Serapan Belanja Rp ' + formatCompactRp(p.real) + ' / Rp ' + formatCompactRp(p.angg),
            pct: p.pct
          });
        }
      });

    // Integrasi Khusus PAD Dinas Kesehatan (Dinkes + 3 RSUD + 14 Puskesmas)
    const dinkesParent = parentList.find(function (p) { return /DINAS KESEHATAN/i.test(p.name); });
    const dinkesUnits = entities
      .filter(function (e) { return /DINAS KESEHATAN/i.test(e.parent); })
      .map(function (e) {
        return {
          name: e.name,
          kategori: e.kategori,
          padAngg: e.padAngg || e.pendAngg,
          padReal: e.padReal || e.pendReal,
          flagAnggaranDiInduk: e.flagAnggaranDiInduk
        };
      });

    return {
      fileName: file.name,
      tahun: detectedTahun,
      tahapan: detectedTahapan,
      totalRows: accounts.length,
      totalEntities: entities.length,
      totalParents: parentList.length,
      unpivotedCells: sparse.length,
      anomalyUnitsCount: anomalyUnitsCount,
      sanitizedCount: sanitizedCount,
      baseline: baseline,
      groups: groups,
      fiscalRatios: fiscalRatios,
      alerts: alerts,
      dinkesPad: {
        targetInduk: dinkesParent ? (dinkesParent.padAngg || dinkesParent.pendAngg) : 0,
        realisasiKonsolidasi: dinkesParent ? (dinkesParent.padReal || dinkesParent.pendReal) : 0,
        units: dinkesUnits
      },
      // Data kompak untuk disimpan ke Drive JSON
      lraPayload: {
        accounts: accounts,
        entities: entities.map(function (e) {
          return {
            idx: e.idx, name: e.name, parent: e.parent, isSub: e.isSub, kategori: e.kategori,
            flagAnggaranDiInduk: e.flagAnggaranDiInduk,
            pendAngg: e.pendAngg, pendReal: e.pendReal, padAngg: e.padAngg, padReal: e.padReal,
            belAngg: e.belAngg, belReal: e.belReal, opAngg: e.opAngg, opReal: e.opReal,
            modAngg: e.modAngg, modReal: e.modReal, bttAngg: e.bttAngg, bttReal: e.bttReal,
            trfAngg: e.trfAngg, trfReal: e.trfReal
          };
        }),
        parents: parentList,
        sparse: sparse
      },
      skpdMaster: entities.map(function (e, i) {
        return {
          kode_entitas: 'ENT_' + String(i + 1).padStart(3, '0'),
          nama_entitas: e.name,
          kode_induk: 'IND_' + String(parentList.findIndex(function (p) { return p.name === e.parent; }) + 1).padStart(2, '0'),
          nama_skpd_induk: e.parent,
          kategori: e.kategori,
          flag_anggaran_di_induk: e.flagAnggaranDiInduk
        };
      }),
      accountIndexByCode: accountIndexByCode
    };
  }

  // --------------------------------------------------------------------------
  // 4. MERGE 3 HASIL PARSE -> BUNDLE SIAP SIMPAN CHUNKED KE DRIVE/INDEXEDDB
  // --------------------------------------------------------------------------
  function buildSnapshotBundle(parsedAng, parsedPend, parsedLra) {
    // Gabungkan pendapatan.xlsx dengan Realisasi LRA per kode akun (mencegah double count)
    const lraAccs = parsedLra.lraPayload.accounts;
    const lraIdx = parsedLra.accountIndexByCode;
    const lraEntities = parsedLra.lraPayload.entities;
    const lraSparse = parsedLra.lraPayload.sparse;

    // Bangun map realisasi per (accIdx + parentName) jika 1 kode akun dikelola lebih dari 1 OPD
    const realByAcc = Object.create(null);
    for (let i = 0; i < lraAccs.length; i++) {
      realByAcc[lraAccs[i][0]] = lraAccs[i][4];
    }

    const realByAccParent = Object.create(null);
    for (let i = 0; i < lraSparse.length; i++) {
      const tuple = lraSparse[i];
      const kode = lraAccs[tuple[0]][0];
      if (kode.indexOf('4') !== 0) continue;
      const parentName = lraEntities[tuple[1]].parent.toUpperCase();
      const k = kode + '|' + parentName;
      realByAccParent[k] = (realByAccParent[k] || 0) + tuple[3];
    }

    // Hitung berapa OPD mengelola tiap kode akun
    const opdCountPerKode = Object.create(null);
    parsedPend.accountsList.forEach(function (a) {
      opdCountPerKode[a.kode] = (opdCountPerKode[a.kode] || 0) + 1;
    });

    const opdAgg = Object.create(null);
    const enrichedPendapatan = parsedPend.accountsList.map(function (a) {
      let real = 0;
      const keyParent = a.kode + '|' + a.opd.toUpperCase();
      if (realByAccParent[keyParent] !== undefined) {
        real = realByAccParent[keyParent];
      } else if (opdCountPerKode[a.kode] === 1 && realByAcc[a.kode] !== undefined) {
        real = realByAcc[a.kode];
      }
      const pct = a.target > 0 ? (real / a.target) * 100 : null;
      if (!opdAgg[a.opd]) opdAgg[a.opd] = { opd: a.opd, target: 0, realisasi: 0, count: 0 };
      opdAgg[a.opd].target += a.target;
      opdAgg[a.opd].realisasi += real;
      opdAgg[a.opd].count++;
      return {
        kode: a.kode,
        nama: a.nama,
        opd: a.opd,
        target: a.target,
        realisasi: real,
        pct: pct,
        keterangan: a.keterangan
      };
    }).sort(function (a, b) { return a.kode.localeCompare(b.kode); });

    const opdContribution = Object.values(opdAgg).sort(function (a, b) { return b.target - a.target; });

    // Kelompok jenis pendapatan utama dari LRA (4.1.01 Pajak, 4.1.02 Retribusi, 4.1.03/04 Lain PAD, 4.2.01 Pusat, 4.2.02 Antar Daerah)
    const revSubCodes = [
      { kode: '4.1.01', label: 'Pajak Daerah' },
      { kode: '4.1.02', label: 'Retribusi Daerah' },
      { kode: '4.1.03', label: 'Hasil Pengelolaan Kekayaan' },
      { kode: '4.1.04', label: 'Lain-lain PAD Sah' },
      { kode: '4.2.01', label: 'Transfer Pemerintah Pusat' },
      { kode: '4.2.02', label: 'Transfer Antar Daerah' },
      { kode: '4.3', label: 'Lain-lain Pendapatan Sah' }
    ];
    const revCategories = revSubCodes.map(function (rc) {
      const i = lraIdx[rc.kode];
      const angg = i !== undefined ? lraAccs[i][3] : 0;
      const real = i !== undefined ? lraAccs[i][4] : 0;
      return { kode: rc.kode, label: rc.label, target: angg, realisasi: real, pct: angg > 0 ? (real / angg) * 100 : 0 };
    }).filter(function (x) { return x.target > 0 || x.realisasi > 0; });

    // Pecah 16.853 baris RKA ke chunk per 2.500 baris agar aman untuk POST GAS
    const CHUNK_SIZE = 2500;
    const rkaChunks = [];
    for (let i = 0; i < parsedAng.rows.length; i += CHUNK_SIZE) {
      rkaChunks.push(parsedAng.rows.slice(i, i + CHUNK_SIZE));
    }

    const summaryDashboard = {
      baseline: parsedLra.baseline,
      groups: parsedLra.groups,
      fiscalRatios: parsedLra.fiscalRatios,
      alerts: parsedLra.alerts,
      stats: {
        totalRowsIndexed: parsedAng.totalRows + parsedPend.totalRows + parsedLra.totalRows,
        rkaRows: parsedAng.totalRows,
        pendapatanRows: parsedPend.totalRows,
        lraRows: parsedLra.totalRows,
        uniqueSkpd: parsedLra.totalParents,
        uniqueSubUnit: parsedLra.totalEntities,
        nonSshCount: parsedAng.nonSshCount,
        anomalyUnitsCount: parsedLra.anomalyUnitsCount,
        sanitizedCount: parsedAng.sanitizedCount + parsedPend.sanitizedCount + parsedLra.sanitizedCount
      },
      belanjaAggregates: parsedAng.aggregates
    };

    const pendapatanDetail = {
      opdContribution: opdContribution,
      revCategories: revCategories,
      dinkesPad: parsedLra.dinkesPad,
      accounts: enrichedPendapatan
    };

    const rkaMeta = {
      totalRows: parsedAng.totalRows,
      totalPagu: parsedAng.totalPagu,
      nonSshCount: parsedAng.nonSshCount,
      totalChunks: rkaChunks.length,
      chunkSize: CHUNK_SIZE,
      dicts: parsedAng.dicts
    };

    return {
      summary: summaryDashboard,
      lra: parsedLra.lraPayload,
      pendapatan: pendapatanDetail,
      rkaMeta: rkaMeta,
      rkaChunks: rkaChunks,
      skpdMaster: parsedLra.skpdMaster,
      totalRows: summaryDashboard.stats.totalRowsIndexed
    };
  }

  function formatCompactRp(n) {
    const abs = Math.abs(n || 0);
    const sign = n < 0 ? '-' : '';
    if (abs >= 1e12) return sign + (abs / 1e12).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' T';
    if (abs >= 1e9)  return sign + (abs / 1e9).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' M';
    if (abs >= 1e6)  return sign + (abs / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + ' Jt';
    return sign + abs.toLocaleString('id-ID', { maximumFractionDigits: 0 });
  }

  return {
    parseAnggaranFile: parseAnggaranFile,
    parsePendapatanFile: parsePendapatanFile,
    parseLraFile: parseLraFile,
    buildSnapshotBundle: buildSnapshotBundle,
    formatCompactRp: formatCompactRp
  };
})();
