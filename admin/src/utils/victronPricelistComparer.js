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
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  const s = String(val).trim();
  if (!s || s === '—' || s === '-' || /нема|price/i.test(s)) return null;
  const cleaned = s.replace(/[€$\s\u00A0]/g, '').replace(',', '.');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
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
  if (s.includes('=')) return false;
  // If row has no product name at all, require standard SKU characters (uppercase letters + digits)
  if (!rowHasName && !/^[A-Z]{2,5}[0-9A-Z]{3,}/i.test(s)) return false;
  return true;
}

function looksLikeQuarterLabel(val) {
  return /^Q[1-4]\s*[-–]\s*\d{2,4}$/i.test(cleanCellStr(val));
}

function detectHeaderRow(rawRows) {
  const limit = Math.min(rawRows.length, 12);
  for (let r = 0; r < limit; r++) {
    const row = rawRows[r] || [];
    const normalizedCells = row.map(c => cleanCellStr(c).toLowerCase());

    const nameCol = normalizedCells.findIndex(c =>
      /найменування|назва(\s+товару)?|product\s*name|\bname\b/i.test(c)
    );
    const oldSkuCol = normalizedCells.findIndex(c =>
      /артикул\s+зараз|артикул\s+на\s+сайті|старий\s+артикул/i.test(c)
    );
    const newSkuCol = normalizedCells.findIndex(c => /артикул\s+новий|новий\s+артикул/i.test(c));
    const anySkuCol = normalizedCells.findIndex(c => /артикул|\bsku\b|код\s*товару/i.test(c));

    const oldPriceCol = normalizedCells.findIndex(c => /ціна\s+зараз|ціна\s+на\s+сайті|стара\s+ціна/i.test(c));
    const newPriceCol = normalizedCells.findIndex(c => /нова\s+ціна/i.test(c));
    const anyPriceCol = normalizedCells.findIndex(c => /ціна|\bprice\b|євро|\beur\b/i.test(c));
    const statusCol = normalizedCells.findIndex(c => /статус|\bstatus\b/i.test(c));

    if (nameCol !== -1 && oldSkuCol !== -1 && newSkuCol !== -1) {
      return {
        headerRowIdx: r,
        layoutType: 'comparison',
        colOffset: nameCol > 0 ? 1 : 0,
        cols: {
          name: nameCol,
          oldSku: oldSkuCol,
          newSku: newSkuCol,
          oldPrice: oldPriceCol !== -1 ? oldPriceCol : newSkuCol + 1,
          newPrice: newPriceCol !== -1 ? newPriceCol : (oldPriceCol !== -1 ? oldPriceCol + 1 : newSkuCol + 2),
          status: statusCol !== -1 ? statusCol : -1
        }
      };
    }

    if (anySkuCol !== -1 && (nameCol !== -1 || anyPriceCol !== -1)) {
      return {
        headerRowIdx: r,
        layoutType: 'simple',
        colOffset: Math.min(...[nameCol, anySkuCol, anyPriceCol].filter(i => i >= 0)) > 0 ? 1 : 0,
        cols: {
          name: nameCol !== -1 ? nameCol : (anySkuCol > 0 ? anySkuCol - 1 : 0),
          oldSku: anySkuCol,
          newSku: -1,
          oldPrice: anyPriceCol,
          newPrice: -1,
          status: statusCol
        }
      };
    }
  }

  // Fallback for headerless spreadsheets starting at row 0 (col 0/1 = name, next = sku, next = price)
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

/**
 * Parses uploaded user Excel workbook via dynamic `import('xlsx')`.
 */
export async function parseUserVictronExcel(arrayBuffer, preferredSheetName = null) {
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

  let prevQuarter = '';
  let currQuarter = '';
  if (headerInfo.headerRowIdx > 0) {
    const metaRow = rawRows[headerInfo.headerRowIdx - 1] || [];
    if (headerInfo.cols.oldPrice >= 0 && looksLikeQuarterLabel(metaRow[headerInfo.cols.oldPrice])) {
      prevQuarter = cleanCellStr(metaRow[headerInfo.cols.oldPrice]);
    }
    if (headerInfo.cols.newPrice >= 0 && looksLikeQuarterLabel(metaRow[headerInfo.cols.newPrice])) {
      currQuarter = cleanCellStr(metaRow[headerInfo.cols.newPrice]);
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

    const { cols } = headerInfo;
    const rawName = cleanCellStr(r[cols.name]);
    const oldSkuCell = cleanCellStr(r[cols.oldSku]);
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

  return {
    sheetNames,
    activeSheetName,
    layoutType: headerInfo.layoutType,
    colOffset: headerInfo.colOffset,
    prevQuarter,
    currQuarter,
    rows,
    productRowCount: rows.filter(r => r.kind === 'product').length
  };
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

function buildStatus(skuChanged, oldPrice, newPrice) {
  const priceDown = oldPrice !== null && newPrice !== null && newPrice < oldPrice;
  const priceUp = oldPrice !== null && newPrice !== null && newPrice > oldPrice;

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
    putPdfNameOnNewItems = true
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

  // Pass 3: Assign statuses for all Excel rows
  const evaluatedRows = workingRows.map(row => {
    if (row.kind !== 'product') {
      return {
        ...row,
        newSku: '',
        newPrice: '',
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
        status: STATUS.DISCONTINUED,
        priceDiff: null,
        pdfNameDiffers: false
      };
    }

    const pdf = row.matchedPdf;
    const skuChanged = normalizeSku(row.baselineSku) !== pdf.normalizedSku;
    const oldP = row.baselinePrice;
    const newP = pdf.priceEur;
    const status = buildStatus(skuChanged, oldP, newP);
    const priceDiff = oldP !== null && newP !== null ? newP - oldP : null;
    const pdfNameDiffers =
      normalizeVictronProductName(row.name) !== normalizeVictronProductName(pdf.name);

    return {
      ...row,
      newSku: pdf.sku,
      newPrice: newP,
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
      newPrice: newItem.priceEur,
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
    [...pad, '', '', '', prevQuarterLabel, newQuarterLabel, ''],
    [
      ...pad,
      'Найменування',
      'Артикул зараз на сайті',
      'Артикул новий',
      'Ціна зараз\nна сайті',
      'Нова ціна',
      'Статус'
    ]
  ];

  for (const r of rows) {
    if (r.excluded) continue;
    if (r.kind === 'blank') {
      aoa.push([...pad, '', '', '', '', '', '']);
    } else if (r.kind === 'section') {
      aoa.push([...pad, r.name, '', '', '', '', '']);
    } else {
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
        r.newPrice !== null && r.newPrice !== undefined && r.newPrice !== '' ? r.newPrice : '—',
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
    { wch: 15 },
    { wch: 15 },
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
