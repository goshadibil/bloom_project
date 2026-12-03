import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { BouquetArt, DisplayImage, StemArt } from './BouquetArt';
import { Icon } from './Icon';
import { bouquetReference } from './reference';
import {
  ApiError, api, bouquetsAgree, canSubmitDraft, categoryLabels, date, draftOperationId, emptyCard, errorMessage,
  finishDraftSubmission, MAX_STEMS, money, navigate, recordGenerationAttempt, renewDraftOperation,
  postcardColors, postcardDesigns, preview,
  type Bouquet, type Card, type Catalog, type Category, type Draft, type Generation, type Mode, type Order, type Snapshot, type Variant,
} from './data';
import { applyAdvice, changeQuantity, clearDraft, countFlowers, flowerLabel, generationCompositionKey, greetingPrompt, isAvailable, productGroups, selectVariant } from './constructor';

export type UpdateDraft = (patch: (current: Draft) => Draft) => void;

type CatalogCategory = Exclude<Category, 'postcards'>;
const categories: CatalogCategory[] = ['flowers', 'packaging', 'ribbons'];
const decorationKeys = ['packaging', 'ribbon', 'postcard'] as const;
const SWATCH_LIMIT = 4;
const CARD_LIMIT = 300;

function ProductPicture({ item, category }: { item: Variant; category: CatalogCategory }) {
  if (category === 'flowers') return <StemArt variant={item} />;
  return <div className={'swatch-art swatch-' + category} style={{ backgroundColor: item.hex }} aria-hidden="true">
    {category === 'ribbons' && <span>⋈</span>}
  </div>;
}

function CardIllustration({ design }: { design?: string }) {
  if (design !== 'floral' && design !== 'line') return null;
  return <svg className="card-mark" width="38" height="38" viewBox="0 0 42 42" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {design === 'floral' ? <>
      <path d="M21 19C8 14 11 4 17 10c2 2 3 5 4 9 2-9 5-12 8-11 5 2 0 10-8 11 13-1 16 6 11 9-4 2-8-4-11-9 4 9 1 16-3 15-5-1-2-9 3-15-9 8-15 5-14 1 1-4 7-4 14-1Z" />
      <circle cx="21" cy="19" r="2" fill="currentColor" />
    </> : <>
      <path d="M10 35c10-8 15-17 19-28m-8 17C13 23 11 18 12 14c7 1 10 5 9 10Zm3-6c8 2 12-1 13-6-6-2-11 1-13 6Zm4-8c-5-2-6-5-4-8 4 1 6 5 4 8ZM16 30c6 4 11 3 13-2-5-3-10-2-13 2Z" />
    </>}
  </svg>;
}

export function CardPreview({ card }: { card: NonNullable<Snapshot['postcard']> }) {
  return <div className="card-preview" style={{ backgroundColor: card.hex }} data-design={card.design ?? 'plain'} aria-label="Предпросмотр открытки">
    <CardIllustration design={card.design} />
    <div>
      {card.recipient && <strong>{card.recipient}</strong>}
      {card.text && <p>{card.text}</p>}
      {card.sender && <small>{card.sender}</small>}
    </div>
  </div>;
}

export function Breakdown({ snapshot }: { snapshot: Snapshot }) {
  return <dl className="breakdown">
    <div><dt>Цветы</dt><dd>{money(snapshot.prices.flowers)}</dd></div>
    {!!snapshot.prices.packaging && <div><dt>Упаковка</dt><dd>{money(snapshot.prices.packaging)}</dd></div>}
    {!!snapshot.prices.ribbon && <div><dt>Лента</dt><dd>{money(snapshot.prices.ribbon)}</dd></div>}
    {!!snapshot.prices.postcard && <div><dt>Открытка</dt><dd>{money(snapshot.prices.postcard)}</dd></div>}
    <div className="grand-total"><dt>Итого</dt><dd>{money(snapshot.total)}</dd></div>
  </dl>;
}

const linePrice = (price: number) => price ? money(price) : 'Бесплатно';

function decorationDetail(snapshot: Snapshot, key: typeof decorationKeys[number]) {
  const item = snapshot[key];
  if (!item) return '';
  if (key === 'ribbon') return [
    item.color, item.width && `${item.width} мм`, snapshot.style === 'bow' ? 'бант' : 'узел',
  ].filter(Boolean).join(' · ');
  if (key === 'postcard') return postcardColors.find(color => color.id === item.color)?.name ?? item.color;
  return item.color;
}

export function Composition({ snapshot }: { snapshot: Snapshot }) {
  return <>
    <ul className="composition">
      {snapshot.items.map(item => <li key={item.id}>
        <span className="color-dot" style={{ background: item.hex }} />
        <span><strong>{item.name}</strong><small>{item.color} · {item.quantity} шт.</small></span>
        <span>{money(item.price * item.quantity)}</span>
      </li>)}
      {decorationKeys.map(key => {
        const item = snapshot[key];
        if (!item) return null;
        return <li key={key}><span className="color-dot" style={{ background: item.hex }} />
          <span><strong>{key === 'postcard' ? 'Открытка' : item.name}</strong><small>{decorationDetail(snapshot, key)}</small></span>
          <span>{linePrice(item.price)}</span>
        </li>;
      })}
    </ul>
    <Breakdown snapshot={snapshot} />
    {snapshot.postcard && <CardPreview card={snapshot.postcard} />}
  </>;
}

