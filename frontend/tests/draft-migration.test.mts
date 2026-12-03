import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as data from '../src/data.ts';

const rose = { id: 'rose-pink', kind: 'rose', name: 'Роза', hex: '#cf7f93', price: 240, available: true, stock: 2 };
const ribbon = { id: 'satin-white', kind: 'satin', name: 'Атласная лента', hex: '#f8eedc', price: 0, available: true };
const postcard = { id: 'universal', kind: 'universal', name: 'Открытка', hex: '#FFFFFF', price: 0, available: true };
const catalog = { flowers: [rose], packaging: [], ribbons: [ribbon], postcards: [postcard] };

test('rebuilding an unavailable order copies only available quantities and preserves decorations', () => {
  const snapshot = data.preview({
    ...data.emptyBouquet(), items: [{ id: rose.id, quantity: 5 }],
    ribbon: ribbon.id, postcard: { id: 'universal', text: 'Спасибо!', color: 'pink', design: 'floral' },
  }, catalog);
  const next = data.rebuildBouquet(snapshot, catalog);
  assert.deepEqual(next.items, [{ id: rose.id, quantity: 2 }]);
  assert.equal(next.ribbon, ribbon.id);
  assert.equal(next.postcard?.text, 'Спасибо!');
  assert.equal(next.postcard?.color, 'pink');
  assert.equal(snapshot.items[0].quantity, 5);
});

test('legacy editable cards are removed in browser without deleting past generations', () => {
  const draft = data.newDraft();
  draft.bouquet.postcard = { id: 'birthday', text: 'Ранее написанный текст', sender: 'Саша' };
  const old = { id: 'historic', snapshot: data.preview(data.emptyBouquet(), catalog) };
  draft.generations.push(old as data.Generation);
  const restored = data.restoreDraft(draft);
  assert.equal(restored.bouquet.postcard, null);
  assert.deepEqual(restored.generations, [old]);
});

test('rendered postcard matches the selected color and saved designs identify different versions', () => {
  const bouquet = { ...data.emptyBouquet(), postcard: { id: 'universal', text: '', color: 'turquoise', design: 'floral' } };
  const snapshot = data.preview(bouquet, catalog);
  assert.equal(snapshot.postcard?.hex, '#39BCD2');
  assert(data.bouquetsAgree(snapshot, bouquet));
  assert.equal(data.bouquetsAgree(snapshot, { ...bouquet, postcard: { ...bouquet.postcard, design: 'line' } }), false);
});
