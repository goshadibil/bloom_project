import type { Snapshot } from './data';
import atlasData from './plantAtlas.json' with { type: 'json' };

export const TILE_SIZE = 362;
type PlantBounds = readonly [
  left: number, top: number, right: number, footX: number, footY: number, stemWidth: number, stemColor: string,
];

// Координаты непрозрачной области и среза стебля внутри каждой клетки атласа.
const atlases = atlasData as unknown as Record<string, PlantBounds>[];

export const photoTiles = new Map(atlases.flatMap((entries, atlas) => Object.entries(entries).map(([id, bounds], index) => {
  const x = index % 4 * TILE_SIZE;
  const y = Math.floor(index / 4) * TILE_SIZE;
  return [id, { href: `/media/flowers-${atlas ? 'b' : 'a'}.webp`, x, y, bounds }] as const;
})));

const fallbackBounds: PlantBounds = [13, 7, 87, 49, 103, 2.3, '#608069'];
const frameMargin = 21;
const photoScale = .70;

const seedFor = (text: string) => Array.from(text).reduce((hash, letter) => (Math.imul(hash, 33) + letter.charCodeAt(0)) >>> 0, 5381);
const sample = (seed: number) => {
  const value = Math.sin(seed * 19.537) * 53617.119;
  return value - Math.floor(value);
};

function largestFittingScale(x: number, y: number, rotation: number, left: number, right: number, top: number) {
  const angle = rotation * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let largest = Infinity;
  for (const localX of [left, right]) {
    for (const localY of [top, 0]) {
      const px = localX * cos - localY * sin;
      const py = localX * sin + localY * cos;
      if (px) largest = Math.min(largest, (px > 0 ? 360 - frameMargin - x : frameMargin - x) / px);
      if (py) largest = Math.min(largest, (py > 0 ? 360 - frameMargin - y : frameMargin - y) / py);
    }
  }
  return largest;
}

export function layoutPlants(items: Snapshot['items'], variation = '') {
  return items.flatMap(variant => {
    const [imageLeft, imageTop, imageRight, footX, footY, stemWidth, stemColor] = photoTiles.get(variant.id)?.bounds ?? fallbackBounds;
    const left = imageLeft - footX;
    const right = imageRight - footX;
    const top = imageTop - footY;
    const side = sample(seedFor(variant.id + variation)) > .5 ? 1 : -1;
    return Array.from({ length: variant.quantity }, (_, index) => {
      const key = variant.id + '-' + index;
      const seed = seedFor(key + variation);
      const x = 180 + (sample(seed + 1) - .5) * 8;
      const y = 279 + (sample(seed + 2) - .5) * 5;
      // Каждый новый экземпляр получает собственное место и не меняет готовые слои.
      const fan = 12 + Math.floor((index - 1) / 2) % 4 * 6 + sample(seed + 3) * 7;
      const rotation = index === 0 ? (sample(seed + 3) - .5) * 39 : side * (index % 2 ? 1 : -1) * fan;
      const length = (index === 0 ? 190 : 155) + sample(seed + 4) * (index === 0 ? 40 : 72);
      const fittedScale = Math.min(length / -top, largestFittingScale(x, y, rotation, left, right, top));
      const scale = fittedScale * photoScale;
      // Уменьшаем фото и продолжаем его стебель до общей нижней точки в той же системе координат.
      const extension = -top * (fittedScale - scale);
      const tipY = y + (top * scale - extension) * Math.cos(rotation * Math.PI / 180);
      return { variant, key, x, y, rotation, scale, extension, stemWidth: stemWidth * scale, stemColor, left, right, top, bottom: 0, tipY };
    });
  }).sort((a, b) => Number(!!b.variant.is_greenery) - Number(!!a.variant.is_greenery) ||
    a.tipY - b.tipY || a.key.localeCompare(b.key));
}
