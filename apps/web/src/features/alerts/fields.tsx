import type { InputHTMLAttributes, ReactNode } from 'react';

export const SELECT = 'h-7 min-w-0 border bg-panel px-1';
const INPUT = 'h-7 min-w-0 border bg-panel px-2';

export function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: ReadonlyArray<readonly [T, ReactNode]>; onChange: (value: T) => void }) {
  return <select aria-label={label} className={SELECT} value={value}
    onChange={e => { const next = options.find(([id]) => id === e.target.value); if (next) onChange(next[0]); }}>
    {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
  </select>;
}

export function TextInput({ label, onChange, className = 'w-24', ...props }: {
  label: string; onChange: (value: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'>) {
  return <input aria-label={label} className={`${INPUT} ${className}`} {...props} onChange={e => { onChange(e.target.value); }} />;
}
