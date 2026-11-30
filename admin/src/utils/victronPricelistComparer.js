/**
 * Isolated Excel reader, comparator & XLSX exporter for Victron Energy pricelist checks.
 *
 * 100% read-only wrt Horoshop / GitHub: reads uploaded Excel + parsed PDF data
 * and builds a downloadable comparison Excel workbook matching the user's format.
 */

import { normalizeSku } from './victronPdfParser.js';

export const STATUS = {
  OK: '✅',
  PRICE_DOWN: 'Впала ціна',
  PRICE_UP: 'Виросла ціна',
  SKU_CHANGED: 'Змінився артикул',
  PRICE_DOWN_SKU_CHANGED: 'Впала ціна і змінився артикул',
  PRICE_UP_SKU_CHANGED: 'Виросла ціна і змінився артикул',
  DISCONTINUED: 'Пропало з прайсу',
  NEW: 'Новий товар'
};

function parsePriceCell(val) {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val < 0) return null;
    return Math.round(val * 100) / 100;
  }
  const s = String(val).trim();
  if (!s || s === '—' || s === '-' || s === '–' || /нема|price/i.test(s)) return null;

  // Strip currency signs & words, plus non-breaking/thin spaces
  let cleaned = s
    .replace(/[€$₴\u00A0\u202F]/g, '')
    .replace(/\b(?:eur|euro|євро|евро|uah|грн\.?|usd)\b/gi, '')
    .replace(/\s+/g, '')
    .trim();

  if (!cleaned || !/\d/.test(cleaned)) return null;

  // Handle European vs US thousands & decimal separators
  if (cleaned.includes(',') && cleaned.includes('.')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      // e.g. 1.020,50 -> 1020.50
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // e.g. 1,020.50 -> 1020.50
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',')) {
    cleaned = cleaned.replace(',', '.');
  }

  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100) / 100;
}

function cleanCellStr(val) {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\s+/g, ' ').trim();
}

function isDashLike(val) {
  const s = cleanCellStr(val);
  return !s || s === '—' || s === '-' || s === '–';
}

