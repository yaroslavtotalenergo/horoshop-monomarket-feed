import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { REPO_OWNER, REPO_NAME } from '../utils/helpers';
import { parseVictronPdf, normalizeSku } from '../utils/victronPdfParser';
import {
  parseUserVictronExcel,
  parseWarehouseVictronSnapshot,
  compareVictronPricelist,
  computeStats,
  exportComparisonToExcel,
  STATUS
} from '../utils/victronPricelistComparer';

function statusBadgeStyle(status) {
  switch (status) {
    case STATUS.OK:
      return { bg: '#dcfce7', color: '#166534', border: '#bbf7d0' };
    case STATUS.PRICE_DOWN:
      return { bg: '#dbeafe', color: '#1d4ed8', border: '#bfdbfe' };
    case STATUS.PRICE_UP:
      return { bg: '#fef3c7', color: '#b45309', border: '#fde68a' };
    case STATUS.SKU_CHANGED:
    case STATUS.PRICE_DOWN_SKU_CHANGED:
    case STATUS.PRICE_UP_SKU_CHANGED:
      return { bg: '#ede9fe', color: '#6d28d9', border: '#ddd6fe' };
    case STATUS.DISCONTINUED:
      return { bg: '#fee2e2', color: '#b91c1c', border: '#fecaca' };
    case STATUS.NEW:
      return { bg: '#cffafe', color: '#0e7490', border: '#a5f3fc' };
    default:
      return { bg: '#f1f5f9', color: '#475569', border: '#e2e8f0' };
  }
}

