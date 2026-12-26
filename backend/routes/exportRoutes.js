const { canViewProductCost } = require("../security/productCostPrivacy");
const {columnWeight,compactWidth,bandIndexes,inventoryMetrics}=require("../services/compactReportLayout");
const express = require("express");
const ExcelJS = require("../services/excelJsCompat");
const PDFDocument = require("pdfkit");

const { pool } = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const { requireRole } = require("../middleware/roleMiddleware");

const { isAdminAuthorized, isValidDateRange, escapeExcelText, discountPercent, describeSaleItems, isExplicitQuantityHeader } =
  require("../services/discountAuditHelpers");

const router = express.Router();

function getBranchId(req) {
  const branchId = Number(req.user?.branch_id || req.user?.default_branch_id || 1);

  if (!Number.isInteger(branchId) || branchId <= 0) {
    return 1;
  }

  return branchId;
}

function cleanText(value) {
  if (value === undefined || value === null) {
    return "";
  }

  return String(value).trim();
}

function formatDateTime(value) {
  if (!value) return "";

  return new Date(value).toLocaleString();
}

function formatDate(value) {
  if (!value) return "";

  return new Date(value).toLocaleDateString();
}

function buildDateFilter(alias, dateColumn, from, to, params) {
  let filter = "";

  if (from) {
    filter += ` AND DATE(${alias}.${dateColumn}) >= ?`;
    params.push(from);
  }

  if (to) {
    filter += ` AND DATE(${alias}.${dateColumn}) <= ?`;
    params.push(to);
  }

  return filter;
}


function toLedgerNumber(value) {
  const number = Number(value || 0);

  if (Number.isNaN(number)) {
    return 0;
  }

  return number;
}

function normaliseLedgerDate(value) {
  if (!value) {
    return null;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return date;
}

function isLedgerDateInRange(value, from, to) {
  const date = normaliseLedgerDate(value);

  if (!date) {
    return false;
  }

  if (from) {
    const fromDate = new Date(`${from}T00:00:00`);

    if (!Number.isNaN(fromDate.getTime()) && date < fromDate) {
      return false;
    }
  }

  if (to) {
    const toDate = new Date(`${to}T23:59:59.999`);

    if (!Number.isNaN(toDate.getTime()) && date > toDate) {
      return false;
    }
  }

  return true;
}

async function safeExportQuery(label, sql, params, warnings) {
  try {
    const [rows] = await pool.query(sql, params);

    return rows;
  } catch (error) {
    const message = `${label} skipped: ${error.message}`;
    console.warn(message);
    warnings.push(message);

    return [];
  }
}

function getProductNameKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function createLedgerEntry(entry) {
  return {
    product_id: entry.product_id,
    product_name: entry.product_name || "",
    product_size: entry.product_size || "",
    product_category: entry.product_category || "",
    product_barcode: entry.product_barcode || "",
    date: entry.date || null,
    movement_type: entry.movement_type || "Movement",
    reference: entry.reference || "",
    details: entry.details || "",
    change_quantity: toLedgerNumber(entry.change_quantity),
    quantity_before:
      entry.quantity_before === undefined ? null : entry.quantity_before,
    quantity_after: entry.quantity_after === undefined ? null : entry.quantity_after,
    recorded_by: entry.recorded_by || "",
    source: entry.source || "",
    sort_id: Number(entry.sort_id || 0),
  };
}

function isVoidedSale(sale) {
  return (
    Number(sale.is_voided || 0) === 1 ||
    sale.sale_status === "cancelled" ||
    sale.sale_status === "voided"
  );
}

function safeFilenamePart(value) {
  return String(value || "store")
    .replace(/[^a-z0-9]/gi, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
}

function styleWorksheet(worksheet) {
  worksheet.views = [{ state: "frozen", ySplit: 1 }];

  worksheet.getRow(1).font = {
    bold: true,
    color: { argb: "FFFFFFFF" },
  };

  worksheet.getRow(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF071529" },
  };

  worksheet.getRow(1).alignment = {
    vertical: "middle",
    horizontal: "center",
  };

  worksheet.columns.forEach((column) => {
    let maxLength = 12;

    column.eachCell({ includeEmpty: true }, (cell) => {
      const value = cell.value ? String(cell.value) : "";
      maxLength = Math.max(maxLength, value.length + 2);
    });

    column.width = Math.min(maxLength, 45);
  });
}

function getExportFormat(value) {
  const format = String(value || "xlsx").trim().toLowerCase();

  if (["pdf"].includes(format)) return "pdf";
  if (["doc", "word", "msword"].includes(format)) return "doc";

  return "xlsx";
}

function getReportTitle(baseName) {
  const titles = {
    products: "Products and Inventory Register",
    "low-stock-restock": "Low Stock and Restock Plan",
    "stock-adjustments": "Stock Adjustments Report",
    "stock-transfers": "Stock Transfers Report",
    "stock-movement-ledger": "Stock Movement Ledger",
    "daily-closings": "Daily Closings Report",
    sales: "Sales Transactions Report",
    debts: "Customer Debts Report",
    "debt-payments": "Debt Payments Report",
    expenses: "Business Expenses Report",
    purchases: "Purchases and Supplier Accounts Report",
    returns: "Customer Returns Report",
  };

  if (titles[baseName]) return titles[baseName];

  return String(baseName || "Business Report")
    .split("-")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function parseReportDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  const text = cleanText(value);
  if (!text) return null;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (isoMatch) {
    const date = new Date(
      Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]), 12)
    );
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatReportDate(value) {
  const date = parseReportDate(value);
  if (!date) return "";

  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "Africa/Accra",
  })
    .format(date)
    .toUpperCase();
}

function formatReportDateKey(value) {
  const date = parseReportDate(value);
  if (!date) return "";

  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Africa/Accra",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function isLikelyReportDateHeader(value) {
  return /(^|[\s_-])(date|created|updated|sale|sold|paid|payment|purchase|return|closing|adjustment|transfer|issued|received|recorded)([\s_-]|$)/i.test(
    String(value || "")
  );
}

function deriveWorkbookDateBounds(analysis) {
  let earliest = null;
  let latest = null;

  analysis.forEach((sheet) => {
    const dateIndexes = sheet.headers
      .map((header, index) => (isLikelyReportDateHeader(header) ? index : -1))
      .filter((index) => index >= 0);

    sheet.rows.forEach((row) => {
      dateIndexes.forEach((index) => {
        const date = parseReportDate(row[index]);
        if (!date) return;
        if (!earliest || date < earliest) earliest = date;
        if (!latest || date > latest) latest = date;
      });
    });
  });

  return { earliest, latest };
}

function getDateRangeMeta(from, to, analysis) {
  const bounds = deriveWorkbookDateBounds(analysis);
  const fromDate = parseReportDate(from) || bounds.earliest;
  const toDate = parseReportDate(to) || bounds.latest;
  const fromLabel = formatReportDate(fromDate);
  const toLabel = formatReportDate(toDate);
  const fromKey = formatReportDateKey(fromDate);
  const toKey = formatReportDateKey(toDate);

  if (fromLabel && toLabel) {
    return {
      fromLabel,
      toLabel,
      periodLabel: `${fromLabel} TO ${toLabel}`,
      periodBanner: `REPORTING PERIOD: FROM ${fromLabel} TO ${toLabel}`,
      filenamePart: `${fromKey}-to-${toKey}`,
    };
  }

  if (fromLabel) {
    return {
      fromLabel,
      toLabel: "LATEST AVAILABLE RECORD",
      periodLabel: `FROM ${fromLabel} TO LATEST AVAILABLE RECORD`,
      periodBanner: `REPORTING PERIOD: FROM ${fromLabel} TO LATEST AVAILABLE RECORD`,
      filenamePart: `from-${fromKey}`,
    };
  }

  if (toLabel) {
    return {
      fromLabel: "EARLIEST AVAILABLE RECORD",
      toLabel,
      periodLabel: `FROM EARLIEST AVAILABLE RECORD TO ${toLabel}`,
      periodBanner: `REPORTING PERIOD: FROM EARLIEST AVAILABLE RECORD TO ${toLabel}`,
      filenamePart: `to-${toKey}`,
    };
  }

  return {
    fromLabel: "NOT AVAILABLE",
    toLabel: "NOT AVAILABLE",
    periodLabel: "NO DATED RECORDS AVAILABLE",
    periodBanner: "REPORTING PERIOD: NO DATED RECORDS AVAILABLE",
    filenamePart: "no-dated-records",
  };
}

async function getBranchDetails(branchId) {
  const [branches] = await pool.query(
    `SELECT code, name, location
     FROM branches
     WHERE id = ?
     LIMIT 1`,
    [branchId]
  );

  if (branches.length === 0) {
    return {
      code: `BRANCH-${branchId}`,
      name: `Branch ${branchId}`,
      location: "",
    };
  }

  return {
    code: branches[0].code || `BRANCH-${branchId}`,
    name: branches[0].name || `Branch ${branchId}`,
    location: branches[0].location || "",
  };
}

function removeBlankStringCells(workbook) {
  workbook.eachSheet((worksheet) => {
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        if (cell.value === "") {
          cell.value = null;
        }
      });
    });
  });
}

function getCellRawValue(cell) {
  const value = cell?.value;

  if (value === undefined || value === null) return "";
  if (value instanceof Date) return value;

  if (typeof value === "object") {
    if (Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text || "").join("");
    }

    if (value.result !== undefined && value.result !== null) {
      return value.result;
    }

    if (value.text !== undefined && value.text !== null) {
      return value.text;
    }

    if (value.hyperlink && value.text) {
      return value.text;
    }

    return cleanText(value);
  }

  return value;
}

function formatExportValue(value) {
  if (value === undefined || value === null) return "";

  if (value instanceof Date) {
    return value.toLocaleString("en-GB");
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "0";

    return Number.isInteger(value)
      ? String(value)
      : value.toLocaleString("en-GH", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
  }

  return String(value);
}

function normaliseHeader(value, index) {
  const header = cleanText(value);

  return header || `Column ${index + 1}`;
}

function findWorksheetHeaderRow(worksheet) {
  const maxScan = Math.min(Math.max(worksheet.actualRowCount || 1, 1), 20);
  let bestRow = 1;
  let bestScore = -1;

  for (let rowNumber = 1; rowNumber <= maxScan; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    let nonEmpty = 0;
    let textValues = 0;

    row.eachCell({ includeEmpty: false }, (cell) => {
      const value = getCellRawValue(cell);

      if (value !== "") {
        nonEmpty += 1;

        if (typeof value === "string") textValues += 1;
      }
    });

    if (nonEmpty < 2) continue;

    const score = nonEmpty * 10 + textValues - rowNumber * 0.05;

    if (score > bestScore) {
      bestScore = score;
      bestRow = rowNumber;
    }
  }

  return bestRow;
}

function analyseWorksheet(worksheet) {
  const headerRowIndex = findWorksheetHeaderRow(worksheet);
  const columnCount = Math.max(
    worksheet.actualColumnCount || 0,
    worksheet.getRow(headerRowIndex).cellCount || 0,
    1
  );

  const headers = [];

  for (let column = 1; column <= columnCount; column += 1) {
    headers.push(
      normaliseHeader(
        formatExportValue(getCellRawValue(worksheet.getCell(headerRowIndex, column))),
        column - 1
      )
    );
  }

  const rows = [];

  for (
    let rowNumber = headerRowIndex + 1;
    rowNumber <= (worksheet.actualRowCount || headerRowIndex);
    rowNumber += 1
  ) {
    const values = [];
    let hasValue = false;

    for (let column = 1; column <= columnCount; column += 1) {
      const value = getCellRawValue(worksheet.getCell(rowNumber, column));
      values.push(value);

      if (value !== "" && value !== null && value !== undefined) {
        hasValue = true;
      }
    }

    if (hasValue) rows.push(values);
  }

  const numericTotals = [];

  headers.forEach((header, index) => {
    const normalised = header.toLowerCase();
    const shouldTotal = /amount|total|balance|cost|price|value|sales|paid|quantity|qty|discount|profit|margin|stock/.test(
      normalised
    );

    if (!shouldTotal) return;

    let total = 0;
    let numericCount = 0;

    rows.forEach((row) => {
      const value = Number(row[index]);

      if (Number.isFinite(value)) {
        total += value;
        numericCount += 1;
      }
    });

    if (numericCount > 0) {
      numericTotals.push({
        label: header,
        total,
        currency: /amount|total|balance|cost|price|value|sales|paid|discount|profit|margin/.test(
          normalised
        ),
      });
    }
  });

  return {
    name: worksheet.name,
    headerRowIndex,
    columnCount,
    headers,
    rows,
    recordCount: rows.length,
    numericTotals: numericTotals.slice(0, 8),
  };
}

function analyseWorkbook(workbook) {
  return workbook.worksheets
    .filter((worksheet) => worksheet.name !== "00 Executive Summary")
    .map((worksheet) => analyseWorksheet(worksheet));
}

function styleProfessionalHeader(row) {
  row.height = 22;
  row.font = {
    bold: true,
    color: { argb: "FFFFFFFF" },
    size: 10,
  };
  row.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF071529" },
  };
  row.alignment = {
    vertical: "middle",
    horizontal: "center",
    wrapText: true,
  };

  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.border = {
      top: { style: "thin", color: { argb: "FF1F3B5B" } },
      left: { style: "thin", color: { argb: "FF1F3B5B" } },
      bottom: { style: "thin", color: { argb: "FF1F3B5B" } },
      right: { style: "thin", color: { argb: "FF1F3B5B" } },
    };
  });
}

function isCurrencyHeader(header) {
  return /amount|total|balance|cost|price|value|sales|paid|discount|profit|margin|expense/i.test(
    String(header || "")
  );
}

function isQuantityHeader(header) {
  return /quantity|qty|count|stock|items?/i.test(String(header || ""));
}

function applyDataSheetPresentation(worksheet, meta, analysis, baseName) {
  const simpleHeader = analysis.headerRowIndex === 1 && analysis.columnCount >= 2;
  let headerRowIndex = analysis.headerRowIndex;

  if (simpleHeader && baseName !== "daily-closings") {
    worksheet.insertRows(1, [[], [], [], [], [], []]);
    headerRowIndex = 7;

    const lastColumn = Math.max(analysis.columnCount, 1);
    worksheet.mergeCells(1, 1, 1, lastColumn);
    worksheet.mergeCells(2, 1, 2, lastColumn);
    worksheet.mergeCells(3, 1, 3, lastColumn);
    worksheet.mergeCells(4, 1, 4, lastColumn);
    worksheet.mergeCells(5, 1, 5, lastColumn);

    worksheet.getCell(1, 1).value = "CHALIN 03 COMPANY LIMITED";
    worksheet.getCell(2, 1).value = meta.reportTitle;
    worksheet.getCell(3, 1).value = `${meta.branch.code} - ${meta.branch.name}${
      meta.branch.location ? ` | ${meta.branch.location}` : ""
    }`;
    worksheet.getCell(4, 1).value = meta.periodBanner;
    worksheet.getCell(5, 1).value = `Generated: ${meta.generatedLabel} | By: ${meta.generatedBy}`;

    worksheet.getCell(1, 1).font = {
      bold: true,
      size: 16,
      color: { argb: "FFFFFFFF" },
    };
    worksheet.getCell(1, 1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF071529" },
    };
    worksheet.getCell(1, 1).alignment = {
      horizontal: "center",
      vertical: "middle",
    };
    worksheet.getRow(1).height = 23;

    worksheet.getCell(2, 1).font = {
      bold: true,
      size: 14,
      color: { argb: "FF173B68" },
    };
    worksheet.getCell(2, 1).alignment = { horizontal: "center" };
    worksheet.getRow(2).height = 20;

    worksheet.getCell(3, 1).font = {
      bold: true,
      size: 10,
      color: { argb: "FF334155" },
    };
    worksheet.getCell(3, 1).alignment = { horizontal: "center" };

    worksheet.getCell(4, 1).font = {
      bold: true,
      size: 13,
      color: { argb: "FF071529" },
    };
    worksheet.getCell(4, 1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFE6B91E" },
    };
    worksheet.getCell(4, 1).alignment = {
      horizontal: "center",
      vertical: "middle",
      wrapText: true,
    };
    worksheet.getCell(4, 1).border = {
      top: { style: "medium", color: { argb: "FF071529" } },
      bottom: { style: "medium", color: { argb: "FF071529" } },
    };
    worksheet.getRow(4).height = 20;

    worksheet.getCell(5, 1).font = {
      size: 9,
      color: { argb: "FF475569" },
    };
    worksheet.getCell(5, 1).alignment = { horizontal: "center" };
    worksheet.getRow(6).height = 4;
  }

  const headerRow = worksheet.getRow(headerRowIndex);
  styleProfessionalHeader(headerRow);

  worksheet.views = [{ state: "frozen", ySplit: headerRowIndex }];
  worksheet.autoFilter = {
    from: { row: headerRowIndex, column: 1 },
    to: { row: headerRowIndex, column: Math.max(analysis.columnCount, 1) },
  };

  const startDataRow = headerRowIndex + 1;

  const endDataRow = headerRowIndex + analysis.rows.length;

  for (
    let rowNumber = startDataRow;
    rowNumber <= endDataRow;
    rowNumber += 1
  ) {
    const row = worksheet.getRow(rowNumber);
    row.alignment = { vertical: "top", wrapText: true };

    row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
      const header = analysis.headers[columnNumber - 1] || "";

      cell.border = {
        top: { style: "hair", color: { argb: "FFD8E1EA" } },
        left: { style: "hair", color: { argb: "FFD8E1EA" } },
        bottom: { style: "hair", color: { argb: "FFD8E1EA" } },
        right: { style: "hair", color: { argb: "FFD8E1EA" } },
      };

      if ((rowNumber - startDataRow) % 2 === 1) {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFF4F7FB" },
        };
      }

      // A column containing "Total Item Quantity" or "Units Bought" is a
      // count, even if a generic currency heuristic sees "total".
      if (isExplicitQuantityHeader(header) && typeof cell.value === "number") {
        cell.numFmt = "#,##0.##";
        cell.alignment = { vertical: "top", horizontal: "right" };
      } else if (isCurrencyHeader(header) && typeof cell.value === "number") {
        cell.numFmt = '"GHS" #,##0.00;[Red]-"GHS" #,##0.00';
        cell.alignment = { vertical: "top", horizontal: "right" };
      } else if (isQuantityHeader(header) && typeof cell.value === "number") {
        cell.numFmt = "#,##0.00";
        cell.alignment = { vertical: "top", horizontal: "right" };
      }

      if (/status/i.test(header)) {
        const status = cleanText(getCellRawValue(cell)).toLowerCase();

        if (/paid|active|completed|received|balanced|approved|ok/.test(status)) {
          cell.font = { color: { argb: "FF166534" }, bold: true };
        } else if (/pending|partial|low|open|requested|dispatched/.test(status)) {
          cell.font = { color: { argb: "FF9A6700" }, bold: true };
        } else if (/void|cancel|out of stock|overdue|rejected|inactive/.test(status)) {
          cell.font = { color: { argb: "FFB91C1C" }, bold: true };
        }
      }
    });
  }

  worksheet.columns.forEach((column, index) => {
    let maxLength = Math.max(analysis.headers[index]?.length || 0, 10);

    analysis.rows.forEach((row) => {
      const length = formatExportValue(row[index]).length;
      maxLength = Math.max(maxLength, Math.min(length + 2, 42));
    });

    const minimumWidth = isCurrencyHeader(analysis.headers[index])
      ? 18
      : isQuantityHeader(analysis.headers[index])
      ? 14
      : 11;

    column.width = Math.min(Math.max(maxLength, minimumWidth), 42);
  });

  // A compact management review sheet: readable rows, clear financial
  // amounts, no currency symbols in units, counts, staff IDs or summary counts.
  if (baseName === "discount-audit") {
    const widths = {
      "Receipt Number": 25,
      "Sale Date": 22,
      "Staff Member": 23,
      "Products Bought (Summary)": 64,
      "Units Bought": 14,
      "Discount Amount (GHS)": 23,
      "Original Amount (GHS)": 24,
      "Final Sale Amount (GHS)": 24,
      "Customer": 27,
      "Payment Type": 17,
      "Amount Paid (GHS)": 22,
      "Outstanding (GHS)": 21,
      "Sale Status": 17,
      "Voided?": 13,
      "Product Bought": 37,
      "Quantity": 13,
      "Unit Price (GHS)": 21,
      "Line Amount (GHS)": 21,
      "Sale ID": 14,
      "Branch ID": 14,
      "Staff ID": 14,
      "Product Lines": 14,
      "Customer Phone": 20,
      "Void Reason": 34,
      "Voided By": 22,
      "Voided At": 22,
      "Metric": 56,
      "Value": 43,
      "Active Sales Count": 21,
      "Voided Sales Count": 23,
      "Total Discount Amount (GHS)": 28,
      "Largest Single Discount (GHS)": 30,
    };
    worksheet.columns.forEach((column, index) => {
      const name = analysis.headers[index] || "";
      if (widths[name]) column.width = widths[name];
    });

    if (worksheet.name === "Discounted Sales") {
      worksheet.views = [{ state: "frozen", xSplit: 2, ySplit: headerRowIndex }];
    }
    for (let i = startDataRow; i <= endDataRow; i += 1) {
      const row = worksheet.getRow(i);
      row.height = worksheet.name === "Discounted Sales" ? 46 : 26;
      if (worksheet.name === "Investigation Summary") {
        const metric = String(row.getCell(1).value || "");
        const valueCell = row.getCell(2);
        if (typeof valueCell.value === "number") {
          valueCell.numFmt = metric.includes("(GHS)")
            ? '"GHS" #,##0.00;[Red]-"GHS" #,##0.00'
            : "#,##0.##";
        }
        if (/discount amount|largest single discount/i.test(metric)) {
          valueCell.font = { bold: true, color: { argb: "FF754300" } };
        }
      }
      if (["Discounted Sales", "Staff Breakdown"].includes(worksheet.name)) {
        const discountColumn = analysis.headers.findIndex((name) =>
          name === "Discount Amount (GHS)" ||
          name === "Total Discount Amount (GHS)"
        );
        if (discountColumn >= 0) {
          const cell = row.getCell(discountColumn + 1);
          cell.font = { bold: true, color: { argb: "FF754300" } };
          cell.fill = { type: "pattern", pattern: "solid",
            fgColor: { argb: "FFFFF3CC" } };
        }
      }
    }
  }

  if(baseName==="products"&&worksheet.name==="Products"){
    const navy="FF173B68";
    for(let i=1;i<=headerRowIndex;i++)worksheet.getRow(i).eachCell({includeEmpty:false},cell=>{cell.font={...cell.font,name:"Calibri"};});
    worksheet.getRow(1).height=18;worksheet.getRow(2).height=20;worksheet.getRow(3).height=15;worksheet.getRow(4).height=17;worksheet.getRow(5).height=4;worksheet.getRow(6).height=3;
    worksheet.getCell(1,1).font={name:"Calibri",bold:true,size:10,color:{argb:"FFFFFFFF"}};
    worksheet.getCell(2,1).font={name:"Calibri",bold:true,size:14,color:{argb:navy}};
    worksheet.getCell(4,1).font={name:"Calibri",bold:true,size:9,color:{argb:navy}};
    worksheet.getCell(4,1).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFEAF1F7"}};

    worksheet.columns.forEach((column,i)=>{column.width=compactWidth(analysis.headers[i]);});
    // Unit prices and counts remain numeric; currency is in the header/summary.
    for(let i=startDataRow;i<=endDataRow;i++){
     for(const [col,label] of analysis.headers.entries()){
      const cell=worksheet.getCell(i,col+1);
      if(typeof cell.value==="number"&&/^(Cost Price|Selling Price)$/.test(label))cell.numFmt='#,##0.00;[Red](#,##0.00);0.00';
      if(Number.isSafeInteger(cell.value)&&/^(Quantity|Opening Quantity|Net Quantity Change|Low Stock Level)$/.test(label))cell.numFmt='#,##0;[Red](#,##0);0';
     }
    }
  }
  worksheet.pageSetup = {
    orientation: analysis.columnCount > 7 ? "landscape" : "portrait",
    paperSize: 9,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalCentered: true,
    margins: {
      left: 0.25,
      right: 0.25,
      top: 0.5,
      bottom: 0.5,
      header: 0.2,
      footer: 0.2,
    },
    printTitlesRow: simpleHeader && baseName !== "daily-closings" ? "1:7" : `${headerRowIndex}:${headerRowIndex}`,
  };

  worksheet.headerFooter.oddHeader = baseName==="products"?"":`&C&B${meta.periodBanner}`;
  worksheet.headerFooter.oddFooter =
    `&LChalin 03 - ${meta.branch.code}&C${meta.reportTitle}&RPage &P of &N`;
}