function isRealSkuCell(val, rowHasName) {
  if (isDashLike(val)) return false;
  const s = cleanCellStr(val);
  if (s.includes('=') || s.length > 45) return false;
  // Reject pure Cyrillic labels/notes accidentally typed into SKU column
  if (/^[а-яА-ЯіїєґІЇЄҐ\s.,:;()\-–—"'/]+$/.test(s)) return false;
  if (!rowHasName && !/^[A-Z]{2,5}[0-9A-Z-]{3,}/i.test(s)) return false;
  return /[A-Za-z0-9]{3,}/.test(s);
}

function looksLikeQuarterLabel(val) {
  return /^Q[1-4]\s*[-–]\s*\d{2,4}$/i.test(cleanCellStr(val));
}

function colIndexToLetter(idx) {
  let n = idx + 1;
  let res = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    res = String.fromCharCode(65 + rem) + res;
    n = Math.floor((n - 1) / 26);
  }
  return res;
}

const EXCLUDED_PRICE_HEADER_RE =
  /валюта|currency|наявність|наличие|залишок|остаток|кількість|количество|множник|штрихкод|barcode|категорія|раздел|розділ|відображати|статус|\bstatus\b|артикул|\bsku\b/i;

function scorePriceHeaderText(headerText) {
  const h = cleanCellStr(headerText).toLowerCase();
  if (!h) return 10; // Blank header still allowed if data rows have numbers
  if (EXCLUDED_PRICE_HEADER_RE.test(h)) return -1000;

  let bonus = 0;
  if (/ціна\s*(зараз|на\s*сайті|з\s*пдв)|прайс|\bціна\b|цена|\bprice\b|вартість|ррц/i.test(h)) {
    bonus += 120;
    // Since site prices include 20% VAT, prefer current / VAT-inclusive prices over old/ex-VAT columns when both exist
    if (/стара\s*ціна|старая\s*цена|\bold\b/i.test(h)) bonus -= 70;
    if (/без\s*пдв|ex\s*vat/i.test(h)) bonus -= 35;
  } else if (/євро|\beur\b|€|^q[1-4]\s*[-–]\s*\d{2,4}$/i.test(h)) {
    bonus += 70;
  }
  return bonus;
}

function pickBestPriceColumn(rawRows, headerRowIdx, skuCol, excludeCols, colCount) {
  const headerRow = headerRowIdx >= 0 ? rawRows[headerRowIdx] || [] : [];
  const prevRow = headerRowIdx > 0 ? rawRows[headerRowIdx - 1] || [] : [];
  const sampleLimit = Math.min(rawRows.length, (headerRowIdx >= 0 ? headerRowIdx + 1 : 0) + 60);

  let bestCol = -1;
  let bestScore = -Infinity;

  for (let c = 0; c < colCount; c++) {
    if (excludeCols.has(c)) continue;
    const hText = cleanCellStr(headerRow[c]) || cleanCellStr(prevRow[c]);
    const headerBonus = scorePriceHeaderText(hText);
    if (headerBonus <= -500) continue;

    let numericCount = 0;
    let totalSkuRows = 0;
    for (let r = headerRowIdx + 1; r < sampleLimit; r++) {
      const row = rawRows[r] || [];
      if (skuCol >= 0 && !isRealSkuCell(row[skuCol], true)) continue;
      totalSkuRows++;
      const p = parsePriceCell(row[c]);
      if (p !== null && p > 0) numericCount++;
    }

    // Also count numbers even if skuCol check found few rows
    if (totalSkuRows === 0) {
      for (let r = headerRowIdx + 1; r < sampleLimit; r++) {
        const p = parsePriceCell((rawRows[r] || [])[c]);
        if (p !== null && p > 0) numericCount++;
      }
    }

    // Prioritize columns with real numeric prices, using header semantics to distinguish Ex-VAT vs VAT/old prices
    const completeness = totalSkuRows > 0
      ? Math.round((numericCount / totalSkuRows) * 40)
      : Math.min(numericCount, 40);
    const effectiveBonus = numericCount > 0 || !hText ? headerBonus : Math.min(headerBonus, 20);
    const score = (numericCount > 0 ? 1000 : 0) + completeness + effectiveBonus;
    if (score > bestScore && (numericCount > 0 || headerBonus >= 50)) {
      bestScore = score;
      bestCol = c;
    }
  }

  return bestCol;
}

function detectHeaderRow(rawRows) {
  const limit = Math.min(rawRows.length, 25);
  const maxCols = rawRows.slice(0, Math.min(rawRows.length, 30)).reduce((m, r) => Math.max(m, (r || []).length), 0);

  for (let r = 0; r < limit; r++) {
    const row = rawRows[r] || [];
    const prevRow = r > 0 ? rawRows[r - 1] || [] : [];
    const normalizedCells = [];
    for (let c = 0; c < maxCols; c++) {
      const cell = cleanCellStr(row[c]) || cleanCellStr(prevRow[c]);
      normalizedCells.push(cell.toLowerCase());
    }

    const nameCol = normalizedCells.findIndex(c =>
      /найменування|назва(\s+товару|\s+юа)?|наименование|product\s*name|\bmodel\b|\bname\b/i.test(c)
    );
    const oldSkuCol = normalizedCells.findIndex(c =>
      /артикул\s+зараз|артикул\s+на\s+сайті|старий\s+артикул/i.test(c)
    );
    const newSkuCol = normalizedCells.findIndex(c => /артикул\s+новий|новий\s+артикул/i.test(c));
    const anySkuCol = normalizedCells.findIndex(c => /артикул|\bsku\b|код\s*товару/i.test(c));

    const oldPriceColRaw = normalizedCells.findIndex(c => /ціна\s+зараз|ціна\s+на\s+сайті|стара\s+ціна/i.test(c));
    const newPriceColRaw = normalizedCells.findIndex(c => /ціна\s*з\s*пдв\s*нова|нова\s+ціна(?:\s*з\s*пдв)?/i.test(c));
    const pdfExVatColRaw = normalizedCells.findIndex(c => /ціна\s+без\s+пдв/i.test(c));
    const statusCol = normalizedCells.findIndex(c => /статус|\bstatus\b/i.test(c));

    if (nameCol !== -1 && oldSkuCol !== -1 && newSkuCol !== -1) {
      let oldPriceCol = oldPriceColRaw !== -1 ? oldPriceColRaw : newSkuCol + 1;
      const newPriceCol = newPriceColRaw !== -1 ? newPriceColRaw : oldPriceCol + 1;
      const exclude = new Set([nameCol, oldSkuCol, newSkuCol, newPriceCol, pdfExVatColRaw, statusCol].filter(i => i >= 0));
      // Verify oldPriceCol actually holds numeric prices when sample values exist
      const hasAnyNumInOld = rawRows
        .slice(r + 1, r + 40)
        .some(dr => parsePriceCell((dr || [])[oldPriceCol]) !== null);
      if (!hasAnyNumInOld) {
        const verifiedOld = pickBestPriceColumn(rawRows, r, oldSkuCol, exclude, maxCols);
        if (verifiedOld !== -1) oldPriceCol = verifiedOld;
      }

      return {
        headerRowIdx: r,
        layoutType: 'comparison',
        colOffset: nameCol > 0 ? 1 : 0,
        cols: {
          name: nameCol,
          oldSku: oldSkuCol,
          newSku: newSkuCol,
          oldPrice: oldPriceCol,
          newPrice: newPriceCol,
          status: statusCol
        }
      };
    }

    if (anySkuCol !== -1 && (nameCol !== -1 || maxCols >= 2)) {
      const resolvedNameCol = nameCol !== -1 ? nameCol : (anySkuCol > 0 ? anySkuCol - 1 : 0);
      const exclude = new Set([anySkuCol, resolvedNameCol, statusCol].filter(i => i >= 0));
      const bestPriceCol = pickBestPriceColumn(rawRows, r, anySkuCol, exclude, maxCols);

      return {
        headerRowIdx: r,
        layoutType: 'simple',
        colOffset: Math.min(...[resolvedNameCol, anySkuCol, bestPriceCol].filter(i => i >= 0)) > 0 ? 1 : 0,
        cols: {
          name: resolvedNameCol,
          oldSku: anySkuCol,
          newSku: -1,
          oldPrice: bestPriceCol,
          newPrice: -1,
          status: statusCol
        }
      };
    }
  }

  // Fallback: sheets with blank/partial SKU/Name headers (e.g., Brand | Name | SKU | Price Ex VAT)
  let firstSkuRowIdx = -1;
  const skuColCounts = Array.from({ length: maxCols }, () => 0);
  for (let r = 0; r < limit; r++) {
    const row = rawRows[r] || [];
    for (let c = 0; c < maxCols; c++) {
      const s = cleanCellStr(row[c]);
      if (/^[A-Z]{2,5}[0-9A-Z-]{5,18}(?:\s*\(R\))?$/.test(s)) {
        skuColCounts[c]++;
        if (firstSkuRowIdx === -1) firstSkuRowIdx = r;
      }
    }
  }

  let detectedSkuCol = -1;
  let maxSkuHits = 0;
  for (let c = 0; c < skuColCounts.length; c++) {
    if (skuColCounts[c] > maxSkuHits) {
      maxSkuHits = skuColCounts[c];
      detectedSkuCol = c;
    }
  }

  if (detectedSkuCol !== -1 && maxSkuHits >= 1) {
    const headerRowIdx = firstSkuRowIdx > 0 ? firstSkuRowIdx - 1 : -1;
    // Choose adjacent descriptive column left of SKU as product name
    let detectedNameCol = detectedSkuCol > 0 ? detectedSkuCol - 1 : 0;
    if (detectedSkuCol >= 2) {
      let bestTextCol = detectedSkuCol - 1;
      let bestAvgLen = -1;
      for (let c = 0; c < detectedSkuCol; c++) {
        const sampleLens = rawRows
          .slice(firstSkuRowIdx, firstSkuRowIdx + 15)
          .map(row => cleanCellStr((row || [])[c]).length);
        const avg = sampleLens.reduce((a, b) => a + b, 0) / Math.max(1, sampleLens.length);
        if (avg > bestAvgLen) {
          bestAvgLen = avg;
          bestTextCol = c;
        }
      }
      detectedNameCol = bestTextCol;
    }
    const exclude = new Set([detectedSkuCol, detectedNameCol]);
    const bestPriceCol = pickBestPriceColumn(rawRows, headerRowIdx, detectedSkuCol, exclude, maxCols);
    return {
      headerRowIdx,
      layoutType: 'simple',
      colOffset: Math.min(...[detectedNameCol, detectedSkuCol, bestPriceCol].filter(i => i >= 0)) > 0 ? 1 : 0,
      cols: {
        name: detectedNameCol,
        oldSku: detectedSkuCol,
        newSku: -1,
        oldPrice: bestPriceCol,
        newPrice: -1,
        status: -1
      }
    };
  }

  // Final fallback for empty/headerless sheet
  return {
    headerRowIdx: -1,
    layoutType: 'simple',
    colOffset: 0,
    cols: {
      name: 0,
      oldSku: 1,
      newSku: -1,
      oldPrice: 2,
      newPrice: -1,
      status: -1
    }
  };
}

function buildAvailableColumns(rawRows, headerRowIdx) {
  const maxCols = rawRows.slice(0, Math.min(rawRows.length, 40)).reduce((m, r) => Math.max(m, (r || []).length), 0);
  const headerRow = headerRowIdx >= 0 ? rawRows[headerRowIdx] || [] : [];
  const prevRow = headerRowIdx > 0 ? rawRows[headerRowIdx - 1] || [] : [];
  const dataStart = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;
  const cols = [];

  for (let c = 0; c < maxCols; c++) {
    const headerLabel = cleanCellStr(headerRow[c]) || cleanCellStr(prevRow[c]);
    let sampleValue = '';
    let numericCount = 0;
    let nonEmptyCount = 0;
    for (let r = dataStart; r < Math.min(rawRows.length, dataStart + 40); r++) {
      const val = (rawRows[r] || [])[c];
      const str = cleanCellStr(val);
      if (!str) continue;
      nonEmptyCount++;
      if (!sampleValue) sampleValue = str;
      if (parsePriceCell(val) !== null) numericCount++;
    }
    if (!headerLabel && nonEmptyCount === 0) continue;
    cols.push({
      index: c,
      letter: colIndexToLetter(c),
      headerLabel: headerLabel || `Колонка ${colIndexToLetter(c)}`,
      sampleValue,
      numericCount
    });
  }
  return cols;
}

/**
 * Parses uploaded user Excel workbook via dynamic `import('xlsx')`.
 *
 * @param {ArrayBuffer} arrayBuffer
 * @param {string|{ sheetName?: string|null, colOverrides?: { name?: number, oldSku?: number, oldPrice?: number } }|null} options
 */
export async function parseUserVictronExcel(arrayBuffer, options = null) {
  const normalizedOpts =
    typeof options === 'string' || options === null
      ? { sheetName: options, colOverrides: null }
      : options || {};
  const { sheetName: preferredSheetName = null, colOverrides = null } = normalizedOpts;

  const XLSX = await import('xlsx');
  const wb = XLSX.read(arrayBuffer, { type: 'array' });
  const sheetNames = wb.SheetNames || [];
  if (sheetNames.length === 0) {
    throw new Error('У файлі Excel не знайдено жодного аркуша');
  }

  const activeSheetName =
    (preferredSheetName && sheetNames.includes(preferredSheetName) ? preferredSheetName : null) ||
    sheetNames.find(n => /victron/i.test(n)) ||
    sheetNames[0];

  const ws = wb.Sheets[activeSheetName];
  const rawRows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  const headerInfo = detectHeaderRow(rawRows);
  const cols = {
    ...headerInfo.cols,
    ...(colOverrides && typeof colOverrides.name === 'number' && colOverrides.name >= 0 ? { name: colOverrides.name } : {}),
    ...(colOverrides && typeof colOverrides.oldSku === 'number' && colOverrides.oldSku >= 0 ? { oldSku: colOverrides.oldSku } : {}),
    ...(colOverrides && typeof colOverrides.oldPrice === 'number' && colOverrides.oldPrice >= 0 ? { oldPrice: colOverrides.oldPrice } : {})
  };
  const availableColumns = buildAvailableColumns(rawRows, headerInfo.headerRowIdx);

  let prevQuarter = '';
  let currQuarter = '';
  if (headerInfo.headerRowIdx > 0) {
    const metaRow = rawRows[headerInfo.headerRowIdx - 1] || [];
    if (cols.oldPrice >= 0 && looksLikeQuarterLabel(metaRow[cols.oldPrice])) {
      prevQuarter = cleanCellStr(metaRow[cols.oldPrice]);
    }
    if (cols.newPrice >= 0 && looksLikeQuarterLabel(metaRow[cols.newPrice])) {
      currQuarter = cleanCellStr(metaRow[cols.newPrice]);
    }
  }

  const startIdx = headerInfo.headerRowIdx >= 0 ? headerInfo.headerRowIdx + 1 : 0;
  // Trim trailing completely empty rows
  let endIdx = rawRows.length - 1;
  while (endIdx >= startIdx) {
    const r = rawRows[endIdx] || [];
    if (r.some(cell => cleanCellStr(cell) !== '')) break;
    endIdx--;
  }

  const rows = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const r = rawRows[i] || [];
    // Stop if another brand catalog table begins at bottom of same sheet (e.g. "Фото продукту / Назва моделі")
    const joined = r.map(c => cleanCellStr(c)).join(' ');
    if (/фото\s+продукту/i.test(joined) && /назва\s+моделі/i.test(joined)) {
      break;
    }

    const rawName = cols.name >= 0 ? cleanCellStr(r[cols.name]) : '';
    const oldSkuCell = cols.oldSku >= 0 ? cleanCellStr(r[cols.oldSku]) : '';
    const newSkuCell = cols.newSku >= 0 ? cleanCellStr(r[cols.newSku]) : '';
    const oldPriceVal = cols.oldPrice >= 0 ? parsePriceCell(r[cols.oldPrice]) : null;
    const newPriceVal = cols.newPrice >= 0 ? parsePriceCell(r[cols.newPrice]) : null;
    const priorStatus = cols.status >= 0 ? cleanCellStr(r[cols.status]) : '';

    const hasAnySku = isRealSkuCell(oldSkuCell, Boolean(rawName)) || isRealSkuCell(newSkuCell, Boolean(rawName));
    const displayName = rawName || (!hasAnySku && oldSkuCell ? oldSkuCell : '');

    rows.push({
      rowIndex: i,
      kind: hasAnySku ? 'product' : (displayName ? 'section' : 'blank'),
      name: displayName,
      oldSku: isDashLike(oldSkuCell) ? '' : oldSkuCell,
      newSku: isDashLike(newSkuCell) ? '' : newSkuCell,
      oldPrice: oldPriceVal,
      newPrice: newPriceVal,
      priorStatus
    });
  }

  const productRows = rows.filter(r => r.kind === 'product');

  return {
    sourceType: 'excel_file',
    sheetNames,
    activeSheetName,
    layoutType: headerInfo.layoutType,
    colOffset: headerInfo.colOffset,
    detectedCols: cols,
    availableColumns,
    prevQuarter,
    currQuarter,
    rows,
    productRowCount: productRows.length,
    pricesFoundCount: productRows.filter(r => r.oldPrice !== null).length
  };
}

