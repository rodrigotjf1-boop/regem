'use client';

import { comMedida } from '@/lib/destilado';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { Button } from '@/components/ui/button';
import { ProvaDoDestilado } from './prova-do-destilado';
import type { EntradaAberta } from './usar-entrada-do-destilado';

const blocoDe = (linhaId: string): string => `bebida-${linhaId}`;

/** As bebidas da nota avulsa, no diálogo que a confirma: cada uma entra com a prova dela, ou volta ao vendedor. `temOutros`: a nota traz mais coisa. */
export function DestiladosDaNota({ bebida, temOutros, ocupado, aoMexer }: {
  bebida: EntradaAberta;
  temOutros: boolean;
  ocupado: boolean;
  /** A pessoa mudou alguma coisa: a recusa de antes já não vale. */
  aoMexer: () => void;
}) {
  const { entrada, linhas, provas, devolvidas } = bebida;
  const levarOFoco = useLevarOFoco();
  if (!entrada)
    return bebida.falhou && bebida.foiPedida ? (
      <Faixa tom="critico" texto={bebida.falhou} alerta>
        <Button type="button" variant="outline" className="mt-2" onClick={bebida.reler}>Tentar de novo</Button>
      </Faixa>
    ) : null;
  const todas = linhas.map((l) => l.linhaId);
  const seVolta = `Não entra no estoque nem na conta. Separe até a coleta.${temOutros ? ' O resto da nota entra.' : ''}`;

  return linhas.map((l) =>
    devolvidas.includes(l.linhaId) ? (
      <Faixa key={l.linhaId} id={`${blocoDe(l.linhaId)}-volta`} tom="neutro" titulo={`Volta ao vendedor: ${comMedida(l.quantidade, l.unidade)} de ${l.nome}`} texto={seVolta}>
        <Button type="button" variant="outline" className="mt-2 h-auto min-h-11 whitespace-normal" disabled={ocupado}
          onClick={() => {
            bebida.devolver(l.linhaId, false);
            aoMexer();
            levarOFoco(`${blocoDe(l.linhaId)}-faixa`);
          }}>
          Vou dar entrada com a nota
        </Button>
      </Faixa>
    ) : (
      <div key={l.linhaId} className="min-w-0 space-y-2">
        <h3 className="break-words font-display font-bold">{comMedida(l.quantidade, l.unidade)} de {l.nome}</h3>
        <ProvaDoDestilado id={blocoDe(l.linhaId)} linha={l} quantidade={l.quantidade} custo={l.custo} vendedor={entrada.vendedor} pessoas={entrada.pessoas}
          campos={provas[l.linhaId]} seDevolver={seVolta} ocupado={ocupado}
          aoMudar={(novo) => {
            bebida.mudar(l.linhaId, novo, todas);
            aoMexer();
          }}
          aoDevolver={() => {
            bebida.devolver(l.linhaId, true);
            aoMexer();
            levarOFoco(`${blocoDe(l.linhaId)}-volta`);
          }} />
      </div>
    ),
  );
}
