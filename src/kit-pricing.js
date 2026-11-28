// ==========================================
// Спільний модуль розрахунку цін комплектів (UAH / ₴)
// ==========================================

function roundPrice(value, mode = '1') {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;

  if (mode === '10') return Math.round(num / 10) * 10;
  if (mode === '50') return Math.round(num / 50) * 50;
  if (mode === '100') return Math.round(num / 100) * 100;
  return Math.round(num);
}

/**
 * Пошук актуальної ціни одного компонента в гривнях (UAH).
 */
function resolveComponentPrice(sku, options = {}) {
  const code = String(sku || '').trim();
  const {
    catalogMap = {},
    customComponents = {},
    stockOverrides = {}
  } = options;

  const custom = customComponents[code] || null;
  const cat = catalogMap[code] || null;

  const rawStock = stockOverrides[code] !== undefined ? parseInt(stockOverrides[code], 10) : null;
  const stock = rawStock !== null && !Number.isNaN(rawStock) ? Math.max(0, rawStock) : null;

  // 1. Явне ручне перевизначення з довідника
  if (custom && custom.overrideHoroshop === true && Number.isFinite(Number(custom.price))) {
    const price = Math.round(Number(custom.price));
    const oldPrice = Number(custom.oldPrice) > price ? Math.round(Number(custom.oldPrice)) : price;
    return {
      sku: code,
      found: true,
      source: 'override',
      name: custom.name || cat?.name || code,
      brand: custom.brand || cat?.brand || '',
      picture: cat?.picture || null,
      price,
      oldPrice,
      stock,
      isService: !cat
    };
  }

  // 2. Ціна з XML-фіду / каталогу (feeds/catalog.json — завжди в UAH)
  if (cat) {
    if (Number(cat.price) > 0) {
      const price = Math.round(Number(cat.price));
      const rawOld = Number(cat.oldPrice) || 0;
      const oldPrice = rawOld > price ? Math.round(rawOld) : price;
      return {
        sku: code,
        found: true,
        source: 'catalog',
        name: cat.name || custom?.name || code,
        brand: cat.brand || custom?.brand || '',
        picture: cat.picture || null,
        price,
        oldPrice,
        stock,
        isService: false
      };
    }

    // Товар є у фіді, але ціна 0 або відсутня
    return {
      sku: code,
      found: false,
      source: 'zero_price',
      name: cat.name || custom?.name || code,
      brand: cat.brand || custom?.brand || '',
      picture: cat.picture || null,
      price: 0,
      oldPrice: 0,
      stock,
      isService: false
    };
  }

  // 3. Некаталожні комплектуючі та послуги з довідника (src/kits.json -> customComponents)
  if (custom && Number.isFinite(Number(custom.price))) {
    const price = Math.round(Number(custom.price));
    const oldPrice = Number(custom.oldPrice) > price ? Math.round(Number(custom.oldPrice)) : price;
    return {
      sku: code,
      found: true,
      source: 'custom',
      name: custom.name || code,
      brand: custom.brand || 'Total Energo',
      category: custom.category || 'Послуги та схеми',
      picture: null,
      price,
      oldPrice,
      stock: null,
      isService: true
    };
  }

  // 4. Не знайдено
  return {
    sku: code,
    found: false,
    source: 'missing',
    name: custom?.name || `Не знайдено (${code})`,
    brand: '',
    picture: null,
    price: 0,
    oldPrice: 0,
    stock,
    isService: false
  };
}

/**
 * Розрахунок одного комплекту в гривнях (UAH).
 */
