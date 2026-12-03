import { deepEqual, equal } from 'node:assert/strict';
import { test } from 'node:test';
import * as data from '../src/data.ts';
import { generationCompositionKey } from '../src/constructor.ts';

const rose: data.Variant = { id: 'rose-pink', kind: 'rose', name: 'Роза', color: 'Розовый', price: 250, hex: '#e73', available: true };
const catalog: data.Catalog = {
  flowers: [rose],
  ribbons: [{ ...rose, id: 'red', kind: 'ribbon', price: 0 }],
  packaging: [{ ...rose, id: 'paper', kind: 'paper', price: 100 }],
  postcards: [{ ...rose, id: 'universal', kind: 'postcard', price: 0 }],
};
const makeDraft = () => ({ ...data.newDraft(), bouquet: { ...data.emptyBouquet(), items: [{ id: rose.id, quantity: 3 }] } });

test('новый состав нельзя отправить до первой завершённой попытки генерации', () => {
  const draft = makeDraft();
  const key = generationCompositionKey(draft.bouquet);
  equal(data.canSubmitDraft(draft, key), false);
  const completed = data.recordGenerationAttempt(draft, draft.id, key);
  equal(data.canSubmitDraft(data.restoreDraft(JSON.parse(JSON.stringify(completed))), key), true);
  const edited = { ...completed, bouquet: { ...completed.bouquet, items: [{ id: rose.id, quantity: 4 }] } };
  equal(data.canSubmitDraft(edited, generationCompositionKey(edited.bouquet)), false);
});

test('сохранённое изображение позволяет отправить соответствующий состав без повторной генерации', () => {
  const draft = makeDraft();
  const key = generationCompositionKey(draft.bouquet);
  const version: data.Generation = { id: 'existing', mode: 'demo', wishes: '', created: '2026-12-03', snapshot: data.preview(draft.bouquet, catalog), has_image: false };
  equal(data.canSubmitDraft({ ...draft, generations: [version] }, key), true);
});

test('успешная отправка меняет идентификатор операции и очищает текущий букет, сохраняя цвет плитки', () => {
  const first = makeDraft();
  const draft = {
    ...first,
    bouquet: { ...first.bouquet, ribbon: 'red', postcard: data.emptyCard(), packaging: 'paper', style: 'knot' as const },
    selectedVariants: { 'flowers:rose': rose.id },
    chat: [{ role: 'buyer' as const, text: 'Привет' }],
    budget: 2000,
  };
  equal(data.draftOperationId(draft), first.id);
  const key = generationCompositionKey(draft.bouquet);
  const completed = data.recordGenerationAttempt(draft, first.id, key);
  const accepted = data.finishDraftSubmission(completed, first.id, 'next-id', data.preview(completed.bouquet, catalog));
  equal(accepted.id, first.id);
  equal(data.draftOperationId(accepted), 'next-id');
  deepEqual(accepted.bouquet, data.emptyBouquet());
  deepEqual(accepted.chat, []);
  deepEqual(accepted.generations, []);
  deepEqual(accepted.generationAttempts, []);
  deepEqual(accepted.selectedVariants, draft.selectedVariants);
  equal(accepted.budget, null);
  equal(data.finishDraftSubmission(accepted, first.id, 'stale-id', data.preview(completed.bouquet, catalog)), accepted);
  equal(data.recordGenerationAttempt(accepted, first.id, key), accepted);
});

test('покупатель может редактировать версию только после возврата заявки', () => {
  const statuses = ['submitted', 'review', 'changes', 'proposed', 'approved', 'completed'] as const;
  deepEqual(statuses.filter(status => data.canEditOrderVersion(status, 'buyer')), ['changes']);
  deepEqual(statuses.filter(status => data.canEditOrderVersion(status, 'florist')), ['review', 'changes']);
});

test('позднее подтверждение старого состава сохраняет текущие правки и начинает новую операцию', () => {
  const submitted = makeDraft();
  const current = { ...submitted, bouquet: { ...submitted.bouquet, items: [{ id: rose.id, quantity: 5 }] } };
  const accepted = data.finishDraftSubmission(current, submitted.id, 'next-id', data.preview(submitted.bouquet, catalog));
  deepEqual(accepted.bouquet, current.bouquet);
  equal(accepted.id, current.id);
  equal(data.draftOperationId(accepted), 'next-id');
});

test('просроченная операция заменяется без очистки букета, чата или прошлых изображений', () => {
  const draft = makeDraft();
  const key = generationCompositionKey(draft.bouquet);
  const old: data.Generation = { id: 'existing', mode: 'demo', wishes: '', created: '2026-12-03', snapshot: data.preview(draft.bouquet, catalog), has_image: false };
  const attempted = data.recordGenerationAttempt(draft, draft.id, key, old);
  const renewed = data.renewDraftOperation(attempted, draft.id, 'next-id');
  deepEqual(renewed.bouquet, attempted.bouquet);
  deepEqual(renewed.chat, attempted.chat);
  deepEqual(renewed.generations, [old]);
  equal(data.draftOperationId(renewed), 'next-id');
  equal(data.renewDraftOperation(renewed, draft.id, 'stale-id'), renewed);
});

test('сбой сети возвращает понятное сообщение вместо исключения fetch', async context => {
  context.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch'); });
  const result = await data.api('/orders', {}).catch(error => error);
  equal(result.code, 'network');
  equal(result.message, 'Не удалось связаться с Bloom. Проверьте подключение и попробуйте ещё раз.');
});