export default function VictronPricelistTab({ api, token, showToast }) {
  const [excelBuffer, setExcelBuffer] = useState(null);
  const [excelFileName, setExcelFileName] = useState('');
  const [parsedExcel, setParsedExcel] = useState(null);
  const [excelLoading, setExcelLoading] = useState(false);
  const [colOverrides, setColOverrides] = useState(null);
  const [showColMapper, setShowColMapper] = useState(false);

  const [warehouseLoading, setWarehouseLoading] = useState(false);
  const [warehouseSyncing, setWarehouseSyncing] = useState(false);
  const [warehouseMissing, setWarehouseMissing] = useState(false);
  const [warehouseSnapshotCache, setWarehouseSnapshotCache] = useState(null);

  const [pdfFileName, setPdfFileName] = useState('');
  const [parsedPdf, setParsedPdf] = useState(null);
  const [pdfLoading, setPdfLoading] = useState(false);

  const [parseError, setParseError] = useState('');

  const [prevQuarter, setPrevQuarter] = useState('');
  const [newQuarter, setNewQuarter] = useState('');
  const [vatPercent, setVatPercent] = useState(20);
  const [baselineMode, setBaselineMode] = useState('site_columns');
  const [newItemsFilter, setNewItemsFilter] = useState('all_active_sections');
  const [putPdfNameOnNewItems, setPutPdfNameOnNewItems] = useState(true);

  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [unlinkedRowIds, setUnlinkedRowIds] = useState(() => new Set());
  const [excludedRowIds, setExcludedRowIds] = useState(() => new Set());
  const [exporting, setExporting] = useState(false);

  const [dragTarget, setDragTarget] = useState('');
  const excelInputRef = useRef(null);
  const pdfInputRef = useRef(null);

  const loadWarehouseSource = useCallback(async (silent = false) => {
    setWarehouseLoading(true);
    setWarehouseMissing(false);
    try {
      let rawText = null;
      if (api) {
        const res = await api.getFile('feeds/victron-pricelist-source.json');
        if (!res.notFound && res.content) {
          rawText = res.content;
        }
      }
      if (!rawText) {
        const url = `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/main/feeds/victron-pricelist-source.json?t=${Date.now()}`;
        const resp = await fetch(url);
        if (resp.ok) {
          rawText = await resp.text();
        }
      }

      if (!rawText) {
        setWarehouseMissing(true);
        if (!silent && showToast) {
          showToast('⚠️ Знімок таблиці складу ще не створено — запустіть синхронізацію або виберіть Excel вручну');
        }
        return null;
      }

      const snapshotParsed = parseWarehouseVictronSnapshot(rawText);
      setWarehouseSnapshotCache(snapshotParsed);
      setParsedExcel(snapshotParsed);
      setExcelFileName('Склад Google Sheets (B / C / J)');
      setExcelBuffer(null);
      setColOverrides(null);
      setShowColMapper(false);
      setUnlinkedRowIds(new Set());
      setExcludedRowIds(new Set());

      if (!silent && showToast) {
        showToast(
          `📦 Підтягнуто зі складу: ${snapshotParsed.productRowCount} товарів, знайдено цін: ${snapshotParsed.pricesFoundCount}`
        );
      }
      return snapshotParsed;
    } catch (err) {
      console.error(err);
      if (!silent) {
        setParseError(`Не вдалося завантажити дані складу: ${err.message}`);
      }
      return null;
    } finally {
      setWarehouseLoading(false);
    }
  }, [api, showToast]);

  useEffect(() => {
    loadWarehouseSource(true);
  }, [loadWarehouseSource]);

  const handleSyncFromGoogleSheet = async (e) => {
    e.stopPropagation();
    if (!api || !token) return;
    setWarehouseSyncing(true);
    setParseError('');
    const prevUpdatedAt = warehouseSnapshotCache?.updatedAt || parsedExcel?.updatedAt || '';
    try {
      const triggered = await api.triggerWorkflow('update-feeds.yml', 'main');
      if (!triggered) {
        throw new Error('GitHub не прийняв запуск update-feeds.yml');
      }
      if (showToast) {
        showToast('⏳ Запущено оновлення з Google Таблиці (зазвичай ~35–50 сек)...');
      }
      for (let attempt = 0; attempt < 18; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 4000));
        const res = await api.getFile('feeds/victron-pricelist-source.json');
        if (!res.notFound && res.content) {
          const next = parseWarehouseVictronSnapshot(res.content);
          if (next.updatedAt && next.updatedAt !== prevUpdatedAt) {
            setWarehouseSnapshotCache(next);
            setParsedExcel(next);
            setExcelFileName('Склад Google Sheets (B / C / J)');
            setExcelBuffer(null);
            setShowColMapper(false);
            setWarehouseMissing(false);
            setUnlinkedRowIds(new Set());
            setExcludedRowIds(new Set());
            if (showToast) {
              showToast(`✅ Склад оновлено: ${next.productRowCount} товарів, ${next.pricesFoundCount} цін`);
            }
            return;
          }
        }
      }
      await loadWarehouseSource(false);
    } catch (err) {
      console.error(err);
      setParseError(`Помилка оновлення складу: ${err.message}`);
    } finally {
      setWarehouseSyncing(false);
    }
  };

  const handleExcelFile = async (file, forcedSheet = null, customColOverrides = null) => {
    if (!file) return;
    setParseError('');
    setExcelLoading(true);
    try {
      const isReRead = Boolean(excelBuffer && (forcedSheet || customColOverrides));
      const buf = isReRead ? excelBuffer : await file.arrayBuffer();
      const nextOverrides = isReRead ? customColOverrides : null;
      const parsed = await parseUserVictronExcel(buf, {
        sheetName: forcedSheet,
        colOverrides: nextOverrides
      });
      setExcelBuffer(buf);
      setExcelFileName(file.name);
      setParsedExcel(parsed);
      setColOverrides(nextOverrides);
      if (parsed.pricesFoundCount === 0) {
        setShowColMapper(true);
      } else if (!isReRead) {
        setShowColMapper(false);
      }
      setUnlinkedRowIds(new Set());
      setExcludedRowIds(new Set());

      if (parsed.prevQuarter && !prevQuarter) {
        setPrevQuarter(parsed.prevQuarter);
      } else if (parsed.layoutType === 'comparison' && parsed.currQuarter && parsedPdf?.quarterLabel) {
        if (parsed.currQuarter !== parsedPdf.quarterLabel) {
          setBaselineMode('roll_forward');
          setPrevQuarter(parsed.currQuarter);
        } else {
          setBaselineMode('site_columns');
          if (parsed.prevQuarter) setPrevQuarter(parsed.prevQuarter);
        }
      }

      if (showToast && !customColOverrides) {
        showToast(
          `📊 Excel завантажено: ${parsed.productRowCount} товарів, знайдено цін: ${parsed.pricesFoundCount} (${parsed.activeSheetName})`
        );
      }
    } catch (err) {
      console.error(err);
      setParseError(`Помилка читання Excel: ${err.message}`);
    } finally {
      setExcelLoading(false);
    }
  };

  const handleSheetChange = async (sheetName) => {
    if (!excelBuffer || !excelFileName) return;
    await handleExcelFile({ name: excelFileName }, sheetName, null);
  };

  const handleColOverrideChange = async (field, val) => {
    if (!excelBuffer || !excelFileName || !parsedExcel) return;
    const numVal = Number(val);
    const next = {
      name: parsedExcel.detectedCols?.name ?? -1,
      oldSku: parsedExcel.detectedCols?.oldSku ?? -1,
      oldPrice: parsedExcel.detectedCols?.oldPrice ?? -1,
      ...colOverrides,
      [field]: Number.isFinite(numVal) ? numVal : -1
    };
    await handleExcelFile({ name: excelFileName }, parsedExcel.activeSheetName, next);
  };

  const handlePdfFile = async (file) => {
    if (!file) return;
    setParseError('');
    setPdfLoading(true);
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parseVictronPdf(buf);
      setPdfFileName(file.name);
      setParsedPdf(parsed);
      setUnlinkedRowIds(new Set());
      setExcludedRowIds(new Set());

      if (parsed.quarterLabel) {
        setNewQuarter(parsed.quarterLabel);
      }

      if (parsedExcel?.layoutType === 'comparison' && parsedExcel.currQuarter && parsed.quarterLabel) {
        if (parsedExcel.currQuarter !== parsed.quarterLabel) {
          setBaselineMode('roll_forward');
          setPrevQuarter(parsedExcel.currQuarter);
        } else {
          setBaselineMode('site_columns');
          if (parsedExcel.prevQuarter) setPrevQuarter(parsedExcel.prevQuarter);
        }
      }

      if (showToast) {
        showToast(
          `📄 PDF прочитано (${parsed.quarterLabel || 'Victron'}): ${parsed.mainItems.length} позицій, пропущено ${parsed.excluded120VItems.length} шт. 120V`
        );
      }
    } catch (err) {
      console.error(err);
      setParseError(`Помилка читання PDF: ${err.message}`);
    } finally {
      setPdfLoading(false);
    }
  };

  const rawComparison = useMemo(() => {
    if (!parsedExcel || !parsedPdf) return null;
    return compareVictronPricelist(parsedExcel, parsedPdf, {
      baselineMode,
      newItemsFilter,
      putPdfNameOnNewItems,
      vatPercent
    });
  }, [parsedExcel, parsedPdf, baselineMode, newItemsFilter, putPdfNameOnNewItems, vatPercent]);

  // Apply interactive user overrides (unlink false fuzzy match / exclude unwanted new items)
  const effectiveResult = useMemo(() => {
    if (!rawComparison) return null;
    const adjustedRows = rawComparison.rows.map(row => {
      let next = row;
      if (row.kind === 'product' && unlinkedRowIds.has(row.id) && row.matchedBy === 'name_fuzzy') {
        next = {
          ...row,
          matchedPdf: null,
          matchedBy: 'unlinked_manual',
          newSku: '—',
          newPrice: '—',
          newPriceWithVat: '—',
          newPriceExVat: '—',
          priceDiff: null,
          pdfNameDiffers: false,
          status: STATUS.DISCONTINUED
        };
      }
      if (row.kind === 'product' && row.isNewProductRow && excludedRowIds.has(row.id)) {
        next = { ...next, excluded: true };
      }
      return next;
    });

    return {
      ...rawComparison,
      rows: adjustedRows,
      stats: computeStats(adjustedRows)
    };
  }, [rawComparison, unlinkedRowIds, excludedRowIds]);

  const visibleRows = useMemo(() => {
    if (!effectiveResult) return [];
    const q = searchQuery.trim().toLowerCase();

    return effectiveResult.rows.filter(r => {
      if (r.kind === 'blank') return false;
      if (r.kind === 'section') {
        // When filtering or searching, hide section headers to focus on matching products
        return statusFilter === 'all' && !q;
      }

      if (statusFilter !== 'all') {
        if (statusFilter === 'ok' && r.status !== STATUS.OK) return false;
        if (statusFilter === 'price_down' && r.status !== STATUS.PRICE_DOWN) return false;
        if (statusFilter === 'price_up' && r.status !== STATUS.PRICE_UP) return false;
        if (
          statusFilter === 'sku_changed' &&
          r.status !== STATUS.SKU_CHANGED &&
          r.status !== STATUS.PRICE_DOWN_SKU_CHANGED &&
          r.status !== STATUS.PRICE_UP_SKU_CHANGED
        ) {
          return false;
        }
        if (statusFilter === 'new' && r.status !== STATUS.NEW) return false;
        if (statusFilter === 'discontinued' && r.status !== STATUS.DISCONTINUED) return false;
      }

      if (q) {
        const hay = `${r.name || ''} ${r.pdfName || ''} ${r.baselineSku || ''} ${r.newSku || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [effectiveResult, statusFilter, searchQuery]);

  const toggleUnlinkRow = (rowId) => {
    setUnlinkedRowIds(prev => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const toggleExcludeNewRow = (rowId) => {
    setExcludedRowIds(prev => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const handleExport = async () => {
    if (!effectiveResult) return;
    setExporting(true);
    try {
      await exportComparisonToExcel(effectiveResult.rows, {
        colOffset: effectiveResult.colOffset ?? 1,
        prevQuarterLabel: prevQuarter,
        newQuarterLabel: newQuarter || parsedPdf?.quarterLabel || 'New',
        sheetName: 'Victron Energy'
      });
      if (showToast) {
        showToast('📥 Готовий Excel прайс-лист Victron успішно завантажено!');
      }
    } catch (err) {
      console.error(err);
      setParseError(`Помилка експорту Excel: ${err.message}`);
    } finally {
      setExporting(false);
    }
  };

  const kpiCards = effectiveResult
    ? [
        { key: 'all', label: 'Усі позиції', count: effectiveResult.stats.totalProducts, color: '#0f172a', bg: '#f8fafc' },
        { key: 'ok', label: '✅ Без змін', count: effectiveResult.stats.ok, color: '#166534', bg: '#f0fdf4' },
        { key: 'price_down', label: '📉 Впала ціна', count: effectiveResult.stats.priceDown, color: '#1d4ed8', bg: '#eff6ff' },
        { key: 'price_up', label: '📈 Виросла ціна', count: effectiveResult.stats.priceUp, color: '#b45309', bg: '#fffbeb' },
        { key: 'sku_changed', label: '🔄 Змінився артикул', count: effectiveResult.stats.skuChanged, color: '#6d28d9', bg: '#f5f3ff' },
        { key: 'new', label: '🆕 Новий товар', count: effectiveResult.stats.newItems, color: '#0e7490', bg: '#ecfeff' },
        { key: 'discontinued', label: '❌ Пропало з прайсу', count: effectiveResult.stats.discontinued, color: '#b91c1c', bg: '#fef2f2' }
      ]
    : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Header & Read-Only Safety Notice */}
      <div className="glass-panel" style={{ padding: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', flexWrap: 'wrap' }}>
          <div>
            <h1 style={{ fontSize: '1.55rem', marginBottom: '0.35rem', display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
              <span>⚡</span> Перевірка прайс-листа Victron Energy
            </h1>
            <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.9rem', lineHeight: 1.5 }}>
              Автоматичне звіряння вашої таблиці товарів Excel із квартальним PDF прайсом виробника (ціни EUR, зміна артикулів, нові та зняті позиції, фільтр 120V / Appendix).
            </p>
          </div>
          <div style={{
            padding: '0.6rem 0.9rem',
            background: '#f0fdf4',
            border: '1px solid #bbf7d0',
            borderRadius: '10px',
            fontSize: '0.8rem',
            color: '#166534',
            fontWeight: 600,
            maxWidth: '340px'
          }}>
            🔒 Автономний режим: читає лише завантажені файли. Жодних змін на Хорошопі чи у фідах не вносить.
          </div>
        </div>
      </div>

      {parseError && (
        <div style={{
          padding: '0.9rem 1.2rem',
          background: '#fef2f2',
          border: '1px solid #fecaca',
          borderRadius: '12px',
          color: '#b91c1c',
          fontWeight: 600,
          fontSize: '0.9rem'
        }}>
          ⚠️ {parseError}
        </div>
      )}

      {/* Upload Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))', gap: '1rem' }}>
        {/* Card 1: Excel Upload */}
        <div
          className="glass-panel"
          onClick={() => excelInputRef.current?.click()}
          onDragOver={e => { e.preventDefault(); setDragTarget('excel'); }}
          onDragLeave={() => setDragTarget('')}
          onDrop={e => {
            e.preventDefault();
            setDragTarget('');
            const f = e.dataTransfer.files?.[0];
            if (f) handleExcelFile(f);
          }}
          style={{
            padding: '1.35rem',
            cursor: 'pointer',
            border: dragTarget === 'excel'
              ? '2px dashed #0284c7'
              : parsedExcel
                ? '1.5px solid #86efac'
                : '2px dashed #cbd5e1',
            background: dragTarget === 'excel' ? '#f0f9ff' : '#ffffff',
            transition: 'all 0.15s ease'
          }}
        >
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,.xls"
            style={{ display: 'none' }}
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) handleExcelFile(f);
              e.target.value = '';
            }}
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.6rem' }}>
            <span style={{ fontWeight: 700, fontSize: '1rem', color: '#0f172a' }}>📊 1. Товари зі складу / Excel</span>
            {(excelLoading || warehouseLoading || warehouseSyncing) && (
              <span style={{ fontSize: '0.8rem', color: '#0284c7', fontWeight: 600 }}>
                {warehouseSyncing ? 'Синхронізація з Google...' : warehouseLoading ? 'Підтягування зі складу...' : 'Читання...'}
              </span>
            )}
          </div>
          {parsedExcel ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', fontSize: '0.85rem' }}>
              <div style={{ fontWeight: 600, color: '#166534' }}>
                {parsedExcel.sourceType === 'warehouse_sheet'
                  ? '✅ Автоматично зі складу Google Sheets (B: Назва, C: Артикул, J: Ціна)'
                  : `✅ ${excelFileName}`}
              </div>
              <div style={{ color: '#475569' }}>
                Товарів знайдено: <strong>{parsedExcel.productRowCount}</strong> • Цін знайдено:{' '}
                <strong style={{ color: parsedExcel.pricesFoundCount === 0 ? '#b91c1c' : '#166534' }}>
                  {parsedExcel.pricesFoundCount}
                </strong>
                {parsedExcel.sourceType === 'warehouse_sheet' && parsedExcel.headers?.price ? (
                  <span> • Колонка J: <strong>{parsedExcel.headers.price}</strong></span>
                ) : (
                  <span> • Формат: <strong>{parsedExcel.layoutType === 'comparison' ? 'Порівняльна таблиця' : 'Звичайний прайс'}</strong></span>
                )}
              </div>
              {parsedExcel.sourceType === 'warehouse_sheet' && parsedExcel.updatedAt && (
                <div style={{ fontSize: '0.77rem', color: '#64748b' }}>
                  Знімок складу від: <strong>{new Date(parsedExcel.updatedAt).toLocaleString('uk-UA')}</strong>
                </div>
              )}
              {parsedExcel.sourceType === 'warehouse_sheet' && (
                <div onClick={e => e.stopPropagation()} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', marginTop: '0.2rem' }}>
                  <button
                    type="button"
                    disabled={warehouseLoading || warehouseSyncing}
                    onClick={() => loadWarehouseSource(false)}
                    style={{
                      padding: '0.28rem 0.65rem',
                      fontSize: '0.76rem',
                      fontWeight: 600,
                      borderRadius: '6px',
                      border: '1px solid #bae6fd',
                      background: '#f0f9ff',
                      color: '#0369a1',
                      cursor: 'pointer'
                    }}
                  >
                    🔄 Підтягнути свіжий знімок
                  </button>
                  {api && token && (
                    <button
                      type="button"
                      disabled={warehouseSyncing}
                      onClick={handleSyncFromGoogleSheet}
                      style={{
                        padding: '0.28rem 0.65rem',
                        fontSize: '0.76rem',
                        fontWeight: 600,
                        borderRadius: '6px',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        color: '#334155',
                        cursor: 'pointer'
                      }}
                    >
                      {warehouseSyncing ? '⏳ Оновлюється...' : '⚡ Оновити з Google Таблиці'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => excelInputRef.current?.click()}
                    style={{
                      padding: '0.28rem 0.65rem',
                      fontSize: '0.76rem',
                      fontWeight: 600,
                      borderRadius: '6px',
                      border: '1px solid #e2e8f0',
                      background: '#f8fafc',
                      color: '#475569',
                      cursor: 'pointer'
                    }}
                  >
                    📂 Завантажити інший Excel вручну
                  </button>
                </div>
              )}
              {parsedExcel.sourceType !== 'warehouse_sheet' && warehouseSnapshotCache && (
                <div onClick={e => e.stopPropagation()} style={{ marginTop: '0.15rem' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setParsedExcel(warehouseSnapshotCache);
                      setExcelFileName('Склад Google Sheets (B / C / J)');
                      setShowColMapper(false);
                    }}
                    style={{
                      padding: '0.25rem 0.6rem',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      borderRadius: '6px',
                      border: '1px solid #bae6fd',
                      background: '#f0f9ff',
                      color: '#0369a1',
                      cursor: 'pointer'
                    }}
                  >
                    ↩️ Повернути авто-склад (B / C / J)
                  </button>
                </div>
              )}
              {parsedExcel.availableColumns?.length > 0 && (
                <div onClick={e => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', marginTop: '0.15rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <span style={{ fontSize: '0.78rem', color: '#64748b' }}>
                      Колонки: Назва <strong>{parsedExcel.availableColumns.find(c => c.index === parsedExcel.detectedCols?.name)?.letter || '—'}</strong> •{' '}
                      Артикул <strong>{parsedExcel.availableColumns.find(c => c.index === parsedExcel.detectedCols?.oldSku)?.letter || '—'}</strong> •{' '}
                      Ціна <strong>{parsedExcel.availableColumns.find(c => c.index === parsedExcel.detectedCols?.oldPrice)?.letter || '—'}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowColMapper(v => !v)}
                      style={{
                        padding: '0.2rem 0.55rem',
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        borderRadius: '6px',
                        border: '1px solid #cbd5e1',
                        background: '#f8fafc',
                        color: '#334155',
                        cursor: 'pointer'
                      }}
                    >
                      {showColMapper ? '▲ Сховати колонки' : '⚙️ Налаштувати колонки'}
                    </button>
                  </div>

                  {showColMapper && (
                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                      gap: '0.5rem',
                      padding: '0.65rem',
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      borderRadius: '8px'
                    }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#64748b', marginBottom: '0.2rem' }}>Назва</label>
                        <select
                          className="input-field"
                          style={{ padding: '0.25rem 0.4rem', fontSize: '0.78rem' }}
                          value={parsedExcel.detectedCols?.name ?? -1}
                          onChange={e => handleColOverrideChange('name', e.target.value)}
                        >
                          <option value={-1}>— Не вибрано —</option>
                          {parsedExcel.availableColumns.map(col => (
                            <option key={col.index} value={col.index}>
                              {col.letter}: {col.headerLabel}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#64748b', marginBottom: '0.2rem' }}>Артикул зараз</label>
                        <select
                          className="input-field"
                          style={{ padding: '0.25rem 0.4rem', fontSize: '0.78rem' }}
                          value={parsedExcel.detectedCols?.oldSku ?? -1}
                          onChange={e => handleColOverrideChange('oldSku', e.target.value)}
                        >
                          <option value={-1}>— Не вибрано —</option>
                          {parsedExcel.availableColumns.map(col => (
                            <option key={col.index} value={col.index}>
                              {col.letter}: {col.headerLabel}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#64748b', marginBottom: '0.2rem' }}>Ціна зараз (з ПДВ, €)</label>
                        <select
                          className="input-field"
                          style={{ padding: '0.25rem 0.4rem', fontSize: '0.78rem' }}
                          value={parsedExcel.detectedCols?.oldPrice ?? -1}
                          onChange={e => handleColOverrideChange('oldPrice', e.target.value)}
                        >
                          <option value={-1}>— Немає / Не вибрано —</option>
                          {parsedExcel.availableColumns.map(col => (
                            <option key={col.index} value={col.index}>
                              {col.letter}: {col.headerLabel} ({col.numericCount} чис.)
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {parsedExcel.pricesFoundCount === 0 && (
                <div onClick={e => e.stopPropagation()} style={{
                  padding: '0.5rem 0.7rem',
                  background: '#fffbeb',
                  border: '1px solid #fde68a',
                  borderRadius: '8px',
                  color: '#92400e',
                  fontSize: '0.78rem',
                  fontWeight: 600
                }}>
                  ⚠️ У вибраній колонці цін не знайдено числових значень (тому в звіті буде «—»). Виберіть правильну колонку «Ціна зараз» вище.
                </div>
              )}
              {parsedExcel.sheetNames.length > 1 && (
                <div onClick={e => e.stopPropagation()} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.25rem' }}>
                  <span style={{ color: '#64748b' }}>Аркуш:</span>
                  <select
                    className="input-field"
                    style={{ width: 'auto', padding: '0.25rem 0.5rem', fontSize: '0.8rem' }}
                    value={parsedExcel.activeSheetName}
                    onChange={e => handleSheetChange(e.target.value)}
                  >
                    {parsedExcel.sheetNames.map(name => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </div>
              )}
              {parsedExcel.sourceType !== 'warehouse_sheet' && (
                <div style={{ fontSize: '0.78rem', color: '#0284c7', marginTop: '0.2rem' }}>Натисніть або перетягніть інший Excel для заміни</div>
              )}
            </div>
          ) : (
            <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem', lineHeight: 1.5, display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <div>
                {warehouseLoading
                  ? '⏳ Завантаження даних Victron зі складу Google Sheets (колонки B, C, J)...'
                  : warehouseMissing
                    ? 'Знімок складу ще не згенеровано. Натисніть кнопку нижче, щоб підтягнути з Google Таблиці, або перетягніть Excel-файл вручну.'
                    : 'Дані складу завантажуються автоматично. Або перетягніть свій .xlsx / .xls файл сюди.'}
              </div>
              {!warehouseLoading && (
                <div onClick={e => e.stopPropagation()} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => loadWarehouseSource(false)}
                    className="btn"
                    style={{ padding: '0.35rem 0.75rem', fontSize: '0.78rem' }}
                  >
                    🔄 Підтягнути зі складу
                  </button>
                  {api && token && (
                    <button
                      type="button"
                      disabled={warehouseSyncing}
                      onClick={handleSyncFromGoogleSheet}
                      className="btn"
                      style={{ padding: '0.35rem 0.75rem', fontSize: '0.78rem', background: '#0f172a' }}
                    >
                      {warehouseSyncing ? '⏳ Синхронізація...' : '⚡ Запустити збір з Google Таблиці'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Card 2: PDF Upload */}
        <div
          className="glass-panel"
          onClick={() => pdfInputRef.current?.click()}
          onDragOver={e => { e.preventDefault(); setDragTarget('pdf'); }}
          onDragLeave={() => setDragTarget('')}
          onDrop={e => {
            e.preventDefault();
            setDragTarget('');
            const f = e.dataTransfer.files?.[0];
            if (f) handlePdfFile(f);
          }}
          style={{
            padding: '1.35rem',
            cursor: 'pointer',
            border: dragTarget === 'pdf'
              ? '2px dashed #0284c7'
              : parsedPdf
                ? '1.5px solid #86efac'
                : '2px dashed #cbd5e1',
            background: dragTarget === 'pdf' ? '#f0f9ff' : '#ffffff',
            transition: 'all 0.15s ease'
          }}
        >
          <input
            ref={pdfInputRef}
            type="file"
            accept=".pdf,application/pdf"
            style={{ display: 'none' }}
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) handlePdfFile(f);
              e.target.value = '';
            }}
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.6rem' }}>
            <span style={{ fontWeight: 700, fontSize: '1rem', color: '#0f172a' }}>📄 2. Офіційний PDF прайс Victron</span>
            {pdfLoading && <span style={{ fontSize: '0.8rem', color: '#0284c7', fontWeight: 600 }}>Парсинг PDF...</span>}
          </div>
          {parsedPdf ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', fontSize: '0.85rem' }}>
              <div style={{ fontWeight: 600, color: '#166534' }}>✅ {pdfFileName}</div>
              <div style={{ color: '#475569' }}>
                Період: <strong>{parsedPdf.quarterLabel || 'не розпізнано'}</strong> • Активних 230V/універсальних SKU:{' '}
                <strong>{parsedPdf.mainItems.filter(i => !i.isRegionalTwin).length}</strong>
              </div>
              <div style={{ color: '#64748b', fontSize: '0.8rem' }}>
                Із ★ новинками: <strong>{parsedPdf.mainItems.filter(i => i.isNewStar && !i.isRegionalTwin).length}</strong> •{' '}
                Оминуто 120V: <strong>{parsedPdf.excluded120VItems.length}</strong> • Appendix: <strong>{parsedPdf.appendixItemsBySku.size}</strong>
              </div>
              <div style={{ fontSize: '0.78rem', color: '#0284c7', marginTop: '0.1rem' }}>Натисніть або перетягніть інший PDF для заміни</div>
            </div>
          ) : (
            <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem', lineHeight: 1.5 }}>
              Перетягніть квартальний <strong>Pricelist_..._EUR_C.pdf</strong> сюди або натисніть для вибору. Розділи 120V та Appendix виключаються автоматично (120/240V зберігається).
            </div>
          )}
        </div>
      </div>

      {/* Settings & Export Bar */}
      {effectiveResult && (
        <div className="glass-panel" style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'flex-end', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'flex-end', flex: 1 }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#64748b', marginBottom: '0.3rem' }}>
                  Попередній квартал
                </label>
                <input
                  className="input-field"
                  style={{ width: '110px', padding: '0.45rem 0.65rem' }}
                  placeholder="Q3-26"
                  value={prevQuarter}
                  onChange={e => setPrevQuarter(e.target.value)}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#64748b', marginBottom: '0.3rem' }}>
                  Новий квартал (з PDF)
                </label>
                <input
                  className="input-field"
                  style={{ width: '110px', padding: '0.45rem 0.65rem' }}
                  placeholder="Q4-26"
                  value={newQuarter}
                  onChange={e => setNewQuarter(e.target.value)}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#64748b', marginBottom: '0.3rem' }}>
                  ПДВ на сайті (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  className="input-field"
                  style={{ width: '90px', padding: '0.45rem 0.65rem' }}
                  value={vatPercent}
                  onChange={e => {
                    const n = Number(e.target.value);
                    setVatPercent(Number.isFinite(n) && n >= 0 ? n : 0);
                  }}
                />
              </div>

              {parsedExcel?.layoutType === 'comparison' && (
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#64748b', marginBottom: '0.3rem' }}>
                    База для звірки з Excel
                  </label>
                  <select
                    className="input-field"
                    style={{ width: 'auto', minWidth: '230px', padding: '0.45rem 0.65rem' }}
                    value={baselineMode}
                    onChange={e => {
                      setBaselineMode(e.target.value);
                      setUnlinkedRowIds(new Set());
                      setExcludedRowIds(new Set());
                    }}
                  >
                    <option value="site_columns">Колонки «зараз на сайті» (поточна звірка)</option>
                    <option value="roll_forward">Взяти «Артикул новий / Нова ціна» як базу</option>
                  </select>
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#64748b', marginBottom: '0.3rem' }}>
                  Додавання «Новий товар»
                </label>
                <select
                  className="input-field"
                  style={{ width: 'auto', minWidth: '250px', padding: '0.45rem 0.65rem' }}
                  value={newItemsFilter}
                  onChange={e => {
                    setNewItemsFilter(e.target.value);
                    setExcludedRowIds(new Set());
                  }}
                >
                  <option value="all_active_sections">★ Зірочки + нові моделі у ваших розділах</option>
                  <option value="starred_only">★ Тільки товари із зірочкою у PDF</option>
                  <option value="all_pdf">Усі відсутні позиції з PDF (крім 120V)</option>
                </select>
              </div>
            </div>

            <button
              className="btn success"
              onClick={handleExport}
              disabled={exporting}
              style={{ padding: '0.7rem 1.35rem', fontWeight: 700, fontSize: '0.92rem' }}
            >
              {exporting ? '⏳ Формування...' : '📥 Завантажити готовий Excel (.xlsx)'}
            </button>
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.84rem', color: '#475569', cursor: 'pointer', width: 'fit-content' }}>
            <input
              type="checkbox"
              checked={putPdfNameOnNewItems}
              onChange={e => setPutPdfNameOnNewItems(e.target.checked)}
            />
            <span>Записувати назву товару з PDF у колонку «Найменування» для рядків «Новий товар»</span>
          </label>
        </div>
      )}

      {/* Summary KPI Cards */}
      {effectiveResult && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem' }}>
          {kpiCards.map(card => {
            const active = statusFilter === card.key;
            return (
              <button
                key={card.key}
                type="button"
                onClick={() => setStatusFilter(card.key)}
                style={{
                  textAlign: 'left',
                  padding: '0.85rem 1rem',
                  borderRadius: '12px',
                  background: card.bg,
                  border: active ? `2px solid ${card.color}` : '1px solid var(--border-color)',
                  cursor: 'pointer',
                  transition: 'all 0.12s ease',
                  boxShadow: active ? '0 4px 10px rgba(0,0,0,0.06)' : 'none'
                }}
              >
                <div style={{ fontSize: '0.76rem', fontWeight: 600, color: '#475569', marginBottom: '0.25rem' }}>{card.label}</div>
                <div style={{ fontSize: '1.35rem', fontWeight: 800, color: card.color }}>{card.count}</div>
              </button>
            );
          })}
        </div>
      )}

      {/* Results Table */}
      {effectiveResult && (
        <div className="glass-panel" style={{ padding: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', marginBottom: '0.9rem', flexWrap: 'wrap' }}>
            <input
              className="input-field"
              style={{ maxWidth: '380px' }}
              placeholder="🔍 Пошук за назвою або артикулом..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
            />
            <span style={{ fontSize: '0.83rem', color: 'var(--text-muted)' }}>
              Показано рядків: <strong>{visibleRows.length}</strong>
            </span>
          </div>

          <div style={{ overflowX: 'auto', maxHeight: '62vh', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: '10px' }}>
            <table style={{ marginTop: 0 }}>
              <thead>
                <tr>
                  <th style={{ padding: '0.7rem 0.9rem' }}>Найменування</th>
                  <th style={{ padding: '0.7rem 0.9rem', whiteSpace: 'nowrap' }}>Артикул зараз</th>
                  <th style={{ padding: '0.7rem 0.9rem', whiteSpace: 'nowrap' }}>Артикул новий</th>
                  <th style={{ padding: '0.7rem 0.9rem', whiteSpace: 'nowrap' }}>Ціна зараз (з ПДВ)</th>
                  <th style={{ padding: '0.7rem 0.9rem', whiteSpace: 'nowrap' }}>Ціна з ПДВ нова (+{vatPercent}%)</th>
                  <th style={{ padding: '0.7rem 0.9rem', whiteSpace: 'nowrap' }}>Ціна без ПДВ з файлу</th>
                  <th style={{ padding: '0.7rem 0.9rem' }}>Статус</th>
                  <th style={{ padding: '0.7rem 0.9rem', textAlign: 'right' }}>Дії</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map(row => {
                  if (row.kind === 'section') {
                    return (
                      <tr key={row.id} style={{ background: '#f8fafc' }}>
                        <td colSpan={8} style={{ padding: '0.55rem 0.9rem', fontWeight: 700, color: '#334155', fontSize: '0.82rem' }}>
                          {row.name}
                        </td>
                      </tr>
                    );
                  }

                  const badge = statusBadgeStyle(row.status);
                  const isExcluded = Boolean(row.excluded);
                  const canUnlink =
                    (row.matchedBy === 'name_fuzzy' || row.matchedBy === 'unlinked_manual');
                  const wasChangedSku =
                    normalizeSku(row.baselineSku) !== normalizeSku(row.newSku) &&
                    row.status !== STATUS.NEW &&
                    row.status !== STATUS.DISCONTINUED;

                  return (
                    <tr
                      key={row.id}
                      style={{
                        opacity: isExcluded ? 0.45 : 1,
                        background: row.matchedBy === 'name_fuzzy' ? '#faf5ff' : undefined
                      }}
                    >
                      <td style={{ padding: '0.6rem 0.9rem', maxWidth: '340px' }}>
                        <div style={{ fontWeight: 600, color: '#0f172a', textDecoration: isExcluded ? 'line-through' : 'none' }}>
                          {row.name || '—'}
                        </div>
                        {row.pdfName && (row.pdfNameDiffers || wasChangedSku) && row.status !== STATUS.NEW && (
                          <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '0.15rem' }}>
                            У PDF: {row.pdfName}
                          </div>
                        )}
                        {row.isNewProductRow && row.pdfSection && (
                          <div style={{ fontSize: '0.72rem', color: '#0e7490', marginTop: '0.15rem' }}>
                            {row.isNewStar ? '★ ' : ''}{row.pdfSection}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '0.6rem 0.9rem', fontFamily: 'monospace', fontSize: '0.82rem', color: '#475569' }}>
                        {row.isNewProductRow ? '—' : row.baselineSku || '—'}
                      </td>
                      <td style={{ padding: '0.6rem 0.9rem', fontFamily: 'monospace', fontSize: '0.82rem', fontWeight: wasChangedSku ? 700 : 500, color: wasChangedSku ? '#6d28d9' : '#0f172a' }}>
                        {row.newSku || '—'}
                      </td>
                      <td style={{ padding: '0.6rem 0.9rem', whiteSpace: 'nowrap', color: '#475569' }}>
                        {row.isNewProductRow || row.baselinePrice === null || row.baselinePrice === undefined
                          ? '—'
                          : `${row.baselinePrice} €`}
                      </td>
                      <td style={{ padding: '0.6rem 0.9rem', whiteSpace: 'nowrap', fontWeight: 700 }}>
                        {row.newPriceWithVat === '' || row.newPriceWithVat === '—' || row.newPriceWithVat === null || row.newPriceWithVat === undefined
                          ? '—'
                          : (
                            <span>
                              {row.newPriceWithVat} €
                              {row.priceDiff !== null && row.priceDiff !== 0 && (
                                <span style={{
                                  marginLeft: '0.4rem',
                                  fontSize: '0.74rem',
                                  fontWeight: 700,
                                  color: row.priceDiff < 0 ? '#1d4ed8' : '#b45309'
                                }}>
                                  ({row.priceDiff > 0 ? `+${row.priceDiff}` : row.priceDiff})
                                </span>
                              )}
                            </span>
                          )}
                      </td>
                      <td style={{ padding: '0.6rem 0.9rem', whiteSpace: 'nowrap', color: '#64748b' }}>
                        {row.newPriceExVat === '' || row.newPriceExVat === '—' || row.newPriceExVat === null || row.newPriceExVat === undefined
                          ? '—'
                          : `${row.newPriceExVat} €`}
                      </td>
                      <td style={{ padding: '0.6rem 0.9rem' }}>
                        <span style={{
                          display: 'inline-block',
                          padding: '0.2rem 0.55rem',
                          borderRadius: '999px',
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          background: badge.bg,
                          color: badge.color,
                          border: `1px solid ${badge.border}`,
                          whiteSpace: 'nowrap'
                        }}>
                          {row.status}
                        </span>
                      </td>
                      <td style={{ padding: '0.6rem 0.9rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {canUnlink && (
                          <button
                            type="button"
                            onClick={() => toggleUnlinkRow(row.id)}
                            title={row.matchedBy === 'name_fuzzy'
                              ? 'Роз\'єднати автоматичне співставлення (позначити як Пропало з прайсу)'
                              : 'Повернути співставлення артикулу'}
                            style={{
                              padding: '0.25rem 0.55rem',
                              fontSize: '0.74rem',
                              fontWeight: 600,
                              borderRadius: '6px',
                              border: '1px solid #cbd5e1',
                              background: '#ffffff',
                              color: '#334155',
                              cursor: 'pointer'
                            }}
                          >
                            {row.matchedBy === 'name_fuzzy' ? '✂️ Роз’єднати' : '↩️ Повернути'}
                          </button>
                        )}
                        {row.isNewProductRow && (
                          <button
                            type="button"
                            onClick={() => toggleExcludeNewRow(row.id)}
                            style={{
                              padding: '0.25rem 0.55rem',
                              fontSize: '0.74rem',
                              fontWeight: 600,
                              borderRadius: '6px',
                              border: isExcluded ? '1px solid #86efac' : '1px solid #fecaca',
                              background: isExcluded ? '#f0fdf4' : '#fef2f2',
                              color: isExcluded ? '#166534' : '#b91c1c',
                              cursor: 'pointer'
                            }}
                          >
                            {isExcluded ? '➕ Включити' : '🚫 Пропустити'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {visibleRows.length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>
                      Немає позицій за вибраним фільтром
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
