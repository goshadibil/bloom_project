import type { Snapshot } from './data';

export const TILE_SIZE = 362;
type PlantBounds = readonly [left: number, top: number, right: number, footX: number, footY: number];

// Координаты непрозрачной области и среза стебля внутри каждой клетки атласа.
const atlases: Record<string, PlantBounds>[] = [
  {
    'rose-pink': [56, 9, 310, 192, 344],
    'rose-white': [66, 8, 300, 179, 344],
    'rose-red': [53, 9, 302, 181, 343],
    'peony-pink': [35, 8, 318, 166, 344],
    'peony-white': [61, 13, 315, 195, 346],
    'tulip-pink': [94, 8, 255, 183, 346],
    'tulip-yellow': [108, 11, 251, 175, 346],
    'chrysanthemum-white': [45, 8, 305, 177, 346],
    'chrysanthemum-yellow': [49, 7, 316, 182, 347],
    'daisy-white': [52, 6, 304, 170, 347],
    'hydrangea-blue': [34, 7, 314, 175, 347],
    'hydrangea-pink': [32, 8, 323, 179, 347],
  },
  {
    'gerbera-pink': [84, 8, 288, 179, 359],
    'gerbera-yellow': [79, 11, 281, 178, 359],
    'lily-white': [49, 5, 301, 172, 359],
    'lily-pink': [51, 5, 313, 180, 359],
    'lisianthus-white': [105, 9, 270, 183, 357],
    'lisianthus-purple': [83, 9, 264, 179, 357],
    'alstroemeria-pink': [55, 5, 291, 170, 357],
    'alstroemeria-yellow': [62, 4, 297, 182, 357],
    'gypsophila-white': [54, 6, 303, 176, 354],
    'eucalyptus-green': [86, 6, 276, 166, 354],
  },
];

export const photoTiles = new Map(atlases.flatMap((entries, atlas) => Object.entries(entries).map(([id, bounds], index) => {
  const x = index % 4 * TILE_SIZE;
  const y = Math.floor(index / 4) * TILE_SIZE;
  return [id, { href: `/media/flowers-${atlas ? 'b' : 'a'}.webp`, x, y, bounds }] as const;
})));

const fallbackBounds: PlantBounds = [13, 7, 87, 49, 103];
const frameMargin = 21;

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
    const [imageLeft, imageTop, imageRight, footX, footY] = photoTiles.get(variant.id)?.bounds ?? fallbackBounds;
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
      const scale = Math.min(length / -top, largestFittingScale(x, y, rotation, left, right, top));
      const tipY = y + top * scale * Math.cos(rotation * Math.PI / 180);
      return { variant, key, x, y, rotation, scale, left, right, top, bottom: 0, tipY };
    });
  }).sort((a, b) => Number(!!b.variant.is_greenery) - Number(!!a.variant.is_greenery) ||
    a.tipY - b.tipY || a.key.localeCompare(b.key));
}