function addExecutiveSummarySheet(workbook, meta, analysis) {
  const existing=workbook.getWorksheet("00 Executive Summary");
  if(existing)workbook.removeWorksheet(existing.id);
  const summary=workbook.addWorksheet("00 Executive Summary",{properties:{tabColor:{argb:"FFE6B91E"},defaultRowHeight:15}});
  const productRegister=analysis.find(sheet=>sheet.name==="Products");
  if(productRegister){
    summary.columns=Array.from({length:6},()=>({width:16}));
    const fill=color=>({type:"pattern",pattern:"solid",fgColor:{argb:color}});
    const cell=(r,c,to,text,opts={})=>{
     if(to>c)summary.mergeCells(r,c,r,to);const a=summary.getCell(r,c);a.value=text;
     a.font={name:"Calibri",size:opts.size||10,bold:opts.bold||false,color:{argb:opts.color||"FF20364B"}};
     if(opts.bg)a.fill=fill(opts.bg);
     a.alignment={vertical:"middle",wrapText:true,indent:1,horizontal:opts.align||"left"};
     if(opts.format)a.numFmt=opts.format;
     if(opts.border)a.border={bottom:{style:"thin",color:{argb:"FFA9BAC8"}}};
     return a;
    };
    cell(1,1,6,"CHALIN 03 COMPANY LIMITED",{bg:"FF102C45",color:"FFFFFFFF",bold:true,size:12});summary.getRow(1).height=24;
    cell(2,1,6,meta.reportTitle,{bold:true,size:19,color:"FF102C45"});summary.getRow(2).height=28;
    cell(3,1,6,meta.branch.code+" - "+meta.branch.name+"  |  "+meta.periodBanner,{bg:"FFEAF1F7",color:"FF284A61",size:10,bold:true});summary.getRow(3).height=23;
    const metrics=inventoryMetrics(productRegister),kpis=metrics.slice(0,4);
    for(let i=0;i<kpis.length;i++){const [label,value]=kpis[i],row=5+Math.floor(i/2)*3,col=i%2?4:1;
      cell(row,col,col+2,label,{bg:"FFF0F5F8",bold:true,color:"FF35556C",size:10});
      cell(row+1,col,col+2,value,{bg:"FFF0F5F8",color:"FF0F6B67",size:24,bold:true,format:"#,##0"});
      summary.getRow(row).height=20;summary.getRow(row+1).height=36;summary.getRow(row+2).height=6;
    }
    let cursor=12;
    cell(cursor++,1,6,"INVENTORY VALUATION  |  GHS",{bg:"FF173B68",color:"FFFFFFFF",bold:true,size:11});
    for(const [label,value] of metrics.slice(4)){
      const isMoney=/GHS/.test(label);cell(cursor,1,4,label,{bg:cursor%2?"FFF5F8FA":"FFFFFFFF",bold:true,border:true});
      cell(cursor,5,6,value,{bg:cursor%2?"FFF5F8FA":"FFFFFFFF",bold:true,size:isMoney?14:10,align:"right",format:isMoney?'#,##0.00;[Red](#,##0.00);0.00':'#,##0',border:true});
      summary.getRow(cursor++).height=isMoney?24:19;
    }
    cell(cursor++,1,6,"Valuation uses evidenced prices only. Selling value is not realised revenue or profit.",{color:"FF526779",size:9});
    summary.getRow(cursor-1).height=28;
    cell(cursor++,1,6,"WORKSHEETS",{bg:"FF173B68",color:"FFFFFFFF",bold:true});
    for(const sheet of analysis){const label=cell(cursor,1,4,{text:sheet.name,hyperlink:"#'"+sheet.name.replace(/'/g,"''")+"'!A1"},{color:"FF0F6B67",bold:true,border:true});
      cell(cursor,5,6,sheet.recordCount,{align:"right",format:"#,##0",border:true});summary.getRow(cursor++).height=18;}
    cell(cursor,1,6,"Print the Products worksheet for the full item register; choose Entire Workbook only when supporting sheets are required.",{color:"FF526779",size:9});summary.getRow(cursor).height=29;
    summary.pageSetup={orientation:"portrait",paperSize:9,fitToPage:true,fitToWidth:1,fitToHeight:1,horizontalCentered:true,printArea:"A1:F"+cursor};
    summary.views=[{state:"frozen",ySplit:3}];
    summary.headerFooter.oddFooter="&LCHALIN03&CInventory summary&RPage &P of &N";
    return;
  }
  summary.columns=[{key:"label",width:43},{key:"value",width:25},{key:"notes",width:47}];
  const navy="FF173B68",ink="FF20364B",light="FFF2F5F8";
  const fill=color=>({type:"pattern",pattern:"solid",fgColor:{argb:color}});
  const band=(row,text,color=navy,size=11)=>{summary.mergeCells(row,1,row,3);const c=summary.getCell(row,1);c.value=text;c.font={name:"Calibri",bold:true,size,color:{argb:"FFFFFFFF"}};c.fill=fill(color);c.alignment={vertical:"middle",wrapText:true};summary.getRow(row).height=size>13?26:20;};
  band(1,"CHALIN 03 COMPANY LIMITED","FF071529",14);
  summary.mergeCells("A2:C2");summary.getCell("A2").value=meta.reportTitle;summary.getCell("A2").font={name:"Calibri",bold:true,size:16,color:{argb:navy}};summary.getRow(2).height=24;
  summary.mergeCells("A3:C3");summary.getCell("A3").value=meta.periodBanner;summary.getCell("A3").font={bold:true,size:10,color:{argb:"FF071529"}};summary.getCell("A3").fill={type:"pattern",pattern:"solid",fgColor: { argb: "FFE6B91E" }};summary.getCell("A3").alignment={wrapText:true,vertical:"middle"};summary.getRow(3).height=21;
  let cursor=4;
  const line=(label,value,note="",i=cursor)=>{
    const r=summary.getRow(cursor++);r.values=[label,value,note];r.height=17;
    for(let col=1;col<=3;col++){const c=r.getCell(col);c.font={name:"Calibri",size:10,bold:col===1||col===2,color:{argb:ink}};c.alignment={vertical:"middle",wrapText:true,horizontal:col===2&&typeof value==="number"?"right":"left"};c.fill=fill(i%2?light:"FFFFFFFF");c.border={bottom:{style:"thin",color:{argb:"FFB8C5D0"}}};}
    if(typeof value==="number")r.getCell(2).numFmt=/\(GHS\)/.test(label)?'#,##0.00;[Red](#,##0.00);0.00':'#,##0.##';
  };
  line("Selected Store",meta.branch.code+" - "+meta.branch.name,meta.branch.location||"");
  line("Report Period",meta.periodLabel);line("Generated",meta.generatedLabel,"Downloaded by "+meta.generatedBy);
  band(cursor++,"WORKSHEET REGISTER");
  const h=summary.getRow(cursor++);h.values=["Worksheet","Detail rows","Recorded totals"];styleProfessionalHeader(h);
  for(const sheet of analysis){
   const totalsText=sheet.numericTotals.slice(0,4).map(metric=>metric.label+": "+(metric.currency?"GHS ":"")+formatExportValue(metric.total)).join(" | ");
   line(sheet.name,sheet.recordCount,totalsText||"See detail worksheet");
  }
  summary.mergeCells(cursor,1,cursor,3);const note=summary.getCell(cursor,1);note.value="Print only the worksheet required, or the whole workbook for supporting records.";note.font={size:9,italic:true,color:{argb:"FF475569"}};note.alignment={wrapText:true,vertical:"middle"};summary.getRow(cursor).height=30;
  summary.views=[{state:"frozen",ySplit:3}];
  summary.pageSetup={orientation:"landscape",paperSize:9,fitToPage:true,fitToWidth:1,fitToHeight:0,horizontalCentered:true,printArea:"A1:C"+cursor};
  summary.headerFooter.oddFooter="&LChalin 03 - "+meta.branch.code+"&C"+meta.reportTitle+"&RPage &P of &N";
}

function prepareProfessionalWorkbook(workbook, meta, analysis, baseName) {
  addExecutiveSummarySheet(workbook, meta, analysis);

  workbook.worksheets.forEach((worksheet) => {
    if (worksheet.name === "00 Executive Summary") return;

    const sheetAnalysis =
      analysis.find((item) => item.name === worksheet.name) || analyseWorksheet(worksheet);

    applyDataSheetPresentation(worksheet, meta, sheetAnalysis, baseName);
  });

  workbook.creator = "Chalin 03 Group Operations Platform";
  workbook.lastModifiedBy = meta.generatedBy;
  workbook.company = "Chalin 03 Company Limited";
  workbook.subject = meta.reportTitle;
  workbook.title = `${meta.reportTitle} - ${meta.branch.code}`;
  workbook.description = `${meta.reportTitle} for ${meta.branch.code} - ${meta.branch.name}`;
  workbook.keywords = "Chalin 03, export, business report";
  workbook.modified = new Date();
}

function pdfSafeText(value) {
  return String(value ?? "")
    .replace(/₵/g, "GHS ")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, "?");
}



function printableAnalysis(analysis){
 return analysis.map(sheet=>{
  if(sheet.name!=="Products")return sheet;
  // The branch is already printed in the report header. Historical registers
  // need the two movement columns, so do not repeat the branch ID on paper.
  const historical=sheet.headers.includes("Opening Quantity");
  const indexes=sheet.headers.map((_,i)=>i).filter(i=>!/^Created At$/i.test(sheet.headers[i])&&!(historical&&/^Store ID$/i.test(sheet.headers[i])));
  return {...sheet,headers:indexes.map(i=>sheet.headers[i]),rows:sheet.rows.map(row=>indexes.map(i=>row[i])),columnCount:indexes.length};
 });
}
function drawPdfDocumentHeader(doc,meta,sectionTitle){
 const left=doc.page.margins.left,width=doc.page.width-left-doc.page.margins.right;
 doc.rect(left,doc.y,width,4).fill("#173B68");
 doc.y+=10;
 doc.fillColor("#173B68").font("Helvetica-Bold").fontSize(11).text("CHALIN 03 COMPANY LIMITED",{width});
 doc.fontSize(17).text(pdfSafeText(sectionTitle),{width});
 doc.font("Helvetica").fontSize(9).fillColor("#526779").text(pdfSafeText(meta.branch.code+" - "+meta.branch.name+" | "+(meta.branch.location||"")),{width});
 doc.font("Helvetica-Bold").fontSize(9).fillColor("#173B68").text(pdfSafeText(meta.periodBanner),{width});
 doc.moveDown(.4);
}
function sendProfessionalPdf(res,analysis,meta,filename){
 const {drawPrintTable}=require("../services/printReadyPdfTable");
 const print=printableAnalysis(analysis),landscape=print.some(sheet=>sheet.columnCount>5);
 const doc=new PDFDocument({size:"A4",layout:landscape?"landscape":"portrait",margins:{top:28,bottom:30,left:26,right:26},bufferPages:true,info:{Title:meta.reportTitle,Author:"CHALIN03"}});
 res.setHeader("Content-Type","application/pdf");
 res.setHeader("Content-Disposition",'attachment; filename="'+filename+'"');
 doc.pipe(res);
 drawPdfDocumentHeader(doc,meta,meta.reportTitle);
 const width=doc.page.width-doc.page.margins.left-doc.page.margins.right;
 const display=(value,label)=>typeof value==="number"?value.toLocaleString("en-GH",{minimumFractionDigits:/GHS|cost|price|amount|balance|paid|profit|value/i.test(label)&&!/items|count|units|quantity/i.test(label)?2:0,maximumFractionDigits:2}):formatExportValue(value);
 const inventory=print.find(sheet=>sheet.name==="Products");
 const summary=inventory?inventoryMetrics(inventory):[["Report sections",print.length],["Total detail rows",print.reduce((n,s)=>n+s.recordCount,0)]];
 if(summary.length){
  // Two pairs per row on a wide page, instead of a standalone cover.
  const pairs=[];for(let i=0;i<summary.length;i+=2){const a=summary[i],b=summary[i+1]||["",""];pairs.push([a[0],display(a[1],a[0]),b[0],display(b[1],b[0])]);}
  drawPrintTable(doc,{headers:["Summary","Value","Summary","Value"],records:pairs,weights:[2,1,2,1],aligns:["left","right","left","right"],fontSize:8.5});
  doc.moveDown(.4);
 }
 if(inventory){doc.font("Helvetica").fontSize(8).fillColor("#526779").text("Valuation reflects evidenced prices only; selling value is not realised revenue or profit.",{width});doc.moveDown(.4);}
 for(const sheet of print){
  const bands=bandIndexes(sheet.headers,landscape?12:6);
  for(const [index,ids] of bands.entries()){
   const name=sheet.name+(bands.length>1?" — columns "+(index+1)+"/"+bands.length:"");
   if(doc.y>doc.page.height-doc.page.margins.bottom-65)doc.addPage();
   doc.font("Helvetica-Bold").fontSize(12).fillColor("#173B68").text(pdfSafeText(name)+" ("+sheet.recordCount+" records)");
   doc.moveDown(.15);
   const headers=ids.map(i=>pdfSafeText(sheet.headers[i]));
   drawPrintTable(doc,{headers,records:sheet.rows.map(row=>ids.map(i=>pdfSafeText(display(row[i],sheet.headers[i])))),weights:headers.map(columnWeight),aligns:ids.map(i=>sheet.rows.some(row=>typeof row[i]==="number")?"right":"left"),fontSize:9,headerFontSize:8.6,sectionLabel:pdfSafeText(name)});
   doc.moveDown(.45);
  }
 }
 const range=doc.bufferedPageRange();
 for(let i=0;i<range.count;i++){
  doc.switchToPage(i);const bottom=doc.page.margins.bottom;doc.page.margins.bottom=0;
  doc.font("Helvetica").fontSize(7).fillColor("#64748b").text("CHALIN03 | "+pdfSafeText(meta.branch.code)+" | Page "+(i+1)+" of "+range.count,26,doc.page.height-17,{width,align:"right",lineBreak:false});
  doc.page.margins.bottom=bottom;
 }
 doc.end();
}

function sendProfessionalWord(res, analysis, meta, filename) {
  const {buildPrintReportDocx,sendDocx}=require("../services/printReadyReportDocx");
  const print=printableAnalysis(analysis);
  const sections=print.map(sheet=>({
    name:sheet.name,
    columns:sheet.headers.map((label,i)=>({key:"c"+i,label,weight:columnWeight(label),numericFormat:isCurrencyHeader(label)&&!isExplicitQuantityHeader(label)?"money":isExplicitQuantityHeader(label)?"quantity":undefined})),
    rows:sheet.rows.map(row=>Object.fromEntries(row.map((value,i)=>["c"+i,value instanceof Date?formatExportValue(value):value])))
  }));
  const inventory=print.find(sheet=>sheet.name==="Products");
  const metrics=inventory?inventoryMetrics(inventory):print.map(sheet=>[sheet.name+" — records",sheet.recordCount]);
  return sendDocx(res,filename,buildPrintReportDocx({title:meta.reportTitle,description:"Controlled business report",
    branch:meta.branch.code+" - "+meta.branch.name,period:meta.periodLabel,periodBanner:meta.periodBanner,generated:meta.generatedLabel,generatedBy:meta.generatedBy,
    metadata:[["Location",meta.branch.location||"Not recorded"],["Report period",meta.periodBanner]],metrics,sections,
    note:"Review figures against original source records before external submission."}));
}
async function sendWorkbook(res, workbook, filename) {
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );

  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);

  await workbook.xlsx.write(res);
  res.end();
}

