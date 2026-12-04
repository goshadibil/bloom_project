import { useId, useState, useEffect } from 'react';
import { api, type Generation, type Snapshot, type Variant } from './data';

import { layoutPlants, photoTiles, TILE_SIZE } from './bouquetLayout';

type PhotoTile = NonNullable<ReturnType<typeof photoTiles.get>>;

// Клетка содержит бутон, листья и стебель. Её начало смещается к срезу.
function StemPhoto({ tile, x, y, size }: { tile: PhotoTile; x: number; y: number; size: number }) {
  return <svg x={x} y={y} width={size} height={size}
    viewBox={`${tile.x} ${tile.y} ${TILE_SIZE} ${TILE_SIZE}`} overflow="hidden">
    <image href={tile.href} width={TILE_SIZE * 4} height={TILE_SIZE * 3} />
  </svg>;
}

function petals(count: number, xRadius: number, yRadius: number, orbit: number, paint: string, offset = 0) {
  return Array.from({ length: count }, (_, index) => {
    const angle = 360 * index / count + offset;
    return <ellipse key={index} cx="0" cy={-orbit} rx={xRadius} ry={yRadius} fill={paint} transform={`rotate(${angle})`} stroke="#fff4e8" strokeOpacity=".24" strokeWidth=".45" />;
  });
}

function FlowerHead({ kind, color, id }: { kind: string; color: string; id: string }) {
  const paint = `url(#${id})`;
  return <>
    <defs>
      <radialGradient id={id} cx="34%" cy="28%" r="74%">
        <stop stopColor="#fff7e6" stopOpacity=".93" /><stop offset=".31" stopColor={color} /><stop offset="1" stopColor={color} stopOpacity=".86" />
      </radialGradient>
    </defs>
    {kind === 'tulip' ? <>
      <path d="M-19 9Q-25-3-18-28Q-7-32 0-19Q13-35 22-23Q23-5 17 10Q5 24-7 19Z" fill={paint} />
      <path d="M-10 18Q-19 5-11-25Q5-27 12-10Q9 12 4 20Z" fill={color} opacity=".7" />
      <path d="M-16-23Q-17 1-7 13M12-18Q15-9 10 5" stroke="white" opacity=".32" fill="none" />
    </> : kind === 'eucalyptus' ? <>
      <path d="M0 24Q4-8-4-38" fill="none" stroke="#526f5c" strokeWidth="2" />
      {[-30, -17, -4, 9].flatMap((y, index) => [-1, 1].map(side =>
        <ellipse key={y + ':' + side} cx={side * (7 + index * 1.8)} cy={y + (side === 1 ? 2 : 0)} rx={6 + index} ry={8} fill={paint} transform={`rotate(${side * -29} ${side * 8} ${y})`} />
      ))}
    </> : kind === 'gypsophila' ? <>
      {[-21, -11, 0, 12, 21].map((x, index) => <g key={x}>
        <path d={`M0 22 Q${x / 2} 7 ${x} ${-17 - index % 2 * 11}`} stroke="#69816b" fill="none" strokeWidth="1.3" />
        <circle cx={x} cy={-17 - index % 2 * 11} r={5 + index % 2} fill={paint} />
        <circle cx={x + 5} cy={-7 - index % 2 * 8} r={3.5} fill={paint} />
      </g>)}
    </> : kind === 'hydrangea' ? <>
      {Array.from({ length: 10 }, (_, index) => {
        const angle = index * 2.4;
        const radius = Math.sqrt(index) * 7.5;
        return <g key={index} transform={`translate(${Math.cos(angle) * radius} ${Math.sin(angle) * radius}) rotate(${index * 27})`}>
          {petals(4, 5.3, 7.4, 4.5, paint)}<circle r="2" fill="#eee7ae" />
        </g>;
      })}
    </> : ['daisy', 'gerbera', 'chrysanthemum'].includes(kind) ? <>
      {petals(kind === 'chrysanthemum' ? 18 : 13, kind === 'gerbera' ? 5 : 3.8, 13, 14, paint)}
      {kind === 'chrysanthemum' && petals(17, 3.2, 9, 9, paint, 7)}
      <circle r={kind === 'daisy' ? 8 : 10} fill={kind === 'gerbera' ? '#743d37' : '#cda652'} />
      <circle r="4" fill="#f3d577" opacity=".74" />
    </> : ['lily', 'alstroemeria'].includes(kind) ? <>
      {Array.from({ length: 6 }, (_, index) => <path key={index} d="M0 5Q-16-13 0-34Q13-17 0 5" transform={`rotate(${index * 60})`} fill={paint} stroke={color} strokeWidth=".7" />)}
      {Array.from({ length: 5 }, (_, index) => <path key={index} d="M0 2Q3-4 0-13" transform={`rotate(${index * 72})`} stroke="#b48145" strokeWidth="1.9" fill="none" />)}
      <circle r="4" fill="#a99654" />
    </> : <>
      {petals(kind === 'peony' ? 12 : 8, 10.1, 12.6, 13.5, paint, 11)}
      {petals(kind === 'peony' ? 13 : 7, 8.5, 9.6, 9.3, paint, 31)}
      {petals(6, 7, 7.2, 4, paint, 5)}
      <path d="M7-1Q1-12-7-1Q-9 5-2 8Q6 10 8 3Q4-5-3-1" fill="none" stroke={color} strokeWidth="2.2" strokeOpacity=".7" />
    </>}
  </>;
}

