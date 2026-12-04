import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BouquetArt } from './BouquetArt';
import { Icon } from './Icon';
import { countFlowers, flowerLabel } from './constructor';
import { money, preview, type Bouquet, type Catalog, type Snapshot, type Variant } from './data';

type HomeSection = 'examples' | 'about';
type PublicVariant = Pick<Variant, 'id' | 'kind' | 'name' | 'color' | 'hex' | 'width' | 'is_greenery'>;
type PublicBouquet = {
  items: readonly (PublicVariant & { quantity: number })[];
  packaging: PublicVariant | null;
  ribbon: PublicVariant | null;
  style: Snapshot['style'];
};
type PublicWork = PublicBouquet & {
  id: string;
  image_kind: 'final' | 'demo' | 'unavailable';
  image_url: string | null;
  wishes: string | null;
  wishes_hidden?: boolean;
};

const demonstration = {
  items: [
    { id: 'rose-pink', kind: 'rose', name: 'Роза', color: 'Розовый', hex: '#cf7f93', quantity: 5, label: 'Розовые розы' },
    { id: 'peony-white', kind: 'peony', name: 'Пион', color: 'Белый', hex: '#f7e8d9', quantity: 4, label: 'Белые пионы' },
    { id: 'eucalyptus-green', kind: 'eucalyptus', name: 'Эвкалипт', color: 'Зелёный', hex: '#779081', quantity: 1, label: 'Эвкалипт', is_greenery: true },
  ],
  packaging: { id: 'matte-cream', kind: 'matte', name: 'Кремовая упаковка', color: 'Кремовый', hex: '#e1cbb0' },
  ribbon: { id: 'satin-white', kind: 'satin', name: 'Белая атласная лента', color: 'Белый', hex: '#f8eedc', width: 25 },
  style: 'bow',
} as const;

const demonstrationBouquet: Bouquet = {
  items: demonstration.items.map(({ id, quantity }) => ({ id, quantity })),
  packaging: demonstration.packaging.id,
  ribbon: demonstration.ribbon.id,
  style: demonstration.style,
  postcard: null,
};

const process = [
  { icon: 'vase', title: 'Выберите цветы', detail: 'Добавьте любимые стебли и оформление.' },
  { icon: 'sparkles', title: 'Создайте визуализацию', detail: 'Посмотрите, как может выглядеть готовый букет.' },
  { icon: 'envelope', title: 'Согласуйте с флористом', detail: 'Отправьте состав и изображение на проверку.' },
  { icon: 'check', title: 'Оформите заказ', detail: 'Подтвердите согласованный букет.' },
] as const;

// Для предпросмотра достаточно публичного состава, без внутренних цен и личных данных.
function displaySnapshot({ items, packaging, ribbon, style }: PublicBouquet): Snapshot {
  const withDisplayFields = (variant: PublicVariant): Variant => ({ ...variant, price: 0, available: false });
  return {
    items: items.map(item => ({ ...withDisplayFields(item), quantity: item.quantity })),
    packaging: packaging && withDisplayFields(packaging),
    ribbon: ribbon && withDisplayFields(ribbon),
    style, postcard: null,
    count: items.reduce((count, item) => count + item.quantity, 0),
    total: 0, prices: { flowers: 0, packaging: 0, ribbon: 0, postcard: 0 },
  };
}

const demonstrationSnapshot = displaySnapshot(demonstration);

export const homeSectionForRoute = (route: string): HomeSection | undefined => {
  if (route === '/examples') return 'examples';
  if (route === '/about') return 'about';
};

export const homeScrollBehavior = (): ScrollBehavior =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';

export function scrollToHomeSection(id: HomeSection) {
  const section = document.getElementById(id);
  if (!section) return;
  section.focus({ preventScroll: true });
  section.scrollIntoView({ behavior: homeScrollBehavior(), block: 'start' });
}