async function sendStoreWorkbook(req, res, workbook, baseName) {
  const branchId = getBranchId(req);
  const branch = await getBranchDetails(branchId);
  const format = getExportFormat(req.query.format);
  const reportTitle = getReportTitle(baseName);
  removeBlankStringCells(workbook);
  const analysis = analyseWorkbook(workbook);
  const generatedBy =
    req.user?.full_name || req.user?.name || req.user?.username || "Authorized user";
  const period = getDateRangeMeta(
    cleanText(req.query.from),
    cleanText(req.query.to),
    analysis
  );
  const meta = {
    branch,
    reportTitle,
    ...period,
    generatedLabel: new Date().toLocaleString("en-GB", {
      timeZone: "Africa/Accra",
    }),
    generatedBy,
  };
  const safeBranch = safeFilenamePart(branch.code || branch.name);
  const safeBase = safeFilenamePart(baseName);
  const periodFilename = meta.filenamePart ? `-${meta.filenamePart}` : "";

  if (format === "pdf") {
    return sendProfessionalPdf(
      res,
      analysis,
      meta,
      `chalin03-${safeBranch}-${safeBase}${periodFilename}.pdf`
    );
  }

  if (format === "doc") {
    return sendProfessionalWord(
      res,
      analysis,
      meta,
      `chalin03-${safeBranch}-${safeBase}${periodFilename}.docx`
    );
  }

  prepareProfessionalWorkbook(workbook, meta, analysis, baseName);

  return sendWorkbook(
    res,
    workbook,
    `chalin03-${safeBranch}-${safeBase}${periodFilename}.xlsx`
  );
}


// GET /api/exports/products
router.get(
  "/products",
  requireAuth,
  requireRole("admin", "manager", "auditor"),
  async (req, res) => {
    try {
      const branchId = getBranchId(req);

      const {reportingPeriod,loadHistoricalProducts,historicalBasisRows}=require("../services/historicalInventoryService");
      let period;
      try { period=reportingPeriod(cleanText(req.query.from),cleanText(req.query.to)); }
      catch(error){return res.status(400).json({status:"error",message:error.message});}
      const {excludeEnginesMotorbikes,isEngineOrMotorbike}=require("../services/productReportingScope");
      const excluded=excludeEnginesMotorbikes(req.query.exclude_engines_motorbikes);
      const allProducts = period ? await loadHistoricalProducts(pool,branchId,period) : (await pool.query(
        `SELECT
          id,
          branch_id,
          name,
          size,
          category,
          cost_price,
          selling_price,
          quantity,
          low_stock_threshold,
          barcode,
          is_active,
          created_at
         FROM products
         WHERE branch_id = ?
         ORDER BY name ASC`,
        [branchId]
      ))[0];
      const products=excluded?allProducts.filter(p=>!isEngineOrMotorbike(p)):allProducts;

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 System";
      workbook.created = new Date();

      const worksheet = workbook.addWorksheet("Products");

      worksheet.columns = [
        { header: "ID", key: "id" },
        { header: "Store ID", key: "branch_id" },
        { header: "Product Name", key: "name" },
        { header: "Size", key: "size" },
        { header: "Category", key: "category" },
        ...(canViewProductCost(req.user) ? [{ header: "Cost Price", key: "cost_price" }] : []),
        { header: "Selling Price", key: "selling_price" },
        { header: "Quantity", key: "quantity" },
        { header: "Low Stock Level", key: "low_stock_threshold" },
        { header: "Barcode", key: "barcode" },
        { header: "Status", key: "status" },
        { header: "Created At", key: "created_at" },
        ...(period?[{header:"Opening Quantity",key:"opening_quantity"},{header:"Net Quantity Change",key:"net_change"}]:[]),
      ];

      products.forEach((product) => {
        worksheet.addRow({
          id: product.id,
          branch_id: product.branch_id,
          name: product.name,
          size: product.size || "",
          category: product.category || "",
          ...(canViewProductCost(req.user) ? { cost_price: period&&product.cost_price==null?"Not evidenced":Number(product.cost_price || 0) } : {}),
          selling_price: period&&product.selling_price==null?"Not evidenced":Number(product.selling_price || 0),
          quantity: Number(product.quantity || 0),
          low_stock_threshold: Number(product.low_stock_threshold || 0),
          barcode: product.barcode || "",
          status: period&&product.details_changed?"Historical status not evidenced":product.is_active ? "Active" : "Inactive",
          created_at: formatDateTime(product.created_at),
          ...(period?{opening_quantity:product.opening_quantity,net_change:product.net_change}:{}),
        });
      });

      if(excluded){
        const scope=workbook.addWorksheet("Product Scope");
        scope.columns=[{header:"Item",key:"item"},{header:"Explanation",key:"explanation"}];
        scope.addRow({item:"Exclusion",explanation:"Names or current categories containing engine or motorbike (including motor bike / motor-bike) are excluded."});
        scope.addRow({item:"Products excluded",explanation:allProducts.length-products.length});
        styleWorksheet(scope);
      }
      if(period){
        const notes=workbook.addWorksheet("Historical Basis");
        notes.columns=[{header:"Item",key:"item"},{header:"Explanation",key:"explanation"}];
        // Print the common reconstruction basis once. Exceptional products
        // retain the exact warning and immutable product ID in this sheet.
        for(const [item,explanation] of historicalBasisRows(period,products)) {
          if (canViewProductCost(req.user) || !/cost|margin|profit|valuation/i.test(item+" "+explanation)) notes.addRow({item,explanation});
        }
        styleWorksheet(notes);
      }
      styleWorksheet(worksheet);

      return sendStoreWorkbook(req, res, workbook, "products");
    } catch (error) {
      console.error("Export products error:", error);

      return res.status(500).json({
        status: "error",
        message:
          "Unable to reconstruct inventory safely. Contact the system administrator to reconcile historical stock evidence.",
      });
    }
  }
);

// GET /api/exports/low-stock
router.get(
  "/low-stock",
  requireAuth,
  requireRole("admin", "manager", "auditor"),
  async (req, res) => {
    try {
      const branchId = getBranchId(req);

      const [products] = await pool.query(
        `SELECT
          id,
          branch_id,
          name,
          size,
          category,
          cost_price,
          selling_price,
          quantity,
          low_stock_threshold,
          barcode,
          CASE
            WHEN quantity = 0 THEN 'out_of_stock'
            WHEN quantity <= low_stock_threshold THEN 'low_stock'
            ELSE 'ok'
          END AS stock_status,
          GREATEST((low_stock_threshold * 2) - quantity, 0) AS suggested_restock_quantity,
          GREATEST((low_stock_threshold * 2) - quantity, 0) * cost_price AS estimated_restock_cost
         FROM products
         WHERE branch_id = ?
         AND is_active = TRUE
         AND quantity <= low_stock_threshold
         ORDER BY quantity ASC, name ASC`,
        [branchId]
      );

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 System";
      workbook.created = new Date();

      const worksheet = workbook.addWorksheet("Low Stock / Restock List");

      worksheet.columns = [
        { header: "Product Name", key: "name" },
        { header: "Size", key: "size" },
        { header: "Category", key: "category" },
        { header: "Current Quantity", key: "quantity" },
        { header: "Low Stock Level", key: "low_stock_threshold" },
        { header: "Stock Status", key: "stock_status" },
        { header: "Suggested Buy Quantity", key: "suggested_restock_quantity" },
        ...(canViewProductCost(req.user) ? [{ header: "Cost Price", key: "cost_price" }] : []),
        { header: "Selling Price", key: "selling_price" },
        ...(canViewProductCost(req.user) ? [{ header: "Estimated Restock Cost", key: "estimated_restock_cost" }] : []),
        { header: "Barcode", key: "barcode" },
      ];

      products.forEach((product) => {
        worksheet.addRow({
          name: product.name || "",
          size: product.size || "",
          category: product.category || "",
          quantity: Number(product.quantity || 0),
          low_stock_threshold: Number(product.low_stock_threshold || 0),
          stock_status:
            product.stock_status === "out_of_stock"
              ? "Out of Stock"
              : product.stock_status === "low_stock"
              ? "Low Stock"
              : "OK",
          suggested_restock_quantity: Number(
            product.suggested_restock_quantity || 0
          ),
          ...(canViewProductCost(req.user) ? { cost_price: Number(product.cost_price || 0) } : {}),
          selling_price: Number(product.selling_price || 0),
          ...(canViewProductCost(req.user) ? { estimated_restock_cost: Number(product.estimated_restock_cost || 0) } : {}),
          barcode: product.barcode || "",
        });
      });

      const summaryWorksheet = workbook.addWorksheet("Restock Summary");

      const outOfStockItems = products.filter(
        (product) => Number(product.quantity || 0) === 0
      );

      const lowStockItems = products.filter(
        (product) => Number(product.quantity || 0) > 0
      );

      const totalSuggestedQuantity = products.reduce(
        (sum, product) =>
          sum + Number(product.suggested_restock_quantity || 0),
        0
      );

      const totalEstimatedRestockCost = products.reduce(
        (sum, product) => sum + Number(product.estimated_restock_cost || 0),
        0
      );

      summaryWorksheet.columns = [
        { header: "Metric", key: "metric" },
        { header: "Value", key: "value" },
      ];

      summaryWorksheet.addRow({
        metric: "Total low stock items",
        value: products.length,
      });

      summaryWorksheet.addRow({
        metric: "Out of stock items",
        value: outOfStockItems.length,
      });

      summaryWorksheet.addRow({
        metric: "Low stock items",
        value: lowStockItems.length,
      });

      summaryWorksheet.addRow({
        metric: "Total suggested buy quantity",
        value: totalSuggestedQuantity,
      });

      if (canViewProductCost(req.user)) summaryWorksheet.addRow({
        metric: "Estimated restock cost",
        value: Number(totalEstimatedRestockCost.toFixed(2)),
      });

      styleWorksheet(worksheet);
      styleWorksheet(summaryWorksheet);

      return sendStoreWorkbook(req, res, workbook, "low-stock-restock");
    } catch (error) {
      console.error("Export low stock error:", error);

      return res.status(500).json({
        status: "error",
        message:
          error.message ||
          "Something went wrong while exporting low stock products.",
      });
    }
  }
);

// GET /api/exports/stock-adjustments
router.get(
  "/stock-adjustments",
  requireAuth,
  requireRole("admin", "manager", "auditor"),
  async (req, res) => {
    try {
      const branchId = getBranchId(req);
      const from = cleanText(req.query.from);
      const to = cleanText(req.query.to);

      const params = [branchId];
      const dateFilter = buildDateFilter("sa", "adjusted_at", from, to, params);

      const [adjustments] = await pool.query(
        `SELECT
          sa.id,
          sa.branch_id,
          sa.adjustment_type,
          sa.quantity,
          sa.old_quantity,
          sa.new_quantity,
          sa.reason,
          sa.adjusted_at,
          p.name AS product_name,
          p.category AS product_category,
          p.size AS product_size,
          u.full_name AS adjusted_by_name
         FROM stock_adjustments sa
         INNER JOIN products p
          ON sa.product_id = p.id
          AND p.branch_id = sa.branch_id
         LEFT JOIN users u ON sa.adjusted_by = u.id
         WHERE sa.branch_id = ?
         ${dateFilter}
         ORDER BY sa.adjusted_at DESC, sa.id DESC`,
        params
      );

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 System";
      workbook.created = new Date();

      const worksheet = workbook.addWorksheet("Stock Adjustments");

      worksheet.columns = [
        { header: "Date", key: "adjusted_at" },
        { header: "Product", key: "product_name" },
        { header: "Size", key: "product_size" },
        { header: "Category", key: "product_category" },
        { header: "Adjustment Type", key: "adjustment_type" },
        { header: "Adjustment Quantity", key: "quantity" },
        { header: "Old Quantity", key: "old_quantity" },
        { header: "New Quantity", key: "new_quantity" },
        { header: "Reason", key: "reason" },
        { header: "Adjusted By", key: "adjusted_by_name" },
      ];

      adjustments.forEach((adjustment) => {
        worksheet.addRow({
          adjusted_at: formatDateTime(adjustment.adjusted_at),
          product_name: adjustment.product_name || "",
          product_size: adjustment.product_size || "",
          product_category: adjustment.product_category || "",
          adjustment_type: adjustment.adjustment_type || "",
          quantity: Number(adjustment.quantity || 0),
          old_quantity: Number(adjustment.old_quantity || 0),
          new_quantity: Number(adjustment.new_quantity || 0),
          reason: adjustment.reason || "",
          adjusted_by_name: adjustment.adjusted_by_name || "",
        });
      });

      const summaryWorksheet = workbook.addWorksheet("Adjustment Summary");

      const increases = adjustments.filter(
        (item) => item.adjustment_type === "increase"
      );

      const decreases = adjustments.filter(
        (item) => item.adjustment_type === "decrease"
      );

      const setAdjustments = adjustments.filter(
        (item) => item.adjustment_type === "set"
      );

      const totalIncreaseQuantity = increases.reduce(
        (sum, item) => sum + Number(item.quantity || 0),
        0
      );

      const totalDecreaseQuantity = decreases.reduce(
        (sum, item) => sum + Number(item.quantity || 0),
        0
      );

      summaryWorksheet.columns = [
        { header: "Metric", key: "metric" },
        { header: "Value", key: "value" },
      ];

      summaryWorksheet.addRow({
        metric: "Adjustments exported",
        value: adjustments.length,
      });

      summaryWorksheet.addRow({
        metric: "Increase adjustments",
        value: increases.length,
      });

      summaryWorksheet.addRow({
        metric: "Total quantity increased",
        value: totalIncreaseQuantity,
      });

      summaryWorksheet.addRow({
        metric: "Decrease adjustments",
        value: decreases.length,
      });

      summaryWorksheet.addRow({
        metric: "Total quantity decreased",
        value: totalDecreaseQuantity,
      });

      summaryWorksheet.addRow({
        metric: "Set stock adjustments",
        value: setAdjustments.length,
      });

      styleWorksheet(worksheet);
      styleWorksheet(summaryWorksheet);

      return sendStoreWorkbook(req, res, workbook, "stock-adjustments");
    } catch (error) {
      console.error("Export stock adjustments error:", error);

      return res.status(500).json({
        status: "error",
        message:
          error.message ||
          "Something went wrong while exporting stock adjustments.",
      });
    }
  }
);

// GET /api/exports/debt-payments
router.get(
  "/debt-payments",
  requireAuth,
  requireRole("admin", "manager", "auditor"),
  async (req, res) => {
    try {
      const branchId = getBranchId(req);
      const from = cleanText(req.query.from);
      const to = cleanText(req.query.to);

      const params = [branchId];
      const dateFilter = buildDateFilter("dp", "paid_at", from, to, params);

      const [payments] = await pool.query(
        `SELECT
          dp.id,
          dp.branch_id,
          dp.debt_id,
          dp.amount,
          dp.payment_method,
          dp.paid_at,
          dp.notes,
          d.customer_name,
          d.customer_phone,
          d.amount_owed,
          d.amount_paid,
          d.balance,
          d.status,
          s.receipt_number,
          u.full_name AS received_by_name
         FROM debt_payments dp
         INNER JOIN debts d
          ON dp.debt_id = d.id
          AND d.branch_id = dp.branch_id
         LEFT JOIN sales s
          ON d.sale_id = s.id
          AND s.branch_id = d.branch_id
         LEFT JOIN users u ON dp.received_by = u.id
         WHERE dp.branch_id = ?
         ${dateFilter}
         ORDER BY dp.paid_at DESC, dp.id DESC`,
        params
      );

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 System";
      workbook.created = new Date();

      const worksheet = workbook.addWorksheet("Debt Payments");

      worksheet.columns = [
        { header: "Payment Date", key: "paid_at" },
        { header: "Payment ID", key: "id" },
        { header: "Debt ID", key: "debt_id" },
        { header: "Receipt Number", key: "receipt_number" },
        { header: "Customer", key: "customer_name" },
        { header: "Phone", key: "customer_phone" },
        { header: "Amount Paid", key: "amount" },
        { header: "Payment Method", key: "payment_method" },
        { header: "Received By", key: "received_by_name" },
        { header: "Total Debt", key: "amount_owed" },
        { header: "Debt Total Paid", key: "amount_paid" },
        { header: "Remaining Balance", key: "balance" },
        { header: "Debt Status", key: "status" },
        { header: "Notes", key: "notes" },
      ];

      payments.forEach((payment) => {
        worksheet.addRow({
          paid_at: formatDateTime(payment.paid_at),
          id: payment.id,
          debt_id: payment.debt_id,
          receipt_number: payment.receipt_number || "",
          customer_name: payment.customer_name || "",
          customer_phone: payment.customer_phone || "",
          amount: Number(payment.amount || 0),
          payment_method: payment.payment_method || "",
          received_by_name: payment.received_by_name || "",
          amount_owed: Number(payment.amount_owed || 0),
          amount_paid: Number(payment.amount_paid || 0),
          balance: Number(payment.balance || 0),
          status: payment.status || "",
          notes: payment.notes || "",
        });
      });

      const summaryWorksheet = workbook.addWorksheet("Debt Payment Summary");

      const totalPayments = payments.reduce(
        (sum, payment) => sum + Number(payment.amount || 0),
        0
      );

      const cashTotal = payments
        .filter((payment) => payment.payment_method === "cash")
        .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);

      const momoTotal = payments
        .filter((payment) => payment.payment_method === "momo")
        .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);

      const bankTotal = payments
        .filter((payment) => payment.payment_method === "bank")
        .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);

      summaryWorksheet.columns = [
        { header: "Metric", key: "metric" },
        { header: "Value", key: "value" },
      ];

      summaryWorksheet.addRow({
        metric: "Payments exported",
        value: payments.length,
      });

      summaryWorksheet.addRow({
        metric: "Total amount received",
        value: totalPayments,
      });

      summaryWorksheet.addRow({
        metric: "Cash total",
        value: cashTotal,
      });

      summaryWorksheet.addRow({
        metric: "MoMo total",
        value: momoTotal,
      });

      summaryWorksheet.addRow({
        metric: "Bank total",
        value: bankTotal,
      });

      styleWorksheet(worksheet);
      styleWorksheet(summaryWorksheet);

      return sendStoreWorkbook(req, res, workbook, "debt-payments");
    } catch (error) {
      console.error("Export debt payments error:", error);

      return res.status(500).json({
        status: "error",
        message:
          error.message || "Something went wrong while exporting debt payments.",
      });
    }
  }
);

