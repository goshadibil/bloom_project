export type Category = 'flowers' | 'packaging' | 'ribbons' | 'postcards';
export type Variant = {
  id: string; kind: string; name: string; price: number; color?: string; hex: string; width?: number;
  available: boolean; stock?: number; is_greenery?: boolean;
};
export type Catalog = Record<Category, Variant[]>;
export type Mode = 'demo' | 'real';
export type Session = { email: string; role: 'buyer' | 'florist' };
export type Card = { id: string; text: string; color?: string; design?: string; recipient?: string; sender?: string };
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
  image_attempts?: number; image_limit?: number;
};
export type Status = 'submitted' | 'review' | 'changes' | 'proposed' | 'approved' | 'completed';
export type History = { status: Status; at: string; message: string; action?: string; role: Session['role'] };
export type Contact = { name: string; phone: string; address: string };
export type Order = {
  key: string; number: string; status: Status; created: string; snapshot: Snapshot; active_image: string | null;
  proposal_image: string | null; history: History[]; images: Generation[]; claimed: boolean; comment: string; contact: Contact | null;
  image_attempts?: number; image_limit?: number; publish_in_gallery?: boolean;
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
  selectedVariants?: Record<string, string>;
  submissionId?: string;
  generationAttempts?: string[];
  imageQuota?: { attempts: number; limit: number };
  publishInGallery?: boolean;
};

export const MAX_STEMS = 51;
export const postcardColors: Variant[] = [
  ['white', 'Белый', '#FFFFFF'],
  ['light-blue', 'Голубой', '#DFF1F7'],
  ['cream', 'Кремовый', '#FFF3D9'],
  ['pink', 'Нежно-розовый', '#F8E1EA'],
  ['turquoise', 'Бирюзовый', '#39BCD2'],
  ['orange', 'Рыжий', '#E98248'],
].map(([id, name, hex]) => ({ id, kind: 'postcard', name, color: name, hex, price: 0, available: true }));
export const postcardDesigns = [{ id: 'plain', name: 'Без рисунка' }, { id: 'floral', name: 'Цветок' }, { id: 'line', name: 'Линии' }];
export const emptyCard = (): Card => ({ id: 'universal', text: '', color: 'white', design: 'plain' });
export const emptyBouquet = (): Bouquet => ({ items: [], packaging: null, ribbon: null, style: 'bow', postcard: null });
export const newDraft = (): Draft => ({
  id: crypto.randomUUID(), bouquet: emptyBouquet(), generations: [], selected: null, updated: Date.now(), chat: [], budget: null,
  selectedVariants: {},
});

export function restoreDraft(draft: Draft): Draft {
  const { postcard } = draft.bouquet;
  return {
    ...draft, selectedVariants: draft.selectedVariants ?? {},
    bouquet: { ...draft.bouquet, postcard: postcard?.id === 'universal' && postcard.color && postcard.design ? postcard : null },
  };
}

export function rebuildBouquet(snapshot: Snapshot, catalog: Catalog): Bouquet {
  const items = snapshot.items.flatMap(stem => {
    const variant = catalog.flowers.find(item => item.id === stem.id && item.available);
    const quantity = variant ? Math.min(stem.quantity, variant.stock ?? stem.quantity) : 0;
    return quantity > 0 ? [{ id: stem.id, quantity }] : [];
  });
  const decoration = (category: 'packaging' | 'ribbons', id: string | undefined) =>
    catalog[category].find(item => item.id === id && item.available)?.id ?? null;
  const original = snapshot.postcard;
  const postcard = original ? {
    id: 'universal', text: original.text,
    color: postcardColors.find(option => option.id === original.color)?.id ?? 'white',
    design: postcardDesigns.find(option => option.id === original.design)?.id ?? 'plain',
  } : null;
  return {
    items, packaging: decoration('packaging', snapshot.packaging?.id), ribbon: decoration('ribbons', snapshot.ribbon?.id),
    style: snapshot.style, postcard,
  };
}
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
    (snapshot.postcard?.color ?? 'white') === (bouquet.postcard.color ?? 'white') &&
    (snapshot.postcard?.design ?? 'plain') === (bouquet.postcard.design ?? 'plain') &&
    (snapshot.postcard?.sender ?? '') === (bouquet.postcard.sender ?? '').trim() &&
    (snapshot.postcard?.recipient ?? '') === (bouquet.postcard.recipient ?? '').trim()));