export function HomeSectionLink({ section, current, className, children }: {
  section: HomeSection;
  current?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const href = '#/' + section;
  return <a href={href} className={className} aria-current={current ? 'location' : undefined} onClick={event => {
    if (location.hash !== href || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    scrollToHomeSection(section);
  }}>{children}</a>;
}

function BouquetDemonstration({ catalog }: { catalog: Catalog }) {
  const priced = preview(demonstrationBouquet, catalog);
  const hasCompletePrice = priced.items.length === demonstration.items.length && priced.packaging && priced.ribbon;
  const flowers = countFlowers(demonstrationSnapshot);
  return <section className="home-section shell" aria-labelledby="demonstration-title">
    <h2 className="home-section-title centered" id="demonstration-title">От идеи до букета</h2>
    <div className="demonstration-grid">
      <article className="demonstration-card">
        <h3>Вы собираете</h3>
        <div className="demonstration-media"><BouquetArt snapshot={demonstrationSnapshot} dressed home /></div>
        <ul className="demonstration-items" aria-label="Состав примера">
          {demonstration.items.map(item => <li key={item.id}>
            <span className="color-dot" style={{ backgroundColor: item.hex }} aria-hidden="true" />
            <span>{item.label}</span><span>{item.quantity} шт.</span>
          </li>)}
        </ul>
        <ul className="demonstration-decorations" aria-label="Оформление примера">
          <li>{demonstration.packaging.name}</li><li>{demonstration.ribbon.name}</li>
        </ul>
        <div className="demonstration-total">
          <p>{flowerLabel(flowers)} · {flowers % 2 === 0 ? 'Чётное' : 'Нечётное'}</p>
          <p aria-live="polite">{hasCompletePrice ? <><span>Итого </span><strong>{money(priced.total)}</strong></> : 'Цена появится после загрузки каталога'}</p>
        </div>
      </article>
      <span className="demonstration-connector"><Icon name="sparkles" size={21} /></span>
      <article className="demonstration-card">
        <h3>ИИ визуализирует</h3>
        <div className="demonstration-media result">
          <img src="/media/bloom-demo-bouquet.webp" width="768" height="1024" alt="Пять розовых роз, четыре белых пиона и ветка эвкалипта в кремовой упаковке с белой лентой" loading="lazy" decoding="async" />
        </div>
        <p className="demonstration-caption">Демонстрационная визуализация</p>
      </article>
    </div>
  </section>;
}

function GalleryCard({ work }: { work: PublicWork }) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const picture = work.image_url;
  return <li className="work-card">
    <div className="work-image">
      {picture && picture !== failedImage ? <>
        <img src={picture} alt={work.image_kind === 'demo' ? 'Демонстрационное изображение букета' : 'Согласованное изображение букета'}
          loading="lazy" decoding="async" onError={() => setFailedImage(picture)} />
        {work.image_kind === 'demo' && <span className="image-label">Демонстрационное изображение</span>}
      </> : <>
        <BouquetArt snapshot={displaySnapshot(work)} dressed home />
          <span className="image-label">{work.image_kind === 'demo' ? 'Демонстрационный предпросмотр' : 'Предпросмотр состава'}</span>
      </>}
    </div>
    {!work.wishes_hidden && <p className="work-caption">{work.wishes ? `«${work.wishes}»` : 'Букет собран вручную'}</p>}
  </li>;
}

function observeGallery(onWorks: (works: PublicWork[]) => void, onError: () => void) {
  let stopped = false;
  let activeRequest: AbortController | undefined;
  let timer: number | undefined;
  let lastStart = -Infinity;

  const refresh = async (minimumGap = 0) => {
    if (stopped || activeRequest || document.hidden) return;
    const interval = performance.now() - lastStart;
    if (interval < minimumGap) {
      if (timer === undefined) timer = window.setTimeout(refresh, minimumGap - interval);
      return;
    }
    window.clearTimeout(timer);
    timer = undefined;
    const request = new AbortController();
    activeRequest = request;
    lastStart = performance.now();
    try {
      const response = await fetch('/api/gallery', { cache: 'no-store', signal: request.signal });
      if (!response.ok) throw new Error('Не удалось загрузить работы.');
      const works: PublicWork[] = await response.json();
      if (!Array.isArray(works)) throw new Error('Не удалось прочитать список работ.');
      if (!stopped) onWorks([...new Map(works.map(work => [work.id, work])).values()]);
    } catch {
      if (!stopped) onError();
    } finally {
      activeRequest = undefined;
      if (!stopped && !document.hidden) timer = window.setTimeout(refresh, 60_000);
    }
  };

  // При возврате браузер может отправить focus и visibilitychange почти одновременно.
  const onFocus = () => { void refresh(1000); };
  const onVisibilityChange = () => {
    if (document.hidden) {
      window.clearTimeout(timer);
      timer = undefined;
    } else onFocus();
  };
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisibilityChange);
  void refresh();
  return {
    refresh,
    stop: () => {
      stopped = true;
      activeRequest?.abort();
      window.clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    },
  };
}

