export type Category = 'flowers' | 'packaging' | 'ribbons' | 'postcards';
export type Variant = { id: string; kind: string; name: string; price: number; color?: string; hex: string; width?: number; available: boolean };
export type Catalog = Record<Category, Variant[]>;
export type Mode = 'demo' | 'real';
export type Session = { email: string; role: 'buyer' | 'florist' };
export type Card = { id: string; text: string; recipient: string; sender: string };
export type Stem = { id: string; quantity: number };
export type Bouquet = { items: Stem[]; packaging: string | null; ribbon: string | null; style: 'bow' | 'knot'; postcard: Card | null };
export type Snapshot = {
  items: (Variant & { quantity: number })[];
  packaging: Variant | null;
  ribbon: Variant | null;
  style: Bouquet['style'];
  postcard: (Variant & Card) | null;
  count: number;
  total: number;
  prices: Record<'flowers' | 'packaging' | 'ribbon' | 'postcard', number>;
};
export type Generation = {
  id: string; mode: Mode; wishes: string; created: string; snapshot: Snapshot; has_image: boolean; image?: string | null;
};
export type Status = 'submitted' | 'review' | 'changes' | 'proposed' | 'approved' | 'completed';
export type History = { status: Status; at: string; message: string; action?: string; role: Session['role'] };
export type Contact = { name: string; phone: string; address: string };
export type Order = {
  key: string; number: string; status: Status; created: string; snapshot: Snapshot; active_image: string | null;
  proposal_image: string | null; history: History[]; images: Generation[]; claimed: boolean; comment: string; contact: Contact | null;
};
export type ChatLine = { role: 'buyer' | 'florist'; text: string };
export type Draft = {
  id: string;
  bouquet: Bouquet;
  generations: Generation[];
  selected: string | null;
  updated: number;
  chat: ChatLine[];
  budget: number | null;
};

export const MAX_STEMS = 51;
export const emptyBouquet = (): Bouquet => ({ items: [], packaging: null, ribbon: null, style: 'bow', postcard: null });
export const newDraft = (): Draft => ({
  id: crypto.randomUUID(), bouquet: emptyBouquet(), generations: [], selected: null, updated: Date.now(), chat: [], budget: null,
});
export const money = (amount: number) => new Intl.NumberFormat('ru-RU').format(amount) + ' ₽';
export const date = (value: string | number) => new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
export const statuses: Record<Status, string> = {
  submitted: 'Отправлен флористу', review: 'На рассмотрении', changes: 'Требуются изменения',
  proposed: 'Предложен новый вариант', approved: 'Согласован', completed: 'Заказ оформлен',
};
export const categoryLabels: Record<Category, string> = { flowers: 'Цветы', packaging: 'Упаковка', ribbons: 'Ленты', postcards: 'Открытки' };

export const bouquetsAgree = (snapshot: Snapshot, bouquet: Bouquet) =>
  snapshot.items.length === bouquet.items.length &&
  snapshot.items.every(item => bouquet.items.some(stem => stem.id === item.id && stem.quantity === item.quantity)) &&
  (snapshot.packaging?.id ?? null) === bouquet.packaging &&
  (snapshot.ribbon?.id ?? null) === bouquet.ribbon &&
  snapshot.style === bouquet.style &&
  (snapshot.postcard?.id ?? null) === (bouquet.postcard?.id ?? null) &&
  (!bouquet.postcard || (snapshot.postcard?.text === bouquet.postcard.text.trim() &&
    snapshot.postcard?.sender === bouquet.postcard.sender.trim() && snapshot.postcard?.recipient === bouquet.postcard.recipient.trim()));

export function preview(bouquet: Bouquet, catalog: Catalog): Snapshot {
  const items = bouquet.items.flatMap(stem => {
    const variant = catalog.flowers.find(item => item.id === stem.id);
    return variant ? [{ ...variant, quantity: stem.quantity }] : [];
  });
  const packaging = catalog.packaging.find(item => item.id === bouquet.packaging) ?? null;
  const ribbon = catalog.ribbons.find(item => item.id === bouquet.ribbon) ?? null;
  const design = catalog.postcards.find(item => item.id === bouquet.postcard?.id);
  const postcard = design && bouquet.postcard ? { ...design, ...bouquet.postcard } : null;
  const prices = {
    flowers: items.reduce((sum, item) => sum + item.price * item.quantity, 0),
    packaging: packaging?.price ?? 0, ribbon: ribbon?.price ?? 0, postcard: postcard?.price ?? 0,
  };
  return {
    items, packaging, ribbon, style: bouquet.style, postcard, prices,
    count: items.reduce((sum, item) => sum + item.quantity, 0),
    total: Object.values(prices).reduce((sum, amount) => sum + amount, 0),
  };
}

export async function api<T>(path: string, payload?: object): Promise<T> {
  const response = await fetch('/api' + path, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: payload === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    credentials: 'same-origin',
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : 'Сервис временно недоступен. Попробуйте ещё раз.');
  return data as T;
}

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить действие.';
export const navigate = (to: string) => {
  if (location.hash === '#' + to) window.scrollTo({ top: 0 });
  else location.hash = to;
};
