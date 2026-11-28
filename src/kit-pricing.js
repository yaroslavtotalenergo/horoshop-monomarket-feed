// ==========================================
// Спільний модуль розрахунку цін комплектів
// Використовується як у Node.js (update-horoshop.js),
// так і в React адмін-панелі (admin/src/components/KitsTab.jsx).
// ==========================================

const DEFAULT_RATES = {
  UAH: 1,
  EUR: 50.45,
  USD: 46.12
};

function roundPrice(value, mode = '0.01') {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;

  if (mode === '1') return Math.round(num);
  if (mode === '5') return Math.round(num / 5) * 5;
  if (mode === '10') return Math.round(num / 10) * 10;
  if (mode === 'none') return Math.round(num * 10000) / 10000;
  return Math.round(num * 100) / 100;
}

function normalizeCurrency(cur) {
  const s = String(cur || '').trim().toUpperCase();
  if (s === 'ГРН' || s === 'UAH' || s === '₴') return 'UAH';
  if (s === 'USD' || s === '$') return 'USD';
  if (s === 'EUR' || s === '€') return 'EUR';
  return s || 'EUR';
}

function getEffectiveRates(settings = {}, horoshopPricesData = null) {
  const base = {
    ...DEFAULT_RATES,
    ...(settings.rates || {})
  };

  if (settings.autoDetectRates !== false && horoshopPricesData && horoshopPricesData.detectedRates) {
    const det = horoshopPricesData.detectedRates;
    if (Number(det.EUR) > 0) base.EUR = Number(det.EUR);
    if (Number(det.USD) > 0) base.USD = Number(det.USD);
  }

  base.UAH = 1;
  return base;
}

function convertCurrency(amount, fromCur, toCur, rates = DEFAULT_RATES) {
  const val = Number(amount);
  if (!Number.isFinite(val)) return 0;

  const from = normalizeCurrency(fromCur);
  const to = normalizeCurrency(toCur);
  if (from === to) return val;

  const fromRate = Number(rates[from]) || 1;
  const toRate = Number(rates[to]) || 1;
  return (val * fromRate) / toRate;
}

