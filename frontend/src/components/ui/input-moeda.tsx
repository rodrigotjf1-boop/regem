'use client';

import { Input } from './input';

/**
 * Campo em formato de MOEDA (BRL). Digita em centavos (1234 → R$ 12,34) e devolve
 * o valor como string decimal ("12.34"); vazio devolve "". Prefixo "R$" fixo.
 */
export function InputMoeda({
  value,
  onChange,
  disabled,
  placeholder,
  className,
  ariaLabel,
  id,
  descritoPor,
}: {
  value: string | number | null | undefined;
  onChange: (v: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  /** Para o rótulo apontar (`<Label htmlFor>`): vai no campo de texto, não no envoltório. */
  id?: string;
  /** O id do texto de ajuda (`aria-describedby`). */
  descritoPor?: string;
}) {
  const display =
    value === '' || value == null || Number.isNaN(Number(value))
      ? ''
      : Number(value).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function handle(e: React.ChangeEvent<HTMLInputElement>) {
    const digits = e.target.value.replace(/\D/g, '');
    if (!digits) return onChange('');
    onChange((Number(digits) / 100).toFixed(2));
  }
  return (
    <div className={`relative ${className ?? ''}`}>
      <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">R$</span>
      <Input
        id={id}
        inputMode="numeric"
        value={display}
        onChange={handle}
        disabled={disabled}
        placeholder={placeholder ?? '0,00'}
        aria-label={ariaLabel}
        aria-describedby={descritoPor}
        className="pl-8 text-right"
      />
    </div>
  );
}