// GET /api/exports/daily-closings
router.get(
  "/daily-closings",
  requireAuth,
  requireRole("admin", "manager", "auditor"),
  async (req, res) => {
    try {
      const branchId = getBranchId(req);
      const from = cleanText(req.query.from);
      const to = cleanText(req.query.to);

      const params = [branchId];
      const dateFilter = buildDateFilter("dc", "closing_date", from, to, params);

      const [closings] = await pool.query(
        `SELECT
          dc.*,
          u.full_name AS closed_by_name,
          b.code AS branch_code,
          b.name AS branch_name,
          b.location AS branch_location
         FROM daily_closings dc
         LEFT JOIN users u ON dc.closed_by = u.id
         LEFT JOIN branches b ON dc.branch_id = b.id
         WHERE dc.branch_id = ?
         ${dateFilter}
         ORDER BY dc.closing_date ASC`,
        params
      );

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 Group Operations Platform";
      workbook.company = "Chalin 03 Company Limited";
      workbook.created = new Date();

      const money = (value) => {
        const number = Number(value || 0);
        return Number.isFinite(number) ? Number(number.toFixed(2)) : 0;
      };
      const varianceStatus = (value) => {
        const difference = money(value);
        if (Math.abs(difference) < 0.01) return "Balanced";
        return difference > 0 ? "Over" : "Short";
      };
      const creditCreated = (closing) =>
        Math.max(
          0,
          money(closing.credit_sales_total) -
            money(closing.credit_sales_received)
        );
      const moneyFormat = '"GHS" #,##0.00;[Red]-"GHS" #,##0.00';

      const styleTitle = (sheet, range, value) => {
        sheet.mergeCells(range);
        const cell = sheet.getCell(range.split(":")[0]);
        cell.value = value;
        cell.font = { bold: true, size: 16, color: { argb: "FFFFFFFF" } };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FF0B1F35" },
        };
        cell.alignment = { horizontal: "center", vertical: "middle" };
        sheet.getRow(cell.row).height = 30;
      };

      const styleSection = (row, fill = "173F5F") => {
        row.font = { bold: true, color: { argb: "FFFFFFFF" } };
        row.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: `FF${fill}` },
        };
        row.alignment = {
          horizontal: "center",
          vertical: "middle",
          wrapText: true,
        };
        row.height = 24;
      };

      const styleHeader = (row) => {
        row.font = { bold: true, color: { argb: "FFFFFFFF" } };
        row.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FF235789" },
        };
        row.alignment = {
          horizontal: "center",
          vertical: "middle",
          wrapText: true,
        };
        row.height = 30;
        row.eachCell((cell) => {
          cell.border = {
            top: { style: "thin", color: { argb: "FFB9C8D8" } },
            left: { style: "thin", color: { argb: "FFB9C8D8" } },
            bottom: { style: "thin", color: { argb: "FFB9C8D8" } },
            right: { style: "thin", color: { argb: "FFB9C8D8" } },
          };
        });
      };

      const styleBody = (sheet, startRow, endRow, startColumn, endColumn) => {
        if (endRow < startRow) return;
        for (let rowNumber = startRow; rowNumber <= endRow; rowNumber += 1) {
          const row = sheet.getRow(rowNumber);
          for (
            let columnNumber = startColumn;
            columnNumber <= endColumn;
            columnNumber += 1
          ) {
            const cell = row.getCell(columnNumber);
            cell.border = {
              top: { style: "thin", color: { argb: "FFD7E0E8" } },
              left: { style: "thin", color: { argb: "FFD7E0E8" } },
              bottom: { style: "thin", color: { argb: "FFD7E0E8" } },
              right: { style: "thin", color: { argb: "FFD7E0E8" } },
            };
            cell.alignment = { vertical: "top", wrapText: true };
            if (rowNumber % 2 === 0) {
              cell.fill = {
                type: "pattern",
                pattern: "solid",
                fgColor: { argb: "FFF8FAFC" },
              };
            }
          }
        }
      };

      const setPrintSetup = (sheet, orientation = "landscape") => {
        sheet.pageSetup = {
          orientation,
          paperSize: 9,
          fitToPage: true,
          fitToWidth: 1,
          fitToHeight: 0,
          margins: {
            left: 0.25,
            right: 0.25,
            top: 0.5,
            bottom: 0.5,
            header: 0.2,
            footer: 0.2,
          },
        };
        sheet.headerFooter.oddFooter =
          `Chalin 03 Daily Closings | &D &T | Page &P of &N`;
      };

      const firstClosing = closings[0] || {};
      const branchCode =
        firstClosing.branch_code || (await getBranchLabel(branchId));
      const branchName = firstClosing.branch_name || branchCode;
      const branchLocation = firstClosing.branch_location || "";
      const firstDate = closings.length
        ? formatDate(closings[0].closing_date)
        : from || "-";
      const lastDate = closings.length
        ? formatDate(closings[closings.length - 1].closing_date)
        : to || "-";
      const periodLabel =
        firstDate === lastDate ? firstDate : `${firstDate} to ${lastDate}`;

      const totals = closings.reduce(
        (result, closing) => {
          result.sales_count += Number(closing.sales_count || 0);
          result.sales_total += money(closing.sales_total);
          result.sales_received += money(closing.sales_received);
          result.credit_created += creditCreated(closing);
          result.debt_payments_total += money(closing.debt_payments_total);
          result.expenses_total += money(closing.expenses_total);
          result.expected_total += money(closing.expected_total);
          result.total_counted += money(closing.total_counted);
          result.difference_total += money(closing.difference_total);
          const status = varianceStatus(closing.difference_total);
          if (status === "Balanced") result.balanced += 1;
          if (status === "Over") result.over += 1;
          if (status === "Short") result.short += 1;
          return result;
        },
        {
          sales_count: 0,
          sales_total: 0,
          sales_received: 0,
          credit_created: 0,
          debt_payments_total: 0,
          expenses_total: 0,
          expected_total: 0,
          total_counted: 0,
          difference_total: 0,
          balanced: 0,
          over: 0,
          short: 0,
        }
      );

      const summarySheet = workbook.addWorksheet("Period Summary");
      summarySheet.views = [{ state: "frozen", ySplit: 5 }];
      summarySheet.columns = [
        { width: 28 },
        { width: 20 },
        { width: 4 },
        { width: 28 },
        { width: 20 },
        { width: 4 },
      ];
      setPrintSetup(summarySheet, "portrait");
      styleTitle(
        summarySheet,
        "A1:F1",
        "CHALIN 03 COMPANY LIMITED - DAILY CLOSING PERIOD REPORT"
      );
      summarySheet.mergeCells("A2:F2");
      summarySheet.getCell("A2").value = `${branchCode} - ${branchName}`;
      summarySheet.getCell("A2").font = {
        bold: true,
        size: 13,
        color: { argb: "FF0B1F35" },
      };
      summarySheet.getCell("A2").alignment = { horizontal: "center" };
      summarySheet.mergeCells("A3:F3");
      summarySheet.getCell("A3").value = branchLocation;
      summarySheet.getCell("A3").alignment = { horizontal: "center" };
      summarySheet.mergeCells("A4:F4");
      summarySheet.getCell("A4").value = `Period: ${periodLabel}`;
      summarySheet.getCell("A4").font = {
        bold: true,
        color: { argb: "FF235789" },
      };
      summarySheet.getCell("A4").alignment = { horizontal: "center" };

      summarySheet.getRow(6).values = [
        "Operational Summary",
        "Value",
        null,
        "Financial Summary",
        "Value",
      ];
      styleSection(summarySheet.getRow(6));

      const summaryPairs = [
        [
          ["Closing records", closings.length, false],
          ["Gross sales", totals.sales_total, true],
        ],
        [
          ["Sales transactions", totals.sales_count, false],
          ["Received during sales", totals.sales_received, true],
        ],
        [
          ["Balanced days", totals.balanced, false],
          ["Credit created", totals.credit_created, true],
        ],
        [
          ["Over days", totals.over, false],
          ["Debt collections", totals.debt_payments_total, true],
        ],
        [
          ["Short days", totals.short, false],
          ["Expenses", totals.expenses_total, true],
        ],
        [
          ["Period result", varianceStatus(totals.difference_total), false],
          ["Expected settlement", totals.expected_total, true],
        ],
        [
          ["Exported at", formatDateTime(new Date()), false],
          ["Counted total", totals.total_counted, true],
        ],
        [
          ["Store code", branchCode, false],
          ["Net variance", totals.difference_total, true],
        ],
      ];

      summaryPairs.forEach((pair, index) => {
        const rowNumber = 7 + index;
        const row = summarySheet.getRow(rowNumber);
        row.getCell(1).value = pair[0][0];
        row.getCell(2).value = pair[0][1];
        row.getCell(4).value = pair[1][0];
        row.getCell(5).value = pair[1][1];
        row.getCell(1).font = { bold: true };
        row.getCell(4).font = { bold: true };
        if (pair[0][2]) row.getCell(2).numFmt = moneyFormat;
        if (pair[1][2]) row.getCell(5).numFmt = moneyFormat;
      });
      styleBody(summarySheet, 7, 14, 1, 5);

      summarySheet.mergeCells("A17:F17");
      summarySheet.getCell("A17").value = "HOW TO READ THIS EXPORT";
      styleSection(summarySheet.getRow(17), "9B6A16");
      const guidance = [
        "Closing Register gives one clear management row for each closed day.",
        "Sales Mix separates cash, mobile money, bank, mixed and credit activity.",
        "Channel Reconciliation shows expected, counted and variance by payment channel.",
        "Control Notes contains remarks and closing ownership without making the main report too wide.",
        "For transaction-by-transaction sales grouped like the previous system, open a date on Daily Closing and use Excel, PDF or Word.",
      ];
      guidance.forEach((line, index) => {
        const rowNumber = 18 + index;
        summarySheet.mergeCells(rowNumber, 1, rowNumber, 6);
        summarySheet.getCell(rowNumber, 1).value = `• ${line}`;
        summarySheet.getCell(rowNumber, 1).alignment = {
          wrapText: true,
          vertical: "top",
        };
        summarySheet.getRow(rowNumber).height = 26;
      });

      const registerSheet = workbook.addWorksheet("Closing Register");
      registerSheet.views = [{ state: "frozen", ySplit: 5 }];
      registerSheet.columns = [
        { width: 13 },
        { width: 13 },
        { width: 11 },
        { width: 16 },
        { width: 18 },
        { width: 16 },
        { width: 16 },
        { width: 14 },
        { width: 18 },
        { width: 15 },
        { width: 14 },
        { width: 22 },
        { width: 20 },
      ];
      setPrintSetup(registerSheet, "landscape");
      styleTitle(registerSheet, "A1:M1", "DAILY CLOSING REGISTER");
      registerSheet.mergeCells("A2:M2");
      registerSheet.getCell("A2").value = `${branchCode} - ${branchName} | ${periodLabel}`;
      registerSheet.getCell("A2").alignment = { horizontal: "center" };
      registerSheet.getCell("A2").font = { bold: true };
      registerSheet.getRow(4).values = [
        "Closing Date",
        "Status",
        "Sales Count",
        "Gross Sales",
        "Received at Sale",
        "Credit Created",
        "Debt Collected",
        "Expenses",
        "Expected Settlement",
        "Counted",
        "Variance",
        "Closed By",
        "Closed At",
      ];
      styleHeader(registerSheet.getRow(4));

      closings.forEach((closing, index) => {
        const row = registerSheet.getRow(5 + index);
        row.values = [
          formatDate(closing.closing_date),
          varianceStatus(closing.difference_total),
          Number(closing.sales_count || 0),
          money(closing.sales_total),
          money(closing.sales_received),
          creditCreated(closing),
          money(closing.debt_payments_total),
          money(closing.expenses_total),
          money(closing.expected_total),
          money(closing.total_counted),
          money(closing.difference_total),
          closing.closed_by_name || "",
          formatDateTime(closing.closed_at),
        ];
        [4, 5, 6, 7, 8, 9, 10, 11].forEach((column) => {
          row.getCell(column).numFmt = moneyFormat;
        });
        const statusCell = row.getCell(2);
        const status = varianceStatus(closing.difference_total);
        statusCell.font = {
          bold: true,
          color: {
            argb:
              status === "Balanced"
                ? "FF166534"
                : status === "Over"
                ? "FF9A3412"
                : "FFB91C1C",
          },
        };
      });
      styleBody(registerSheet, 5, 4 + closings.length, 1, 13);
      registerSheet.autoFilter = `A4:M${Math.max(4, 4 + closings.length)}`;

      const registerTotalRow = registerSheet.getRow(5 + closings.length);
      registerTotalRow.values = [
        "PERIOD TOTAL",
        varianceStatus(totals.difference_total),
        totals.sales_count,
        totals.sales_total,
        totals.sales_received,
        totals.credit_created,
        totals.debt_payments_total,
        totals.expenses_total,
        totals.expected_total,
        totals.total_counted,
        totals.difference_total,
        "",
        "",
      ];
      registerTotalRow.font = { bold: true };
      registerTotalRow.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFFFF3CD" },
      };
      [4, 5, 6, 7, 8, 9, 10, 11].forEach((column) => {
        registerTotalRow.getCell(column).numFmt = moneyFormat;
      });

      const salesMixSheet = workbook.addWorksheet("Sales Mix");
      salesMixSheet.views = [{ state: "frozen", ySplit: 5 }];
      salesMixSheet.columns = [
        { width: 13 },
        { width: 15 },
        { width: 15 },
        { width: 15 },
        { width: 15 },
        { width: 16 },
        { width: 17 },
        { width: 18 },
        { width: 16 },
        { width: 18 },
      ];
      setPrintSetup(salesMixSheet, "landscape");
      styleTitle(salesMixSheet, "A1:J1", "SALES PAYMENT MIX");
      salesMixSheet.mergeCells("A2:J2");
      salesMixSheet.getCell("A2").value = `${branchCode} - ${branchName} | ${periodLabel}`;
      salesMixSheet.getCell("A2").alignment = { horizontal: "center" };
      salesMixSheet.getCell("A2").font = { bold: true };
      salesMixSheet.getRow(4).values = [
        "Closing Date",
        "Cash Received",
        "MoMo Received",
        "Bank Received",
        "Mixed Received",
        "Credit Sales",
        "Credit Received",
        "Credit Outstanding",
        "Net Sales",
        "Received at Sale",
      ];
      styleHeader(salesMixSheet.getRow(4));

      closings.forEach((closing, index) => {
        const row = salesMixSheet.getRow(5 + index);
        row.values = [
          formatDate(closing.closing_date),
          money(closing.cash_sales),
          money(closing.momo_sales),
          money(closing.bank_sales),
          money(closing.mixed_sales),
          money(closing.credit_sales_total),
          money(closing.credit_sales_received),
          creditCreated(closing),
          money(closing.sales_total),
          money(closing.sales_received),
        ];
        for (let column = 2; column <= 10; column += 1) {
          row.getCell(column).numFmt = moneyFormat;
        }
      });
      styleBody(salesMixSheet, 5, 4 + closings.length, 1, 10);
      salesMixSheet.autoFilter = `A4:J${Math.max(4, 4 + closings.length)}`;

      const channelSheet = workbook.addWorksheet("Channel Reconciliation");
      channelSheet.views = [{ state: "frozen", ySplit: 5 }];
      channelSheet.columns = [
        { width: 13 },
        { width: 20 },
        { width: 18 },
        { width: 18 },
        { width: 16 },
        { width: 13 },
      ];
      setPrintSetup(channelSheet, "portrait");
      styleTitle(
        channelSheet,
        "A1:F1",
        "PAYMENT CHANNEL RECONCILIATION"
      );
      channelSheet.mergeCells("A2:F2");
      channelSheet.getCell("A2").value = `${branchCode} - ${branchName} | ${periodLabel}`;
      channelSheet.getCell("A2").alignment = { horizontal: "center" };
      channelSheet.getCell("A2").font = { bold: true };
      channelSheet.getRow(4).values = [
        "Closing Date",
        "Payment Channel",
        "System Expected",
        "Counted / Confirmed",
        "Difference",
        "Status",
      ];
      styleHeader(channelSheet.getRow(4));

      let channelRowNumber = 5;
      const channels = [
        ["Cash", "expected_cash", "cash_counted"],
        ["Mobile Money", "expected_momo", "momo_counted"],
        ["Bank", "expected_bank", "bank_counted"],
        ["Unallocated / Mixed", "expected_other", "other_counted"],
      ];
      closings.forEach((closing) => {
        channels.forEach(([label, expectedKey, countedKey]) => {
          const expected = money(closing[expectedKey]);
          const counted = money(closing[countedKey]);
          const difference = money(counted - expected);
          const row = channelSheet.getRow(channelRowNumber);
          row.values = [
            formatDate(closing.closing_date),
            label,
            expected,
            counted,
            difference,
            varianceStatus(difference),
          ];
          [3, 4, 5].forEach((column) => {
            row.getCell(column).numFmt = moneyFormat;
          });
          row.getCell(6).font = {
            bold: true,
            color: {
              argb:
                Math.abs(difference) < 0.01
                  ? "FF166534"
                  : difference > 0
                  ? "FF9A3412"
                  : "FFB91C1C",
            },
          };
          channelRowNumber += 1;
        });
      });
      styleBody(channelSheet, 5, channelRowNumber - 1, 1, 6);
      channelSheet.autoFilter = `A4:F${Math.max(4, channelRowNumber - 1)}`;

      const notesSheet = workbook.addWorksheet("Control Notes");
      notesSheet.views = [{ state: "frozen", ySplit: 5 }];
      notesSheet.columns = [
        { width: 13 },
        { width: 15 },
        { width: 18 },
        { width: 18 },
        { width: 18 },
        { width: 55 },
        { width: 22 },
        { width: 21 },
      ];
      setPrintSetup(notesSheet, "landscape");
      styleTitle(notesSheet, "A1:H1", "CLOSING CONTROL NOTES");
      notesSheet.mergeCells("A2:H2");
      notesSheet.getCell("A2").value = `${branchCode} - ${branchName} | ${periodLabel}`;
      notesSheet.getCell("A2").alignment = { horizontal: "center" };
      notesSheet.getCell("A2").font = { bold: true };
      notesSheet.getRow(4).values = [
        "Closing Date",
        "Status",
        "Debt Payments",
        "Expenses",
        "Total Variance",
        "Closing Notes",
        "Closed By",
        "Closed At",
      ];
      styleHeader(notesSheet.getRow(4));

      closings.forEach((closing, index) => {
        const row = notesSheet.getRow(5 + index);
        row.values = [
          formatDate(closing.closing_date),
          varianceStatus(closing.difference_total),
          money(closing.debt_payments_total),
          money(closing.expenses_total),
          money(closing.difference_total),
          closing.notes || "",
          closing.closed_by_name || "",
          formatDateTime(closing.closed_at),
        ];
        [3, 4, 5].forEach((column) => {
          row.getCell(column).numFmt = moneyFormat;
        });
        row.getCell(6).alignment = { wrapText: true, vertical: "top" };
        row.height = Math.max(22, Math.min(60, 18 + String(closing.notes || "").length / 3));
      });
      styleBody(notesSheet, 5, 4 + closings.length, 1, 8);
      notesSheet.autoFilter = `A4:H${Math.max(4, 4 + closings.length)}`;

      return sendStoreWorkbook(req, res, workbook, "daily-closings");
    } catch (error) {
      console.error("Export daily closings error:", error);

      return res.status(500).json({
        status: "error",
        message:
          error.message || "Something went wrong while exporting daily closings.",
      });
    }
  }
);

