// ESM-модуль розрахунку цін комплектів для адмін-панелі (ідентичний src/kit-pricing.js)

export const DEFAULT_RATES = {
  UAH: 1,
  EUR: 50.45,
  USD: 46.12
};

export function roundPrice(value, mode = '0.01') {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;

  if (mode === '1') return Math.round(num);
  if (mode === '5') return Math.round(num / 5) * 5;
  if (mode === '10') return Math.round(num / 10) * 10;
  if (mode === 'none') return Math.round(num * 10000) / 10000;
  return Math.round(num * 100) / 100;
}

export function normalizeCurrency(cur) {
  const s = String(cur || '').trim().toUpperCase();
  if (s === 'ГРН' || s === 'UAH' || s === '₴') return 'UAH';
  if (s === 'USD' || s === '$') return 'USD';
  if (s === 'EUR' || s === '€') return 'EUR';
  return s || 'EUR';
}

export function currencySymbol(cur) {
  const c = normalizeCurrency(cur);
  if (c === 'EUR') return '€';
  if (c === 'USD') return '$';
  return '₴';
}

export function getEffectiveRates(settings = {}, horoshopPricesData = null) {
  const base = {
    ...DEFAULT_RATES,
    ...settings.rates
  };

  if (settings.autoDetectRates !== false && horoshopPricesData && horoshopPricesData.detectedRates) {
    const det = horoshopPricesData.detectedRates;
    if (Number(det.EUR) > 0) base.EUR = Number(det.EUR);
    if (Number(det.USD) > 0) base.USD = Number(det.USD);
  }

  base.UAH = 1;
  return base;
}

export function convertCurrency(amount, fromCur, toCur, rates = DEFAULT_RATES) {
  const val = Number(amount);
  if (!Number.isFinite(val)) return 0;

  const from = normalizeCurrency(fromCur);
  const to = normalizeCurrency(toCur);
  if (from === to) return val;

  const fromRate = Number(rates[from]) || 1;
  const toRate = Number(rates[to]) || 1;
  return (val * fromRate) / toRate;
}

export function resolveComponentPrice(sku, options = {}) {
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

  if (custom && custom.overrideHoroshop === true && Number.isFinite(Number(custom.price))) {
    const price = Number(custom.price);
    const oldPrice = Number(custom.oldPrice) > price ? Number(custom.oldPrice) : price;
    return {
      sku: code,
      found: true,
      source: 'override',
      name: custom.name || hp?.title || hp?.t || cat?.name || code,
      brand: custom.brand || hp?.brand || hp?.b || cat?.brand || '',
      picture: cat?.picture || null,
      currency: normalizeCurrency(custom.currency || 'EUR'),
      nativePrice: price,
      nativeOldPrice: oldPrice,
      stock,
      isService: !hp && !cat
    };
  }

  if (hp && Number(hp.price ?? hp.p) >= 0) {
    const price = Number(hp.price ?? hp.p) || 0;
    const rawOld = Number(hp.price_old ?? hp.o) || 0;
    const oldPrice = rawOld > price ? rawOld : price;
    return {
      sku: code,
      found: true,
      source: 'horoshop_api',
      name: hp.title || hp.t || cat?.name || custom?.name || code,
      brand: hp.brand || hp.b || cat?.brand || custom?.brand || '',
      picture: cat?.picture || null,
      currency: normalizeCurrency(hp.currency || hp.c || 'EUR'),
      nativePrice: price,
      nativeOldPrice: oldPrice,
      presence: hp.presence || hp.pr || null,
      stock,
      isService: false
    };
  }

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

  if (custom && Number.isFinite(Number(custom.price))) {
    const price = Number(custom.price);
    const oldPrice = Number(custom.oldPrice) > price ? Number(custom.oldPrice) : price;
    return {
      sku: code,
      found: true,
      source: 'custom',
      name: custom.name || code,
      brand: custom.brand || 'Total Energo',
      category: custom.category || 'Послуги та комплектуючі',
      picture: null,
      currency: normalizeCurrency(custom.currency || 'EUR'),
      nativePrice: price,
      nativeOldPrice: oldPrice,
      stock: null,
      isService: true
    };
  }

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

export function calculateKitPrice(kit, context = {}) {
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
    finalOldPrice = Math.max(sumOldPrice, sumPrice);
  }

  const roundedPrice = roundPrice(finalPrice, roundingMode);
  const roundedOldPrice = roundPrice(finalOldPrice, roundingMode);
  const hasDiscount = roundedOldPrice - roundedPrice > 0.01;
  const effectiveOldPrice = hasDiscount ? roundedOldPrice : null;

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

export function buildContext({ kitsData = {}, horoshopPricesData = null, catalog = [], stockOverrides = {} } = {}) {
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