const HEADER_ARTICLE_RE = /^(?:артикул|артікул|vendor\s*code|vendor_code|sku|код\s*товару)$/i;
const NON_VICTRON_BRAND_RE =
  /sacred\s*sun|sucredsun|pylontech|sunlight|комплект\s+безперебійного|total\s+energo|ecoflow|jackery|deye/i;
const NON_VICTRON_SKU_RE = /^(?:SCIFP|SLSIFP|SSIF|PYLU|SUNPOW|VE48|TMS48|TQS48|FB-L-|VESS\d)/i;

function colLetterToIndex(letter) {
  const s = String(letter || '').trim().toUpperCase();
  if (!/^[A-Z]+$/.test(s)) return -1;
  let idx = 0;
  for (let i = 0; i < s.length; i++) {
    idx = idx * 26 + (s.charCodeAt(i) - 64);
  }
  return idx - 1;
}

/**
 * Converts a Google Sheets URL into direct browser-readable endpoints (gviz JSON preserves exact column letters B/C/J).
 */
export function buildGoogleSheetCsvUrls(rawUrl) {
  const input = String(rawUrl || '').trim();
  if (!input) {
    throw new Error('Вкажіть посилання на Google Таблицю');
  }
  const idMatch = input.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (!idMatch) {
    if (/format=csv|output=csv|tqx=out:json/i.test(input)) {
      return [{ type: /tqx=out:json/i.test(input) ? 'gviz_json' : 'csv', url: input }];
    }
    throw new Error('Невірний формат посилання на Google Таблицю (має містити /spreadsheets/d/...)');
  }
  const sheetId = idMatch[1];
  const gidMatch = input.match(/[?&#]gid=(\d+)/);
  const explicitGid = gidMatch ? gidMatch[1] : null;

  const makeTabEndpoints = (gid) => [
    {
      type: 'gviz_json',
      url: `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:json&gid=${gid}`
    },
    {
      type: 'csv',
      url: `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`
    },
    {
      type: 'csv',
      url: `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=${gid}`
    }
  ];

  const victronTabCandidates = [
    {
      type: 'gviz_json',
      url: `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:json&gid=908303447`
    },
    {
      type: 'gviz_json',
      url: `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:json&sheet=Victron%20Energy`
    },
    {
      type: 'gviz_json',
      url: `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:json&sheet=Victron`
    }
  ];

  if (!explicitGid) {
    // Share link (?usp=sharing) has no gid: prefer Victron Energy tab first, then gid=0 fallback
    return [...victronTabCandidates, ...makeTabEndpoints('0')];
  }

  if (explicitGid === '0') {
    // If copied from tab 0 (often non-Victron tab), try gid=0 first, then auto-fallback to Victron tab
    return [...makeTabEndpoints('0'), ...victronTabCandidates];
  }

  return makeTabEndpoints(explicitGid);
}

/**
 * Parses Google Visualization JSONP response using exact column letters (`col.id` e.g. 'B', 'C', 'J')
 * so omitted empty columns in Google Sheets never shift column indexes.
 */
export function parseGvizJsonToAoA(gvizText) {
  const raw = String(gvizText || '');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Отримано некоректну відповідь від Google Visualization API');
  }

  const json = JSON.parse(raw.slice(start, end + 1));
  if (json.status === 'error') {
    const msg = json.errors?.[0]?.detailed_message || json.errors?.[0]?.message || 'Помилка доступу до таблиці';
    throw new Error(msg);
  }

  const cols = json.table?.cols || [];
  const dataRows = json.table?.rows || [];
  const colIndices = cols.map((col, pos) => {
    const byLetter = colLetterToIndex(col?.id);
    return byLetter >= 0 ? byLetter : pos;
  });
  const maxColIdx = colIndices.reduce((m, i) => Math.max(m, i), 0);
  const width = maxColIdx + 1;

  const aoa = [];
  const hasAnyLabel = cols.some(col => cleanCellStr(col?.label));
  if (hasAnyLabel) {
    const headerRow = Array.from({ length: width }, () => '');
    cols.forEach((col, pos) => {
      const targetIdx = colIndices[pos];
      if (targetIdx >= 0 && col?.label) {
        headerRow[targetIdx] = cleanCellStr(col.label);
      }
    });
    aoa.push(headerRow);
  }

  for (const r of dataRows) {
    const outRow = Array.from({ length: width }, () => '');
    const cells = r?.c || [];
    for (let pos = 0; pos < cells.length; pos++) {
      const targetIdx = colIndices[pos] ?? pos;
      const cell = cells[pos];
      if (!cell) continue;
      if (typeof cell.v === 'number') {
        outRow[targetIdx] = cell.v;
      } else if (cell.f !== undefined && cell.f !== null && String(cell.f).trim() !== '') {
        outRow[targetIdx] = String(cell.f).trim();
      } else if (cell.v !== undefined && cell.v !== null) {
        outRow[targetIdx] = String(cell.v).trim();
      }
    }
    aoa.push(outRow);
  }

  return aoa;
}

/**
 * Pure-JS RFC-4180 CSV parser (handles quoted commas like "111,60", escaped quotes "", and CRLF).
 */
export function parseCsvToAoA(csvText) {
  const text = String(csvText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/**
 * Parses a 2D array (from gviz JSON or CSV) for Victron comparison using B=Name (1), C=SKU (2), J=Price (9).
 */
export function parseWarehouseRowsForVictron(rawRows, colOverrides = null) {
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    throw new Error('Отримано порожню таблицю з Google Sheets');
  }

  let headerIdx = -1;
  let detectedSkuCol = -1;
  for (let i = 0; i < Math.min(25, rawRows.length); i++) {
    const row = rawRows[i] || [];
    if (HEADER_ARTICLE_RE.test(cleanCellStr(row[2]))) {
      headerIdx = i;
      detectedSkuCol = 2;
      break;
    }
    const foundIdx = row.findIndex(cell => HEADER_ARTICLE_RE.test(cleanCellStr(cell)));
    if (foundIdx !== -1) {
      headerIdx = i;
      detectedSkuCol = foundIdx;
      break;
    }
  }

  const defaultNameCol = detectedSkuCol > 0 ? detectedSkuCol - 1 : 1;
  const defaultSkuCol = detectedSkuCol >= 0 ? detectedSkuCol : 2;
  let defaultPriceCol = 9;

  // If no manual override was set, verify Column J (9) has numeric prices; otherwise auto-detect price column
  const maxCols = rawRows.slice(0, Math.min(rawRows.length, 40)).reduce((m, r) => Math.max(m, (r || []).length), 0);
  if (!colOverrides) {
    const jHasNums = rawRows
      .slice(Math.max(0, headerIdx + 1), Math.max(0, headerIdx + 1) + 50)
      .some(r => parsePriceCell((r || [])[defaultPriceCol]) !== null);
    if (!jHasNums && maxCols > 0) {
      const autoPrice = pickBestPriceColumn(
        rawRows,
        headerIdx,
        defaultSkuCol,
        new Set([defaultNameCol, defaultSkuCol]),
        maxCols
      );
      if (autoPrice !== -1) defaultPriceCol = autoPrice;
    }
  }

  const cols = {
    name: colOverrides && typeof colOverrides.name === 'number' && colOverrides.name >= 0 ? colOverrides.name : defaultNameCol,
    oldSku: colOverrides && typeof colOverrides.oldSku === 'number' && colOverrides.oldSku >= 0 ? colOverrides.oldSku : defaultSkuCol,
    oldPrice: colOverrides && typeof colOverrides.oldPrice === 'number' && colOverrides.oldPrice >= 0 ? colOverrides.oldPrice : defaultPriceCol
  };

  const getHeader = (colIdx, fallback) => {
    if (headerIdx < 0) return fallback;
    const cur = cleanCellStr((rawRows[headerIdx] || [])[colIdx]);
    if (cur) return cur;
    if (headerIdx > 0) {
      const prev = cleanCellStr((rawRows[headerIdx - 1] || [])[colIdx]);
      if (prev) return prev;
    }
    return fallback;
  };

  const priceHeader = getHeader(cols.oldPrice, `Ціна (${colIndexToLetter(cols.oldPrice)})`);
  const prevQuarter = looksLikeQuarterLabel(priceHeader)
    ? priceHeader
    : (headerIdx > 0 && looksLikeQuarterLabel((rawRows[headerIdx - 1] || [])[cols.oldPrice])
        ? cleanCellStr(rawRows[headerIdx - 1][cols.oldPrice])
        : '');

  const headers = {
    name: getHeader(cols.name, `Назва (${colIndexToLetter(cols.name)})`),
    sku: getHeader(cols.oldSku, `Артикул (${colIndexToLetter(cols.oldSku)})`),
    price: priceHeader
  };

  const availableColumns = buildAvailableColumns(rawRows, headerIdx);

  const startIdx = headerIdx >= 0 ? headerIdx + 1 : 0;
  let endIdx = rawRows.length - 1;
  while (endIdx >= startIdx) {
    const r = rawRows[endIdx] || [];
    if (cleanCellStr(r[cols.name]) || cleanCellStr(r[cols.oldSku]) || cleanCellStr(r[cols.oldPrice])) break;
    endIdx--;
  }

  const rows = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const r = rawRows[i] || [];
    const colA = cleanCellStr(r[0]);
    const name = cleanCellStr(r[cols.name]);
    const sku = cleanCellStr(r[cols.oldSku]);
    const priceVal = parsePriceCell(r[cols.oldPrice]);

    // Skip repeated column numbering helper rows (B="1", C="2")
    if (/^\d{1,2}$/.test(name) && /^\d{1,2}$/.test(sku)) continue;
    // Skip repeated header rows inside sheet
    if (HEADER_ARTICLE_RE.test(sku) && /назва|найменування/i.test(name)) continue;
    // Skip non-Victron brands & bundled kits
    if (NON_VICTRON_BRAND_RE.test(colA) || NON_VICTRON_BRAND_RE.test(name) || NON_VICTRON_SKU_RE.test(sku)) {
      continue;
    }

    const isVictronSku =
      isRealSkuCell(sku, Boolean(name)) &&
      !/^(?:html|pdf|\d{1,3})$/i.test(sku) &&
      !HEADER_ARTICLE_RE.test(sku);

    if (isVictronSku) {
      rows.push({
        rowIndex: i,
        kind: 'product',
        name: name || sku,
        oldSku: sku,
        newSku: '',
        oldPrice: priceVal,
        newPrice: null,
        priorStatus: ''
      });
    } else if (name || (sku && sku.includes('='))) {
      rows.push({
        rowIndex: i,
        kind: 'section',
        name: name || sku,
        oldSku: '',
        newSku: '',
        oldPrice: null,
        newPrice: null,
        priorStatus: ''
      });
    } else {
      const prev = rows[rows.length - 1];
      if (prev && prev.kind !== 'blank') {
        rows.push({
          rowIndex: i,
          kind: 'blank',
          name: '',
          oldSku: '',
          newSku: '',
          oldPrice: null,
          newPrice: null,
          priorStatus: ''
        });
      }
    }
  }

  const productRows = rows.filter(r => r.kind === 'product');
  return {
    sourceType: 'google_sheet_live',
    rawAoA: rawRows,
    fetchedAt: new Date().toISOString(),
    headers,
    sheetNames: ['Google Таблиця складу (B / C / J)'],
    activeSheetName: 'Google Таблиця складу (B / C / J)',
    layoutType: 'simple',
    colOffset: 1,
    detectedCols: cols,
    availableColumns,
    prevQuarter,
    currQuarter: '',
    rows,
    productRowCount: productRows.length,
    pricesFoundCount: productRows.filter(r => r.oldPrice !== null).length
  };
}

/**
 * Parses live warehouse Google Sheet CSV using B=Name (1), C=SKU (2), J=Price (9).
 */
export function parseWarehouseCsvForVictron(csvText, colOverrides = null) {
  const rawRows = parseCsvToAoA(csvText);
  return parseWarehouseRowsForVictron(rawRows, colOverrides);
}

/**
 * Fetches live Google Sheet data directly in the browser (gviz JSON preserves exact column letters).
 */
export async function fetchVictronGoogleSheetLive(rawUrl, colOverrides = null) {
  const endpoints = buildGoogleSheetCsvUrls(rawUrl);
  let lastError = null;
  let bestFallback = null;

  for (const ep of endpoints) {
    try {
      const bustUrl = `${ep.url}${ep.url.includes('?') ? '&' : '?'}t=${Date.now()}`;
      const res = await fetch(bustUrl, { cache: 'no-store' });
      if (!res.ok) {
        lastError = new Error(`HTTP ${res.status}: ${res.statusText}`);
        continue;
      }
      const text = await res.text();
      if (/^\s*<!doctype\s+html|^\s*<html/i.test(text)) {
        throw new Error(
          'Google Таблиця вимагає авторизації. Увімкніть доступ «Усі, хто має посилання — Читач» або перевірте посилання.'
        );
      }
      const rawRows = ep.type === 'gviz_json' ? parseGvizJsonToAoA(text) : parseCsvToAoA(text);
      const parsed = parseWarehouseRowsForVictron(rawRows, colOverrides);

      if (!bestFallback || parsed.productRowCount > bestFallback.productRowCount) {
        bestFallback = parsed;
      }

      // Accept as soon as we hit a genuine Victron tab (>=15 Victron products)
      if (parsed.productRowCount >= 15) {
        return parsed;
      }
    } catch (err) {
      lastError = err;
    }
  }

  if (bestFallback) {
    return bestFallback;
  }

  throw lastError || new Error('Не вдалося завантажити дані з Google Таблиці');
}

/**
 * Builds baseline items from parsedExcel respecting `baselineMode`.
 * - `'site_columns'`: Uses original site SKU & price; skips previously inserted `Новий товар` rows.
 * - `'roll_forward'`: Uses last quarter's `Артикул новий` & `Нова ціна`; skips previously discontinued rows.
 */
function buildBaselineRows(parsedExcel, baselineMode) {
  const result = [];
  for (const r of parsedExcel.rows) {
    if (r.kind !== 'product') {
      result.push({ ...r });
      continue;
    }

    if (parsedExcel.layoutType === 'comparison' && baselineMode === 'roll_forward') {
      const wasDiscontinued = /пропало/i.test(r.priorStatus) && !r.newSku;
      if (wasDiscontinued || !r.newSku) continue;
      result.push({
        ...r,
        baselineSku: r.newSku,
        baselinePrice: r.newPrice !== null ? r.newPrice : r.oldPrice
      });
    } else {
      // site_columns or simple list
      const wasSyntheticNewRow = !r.oldSku && /новий/i.test(r.priorStatus);
      if (wasSyntheticNewRow || !r.oldSku) continue;
      result.push({
        ...r,
        baselineSku: r.oldSku,
        baselinePrice: r.oldPrice
      });
    }
  }
  return result;
}

/**
 * Strips Cyrillic comments and standardizes model text for accurate Victron SKU-change matching.
 */
export function normalizeVictronProductName(name) {
  let s = String(name || '');
  // Remove Cyrillic annotations often added by managers (e.g. "не виготовляється...", "повернули артикул")
  s = s.replace(/[а-яА-ЯіїєґІЇЄҐ][а-яА-ЯіїєґІЇЄҐ0-9\s.,:;()\-–—"'/]*$/g, '');
  s = s.replace(/[а-яА-ЯіїєґІЇЄҐ]+/g, ' ');
  s = s.toLowerCase();
  // Unify Victron inverter naming shifts ("Phoenix 12/250" or "Phoenix Inverter 12/250" -> "inverter 12/250")
  s = s.replace(/^phoenix\s+inverter\s+(?!c\b|compact\b)/i, 'inverter ');
  s = s.replace(/^phoenix\s+(?=\d+\/\d+)/i, 'inverter ');
  // Normalize separators & units
  s = s.replace(/×/g, 'x');
  s = s.replace(/(\d),(\d)/g, '$1.$2');
  s = s.replace(/(\d+(?:\.\d+)?)\s*(m|w|v|a|ah|va|wh)\b/g, '$1$2');
  s = s.replace(/120\s*[-]\s*240v/g, '120/240v');
  s = s.replace(/115\s*[-]\s*230v/g, '115/230v');
  s = s.replace(/\bbatt\./g, 'battery');
  s = s.replace(/\btrans\./g, 'transformer');
  s = s.replace(/\b2k5\b/g, '2500');
  s = s.replace(/\b4k5\b/g, '4500');
  s = s.replace(/\b6k5\b/g, '6500');
  s = s.replace(/\b(\d+)k\b/g, (_, d) => `${Number(d) * 1000}`);
  s = s.replace(/\*+/g, '');
  // Strip trailing min-order notes like "(min 5pcs)"
  s = s.replace(/\(min\s*\d+\s*pcs\)/gi, '');
  // Collapse punctuation spacing
  s = s.replace(/(\d)-gx\b/g, '$1 gx');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

/**
 * Extracts technical specification tokens (ratings, dimensions, connectors, series)
 * that MUST match 100% between old and new SKU revisions so we never mis-match models.
 */
function extractSpecSignature(normName) {
  const tokens = [];
  const specPatterns = [
    /\b\d+(?:\.\d+)?\/\d+(?:\/\d+)?(?:-\d+)?(?:a|v|ah|m|w)?\b/g, // e.g. 12/250, 48/5000/70-50, 24/12-40
    /\b\d+x\d+x\d+mm\b/g,
    /\b\d+(?:\.\d+)?(?:w|v|a|ah|m|va|wh)\b/g,
    /\bip(?:22|43|65s|65|67)\b/g,
    /\bseries\s*4[a-d]\b/g,
    /\bmk[1-4]\b/g,
    /\btype\s*[ab]\b/g,
    /\bgx\b/g,
    /\bsmart\b/g,
    /\bng\b/g,
    /\bschuko\b/g,
    /\biec\b/g,
    /\brj12\b/g,
    /\brj45\b/g,
    /\bve\.(?:direct|bus|can)\b/g,
    /\busb-?c?\b/g,
    /\bmultiplus(?:-ii)?\b/g,
    /\beasysolar(?:-ii)?\b/g,
    /\bquattro(?:-ii)?\b/g,
    /\binverter\b/g,
    /\borion(?:-tr|-xs)?\b/g
  ];
  for (const re of specPatterns) {
    const matches = normName.match(re);
    if (matches) tokens.push(...matches);
  }
  return [...new Set(tokens)].sort();
}

function sameStringSet(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function skuSimilarity(skuA, skuB) {
  const a = normalizeSku(skuA);
  const b = normalizeSku(skuB);
  if (!a || !b) return 0;
  if (a === b) return 1;
  // Require identical 3-letter Victron family prefix (e.g., PIN, PMP, BPC, ASS, BAT, SPM)
  if (a.slice(0, 3) !== b.slice(0, 3)) return 0;

  const maxLen = Math.max(a.length, b.length);
  const minLen = Math.min(a.length, b.length);
  let posMatches = 0;
  for (let i = 0; i < minLen; i++) {
    if (a[i] === b[i]) posMatches++;
  }
  const positionalScore = posMatches / maxLen;

  // Also allow single insert/shift via Levenshtein
  const dp = Array.from({ length: a.length + 1 }, () => Array.from({ length: b.length + 1 }, () => 0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  const levScore = 1 - dp[a.length][b.length] / maxLen;
  return Math.max(positionalScore, levScore);
}

export function applyVat(priceExVat, vatPercent = 20) {
  if (priceExVat === null || priceExVat === undefined || priceExVat === '' || priceExVat === '—') {
    return null;
  }
  const n = Number(priceExVat);
  if (!Number.isFinite(n)) return null;
  const mult = 1 + Number(vatPercent || 0) / 100;
  return Math.round(n * mult * 100) / 100;
}

function computePriceDiff(oldPrice, newPrice) {
  if (oldPrice === null || oldPrice === undefined || newPrice === null || newPrice === undefined) {
    return null;
  }
  const raw = Math.round((Number(newPrice) - Number(oldPrice)) * 100) / 100;
  return Math.abs(raw) <= 0.01 ? 0 : raw;
}

function buildStatus(skuChanged, oldPrice, newPrice) {
  const diff = computePriceDiff(oldPrice, newPrice);
  const priceDown = diff !== null && diff < -0.01;
  const priceUp = diff !== null && diff > 0.01;

  if (skuChanged) {
    if (priceDown) return STATUS.PRICE_DOWN_SKU_CHANGED;
    if (priceUp) return STATUS.PRICE_UP_SKU_CHANGED;
    return STATUS.SKU_CHANGED;
  }
  if (priceDown) return STATUS.PRICE_DOWN;
  if (priceUp) return STATUS.PRICE_UP;
  return STATUS.OK;
}

/**
 * Runs 4-pass comparison of parsedExcel against parsedPdf.
 */
export function compareVictronPricelist(parsedExcel, parsedPdf, options = {}) {
  const {
    baselineMode = 'site_columns',
    newItemsFilter = 'all_active_sections', // 'starred_only' | 'all_active_sections' | 'all_pdf'
    putPdfNameOnNewItems = true,
    vatPercent = 20
  } = options;

  const baseRows = buildBaselineRows(parsedExcel, baselineMode);
  const claimedPdfSkus = new Set();
  const activePdfSections = new Set();

  // Pass 1: Exact normalized SKU match (allow multiple Excel rows with same SKU to match)
  const workingRows = baseRows.map((row, idx) => {
    if (row.kind !== 'product') {
      return { id: `row-${idx}`, ...row };
    }
    const norm = normalizeSku(row.baselineSku);
    const pdfMatch =
      parsedPdf.itemsBySku.get(norm) ||
      parsedPdf.appendixItemsBySku.get(norm) ||
      null;

    if (pdfMatch) {
      claimedPdfSkus.add(pdfMatch.normalizedSku);
      if (pdfMatch.section && pdfMatch.section !== 'APPENDIX') {
        activePdfSections.add(pdfMatch.section);
      }
    }

    return {
      id: `row-${idx}`,
      ...row,
      matchedPdf: pdfMatch,
      matchedBy: pdfMatch ? 'exact_sku' : null
    };
  });

  // Pass 2: Smart SKU-change matching for unmatched Excel rows vs unclaimed main PDF items
  const unclaimedPdfItems = parsedPdf.mainItems.filter(
    item => !claimedPdfSkus.has(item.normalizedSku) && !item.isRegionalTwin
  );

  for (const row of workingRows) {
    if (row.kind !== 'product' || row.matchedPdf) continue;

    const excelNormName = normalizeVictronProductName(row.name);
    const excelSpecs = extractSpecSignature(excelNormName);
    let bestCandidate = null;
    let bestScore = 0;

    for (const cand of unclaimedPdfItems) {
      if (claimedPdfSkus.has(cand.normalizedSku)) continue;
      const skuSim = skuSimilarity(row.baselineSku, cand.sku);
      if (skuSim < 0.72) continue;

      const candNormName = normalizeVictronProductName(cand.name);
      const exactNameMatch = excelNormName && excelNormName === candNormName;
      const candSpecs = extractSpecSignature(candNormName);
      const specsMatch =
        excelSpecs.length > 0 &&
        sameStringSet(excelSpecs, candSpecs) &&
        !cand.isNewStar; // If PDF explicitly marked item with ★ as a brand-new product (e.g. new 2500W / MK3 / 100A revision), only match on exact name or very close 90%+ SKU revision

      // Check close revision: for e.g. PIN121251200->1210 or PMP242306000->6002 or ASS030066009->6010, exactNameMatch is true
      const strictSpecsMatch =
        excelSpecs.length > 0 && sameStringSet(excelSpecs, candSpecs) && skuSim >= 0.8;

      if (!exactNameMatch && !specsMatch && !strictSpecsMatch) continue;

      const score = (exactNameMatch ? 2.0 : 1.0) + skuSim;
      if (score > bestScore) {
        bestScore = score;
        bestCandidate = cand;
      }
    }

    if (bestCandidate) {
      row.matchedPdf = bestCandidate;
      row.matchedBy = 'name_fuzzy';
      claimedPdfSkus.add(bestCandidate.normalizedSku);
      if (bestCandidate.section) {
        activePdfSections.add(bestCandidate.section);
      }
    }
  }

  // Pass 3: Assign statuses for all Excel rows (comparing site VAT price against PDF price + VAT)
  const evaluatedRows = workingRows.map(row => {
    if (row.kind !== 'product') {
      return {
        ...row,
        newSku: '',
        newPrice: '',
        newPriceWithVat: '',
        newPriceExVat: '',
        status: '',
        priceDiff: null,
        pdfNameDiffers: false
      };
    }

    if (!row.matchedPdf) {
      return {
        ...row,
        newSku: '—',
        newPrice: '—',
        newPriceWithVat: '—',
        newPriceExVat: '—',
        status: STATUS.DISCONTINUED,
        priceDiff: null,
        pdfNameDiffers: false
      };
    }

    const pdf = row.matchedPdf;
    const skuChanged = normalizeSku(row.baselineSku) !== pdf.normalizedSku;
    const oldP = row.baselinePrice;
    const newExVat = pdf.priceEur;
    const newWithVat = applyVat(newExVat, vatPercent);
    const status = buildStatus(skuChanged, oldP, newWithVat);
    const priceDiff = computePriceDiff(oldP, newWithVat);
    const pdfNameDiffers =
      normalizeVictronProductName(row.name) !== normalizeVictronProductName(pdf.name);

    return {
      ...row,
      newSku: pdf.sku,
      newPrice: newWithVat,
      newPriceWithVat: newWithVat,
      newPriceExVat: newExVat,
      status,
      priceDiff,
      pdfName: pdf.name,
      pdfSection: pdf.section,
      pdfNameDiffers
    };
  });

  // Pass 4: Collect unclaimed PDF items ("Новий товар") and insert right next to sibling products
  const candidateNewItems = parsedPdf.mainItems.filter(item => {
    if (claimedPdfSkus.has(item.normalizedSku)) return false;
    if (item.isRegionalTwin) return false;
    if (newItemsFilter === 'starred_only') {
      return item.isNewStar;
    }
    if (newItemsFilter === 'all_active_sections') {
      if (item.isNewStar) return true;
      if (!activePdfSections.has(item.section)) return false;
      // Skip unstarred non-EU regional AC plug cords (UK / AU/NZ / NEMA)
      if (/\b(?:UK|AU\/NZ|NEMA\s*\d)\b/i.test(item.name)) return false;
      return true;
    }
    return true; // 'all_pdf'
  });

  // Map normalized newSku -> index in evaluatedRows (last occurrence if duplicate)
  const outputRows = [...evaluatedRows];
  const trailingNewItems = [];

  for (const newItem of candidateNewItems) {
    // Walk backwards through PDF prevNormalizedSku chain to locate the nearest anchor already in outputRows
    let anchorRowIdx = -1;
    let cursorSku = newItem.prevNormalizedSku;
    let steps = 0;
    while (cursorSku && steps < 40) {
      const idx = outputRows.findLastIndex(
        r =>
          r.kind === 'product' &&
          (normalizeSku(r.newSku) === cursorSku || normalizeSku(r.baselineSku) === cursorSku)
      );
      if (idx !== -1) {
        anchorRowIdx = idx;
        break;
      }
      const prevPdfObj = parsedPdf.itemsBySku.get(cursorSku);
      cursorSku = prevPdfObj ? prevPdfObj.prevNormalizedSku : null;
      steps++;
    }

    const newWithVat = applyVat(newItem.priceEur, vatPercent);
    const newRowObj = {
      id: `new-${newItem.normalizedSku}`,
      kind: 'product',
      isNewProductRow: true,
      isNewStar: newItem.isNewStar,
      name: putPdfNameOnNewItems ? newItem.name : '—',
      pdfName: newItem.name,
      pdfSection: newItem.section,
      oldSku: '—',
      baselineSku: '—',
      newSku: newItem.sku,
      oldPrice: '—',
      baselinePrice: null,
      newPrice: newWithVat,
      newPriceWithVat: newWithVat,
      newPriceExVat: newItem.priceEur,
      priceDiff: null,
      status: STATUS.NEW,
      matchedPdf: newItem,
      matchedBy: 'new_item',
      excluded: false
    };

    if (anchorRowIdx !== -1) {
      outputRows.splice(anchorRowIdx + 1, 0, newRowObj);
    } else {
      trailingNewItems.push(newRowObj);
    }
  }

  if (trailingNewItems.length > 0) {
    outputRows.push({
      id: 'sec-new-trailing-blank',
      kind: 'blank',
      name: '',
      newSku: '',
      newPrice: '',
      status: ''
    });
    outputRows.push({
      id: 'sec-new-trailing-header',
      kind: 'section',
      name: 'Нові товари з прайсу',
      newSku: '',
      newPrice: '',
      status: ''
    });
    outputRows.push(...trailingNewItems);
  }

  // Compute stats
  const stats = computeStats(outputRows);

  return {
    colOffset: parsedExcel.colOffset,
    rows: outputRows,
    stats,
    newCandidatesTotal: parsedPdf.mainItems.filter(
      i => !claimedPdfSkus.has(i.normalizedSku) && !i.isRegionalTwin
    ).length
  };
}

export function computeStats(rows) {
  const counts = {
    totalProducts: 0,
    ok: 0,
    priceDown: 0,
    priceUp: 0,
    skuChanged: 0,
    discontinued: 0,
    newItems: 0
  };
  for (const r of rows) {
    if (r.kind !== 'product' || r.excluded) continue;
    counts.totalProducts++;
    if (r.status === STATUS.OK) counts.ok++;
    else if (r.status === STATUS.PRICE_DOWN) counts.priceDown++;
    else if (r.status === STATUS.PRICE_UP) counts.priceUp++;
    else if (
      r.status === STATUS.SKU_CHANGED ||
      r.status === STATUS.PRICE_DOWN_SKU_CHANGED ||
      r.status === STATUS.PRICE_UP_SKU_CHANGED
    ) {
      counts.skuChanged++;
    } else if (r.status === STATUS.DISCONTINUED) counts.discontinued++;
    else if (r.status === STATUS.NEW) counts.newItems++;
  }
  return counts;
}

/**
 * Generates an .xlsx buffer and/or triggers download in browser matching the user's reference workbook.
 */
export async function buildComparisonWorkbookArray(rows, options = {}) {
  const XLSX = await import('xlsx');
  const {
    colOffset = 1,
    prevQuarterLabel = '',
    newQuarterLabel = '',
    sheetName = 'Victron Energy'
  } = options;

  const pad = colOffset > 0 ? [''] : [];
  const aoa = [
    [...pad, '', '', '', prevQuarterLabel, newQuarterLabel, newQuarterLabel, ''],
    [
      ...pad,
      'Найменування',
      'Артикул зараз на сайті',
      'Артикул новий',
      'Ціна зараз на сайті',
      'Ціна з ПДВ нова',
      'Ціна без ПДВ з файлу',
      'Статус'
    ]
  ];

  for (const r of rows) {
    if (r.excluded) continue;
    if (r.kind === 'blank') {
      aoa.push([...pad, '', '', '', '', '', '', '']);
    } else if (r.kind === 'section') {
      aoa.push([...pad, r.name, '', '', '', '', '', '']);
    } else {
      const priceWithVat =
        r.newPriceWithVat !== undefined && r.newPriceWithVat !== '' ? r.newPriceWithVat : r.newPrice;
      const priceExVat =
        r.newPriceExVat !== undefined && r.newPriceExVat !== '' ? r.newPriceExVat : '—';
      aoa.push([
        ...pad,
        r.name || '—',
        r.isNewProductRow ? '—' : r.baselineSku || '—',
        r.newSku || '—',
        r.isNewProductRow
          ? '—'
          : r.baselinePrice !== null && r.baselinePrice !== undefined
          ? r.baselinePrice
          : '—',
        priceWithVat !== null && priceWithVat !== undefined && priceWithVat !== '' ? priceWithVat : '—',
        priceExVat !== null && priceExVat !== undefined && priceExVat !== '' ? priceExVat : '—',
        r.status || ''
      ]);
    }
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const colWidths = [
    ...(colOffset > 0 ? [{ wch: 4 }] : []),
    { wch: 52 },
    { wch: 24 },
    { wch: 22 },
    { wch: 18 },
    { wch: 18 },
    { wch: 20 },
    { wch: 30 }
  ];
  ws['!cols'] = colWidths;

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
}

export async function exportComparisonToExcel(rows, options = {}) {
  const buf = await buildComparisonWorkbookArray(rows, options);
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const qPart = (options.newQuarterLabel || 'Check').replace(/[^a-zA-Z0-9_-]/g, '_');
  a.href = url;
  a.download = `Victron_Pricelist_${qPart}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
