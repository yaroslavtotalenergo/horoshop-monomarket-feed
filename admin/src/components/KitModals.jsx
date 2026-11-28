import { useState, useMemo } from 'react';

export function CreateKitModal({
  show,
  onClose,
  onSave,
  existingKits = [],
  existingGroups = [],
  catalog = [],
  cloneSourceKit = null
}) {
  const existingKitSkus = useMemo(
    () => new Set(existingKits.map(k => String(k.sku || '').trim())),
    [existingKits]
  );

  const [sku, setSku] = useState(cloneSourceKit ? `${cloneSourceKit.sku}_NEW` : '');
  const [name, setName] = useState(cloneSourceKit ? `${cloneSourceKit.name} (копія)` : '');
  const [group, setGroup] = useState(
    cloneSourceKit?.group || existingGroups[0] || 'Однофазні 230В – MultiPlus + Sunlight'
  );
  const [customGroup, setCustomGroup] = useState('');
  const [currency, setCurrency] = useState(cloneSourceKit?.currency || 'EUR');
  const [templateSku, setTemplateSku] = useState(cloneSourceKit?.sku || '');
  const [catalogQuery, setCatalogQuery] = useState('');

  if (!show) return null;

  const matchingCatalogCandidates = catalog
    .filter(p => {
      const code = String(p.vendorCode || '').trim();
      if (!code || existingKitSkus.has(code)) return false;
      const q = catalogQuery.toLowerCase().trim();
      if (!q) {
        return String(p.category || '').toLowerCase().includes('комплекти');
      }
      return (
        code.toLowerCase().includes(q) ||
        String(p.name || '').toLowerCase().includes(q)
      );
    })
    .slice(0, 15);

  const handlePickCandidate = (p) => {
    setSku(String(p.vendorCode || '').trim());
    setName(String(p.name || '').replace(/\s*\([^)]+\)\s*$/, '').trim());
    setCatalogQuery('');
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const cleanSku = String(sku || '').trim();
    if (!cleanSku) return;
    if (existingKitSkus.has(cleanSku)) {
      alert(`Комплект з артикулом "${cleanSku}" вже існує у списку!`);
      return;
    }

    const finalGroup = group === '__custom__'
      ? (customGroup.trim() || 'Інші комплекти')
      : group;

    const template = existingKits.find(k => k.sku === templateSku);
    const initialItems = template
      ? (template.items || []).map(it => ({ sku: it.sku, qty: Number(it.qty) || 1 }))
      : [];

    onSave({
      sku: cleanSku,
      name: name.trim() || cleanSku,
      group: finalGroup,
      currency,
      enabled: true,
      discountPercent: template ? (Number(template.discountPercent) || 0) : 0,
      rounding: template?.rounding || '0.01',
      items: initialItems
    });
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="glass-panel modal"
        onClick={e => e.stopPropagation()}
        style={{ maxWidth: '640px', width: '92%' }}
      >
        <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
          <span>🧩</span>
          <span>{cloneSourceKit ? `Дублювання комплекту ${cloneSourceKit.sku}` : 'Додати новий комплект'}</span>
        </h2>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', marginTop: 0, marginBottom: '1.25rem' }}>
          Виберіть товар із каталогу Хорошопу або введіть артикул нового комплекту вручну.
        </p>

        {/* Quick picker from Horoshop catalog */}
        {!cloneSourceKit && (
          <div style={{ marginBottom: '1.25rem', padding: '0.85rem', background: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#334155', marginBottom: '0.4rem' }}>
              🔍 Знайти існуючий комплект на Хорошопі (ще не доданий):
            </label>
            <input
              type="text"
              className="input-field"
              placeholder="Пошук за назвою або артикулом у каталозі..."
              value={catalogQuery}
              onChange={e => setCatalogQuery(e.target.value)}
              style={{ padding: '0.5rem 0.75rem', fontSize: '0.85rem' }}
            />
            {matchingCatalogCandidates.length > 0 && (
              <div style={{ maxHeight: '150px', overflowY: 'auto', marginTop: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                {matchingCatalogCandidates.map(p => (
                  <button
                    key={p.vendorCode}
                    type="button"
                    onClick={() => handlePickCandidate(p)}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem',
                      padding: '0.4rem 0.6rem', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '6px',
                      cursor: 'pointer', textAlign: 'left', fontSize: '0.82rem'
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <strong style={{ color: '#0d9488' }}>{p.vendorCode}</strong> — {p.name}
                    </span>
                    <span style={{ color: '#64748b', flexShrink: 0 }}>{Number(p.price || 0).toLocaleString()} ₴</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 130px', gap: '0.85rem', marginBottom: '1rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                Артикул комплекту (SKU на Хорошопі) *
              </label>
              <input
                type="text"
                className="input-field"
                value={sku}
                onChange={e => setSku(e.target.value)}
                placeholder="Наприклад: TMS4807001015GX"
                required
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                Валюта ціни
              </label>
              <select
                className="input-field"
                value={currency}
                onChange={e => setCurrency(e.target.value)}
              >
                <option value="EUR">EUR (€)</option>
                <option value="USD">USD ($)</option>
                <option value="UAH">UAH (₴)</option>
              </select>
            </div>
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.35rem' }}>
              Назва комплекту
            </label>
            <input
              type="text"
              className="input-field"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Комплект безперебійного живлення..."
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem', marginBottom: '1rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                Група / серія
              </label>
              <select
                className="input-field"
                value={group}
                onChange={e => setGroup(e.target.value)}
              >
                {existingGroups.map(g => (
                  <option key={g} value={g}>{g}</option>
                ))}
                <option value="__custom__">+ Нова група...</option>
              </select>
              {group === '__custom__' && (
                <input
                  type="text"
                  className="input-field"
                  style={{ marginTop: '0.5rem' }}
                  placeholder="Введіть назву нової групи"
                  value={customGroup}
                  onChange={e => setCustomGroup(e.target.value)}
                />
              )}
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                Скопіювати склад із шаблону
              </label>
              <select
                className="input-field"
                value={templateSku}
                onChange={e => setTemplateSku(e.target.value)}
              >
                <option value="">— Порожній склад (додати з нуля) —</option>
                {existingKits.map(k => (
                  <option key={k.sku} value={k.sku}>
                    {k.sku} ({(k.items || []).length} поз.)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
            <button
              type="button"
              className="btn"
              style={{ background: '#f1f5f9', color: '#334155' }}
              onClick={onClose}
            >
              Скасувати
            </button>
            <button
              type="submit"
              className="btn"
              style={{ background: '#0d9488', color: '#fff' }}
            >
              ✅ Створити та відкрити склад
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CustomComponentModal({
  show,
  onClose,
  onSave,
  initialData = null
}) {
  const isEditing = Boolean(initialData && initialData.sku);
  const isHoroshopProduct = Boolean(initialData && initialData.isCatalogItem);

  const [sku, setSku] = useState(initialData?.sku || '');
  const [name, setName] = useState(initialData?.name || '');
  const [category, setCategory] = useState(initialData?.category || 'Послуги та схеми');
  const [price, setPrice] = useState(
    initialData?.price !== undefined && initialData?.price !== null ? String(initialData.price) : ''
  );
  const [oldPrice, setOldPrice] = useState(
    initialData?.oldPrice ? String(initialData.oldPrice) : ''
  );
  const [currency, setCurrency] = useState(initialData?.currency || 'EUR');
  const [overrideHoroshop, setOverrideHoroshop] = useState(
    isHoroshopProduct ? (initialData?.overrideHoroshop ?? true) : Boolean(initialData?.overrideHoroshop)
  );

  if (!show) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    const cleanSku = String(sku || '').trim();
    const parsedPrice = parseFloat(String(price).replace(',', '.'));
    const parsedOld = oldPrice ? parseFloat(String(oldPrice).replace(',', '.')) : null;

    if (!cleanSku || Number.isNaN(parsedPrice) || parsedPrice < 0) {
      alert('Вкажіть коректний артикул та ціну.');
      return;
    }

    onSave(cleanSku, {
      name: name.trim() || cleanSku,
      category: category.trim() || 'Послуги та схеми',
      brand: initialData?.brand || 'Total Energo',
      price: Math.round(parsedPrice * 100) / 100,
      ...(parsedOld && parsedOld > parsedPrice ? { oldPrice: Math.round(parsedOld * 100) / 100 } : {}),
      currency,
      ...(overrideHoroshop ? { overrideHoroshop: true } : {})
    });
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="glass-panel modal"
        onClick={e => e.stopPropagation()}
        style={{ maxWidth: '520px', width: '92%' }}
      >
        <h2 style={{ marginBottom: '0.35rem' }}>
          {isHoroshopProduct
            ? `🎯 Ручна ціна для товару ${sku}`
            : isEditing
              ? `✏️ Редагування позиції ${sku}`
              : '➕ Нова послуга / некаталожний компонент'}
        </h2>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginTop: 0, marginBottom: '1.25rem' }}>
          {isHoroshopProduct
            ? 'За замовчуванням ціна береться автоматично з Хорошопу. Ручна ціна потрібна лише якщо для комплектів діє спеціальна/акційна ціна на цей компонент.'
            : 'Використовується для послуг налаштування, стійок, перемичок чи інсталяційних наборів, яких немає як окремих товарів у фіді.'}
        </p>

        <form onSubmit={handleSubmit}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 150px', gap: '0.75rem', marginBottom: '0.9rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.3rem' }}>
                Код / артикул *
              </label>
              <input
                type="text"
                className="input-field"
                value={sku}
                onChange={e => setSku(e.target.value)}
                disabled={isEditing}
                placeholder="Напр. INS48305080 або 62"
                required
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.3rem' }}>
                Валюта
              </label>
              <select className="input-field" value={currency} onChange={e => setCurrency(e.target.value)}>
                <option value="EUR">EUR (€)</option>
                <option value="USD">USD ($)</option>
                <option value="UAH">UAH (₴)</option>
              </select>
            </div>
          </div>

          <div style={{ marginBottom: '0.9rem' }}>
            <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.3rem' }}>
              Назва позиції
            </label>
            <input
              type="text"
              className="input-field"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Налаштування інвертора..."
              required
            />
          </div>

          {!isHoroshopProduct && (
            <div style={{ marginBottom: '0.9rem' }}>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.3rem' }}>
                Категорія довідника
              </label>
              <select className="input-field" value={category} onChange={e => setCategory(e.target.value)}>
                <option value="Послуги та схеми">Послуги та схеми</option>
                <option value="Інсталяційні набори">Інсталяційні набори</option>
                <option value="Стійки та полиці">Стійки та полиці</option>
                <option value="Кабелі та перемички">Кабелі та перемички</option>
                <option value="Інше">Інше</option>
              </select>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '1rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.3rem' }}>
                Ціна в комплекті *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                className="input-field"
                value={price}
                onChange={e => setPrice(e.target.value)}
                placeholder="0.00"
                required
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.3rem' }}>
                Стара ціна (якщо акція)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                className="input-field"
                value={oldPrice}
                onChange={e => setOldPrice(e.target.value)}
                placeholder="Необов'язково"
              />
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', padding: '0.65rem 0.8rem', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', fontSize: '0.82rem', color: '#92400e', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={overrideHoroshop}
              onChange={e => setOverrideHoroshop(e.target.checked)}
            />
            <span>
              <strong>Пріоритет над ціною Хорошопу</strong> — використовувати цю фіксовану ціну, навіть якщо товар є в каталозі сайту
            </span>
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.4rem' }}>
            <button
              type="button"
              className="btn"
              style={{ background: '#f1f5f9', color: '#334155' }}
              onClick={onClose}
            >
              Скасувати
            </button>
            <button
              type="submit"
              className="btn"
              style={{ background: '#0d9488', color: '#fff' }}
            >
              💾 Застосувати
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