function ColorSwatch({ option, selected, disabled, onSelect }: {
  option: Variant; selected: boolean; disabled?: boolean; onSelect: () => void;
}) {
  const label = [option.color ?? option.name, option.width && `${option.width} мм`].filter(Boolean).join(' · ');
  return <button type="button" className="color-swatch" aria-label={label} title={label} aria-pressed={selected} disabled={disabled}
    style={{ '--swatch-color': option.hex } as CSSProperties} onClick={onSelect} />;
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="dialog" aria-labelledby={titleId}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
    }}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <button type="button" className="close-button icon-button" aria-label="Закрыть" onClick={onClose}><Icon name="close" size={18} /></button>
    <h2 id={titleId}>{title}</h2>
    {children}
  </dialog>;
}

function ClearCart({ bouquet, disabled, onClear }: { bouquet: Bouquet; disabled?: boolean; onClear: () => void }) {
  const [confirm, setConfirm] = useState(false);
  if (!bouquet.items.length && !bouquet.packaging && !bouquet.ribbon && !bouquet.postcard) return null;
  return <>
    <button type="button" className="icon-button clear-cart" title="Очистить корзину" aria-label="Очистить корзину"
      disabled={disabled} onClick={() => setConfirm(true)}><Icon name="trash" size={18} /></button>
    {confirm && <Modal title="Очистить букет?" onClose={() => setConfirm(false)}>
      <p>Цветы и оформление будут удалены из текущего букета.</p>
      <div className="dialog-actions">
        <button type="button" className="button outline" autoFocus onClick={() => setConfirm(false)}>Отмена</button>
        <button type="button" className="button primary" onClick={() => { setConfirm(false); onClear(); }}>Очистить</button>
      </div>
    </Modal>}
  </>;
}

function CatalogFilters({ options, colors, setColors, query, setQuery, searchEnabled }: {
  options: Variant[]; colors: string[]; setColors: (colors: string[]) => void; query: string; setQuery: (query: string) => void; searchEnabled: boolean;
}) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const filter = useRef<HTMLDivElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const filterId = useId();
  const searchId = useId();
  useEffect(() => {
    if (!filterOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !filter.current?.contains(event.target)) setFilterOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [filterOpen]);
  useEffect(() => {
    if (searchOpen) search.current?.focus();
  }, [searchOpen]);

  return <div className="catalog-filters">
    <div className="color-filter" ref={filter} onKeyDown={event => {
      if (event.key === 'Escape' && filterOpen) {
        setFilterOpen(false);
        filterButton.current?.focus();
      }
    }}>
      <button type="button" ref={filterButton} className={'button outline compact filter-button' + (colors.length ? ' active' : '')}
        aria-expanded={filterOpen} aria-controls={filterId} onClick={() => setFilterOpen(!filterOpen)}>
        <Icon name="palette" size={17} /> Цвет <Icon name="chevron" size={15} />
      </button>
      {filterOpen && <div className="color-filter-popover" id={filterId}>
        <div className="product-colors" role="group" aria-label="Фильтр по цвету">
          {options.map(option => {
            const color = option.color ?? option.name;
            return <ColorSwatch key={color} option={{ ...option, width: undefined }} selected={colors.includes(color)}
              onSelect={() => setColors(colors.includes(color) ? colors.filter(active => active !== color) : [...colors, color])} />;
          })}
        </div>
        {colors.length > 0 && <button className="text-button" type="button" onClick={() => setColors([])}>Сбросить</button>}
      </div>}
    </div>
    {searchEnabled && <div className={'catalog-search' + (searchOpen || query ? ' open' : '')} onKeyDown={event => {
      if (event.key === 'Escape') {
        setQuery('');
        setSearchOpen(false);
        searchButton.current?.focus();
      }
    }}>
      <button type="button" ref={searchButton} className="icon-button" aria-label="Поиск по каталогу" aria-expanded={searchOpen || !!query}
        aria-controls={searchId} onClick={() => {
          if (query || searchOpen) search.current?.focus();
          else setSearchOpen(true);
        }}><Icon name="search" size={18} /></button>
      {(searchOpen || query) && <div className="catalog-search-field" id={searchId}>
        <input ref={search} type="search" placeholder="Найти цветок" aria-label="Название цветка" value={query} onChange={event => setQuery(event.target.value)} />
        <button type="button" className="icon-button" aria-label={query ? 'Очистить поиск' : 'Закрыть поиск'} onClick={() => {
          if (query) {
            setQuery('');
            search.current?.focus();
          } else {
            setSearchOpen(false);
            searchButton.current?.focus();
          }
        }}><Icon name="close" size={16} /></button>
      </div>}
    </div>}
  </div>;
}

type QuantitySource = 'catalog' | 'cart';
type QuantityError = { id: string; source: QuantitySource; text: string };

