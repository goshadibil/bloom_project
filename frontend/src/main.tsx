import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Builder, CartPage, Visualize } from './Builder';
import { Home, HomeSectionLink, homeScrollBehavior, homeSectionForRoute, scrollToHomeSection } from './Home';
import { Auth, OrderPage, OrdersList } from './Orders';
import { Icon } from './Icon';
import { api, errorMessage, navigate, newDraft, rebuildBouquet, restoreDraft, type Bouquet, type Catalog, type Draft, type Mode, type Session, type Snapshot } from './data';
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

function Brand() {
  return <a className="brand" href="#/" aria-label="Bloom Studio, главная">
    <img className="brand-mark" src="/media/bloom-mark.svg" alt="" />
    <span>bloom.</span>
  </a>;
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
  const previousRoute = useRef<string | null>(null);
  const draft = drafts.find(item => item.id === active);
  const bouquetRoute = ['/builder', '/cart', '/visualization'].includes(route);
  const homeSection = homeSectionForRoute(route);
  const homeRoute = route === '/' || !!homeSection;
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
    const change = () => setRoute(location.hash.slice(1) || '/');
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  useEffect(() => {
    if (route === '/builder' || route === '/cart' || (!catalog.flowers.length && (bouquetRoute || route.startsWith('/order/')))) void loadCatalog();
  }, [route]);
  useEffect(() => {
    if (homeRoute) void loadCatalog();
  }, [homeRoute]);
  useEffect(() => {
    const previous = previousRoute.current;
    previousRoute.current = route;
    const previousSection = previous && homeSectionForRoute(previous);
    if (homeSection) {
      if (previous && previous !== '/' && !previousSection) window.scrollTo({ top: 0, behavior: 'instant' });
      scrollToHomeSection(homeSection);
    } else if (previous !== route) {
      window.scrollTo({ top: 0, behavior: route === '/' && previousSection ? homeScrollBehavior() : 'instant' });
    }
  }, [route, homeSection]);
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
    else screen = <Visualize key={draft.id} draft={draft} catalog={catalog} update={update} />;
  } else if (route === '/login' || route.startsWith('/login/')) {
    screen = <Auth key={route} session={session} onSession={setSession} claim={route.split('/')[2]} />;
  } else if (route === '/account' || route === '/florist') {
    screen = <OrdersList key={route} session={session} drafts={drafts.filter(item => item.bouquet.items.length > 0 || item.bouquet.packaging || item.bouquet.ribbon || item.bouquet.postcard)} openDraft={openDraft} florist={route === '/florist'} />;
  } else if (route.startsWith('/order/')) {
    const orderKey = route.split('/')[2];
    screen = <OrderPage key={orderKey} session={session} orderKey={orderKey} onRebuild={rebuild} />;
  } else screen = <Home catalog={catalog} />;

  return <>
    <header className={'site-header' + (homeRoute ? ' home-header' : '')}><div className="header-inner">
      <Brand />
      <nav aria-label="Главное меню">
        <a className={route === '/builder' ? 'current' : ''} href="#/builder">Конструктор</a>
        <HomeSectionLink section="examples" current={homeSection === 'examples'}>Работы</HomeSectionLink>
        <HomeSectionLink section="about" current={homeSection === 'about'}>О нас</HomeSectionLink>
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