export const draftOperationId = (draft: Draft) => draft.submissionId ?? draft.id;
export const allowsGalleryPublication = (draft: Draft) => draft.publishInGallery ?? true;

export function orderedGenerations(versions: Generation[]) {
  return [...new Map(versions.map(version => [version.id, version])).values()].sort((a, b) =>
    new Date(a.created).valueOf() - new Date(b.created).valueOf() || a.id.localeCompare(b.id),
  );
}

export const canSubmitDraft = (draft: Draft, composition: string) =>
  draft.bouquet.items.length > 0 && (
    !!draft.generationAttempts?.includes(composition) || draft.generations.some(version => bouquetsAgree(version.snapshot, draft.bouquet))
  );

export function recordGenerationAttempt(draft: Draft, operation: string, composition: string, generation?: Generation): Draft {
  if (draftOperationId(draft) !== operation) return draft;
  return {
    ...draft,
    generationAttempts: [...new Set([...(draft.generationAttempts ?? []), composition])],
    generations: generation ? [generation, ...draft.generations.filter(version => version.id !== generation.id)] : draft.generations,
    selected: generation && bouquetsAgree(generation.snapshot, draft.bouquet) ? generation.id : draft.selected,
    imageQuota: generation?.image_attempts !== undefined && generation.image_limit !== undefined
      ? { attempts: generation.image_attempts, limit: generation.image_limit }
      : draft.imageQuota,
  };
}

export function renewDraftOperation(draft: Draft, operation: string, nextOperation: string): Draft {
  if (draftOperationId(draft) !== operation) return draft;
  return { ...draft, submissionId: nextOperation, generationAttempts: [], imageQuota: undefined };
}

export function finishDraftSubmission(draft: Draft, operation: string, nextOperation: string, accepted: Snapshot): Draft {
  const renewed = renewDraftOperation(draft, operation, nextOperation);
  if (renewed === draft || !bouquetsAgree(accepted, draft.bouquet)) return renewed;
  return {
    ...renewed, bouquet: emptyBouquet(),
    generations: [], selected: null, chat: [], budget: null, publishInGallery: undefined,
  };
}

export const canEditOrderVersion = (status: Status, role: Session['role']) =>
  status === 'changes' || (role === 'florist' && status === 'review');

export function preview(bouquet: Bouquet, catalog: Catalog): Snapshot {
  const items = bouquet.items.flatMap(stem => {
    const variant = catalog.flowers.find(item => item.id === stem.id);
    return variant ? [{ ...variant, quantity: stem.quantity }] : [];
  });
  const packaging = catalog.packaging.find(item => item.id === bouquet.packaging) ?? null;
  const ribbon = catalog.ribbons.find(item => item.id === bouquet.ribbon) ?? null;
  const design = catalog.postcards.find(item => item.id === bouquet.postcard?.id);
  const postcard = design && bouquet.postcard ? {
    ...design, ...bouquet.postcard,
    hex: postcardColors.find(option => option.id === bouquet.postcard?.color)?.hex ?? design.hex,
  } : null;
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

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function canUseGenerationFallback(reason: unknown) {
  if (!(reason instanceof ApiError)) return true;
  if (reason.code === 'image_wish_scope' || reason.code === 'image_wish_composition') return false;
  return reason.status < 400 || reason.status === 429 || reason.status >= 500;
}

export async function api<T>(path: string, payload?: object): Promise<T> {
  const response = await fetch('/api' + path, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: payload === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    credentials: 'same-origin',
  }).catch(() => {
    throw new ApiError('Не удалось связаться с Bloom. Проверьте подключение и попробуйте ещё раз.', 0, 'network');
  });
  const data = await response.json().catch(() => undefined);
  if (!response.ok || data === undefined) throw new ApiError(
    typeof data?.detail === 'string' ? data.detail : 'Сервис временно недоступен. Попробуйте ещё раз.',
    response.status, typeof data?.code === 'string' ? data.code : undefined,
  );
  return data as T;
}

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить действие.';
export const navigate = (to: string) => {
  if (location.hash === '#' + to) window.scrollTo({ top: 0 });
  else location.hash = to;
};