function useBouquetQuantity(draft: Draft, update: UpdateDraft, reloadCatalog?: () => Promise<void>) {
  const [error, setError] = useState<QuantityError | null>(null);
  const pending = useRef(draft.bouquet);
  useLayoutEffect(() => { pending.current = draft.bouquet; }, [draft.bouquet]);

  const adjust = (variant: Variant, delta: number, source: QuantitySource) => {
    const result = changeQuantity(pending.current, variant, delta, MAX_STEMS);
    setError(result.error ? { id: variant.id, source, text: result.error } : null);
    if (result.error) {
      if (delta > 0 && (variant.stock !== undefined || !variant.available)) void reloadCatalog?.().catch(() => undefined);
      return;
    }
    pending.current = result.bouquet;
    update(current => ({ ...current, bouquet: changeQuantity(current.bouquet, variant, delta, MAX_STEMS).bouquet }));
  };
  return { adjust, error, clearError: () => setError(null) };
}

function QuantityButtons({ item, count, onChange, disabled }: {
  item: Variant; count: number; onChange: (delta: number) => void; disabled?: boolean;
}) {
  const name = [item.name, item.color].filter(Boolean).join(', ');
  return <div className="stepper">
    {count > 0 && <>
      <button type="button" aria-label={'Уменьшить — ' + name} disabled={disabled} onClick={() => onChange(-1)}><Icon name="minus" size={14} /></button>
      <span>{count}</span>
    </>}
    <button type="button" className="product-add" aria-label={'Добавить — ' + name} disabled={disabled} onClick={() => onChange(1)}><Icon name="plus" size={16} /></button>
  </div>;
}

