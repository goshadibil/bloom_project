import { useEffect, useRef, useState, type FormEvent } from 'react';
import { DisplayImage } from './BouquetArt';
import { Composition } from './Builder';
import { ImageVersions, ImageWishes } from './ImageControls';
import {
  api, ApiError, canEditOrderVersion, date, errorMessage, money, navigate, statuses,
  type Contact, type Draft, type Generation, type Order, type Session, type Snapshot, type Status,
} from './data';

export function Auth({ session, onSession, claim }: { session: Session | null; onSession: (value: Session | null) => void; claim?: string }) {
  const [signup, setSignup] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const account = await api<Session>(signup ? '/register' : '/login', { email, password });
      onSession(account);
      if (claim && account.role === 'buyer') {
        await api<Order>('/orders/' + claim + '/action', { action: 'claim' });
        navigate('/order/' + claim);
      } else {
        navigate(account.role === 'florist' ? '/florist' : '/account');
      }
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };
  return <main className="shell auth-page">
    <form className="panel auth-panel" onSubmit={submit}>
      <p className="eyebrow">Личный кабинет</p>
      <h1>{signup ? 'Создать аккаунт' : 'Вход в Bloom Studio'}</h1>
      {claim && <p>Войдите или зарегистрируйтесь, чтобы сохранить оформленный заказ в истории.</p>}
      {session && <p className="notice">Текущий аккаунт: {session.email}</p>}
      <label>Электронная почта<input type="email" autoComplete="email" required maxLength={160} value={email} onChange={event => setEmail(event.target.value)} /></label>
      <label>Пароль<input type="password" autoComplete={signup ? 'new-password' : 'current-password'} required minLength={8} maxLength={100} value={password} onChange={event => setPassword(event.target.value)} /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="button primary wide" disabled={busy}>{busy ? 'Подождите…' : signup ? 'Зарегистрироваться' : 'Войти'}</button>
      <button type="button" className="text-button" onClick={() => { setSignup(!signup); setError(''); }} disabled={busy}>{signup ? 'Уже есть аккаунт? Войти' : 'Создать аккаунт покупателя'}</button>
    </form>
  </main>;
}

function StatusTag({ status }: { status: Status }) {
  return <span className={'status-tag status-' + status}>{statuses[status]}</span>;
}

export function OrdersList({ session, drafts, openDraft, florist = false }: { session: Session | null; drafts: Draft[]; openDraft: (id: string) => void; florist?: boolean }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const canLoad = session?.role === (florist ? 'florist' : 'buyer');
  const reload = async () => {
    setLoading(true);
    setError('');
    try { setOrders(await api<Order[]>(florist ? '/florist/orders' : '/my-orders')); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (canLoad) void reload(); }, [session?.email, canLoad, florist]);
  return <main className="shell section-page">
    <div className="section-heading"><div><p className="eyebrow">{florist ? 'Кабинет флориста' : 'Личный кабинет'}</p><h1>{florist ? 'Заявки покупателей' : 'Мои букеты'}</h1></div>
      {canLoad && <button className="button outline" onClick={reload}>Обновить</button>}</div>
    {!florist && <section className="drafts">
      <h2>Черновики на этом устройстве</h2>
      {drafts.length ? <div className="order-list">{drafts.map(draft => <button className="order-entry" key={draft.id} onClick={() => openDraft(draft.id)}>
        <span><strong>Букет · {draft.bouquet.items.reduce((sum, item) => sum + item.quantity, 0)} шт.</strong><small>{date(draft.updated)} · изображений {draft.generations.length}</small></span><span>Открыть</span>
      </button>)}</div> : <p className="empty-text">Создайте первый букет в конструкторе.</p>}
      <h2>История заказов</h2>
    </section>}
    {!canLoad && <div className="panel"><p>{florist ? 'Войдите под аккаунтом флориста, чтобы открыть общую очередь.' : 'Войдите после оформления заказа, чтобы увидеть его в истории.'}</p><a className="button primary" href="#/login">Войти</a></div>}
    {canLoad && <>
      {error && <p className="error" role="alert">{error}</p>}
      {loading ? <p>Загружаем заявки…</p> : orders.length ? <div className="order-list">
        {orders.map(order => <a key={order.key} className="order-entry" href={'#/order/' + order.key}>
          <div><strong>Заявка {order.number}</strong><small>{date(order.created)} · {order.snapshot.count} шт. · {money(order.snapshot.total)}</small></div>
          <StatusTag status={order.status} />
        </a>)}
      </div> : <p className="empty-text">Здесь пока нет заявок.</p>}
    </>}
  </main>;
}

