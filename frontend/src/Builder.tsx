import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { BouquetArt, DisplayImage, StemArt } from './BouquetArt';
import {
  api, bouquetsAgree, categoryLabels, date, emptyBouquet, errorMessage, MAX_STEMS, money, navigate, preview,
  type Bouquet, type Catalog, type Category, type Draft, type Generation, type Mode, type Order, type Snapshot, type Variant,
} from './data';

export type UpdateDraft = (patch: (current: Draft) => Draft) => void;

function ProductPicture({ item, category }: { item: Variant; category: Category }) {
  if (category === 'flowers') return <StemArt variant={item} />;
  return <div className={'swatch-art swatch-' + category} style={{ backgroundColor: item.hex }} aria-hidden="true">
    {category === 'postcards' && <span>✿</span>}
    {category === 'ribbons' && <span>⋈</span>}
  </div>;
}

export function CardPreview({ card }: { card: NonNullable<Snapshot['postcard']> }) {
  return <div className="card-preview" style={{ backgroundColor: card.hex }}>
    <span className="card-mark" aria-hidden="true">✿</span>
    <div><small>{card.name}</small>{card.recipient && <strong>{card.recipient}</strong>}
      <p>{card.text || 'Текст открытки пока не добавлен'}</p>
      <small>{card.sender ? 'От: ' + card.sender : 'Без подписи'}</small>
    </div>
  </div>;
}

export function Breakdown({ snapshot }: { snapshot: Snapshot }) {
  return <dl className="breakdown">
    <div><dt>Цветы</dt><dd>{money(snapshot.prices.flowers)}</dd></div>
    <div><dt>Упаковка</dt><dd>{money(snapshot.prices.packaging)}</dd></div>
    <div><dt>Лента</dt><dd>{money(snapshot.prices.ribbon)}</dd></div>
    <div><dt>Открытка</dt><dd>{money(snapshot.prices.postcard)}</dd></div>
    <div className="grand-total"><dt>Итого</dt><dd>{money(snapshot.total)}</dd></div>
  </dl>;
}

export function Composition({ snapshot }: { snapshot: Snapshot }) {
  return <>
    <ul className="composition">
      {snapshot.items.map(item => <li key={item.id}>
        <span className="color-dot" style={{ background: item.hex }} />
        <span><strong>{item.name}</strong><small>{item.color} · {item.quantity} шт.</small></span>
        <span>{money(item.price * item.quantity)}</span>
      </li>)}
      {snapshot.packaging && <li><span className="color-dot" style={{ background: snapshot.packaging.hex }} /><span><strong>{snapshot.packaging.name}</strong><small>{snapshot.packaging.color}</small></span><span>{money(snapshot.packaging.price)}</span></li>}
      {snapshot.ribbon && <li><span className="color-dot" style={{ background: snapshot.ribbon.hex }} /><span><strong>{snapshot.ribbon.name}</strong><small>{snapshot.ribbon.color} · {snapshot.ribbon.width} мм · {snapshot.style === 'bow' ? 'бант' : 'узел'}</small></span><span>{money(snapshot.ribbon.price)}</span></li>}
      {snapshot.postcard && <li><span className="color-dot" style={{ background: snapshot.postcard.hex }} /><span><strong>Открытка</strong><small>{snapshot.postcard.name}</small></span><span>{money(snapshot.postcard.price)}</span></li>}
    </ul>
    <Breakdown snapshot={snapshot} />
    {snapshot.postcard && <CardPreview card={snapshot.postcard} />}
  </>;
}

