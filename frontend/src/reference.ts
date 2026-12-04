function asDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(String(reader.result)), { once: true });
    reader.addEventListener('error', () => reject(reader.error), { once: true });
    reader.readAsDataURL(blob);
  });
}

export async function bouquetReference(svg: SVGSVGElement): Promise<string> {
  const clean = svg.cloneNode(true) as SVGSVGElement;
  // Открытку рисует сам Bloom. В модель уходит только исправленная композиция растений.
  clean.querySelector('[data-bouquet-postcard]')?.remove();
  const namespace = 'http://www.w3.org/2000/svg';
  const defs = document.createElementNS(namespace, 'defs');
  clean.prepend(defs);
  const embedded = new Map<string, Promise<string>>();
  await Promise.all([...clean.querySelectorAll('image')].map(async image => {
    const path = image.getAttribute('href');
    if (!path || !/^\/media\/flowers-[ab]\.webp$/.test(path)) {
      image.remove();
      return;
    }
    let content = embedded.get(path);
    if (!content) {
      const id = 'bloom-reference-atlas-' + embedded.size;
      content = fetch(path).then(async response => {
        if (!response.ok) throw new Error('Изображение цветка недоступно.');
        const resource = image.cloneNode(false) as SVGImageElement;
        resource.id = id;
        resource.setAttribute('href', await asDataUrl(await response.blob()));
        defs.append(resource);
        return id;
      });
      embedded.set(path, content);
    }
    const tile = document.createElementNS(namespace, 'use');
    tile.setAttribute('href', '#' + await content);
    image.replaceWith(tile);
  }));
  const size = 480;
  clean.setAttribute('width', String(size));
  clean.setAttribute('height', String(size));
  const xml = new XMLSerializer().serializeToString(clean);
  const objectUrl = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Не удалось подготовить предпросмотр.');
    context.drawImage(image, 0, 0, size, size);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
