"use strict";
const {columnWeight,bandIndexes,compactWidth}=require("./compactReportLayout");
const ExcelJS = require("./excelJsCompat");
const PDFDocument = require("pdfkit");
const { renderBusinessChartPng } = require("./reportPresentationCharts");
const { buildManagementDocx } = require("./managementDocxWriter");
const {buildPrintReportDocx,sendDocx}=require("./printReadyReportDocx");

function clean(value) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
}
function safeCell(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const v = clean(value);
  return /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
}
function csvValue(value) {
  const val = String(safeCell(value)).replace(/"/g, '""');
  return '"' + val + '"';
}
function fmtNumber(value) {
  return typeof value === "number" ? value.toLocaleString("en-GH", {maximumFractionDigits: 2}) : clean(value);
}
function fileSlug(value) {
  return clean(value).replace(/[^a-z0-9_-]+/gi, "-").slice(0, 90);
}
function setHeaders(res, type, name) {
  res.setHeader("Content-Type", type);
  const providedName = String(name || "chalin03-report");
  const knownExt = /\.(xlsx|csv|pdf|docx|doc)$/i.exec(providedName);
  const safeName = knownExt
    ? fileSlug(providedName.slice(0, knownExt.index)) + "." + knownExt[1].toLowerCase()
    : fileSlug(providedName);
  res.setHeader("Content-Disposition", 'attachment; filename="' + safeName + '"');
  res.setHeader("Cache-Control", "private, no-store");
}
function escapeRows(rows, columns) {
  return rows.map((r) => columns.map((c) => safeCell(r[c.key])));
}
async function sendAuditExport(res, config) {
  const { format = "xlsx", title, description, period, branch, generatedBy, columns,
    rows, metrics = [], filename = "chalin03-audit", sections = [], fromDate, toDate,
    charts = [], dashboardCards = [], primarySectionName = "Transaction Lines", reportBasisNote } = config;
  const mode = String(format).toLowerCase();
  const showDateRange = fromDate !== undefined || toDate !== undefined;
  const startLabel = fromDate || "Earliest available";
  const endLabel = toDate || "Latest available";
  const data = escapeRows(rows, columns);
  const displayNumber=(value,descriptor={})=>{
    if(typeof value!=="number")return clean(value);
    const digits=descriptor.numericFormat==="money"?2:descriptor.numericFormat==="quantity"?0:undefined;
    return digits===undefined?fmtNumber(value):value.toLocaleString("en-GH",{minimumFractionDigits:digits,maximumFractionDigits:digits});
  };
  const chartColor=(tone,otherwise)=>({negative:"#AC3644",positive:"#147C55",warning:"#B4811E",neutral:"#173B68"}[tone]||otherwise);
  const date = new Date().toISOString().replace("T"," ").slice(0,19) + " UTC";
  const meta = [
    ["Report", title], ["Purpose", description || ""], ["Selected store", branch],
    ["Period", period || "Current snapshot"],
    ...(showDateRange ? [["From Date", startLabel], ["To Date", endLabel]] : []),
    ["Generated", date],
    ["Prepared by", generatedBy || "CHALIN03 authorised staff"], ["Detail records", rows.length],
    ...metrics,
  ];
  if (mode === "csv") {
    setHeaders(res, "text/csv; charset=utf-8", filename + ".csv");
    const preamble = showDateRange
      ? [["Report", title], ["From Date", startLabel], ["To Date", endLabel],
          ["Selected store", branch], ["Generated", date]]
          .map(([label, value]) => [csvValue(label), csvValue(value)].join(",")).join("\r\n") + "\r\n\r\n"
      : "";
    const csvTable = (cols, records) => [
      cols.map(col=>csvValue(col.label)).join(","),
      ...records.map(record=>cols.map(col=>csvValue(record[col.key])).join(","))
    ].join("\r\n");
    // A single CSV cannot contain multiple worksheets: clearly label each
    // independent section instead of hiding returns, refunds or exceptions.
    const extras = sections.map(section =>
      "\r\n" + csvValue("SECTION: "+section.name) + "\r\n" +
      csvTable(section.columns,section.rows)
    ).join("\r\n");
    const result = "\uFEFF" + preamble + csvTable(columns,rows) + "\r\n" + extras + "\r\n";
    return res.status(200).send(result);
  }
  if (mode === "xlsx") {
    const book = new ExcelJS.Workbook();
    book.creator = "CHALIN03 Audit Centre";
    book.lastModifiedBy = "CHALIN03 Audit Centre";
    book.subject = "Controlled Spare Parts operational and financial evidence";
    book.title = clean(title);
    book.created = new Date();

    const COLOR = {
      navy: "FF142C3E", navy2: "FF203E53", teal: "FF087F75",
      tealLight: "FFEAF6F2", blueLight: "FFF0F5FA", white: "FFFFFFFF",
      ink: "FF1A2C38", muted: "FF627687", border: "FFDCE6EA",
      gold: "FFE8BA5C", red: "FFAC3644", redLight: "FFFDEDEE",
      amber: "FFF8E7C5", stripe: "FFF6F9FC", green: "FF147C55"
    };
    const fill = color => ({ type: "pattern", pattern: "solid", fgColor: { argb: color } });
    const moneyFormat = '#,##0.00;[Red](#,##0.00);"-"';
    const countFormat = '#,##0;[Red](#,##0);"-"';
    const percentFormat = '0.0"%"';
    const transactionReport = sections.some(section => section.name === "Receipt Reconciliation");
    const metricMap = new Map(metrics.map(([name, value]) => [String(name), value]));
    const indicator = (name, label, note, isMoney, tone = COLOR.teal) => ({
      label, value: metricMap.has(name) ? metricMap.get(name) : "—", note, isMoney, tone
    });
    const cards = dashboardCards.length ? dashboardCards.map(item => ({
      ...item, tone: item.tone || COLOR.teal
    })) : transactionReport ? [
      indicator("Active completed sale receipts", "COMPLETED RECEIPTS", "Recorded active sales", false),
      indicator("Full receipt totals INCLUDING tax (GHS)", "RECEIPT VALUE • GHS", "Includes recorded tax", true),
      indicator("Total MONEY REFUNDED (GHS)", "REFUNDS OUT • GHS", "Actual recorded refunds", true, COLOR.red),
      indicator("Number of return events (returned-at date)", "RETURN EVENTS", "By return date", false),
      indicator("Reconstructed customer receipts IN minus refunds OUT (GHS)", "NET COLLECTIONS • GHS", "Reconstructed cash movement", true),
      indicator("Total currently-active operating expenses (GHS)", "OPERATING EXPENSES • GHS", "Excludes voids and reversals", true),
      indicator("Indicative margin bridge AFTER returns and expenses (GHS)", "MARGIN BRIDGE • GHS", "Indicative, not audited net profit", true, COLOR.navy2),
      indicator("Issues needing investigation", "REVIEW EXCEPTIONS", "Investigate source records", false, COLOR.red)
    ] : [
      { label: "DETAIL RECORDS", value: rows.length, note: "Source rows", isMoney: false, tone: COLOR.teal },
      { label: "ADDITIONAL SECTIONS", value: sections.length, note: "Supporting worksheets", isMoney: false, tone: COLOR.navy2 },
      { label: "FROM DATE", value: startLabel, note: "Reporting period", isMoney: false, tone: COLOR.teal },
      { label: "TO DATE", value: endLabel, note: "Reporting period", isMoney: false, tone: COLOR.navy2 }
    ];

    const cover = book.addWorksheet("Executive Summary", {
      properties: { tabColor: { argb: COLOR.gold }, defaultRowHeight: 15 },
      views: [{ state: "frozen", ySplit: 4 }],
      pageSetup: {
        paperSize: 9, orientation: "landscape", fitToPage: true,
        fitToWidth: 1, fitToHeight: 0,
        margins: { left: 0.35, right: 0.35, top: 0.55, bottom: 0.55, header: 0.2, footer: 0.2 }
      }
    });
    cover.columns = Array.from({ length: 8 }, (_, i) => ({
      key: "dashboard_" + (i + 1), width: 16
    }));
    cover.headerFooter.oddFooter = "&LCHALIN03 • Controlled report&CInternal business evidence&RPage &P of &N";
    function band(row, message, background = COLOR.navy, foreground = COLOR.white) {
      cover.mergeCells(row, 1, row, 8);
      const cell = cover.getCell(row, 1);
      cell.value = safeCell(message);
      cell.fill = fill(background);
      cell.font = { name: "Aptos", size: 11, bold: true, color: { argb: foreground } };
      cell.alignment = { vertical: "middle", indent: 1 };
      cover.getRow(row).height = 19;
    }
    band(1, "CHALIN03  /  SPARE PARTS  /  EXECUTIVE REPORT");
    cover.mergeCells("A2:H2");
    cover.getCell("A2").value = safeCell(title);
    cover.getCell("A2").font = { name: "Aptos Display", size: 17, bold: true, color: { argb: COLOR.navy } };
    cover.getCell("A2").alignment = { vertical: "middle", indent: 1, wrapText: true };
    cover.getRow(2).height = 26;
    cover.mergeCells("A3:H3");
    cover.getCell("A3").value = "STORE: " + clean(branch) + "   |   PERIOD: " + clean(period || "Current snapshot") + "   |   CURRENCY: GHS";
    cover.getCell("A3").font = { size: 10, color: { argb: COLOR.muted } };
    cover.getCell("A3").alignment = { vertical: "middle", indent: 1, wrapText: true };
    cover.getRow(3).height = 18;
    cover.getRow(4).height = 5;
    band(5, "01  /  PERFORMANCE AT A GLANCE", COLOR.navy2);

    cards.forEach((card, index) => {
      const column = (index % 4) * 2 + 1;
      const topRow = 6 + Math.floor(index / 4) * 4;
      for (const row of [topRow, topRow + 1, topRow + 2]) {
        cover.mergeCells(row, column, row, column + 1);
      }
      const head = cover.getCell(topRow, column);
      const value = cover.getCell(topRow + 1, column);
      const foot = cover.getCell(topRow + 2, column);
      head.value = safeCell(card.label);
      head.fill = fill(COLOR.blueLight);
      head.font = { name: "Aptos", bold: true, size: 9, color: { argb: COLOR.navy2 } };
      head.alignment = { indent: 1, vertical: "middle", wrapText: true };
      value.value = safeCell(card.value);
      value.fill = fill(COLOR.blueLight);
      value.font = { name: "Aptos Display", bold: true, size: 15, color: { argb: card.tone } };
      value.alignment = { indent: 1, vertical: "middle", shrinkToFit: true };
      if (typeof card.value === "number") value.numFmt = card.isMoney ? moneyFormat : countFormat;
      foot.value = safeCell(card.note);
      foot.fill = fill(COLOR.blueLight);
      foot.font = { name: "Aptos", italic: true, size: 9, color: { argb: COLOR.muted } };
      foot.alignment = { indent: 1, vertical: "middle", shrinkToFit: true };
      cover.getRow(topRow).height = 18;
      cover.getRow(topRow + 1).height = 24;
      cover.getRow(topRow + 2).height = 15;
      cover.getRow(topRow+3).height=4;
    });
    const detailsBandRow = 6+Math.ceil(cards.length/4)*4;
    band(detailsBandRow, "02  /  REPORT INFORMATION", COLOR.navy2);
    let cursor = detailsBandRow + 1;
    const metadataLabels = new Set(["Purpose", "From Date", "To Date", "Generated", "Prepared by", "Detail records"]);
    for (const [key, value] of meta.filter(([label]) => metadataLabels.has(label))) {
      cover.mergeCells(cursor, 1, cursor, 2);
      cover.mergeCells(cursor, 3, cursor, 8);
      const left = cover.getCell(cursor, 1);
      const right = cover.getCell(cursor, 3);
      left.value = safeCell(key);
      right.value = safeCell(value);
      left.font = { name: "Aptos", bold: true, size: 10, color: { argb: COLOR.navy } };
      right.font = { name: "Aptos", size: 10, color: { argb: COLOR.ink } };
      left.fill = fill(cursor % 2 ? COLOR.white : COLOR.stripe);
      right.fill = fill(cursor % 2 ? COLOR.white : COLOR.stripe);
      left.alignment = { indent: 1, vertical: "middle" };
      right.alignment = { indent: 1, vertical: "middle", wrapText: true };
      cover.getRow(cursor).height = key === "Purpose" ? 29 : 16;
      cursor += 1;
    }
    const existingMetrics=sections.find(section=>section.name==="Financial and count totals");
    const separateMetrics=metrics.length>10&&!existingMetrics;
    const indicatorName=existingMetrics?.name||"Financial and control metrics";
    if(metrics.length){
      band(cursor++, "03  /  FINANCIAL AND CONTROL INDICATORS", COLOR.navy2);
      if(existingMetrics||separateMetrics){
        cover.mergeCells(cursor,1,cursor,8);
        const link=cover.getCell(cursor++,1);
        link.value={text:"All "+metrics.length+" recorded indicators — "+indicatorName,hyperlink:"#'"+indicatorName+"'!A1"};
        link.font={name:"Aptos",size:10,color:{argb:COLOR.teal},underline:true};
      }else{
        for(let i=0;i<metrics.length;i+=2){
          for(let j=0;j<2;j++){
            const pair=metrics[i+j];if(!pair)continue;
            const col=1+j*4;
            cover.mergeCells(cursor,col,cursor,col+2);
            const a=cover.getCell(cursor,col),b=cover.getCell(cursor,col+3);
            a.value=safeCell(pair[0]);b.value=safeCell(pair[1]);
            a.font={size:9,color:{argb:COLOR.ink}};b.font={size:10,bold:true,color:{argb:COLOR.navy}};
            a.alignment={wrapText:true,vertical:"middle"};b.alignment={shrinkToFit:true,vertical:"middle",horizontal:"right"};
            a.fill=b.fill=fill(cursor%2?COLOR.white:COLOR.stripe);
            if(typeof pair[1]==="number")b.numFmt=/GHS/.test(pair[0])?moneyFormat:countFormat;
          }
          cover.getRow(cursor++).height=23;
        }
      }
    }
    cursor += 1;
    band(cursor++, "04  /  WORKSHEET DIRECTORY", COLOR.navy2);
    const worksheetDirectory = [
      ...(charts.length ? [{ name: "Presentation Charts", count: charts.length }] : []),
      ...(separateMetrics ? [{name:indicatorName,count:metrics.length}] : []),
      { name: primarySectionName, count: rows.length },
      ...sections.map(s => ({ name: s.name, count: s.rows.length }))
    ];
    for(let i=0;i<worksheetDirectory.length;i+=2){
      for(let j=0;j<2;j++){
        const entry=worksheetDirectory[i+j];if(!entry)continue;
        const col=1+j*4;
        cover.mergeCells(cursor,col,cursor,col+2);
        const a=cover.getCell(cursor,col),b=cover.getCell(cursor,col+3),target=entry.name.slice(0,31).replace(/'/g,"''");
        a.value={text:entry.name,hyperlink:"#'"+target+"'!A1"};b.value=entry.count;
        a.font={name:"Aptos",color:{argb:COLOR.teal},underline:true,size:9};b.font={size:9,bold:true,color:{argb:COLOR.ink}};
        a.alignment={wrapText:true,vertical:"middle"};b.alignment={horizontal:"right",vertical:"middle"};
        a.fill=b.fill=fill(cursor%2?COLOR.white:COLOR.stripe);
      }
      cover.getRow(cursor++).height=18;
    }
    cursor += 1;
    cover.mergeCells(cursor, 1, cursor, 8);
    const caution = cover.getCell(cursor, 1);
    caution.value = reportBasisNote || "CONTROL NOTE: Source evidence and period cut-offs must be reconciled. An indicative margin bridge is not a final audited profit figure; stock-only returns do not represent cash paid out.";
    caution.fill = fill(COLOR.amber);
    caution.font = { name: "Aptos", color: { argb: COLOR.navy }, size: 9, italic: true };
    caution.alignment = { indent: 1, vertical: "middle", wrapText: true };
    cover.getRow(cursor).height = reportBasisNote ? 38 : 28;
    cover.pageSetup.printArea = "A1:H" + cursor;

    const amountKey = key =>
      /^(unit_price|gross|discount|net|tax|receipt_amount|unit_cost|cost|profit|subtotal|line_subtotal|subtotal_difference|pretax_sales|total|allocated_total|total_difference|paid_lifetime|debt_payments_lifetime|initial_paid_reconstructed|balance_lifetime|refund_amount|cash_refund|momo_refund|bank_refund|other_refund|original_item_gross_estimate|estimated_net_refundable|refund_vs_estimated_value|historical_unit_cost_estimate|recovered_stock_cost_estimate|amount|effective_amount|historical_sale_cost|cash_out|momo_out|bank_out|other_out|sales_total)$/.test(key);
    function columnWidth(column) {
      if(column.width)return column.width;
      if(column.label)return compactWidth(column.label);
      const key = String(column.key);
      if (/reason|description|issue|review_status|reference/.test(key)) return 43;
      if (/item|customer|product_name/.test(key)) return 32;
      if (/receipt|measure|staff|returned_by|approved_by|collected_by|recorded_by/.test(key)) return 26;
      if (/date|returned_at|paid_at/.test(key)) return 19;
      if (amountKey(key)) return 23;
      return Math.max(16, Math.min(29, column.label.length + 5));
    }
    function addTable(name, cols, records) {
      // Reuse styles across thousands of transaction cells to keep exports efficient.
      const whiteFill = fill(COLOR.white);
      const stripedFill = fill(COLOR.stripe);
      const amberFill = fill(COLOR.amber);
      const redFill = fill(COLOR.redLight);
      const defaultFont = { name: "Aptos", size: 10, color: { argb: COLOR.ink } };
      const warningFont = { name: "Aptos", size: 10, bold: true, color: { argb: COLOR.navy } };
      const redFont = { name: "Aptos", size: 10, bold: true, color: { argb: COLOR.red } };
      const lineBorder = { bottom: { style: "hair", color: { argb: COLOR.border } } };
      const sheet = book.addWorksheet(name.slice(0, 31), {
        properties: { tabColor: { argb: /Exception|Audit/.test(name) ? COLOR.red :
          /Return|Refund/.test(name) ? COLOR.gold : /Summary/.test(name) ? COLOR.teal : COLOR.navy2 } }
      });
      sheet.columns = cols.map(col => ({ key: col.key, width: columnWidth(col) }));
      const headerRow = showDateRange ? 5 : 1;
      sheet.pageSetup = {
        paperSize: 8, orientation: "landscape", fitToPage: true,
        fitToWidth: cols.length > 18 ? 3 : cols.length > 9 ? 2 : 1, fitToHeight: 0,
        margins: { left: 0.3, right: 0.3, top: 0.55, bottom: 0.55, header: 0.2, footer: 0.2 }
      };
      sheet.headerFooter.oddFooter = "&LCHALIN03 • " + clean(name).slice(0, 35) + "&C" + clean(branch).slice(0, 35) + "&RPage &P of &N";
      sheet.pageSetup.printTitlesRow = headerRow + ":" + headerRow;
      if (showDateRange) {
        sheet.addRow([safeCell(title)]);
        sheet.mergeCells(1, 1, 1, Math.max(4, cols.length));
        const titleCell = sheet.getCell(1, 1);
        titleCell.fill = fill(COLOR.navy);
        titleCell.font = { name: "Aptos Display", bold: true, size: 15, color: { argb: COLOR.white } };
        titleCell.alignment = { indent: 1, vertical: "middle", shrinkToFit: true };
        sheet.getRow(1).height = 37;
        sheet.addRow(["From Date", startLabel, "To Date", endLabel]);
        sheet.addRow(["Selected store", safeCell(branch), "Generated", date]);
        sheet.addRow([]);
        for (const rowNum of [2, 3]) {
          for (let index = 1; index <= Math.max(4, cols.length); index++) {
            const cell = sheet.getCell(rowNum, index);
            cell.fill = fill(rowNum === 2 ? COLOR.tealLight : COLOR.blueLight);
            cell.font = {
              name: "Aptos", size: 9, color: { argb: COLOR.ink },
              bold: index === 1 || index === 3
            };
            cell.alignment = { vertical: "middle", shrinkToFit: true };
          }
          sheet.getRow(rowNum).height = 25;
        }
        sheet.getRow(4).height = 10;
      }
      sheet.addRow(cols.map(col => safeCell(col.label)));
      const header = sheet.getRow(headerRow);
      header.height = 39;
      for (let column = 1; column <= cols.length; column++) {
        const cell = header.getCell(column);
        cell.fill = fill(COLOR.navy2);
        cell.font = { name: "Aptos", bold: true, color: { argb: COLOR.white }, size: 10 };
        cell.alignment = { vertical: "middle", wrapText: true, indent: 1 };
        cell.border = { bottom: { style: "medium", color: { argb: COLOR.gold } } };
      }
      records.forEach((record, index) => {
        const values = {};
        cols.forEach(col => { values[col.key] = safeCell(record[col.key]); });
        const row = sheet.addRow(values);
        row.height = /Notes|Exception/.test(name) ? 34 : 25;
        if(reportBasisNote&&/Count confirmation|Business impact/.test(name)) {
          const widest=Math.max(0,...cols.map(col=>String(record[col.key]??"").length/(columnWidth(col)||20)));
          row.height=Math.min(144,Math.max(28,Math.ceil(widest)*14+10));
        }
        for (let column = 1; column <= cols.length; column++) {
          const descriptor = cols[column - 1];
          const cell = row.getCell(column);
          const key = String(descriptor.key);
          const numeric = typeof cell.value === "number";
          cell.fill = index % 2 ? stripedFill : whiteFill;
          cell.font = defaultFont;
          cell.alignment = {
            vertical: "middle", horizontal: numeric ? "right" : "left",
            wrapText: /item|reason|description|issue|review_status|measure|value|name|explanation|action|topic|risk|notes/.test(key)
          };
          cell.border = lineBorder;
          if (numeric) {
            cell.numFmt = descriptor.numericFormat==="money" ? '#,##0.00;[Red](#,##0.00);0.00' :
              descriptor.numericFormat==="quantity" ? '#,##0;[Red](#,##0);0' :
              descriptor.numericFormat==="percent" || (key==="value"&&/%/.test(String(record.measure||""))) ? '0.0"%"' :
              /margin|percentage/.test(key) ? percentFormat :
              amountKey(key) || (key === "value" && /\(GHS\)|amount|refund|expense|profit|total|money|collected/i.test(String(record.measure || "")))
                ? moneyFormat : countFormat;
          }
          if(reportBasisNote&&numeric&&/^(variance|net_variance_cost|net_variance_retail|variance_at_submit|variance_cost_at_submit)$/.test(key)&&cell.value!==0){
            cell.font={...defaultFont,bold:true,color:{argb:cell.value<0?COLOR.red:COLOR.green}};
            if(cell.value<0)cell.fill=redFill;
          }
          if (/review_status/.test(key) && cell.value &&
              !/^reconciled$/i.test(String(cell.value))) {
            cell.fill = amberFill;
            cell.font = warningFont;
          }
          if (/^status$/.test(key) && /void|reversal|cancel/i.test(String(cell.value || ""))) {
            cell.fill = redFill;
            cell.font = redFont;
          }
          if (/^issue$/.test(key) && cell.value) {
            cell.fill = redFill;
            cell.font = redFont;
          }
        }
      });
      sheet.views = [{ state: "frozen", ySplit: headerRow, xSplit: cols.length > 8 ? 2 : 0 }];
      sheet.autoFilter = {
        from: { row: headerRow, column: 1 },
        to: { row: headerRow + records.length, column: cols.length }
      };
      sheet.pageSetup.printArea = "A1:" + sheet.getColumn(cols.length).letter +
        Math.max(headerRow, headerRow + records.length);
      return sheet;
    }
    function addVisualAnalysis() {
      const chartSheet = book.addWorksheet("Visual Analysis", {
        state:"hidden",
        properties: { tabColor: { argb: COLOR.gold } },
        views: [{ state: "frozen", ySplit: 3 }]
      });
      chartSheet.columns = Array.from({length:12},(_,i)=>({
        key:"visual_col_"+i,width:i<4?15:i===4?20:12
      }));
      chartSheet.mergeCells("A1:L1");
      chartSheet.getCell("A1").value="CHALIN03  /  SPARE PARTS  /  DATA VISUALISATION";
      chartSheet.getCell("A1").fill=fill(COLOR.navy);
      chartSheet.getCell("A1").font={bold:true,color:{argb:COLOR.white},size:14};
      chartSheet.getRow(1).height=36;
      chartSheet.mergeCells("A2:L2");
      chartSheet.getCell("A2").value="Comparative chart bars use the same source numbers as the supporting worksheets. All money is GHS.";
      chartSheet.getCell("A2").font={size:10,color:{argb:COLOR.muted},italic:true};
      chartSheet.getRow(2).height=29;
      let row=4;
      for(const chart of charts.slice(0,8)) {
        chartSheet.mergeCells(row,1,row,12);
        chartSheet.getCell(row,1).value=safeCell(chart.title);
        chartSheet.getCell(row,1).fill=fill(COLOR.navy2);
        chartSheet.getCell(row,1).font={bold:true,color:{argb:COLOR.white},size:12};
        chartSheet.getRow(row).height=31;
        row++;
        chartSheet.mergeCells(row,1,row,12);
        chartSheet.getCell(row,1).value=safeCell(chart.note||chart.unit||"");
        chartSheet.getCell(row,1).font={size:9,italic:true,color:{argb:COLOR.muted}};
        chartSheet.getRow(row).height=27;
        row++;
        const points=Array.isArray(chart.points)?chart.points.slice(0,31):[];
        const maxValue=Math.max(0,...points.map(p=>Number(p.value)||0));
        if(!points.length){
          chartSheet.mergeCells(row,1,row,12);
          chartSheet.getCell(row,1).value="No matching source records for this chart.";
          row+=2; continue;
        }
        points.forEach((point,i)=>{
          chartSheet.mergeCells(row,1,row,4);
          chartSheet.getCell(row,1).value=safeCell(String(point.label).slice(0,150));
          chartSheet.getCell(row,1).font={name:"Aptos",size:9,color:{argb:COLOR.ink}};
          chartSheet.getCell(row,1).alignment={vertical:"middle",indent:1,shrinkToFit:true};
          const value=Number(point.value)||0;
          const valueCell=chartSheet.getCell(row,5);
          valueCell.value=value;
          valueCell.numFmt=chart.unit==="Items"||chart.unit==="Units"?countFormat:moneyFormat;
          valueCell.font={bold:true,size:10,color:{argb:COLOR.navy}};
          valueCell.alignment={horizontal:"right",vertical:"middle"};
          const filled=maxValue>0?Math.round(Math.max(0,value)/maxValue*7):0;
          for(let n=0;n<7;n++){
            const cell=chartSheet.getCell(row,6+n);
            cell.value=" ";
            cell.fill=fill(n<filled?("FF"+chartColor(point.tone,i%2?"#087F75":"#203E53").slice(1)):COLOR.blueLight);
          }
          chartSheet.getRow(row).height=23;
          row++;
        });
        row+=2;
      }
      chartSheet.pageSetup={
        paperSize:9,orientation:"landscape",fitToPage:true,fitToWidth:1,fitToHeight:0,
      };
      chartSheet.headerFooter.oddFooter="&LCHALIN03 business visuals&C"+clean(branch).slice(0,34)+"&RPage &P of &N";
      chartSheet.pageSetup.printArea="A1:L"+Math.max(4,row);
    }


    async function addPresentationCharts() {
      const sheet = book.addWorksheet("Presentation Charts", {
        properties: { tabColor: { argb: COLOR.teal }, defaultRowHeight: 15 },
        views: [{state:"frozen",ySplit:3}],
      });
      sheet.columns = Array.from({length:12},()=>({width:15}));
      sheet.mergeCells("A1:L2");
      const masthead=sheet.getCell("A1");
      masthead.value="CHALIN03  /  EXECUTIVE VISUAL BRIEFING";
      masthead.font={name:"Aptos Display",size:18,bold:true,color:{argb:COLOR.white}};
      masthead.fill=fill(COLOR.navy);
      masthead.alignment={vertical:"middle",indent:1};
      sheet.getRow(1).height=24;sheet.getRow(2).height=30;
      sheet.mergeCells("A3:L3");
      sheet.getCell("A3").value=clean(branch)+"   •   "+clean(period||"Current reporting period")+"   •   Figures from original recorded evidence";
      sheet.getCell("A3").font={size:10,color:{argb:COLOR.muted},italic:true};
      sheet.getRow(3).height=28;
      for(let index=0;index<Math.min(charts.length,8);index++){
        const base=5+index*20;
        const chart=charts[index];
        const buffer=await renderBusinessChartPng(chart);
        const imageId=book.addImage({buffer,extension:"png"});
        sheet.addImage(imageId,{tl:{col:1.25,row:base},ext:{width:900,height:378}});
        sheet.getRow(base+19).height=15;
      }
      sheet.headerFooter.oddFooter="&LCHALIN03 • Source-backed management charts&RPage &P of &N";
      sheet.pageSetup={paperSize:9,orientation:"landscape",fitToPage:true,
        fitToWidth:1,fitToHeight:1};
      // Each pair has its own print area, so the printer cannot slice a
      // rendered chart between sheets. Excel fits each area independently.
      sheet.pageSetup.printArea=Array.from({length:Math.ceil(Math.min(charts.length,8)/2)},(_,i)=>
        "A"+(i===0?1:6+i*40)+":L"+(5+Math.min((i+1)*2,Math.min(charts.length,8))*20)).join("&&");
    }

    if (charts.length) await addPresentationCharts();
    if (charts.length) addVisualAnalysis();
    if(separateMetrics)addTable(indicatorName,[{key:"measure",label:"Indicator",width:50},{key:"value",label:"Recorded value",width:29}],metrics.map(([measure,value])=>({measure,value})));
    addTable(primarySectionName, columns, rows);
    sections.forEach(section => addTable(section.name, section.columns, section.rows));
    const buffer = await book.xlsx.writeBuffer();
    setHeaders(res, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", filename + ".xlsx");
    return res.status(200).send(Buffer.from(buffer));
  }
  if(["word","docx","doc"].includes(mode) && (charts.length||dashboardCards.length)){
    // New intelligence series uses native OOXML, not an HTML .doc alias.
    const result=await buildManagementDocx({
      title,description,period,branch,generated:date,generatedBy,
      columns,rows,charts,dashboardCards,sections,primarySectionName,reportBasisNote,metrics,
      metadata:showDateRange?[["From Date",startLabel],["To Date",endLabel]]:[]
    });
    setHeaders(res,"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      filename+".docx");
    return res.status(200).send(Buffer.from(result));
  }
  if (["doc","word","docx"].includes(mode)) {
    const result=buildPrintReportDocx({title,description,branch,period,generated:date,generatedBy,
      metadata:showDateRange?[["From Date",startLabel],["To Date",endLabel],["Detail records",rows.length]]:[["Detail records",rows.length]],
      metrics,sections:[{name:primarySectionName,columns,rows},...sections],
      note:"CHALIN03 controlled audit evidence. Review figures against source records before external submission."});
    return sendDocx(res,fileSlug(filename)+".docx",result);
  }
  if (mode === "pdf") {
    const recordCount = rows.length + sections.reduce((n,s)=>n+s.rows.length,0);
    // Guard the user against giant incomplete/slow browser PDF streams.
    // The workbook and CSV remain available for large date ranges.
    if(recordCount>9000)return res.status(422).json({status:"error",
      message:"PDF contains too many audit rows. Choose a shorter date range, or use the complete Excel/CSV download."});
    setHeaders(res,"application/pdf",filename+".pdf");
    const doc=new PDFDocument({size:"A4",layout:"landscape",margin:36,bufferPages:true});
    doc.pipe(res);
    const {drawPrintTable}=require("./printReadyPdfTable");
    doc.fillColor("#173B68").font("Helvetica-Bold").fontSize(10).text("CHALIN03  |  SPARE PARTS");
    doc.fontSize(18).text(clean(title));
    doc.font("Helvetica").fontSize(9).fillColor("#526779").text(clean(branch)+"  |  "+clean(period||"Current snapshot"));
    if(showDateRange)doc.text("From Date: "+startLabel+"  |  To Date: "+endLabel);
    doc.text(clean(description||""));
    doc.fontSize(8).text("Prepared by "+clean(generatedBy||"CHALIN03 authorised staff")+" | "+date);
    doc.moveDown(.3);
    const summary=dashboardCards.length?dashboardCards.map(card=>[card.label,fmtNumber(card.value),card.note||""]):metrics.map(([label,value])=>[label,fmtNumber(value),""]);
    if(summary.length)drawPrintTable(doc,{headers:["Management indicator","Recorded value","Context"],records:summary,weights:[2,1,2.8],fontSize:8.5});
    doc.moveDown(.4);
    if(reportBasisNote){doc.font("Helvetica").fontSize(8).fillColor("#526779").text(reportBasisNote);doc.moveDown(.35);}
    const usable=doc.page.width-72;
    async function drawPdfCharts(){
      if(!charts.length)return;
      const imageWidth=usable*.72,imageHeight=imageWidth*405/960;
      for(const chart of charts.slice(0,8)){
        if(doc.y+imageHeight+25>doc.page.height-doc.page.margins.bottom-8)doc.addPage();
        const y=doc.y+3;
        const png=await renderBusinessChartPng(chart);
        doc.image(png,36+(usable-imageWidth)/2,y,{width:imageWidth});
        doc.y=y+imageHeight+9;doc.x=36;
      }
    }
    await drawPdfCharts();
    if(dashboardCards.length&&metrics.length&&!sections.some(s=>s.name==="Financial and count totals")){
      if(doc.y>doc.page.height-85)doc.addPage();
      doc.font("Helvetica-Bold").fontSize(11).fillColor("#173B68").text("Recorded financial and control indicators");
      const pairs=[];for(let i=0;i<metrics.length;i+=2){const a=metrics[i],b=metrics[i+1]||["",""];pairs.push([a[0],fmtNumber(a[1]),b[0],fmtNumber(b[1])]);}
      drawPrintTable(doc,{headers:["Indicator","Value","Indicator","Value"],records:pairs,weights:[2,1,2,1],aligns:["left","right","left","right"],fontSize:8.5});
    }
    function renderSection(name,cols,recs) {
      // Narrow, evidence-heavy sections are split into readable groups of
      // columns. Each group repeats the first source identifier so every page
      // can still be traced to its original transaction or return.
      const groups=bandIndexes(cols.map(col=>col.label),12).map(band=>band.map(i=>cols[i]));
      for(let g=0;g<groups.length;g++) {
        const subset=groups[g];
        if(doc.y>doc.page.height-96)doc.addPage();
        doc.moveDown(.4);
        doc.font("Helvetica-Bold").fontSize(11).fillColor("#153B37")
          .text(name+" ("+recs.length+" records)"+
            (groups.length>1?" — columns "+(g+1)+"/"+groups.length:""));
        doc.moveDown(.2);
        const {drawPrintTable}=require("./printReadyPdfTable");
        drawPrintTable(doc,{headers:subset.map(col=>col.label),records:recs.map(record=>subset.map(col=>displayNumber(record[col.key],col))),
          weights:subset.map(col=>col.weight||columnWeight(col.label)),left:36,width:usable,fontSize:8.5,
          sectionLabel:name+(groups.length>1?" — columns "+(g+1)+"/"+groups.length:"")});

      }
    }
    renderSection(primarySectionName,columns,rows);
    for(const section of sections)renderSection(section.name,section.columns,section.rows);
    const pages=doc.bufferedPageRange();
    for(let k=pages.start;k<pages.start+pages.count;k++){
      doc.switchToPage(k);
      // Footer is outside the content margin; temporarily disable the bottom
      // margin to prevent PDFKit from adding an otherwise empty page.
      const bottomMargin=doc.page.margins.bottom;
      doc.page.margins.bottom=0;
      doc.font("Helvetica").fontSize(7).fillColor("#6B7975").text(
        "CHALIN03 • "+clean(branch)+" • Page "+(k+1)+" of "+pages.count,
        36,doc.page.height-23,{width:usable,align:"right",lineBreak:false}
      );
      doc.page.margins.bottom=bottomMargin;
    }
    doc.end();
    return;
  }
  return res.status(400).json({status:"error",message:"Choose Excel, PDF, Word or CSV."});
}
module.exports={sendAuditExport,safeCell,fileSlug};
