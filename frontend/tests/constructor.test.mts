import { deepEqual, equal, match } from 'node:assert/strict';
import { test } from 'node:test';
import * as constructor from '../src/constructor.ts';
import { emptyBouquet, MAX_STEMS, newDraft, preview, type Catalog, type Variant } from '../src/data.ts';

const rose: Variant = { id: 'white-rose', kind: 'rose', name: 'Роза', color: 'Белый', hex: '#fff', price: 250, stock: 5, available: true };
const redRose = { ...rose, id: 'red-rose', color: 'Красный', hex: '#a22', price: 300, stock: 3 };
const pinkRose = { ...rose, id: 'pink-rose', color: 'Розовый', hex: '#eae', stock: 0 };
const gypsum = { ...rose, id: 'gypsum', kind: 'gypsophila', name: 'Гипсофила', price: 100 };
const greenery = { ...rose, id: 'green', kind: 'eucalyptus', name: 'Эвкалипт', is_greenery: true };
const ribbon = { ...rose, id: 'ribbon', kind: 'silk', name: 'Шёлковая лента', price: 0 };
const card = { ...rose, id: 'universal', kind: 'universal', name: 'Открытка', price: 0 };
const catalog: Catalog = { flowers: [pinkRose, rose, redRose, gypsum, greenery], packaging: [], ribbons: [ribbon], postcards: [card] };

test('цвет плитки меняет её вариант и изображение, сохраняя добавленные стебли', () => {
  const draft = { ...newDraft(), bouquet: { ...emptyBouquet(), items: [{ id: rose.id, quantity: 3 }] } };
  equal(constructor.productGroups(catalog.flowers, draft.selectedVariants)[0].variant.hex, '#fff');
  const selected = constructor.selectVariant(draft, redRose);
  equal(constructor.productGroups(catalog.flowers, selected.selectedVariants)[0].variant.hex, '#a22');
  deepEqual(selected.bouquet, draft.bouquet);
});

test('фильтр скрывает отсутствующие варианты и не сбрасывает предпочтение черновика', () => {
  const draft = constructor.selectVariant(newDraft(), redRose);
  const filtered = constructor.productGroups(catalog.flowers, draft.selectedVariants, 'роза', ['Белый']);
  deepEqual(filtered[0].options.map(option => option.id), ['white-rose']);
  equal(filtered[0].variant.id, 'white-rose');
  equal(constructor.productGroups(catalog.flowers, draft.selectedVariants)[0].variant.id, 'red-rose');
  deepEqual(draft.bouquet.items, []);
});

test('пять последовательных нажатий добавляют пять стеблей без потери обновлений', () => {
  let bouquet = emptyBouquet();
  for (let clicks = 0; clicks < 5; clicks++) bouquet = constructor.changeQuantity(bouquet, rose, 1, MAX_STEMS).bouquet;
  deepEqual(bouquet.items, [{ id: 'white-rose', quantity: 5 }]);
  const extra = constructor.changeQuantity(bouquet, rose, 1, MAX_STEMS);
  match(extra.error, /остат/);
  deepEqual(extra.bouquet, bouquet);
});

test('количество ограничено нулём и максимальным числом стеблей', () => {
  const bouquet = { ...emptyBouquet(), items: [{ id: rose.id, quantity: 2 }] };
  deepEqual(constructor.changeQuantity(bouquet, rose, -5, MAX_STEMS).bouquet.items, []);
  const tooMany = constructor.changeQuantity(bouquet, redRose, 1, 2);
  match(tooMany.error, /до 2/);
  deepEqual(tooMany.bouquet, bouquet);
  match(constructor.changeQuantity(bouquet, pinkRose, 1, MAX_STEMS).error, /остат/);
});

test('варианты одного цветка сохраняются отдельными строками с их ценами', () => {
  let bouquet = { ...emptyBouquet(), items: [{ id: rose.id, quantity: 3 }], ribbon: ribbon.id, postcard: { id: 'universal', text: '' } };
  bouquet = constructor.changeQuantity(bouquet, redRose, 2, MAX_STEMS).bouquet;
  deepEqual(bouquet.items, [{ id: 'white-rose', quantity: 3 }, { id: 'red-rose', quantity: 2 }]);
  const snapshot = preview(bouquet, catalog);
  equal(snapshot.total, 1350);
  equal(snapshot.prices.ribbon, 0);
  equal(snapshot.prices.postcard, 0);
});