function calculateKitPrice(kit, context = {}) {
  const settings = context.settings || {};
  const roundingMode = kit.rounding || settings.defaultRounding || '1';
  const discountPercent = Number(kit.discountPercent) || 0;
  const tolerance = Number(settings.priceTolerance) >= 0 ? Number(settings.priceTolerance) : 5;

  const breakdown = [];
  const errors = [];
  const missingSkuSet = new Set();
  let sumPrice = 0;
  let sumOldPrice = 0;
  let missingCount = 0;

  if (!Array.isArray(kit.items) || kit.items.length === 0) {
    errors.push({
      type: 'empty_kit',
      sku: kit.sku,
      message: 'Комплект не містить жодного компонента'
    });
  }

  for (const item of kit.items || []) {
    const qty = Number(item.qty) || 0;
    if (!item.sku || qty <= 0) continue;

    const resolved = resolveComponentPrice(item.sku, context);
    if (!resolved.found) {
      missingCount++;
      missingSkuSet.add(resolved.sku);
      if (resolved.source === 'zero_price') {
        errors.push({
          type: 'zero_price',
          sku: resolved.sku,
          message: 'Ціна компонента у фіді 0 ₴'
        });
      } else {
        errors.push({
          type: 'missing_component',
          sku: resolved.sku,
          message: 'Артикул компонента зник із фіду (не знайдено в каталозі та довіднику)'
        });
      }
    }

    const linePrice = resolved.price * qty;
    const lineOldPrice = resolved.oldPrice * qty;

    sumPrice += linePrice;
    sumOldPrice += lineOldPrice;

    breakdown.push({
      ...resolved,
      qty,
      unitPrice: resolved.price,
      unitOldPrice: resolved.oldPrice,
      linePrice,
      lineOldPrice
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
  const hasDiscount = roundedOldPrice > roundedPrice;
  const effectiveOldPrice = hasDiscount ? roundedOldPrice : null;

  const catKit = (context.catalogMap && context.catalogMap[kit.sku]) || null;
  const existsInHoroshop = Boolean(catKit);
  let currentPrice = null;
  let currentOldPrice = null;

  if (!existsInHoroshop) {
    errors.push({
      type: 'missing_kit',
      sku: kit.sku,
      message: 'Артикул комплекту відсутній у фіді Хорошопу'
    });
  }

  if (catKit && Number(catKit.price) > 0) {
    currentPrice = Math.round(Number(catKit.price));
    const rawOld = Number(catKit.oldPrice) || 0;
    if (rawOld > currentPrice) {
      currentOldPrice = Math.round(rawOld);
    }
  }

  const priceDiff = currentPrice !== null ? roundedPrice - currentPrice : null;
  const oldPriceDiff = currentPrice !== null
    ? (effectiveOldPrice || 0) - (currentOldPrice || 0)
    : null;

  const hasErrors = errors.length > 0;
  const needsUpdate = Boolean(
    kit.enabled !== false &&
    !hasErrors &&
    missingCount === 0 &&
    existsInHoroshop &&
    (currentPrice === null ||
      Math.abs(priceDiff) > tolerance ||
      Math.abs(oldPriceDiff) > tolerance)
  );

  return {
    sku: kit.sku,
    name: kit.name || catKit?.name || kit.sku,
    picture: catKit?.picture || null,
    horoshopAvailable: catKit ? catKit.horoshopAvailable : null,
    existsInHoroshop,
    currency: 'UAH',
    sumBeforeDiscount: Math.round(sumPrice),
    calculatedPrice: roundedPrice,
    calculatedOldPrice: effectiveOldPrice,
    hasDiscount,
    currentPrice,
    currentOldPrice,
    priceDiff,
    oldPriceDiff,
    needsUpdate,
    missingCount,
    missingSkus: Array.from(missingSkuSet),
    errors,
    hasErrors,
    breakdown
  };
}

function buildContext({ kitsData = {}, catalog = [], stockOverrides = {} } = {}) {
  const settings = kitsData.settings || {};
  const catalogMap = {};
  for (const p of catalog) {
    if (p && p.vendorCode) {
      catalogMap[String(p.vendorCode).trim()] = p;
    }
  }
  return {
    settings,
    catalogMap,
    customComponents: kitsData.customComponents || {},
    stockOverrides
  };
}

module.exports = {
  roundPrice,
  resolveComponentPrice,
  calculateKitPrice,
  buildContext
};
