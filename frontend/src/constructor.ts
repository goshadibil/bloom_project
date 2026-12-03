import type { Bouquet, Catalog, Category, Draft, Snapshot, Variant } from './data';

const variantPreferenceKey = (category: Category, kind: string) => category + ':' + kind;

export const isAvailable = (variant: Variant) => variant.available && (variant.stock ?? 1) > 0;

export function productGroups(
  variants: Variant[],
  selected: Draft['selectedVariants'] = {},
  query = '',
  colors: string[] = [],
  category: Category = 'flowers',
) {
  const name = query.trim().toLocaleLowerCase('ru');
  const groups = new Map<string, Variant[]>();
  for (const variant of variants) {
    if (!isAvailable(variant) || (colors.length && !colors.includes(variant.color ?? ''))) continue;
    if (!variant.name.toLocaleLowerCase('ru').includes(name)) continue;
    const options = groups.get(variant.kind);
    if (options) options.push(variant);
    else groups.set(variant.kind, [variant]);
  }
  return [...groups.values()].map(options => ({
    options,
    variant: options.find(option => option.id === selected[variantPreferenceKey(category, option.kind)]) ?? options[0],
  }));
}

export function selectVariant(draft: Draft, variant: Variant, category: Category = 'flowers'): Draft {
  return {
    ...draft,
    selectedVariants: { ...draft.selectedVariants, [variantPreferenceKey(category, variant.kind)]: variant.id },
  };
}

export function changeQuantity(bouquet: Bouquet, variant: Variant, delta: number, max: number) {
  const index = bouquet.items.findIndex(item => item.id === variant.id);
  const currentQuantity = bouquet.items[index]?.quantity ?? 0;
  const quantity = Math.max(0, currentQuantity + delta);
  if (quantity > currentQuantity) {
    if (!isAvailable(variant) || quantity > (variant.stock ?? Infinity)) {
      return { bouquet, error: 'Достигнут доступный остаток этого цвета.' };
    }
    const count = bouquet.items.reduce((sum, item) => sum + item.quantity, 0);
    if (count + quantity - currentQuantity > max) {
      return { bouquet, error: `В букете может быть до ${max} стеблей.` };
    }
  }
  if (quantity === currentQuantity) return { bouquet, error: '' };

  const items = [...bouquet.items];
  if (!quantity) items.splice(index, 1);
  else if (index >= 0) items[index] = { id: variant.id, quantity };
  else items.push({ id: variant.id, quantity });
  return { bouquet: { ...bouquet, items }, error: '' };
}

export function clearDraft(draft: Draft): Draft {
  return { ...draft, bouquet: { items: [], packaging: null, ribbon: null, style: 'bow', postcard: null } };
}

export function applyAdvice(draft: Draft, bouquet: Bouquet, catalog: Catalog): Draft {
  const selectedVariants = { ...draft.selectedVariants };
  const chosenKinds = new Set<string>();
  const variants = [
    ...bouquet.items.map(item => ['flowers', catalog.flowers.find(variant => variant.id === item.id)] as const),
    ['packaging', catalog.packaging.find(variant => variant.id === bouquet.packaging)] as const,
    ['ribbons', catalog.ribbons.find(variant => variant.id === bouquet.ribbon)] as const,
  ];
  for (const [category, variant] of variants) {
    if (!variant) continue;
    const key = variantPreferenceKey(category, variant.kind);
    if (chosenKinds.has(key)) continue;
    chosenKinds.add(key);
    selectedVariants[key] = variant.id;
  }
  return { ...draft, bouquet, selectedVariants };
}

export const countFlowers = (snapshot: Snapshot) =>
  snapshot.items.reduce((count, item) => item.is_greenery ? count : count + item.quantity, 0);

export function flowerLabel(count: number) {
  const last = count % 10;
  const tens = count % 100;
  const word = tens >= 11 && tens <= 19 ? 'цветов' : last === 1 ? 'цветок' : last >= 2 && last <= 4 ? 'цветка' : 'цветов';
  return `${count} ${word}`;
}

export function greetingPrompt(draft: Draft) {
  const occasions = /повод|юбиле|рождени|свадьб|годовщин|праздник|выпускн|нов(?:ый|ым|ого|ому|ом)\s+год|восьмо.{0,3} март|8 марта|день |дн[её]м |выздоравл|благодар|поздрав|извинени|влюбл[её]н|крестин|новосель|помолвк|прощани|достижени/iu;
  for (let index = draft.chat.length - 1; index >= 0; index--) {
    const line = draft.chat[index];
    if (line.role === 'buyer' && occasions.test(line.text)) return ('Повод: ' + line.text).slice(0, 800);
  }
  const text = draft.bouquet.postcard?.text.trim();
  return text ? 'Черновик: ' + text : 'Короткий тёплый комплимент для получателя букета';
}

export function generationCompositionKey(bouquet: Bouquet) {
  const card = bouquet.postcard;
  return JSON.stringify([
    [...bouquet.items].sort((a, b) => a.id.localeCompare(b.id)).map(stem => [stem.id, stem.quantity]),
    bouquet.packaging, bouquet.ribbon, bouquet.style,
    card && [card.id, card.text.trim(), card.color ?? 'white', card.design ?? 'plain', card.sender?.trim() ?? '', card.recipient?.trim() ?? ''],
  ]);
}
