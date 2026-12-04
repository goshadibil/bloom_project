import { date, orderedGenerations, type Generation } from './data';

const wishPresets = [
  { label: 'Раскидистый букет', text: 'Сделай букет более раскидистым' },
  { label: 'Симметрия', text: 'Сделай композицию более симметричной' },
  { label: 'Цветущий луг', text: 'Поменяй фон на цветущий луг' },
  { label: 'Морская свинка', text: 'Добавь рядом морскую свинку' },
];

export function ImageWishes({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  return <>
    <label>Пожелания к изображению
      <textarea rows={2} maxLength={800} placeholder="Например, расположите розы в центре" value={value}
        disabled={disabled} onChange={event => onChange(event.target.value)} />
    </label>
    <div className="image-wish-presets" role="group" aria-label="Быстрые пожелания">
      {wishPresets.map(preset => <button key={preset.label} type="button" className="button outline compact"
        aria-pressed={value === preset.text} disabled={disabled} onClick={() => onChange(preset.text)}>{preset.label}</button>)}
    </div>
  </>;
}

export function ImageVersions({ options, selected, onSelect, disabled }: {
  options: Generation[]; selected?: string; onSelect: (id: string) => void; disabled?: boolean;
}) {
  if (!options.length) return null;
  return <div className="generation-versions" role="group" aria-label="Версии визуализации">
    {orderedGenerations(options).map((option, index) => <button key={option.id} type="button" className="button outline compact generation-chip"
      aria-label={`Версия ${index + 1}`} aria-pressed={selected === option.id} disabled={disabled} onClick={() => onSelect(option.id)}
      title={date(option.created)}>{index + 1}</button>)}
    <button type="button" className="button outline compact" aria-pressed={!selected} disabled={disabled} onClick={() => onSelect('')}>
      Предпросмотр
    </button>
  </div>;
}
