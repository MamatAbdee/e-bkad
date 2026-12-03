/**
 * ============================================================================
 * E-BKAD — EXPORT ENGINE: 6 FORMAT EXCEL (.xlsx) + PDF SIAP RAPAT (.pdf)
 * Berjalan 100% di Browser (SheetJS + jsPDF + jspdf-autotable) -> 0 Beban GAS
 * ============================================================================
 */
const EBKAD_EXPORT = (function () {

  function rp(v) {
    return (Number(v) || 0).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function pctStr(v, isIndukFlag) {
    if (isIndukFlag) return 'Anggaran di Induk';
    if (v === null || v === undefined || !isFinite(v)) return '-';
    return Number(v).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
  }

  function safeFileStamp(ctx) {
    const th = (ctx.meta && ctx.meta.tahun) || '2026';
    const cut = (ctx.meta && ctx.meta.tanggal_cutoff) || new Date().toISOString().slice(0, 10);
    return th + '_' + cut.replace(/[^0-9A-Za-z-]/g, '');
  }

  function autoWidth(ws, aoa) {
    const widths = [];
    aoa.forEach(function (row) {
      row.forEach(function (cell, i) {
        const len = String(cell === null || cell === undefined ? '' : cell).length;
        widths[i] = Math.min(54, Math.max(widths[i] || 10, len + 3));
      });
    });
    ws['!cols'] = widths.map(function (w) { return { wch: w }; });
  }

  function appendSheet(wb, name, aoa) {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    autoWidth(ws, aoa);
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  }

  function createPdfDoc(title, ctx, orientation) {
    const jsPDF = (window.jspdf && window.jspdf.jsPDF) ? window.jspdf.jsPDF : window.jsPDF;
    if (!jsPDF) throw new Error('Library jsPDF belum dimuat. Pastikan koneksi internet aktif untuk CDN.');
    const doc = new jsPDF({ orientation: orientation || 'landscape', unit: 'mm', format: 'a4' });
    const w = doc.internal.pageSize.getWidth();

    // Header Eksekutif E-BKAD
    doc.setFillColor(79, 70, 229);
    doc.rect(0, 0, w, 22, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('E-BKAD — ' + title, 14, 10);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    const metaLine = [
      'Tahun: ' + ((ctx.meta && ctx.meta.tahun) || '-'),
      'Tahapan: ' + ((ctx.meta && ctx.meta.tahapan) || '-'),
      'Cut-Off: ' + ((ctx.meta && ctx.meta.tanggal_cutoff) || '-'),
      'Mode: ' + (ctx.entityMode === 'induk' ? 'SKPD Induk (39)' : 'Rincian Sub-Unit/UPT (126)'),
      'Dicetak: ' + new Date().toLocaleString('id-ID')
    ].join('  |  ');
    doc.text(metaLine, 14, 17);
    doc.setTextColor(15, 23, 42);
    return doc;
  }

  // --------------------------------------------------------------------------
  // FORMAT 1: RINGKASAN EKSEKUTIF APBD (MULTI-SHEET / PDF)
  // --------------------------------------------------------------------------
  function exportFormat1(ctx, kind) {
    const b = ctx.bundle.summary.baseline;
    const r = ctx.bundle.summary.fiscalRatios;
    const alerts = ctx.bundle.summary.alerts || [];
    const parents = ctx.bundle.lra.parents || [];

    const posturRows = [
      ['POS APBD', 'ANGGARAN (Rp)', 'REALISASI (Rp)', 'SELISIH / SISA (Rp)', '% CAPAIAN'],
      ['Pendapatan Daerah (4)', b.pendapatanAngg, b.pendapatanReal, b.pendapatanReal - b.pendapatanAngg, pctStr(b.pendapatanPct)],
      ['Belanja Daerah (5)', b.belanjaAngg, b.belanjaReal, b.belanjaAngg - b.belanjaReal, pctStr(b.belanjaPct)],
      ['Pembiayaan Daerah (6)', b.pembiayaanAngg, b.pembiayaanReal, b.pembiayaanReal - b.pembiayaanAngg, pctStr(b.pembiayaanPct)],
      ['Surplus / (Defisit)', b.surplusAngg, b.surplusReal, b.surplusReal - b.surplusAngg, '-'],
      ['SILPA Berjalan', b.silpaAngg, b.silpaReal, b.silpaReal - b.silpaAngg, '-']
    ];

    const ratioRows = [
      ['INDIKATOR RASIO FISKAL', 'NILAI (%)', 'KETERANGAN'],
      ['Rasio Kemandirian Fiskal (PAD / Transfer)', Number(r.kemandirianFiskal.toFixed(2)), 'Proporsi PAD terhadap Dana Transfer'],
      ['Derajat Desentralisasi (PAD / Total Pendapatan)', Number(r.derajatDesentralisasi.toFixed(2)), 'Kontribusi PAD terhadap Total Pendapatan'],
      ['Proporsi Belanja Operasi', Number(r.proporsiBelanjaOperasi.toFixed(2)), 'Porsi Belanja Operasi dari Total Realisasi Belanja'],
      ['Proporsi Belanja Modal', Number(r.proporsiBelanjaModal.toFixed(2)), 'Porsi Belanja Modal dari Total Realisasi Belanja']
    ];

    const rekapInduk = [['NO', 'SKPD INDUK', 'PENDAPATAN REAL (Rp)', 'BELANJA ANGGARAN (Rp)', 'BELANJA REALISASI (Rp)', '% SERAPAN BELANJA']];
    parents.forEach(function (p, i) {
      const sp = p.belAngg > 0 ? (p.belReal / p.belAngg) * 100 : null;
      rekapInduk.push([i + 1, p.name, p.pendReal, p.belAngg, p.belReal, pctStr(sp)]);
    });

    const alertRows = [['TIPE', 'POS / SKPD KRITIS', 'KETERANGAN', '% CAPAIAN']];
    alerts.forEach(function (a) {
      alertRows.push([a.type, a.title, a.subtitle, pctStr(a.pct)]);
    });

    if (kind === 'xlsx') {
      const wb = XLSX.utils.book_new();
      appendSheet(wb, 'Postur APBD', posturRows);
      appendSheet(wb, 'Rasio Fiskal', ratioRows);
      appendSheet(wb, 'Rekap SKPD Induk', rekapInduk);
      appendSheet(wb, 'Early Warning', alertRows);
      XLSX.writeFile(wb, 'EBKAD_01_Ringkasan_Eksekutif_' + safeFileStamp(ctx) + '.xlsx');
      return;
    }

    const doc = createPdfDoc('Ringkasan Eksekutif APBD', ctx, ctx.pdfOrientation);
    doc.autoTable({
      startY: 28,
      head: [posturRows[0]],
      body: posturRows.slice(1).map(function (row) { return [row[0], rp(row[1]), rp(row[2]), rp(row[3]), row[4]]; }),
      theme: 'grid',
      headStyles: { fillColor: [79, 70, 229], fontSize: 8.5 },
      styles: { fontSize: 8.2 },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } }
    });

    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 8,
      head: [ratioRows[0]],
      body: ratioRows.slice(1).map(function (row) { return [row[0], row[1] + '%', row[2]]; }),
      theme: 'striped',
      headStyles: { fillColor: [59, 130, 246], fontSize: 8.5 },
      styles: { fontSize: 8 }
    });

    if (alerts.length) {
      doc.autoTable({
        startY: doc.lastAutoTable.finalY + 8,
        head: [['EARLY WARNING PIMPINAN', 'DETAIL', '% CAPAIAN']],
        body: alerts.map(function (a) { return [a.title, a.subtitle, pctStr(a.pct)]; }),
        theme: 'grid',
        headStyles: { fillColor: [220, 38, 38], fontSize: 8.5 },
        styles: { fontSize: 8 }
      });
    }

    doc.save('EBKAD_01_Ringkasan_Eksekutif_' + safeFileStamp(ctx) + '.pdf');
  }

  // --------------------------------------------------------------------------
  // FORMAT 2: LRA STANDAR AKUNTANSI (LEVEL 1-6 SESUAI FILTER AKTIF)
  // --------------------------------------------------------------------------
  function exportFormat2(ctx, kind) {
    const rows = ctx.getLraRowsForExport();
    const head = ['KODE REKENING', 'URAIAN', 'ANGGARAN (Rp)', 'REALISASI (Rp)', 'SISA / LEBIH-(KURANG)', '% CAPAIAN'];
    if (ctx.compareActive) { head.push('DELTA Rp'); head.push('DELTA %'); }

    if (kind === 'xlsx') {
      const aoa = [head];
      rows.forEach(function (r) {
        const line = [r.kode, r.uraian, r.angg, r.real, r.sisa, pctStr(r.pct, r.isIndukFlag)];
        if (ctx.compareActive) { line.push(r.deltaRp); line.push(pctStr(r.deltaPct)); }
        aoa.push(line);
      });
      const wb = XLSX.utils.book_new();
      appendSheet(wb, 'LRA Standar', aoa);
      XLSX.writeFile(wb, 'EBKAD_02_LRA_Standar_' + safeFileStamp(ctx) + '.xlsx');
      return;
    }

    const doc = createPdfDoc('LRA Standar Akuntansi (Level 1-6)', ctx, ctx.pdfOrientation);
    doc.autoTable({
      startY: 28,
      head: [head],
      body: rows.slice(0, 650).map(function (r) {
        const line = [r.kode, r.uraian, rp(r.angg), rp(r.real), rp(r.sisa), pctStr(r.pct, r.isIndukFlag)];
        if (ctx.compareActive) { line.push(rp(r.deltaRp)); line.push(pctStr(r.deltaPct)); }
        return line;
      }),
      theme: 'grid',
      headStyles: { fillColor: [79, 70, 229], fontSize: 7.5 },
      styles: { fontSize: 7.2, cellPadding: 1.8 },
      columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } }
    });
    doc.save('EBKAD_02_LRA_Standar_' + safeFileStamp(ctx) + '.pdf');
  }

  // --------------------------------------------------------------------------
  // FORMAT 3: MATRIKS RANKING & SERAPAN SKPD / SUB-UNIT
  // --------------------------------------------------------------------------
  function exportFormat3(ctx, kind) {
    const list = ctx.entityMode === 'induk' ? ctx.bundle.lra.parents : ctx.bundle.lra.entities;
    const sorted = list.slice().sort(function (a, b) {
      const pa = a.belAngg > 0 ? a.belReal / a.belAngg : -1;
      const pb = b.belAngg > 0 ? b.belReal / b.belAngg : -1;
      return pb - pa;
    });

    const head = ['RANK', 'ENTITAS', 'KATEGORI', 'PENDAPATAN REAL (Rp)', 'BELANJA OPERASI REAL (Rp)', 'BELANJA MODAL REAL (Rp)', 'TOTAL BELANJA ANGG (Rp)', 'TOTAL BELANJA REAL (Rp)', '% SERAPAN'];

    if (kind === 'xlsx') {
      const aoa = [head];
      sorted.forEach(function (e, i) {
        const p = e.belAngg > 0 ? (e.belReal / e.belAngg) * 100 : null;
        aoa.push([i + 1, e.name, e.kategori, e.pendReal, e.opReal, e.modReal, e.belAngg, e.belReal, pctStr(p, e.flagAnggaranDiInduk && e.belAngg === 0)]);
      });
      const wb = XLSX.utils.book_new();
      appendSheet(wb, 'Ranking SKPD', aoa);
      XLSX.writeFile(wb, 'EBKAD_03_Matriks_Ranking_SKPD_' + safeFileStamp(ctx) + '.xlsx');
      return;
    }

    const doc = createPdfDoc('Matriks Ranking & Serapan SKPD', ctx, 'landscape');
    doc.autoTable({
      startY: 28,
      head: [head],
      body: sorted.map(function (e, i) {
        const p = e.belAngg > 0 ? (e.belReal / e.belAngg) * 100 : null;
        return [i + 1, e.name, e.kategori, rp(e.pendReal), rp(e.opReal), rp(e.modReal), rp(e.belAngg), rp(e.belReal), pctStr(p, e.flagAnggaranDiInduk && e.belAngg === 0)];
      }),
      theme: 'striped',
      headStyles: { fillColor: [79, 70, 229], fontSize: 7.2 },
      styles: { fontSize: 6.8, cellPadding: 1.6 },
      columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' }, 8: { halign: 'right' } }
    });
    doc.save('EBKAD_03_Matriks_Ranking_SKPD_' + safeFileStamp(ctx) + '.pdf');
  }

  // --------------------------------------------------------------------------
  // FORMAT 4: RINCIAN BELANJA / RKA-DPA TERFILTER (+ GRAND TOTAL)
  // --------------------------------------------------------------------------
  function exportFormat4(ctx, kind) {
    const rkaData = ctx.getFilteredRkaForExport();
    const head = ['NO', 'SKPD', 'SUB-UNIT', 'SUB-KEGIATAN', 'KODE REKENING', 'URAIAN ITEM / SSH', 'SUMBER DANA', 'STATUS SSH', 'PAGU (Rp)'];

    if (kind === 'xlsx') {
      const aoa = [head];
      rkaData.rows.forEach(function (r, i) {
        aoa.push([i + 1, r.skpd, r.subUnit, r.subKegiatan, r.kodeRek, r.item, r.sumberDana, r.isNonSsh ? 'Non-SSH' : 'SSH', r.pagu]);
      });
      aoa.push(['', 'GRAND TOTAL TERFILTER (' + rkaData.rows.length + ' ITEM)', '', '', '', '', '', '', rkaData.totalPagu]);
      const wb = XLSX.utils.book_new();
      appendSheet(wb, 'Rincian RKA-DPA', aoa);
      XLSX.writeFile(wb, 'EBKAD_04_Rincian_RKA_DPA_' + safeFileStamp(ctx) + '.xlsx');
      return;
    }

    const doc = createPdfDoc('Rincian Belanja / RKA-DPA Terfilter (' + rkaData.rows.length + ' Item)', ctx, 'landscape');
    const slice = rkaData.rows.slice(0, 400);
    const body = slice.map(function (r, i) {
      return [i + 1, r.skpd, r.subKegiatan, r.kodeRek, r.item, r.sumberDana, r.isNonSsh ? 'Non-SSH' : 'SSH', rp(r.pagu)];
    });
    body.push(['', 'TOTAL PAGU TERFILTER (' + rkaData.rows.length + ' item' + (rkaData.rows.length > 400 ? ', menampilkan 400 teratas di PDF' : '') + ')', '', '', '', '', '', rp(rkaData.totalPagu)]);

    doc.autoTable({
      startY: 28,
      head: [['NO', 'SKPD', 'SUB-KEGIATAN', 'KODE REK', 'URAIAN ITEM', 'SUMBER DANA', 'SSH', 'PAGU (Rp)']],
      body: body,
      theme: 'grid',
      headStyles: { fillColor: [79, 70, 229], fontSize: 7 },
      styles: { fontSize: 6.6, cellPadding: 1.5 },
      columnStyles: { 7: { halign: 'right' } }
    });
    doc.save('EBKAD_04_Rincian_RKA_DPA_' + safeFileStamp(ctx) + '.pdf');
  }

  // --------------------------------------------------------------------------
  // FORMAT 5: LAPORAN TARGET & REALISASI PENDAPATAN (OPD & KODE AKUN)
  // --------------------------------------------------------------------------
  function exportFormat5(ctx, kind) {
    const p = ctx.bundle.pendapatan;
    const opdHead = ['NO', 'OPD PENGELOLA PENDAPATAN', 'JUMLAH AKUN', 'TARGET / PAGU (Rp)', 'REALISASI LRA (Rp)', '% CAPAIAN'];
    const accHead = ['KODE AKUN', 'NAMA AKUN', 'OPD PENGELOLA', 'TARGET (Rp)', 'REALISASI LRA (Rp)', '% CAPAIAN', 'KETERANGAN'];

    if (kind === 'xlsx') {
      const aoa1 = [opdHead];
      p.opdContribution.forEach(function (o, i) {
        const pct = o.target > 0 ? (o.realisasi / o.target) * 100 : null;
        aoa1.push([i + 1, o.opd, o.count, o.target, o.realisasi, pctStr(pct)]);
      });
      const aoa2 = [accHead];
      p.accounts.forEach(function (a) {
        aoa2.push([a.kode, a.nama, a.opd, a.target, a.realisasi, pctStr(a.pct), a.keterangan]);
      });
      const wb = XLSX.utils.book_new();
      appendSheet(wb, 'Rekap per OPD', aoa1);
      appendSheet(wb, 'Rincian Kode Akun', aoa2);
      XLSX.writeFile(wb, 'EBKAD_05_Laporan_Pendapatan_' + safeFileStamp(ctx) + '.xlsx');
      return;
    }

    const doc = createPdfDoc('Laporan Target & Realisasi Pendapatan Daerah', ctx, ctx.pdfOrientation);
    doc.autoTable({
      startY: 28,
      head: [opdHead],
      body: p.opdContribution.map(function (o, i) {
        const pct = o.target > 0 ? (o.realisasi / o.target) * 100 : null;
        return [i + 1, o.opd, o.count, rp(o.target), rp(o.realisasi), pctStr(pct)];
      }),
      theme: 'grid',
      headStyles: { fillColor: [79, 70, 229], fontSize: 7.8 },
      styles: { fontSize: 7.5 },
      columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } }
    });
    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 8,
      head: [['KODE AKUN', 'NAMA AKUN', 'OPD PENGELOLA', 'TARGET (Rp)', 'REALISASI (Rp)', '%']],
      body: p.accounts.map(function (a) {
        return [a.kode, a.nama, a.opd, rp(a.target), rp(a.realisasi), pctStr(a.pct)];
      }),
      theme: 'striped',
      headStyles: { fillColor: [59, 130, 246], fontSize: 7.3 },
      styles: { fontSize: 6.9, cellPadding: 1.5 },
      columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } }
    });
    doc.save('EBKAD_05_Laporan_Pendapatan_' + safeFileStamp(ctx) + '.pdf');
  }

  // --------------------------------------------------------------------------
  // FORMAT 6: KOMPARASI ANTAR TAHAPAN / ANTAR TANGGAL (DELTA Rp & DELTA %)
  // --------------------------------------------------------------------------
  function exportFormat6(ctx, kind) {
    const snaps = ctx.snapshots || [];
    const head = ['TAHUN', 'TAHAPAN', 'TANGGAL CUT-OFF', 'PENDAPATAN REAL (Rp)', 'BELANJA REAL (Rp)', 'PEMBIAYAAN REAL (Rp)', 'SILPA BERJALAN (Rp)', 'DELTA BELANJA Rp', 'DELTA BELANJA %'];

    const ordered = snaps.slice().sort(function (a, b) {
      return String(a.tanggal_cutoff).localeCompare(String(b.tanggal_cutoff));
    });

    const rows = ordered.map(function (s, i) {
      const prev = i > 0 ? ordered[i - 1] : null;
      const dRp = prev ? (s.total_belanja_real - prev.total_belanja_real) : 0;
      const dPct = (prev && prev.total_belanja_real > 0) ? (dRp / prev.total_belanja_real) * 100 : null;
      return [s.tahun, s.tahapan, s.tanggal_cutoff, s.total_pendapatan_real, s.total_belanja_real, s.total_pembiayaan_real, s.silpa_berjalan, dRp, pctStr(dPct)];
    });

    if (kind === 'xlsx') {
      const wb = XLSX.utils.book_new();
      appendSheet(wb, 'Komparasi Snapshot', [head].concat(rows));
      XLSX.writeFile(wb, 'EBKAD_06_Komparasi_Periode_' + safeFileStamp(ctx) + '.xlsx');
      return;
    }

    const doc = createPdfDoc('Komparasi Antar Tahapan & Tanggal Cut-Off', ctx, 'landscape');
    doc.autoTable({
      startY: 28,
      head: [head],
      body: rows.map(function (r) {
        return [r[0], r[1], r[2], rp(r[3]), rp(r[4]), rp(r[5]), rp(r[6]), rp(r[7]), r[8]];
      }),
      theme: 'grid',
      headStyles: { fillColor: [79, 70, 229], fontSize: 7.5 },
      styles: { fontSize: 7.2 },
      columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' }, 8: { halign: 'right' } }
    });
    doc.save('EBKAD_06_Komparasi_Periode_' + safeFileStamp(ctx) + '.pdf');
  }

  function run(formatNum, kind, ctx) {
    if (!ctx.bundle || !ctx.bundle.summary) {
      throw new Error('Belum ada data snapshot aktif untuk diekspor.');
    }
    switch (formatNum) {
      case 1: return exportFormat1(ctx, kind);
      case 2: return exportFormat2(ctx, kind);
      case 3: return exportFormat3(ctx, kind);
      case 4: return exportFormat4(ctx, kind);
      case 5: return exportFormat5(ctx, kind);
      case 6: return exportFormat6(ctx, kind);
      default: throw new Error('Format laporan tidak dikenal.');
    }
  }

  return { run: run };
})();