export function Builder({ draft, catalog, mode, update, startNew }: { draft: Draft; catalog: Catalog; mode: Mode; update: UpdateDraft; startNew: () => void }) {
  const [category, setCategory] = useState<Category>('flowers');
  const [query, setQuery] = useState('');
  const [colorFilter, setColorFilter] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [picker, setPicker] = useState<string | null>(null);
  const [selectedVariant, setSelectedVariant] = useState('');
  const [amount, setAmount] = useState(1);
  const [dressed, setDressed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [advisor, setAdvisor] = useState(false);
  const [message, setMessage] = useState('');
  const [previous, setPrevious] = useState<Bouquet | null>(null);
  const [cardPrompt, setCardPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const snapshot = useMemo(() => preview(draft.bouquet, catalog), [draft.bouquet, catalog]);
  const categories = Object.keys(categoryLabels) as Category[];
  const colors = [...new Set(catalog.flowers.map(item => item.color).filter(Boolean))] as string[];
  const selectedItem = catalog[category].find(item => item.id === selectedVariant);
  useEffect(() => {
    if (!picker) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setPicker(null); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [picker]);
  const items = catalog[category].filter(item => item.available &&
    (category !== 'flowers' || (item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) &&
      (!colorFilter || item.color === colorFilter) && (!maxPrice || item.price <= Number(maxPrice)))));
  const products = [...new Set(items.map(item => item.kind))].map(kind => items.find(item => item.kind === kind)!);

  const setBouquet = (change: (current: Bouquet) => Bouquet) => {
    update(current => ({ ...current, bouquet: change(current.bouquet) }));
    setError('');
  };
  const quantity = (id: string, delta: number) => {
    if (snapshot.count + delta > MAX_STEMS) {
      setError(`В букете может быть до ${MAX_STEMS} стеблей.`);
      return;
    }
    setBouquet(current => {
      const row = current.items.find(item => item.id === id);
      const next = (row?.quantity ?? 0) + delta;
      return { ...current, items: [...current.items.filter(item => item.id !== id), ...(next > 0 ? [{ id, quantity: next }] : [])] };
    });
  };
  const switchCategory = (next: Category) => { setCategory(next); setPicker(null); setError(''); };
  const openProduct = (item: Variant) => {
    setPicker(item.kind);
    setSelectedVariant(item.id);
    setAmount(1);
    setError('');
  };
  const applyProduct = () => {
    if (!selectedItem) return;
    if (category === 'flowers') {
      if (snapshot.count + amount > MAX_STEMS) { setError(`В букете может быть до ${MAX_STEMS} стеблей.`); return; }
      quantity(selectedItem.id, amount);
    } else {
      setDressed(true);
      if (category === 'packaging') setBouquet(current => ({ ...current, packaging: selectedItem.id }));
      if (category === 'ribbons') setBouquet(current => ({ ...current, ribbon: selectedItem.id }));
      if (category === 'postcards') setBouquet(current => ({ ...current, postcard: { text: '', recipient: '', sender: '', ...current.postcard, id: selectedItem.id } }));
    }
    setPicker(null);
    setNotice(category === 'flowers' ? 'Цветы добавлены в букет' : 'Оформление обновлено');
  };
  const sendAdvice = async (event: FormEvent) => {
    event.preventDefault();
    const text = message.trim();
    if (!text || busy) return;
    const before = draft.bouquet;
    setBusy(true);
    setError('');
    setMessage('');
    update(current => ({ ...current, chat: [...current.chat, { role: 'buyer', text }] }));
    try {
      const answer = await api<{ bouquet: Bouquet | null; message: string; budget: number | null }>('/advice', {
        message: text, bouquet: before, budget: draft.budget,
      });
      if (answer.bouquet) {
        setPrevious(before);
        setDressed(true);
        setNotice('ИИ-флорист обновил состав');
        setAdvisor(false);
      }
      update(current => ({
        ...current, bouquet: answer.bouquet ?? current.bouquet,
        chat: [...current.chat, { role: 'florist', text: answer.message }], budget: answer.budget,
      }));
    } catch (reason) { setError(errorMessage(reason)); setMessage(text); }
    finally { setBusy(false); }
  };
  const suggestCard = async () => {
    setError('');
    setBusy(true);
    try {
      const { text } = await api<{ text: string }>('/postcard-text', { message: cardPrompt.trim() || 'Тёплое поздравление для близкого человека' });
      setBouquet(current => ({ ...current, postcard: current.postcard ? { ...current.postcard, text } : null }));
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };

  return <main className="shell builder-page">
    <header className="section-heading builder-heading">
      <div><p className="eyebrow">Конструктор букета</p><h1>Создайте свой букет</h1></div>
      <button className="button outline" onClick={startNew} disabled={busy}>Новый букет</button>
    </header>
    <div className="builder-grid">
      <section className="catalog-panel" aria-label="Каталог конструктора">
        <nav className="tabs" aria-label="Категории каталога">
          {categories.map(tab => <button key={tab} type="button" className={category === tab ? 'active' : ''} aria-pressed={category === tab} onClick={() => switchCategory(tab)}>{categoryLabels[tab]}</button>)}
        </nav>
        {category === 'flowers' && <div className="catalog-filters">
          <label><span>Поиск</span><input type="search" placeholder="Например, пион" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <label><span>Цвет</span><select value={colorFilter} onChange={event => setColorFilter(event.target.value)}><option value="">Любой</option>{colors.map(color => <option key={color}>{color}</option>)}</select></label>
          <label><span>Цена до, ₽</span><input type="number" min="0" placeholder="Любая" value={maxPrice} onChange={event => setMaxPrice(event.target.value)} /></label>
        </div>}
        {category !== 'flowers' && <button className="text-button no-option" disabled={busy} onClick={() => {
          if (category === 'packaging') setBouquet(current => ({ ...current, packaging: null }));
          if (category === 'ribbons') setBouquet(current => ({ ...current, ribbon: null }));
          if (category === 'postcards') setBouquet(current => ({ ...current, postcard: null }));
        }}>{category === 'packaging' ? 'Без упаковки' : category === 'ribbons' ? 'Без ленты' : 'Без открытки'}</button>}
        <div className="product-grid">
          {products.map(item => <button type="button" key={item.kind} className={'product-card' + (picker === item.kind ? ' selected' : '')} onClick={() => openProduct(item)} disabled={busy}>
            <div className="product-image"><ProductPicture item={item} category={category} /></div>
            <div className="product-info"><div><strong>{item.name}</strong><small>{money(item.price)}{category === 'flowers' ? ' / шт.' : ''}</small>
              <span className="product-colors">{items.filter(option => option.kind === item.kind).map(option => <i key={option.id} style={{ backgroundColor: option.hex }} title={option.color} />)}</span>
            </div><span className="product-add" aria-hidden="true">+</span></div>
          </button>)}
        </div>
        {!products.length && <p className="empty-text">По этим фильтрам ничего не нашлось.</p>}
        {picker && selectedItem && <div className="dialog-overlay" onClick={() => setPicker(null)}>
          <div className="dialog" role="dialog" aria-modal="true" aria-label={selectedItem.name} onClick={event => event.stopPropagation()}>
            <button type="button" className="close-button" aria-label="Закрыть" onClick={() => setPicker(null)}>×</button>
            <div className="dialog-art"><ProductPicture item={selectedItem} category={category} /></div>
            <h2>{selectedItem.name}</h2><p>{money(selectedItem.price)}{category === 'flowers' ? ' за стебель' : ''} · В наличии</p>
            {selectedItem.color && <label>Вариант<select value={selectedVariant} onChange={event => setSelectedVariant(event.target.value)}>
              {items.filter(item => item.kind === picker).map(item => <option key={item.id} value={item.id}>{item.color}{item.width ? ` · ${item.width} мм` : ''}</option>)}
            </select></label>}
            {category === 'flowers' && <div className="dialog-quantity"><span>Количество</span><div className="stepper">
              <button type="button" aria-label="Уменьшить количество" onClick={() => setAmount(Math.max(1, amount - 1))}>−</button><span>{amount}</span>
              <button type="button" aria-label="Увеличить количество" onClick={() => setAmount(Math.min(MAX_STEMS, amount + 1))}>+</button>
            </div></div>}
            {error && <p className="error" role="alert">{error}</p>}
            <button className="button primary wide" onClick={applyProduct}>{category === 'flowers' ? 'Добавить в букет' : 'Выбрать'}</button>
          </div>
        </div>}
        {category === 'ribbons' && snapshot.ribbon && <label className="decoration-setting">Оформление ленты
          <select value={draft.bouquet.style} disabled={busy} onChange={event => setBouquet(current => ({ ...current, style: event.target.value as Bouquet['style'] }))}><option value="bow">Декоративный бант</option><option value="knot">Простой узел</option></select>
        </label>}
        {category === 'postcards' && draft.bouquet.postcard && <div className="postcard-editor panel">
          <h2>Подпишите открытку</h2>
          <div className="paired">
            <label>Кому<input value={draft.bouquet.postcard.recipient} maxLength={70} onChange={event => setBouquet(current => ({ ...current, postcard: { ...current.postcard!, recipient: event.target.value } }))} /></label>
            <label>От кого<input placeholder="Можно оставить пустым" value={draft.bouquet.postcard.sender} maxLength={70} onChange={event => setBouquet(current => ({ ...current, postcard: { ...current.postcard!, sender: event.target.value } }))} /></label>
          </div>
          <label>Поздравление<textarea rows={3} value={draft.bouquet.postcard.text} maxLength={300} onChange={event => setBouquet(current => ({ ...current, postcard: { ...current.postcard!, text: event.target.value } }))} /></label>
          <small className="counter">{draft.bouquet.postcard.text.length} / 300</small>
          <label>Повод и пожелания для ИИ<input placeholder="День рождения мамы, тепло и коротко" value={cardPrompt} maxLength={200} onChange={event => setCardPrompt(event.target.value)} /></label>
          <button type="button" className="button outline" disabled={busy} onClick={suggestCard}>{busy ? 'Готовим текст…' : 'Помочь с текстом'}</button>
          {snapshot.postcard && <CardPreview card={snapshot.postcard} />}
        </div>}
      </section>

      <aside className="builder-side">
        <button className="button outline mobile-preview" aria-expanded={expanded || advisor} onClick={() => { setExpanded(!(expanded || advisor)); setAdvisor(false); }}>
          {expanded || advisor ? 'Свернуть предпросмотр' : `Посмотреть букет · ${snapshot.count} шт.`}
        </button>
        <section className={'preview-panel' + (expanded || advisor ? ' open' : '')}>
          {advisor ? <div className="chat-panel">
            <header><div><h2>ИИ-флорист</h2>{mode === 'demo' && <small>Деморежим</small>}</div><button className="text-button" onClick={() => setAdvisor(false)}>К букету</button></header>
            <div className="chat-lines" aria-live="polite">
              <p className="chat florist">Расскажите, для кого букет, какой повод и бюджет.</p>
              {draft.chat.map((line, index) => <p key={index} className={'chat ' + line.role}>{line.text}</p>)}
              {busy && <p className="chat florist">Подбираю композицию…</p>}
            </div>
            <form onSubmit={sendAdvice}><label className="sr-only" htmlFor="advisor-message">Сообщение флористу</label><textarea id="advisor-message" rows={2} placeholder="Нежный букет для мамы до 3000 ₽" value={message} maxLength={800} onChange={event => setMessage(event.target.value)} /><button className="button primary" disabled={busy || !message.trim()}>Отправить</button></form>
          </div> : <>
            <div className="preview-top"><h2>Ваш букет</h2><span>{snapshot.count} шт.</span></div>
            <div className="preview-modes">
              <button aria-pressed={!dressed} className={!dressed ? 'active' : ''} onClick={() => setDressed(false)}>В вазе</button>
              <button aria-pressed={dressed} className={dressed ? 'active' : ''} onClick={() => setDressed(true)}>Оформленный</button>
            </div>
            <BouquetArt snapshot={snapshot} dressed={dressed && snapshot.count > 0} />
            {!snapshot.count && <p className="preview-help">Добавьте цветы из каталога</p>}
          </>}
        </section>
        <section className="cart-panel">
          <header><h2>Состав</h2>{(snapshot.count > 0 || snapshot.total > 0) && <button type="button" className="text-button" disabled={busy} onClick={() => {
            if (window.confirm('Очистить цветы и оформление этого букета?')) setBouquet(emptyBouquet);
          }}>Очистить</button>}</header>
          {notice && <p className="notice" role="status">{notice}{previous && <button className="text-button" onClick={() => { setBouquet(() => previous); setPrevious(null); setNotice('Состав восстановлен'); }}>Отменить выбор ИИ</button>}</p>}
          {error && !picker && <p className="error" role="alert">{error}</p>}
          <ul className="composition">
            {snapshot.items.map(item => <li key={item.id}>
              <span className="color-dot" style={{ background: item.hex }} /><span><strong>{item.name}</strong><small>{item.color}</small></span>
              <div className="stepper">
                <button aria-label={`Уменьшить: ${item.name}, ${item.color}`} disabled={busy} onClick={() => quantity(item.id, -1)}>−</button><span>{item.quantity}</span>
                <button aria-label={`Увеличить: ${item.name}, ${item.color}`} disabled={busy} onClick={() => quantity(item.id, 1)}>+</button>
              </div>
              <button className="remove-button" aria-label={`Удалить: ${item.name}, ${item.color}`} disabled={busy} onClick={() => quantity(item.id, -item.quantity)}>×</button>
            </li>)}
            {(['packaging', 'ribbon', 'postcard'] as const).map(key => {
              const item = snapshot[key];
              if (!item) return null;
              const editor = key === 'packaging' ? 'packaging' : key === 'ribbon' ? 'ribbons' : 'postcards';
              return <li key={key}><span className="color-dot" style={{ background: item.hex }} /><span><strong>{item.name}</strong><small>{item.color || 'Открытка'}{key === 'ribbon' && ` · ${snapshot.ribbon?.width} мм · ${snapshot.style === 'bow' ? 'бант' : 'узел'}`}</small></span>
                <button className="text-button" onClick={() => switchCategory(editor)}>Изменить</button>
                <button className="remove-button" aria-label={'Убрать ' + item.name} disabled={busy} onClick={() => setBouquet(current => ({ ...current, [key]: null }))}>×</button>
              </li>;
            })}
          </ul>
          {!snapshot.count && <p className="empty-text">Здесь появятся выбранные цветы.</p>}
          <Breakdown snapshot={snapshot} />
          <div className="cart-actions">
            <button className="button outline" onClick={() => { setAdvisor(!advisor); setExpanded(true); if (window.innerWidth < 760) window.scrollTo({ top: 0, behavior: 'smooth' }); }}>{advisor ? 'Вернуться к букету' : 'Позвать ИИ-флориста'}</button>
            <button className="button primary" disabled={!snapshot.count || busy} onClick={() => navigate('/visualization')}>Букет готов</button>
          </div>
        </section>
      </aside>
    </div>
  </main>;
}

export function Visualize({ draft, catalog, update }: { draft: Draft; catalog: Catalog; update: UpdateDraft }) {
  const snapshot = useMemo(() => preview(draft.bouquet, catalog), [draft.bouquet, catalog]);
  const choices = draft.generations.filter(version => bouquetsAgree(version.snapshot, draft.bouquet));
  const [selected, setSelected] = useState<string | null>(draft.selected);
  const [wishes, setWishes] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const attempted = useRef(false);
  const generation = choices.find(version => version.id === selected);
  const send = async () => {
    setBusy('sending');
    setError('');
    try {
      const order = await api<Order>('/orders', { bouquet: draft.bouquet, image_id: generation?.id ?? null, image_ids: choices.map(version => version.id), comment });
      navigate('/order/' + order.key);
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(''); }
  };
  const regenerate = async () => {
    setBusy('generating');
    setError('');
    try {
      const result = await api<Generation>('/generate', { bouquet: draft.bouquet, wishes });
      update(current => ({ ...current, generations: [result, ...current.generations].slice(0, 16), selected: result.id }));
      setSelected(result.id);
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(''); }
  };
  useEffect(() => {
    if (!attempted.current && snapshot.count && !choices.length) {
      attempted.current = true;
      void regenerate();
    }
  }, [snapshot.count, choices.length]);
  if (!snapshot.count) return <main className="shell section-page"><h1>В букете пока нет цветов</h1><a className="button primary" href="#/builder">В конструктор</a></main>;
  return <main className="shell section-page">
    <a className="text-button back-link" href="#/builder">Вернуться в конструктор</a>
    <div className="section-heading"><div><p className="eyebrow">Перед отправкой</p><h1>Проверьте ваш букет</h1></div></div>
    <div className="detail-grid">
      <section>
        <DisplayImage snapshot={snapshot} generation={generation} />
        {choices.length > 0 && <label className="generation-choice">Версия визуализации<select value={generation?.id ?? ''} disabled={!!busy} onChange={event => {
          const value = event.target.value || null;
          setSelected(value);
          update(current => ({ ...current, selected: value }));
        }}>
          <option value="">Предпросмотр конструктора</option>
          {choices.map((version, index) => <option key={version.id} value={version.id}>{choices.length - index} · {date(version.created)}{version.wishes ? ' · ' + version.wishes.slice(0, 40) : ''}</option>)}
        </select></label>}
        <label>Пожелания к изображению<textarea rows={2} maxLength={800} placeholder="Например, компактнее расположить цветы" value={wishes} onChange={event => setWishes(event.target.value)} /></label>
        <button className="button outline" disabled={!!busy} onClick={regenerate}>{busy === 'generating' ? 'Создаём изображение…' : choices.length ? 'Перегенерировать' : 'Создать изображение'}</button>
      </section>
      <section className="panel detail-panel">
        <h2>Точный состав</h2><Composition snapshot={snapshot} />
        <label>Комментарий флористу<textarea rows={2} maxLength={800} placeholder="Что важно учесть при сборке?" value={comment} onChange={event => setComment(event.target.value)} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button primary wide" disabled={!!busy} onClick={send}>{busy === 'sending' ? 'Отправляем…' : 'Отправить флористу'}</button>
        <p className="helper">После отправки состав фиксируется. Заявка доступна по секретной ссылке.</p>
      </section>
    </div>
  </main>;
}
