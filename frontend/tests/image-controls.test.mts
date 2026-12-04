import { deepEqual, equal } from 'node:assert/strict';
import { test } from 'node:test';
import * as data from '../src/data.ts';

const rose: data.Variant = { id: 'rose-pink', kind: 'rose', name: 'Роза', color: 'Розовый', price: 250, hex: '#e73', available: true };
const catalog: data.Catalog = { flowers: [rose], ribbons: [], packaging: [], postcards: [] };
const draft = { ...data.newDraft(), bouquet: { ...data.emptyBouquet(), items: [{ id: rose.id, quantity: 3 }] } };
const snapshot = data.preview(draft.bouquet, catalog);
const generation = (id: string, created: string): data.Generation => ({ id, created, snapshot, mode: 'demo', has_image: false, wishes: '' });

test('номера сохранённых изображений идут от старых к новым без дублей', () => {
  const oldest = generation('oldest', '2026-12-03T08:30:00Z');
  const middle = generation('middle', '2026-12-04T08:00:00+03:00');
  const newest = generation('newest', '2026-12-04T06:00:00Z');
  deepEqual(data.orderedGenerations([newest, oldest, newest, middle]).map(item => item.id), ['oldest', 'middle', 'newest']);
});

test('серверная проверка пожелания не открывает отправку без реальной попытки генерации', () => {
  for (const code of ['image_wish_scope', 'image_wish_composition']) {
    equal(data.canUseGenerationFallback(new data.ApiError('Пожелание отклонено', 422, code)), false);
  }
  equal(data.canUseGenerationFallback(new data.ApiError('Изображение ещё создаётся', 409, 'image_in_progress')), false);
  equal(data.canUseGenerationFallback(new data.ApiError('Сервис недоступен', 502)), true);
  equal(data.canUseGenerationFallback(new data.ApiError('Лимит исчерпан', 429)), true);
  equal(data.canUseGenerationFallback(new data.ApiError('Не удалось связаться с Bloom', 0, 'network')), true);
});

test('публикация включена для старых черновиков, а явный отказ сохраняется до отправки', () => {
  equal(data.allowsGalleryPublication(draft), true);
  const optedOut = { ...draft, publishInGallery: false };
  equal(data.allowsGalleryPublication(data.restoreDraft(JSON.parse(JSON.stringify(optedOut)))), false);
  equal(data.allowsGalleryPublication(data.finishDraftSubmission(optedOut, draft.id, 'next', snapshot)), true);
});
