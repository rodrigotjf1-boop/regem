'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { api, getCategoria } from '@/lib/api';
import { toast } from '@/lib/toast';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Gaveta } from '@/components/ui/sobreposto';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { AcertoReceberDialogo } from './acerto-receber-dialogo';
import { AcertoResultadoDialogo } from './acerto-resultado-dialogo';
import { AcertoPassarDialogo } from './acerto-passar-dialogo';
import {
  andamentoDaComanda,
  apresentarDaComanda,
  brl,
  clienteDaComanda,
  detalheDaForma,
  formaDoAcerto,
  fraseDaDesmarcada,
  fraseDosPagos,
  MOTIVO_DE_CONFERIR,
  numeroDoPedido,
  pagamentoDaComanda,
  quantidadeDaForma,
  rodapeDoAcerto,
  saidaSemNinguem,
  somarComandas,
  type AcertoDoEntregador,
  type ComandaDoAcerto,
  type RespostaDoRecebimento,
} from '@/lib/acerto-entregador';

// A GAVETA DO ACERTO DO ENTREGADOR (AE-1 a AE-9 — `mockups/regem-acerto-entregador.html`, vista "Acerto do entregador"). Abre
// em Delivery › Entregadores (Fechamento e pagamento › "Receber", já no entregador da linha) e em Delivery › Painel ("🧾 Receber
// do entregador", com o seletor). Mostra o que ele tem a apresentar, por forma e comanda a comanda; as comandas abrem DESMARCADAS
// (a pessoa marca cada uma ao conferir a via — o posicionamento do dono) e as marcadas são recebidas de uma vez. A diferença vai
// pelo "Conferir esta" (o Finalizar de hoje, pedido a pedido). O pago online não entra: finaliza sozinho 30 minutos depois de
// entregue (AE-14). As marcas e os códigos digitados voltam pelo id quando a lista se relê — a marca, só na mesma versão (V64).

type Estado = 'escolhendo' | 'lendo' | 'erro' | 'pronto' | 'ninguem';
type Pagos = AcertoDoEntregador['pagosComEle'];

const H3 = 'text-sm font-semibold';
const LINHA_DE_ACAO = 'flex flex-wrap items-end gap-2 pt-1';