function StemDrawing({ variant, id }: { variant: Variant; id: string }) {
  return <>
    <path d="M49 103Q45 80 51 35" stroke="#608069" strokeWidth="2.3" fill="none" />
    <path d="M48 85Q25 84 25 65Q43 69 48 85ZM48 74Q56 56 74 61Q65 75 48 74Z" fill="#73907b" />
    <g transform="translate(50 42)"><FlowerHead id={id} kind={variant.kind} color={variant.hex} /></g>
  </>;
}

export function StemArt({ variant }: { variant: Variant }) {
  const id = useId();
  const tile = photoTiles.get(variant.id);
  const label = [variant.name, variant.color].filter(Boolean).join(', ');
  return tile
    ? <svg viewBox="0 0 110 110" role="img" aria-label={label}><StemPhoto tile={tile} x={8} y={8} size={94} /></svg>
    : <svg viewBox="0 0 100 118" role="img" aria-label={label}><StemDrawing variant={variant} id={id} /></svg>;
}

export function PostcardMotif({ design }: { design?: string }) {
  if (design === 'line') return <path fill="none" stroke="#385b63" strokeWidth="2" strokeLinecap="round"
    d="M98 82.6A31.5 26.5 0 0 1 151.4 64.4M106 86.7A27.5 22.5 0 0 1 152.6 71.3M114 90.9A23.5 18.5 0 0 1 153.8 78.2" />;
  if (design === 'floral') return <g fill="none" stroke="#385b63" strokeWidth="2" strokeLinecap="round">
    <path d="m115 106 28-31" />
    <ellipse cx="125" cy="87.5" rx="7" ry="4.5" />
    <ellipse cx="140" cy="92" rx="8" ry="5" />
    {[[139, 65], [147, 69], [135, 73], [144, 77]].map(([x, y]) => <circle key={x} cx={x} cy={y} r={4} />)}
  </g>;
  return null;
}

function BouquetPostcard({ card }: { card: NonNullable<Snapshot['postcard']> }) {
  return <g data-bouquet-postcard="" transform="translate(244 281) rotate(-8) scale(.44)" aria-hidden="true">
    <rect x="2" y="2" width="175" height="117" rx="13" fill={card.hex} stroke="#bbc9ce" strokeWidth="2" />
    <image href="/media/bloom-mark.svg" x="13" y="16" width="43" height="40" />
    <PostcardMotif design={card.design} />
  </g>;
}

