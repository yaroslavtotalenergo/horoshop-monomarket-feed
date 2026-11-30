import { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import { GitHubApi } from './api';
import './index.css';

import LoginGate from './components/LoginGate';
import { REPO_OWNER, REPO_NAME, FEED_URLS, buildHierarchicalGroups } from './utils/helpers';

const PromTab = lazy(() => import('./components/PromTab'));
const HoroshopTab = lazy(() => import('./components/HoroshopTab'));
const MonoTab = lazy(() => import('./components/MonoTab'));
const KitsTab = lazy(() => import('./components/KitsTab'));
const VictronPricelistTab = lazy(() => import('./components/VictronPricelistTab'));
const StockLogModal = lazy(() => import('./components/StockLogModal'));
const DescriptionModal = lazy(() => import('./components/DescriptionModal'));

export { LoginGate };

export default function App() {
  const [token, setToken] = useState(localStorage.getItem('gh_token') || '');
  const [catalog, setCatalog] = useState([]);
  const [whitelist, setWhitelist] = useState([]);
  const [alwaysAvailable, setAlwaysAvailable] = useState([]);
  const [barcodes, setBarcodes] = useState({});
  const [descriptions, setDescriptions] = useState({});
  const [availabilityOverrides, setAvailabilityOverrides] = useState({});
  const [stockOverrides, setStockOverrides] = useState({});
  const [names, setNames] = useState({});
  const [videos, setVideos] = useState({});

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState('all');
  const [monoCategoryFilter, setMonoCategoryFilter] = useState('all');
  const [activeTab, setActiveTab] = useState('prom');
  const [syncingAll, setSyncingAll] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);

  const [promWhitelist, setPromWhitelist] = useState([]);
  const [promSkus, setPromSkus] = useState([]);
  const [promSearchQuery, setPromSearchQuery] = useState('');
  const [promFilterMode, setPromFilterMode] = useState('all');

  const [horoshopSearchQuery, setHoroshopSearchQuery] = useState('');
  const [horoshopFilterMode, setHoroshopFilterMode] = useState('all');
  const [horoshopPresence, setHoroshopPresence] = useState({});
  const [horoshopInstallments, setHoroshopInstallments] = useState({});
  const [kitsData, setKitsData] = useState({ settings: { autoSyncPrices: false }, customComponents: {}, kits: [] });

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState('');
  const [showSettings, setShowSettings] = useState(!token);
  const [showLinks, setShowLinks] = useState(false);

  const [workflowRuns, setWorkflowRuns] = useState([]);
  const [showLogs, setShowLogs] = useState(false);
  const [stockChanges, setStockChanges] = useState([]);
  const [showStockLog, setShowStockLog] = useState(false);
  const [lastSeenStockTime, setLastSeenStockTime] = useState(() => {
    try { return localStorage.getItem('last_seen_stock_time') || ''; } catch { return ''; }
  });

  const [editingDescriptionProduct, setEditingDescriptionProduct] = useState(null);
  const [catalogDescriptions, setCatalogDescriptions] = useState({});
  const [descriptionsLoaded, setDescriptionsLoaded] = useState(false);
  const [descriptionsLoading, setDescriptionsLoading] = useState(false);
  const [descriptionsError, setDescriptionsError] = useState(null);
  const [shas, setShas] = useState({ whitelist: null, barcodes: null, descriptions: null, config: null });
  const monoSnapshotRef = useRef({});

  const api = useMemo(() => new GitHubApi(token, REPO_OWNER, REPO_NAME), [token]);

  useEffect(() => {
    if (token) {
      loadData();
      loadLogs();
    }
  }, [token]);

  const loadLogs = async () => {
    if (!api) return;
    const runs = await api.getWorkflowRuns(10);
    setWorkflowRuns(runs);
  };

  const loadData = async () => {
    setLoading(true);
    setDescriptionsLoaded(false);
    setDescriptionsError(null);
    setCatalogDescriptions({});
    try {
      const [catalogRes, whitelistRes, barcodesRes, configRes, availRes, stockRes, namesRes, videosRes, alwaysAvailRes, promWhitelistRes, promSkusRes, horoshopPresenceRes, horoshopInstallmentsRes, stockChangesRes, kitsRes] = await Promise.all([
        api.getFile('feeds/catalog.json'),
        api.getFile('src/whitelist.json'),
        api.getFile('src/barcodes.json'),
        api.getFile('src/config.json'),
        api.getFile('src/availability.json'),
        api.getFile('src/stock.json'),
        api.getFile('src/names.json'),
        api.getFile('src/videos.json'),
        api.getFile('src/always-available.json'),
        api.getFile('src/prom-whitelist.json'),
        api.getFile('src/prom-skus.json'),
        api.getFile('src/horoshop-presence.json'),
        api.getFile('src/horoshop-installments.json'),
        api.getFile('src/stock-changes.json'),
        api.getFile('src/kits.json')
      ]);

      if (catalogRes.content) {
        const parsed = JSON.parse(catalogRes.content);
        setCatalog(Array.isArray(parsed) ? parsed : (parsed.data || []));
      }

      const parsedWhitelist = whitelistRes.content ? (JSON.parse(whitelistRes.content) || []) : [];
      const parsedAlwaysAvail = alwaysAvailRes && alwaysAvailRes.content ? (JSON.parse(alwaysAvailRes.content) || []) : [];
      const parsedBarcodes = barcodesRes.content ? (JSON.parse(barcodesRes.content) || {}) : {};
      const parsedAvail = availRes.content ? (JSON.parse(availRes.content) || {}) : {};
      const parsedStock = stockRes.content ? (JSON.parse(stockRes.content) || {}) : {};
      const parsedNames = namesRes.content ? (JSON.parse(namesRes.content) || {}) : {};
      const parsedVideos = videosRes && videosRes.content ? (JSON.parse(videosRes.content) || {}) : {};

      setWhitelist(parsedWhitelist);
      setAlwaysAvailable(parsedAlwaysAvail);
      setBarcodes(parsedBarcodes);
      setAvailabilityOverrides(parsedAvail);
      setStockOverrides(parsedStock);
      setNames(parsedNames);
      setVideos(parsedVideos);

      monoSnapshotRef.current = {
        whitelist: JSON.stringify(parsedWhitelist),
        alwaysAvailable: JSON.stringify(parsedAlwaysAvail),
        barcodes: JSON.stringify(parsedBarcodes),
        availability: JSON.stringify(parsedAvail),
        stock: JSON.stringify(parsedStock),
        names: JSON.stringify(parsedNames),
        videos: JSON.stringify(parsedVideos),
        descriptions: monoSnapshotRef.current.descriptions || null
      };

      if (horoshopPresenceRes && horoshopPresenceRes.content) {
        try { setHoroshopPresence(JSON.parse(horoshopPresenceRes.content) || {}); } catch { }
      }
      if (horoshopInstallmentsRes && horoshopInstallmentsRes.content) {
        try { setHoroshopInstallments(JSON.parse(horoshopInstallmentsRes.content) || {}); } catch { }
      }

      if (promWhitelistRes && promWhitelistRes.content) {
        try { setPromWhitelist(JSON.parse(promWhitelistRes.content) || []); } catch { }
      }
      if (promSkusRes && promSkusRes.content) {
        try { setPromSkus(JSON.parse(promSkusRes.content) || []); } catch { }
      }

      if (stockChangesRes && stockChangesRes.content) {
        try {
          const parsedChanges = JSON.parse(stockChangesRes.content);
          if (Array.isArray(parsedChanges)) setStockChanges(parsedChanges);
        } catch { }
      }
      if (kitsRes && kitsRes.content) {
        try { setKitsData(JSON.parse(kitsRes.content) || { settings: { autoSyncPrices: false }, customComponents: {}, kits: [] }); } catch { }
      }

      setShas({
        whitelist: whitelistRes.sha,
        barcodes: barcodesRes.sha,
        descriptions: null,
        stockChanges: stockChangesRes ? stockChangesRes.sha : null,
        config: configRes.sha
      });
    } catch {
      showToast('Помилка завантаження! Перевірте токен.');
    }
    setLoading(false);
  };

  const openDescriptionEditor = async (product) => {
    setEditingDescriptionProduct(product);
    if (descriptionsLoaded) return;

    setDescriptionsLoading(true);
    setDescriptionsError(null);
    try {
      const [descRes, catDescRes] = await Promise.all([
        api.getFile('src/descriptions.json'),
        api.getFile('feeds/catalog-descriptions.json')
      ]);

      if (descRes.error || (!descRes.content && !descRes.notFound)) {
        setDescriptionsError('Не вдалося завантажити src/descriptions.json');
        setDescriptionsLoading(false);
        return;
      }

      const parsedDescs = descRes.content ? (JSON.parse(descRes.content) || {}) : {};
      setDescriptions(parsedDescs);
      monoSnapshotRef.current.descriptions = JSON.stringify(parsedDescs);
      setDescriptionsLoaded(true);

      if (catDescRes.content) {
        try {
          setCatalogDescriptions(JSON.parse(catDescRes.content) || {});
        } catch { }
      }
    } catch (e) {
      setDescriptionsError(e?.message || 'Помилка завантаження описів');
    } finally {
      setDescriptionsLoading(false);
    }
  };

  const showToast = (msg) => { setToast(msg); setTimeout(() => setToast(''), 3500); };

  const unreadStockCount = useMemo(() => {
    if (!stockChanges || stockChanges.length === 0) return 0;
    if (!lastSeenStockTime) return stockChanges.length;
    const lastTime = new Date(lastSeenStockTime).getTime();
    return stockChanges.filter(c => new Date(c.timestamp).getTime() > lastTime).length;
  }, [stockChanges, lastSeenStockTime]);

  const openStockLog = () => {
    setShowStockLog(true);
    const now = new Date().toISOString();
    setLastSeenStockTime(now);
    try { localStorage.setItem('last_seen_stock_time', now); } catch { }
  };

  const navigateToHoroshop = (vendorCode) => {
    setActiveTab('horoshop');
    setHoroshopSearchQuery(vendorCode);
    setHoroshopFilterMode('all');
    setShowStockLog(false);
    showToast(`📦 Відкрито товар ${vendorCode} в розділі Хорошоп`);
  };

  const navigateToProm = (vendorCode) => {
    setActiveTab('prom');
    setPromSearchQuery(vendorCode);
    setPromFilterMode('all');
    setShowStockLog(false);
    showToast(`🟣 Відкрито товар ${vendorCode} в розділі Prom.ua`);
  };

  const navigateToMono = (vendorCode) => {
    setActiveTab('catalog');
    setSearchQuery(vendorCode);
    setFilterMode('all');
    setShowStockLog(false);
    showToast(`🐾 Відкрито товар ${vendorCode} в розділі Мономаркет`);
  };

  const handleClearStockLog = async () => {
    if (!window.confirm('Ви впевнені, що хочете очистити журнал змін залишків?')) return;
    try {
      await api.saveFile('src/stock-changes.json', JSON.stringify([], null, 2), shas.stockChanges, 'Очищено журнал змін залишків');
      setStockChanges([]);
      showToast('🗑️ Журнал змін залишків очищено!');
    } catch (e) {
      showToast('❌ Помилка очищення: ' + (e?.message || ''));
    }
  };

  const handleTriggerFeed = async () => {
    setSyncing(true);
    try {
      await api.triggerWorkflow();
      showToast('✅ Фід запущено! Оновлюється (~1 хв)');
    } catch (e) {
      showToast('❌ Помилка запуску: ' + (e?.message || ''));
    }
    setSyncing(false);
  };

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      const cleanStock = { ...stockOverrides };
      for (const k in cleanStock) {
        if (cleanStock[k] === '') cleanStock[k] = 10;
      }

      const snap = monoSnapshotRef.current || {};
      const tasks = [
        { key: 'whitelist', path: 'src/whitelist.json', data: whitelist, msg: 'Update whitelist via UI' },
        { key: 'alwaysAvailable', path: 'src/always-available.json', data: alwaysAvailable, msg: 'Update always available via UI' },
        { key: 'barcodes', path: 'src/barcodes.json', data: barcodes, msg: 'Update barcodes via UI' },
        { key: 'availability', path: 'src/availability.json', data: availabilityOverrides, msg: 'Update availability via UI' },
        { key: 'stock', path: 'src/stock.json', data: cleanStock, msg: 'Update stock via UI' },
        { key: 'names', path: 'src/names.json', data: names, msg: 'Update custom names via UI' },
        { key: 'videos', path: 'src/videos.json', data: videos, msg: 'Update custom videos via UI' }
      ];

      const changedTasks = [];
      for (const t of tasks) {
        const compact = JSON.stringify(t.data);
        if (compact !== snap[t.key]) {
          changedTasks.push({ ...t, compact });
        }
      }

      let descriptionsSaved = false;
      const compactDescriptions = JSON.stringify(descriptions);
      if (descriptionsLoaded && !descriptionsError && compactDescriptions !== snap.descriptions) {
        changedTasks.push({
          key: 'descriptions',
          path: 'src/descriptions.json',
          data: descriptions,
          compact: compactDescriptions,
          msg: 'Update descriptions via UI'
        });
        descriptionsSaved = true;
      }

      if (changedTasks.length === 0) {
        showToast('ℹ️ Немає незбережених змін');
        setSaving(false);
        return;
      }

      for (const t of changedTasks) {
        await api.saveFile(t.path, JSON.stringify(t.data, null, 2), null, t.msg);
        monoSnapshotRef.current[t.key] = t.compact;
      }

      if (descriptionsSaved) {
        setCatalog(prev => prev.map(p => ({ ...p, hasCustomDescription: Boolean(descriptions[p.vendorCode]) })));
      }

      await api.triggerWorkflow();
      showToast(`✅ Збережено (${changedTasks.length} файл.)! Фід оновлюється...`);
    } catch (e) {
      console.error('Save error:', e);
      showToast('❌ Помилка: ' + (e?.message || 'невідома помилка'));
    }
    setSaving(false);
  };

  const handleSaveSettings = async () => {
    localStorage.setItem('gh_token', token);
    setShowSettings(false);
    showToast('✅ Налаштування збережено');
  };

  const handleTriggerFullSync = async () => {
    setSyncingAll(true);
    showToast('🚀 Повну синхронізацію запущено! Зачекайте ~40-50 секунд...');
    try {
      await api.triggerWorkflow();
      await new Promise(r => setTimeout(r, 45000));
      await loadData();
      showToast('✅ Синхронізацію завершено, дані оновлено!');
    } catch (e) {
      showToast('❌ Помилка запуску: ' + (e?.message || ''));
    } finally {
      setSyncingAll(false);
      loadLogs();
    }
  };

  const handleSyncHoroshop = async () => {
    setSyncing(true);
    showToast('⏳ Запущено оновлення з Хорошопу. Очікуємо завершення генерації...');
    try {
      const startTime = Date.now();
      await api.triggerWorkflow();

      for (let i = 0; i < 22; i++) {
        await new Promise(r => setTimeout(r, 4000));
        try {
          const runs = await api.getWorkflowRuns(5);
          const currentRun = runs.find(r => r.name === 'Update Monomarket Feeds' && new Date(r.created_at).getTime() >= startTime - 15000);
          if (currentRun && currentRun.status === 'completed') {
            break;
          }
        } catch { }
      }

      await loadData();
      showToast('✅ Дані успішно оновлено з Хорошопу!');
    } catch (e) {
      console.error(e);
      showToast('❌ Помилка оновлення. Спробуйте пізніше.');
    } finally {
      setSyncing(false);
      loadLogs();
    }
  };

  const handleTestTelegram = async () => {
    if (!token) {
      showToast('❌ Потрібен GitHub Token у налаштуваннях');
      return;
    }
    setTestingTelegram(true);
    showToast('📨 Відправляємо запит на тестове сповіщення в Telegram...');
    try {
      await api.saveFile('src/test-telegram.flag', new Date().toISOString(), null, 'trigger: test telegram notification');
      await api.triggerWorkflow();
      showToast('🚀 Запит передано! Зачекайте ~30-40 сек — бот надішле сповіщення у ваш Telegram.');
    } catch (e) {
      showToast('❌ Помилка: ' + (e?.message || ''));
    } finally {
      setTestingTelegram(false);
    }
  };

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text);
    showToast('📋 Посилання скопійовано!');
  };

  const updateDescription = (vendorCode, value) => {
    setDescriptions(prev => {
      const next = { ...prev };
      if (value === undefined || value === null) {
        delete next[vendorCode];
      } else {
        next[vendorCode] = value;
      }
      return next;
    });
  };

  const updateVideo = (vendorCode, value) => {
    setVideos(prev => {
      const next = { ...prev };
      if (!value) delete next[vendorCode];
      else next[vendorCode] = value;
      return next;
    });
  };

  const categoryTree = useMemo(() => {
    return buildHierarchicalGroups(catalog);
  }, [catalog]);

  const kitsErrorCount = useMemo(() => {
    if (!catalog.length || !Array.isArray(kitsData?.kits) || !kitsData.kits.length) return 0;
    const catPriceMap = new Map();
    for (const p of catalog) {
      if (p && p.vendorCode) {
        catPriceMap.set(String(p.vendorCode).trim(), Number(p.price) || 0);
      }
    }
    const custom = kitsData.customComponents || {};
    let errKits = 0;
    for (const kit of kitsData.kits) {
      if (kit.enabled === false) continue;
      if (!catPriceMap.has(kit.sku) || !Array.isArray(kit.items) || kit.items.length === 0) {
        errKits++;
        continue;
      }
      const hasBadItem = kit.items.some(it => {
        const code = String(it.sku || '').trim();
        if (!code || (Number(it.qty) || 0) <= 0) return false;
        const cust = custom[code];
        if (cust && cust.overrideHoroshop === true && Number.isFinite(Number(cust.price))) return false;
        if (catPriceMap.has(code)) return !(catPriceMap.get(code) > 0);
        if (cust && Number.isFinite(Number(cust.price))) return false;
        return true;
      });
      if (hasBadItem) errKits++;
    }
    return errKits;
  }, [catalog, kitsData]);

  const handleExportExcel = async () => {
    const XLSX = await import('xlsx');
    const data = catalog.map(p => {
      let stock = stockOverrides[p.vendorCode] !== undefined ? parseInt(stockOverrides[p.vendorCode], 10) : (p.stock ?? 0);
      if (isNaN(stock) || stock < 0) stock = 0;
      const stockStatus = stock > 0 ? 'В наявності' : 'Немає в наявності';

      return {
        'Артикул': p.vendorCode,
        'Назва': names[p.vendorCode] !== undefined ? names[p.vendorCode] : p.name,
        'Категорія': p.category || 'Без категорії',
        'Наявність на складі': stockStatus,
        'Залишок на складі (шт)': stock,
        'Увімкнено для Мономаркету (так/ні)': whitelist.includes(p.vendorCode) ? 'так' : 'ні',
        'Наявність на Мономаркеті (так/ні)': availabilityOverrides[p.vendorCode] !== false ? 'так' : 'ні',
        'Штрихкод': barcodes[p.vendorCode] || ''
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Товари");
    XLSX.writeFile(workbook, "monomarket_products.xlsx");
  };

  const handleImportExcel = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const XLSX = await import('xlsx');
        const bstr = evt.target.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws);

        let newWhitelist = [...whitelist];
        let newNames = { ...names };
        let newAvailability = { ...availabilityOverrides };
        let newBarcodes = { ...barcodes };
        let newStock = { ...stockOverrides };

        let updatedCount = 0;

        data.forEach(row => {
          const vendorCode = row['Артикул'] ? String(row['Артикул']) : null;
          if (!vendorCode) return;

          updatedCount++;

          if (row['Назва'] !== undefined) {
            const originalProduct = catalog.find(p => p.vendorCode === vendorCode);
            if (originalProduct && originalProduct.name !== row['Назва']) {
              newNames[vendorCode] = row['Назва'];
            } else if (originalProduct && originalProduct.name === row['Назва']) {
              delete newNames[vendorCode];
            } else if (!originalProduct) {
              newNames[vendorCode] = row['Назва'];
            }
          }

          const includeVal = row['Увімкнено для Мономаркету (так/ні)'];
          if (includeVal) {
            const isIncluded = String(includeVal).toLowerCase() === 'так' || String(includeVal).toLowerCase() === 'yes' || String(includeVal) === '1' || String(includeVal).toLowerCase() === 'true';
            if (isIncluded && !newWhitelist.includes(vendorCode)) {
              newWhitelist.push(vendorCode);
            } else if (!isIncluded && newWhitelist.includes(vendorCode)) {
              newWhitelist = newWhitelist.filter(v => v !== vendorCode);
            }
          }

          const availableVal = row['Наявність на Мономаркеті (так/ні)'];
          if (availableVal) {
            const isAvailable = String(availableVal).toLowerCase() === 'так' || String(availableVal).toLowerCase() === 'yes' || String(availableVal) === '1' || String(availableVal).toLowerCase() === 'true';
            if (!isAvailable) {
              newAvailability[vendorCode] = false;
            } else {
              newAvailability[vendorCode] = true;
            }
          }

          if (row['Залишок на складі (шт)'] !== undefined && row['Залишок на складі (шт)'] !== '') {
            const parsedStock = parseInt(row['Залишок на складі (шт)'], 10);
            if (!isNaN(parsedStock)) {
              newStock[vendorCode] = parsedStock;
            }
          } else if (row['Наявність на складі'] !== undefined && row['Наявність на складі'] !== '') {
            const availText = String(row['Наявність на складі']).toLowerCase();
            if (availText.includes('немає') || availText === 'ні' || availText === 'no' || availText === '0') {
              newStock[vendorCode] = 0;
            }
          }

          if (row['Штрихкод'] !== undefined) {
            if (row['Штрихкод']) {
              newBarcodes[vendorCode] = String(row['Штрихкод']);
            } else {
              delete newBarcodes[vendorCode];
            }
          }
        });

        setWhitelist(newWhitelist);
        setNames(newNames);
        setAvailabilityOverrides(newAvailability);
        setBarcodes(newBarcodes);
        setStockOverrides(newStock);

        showToast(`✅ Успішно оновлено ${updatedCount} товарів з Excel. Не забудьте натиснути "Зберегти зміни".`);
      } catch (err) {
        console.error(err);
        showToast('❌ Помилка обробки файлу Excel');
      }
    };
    reader.readAsBinaryString(file);
  };

  return (
    <div className="app">
      {/* Toast Notification */}
      {toast && (
        <div className="toast" style={{
          position: 'fixed', bottom: '2rem', right: '2rem',
          background: 'rgba(15, 23, 42, 0.95)', color: '#fff',
          padding: '0.85rem 1.4rem', borderRadius: '10px',
          boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.3)',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          backdropFilter: 'blur(8px)', zIndex: 9999, fontWeight: 500,
          animation: 'slideUp 0.3s ease-out'
        }}>
          {toast}
        </div>
      )}

      {/* Global Sidebar */}
      <div className="sidebar">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.75rem', paddingBottom: '0.75rem', borderBottom: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: '#2563eb', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '1.05rem', boxShadow: '0 2px 4px rgba(37, 99, 235, 0.3)' }}>
              ⚡
            </div>
            <span style={{ fontWeight: 800, fontSize: '1.15rem', color: '#0f172a', letterSpacing: '-0.02em' }}>
              CRM PRO
            </span>
          </div>
          <span style={{ color: '#94a3b8', fontSize: '0.9rem', cursor: 'pointer' }} title="Згорнути">«</span>
        </div>

        {/* Sidebar Navigation Menu */}
        <div className="sidebar-menu" style={{ flex: 1 }}>
          <a className={`sidebar-item prom ${activeTab === 'prom' ? 'active' : ''}`} onClick={() => setActiveTab('prom')}>
            <span style={{ fontSize: '1.05rem' }}>🏪</span> Prom.ua
          </a>
          <a className={`sidebar-item horoshop ${activeTab === 'horoshop' ? 'active' : ''}`} onClick={() => setActiveTab('horoshop')}>
            <span style={{ fontSize: '1.05rem' }}>📦</span> Хорошоп
          </a>
          <a className={`sidebar-item kits ${activeTab === 'kits' ? 'active' : ''}`} onClick={() => setActiveTab('kits')} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <span style={{ fontSize: '1.05rem' }}>🧩</span>
              <span>Комплекти</span>
            </div>
            {kitsErrorCount > 0 ? (
              <span style={{
                background: '#dc2626',
                color: '#ffffff',
                fontSize: '0.7rem',
                fontWeight: 800,
                borderRadius: '999px',
                padding: '0.1rem 0.45rem'
              }}>
                ⚠️ {kitsErrorCount}
              </span>
            ) : kitsData?.kits?.length > 0 && (
              <span style={{
                background: activeTab === 'kits' ? 'rgba(255,255,255,0.25)' : '#f0fdfa',
                color: activeTab === 'kits' ? '#ffffff' : '#0d9488',
                fontSize: '0.7rem',
                fontWeight: 700,
                borderRadius: '999px',
                padding: '0.1rem 0.45rem'
              }}>
                {kitsData.kits.length}
              </span>
            )}
          </a>
          <a className={`sidebar-item mono ${activeTab === 'catalog' ? 'active' : ''}`} onClick={() => setActiveTab('catalog')}>
            <span style={{ fontSize: '1.05rem' }}>🐾</span> Мономаркет
          </a>
          <a
            className={`sidebar-item stock-log ${showStockLog ? 'active' : ''}`}
            onClick={openStockLog}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span style={{ fontSize: '1.05rem' }}>🔔</span>
              <span>Зміни залишків</span>
            </div>
            {unreadStockCount > 0 && (
              <span style={{
                background: '#dc2626',
                color: '#ffffff',
                fontSize: '0.7rem',
                fontWeight: 800,
                borderRadius: '999px',
                padding: '0.1rem 0.45rem',
                lineHeight: 1.2
              }}>
                {unreadStockCount}
              </span>
            )}
          </a>
          <a className="sidebar-item" onClick={() => { setShowLogs(true); loadLogs(); }}>
            <span style={{ fontSize: '1.05rem' }}>⏱️</span> Logs
          </a>
          <a className="sidebar-item" onClick={() => setShowLinks(true)}>
            <span style={{ fontSize: '1.05rem' }}>&lt;/&gt;</span> XML Feeds
          </a>

          <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#94a3b8', margin: '1.25rem 0 0.5rem 0.5rem', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            CONNECTORS
          </div>
          <a className={`sidebar-item victron ${activeTab === 'victron-pricelist' ? 'active' : ''}`} onClick={() => setActiveTab('victron-pricelist')}>
            <span style={{ fontSize: '1.05rem' }}>⚡</span> Прайс Victron
          </a>
          <a className={`sidebar-item import ${activeTab === 'import' ? 'active' : ''}`} onClick={() => setActiveTab('import')}>
            <span style={{ fontSize: '1.05rem' }}>📥</span> Excel Import
          </a>
          <a className="sidebar-item" onClick={() => setShowSettings(true)}>
            <span style={{ fontSize: '1.05rem' }}>⚙️</span> Settings
          </a>
        </div>

        {/* Logout at bottom of Sidebar */}
        <div style={{ marginTop: 'auto', paddingTop: '1rem', borderTop: '1px solid #e2e8f0' }}>
          <button
            onClick={() => { localStorage.removeItem('panel_auth'); window.location.reload(); }}
            title="Вийти з акаунту"
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              padding: '0.65rem 0.85rem',
              fontSize: '0.85rem',
              fontWeight: 600,
              color: '#ef4444',
              background: '#fef2f2',
              border: '1px solid #fee2e2',
              borderRadius: '8px',
              cursor: 'pointer',
              transition: 'all 0.15s ease'
            }}
            onMouseEnter={e => {
              e.currentTarget.style.background = '#fee2e2';
              e.currentTarget.style.borderColor = '#fca5a5';
            }}
            onMouseLeave={e => {
              e.currentTarget.style.background = '#fef2f2';
              e.currentTarget.style.borderColor = '#fee2e2';
            }}
          >
            <span style={{ fontSize: '1.05rem' }}>🚪</span>
            <span>Вийти з акаунту</span>
          </button>
        </div>
      </div>

      <div className="container">
        {/* Global Action Bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.6rem', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
          <button
            className="btn"
            style={{
              background: unreadStockCount > 0 ? '#fff1f2' : '#ffffff',
              color: unreadStockCount > 0 ? '#dc2626' : '#1e293b',
              border: unreadStockCount > 0 ? '1px solid #fecdd3' : '1px solid #e2e8f0',
              padding: '0.55rem 1rem',
              borderRadius: '8px',
              fontSize: '0.85rem',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              gap: '0.45rem',
              boxShadow: unreadStockCount > 0 ? '0 1px 3px rgba(220, 38, 38, 0.15)' : 'none'
            }}
            onClick={openStockLog}
            title="Журнал останніх змін кількості товару в Google Таблицях"
          >
            <span>🔔</span>
            <span>Зміни залишків</span>
            {unreadStockCount > 0 && (
              <span style={{
                background: '#dc2626',
                color: '#ffffff',
                fontSize: '0.72rem',
                fontWeight: 800,
                borderRadius: '999px',
                padding: '0.15rem 0.45rem',
                lineHeight: 1
              }}>
                {unreadStockCount}
              </span>
            )}
          </button>
          <button
            className="btn"
            style={{
              background: '#4360a0',
              color: '#ffffff',
              fontWeight: 600,
              padding: '0.55rem 1.15rem',
              borderRadius: '8px',
              fontSize: '0.85rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.45rem',
              boxShadow: '0 1px 3px rgba(67, 96, 160, 0.3)'
            }}
            onClick={handleSyncHoroshop}
            disabled={syncing || loading || saving || !token}
            title="Запустити оновлення товарів та залишків з Хорошопу через GitHub Actions"
          >
            {syncing ? <span className="loader" style={{ width: '16px', height: '16px' }}></span> : '🔄 Оновити з Хорошопу'}
          </button>
          <button
            className="btn"
            style={{
              background: '#2563eb',
              color: '#ffffff',
              fontWeight: 600,
              padding: '0.55rem 1.15rem',
              borderRadius: '8px',
              fontSize: '0.85rem',
              boxShadow: '0 1px 3px rgba(37, 99, 235, 0.3)'
            }}
            onClick={handleTriggerFullSync}
            disabled={syncingAll || loading || !token}
            title="Запустити повний цикл оновлення (Excel -> Prom -> Хорошоп -> Моно)"
          >
            {syncingAll ? <span className="loader" style={{ width: '16px', height: '16px' }}></span> : '⚡ Повна синхронізація всього'}
          </button>
          <button
            className="btn"
            style={{
              background: '#ffffff',
              color: '#1e293b',
              border: '1px solid #e2e8f0',
              padding: '0.55rem 1rem',
              borderRadius: '8px',
              fontSize: '0.85rem',
              fontWeight: 500
            }}
            onClick={loadData}
            disabled={loading}
            title="Перезавантажити дані з GitHub"
          >
            {loading ? <span className="loader" style={{ width: '16px', height: '16px', borderColor: 'rgba(0,0,0,0.2)', borderTopColor: '#000' }}></span> : '🔄 Оновити дані'}
          </button>
          <button
            className="btn"
            style={{
              background: '#ffffff',
              color: '#475569',
              border: '1px solid #e2e8f0',
              padding: '0.55rem',
              width: '36px',
              height: '36px',
              borderRadius: '8px',
              fontSize: '0.95rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
            onClick={() => setShowSettings(true)}
            title="Налаштування"
          >
            ⚙️
          </button>
        </div>

        {/* Tab Switcher for Mono & Excel */}
        {(activeTab === 'catalog' || activeTab === 'import') && (
          <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem', borderBottom: '1px solid var(--border-color)' }}>
            <button
              onClick={() => setActiveTab('catalog')}
              style={{ padding: '0.75rem 1.5rem', background: 'none', border: 'none', borderBottom: activeTab === 'catalog' ? '2px solid #18181b' : '2px solid transparent', color: activeTab === 'catalog' ? '#18181b' : 'var(--text-main)', cursor: 'pointer', fontWeight: 600, fontSize: '1rem', transition: 'all 0.2s' }}
            >
              🐾 Каталог Мономаркет
            </button>
            <button
              onClick={() => setActiveTab('import')}
              style={{ padding: '0.75rem 1.5rem', background: 'none', border: 'none', borderBottom: activeTab === 'import' ? '2px solid #059669' : '2px solid transparent', color: activeTab === 'import' ? '#059669' : 'var(--text-main)', cursor: 'pointer', fontWeight: 600, fontSize: '1rem', transition: 'all 0.2s' }}
            >
              📥 Імпорт / Експорт (Excel)
            </button>
          </div>
        )}

        <Suspense fallback={<div className="glass-panel" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>Завантаження розділу...</div>}>
          {/* 1. Prom Tab */}
          {activeTab === 'prom' && (
            <PromTab
              catalog={catalog}
              promWhitelist={promWhitelist}
              setPromWhitelist={setPromWhitelist}
              promSkus={promSkus}
              stockOverrides={stockOverrides}
              names={names}
              token={token}
              api={api}
              loading={loading}
              showToast={showToast}
              loadData={loadData}
              loadLogs={loadLogs}
              promSearchQuery={promSearchQuery}
              setPromSearchQuery={setPromSearchQuery}
              promFilterMode={promFilterMode}
              setPromFilterMode={setPromFilterMode}
            />
          )}

          {/* 2. Horoshop Tab */}
          {activeTab === 'horoshop' && (
            <HoroshopTab
              catalog={catalog}
              stockOverrides={stockOverrides}
              names={names}
              horoshopPresence={horoshopPresence}
              setHoroshopPresence={setHoroshopPresence}
              horoshopInstallments={horoshopInstallments}
              setHoroshopInstallments={setHoroshopInstallments}
              categoryTree={categoryTree}
              token={token}
              api={api}
              loading={loading}
              showToast={showToast}
              copyToClipboard={copyToClipboard}
              horoshopSearchQuery={horoshopSearchQuery}
              setHoroshopSearchQuery={setHoroshopSearchQuery}
              horoshopFilterMode={horoshopFilterMode}
              setHoroshopFilterMode={setHoroshopFilterMode}
            />
          )}

          {/* 2.5 Kits Tab */}
          {activeTab === 'kits' && (
            <KitsTab
              kitsData={kitsData}
              setKitsData={setKitsData}
              catalog={catalog}
              stockOverrides={stockOverrides}
              token={token}
              api={api}
              loading={loading}
              showToast={showToast}
              copyToClipboard={copyToClipboard}
              loadData={loadData}
              loadLogs={loadLogs}
            />
          )}

          {/* 3. Monomarket Tab */}
          {activeTab === 'catalog' && (
            <MonoTab
              catalog={catalog}
              whitelist={whitelist}
              setWhitelist={setWhitelist}
              availabilityOverrides={availabilityOverrides}
              setAvailabilityOverrides={setAvailabilityOverrides}
              stockOverrides={stockOverrides}
              setStockOverrides={setStockOverrides}
              names={names}
              setNames={setNames}
              barcodes={barcodes}
              setBarcodes={setBarcodes}
              descriptions={descriptions}
              descriptionsLoaded={descriptionsLoaded}
              categoryTree={categoryTree}
              token={token}
              loading={loading}
              saving={saving}
              syncing={syncing}
              showToast={showToast}
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              filterMode={filterMode}
              setFilterMode={setFilterMode}
              monoCategoryFilter={monoCategoryFilter}
              setMonoCategoryFilter={setMonoCategoryFilter}
              setEditingDescriptionProduct={openDescriptionEditor}
              handleSaveAll={handleSaveAll}
              handleTriggerFeed={handleTriggerFeed}
            />
          )}

          {/* 3.5 Victron Pricelist Checker Tab (Read-Only Tool) */}
          {activeTab === 'victron-pricelist' && (
            <VictronPricelistTab api={api} token={token} showToast={showToast} />
          )}
        </Suspense>

        {/* 4. Excel Import / Export Tab */}
        {activeTab === 'import' && (
          <div className="glass-panel" style={{ padding: '2rem' }}>
            <div style={{ maxWidth: '600px' }}>
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                <span style={{ fontSize: '1.5rem' }}>📊</span> Експорт та імпорт даних
              </h2>
              <p style={{ color: 'var(--text-muted)', marginBottom: '2rem', lineHeight: '1.5' }}>
                Ви можете експортувати поточні налаштування товарів (штрихкоди, назви, наявність на складі, залишки та статус увімкнення) в Excel файл, масово відредагувати їх та імпортувати назад.
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                <div style={{ padding: '1.5rem', background: 'rgba(59, 130, 246, 0.05)', border: '1px solid rgba(59, 130, 246, 0.2)', borderRadius: '0.75rem' }}>
                  <h3 style={{ marginTop: 0, marginBottom: '0.75rem', color: '#3b82f6' }}>1. Експорт даних</h3>
                  <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>Завантажити всі товари з поточними змінами у форматі XLSX.</p>
                  <button className="btn" style={{ background: '#3b82f6', color: '#fff' }} onClick={handleExportExcel}>
                    📥 Завантажити Excel
                  </button>
                </div>

                <div style={{ padding: '1.5rem', background: 'rgba(16, 185, 129, 0.05)', border: '1px solid rgba(16, 185, 129, 0.2)', borderRadius: '0.75rem' }}>
                  <h3 style={{ marginTop: 0, marginBottom: '0.75rem', color: '#10b981' }}>2. Імпорт даних</h3>
                  <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>Виберіть відредагований Excel файл, щоб застосувати нові налаштування.</p>
                  <input
                    type="file"
                    accept=".xlsx, .xls"
                    onChange={handleImportExcel}
                    id="excel-upload"
                    style={{ display: 'none' }}
                  />
                  <label htmlFor="excel-upload" className="btn success" style={{ display: 'inline-block', cursor: 'pointer', textAlign: 'center' }}>
                    📤 Вибрати файл Excel
                  </label>
                  <p style={{ marginTop: '1rem', fontSize: '0.85rem', color: '#f59e0b', margin: '1rem 0 0' }}>
                    ⚠️ Увага: Після успішного імпорту натисніть кнопку "Зберегти зміни" вгорі сторінки, щоб застосувати їх.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Stock Changes Log Modal */}
      {showStockLog && (
        <Suspense fallback={null}>
          <StockLogModal
            show={showStockLog}
            onClose={() => setShowStockLog(false)}
            stockChanges={stockChanges}
            stockOverrides={stockOverrides}
            onClearStockLog={handleClearStockLog}
            navigateToHoroshop={navigateToHoroshop}
            navigateToProm={navigateToProm}
            navigateToMono={navigateToMono}
            copyToClipboard={copyToClipboard}
          />
        </Suspense>
      )}

      {/* Description Editor Modal */}
      {editingDescriptionProduct && (
        <Suspense fallback={null}>
          <DescriptionModal
            product={editingDescriptionProduct}
            descriptions={descriptions}
            catalogDescriptions={catalogDescriptions}
            descriptionsLoading={descriptionsLoading}
            descriptionsError={descriptionsError}
            videos={videos}
            onUpdateDescription={updateDescription}
            onUpdateVideo={updateVideo}
            onClose={() => setEditingDescriptionProduct(null)}
          />
        </Suspense>
      )}

      {/* Logs Modal */}
      {showLogs && (
        <div className="modal-overlay" onClick={() => setShowLogs(false)}>
          <div className="glass-panel modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '600px' }}>
            <h2>📝 Історія оновлень</h2>
            <p style={{ color: 'var(--text-muted)' }}>Останні запуски відправки фідів на GitHub.</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '1rem', maxHeight: '350px', overflowY: 'auto' }}>
              {workflowRuns.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '1rem', color: 'var(--text-muted)' }}>Немає історії запусків</div>
              ) : (
                workflowRuns.map(run => (
                  <div key={run.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.75rem', background: '#f8fafc', border: '1px solid var(--border-color)', borderRadius: '6px' }}>
                    <div>
                      <div style={{ fontWeight: 600 }}>{run.name}</div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{new Date(run.created_at).toLocaleString('uk-UA')}</div>
                    </div>
                    <div>
                      <span className={`badge ${run.conclusion === 'success' ? 'badge-success' : run.status === 'in_progress' ? 'badge-warning' : 'badge-danger'}`} style={{
                        padding: '0.2rem 0.6rem', borderRadius: '4px', fontSize: '0.8rem',
                        background: run.conclusion === 'success' ? '#dcfce7' : run.status === 'in_progress' ? '#fef3c7' : '#fee2e2',
                        color: run.conclusion === 'success' ? '#15803d' : run.status === 'in_progress' ? '#b45309' : '#b91c1c'
                      }}>
                        {run.status === 'in_progress' ? 'В процесі...' : run.conclusion === 'success' ? 'Успішно' : 'Помилка'}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1.5rem' }}>
              <button className="btn success" onClick={() => setShowLogs(false)}>Закрити</button>
            </div>
          </div>
        </div>
      )}

      {/* Links Modal */}
      {showLinks && (
        <div className="modal-overlay" onClick={() => setShowLinks(false)}>
          <div className="glass-panel modal" onClick={e => e.stopPropagation()}>
            <h2>🔗 Посилання для Мономаркету</h2>
            <p style={{ color: 'var(--text-muted)' }}>Вставте ці посилання у ваш кабінет Мономаркету. Оновлюються автоматично кожні 30 хвилин.</p>
            <div className="form-group">
              <label>📦 Товарний фід (XML) — назви, описи, фото, характеристики</label>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input type="text" className="input-field" value={FEED_URLS.xml} readOnly style={{ fontFamily: 'monospace', fontSize: '0.8rem' }} />
                <button className="btn" style={{ flexShrink: 0 }} onClick={() => copyToClipboard(FEED_URLS.xml)}>📋 Копіювати</button>
              </div>
            </div>
            <div className="form-group">
              <label>💰 Прайс-лист (JSON) — ціни, наявність, залишки</label>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input type="text" className="input-field" value={FEED_URLS.json} readOnly style={{ fontFamily: 'monospace', fontSize: '0.8rem' }} />
                <button className="btn" style={{ flexShrink: 0 }} onClick={() => copyToClipboard(FEED_URLS.json)}>📋 Копіювати</button>
              </div>
            </div>
            <div className="form-group">
              <label>🛍️ Файл для імпорту в Хорошоп (Покупка частинами)</label>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input type="text" className="input-field" value={FEED_URLS.horoshop} readOnly style={{ fontFamily: 'monospace', fontSize: '0.8rem' }} />
                <button className="btn" style={{ flexShrink: 0 }} onClick={() => copyToClipboard(FEED_URLS.horoshop)}>📋 Копіювати</button>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1.5rem' }}>
              <button className="btn success" onClick={() => setShowLinks(false)}>Закрити</button>
            </div>
          </div>
        </div>
      )}

      {/* Settings Modal */}
      {showSettings && (
        <div className="modal-overlay" onClick={() => setShowSettings(false)}>
          <div className="glass-panel modal" onClick={e => e.stopPropagation()}>
            <h2>⚙️ Налаштування</h2>
            <div className="form-group">
              <label>GitHub Personal Access Token</label>
              <input type="password" className="input-field" value={token} onChange={e => setToken(e.target.value)} placeholder="ghp_..." />
              <small style={{ color: 'var(--text-muted)' }}>Зберігається лише у вашому браузері.</small>
            </div>
            <div className="form-group">
              <label>🌐 URL XML-фіду Хорошопу</label>
              <div style={{ padding: '0.65rem 0.85rem', background: 'rgba(16, 185, 129, 0.08)', borderRadius: '6px', border: '1px solid rgba(16, 185, 129, 0.25)', fontSize: '0.85rem', color: '#047857' }}>
                🔒 <strong>Захищено в GitHub Secrets (HOROSHOP_FEED_URL)</strong>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.78rem', marginTop: '0.25rem', lineHeight: '1.4' }}>
                  Посилання зберігається в зашифрованому вигляді на GitHub та використовується для генерації фіду.
                </div>
              </div>
            </div>
            <div className="form-group">
              <label>🟣 Prom.ua API Token</label>
              <div style={{ padding: '0.65rem 0.85rem', background: 'rgba(16, 185, 129, 0.08)', borderRadius: '6px', border: '1px solid rgba(16, 185, 129, 0.25)', fontSize: '0.85rem', color: '#047857' }}>
                🔒 <strong>Захищено в GitHub Secrets (PROM_API_TOKEN)</strong>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.78rem', marginTop: '0.25rem', lineHeight: '1.4' }}>
                  Токен зберігається у зашифрованому вигляді на GitHub та використовується серверною синхронізацією.
                </div>
              </div>
            </div>
            <div className="form-group">
              <label>🤖 Telegram-бот сповіщень</label>
              <div style={{ padding: '0.75rem 0.85rem', background: 'rgba(37, 99, 235, 0.05)', borderRadius: '6px', border: '1px solid rgba(37, 99, 235, 0.2)', fontSize: '0.85rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem' }}>
                  <div>
                    🔒 <strong>Захищено в GitHub Secrets (TELEGRAM_BOT_TOKEN / CHAT_ID)</strong>
                    <div style={{ color: 'var(--text-muted)', fontSize: '0.78rem', marginTop: '0.25rem', lineHeight: '1.4' }}>
                      Бот надсилає оперативні звіти та сповіщення про помилки при синхронізації залишків.
                    </div>
                  </div>
                  <button
                    className="btn"
                    style={{ background: '#2563eb', color: '#fff', fontSize: '0.8rem', padding: '0.45rem 0.85rem', whiteSpace: 'nowrap', flexShrink: 0 }}
                    onClick={handleTestTelegram}
                    disabled={testingTelegram || !token}
                    title="Надіслати тестове повідомлення ботом у Telegram"
                  >
                    {testingTelegram ? <span className="loader" style={{ width: '14px', height: '14px' }}></span> : '📨 Тест сповіщення'}
                  </button>
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '2rem' }}>
              <button className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={() => setShowSettings(false)}>Скасувати</button>
              <button className="btn success" onClick={handleSaveSettings} disabled={saving}>{saving ? 'Збереження...' : '✅ Зберегти'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
