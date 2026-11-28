import Editor, {
  EditorProvider,
  Toolbar,
  BtnUndo,
  BtnRedo,
  BtnBold,
  BtnItalic,
  BtnUnderline,
  BtnStrikeThrough,
  BtnNumberedList,
  BtnBulletList,
  BtnLink,
  BtnClearFormatting,
  BtnStyles,
  HtmlButton,
  Separator,
  createButton
} from 'react-simple-wysiwyg';

const BtnH3 = createButton(
  'Заголовок H3',
  <b style={{ fontSize: '12px' }}>H3</b>,
  () => document.execCommand('formatBlock', false, 'H3')
);

export default function DescriptionModal({
  product,
  descriptions = {},
  catalogDescriptions = {},
  descriptionsLoading = false,
  descriptionsError = null,
  videos = {},
  onUpdateDescription,
  onUpdateVideo,
  onClose
}) {
  if (!product) return null;

  const code = product.vendorCode;
  const fallbackDesc = catalogDescriptions[code] || product.description || '';
  const editorValue = descriptions[code] !== undefined ? descriptions[code] : fallbackDesc;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="glass-panel modal"
        onClick={e => e.stopPropagation()}
        style={{ maxWidth: '800px', width: '90%' }}
      >
        <h2>✏️ Редагування опису</h2>
        <p style={{ color: 'var(--text-muted)' }}>
          Товар: <strong>{product.name}</strong> ({code})
        </p>

        {descriptionsLoading ? (
          <div style={{ padding: '3rem 1rem', textAlign: 'center', color: 'var(--text-muted)' }}>
            <div className="loader" style={{ width: '28px', height: '28px', borderColor: 'rgba(0,0,0,0.15)', borderTopColor: '#2563eb', margin: '0 auto 0.75rem' }}></div>
            <div>Завантажуємо описи Мономаркету та Хорошопу...</div>
          </div>
        ) : descriptionsError ? (
          <div style={{ padding: '1.25rem', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', color: '#b91c1c', marginTop: '1rem' }}>
            <strong>⚠️ Не вдалося завантажити базу описів:</strong> {descriptionsError}
            <div style={{ fontSize: '0.85rem', marginTop: '0.4rem', color: '#7f1d1d' }}>
              Редагування заблоковано, щоб випадково не перезаписати збережені описи. Спробуйте відкрити вікно ще раз.
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
              <button className="btn" onClick={onClose}>Закрити</button>
            </div>
          </div>
        ) : (
          <>
            <div style={{ marginTop: '1rem' }}>
              <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                Відео (посилання на mp4/webm)
              </label>
              <input
                type="text"
                placeholder="https://example.com/video.mp4"
                value={videos[code] || ''}
                onChange={e => onUpdateVideo(code, e.target.value)}
                className="input-field"
                style={{ width: '100%', padding: '0.75rem' }}
              />
            </div>

            <div style={{ marginTop: '1rem', background: '#fff', color: '#000', borderRadius: '0.5rem', overflow: 'hidden' }}>
              <EditorProvider>
                <Editor
                  value={editorValue}
                  onChange={e => onUpdateDescription(code, e.target.value)}
                  style={{ height: '350px' }}
                >
                  <Toolbar>
                    <BtnUndo />
                    <BtnRedo />
                    <Separator />
                    <BtnBold />
                    <BtnItalic />
                    <BtnUnderline />
                    <BtnStrikeThrough />
                    <Separator />
                    <BtnNumberedList />
                    <BtnBulletList />
                    <Separator />
                    <BtnLink />
                    <BtnClearFormatting />
                    <HtmlButton />
                    <Separator />
                    <BtnStyles />
                    <BtnH3 />
                  </Toolbar>
                </Editor>
              </EditorProvider>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1.5rem', gap: '1rem' }}>
              {descriptions[code] !== undefined && (
                <button
                  className="btn"
                  style={{ background: 'transparent', color: '#f87171', border: '1px solid #f87171' }}
                  onClick={() => {
                    onUpdateDescription(code, undefined);
                    onClose();
                  }}
                >
                  Видалити опис (Скинути до стандартного)
                </button>
              )}
              <button className="btn success" onClick={onClose}>Готово</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
