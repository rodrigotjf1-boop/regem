'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api';
import { Dialogo } from '@/components/ui/sobreposto';
import { Button } from '@/components/ui/button';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import type { RecadoNaLoja } from '@/lib/recado-da-entrega';
import { RecadoDaEntrega } from './recado-da-entrega';
import {
  fraseCurtaDoAReceber,
  fraseDoAReceber,
  fraseDoEntregador,
  numeroDoPedido,
  oQueLevar,
  type AReceberDoPedido,
  type EntregadorParaDespacho,
  type RespostaDoDespachoDeVarios,
} from '@/lib/acerto-entregador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O "QUEM LEVA?" DO PAINEL (AE-8 — `mockups/regem-acerto-entregador.html`, vista "Quem leva"). Abre em todo despacho de entrega da
// loja (um pedido ou vários), também com o QR do cupom ligado, e nada vem marcado. O pedido a receber só sai com um entregador; o
// pago pode sair "Sem entregador (de fora)". O que cada pedido tem a receber e o troco a levar vêm do servidor, com a MESMA conta
// do acerto e do cartão do KDS (V74). O despacho é uma chamada só (`despachar-varios`), com a etapa que a tela viu.

export interface PedidoADespachar {
  id: string;
  status: string;
  numero?: number | null;
  displayId?: string | null;
}

type Leitura<T> = { estado: 'lendo' } | { estado: 'erro'; mensagem: string } | { estado: 'pronto'; dados: T };

const mensagemDe = (e: unknown, padrao: string) => (e instanceof Error && e.message ? e.message : padrao);

