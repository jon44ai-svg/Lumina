import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface PickerOption<T extends string | number> {
  value: T;
  label: string;
}

interface Props<T extends string | number> {
  value: T;
  options: readonly PickerOption<T>[];
  onChange: (value: T) => void;
  label: string;
}

/** In-app dropdown replacing the native select element (no OS picker popup). */
export function Picker<T extends string | number>({ value, options, onChange, label }: Props<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="picker" ref={rootRef}>
      <button type="button" className="picker-trigger" aria-label={label}
        aria-haspopup="listbox" aria-expanded={open}
        onClick={() => setOpen((o) => !o)}>
        <span>{current?.label}</span>
        <ChevronDown size={18} className={open ? 'picker-chevron open' : 'picker-chevron'} />
      </button>
      {open && (
        <div className="picker-list" role="listbox" aria-label={label}>
          {options.map((option) => {
            const selected = option.value === value;
            return (
              <button key={String(option.value)} type="button" role="option"
                aria-selected={selected}
                className={selected ? 'picker-option selected' : 'picker-option'}
                onClick={() => { onChange(option.value); setOpen(false); }}>
                <span>{option.label}</span>
                {selected && <Check size={16} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
