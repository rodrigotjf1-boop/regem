'use client';

import { useId } from 'react';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { grau, lerGrau, limparGrau, noCampo, trocarOSinal } from '@/lib/cozinha';
import type { CampoDoGrau } from './ganchos';

/** O número do visor, com a pergunta do que parece engano embaixo dele (`useGrau`). */
export function CampoDoVisor({ campo, rotulo, exemplo, children }: { campo: CampoDoGrau; rotulo: string; exemplo: string; children?: React.ReactNode }) {
  const id = useId();
  const { texto, pergunta, impossivel } = campo;
  const escrito = lerGrau(texto);
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{rotulo}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          data-foco-inicial
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="done"
          className="min-w-0 flex-1 font-mono text-lg"
          value={texto}
          placeholder={`Exemplo: ${exemplo}`}
          onChange={(e) => campo.setTexto(limparGrau(e.target.value))}
        />
        {/* O teclado de números do celular não tem o sinal de menos. */}
        <Button type="button" variant="outline" className="font-mono text-lg" aria-label="Trocar o sinal: menos ou mais" onClick={() => campo.setTexto(trocarOSinal(texto))}>
          +/−
        </Button>
      </div>
      <div aria-live="polite">
        {pergunta ? (
          <Faixa tom="aviso">
            <span className="block">{pergunta.message}</span>
            <span className="mt-2 flex flex-wrap gap-2">
              {pergunta.code === 'GRAU_SEM_SINAL' && escrito !== null && (
                <Button type="button" size="sm" onClick={() => campo.setTexto(noCampo(-escrito))}>
                  É {grau(-escrito)}
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" onClick={campo.confirmar}>
                {escrito === null ? 'É isso mesmo' : `É ${grau(escrito)} mesmo`}
              </Button>
            </span>
          </Faixa>
        ) : impossivel ? (
          <Faixa tom="aviso">{impossivel}</Faixa>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