export function QuemLevaDialogo({
  pedidos,
  recados = [],
  aoFechar,
  aoTerminar,
}: {
  pedidos: PedidoADespachar[];
  /**
   * Os recados do cliente à entrega destes pedidos que ainda esperam o "Visto" (F2b da Q9 — o protótipo do chat da ponte,
   * vista "Na loja"): aparecem aqui antes de sair, para a loja passar a quem for levar. Só mostram; o "Visto" fica no Painel.
   */
  recados?: RecadoNaLoja[];
  aoFechar: () => void;
  /** Depois da resposta do servidor: o que saiu e o que não saiu (com o motivo), e o nome de quem leva. */
  aoTerminar: (r: RespostaDoDespachoDeVarios, nome: string | null) => void;
}) {
  const grupo = useId();
  const legenda = useId();
  const [lista, setLista] = useState<Leitura<EntregadorParaDespacho[]>>({ estado: 'lendo' });
  const [aReceber, setAReceber] = useState<Leitura<AReceberDoPedido[]>>({ estado: 'lendo' });
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  // Cada lista tem as suas leituras (a de abrir, a de "Tentar de novo", a de voltar do cadastro): só a mais nova pinta (V64).
  const lerLista = useRef(soAMaisNova()).current;
  const lerAReceber = useRef(soAMaisNova()).current;
  const ids = useMemo(() => pedidos.map((p) => p.id), [pedidos]);
  const varios = pedidos.length > 1;

  const lerEntregadores = useCallback(() => {
    void lerLista(
      () => api.entregadoresParaDespacho(),
      (dados) => setLista({ estado: 'pronto', dados }),
      (e) => setLista({ estado: 'erro', mensagem: mensagemDe(e, 'Não consegui ler os entregadores.') }),
    );
  }, [lerLista]);

  const lerOAReceber = useCallback(() => {
    setAReceber({ estado: 'lendo' });
    void lerAReceber(
      () => api.aReceberParaDespacho(ids),
      (r) => setAReceber({ estado: 'pronto', dados: r.pedidos }),
      (e) => setAReceber({ estado: 'erro', mensagem: mensagemDe(e, 'Não consegui ler o que os pedidos têm a receber.') }),
    );
  }, [ids, lerAReceber]);

  useEffect(() => {
    lerEntregadores();
    lerOAReceber();
  }, [lerEntregadores, lerOAReceber]);

  // "＋ Cadastrar entregador" abre Cadastros noutra aba: ao voltar para esta, a lista se atualiza.
  useEffect(() => {
    const aoVoltar = () => lerEntregadores();
    window.addEventListener('focus', aoVoltar);
    return () => window.removeEventListener('focus', aoVoltar);
  }, [lerEntregadores]);

  const entregadores = lista.estado === 'pronto' ? lista.dados : [];
  // O escolhido que saiu da lista (desligado no cadastro enquanto o diálogo estava aberto) deixa de valer.
  useEffect(() => {
    if (lista.estado !== 'pronto' || !escolhido || escolhido === 'sem') return;
    if (!lista.dados.some((e) => e.id === escolhido)) setEscolhido(null);
  }, [lista, escolhido]);

  const porId = useMemo(
    () => new Map((aReceber.estado === 'pronto' ? aReceber.dados : []).map((a) => [a.pedidoId, a])),
    [aReceber],
  );
  const algumPede = aReceber.estado === 'pronto' && aReceber.dados.some((a) => a.pedeQuemLeva);
  // "Sem entregador (de fora)": só com a leitura do a receber dizendo que nenhum pedido pede quem leva — ou com a loja sem
  // nenhum entregador cadastrado (o servidor também deixa). Sem a leitura, não se oferece: o servidor recusaria.
  const podeSem =
    (aReceber.estado === 'pronto' && aReceber.dados.length === pedidos.length && !algumPede) ||
    (lista.estado === 'pronto' && lista.dados.length === 0);
  useEffect(() => {
    if (escolhido === 'sem' && !podeSem) setEscolhido(null);
  }, [escolhido, podeSem]);

  const nome = escolhido && escolhido !== 'sem' ? entregadores.find((e) => e.id === escolhido)?.nome ?? null : null;
  const numeroDe = (p: PedidoADespachar) => numeroDoPedido(porId.get(p.id) ?? { numero: p.numero, displayId: p.displayId });
  const titulo = varios ? `Despachar ${pedidos.length} pedidos · quem leva?` : `Despachar ${numeroDe(pedidos[0])} · quem leva?`;
  const levar = varios && nome && aReceber.estado === 'pronto' ? oQueLevar(aReceber.dados, nome) : null;

  const rotuloDoBotao = enviando
    ? 'Despachando…'
    : !escolhido
      ? 'Escolha quem leva'
      : escolhido === 'sem'
        ? varios
          ? `Despachar os ${pedidos.length} sem entregador`
          : 'Despachar sem entregador'
        : varios
          ? `Despachar os ${pedidos.length} com ${nome ?? 'o escolhido'}`
          : `Despachar com ${nome ?? 'o escolhido'}`;

  async function despachar() {
    if (!escolhido || enviando) return;
    setEnviando(true);
    setErro(null);
    try {
      const r = await api.despacharVarios(
        pedidos.map((p) => ({ id: p.id, de: p.status === 'confirmado' ? 'confirmado' : 'pronto' })),
        escolhido === 'sem' ? null : escolhido,
      );
      aoTerminar(r, nome);
    } catch (e) {
      // O pedido passou a ter algo a receber (o servidor confere de novo): o "sem entregador" sai e a conta é relida.
      if (e instanceof ApiError && e.code === 'QUEM_LEVA') {
        setEscolhido(null);
        lerOAReceber();
      }
      setErro(mensagemDe(e, 'Não deu para despachar. Tente de novo.'));
      setEnviando(false);
    }
  }

  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      fecharNoFundo={!enviando}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={enviando}>
            Cancelar
          </Button>
          <Button type="button" onClick={despachar} disabled={!escolhido || enviando}>
            {rotuloDoBotao}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        {/* O que cada pedido tem a receber na porta. */}
        {aReceber.estado === 'lendo' && <p className="text-muted-foreground">Lendo o que {varios ? 'os pedidos têm' : 'o pedido tem'} a receber…</p>}
        {aReceber.estado === 'erro' && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-secondary p-2.5" role="alert">
            <span className="min-w-0 flex-1">{aReceber.mensagem}</span>
            <Button type="button" variant="outline" size="sm" onClick={lerOAReceber}>
              Tentar de novo
            </Button>
          </div>
        )}
        {aReceber.estado === 'pronto' &&
          (varios ? (
            <ul className="space-y-1">
              {pedidos.map((p) => {
                const a = porId.get(p.id);
                return (
                  <li key={`ar-${p.id}`} className="break-words">
                    <b className="font-mono">{numeroDe(p)}</b> · {a ? fraseCurtaDoAReceber(a) : 'não está nesta loja'}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="break-words">{porId.get(pedidos[0].id) ? fraseDoAReceber(porId.get(pedidos[0].id)!) : 'Este pedido não está nesta loja.'}</p>
          ))}

        {/* O recado do cliente à entrega (F2b da Q9): antes de sair, para passar a quem for levar. */}
        {recados.length > 0 && (
          <div className="space-y-1.5" data-recados-no-quem-leva>
            <ul className="space-y-1.5" aria-label="Recados do cliente à entrega">
              {recados.map((r) => (
                <li key={`rec-${r.id}`}>
                  <RecadoDaEntrega recado={r} numero={varios ? numeroDe(pedidos.find((p) => p.id === r.pedidoId) ?? { id: r.pedidoId, status: '' }) : null} />
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Passe o recado a quem for levar. O &quot;Visto&quot; fica no Painel.</p>
          </div>
        )}

        {/* Quem leva: nada vem marcado. */}
        <fieldset aria-labelledby={legenda} className="space-y-1.5">
          <legend id={legenda} className="sr-only">
            Quem leva
          </legend>
          {lista.estado === 'lendo' && <p className="text-muted-foreground">Lendo os entregadores…</p>}
          {lista.estado === 'erro' && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-secondary p-2.5" role="alert">
              <span className="min-w-0 flex-1">{lista.mensagem}</span>
              <Button type="button" variant="outline" size="sm" onClick={lerEntregadores}>
                Tentar de novo
              </Button>
            </div>
          )}
          {lista.estado === 'pronto' && (
            <ul className="space-y-1.5">
              {entregadores.map((e) => (
                <li key={`ent-${e.id}`}>
                  <label
                    className={`flex cursor-pointer items-center gap-3 rounded-lg border p-2.5 focus-within:ring-2 focus-within:ring-ring ${
                      escolhido === e.id ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'
                    }`}
                  >
                    <input
                      type="radio"
                      name={grupo}
                      value={e.id}
                      checked={escolhido === e.id}
                      onChange={() => setEscolhido(e.id)}
                      disabled={enviando}
                      className="h-4 w-4 flex-none accent-primary"
                    />
                    <span className="min-w-0 flex-1">
                      <b className="block break-words">🛵 {e.nome}</b>
                      <small className="block text-xs text-muted-foreground">{fraseDoEntregador(e)}</small>
                    </span>
                  </label>
                </li>
              ))}
              {entregadores.length === 0 && <li className="text-muted-foreground">Nenhum entregador cadastrado.</li>}
              {podeSem && (
                <li>
                  <label
                    className={`flex cursor-pointer items-center gap-3 rounded-lg border p-2.5 focus-within:ring-2 focus-within:ring-ring ${
                      escolhido === 'sem' ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'
                    }`}
                  >
                    <input
                      type="radio"
                      name={grupo}
                      value="sem"
                      checked={escolhido === 'sem'}
                      onChange={() => setEscolhido('sem')}
                      disabled={enviando}
                      className="h-4 w-4 flex-none accent-primary"
                    />
                    <span className="min-w-0 flex-1">
                      <b className="block">Sem entregador (de fora)</b>
                      <small className="block text-xs text-muted-foreground">não entra no acerto de ninguém</small>
                    </span>
                  </label>
                </li>
              )}
              <li>
                <Link
                  href="/cadastros"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex flex-col rounded-lg border border-dashed border-border p-2.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <b>＋ Cadastrar entregador</b>
                  <small className="text-xs text-muted-foreground">
                    Abre Cadastros › Colaboradores noutra aba: cadastre com a função Entregador. A lista se atualiza quando você voltar.
                  </small>
                </Link>
              </li>
            </ul>
          )}
        </fieldset>

        {algumPede && (
          <p className="text-xs text-muted-foreground">
            {varios ? 'Os pedidos a receber só saem' : 'O pedido a receber só sai'} com quem leva: é por ele que o Regem soma o que
            cada entregador tem a apresentar no acerto.
          </p>
        )}
        {levar && <p className="rounded-lg bg-secondary p-2.5 font-medium">{levar}</p>}
        {erro && (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-foreground">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}