// GET /api/exports/customer-statement?phone=0240000000&name=Customer
router.get(
  "/customer-statement",
  requireAuth,
  requireRole("admin", "manager", "auditor"),
  async (req, res) => {
    try {
      const branchId = getBranchId(req);
      const phone = cleanText(req.query.phone);
      const name = cleanText(req.query.name);

      if (!phone && !name) {
        return res.status(400).json({
          status: "error",
          message: "Customer phone or name is required.",
        });
      }

      const conditions = [];
      const params = [branchId];

      if (phone) {
        conditions.push("s.customer_phone = ?");
        params.push(phone);
      }

      if (name) {
        conditions.push("s.customer_name = ?");
        params.push(name);
      }

      const whereCustomer = conditions.join(" OR ");

      const [sales] = await pool.query(
        `SELECT
          s.id,
          s.branch_id,
          s.receipt_number,
          s.customer_name,
          s.customer_phone,
          s.subtotal,
          s.discount_amount,
          s.tax_amount,
          s.total,
          s.payment_type,
          s.amount_paid,
          COALESCE((SELECT SUM(spa.amount) FROM sale_payment_allocations spa WHERE spa.sale_id = s.id AND spa.payment_channel = 'cash'), 0) AS cash_received,
          COALESCE((SELECT SUM(spa.amount) FROM sale_payment_allocations spa WHERE spa.sale_id = s.id AND spa.payment_channel = 'momo'), 0) AS momo_received,
          COALESCE((SELECT SUM(spa.amount) FROM sale_payment_allocations spa WHERE spa.sale_id = s.id AND spa.payment_channel = 'bank'), 0) AS bank_received,
          COALESCE((SELECT SUM(spa.amount) FROM sale_payment_allocations spa WHERE spa.sale_id = s.id AND spa.payment_channel = 'other'), 0) AS other_received,
          s.balance,
          s.sale_status,
          s.is_voided,
          s.created_at,
          u.full_name AS staff_name
         FROM sales s
         LEFT JOIN users u ON s.staff_id = u.id
         WHERE s.branch_id = ?
         AND (${whereCustomer})
         ORDER BY s.created_at DESC`,
        params
      );

      const saleIds = sales.map((sale) => sale.id);

      let debts = [];
      let debtPayments = [];

      if (saleIds.length > 0) {
        const salePlaceholders = saleIds.map(() => "?").join(",");

        const [debtRows] = await pool.query(
          `SELECT
            d.id,
            d.sale_id,
            d.customer_name,
            d.customer_phone,
            d.amount_owed,
            d.amount_paid,
            d.balance,
            d.status,
            d.due_date,
            d.created_at,
            s.receipt_number
           FROM debts d
           INNER JOIN sales s
            ON d.sale_id = s.id
            AND s.branch_id = d.branch_id
           WHERE d.branch_id = ?
           AND d.sale_id IN (${salePlaceholders})
           ORDER BY d.created_at DESC`,
          [branchId, ...saleIds]
        );

        debts = debtRows;

        const debtIds = debts.map((debt) => debt.id);

        if (debtIds.length > 0) {
          const debtPlaceholders = debtIds.map(() => "?").join(",");

          const [paymentRows] = await pool.query(
            `SELECT
              dp.id,
              dp.debt_id,
              dp.amount,
              dp.payment_method,
              dp.paid_at,
              dp.notes,
              d.customer_name,
              d.customer_phone,
              s.receipt_number,
              u.full_name AS received_by_name
             FROM debt_payments dp
             INNER JOIN debts d
              ON dp.debt_id = d.id
              AND d.branch_id = dp.branch_id
             INNER JOIN sales s
              ON d.sale_id = s.id
              AND s.branch_id = d.branch_id
             LEFT JOIN users u ON dp.received_by = u.id
             WHERE dp.branch_id = ?
             AND dp.debt_id IN (${debtPlaceholders})
             ORDER BY dp.paid_at DESC, dp.id DESC`,
            [branchId, ...debtIds]
          );

          debtPayments = paymentRows;
        }
      }

      const validSales = sales.filter(
        (sale) =>
          Number(sale.is_voided || 0) === 0 && sale.sale_status !== "cancelled"
      );

      const totalSales = validSales.reduce(
        (sum, sale) => sum + Number(sale.total || 0),
        0
      );

      const totalPaidOnSales = validSales.reduce(
        (sum, sale) => sum + Number(sale.amount_paid || 0),
        0
      );

      const totalDebtPayments = debtPayments.reduce(
        (sum, payment) => sum + Number(payment.amount || 0),
        0
      );

      const totalOutstanding = debts.reduce(
        (sum, debt) => sum + Number(debt.balance || 0),
        0
      );

      const customerName =
        sales[0]?.customer_name || debts[0]?.customer_name || name;
      const customerPhone =
        sales[0]?.customer_phone || debts[0]?.customer_phone || phone;

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 System";
      workbook.created = new Date();

      const summaryWorksheet = workbook.addWorksheet("Customer Summary");

      summaryWorksheet.columns = [
        { header: "Metric", key: "metric" },
        { header: "Value", key: "value" },
      ];

      summaryWorksheet.addRow({
        metric: "Customer Name",
        value: customerName || "",
      });

      summaryWorksheet.addRow({
        metric: "Customer Phone",
        value: customerPhone || "",
      });

      summaryWorksheet.addRow({
        metric: "Sales Records",
        value: sales.length,
      });

      summaryWorksheet.addRow({
        metric: "Valid Sales Records",
        value: validSales.length,
      });

      summaryWorksheet.addRow({
        metric: "Debt Records",
        value: debts.length,
      });

      summaryWorksheet.addRow({
        metric: "Debt Payment Records",
        value: debtPayments.length,
      });

      summaryWorksheet.addRow({
        metric: "Total Sales",
        value: Number(totalSales.toFixed(2)),
      });

      summaryWorksheet.addRow({
        metric: "Total Paid on Sales",
        value: Number(totalPaidOnSales.toFixed(2)),
      });

      summaryWorksheet.addRow({
        metric: "Total Debt Payments",
        value: Number(totalDebtPayments.toFixed(2)),
      });

      summaryWorksheet.addRow({
        metric: "Total Received",
        value: Number((totalPaidOnSales + totalDebtPayments).toFixed(2)),
      });

      summaryWorksheet.addRow({
        metric: "Outstanding Balance",
        value: Number(totalOutstanding.toFixed(2)),
      });

      const salesWorksheet = workbook.addWorksheet("Sales History");

      salesWorksheet.columns = [
        { header: "Date", key: "created_at" },
        { header: "Receipt Number", key: "receipt_number" },
        { header: "Customer", key: "customer_name" },
        { header: "Phone", key: "customer_phone" },
        { header: "Subtotal", key: "subtotal" },
        { header: "Discount", key: "discount_amount" },
        { header: "VAT", key: "tax_amount" },
        { header: "Total", key: "total" },
        { header: "Payment Type", key: "payment_type" },
        { header: "Amount Paid", key: "amount_paid" },
        { header: "Cash Received", key: "cash_received" },
        { header: "MoMo Received", key: "momo_received" },
        { header: "Bank Received", key: "bank_received" },
        { header: "Other / Unallocated", key: "other_received" },
        { header: "Balance", key: "balance" },
        { header: "Sale Status", key: "sale_status" },
        { header: "Voided?", key: "voided_text" },
        { header: "Staff", key: "staff_name" },
      ];

      sales.forEach((sale) => {
        const voided =
          Number(sale.is_voided || 0) === 1 || sale.sale_status === "cancelled";

        salesWorksheet.addRow({
          created_at: formatDateTime(sale.created_at),
          receipt_number: sale.receipt_number || "",
          customer_name: sale.customer_name || "",
          customer_phone: sale.customer_phone || "",
          subtotal: voided ? 0 : Number(sale.subtotal || 0),
          discount_amount: voided ? 0 : Number(sale.discount_amount || 0),
          tax_amount: voided ? 0 : Number(sale.tax_amount || 0),
          total: voided ? 0 : Number(sale.total || 0),
          payment_type: sale.payment_type || "",
          amount_paid: voided ? 0 : Number(sale.amount_paid || 0),
          cash_received: voided ? 0 : Number(sale.cash_received || 0),
          momo_received: voided ? 0 : Number(sale.momo_received || 0),
          bank_received: voided ? 0 : Number(sale.bank_received || 0),
          other_received: voided ? 0 : Number(sale.other_received || 0),
          balance: voided ? 0 : Number(sale.balance || 0),
          sale_status: sale.sale_status || "",
          voided_text: voided ? "Yes" : "No",
          staff_name: sale.staff_name || "",
        });
      });

      const debtsWorksheet = workbook.addWorksheet("Debt Records");

      debtsWorksheet.columns = [
        { header: "Date", key: "created_at" },
        { header: "Receipt Number", key: "receipt_number" },
        { header: "Customer", key: "customer_name" },
        { header: "Phone", key: "customer_phone" },
        { header: "Amount Owed", key: "amount_owed" },
        { header: "Amount Paid", key: "amount_paid" },
        { header: "Balance", key: "balance" },
        { header: "Status", key: "status" },
        { header: "Due Date", key: "due_date" },
      ];

      debts.forEach((debt) => {
        debtsWorksheet.addRow({
          created_at: formatDateTime(debt.created_at),
          receipt_number: debt.receipt_number || "",
          customer_name: debt.customer_name || "",
          customer_phone: debt.customer_phone || "",
          amount_owed: Number(debt.amount_owed || 0),
          amount_paid: Number(debt.amount_paid || 0),
          balance: Number(debt.balance || 0),
          status: debt.status || "",
          due_date: formatDate(debt.due_date),
        });
      });

      const paymentsWorksheet = workbook.addWorksheet("Debt Payments");

      paymentsWorksheet.columns = [
        { header: "Payment Date", key: "paid_at" },
        { header: "Receipt Number", key: "receipt_number" },
        { header: "Customer", key: "customer_name" },
        { header: "Phone", key: "customer_phone" },
        { header: "Amount", key: "amount" },
        { header: "Payment Method", key: "payment_method" },
        { header: "Received By", key: "received_by_name" },
        { header: "Notes", key: "notes" },
      ];

      debtPayments.forEach((payment) => {
        paymentsWorksheet.addRow({
          paid_at: formatDateTime(payment.paid_at),
          receipt_number: payment.receipt_number || "",
          customer_name: payment.customer_name || "",
          customer_phone: payment.customer_phone || "",
          amount: Number(payment.amount || 0),
          payment_method: payment.payment_method || "",
          received_by_name: payment.received_by_name || "",
          notes: payment.notes || "",
        });
      });

      styleWorksheet(summaryWorksheet);
      styleWorksheet(salesWorksheet);
      styleWorksheet(debtsWorksheet);
      styleWorksheet(paymentsWorksheet);

      const safeName = safeFilenamePart(customerName || "customer");

      return sendStoreWorkbook(req, res, workbook, `customer-statement-${safeName}`);
    } catch (error) {
      console.error("Export customer statement error:", error);

      return res.status(500).json({
        status: "error",
        message:
          error.message ||
          "Something went wrong while exporting customer statement.",
      });
    }
  }
);

// GET /api/exports/discount-audit — administrator/auditor report of positive
// sale-level discounts. This only reads the original sales and item snapshots.
router.get(
  "/discount-audit",
  requireAuth,
  requireRole("admin", "auditor"),
  async (req, res) => {
    try {
      // Both administrators and assigned Spare Parts auditors may investigate
      // discounts for their selected store; other staff remain excluded.
      if (!isAdminAuthorized(req.user) && String(req.user?.role || "").toLowerCase() !== "auditor") {
        return res.status(403).json({
          status: "error",
          message: "Administrator authorization required.",
        });
      }

      const branchId = getBranchId(req);
      const from = cleanText(req.query.from);
      const to = cleanText(req.query.to);
      if (!isValidDateRange(from, to)) {
        return res.status(400).json({ message: "Invalid reporting date range." });
      }

      const params = [branchId];
      const dateFilter = buildDateFilter("s", "created_at", from, to, params);
      const [sales] = await pool.query(
        `SELECT s.id, s.branch_id, s.receipt_number, s.created_at,
                s.customer_name, s.customer_phone, s.staff_id,
                u.full_name AS staff_name, s.subtotal, s.discount_amount,
                s.tax_amount, s.total, s.payment_type, s.amount_paid,
                s.balance, s.sale_status, s.is_voided, s.void_reason,
                s.voided_at, vu.full_name AS voided_by_name
           FROM sales s
           LEFT JOIN users u ON u.id = s.staff_id
           LEFT JOIN users vu ON vu.id = s.voided_by
          WHERE s.branch_id = ? AND s.discount_amount > 0
          ${dateFilter}
          ORDER BY s.created_at DESC, s.id DESC`,
        params
      );

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 System";
      workbook.created = new Date();
      const safe = escapeExcelText;

      // The first worksheet is intentionally compact and investigation-focused.
      // Currency appears ONLY in financial columns, never quantity or IDs.
      const overview = workbook.addWorksheet("Discounted Sales");
      overview.columns = [
        { header: "Receipt Number", key: "receipt" },
        { header: "Sale Date", key: "date" },
        { header: "Staff Member", key: "staff" },
        { header: "Products Bought (Summary)", key: "products" },
        { header: "Units Bought", key: "units" },
        { header: "Discount Amount (GHS)", key: "discount" },
        { header: "Original Amount (GHS)", key: "subtotal" },
        { header: "Final Sale Amount (GHS)", key: "total" },
        { header: "Customer", key: "customer" },
        { header: "Payment Type", key: "payment" },
        { header: "Amount Paid (GHS)", key: "paid" },
        { header: "Outstanding (GHS)", key: "balance" },
        { header: "Sale Status", key: "status" },
        { header: "Voided?", key: "voided" },
      ];

      // One row per purchased product; the complete item record is never
      // truncated. The sale discount is NOT copied onto each product line,
      // because it is only stored at the sale level.
      const itemsSheet = workbook.addWorksheet("Purchased Items");
      itemsSheet.columns = [
        { header: "Receipt Number", key: "receipt" },
        { header: "Sale Date", key: "date" },
        { header: "Staff Member", key: "staff" },
        { header: "Customer", key: "customer" },
        { header: "Product Bought", key: "product" },
        { header: "Quantity", key: "quantity" },
        { header: "Unit Price (GHS)", key: "price" },
        { header: "Line Amount (GHS)", key: "line_total" },
        { header: "Sale ID", key: "sale_id" },
      ];

      const saleItemsById = new Map();
      for (let offset = 0; offset < sales.length; offset += 300) {
        const batch = sales.slice(offset, offset + 300);
        const placeholders = batch.map(() => "?").join(",");
        const [items] = await pool.query(
          `SELECT si.sale_id, si.product_name, si.quantity, si.unit_price, si.line_total
             FROM sale_items si
            WHERE si.sale_id IN (${placeholders})
            ORDER BY si.sale_id, si.id`,
          batch.map((sale) => sale.id)
        );
        const parentById = new Map(batch.map((sale) => [Number(sale.id), sale]));
        for (const item of items) {
          const parent = parentById.get(Number(item.sale_id));
          if (!parent) continue;
          const id = Number(item.sale_id);
          const saleItems = saleItemsById.get(id) || [];
          saleItems.push(item);
          saleItemsById.set(id, saleItems);
          itemsSheet.addRow({
            receipt: safe(parent.receipt_number),
            date: formatDateTime(parent.created_at),
            staff: safe(parent.staff_name),
            customer: safe(parent.customer_name),
            product: safe(item.product_name),
            quantity: Number(item.quantity || 0),
            price: Number(item.unit_price || 0),
            line_total: Number(item.line_total || 0),
            sale_id: id,
          });
        }
      }

      // Keep extra investigative information without crowding the main page.
      const auditSheet = workbook.addWorksheet("Audit References");
      auditSheet.columns = [
        { header: "Receipt Number", key: "receipt" },
        { header: "Sale ID", key: "id" },
        { header: "Branch ID", key: "branch" },
        { header: "Staff ID", key: "staff_id" },
        { header: "Customer Phone", key: "phone" },
        { header: "Product Lines", key: "item_lines" },
        { header: "Tax (GHS)", key: "tax" },
        { header: "Sale Status", key: "status" },
        { header: "Voided?", key: "voided" },
        { header: "Void Reason", key: "reason" },
        { header: "Voided By", key: "voided_by" },
        { header: "Voided At", key: "voided_at" },
      ];

      const byStaff = new Map();
      let activeDiscount = 0;
      let voidedDiscount = 0;
      let activeGross = 0;
      let activeCount = 0;
      let voidedCount = 0;
      let largestActiveDiscount = 0;

      for (const sale of sales) {
        const items = saleItemsById.get(Number(sale.id)) || [];
        const discount = Number(sale.discount_amount || 0);
        const subtotal = Number(sale.subtotal || 0);
        const voided = isVoidedSale(sale);
        if (voided) {
          voidedDiscount += discount;
          voidedCount += 1;
        } else {
          activeCount += 1;
          activeDiscount += discount;
          activeGross += subtotal;
          largestActiveDiscount = Math.max(largestActiveDiscount, discount);
        }

        const staffKey = sale.staff_id || "Unknown";
        const member = byStaff.get(staffKey) || {
          name: sale.staff_name || "Unknown", count: 0,
          discount: 0, maxDiscount: 0, voidedCount: 0,
        };
        if (voided) {
          member.voidedCount += 1;
        } else {
          member.count += 1;
          member.discount += discount;
          member.maxDiscount = Math.max(member.maxDiscount, discount);
        }
        byStaff.set(staffKey, member);

        overview.addRow({
          receipt: safe(sale.receipt_number),
          date: formatDateTime(sale.created_at),
          staff: safe(sale.staff_name),
          products: describeSaleItems(items),
          units: items.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
          discount,
          subtotal,
          total: Number(sale.total || 0),
          customer: safe(sale.customer_name),
          payment: safe(sale.payment_type),
          paid: Number(sale.amount_paid || 0),
          balance: Number(sale.balance || 0),
          status: safe(sale.sale_status),
          voided: voided ? "YES" : "NO",
        });
        auditSheet.addRow({
          receipt: safe(sale.receipt_number),
          id: sale.id,
          branch: sale.branch_id,
          staff_id: sale.staff_id,
          phone: safe(sale.customer_phone),
          item_lines: items.length,
          tax: Number(sale.tax_amount || 0),
          status: safe(sale.sale_status),
          voided: voided ? "YES" : "NO",
          reason: safe(sale.void_reason),
          voided_by: safe(sale.voided_by_name),
          voided_at: formatDateTime(sale.voided_at),
        });
      }

      const summary = workbook.addWorksheet("Investigation Summary");
      summary.columns = [
        { header: "Metric", key: "metric" },
        { header: "Value", key: "value" },
      ];
      [
        ["Selected Branch ID", branchId],
        ["From", from || "All available history"],
        ["To", to || "All available history"],
        ["All discounted sales (including voided)", sales.length],
        ["Active discounted sales", activeCount],
        ["Voided or cancelled discounted sales", voidedCount],
        ["Original amount of active discounted sales (GHS)", activeGross],
        ["Total active discount amount (GHS)", activeDiscount],
        ["Largest single active discount (GHS)", largestActiveDiscount],
        ["Voided or cancelled discount amount (GHS) - excluded from active", voidedDiscount],
        ["Price interpretation", "Sale-level discount; historical item prices are before discount."],
        ["Item review", "Every purchased product is listed on the Purchased Items worksheet."],
      ].forEach(([metric, value]) => summary.addRow({ metric, value }));

      const staffSheet = workbook.addWorksheet("Staff Breakdown");
      staffSheet.columns = [
        { header: "Staff ID", key: "id" },
        { header: "Staff Member", key: "name" },
        { header: "Active Sales Count", key: "count" },
        { header: "Total Discount Amount (GHS)", key: "discount" },
        { header: "Largest Single Discount (GHS)", key: "maxDiscount" },
        { header: "Voided Sales Count", key: "voidedCount" },
      ];
      for (const [id, member] of byStaff) {
        staffSheet.addRow({ id, ...member, name: safe(member.name) });
      }

      for (const sheet of [overview, itemsSheet, auditSheet, summary, staffSheet]) {
        styleWorksheet(sheet);
      }

      console.info("Discount audit export", {
        userId: req.user?.id, branchId, from, to, count: sales.length,
      });
      return sendStoreWorkbook(req, res, workbook, "discount-audit");
    } catch (error) {
      console.error("Discount audit export failed:", error);
      return res.status(500).json({
        status: "error",
        message: "Could not prepare discount audit export.",
      });
    }
  }
);

