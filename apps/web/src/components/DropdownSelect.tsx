import { useEffect, useMemo, useRef, useState } from 'react';

export interface DropdownOption {
  value: string;
  label: string;
  hint?: string;
}

interface Props {
  value: string;
  options: DropdownOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  searchable?: boolean;
}

const CheckIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4.5 4.5L19 7" /></svg>
);

const ChevronIcon = () => (
  <svg className="dd-chevron" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
);

const SearchIcon = () => (
  <svg className="dd-search-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" /></svg>
);

export default function DropdownSelect({
  value, options, onChange, placeholder = '请选择', ariaLabel, className = '', searchable = true
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => `${o.label} ${o.hint || ''} ${o.value}`.toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const idx = filtered.findIndex((o) => o.value === value);
    setActive(idx >= 0 ? idx : 0);
    if (searchable) {
      const t = window.setTimeout(() => searchRef.current?.focus(), 30);
      return () => window.clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  function choose(v: string) {
    onChange(v);
    setOpen(false);
    setQuery('');
    triggerRef.current?.focus();
  }

  function onListKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(filtered.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const o = filtered[active];
      if (o) choose(o.value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
  }

  return (
    <div ref={rootRef} className={`dd ${open ? 'open' : ''} ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        className="dd-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(true);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      >
        <span className={`dd-value ${selected ? '' : 'placeholder'}`}>{selected ? selected.label : placeholder}</span>
        <ChevronIcon />
      </button>

      {open && (
        <div className="dd-panel" onKeyDown={onListKeyDown}>
          {searchable && (
            <div className="dd-search">
              <SearchIcon />
              <input
                ref={searchRef}
                value={query}
                placeholder="搜索来源…"
                onChange={(e) => { setQuery(e.target.value); setActive(0); }}
                aria-label="搜索选项"
              />
            </div>
          )}
          <div ref={listRef} className="dd-list" role="listbox" aria-label={ariaLabel}>
            {filtered.length === 0 ? (
              <div className="dd-empty">没有匹配的来源</div>
            ) : filtered.map((o, i) => {
              const isSel = o.value === value;
              return (
                <button
                  key={o.value || '__all__'}
                  type="button"
                  data-idx={i}
                  role="option"
                  aria-selected={isSel}
                  className={`dd-option ${i === active ? 'active' : ''} ${isSel ? 'selected' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(o.value)}
                >
                  <span className="dd-avatar">{o.value ? o.label.slice(0, 1) : '◎'}</span>
                  <span className="dd-option-text">
                    <span className="dd-option-label">{o.label}</span>
                    {o.hint && <span className="dd-option-hint">{o.hint}</span>}
                  </span>
                  {isSel && <span className="dd-check"><CheckIcon /></span>}
                </button>
              );
            })}
          </div>
          <div className="dd-foot">{filtered.length} / {options.length} 个来源</div>
        </div>
      )}
    </div>
  );
}
