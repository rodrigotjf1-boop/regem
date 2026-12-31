'use client';

import { SELO_DO_ANUNCIO, custoDoPedidoEscrito, estadoDoAnuncio, fimDaVerba, noDia, oQueEuFaria, type Anuncio, type TelaDosResultados } from '@/lib/campanhas-com-teto';
import { comMaiuscula, diaComSemana, emReais } from '@/lib/conciliacao';
import { cn } from '@/lib/utils';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Valor } from '@/components/lucro/pecas';
import { buttonVariants } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { Dica } from './pecas';

/** Um anúncio pago, como o Liame mandou: a conta e o que o Regem faria. Quem muda é o presidente, no Liame. */
export function GavetaDoAnuncio({ a, loja, t, aoFechar, voltarPara }: { a: Anuncio; loja: string; t: TelaDosResultados; aoFechar: () => void; voltarPara: string }) {
  const deixa = t.anuncio?.deixa ?? null;
  const estado = estadoDoAnuncio(a, deixa?.centavos ?? null);
  const selo = SELO_DO_ANUNCIO[estado];
  const faria = oQueEuFaria(a, estado);
  const fim = fimDaVerba(a, t.hoje);
  return (
    <Gaveta
      titulo={a.nome}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        a.link && (
          <a href={a.link} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants(), BOTAO_DO_PE, 'text-center')}>
            {faria.length ? 'Mudar no Liame' : 'Abrir no Liame'}
            <span className="sr-only"> (abre em outra página)</span>
          </a>
        )
      }
    >
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 break-words">{loja}</p>
          <Selo tom={selo.tom} quebrar>
            {selo.nome}
          </Selo>
        </div>
        <Faixa tom={selo.tom}>
          <span className="block">{custoDoPedidoEscrito(a, deixa)}</span>
          {fim && <span className="block">{fim}</span>}
        </Faixa>
        <Secao titulo="A conta">
          <Pares>
            <Par rotulo="No ar">
              Desde {diaComSemana(a.desde, t.hoje)}
              {a.fim && `, até ${diaComSemana(a.fim, t.hoje)}`}
            </Par>
            {a.verba !== null && (
              <Par rotulo="Verba">
                <Valor>{emReais(a.verba)}</Valor>
              </Par>
            )}
            <Par rotulo={a.dias === 1 ? 'Gasto em 1 dia' : `Gasto em ${a.dias} dias`}>
              <Valor>{emReais(a.gasto)}</Valor>
            </Par>
            <Par rotulo="Pedidos">{a.pedidos ?? 'O Liame ainda não mandou'}</Par>
            {a.porPedido !== null && (
              <Par rotulo="Custo por pedido">
                <Valor forte>{emReais(a.porPedido)}</Valor>
              </Par>
            )}
            {a.situacao === 'no_ar' && a.acabaEm && <Par rotulo="A verba acaba">{comMaiuscula(noDia(a.acabaEm, t.hoje))}</Par>}
            {a.situacao === 'no_ar' && !a.acabaEm && a.sobraNoFim !== null && a.sobraNoFim > 0 && (
              <Par rotulo="Sobram no fim">
                <Valor>{emReais(a.sobraNoFim)}</Valor>
              </Par>
            )}
          </Pares>
          <Dica>É o que o Liame mandou. O Regem só lê.</Dica>
        </Secao>
        {faria.length > 0 && (
          <Secao titulo="O que eu faria">
            <ol className="list-decimal space-y-1 pl-5">
              {faria.map((x) => (
                <li key={x} className="break-words">
                  {x}
                </li>
              ))}
            </ol>
            <Dica>Quem muda a verba ou pausa é você, no Liame, com o código do aplicativo.</Dica>
          </Secao>
        )}
      </div>
    </Gaveta>
  );
}
