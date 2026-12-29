'use client';

import { useId, useState } from 'react';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import { toast } from '@/lib/toast';
import { Dica, useToque } from './pecas';

// A ETIQUETA "NÃO USAR", para o que fica separado: do lote recolhido pela Anvisa e do que sobrou do pedido de quem passou mal. Imprimir não
// tira nada do estoque nem marca nada como separado: isso é a pessoa quem faz.

export function ImprimirNaoUsar({
  rotulo,
  dica,
  sugerida,
  maximo,
  mandar,
  voltarPara,
  aoFechar,
}: {
  /** "Quantas etiquetas". */
  rotulo: string;
  dica: string;
  sugerida: number;
  maximo: number;
  mandar: (quantas: number) => Promise<{ feito: string }>;
  voltarPara: string;
  aoFechar: () => void;
}) {
  const id = useId();
  const [quantas, setQuantas] = useState(String(Math.min(maximo, Math.max(1, sugerida))));
  const { parado, tocar } = useToque();
  const n = /^\d{1,2}$/.test(quantas.trim()) ? Number(quantas) : 0;
  const cabe = n >= 1 && n <= maximo;
  const imprimir = () => {
    if (!cabe) return;
    void tocar(
      () => mandar(n),
      (r) => {
        toast.success(r.feito);
        aoFechar();
      },
    );
  };
  return (
    <Dialogo
      titulo='Imprimir "NÃO USAR"'
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={parado} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={!cabe || parado} onClick={imprimir}>
            {parado ? 'Um instante…' : 'Imprimir'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <div className="space-y-1">
          <Label htmlFor={id}>{rotulo}</Label>
          <Input
            id={id}
            inputMode="numeric"
            autoComplete="off"
            maxLength={2}
            value={quantas}
            onChange={(e) => setQuantas(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && imprimir()}
            aria-invalid={!cabe || undefined}
            aria-describedby={`${id}-dica`}
            className="h-11 max-w-28"
            data-foco-inicial
          />
          <p id={`${id}-dica`} className="break-words">{`De 1 a ${maximo}.`}</p>
        </div>
        <Dica>{dica}</Dica>
      </div>
    </Dialogo>
  );
}