export function AcertoGaveta({
  entregadorId,
  comSeletor,
  aoFechar,
  aoConferir,
  aoMudar,
}: {
  /** O entregador da linha do fechamento; sem ele, a gaveta abre no primeiro com comandas (o Painel). */
  entregadorId: string | null;
  /** O seletor de entregador no topo (o Painel). */
  comSeletor: boolean;
  aoFechar: () => void;
  /** "Conferir esta" / "Conferir a #N": a conferência de hoje (o Finalizar do Painel), pedido a pedido. */
  aoConferir: (pedidoId: string) => void;
  /** Recebeu ou passou uma comanda: quem abriu relê o que mostra. */
  aoMudar?: () => void;
}) {
  const base = useId();
  const selId = useId();
  const ler = useRef(soAMaisNova()).current;
  const [escolhido, setEscolhido] = useState<string | null>(entregadorId);
  const [nomeEscolhido, setNomeEscolhido] = useState<string | null>(null);
  const [estado, setEstado] = useState<Estado>(entregadorId ? 'lendo' : 'escolhendo');
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<AcertoDoEntregador | null>(null);
  const [seletor, setSeletor] = useState<AcertoDoEntregador['entregadores']>([]);
  /** pedidoId → a versão que a pessoa marcou (mudou a versão, a marca cai: a comanda é outra). */
  const [marcadas, setMarcadas] = useState<Map<string, string>>(new Map());
  /** As que a pessoa já marcou alguma vez (desde o "Desmarcar todas"): desmarcada com outras marcadas, a linha diz que fica no
   *  débito (o dinheiro dela não veio); a que nunca foi marcada segue com o "Apresentar …". */
  const [jaMarcadas, setJaMarcadas] = useState<Set<string>>(new Set());
  const [codigos, setCodigos] = useState<Record<string, string>>({});
  const [conferindo, setConferindo] = useState(false);
  const [resultado, setResultado] = useState<{ resposta: RespostaDoRecebimento; nome: string; pagos: Pagos } | null>(null);
  const [passar, setPassar] = useState<{ comanda: ComandaDoAcerto; de: string | null } | null>(null);
  const [trocando, setTrocando] = useState<string | null>(null);
  const [presidente, setPresidente] = useState(false);
  useEffect(() => setPresidente(getCategoria() === 'presidente'), []);

  const lerAcerto = useCallback(
    (id: string, mesmo: boolean) => {
      if (!mesmo) setEstado('lendo');
      setErro(null);
      return ler(
        () => api.acertoDoEntregador(id),
        (d) => {
          setDados(d);
          setSeletor(Array.isArray(d.entregadores) ? d.entregadores : []);
          setNomeEscolhido(d.entregador?.nome ?? null);
          // As marcas e os códigos voltam pelo id (V64); trocar de entregador começa do zero.
          setMarcadas((m) => {
            const x = new Map<string, string>();
            if (mesmo) for (const c of d.comandas) if (!c.aConferir && m.get(c.pedidoId) === c.versao) x.set(c.pedidoId, c.versao);
            return x;
          });
          setJaMarcadas((s) => {
            const x = new Set<string>();
            if (mesmo) for (const c of d.comandas) if (!c.aConferir && s.has(c.pedidoId)) x.add(c.pedidoId);
            return x;
          });
          setCodigos((cs) => {
            const x: Record<string, string> = {};
            if (mesmo) for (const c of d.comandas) if (cs[c.pedidoId]) x[c.pedidoId] = cs[c.pedidoId];
            return x;
          });
          setEstado('pronto');
        },
        (e) => {
          setErro(e instanceof Error && e.message ? e.message : null);
          setEstado('erro');
        },
      );
    },
    [ler],
  );

  /** Sem entregador escolhido: o primeiro com comandas em aberto; sem nenhum, o primeiro cadastrado. */
  const comecar = useCallback(() => {
    setEstado('escolhendo');
    setErro(null);
    void ler(
      async () => {
        const r = await api.acertoResumo();
        const comComandas = (r?.entregadores ?? []).find((e) => e.comandas > 0);
        if (comComandas) return { id: comComandas.id, nome: comComandas.nome };
        const todos = await api.entregadoresParaDespacho();
        const um = Array.isArray(todos) ? todos[0] : null;
        return um ? { id: um.id, nome: um.nome } : null;
      },
      (e) => {
        if (!e) {
          setEstado('ninguem');
          return;
        }
        setEscolhido(e.id);
        setNomeEscolhido(e.nome);
        void lerAcerto(e.id, false);
      },
      (e) => {
        setErro(e instanceof Error && e.message ? e.message : null);
        setEstado('erro');
      },
    );
  }, [ler, lerAcerto]);

  useEffect(() => {
    if (entregadorId) void lerAcerto(entregadorId, false);
    else comecar();
    // Só ao abrir: a gaveta nasce de novo a cada abertura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reler = () => {
    if (escolhido) void lerAcerto(escolhido, true);
    else comecar();
  };

  const escolher = (id: string) => {
    if (id === escolhido) return;
    setEscolhido(id);
    setNomeEscolhido(seletor.find((e) => e.id === id)?.nome ?? null);
    setDados(null);
    void lerAcerto(id, false);
  };

  const nome = nomeEscolhido || dados?.entregador?.nome || 'o entregador';
  const comandas = dados?.comandas ?? [];
  const marcaveis = comandas.filter((c) => !c.aConferir);
  const aConferir = comandas.filter((c) => c.aConferir);
  const marcadasLista = marcaveis.filter((c) => marcadas.get(c.pedidoId) === c.versao);
  const desmarcadas = marcaveis.filter((c) => marcadas.get(c.pedidoId) !== c.versao);
  const parcial = marcadasLista.length > 0;
  const somaMarcadas = somarComandas(marcadasLista);
  // Nada marcado: o que ele tem a apresentar (o total do servidor). Algo marcado: a soma das marcadas e o que fica de fora.
  const soma = dados ? (parcial ? somaMarcadas : dados.soma) : null;
  const foraDaSoma = parcial ? [...desmarcadas, ...aConferir] : [];
  const ocupado = conferindo || !!trocando;
  const n = marcadasLista.length;

  const alternar = (c: ComandaDoAcerto) => {
    setMarcadas((m) => {
      const x = new Map(m);
      if (x.get(c.pedidoId) === c.versao) x.delete(c.pedidoId);
      else x.set(c.pedidoId, c.versao);
      return x;
    });
    // Marcar põe na lista; desmarcar a mantém (só se desmarca o que já foi marcado).
    setJaMarcadas((s) => new Set(s).add(c.pedidoId));
  };
  const marcarTodas = () => {
    setMarcadas(new Map(marcaveis.map((c) => [c.pedidoId, c.versao])));
    setJaMarcadas(new Set(marcaveis.map((c) => c.pedidoId)));
  };
  // "Desmarcar todas" recomeça a conferência: nenhuma linha diz "Desmarcada".
  const desmarcarTodas = () => {
    setMarcadas(new Map());
    setJaMarcadas(new Set());
  };

  async function eDeste(c: ComandaDoAcerto) {
    if (!escolhido || trocando) return;
    setTrocando(c.pedidoId);
    try {
      const r = await api.trocarEntregadorDelivery(c.pedidoId, { entregadorId: escolhido, de: null });
      toast.success(`${numeroDoPedido(c)} entrou no acerto de ${r?.entregadorNome || nome}.`);
      aoMudar?.();
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : `Não deu para passar ${numeroDoPedido(c)} agora. Tente de novo.`);
    } finally {
      setTrocando(null);
      reler();
    }
  }

  const titulo = estado === 'ninguem' || (!nomeEscolhido && !dados) ? 'Acerto do entregador' : `Acerto do entregador · 🛵 ${nome}`;

  const rodape =
    estado === 'pronto' && comandas.length > 0 ? (
      marcaveis.length ? (
        <>
          <span className="mr-auto min-w-0 flex-1 basis-48 self-center text-xs text-muted-foreground">
            {rodapeDoAcerto(n, desmarcadas, nome)}
          </span>
          <Button type="button" onClick={() => setConferindo(true)} disabled={!n || ocupado}>
            {n ? `Receber ${n === 1 ? '1 comanda' : `${n} comandas`} · ${brl(somaMarcadas.total.apresentar)}` : 'Marque as comandas que vieram'}
          </Button>
        </>
      ) : (
        <span className="mr-auto self-center text-xs text-muted-foreground">
          As comandas de {nome} vão pelo &quot;Conferir esta&quot;, uma a uma.
        </span>
      )
    ) : undefined;

  return (
    <>
      <Gaveta titulo={titulo} aoFechar={aoFechar} rodape={rodape} media>
        <div className="space-y-4 text-sm">
          {estado === 'pronto' && comandas.length > 0 && (
            <span className="inline-block rounded-full border border-warn/40 bg-warn/10 px-2.5 py-0.5 text-xs font-semibold text-foreground">
              {comandas.length === 1 ? '1 comanda em aberto' : `${comandas.length} comandas em aberto`}
            </span>
          )}

          {comSeletor && seletor.length > 0 && (
            <div className="space-y-1.5">
              <h3 id={selId} className={H3}>
                Entregador
              </h3>
              <div role="group" aria-labelledby={selId} className="flex flex-wrap gap-2">
                {seletor.map((e) => (
                  <button
                    key={`sel-${e.id}`}
                    type="button"
                    aria-pressed={e.id === escolhido}
                    onClick={() => escolher(e.id)}
                    disabled={ocupado}
                    className={`min-h-11 rounded-full border px-3 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 ${
                      e.id === escolhido ? 'border-primary bg-primary/15 font-semibold' : 'border-border hover:bg-muted'
                    }`}
                  >
                    {e.nome || 'Entregador'}{' '}
                    <small className="text-xs font-normal text-muted-foreground">
                      · {e.comandas ? `${e.comandas} · ${brl(e.apresentar)}` : 'nada'}
                    </small>
                  </button>
                ))}
              </div>
            </div>
          )}

          {(estado === 'escolhendo' || estado === 'lendo') && (
            <div role="status" className="space-y-2">
              <p className="text-muted-foreground">{nomeEscolhido ? `Lendo as comandas de ${nomeEscolhido}…` : 'Lendo as comandas…'}</p>
              <div aria-hidden="true" className="space-y-2">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-11/12" />
                <Skeleton className="h-4 w-3/5" />
                <Skeleton className="h-4 w-5/6" />
              </div>
            </div>
          )}

          {estado === 'erro' && (
            <div className="space-y-2">
              <div role="alert" className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-foreground">
                <p className="font-semibold">Não deu para ler as comandas{nomeEscolhido ? ` de ${nomeEscolhido}` : ''} agora.</p>
                <p>
                  {erro ?? 'A conexão com o servidor falhou.'} O &quot;Finalizar&quot; do Painel, pedido a pedido, continua funcionando.
                </p>
              </div>
              <Button type="button" variant="outline" onClick={reler}>
                Tentar de novo
              </Button>
            </div>
          )}

          {estado === 'ninguem' && (
            <div className="space-y-2 rounded-lg border border-dashed border-border p-4 text-center">
              <p className="font-semibold">Nenhum entregador cadastrado.</p>
              <p className="text-muted-foreground">Cadastre em Cadastros › Colaboradores, com a função Entregador.</p>
              <Link
                href="/cadastros"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center rounded-md border border-border px-3 font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                ＋ Cadastrar entregador
              </Link>
            </div>
          )}

          {estado === 'pronto' && dados && (
            <>
              {!dados.caixaAberto && comandas.length > 0 && (
                <div role="note" className="space-y-0.5 rounded-lg border border-warn/40 bg-warn/10 p-3 text-foreground">
                  <p className="font-semibold">O caixa de entregas está fechado.</p>
                  <p>Abra o caixa de entregas para receber: até lá, nada é recebido.</p>
                </div>
              )}
              {dados.incompleto && (
                <div role="note" className="space-y-0.5 rounded-lg border border-warn/40 bg-warn/10 p-3 text-foreground">
                  <p className="font-semibold">A lista pode estar incompleta.</p>
                  <p>Há mais pedidos em rota do que a tela lê de uma vez. Receba estas e abra o acerto de novo.</p>
                </div>
              )}

              {comandas.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-4 text-center">
                  <p className="font-semibold">Nada em aberto com {nome} ✓</p>
                  <p className="text-muted-foreground">Todas as comandas de {nome} foram recebidas. O pagamento conta todas as entregas.</p>
                </div>
              ) : (
                soma && (
                  <div className="space-y-1.5">
                    <h3 className={H3}>O que {nome} tem a apresentar</h3>
                    <ul className="rounded-lg border border-border">
                      {soma.formas.map((f) => {
                        const det = detalheDaForma(f);
                        return (
                          <li
                            key={`forma-${f.grupo}`}
                            className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-border px-3 py-2 last:border-0"
                          >
                            <span className="min-w-0 font-semibold">
                              {formaDoAcerto(f.grupo, f.rotulo)}{' '}
                              <span className="text-xs font-normal text-muted-foreground">{quantidadeDaForma(f)}</span>
                            </span>
                            <span className="whitespace-nowrap font-mono font-semibold">{brl(f.apresentar)}</span>
                            {det && <span className="w-full break-words text-xs text-muted-foreground">{det}</span>}
                          </li>
                        );
                      })}
                      <li className="flex flex-wrap items-baseline justify-between gap-x-3 bg-secondary px-3 py-2">
                        <span className="font-semibold">
                          {foraDaSoma.length ? 'Marcadas para receber' : 'Total a apresentar'}{' '}
                          <span className="text-xs font-normal text-muted-foreground">
                            {soma.total.comandas === 1 ? '1 comanda' : `${soma.total.comandas} comandas`}
                          </span>
                        </span>
                        <span className="whitespace-nowrap font-mono font-bold">{brl(soma.total.apresentar)}</span>
                      </li>
                      {foraDaSoma.map((c) => (
                        <li
                          key={`fora-${c.pedidoId}`}
                          className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-border px-3 py-1.5 text-muted-foreground"
                        >
                          <span className="min-w-0">
                            {c.aConferir ? 'Vai pelo Finalizar' : 'Fica no débito'}: {numeroDoPedido(c)}{' '}
                            <span className="text-xs">{c.partes.map((x) => x.rotulo.toLowerCase()).join(' + ')}</span>
                          </span>
                          <span className="whitespace-nowrap font-mono">{brl(c.apresentar)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              )}

              {fraseDosPagos(dados.pagosComEle, nome) && (
                <p className="text-xs text-muted-foreground">{fraseDosPagos(dados.pagosComEle, nome)}</p>
              )}

              {comandas.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <h3 className={H3}>As comandas</h3>
                    {marcaveis.length > 0 && (
                      <span className="flex flex-wrap items-center gap-1 text-xs">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={ocupado}
                          onClick={marcarTodas}
                        >
                          Marcar todas
                        </Button>
                        <span aria-hidden="true">·</span>
                        <Button type="button" size="sm" variant="ghost" disabled={ocupado} onClick={desmarcarTodas}>
                          Desmarcar todas
                        </Button>
                      </span>
                    )}
                  </div>
                  <ul className="space-y-2">
                    {comandas.map((c) => {
                      const id = `${base}-c-${c.pedidoId}`;
                      const idApres = `${base}-a-${c.pedidoId}`;
                      const idCod = `${base}-cod-${c.pedidoId}`;
                      const and = andamentoDaComanda(c);
                      const marcada = marcadas.get(c.pedidoId) === c.versao;
                      // Desmarcada com outras marcadas: o recebimento a deixa de fora — a linha diz que fica no débito (P:651).
                      const desmarcada = !c.aConferir && !marcada && parcial && jaMarcadas.has(c.pedidoId);
                      const codigo = codigos[c.pedidoId] ?? '';
                      const digitado = codigo.trim().length > 0;
                      return (
                        <li
                          key={`cmd-${c.pedidoId}`}
                          className={`flex gap-3 rounded-lg border p-3 ${marcada ? 'border-primary bg-primary/5' : 'border-border'}`}
                        >
                          <input
                            type="checkbox"
                            id={id}
                            checked={marcada}
                            onChange={() => alternar(c)}
                            disabled={!!c.aConferir || ocupado}
                            aria-describedby={idApres}
                            className="mt-1 h-5 w-5 flex-none accent-primary"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <label htmlFor={id} className="flex flex-wrap items-baseline gap-x-2">
                              <span className="font-mono font-semibold">{numeroDoPedido(c)}</span>
                              <span className="min-w-0 break-words">{clienteDaComanda(c)}</span>
                            </label>
                            <p className="text-xs text-muted-foreground">
                              {and.texto}
                              {and.pedeCodigo && (
                                <>
                                  {' · '}
                                  <b className="text-foreground">{and.pedeCodigo}</b>
                                </>
                              )}
                            </p>
                            <p className="break-words">{pagamentoDaComanda(c)}</p>
                            <p id={idApres} className="break-words font-medium">
                              {c.aConferir
                                ? `Vai pelo Finalizar: ${MOTIVO_DE_CONFERIR[c.aConferir]}.`
                                : desmarcada
                                  ? fraseDaDesmarcada(c, nome)
                                  : apresentarDaComanda(c)}
                            </p>
                            <div className={LINHA_DE_ACAO}>
                              {c.pedeCodigo && !c.aConferir && (
                                <div className="space-y-0.5">
                                  <label htmlFor={idCod} className="block text-xs font-medium">
                                    Código do cliente
                                  </label>
                                  <Input
                                    id={idCod}
                                    inputMode="numeric"
                                    autoComplete="off"
                                    maxLength={20}
                                    value={codigo}
                                    onChange={(e) => setCodigos((cs) => ({ ...cs, [c.pedidoId]: e.target.value }))}
                                    disabled={ocupado}
                                    className="w-32 text-center font-mono tracking-widest"
                                  />
                                </div>
                              )}
                              {c.pedeCodigo && !c.aConferir && digitado && (
                                <span className="self-center rounded-full bg-ok/15 px-2 py-0.5 text-xs font-medium text-ok">código digitado</span>
                              )}
                              <Button type="button" size="sm" variant="outline" disabled={ocupado} onClick={() => aoConferir(c.pedidoId)}>
                                Conferir esta
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={ocupado}
                                onClick={() => setPassar({ comanda: c, de: escolhido })}
                              >
                                Não está com {nome}
                              </Button>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {dados.semEntregador.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className={H3}>Saíram sem entregador · {dados.semEntregador.length}</h3>
                  <ul className="space-y-2">
                    {dados.semEntregador.map((c) => (
                      <li key={`sem-${c.pedidoId}`} className="space-y-0.5 rounded-lg border border-dashed border-border p-3">
                        <p className="flex flex-wrap items-baseline gap-x-2">
                          <span className="font-mono font-semibold">{numeroDoPedido(c)}</span>
                          <span className="min-w-0 break-words">{clienteDaComanda(c)}</span>
                        </p>
                        <p className="text-xs text-muted-foreground">{saidaSemNinguem(c)}</p>
                        <p className="break-words">{pagamentoDaComanda(c)}</p>
                        <p className="text-muted-foreground">Não entra na soma até alguém dizer de quem é.</p>
                        <div className={LINHA_DE_ACAO}>
                          <Button type="button" size="sm" disabled={ocupado || !escolhido} onClick={() => void eDeste(c)}>
                            {trocando === c.pedidoId ? 'Passando…' : `É de ${nome}`}
                          </Button>
                          <Button type="button" size="sm" variant="outline" disabled={ocupado} onClick={() => setPassar({ comanda: c, de: null })}>
                            É de outro
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      </Gaveta>

      {conferindo && escolhido && (
        <AcertoReceberDialogo
          entregadorId={escolhido}
          nome={nome}
          comandas={marcadasLista}
          codigos={codigos}
          presidente={presidente}
          aoFechar={() => setConferindo(false)}
          aoReceber={(r) => {
            setConferindo(false);
            setResultado({ resposta: r, nome, pagos: dados?.pagosComEle ?? [] });
            aoMudar?.();
            reler();
          }}
        />
      )}

      {resultado && (
        <AcertoResultadoDialogo
          resposta={resultado.resposta}
          nome={resultado.nome}
          pagos={resultado.pagos}
          aoFechar={() => setResultado(null)}
          aoConferir={(id) => {
            setResultado(null);
            aoConferir(id);
          }}
        />
      )}

      {passar && (
        <AcertoPassarDialogo
          comanda={passar.comanda}
          de={passar.de}
          deNome={passar.de ? nome : null}
          // "Não está com Carlos": todos menos Carlos. "É de outro": todos menos o aberto (o "É de Carlos" já é o botão ao lado).
          opcoes={seletor.filter((e) => e.id !== (passar.de ?? escolhido)).map((e) => ({ id: e.id, nome: e.nome }))}
          aoFechar={() => setPassar(null)}
          aoPassar={(novo) => {
            toast.success(`${numeroDoPedido(passar.comanda)} passou para o acerto de ${novo || 'quem levou'}.`);
            setPassar(null);
            aoMudar?.();
            reler();
          }}
        />
      )}
    </>
  );
}
