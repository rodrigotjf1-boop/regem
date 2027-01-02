'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ACAO_KDS, type TemaKds } from '@/lib/kds-tema';
import { ehPausaDeCancelar } from '@/lib/pausa-de-cancelar';
import { ehPausaDoEndereco } from '@/lib/pausa-do-endereco';
import { ehPausaDoPagamento } from '@/lib/pausa-do-pagamento';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';
import { EtiquetaKds } from '@/components/kds/kds-cartao-pedido';
import { KdsLados } from '@/components/kds/kds-lados';
import { textoDasEscolhasNoItem } from '@/lib/escolha-no-item';
import { aReceberNoCartao, entregadorNoKds, kdsPerguntaQuemLeva, type EntregadorParaDespacho } from '@/lib/acerto-entregador';
import {
  acoesDoDespacho,
  agregarItens,
  despachoEsperaOCliente,
  dividirEmLados,
  etiquetasDoLugar,
  faixaTempo,
  horaNaLoja,
  identPedido,
  minutosDesde,
  rotuloDaEstacao,
  senhaDoCartao,
  travadoAgora,
  type LimitesTempo,
} from '@/lib/kds-fila';

// A hora no fuso da LOJA, não no do aparelho (KDS-R1-20).
const hmDe = (iso: string) => horaNaLoja(iso);

/* eslint-disable @typescript-eslint/no-explicit-any */

const MONO = 'JetBrains Mono, monospace';
const CLASSE_FAIXA = { ok: 't-ok', atencao: 't-warn', atrasado: 't-late' } as const;

// KDS DE DESPACHO (Cozinha em estações, entrega 2; decisão do dono em 21/10/2026): um cartão por PEDIDO, com o andamento
// de cada estação ("Chapa ✓ · Montagem · 2 min") e os itens de todas — a bebida e o molho já chegam aqui. "Despachar"
// (delivery) / "Pronto: chamar a senha" só com todas as estações prontas; com estação faltando, o gestor libera com a
// senha ("Despachar assim mesmo"). Depois, "Entregue". Mockup: `mockups/regem-kds-estacoes.html`, aba Despacho.
// A cor do cartão continua sendo só a do tempo (cabeçalho), como nos outros KDS.
//
// "QUEM LEVA?" (AE-8, `mockups/regem-acerto-entregador.html`): o cartão do pedido de entrega da loja mostra o que há a receber
// na porta e o troco a levar; o "Entregue ao entregador" pergunta quem leva (tocar no nome) e o pedido sai com ele pelo MESMO
// despacho do Painel. A loja sem entregador cadastrado entrega como sempre (só os cartões).

/** Quem leva, como o "Entregue ao entregador" manda ao servidor. */
export type QuemLevaNoKds = { entregadorId: string } | { semEntregador: true };

/** O que a ação respondeu: o erro (nada mudou) ou, no "Entregue" com quem leva, o que aconteceu com o pedido do canal. */
export interface ResultadoNoDespacho {
  erro: string | null;
  /** O código da recusa do servidor (`JA_TEM_QUEM_LEVA`…), quando houver. */
  code?: string | null;
  despacho?: { ok: boolean; jaFeito?: boolean; entregadorNome: string | null; code?: string | null; erro?: string } | null;
}

/** O que a página pede ao despacho: o Enter do modo teclado no "Entregue ao entregador" abre o mesmo "Quem leva?" do toque. */
export interface KdsDespachoUi {
  perguntarQuemLeva: (p: any) => void;
}

// "Quem leva o #284?" · "Quem leva a senha B-109?" — o artigo é do PEDIDO, nunca de quem leva.
function oPedido(p: any): string {
  const id = identPedido(p);
  if (id.startsWith('#')) return `o ${id}`;
  if (id.startsWith('Senha ')) return `a senha ${id.slice('Senha '.length)}`;
  return 'este pedido';
}