function LatestWorks() {
  const [works, setWorks] = useState<PublicWork[] | null>(null);
  const [failed, setFailed] = useState(false);
  const gallery = useRef<ReturnType<typeof observeGallery> | null>(null);

  useEffect(() => {
    const observer = observeGallery(result => {
      setWorks(previous => JSON.stringify(previous) === JSON.stringify(result) ? previous : result);
      setFailed(false);
    }, () => setFailed(true));
    gallery.current = observer;
    return () => { observer.stop(); gallery.current = null; };
  }, []);

  return <section id="examples" className="home-section shell" aria-labelledby="works-title" tabIndex={-1}>
    <h2 className="home-section-title" id="works-title">Последние работы</h2>
    {works?.length ? <ul className="work-grid">{works.map(work => <GalleryCard key={work.id} work={work} />)}</ul> :
      <div className="work-status" role="status">
        <p>{works ? 'Здесь появятся букеты после того, как флористы примут заявки в работу.' : failed ? 'Не удалось загрузить работы.' : 'Загружаем последние работы…'}</p>
        {works === null && failed && <button className="button outline compact" type="button" onClick={() => { void gallery.current?.refresh(); }}>Повторить</button>}
      </div>}
  </section>;
}

export function Home({ catalog }: { catalog: Catalog }) {
  return <main className="home">
    <section className="home-hero shell" aria-labelledby="hero-title">
      <div className="hero-copy">
        <h1 id="hero-title">Ваши цветы. Ваши правила.</h1>
        <p className="hero-description">Соберите букет самостоятельно, а искусственный интеллект покажет, как он будет выглядеть в реальности.</p>
        <div className="hero-actions">
          <a className="button primary" href="#/builder">Создать букет</a>
          <HomeSectionLink className="text-button" section="examples">Показать примеры <Icon name="chevron" size={16} /></HomeSectionLink>
        </div>
      </div>
      <div className="hero-media">
        <img src="/media/hero-bouquet.jpg" alt="Розовые и белые розы, голубые гортензии и эвкалипт на светлом фоне" width="1056" height="1320" fetchPriority="high" />
      </div>
    </section>
    <BouquetDemonstration catalog={catalog} />
    <section className="home-section shell" aria-labelledby="process-title">
      <h2 className="home-section-title centered" id="process-title">Как это работает</h2>
      <ol className="process-grid">
        {process.map(step => <li key={step.title}>
          <span className="process-icon">{step.icon === 'check' ?
            <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 3h7l4 4v13H7zM14 3v5h5m-9 6 2 2 4-4" /></svg> :
            <Icon name={step.icon} size={23} />}</span>
          <h3>{step.title}</h3><p>{step.detail}</p>
        </li>)}
      </ol>
    </section>
    <LatestWorks />
    <section id="about" className="home-section shell about-section" aria-labelledby="about-title" tabIndex={-1}>
      <h2 className="home-section-title" id="about-title">О нас</h2>
      <p>Bloom объединяет интерактивный конструктор, искусственный интеллект и опыт флористов. Здесь можно собрать букет по своему вкусу и увидеть, как он будет выглядеть, до оформления заказа.</p>
      <p>Первую версию Bloom создала студенческая команда РУДН.</p>
    </section>
  </main>;
}
