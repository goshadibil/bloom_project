import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BouquetArt } from './BouquetArt';
import { Builder, CartPage, Visualize } from './Builder';
import { Auth, OrderPage, OrdersList } from './Orders';
import { Icon } from './Icon';
import { api, emptyBouquet, errorMessage, money, navigate, newDraft, preview, rebuildBouquet, restoreDraft, type Bouquet, type Catalog, type Draft, type Mode, type Session, type Snapshot } from './data';
import './style.css';

const storageKey = 'bloom.drafts.v1';
const activeKey = 'bloom.active.v1';
const emptyCatalog: Catalog = { flowers: [], packaging: [], ribbons: [], postcards: [] };

function savedDrafts(): Draft[] {
  try {
    const records = JSON.parse(localStorage.getItem(storageKey) || '[]');
    return Array.isArray(records) ? records
      .filter(item => item && typeof item.id === 'string' && Array.isArray(item.bouquet?.items) && Array.isArray(item.generations) && Array.isArray(item.chat))
      .map(restoreDraft) : [];
  } catch { return []; }
}

const examples: { title: string; caption: string; bouquet: Bouquet }[] = [
  { title: 'Пудровое утро', caption: 'Розы · эустомы · эвкалипт', bouquet: { ...emptyBouquet(), items: [{ id: 'rose-pink', quantity: 3 }, { id: 'lisianthus-white', quantity: 3 }, { id: 'eucalyptus-green', quantity: 2 }], packaging: 'matte-cream', ribbon: 'satin-pink' } },
  { title: 'Солнечный свет', caption: 'Тюльпаны · ромашки', bouquet: { ...emptyBouquet(), items: [{ id: 'tulip-yellow', quantity: 5 }, { id: 'daisy-white', quantity: 4 }], packaging: 'kraft-brown', ribbon: 'jute-brown', style: 'knot' } },
  { title: 'Тихий сад', caption: 'Пионы · гортензии · гипсофила', bouquet: { ...emptyBouquet(), items: [{ id: 'peony-pink', quantity: 2 }, { id: 'hydrangea-blue', quantity: 2 }, { id: 'gypsophila-white', quantity: 2 }], packaging: 'paper-green', ribbon: 'satin-white' } },
];

function Brand() {
  return <a className="brand" href="#/" aria-label="Bloom Studio, главная">
    <svg className="brand-mark" viewBox="0 0 42 42" aria-hidden="true">
      <ellipse cx="20" cy="12" rx="6.3" ry="11" fill="var(--color-primary)" />
      <ellipse cx="12" cy="21" rx="11" ry="6.3" fill="var(--color-primary)" />
      <ellipse cx="20" cy="30" rx="6.3" ry="11" fill="var(--color-primary)" />
      <ellipse cx="30" cy="21" rx="11" ry="6.3" fill="var(--color-accent)" />
      <circle cx="20" cy="21" r="4.3" fill="#ffffff" />
    </svg>
    <span>bloom.</span>
  </a>;
}