// Os botões do "Quem leva?" (o desenho do protótipo: nome grande à esquerda, a situação pequena à direita).
const BOTAO_QUEM =
  'flex min-h-[56px] w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 border-2 px-4 py-1.5 text-left text-[18px] font-extrabold disabled:cursor-not-allowed disabled:opacity-60';

type PropsDoDespacho = {
  pedidos: any[];
  limites: LimitesTempo;
  agoraMs: number;
  T: TemaKds;
  esc: number;
  carregando: boolean;
  /** A tela dividida: senhas pares à esquerda, ímpares à direita (`kds-lados.tsx`). */
  dividida?: boolean;
  onAcao: (p: any, acao: 'pronto' | 'entregue', senha?: string, quem?: QuemLevaNoKds) => Promise<ResultadoNoDespacho>;
  onDialogo?: (aberto: boolean) => void; // a página para o teclado da senha do KDS enquanto o diálogo está aberto
  /** Os entregadores do "Quem leva?" (sem ela, o "Entregue" só entrega os cartões, como antes). */
  lerEntregadores?: () => Promise<EntregadorParaDespacho[]>;
};

export const KdsDespacho = forwardRef<KdsDespachoUi, PropsDoDespacho>(function KdsDespacho(
  { pedidos, limites, agoraMs, T, esc, carregando, dividida = false, onAcao, onDialogo, lerEntregadores },
  ref,
) {
  const [msg, setMsg] = useState<{ texto: string; erro: boolean } | null>(null);
  const [ocupado, setOcupado] = useState('');
  const [liberar, setLiberar] = useState<any | null>(null); // pedido do "Despachar assim mesmo" (pede a senha)
  const [quemLeva, setQuemLeva] = useState<{ p: any; entregadores: EntregadorParaDespacho[] } | null>(null);
  const [senha, setSenha] = useState('');
  const campoSenha = useRef<HTMLInputElement | null>(null);
  const caixaQuemLeva = useRef<HTMLDivElement | null>(null);
  const senhaSemSalvar = useSenhaSemSalvar(); // nem preenchida nem guardada pelo navegador (aparelho compartilhado)
  const dialogoAberto = !!liberar || !!quemLeva;

  // Diálogo aberto: Esc fecha de qualquer lugar (o foco sai do diálogo quando o botão fica "Liberando…"), e a página
  // sabe que o teclado é dele — sem isso, o número digitado ia para a senha do KDS, atrás do diálogo.
  useEffect(() => {
    onDialogo?.(dialogoAberto);
    if (!dialogoAberto) return;
    const tecla = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setLiberar(null);
      setQuemLeva(null);
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [dialogoAberto, onDialogo]);
  useEffect(() => () => onDialogo?.(false), [onDialogo]);

  async function agir(p: any, acao: 'pronto' | 'entregue', senhaGestor?: string, quem?: QuemLevaNoKds) {
    setOcupado(p.comandaId);
    setMsg(null);
    const r = await onAcao(p, acao, senhaGestor, quem);
    setOcupado('');
    if (r.erro) {
      setMsg({ texto: r.erro, erro: true });
      // Alguém leu o QR do pedido com o "Quem leva?" aberto (a reserva da fila): a fila relida não pergunta mais — o diálogo fecha
      // e o motivo fica no topo ("Jonas leu o QR deste pedido e vai levá-lo.").
      if (r.code === 'JA_TEM_QUEM_LEVA') setQuemLeva(null);
      if (senhaGestor !== undefined) {
        // Senha recusada: o foco volta ao campo, pronta para digitar de novo.
        setSenha('');
        setTimeout(() => campoSenha.current?.focus(), 0);
      }
      return r.erro;
    }
    setLiberar(null);
    setQuemLeva(null);
    setSenha('');
    const d = r.despacho;
    if (d && !d.ok) {
      // Os cartões saíram do despacho, mas o pedido não saiu com quem leva (o QR chegou antes): o motivo, para o Painel.
      setMsg({ texto: `${identPedido(p)}: ${d.erro || 'o pedido não saiu com quem leva. Despache pelo Painel.'}`, erro: true });
    } else if (d?.ok && d.entregadorNome) {
      setMsg({ texto: `${identPedido(p)}: saiu com ${d.entregadorNome}.`, erro: false });
    } else {
      setMsg({ texto: `${identPedido(p)}: ${acao === 'entregue' ? 'entregue' : p.origem === 'delivery' ? 'despachado' : 'pronto'}.`, erro: false });
    }
    return null;
  }

  // "Entregue ao entregador" do pedido de entrega da loja: quem leva? A loja sem entregador cadastrado entrega como sempre.
  // Nada vem marcado: o toque no nome é a escolha (AE-8).
  async function perguntarQuemLeva(p: any) {
    if (!lerEntregadores) return void agir(p, 'entregue');
    setOcupado(p.comandaId);
    setMsg(null);
    try {
      const lista = await lerEntregadores();
      setOcupado('');
      if (!lista.length) return void agir(p, 'entregue');
      setQuemLeva({ p, entregadores: lista });
    } catch (e: any) {
      setOcupado('');
      setMsg({ texto: `${identPedido(p)}: ${e?.message || 'não consegui ler os entregadores. Tente de novo.'}`, erro: true });
    }
  }
  useImperativeHandle(ref, () => ({ perguntarQuemLeva: (p: any) => void perguntarQuemLeva(p) }));

  // O diálogo abre com o foco nele (o teclado anda pelos nomes com Tab), nunca num nome: nada vem marcado.
  useEffect(() => {
    if (quemLeva) caixaQuemLeva.current?.focus({ preventScroll: true });
  }, [quemLeva]);

  if (!carregando && pedidos.length === 0) {
    return (
      <div className="border border-dashed px-6 py-14 text-center text-sm" style={{ borderColor: T.border, color: T.muted }}>
        Nenhum pedido no despacho. Os pedidos aparecem aqui assim que entram, com o andamento de cada estação.
      </div>
    );
  }

  // Os cartões: a tela inteira desenha uma grade; a dividida, uma em cada metade.
  const grade = (daGrade: any[]) => (
    <div className="grid" style={{ gap: 4, gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${Math.round(300 * esc)}px), 1fr))` }}>
      {daGrade.map((p) => {
        const min = minutosDesde(p.criadoEm, agoraMs);
        const cancelado = p.situacao === 'cancelado';
        const { principal, forcar } = acoesDoDespacho(p);
        // CLIENTE ALTERANDO (mig 517): o pedido inteiro espera — "Despachar"/"Chamar a senha", o "assim mesmo" e o "Entregue"
        // param (o servidor também recusa). O pedido que já saiu da loja vem sem a trava.
        const travado = !cancelado && travadoAgora(p, agoraMs);
        // C12: a pausa do cancelamento pedido pelo cliente — "Cliente quer cancelar", sem a hora (prazo técnico).
        const pausaDeCancelar = travado && ehPausaDeCancelar(p.travaQuer);
        const pausaDoEndereco = travado && ehPausaDoEndereco(p.travaQuer);
        // TR-9: o cliente está pagando no Pix — não sai da loja até o pagamento cair (a retirada ainda chama a senha).
        const pausaDoPagamento = travado && ehPausaDoPagamento(p.travaQuer);
        const segura = !cancelado && despachoEsperaOCliente(p, principal?.acao, agoraMs);
        const itens = agregarItens(p.itens ?? []);
        const fs = (px: number) => Math.round(px * esc);
        // Versão 2 (onda 2 da auditoria, 11/11/2026): o cartão é neutro e a cor do tempo fica só no selo; a senha quebra
        // a linha em vez de ser cortada (L9). Desde 20/12/2026 (pedido do dono), sem a palavra "Senha": o número grande e,
        // embaixo, de onde o pedido é ("Delivery", "iFood #4821"), como no cartão das estações.
        const faixa = cancelado ? 't-off' : CLASSE_FAIXA[faixaTempo(min, limites)];
        const lugar = etiquetasDoLugar(p);
        return (
          <article key={p.comandaId} aria-label={identPedido(p)} className={`k-card ${faixa}${cancelado ? ' cancelado' : ''}`}>
            <header className="k-cab">
              <span className="k-ident" style={{ fontSize: fs(34) }}>
                {senhaDoCartao(p)}
              </span>
              <span className="k-tempo">{cancelado ? 'Cancelado' : <>{min}<small>min</small></>}</span>
              {lugar.length > 0 && (
                <span className="k-sub">
                  {lugar.map((e) => (
                    <EtiquetaKds key={e.texto} tipo={e.cheia ? 'cheia' : undefined}>
                      {e.texto}
                    </EtiquetaKds>
                  ))}
                </span>
              )}
            </header>

            {travado && (
              <div className="k-alt k-trava" role="status" data-kds-trava data-kds-trava-cancelar={pausaDeCancelar ? '' : undefined} data-kds-trava-pagamento={pausaDoPagamento ? '' : undefined}>
                <span className="ex" aria-hidden="true">
                  ⏸
                </span>
                <span className="tx">
                  <b>
                    {pausaDeCancelar
                      ? 'Cliente quer cancelar'
                      : pausaDoEndereco
                        ? 'Conferir o endereço'
                        : pausaDoPagamento
                          ? 'Cliente pagando no Pix'
                          : 'Cliente alterando'}
                  </b>
                  {!pausaDeCancelar && <span>até {hmDe(p.travadoAte)}</span>}
                  <small>
                    {pausaDeCancelar
                      ? 'Segure o pedido: a equipe está vendo com o cliente.'
                      : pausaDoEndereco
                        ? 'Parece fora da área de entrega. Segure o pedido: a equipe está conferindo.'
                        : pausaDoPagamento
                          ? segura
                            ? 'Segure o pedido: espere o pagamento cair.'
                            : 'Pode chamar a senha. Só entregue depois que o pagamento cair.'
                          : 'Segure o pedido: não despache.'}
                  </small>
                </span>
              </div>
            )}
            <div className="flex flex-1 flex-col gap-2 px-3 py-2">
              {travado && p.travaQuer && !pausaDeCancelar && !pausaDoEndereco && !pausaDoPagamento && (
                <p className="font-bold" style={{ fontSize: fs(15) }} data-kds-trava-quer>
                  O cliente quer: {p.travaQuer}
                </p>
              )}
              {p.estacoes?.length > 0 && (
                <ul aria-label="Andamento das estações" className="flex flex-wrap gap-1">
                  {p.estacoes.map((e: any) => (
                    <li
                      key={e.kds}
                      className="border px-2 py-0.5 font-semibold"
                      style={{
                        fontSize: fs(13),
                        borderColor: T.border,
                        background: e.estado === 'feito' ? T.panel : T.panel2,
                        color: e.estado === 'feito' ? T.feito : T.text,
                      }}
                    >
                      {rotuloDaEstacao(e, agoraMs)}
                    </li>
                  ))}
                </ul>
              )}

              <ul className="grid gap-0.5" style={{ fontSize: fs(16) }}>
                {itens.map((it: any, i: number) => (
                  <li key={`${it.descricao}-${i}`} className="break-words" style={{ textDecoration: cancelado ? 'line-through' : undefined }}>
                    <span className="font-bold tabular-nums" style={{ fontFamily: MONO }}>{Number(it.quantidade)}×</span> {it.descricao}
                    {/* adicionais e observação em CAIXA ALTA (pedido do dono, 16/11/2026), em vermelho e negrito (04/12/2026), como
                        no cartão das estações */}
                    {it.complementosTexto ? <span className="font-extrabold uppercase" style={{ color: T.destaque }}> · {textoDasEscolhasNoItem(it.complementosTexto, it.quantidade)}</span> : null}
                    {it.observacao ? <span className="block font-extrabold uppercase" style={{ color: T.destaque, fontSize: fs(14) }}>Obs.: {it.observacao}</span> : null}
                  </li>
                ))}
              </ul>

              {p.alterado && !cancelado && (
                <p className="font-bold uppercase tracking-wider" style={{ fontSize: fs(12), color: T.text }}>Alterado depois de entrar</p>
              )}
              {/* "Cheguei" na retirada (mig 354): o cliente já está na loja, e onde. */}
              {p.chegada && !cancelado && (
                <p className="font-bold" style={{ fontSize: fs(14) }}>
                  🙋 cliente chegou
                  {p.chegada.onde === 'balcao' ? ' · no balcão' : p.chegada.onde === 'porta' ? ' · na porta' : ''}
                  {p.chegada.obs ? `${p.chegada.onde === 'porta' ? ':' : ' ·'} ${p.chegada.obs}` : ''}
                </p>
              )}
              {p.logistica?.status === 130 && (
                <p className="font-semibold" style={{ fontSize: fs(14) }}>🛵 entregador da 99 chegou</p>
              )}
              {/* AE-8: o que o entregador recebe na porta e o troco a levar (a mesma conta do Painel, no servidor). */}
              {p.entrega && !cancelado && (
                <p className="font-semibold" style={{ fontSize: fs(15) }} data-kds-a-receber>
                  {aReceberNoCartao(p.entrega)}
                </p>
              )}
              {p.situacao === 'preparando' && p.falta?.length > 0 && (
                <p className="font-bold" style={{ fontSize: fs(15) }}>Falta: {p.falta.join(', ')}</p>
              )}
              {p.situacao === 'pronto' && (
                <p className="font-semibold" style={{ fontSize: fs(14), color: T.muted }}>
                  {p.origem === 'delivery' ? 'Pronto para o entregador.' : 'Pronto: chame a senha no balcão.'}
                </p>
              )}
              {cancelado && (
                <p className="font-bold" style={{ fontSize: fs(15), color: T.erro }}>Cancelado: não ponha na sacola.</p>
              )}
            </div>

            {principal && (
              <div className="flex flex-wrap gap-1 border-t p-2" style={{ borderColor: T.border }}>
                <button
                  type="button"
                  disabled={segura || !principal.liberada || ocupado === p.comandaId}
                  onClick={() => (principal.acao === 'entregue' && kdsPerguntaQuemLeva(p) ? perguntarQuemLeva(p) : agir(p, principal.acao))}
                  // Largura mínima: no cartão estreito o botão do gestor desce para a linha de baixo, em vez de espremer
                  // "Pronto: chamar a senha" em três linhas (visto na tela de verdade).
                  className="min-h-[48px] min-w-[12rem] flex-1 px-3 font-extrabold disabled:cursor-not-allowed"
                  style={{
                    fontSize: fs(16),
                    background: principal.liberada && !segura ? ACAO_KDS.fundo : T.panel2,
                    color: principal.liberada && !segura ? ACAO_KDS.texto : T.muted,
                  }}
                  title={
                    segura
                      ? pausaDeCancelar
                        ? 'O cliente quer cancelar este pedido'
                        : pausaDoEndereco
                          ? 'A equipe está conferindo o endereço deste pedido'
                          : pausaDoPagamento
                            ? 'O cliente está pagando este pedido no Pix'
                            : 'O cliente está alterando este pedido'
                      : principal.liberada
                        ? undefined
                        : 'Libera quando todas as estações terminarem'
                  }
                  data-kds-espera-cliente={segura ? '' : undefined}
                >
                  {segura ? (pausaDeCancelar || pausaDoEndereco ? 'Aguarde a equipe' : pausaDoPagamento ? 'Aguarde o pagamento' : 'Aguarde o cliente') : ocupado === p.comandaId ? 'Aguarde…' : principal.rotulo}
                </button>
                {forcar && !segura && (
                  <button
                    type="button"
                    onClick={() => {
                      setLiberar(p);
                      setSenha('');
                      setMsg(null);
                    }}
                    className="min-h-[48px] min-w-[12rem] flex-1 border px-3 font-bold"
                    style={{ fontSize: fs(14), borderColor: T.border, background: T.panel, color: T.text }}
                  >
                    {p.origem === 'delivery' ? 'Despachar' : 'Chamar'} assim mesmo (gestor)
                  </button>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
  const [pares, impares] = dividida ? dividirEmLados(pedidos) : [[], []];

  return (
    <section aria-label="Pedidos no despacho" className={dividida ? 'k-desp-dividida' : undefined}>
      <p role="status" className="mb-2 min-h-[20px] text-[14px] font-semibold" style={{ color: msg?.erro ? T.erro : T.feito }}>
        {msg?.texto ?? ''}
      </p>
      {dividida ? (
        <KdsLados par={{ quantos: pares.length, corpo: grade(pares) }} impar={{ quantos: impares.length, corpo: grade(impares) }} />
      ) : (
        grade(pedidos)
      )}

      {liberar && (
        <div className="fixed inset-0 z-40 grid place-items-center px-4" style={{ background: 'rgba(15, 34, 48, 0.45)' }} onClick={() => setLiberar(null)}>
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="kds-liberar-titulo"
            className="w-full max-w-[420px] border p-4"
            style={{ background: T.panel, borderColor: T.border, color: T.text }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void agir(liberar, 'pronto', senha);
            }}
          >
            <h2 id="kds-liberar-titulo" className="text-[18px] font-extrabold" style={{ fontFamily: 'Archivo, sans-serif' }}>
              {liberar.origem === 'delivery' ? 'Despachar' : 'Chamar a senha de'} {identPedido(liberar)} sem todas as estações?
            </h2>
            <p className="mt-1 text-[14px]" style={{ color: T.muted }}>
              Falta: {(liberar.falta ?? []).join(', ') || 'uma estação'}. O cartão sai das estações que faltam, e a liberação fica no
              histórico com o nome de quem autorizou.
            </p>
            <label className="mt-3 block text-[14px] font-bold" htmlFor="kds-senha-gestor">
              Senha de quem libera (presidente, gerente ou supervisão)
            </label>
            {/* O aparelho da cozinha é compartilhado: o navegador não preenche (V54) nem oferece guardar esta senha — o
                campo é texto com a máscara de pontos (`useSenhaSemSalvar`); `new-password` só impedia preencher. */}
            <input
              ref={campoSenha}
              id="kds-senha-gestor"
              {...senhaSemSalvar}
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              autoFocus
              className="mt-1 min-h-[44px] w-full border px-3 text-[15px]"
              style={{ borderColor: T.border, background: T.panel2, color: T.text }}
            />
            {msg?.erro && (
              <p role="alert" className="mt-2 text-[14px] font-semibold" style={{ color: T.erro }}>
                {msg.texto}
              </p>
            )}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setLiberar(null)} className="min-h-[44px] border px-4 text-[14px] font-bold" style={{ borderColor: T.border, background: T.panel, color: T.text }}>
                Voltar
              </button>
              <button
                type="submit"
                disabled={!senha || ocupado === liberar.comandaId}
                className="min-h-[44px] px-4 text-[14px] font-extrabold disabled:opacity-60"
                style={{ background: ACAO_KDS.fundo, color: ACAO_KDS.texto }}
              >
                {ocupado === liberar.comandaId ? 'Liberando…' : 'Liberar com a senha'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* "QUEM LEVA?" (AE-8): tocar no nome despacha o pedido com ele; o pedido pago também pode sair sem entregador. */}
      {quemLeva && (
        <div
          className="fixed inset-0 z-40 grid place-items-center px-4"
          style={{ background: 'rgba(15, 34, 48, 0.45)' }}
          onClick={() => {
            if (ocupado !== quemLeva.p.comandaId) setQuemLeva(null);
          }}
        >
          <div
            ref={caixaQuemLeva}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="kds-quem-leva-titulo"
            aria-describedby="kds-quem-leva-dica"
            className="max-h-[calc(100dvh-2rem)] w-full max-w-[420px] overflow-y-auto border-2 p-4 outline-none"
            style={{ background: T.panel, borderColor: T.text, color: T.text }}
            onClick={(e) => e.stopPropagation()}
            data-kds-quem-leva
          >
            <h2 id="kds-quem-leva-titulo" className="break-words text-[22px] font-extrabold" style={{ fontFamily: 'Archivo, sans-serif' }}>
              Quem leva {oPedido(quemLeva.p)}?
            </h2>
            <p id="kds-quem-leva-dica" className="mt-1 text-[15px]" style={{ color: T.muted }}>
              {quemLeva.p.entrega?.pedeQuemLeva ? 'Toque no nome. O pedido a receber só sai com quem leva.' : 'Toque no nome.'}
            </p>
            <ul className="mt-3 grid gap-2">
              {/* Ao MEI prestador o pedido é oferecido, e o KDS não oferece: o nome aparece desligado, com onde oferecer. */}
              {quemLeva.entregadores.map((e) => (
                <li key={e.id}>
                  <button
                    type="button"
                    disabled={e.vinculo === 'mei' || ocupado === quemLeva.p.comandaId}
                    onClick={() => void agir(quemLeva.p, 'entregue', undefined, { entregadorId: e.id })}
                    className={BOTAO_QUEM}
                    style={{
                      fontFamily: 'Archivo, sans-serif',
                      borderColor: T.border,
                      background: T.panel,
                      color: e.vinculo === 'mei' ? T.muted : T.text,
                      // O motivo tem de ser lido: o desligado do MEI é a borda tracejada e a cor, sem o texto apagado.
                      ...(e.vinculo === 'mei' ? { borderStyle: 'dashed', opacity: 1 } : {}),
                    }}
                  >
                    <span className="min-w-0 break-words">{e.nome}</span>
                    <small className="text-[13px] font-semibold" style={{ fontFamily: 'Figtree, sans-serif', color: T.muted }}>
                      {e.vinculo === 'mei' ? 'MEI prestador · ofereça pelo Painel' : entregadorNoKds(e)}
                    </small>
                  </button>
                </li>
              ))}
              {!quemLeva.p.entrega?.pedeQuemLeva && (
                <li>
                  <button
                    type="button"
                    disabled={ocupado === quemLeva.p.comandaId}
                    onClick={() => void agir(quemLeva.p, 'entregue', undefined, { semEntregador: true })}
                    className={BOTAO_QUEM}
                    style={{ fontFamily: 'Archivo, sans-serif', borderColor: T.border, background: T.panel, color: T.text }}
                    data-kds-sem-entregador
                  >
                    <span className="min-w-0 break-words">Sem entregador (de fora)</span>
                    <small className="text-[13px] font-semibold" style={{ fontFamily: 'Figtree, sans-serif', color: T.muted }}>
                      não entra no acerto de ninguém
                    </small>
                  </button>
                </li>
              )}
            </ul>
            {msg?.erro && (
              <p role="alert" className="mt-2 text-[14px] font-semibold" style={{ color: T.erro }}>
                {msg.texto}
              </p>
            )}
            <button
              type="button"
              onClick={() => setQuemLeva(null)}
              disabled={ocupado === quemLeva.p.comandaId}
              className="mt-2 min-h-[56px] w-full border-2 px-4 text-[15px] font-bold disabled:cursor-not-allowed"
              style={{ borderColor: T.border, background: T.panel, color: T.muted }}
            >
              {ocupado === quemLeva.p.comandaId ? 'Aguarde…' : 'Cancelar'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
});