// GET /api/exports/sales
router.get(
  "/sales",
  requireAuth,
  requireRole("admin", "manager", "auditor"),
  async (req, res) => {
    try {
      const branchId = getBranchId(req);
      const from = cleanText(req.query.from);
      const to = cleanText(req.query.to);

      const params = [branchId];
      const dateFilter = buildDateFilter("s", "created_at", from, to, params);

      const [originalSales] = await pool.query(
        `SELECT
          s.id,
          s.branch_id,
          s.receipt_number,
          s.subtotal,
          s.discount_amount,
          s.tax_amount,
          s.total,
          s.payment_type,
          s.amount_paid,
          COALESCE((SELECT SUM(spa.amount) FROM sale_payment_allocations spa WHERE spa.sale_id = s.id AND spa.payment_channel = 'cash'), 0) AS cash_received,
          COALESCE((SELECT SUM(spa.amount) FROM sale_payment_allocations spa WHERE spa.sale_id = s.id AND spa.payment_channel = 'momo'), 0) AS momo_received,
          COALESCE((SELECT SUM(spa.amount) FROM sale_payment_allocations spa WHERE spa.sale_id = s.id AND spa.payment_channel = 'bank'), 0) AS bank_received,
          COALESCE((SELECT SUM(spa.amount) FROM sale_payment_allocations spa WHERE spa.sale_id = s.id AND spa.payment_channel = 'other'), 0) AS other_received,
          s.balance,
          s.sale_status,
          s.is_voided,
          s.void_reason,
          s.voided_at,
          s.created_at,
          s.customer_name,
          s.customer_phone,
          u.full_name AS staff_name,
          vu.full_name AS voided_by_name
         FROM sales s
         LEFT JOIN users u ON s.staff_id = u.id
         LEFT JOIN users vu ON s.voided_by = vu.id
         WHERE s.branch_id = ?
         ${dateFilter}
         ORDER BY s.created_at DESC`,
        params
      );

      const {enrichReceipts,loadReturnRows,periodNet}=require("../services/salesReturnReportingService");
      const sales=await enrichReceipts(pool,branchId,originalSales,{to});
      const periodReturns=await loadReturnRows(pool,branchId,{from,to});
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 System";
      workbook.created = new Date();

      const worksheet = workbook.addWorksheet("Sales");

      worksheet.columns = [
        { header: "Receipt Number", key: "receipt_number" },
        { header: "Customer", key: "customer_name" },
        { header: "Phone", key: "customer_phone" },
        { header: "Staff", key: "staff_name" },
        { header: "Subtotal / Before Discount", key: "subtotal" },
        { header: "Discount", key: "discount_amount" },
        { header: "VAT", key: "tax_amount" },
        { header: "Original Invoice Total", key: "total" },
        {header:"Returned Units (through end date)",key:"returned_quantity"},
        {header:"Recorded Refunds (through end date)",key:"recorded_refunds"},
        {header:"Estimated Returned Merchandise Value",key:"estimated_return_value"},
        {header:"Net Invoice After Refunds",key:"net_sales_after_refunds"},
        {header:"Estimated Retained Merchandise Value",key:"net_merchandise_sales"},
        { header: "Payment Type", key: "payment_type" },
        { header: "Amount Paid", key: "amount_paid" },
        { header: "Cash Received", key: "cash_received" },
        { header: "MoMo Received", key: "momo_received" },
        { header: "Bank Received", key: "bank_received" },
        { header: "Other / Unallocated", key: "other_received" },
        { header: "Balance", key: "balance" },
        { header: "Sale Status", key: "sale_status" },
        { header: "Voided?", key: "voided_text" },
        { header: "Original Non-voided Invoice Total", key: "valid_total" },
        { header: "Valid Discount", key: "valid_discount" },
        { header: "Valid Amount Paid", key: "valid_amount_paid" },
        { header: "Valid Balance", key: "valid_balance" },
        { header: "Void Reason", key: "void_reason" },
        { header: "Voided By", key: "voided_by_name" },
        { header: "Voided At", key: "voided_at" },
        { header: "Date", key: "created_at" },
      ];

      sales.forEach((sale) => {
        const voided = isVoidedSale(sale);

        worksheet.addRow({
          receipt_number: sale.receipt_number,
          customer_name: sale.customer_name || "Walk-in Customer",
          customer_phone: sale.customer_phone || "",
          staff_name: sale.staff_name || "",
          subtotal: Number(sale.subtotal || 0),
          discount_amount: Number(sale.discount_amount || 0),
          tax_amount: Number(sale.tax_amount || 0),
          total: Number(sale.total || 0),
          payment_type: sale.payment_type,
          amount_paid: Number(sale.amount_paid || 0),
          cash_received: Number(sale.cash_received || 0),
          momo_received: Number(sale.momo_received || 0),
          bank_received: Number(sale.bank_received || 0),
          other_received: Number(sale.other_received || 0),
          balance: Number(sale.balance || 0),
          sale_status: sale.sale_status,
          voided_text: voided ? "Yes" : "No",
          returned_quantity:sale.returned_quantity,
          recorded_refunds:sale.recorded_refunds,
          estimated_return_value:sale.unvalued_return_count?"Not evidenced":sale.estimated_return_value,
          net_sales_after_refunds:sale.net_sales_after_refunds,
          net_merchandise_sales:sale.net_merchandise_sales??"Not evidenced",
          valid_total: voided ? 0 : Number(sale.total || 0),
          valid_discount: voided ? 0 : Number(sale.discount_amount || 0),
          valid_amount_paid: voided ? 0 : Number(sale.amount_paid || 0),
          valid_balance: voided ? 0 : Number(sale.balance || 0),
          void_reason: sale.void_reason || "",
          voided_by_name: sale.voided_by_name || "",
          voided_at: formatDateTime(sale.voided_at),
          created_at: formatDateTime(sale.created_at),
        });
      });

      const summaryWorksheet = workbook.addWorksheet("Sales Summary");

      const validSales = sales.filter((sale) => !isVoidedSale(sale));
      const voidedSales = sales.filter((sale) => isVoidedSale(sale));

      const validBeforeDiscount = validSales.reduce(
        (sum, sale) => sum + Number(sale.subtotal || 0),
        0
      );

      const validDiscount = validSales.reduce(
        (sum, sale) => sum + Number(sale.discount_amount || 0),
        0
      );

      const validTax = validSales.reduce(
        (sum, sale) => sum + Number(sale.tax_amount || 0),
        0
      );

      const validTotal = validSales.reduce(
        (sum, sale) => sum + Number(sale.total || 0),
        0
      );

      const validAmountPaid = validSales.reduce(
        (sum, sale) => sum + Number(sale.amount_paid || 0),
        0
      );

      const validBalance = validSales.reduce(
        (sum, sale) => sum + Number(sale.balance || 0),
        0
      );

      summaryWorksheet.columns = [
        { header: "Metric", key: "metric" },
        { header: "Value", key: "value" },
      ];

      summaryWorksheet.addRow({
        metric: "Total sales exported",
        value: sales.length,
      });

      summaryWorksheet.addRow({
        metric: "Valid completed sales",
        value: validSales.length,
      });

      summaryWorksheet.addRow({
        metric: "Voided / Cancelled sales",
        value: voidedSales.length,
      });

      summaryWorksheet.addRow({
        metric: "Valid before discount",
        value: validBeforeDiscount,
      });

      summaryWorksheet.addRow({
        metric: "Valid discount",
        value: validDiscount,
      });

      summaryWorksheet.addRow({
        metric: "Valid VAT",
        value: validTax,
      });

      summaryWorksheet.addRow({
        metric: "Original non-voided invoice total in period",
        value: validTotal,
      });
      const net=periodNet(validTotal,periodReturns);
      for(const [metric,value] of [["Returned units in period",net.returned_quantity],["Recorded refunds in period",net.recorded_refunds],["Net sales after recorded refunds",net.net_sales_after_refunds],["Estimated returned merchandise value in period",net.unvalued_return_count?"Not evidenced":net.estimated_return_value],["Estimated net merchandise sales in period",net.net_merchandise_sales??"Not evidenced"],["Stock-only returned units (no automatic credit)",net.stock_only_quantity],["Return date basis","Summary reverses returns on their recorded return date, including returns of earlier invoices. Receipt rows show cumulative returns through report end. Original receipts, tax and debt remain unchanged."]])summaryWorksheet.addRow({metric,value});

      summaryWorksheet.addRow({
        metric: "Valid amount paid",
        value: validAmountPaid,
      });

      summaryWorksheet.addRow({
        metric: "Valid balance",
        value: validBalance,
      });

      styleWorksheet(worksheet);
      styleWorksheet(summaryWorksheet);

      return sendStoreWorkbook(req, res, workbook, "sales");
    } catch (error) {
      console.error("Export sales error:", error);

      return res.status(500).json({
        status: "error",
        message: error.message || "Something went wrong while exporting sales.",
      });
    }
  }
);

// GET /api/exports/debts
router.get(
  "/debts",
  requireAuth,
  requireRole("admin", "manager", "auditor"),
  async (req, res) => {
    try {
      const branchId = getBranchId(req);

      const [debts] = await pool.query(
        `SELECT
          d.id,
          d.branch_id,
          d.amount_owed,
          d.amount_paid,
          d.balance,
          d.status,
          d.due_date,
          d.created_at,
          d.customer_name,
          d.customer_phone,
          s.receipt_number,
          s.sale_status,
          s.is_voided
         FROM debts d
         INNER JOIN sales s
          ON d.sale_id = s.id
          AND s.branch_id = d.branch_id
         WHERE d.branch_id = ?
         AND COALESCE(s.is_voided, 0) = 0
         AND s.sale_status != 'cancelled'
         ORDER BY d.created_at DESC`,
        [branchId]
      );

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 System";
      workbook.created = new Date();

      const worksheet = workbook.addWorksheet("Debts");

      worksheet.columns = [
        { header: "Receipt Number", key: "receipt_number" },
        { header: "Customer", key: "customer_name" },
        { header: "Phone", key: "customer_phone" },
        { header: "Amount Owed", key: "amount_owed" },
        { header: "Amount Paid", key: "amount_paid" },
        { header: "Balance", key: "balance" },
        { header: "Status", key: "status" },
        { header: "Due Date", key: "due_date" },
        { header: "Created At", key: "created_at" },
      ];

      debts.forEach((debt) => {
        worksheet.addRow({
          receipt_number: debt.receipt_number || "",
          customer_name: debt.customer_name || "",
          customer_phone: debt.customer_phone || "",
          amount_owed: Number(debt.amount_owed || 0),
          amount_paid: Number(debt.amount_paid || 0),
          balance: Number(debt.balance || 0),
          status: debt.status,
          due_date: formatDate(debt.due_date),
          created_at: formatDateTime(debt.created_at),
        });
      });

      styleWorksheet(worksheet);

      return sendStoreWorkbook(req, res, workbook, "debts");
    } catch (error) {
      console.error("Export debts error:", error);

      return res.status(500).json({
        status: "error",
        message: error.message || "Something went wrong while exporting debts.",
      });
    }
  }
);

// GET /api/exports/expenses
router.get(
  "/expenses",
  requireAuth,
  requireRole("admin", "manager", "auditor"),
  async (req, res) => {
    try {
      const branchId = getBranchId(req);
      const from = cleanText(req.query.from);
      const to = cleanText(req.query.to);

      const params = [branchId];
      const dateFilter = buildDateFilter("e", "expense_date", from, to, params);

      const [expenses] = await pool.query(
        `SELECT
          e.id,
          e.branch_id,
          e.category,
          e.description,
          e.amount,
          e.payment_method,
          e.expense_date,
          e.created_at,
          u.full_name AS recorded_by_name
         FROM expenses e
         LEFT JOIN users u ON e.recorded_by = u.id
         WHERE e.branch_id = ?
         ${dateFilter}
         ORDER BY e.expense_date DESC, e.created_at DESC`,
        params
      );

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 System";
      workbook.created = new Date();

      const worksheet = workbook.addWorksheet("Expenses");

      worksheet.columns = [
        { header: "Date", key: "expense_date" },
        { header: "Category", key: "category" },
        { header: "Description", key: "description" },
        { header: "Amount", key: "amount" },
        { header: "Payment Method", key: "payment_method" },
        { header: "Recorded By", key: "recorded_by_name" },
        { header: "Created At", key: "created_at" },
      ];

      expenses.forEach((expense) => {
        worksheet.addRow({
          expense_date: formatDate(expense.expense_date),
          category: expense.category,
          description: expense.description || "",
          amount: Number(expense.amount || 0),
          payment_method: expense.payment_method || "cash",
          recorded_by_name: expense.recorded_by_name || "",
          created_at: formatDateTime(expense.created_at),
        });
      });

      styleWorksheet(worksheet);

      return sendStoreWorkbook(req, res, workbook, "expenses");
    } catch (error) {
      console.error("Export expenses error:", error);

      return res.status(500).json({
        status: "error",
        message:
          error.message || "Something went wrong while exporting expenses.",
      });
    }
  }
);

// GET /api/exports/purchases
router.get(
  "/purchases",
  requireAuth,
  requireRole("admin", "manager", "auditor"),
  async (req, res) => {
    try {
      const branchId = getBranchId(req);
      const from = cleanText(req.query.from);
      const to = cleanText(req.query.to);

      const params = [branchId];
      const dateFilter = buildDateFilter("p", "purchase_date", from, to, params);

      const [purchases] = await pool.query(
        `SELECT
          p.id,
          p.branch_id,
          p.supplier_id,
          p.invoice_number,
          p.purchase_date,
          p.total_cost,
          p.total_amount,
          p.amount_paid,
          p.balance,
          p.payment_status,
          p.notes,
          p.created_at,
          s.name AS supplier_name,
          u.full_name AS created_by_name
         FROM purchases p
         LEFT JOIN suppliers s
          ON p.supplier_id = s.id
          AND s.branch_id = p.branch_id
         LEFT JOIN users u ON p.created_by = u.id
         WHERE p.branch_id = ?
         ${dateFilter}
         ORDER BY p.purchase_date DESC, p.created_at DESC`,
        params
      );

      const purchaseIds = purchases.map((purchase) => purchase.id);

      let purchaseItems = [];
      let purchasePayments = [];

      if (purchaseIds.length > 0) {
        const placeholders = purchaseIds.map(() => "?").join(",");

        const [items] = await pool.query(
          `SELECT
            pi.id,
            pi.purchase_id,
            pi.product_id,
            pi.product_name,
            pi.quantity,
            pi.cost_price,
            pi.line_total,
            p.invoice_number,
            p.purchase_date,
            s.name AS supplier_name
           FROM purchase_items pi
           INNER JOIN purchases p ON pi.purchase_id = p.id
           LEFT JOIN suppliers s
            ON p.supplier_id = s.id
            AND s.branch_id = p.branch_id
           WHERE p.branch_id = ?
           AND pi.purchase_id IN (${placeholders})
           ORDER BY p.purchase_date DESC, pi.id ASC`,
          [branchId, ...purchaseIds]
        );

        purchaseItems = items;

        const [payments] = await pool.query(
          `SELECT
            pp.id,
            pp.branch_id,
            pp.purchase_id,
            pp.amount,
            pp.payment_method,
            pp.notes,
            pp.paid_at,
            p.invoice_number,
            p.purchase_date,
            s.name AS supplier_name,
            u.full_name AS paid_by_name
           FROM purchase_payments pp
           INNER JOIN purchases p
            ON pp.purchase_id = p.id
            AND p.branch_id = pp.branch_id
           LEFT JOIN suppliers s
            ON p.supplier_id = s.id
            AND s.branch_id = p.branch_id
           LEFT JOIN users u ON pp.paid_by = u.id
           WHERE pp.branch_id = ?
           AND pp.purchase_id IN (${placeholders})
           ORDER BY p.purchase_date DESC, pp.paid_at ASC, pp.id ASC`,
          [branchId, ...purchaseIds]
        );

        purchasePayments = payments;
      }

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 System";
      workbook.created = new Date();

      const worksheet = workbook.addWorksheet("Purchases");

      worksheet.columns = [
        { header: "Date", key: "purchase_date" },
        { header: "Supplier", key: "supplier_name" },
        { header: "Invoice Number", key: "invoice_number" },
        { header: "Total Cost", key: "total_cost" },
        { header: "Total Amount", key: "total_amount" },
        { header: "Amount Paid", key: "amount_paid" },
        { header: "Balance", key: "balance" },
        { header: "Payment Status", key: "payment_status" },
        { header: "Notes", key: "notes" },
        { header: "Recorded By", key: "created_by_name" },
        { header: "Created At", key: "created_at" },
      ];

      purchases.forEach((purchase) => {
        worksheet.addRow({
          purchase_date: formatDate(purchase.purchase_date),
          supplier_name: purchase.supplier_name || "",
          invoice_number: purchase.invoice_number || "",
          total_cost: Number(purchase.total_cost || 0),
          total_amount: Number(purchase.total_amount || 0),
          amount_paid: Number(purchase.amount_paid || 0),
          balance: Number(purchase.balance || 0),
          payment_status: purchase.payment_status || "",
          notes: purchase.notes || "",
          created_by_name: purchase.created_by_name || "",
          created_at: formatDateTime(purchase.created_at),
        });
      });

      const itemsWorksheet = workbook.addWorksheet("Purchase Items");

      itemsWorksheet.columns = [
        { header: "Purchase Date", key: "purchase_date" },
        { header: "Supplier", key: "supplier_name" },
        { header: "Invoice Number", key: "invoice_number" },
        { header: "Product", key: "product_name" },
        { header: "Quantity", key: "quantity" },
        ...(canViewProductCost(req.user) ? [{ header: "Cost Price", key: "cost_price" }] : []),
        { header: "Line Total", key: "line_total" },
      ];

      purchaseItems.forEach((item) => {
        itemsWorksheet.addRow({
          purchase_date: formatDate(item.purchase_date),
          supplier_name: item.supplier_name || "",
          invoice_number: item.invoice_number || "",
          product_name: item.product_name || "",
          quantity: Number(item.quantity || 0),
          cost_price: Number(item.cost_price || 0),
          line_total: Number(item.line_total || 0),
        });
      });

      const paymentsWorksheet = workbook.addWorksheet("Purchase Payments");

      paymentsWorksheet.columns = [
        { header: "Purchase Date", key: "purchase_date" },
        { header: "Supplier", key: "supplier_name" },
        { header: "Invoice Number", key: "invoice_number" },
        { header: "Payment Date", key: "paid_at" },
        { header: "Amount", key: "amount" },
        { header: "Payment Method", key: "payment_method" },
        { header: "Paid By", key: "paid_by_name" },
        { header: "Notes", key: "notes" },
      ];

      purchasePayments.forEach((payment) => {
        paymentsWorksheet.addRow({
          purchase_date: formatDate(payment.purchase_date),
          supplier_name: payment.supplier_name || "",
          invoice_number: payment.invoice_number || "",
          paid_at: formatDateTime(payment.paid_at),
          amount: Number(payment.amount || 0),
          payment_method: payment.payment_method || "",
          paid_by_name: payment.paid_by_name || "",
          notes: payment.notes || "",
        });
      });

      const summaryWorksheet = workbook.addWorksheet("Purchase Summary");

      const totalAmount = purchases.reduce(
        (sum, purchase) => sum + Number(purchase.total_amount || 0),
        0
      );

      const totalPaid = purchases.reduce(
        (sum, purchase) => sum + Number(purchase.amount_paid || 0),
        0
      );

      const totalBalance = purchases.reduce(
        (sum, purchase) => sum + Number(purchase.balance || 0),
        0
      );

      const totalPaymentHistory = purchasePayments.reduce(
        (sum, payment) => sum + Number(payment.amount || 0),
        0
      );

      summaryWorksheet.columns = [
        { header: "Metric", key: "metric" },
        { header: "Value", key: "value" },
      ];

      summaryWorksheet.addRow({
        metric: "Purchases exported",
        value: purchases.length,
      });

      summaryWorksheet.addRow({
        metric: "Total amount",
        value: totalAmount,
      });

      summaryWorksheet.addRow({
        metric: "Total paid",
        value: totalPaid,
      });

      summaryWorksheet.addRow({
        metric: "Total balance",
        value: totalBalance,
      });

      summaryWorksheet.addRow({
        metric: "Payment history total",
        value: totalPaymentHistory,
      });

      styleWorksheet(worksheet);
      styleWorksheet(itemsWorksheet);
      styleWorksheet(paymentsWorksheet);
      styleWorksheet(summaryWorksheet);

      return sendStoreWorkbook(req, res, workbook, "purchases");
    } catch (error) {
      console.error("Export purchases error:", error);

      return res.status(500).json({
        status: "error",
        message:
          error.message || "Something went wrong while exporting purchases.",
      });
    }
  }
);