const actionLabels: Record<string, string> = {
  take: 'Флорист взял заявку в работу', approve: 'Флорист согласовал букет', refuse: 'Флорист попросил внести изменения',
  propose: 'Флорист предложил новую визуализацию', accept: 'Покупатель принял новый вариант',
  request_new: 'Покупатель запросил другой вариант', resend: 'Покупатель отправил новую визуализацию',
  checkout: 'Покупатель оформил заказ', claim: 'Заказ добавлен в личный кабинет',
};

export function OrderPage({ orderKey, session, onRebuild }: {
  orderKey: string; session: Session | null; onRebuild: (snapshot: Snapshot) => Promise<void>;
}) {
  const [order, setOrder] = useState<Order>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [stockConflict, setStockConflict] = useState(false);
  const [imageLimitReached, setImageLimitReached] = useState(false);
  const operationLock = useRef(false);
  const refreshVersion = useRef(0);
  const [form, setForm] = useState<'propose' | 'refuse' | 'resend' | 'request_new' | null>(null);
  const [message, setMessage] = useState('');
  const [wishes, setWishes] = useState('');
  const [newImages, setNewImages] = useState<Generation[]>([]);
  const [selectedImage, setSelectedImage] = useState('');
  const [historySelection, setHistorySelection] = useState<{ orderVersion: string; image: string } | null>(null);
  const [contact, setContact] = useState<Contact>({ name: '', phone: '', address: '' });
  const isFlorist = session?.role === 'florist';
  const base = '/orders/' + orderKey;
  const refresh = async (silent = false) => {
    if (operationLock.current) return;
    const version = ++refreshVersion.current;
    try {
      const current = await api<Order>(base);
      if (version !== refreshVersion.current) return;
      setOrder(current);
      if (!silent) setError('');
    } catch (reason) {
      if (!silent && version === refreshVersion.current) setError(errorMessage(reason));
    }
  };
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(true); }, 10000);
    return () => clearInterval(timer);
  }, [orderKey]);

  const action = async (name: string, extra: object = {}) => {
    if (!order || operationLock.current) return;
    if (name === 'resend' && !canEditOrderVersion(order.status, 'buyer')) return;
    operationLock.current = true;
    refreshVersion.current++;
    setBusy(name);
    setError('');
    try {
      setOrder(await api<Order>(base + '/action', { action: name, ...extra }));
      setForm(null);
      setMessage('');
      setSelectedImage('');
      setNewImages([]);
    } catch (reason) {
      if (name === 'checkout' && reason instanceof ApiError && reason.code === 'stock_conflict') setStockConflict(true);
      setError(errorMessage(reason));
    }
    finally {
      operationLock.current = false;
      setBusy('');
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      setNotice('Секретная ссылка скопирована.');
    } catch {
      setNotice('Скопируйте адрес этой страницы из адресной строки.');
    }
  };
  if (!order) return <main className="shell section-page"><h1>Заявка</h1>{error ? <><p className="error" role="alert">{error}</p><a className="button outline" href="#/login">Войти в аккаунт</a></> : <p>Загружаем заявку…</p>}</main>;

  const imageChoices = [...newImages, ...order.images];
  const pending = order.images.find(image => image.id === order.proposal_image);
  const current = order.images.find(image => image.id === order.active_image);
  const mayEditVersion = canEditOrderVersion(order.status, isFlorist ? 'florist' : 'buyer');
  const requestedVersionEdit = form === 'propose' || form === 'resend';
  const editVersion = requestedVersionEdit && mayEditVersion;
  const activeForm = requestedVersionEdit && !mayEditVersion ? null : form;
  const selected = imageChoices.find(image => image.id === selectedImage);
  const orderVersion = JSON.stringify([order.status, order.active_image, order.proposal_image]);
  const defaultImage = order.status === 'proposed' ? pending : current;
  const displayed = editVersion ? selected : historySelection?.orderVersion === orderVersion
    ? order.images.find(image => image.id === historySelection.image)
    : defaultImage;
  const viewingProposal = displayed?.id === pending?.id;
  const limit = order.image_limit ?? newImages[0]?.image_limit;
  const attempts = Math.max(order.image_attempts ?? 0, newImages[0]?.image_attempts ?? 0);
  const limitReached = imageLimitReached || (limit !== undefined && attempts >= limit);
  const makeImage = async () => {
    if (!editVersion || operationLock.current || limitReached) return;
    operationLock.current = true;
    setBusy('generate');
    setError('');
    try {
      const oldImage = [selected, current, ...imageChoices].find(image => image?.mode === 'real' && image.has_image);
      const image = await api<Generation>('/generate', { order_key: orderKey, wishes, previous_image_id: oldImage?.id });
      setNewImages(currentImages => [image, ...currentImages.filter(previous => previous.id !== image.id)]);
      setSelectedImage(image.id);
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === 'image_bouquet_limit') setImageLimitReached(true);
      setError(errorMessage(reason));
    } finally {
      operationLock.current = false;
      setBusy('');
    }
  };
  const openForm = (next: typeof form) => {
    setForm(next);
    setMessage(next === 'resend' ? order.comment : '');
    setWishes('');
    setSelectedImage(order.active_image ?? '');
    setError('');
  };
  const newestMessage = order.history.filter(entry => entry.role === 'florist' && entry.message).at(-1);

  return <main className="shell section-page">
    <a className="text-button back-link" href={isFlorist ? '#/florist' : '#/builder'}>{isFlorist ? 'К списку заявок' : 'В конструктор'}</a>
    <div className="section-heading">
      <div><p className="eyebrow">{isFlorist ? 'Заявка покупателя' : 'Статус заявки'}</p><h1>Заявка {order.number}</h1><StatusTag status={order.status} /></div>
      <button className="button outline" disabled={!!busy} onClick={() => refresh()}>Обновить статус</button>
    </div>
    {!isFlorist && !order.claimed && <div className="share-line"><span>Сохраните ссылку, чтобы вернуться к анонимной заявке.</span><button className="text-button" onClick={copy}>Скопировать ссылку</button></div>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <div className="detail-grid order-detail">
      <section>
        <DisplayImage snapshot={order.snapshot} generation={displayed} orderKey={orderKey} />
        {!editVersion && <ImageVersions options={order.images} selected={displayed?.id} disabled={!!busy}
          onSelect={image => setHistorySelection({ orderVersion, image })} />}
        {order.status === 'proposed' && !activeForm && (viewingProposal
          ? <p className="helper">На экране вариант, предложенный флористом.</p>
          : <button type="button" className="text-button" disabled={!!busy} onClick={() => setHistorySelection(null)}>Показать вариант флориста</button>)}
        {newestMessage && <div className="panel florist-note"><h2>Ответ флориста</h2><p>{newestMessage.message}</p></div>}
        {editVersion && <div className="panel version-editor">
          <h2>{activeForm === 'propose' ? 'Предложить свой вариант' : 'Изменить изображение'}</h2>
          <ImageVersions options={imageChoices} selected={selectedImage} onSelect={setSelectedImage} disabled={!!busy} />
          <ImageWishes value={wishes} onChange={setWishes} disabled={!!busy} />
          {limitReached && <p className="helper">Лимит генераций для этой заявки исчерпан.</p>}
          <button type="button" className="button outline" disabled={!!busy || limitReached} onClick={makeImage}>
            {busy === 'generate' ? 'Создаём изображение…' : 'Создать другую визуализацию'}
          </button>
        </div>}
      </section>
      <section className="panel detail-panel">
        <h2>Состав заказа</h2><Composition snapshot={order.snapshot} />
        {order.comment && <p><strong>Комментарий покупателя</strong><br />{order.comment}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {activeForm && <form className="action-form" onSubmit={event => {
          event.preventDefault();
          void action(activeForm, { message, ...(editVersion ? { image_id: selectedImage || null } : {}) });
        }}>
          <label>{activeForm === 'refuse' ? 'Почему букет нельзя собрать?' : activeForm === 'request_new' ? 'Что изменить в изображении?' : activeForm === 'resend' ? 'Комментарий флористу' : 'Комментарий к варианту'}
            <textarea required={activeForm === 'propose' || activeForm === 'refuse'} rows={3} maxLength={800} value={message} onChange={event => setMessage(event.target.value)} />
          </label>
          <button className="button primary wide" disabled={!!busy}>{busy && busy !== 'generate' ? 'Отправляем…' : activeForm === 'resend' ? 'Отправить обновление' : 'Отправить'}</button>
          {activeForm === 'refuse' && <button className="button outline wide" type="button" disabled={!!busy} onClick={() => {
            setForm('propose');
            setSelectedImage(order.active_image ?? '');
          }}>Предложить свою визуализацию</button>}
          <button className="text-button" type="button" onClick={() => setForm(null)} disabled={!!busy}>Закрыть</button>
        </form>}
        {isFlorist && !activeForm && <div className="action-list">
          {order.status === 'submitted' && <button className="button primary wide" disabled={!!busy} onClick={() => action('take')}>Взять в работу</button>}
          {['review', 'changes'].includes(order.status) && <>
            <button className="button primary wide" disabled={!!busy} onClick={() => action('approve')}>Согласовать букет</button>
            <button className="button outline wide" disabled={!!busy} onClick={() => openForm('propose')}>Предложить свой вариант</button>
            <button className="text-button" disabled={!!busy} onClick={() => openForm('refuse')}>Не могу собрать</button>
          </>}
        </div>}
        {!isFlorist && !activeForm && ['proposed', 'changes'].includes(order.status) && <div className="action-list">
          {order.status === 'proposed' && <button className="button primary wide" disabled={!!busy || !viewingProposal} onClick={() => action('accept')}>Принять вариант флориста</button>}
          {order.status === 'changes' && <button className="button outline wide" disabled={!!busy} onClick={() => openForm('resend')}>Изменить изображение и комментарий</button>}
          <button className="text-button" disabled={!!busy} onClick={() => openForm('request_new')}>Запросить другой вариант</button>
        </div>}
        {!isFlorist && order.status === 'approved' && stockConflict && <button className="button primary wide" disabled={!!busy} onClick={async () => {
          setBusy('rebuild');
          try { await onRebuild(order.snapshot); }
          catch (reason) { setError(errorMessage(reason)); }
          finally { setBusy(''); }
        }}>{busy === 'rebuild' ? 'Проверяем наличие…' : 'Пересобрать букет'}</button>}
        {!isFlorist && order.status === 'approved' && !stockConflict && <form className="action-form" onSubmit={event => { event.preventDefault(); void action('checkout', { contact }); }}>
          <h2>Данные для оформления</h2>
          <label>ФИО<input autoComplete="name" required minLength={4} maxLength={120} value={contact.name} onChange={event => setContact({ ...contact, name: event.target.value })} /></label>
          <label>Телефон<input type="tel" autoComplete="tel" required minLength={7} maxLength={28} value={contact.phone} onChange={event => setContact({ ...contact, phone: event.target.value })} /></label>
          <label>Адрес<input autoComplete="street-address" required minLength={5} maxLength={200} value={contact.address} onChange={event => setContact({ ...contact, address: event.target.value })} /></label>
          <p className="helper">Демонстрационное оформление без оплаты. Для проверки используйте вымышленные данные.</p>
          <button className="button primary wide" disabled={!!busy}>Оформить заказ</button>
        </form>}
        {order.status === 'completed' && <>
          <p className="notice">Заказ оформлен.</p>
          {!isFlorist && order.contact && <div className="checkout-details">
            <h2>Данные заказа</h2>
            <dl className="breakdown">
              <div><dt>ФИО</dt><dd>{order.contact.name}</dd></div>
              <div><dt>Телефон</dt><dd>{order.contact.phone}</dd></div>
              <div><dt>Адрес</dt><dd>{order.contact.address}</dd></div>
            </dl>
          </div>}
          {!isFlorist && !order.claimed && (session ? <button className="button primary wide" disabled={!!busy} onClick={() => action('claim')}>Добавить в мои заказы</button> : <a className="button primary wide" href={'#/login/' + orderKey}>Войти и сохранить в истории</a>)}
        </>}
      </section>
    </div>
    <section className="panel timeline">
      <h2>История согласования</h2>
      {order.history.slice().reverse().map((entry, index) => <article key={index}><div><strong>{entry.action ? actionLabels[entry.action] : 'Покупатель отправил заявку'}</strong><small>{date(entry.at)}</small></div>{entry.message && <p>{entry.message}</p>}</article>)}
    </section>
  </main>;
}
