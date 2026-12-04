import { deepEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import * as layout from '../src/bouquetLayout.ts';
import type { Snapshot } from '../src/data.ts';

const rose = { id: 'rose-pink', kind: 'rose', name: 'Роза', hex: '#ea85ae', price: 250, available: true };
const hydrangea = { ...rose, id: 'hydrangea-blue', kind: 'hydrangea', name: 'Гортензия', hex: '#8eb8e6' };
const greenery = { ...rose, id: 'eucalyptus-green', kind: 'eucalyptus', name: 'Эвкалипт', hex: '#7fa38a', is_greenery: true };
const lily = { ...rose, id: 'lily-white', kind: 'lily', name: 'Лилия', hex: '#faf3dd' };

function itemsFor(count: number): Snapshot['items'] {
  const roses = Math.ceil(count / 2);
  const rest = count - roses;
  return [
    { ...rose, quantity: roses },
    { ...hydrangea, quantity: Math.ceil(rest / 2) },
    { ...greenery, quantity: Math.ceil(Math.floor(rest / 2) / 2) },
    { ...lily, quantity: Math.floor(Math.floor(rest / 2) / 2) },
  ].filter(item => item.quantity > 0);
}

test('каждое растение целиком помещается в кадр и опирается на область вазы', () => {
  for (const count of [1, 3, 5, 9, 15, 25, 51]) {
    const plants = layout.layoutPlants(itemsFor(count));
    equal(plants.length, count);
    equal(new Set(plants.map(plant => plant.key)).size, count);
    for (const plant of plants) {
      ok(plant.x >= 175 && plant.x <= 185 && plant.y >= 276 && plant.y <= 283);
      const angle = plant.rotation * Math.PI / 180;
      const neckX = plant.x + (plant.y - 230) * Math.tan(angle);
      ok(neckX > 133 && neckX < 227, `${plant.key} проходит мимо горлышка вазы`);
      for (const paperY of [220, 255, 275]) {
        const stemX = plant.x + (plant.y - paperY) * Math.tan(angle);
        const paperLeft = 72 + (172 - 72) * (paperY - 164) / (294 - 164);
        const paperRight = 279 + (201 - 279) * (paperY - 157) / (298 - 157);
        ok(stemX > paperLeft && stemX < paperRight, `${plant.key} проходит мимо упаковки`);
      }
      for (const x of [plant.left, plant.right]) for (const y of [plant.top, plant.bottom]) {
        const localX = x * plant.scale;
        const localY = y * plant.scale - plant.extension;
        const viewX = plant.x + localX * Math.cos(angle) - localY * Math.sin(angle);
        const viewY = plant.y + localX * Math.sin(angle) + localY * Math.cos(angle);
        ok(viewX > 16 && viewX < 344, `${plant.key} выходит за боковой край`);
        ok(viewY > 16 && viewY < 344, `${plant.key} выходит за верхний или нижний край`);
      }
    }
    if (count >= 9) {
      ok(plants.some(plant => plant.rotation < -20));
      ok(plants.some(plant => plant.rotation > 20));
    }
  }
});

test('число и порядок соседних стеблей не сдвигают уже размещённые растения', () => {
  const before = layout.layoutPlants(itemsFor(9));
  const after = layout.layoutPlants(itemsFor(25).reverse());
  const oldKeys = new Set(before.map(plant => plant.key));
  const transforms = (plants: typeof before) => plants.map(({ key, x, y, scale, rotation, extension }) => ({ key, x, y, scale, rotation, extension }));
  deepEqual(transforms(after.filter(plant => oldKeys.has(plant.key))), transforms(before));
});

test('раскладка демовизуализации воспроизводима и отличается только при изменении версии', () => {
  const items = itemsFor(5);
  deepEqual(layout.layoutPlants(items, 'variation-a'), layout.layoutPlants([...items].reverse(), 'variation-a'));
  ok(layout.layoutPlants(items, 'variation-a').some((plant, index) => plant.x !== layout.layoutPlants(items, 'variation-b')[index].x));
});

test('бутон розы меньше на 30 процентов, а открытая часть стебля длиннее примерно в полтора раза', () => {
  const [rose] = layout.layoutPlants([{ ...itemsFor(1)[0], quantity: 1 }]);
  const originalScale = rose.scale + rose.extension / -rose.top;
  equal(Number((rose.scale / originalScale).toFixed(2)), .70);
  const cos = Math.cos(rose.rotation * Math.PI / 180);
  const baseOfPetals = -163;
  const previous = 230 - (rose.y + baseOfPetals * originalScale * cos);
  const current = 230 - (rose.y + (baseOfPetals * rose.scale - rose.extension) * cos);
  ok(current / previous > 1.4 && current / previous < 1.6);
});