// GET /api/exports/returns
router.get(
  "/returns",
  requireAuth,
  requireRole("admin", "manager", "auditor"),
  async (req, res) => {
    try {
      const branchId = getBranchId(req);
      const from = cleanText(req.query.from);
      const to = cleanText(req.query.to);

      const params = [branchId];
      const dateFilter = buildDateFilter("r", "returned_at", from, to, params);

      const [returns] = await pool.query(
        `SELECT
          r.id,
          r.branch_id,
          r.quantity,
          r.reason,
          r.return_type,
          r.refund_amount,
          r.refund_method,
          r.refund_reference,
          r.returned_at,
          r.approved_at,
          s.receipt_number,
          COALESCE(s.customer_name, c.name) AS customer_name,
          COALESCE(s.customer_phone, c.phone) AS customer_phone,
          p.name AS product_name,
          returned_user.full_name AS returned_by_name,
          approved_user.full_name AS approved_by_name
         FROM returns r
         LEFT JOIN sales s
          ON r.sale_id = s.id
          AND s.branch_id = r.branch_id
         LEFT JOIN customers c
          ON s.customer_id = c.id
          AND c.branch_id = r.branch_id
         LEFT JOIN products p
          ON r.product_id = p.id
          AND p.branch_id = r.branch_id
         LEFT JOIN users returned_user
          ON r.returned_by = returned_user.id
         LEFT JOIN users approved_user
          ON r.approved_by = approved_user.id
         WHERE r.branch_id = ?
         ${dateFilter}
         ORDER BY r.returned_at DESC, r.id DESC`,
        params
      );

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 System";
      workbook.created = new Date();

      const summaryWorksheet = workbook.addWorksheet("Returns Summary");
      summaryWorksheet.columns = [
        { header: "Metric", key: "metric" },
        { header: "Value", key: "value" },
      ];

      const totalQuantity = returns.reduce(
        (sum, returnItem) => sum + Number(returnItem.quantity || 0),
        0
      );
      const totalRefunded = returns.reduce(
        (sum, returnItem) => sum + Number(returnItem.refund_amount || 0),
        0
      );
      const refundCount = returns.filter(
        (returnItem) => String(returnItem.return_type || "") === "refund"
      ).length;

      [
        ["Return records", returns.length],
        ["Quantity returned", totalQuantity],
        ["Financial refund records", refundCount],
        ["Total refunded", totalRefunded],
        [
          "Cash refunds",
          returns
            .filter((returnItem) => returnItem.refund_method === "cash")
            .reduce(
              (sum, returnItem) => sum + Number(returnItem.refund_amount || 0),
              0
            ),
        ],
        [
          "Mobile Money refunds",
          returns
            .filter((returnItem) => returnItem.refund_method === "momo")
            .reduce(
              (sum, returnItem) => sum + Number(returnItem.refund_amount || 0),
              0
            ),
        ],
        [
          "Bank refunds",
          returns
            .filter((returnItem) => returnItem.refund_method === "bank")
            .reduce(
              (sum, returnItem) => sum + Number(returnItem.refund_amount || 0),
              0
            ),
        ],
        [
          "Other refunds",
          returns
            .filter((returnItem) => returnItem.refund_method === "other")
            .reduce(
              (sum, returnItem) => sum + Number(returnItem.refund_amount || 0),
              0
            ),
        ],
      ].forEach(([metric, value]) => {
        summaryWorksheet.addRow({ metric, value });
      });
      summaryWorksheet.getColumn("B").numFmt = "#,##0.00";
      styleWorksheet(summaryWorksheet);

      const worksheet = workbook.addWorksheet("Returns Detail");

      worksheet.columns = [
        { header: "Date", key: "returned_at" },
        { header: "Receipt Number", key: "receipt_number" },
        { header: "Customer", key: "customer_name" },
        { header: "Phone", key: "customer_phone" },
        { header: "Product", key: "product_name" },
        { header: "Quantity", key: "quantity" },
        { header: "Outcome", key: "return_type" },
        { header: "Refund Amount", key: "refund_amount" },
        { header: "Refund Channel", key: "refund_method" },
        { header: "Refund Reference", key: "refund_reference" },
        { header: "Recorded By", key: "returned_by_name" },
        { header: "Approved By", key: "approved_by_name" },
        { header: "Approved At", key: "approved_at" },
        { header: "Reason", key: "reason" },
      ];

      returns.forEach((returnItem) => {
        worksheet.addRow({
          returned_at: formatDateTime(returnItem.returned_at),
          receipt_number: returnItem.receipt_number || "",
          customer_name: returnItem.customer_name || "",
          customer_phone: returnItem.customer_phone || "",
          product_name: returnItem.product_name || "",
          quantity: Number(returnItem.quantity || 0),
          return_type: String(returnItem.return_type || "stock_only")
            .replaceAll("_", " "),
          refund_amount: Number(returnItem.refund_amount || 0),
          refund_method: String(returnItem.refund_method || "none").toUpperCase(),
          refund_reference: returnItem.refund_reference || "",
          returned_by_name: returnItem.returned_by_name || "System",
          approved_by_name: returnItem.approved_by_name || "",
          approved_at: formatDateTime(returnItem.approved_at),
          reason: returnItem.reason || "",
        });
      });

      worksheet.getColumn("H").numFmt = "#,##0.00";
      styleWorksheet(worksheet);

      return sendStoreWorkbook(req, res, workbook, "returns");
    } catch (error) {
      console.error("Export returns error:", error);

      return res.status(500).json({
        status: "error",
        message:
          error.message || "Something went wrong while exporting returns.",
      });
    }
  }
);


// GET /api/exports/stock-transfers
router.get(
  "/stock-transfers",
  requireAuth,
  requireRole("admin", "manager", "auditor"),
  async (req, res) => {
    try {
      const branchId = getBranchId(req);
      const from = cleanText(req.query.from);
      const to = cleanText(req.query.to);

      const transferParams = [branchId, branchId];
      const transferDateFilter = buildDateFilter(
        "st",
        "created_at",
        from,
        to,
        transferParams
      );

      const [transfers] = await pool.query(
        `SELECT
          st.id,
          st.transfer_number,
          st.from_branch_id,
          st.to_branch_id,
          st.status,
          st.request_note,
          st.approval_note AS approve_note,
          st.dispatch_note,
          st.receive_note,
          st.cancel_note,
          st.reject_note,
          st.requested_at,
          st.approved_at,
          st.dispatched_at,
          st.received_at,
          st.cancelled_at,
          st.rejected_at,
          st.created_at,

          fb.code AS from_branch_code,
          fb.name AS from_branch_name,
          fb.location AS from_branch_location,

          tb.code AS to_branch_code,
          tb.name AS to_branch_name,
          tb.location AS to_branch_location,

          rb.full_name AS requested_by_name,
          ab.full_name AS approved_by_name,
          db.full_name AS dispatched_by_name,
          rcb.full_name AS received_by_name,
          cb.full_name AS cancelled_by_name,
          rjb.full_name AS rejected_by_name,

          COUNT(sti.id) AS item_count,
          COALESCE(SUM(sti.requested_quantity), 0) AS total_requested_quantity,
          COALESCE(SUM(sti.dispatched_quantity), 0) AS total_dispatched_quantity,
          COALESCE(SUM(sti.received_quantity), 0) AS total_received_quantity

         FROM stock_transfers st
         LEFT JOIN branches fb ON fb.id = st.from_branch_id
         LEFT JOIN branches tb ON tb.id = st.to_branch_id
         LEFT JOIN users rb ON rb.id = st.requested_by
         LEFT JOIN users ab ON ab.id = st.approved_by
         LEFT JOIN users db ON db.id = st.dispatched_by
         LEFT JOIN users rcb ON rcb.id = st.received_by
         LEFT JOIN users cb ON cb.id = st.cancelled_by
         LEFT JOIN users rjb ON rjb.id = st.rejected_by
         LEFT JOIN stock_transfer_items sti ON sti.transfer_id = st.id

         WHERE (st.from_branch_id = ? OR st.to_branch_id = ?)
         ${transferDateFilter}

         GROUP BY
          st.id,
          st.transfer_number,
          st.from_branch_id,
          st.to_branch_id,
          st.status,
          st.request_note,
          st.approval_note,
          st.dispatch_note,
          st.receive_note,
          st.cancel_note,
          st.reject_note,
          st.requested_at,
          st.approved_at,
          st.dispatched_at,
          st.received_at,
          st.cancelled_at,
          st.rejected_at,
          st.created_at,
          fb.code,
          fb.name,
          fb.location,
          tb.code,
          tb.name,
          tb.location,
          rb.full_name,
          ab.full_name,
          db.full_name,
          rcb.full_name,
          cb.full_name,
          rjb.full_name

         ORDER BY st.created_at DESC, st.id DESC`,
        transferParams
      );

      const transferIds = transfers.map((transfer) => transfer.id);

      let transferItems = [];

      if (transferIds.length > 0) {
        const placeholders = transferIds.map(() => "?").join(",");

        const [items] = await pool.query(
          `SELECT
            sti.id,
            sti.transfer_id,
            sti.source_product_id,
            sti.destination_product_id,
            sti.product_name,
            sti.barcode,
            sti.category,
            sti.size,
            sti.requested_quantity,
            sti.dispatched_quantity,
            sti.received_quantity,
            sti.source_quantity_before,
            sti.source_quantity_after,
            sti.destination_quantity_before,
            sti.destination_quantity_after,
            sti.item_note,

            st.transfer_number,
            st.status,
            st.created_at,

            fb.code AS from_branch_code,
            fb.name AS from_branch_name,

            tb.code AS to_branch_code,
            tb.name AS to_branch_name

           FROM stock_transfer_items sti
           INNER JOIN stock_transfers st ON st.id = sti.transfer_id
           LEFT JOIN branches fb ON fb.id = st.from_branch_id
           LEFT JOIN branches tb ON tb.id = st.to_branch_id

           WHERE sti.transfer_id IN (${placeholders})
           AND (st.from_branch_id = ? OR st.to_branch_id = ?)

           ORDER BY st.created_at DESC, sti.id ASC`,
          [...transferIds, branchId, branchId]
        );

        transferItems = items;
      }

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 System";
      workbook.created = new Date();

      const transfersWorksheet = workbook.addWorksheet("Stock Transfers");

      transfersWorksheet.columns = [
        { header: "Transfer Number", key: "transfer_number" },
        { header: "Direction", key: "direction" },
        { header: "From Store", key: "from_store" },
        { header: "To Store", key: "to_store" },
        { header: "Status", key: "status" },
        { header: "Item Count", key: "item_count" },
        { header: "Requested Quantity", key: "total_requested_quantity" },
        { header: "Dispatched Quantity", key: "total_dispatched_quantity" },
        { header: "Received Quantity", key: "total_received_quantity" },
        { header: "Requested By", key: "requested_by_name" },
        { header: "Approved By", key: "approved_by_name" },
        { header: "Dispatched By", key: "dispatched_by_name" },
        { header: "Received By", key: "received_by_name" },
        { header: "Cancelled By", key: "cancelled_by_name" },
        { header: "Rejected By", key: "rejected_by_name" },
        { header: "Request Note", key: "request_note" },
        { header: "Approve Note", key: "approve_note" },
        { header: "Dispatch Note", key: "dispatch_note" },
        { header: "Receive Note", key: "receive_note" },
        { header: "Cancel Note", key: "cancel_note" },
        { header: "Reject Note", key: "reject_note" },
        { header: "Requested At", key: "requested_at" },
        { header: "Approved At", key: "approved_at" },
        { header: "Dispatched At", key: "dispatched_at" },
        { header: "Received At", key: "received_at" },
        { header: "Cancelled At", key: "cancelled_at" },
        { header: "Rejected At", key: "rejected_at" },
        { header: "Created At", key: "created_at" },
      ];

      transfers.forEach((transfer) => {
        let direction = "Related";

        if (Number(transfer.from_branch_id) === Number(branchId)) {
          direction = "Transfer Out";
        }

        if (Number(transfer.to_branch_id) === Number(branchId)) {
          direction = "Transfer In";
        }

        transfersWorksheet.addRow({
          transfer_number: transfer.transfer_number || "",
          direction,
          from_store: `${transfer.from_branch_code || ""} - ${
            transfer.from_branch_name || ""
          }`,
          to_store: `${transfer.to_branch_code || ""} - ${
            transfer.to_branch_name || ""
          }`,
          status: transfer.status || "",
          item_count: Number(transfer.item_count || 0),
          total_requested_quantity: Number(
            transfer.total_requested_quantity || 0
          ),
          total_dispatched_quantity: Number(
            transfer.total_dispatched_quantity || 0
          ),
          total_received_quantity: Number(
            transfer.total_received_quantity || 0
          ),
          requested_by_name: transfer.requested_by_name || "",
          approved_by_name: transfer.approved_by_name || "",
          dispatched_by_name: transfer.dispatched_by_name || "",
          received_by_name: transfer.received_by_name || "",
          cancelled_by_name: transfer.cancelled_by_name || "",
          rejected_by_name: transfer.rejected_by_name || "",
          request_note: transfer.request_note || "",
          approve_note: transfer.approve_note || "",
          dispatch_note: transfer.dispatch_note || "",
          receive_note: transfer.receive_note || "",
          cancel_note: transfer.cancel_note || "",
          reject_note: transfer.reject_note || "",
          requested_at: formatDateTime(transfer.requested_at),
          approved_at: formatDateTime(transfer.approved_at),
          dispatched_at: formatDateTime(transfer.dispatched_at),
          received_at: formatDateTime(transfer.received_at),
          cancelled_at: formatDateTime(transfer.cancelled_at),
          rejected_at: formatDateTime(transfer.rejected_at),
          created_at: formatDateTime(transfer.created_at),
        });
      });

      const itemsWorksheet = workbook.addWorksheet("Transfer Items");

      itemsWorksheet.columns = [
        { header: "Transfer Number", key: "transfer_number" },
        { header: "Status", key: "status" },
        { header: "From Store", key: "from_store" },
        { header: "To Store", key: "to_store" },
        { header: "Product", key: "product_name" },
        { header: "Category", key: "category" },
        { header: "Size", key: "size" },
        { header: "Barcode", key: "barcode" },
        { header: "Requested Quantity", key: "requested_quantity" },
        { header: "Dispatched Quantity", key: "dispatched_quantity" },
        { header: "Received Quantity", key: "received_quantity" },
        { header: "Source Qty Before", key: "source_quantity_before" },
        { header: "Source Qty After", key: "source_quantity_after" },
        {
          header: "Destination Qty Before",
          key: "destination_quantity_before",
        },
        { header: "Destination Qty After", key: "destination_quantity_after" },
        { header: "Item Note", key: "item_note" },
        { header: "Created At", key: "created_at" },
      ];

      transferItems.forEach((item) => {
        itemsWorksheet.addRow({
          transfer_number: item.transfer_number || "",
          status: item.status || "",
          from_store: `${item.from_branch_code || ""} - ${
            item.from_branch_name || ""
          }`,
          to_store: `${item.to_branch_code || ""} - ${
            item.to_branch_name || ""
          }`,
          product_name: item.product_name || "",
          category: item.category || "",
          size: item.size || "",
          barcode: item.barcode || "",
          requested_quantity: Number(item.requested_quantity || 0),
          dispatched_quantity: Number(item.dispatched_quantity || 0),
          received_quantity: Number(item.received_quantity || 0),
          source_quantity_before:
            item.source_quantity_before === null ||
            item.source_quantity_before === undefined
              ? ""
              : Number(item.source_quantity_before || 0),
          source_quantity_after:
            item.source_quantity_after === null ||
            item.source_quantity_after === undefined
              ? ""
              : Number(item.source_quantity_after || 0),
          destination_quantity_before:
            item.destination_quantity_before === null ||
            item.destination_quantity_before === undefined
              ? ""
              : Number(item.destination_quantity_before || 0),
          destination_quantity_after:
            item.destination_quantity_after === null ||
            item.destination_quantity_after === undefined
              ? ""
              : Number(item.destination_quantity_after || 0),
          item_note: item.item_note || "",
          created_at: formatDateTime(item.created_at),
        });
      });

      const summaryWorksheet = workbook.addWorksheet("Transfer Summary");

      const transfersOut = transfers.filter(
        (transfer) => Number(transfer.from_branch_id) === Number(branchId)
      );

      const transfersIn = transfers.filter(
        (transfer) => Number(transfer.to_branch_id) === Number(branchId)
      );

      const requestedTransfers = transfers.filter(
        (transfer) => transfer.status === "requested"
      );

      const approvedTransfers = transfers.filter(
        (transfer) => transfer.status === "approved"
      );

      const dispatchedTransfers = transfers.filter(
        (transfer) => transfer.status === "dispatched"
      );

      const receivedTransfers = transfers.filter(
        (transfer) => transfer.status === "received"
      );

      const cancelledTransfers = transfers.filter(
        (transfer) => transfer.status === "cancelled"
      );

      const rejectedTransfers = transfers.filter(
        (transfer) => transfer.status === "rejected"
      );

      const totalQtyOut = transfersOut.reduce(
        (sum, transfer) =>
          sum + Number(transfer.total_dispatched_quantity || 0),
        0
      );

      const totalQtyIn = transfersIn.reduce(
        (sum, transfer) => sum + Number(transfer.total_received_quantity || 0),
        0
      );

      summaryWorksheet.columns = [
        { header: "Metric", key: "metric" },
        { header: "Value", key: "value" },
      ];

      summaryWorksheet.addRow({
        metric: "Transfers exported",
        value: transfers.length,
      });

      summaryWorksheet.addRow({
        metric: "Transfer out records",
        value: transfersOut.length,
      });

      summaryWorksheet.addRow({
        metric: "Transfer in records",
        value: transfersIn.length,
      });

      summaryWorksheet.addRow({
        metric: "Requested transfers",
        value: requestedTransfers.length,
      });

      summaryWorksheet.addRow({
        metric: "Approved transfers",
        value: approvedTransfers.length,
      });

      summaryWorksheet.addRow({
        metric: "Dispatched transfers",
        value: dispatchedTransfers.length,
      });

      summaryWorksheet.addRow({
        metric: "Received transfers",
        value: receivedTransfers.length,
      });

      summaryWorksheet.addRow({
        metric: "Cancelled transfers",
        value: cancelledTransfers.length,
      });

      summaryWorksheet.addRow({
        metric: "Rejected transfers",
        value: rejectedTransfers.length,
      });

      summaryWorksheet.addRow({
        metric: "Total quantity transferred out",
        value: totalQtyOut,
      });

      summaryWorksheet.addRow({
        metric: "Total quantity received in",
        value: totalQtyIn,
      });

      styleWorksheet(transfersWorksheet);
      styleWorksheet(itemsWorksheet);
      styleWorksheet(summaryWorksheet);

      return sendStoreWorkbook(req, res, workbook, "stock-transfers");
    } catch (error) {
      console.error("Export stock transfers error:", error);

      return res.status(500).json({
        status: "error",
        message:
          error.message ||
          "Something went wrong while exporting stock transfers.",
      });
    }
  }
);