function Home({ catalog, startExample }: { catalog: Catalog; startExample: (bouquet: Bouquet) => void }) {
  return <main className="home">
    <section className="home-hero">
      <div className="hero-copy">
        <p className="eyebrow"><span /> Цветочная студия</p>
        <h1>Создай букет, который расскажет о твоих <em>чувствах</em></h1>
        <p className="hero-description">Выберите каждый цветок, добавьте открытку и посмотрите, как букет будет выглядеть. Флорист поможет довести композицию до заказа.</p>
        <div className="hero-actions"><a className="button primary" href="#/builder">Создать букет</a><a className="text-button" href="#/examples">Посмотреть примеры</a></div>
      </div>
      <div className="hero-media"><img src="/media/hero-bouquet.jpg" alt="Розовые и белые розы, голубые гортензии и эвкалипт на светлом фоне" width="1040" height="1320" /></div>
    </section>
    <section className="process shell" id="how">
      <div className="section-heading"><div><p className="eyebrow">Как это работает</p><h2>От идеи до букета</h2></div></div>
      <div className="process-grid">
        <article><Icon name="vase" /><h3>Соберите композицию</h3><p>Выберите стебли, упаковку и ленту. Букет появится в предпросмотре, а стоимость обновится сразу.</p></article>
        <article><Icon name="sparkles" /><h3>Позовите ИИ-флориста</h3><p>Опишите повод, любимые оттенки или бюджет. ИИ подберёт варианты из нашего ассортимента.</p></article>
        <article><Icon name="envelope" /><h3>Согласуйте с флористом</h3><p>Отправьте состав и визуализацию. После ответа флориста оформите заказ на странице заявки.</p></article>
      </div>
    </section>
    {!!catalog.flowers.length && <section className="examples shell" id="examples">
      <div className="section-heading"><div><p className="eyebrow">Идеи для конструктора</p><h2>Начните с композиции</h2></div></div>
      <div className="example-grid">{examples.map(example => {
        const bouquet = rebuildBouquet(preview(example.bouquet, catalog), catalog);
        const snapshot = preview(bouquet, catalog);
        if (!snapshot.count) return null;
        return <article className="example-card" key={example.title}>
          <div className="example-art"><BouquetArt snapshot={snapshot} dressed home /></div>
          <div className="example-info"><div><h3>{example.title}</h3><p>{example.caption}</p></div><strong>{money(snapshot.total)}</strong></div>
          <button className="button outline wide" onClick={() => startExample(bouquet)}>Открыть в конструкторе</button>
        </article>;
      })}</div>
    </section>}
  </main>;
}

