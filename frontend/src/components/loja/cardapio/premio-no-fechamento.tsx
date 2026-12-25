'use client';

import { useState } from 'react';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { ehProdutoDeGraca, premioNestePedido, produtosDoPremio, type PremioDoPlano } from '@/lib/premio-do-plano';
import type { Cardapio } from './use-cardapio';
import { brl, Caixa, Foto, Ic } from './partes';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PRÊMIO DA FIDELIDADE PARA O CLIENTE (25/12/2026, ERR-1977): na sacola, no pagamento e em Sua conta ele lê o que ganhou como o plano dá
// ("1 trio à sua escolha, por nossa conta"), põe no pedido um dos produtos do prêmio com um toque e sabe por que ele ainda não entrou.
// Antes lia "100% OFF em produtos selecionados", sem dizer quais. A conta vem do `useCardapio`, que é a do servidor.

const PRIMEIROS = 4;

/** "24/01": até quando o prêmio vale, no dia da loja. */
export const diaDoPrazo = (em: unknown) => dataHoraNaLoja(em, { day: '2-digit', month: '2-digit' });

/** Os produtos do prêmio que dá para pedir agora. Em linhas, com "Ver todos": numa faixa de lado, o 15º trio não se acha. */
export function EscolherProdutoDoPremio({ c, premio, titulo }: { c: Cardapio; premio: PremioDoPlano; titulo: string }) {
  const [todos, setTodos] = useState(false);
  const marcados = new Set(produtosDoPremio(premio));
  if (!marcados.size) return null;
  const lista = c.produtos.filter((p: any) => marcados.has(p.id) && !p.esgotado);
  if (!lista.length) return <p className="c-note">Nenhum dos produtos do prêmio está à venda agora. Ele continua guardado para outro pedido.</p>;
  const deGraca = ehProdutoDeGraca(premio);
  const preco = (p: any) => {
    const valor = Number(p.precoVenda) > 0 ? brl(p.precoVenda) : '';
    if (!deGraca) return valor || 'Monte o seu';
    return valor ? `Por nossa conta · vale ${valor}` : 'Por nossa conta';
  };
  return (
    <>
      <p className="c-note">{titulo}</p>
      {(todos ? lista : lista.slice(0, PRIMEIROS)).map((p: any) => (
        <button key={p.id} type="button" className="c-upr" onClick={() => c.adicionarRapido(p)}>
          <span className="a">
            <Foto src={p.imagemRef} />
          </span>
          <span>
            <b>{p.nome}</b>
            <small>{preco(p)}</small>
          </span>
          <span>
            <Ic n="plus" s={16} />
          </span>
        </button>
      ))}
      {lista.length > PRIMEIROS && (
        <button type="button" className="c-link" aria-expanded={todos} onClick={() => setTodos(!todos)}>
          {todos ? 'Ver menos' : `Ver todos os ${lista.length}`}
        </button>
      )}
    </>
  );
}

/** O prêmio que o cliente ganhou e ainda não usou. */
function PremioGanho({ c, resgate }: { c: Cardapio; resgate: any }) {
  return (
    <div className="c-card cup">
      <Ic n="gift" />
      <div>
        <b>Você ganhou {premioNestePedido(resgate.recompensa)}</b>
        {resgate.prazoEm && <small>Vale até {diaDoPrazo(resgate.prazoEm)}</small>}
      </div>
      <button type="button" className="lk" disabled={c.resgatando} onClick={() => void c.usarPremioGanho(resgate.id)}>
        {c.resgatando ? 'Usando…' : 'Usar agora'}
      </button>
    </div>
  );
}

/** O que o prêmio escolhido faz neste pedido: quanto tirou, ou o que falta para ele entrar. */
function SituacaoNoPedido({ c }: { c: Cardapio }) {
  const { premio, premioNaSacola, premioItem } = c;
  if (!premio || !premioNaSacola) return null;
  const { desconto, espera } = premioNaSacola;
  if (espera?.motivo === 'minimo')
    return (
      <p className="c-msg" role="status">
        Na entrega, o prêmio pede {brl(espera.minimo)} em itens: faltam {brl(espera.falta)}.{c.dispRetirada && ' Na retirada, ele entra já.'}
      </p>
    );
  if (espera)
    return (
      <EscolherProdutoDoPremio
        c={c}
        premio={premio}
        titulo={ehProdutoDeGraca(premio) ? 'Toque para pôr o seu no pedido:' : 'O desconto entra com um destes no pedido:'}
      />
    );
  if (desconto <= 0) return null;
  const cobraAdicional = premioItem?.precoSemExtras != null && premioItem.precoSemExtras < premioItem.preco;
  return (
    <p className="c-msg ok" role="status">
      {premioItem ? `${premioItem.nome} por nossa conta: − ${brl(desconto)}.` : `Desconto de ${brl(desconto)} neste pedido.`}
      {cobraAdicional && ' Os adicionais continuam no total.'}
    </p>
  );
}

/** Na sacola, só quando há o que fazer: usar o prêmio que ganhou, escolher o produto dele ou completar o mínimo da entrega. */
export function PremioNaSacola({ c }: { c: Cardapio }) {
  const ganho = c.premios.length ? null : c.premiosGanhos[0];
  if (!ganho && !c.premioNaSacola?.espera) return null;
  return (
    <div className="c-sec">
      <h3 className="c-h">{ganho ? 'Você tem um prêmio' : `Seu prêmio: ${premioNestePedido(c.premio.recompensa)}`}</h3>
      {ganho ? <PremioGanho c={c} resgate={ganho} /> : <SituacaoNoPedido c={c} />}
    </div>
  );
}

/** No pagamento e na revisão: usar ou não o prêmio, e o que ele faz neste pedido. */
export function PremioNoPagamento({ c }: { c: Cardapio }) {
  const { premios } = c;
  if (!premios.length) return c.premiosGanhos.length ? <PremioGanho c={c} resgate={c.premiosGanhos[0]} /> : null;
  return (
    <>
      {premios.length === 1 ? (
        <Caixa marcada={!!c.premio} onMudar={(v) => c.setPremioSel(v ? premios[0].id : '')}>
          Usar o prêmio: {premioNestePedido(premios[0].recompensa)}
        </Caixa>
      ) : (
        <div className="c-f">
          <label htmlFor="lp-premio">Prêmio da fidelidade</label>
          <select id="lp-premio" className="c-in" value={c.premioSel} onChange={(e) => c.setPremioSel(e.target.value)}>
            <option value="">Não usar prêmio agora</option>
            {premios.map((p) => (
              <option key={p.id} value={p.id}>
                {premioNestePedido(p.recompensa)}
              </option>
            ))}
          </select>
        </div>
      )}
      <SituacaoNoPedido c={c} />
    </>
  );
}