// GET /api/exports/stock-ledger
router.get(
  "/stock-ledger",
  requireAuth,
  requireRole("admin", "manager", "auditor"),
  async (req, res) => {
    try {
      const branchId = getBranchId(req);
      const from = cleanText(req.query.from);
      const to = cleanText(req.query.to);
      const warnings = [];

      const {excludeEnginesMotorbikes,isEngineOrMotorbike}=require("../services/productReportingScope");
      const excluded=excludeEnginesMotorbikes(req.query.exclude_engines_motorbikes);
      const [allProducts] = await pool.query(
        `SELECT
          id,
          branch_id,
          name,
          size,
          category,
          barcode,
          quantity,
          low_stock_threshold,
          is_active,
          created_at
         FROM products
         WHERE branch_id = ?
         AND is_active = TRUE
         ORDER BY name ASC`,
        [branchId]
      );

      const products=excluded?allProducts.filter(p=>!isEngineOrMotorbike(p)):allProducts;
      const productMap = new Map();
      const productNameMap = new Map();
      const ledgerMap = new Map();

      products.forEach((product) => {
        const cleanProduct = {
          id: product.id,
          branch_id: product.branch_id,
          name: product.name || "",
          size: product.size || "",
          category: product.category || "",
          barcode: product.barcode || "",
          quantity: toLedgerNumber(product.quantity),
          low_stock_threshold: toLedgerNumber(product.low_stock_threshold),
          created_at: product.created_at,
        };

        productMap.set(Number(product.id), cleanProduct);
        ledgerMap.set(Number(product.id), []);

        const nameKey = getProductNameKey(product.name);

        if (nameKey && !productNameMap.has(nameKey)) {
          productNameMap.set(nameKey, Number(product.id));
        }
      });

      function findProductByName(productName) {
        const productId = productNameMap.get(getProductNameKey(productName));

        if (!productId) {
          return null;
        }

        return productMap.get(productId) || null;
      }

      function addLedgerEntry(productId, entry) {
        const numericProductId = Number(productId);
        const product = productMap.get(numericProductId);

        if (!product || !ledgerMap.has(numericProductId)) {
          return;
        }

        ledgerMap.get(numericProductId).push(
          createLedgerEntry({
            ...entry,
            product_id: numericProductId,
            product_name: product.name,
            product_size: product.size,
            product_category: product.category,
            product_barcode: product.barcode,
          })
        );
      }

      const adjustments = await safeExportQuery(
        "Stock adjustments",
        `SELECT
          sa.id,
          sa.product_id,
          sa.adjustment_type,
          sa.quantity,
          sa.old_quantity,
          sa.new_quantity,
          sa.reason,
          sa.adjusted_at,
          u.full_name AS adjusted_by_name
         FROM stock_adjustments sa
         LEFT JOIN users u ON sa.adjusted_by = u.id
         WHERE sa.branch_id = ?
         ORDER BY sa.adjusted_at ASC, sa.id ASC`,
        [branchId],
        warnings
      );

      adjustments.forEach((adjustment) => {
        const productId = Number(adjustment.product_id);
        const oldQuantity = toLedgerNumber(adjustment.old_quantity);
        const newQuantity = toLedgerNumber(adjustment.new_quantity);
        const changeQuantity = newQuantity - oldQuantity;

        addLedgerEntry(productId, {
          date: adjustment.adjusted_at,
          movement_type: `Stock Adjustment - ${adjustment.adjustment_type || ""}`,
          reference: `ADJ-${adjustment.id}`,
          details: adjustment.reason || "",
          change_quantity: changeQuantity,
          quantity_before: oldQuantity,
          quantity_after: newQuantity,
          recorded_by: adjustment.adjusted_by_name || "",
          source: "stock_adjustments",
          sort_id: adjustment.id,
        });
      });

      const sales = await safeExportQuery(
        "Sales movement",
        `SELECT
          si.id,
          si.sale_id,
          si.product_name,
          si.quantity,
          si.unit_price,
          si.line_total,
          s.receipt_number,
          s.customer_name,
          s.customer_phone,
          s.created_at,
          u.full_name AS staff_name
         FROM sale_items si
         INNER JOIN sales s ON si.sale_id = s.id
         LEFT JOIN users u ON s.staff_id = u.id
         WHERE s.branch_id = ?
         AND COALESCE(s.is_voided, 0) = 0
         AND COALESCE(s.sale_status, 'completed') != 'cancelled'
         ORDER BY s.created_at ASC, si.id ASC`,
        [branchId],
        warnings
      );

      sales.forEach((saleItem) => {
        const product = findProductByName(saleItem.product_name);

        if (!product) {
          return;
        }

        const quantity = toLedgerNumber(saleItem.quantity);

        addLedgerEntry(product.id, {
          date: saleItem.created_at,
          movement_type: "Sale",
          reference: saleItem.receipt_number || `SALE-${saleItem.sale_id}`,
          details: `Sold to ${
            saleItem.customer_name || saleItem.customer_phone || "Walk-in Customer"
          }`,
          change_quantity: -quantity,
          recorded_by: saleItem.staff_name || "",
          source: "sale_items",
          sort_id: saleItem.id,
        });
      });

      const purchases = await safeExportQuery(
        "Purchase movement",
        `SELECT
          pi.id,
          pi.purchase_id,
          pi.product_name,
          pi.quantity,
          pi.cost_price,
          pi.line_total,
          p.invoice_number,
          p.purchase_date,
          p.created_at,
          s.name AS supplier_name,
          u.full_name AS created_by_name
         FROM purchase_items pi
         INNER JOIN purchases p ON pi.purchase_id = p.id
         LEFT JOIN suppliers s
          ON p.supplier_id = s.id
          AND s.branch_id = p.branch_id
         LEFT JOIN users u ON p.created_by = u.id
         WHERE p.branch_id = ?
         ORDER BY p.purchase_date ASC, pi.id ASC`,
        [branchId],
        warnings
      );

      purchases.forEach((purchaseItem) => {
        const product = findProductByName(purchaseItem.product_name);

        if (!product) {
          return;
        }

        const quantity = toLedgerNumber(purchaseItem.quantity);

        addLedgerEntry(product.id, {
          date: purchaseItem.purchase_date || purchaseItem.created_at,
          movement_type: "Purchase",
          reference:
            purchaseItem.invoice_number || `PUR-${purchaseItem.purchase_id}`,
          details: `Purchased from ${purchaseItem.supplier_name || "Supplier"}`,
          change_quantity: quantity,
          recorded_by: purchaseItem.created_by_name || "",
          source: "purchase_items",
          sort_id: purchaseItem.id,
        });
      });

      const returns = await safeExportQuery(
        "Returns movement",
        `SELECT
          r.id,
          r.product_id,
          r.quantity,
          r.reason,
          r.returned_at,
          s.receipt_number,
          s.customer_name,
          s.customer_phone
         FROM returns r
         LEFT JOIN sales s
          ON r.sale_id = s.id
          AND s.branch_id = r.branch_id
         WHERE r.branch_id = ?
         ORDER BY r.returned_at ASC, r.id ASC`,
        [branchId],
        warnings
      );

      returns.forEach((returnItem) => {
        const productId = Number(returnItem.product_id);
        const quantity = toLedgerNumber(returnItem.quantity);

        addLedgerEntry(productId, {
          date: returnItem.returned_at,
          movement_type: "Return",
          reference: returnItem.receipt_number || `RET-${returnItem.id}`,
          details:
            returnItem.reason ||
            `Returned by ${
              returnItem.customer_name || returnItem.customer_phone || "Customer"
            }`,
          change_quantity: quantity,
          recorded_by: "",
          source: "returns",
          sort_id: returnItem.id,
        });
      });

      const transferOut = await safeExportQuery(
        "Transfer out movement",
        `SELECT
          sti.id,
          sti.transfer_id,
          sti.source_product_id,
          sti.dispatched_quantity,
          sti.received_quantity,
          st.transfer_number,
          st.status,
          st.dispatched_at,
          st.received_at,
          st.created_at,
          tb.code AS to_branch_code,
          tb.name AS to_branch_name,
          u.full_name AS dispatched_by_name
         FROM stock_transfer_items sti
         INNER JOIN stock_transfers st ON sti.transfer_id = st.id
         LEFT JOIN branches tb ON tb.id = st.to_branch_id
         LEFT JOIN users u ON st.dispatched_by = u.id
         WHERE st.from_branch_id = ?
         AND st.status IN ('dispatched', 'received')
         ORDER BY COALESCE(st.dispatched_at, st.created_at) ASC, sti.id ASC`,
        [branchId],
        warnings
      );

      transferOut.forEach((transferItem) => {
        const productId = Number(transferItem.source_product_id);
        const quantity =
          toLedgerNumber(transferItem.dispatched_quantity) ||
          toLedgerNumber(transferItem.received_quantity);

        addLedgerEntry(productId, {
          date: transferItem.dispatched_at || transferItem.created_at,
          movement_type: "Transfer Out",
          reference:
            transferItem.transfer_number || `TRF-${transferItem.transfer_id}`,
          details: `Transferred to ${
            transferItem.to_branch_code ||
            transferItem.to_branch_name ||
            "another store"
          }`,
          change_quantity: -quantity,
          recorded_by: transferItem.dispatched_by_name || "",
          source: "stock_transfer_items",
          sort_id: transferItem.id,
        });
      });

      const transferIn = await safeExportQuery(
        "Transfer in movement",
        `SELECT
          sti.id,
          sti.transfer_id,
          sti.destination_product_id,
          sti.dispatched_quantity,
          sti.received_quantity,
          st.transfer_number,
          st.status,
          st.dispatched_at,
          st.received_at,
          st.created_at,
          fb.code AS from_branch_code,
          fb.name AS from_branch_name,
          u.full_name AS received_by_name
         FROM stock_transfer_items sti
         INNER JOIN stock_transfers st ON sti.transfer_id = st.id
         LEFT JOIN branches fb ON fb.id = st.from_branch_id
         LEFT JOIN users u ON st.received_by = u.id
         WHERE st.to_branch_id = ?
         AND st.status = 'received'
         ORDER BY COALESCE(st.received_at, st.created_at) ASC, sti.id ASC`,
        [branchId],
        warnings
      );

      transferIn.forEach((transferItem) => {
        const productId = Number(transferItem.destination_product_id);
        const quantity =
          toLedgerNumber(transferItem.received_quantity) ||
          toLedgerNumber(transferItem.dispatched_quantity);

        addLedgerEntry(productId, {
          date: transferItem.received_at || transferItem.created_at,
          movement_type: "Transfer In",
          reference:
            transferItem.transfer_number || `TRF-${transferItem.transfer_id}`,
          details: `Received from ${
            transferItem.from_branch_code ||
            transferItem.from_branch_name ||
            "another store"
          }`,
          change_quantity: quantity,
          recorded_by: transferItem.received_by_name || "",
          source: "stock_transfer_items",
          sort_id: transferItem.id,
        });
      });

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Chalin 03 System";
      workbook.created = new Date();

      const ledgerWorksheet = workbook.addWorksheet("Stock Movement Ledger");

      ledgerWorksheet.columns = [
        { header: "Date", key: "date" },
        { header: "Product", key: "product_name" },
        { header: "Size", key: "product_size" },
        { header: "Category", key: "product_category" },
        { header: "Barcode", key: "product_barcode" },
        { header: "Movement Type", key: "movement_type" },
        { header: "Reference", key: "reference" },
        { header: "Details", key: "details" },
        { header: "Change Qty", key: "change_quantity" },
        { header: "Qty Before", key: "quantity_before" },
        { header: "Qty After", key: "quantity_after" },
        { header: "Recorded By", key: "recorded_by" },
        { header: "Source", key: "source" },
      ];

      const productSummaryWorksheet = workbook.addWorksheet("Product Summary");

      productSummaryWorksheet.columns = [
        { header: "Product", key: "product_name" },
        { header: "Size", key: "product_size" },
        { header: "Category", key: "product_category" },
        { header: "Barcode", key: "product_barcode" },
        { header: "Reconstructed Ledger Opening (All Recorded Dates)", key: "opening_quantity" },
        { header: "Purchases", key: "purchase_quantity" },
        { header: "Sales", key: "sales_quantity" },
        { header: "Returns", key: "returns_quantity" },
        { header: "Transfer In", key: "transfer_in_quantity" },
        { header: "Transfer Out", key: "transfer_out_quantity" },
        { header: "Adjustment Increase", key: "adjustment_increase_quantity" },
        { header: "Adjustment Decrease", key: "adjustment_decrease_quantity" },
        { header: "Total Added (Selected Period)", key: "total_added" },
        { header: "Total Removed (Selected Period)", key: "total_removed" },
        { header: "Net Movement (Selected Period)", key: "net_movement" },
        { header: "Current Qty (Download Date)", key: "current_quantity" },
        { header: "Movement Records", key: "movement_records" },
      ];

      const summaryWorksheet = workbook.addWorksheet("Ledger Summary");

      summaryWorksheet.columns = [
        { header: "Metric", key: "metric" },
        { header: "Value", key: "value" },
      ];

      const allExportedEntries = [];
      const productSummaries = [];

      products.forEach((product) => {
        const productId = Number(product.id);
        const productEntries = ledgerMap.get(productId) || [];

        productEntries.sort((a, b) => {
          const dateA = a.date ? new Date(a.date).getTime() : 0;
          const dateB = b.date ? new Date(b.date).getTime() : 0;

          if (dateA !== dateB) {
            return dateA - dateB;
          }

          return a.sort_id - b.sort_id;
        });

        const currentQuantity = toLedgerNumber(product.quantity);
        const totalChange = productEntries.reduce(
          (sum, entry) => sum + toLedgerNumber(entry.change_quantity),
          0
        );
        const openingQuantity = currentQuantity - totalChange;
        let runningQuantity = openingQuantity;

        const productEntriesWithRunningStock = productEntries.map((entry) => {
          const quantityBefore =
            entry.quantity_before === null
              ? runningQuantity
              : toLedgerNumber(entry.quantity_before);

          const quantityAfter =
            entry.quantity_after === null
              ? quantityBefore + toLedgerNumber(entry.change_quantity)
              : toLedgerNumber(entry.quantity_after);

          runningQuantity = quantityAfter;

          return {
            ...entry,
            quantity_before: quantityBefore,
            quantity_after: quantityAfter,
          };
        });

        const exportedProductEntries = productEntriesWithRunningStock.filter(
          (entry) => isLedgerDateInRange(entry.date, from, to)
        );

        exportedProductEntries.forEach((entry) => {
          allExportedEntries.push(entry);

          ledgerWorksheet.addRow({
            date: formatDateTime(entry.date),
            product_name: entry.product_name,
            product_size: entry.product_size,
            product_category: entry.product_category,
            product_barcode: entry.product_barcode,
            movement_type: entry.movement_type,
            reference: entry.reference,
            details: entry.details,
            change_quantity: toLedgerNumber(entry.change_quantity),
            quantity_before: toLedgerNumber(entry.quantity_before),
            quantity_after: toLedgerNumber(entry.quantity_after),
            recorded_by: entry.recorded_by,
            source: entry.source,
          });
        });

        const summaryEntries = exportedProductEntries;

        const purchaseQuantity = summaryEntries
          .filter((entry) => entry.movement_type === "Purchase")
          .reduce((sum, entry) => sum + toLedgerNumber(entry.change_quantity), 0);

        const salesQuantity = Math.abs(
          summaryEntries
            .filter((entry) => entry.movement_type === "Sale")
            .reduce((sum, entry) => sum + toLedgerNumber(entry.change_quantity), 0)
        );

        const returnsQuantity = summaryEntries
          .filter((entry) => entry.movement_type === "Return")
          .reduce((sum, entry) => sum + toLedgerNumber(entry.change_quantity), 0);

        const transferInQuantity = summaryEntries
          .filter((entry) => entry.movement_type === "Transfer In")
          .reduce((sum, entry) => sum + toLedgerNumber(entry.change_quantity), 0);

        const transferOutQuantity = Math.abs(
          summaryEntries
            .filter((entry) => entry.movement_type === "Transfer Out")
            .reduce((sum, entry) => sum + toLedgerNumber(entry.change_quantity), 0)
        );

        const adjustmentIncreaseQuantity = summaryEntries
          .filter(
            (entry) =>
              String(entry.movement_type).startsWith("Stock Adjustment") &&
              toLedgerNumber(entry.change_quantity) > 0
          )
          .reduce((sum, entry) => sum + toLedgerNumber(entry.change_quantity), 0);

        const adjustmentDecreaseQuantity = Math.abs(
          summaryEntries
            .filter(
              (entry) =>
                String(entry.movement_type).startsWith("Stock Adjustment") &&
                toLedgerNumber(entry.change_quantity) < 0
            )
            .reduce((sum, entry) => sum + toLedgerNumber(entry.change_quantity), 0)
        );

        const totalAdded = summaryEntries.reduce((sum, entry) => sum + Math.max(0, toLedgerNumber(entry.change_quantity)), 0);
        const totalRemoved = summaryEntries.reduce((sum, entry) => sum + Math.max(0, -toLedgerNumber(entry.change_quantity)), 0);
        const productSummary = {
          product_name: product.name || "",
          product_size: product.size || "",
          product_category: product.category || "",
          product_barcode: product.barcode || "",
          opening_quantity: openingQuantity,
          purchase_quantity: purchaseQuantity,
          sales_quantity: salesQuantity,
          returns_quantity: returnsQuantity,
          transfer_in_quantity: transferInQuantity,
          transfer_out_quantity: transferOutQuantity,
          adjustment_increase_quantity: adjustmentIncreaseQuantity,
          adjustment_decrease_quantity: adjustmentDecreaseQuantity,
          total_added: totalAdded,
          total_removed: totalRemoved,
          net_movement: totalAdded - totalRemoved,
          current_quantity: currentQuantity,
          movement_records: summaryEntries.length,
        };

        productSummaries.push(productSummary);

        productSummaryWorksheet.addRow(productSummary);
      });

      const totalPurchases = productSummaries.reduce(
        (sum, product) => sum + toLedgerNumber(product.purchase_quantity),
        0
      );

      const totalSales = productSummaries.reduce(
        (sum, product) => sum + toLedgerNumber(product.sales_quantity),
        0
      );

      const totalReturns = productSummaries.reduce(
        (sum, product) => sum + toLedgerNumber(product.returns_quantity),
        0
      );

      const totalTransferIn = productSummaries.reduce(
        (sum, product) => sum + toLedgerNumber(product.transfer_in_quantity),
        0
      );

      const totalTransferOut = productSummaries.reduce(
        (sum, product) => sum + toLedgerNumber(product.transfer_out_quantity),
        0
      );

      const totalAdjustmentIncrease = productSummaries.reduce(
        (sum, product) =>
          sum + toLedgerNumber(product.adjustment_increase_quantity),
        0
      );

      const totalAdjustmentDecrease = productSummaries.reduce(
        (sum, product) =>
          sum + toLedgerNumber(product.adjustment_decrease_quantity),
        0
      );

      summaryWorksheet.addRow({
        metric: "Store ID",
        value: branchId,
      });

      summaryWorksheet.addRow({
        metric: "From Date",
        value: from || "All time",
      });

      summaryWorksheet.addRow({
        metric: "To Date",
        value: to || "All time",
      });

      summaryWorksheet.addRow({
        metric: "Products exported",
        value: products.length,
      });

      summaryWorksheet.addRow({
        metric: "Ledger movement records exported",
        value: allExportedEntries.length,
      });

      summaryWorksheet.addRow({
        metric: "Total purchases quantity",
        value: totalPurchases,
      });

      summaryWorksheet.addRow({
        metric: "Total sales quantity",
        value: totalSales,
      });

      summaryWorksheet.addRow({
        metric: "Total returns quantity",
        value: totalReturns,
      });

      summaryWorksheet.addRow({
        metric: "Total transfer in quantity",
        value: totalTransferIn,
      });

      summaryWorksheet.addRow({
        metric: "Total transfer out quantity",
        value: totalTransferOut,
      });

      summaryWorksheet.addRow({
        metric: "Total adjustment increase quantity",
        value: totalAdjustmentIncrease,
      });

      summaryWorksheet.addRow({
        metric: "Total adjustment decrease quantity",
        value: totalAdjustmentDecrease,
      });

      const periodAdded = productSummaries.reduce((sum, row) => sum + row.total_added, 0);
      const periodRemoved = productSummaries.reduce((sum, row) => sum + row.total_removed, 0);
      summaryWorksheet.addRow({metric: "Total units added in selected period", value: periodAdded});
      summaryWorksheet.addRow({metric: "Total units removed in selected period", value: periodRemoved});
      summaryWorksheet.addRow({metric: "Net recorded stock movement in selected period", value: periodAdded - periodRemoved});
      summaryWorksheet.addRow({metric:"Product scope",value:excluded?"Engine and motorbike names/current categories excluded ("+(allProducts.length-products.length)+" products).":"All active products."});
      summaryWorksheet.addRow({metric: "Scope note", value: "Recorded ledger events for currently active products; current quantities are not historical closing balances."});

      if (warnings.length > 0) {
        const warningWorksheet = workbook.addWorksheet("Warnings");

        warningWorksheet.columns = [
          { header: "Warning", key: "warning" },
        ];

        warnings.forEach((warning) => {
          warningWorksheet.addRow({ warning });
        });

        styleWorksheet(warningWorksheet);
      }

      styleWorksheet(ledgerWorksheet);
      styleWorksheet(productSummaryWorksheet);
      styleWorksheet(summaryWorksheet);

      return sendStoreWorkbook(req, res, workbook, "stock-movement-ledger");
    } catch (error) {
      console.error("Export stock movement ledger error:", error);

      return res.status(500).json({
        status: "error",
        message:
          error.message ||
          "Something went wrong while exporting stock movement ledger.",
      });
    }
  }
);

module.exports = router;