export function BouquetArt({ snapshot, dressed = false, variation = '', home = false }: { snapshot: Snapshot; dressed?: boolean; variation?: string; home?: boolean }) {
  const drawingId = useId();
  const plants = layoutPlants(snapshot.items, variation);
  const wrap = dressed ? snapshot.packaging : null;
  const ribbon = dressed ? snapshot.ribbon : null;
  const wrapColor = wrap?.hex ?? '#e9d4bc';
  const tieColor = ribbon?.hex ?? '#f1dedb';

  return <svg className={home ? 'bouquet-art home-art' : 'bouquet-art'} viewBox="0 0 360 360" role="img" aria-label={snapshot.count ? `Визуализация букета, стеблей ${snapshot.count}` : 'Пустая ваза'}>
    <defs>
      <linearGradient id={drawingId + 'vase'} x1="0" x2="1" y1=".1" y2=".2">
        <stop stopColor="#87abb7" /><stop offset=".24" stopColor="#e6f4f9" /><stop offset=".59" stopColor="#b6dce6" /><stop offset="1" stopColor="#89acb7" />
      </linearGradient>
      <linearGradient id={drawingId + 'wrap'} x1=".1" x2=".95" y1="0" y2=".9">
        <stop stopColor="#fff6ec" stopOpacity=".93" /><stop offset=".44" stopColor={wrapColor} /><stop offset="1" stopColor={wrapColor} stopOpacity=".78" />
      </linearGradient>
    </defs>
    <ellipse cx="183" cy="322" rx={dressed ? 95 : 81} ry="12" fill="#426478" opacity=".11" />
    {wrap && <path d="M173 298C135 258 95 212 70 154Q95 161 119 145Q146 170 165 159Q193 146 218 134Q253 150 292 147C267 217 228 269 201 298Z" fill={wrapColor} opacity={wrap.kind === 'clear' ? '.38' : '.9'} />}
    {!dressed && <ellipse cx="180" cy="230" rx="47" ry="9" fill="#597d73" opacity=".35" />}
    <g>
      {plants.map(({ key, x, y, scale, rotation, variant, extension, stemWidth, stemColor }) => {
        const tile = photoTiles.get(variant.id);
        const join = -extension - 8 * scale;
        return <g key={key} className="bouquet-stem" data-stem-id={key}
          transform={`translate(${x} ${y}) rotate(${rotation})`}>
          <path d={`M0 0V${join}`} fill="none" stroke={stemColor} strokeWidth={stemWidth} strokeLinecap="round" />
          <path d={`M${-stemWidth * .16} -1V${join}`} fill="none" stroke="#f8efba" opacity=".22" strokeWidth={stemWidth * .22} />
          <g transform={`translate(0 ${-extension}) scale(${scale})`}>
            {tile
              ? <StemPhoto tile={tile} x={-tile.bounds[3]} y={-tile.bounds[4]} size={TILE_SIZE} />
              : <g transform="translate(-49 -103)"><StemDrawing variant={variant} id={drawingId + key} /></g>}
          </g>
        </g>;
      })}
    </g>
    {wrap && <g opacity={wrap.kind === 'clear' ? '.52' : wrap.kind === 'translucent' ? '.74' : '.98'}>
      <path d="M173 301C141 269 105 212 75 158Q130 176 181 222Q238 195 289 153C258 224 222 275 202 301Q186 307 173 301Z" fill={`url(#${drawingId}wrap)`} />
      <path d="M75 158Q121 183 142 201Q155 245 184 305L173 301C138 270 109 217 75 158Z" fill={wrapColor} opacity=".58" />
      <path d="M289 153Q253 196 218 209L185 305Q199 305 202 301C231 269 264 215 289 153Z" fill="#fffafa" opacity=".3" />
      <path d="M181 222Q197 252 185 300" fill="none" stroke={wrapColor} strokeWidth="1.25" opacity=".61" />
    </g>}
    {ribbon && <g fill={tieColor} stroke="#6b554d" strokeOpacity=".25">
      <path d={wrap ? 'M153 263Q183 276 213 263L210 273Q182 286 157 273Z' : 'M172 264Q183 269 192 264L194 272Q181 277 170 271Z'} />
      {snapshot.style === 'bow' && <>
        <path d="M181 273Q154 250 148 262Q145 277 181 273ZM185 273Q211 250 216 262Q220 274 185 273Z" />
        <path d="M183 275Q166 291 165 306L156 302Q158 283 181 273ZM186 275Q205 287 209 301L200 307Q196 291 183 276Z" />
      </>}
      <ellipse cx="183" cy="272" rx="6" ry="5" />
    </g>}
    {!dressed && <g>
      <path d="M133 230Q137 254 123 280Q108 312 153 319Q181 327 216 319Q247 312 237 283Q221 252 227 230Q180 241 133 230Z" fill={`url(#${drawingId}vase)`} fillOpacity=".87" />
      <path d="M145 249Q143 262 134 286Q129 305 151 311M153 250Q151 274 144 288" fill="none" stroke="#f4fbef" strokeWidth="2" strokeOpacity=".43" />
      <ellipse cx="180" cy="230" rx="47" ry="9" fill="none" stroke="#72938a" strokeOpacity=".62" strokeWidth="2" />
    </g>}
    {dressed && snapshot.postcard && <BouquetPostcard card={snapshot.postcard} />}
  </svg>;
}

export function DisplayImage({ snapshot, generation, orderKey }: { snapshot: Snapshot; generation?: Generation; orderKey?: string }) {
  const [image, setImage] = useState<{ id: string; url: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!generation?.has_image) return;
    let active = true;
    const id = generation.id;
    const query = orderKey ? `?order_key=${encodeURIComponent(orderKey)}` : '';
    api<Generation>('/generations/' + id + query).then(result => {
      if (active && result.image) setImage({ id, url: result.image });
    }).catch(() => { if (active) setFailed(id); });
    return () => { active = false; };
  }, [generation?.id, generation?.has_image, orderKey]);
  const current = image?.id === generation?.id ? image?.url : null;
  return <div className="display-image">
    {current ? <img src={current} alt="Итоговая визуализация букета" /> : <BouquetArt snapshot={snapshot} dressed variation={generation?.mode === 'demo' ? generation.id + generation.wishes : ''} />}
    {generation && <span className="image-label">{generation.mode === 'demo' ? 'Демовизуализация' : failed === generation.id ? 'Предпросмотр · изображение недоступно' : current ? 'ИИ-иллюстрация · состав не проверен' : 'Загружаем изображение…'}</span>}
    {!generation && <span className="image-label">Предпросмотр конструктора</span>}
  </div>;
}
