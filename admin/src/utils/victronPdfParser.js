/**
 * Isolated PDF parser for official Victron Energy quarterly pricelists
 * (e.g., "Pricelist 2026 Q4 EX VAT C EURO").
 *
 * Uses dynamic `import('pdfjs-dist')` so the main app bundle stays light.
 * Works both in the browser (Vite + web worker) and in Node.js (tests).
 */

const VICTRON_SKU_RE = /^([A-Z]{3,4}[0-9A-Z]{4,14}(?:\s*\(R\)|R)?|SDRP[A-Z]{2,8})$/;
const KNOWN_STAR_CHARS = new Set(['\uF0AB', '\u2605', '\u2606', '\u272A', '\u2729', '\u2736', '★', '☆', '✪', '']);

export function normalizeSku(sku) {
  return String(sku || '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .trim();
}

export function cleanProductName(raw) {
  return String(raw || '')
    .replace(/^\*+\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isExcluded120VSection(sectionTitle) {
  const s = String(sectionTitle || '').trim();
  if (!s) return false;
  // Explicit dual-voltage / universal sections allowed by user (e.g. BATTERY CHARGERS IP43 120/240V)
  if (/120\s*[/-]\s*240\s*V|115\s*[/-]\s*230\s*V|110\s*V.*240\s*V/i.test(s)) {
    return false;
  }
  return /\b120\s*V\b|\b2x120\s*V\b|\bNEMA\b/i.test(s);
}

function parseQuarterFromItems(items) {
  const joined = items.map(i => i.str).join(' ');
  let m = joined.match(/\b(20\d{2})\s*[-–]?\s*(Q[1-4])\b/i);
  if (m) {
    const yy = m[1].slice(2);
    const q = m[2].toUpperCase();
    return { rawQuarter: `${m[1]}-${q}`, quarterLabel: `${q}-${yy}` };
  }
  m = joined.match(/\b(Q[1-4])\s*[-–]\s*(20\d{2}|\d{2})\b/i);
  if (m) {
    const q = m[1].toUpperCase();
    const yy = m[2].length === 4 ? m[2].slice(2) : m[2];
    return { rawQuarter: `20${yy}-${q}`, quarterLabel: `${q}-${yy}` };
  }
  return null;
}

function detectSectionHeader(leftItems) {
  if (!leftItems || leftItems.length === 0) return null;
  const text = leftItems.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim();
  if (!text || text.length < 4) return null;
  // Exclude column headers & footnote lines
  if (/^(H x W x D|LxWxH|Ex VAT|incl\.|Recommended|Prices may|Article number|See datasheet|\*|\()/i.test(text)) {
    return null;
  }
  // Ignore isolated voltage/dimension sub-headers (e.g. "230V", "230V Sinewave")
  if (/^\d+V\b/i.test(text)) return null;

  // All-caps heading optionally followed by lowercase qualifier after comma (e.g. ", waterproof", ", analog control")
  const [beforeComma] = text.split(',');
  if (/^[A-Z0-9][A-Z0-9\s/\-.:&()]{3,}$/.test(beforeComma.trim())) {
    return text;
  }
  // Mixed-case special headings like "DATA CABLES and INTERFACES" or "LITHIUM (LiFePO4) BATTERIES"
  if (/^(DATA CABLES\b|LITHIUM\b|ISOLATION TRANSFORMERS\b|BLUE SMART\b|BATTERY CHARGERS\b|INVERTER)/.test(text)) {
    return text;
  }
  return null;
}

function parsePriceEur(rowItems, skuX) {
  const rightItems = rowItems.filter(it => it.x > skuX + 10);
  const rightText = rightItems.map(i => i.str).join(' ');
  if (/price\s+on\s+request/i.test(rightText)) {
    return { priceEur: null, priceOnRequest: true, priceX: null };
  }

  // Match "€ 93", "€ 1.020", "€ 10.450"
  for (let i = 0; i < rightItems.length; i++) {
    const it = rightItems[i];
    const m = it.str.match(/€\s*([\d.,]+)/);
    if (m) {
      return {
        priceEur: parseEuroNumber(m[1]),
        priceOnRequest: false,
        priceX: it.x
      };
    }
    if (it.str.trim() === '€' && rightItems[i + 1]) {
      const nextM = rightItems[i + 1].str.match(/([\d.,]+)/);
      if (nextM) {
        return {
          priceEur: parseEuroNumber(nextM[1]),
          priceOnRequest: false,
          priceX: it.x
        };
      }
    }
  }
  return { priceEur: null, priceOnRequest: false, priceX: null };
}

function parseEuroNumber(numStr) {
  const s = String(numStr || '').trim();
  if (!s) return null;
  // European format in Victron PDF: dots are thousands separators (1.020 -> 1020), comma is decimal if present
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    return Number(s.replace(/\./g, ''));
  }
  if (/^\d+(,\d{1,2})$/.test(s)) {
    return Number(s.replace(',', '.'));
  }
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})$/.test(s)) {
    return Number(s.replace(/\./g, '').replace(',', '.'));
  }
  const n = Number(s.replace(/\./g, ''));
  return Number.isFinite(n) ? n : null;
}