function App() {
  const [route, setRoute] = useState(location.hash.slice(1) || '/');
  const [catalog, setCatalog] = useState<Catalog>(emptyCatalog);
  const [mode, setMode] = useState<Mode>('demo');
  const [session, setSession] = useState<Session | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [drafts, setDrafts] = useState<Draft[]>(savedDrafts);
  const [active, setActive] = useState(() => {
    try { return localStorage.getItem(activeKey) || ''; }
    catch { return ''; }
  });
  const catalogSequence = useRef(0);
  const draft = drafts.find(item => item.id === active);
  const bouquetRoute = ['/builder', '/cart', '/visualization'].includes(route);
  const loadCatalog = async () => {
    const request = ++catalogSequence.current;
    try {
      const result = await api<{ catalog: Catalog; mode: Mode }>('/catalog');
      if (request === catalogSequence.current) {
        setCatalog(result.catalog);
        setMode(result.mode);
        setCatalogError('');
      }
      return result.catalog;
    } catch (reason) {
      if (request === catalogSequence.current) setCatalogError(errorMessage(reason));
      return undefined;
    }
  };
  const reloadCatalog = async () => { await loadCatalog(); };
  useEffect(() => {
    api<Session | null>('/me').then(setSession).catch(() => undefined);
    const change = () => {
      const next = location.hash.slice(1) || '/';
      setRoute(next);
      if (next !== '/examples') window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  useEffect(() => {
    if (['/', '/examples', '/builder', '/cart'].includes(route) || !catalog.flowers.length) void loadCatalog();
  }, [route]);
  useEffect(() => { if (route === '/examples') document.getElementById('examples')?.scrollIntoView(); }, [route, catalog.flowers.length]);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(drafts));
      localStorage.setItem(activeKey, active);
      setStorageError(false);
    } catch { setStorageError(true); }
  }, [drafts, active]);

  const startNew = (initial?: Bouquet) => {
    const item = { ...newDraft(), ...(initial ? { bouquet: initial } : {}) };
    setDrafts(current => [item, ...current]);
    setActive(item.id);
    navigate('/builder');
  };
  useEffect(() => {
    if (bouquetRoute && !draft) {
      const current = drafts[0] ?? newDraft();
      if (!drafts.length) setDrafts([current]);
      setActive(current.id);
    }
  }, [bouquetRoute, drafts.length, draft?.id]);
  const rebuild = async (snapshot: Snapshot) => {
    const currentCatalog = await loadCatalog();
    if (!currentCatalog) throw new Error('Не удалось проверить наличие цветов. Попробуйте ещё раз.');
    startNew(rebuildBouquet(snapshot, currentCatalog));
  };
  const openDraft = (id: string) => { setActive(id); navigate('/builder'); };
  const update = (patch: (current: Draft) => Draft) => {
    setDrafts(current => current.map(item => item.id === active ? { ...patch(item), updated: Date.now() } : item));
  };
  const logout = async () => {
    try { await api('/logout', {}); setSession(null); navigate('/'); }
    catch (reason) { setCatalogError(errorMessage(reason)); }
  };

  let screen;
  if (bouquetRoute) {
    if (!catalog.flowers.length || !draft) screen = <main className="shell section-page"><h1>Конструктор букета</h1>{catalogError ? <><p className="error">{catalogError}</p><button className="button outline" onClick={loadCatalog}>Повторить</button></> : <p>Загружаем каталог…</p>}{route === '/visualization' && !draft && <a className="button primary" href="#/builder">В конструктор</a>}</main>;
    else if (route === '/builder') screen = <Builder key={draft.id} draft={draft} catalog={catalog} mode={mode} update={update} startNew={() => startNew()} reloadCatalog={reloadCatalog} />;
    else if (route === '/cart') screen = <CartPage key={draft.id} draft={draft} catalog={catalog} update={update} reloadCatalog={reloadCatalog} />;
    else screen = <Visualize key={draft.id} draft={draft} catalog={catalog} update={update} mode={mode} />;
  } else if (route === '/login' || route.startsWith('/login/')) {
    screen = <Auth key={route} session={session} onSession={setSession} claim={route.split('/')[2]} />;
  } else if (route === '/account' || route === '/florist') {
    screen = <OrdersList key={route} session={session} drafts={drafts.filter(item => item.bouquet.items.length > 0 || item.bouquet.packaging || item.bouquet.ribbon || item.bouquet.postcard)} openDraft={openDraft} florist={route === '/florist'} />;
  } else if (route.startsWith('/order/')) {
    const orderKey = route.split('/')[2];
    screen = <OrderPage key={orderKey} session={session} orderKey={orderKey} onRebuild={rebuild} mode={mode} />;
  } else screen = <Home catalog={catalog} startExample={startNew} />;

  return <>
    <header className="site-header"><div className="header-inner">
      <Brand />
      <nav aria-label="Главное меню">
        <a className={route === '/builder' ? 'current' : ''} href="#/builder">Конструктор</a>
        <a className={route === '/account' ? 'current' : ''} href="#/account">Мои букеты</a>
        {session?.role === 'florist' && <a className={route === '/florist' ? 'current' : ''} href="#/florist">Кабинет флориста</a>}
      </nav>
      <div className="header-actions">
        <a className="icon-button" href={session?.role === 'florist' ? '#/florist' : session ? '#/account' : '#/login'} aria-label={session ? 'Личный кабинет' : 'Войти'} title={session ? 'Личный кабинет' : 'Войти'}><Icon name="user" /></a>
        <a className="icon-button cart-link" href="#/cart" aria-label="Открыть корзину с букетом" title="Открыть корзину с букетом" aria-current={route === '/cart' ? 'page' : undefined}>
          <Icon name="vase" /><span className="cart-count">{draft?.bouquet.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0}</span>
        </a>
        {session && <button className="icon-button" onClick={logout} aria-label="Выйти" title="Выйти"><Icon name="logout" /></button>}
      </div>
    </div></header>
    {storageError && <p className="shell error" role="alert">Браузер не смог сохранить черновики. Собранный букет доступен до обновления страницы.</p>}
    {screen}
    <footer className="site-footer"><div className="shell footer-inner"><Brand /><p>Учебный проект РУДН</p><a href="#/florist">Кабинет флориста</a></div></footer>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
