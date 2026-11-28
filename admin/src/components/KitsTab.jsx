import { useState, useMemo } from 'react';
import {
  resolveComponentPrice,
  calculateKitPrice,
  buildContext
} from '../utils/kitPricing';
import { CreateKitModal, CustomComponentModal } from './KitModals';

function formatUah(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  return `${Math.round(Number(val)).toLocaleString('uk-UA')} ₴`;
}

function sourceBadge(source) {
  if (source === 'missing') {
    return { label: '⚠️ Немає у фіді', bg: '#fee2e2', color: '#b91c1c' };
  }
  if (source === 'zero_price') {
    return { label: '⚠️ Ціна 0 ₴ у фіді', bg: '#fee2e2', color: '#b91c1c' };
  }
  if (source === 'override') {
    return { label: '🎯 Ручна ціна (₴)', bg: '#fef3c7', color: '#b45309' };
  }
  if (source === 'custom') {
    return { label: '🛠️ Довідник (₴)', bg: '#f1f5f9', color: '#334155' };
  }
  return { label: '📦 Каталог (₴)', bg: '#dcfce7', color: '#166534' };
}

export default function KitsTab({
  kitsData,
  setKitsData,
  catalog = [],
  stockOverrides = {},
  token,
  api,
  loading,
  showToast,
  copyToClipboard,
  loadData,
  loadLogs
}) {
  const [innerTab, setInnerTab] = useState('kits'); // 'kits' | 'components' | 'settings'
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [expandedKits, setExpandedKits] = useState({});
  const [collapsedGroups, setCollapsedGroups] = useState({});
  const [dirty, setDirty] = useState(false);
  const [savingKits, setSavingKits] = useState(false);
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);

  const [addCompQuery, setAddCompQuery] = useState({});
  const [addCompQty, setAddCompQty] = useState({});

  const [compSearch, setCompSearch] = useState('');
  const [compFilter, setCompFilter] = useState('all');

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [cloneSourceKit, setCloneSourceKit] = useState(null);
  const [editingCustomComp, setEditingCustomComp] = useState(null);

  const safeKitsData = useMemo(() => ({
    settings: {
      autoSyncPrices: false,
      defaultRounding: '1',
      priceTolerance: 5,
      ...kitsData?.settings
    },
    customComponents: kitsData?.customComponents || {},
    kits: Array.isArray(kitsData?.kits) ? kitsData.kits : []
  }), [kitsData]);

  const pricingCtx = useMemo(() => buildContext({
    kitsData: safeKitsData,
    catalog,
    stockOverrides
  }), [safeKitsData, catalog, stockOverrides]);

  const calculatedKits = useMemo(() => {
    return safeKitsData.kits.map(kit => ({
      kit,
      calc: calculateKitPrice(kit, pricingCtx)
    }));
  }, [safeKitsData.kits, pricingCtx]);

  const existingGroups = useMemo(() => {
    const set = new Set();
    safeKitsData.kits.forEach(k => {
      if (k.group) set.add(k.group);
    });
    return Array.from(set);
  }, [safeKitsData.kits]);

  const stats = useMemo(() => {
    let enabled = 0;
    let matched = 0;
    let diff = 0;
    let discounted = 0;
    let missing = 0;

    calculatedKits.forEach(({ kit, calc }) => {
      if (kit.enabled !== false) enabled++;
      if (calc.hasErrors) missing++;
      else if (calc.needsUpdate) diff++;
      else matched++;
      if (calc.hasDiscount) discounted++;
    });

    return {
      total: calculatedKits.length,
      enabled,
      matched,
      diff,
      discounted,
      missing
    };
  }, [calculatedKits]);

  const kitAlerts = useMemo(() => {
    const compMap = new Map();
    const missingKits = [];
    let problemKitsCount = 0;

    calculatedKits.forEach(({ kit, calc }) => {
      if (!calc.hasErrors) return;
      problemKitsCount++;
      for (const err of calc.errors || []) {
        if (err.type === 'missing_component' || err.type === 'zero_price') {
          if (!compMap.has(err.sku)) {
            compMap.set(err.sku, { sku: err.sku, type: err.type, kits: [] });
          }
          compMap.get(err.sku).kits.push(kit.sku);
        } else if (err.type === 'missing_kit') {
          missingKits.push(kit.sku);
        }
      }
    });

    return {
      problemKitsCount,
      missingComponents: Array.from(compMap.values()),
      missingKits
    };
  }, [calculatedKits]);

  const filteredKits = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return calculatedKits.filter(({ kit, calc }) => {
      if (groupFilter !== 'all' && kit.group !== groupFilter) return false;

      if (statusFilter === 'enabled' && kit.enabled === false) return false;
      if (statusFilter === 'disabled' && kit.enabled !== false) return false;
      if (statusFilter === 'diff' && !calc.needsUpdate) return false;
      if (statusFilter === 'matched' && (calc.needsUpdate || calc.hasErrors)) return false;
      if (statusFilter === 'discounted' && !calc.hasDiscount) return false;
      if (statusFilter === 'missing' && !calc.hasErrors) return false;

      if (q) {
        const inKit =
          kit.sku.toLowerCase().includes(q) ||
          calc.name.toLowerCase().includes(q) ||
          (kit.group || '').toLowerCase().includes(q);
        const inComp = calc.breakdown.some(
          b => b.sku.toLowerCase().includes(q) || String(b.name || '').toLowerCase().includes(q)
        );
        if (!inKit && !inComp) return false;
      }
      return true;
    });
  }, [calculatedKits, searchQuery, groupFilter, statusFilter]);

  const groupedKits = useMemo(() => {
    const map = new Map();
    for (const entry of filteredKits) {
      const g = entry.kit.group || 'Без групи';
      if (!map.has(g)) map.set(g, []);
      map.get(g).push(entry);
    }
    return Array.from(map.entries()).map(([groupName, entries]) => ({
      groupName,
      entries
    }));
  }, [filteredKits]);

  const allSearchableComponents = useMemo(() => {
    const map = new Map();
    for (const [sku, c] of Object.entries(safeKitsData.customComponents)) {
      map.set(sku, {
        sku,
        name: c.name || sku,
        priceLabel: formatUah(c.price),
        kind: 'Послуга/Довідник'
      });
    }
    for (const p of catalog) {
      const code = String(p.vendorCode || '').trim();
      if (!code) continue;
      if (!map.has(code) || !safeKitsData.customComponents[code]?.overrideHoroshop) {
        map.set(code, {
          sku: code,
          name: p.name || code,
          priceLabel: formatUah(p.price || 0),
          kind: 'Каталог'
        });
      }
    }
    return Array.from(map.values());
  }, [safeKitsData.customComponents, catalog]);

  const allDictionaryComponents = useMemo(() => {
    const usageCount = {};
    for (const kit of safeKitsData.kits) {
      for (const it of kit.items || []) {
        const code = String(it.sku || '').trim();
        if (!code) continue;
        usageCount[code] = (usageCount[code] || 0) + 1;
      }
    }

    const allCodes = new Set([
      ...Object.keys(safeKitsData.customComponents),
      ...Object.keys(usageCount)
    ]);

    return Array.from(allCodes)
      .map(code => {
        const resolved = resolveComponentPrice(code, pricingCtx);
        const customEntry = safeKitsData.customComponents[code] || null;
        const isCatalogItem = Boolean(pricingCtx.catalogMap[code]);
        return {
          ...resolved,
          usedInKits: usageCount[code] || 0,
          customEntry,
          isCatalogItem
        };
      })
      .sort((a, b) => {
        if (a.source === 'missing' && b.source !== 'missing') return -1;
        if (b.source === 'missing' && a.source !== 'missing') return 1;
        return b.usedInKits - a.usedInKits || a.sku.localeCompare(b.sku);
      });
  }, [safeKitsData, pricingCtx]);

  const filteredDictionaryComponents = useMemo(() => {
    const q = compSearch.toLowerCase().trim();
    return allDictionaryComponents.filter(c => {
      if (compFilter === 'custom' && c.source !== 'custom') return false;
      if (compFilter === 'catalog' && c.source !== 'catalog') return false;
      if (compFilter === 'override' && c.source !== 'override') return false;
      if (compFilter === 'missing' && c.source !== 'missing') return false;
      if (q) {
        return c.sku.toLowerCase().includes(q) || String(c.name || '').toLowerCase().includes(q);
      }
      return true;
    });
  }, [allDictionaryComponents, compSearch, compFilter]);

  // ── Mutators ───────────────────────────────────────────────────
  const updateKitsState = (updater) => {
    setKitsData(prev => {
      const base = {
        settings: { ...safeKitsData.settings, ...prev?.settings },
        customComponents: { ...(prev?.customComponents || safeKitsData.customComponents) },
        kits: [...(prev?.kits || safeKitsData.kits)]
      };
      return updater(base);
    });
    setDirty(true);
  };

  const updateKitBySku = (kitSku, patchFn) => {
    updateKitsState(draft => ({
      ...draft,
      kits: draft.kits.map(k => (k.sku === kitSku ? patchFn(k) : k))
    }));
  };

  const handleToggleKitEnabled = (kitSku) => {
    updateKitBySku(kitSku, k => ({ ...k, enabled: k.enabled === false }));
  };

  const handleUpdateItemQty = (kitSku, itemIndex, newQtyRaw) => {
    const parsed = parseInt(newQtyRaw, 10);
    const qty = Number.isNaN(parsed) || parsed < 1 ? 1 : parsed;
    updateKitBySku(kitSku, k => ({
      ...k,
      items: k.items.map((it, idx) => (idx === itemIndex ? { ...it, qty } : it))
    }));
  };

  const handleRemoveItem = (kitSku, itemIndex) => {
    updateKitBySku(kitSku, k => ({
      ...k,
      items: k.items.filter((_, idx) => idx !== itemIndex)
    }));
  };

  const handleAddComponentToKit = (kitSku, compSku, qtyRaw = 1) => {
    const code = String(compSku || '').trim();
    if (!code) return;
    const qty = Math.max(1, parseInt(qtyRaw, 10) || 1);

    updateKitBySku(kitSku, k => {
      const existingIdx = (k.items || []).findIndex(it => String(it.sku).trim() === code);
      if (existingIdx >= 0) {
        return {
          ...k,
          items: k.items.map((it, idx) =>
            idx === existingIdx ? { ...it, qty: (Number(it.qty) || 0) + qty } : it
          )
        };
      }
      return {
        ...k,
        items: [...(k.items || []), { sku: code, qty }]
      };
    });

    setAddCompQuery(prev => ({ ...prev, [kitSku]: '' }));
    setAddCompQty(prev => ({ ...prev, [kitSku]: 1 }));
    showToast(`➕ Додано ${code} (${qty} шт.) до ${kitSku}`);
  };

  const handleCreateOrCloneKit = (newKit) => {
    updateKitsState(draft => ({
      ...draft,
      kits: [newKit, ...draft.kits]
    }));
    setShowCreateModal(false);
    setCloneSourceKit(null);
    setExpandedKits(prev => ({ ...prev, [newKit.sku]: true }));
    setCollapsedGroups(prev => ({ ...prev, [newKit.group]: false }));
    showToast(`🧩 Створено комплект ${newKit.sku}. Відредагуйте склад і натисніть "Зберегти"!`);
  };

  const handleDeleteKit = (kitSku) => {
    if (!window.confirm(`Видалити комплект ${kitSku} зі списку керування?\n(Сам товар на Хорошопі не видаляється)`)) {
      return;
    }
    updateKitsState(draft => ({
      ...draft,
      kits: draft.kits.filter(k => k.sku !== kitSku)
    }));
    showToast(`🗑️ Комплект ${kitSku} прибрано зі списку`);
  };

  const handleSaveCustomComponent = (compSku, compPayload) => {
    updateKitsState(draft => ({
      ...draft,
      customComponents: {
        ...draft.customComponents,
        [compSku]: compPayload
      }
    }));
    setEditingCustomComp(null);
    showToast(`💾 Збережено ціну для компонента ${compSku}`);
  };

  const handleRemoveCustomOverride = (compSku, isCatalogItem) => {
    const msg = isCatalogItem
      ? `Скинути ручну ціну для ${compSku} та повернути авто-ціну з каталогу?`
      : `Видалити некаталожну позицію ${compSku} з довідника?`;
    if (!window.confirm(msg)) return;

    updateKitsState(draft => {
      const next = { ...draft.customComponents };
      delete next[compSku];
      return { ...draft, customComponents: next };
    });
    showToast(`↩️ Оновлено довідник для ${compSku}`);
  };

  const handleSaveKitsToGitHub = async () => {
    if (!token) {
      showToast('❌ Спочатку вкажіть GitHub Token у налаштуваннях');
      return;
    }
    setSavingKits(true);
    try {
      await api.saveFile(
        'src/kits.json',
        JSON.stringify(safeKitsData, null, 2),
        null,
        'Update kits configuration via UI'
      );
      setDirty(false);
      if (safeKitsData.settings.autoSyncPrices) {
        showToast('💾 Збережено! Запускаємо оновлення цін комплектів у Хорошоп...');
        await api.triggerWorkflow();
      } else {
        showToast('✅ Конфігурацію комплектів збережено! (Запис у Хорошоп API вимкнено)');
      }
    } catch (e) {
      console.error(e);
      showToast('❌ Помилка збереження: ' + (e?.message || ''));
    } finally {
      setSavingKits(false);
    }
  };

  const handleRefreshCatalogPrices = async () => {
    if (!token) return;
    setRefreshingCatalog(true);
    showToast('⏳ Оновлюємо ціни та знижки з фіду Хорошопу (~45 сек)...');
    try {
      const startTime = Date.now();
      await api.triggerWorkflow();
      for (let i = 0; i < 24; i++) {
        await new Promise(r => setTimeout(r, 4000));
        try {
          const runs = await api.getWorkflowRuns(5);
          const currentRun = runs.find(
            r => r.name === 'Update Monomarket Feeds' && new Date(r.created_at).getTime() >= startTime - 15000
          );
          if (currentRun && currentRun.status === 'completed') break;
        } catch {
          // ignore transient poll error
        }
      }
      await loadData();
      if (loadLogs) loadLogs();
      showToast('✅ Актуальні ціни та знижки з Хорошопу завантажено!');
    } catch (e) {
      showToast('❌ Помилка оновлення: ' + (e?.message || ''));
    } finally {
      setRefreshingCatalog(false);
    }
  };

  const handleExportKitsExcel = async () => {
    const XLSX = await import('xlsx');
    const summaryRows = calculatedKits.map(({ kit, calc }) => ({
      'Артикул комплекту': kit.sku,
      'Група': kit.group || '',
      'Назва': calc.name,
      'Увімкнено': kit.enabled !== false ? 'Так' : 'Ні',
      'Ціна на сайті (₴)': calc.currentPrice ?? '',
      'Стара ціна на сайті (₴)': calc.currentOldPrice ?? '',
      'Розрахована ціна (₴)': calc.calculatedPrice,
      'Розрахована стара ціна (₴)': calc.calculatedOldPrice ?? '',
      'Різниця (₴)': calc.priceDiff ?? '',
      'Знижка комплекту (%)': kit.discountPercent || 0,
      'К-сть позицій': calc.breakdown.length
    }));

    const detailRows = [];
    calculatedKits.forEach(({ kit, calc }) => {
      calc.breakdown.forEach(b => {
        detailRows.push({
          'Артикул комплекту': kit.sku,
          'Назва комплекту': calc.name,
          'Артикул компонента': b.sku,
          'Назва компонента': b.name,
          'Джерело ціни': b.source,
          'Кількість': b.qty,
          'Ціна од. (₴)': b.unitPrice,
          'Стара ціна од. (₴)': b.unitOldPrice > b.unitPrice ? b.unitOldPrice : '',
          'Сума (₴)': b.linePrice,
          'Залишок на складі': b.stock ?? 'Послуга'
        });
      });
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Комплекти');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows), 'Деталізація складу');
    XLSX.writeFile(wb, `kits_pricing_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleToggleAutoSync = (checked) => {
    if (checked) {
      const ok = window.confirm(
        'УВАГА! Ви вмикаєте автоматичний запис розрахованих цін комплектів у Хорошоп по API.\n\n' +
        'Після натискання "Зберегти комплекти" скрипт оновлюватиме price та price_old (у UAH) для увімкнених комплектів кожні 30 хвилин.\n\n' +
        'Ви впевнені, що перевірили всі комплекти?'
      );
      if (!ok) return;
    }
    updateKitsState(draft => ({
      ...draft,
      settings: {
        ...draft.settings,
        autoSyncPrices: checked
      }
    }));
  };

  return (
    <div>
      {/* Header */}
      <div className="header" style={{ marginBottom: '1.25rem' }}>
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <span style={{
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              width: '36px', height: '36px', borderRadius: '10px',
              background: '#f0fdfa', color: '#0d9488', fontSize: '1.15rem', border: '1px solid #99f6e4'
            }}>🧩</span>
            <span>Комплекти та калькуляція цін</span>
            {safeKitsData.settings.autoSyncPrices ? (
              <span style={{ fontSize: '0.78rem', padding: '0.25rem 0.65rem', borderRadius: '999px', background: '#dcfce7', color: '#166534', fontWeight: 700 }}>
                🟢 Авто-запис у Хорошоп API активний
              </span>
            ) : (
              <span style={{ fontSize: '0.78rem', padding: '0.25rem 0.65rem', borderRadius: '999px', background: '#fef3c7', color: '#92400e', fontWeight: 700, border: '1px solid #fde68a' }}>
                🔒 API запис вимкнено (безпечний режим контролю)
              </span>
            )}
          </h1>
          <p style={{ color: 'var(--text-muted)', margin: 0 }}>
            Усі ціни та знижки беруться напряму з фіду Хорошопу в гривнях (₴) і автоматично підсумовуються по складу кожного комплекту
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn"
            style={{ background: '#ffffff', color: '#0f172a', border: '1px solid #cbd5e1' }}
            onClick={() => { setCloneSourceKit(null); setShowCreateModal(true); }}
          >
            ➕ Новий комплект
          </button>
          <button
            type="button"
            className="btn"
            style={{ background: '#ffffff', color: '#0f172a', border: '1px solid #cbd5e1' }}
            onClick={handleExportKitsExcel}
            title="Завантажити порівняльну таблицю комплектів та їх складу в Excel"
          >
            📥 Експорт Excel
          </button>
          <button
            type="button"
            className="btn"
            style={{ background: '#4360a0', color: '#fff' }}
            onClick={handleRefreshCatalogPrices}
            disabled={refreshingCatalog || loading || savingKits || !token}
            title="Оновити ціни та знижки з фіду Хорошопу"
          >
            {refreshingCatalog ? <span className="loader" style={{ width: '15px', height: '15px' }}></span> : '🔄 Оновити ціни з фіду'}
          </button>
          <button
            type="button"
            className="btn"
            style={{
              background: dirty ? '#0d9488' : '#10b981',
              color: '#fff',
              boxShadow: dirty ? '0 0 0 3px rgba(13, 148, 136, 0.25)' : 'none'
            }}
            onClick={handleSaveKitsToGitHub}
            disabled={savingKits || loading || !token}
          >
            {savingKits ? <span className="loader" style={{ width: '15px', height: '15px' }}></span> : `💾 Зберегти комплекти${dirty ? ' *' : ''}`}
          </button>
        </div>
      </div>

      {/* Critical Alert Banner for Missing SKUs / Zero Prices */}
      {catalog.length > 0 && kitAlerts.problemKitsCount > 0 && (
        <div style={{
          padding: '1rem 1.25rem', marginBottom: '1.25rem', borderRadius: '12px',
          background: '#fef2f2', border: '1.5px solid #fca5a5', color: '#991b1b'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontWeight: 800, fontSize: '0.98rem', marginBottom: '0.35rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                <span>🚨</span>
                <span>Виявлено проблеми зі складом комплектів ({kitAlerts.problemKitsCount} компл.)</span>
              </div>
              <div style={{ fontSize: '0.84rem', color: '#7f1d1d', marginBottom: '0.6rem' }}>
                Оновлення цін для проблемних комплектів <strong>автоматично заблоковано</strong>, доки артикули не повернуться у фід або ви не виправите склад.
              </div>
              {kitAlerts.missingComponents.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center', marginBottom: kitAlerts.missingKits.length ? '0.5rem' : 0 }}>
                  <span style={{ fontSize: '0.8rem', fontWeight: 700 }}>Зниклі / 0 ₴ компоненти:</span>
                  {kitAlerts.missingComponents.map(mc => (
                    <button
                      key={mc.sku}
                      type="button"
                      onClick={() => {
                        setInnerTab('kits');
                        setSearchQuery(mc.sku);
                        setGroupFilter('all');
                        setStatusFilter('all');
                      }}
                      style={{
                        background: '#ffffff', color: '#b91c1c', border: '1px solid #f87171',
                        borderRadius: '999px', padding: '0.2rem 0.65rem', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer'
                      }}
                      title="Натисніть, щоб показати всі комплекти з цим артикулом"
                    >
                      ⚠️ {mc.sku} — {mc.type === 'zero_price' ? 'ціна 0 ₴' : 'немає у фіді'} ({mc.kits.length} компл.)
                    </button>
                  ))}
                </div>
              )}
              {kitAlerts.missingKits.length > 0 && (
                <div style={{ fontSize: '0.8rem', color: '#991b1b' }}>
                  <strong>Комплекти відсутні у фіді Хорошопу:</strong> {kitAlerts.missingKits.join(', ')}
                </div>
              )}
            </div>
            <button
              type="button"
              className="btn"
              style={{ background: '#dc2626', color: '#fff', padding: '0.45rem 0.9rem', fontSize: '0.82rem', flexShrink: 0 }}
              onClick={() => {
                setInnerTab('kits');
                setSearchQuery('');
                setGroupFilter('all');
                setStatusFilter('missing');
              }}
            >
              Показати проблемні ({kitAlerts.problemKitsCount})
            </button>
          </div>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.1rem' }}>
        <button
          type="button"
          onClick={() => setInnerTab('kits')}
          style={{
            padding: '0.65rem 1.2rem', background: 'none', border: 'none',
            borderBottom: innerTab === 'kits' ? '2.5px solid #0d9488' : '2.5px solid transparent',
            color: innerTab === 'kits' ? '#0d9488' : '#475569',
            fontWeight: 700, fontSize: '0.95rem', cursor: 'pointer'
          }}
        >
          📋 Комплекти ({safeKitsData.kits.length})
        </button>
        <button
          type="button"
          onClick={() => setInnerTab('components')}
          style={{
            padding: '0.65rem 1.2rem', background: 'none', border: 'none',
            borderBottom: innerTab === 'components' ? '2.5px solid #0d9488' : '2.5px solid transparent',
            color: innerTab === 'components' ? '#0d9488' : '#475569',
            fontWeight: 700, fontSize: '0.95rem', cursor: 'pointer'
          }}
        >
          🧱 Компоненти та послуги ({allDictionaryComponents.length})
        </button>
        <button
          type="button"
          onClick={() => setInnerTab('settings')}
          style={{
            padding: '0.65rem 1.2rem', background: 'none', border: 'none',
            borderBottom: innerTab === 'settings' ? '2.5px solid #0d9488' : '2.5px solid transparent',
            color: innerTab === 'settings' ? '#0d9488' : '#475569',
            fontWeight: 700, fontSize: '0.95rem', cursor: 'pointer'
          }}
        >
          ⚙️ Налаштування та API
        </button>
      </div>

      {/* TAB 1: KITS LIST */}
      {innerTab === 'kits' && (
        <>
          <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
            <div
              className="stat-card"
              style={{ cursor: 'pointer', padding: '1.1rem', border: statusFilter === 'all' ? '2px solid #0d9488' : '1px solid var(--border-color)', background: statusFilter === 'all' ? '#f0fdfa' : '#fff' }}
              onClick={() => setStatusFilter('all')}
            >
              <div className="stat-label">Всього комплектів</div>
              <div className="stat-value" style={{ fontSize: '1.85rem', color: '#0d9488' }}>{stats.total}</div>
            </div>
            <div
              className="stat-card"
              style={{ cursor: 'pointer', padding: '1.1rem', border: statusFilter === 'matched' ? '2px solid #10b981' : '1px solid var(--border-color)', background: statusFilter === 'matched' ? '#ecfdf5' : '#fff' }}
              onClick={() => setStatusFilter(statusFilter === 'matched' ? 'all' : 'matched')}
            >
              <div className="stat-label">✅ Ціна збігається</div>
              <div className="stat-value" style={{ fontSize: '1.85rem', color: '#10b981' }}>{stats.matched}</div>
            </div>
            <div
              className="stat-card"
              style={{ cursor: 'pointer', padding: '1.1rem', border: statusFilter === 'diff' ? '2px solid #f59e0b' : '1px solid var(--border-color)', background: statusFilter === 'diff' ? '#fffbeb' : '#fff' }}
              onClick={() => setStatusFilter(statusFilter === 'diff' ? 'all' : 'diff')}
            >
              <div className="stat-label">🔸 Є різниця з сайтом</div>
              <div className="stat-value" style={{ fontSize: '1.85rem', color: '#d97706' }}>{stats.diff}</div>
            </div>
            <div
              className="stat-card"
              style={{ cursor: 'pointer', padding: '1.1rem', border: statusFilter === 'discounted' ? '2px solid #8b5cf6' : '1px solid var(--border-color)', background: statusFilter === 'discounted' ? '#f5f3ff' : '#fff' }}
              onClick={() => setStatusFilter(statusFilter === 'discounted' ? 'all' : 'discounted')}
            >
              <div className="stat-label">🏷️ Зі старою ціною</div>
              <div className="stat-value" style={{ fontSize: '1.85rem', color: '#7c3aed' }}>{stats.discounted}</div>
            </div>
            <div
              className="stat-card"
              style={{ cursor: 'pointer', padding: '1.1rem', border: statusFilter === 'missing' ? '2px solid #ef4444' : '1px solid var(--border-color)', background: statusFilter === 'missing' ? '#fef2f2' : '#fff' }}
              onClick={() => setStatusFilter(statusFilter === 'missing' ? 'all' : 'missing')}
            >
              <div className="stat-label">⚠️ Помилки / зниклі</div>
              <div className="stat-value" style={{ fontSize: '1.85rem', color: stats.missing > 0 ? '#ef4444' : '#94a3b8' }}>{stats.missing}</div>
            </div>
          </div>

          <div className="glass-panel" style={{ padding: '1.15rem', marginBottom: '1.25rem' }}>
            <div style={{ display: 'flex', gap: '0.85rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ position: 'relative', flex: 1, minWidth: '260px' }}>
                <span style={{ position: 'absolute', left: '0.9rem', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}>🔍</span>
                <input
                  type="text"
                  className="input-field"
                  placeholder="Пошук за артикулом комплекту, назвою АБО артикулом компонента (напр. PYLUS5000TE)..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  style={{ paddingLeft: '2.4rem' }}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    style={{ position: 'absolute', right: '0.8rem', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}
                  >
                    ✕
                  </button>
                )}
              </div>

              <select
                className="input-field"
                style={{ width: 'auto', minWidth: '240px' }}
                value={groupFilter}
                onChange={e => setGroupFilter(e.target.value)}
              >
                <option value="all">📁 Усі групи ({existingGroups.length})</option>
                {existingGroups.map(g => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>

              <select
                className="input-field"
                style={{ width: 'auto', minWidth: '210px' }}
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}
              >
                <option value="all">👁️ Усі статуси ({stats.total})</option>
                <option value="diff">🔸 Є різниця з сайтом ({stats.diff})</option>
                <option value="matched">✅ Ціна збігається ({stats.matched})</option>
                <option value="discounted">🏷️ Є стара ціна ({stats.discounted})</option>
                <option value="enabled">🟢 Увімкнені ({stats.enabled})</option>
                <option value="disabled">⏸️ На паузі ({stats.total - stats.enabled})</option>
                <option value="missing">⚠️ Помилки / зниклі ({stats.missing})</option>
              </select>

              <div style={{ display: 'flex', gap: '0.4rem' }}>
                <button
                  type="button"
                  className="btn"
                  style={{ background: '#f8fafc', color: '#334155', border: '1px solid #cbd5e1', padding: '0.5rem 0.75rem', fontSize: '0.8rem' }}
                  onClick={() => {
                    const next = {};
                    existingGroups.forEach(g => { next[g] = false; });
                    setCollapsedGroups(next);
                  }}
                >
                  ▼ Розгорнути групи
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ background: '#f8fafc', color: '#334155', border: '1px solid #cbd5e1', padding: '0.5rem 0.75rem', fontSize: '0.8rem' }}
                  onClick={() => {
                    const next = {};
                    existingGroups.forEach(g => { next[g] = true; });
                    setCollapsedGroups(next);
                    setExpandedKits({});
                  }}
                >
                  ▶ Згорнути все
                </button>
              </div>
            </div>
          </div>

          {groupedKits.length === 0 ? (
            <div className="glass-panel" style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-muted)' }}>
              Комплектів за цим фільтром не знайдено.
            </div>
          ) : (
            groupedKits.map(({ groupName, entries }) => {
              const isGroupCollapsed = !searchQuery.trim() && groupFilter === 'all' && statusFilter === 'all'
                ? Boolean(collapsedGroups[groupName])
                : false;
              const groupDiffCount = entries.filter(e => e.calc.needsUpdate).length;

              return (
                <div key={groupName} className="glass-panel" style={{ padding: 0, marginBottom: '1rem', overflow: 'hidden' }}>
                  <div
                    onClick={() => setCollapsedGroups(prev => ({ ...prev, [groupName]: !isGroupCollapsed }))}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      padding: '0.9rem 1.25rem', cursor: 'pointer', userSelect: 'none',
                      background: isGroupCollapsed ? '#ffffff' : '#f0fdfa',
                      borderBottom: isGroupCollapsed ? 'none' : '1px solid #ccfbf1'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '1.1rem' }}>📦</span>
                      <span style={{ fontWeight: 800, fontSize: '1.02rem', color: '#0f172a' }}>{groupName}</span>
                      <span className="badge" style={{ background: '#e2e8f0', color: '#334155' }}>
                        {entries.length} компл.
                      </span>
                      {groupDiffCount > 0 && (
                        <span className="badge" style={{ background: '#fef3c7', color: '#b45309' }}>
                          Різниця ціни: {groupDiffCount}
                        </span>
                      )}
                    </div>
                    <span style={{ color: '#64748b', fontSize: '1rem' }}>{isGroupCollapsed ? '▶' : '▼'}</span>
                  </div>

                  {!isGroupCollapsed && (
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ margin: 0, width: '100%', borderCollapse: 'collapse' }}>
                        <thead>
                          <tr style={{ background: '#f8fafc', fontSize: '0.76rem' }}>
                            <th style={{ padding: '0.7rem 0.75rem', width: '70px', textAlign: 'center' }}>Авто</th>
                            <th style={{ padding: '0.7rem 0.5rem', width: '54px', textAlign: 'center' }}>Фото</th>
                            <th style={{ padding: '0.7rem 0.75rem', width: '155px' }}>Артикул</th>
                            <th style={{ padding: '0.7rem 0.75rem' }}>Назва комплекту</th>
                            <th style={{ padding: '0.7rem 0.75rem', width: '115px', textAlign: 'center' }}>Склад</th>
                            <th style={{ padding: '0.7rem 0.75rem', width: '145px', textAlign: 'right' }}>На сайті зараз</th>
                            <th style={{ padding: '0.7rem 0.75rem', width: '155px', textAlign: 'right' }}>Сума компонентів</th>
                            <th style={{ padding: '0.7rem 0.75rem', width: '135px', textAlign: 'right' }}>Різниця</th>
                            <th style={{ padding: '0.7rem 0.75rem', width: '130px', textAlign: 'center' }}>Дії</th>
                          </tr>
                        </thead>
                        <tbody>
                          {entries.map(({ kit, calc }) => {
                            const isOpen = Boolean(expandedKits[kit.sku]);
                            const totalUnits = (kit.items || []).reduce((acc, i) => acc + (Number(i.qty) || 0), 0);
                            const curQuery = addCompQuery[kit.sku] || '';
                            const curQty = addCompQty[kit.sku] ?? 1;
                            const candidateList = curQuery.trim().length >= 1
                              ? allSearchableComponents
                                  .filter(c =>
                                    c.sku.toLowerCase().includes(curQuery.toLowerCase().trim()) ||
                                    c.name.toLowerCase().includes(curQuery.toLowerCase().trim())
                                  )
                                  .slice(0, 12)
                              : [];

                            return (
                              <KitRowWithDrawer
                                key={kit.sku}
                                kit={kit}
                                calc={calc}
                                totalUnits={totalUnits}
                                isOpen={isOpen}
                                existingGroups={existingGroups}
                                curQuery={curQuery}
                                curQty={curQty}
                                candidateList={candidateList}
                                onToggleOpen={() => setExpandedKits(prev => ({ ...prev, [kit.sku]: !isOpen }))}
                                onToggleEnabled={() => handleToggleKitEnabled(kit.sku)}
                                onCopySku={() => copyToClipboard(kit.sku)}
                                onClone={() => { setCloneSourceKit(kit); setShowCreateModal(true); }}
                                onDelete={() => handleDeleteKit(kit.sku)}
                                onUpdateKit={(patchFn) => updateKitBySku(kit.sku, patchFn)}
                                onUpdateItemQty={(idx, val) => handleUpdateItemQty(kit.sku, idx, val)}
                                onRemoveItem={(idx) => handleRemoveItem(kit.sku, idx)}
                                onEditComponentPrice={(b) => {
                                  const existingCustom = safeKitsData.customComponents[b.sku];
                                  setEditingCustomComp({
                                    sku: b.sku,
                                    name: b.name,
                                    brand: b.brand,
                                    category: existingCustom?.category || 'Послуги та схеми',
                                    price: existingCustom?.price ?? b.unitPrice,
                                    oldPrice: existingCustom?.oldPrice ?? (b.unitOldPrice > b.unitPrice ? b.unitOldPrice : ''),
                                    overrideHoroshop: true,
                                    isCatalogItem: b.source === 'catalog' || Boolean(pricingCtx.catalogMap[b.sku])
                                  });
                                }}
                                onQueryChange={(val) => setAddCompQuery(prev => ({ ...prev, [kit.sku]: val }))}
                                onQtyChange={(val) => setAddCompQty(prev => ({ ...prev, [kit.sku]: val }))}
                                onAddComponent={(compSku, q) => handleAddComponentToKit(kit.sku, compSku, q)}
                              />
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </>
      )}

      {/* TAB 2: MASTER COMPONENTS & SERVICES DICTIONARY */}
      {innerTab === 'components' && (
        <div className="glass-panel" style={{ padding: '1.25rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              <h3 style={{ margin: 0 }}>🧱 Єдиний довідник компонентів та послуг (₴)</h3>
              <p style={{ margin: '0.25rem 0 0', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                Усі комплектуючі, задіяні в комплектах. Зміна ціни послуги або ручної ціни миттєво перераховує всі пов&apos;язані комплекти.
              </p>
            </div>
            <button
              type="button"
              className="btn"
              style={{ background: '#0d9488', color: '#fff' }}
              onClick={() => setEditingCustomComp({ category: 'Послуги та схеми' })}
            >
              ➕ Додати послугу / деталь
            </button>
          </div>

          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
            <input
              type="text"
              className="input-field"
              style={{ flex: 1, minWidth: '240px' }}
              placeholder="Пошук компонента за артикулом або назвою..."
              value={compSearch}
              onChange={e => setCompSearch(e.target.value)}
            />
            <select
              className="input-field"
              style={{ width: 'auto', minWidth: '250px' }}
              value={compFilter}
              onChange={e => setCompFilter(e.target.value)}
            >
              <option value="all">Усі компоненти ({allDictionaryComponents.length})</option>
              <option value="custom">🛠️ Послуги та некаталожні ({allDictionaryComponents.filter(c => c.source === 'custom').length})</option>
              <option value="catalog">📦 Товари з каталогу ({allDictionaryComponents.filter(c => c.source === 'catalog').length})</option>
              <option value="override">🎯 З ручною ціною ({allDictionaryComponents.filter(c => c.source === 'override').length})</option>
              <option value="missing">⚠️ Не знайдені ({allDictionaryComponents.filter(c => c.source === 'missing').length})</option>
            </select>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: '#f8fafc', fontSize: '0.76rem' }}>
                  <th style={{ padding: '0.75rem' }}>Артикул</th>
                  <th style={{ padding: '0.75rem' }}>Назва позиції</th>
                  <th style={{ padding: '0.75rem' }}>Джерело ціни</th>
                  <th style={{ padding: '0.75rem', textAlign: 'right' }}>Ціна (₴)</th>
                  <th style={{ padding: '0.75rem', textAlign: 'center' }}>Склад</th>
                  <th style={{ padding: '0.75rem', textAlign: 'center' }}>Використання</th>
                  <th style={{ padding: '0.75rem', textAlign: 'right' }}>Дії</th>
                </tr>
              </thead>
              <tbody>
                {filteredDictionaryComponents.map(comp => {
                  const badge = sourceBadge(comp.source);
                  return (
                    <tr key={comp.sku} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.7rem 0.75rem' }}>
                        <code
                          onClick={() => copyToClipboard(comp.sku)}
                          style={{ background: '#f1f5f9', padding: '0.2rem 0.45rem', borderRadius: '4px', fontWeight: 700, cursor: 'pointer' }}
                          title="Натисніть, щоб скопіювати"
                        >
                          {comp.sku}
                        </code>
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem', fontWeight: 500 }}>{comp.name}</td>
                      <td style={{ padding: '0.7rem 0.75rem' }}>
                        <span style={{ background: badge.bg, color: badge.color, padding: '0.2rem 0.55rem', borderRadius: '6px', fontSize: '0.76rem', fontWeight: 600 }}>
                          {badge.label}
                        </span>
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem', textAlign: 'right', fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap' }}>
                        {formatUah(comp.price)}
                        {comp.oldPrice > comp.price && (
                          <div style={{ fontSize: '0.75rem', color: '#94a3b8', textDecoration: 'line-through' }}>
                            {formatUah(comp.oldPrice)}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem', textAlign: 'center' }}>
                        {comp.isService ? (
                          <span style={{ fontSize: '0.78rem', color: '#64748b' }}>Послуга</span>
                        ) : comp.stock !== null ? (
                          <span style={{
                            padding: '0.18rem 0.5rem', borderRadius: '5px', fontWeight: 700, fontSize: '0.8rem',
                            background: comp.stock > 0 ? '#dcfce7' : '#fee2e2',
                            color: comp.stock > 0 ? '#15803d' : '#b91c1c'
                          }}>
                            {comp.stock} шт.
                          </span>
                        ) : (
                          <span style={{ color: '#94a3b8' }}>—</span>
                        )}
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem', textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setInnerTab('kits');
                            setSearchQuery(comp.sku);
                            setGroupFilter('all');
                            setStatusFilter('all');
                          }}
                          style={{
                            background: '#f0fdfa', color: '#0d9488', border: '1px solid #99f6e4',
                            borderRadius: '999px', padding: '0.2rem 0.65rem', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer'
                          }}
                          title="Показати всі комплекти з цим компонентом"
                        >
                          {comp.usedInKits} компл. →
                        </button>
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '0.3rem 0.6rem', fontSize: '0.78rem', background: '#f8fafc', color: '#0f172a', border: '1px solid #cbd5e1', marginRight: '0.35rem' }}
                          onClick={() => setEditingCustomComp({
                            sku: comp.sku,
                            name: comp.name,
                            brand: comp.brand,
                            category: comp.customEntry?.category || 'Послуги та схеми',
                            price: comp.customEntry?.price ?? comp.price,
                            oldPrice: comp.customEntry?.oldPrice ?? (comp.oldPrice > comp.price ? comp.oldPrice : ''),
                            overrideHoroshop: comp.isCatalogItem ? true : Boolean(comp.customEntry?.overrideHoroshop),
                            isCatalogItem: comp.isCatalogItem
                          })}
                        >
                          ✏️ {comp.isCatalogItem && comp.source !== 'override' ? 'Ручна ціна' : 'Змінити'}
                        </button>
                        {comp.customEntry && (
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: '0.3rem 0.55rem', fontSize: '0.78rem', background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca' }}
                            onClick={() => handleRemoveCustomOverride(comp.sku, comp.isCatalogItem)}
                            title={comp.isCatalogItem ? 'Повернути авто-ціну з каталогу' : 'Видалити з довідника'}
                          >
                            {comp.isCatalogItem ? '↩️ Авто' : '🗑️'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: SETTINGS & HOROSHOP API SYNC GUARD */}
      {innerTab === 'settings' && (
        <div className="glass-panel" style={{ padding: '1.75rem', maxWidth: '760px' }}>
          <h3 style={{ marginTop: 0 }}>⚙️ Налаштування розрахунку та синхронізації API</h3>

          <div style={{
            padding: '1.25rem', borderRadius: '12px', marginBottom: '1.5rem',
            background: safeKitsData.settings.autoSyncPrices ? '#ecfdf5' : '#fffbeb',
            border: safeKitsData.settings.autoSyncPrices ? '1px solid #6ee7b7' : '1px solid #fde68a'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: '1rem', color: '#0f172a', marginBottom: '0.25rem' }}>
                  {safeKitsData.settings.autoSyncPrices
                    ? '🟢 Автоматичне внесення цін комплектів у Хорошоп по API — УВІМКНЕНО'
                    : '🔒 Автоматичне внесення цін комплектів у Хорошоп по API — ВИМКНЕНО'}
                </div>
                <div style={{ fontSize: '0.85rem', color: '#475569', lineHeight: 1.5 }}>
                  Коли перемикач вимкнено, система працює в <strong>безпечному режимі контролю</strong>: бере актуальні ціни в гривнях із фіду Хорошопу, рахує суми та показує різницю, але <strong>жодних змін цін у Хорошоп не відправляє</strong>.
                </div>
              </div>
              <label className="toggle-switch" style={{ flexShrink: 0 }}>
                <input
                  type="checkbox"
                  checked={Boolean(safeKitsData.settings.autoSyncPrices)}
                  onChange={e => handleToggleAutoSync(e.target.checked)}
                />
                <span className="slider"></span>
              </label>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                Заокруглення ціни за замовчуванням
              </label>
              <select
                className="input-field"
                value={safeKitsData.settings.defaultRounding || '1'}
                onChange={e => updateKitsState(d => ({
                  ...d,
                  settings: { ...d.settings, defaultRounding: e.target.value }
                }))}
              >
                <option value="1">До 1 ₴ (точні гривні)</option>
                <option value="10">Кратне 10 ₴</option>
                <option value="50">Кратне 50 ₴</option>
                <option value="100">Кратне 100 ₴</option>
              </select>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                Поріг чутливості різниці (₴)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                className="input-field"
                value={safeKitsData.settings.priceTolerance ?? 5}
                onChange={e => updateKitsState(d => ({
                  ...d,
                  settings: { ...d.settings, priceTolerance: parseInt(e.target.value, 10) || 0 }
                }))}
              />
            </div>
          </div>
        </div>
      )}

      {showCreateModal && (
        <CreateKitModal
          show={showCreateModal}
          onClose={() => { setShowCreateModal(false); setCloneSourceKit(null); }}
          onSave={handleCreateOrCloneKit}
          existingKits={safeKitsData.kits}
          existingGroups={existingGroups}
          catalog={catalog}
          cloneSourceKit={cloneSourceKit}
        />
      )}

      {editingCustomComp && (
        <CustomComponentModal
          show={Boolean(editingCustomComp)}
          onClose={() => setEditingCustomComp(null)}
          onSave={handleSaveCustomComponent}
          initialData={editingCustomComp}
        />
      )}
    </div>
  );
}

function KitRowWithDrawer({
  kit,
  calc,
  totalUnits,
  isOpen,
  existingGroups,
  curQuery,
  curQty,
  candidateList,
  onToggleOpen,
  onToggleEnabled,
  onCopySku,
  onClone,
  onDelete,
  onUpdateKit,
  onUpdateItemQty,
  onRemoveItem,
  onEditComponentPrice,
  onQueryChange,
  onQtyChange,
  onAddComponent
}) {
  const isEnabled = kit.enabled !== false;

  return (
    <>
      <tr
        style={{
          borderBottom: isOpen ? 'none' : '1px solid var(--border-color)',
          background: isOpen ? '#f0fdfa' : !isEnabled ? 'rgba(241,245,249,0.6)' : 'transparent',
          opacity: isEnabled ? 1 : 0.72
        }}
      >
        <td style={{ padding: '0.75rem', textAlign: 'center' }}>
          <label className="toggle-switch" title={isEnabled ? 'Увімкнено для розрахунку' : 'На паузі'}>
            <input type="checkbox" checked={isEnabled} onChange={onToggleEnabled} />
            <span className="slider"></span>
          </label>
        </td>

        <td style={{ padding: '0.65rem 0.4rem', textAlign: 'center' }}>
          {calc.picture ? (
            <img
              src={calc.picture}
              alt=""
              loading="lazy"
              style={{ width: '40px', height: '40px', objectFit: 'contain', borderRadius: '6px', border: '1px solid #e2e8f0', background: '#fff' }}
            />
          ) : (
            <div style={{ width: '40px', height: '40px', borderRadius: '6px', background: '#f1f5f9', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8', fontSize: '0.85rem' }}>
              🧩
            </div>
          )}
        </td>

        <td style={{ padding: '0.75rem' }}>
          <code
            onClick={onCopySku}
            style={{ background: '#f1f5f9', padding: '0.22rem 0.5rem', borderRadius: '5px', fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer', display: 'inline-block' }}
            title="Скопіювати артикул"
          >
            {kit.sku}
          </code>
          {!calc.existsInHoroshop && (
            <div style={{ fontSize: '0.7rem', color: '#d97706', fontWeight: 600, marginTop: '0.2rem' }}>
              Новий (немає у фіді)
            </div>
          )}
        </td>

        <td style={{ padding: '0.75rem' }}>
          <div
            onClick={onToggleOpen}
            style={{ fontWeight: 600, color: '#0f172a', cursor: 'pointer', lineHeight: 1.35 }}
          >
            {calc.name}
          </div>
          {(Number(kit.discountPercent) > 0 || calc.hasErrors) && (
            <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginTop: '0.28rem', alignItems: 'center' }}>
              {Number(kit.discountPercent) > 0 && (
                <span style={{ fontSize: '0.72rem', padding: '0.1rem 0.45rem', borderRadius: '4px', fontWeight: 700, background: '#f3e8ff', color: '#7c3aed' }}>
                  Знижка -{kit.discountPercent}%
                </span>
              )}
              {calc.missingSkus && calc.missingSkus.length > 0 && (
                <span style={{ fontSize: '0.72rem', padding: '0.1rem 0.45rem', borderRadius: '4px', fontWeight: 700, background: '#fee2e2', color: '#b91c1c' }}>
                  ⚠️ Зник із фіду: {calc.missingSkus.join(', ')}
                </span>
              )}
              {!calc.existsInHoroshop && (
                <span style={{ fontSize: '0.72rem', padding: '0.1rem 0.45rem', borderRadius: '4px', fontWeight: 700, background: '#fee2e2', color: '#b91c1c' }}>
                  ⚠️ Комплекту немає у фіді
                </span>
              )}
              {(!kit.items || kit.items.length === 0) && (
                <span style={{ fontSize: '0.72rem', padding: '0.1rem 0.45rem', borderRadius: '4px', fontWeight: 700, background: '#fee2e2', color: '#b91c1c' }}>
                  ⚠️ Порожній склад
                </span>
              )}
            </div>
          )}
        </td>

        <td style={{ padding: '0.75rem', textAlign: 'center', whiteSpace: 'nowrap' }}>
          <button
            type="button"
            onClick={onToggleOpen}
            style={{
              background: isOpen ? '#0d9488' : '#f1f5f9',
              color: isOpen ? '#ffffff' : '#0f172a',
              border: '1px solid #cbd5e1',
              borderRadius: '999px',
              padding: '0.28rem 0.65rem',
              fontSize: '0.78rem',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            {calc.breakdown.length} поз. ({totalUnits} од.) {isOpen ? '▴' : '▾'}
          </button>
        </td>

        <td style={{ padding: '0.75rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
          {calc.currentPrice !== null ? (
            <>
              <div style={{ fontWeight: 600, color: '#334155' }}>
                {formatUah(calc.currentPrice)}
              </div>
              {calc.currentOldPrice && (
                <div style={{ fontSize: '0.75rem', color: '#94a3b8', textDecoration: 'line-through' }}>
                  {formatUah(calc.currentOldPrice)}
                </div>
              )}
            </>
          ) : (
            <span style={{ color: '#94a3b8', fontSize: '0.82rem' }}>—</span>
          )}
        </td>

        <td style={{ padding: '0.75rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.95rem' }}>
            {formatUah(calc.calculatedPrice)}
          </div>
          {calc.calculatedOldPrice && (
            <div style={{ fontSize: '0.75rem', color: '#94a3b8', textDecoration: 'line-through' }}>
              {formatUah(calc.calculatedOldPrice)}
            </div>
          )}
        </td>

        <td style={{ padding: '0.75rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
          {calc.hasErrors ? (
            <span style={{ padding: '0.22rem 0.55rem', borderRadius: '6px', background: '#fee2e2', color: '#b91c1c', fontSize: '0.78rem', fontWeight: 700 }}>
              ⚠️ Помилка (блок)
            </span>
          ) : calc.priceDiff === null ? (
            <span style={{ padding: '0.22rem 0.55rem', borderRadius: '6px', background: '#f1f5f9', color: '#475569', fontSize: '0.78rem', fontWeight: 600 }}>
              Новий
            </span>
          ) : !calc.needsUpdate ? (
            <span style={{ padding: '0.22rem 0.55rem', borderRadius: '6px', background: '#dcfce7', color: '#15803d', fontSize: '0.78rem', fontWeight: 700 }}>
              ✓ Точно
            </span>
          ) : (
            <span style={{
              padding: '0.22rem 0.55rem', borderRadius: '6px', fontSize: '0.8rem', fontWeight: 700,
              background: calc.priceDiff > 0 ? '#fef3c7' : '#dbeafe',
              color: calc.priceDiff > 0 ? '#b45309' : '#1d4ed8'
            }}>
              {calc.priceDiff > 0 ? '+' : ''}{formatUah(calc.priceDiff)}
            </span>
          )}
        </td>

        <td style={{ padding: '0.75rem', textAlign: 'center', whiteSpace: 'nowrap' }}>
          <div style={{ display: 'inline-flex', gap: '0.3rem' }}>
            <button
              type="button"
              className="btn"
              style={{ padding: '0.3rem 0.55rem', fontSize: '0.78rem', background: isOpen ? '#0d9488' : '#f8fafc', color: isOpen ? '#fff' : '#0f172a', border: '1px solid #cbd5e1' }}
              onClick={onToggleOpen}
              title="Переглянути та змінити компоненти комплекту"
            >
              ✏️
            </button>
            <button
              type="button"
              className="btn"
              style={{ padding: '0.3rem 0.55rem', fontSize: '0.78rem', background: '#f8fafc', color: '#0f172a', border: '1px solid #cbd5e1' }}
              onClick={onClone}
              title="Створити новий комплект на базі цього"
            >
              📋
            </button>
            <button
              type="button"
              className="btn"
              style={{ padding: '0.3rem 0.55rem', fontSize: '0.78rem', background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca' }}
              onClick={onDelete}
              title="Видалити зі списку комплектів"
            >
              🗑️
            </button>
          </div>
        </td>
      </tr>

      {isOpen && (
        <tr style={{ borderBottom: '2px solid #99f6e4', background: '#f8fafc' }}>
          <td colSpan={9} style={{ padding: '1rem 1.35rem 1.35rem' }}>
            <div style={{
              display: 'flex', gap: '0.85rem', flexWrap: 'wrap', alignItems: 'flex-end',
              padding: '0.75rem 1rem', background: '#ffffff', borderRadius: '10px', border: '1px solid #e2e8f0', marginBottom: '0.85rem'
            }}>
              <div style={{ flex: 1, minWidth: '220px' }}>
                <label style={{ display: 'block', fontSize: '0.73rem', fontWeight: 700, color: '#64748b', marginBottom: '0.2rem' }}>
                  НАЗВА В АДМІНЦІ
                </label>
                <input
                  type="text"
                  className="input-field"
                  style={{ padding: '0.4rem 0.65rem', fontSize: '0.83rem' }}
                  value={kit.name || ''}
                  onChange={e => onUpdateKit(k => ({ ...k, name: e.target.value }))}
                />
              </div>
              <div style={{ minWidth: '210px' }}>
                <label style={{ display: 'block', fontSize: '0.73rem', fontWeight: 700, color: '#64748b', marginBottom: '0.2rem' }}>
                  ГРУПА
                </label>
                <select
                  className="input-field"
                  style={{ padding: '0.4rem 0.65rem', fontSize: '0.83rem' }}
                  value={kit.group || ''}
                  onChange={e => onUpdateKit(k => ({ ...k, group: e.target.value }))}
                >
                  {existingGroups.map(g => <option key={g} value={g}>{g}</option>)}
                </select>
              </div>
              <div style={{ width: '115px' }}>
                <label style={{ display: 'block', fontSize: '0.73rem', fontWeight: 700, color: '#64748b', marginBottom: '0.2rem' }}>
                  ЗНИЖКА (%)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="90"
                  className="input-field"
                  style={{ padding: '0.4rem 0.55rem', fontSize: '0.83rem' }}
                  value={kit.discountPercent ?? 0}
                  onChange={e => onUpdateKit(k => ({ ...k, discountPercent: parseFloat(e.target.value) || 0 }))}
                />
              </div>
              <div style={{ width: '140px' }}>
                <label style={{ display: 'block', fontSize: '0.73rem', fontWeight: 700, color: '#64748b', marginBottom: '0.2rem' }}>
                  ЗАОКРУГЛЕННЯ
                </label>
                <select
                  className="input-field"
                  style={{ padding: '0.4rem 0.5rem', fontSize: '0.83rem' }}
                  value={kit.rounding || '1'}
                  onChange={e => onUpdateKit(k => ({ ...k, rounding: e.target.value }))}
                >
                  <option value="1">До 1 ₴</option>
                  <option value="10">Кратне 10 ₴</option>
                  <option value="50">Кратне 50 ₴</option>
                  <option value="100">Кратне 100 ₴</option>
                </select>
              </div>
            </div>

            <div style={{ background: '#ffffff', borderRadius: '10px', border: '1px solid #cbd5e1', overflow: 'hidden', marginBottom: '0.85rem' }}>
              <table style={{ margin: 0, width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#f1f5f9', fontSize: '0.73rem' }}>
                    <th style={{ padding: '0.55rem 0.75rem', width: '40px' }}>#</th>
                    <th style={{ padding: '0.55rem 0.75rem', width: '140px' }}>Артикул</th>
                    <th style={{ padding: '0.55rem 0.75rem' }}>Компонент / послуга</th>
                    <th style={{ padding: '0.55rem 0.75rem', width: '165px' }}>Джерело</th>
                    <th style={{ padding: '0.55rem 0.75rem', width: '95px', textAlign: 'center' }}>Склад</th>
                    <th style={{ padding: '0.55rem 0.75rem', width: '135px', textAlign: 'center' }}>Кількість</th>
                    <th style={{ padding: '0.55rem 0.75rem', width: '130px', textAlign: 'right' }}>Ціна за 1 шт.</th>
                    <th style={{ padding: '0.55rem 0.75rem', width: '130px', textAlign: 'right' }}>Сума</th>
                    <th style={{ padding: '0.55rem 0.75rem', width: '90px', textAlign: 'center' }}>Дії</th>
                  </tr>
                </thead>
                <tbody>
                  {calc.breakdown.map((b, idx) => {
                    const badge = sourceBadge(b.source);
                    return (
                      <tr
                        key={`${b.sku}-${idx}`}
                        style={{
                          borderBottom: '1px solid #f1f5f9',
                          fontSize: '0.84rem',
                          background: !b.found ? '#fef2f2' : 'transparent'
                        }}
                      >
                        <td style={{ padding: '0.55rem 0.75rem', color: '#94a3b8' }}>{idx + 1}</td>
                        <td style={{ padding: '0.55rem 0.75rem' }}>
                          <code style={{ fontWeight: 700, color: '#0f172a', background: '#f8fafc', padding: '0.15rem 0.4rem', borderRadius: '4px' }}>
                            {b.sku}
                          </code>
                        </td>
                        <td style={{ padding: '0.55rem 0.75rem', fontWeight: 500 }}>{b.name}</td>
                        <td style={{ padding: '0.55rem 0.75rem' }}>
                          <span style={{ background: badge.bg, color: badge.color, padding: '0.18rem 0.48rem', borderRadius: '5px', fontSize: '0.73rem', fontWeight: 600 }}>
                            {badge.label}
                          </span>
                        </td>
                        <td style={{ padding: '0.55rem 0.75rem', textAlign: 'center' }}>
                          {b.isService ? (
                            <span style={{ color: '#94a3b8', fontSize: '0.75rem' }}>Послуга</span>
                          ) : b.stock !== null ? (
                            <span style={{
                              fontWeight: 700, fontSize: '0.78rem',
                              color: b.stock >= b.qty ? '#15803d' : '#dc2626'
                            }}>
                              {b.stock} шт.
                            </span>
                          ) : (
                            <span style={{ color: '#94a3b8' }}>—</span>
                          )}
                        </td>
                        <td style={{ padding: '0.55rem 0.75rem', textAlign: 'center' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                            <button
                              type="button"
                              onClick={() => onUpdateItemQty(idx, Math.max(1, b.qty - 1))}
                              style={{ width: '24px', height: '24px', borderRadius: '5px', border: '1px solid #cbd5e1', background: '#f8fafc', cursor: 'pointer', fontWeight: 700 }}
                            >
                              −
                            </button>
                            <input
                              type="number"
                              min="1"
                              value={b.qty}
                              onChange={e => onUpdateItemQty(idx, e.target.value)}
                              style={{ width: '46px', textAlign: 'center', padding: '0.2rem', border: '1px solid #cbd5e1', borderRadius: '5px', fontWeight: 700 }}
                            />
                            <button
                              type="button"
                              onClick={() => onUpdateItemQty(idx, b.qty + 1)}
                              style={{ width: '24px', height: '24px', borderRadius: '5px', border: '1px solid #cbd5e1', background: '#f8fafc', cursor: 'pointer', fontWeight: 700 }}
                            >
                              +
                            </button>
                          </div>
                        </td>
                        <td style={{ padding: '0.55rem 0.75rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 600 }}>{formatUah(b.unitPrice)}</div>
                          {b.unitOldPrice > b.unitPrice && (
                            <div style={{ fontSize: '0.72rem', color: '#94a3b8', textDecoration: 'line-through' }}>
                              {formatUah(b.unitOldPrice)}
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '0.55rem 0.75rem', textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>
                          {formatUah(b.linePrice)}
                        </td>
                        <td style={{ padding: '0.55rem 0.75rem', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          <button
                            type="button"
                            onClick={() => onEditComponentPrice(b)}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.85rem', marginRight: '0.35rem' }}
                            title="Задати фіксовану/акційну ціну в гривнях"
                          >
                            💲
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveItem(idx)}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', fontWeight: 700, fontSize: '0.9rem' }}
                            title="Прибрати компонент із цього комплекту"
                          >
                            ✕
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#f0fdfa', fontWeight: 800 }}>
                    <td colSpan={7} style={{ padding: '0.65rem 0.85rem', textAlign: 'right', color: '#0f172a' }}>
                      Підсумкова розрахункова вартість комплекту:
                    </td>
                    <td style={{ padding: '0.65rem 0.75rem', textAlign: 'right', color: '#0d9488', fontSize: '0.98rem', whiteSpace: 'nowrap' }}>
                      {formatUah(calc.calculatedPrice)}
                    </td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div style={{ position: 'relative', background: '#ffffff', padding: '0.75rem 1rem', borderRadius: '10px', border: '1px dashed #94a3b8' }}>
              <div style={{ display: 'flex', gap: '0.65rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 700, fontSize: '0.84rem', color: '#334155' }}>➕ Додати в комплект:</span>
                <input
                  type="text"
                  className="input-field"
                  style={{ flex: 1, minWidth: '240px', padding: '0.45rem 0.75rem', fontSize: '0.85rem' }}
                  placeholder="Введіть артикул або назву товару / послуги (напр. SUNPOW51100, ESS1901U, 62)..."
                  value={curQuery}
                  onChange={e => onQueryChange(e.target.value)}
                />
                <input
                  type="number"
                  min="1"
                  className="input-field"
                  style={{ width: '78px', padding: '0.45rem 0.5rem', textAlign: 'center', fontSize: '0.85rem' }}
                  value={curQty}
                  onChange={e => onQtyChange(e.target.value)}
                  title="Кількість"
                />
                <button
                  type="button"
                  className="btn"
                  style={{ background: '#0d9488', color: '#fff', padding: '0.45rem 0.9rem', fontSize: '0.83rem' }}
                  disabled={!curQuery.trim()}
                  onClick={() => onAddComponent(curQuery.trim(), curQty)}
                >
                  Додати за кодом
                </button>
              </div>

              {candidateList.length > 0 && (
                <div style={{
                  marginTop: '0.5rem', border: '1px solid #cbd5e1', borderRadius: '8px',
                  maxHeight: '210px', overflowY: 'auto', background: '#fff', boxShadow: '0 4px 12px rgba(0,0,0,0.06)'
                }}>
                  {candidateList.map(c => (
                    <div
                      key={c.sku}
                      onClick={() => onAddComponent(c.sku, curQty)}
                      style={{
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem',
                        padding: '0.48rem 0.8rem', borderBottom: '1px solid #f1f5f9', cursor: 'pointer', fontSize: '0.83rem'
                      }}
                    >
                      <div>
                        <strong style={{ color: '#0d9488' }}>{c.sku}</strong> — {c.name}
                        <span style={{ marginLeft: '0.5rem', fontSize: '0.72rem', color: '#64748b', background: '#f1f5f9', padding: '0.1rem 0.4rem', borderRadius: '4px' }}>
                          {c.kind}
                        </span>
                      </div>
                      <span style={{ fontWeight: 700, color: '#334155', whiteSpace: 'nowrap' }}>{c.priceLabel}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