function detectStarInRow(rowItems, skuX, priceX, detectedStarChars) {
  for (const it of rowItems) {
    const s = it.str.trim();
    if (!s) continue;
    // Check known star glyphs or dynamically learned star glyph from legend
    if (it.x > skuX - 5 && (priceX === null || it.x < priceX + 5)) {
      for (const ch of s) {
        if (KNOWN_STAR_CHARS.has(ch) || detectedStarChars.has(ch)) {
          return true;
        }
      }
      // Single-char symbol/PUA glyph between dimensions and price
      if (s.length === 1 && it.x > 405 && s.charCodeAt(0) >= 0xF000) {
        return true;
      }
    }
  }
  return false;
}

function groupItemsIntoRows(textItems) {
  const cleaned = textItems
    .filter(it => it.str && it.str.trim().length > 0)
    .map(it => ({
      str: it.str.trim(),
      rawStr: it.str,
      x: it.transform[4],
      y: it.transform[5],
      fontName: it.fontName || ''
    }));

  // Sort top-to-bottom (descending Y), then left-to-right (ascending X)
  cleaned.sort((a, b) => b.y - a.y || a.x - b.x);

  const rows = [];
  for (const it of cleaned) {
    let targetRow = null;
    for (let i = rows.length - 1; i >= Math.max(0, rows.length - 6); i--) {
      if (Math.abs(rows[i].y - it.y) <= 2.8) {
        targetRow = rows[i];
        break;
      }
    }
    if (!targetRow) {
      targetRow = { y: it.y, items: [] };
      rows.push(targetRow);
    }
    targetRow.items.push(it);
  }

  for (const r of rows) {
    r.items.sort((a, b) => a.x - b.x);
  }
  return rows;
}

async function loadPdfDocument(arrayBuffer) {
  let pdfjsLib;
  if (typeof window === 'undefined') {
    // Node.js environment (tests) — dynamic specifier keeps Vite browser bundle free of legacy Node build
    const legacySpec = 'pdfjs-dist/' + 'legacy/build/pdf.mjs';
    pdfjsLib = await import(/* @vite-ignore */ legacySpec);
  } else {
    pdfjsLib = await import('pdfjs-dist');
    if (pdfjsLib.GlobalWorkerOptions && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString();
    }
  }
  let data;
  if (arrayBuffer instanceof ArrayBuffer) {
    data = new Uint8Array(arrayBuffer);
  } else if (ArrayBuffer.isView(arrayBuffer)) {
    data = new Uint8Array(arrayBuffer.buffer, arrayBuffer.byteOffset, arrayBuffer.byteLength);
  } else {
    data = new Uint8Array(arrayBuffer);
  }
  return pdfjsLib.getDocument({ data, verbosity: 0 }).promise;
}

/**
 * Parses a Victron Energy quarterly pricelist PDF buffer.
 *
 * @param {ArrayBuffer|Uint8Array} arrayBuffer
 * @returns {Promise<{
 *   rawQuarter: string,
 *   quarterLabel: string,
 *   pageCount: number,
 *   mainItems: Array,
 *   itemsBySku: Map,
 *   appendixItemsBySku: Map,
 *   excluded120VItems: Array,
 *   sections: Array<string>
 * }>}
 */