test('чётность считает гипсофилу и исключает декоративную зелень', () => {
  const bouquet = { ...emptyBouquet(), items: [{ id: rose.id, quantity: 1 }, { id: gypsum.id, quantity: 1 }, { id: greenery.id, quantity: 3 }] };
  equal(constructor.countFlowers(preview(bouquet, catalog)), 2);
  equal(constructor.countFlowers(preview({ ...bouquet, items: [{ id: greenery.id, quantity: 3 }] }, catalog)), 0);
  for (const [count, label] of [[1, '1 цветок'], [2, '2 цветка'], [5, '5 цветов'], [11, '11 цветов'], [21, '21 цветок']] as const) {
    equal(constructor.flowerLabel(count), label);
  }
});

test('очистка удаляет только текущий букет, сохраняя выбор и историю', () => {
  const draft = {
    ...constructor.selectVariant(newDraft(), redRose),
    bouquet: { ...emptyBouquet(), items: [{ id: redRose.id, quantity: 1 }], packaging: 'paper', ribbon: 'ribbon', postcard: { id: 'universal', text: 'Привет' } },
    chat: [{ role: 'buyer' as const, text: 'Букет для мамы' }],
    generations: [{ id: 'previous-image', mode: 'demo' as const, wishes: '', created: '2026-12-02', snapshot: preview(emptyBouquet(), catalog), has_image: false }],
  };
  const cleared = constructor.clearDraft(draft);
  deepEqual(cleared.bouquet, emptyBouquet());
  deepEqual(cleared.chat, draft.chat);
  deepEqual(cleared.generations, draft.generations);
  equal(constructor.productGroups(catalog.flowers, cleared.selectedVariants)[0].variant.id, 'red-rose');
});

test('предложение ИИ синхронизирует цвет выбранного варианта с корзиной', () => {
  const draft = constructor.selectVariant(newDraft(), rose);
  const updated = constructor.applyAdvice(draft, { ...emptyBouquet(), items: [{ id: redRose.id, quantity: 3 }], ribbon: ribbon.id }, catalog);
  equal(updated.selectedVariants['flowers:rose'], 'red-rose');
  equal(updated.selectedVariants['ribbons:silk'], 'ribbon');
  deepEqual(updated.bouquet.items, [{ id: 'red-rose', quantity: 3 }]);
});

test('для текста открытки используется упомянутый повод, затем черновик поздравления', () => {
  const draft = newDraft();
  const chat = [{ role: 'buyer' as const, text: 'Букет на юбилей мамы' }, { role: 'buyer' as const, text: 'До 3000 рублей' }];
  equal(constructor.greetingPrompt({ ...draft, chat }), 'Повод: Букет на юбилей мамы');
  const bouquet = { ...draft.bouquet, postcard: { id: 'universal', text: 'Ты отличный друг' } };
  equal(constructor.greetingPrompt({ ...draft, bouquet }), 'Черновик: Ты отличный друг');
  match(constructor.greetingPrompt(draft), /комплимент/);
});

test('одноимённые виды упаковки и ленты сохраняют независимые цвета', () => {
  const paper = { ...rose, kind: 'matte', id: 'paper-white' };
  const pinkPaper = { ...paper, id: 'paper-pink' };
  const tie = { ...ribbon, kind: 'matte', id: 'matte-white' };
  const greenTie = { ...tie, id: 'matte-green' };
  const draft = constructor.selectVariant(constructor.selectVariant(newDraft(), pinkPaper, 'packaging'), greenTie, 'ribbons');
  equal(constructor.productGroups([paper, pinkPaper], draft.selectedVariants, '', [], 'packaging')[0].variant.id, pinkPaper.id);
  equal(constructor.productGroups([tie, greenTie], draft.selectedVariants, '', [], 'ribbons')[0].variant.id, greenTie.id);
});

test('идентификатор состава не зависит от порядка выбора, но учитывает цвет и оформление', () => {
  const first = { ...emptyBouquet(), items: [{ id: rose.id, quantity: 3 }, { id: redRose.id, quantity: 1 }] };
  const reordered = { ...first, items: [...first.items].reverse() };
  equal(constructor.generationCompositionKey(first), constructor.generationCompositionKey(reordered));
  const card = { id: 'universal', text: 'Привет', color: 'cream', design: 'floral' };
  const decorated = { ...first, postcard: card };
  equal(constructor.generationCompositionKey(decorated), constructor.generationCompositionKey({ ...decorated, postcard: { ...card, text: ' Привет ' } }));
  equal(constructor.generationCompositionKey(first) === constructor.generationCompositionKey(decorated), false);
  equal(constructor.generationCompositionKey(decorated) === constructor.generationCompositionKey({ ...decorated, postcard: { ...card, design: 'plain' } }), false);
});
