'use client';

import { Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { NOME_DO_LUGAR, quandoFoi, type MotivoQueSeRepete } from '@/lib/avaliacoes';
import { LinhaDoQuadro } from './quadros';

/** O mesmo motivo em várias notas da semana: os pedidos, quanto cada um esperou para sair, o que pode ser e a ideia. */
export function GavetaDoMotivo({ m, voltarPara, aoAbrir, aoFechar }: { m: MotivoQueSeRepete; voltarPara: string; aoAbrir: (id: string) => void; aoFechar: () => void }) {
  const esperaram = m.pedidos.some((p) => p.espera !== null);
  return (
    <Gaveta
      titulo={m.nome}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-4 text-sm focus:outline-none" tabIndex={-1} data-foco-inicial>
        <Faixa tom="aviso" titulo={m.titulo}>
          {m.texto}
        </Faixa>
        <Secao titulo="Os pedidos">
          <ul className="divide-y divide-border">
            {m.pedidos.map((p) => (
              <LinhaDoQuadro
                key={p.id}
                titulo={p.pedido ? `${NOME_DO_LUGAR[p.lugar]}, pedido ${p.pedido}` : NOME_DO_LUGAR[p.lugar]}
                texto={[quandoFoi(p), p.espera === null ? (esperaram ? 'sem a hora de quando saiu' : '') : `esperou ${p.espera} ${p.espera === 1 ? 'minuto' : 'minutos'} para sair`].filter(Boolean).join(' · ')}
              >
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-auto min-h-10 whitespace-normal"
                  aria-label={`Abrir a avaliação: ${p.pedido ? `pedido ${p.pedido}` : `${NOME_DO_LUGAR[p.lugar]}, ${quandoFoi(p)}`}`}
                  onClick={() => aoAbrir(p.id)}
                >
                  Abrir
                </Button>
              </LinhaDoQuadro>
            ))}
          </ul>
        </Secao>
        <Secao titulo="O que pode ser">
          <p className="break-words">{m.podeSer}</p>
        </Secao>
        <Secao titulo="A ideia">
          <p className="break-words">{m.ideia}</p>
        </Secao>
      </div>
    </Gaveta>
  );
}