export async function parseVictronPdf(arrayBuffer) {
  const doc = await loadPdfDocument(arrayBuffer);
  const pageCount = doc.numPages;

  let quarterInfo = null;
  const detectedStarChars = new Set();
  const mainItems = [];
  const itemsBySku = new Map();
  const appendixItemsBySku = new Map();
  const excluded120VItems = [];
  const sections = [];

  let currentSection = '';
  let prevValidNormalizedSku = null;

  for (let p = 1; p <= pageCount; p++) {
    const page = await doc.getPage(p);
    const textContent = await page.getTextContent();
    const rows = groupItemsIntoRows(textContent.items);

    if (!quarterInfo) {
      for (const r of rows) {
        if (r.y > 700) {
          const q = parseQuarterFromItems(r.items);
          if (q) {
            quarterInfo = q;
            break;
          }
        }
      }
    }

    // Learn "New products are marked with <char>" glyph dynamically
    for (const r of rows) {
      const idx = r.items.findIndex(it => /new products are marked with/i.test(it.str));
      if (idx !== -1) {
        const markerRowItems = r.items.slice(idx + 1);
        for (const mi of markerRowItems) {
          const ch = mi.str.trim();
          if (ch.length >= 1 && ch.length <= 2) {
            for (const c of ch) detectedStarChars.add(c);
          }
        }
      }
    }

    const isAppendixPage = rows.some(r =>
      r.items.some(it => /^APPENDIX\b/i.test(it.str))
    );

    if (isAppendixPage) {
      currentSection = 'APPENDIX';
    }

    for (const r of rows) {
      // Skip page footer/top chrome
      if (r.y > 760 || r.y < 25) continue;

      // Left-margin photo captions sit at x < 102; keep only APPENDIX page marker
      const mainRowItems = r.items.filter(it => it.x >= 102);
      if (mainRowItems.length === 0) continue;

      // Locate SKU item in the SKU column (typically x >= 270 && x <= 390)
      let skuIdx = -1;
      for (let i = 0; i < mainRowItems.length; i++) {
        const it = mainRowItems[i];
        if (it.x >= 260 && it.x <= 400 && VICTRON_SKU_RE.test(it.str)) {
          skuIdx = i;
          break;
        }
      }

      if (skuIdx === -1) {
        if (!isAppendixPage) {
          const leftHeadingItems = mainRowItems.filter(it => it.x < 340);
          const maybeSection = detectSectionHeader(leftHeadingItems);
          if (maybeSection) {
            currentSection = maybeSection;
            if (!isExcluded120VSection(currentSection) && !sections.includes(currentSection)) {
              sections.push(currentSection);
            }
          }
        }
        continue;
      }

      const skuItem = mainRowItems[skuIdx];
      const sku = skuItem.str.replace(/\s+/g, ' ').trim();
      const normSku = normalizeSku(sku);
      const { priceEur, priceOnRequest, priceX } = parsePriceEur(mainRowItems, skuItem.x);
      if (priceEur === null && !priceOnRequest) continue;
      if (priceEur === null) continue; // Ignore "Price on request" rows without numeric EUR price

      const nameItems = mainRowItems.filter(it => it.x < skuItem.x - 4);
      const rawName = nameItems.map(it => it.str).join(' ').replace(/\s+/g, ' ').trim();
      if (!rawName) continue;

      const name = cleanProductName(rawName);
      const hasDoubleStarFootnote = rawName.startsWith('**');
      const isNewStar = detectStarInRow(mainRowItems, skuItem.x, priceX, detectedStarChars);

      const entry = {
        sku,
        normalizedSku: normSku,
        name,
        rawName,
        priceEur,
        isNewStar,
        hasDoubleStarFootnote,
        section: currentSection || `Page ${p}`,
        page: p,
        prevNormalizedSku: null,
        isRegionalTwin: false
      };

      if (isAppendixPage) {
        if (!appendixItemsBySku.has(normSku)) {
          appendixItemsBySku.set(normSku, entry);
        }
        continue;
      }

      if (isExcluded120VSection(currentSection)) {
        excluded120VItems.push(entry);
        continue;
      }

      if (itemsBySku.has(normSku)) {
        const existing = itemsBySku.get(normSku);
        existing.isNewStar = existing.isNewStar || isNewStar;
        prevValidNormalizedSku = normSku;
        continue;
      }

      // Check for Victron identical regional twin lines on the same page
      // (e.g., BPP900451100 vs BPP900450110 Cerbo GX MK2, BPP900451130 vs BPP900450130 Cerbo GX MK3)
      const prevEntry = prevValidNormalizedSku ? itemsBySku.get(prevValidNormalizedSku) : null;
      if (
        prevEntry &&
        prevEntry.page === p &&
        prevEntry.priceEur === priceEur &&
        prevEntry.name.toLowerCase() === name.toLowerCase() &&
        prevEntry.normalizedSku !== normSku
      ) {
        entry.isRegionalTwin = true;
      }

      entry.prevNormalizedSku = prevValidNormalizedSku;
      mainItems.push(entry);
      itemsBySku.set(normSku, entry);
      prevValidNormalizedSku = normSku;
    }
  }

  return {
    rawQuarter: quarterInfo?.rawQuarter || '',
    quarterLabel: quarterInfo?.quarterLabel || '',
    pageCount,
    mainItems,
    itemsBySku,
    appendixItemsBySku,
    excluded120VItems,
    sections
  };
}
