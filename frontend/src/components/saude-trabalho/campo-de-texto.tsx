'use client';

import { useState } from 'react';
import type { ApiError } from '@/lib/api';
import { oQueNaoCabe } from '@/lib/saude-acidentes';
import { cn } from '@/lib/utils';
import { AREA_DE_TEXTO } from '@/components/financeiro/contas/pecas';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';

// UM CAMPO EM QUE A PESSOA ESCREVE. O servidor não deixa entrar o que o médico disse nem de quem foi a culpa: a recusa volta com as palavras
// que ele achou, e elas aparecem embaixo do campo em que estão, para a pessoa tirar. Ficam só aqui: nem na trilha, nem no registro de erros.

/**
 * `daRecusa`: entra no `mudou` do envio. Lê as palavras e devolve falso: a frase da recusa continua no diálogo. `qual`: o nome do campo aqui,
 * quando não é o do servidor (a ação da lista, que ele chama pela posição).
 */
export function useOQueNaoCabe() {
  const [palavras, setPalavras] = useState<Record<string, string[]>>({});
  return {
    em: (campo: string): string[] => palavras[campo] ?? [],
    daRecusa: (e: ApiError, qual: (campo: string) => string = (campo) => campo): false => {
      setPalavras(Object.fromEntries(Object.entries(oQueNaoCabe(e)).map(([campo, l]) => [qual(campo), l])));
      return false;
    },
    /** A pessoa mexeu no campo: o que se disse dele não vale mais. */
    limpar: (campo: string) => setPalavras((a) => (a[campo]?.length ? { ...a, [campo]: [] } : a)),
  };
}

const emAspas = (l: readonly string[]): string => {
  const t = l.map((x) => `"${x}"`);
  return t.length < 2 ? (t[0] ?? '') : `${t.slice(0, -1).join(', ')} e ${t[t.length - 1]}`;
};

export function CampoDeTexto({
  id,
  rotulo,
  valor,
  aoMudar,
  maximo,
  linhas = 1,
  dica,
  erro,
  naoCabem = [],
  foco = false,
}: {
  id: string;
  rotulo: string;
  valor: string;
  aoMudar: (v: string) => void;
  maximo: number;
  /** Com mais de uma, o campo aceita várias linhas. */
  linhas?: number;
  dica?: string;
  erro?: string;
  naoCabem?: readonly string[];
  foco?: boolean;
}) {
  const recusa = naoCabem.length ? `Tire ${emAspas(naoCabem)} daqui.` : erro;
  const comum = {
    id,
    value: valor,
    maxLength: maximo,
    autoComplete: 'off',
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => aoMudar(e.target.value),
    'aria-invalid': !!recusa || undefined,
    'aria-describedby': recusa ? `${id}-erro` : dica ? `${id}-dica` : undefined,
    ...(foco ? { 'data-foco-inicial': true } : {}),
  };
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      {linhas > 1 ? <textarea rows={linhas} className={cn(AREA_DE_TEXTO, 'break-words')} {...comum} /> : <Input {...comum} />}
      {recusa ? (
        <p id={`${id}-erro`} role="alert" className="break-words text-xs font-semibold text-destructive">
          {recusa}
        </p>
      ) : (
        dica && (
          <p id={`${id}-dica`} className={`break-words text-xs ${texto2}`}>
            {dica}
          </p>
        )
      )}
    </div>
  );
}