function ProductCard({ category, options, item, count, chosen, disabled, error, onSelect, onChoose, onQuantity }: {
  category: CatalogCategory; options: Variant[]; item: Variant; count: number; chosen: boolean; disabled: boolean; error?: string;
  onSelect: (variant: Variant) => void; onChoose: () => void; onQuantity: (delta: number) => void;
}) {
  const [allColors, setAllColors] = useState(false);
  let swatches = options.slice(0, SWATCH_LIMIT);
  if (!swatches.some(option => option.id === item.id)) swatches = [...swatches.slice(0, SWATCH_LIMIT - 1), item];
  return <article className={'product-card' + (chosen ? ' selected' : '')}>
    <div className="product-image"><ProductPicture key={item.id} item={item} category={category} /></div>
    <div className="product-info">
      <div><strong>{item.name}</strong>
        <small>{category === 'ribbons' ? `${item.width ?? ''}${item.width ? ' мм' : 'Бесплатно'}` : money(item.price) + (category === 'flowers' ? ' / шт.' : '')}</small>
      </div>
      <div className="product-controls">
        {options.length > 1 && <div className="product-colors" role="group" aria-label={'Цвет — ' + item.name}>
          {swatches.map(option => <ColorSwatch key={option.id} option={option} selected={option.id === item.id} disabled={disabled} onSelect={() => onSelect(option)} />)}
        </div>}
        {category === 'flowers' ? <QuantityButtons item={item} count={count} disabled={disabled} onChange={onQuantity} /> :
          <button type="button" className="button outline compact" aria-label={'Выбрать — ' + [item.name, item.color].filter(Boolean).join(', ')}
            disabled={disabled || chosen} onClick={onChoose}>{chosen ? 'Выбрано' : 'Выбрать'}</button>}
      </div>
      {options.length > SWATCH_LIMIT && <button type="button" className="text-button more-colors" disabled={disabled} onClick={() => setAllColors(true)}>Ещё цвета</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
    {allColors && <Modal title={item.name} onClose={() => setAllColors(false)}>
      <div className="product-colors" role="group" aria-label="Все доступные цвета">
        {options.map(option => <ColorSwatch key={option.id} option={option} selected={option.id === item.id} onSelect={() => {
          onSelect(option);
          setAllColors(false);
        }} />)}
      </div>
    </Modal>}
  </article>;
}

function Preview({ snapshot, dressed, setDressed, title = 'Ваш букет' }: {
  snapshot: Snapshot; dressed: boolean; setDressed: (dressed: boolean) => void; title?: string;
}) {
  return <>
    <div className="preview-top"><h2>{title}</h2><span>{snapshot.count} шт.</span></div>
    <div className="preview-modes">
      <button type="button" aria-pressed={!dressed} className={!dressed ? 'active' : ''} onClick={() => setDressed(false)}>В вазе</button>
      <button type="button" aria-pressed={dressed} className={dressed ? 'active' : ''} onClick={() => setDressed(true)}>Оформленный</button>
    </div>
    <BouquetArt snapshot={snapshot} dressed={dressed && snapshot.count > 0} />
    {!snapshot.count && <p className="preview-help">Добавьте цветы, чтобы собрать букет</p>}
  </>;
}

function Parity({ snapshot }: { snapshot: Snapshot }) {
  const count = countFlowers(snapshot);
  return count > 0 ? <p className={'parity' + (count % 2 === 0 ? ' even' : '')}>{flowerLabel(count)} · {count % 2 === 0 ? 'Чётное' : 'Нечётное'}</p> : null;
}

function CartTotal({ snapshot }: { snapshot: Snapshot }) {
  return <dl className="cart-total"><div className="grand-total"><dt>Итого</dt><dd>{money(snapshot.total)}</dd></div></dl>;
}

function EditableComposition({ snapshot, onQuantity, onRemoveDecoration, disabled, error }: {
  snapshot: Snapshot; onQuantity: (item: Variant, delta: number) => void;
  onRemoveDecoration: (key: typeof decorationKeys[number]) => void; disabled?: boolean; error: QuantityError | null;
}) {
  return <>
    <ul className="composition editable-composition">
      {snapshot.items.map(item => <li className="stem-line" key={item.id}>
        <span className="color-dot" style={{ background: item.hex }} />
        <span><strong>{item.name}</strong><small>{item.color}</small></span>
        <span className="line-price">{money(item.price * item.quantity)}</span>
        <QuantityButtons item={item} count={item.quantity} disabled={disabled} onChange={delta => onQuantity(item, delta)} />
        <button type="button" className="remove-button" aria-label={`Удалить — ${[item.name, item.color].filter(Boolean).join(', ')}`}
          disabled={disabled} onClick={() => onQuantity(item, -item.quantity)}><Icon name="close" size={15} /></button>
      </li>)}
      {decorationKeys.map(key => {
        const item = snapshot[key];
        if (!item) return null;
        return <li className="decoration-line" key={key}>
          <span className="color-dot" style={{ background: item.hex }} />
          <span><strong>{key === 'postcard' ? 'Открытка' : item.name}</strong><small>{decorationDetail(snapshot, key)}</small></span>
          <span className="line-price">{linePrice(item.price)}</span>
          <button type="button" className="remove-button" aria-label={'Убрать — ' + item.name} disabled={disabled}
            onClick={() => onRemoveDecoration(key)}><Icon name="close" size={15} /></button>
        </li>;
      })}
    </ul>
    {!snapshot.count && <p className="empty-text">Здесь появятся выбранные цветы.</p>}
    {error?.source === 'cart' && <p className="error" role="alert">{error.text}</p>}
  </>;
}

function PostcardEditor({ card, open, onToggle, onChange, onRemove, previewCard, busy, pending, error, onSuggest }: {
  card: Card | null; open: boolean; onToggle: () => void; onChange: (change: Partial<Card>) => void;
  onRemove: () => void; previewCard: Snapshot['postcard']; busy: boolean; pending: boolean; error: string; onSuggest: () => void;
}) {
  const editorId = useId();
  return <section className="postcard-panel">
    <header className="postcard-header">
      <Icon name="envelope" size={23} />
      <div><h2>Открытка</h2><small>Бесплатно</small></div>
      <button type="button" className="icon-button postcard-toggle" aria-expanded={open && !!card} aria-controls={editorId}
        aria-label={card ? (open ? 'Свернуть открытку' : 'Развернуть открытку') : 'Добавить открытку'}
        disabled={busy && !card} onClick={onToggle}><Icon name={card ? 'chevron' : 'plus'} size={18} /></button>
    </header>
    {card && open && <div className="postcard-editor" id={editorId}>
      {previewCard && <CardPreview card={previewCard} />}
      <div className="product-colors" role="group" aria-label="Цвет открытки">
        {postcardColors.map(option => <ColorSwatch key={option.id} option={option} selected={(card.color ?? 'white') === option.id}
          disabled={busy} onSelect={() => onChange({ color: option.id })} />)}
      </div>
      <div className="postcard-designs" role="group" aria-label="Рисунок открытки">
        {postcardDesigns.map(option => <button key={option.id} type="button" className="button outline compact" aria-pressed={(card.design ?? 'plain') === option.id}
          disabled={busy} onClick={() => onChange({ design: option.id })}>{option.name}</button>)}
      </div>
      <label>Поздравление<textarea rows={2} placeholder="Напишите пожелание" value={card.text} maxLength={CARD_LIMIT} disabled={busy}
        onChange={event => onChange({ text: event.target.value })} /></label>
      <small className="counter">{card.text.length} / {CARD_LIMIT}</small>
      <div className="postcard-actions">
        <button type="button" className="button outline compact advisor-button" disabled={busy} onClick={onSuggest}>
          <Icon name="sparkles" size={16} />{pending ? 'Готовим текст…' : 'Помочь с текстом'}
        </button>
        <button type="button" className="text-button" disabled={busy} onClick={onRemove}>Убрать открытку</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>}
  </section>;
}

export function Builder({ draft, catalog, mode, update, startNew, reloadCatalog }: {
  draft: Draft; catalog: Catalog; mode: Mode; update: UpdateDraft; startNew: () => void; reloadCatalog?: () => Promise<void>;
}) {
  const [category, setCategory] = useState<CatalogCategory>('flowers');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Partial<Record<CatalogCategory, string[]>>>({});
  const [dressed, setDressed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [advisor, setAdvisor] = useState(false);
  const [message, setMessage] = useState('');
  const [previous, setPrevious] = useState<Pick<Draft, 'bouquet' | 'selectedVariants'> | null>(null);
  const [busy, setBusy] = useState<'advice' | 'postcard' | null>(null);
  const textRequest = useRef(false);
  const [textLimit, setTextLimit] = useState('');
  const [notice, setNotice] = useState('');
  const [adviceError, setAdviceError] = useState('');
  const [cardError, setCardError] = useState('');
  const [cardOpen, setCardOpen] = useState(false);
  const previewRef = useRef<HTMLElement>(null);
  const { adjust, error, clearError } = useBouquetQuantity(draft, update, reloadCatalog);
  const snapshot = useMemo(() => preview(draft.bouquet, catalog), [draft.bouquet, catalog]);
  const activeColors = filters[category] ?? [];
  const filterOptions = [...new Map(catalog[category].filter(item => item.color && isAvailable(item)).map(item => [item.color, item])).values()];
  const products = productGroups(catalog[category], draft.selectedVariants, category === 'flowers' ? query : '', activeColors, category);

  useEffect(() => {
    if (advisor && window.matchMedia('(max-width: 800px)').matches) {
      previewRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [advisor]);

  const setBouquet = (change: (current: Bouquet) => Bouquet) => {
    update(current => ({ ...current, bouquet: change(current.bouquet) }));
    clearError();
  };
  const removeDecoration = (key: typeof decorationKeys[number]) => {
    setBouquet(current => ({ ...current, [key]: null }));
    if (key === 'postcard') {
      setCardOpen(false);
      setCardError('');
    }
  };
  const chooseDecoration = (item: Variant) => {
    if (category === 'flowers') return;
    const key = category === 'packaging' ? 'packaging' : 'ribbon';
    setBouquet(current => ({ ...current, [key]: item.id }));
    setDressed(true);
  };
  const sendAdvice = async (event: FormEvent) => {
    event.preventDefault();
    const text = message.trim();
    if (!text || textRequest.current) return;
    textRequest.current = true;
    const before = { bouquet: draft.bouquet, selectedVariants: draft.selectedVariants };
    setBusy('advice');
    setAdviceError('');
    setTextLimit('');
    setMessage('');
    update(current => ({ ...current, chat: [...current.chat, { role: 'buyer', text }] }));
    try {
      const answer = await api<{ bouquet: Bouquet | null; message: string; budget: number | null }>('/advice', {
        message: text, bouquet: before.bouquet, budget: draft.budget,
        history: draft.chat.slice(-8).map(line => ({
          role: line.role === 'buyer' ? 'user' : 'assistant', text: line.text.slice(0, 800),
        })),
      });
      if (answer.bouquet) {
        setPrevious(before);
        setDressed(true);
        setNotice('ИИ-флорист обновил состав');
        setAdvisor(false);
        clearError();
      }
      update(current => ({
        ...(answer.bouquet ? applyAdvice(current, answer.bouquet, catalog) : current),
        chat: [...current.chat, { role: 'florist', text: answer.message }],
        budget: answer.budget,
      }));
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === 'text_daily_limit') setTextLimit(errorMessage(reason));
      else setAdviceError(errorMessage(reason));
      setMessage(text);
      if (reason instanceof ApiError && reason.code === 'stock_conflict') void reloadCatalog?.().catch(() => undefined);
    } finally {
      textRequest.current = false;
      setBusy(null);
    }
  };
  const suggestCard = async () => {
    if (textRequest.current) return;
    textRequest.current = true;
    setCardError('');
    setTextLimit('');
    setBusy('postcard');
    try {
      const { text } = await api<{ text: string }>('/postcard-text', { message: greetingPrompt(draft) });
      setBouquet(current => ({ ...current, postcard: current.postcard ? { ...current.postcard, text: text.slice(0, CARD_LIMIT) } : null }));
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === 'text_daily_limit') setTextLimit(errorMessage(reason));
      else setCardError(errorMessage(reason));
    } finally {
      textRequest.current = false;
      setBusy(null);
    }
  };
  const undoAdvice = () => {
    if (!previous) return;
    update(current => ({ ...current, ...previous }));
    setPrevious(null);
    setNotice('Состав восстановлен');
    clearError();
  };
  const clear = () => {
    update(clearDraft);
    setCardOpen(false);
    setCardError('');
    setPrevious(null);
    setNotice('');
    setDressed(false);
    clearError();
  };

  return <main className="shell builder-page">
    <header className="section-heading builder-heading">
      <h1>Соберите свой букет</h1>
      <div className="builder-toolbar-actions">
        <button type="button" className="button outline compact" onClick={startNew} disabled={!!busy}>Новый букет</button>
      </div>
    </header>
    <div className="builder-grid">
      <section className="catalog-panel" aria-label="Каталог конструктора">
        <div className="catalog-toolbar">
          <nav className="tabs" aria-label="Категории каталога">
            {categories.map(tab => <button key={tab} type="button" className={category === tab ? 'active' : ''} aria-pressed={category === tab}
              onClick={() => { setCategory(tab); clearError(); }}>{categoryLabels[tab]}</button>)}
          </nav>
          <CatalogFilters key={category} options={filterOptions} colors={activeColors} searchEnabled={category === 'flowers'}
            setColors={colors => { setFilters(current => ({ ...current, [category]: colors })); clearError(); }}
            query={category === 'flowers' ? query : ''}
            setQuery={text => {
              if (category === 'flowers') setQuery(text);
              clearError();
            }} />
        </div>
        {category === 'packaging' && snapshot.packaging &&
          <button type="button" className="text-button no-option" disabled={!!busy} onClick={() => removeDecoration('packaging')}>Без упаковки</button>}
        {category === 'ribbons' && <div className="catalog-decoration-controls">
          <span>Все ленты бесплатны</span>
          {snapshot.ribbon && <button type="button" className="text-button no-option" disabled={!!busy} onClick={() => removeDecoration('ribbon')}>Без ленты</button>}
        </div>}
        <div className="product-grid">
          {products.map(({ variant, options }) => <ProductCard key={category + ':' + variant.kind} category={category}
            options={options} item={variant} disabled={!!busy}
            chosen={category === 'packaging' ? draft.bouquet.packaging === variant.id : category === 'ribbons' && draft.bouquet.ribbon === variant.id}
            count={draft.bouquet.items.find(item => item.id === variant.id)?.quantity ?? 0}
            error={error?.source === 'catalog' && error.id === variant.id ? error.text : undefined}
            onSelect={item => { update(current => selectVariant(current, item, category)); clearError(); }}
            onChoose={() => chooseDecoration(variant)} onQuantity={delta => adjust(variant, delta, 'catalog')} />)}
        </div>
        {!products.length && <div className="empty-text">
          <p>Ничего не найдено</p>
          {(activeColors.length > 0 || (category === 'flowers' && query)) &&
            <button type="button" className="text-button" onClick={() => {
              setFilters(current => ({ ...current, [category]: [] }));
              if (category === 'flowers') setQuery('');
              clearError();
            }}>Сбросить фильтры</button>}
        </div>}
        {error?.source === 'catalog' && !products.some(({ variant }) => variant.id === error.id) &&
          <p className="error" role="alert">{error.text}</p>}
        {category === 'ribbons' && snapshot.ribbon && <div className="decoration-setting" role="group" aria-label="Оформление ленты">
          {(['bow', 'knot'] as const).map(style => <button key={style} type="button" className="button outline compact"
            aria-pressed={draft.bouquet.style === style} disabled={!!busy} onClick={() => setBouquet(current => ({ ...current, style }))}>
            {style === 'bow' ? 'Бант' : 'Узел'}
          </button>)}
        </div>}
      </section>

      <aside className="builder-side">
        <button type="button" className="button outline mobile-preview" aria-expanded={expanded || advisor} onClick={() => {
          setExpanded(!(expanded || advisor));
          setAdvisor(false);
        }}>{expanded || advisor ? 'Свернуть предпросмотр' : 'Предпросмотр букета'}</button>
        <section ref={previewRef} className={'preview-panel' + (expanded || advisor ? ' open' : '')}>
          {advisor ? <div className="chat-panel">
            <header><div><h2>ИИ-флорист</h2>{mode === 'demo' && <small>Деморежим</small>}</div>
              <button type="button" className="text-button" onClick={() => setAdvisor(false)}>К букету</button>
            </header>
            <div className="chat-lines" aria-live="polite">
              <p className="chat florist">Расскажите, для кого букет, какой повод и бюджет.</p>
              {draft.chat.map((line, index) => <p key={index} className={'chat ' + line.role}>{line.text}</p>)}
              {busy === 'advice' && <p className="chat florist">Подбираю композицию…</p>}
            </div>
            {(adviceError || textLimit) && <p className="error" role="alert">{adviceError || textLimit}</p>}
            <form onSubmit={sendAdvice}>
              <label className="sr-only" htmlFor="advisor-message">Сообщение флористу</label>
              <textarea id="advisor-message" rows={2} placeholder="Нежный букет для мамы до 3000 ₽" value={message} maxLength={800}
                onChange={event => setMessage(event.target.value)} />
              <button className="button primary compact" type="submit" disabled={!!busy || !message.trim()}>Отправить</button>
            </form>
          </div> : <Preview snapshot={snapshot} dressed={dressed} setDressed={setDressed} />}
        </section>

        <PostcardEditor card={draft.bouquet.postcard} open={cardOpen} previewCard={snapshot.postcard} busy={!!busy} pending={busy === 'postcard'}
          error={cardError || (!advisor ? textLimit : '')} onSuggest={suggestCard} onRemove={() => removeDecoration('postcard')}
          onToggle={() => {
            if (draft.bouquet.postcard) setCardOpen(!cardOpen);
            else { setBouquet(current => ({ ...current, postcard: emptyCard() })); setCardOpen(true); }
          }}
          onChange={change => setBouquet(current => ({ ...current, postcard: current.postcard ? { ...current.postcard, ...change } : null }))} />

        <section className="cart-panel">
          <header><h2>Состав заказа</h2>
            <ClearCart bouquet={draft.bouquet} disabled={!!busy} onClear={clear} />
          </header>
          {notice && <p className="notice" role="status">{notice}{previous &&
            <button type="button" className="text-button" disabled={!!busy} onClick={undoAdvice}>Отменить выбор ИИ</button>}</p>}
          <EditableComposition snapshot={snapshot} onQuantity={(item, delta) => adjust(item, delta, 'cart')} error={error}
            disabled={!!busy} onRemoveDecoration={removeDecoration} />
          <Parity snapshot={snapshot} />
          <CartTotal snapshot={snapshot} />
          <div className="cart-actions">
            <button type="button" className="button outline advisor-button" onClick={() => { setAdvisor(!advisor); setExpanded(true); }}>
              <Icon name="sparkles" size={17} />{advisor ? 'К букету' : 'ИИ-флорист'}
            </button>
            <button type="button" className="button primary" disabled={!snapshot.count || !!busy} onClick={() => navigate('/visualization')}>Продолжить</button>
          </div>
        </section>
      </aside>
    </div>
    <a className="cart-sticky button primary" href="#/cart">
      <Icon name="vase" size={20} /> Посмотреть букет <span>{snapshot.count}</span>
    </a>
  </main>;
}

export function CartPage({ draft, catalog, update, reloadCatalog }: {
  draft: Draft; catalog: Catalog; update: UpdateDraft; reloadCatalog?: () => Promise<void>;
}) {
  const [dressed, setDressed] = useState(true);
  const snapshot = useMemo(() => preview(draft.bouquet, catalog), [draft.bouquet, catalog]);
  const { adjust, error, clearError } = useBouquetQuantity(draft, update, reloadCatalog);
  return <main className="shell section-page cart-page">
    <a className="text-button back-link" href="#/builder">Вернуться в конструктор</a>
    <header className="section-heading"><h1>Ваш букет</h1></header>
    <div className="cart-page-grid">
      <section className="preview-panel open">
        <Preview snapshot={snapshot} dressed={dressed} setDressed={setDressed} title="Предпросмотр" />
      </section>
      <section className="cart-panel">
        <header>
          <h2>Состав заказа</h2>
          <ClearCart bouquet={draft.bouquet} onClear={() => { update(clearDraft); clearError(); }} />
        </header>
        <Parity snapshot={snapshot} />
        <CartTotal snapshot={snapshot} />
        <EditableComposition snapshot={snapshot} error={error} onQuantity={(item, delta) => adjust(item, delta, 'cart')}
          onRemoveDecoration={key => { update(current => ({ ...current, bouquet: { ...current.bouquet, [key]: null } })); clearError(); }} />
        {snapshot.postcard && <CardPreview card={snapshot.postcard} />}
        <button type="button" className="button primary wide" disabled={!snapshot.count} onClick={() => navigate('/visualization')}>Продолжить</button>
      </section>
    </div>
  </main>;
}

const generationRequests = new Map<string, Promise<Generation>>();
const submissionRequests = new Map<string, Promise<Order>>();

export async function optionalBouquetReference(container: HTMLElement | null) {
  const svg = container?.querySelector<SVGSVGElement>('svg.bouquet-art');
  if (!svg) return undefined;
  try { return await bouquetReference(svg); }
  catch { return undefined; }
}

export function Visualize({ draft, catalog, update, mode = 'demo' }: { draft: Draft; catalog: Catalog; update: UpdateDraft; mode?: Mode }) {
  const snapshot = useMemo(() => preview(draft.bouquet, catalog), [draft.bouquet, catalog]);
  const composition = generationCompositionKey(draft.bouquet);
  const draftId = draftOperationId(draft);
  const choices = draft.generations.filter(version => bouquetsAgree(version.snapshot, draft.bouquet));
  const canSend = canSubmitDraft(draft, composition);
  const quota = draft.imageQuota;
  const [previewComposition, setPreviewComposition] = useState<string | null>(null);
  const [wishes, setWishes] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<'generating' | 'sending' | null>(null);
  const [generationError, setGenerationError] = useState('');
  const [sendError, setSendError] = useState('');
  const [stockConflict, setStockConflict] = useState(false);
  const [limitDraftId, setLimitDraftId] = useState('');
  const operationLock = useRef(false);
  const reference = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const generation = previewComposition === composition ? undefined : (choices.find(version => version.id === draft.selected) ?? choices[0]);
  const limitReached = limitDraftId === draftId || (!!quota && quota.attempts >= quota.limit);
  const renewOperation = () => {
    const nextOperation = crypto.randomUUID();
    update(current => renewDraftOperation(current, draftId, nextOperation));
    setPreviewComposition(composition);
  };
  const recordError = (reason: unknown, action: 'generating' | 'sending') => {
    if (reason instanceof ApiError) {
      if (reason.code === 'stock_conflict') setStockConflict(true);
      if (reason.code === 'image_bouquet_limit') setLimitDraftId(draftId);
    }
    if (action === 'generating') setGenerationError(errorMessage(reason));
    else setSendError(errorMessage(reason));
  };
  const send = async () => {
    if (operationLock.current || !canSend) return;
    operationLock.current = true;
    setBusy('sending');
    setSendError('');
    setStockConflict(false);
    const imageId = generation?.id ?? null;
    const imageIds = imageId ? [...new Set([imageId, ...choices.map(version => version.id)])].slice(0, 16) : [];
    const submit = async () => {
      const submitWithImages = (images: string[]) => api<Order>('/orders', {
        draft_id: draftId, bouquet: draft.bouquet, image_id: imageId, image_ids: images, comment,
      });
      try {
        return await submitWithImages(imageIds);
      } catch (reason) {
        if (!(reason instanceof ApiError) || reason.status !== 404 || reason.code === 'draft_not_found' || !imageId || imageIds.length === 1) throw reason;
        return submitWithImages([imageId]);
      }
    };
    const request = submissionRequests.get(draftId) ?? submit();
    submissionRequests.set(draftId, request);
    try {
      const order = await request;
      const nextOperation = crypto.randomUUID();
      update(current => finishDraftSubmission(current, draftId, nextOperation, order.snapshot));
      if (mounted.current && location.hash === '#/visualization') navigate('/order/' + order.key);
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === 'draft_not_found') {
        renewOperation();
        setSendError('Сеанс черновика обновлён. Повторите отправку или создайте изображение.');
      } else if (reason instanceof ApiError && reason.status === 404 && generation) {
        setSendError('Это изображение недоступно. Выберите предпросмотр конструктора или создайте новое изображение.');
      } else recordError(reason, 'sending');
    } finally {
      if (submissionRequests.get(draftId) === request) submissionRequests.delete(draftId);
      operationLock.current = false;
      setBusy(null);
    }
  };
  const generate = async () => {
    if (operationLock.current || (limitReached && canSend)) return;
    operationLock.current = true;
    setBusy('generating');
    setGenerationError('');
    setStockConflict(false);
    const key = JSON.stringify([draftId, composition, wishes]);
    const request = generationRequests.get(key) ?? (async () => {
      const referenceImage = mode === 'real' ? await optionalBouquetReference(reference.current) : undefined;
      const oldImage = [generation, ...choices].find(version => version?.mode === 'real' && version.has_image);
      return api<Generation>('/generate', {
        draft_id: draftId, bouquet: draft.bouquet, wishes,
        reference_image: referenceImage, previous_image_id: oldImage?.id,
      });
    })();
    generationRequests.set(key, request);
    try {
      const result = await request;
      update(current => recordGenerationAttempt(current, draftId, composition, result));
      setPreviewComposition(null);
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === 'draft_not_found') {
        renewOperation();
        setGenerationError('Сеанс черновика обновлён. Запустите генерацию ещё раз.');
      } else {
        if (!(reason instanceof ApiError) || reason.code !== 'image_in_progress') {
          update(current => recordGenerationAttempt(current, draftId, composition));
        }
        recordError(reason, 'generating');
      }
    } finally {
      if (generationRequests.get(key) === request) generationRequests.delete(key);
      operationLock.current = false;
      setBusy(null);
    }
  };

  if (!snapshot.count) return <main className="shell section-page">
    <h1>В букете пока нет цветов</h1>
    <a className="button primary" href="#/builder">В конструктор</a>
  </main>;

  return <main className="shell section-page">
    <a className="text-button back-link" href="#/cart">Вернуться к букету</a>
    <header className="section-heading"><h1>Проверьте ваш букет</h1></header>
    <div className="detail-grid">
      <section>
        <DisplayImage snapshot={snapshot} generation={generation} />
        {mode === 'real' && <div ref={reference} hidden><BouquetArt snapshot={snapshot} dressed /></div>}
        {choices.length > 0 && <label className="generation-choice">Версия визуализации
          <select value={generation?.id ?? ''} disabled={!!busy} onChange={event => {
            const value = event.target.value || null;
            setPreviewComposition(value ? null : composition);
            setSendError('');
            update(current => ({ ...current, selected: value }));
          }}>
            <option value="">Предпросмотр конструктора</option>
            {choices.map((version, index) => <option key={version.id} value={version.id}>
              {choices.length - index} · {date(version.created)}{version.wishes ? ' · ' + version.wishes.slice(0, 40) : ''}
            </option>)}
          </select>
        </label>}
        <label>Пожелания к изображению<textarea rows={2} maxLength={800} placeholder="Например, компактнее расположить цветы"
          value={wishes} onChange={event => setWishes(event.target.value)} /></label>
        {generationError && <p className="error" role="alert">{generationError}</p>}
        {limitReached && !generationError && <p className="helper">Лимит генераций для этого букета исчерпан.</p>}
        {canSend && !choices.length && !busy && <p className="helper">Флористу можно отправить предпросмотр конструктора.</p>}
        <button type="button" className="button outline" disabled={!!busy || (limitReached && canSend)} onClick={() => void generate()}>
          {busy === 'generating' ? 'Создаём изображение…' : choices.length ? 'Перегенерировать' : 'Создать изображение'}
        </button>
      </section>
      <section className="panel detail-panel">
        <h2>Точный состав</h2>
        <Parity snapshot={snapshot} />
        <Composition snapshot={snapshot} />
        <label>Комментарий флористу<textarea rows={2} maxLength={800} placeholder="Что важно учесть при сборке?"
          value={comment} onChange={event => setComment(event.target.value)} /></label>
        {sendError && <p className="error" role="alert">{sendError}</p>}
        {stockConflict && <a className="text-button" href="#/cart">Изменить состав</a>}
        <button type="button" className="button primary wide" disabled={!!busy || !canSend} onClick={send}>
          {busy === 'sending' ? 'Отправляем…' : 'Отправить флористу'}
        </button>
        {!canSend && !busy && <p className="helper">Сначала запустите генерацию изображения.</p>}
        <p className="helper">После отправки состав фиксируется. Заявка доступна по секретной ссылке.</p>
      </section>
    </div>
  </main>;
}
