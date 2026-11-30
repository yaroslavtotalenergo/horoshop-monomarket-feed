const { parse } = require('csv-parse/sync');
const fs = require('fs');
const path = require('path');

const VICTRON_SKU_PATTERN =
  /^(?:PIN|CIN|SIN|PMP|CMP|PMR|PMC|CEP|QUA|BPC|PSC|CCH|PCH|SKY|SD|STG|SKI|SHP|ITR|GDI|COS|EVC|ORI|ARG|BCD|BPR|CYR|FET|VBB|VBS|LYN|CIP|BPP|BPA|BAM|SHU|SBS|SCC|ASS|ADA|REL|MON|VPN|REC|DMC|GSM|ANT|BMS|BAT|PPP|SPM|SPP|SCA|REL)[0-9A-Z]{4,}|^SDRP[A-Z]{2,}$/i;

const NON_VICTRON_BRAND_RE =
  /sacred\s*sun|sucredsun|pylontech|sunlight|комплект\s+безперебійного|total\s+energo|ecoflow|jackery|deye/i;

const NON_VICTRON_SKU_RE =
  /^(?:SCIFP|SLSIFP|SSIF|PYLU|SUNPOW|VE48|TMS48|TQS48|FB-L-|VESS\d)/i;

const HEADER_ARTICLE_RE = /^(?:артикул|артікул|vendor\s*code|vendor_code|sku|код\s*товару)$/i;

function cleanStr(val) {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\s+/g, ' ').trim();
}

function isDashLike(s) {
  return !s || s === '—' || s === '-' || s === '–';
}

function isRealSkuCell(skuRaw, colA, name) {
  if (isDashLike(skuRaw)) return false;
  if (skuRaw.includes('=') || skuRaw.length > 45) return false;
  if (/^(?:html|pdf|\d{1,3})$/i.test(skuRaw)) return false;
  if (/^[а-яА-ЯіїєґІЇЄҐ\s.,:;()\-–—"'/]+$/.test(skuRaw)) return false;
  if (HEADER_ARTICLE_RE.test(skuRaw)) return false;
  if (NON_VICTRON_SKU_RE.test(skuRaw)) return false;
  if (NON_VICTRON_BRAND_RE.test(colA) || NON_VICTRON_BRAND_RE.test(name)) return false;
  return /[A-Za-z0-9]{3,}/.test(skuRaw);
}

function detectHeaderRowIndex(rows) {
  const limit = Math.min(25, rows.length);
  for (let i = 0; i < limit; i++) {
    const colC = cleanStr((rows[i] || [])[2]).toLowerCase();
    if (HEADER_ARTICLE_RE.test(colC)) {
      return i;
    }
  }
  return -1;
}

function getHeaderLabel(rows, headerIdx, colIdx, fallback) {
  if (headerIdx < 0) return fallback;
  const cur = cleanStr((rows[headerIdx] || [])[colIdx]);
  if (cur) return cur;
  if (headerIdx > 0) {
    const prev = cleanStr((rows[headerIdx - 1] || [])[colIdx]);
    if (prev) return prev;
  }
  return fallback;
}

function extractRowsFromSheet(csvData) {
  const rawRows = parse(csvData, {
    skip_empty_lines: false,
    relax_column_count: true
  });

  let victronHits = 0;
  for (const r of rawRows) {
    const sku = cleanStr((r || [])[2]);
    if (VICTRON_SKU_PATTERN.test(sku)) victronHits++;
  }

  if (victronHits < 15) {
    return { victronHits, rows: [], headers: null };
  }

  const headerIdx = detectHeaderRowIndex(rawRows);
  const headers = {
    name: getHeaderLabel(rawRows, headerIdx, 1, 'Найменування (B)'),
    sku: getHeaderLabel(rawRows, headerIdx, 2, 'Артикул (C)'),
    price: getHeaderLabel(rawRows, headerIdx, 9, 'Ціна (J)')
  };

  const startIdx = headerIdx >= 0 ? headerIdx + 1 : 0;
  let endIdx = rawRows.length - 1;
  while (endIdx >= startIdx) {
    const r = rawRows[endIdx] || [];
    if (cleanStr(r[1]) || cleanStr(r[2]) || cleanStr(r[9])) break;
    endIdx--;
  }

  const extracted = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const r = rawRows[i] || [];
    const colA = cleanStr(r[0]);
    const name = cleanStr(r[1]);
    const sku = cleanStr(r[2]);
    const priceRaw = cleanStr(r[9]);

    // Skip repeated column-index helper rows (e.g., B="1", C="2")
    if (/^\d{1,2}$/.test(name) && /^\d{1,2}$/.test(sku)) continue;

    // Skip repeated table header lines inside sheets
    if (HEADER_ARTICLE_RE.test(sku) && /назва|найменування/i.test(name)) continue;

    if (NON_VICTRON_BRAND_RE.test(colA) || NON_VICTRON_BRAND_RE.test(name) || NON_VICTRON_SKU_RE.test(sku)) {
      continue;
    }

    if (isRealSkuCell(sku, colA, name)) {
      extracted.push({
        kind: 'product',
        name: name || sku,
        sku,
        priceRaw
      });
    } else if (name || (sku && sku.includes('='))) {
      extracted.push({
        kind: 'section',
        name: name || sku
      });
    } else {
      const prev = extracted[extracted.length - 1];
      if (prev && prev.kind !== 'blank') {
        extracted.push({ kind: 'blank', name: '' });
      }
    }
  }

  return { victronHits, rows: extracted, headers };
}

/**
 * Extracts Victron Energy products (Col B = Name, Col C = SKU, Col J = Price)
 * from synced Google Sheets CSV payloads and writes a read-only JSON snapshot.
 */
function saveVictronSheetSnapshot(rawSheets, outputPath = path.join('feeds', 'victron-pricelist-source.json')) {
  if (!Array.isArray(rawSheets) || rawSheets.length === 0) {
    return null;
  }

  const candidates = [];
  for (const sheet of rawSheets) {
    if (!sheet || !sheet.csvData) continue;
    const parsed = extractRowsFromSheet(sheet.csvData);
    if (parsed.victronHits >= 15 && parsed.rows.length > 0) {
      candidates.push({
        label: sheet.sheetLabel || 'Google Sheet',
        ...parsed
      });
    }
  }

  if (candidates.length === 0) {
    console.warn('ℹ️ Вкладка з прайсом Victron (>=15 SKU у колонці C) не знайдена серед таблиць складу.');
    return null;
  }

  // Pick the primary Victron sheet (highest number of Victron SKUs)
  candidates.sort((a, b) => b.victronHits - a.victronHits);
  const chosen = candidates[0];
  const productRows = chosen.rows.filter(r => r.kind === 'product');
  const pricesCount = productRows.filter(r => !isDashLike(r.priceRaw) && /\d/.test(r.priceRaw)).length;

  const payload = {
    updatedAt: new Date().toISOString(),
    sourceSheetLabel: chosen.label,
    columns: { name: 'B', sku: 'C', price: 'J' },
    headers: chosen.headers,
    productCount: productRows.length,
    pricesCount,
    rows: chosen.rows
  };

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(payload, null, 2), 'utf8');
  console.log(
    `✅ Збережено знімок Victron зі складу (${chosen.label}, B/C/J): ${productRows.length} товарів, ${pricesCount} з ціною -> ${outputPath}`
  );
  return payload;
}

module.exports = {
  saveVictronSheetSnapshot,
  extractRowsFromSheet
};
