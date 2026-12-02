import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BouquetArt } from './BouquetArt';
import { Builder, Visualize } from './Builder';
import { Auth, OrderPage, OrdersList } from './Orders';
import { api, emptyBouquet, errorMessage, money, navigate, newDraft, preview, type Bouquet, type Catalog, type Draft, type Mode, type Session } from './data';
import './style.css';

const brand = 'Bloom Studio';
const storageKey = 'bloom.drafts.v1';
const activeKey = 'bloom.active.v1';
const emptyCatalog: Catalog = { flowers: [], packaging: [], ribbons: [], postcards: [] };

function savedDrafts(): Draft[] {
  try {
    const records = JSON.parse(localStorage.getItem(storageKey) || '[]');
    return Array.isArray(records) ? records.filter(item => item && typeof item.id === 'string' && Array.isArray(item.bouquet?.items) && Array.isArray(item.generations) && Array.isArray(item.chat)) : [];
  } catch { return []; }
}

const examples: { title: string; caption: string; bouquet: Bouquet }[] = [
  { title: 'Пудровое утро', caption: 'Розы · эустомы · эвкалипт', bouquet: { ...emptyBouquet(), items: [{ id: 'rose-pink', quantity: 3 }, { id: 'lisianthus-white', quantity: 3 }, { id: 'eucalyptus-green', quantity: 2 }], packaging: 'matte-cream', ribbon: 'satin-pink' } },
  { title: 'Солнечный свет', caption: 'Тюльпаны · ромашки', bouquet: { ...emptyBouquet(), items: [{ id: 'tulip-yellow', quantity: 5 }, { id: 'daisy-white', quantity: 4 }], packaging: 'kraft-brown', ribbon: 'jute-brown', style: 'knot' } },
  { title: 'Тихий сад', caption: 'Пионы · гортензии · гипсофила', bouquet: { ...emptyBouquet(), items: [{ id: 'peony-pink', quantity: 2 }, { id: 'hydrangea-blue', quantity: 2 }, { id: 'gypsophila-white', quantity: 2 }], packaging: 'paper-green', ribbon: 'satin-white' } },
];

function Brand() {
  return <a className="brand" href="#/" aria-label="Bloom Studio, главная"><span className="brand-mark" aria-hidden="true">✿</span><span>{brand}</span></a>;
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
      <div className="hero-media"><img src="/media/hero-bouquet.jpg" alt="Букет розовых роз, белых цветов и эвкалипта на тёмно-зелёном фоне" width="1040" height="1320" /></div>
    </section>
    <section className="process shell" id="how">
      <div className="section-heading"><div><p className="eyebrow">Как это работает</p><h2>От идеи до букета</h2></div></div>
      <div className="process-grid">
        <article><span aria-hidden="true">✿</span><h3>Соберите композицию</h3><p>Выберите стебли, упаковку и ленту. Букет появится в предпросмотре, а стоимость обновится сразу.</p></article>
        <article><span aria-hidden="true">✦</span><h3>Позовите ИИ-флориста</h3><p>Опишите повод, любимые оттенки или бюджет. ИИ подберёт варианты из нашего ассортимента.</p></article>
        <article><span aria-hidden="true">❧</span><h3>Согласуйте с флористом</h3><p>Отправьте состав и визуализацию. После ответа флориста оформите заказ на странице заявки.</p></article>
      </div>
    </section>
    {!!catalog.flowers.length && <section className="examples shell" id="examples">
      <div className="section-heading"><div><p className="eyebrow">Идеи для конструктора</p><h2>Начните с композиции</h2></div></div>
      <div className="example-grid">{examples.map(example => {
        const snapshot = preview(example.bouquet, catalog);
        return <article className="example-card" key={example.title}>
          <div className="example-art"><BouquetArt snapshot={snapshot} dressed home /></div>
          <div className="example-info"><div><h3>{example.title}</h3><p>{example.caption}</p></div><strong>{money(snapshot.total)}</strong></div>
          <button className="button outline wide" onClick={() => startExample(example.bouquet)}>Открыть в конструкторе</button>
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
  const [active, setActive] = useState(() => localStorage.getItem(activeKey) || '');
  const draft = drafts.find(item => item.id === active);
  const loadCatalog = async () => {
    try {
      const result = await api<{ catalog: Catalog; mode: Mode }>('/catalog');
      setCatalog(result.catalog);
      setMode(result.mode);
      setCatalogError('');
    } catch (reason) { setCatalogError(errorMessage(reason)); }
  };
  useEffect(() => {
    void loadCatalog();
    api<Session | null>('/me').then(setSession).catch(() => undefined);
    const change = () => {
      const next = location.hash.slice(1) || '/';
      setRoute(next);
      if (next !== '/examples') window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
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
    if (route === '/builder' && !draft) {
      if (drafts.length) setActive(drafts[0].id);
      else startNew();
    }
  }, [route, drafts.length, draft?.id]);
  const openDraft = (id: string) => { setActive(id); navigate('/builder'); };
  const update = (patch: (current: Draft) => Draft) => {
    setDrafts(current => current.map(item => item.id === active ? { ...patch(item), updated: Date.now() } : item));
  };
  const logout = async () => {
    try { await api('/logout', {}); setSession(null); navigate('/'); }
    catch (reason) { setCatalogError(errorMessage(reason)); }
  };

  let screen;
  if (route === '/builder' || route === '/visualization') {
    if (!catalog.flowers.length || !draft) screen = <main className="shell section-page"><h1>Конструктор букета</h1>{catalogError ? <><p className="error">{catalogError}</p><button className="button outline" onClick={loadCatalog}>Повторить</button></> : <p>Загружаем каталог…</p>}{route === '/visualization' && !draft && <a className="button primary" href="#/builder">В конструктор</a>}</main>;
    else screen = route === '/builder' ? <Builder key={draft.id} draft={draft} catalog={catalog} mode={mode} update={update} startNew={() => startNew()} /> : <Visualize draft={draft} catalog={catalog} update={update} />;
  } else if (route === '/login' || route.startsWith('/login/')) {
    screen = <Auth key={route} session={session} onSession={setSession} claim={route.split('/')[2]} />;
  } else if (route === '/account' || route === '/florist') {
    screen = <OrdersList key={route} session={session} drafts={drafts.filter(item => item.bouquet.items.length > 0 || item.bouquet.packaging || item.bouquet.ribbon || item.bouquet.postcard)} openDraft={openDraft} florist={route === '/florist'} />;
  } else if (route.startsWith('/order/')) {
    const orderKey = route.split('/')[2];
    screen = <OrderPage key={orderKey} session={session} orderKey={orderKey} />;
  } else screen = <Home catalog={catalog} startExample={startNew} />;

  return <>
    <header className="site-header"><div className="header-inner">
      <Brand />
      <nav aria-label="Главное меню">
        <a className={route === '/builder' ? 'current' : ''} href="#/builder">Конструктор</a>
        <a className={route === '/account' ? 'current' : ''} href="#/account">Мои букеты</a>
        {session?.role === 'florist' && <a className={route === '/florist' ? 'current' : ''} href="#/florist">Кабинет флориста</a>}
      </nav>
      {session ? <button className="button outline compact" onClick={logout}>Выйти</button> : <a className="button outline compact" href="#/login">Войти</a>}
    </div></header>
    {storageError && <p className="shell error" role="alert">Браузер не смог сохранить черновики. Собранный букет доступен до обновления страницы.</p>}
    {screen}
    <footer className="site-footer"><div className="shell footer-inner"><Brand /><p>Учебный проект РУДН</p><a href="#/florist">Кабинет флориста</a></div></footer>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
