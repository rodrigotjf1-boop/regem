'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import { digitouOsN, fraseDeEnviar, type ParaCorrigirJunto } from '@/lib/conferencia-fiscal';
import { uuid } from '@/lib/uuid';
import { DePara } from './de-para';
import { DialogoComPin } from './dialogo-com-pin';

/**
 * "Corrigir os N que o contador confirmou?" (FR-4): a pessoa digita `enviar` e o número, e põe o PIN. A lista é a da abertura; se ela
 * mudar no servidor, ele recusa, o diálogo fecha e a tela mostra a nova.
 */
export function DialogoCorrigirVarios({ lote: doServidor, aoFechar, aoMudar, voltarPara }: {
  lote: ParaCorrigirJunto;
  aoFechar: () => void;
  aoMudar: () => void;
  voltarPara: string;
}) {
  const [lote] = useState(doServidor);
  const [chave] = useState(uuid);
  const [digitado, setDigitado] = useState('');
  const [saiu, setSaiu] = useState(false);
  const n = lote.total;
  const certo = digitouOsN(digitado, n);
  const errado = saiu && !!digitado.trim() && !certo;

  return (
    <DialogoComPin
      titulo={n === 1 ? 'Corrigir o produto que o contador confirmou?' : `Corrigir os ${n} que o contador confirmou?`}
      botao={n === 1 ? 'Corrigir' : `Corrigir os ${n}`}
      id="corrigir-varios"
      pronto={certo}
      focarNoPin={false}
      enviar={(pin) => apiConferenciaFiscal.corrigirVarios({ chave, confirmacao: digitado, itens: lote.itens, pin })}
      aoMudar={aoMudar}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
    >
      <ul aria-label="O que muda" className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border">
        {lote.itens.map((i) => (
          <li key={i.id} className="px-3 py-2">
            <b className="block break-words">{i.nome}</b>
            <DePara mudancas={i.mudancas} />
          </li>
        ))}
      </ul>
      <p>Vale para as próximas notas. A nota já emitida não muda.</p>
      <div className="space-y-1">
        <Label htmlFor="corrigir-varios-n">
          Para continuar, digite <b>{fraseDeEnviar(n)}</b>
        </Label>
        <Input
          id="corrigir-varios-n"
          value={digitado}
          onChange={(e) => setDigitado(e.target.value)}
          onBlur={() => setSaiu(true)}
          maxLength={20}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={errado || undefined}
          aria-describedby={errado ? 'corrigir-varios-n-erro' : undefined}
          data-foco-inicial
        />
        {errado && (
          <p id="corrigir-varios-n-erro" role="alert" className="text-sm font-semibold text-destructive">
            Escreva a palavra e o número: {fraseDeEnviar(n)}.
          </p>
        )}
      </div>
    </DialogoComPin>
  );
}