function calculateMedian(values) {
  if (!values || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Автовизначення курсів EUR/UAH та USD/UAH шляхом порівняння
 * цін у рідній валюті з Horoshop API та цін у грн з XML-фіду (catalog.json).
 */
function detectRatesFromHoroshop(horoshopItems = {}, catalogItems = []) {
  const catalogByCode = new Map();
  for (const c of catalogItems) {
    if (c && c.vendorCode && Number(c.price) > 0) {
      catalogByCode.set(String(c.vendorCode).trim(), Number(c.price));
    }
  }

  const ratiosByCur = { EUR: [], USD: [] };
  for (const [sku, hp] of Object.entries(horoshopItems)) {
    const cur = normalizeCurrency(hp.currency || hp.c);
    const nativePrice = Number(hp.price ?? hp.p);
    const uahPrice = catalogByCode.get(String(sku).trim());
    if ((cur === 'EUR' || cur === 'USD') && nativePrice > 0 && uahPrice > 0) {
      ratiosByCur[cur].push(uahPrice / nativePrice);
    }
  }

  const result = {};
  for (const cur of ['EUR', 'USD']) {
    const med = calculateMedian(ratiosByCur[cur]);
    if (med && med > 10 && med < 500) {
      result[cur] = Math.round(med * 100) / 100;
    }
  }
  return result;
}

/**
 * Пошук актуальної ціни одного компонента.
 * Повертає ціну в рідній валюті та додаткові метадані.
 */
function resolveComponentPrice(sku, options = {}) {
  const code = String(sku || '').trim();
  const {
    horoshopItems = {},
    catalogMap = {},
    customComponents = {},
    stockOverrides = {}
  } = options;

  const custom = customComponents[code] || null;
  const hp = horoshopItems[code] || null;
  const cat = catalogMap[code] || null;

  const rawStock = stockOverrides[code] !== undefined ? parseInt(stockOverrides[code], 10) : null;
  const stock = rawStock !== null && !Number.isNaN(rawStock) ? Math.max(0, rawStock) : null;

  // 1. Якщо в довіднику увімкнено явне ручне перевизначення або компонент некатaложний
  if (custom && custom.overrideHoroshop === true && Number.isFinite(Number(custom.price))) {
    const price = Number(custom.price);
    const oldPrice = Number(custom.oldPrice) > price ? Number(custom.oldPrice) : price;
    return {
      sku: code,
      found: true,
      source: 'override',
      name: custom.name || hp?.title || hp?.t || cat?.name || code,
      brand: custom.brand || hp?.brand || cat?.brand || '',
      picture: cat?.picture || null,
      currency: normalizeCurrency(custom.currency || 'EUR'),
      nativePrice: price,
      nativeOldPrice: oldPrice,
      stock,
      isService: custom.source === 'custom' && !hp && !cat
    };
  }

  // 2. Пріоритет: дані з Horoshop API (містить точні price, price_old і currency, зокрема приховані товари)
  if (hp && Number(hp.price ?? hp.p) >= 0) {
    const price = Number(hp.price ?? hp.p) || 0;
    const rawOld = Number(hp.price_old ?? hp.o) || 0;
    const oldPrice = rawOld > price ? rawOld : price;
    return {
      sku: code,
      found: true,
      source: 'horoshop_api',
      name: hp.title || hp.t || cat?.name || custom?.name || code,
      brand: hp.brand || cat?.brand || custom?.brand || '',
      picture: cat?.picture || null,
      currency: normalizeCurrency(hp.currency || hp.c || 'EUR'),
      nativePrice: price,
      nativeOldPrice: oldPrice,
      presence: hp.presence || hp.pr || null,
      stock,
      isService: false
    };
  }

  // 3. Резерв: XML-каталог (feeds/catalog.json) — ціни завжди в UAH
  if (cat && Number(cat.price) > 0) {
    const price = Number(cat.price) || 0;
    const rawOld = Number(cat.oldPrice) || 0;
    const oldPrice = rawOld > price ? rawOld : price;
    return {
      sku: code,
      found: true,
      source: 'catalog_xml',
      name: cat.name || custom?.name || code,
      brand: cat.brand || custom?.brand || '',
      picture: cat.picture || null,
      currency: 'UAH',
      nativePrice: price,
      nativeOldPrice: oldPrice,
      stock,
      isService: false
    };
  }

  // 4. Некаталожні комплектуючі та послуги з довідника (src/kits.json -> customComponents)
  if (custom && Number.isFinite(Number(custom.price))) {
    const price = Number(custom.price);
    const oldPrice = Number(custom.oldPrice) > price ? Number(custom.oldPrice) : price;
    return {
      sku: code,
      found: true,
      source: 'custom',
      name: custom.name || code,
      brand: custom.brand || 'Total Energo',
      picture: null,
      currency: normalizeCurrency(custom.currency || 'EUR'),
      nativePrice: price,
      nativeOldPrice: oldPrice,
      stock: null,
      isService: true
    };
  }

  // 5. Не знайдено ніде
  return {
    sku: code,
    found: false,
    source: 'missing',
    name: custom?.name || `Не знайдено (${code})`,
    brand: '',
    picture: null,
    currency: 'EUR',
    nativePrice: 0,
    nativeOldPrice: 0,
    stock,
    isService: false
  };
}

/**
 * Розрахунок одного комплекту
 */
function calculateKitPrice(kit, context = {}) {
  const settings = context.settings || {};
  const rates = context.rates || getEffectiveRates(settings, context.horoshopPricesData);
  const targetCurrency = normalizeCurrency(kit.currency || 'EUR');
  const roundingMode = kit.rounding || settings.defaultRounding || '0.01';
  const discountPercent = Number(kit.discountPercent) || 0;
  const tolerance = Number(settings.priceTolerance) >= 0 ? Number(settings.priceTolerance) : 0.05;

  const breakdown = [];
  let sumPrice = 0;
  let sumOldPrice = 0;
  let missingCount = 0;
  let maxAssemblable = null;

  for (const item of kit.items || []) {
    const qty = Number(item.qty) || 0;
    if (!item.sku || qty <= 0) continue;

    const resolved = resolveComponentPrice(item.sku, context);
    if (!resolved.found) missingCount++;

    const unitPrice = convertCurrency(resolved.nativePrice, resolved.currency, targetCurrency, rates);
    const unitOldPrice = convertCurrency(resolved.nativeOldPrice, resolved.currency, targetCurrency, rates);

    const linePrice = unitPrice * qty;
    const lineOldPrice = unitOldPrice * qty;

    sumPrice += linePrice;
    sumOldPrice += lineOldPrice;

    if (!resolved.isService && resolved.stock !== null) {
      const possible = Math.floor(resolved.stock / qty);
      maxAssemblable = maxAssemblable === null ? possible : Math.min(maxAssemblable, possible);
    }

    breakdown.push({
      ...resolved,
      qty,
      unitPrice: roundPrice(unitPrice, '0.01'),
      unitOldPrice: roundPrice(unitOldPrice, '0.01'),
      linePrice: roundPrice(linePrice, '0.01'),
      lineOldPrice: roundPrice(lineOldPrice, '0.01'),
      targetCurrency
    });
  }

  let finalPrice = sumPrice;
  let finalOldPrice = sumOldPrice;

  if (discountPercent > 0 && discountPercent < 100) {
    finalPrice = sumPrice * (1 - discountPercent / 100);
    // Якщо є знижка на комплект, стара ціна — повна сума до знижки (або стара сума компонентів, якщо вона ще більша)
    finalOldPrice = Math.max(sumOldPrice, sumPrice);
  }

  const roundedPrice = roundPrice(finalPrice, roundingMode);
  const roundedOldPrice = roundPrice(finalOldPrice, roundingMode);
  const hasDiscount = roundedOldPrice - roundedPrice > 0.01;
  const effectiveOldPrice = hasDiscount ? roundedOldPrice : null;

  // Поточна ціна комплекту на Хорошопі
  const hpKit = (context.horoshopItems && context.horoshopItems[kit.sku]) || null;
  const catKit = (context.catalogMap && context.catalogMap[kit.sku]) || null;

  let currentPrice = null;
  let currentOldPrice = null;
  let currentCurrency = targetCurrency;
  let currentSource = 'none';

  if (hpKit && Number(hpKit.price ?? hpKit.p) > 0) {
    const rawCur = normalizeCurrency(hpKit.currency || hpKit.c || targetCurrency);
    currentCurrency = rawCur;
    currentPrice = roundPrice(convertCurrency(Number(hpKit.price ?? hpKit.p), rawCur, targetCurrency, rates), '0.01');
    const rawOld = Number(hpKit.price_old ?? hpKit.o) || 0;
    if (rawOld > Number(hpKit.price ?? hpKit.p)) {
      currentOldPrice = roundPrice(convertCurrency(rawOld, rawCur, targetCurrency, rates), '0.01');
    }
    currentSource = 'horoshop_api';
  } else if (catKit && Number(catKit.price) > 0) {
    currentCurrency = targetCurrency;
    currentPrice = roundPrice(convertCurrency(Number(catKit.price), 'UAH', targetCurrency, rates), '0.01');
    const rawOld = Number(catKit.oldPrice) || 0;
    if (rawOld > Number(catKit.price)) {
      currentOldPrice = roundPrice(convertCurrency(rawOld, 'UAH', targetCurrency, rates), '0.01');
    }
    currentSource = 'catalog_xml';
  }

  const priceDiff = currentPrice !== null ? roundPrice(roundedPrice - currentPrice, '0.01') : null;
  const oldPriceDiff = currentPrice !== null
    ? roundPrice((effectiveOldPrice || 0) - (currentOldPrice || 0), '0.01')
    : null;

  const needsUpdate = Boolean(
    kit.enabled !== false &&
    missingCount === 0 &&
    (currentPrice === null ||
      Math.abs(priceDiff) > tolerance ||
      Math.abs(oldPriceDiff) > tolerance)
  );

  return {
    sku: kit.sku,
    name: kit.name || hpKit?.title || hpKit?.t || catKit?.name || kit.sku,
    picture: catKit?.picture || null,
    horoshopAvailable: catKit ? catKit.horoshopAvailable : null,
    existsInHoroshop: Boolean(hpKit || catKit),
    currency: targetCurrency,
    sumBeforeDiscount: roundPrice(sumPrice, '0.01'),
    calculatedPrice: roundedPrice,
    calculatedOldPrice: effectiveOldPrice,
    hasDiscount,
    currentPrice,
    currentOldPrice,
    currentCurrency,
    currentSource,
    priceDiff,
    oldPriceDiff,
    needsUpdate,
    missingCount,
    maxAssemblable,
    breakdown
  };
}

function buildContext({ kitsData = {}, horoshopPricesData = null, catalog = [], stockOverrides = {} } = {}) {
  const settings = kitsData.settings || {};
  const rates = getEffectiveRates(settings, horoshopPricesData);
  const horoshopItems = (horoshopPricesData && horoshopPricesData.items) || {};
  const catalogMap = {};
  for (const p of catalog) {
    if (p && p.vendorCode) {
      catalogMap[String(p.vendorCode).trim()] = p;
    }
  }
  return {
    settings,
    rates,
    horoshopPricesData,
    horoshopItems,
    catalogMap,
    customComponents: kitsData.customComponents || {},
    stockOverrides
  };
}

module.exports = {
  DEFAULT_RATES,
  roundPrice,
  normalizeCurrency,
  getEffectiveRates,
  convertCurrency,
  detectRatesFromHoroshop,
  resolveComponentPrice,
  calculateKitPrice,
  buildContext
};
