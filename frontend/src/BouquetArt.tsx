import { useId, useState, useEffect } from 'react';
import { api, type Generation, type Snapshot, type Variant } from './data';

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

export function StemArt({ variant }: { variant: Variant }) {
  const id = useId();
  return <svg viewBox="0 0 100 118" role="img" aria-label={variant.name}>
    <path d="M49 103Q45 80 51 35" stroke="#608069" strokeWidth="2.3" fill="none" />
    <path d="M48 85Q25 84 25 65Q43 69 48 85ZM48 74Q56 56 74 61Q65 75 48 74Z" fill="#73907b" />
    <g transform="translate(50 42)"><FlowerHead id={id} kind={variant.kind} color={variant.hex} /></g>
  </svg>;
}

const seedFor = (text: string) => Array.from(text).reduce((hash, letter) => (Math.imul(hash, 33) + letter.charCodeAt(0)) >>> 0, 5381);
const fraction = (seed: number) => (Math.sin(seed * 19.537) * 53617.119) % 1;
const unit = (seed: number) => Math.abs(fraction(seed));

export function BouquetArt({ snapshot, dressed = false, variation = '', home = false }: { snapshot: Snapshot; dressed?: boolean; variation?: string; home?: boolean }) {
  const drawingId = useId();
  const stems = [...snapshot.items].sort((a, b) => a.id.localeCompare(b.id)).flatMap(variant =>
    Array.from({ length: variant.quantity }, (_, index) => ({ variant, key: variant.id + '-' + index })),
  );
  const version = seedFor(variation);
  const geometry = stems.map(({ variant, key }, index) => {
    const slot = stems.length === 1 ? 0 : (index / (stems.length - 1) - .5) * 2;
    const seed = seedFor(key) + version;
    const spread = Math.min(115, 36 + stems.length * 9);
    const x = 180 + slot * spread + (unit(seed) - .5) * 24;
    const y = 81 + Math.abs(slot) * 48 + unit(seed + 1) * (stems.length > 10 ? 75 : 38);
    const scale = Math.max(.54, 1.12 - stems.length * .014) + unit(seed + 2) * .17;
    return { variant, key, x, y, scale, rotation: slot * 26 + (unit(seed + 4) - .5) * 17 };
  }).sort((a, b) => a.y - b.y);
  const wrap = dressed ? snapshot.packaging : null;
  const ribbon = dressed ? snapshot.ribbon : null;
  const wrapColor = wrap?.hex ?? '#e9d4bc';
  const tieColor = ribbon?.hex ?? '#f1dedb';

  return <svg className={home ? 'bouquet-art home-art' : 'bouquet-art'} viewBox="0 0 360 360" role="img" aria-label={snapshot.count ? `Визуализация букета, стеблей ${snapshot.count}` : 'Пустая ваза'}>
    <defs>
      <linearGradient id={drawingId + 'vase'} x1="0" x2="1" y1=".1" y2=".2">
        <stop stopColor="#6c8b87" /><stop offset=".24" stopColor="#d1e0cf" /><stop offset=".59" stopColor="#b1cdc4" /><stop offset="1" stopColor="#65837c" />
      </linearGradient>
      <linearGradient id={drawingId + 'wrap'} x1=".1" x2=".95" y1="0" y2=".9">
        <stop stopColor="#fff6ec" stopOpacity=".93" /><stop offset=".44" stopColor={wrapColor} /><stop offset="1" stopColor={wrapColor} stopOpacity=".78" />
      </linearGradient>
    </defs>
    <ellipse cx="183" cy="322" rx={dressed ? 95 : 81} ry="12" fill="#425749" opacity=".11" />
    {wrap && <path d="M167 288L67 143Q102 149 122 131L161 169L221 119L288 157L199 287Z" fill={wrapColor} opacity={wrap.kind === 'clear' ? '.38' : '.9'} />}
    {!dressed && <ellipse cx="180" cy="230" rx="47" ry="9" fill="#597d73" opacity=".35" />}
    {geometry.map(({ key, x, y, rotation, scale, variant }) => <path key={key} d={`M${180 + rotation * .35} ${dressed ? 303 : 317} Q${174 + (x - 180) * .4} 219 ${x} ${y + 6}`} fill="none" stroke={variant.kind === 'eucalyptus' ? '#6d886c' : '#6a896d'} strokeWidth={2 * scale + .45} />)}
    {geometry.filter((_, index) => index % 2 === 0).map(({ key, x, y, rotation }, index) => {
      const px = 180 + (x - 180) * .55;
      const py = Math.min(215, y + 67);
      const side = index % 2 ? -1 : 1;
      return <path key={key} d={`M${px} ${py + 15}q${side * -4} -21 ${side * 26} -33q${side * -1} 20 ${side * -26} 33Z`} fill={rotation > 0 ? '#79927b' : '#567963'} opacity=".9" />;
    })}
    {wrap && <g opacity={wrap.kind === 'clear' ? '.56' : wrap.kind === 'translucent' ? '.77' : '1'}>
      <path d="M172 294L72 164L149 191L184 227L279 157L201 298Z" fill={`url(#${drawingId}wrap)`} />
      <path d="M172 294L149 191L185 227L201 298Z" fill={wrapColor} opacity=".68" />
      <path d="M279 157L185 227L201 298Z" fill="#fff5ec" opacity=".34" />
    </g>}
    {ribbon && <g fill={tieColor} stroke="#6b554d" strokeOpacity=".25">
      <path d="M166 263Q178 277 199 263L199 270Q178 281 166 271Z" />
      {snapshot.style === 'bow' && <>
        <path d="M181 270Q153 245 148 260Q145 276 181 270ZM185 270Q213 244 216 260Q217 276 185 270Z" />
        <path d="M183 272Q166 291 165 306L156 302Q158 281 181 270ZM186 271Q205 287 209 301L200 307Q196 291 183 273Z" />
      </>}
      <ellipse cx="183" cy="269" rx="6" ry="5" />
    </g>}
    {!dressed && <g>
      <path d="M133 230Q137 254 123 280Q108 312 153 319Q181 327 216 319Q247 312 237 283Q221 252 227 230Q180 241 133 230Z" fill={`url(#${drawingId}vase)`} fillOpacity=".87" />
      <path d="M145 249Q143 262 134 286Q129 305 151 311M153 250Q151 274 144 288" fill="none" stroke="#f4fbef" strokeWidth="2" strokeOpacity=".43" />
      <ellipse cx="180" cy="230" rx="47" ry="9" fill="none" stroke="#72938a" strokeOpacity=".62" strokeWidth="2" />
    </g>}
    {geometry.map(({ key, x, y, scale, rotation, variant }) => <g key={key} transform={`translate(${x} ${y}) rotate(${rotation}) scale(${scale})`}>
      <FlowerHead id={drawingId + key} kind={variant.kind} color={variant.hex} />
    </g>)}
    {dressed && snapshot.postcard && <g transform="translate(244 269) rotate(-8)">
      <rect width="64" height="43" rx="3" fill={snapshot.postcard.hex} stroke="#fff7ef" strokeWidth="1" />
      <path d="M6 6h52v31H6zM25 25q9-15 17-11q-3 10-17 11Z" fill="none" stroke="#6c5552" strokeWidth=".8" />
    </g>}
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
