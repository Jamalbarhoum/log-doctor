"use client";

import { useEffect, useId, useRef, useState } from "react";

interface Props<K extends string> {
  value: K;
  onChange: (key: K) => void;
  options: { key: K; label: string; hint?: string }[];
  /** Small caption shown before the current value, e.g. "ترتيب". */
  caption?: string;
}

/** Accessible custom select: a button that opens a glass menu; arrows move, Enter picks, Esc closes. */
export function Dropdown<K extends string>({ value, onChange, options, caption }: Props<K>) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const current = options.find((o) => o.key === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const toggle = () => {
    setHi(Math.max(0, options.findIndex((o) => o.key === value)));
    setOpen((o) => !o);
  };
  const pick = (k: K) => {
    onChange(k);
    setOpen(false);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        toggle();
      }
      return;
    }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => (h + 1) % options.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => (h - 1 + options.length) % options.length); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(options[hi].key); }
    else if (e.key === "Tab") setOpen(false);
  };

  return (
    <div className={`dd ${open ? "open" : ""}`} ref={root} onKeyDown={onKey}>
      <button type="button" className="dd-btn" aria-haspopup="listbox" aria-expanded={open} aria-controls={id} onClick={toggle}>
        {caption && <span className="dd-cap">{caption}</span>}
        <b>{current.label}</b>
        <svg viewBox="0 0 12 12" aria-hidden><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <ul className="dd-menu" role="listbox" id={id}>
          {options.map((o, i) => (
            <li key={o.key} role="option" aria-selected={o.key === value} className={`${o.key === value ? "sel" : ""} ${i === hi ? "hi" : ""}`}
              onMouseEnter={() => setHi(i)} onClick={() => pick(o.key)}>
              <span>{o.label}</span>
              {o.key === value && (
                <svg viewBox="0 0 12 12" aria-hidden><path d="m2.5 6.3 2.4 2.4 4.6-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
