'use client';

import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { emPontos, faltamPontos, itemQuePontua, nomeDoPlano, regraDoPonto } from '@/lib/premio-do-plano';
import type { Cardapio } from './use-cardapio';
import { Ic } from './partes';

// O PONTO DA FIDELIDADE NO FECHAMENTO (25/12/2026, ERR-1979): o que este pedido soma de verdade. Cada pedido que conta soma UM ponto; a
// tela prometia pontos pelo valor ("Este pedido soma 35 pontos"). Quando o pedido não soma, ela diz por quê — e, sem saber quem é o
// cliente, só a regra do plano.

/** "das 22:15" hoje, "de 26/12, 01:15" noutro dia. */
function aPartirDe(em: string): string {
  const dia = { day: '2-digit', month: '2-digit' } as const;
  const hoje = dataHoraNaLoja(em, dia) === dataHoraNaLoja(new Date(), dia);
  return hoje ? `das ${dataHoraNaLoja(em, { hour: '2-digit', minute: '2-digit' })}` : `de ${dataHoraNaLoja(em)}`;
}

export function PontoNoFechamento({ c }: { c: Cardapio }) {
  const p = c.ponto;
  if (!p) return null;
  const item = itemQuePontua(p.pontua, c.menu?.categorias ?? [], c.produtos);
  const saldo = Math.min(p.meta, p.pontos ?? 0);
  const depois = Math.min(p.meta, saldo + (p.situacao === 'soma' ? 1 : 0));
  const largura = (n: number) => `${(n / p.meta) * 100}%`;
  const falta = p.pontos == null ? `Com ${emPontos(p.meta)}, você ganha ${p.recompensa}.` : `${faltamPontos(p.meta - depois)} para você ganhar ${p.recompensa}.`;
  return (
    <div className="c-fid">
      <div className="r">
        <b>
          <Ic n="gift" s={14} /> {nomeDoPlano(p.nome)}
        </b>
        {p.pontos != null && (
          <span>
            {depois}/{p.meta} pontos
          </span>
        )}
      </div>
      {p.pontos != null && (
        <div className="bar" aria-hidden="true">
          <i className="a" style={{ width: largura(saldo) }} />
          <i className="b" style={{ left: largura(saldo), width: largura(depois - saldo) }} />
        </div>
      )}
      <span>
        {p.situacao === 'soma' && depois >= p.meta ? (
          <>
            Com este pedido você completa o plano e ganha <b>{p.recompensa}</b>.
          </>
        ) : p.situacao === 'soma' ? (
          <>
            Este pedido soma <b>1 ponto</b>. {falta}
          </>
        ) : p.situacao === 'itens' ? (
          <>
            Para somar 1 ponto, ponha no pedido {item}. {falta}
          </>
        ) : p.voltaEm ? (
          <>
            Você pontuou há pouco: pedidos a partir {aPartirDe(p.voltaEm)} voltam a somar. {falta}
          </>
        ) : (
          <>
            {regraDoPonto(item)}. {falta}
          </>
        )}
      </span>
    </div>
  );
}
