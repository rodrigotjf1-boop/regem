'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { conferirPersonalizado, resumoDoPersonalizado, type Personalizado } from '@/lib/desempenho-do-atendente';

// O "PERSONALIZAR" do período (DS-7, pedido do dono em 01/12/2026): o dia e a hora de início e de fim, sempre pelos seletores
// nativos (nunca digitação), na hora da loja. A conferência é a mesma do servidor (V74); "Aplicar" só com os quatro campos
// valendo. O fim pode ser no dia seguinte — o turno que passa da meia-noite.

const separar = (s: string | undefined) => (s ? { dia: s.slice(0, 10), hora: s.slice(11, 16) } : null);

export function PeriodoPersonalizado({ valor, aoAplicar }: { valor: Personalizado | null; aoAplicar: (p: Personalizado) => void }) {
  const id = useId();
  // Montado depois do clique em "Personalizar" (nunca no primeiro desenho da página — V35): o "hoje" da loja (V46).
  const [campos, setCampos] = useState(() => {
    const hoje = hojeNaLoja();
    const de = separar(valor?.de) ?? { dia: hoje, hora: '00:00' };
    const ate = separar(valor?.ate) ?? { dia: hoje, hora: '23:59' };
    return { iniDia: de.dia, iniHora: de.hora, fimDia: ate.dia, fimHora: ate.hora };
  });
  const [tentou, setTentou] = useState(false);
  const conferido = conferirPersonalizado(campos);
  const erro = 'erro' in conferido ? conferido.erro : null;
  const mudar = (k: keyof typeof campos) => (e: React.ChangeEvent<HTMLInputElement>) => setCampos((c) => ({ ...c, [k]: e.target.value }));
  const campo = (k: keyof typeof campos, rotulo: string, tipo: 'date' | 'time') => (
    <div className="min-w-0 flex-1 basis-36">
      <label htmlFor={`${id}-${k}`} className="block text-xs font-bold text-secondary-foreground">
        {rotulo}
      </label>
      <input
        id={`${id}-${k}`}
        type={tipo}
        value={campos[k]}
        onChange={mudar(k)}
        className="mt-1 block min-h-10 w-full rounded-md border border-input bg-card px-2 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
    </div>
  );

  return (
    <form
      noValidate
      aria-label="Período personalizado"
      className="space-y-3 rounded-lg border border-border bg-card p-3"
      onSubmit={(e) => {
        e.preventDefault();
        setTentou(true);
        if (!('erro' in conferido)) aoAplicar(conferido);
      }}
    >
      <div className="flex flex-wrap gap-3">
        <fieldset className="min-w-0 flex-1 basis-64">
          <legend className="font-display text-sm font-bold">Início</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {campo('iniDia', 'Dia', 'date')}
            {campo('iniHora', 'Hora', 'time')}
          </div>
        </fieldset>
        <fieldset className="min-w-0 flex-1 basis-64">
          <legend className="font-display text-sm font-bold">Fim</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {campo('fimDia', 'Dia', 'date')}
            {campo('fimHora', 'Hora', 'time')}
          </div>
        </fieldset>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit">Aplicar</Button>
        <span className="min-w-0 text-xs text-secondary-foreground">Na hora da loja (Brasília). O fim pode ser no dia seguinte — o turno que passa da meia-noite.</span>
      </div>
      {erro && tentou ? (
        <p role="alert" className="text-sm font-semibold text-destructive">
          {erro}
        </p>
      ) : !erro ? (
        <p role="status" className="text-sm">
          {resumoDoPersonalizado(conferido as Personalizado)}
        </p>
      ) : null}
    </form>
  );
}
