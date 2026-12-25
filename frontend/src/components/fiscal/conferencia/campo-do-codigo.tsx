'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { COMO_SE_ESCREVE, codigoValido, type Campo } from '@/lib/conferencia-fiscal';
import { CCLASSTRIB_ACEITOS, ROTULO_CCLASSTRIB } from '@/lib/ibscbs-classificacao';

/** Um código fiscal que a pessoa informa. A classificação do IBS e da CBS é uma lista: só valem os códigos que a nota aceita. */
export function CampoDoCodigo({ id, campo, rotulo, valor, aoMudar, ajuda, emBranco = 'Escolha', focoInicial = false }: {
  id: string;
  campo: Campo;
  rotulo: string;
  valor: string;
  aoMudar: (v: string) => void;
  /** O que é este código, em uma frase. */
  ajuda?: string;
  /** A opção vazia da lista. */
  emBranco?: string;
  focoInicial?: boolean;
}) {
  const [saiu, setSaiu] = useState(false);
  const errado = saiu && !!valor.trim() && !codigoValido(campo, valor);
  const foco = focoInicial ? { 'data-foco-inicial': '' } : {};
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      {campo === 'cClassTrib' ? (
        <Select id={id} value={valor} onChange={(e) => aoMudar(e.target.value)} aria-describedby={ajuda ? `${id}-dica` : undefined} {...foco}>
          <option value="">{emBranco}</option>
          {CCLASSTRIB_ACEITOS.map((c) => (
            <option key={c} value={c}>
              {ROTULO_CCLASSTRIB[c]}
            </option>
          ))}
        </Select>
      ) : (
        <Input
          id={id}
          className="font-mono"
          inputMode="numeric"
          autoComplete="off"
          maxLength={campo === 'ncm' ? 12 : 6}
          value={valor}
          onChange={(e) => aoMudar(e.target.value)}
          onBlur={() => setSaiu(true)}
          aria-invalid={errado || undefined}
          aria-describedby={`${id}-dica`}
          {...foco}
        />
      )}
      {errado ? (
        <p id={`${id}-dica`} role="alert" className="text-sm font-semibold text-destructive">
          O código tem {COMO_SE_ESCREVE[campo]}.
        </p>
      ) : (
        (ajuda || campo !== 'cClassTrib') && (
          <p id={`${id}-dica`} className={`text-sm ${texto2}`}>
            {ajuda ?? `São ${COMO_SE_ESCREVE[campo]}.`}
          </p>
        )
      )}
    </div>
  );
}
