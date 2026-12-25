'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, handleApiError } from '@/lib/api';
import { apiNotasCompra } from '@/lib/api-notas-compra';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { ListaDados, NomeComApoio, Selo, brl, num, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { ConferirCompra, type ConferenciaDaNota } from '@/components/estoque/compra-conferir';
import {
  botoesDaNota,
  chaveEmGrupos,
  chegouDifere,
  dataCompleta,
  documentoFormatado,
  faixasDaGaveta,
  horaNaLoja,
  linhaDaAnotacao,
  nomeDoFornecedor,
  pedidoDifere,
  quantidadeDifere,
  quantoFalta,
  rotuloDaNota,
  seloDoItem,
  selosDaNota,
  textoDoJaCobrado,
  type AtoDoGerente,
  type FaixaDaNota,
  type ItemCasado,
  type NotaDetalhe,
  type RespostaDaTela,
} from '@/lib/notas-compra';
import { DialogoResposta } from './dialogo-resposta';

// A GAVETA DE UMA NOTA DE COMPRA (protótipo `mockups/regem-notas-de-compra-sefaz.html`, "Abrir"): as faixas do que a nota é agora,
// o prazo com as duas datas (NS-7), os itens nota × pedido × o que chegou com a diferença destacada, o fornecedor com o cadastro, o
// que o fornecedor escreveu na nota (só leitura — NS-9: nada do que está escrito vira ação) e "O que aconteceu". No rodapé, as
// respostas do presidente (cada uma em diálogo com o PIN) e "Conferir o que chegou" (NS-11), que abre o MESMO recebimento do pedido.
// O gerente lê a nota da loja dele, confere o que chegou, diz se chegou o que a nota cobra a mais ("Chegou, contei errado", "Não
// chegou" — NS-5) e avisa o presidente; responder à SEFAZ é do presidente (a porta recusa os outros).

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string; sumiu: boolean } | { tipo: 'pronto'; n: NotaDetalhe };

/** As respostas que a SEFAZ também devolve como evento: as nossas já aparecem pela resposta, uma vez só. */
const EVENTO_DA_RESPOSTA: Record<string, string> = { '210210': 'ciencia', '210200': 'confirmacao', '210220': 'desconhecimento', '210240': 'nao_realizada' };

const dataHora = (iso: string | null | undefined) => (iso ? `${dataCompleta(iso)} às ${horaNaLoja(iso)}` : '—');

function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="contents">
      <dt className={`text-sm font-bold ${texto2}`}>{rotulo}</dt>
      <dd className="min-w-0 break-words text-sm">{children}</dd>
    </div>
  );
}

function Pares({ children }: { children: React.ReactNode }) {
  return <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">{children}</dl>;
}

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-t border-border pt-4">
      <h3 className="font-display text-base font-bold">{titulo}</h3>
      {children}
    </section>
  );
}

function Faixa({ f }: { f: FaixaDaNota }) {
  const cor = f.tom === 'critico' ? 'border-destructive bg-destructive/10' : f.tom === 'aviso' ? 'border-warn bg-warn/10' : f.tom === 'ok' ? 'border-ok bg-ok/10' : 'border-info bg-info/10';
  return (
    <div className={`rounded-md border-l-4 p-3 text-sm ${cor}`} role={f.tom === 'critico' || f.tom === 'aviso' ? 'alert' : 'status'}>
      <b className="block">{f.titulo}</b>
      <span className="block">{f.texto}</span>
    </div>
  );
}

/** A quantidade com a unidade; a que difere vem destacada (fundo e negrito, nunca só a cor). */
function Qtd({ v, unidade, difere = false }: { v: number | null; unidade: string | null; difere?: boolean }) {
  if (v == null) return <span className={texto2}>—</span>;
  const t = `${num(v)}${unidade ? ` ${unidade}` : ''}`;
  return difere ? (
    <span className="rounded bg-warn/20 px-1 font-mono font-bold">
      {t}
      <span className="sr-only"> (diferente)</span>
    </span>
  ) : (
    <span className="font-mono">{t}</span>
  );
}

function linhaDaResposta(r: NotaDetalhe['respostas'][number]): string {
  const por = r.origem === 'automatica' ? ' sozinha, pela autorização do presidente' : r.pedidaPorNome ? ` por ${r.pedidaPorNome}` : '';
  if (r.situacao === 'registrada') return `Resposta "${r.nome}" registrada na SEFAZ${por}, em ${dataHora(r.registradaEm ?? r.criadoEm)}.`;
  if (r.situacao === 'rejeitada') return `Resposta "${r.nome}"${por}: a SEFAZ não aceitou${r.motivo ? ` (${r.motivo})` : ''}, em ${dataHora(r.criadoEm)}.`;
  if (r.situacao === 'nao_enviada') return `Resposta "${r.nome}"${por}: não saiu${r.motivo ? ` (${r.motivo})` : ''}, em ${dataHora(r.criadoEm)}.`;
  return `Resposta "${r.nome}"${por}: a caminho da SEFAZ desde ${dataHora(r.criadoEm)}.`;
}

/** "O que aconteceu": a autorização, a chegada, o casamento, as respostas e os eventos da SEFAZ que não são nossos. */
function historico(n: NotaDetalhe): string[] {
  const h: string[] = [];
  if (n.autorizadaEm) h.push(`Autorizada pela SEFAZ em ${dataHora(n.autorizadaEm)}.`);
  h.push(n.soResumo ? 'Chegou da SEFAZ só o resumo, sem os itens.' : 'A nota inteira chegou da SEFAZ, com os itens.');
  const c = n.casamento;
  if (c?.pedido) {
    const pelo = c.pelo === 'referencia' ? ', pelo número da nota escrito no pedido' : c.pelo === 'valor' ? ', pelo fornecedor e pelo valor' : '';
    h.push(`Casada pelo Regem com o pedido "${c.pedido.nome}"${c.pedido.recebido ? ` e com o recebimento conferido em ${dataCompleta(c.pedido.recebidoEm)}` : ''}${pelo}.`);
  }
  if (n.anotacao) h.push(linhaDaAnotacao(n.anotacao));
  for (const r of n.respostas) h.push(linhaDaResposta(r));
  // Só a resposta nossa que a SEFAZ REGISTROU esconde o evento do mesmo tipo: a recusada (ou que não saiu) não é a que vale, e a
  // resposta que veio de fora continua no histórico.
  const nossas = new Set(n.respostas.filter((r) => r.situacao === 'registrada').map((r) => r.tipo));
  for (const e of n.eventos) {
    if (nossas.has(EVENTO_DA_RESPOSTA[e.tipoEvento])) continue;
    h.push(`Na SEFAZ: ${e.descricao ?? `evento ${e.tipoEvento}`}${e.quando ? `, em ${dataHora(e.quando)}` : ''}.`);
  }
  return h;
}

export function GavetaDaNota({
  id,
  presidente,
  podeConferir,
  verValores,
  fornecedores,
  aoFechar,
  aoMudar,
}: {
  id: string;
  presidente: boolean;
  /** Quem confere o recebimento (Estoque, editar): também o gerente. */
  podeConferir: boolean;
  verValores: boolean;
  fornecedores: unknown[];
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [respondendo, setRespondendo] = useState<RespostaDaTela | null>(null);
  const [abrindo, setAbrindo] = useState(false);
  const [mandando, setMandando] = useState<AtoDoGerente | null>(null);
  const [conferindo, setConferindo] = useState<{ lista: unknown; daNota: ConferenciaDaNota } | null>(null);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    ler(
      () => apiNotasCompra.detalhe(id),
      (n) => setEstado({ tipo: 'pronto', n }),
      (e) =>
        setEstado({
          tipo: 'erro',
          sumiu: e instanceof ApiError && e.status === 404,
          msg: e instanceof ApiError && e.status === 404 ? 'Esta nota não está mais na lista desta loja.' : handleApiError(e, 'Não consegui abrir esta nota agora.'),
        }),
    );
  }, [id, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const n = estado.tipo === 'pronto' ? estado.n : null;
  const hoje = hojeNaLoja();

  const abrirConferir = async () => {
    const c = n?.casamento?.conferirOQueChegou;
    if (!c || abrindo) return;
    setAbrindo(true);
    try {
      const lista = await api.compraLista(c.listaId);
      setConferindo({ lista, daNota: { numero: c.notaRef, itens: c.itens } });
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui abrir o pedido agora. Tente de novo.'));
    } finally {
      setAbrindo(false);
    }
  };

  /** O que o gerente diz da nota (NS-5) e o "Avisar o presidente" (NS-3): a frase do que aconteceu vem do servidor. */
  const doGerente = async (ato: AtoDoGerente) => {
    if (!n || mandando) return;
    setMandando(ato);
    try {
      if (ato === 'avisar') {
        const r = await apiNotasCompra.avisarPresidente(n.id);
        if (r.avisado) toast.success(r.frase, 6000);
        else toast.info(r.frase, 8000);
      } else if (!n.versao) {
        // Sem a versão do que está na tela não há o que o servidor conferir: relê, e a pessoa decide pelo que estiver escrito.
        carregar();
        toast.info('Vou reler a nota. Confira o que aparecer e toque de novo.', 6000);
      } else {
        const r = await apiNotasCompra.anotar(n.id, ato, n.versao);
        toast.success(r.frase, 6000);
        aoMudar();
        carregar();
      }
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui agora. Tente de novo.'));
      // A nota mudou no meio: a gaveta relê, e a pessoa decide pelo que está escrito agora.
      if (e instanceof ApiError && e.status === 409) carregar();
    } finally {
      setMandando(null);
    }
  };

  let corpo: React.ReactNode;
  if (estado.tipo === 'carregando') {
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Abrindo a nota…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  } else if (estado.tipo === 'erro') {
    corpo = (
      <div className="flex flex-wrap items-center gap-3 text-sm" role="alert">
        <span className="min-w-0 flex-1 basis-56">{estado.msg}</span>
        {!estado.sumiu && (
          <Button type="button" variant="outline" size="sm" onClick={carregar}>
            Tentar de novo
          </Button>
        )}
      </div>
    );
  } else {
    const n = estado.n;
    const c = n.casamento;
    const itensCasados = c?.itens ?? [];
    const faixas = faixasDaGaveta(n, presidente);
    const selos = selosDaNota(n);
    const letras = /[A-Z]/i.test(String(n.emitente.documento ?? ''));
    const colunasDosItens = [
      {
        titulo: 'Item',
        celula: (it: ItemCasado) => (
          <NomeComApoio
            nome={it.produto ?? it.descricao}
            apoio={
              [it.produto && it.produto !== it.descricao ? `Na nota: ${it.descricao}` : '', textoDoJaCobrado(it, num) ?? '', it.duvida ?? ''].filter(Boolean).join(' · ') ||
              undefined
            }
          />
        ),
      },
      {
        titulo: 'Na nota',
        celula: (it: ItemCasado) =>
          it.naNota != null ? <Qtd v={it.naNota} unidade={it.unidade} difere={quantidadeDifere(it)} /> : <Qtd v={it.quantidadeNaNota} unidade={it.unidadeNaNota} />,
      },
      { titulo: 'No pedido', celula: (it: ItemCasado) => <Qtd v={it.noPedido} unidade={it.unidade} difere={pedidoDifere(it)} /> },
      { titulo: 'Chegou', celula: (it: ItemCasado) => <Qtd v={it.chegou} unidade={it.unidade} difere={chegouDifere(it)} /> },
      ...(verValores
        ? [
            {
              titulo: 'Preço na nota',
              celula: (it: ItemCasado) =>
                it.precoNaNota == null ? (
                  <span className={texto2}>—</span>
                ) : it.situacao === 'preco' ? (
                  <>
                    <span className="rounded bg-warn/20 px-1 font-mono font-bold">{brl(it.precoNaNota)}</span>
                    {it.precoNoPedido != null && <span className={`block text-xs ${texto2}`}>pedido {brl(it.precoNoPedido)}</span>}
                  </>
                ) : (
                  <span className="font-mono">{brl(it.precoNaNota)}</span>
                ),
            },
          ]
        : []),
      {
        titulo: 'Situação',
        celula: (it: ItemCasado) => {
          const s = seloDoItem(it, num);
          return (
            <Selo tom={s.tom} quebrar>
              {s.texto}
            </Selo>
          );
        },
      },
    ];
    corpo = (
      <div className="space-y-4">
        <div className="space-y-2">
          {faixas.map((f) => (
            <Faixa key={f.titulo} f={f} />
          ))}
          {selos.length > 0 && (
            <p className="flex flex-wrap gap-2">
              {selos.map((s) => (
                <Selo key={s.texto} tom={s.tom} quebrar>
                  {s.texto}
                </Selo>
              ))}
            </p>
          )}
        </div>

        {n.aberta && (
          <Secao titulo="O prazo">
            <Pares>
              <Linha rotulo="Autorizada em">
                <span className="font-mono">{dataHora(n.autorizadaEm ?? n.emitidaEm)}</span>
              </Linha>
              <Linha rotulo='Ciência ("eu vi")'>
                {n.cienciaEm ? `Registrada em ${dataHora(n.cienciaEm)}` : n.ciencia.cabe ? `Ainda não · cabe até ${dataCompleta(n.ciencia.cabeAte)}` : 'Não registrada'}
              </Linha>
              <Linha rotulo="Responder até">
                <span className="font-mono">{dataCompleta(n.prazo)}</span>
                <span className={`block text-xs ${texto2}`}>90 dias da autorização</span>
              </Linha>
              <Linha rotulo="Último dia seguro">
                <span className="font-mono">{dataCompleta(n.ultimoDiaSeguro)}</span>
                {n.ultimoDiaSeguro && <span className={`block text-xs ${texto2}`}>{quantoFalta(n.ultimoDiaSeguro, hoje)} · 5 dias antes do prazo</span>}
              </Linha>
              <Linha rotulo="Sem resposta">{n.prazo ? `Em ${dataCompleta(n.prazo)} a compra passa a valer como feita` : '—'}</Linha>
            </Pares>
            <p className={`text-sm ${texto2}`}>A Ciência não segura este prazo. Só contam Confirmar, Não conheço e Não aconteceu.</p>
          </Secao>
        )}

        {itensCasados.length > 0 ? (
          <Secao titulo="Os itens: nota, pedido e o que chegou">
            <ListaDados legenda="Itens da nota, do pedido e do que chegou" linhas={itensCasados} chave={(it) => `item-${it.numero}`} nome={(it) => it.produto ?? it.descricao} colunas={colunasDosItens} />
            <Pares>
              <Linha rotulo="Pedido">{c?.pedido ? c.pedido.nome : 'Nenhum'}</Linha>
              <Linha rotulo="Recebimento">{c?.pedido?.recebido ? `Conferido em ${dataCompleta(c.pedido.recebidoEm)}` : 'Ainda não conferido'}</Linha>
            </Pares>
          </Secao>
        ) : n.itens.length > 0 ? (
          <Secao titulo="Os itens da nota">
            <ListaDados
              legenda="Itens da nota"
              linhas={n.itens}
              chave={(it) => `nota-${it.numero}`}
              nome={(it) => it.descricao ?? `Item ${it.numero}`}
              colunas={[
                { titulo: 'Item', celula: (it) => <span className="font-bold">{it.descricao ?? `Item ${it.numero}`}</span> },
                { titulo: 'Quantidade', celula: (it) => <Qtd v={it.quantidade} unidade={it.unidade} /> },
                ...(verValores
                  ? [
                      { titulo: 'Valor unitário', celula: (it: NotaDetalhe['itens'][number]) => <span className="font-mono">{it.valorUnitario != null ? brl(it.valorUnitario) : '—'}</span> },
                      { titulo: 'Total', celula: (it: NotaDetalhe['itens'][number]) => <span className="font-mono">{it.valorTotal != null ? brl(it.valorTotal) : '—'}</span> },
                    ]
                  : []),
              ]}
            />
            {!c && <p className={`text-sm ${texto2}`}>Esta nota não foi casada com pedido.</p>}
          </Secao>
        ) : n.soResumo ? (
          <Secao titulo="O que dá para casar sem os itens">
            <p className="text-sm">Até a Ciência, o casamento é só pelo fornecedor e pelo valor.</p>
            <Pares>
              <Linha rotulo="Pedido">
                {c?.pedido ? (
                  <>
                    {c.pedido.nome}
                    {c.pelo === 'valor' && <span className={`block text-xs ${texto2}`}>Mesmo fornecedor e mesmo valor</span>}
                    {c.pelo === 'referencia' && <span className={`block text-xs ${texto2}`}>Pela referência que o fornecedor escreveu na nota</span>}
                  </>
                ) : (
                  'Nenhum do mesmo fornecedor'
                )}
              </Linha>
              <Linha rotulo="Recebimento">{c?.pedido?.recebido ? `Conferido em ${dataCompleta(c.pedido.recebidoEm)}` : 'Ainda não conferido'}</Linha>
            </Pares>
          </Secao>
        ) : null}

        <Secao titulo="O fornecedor">
          <Pares>
            <Linha rotulo="Nome">{nomeDoFornecedor(n)}</Linha>
            <Linha rotulo="CNPJ">
              <span className="font-mono">{n.emitente.documento ? documentoFormatado(n.emitente.documento) : '—'}</span>
              {letras && <span className={`block text-xs ${texto2}`}>CNPJ com letras, o formato novo da Receita</span>}
            </Linha>
            {n.emitente.ie && (
              <Linha rotulo="Inscrição estadual">
                <span className="font-mono">{n.emitente.ie}</span>
              </Linha>
            )}
            <Linha rotulo="No cadastro das lojas">
              {n.fornecedor.cadastrado ? (
                <>
                  {n.fornecedor.nome && n.fornecedor.nome !== nomeDoFornecedor(n) ? `Cadastrado como "${n.fornecedor.nome}"` : 'Cadastrado'}
                  {n.fornecedor.desde ? ` desde ${dataCompleta(n.fornecedor.desde)}` : ''}
                  {n.fornecedor.comprasEm90Dias != null && (
                    <span className={`block text-xs ${texto2}`}>
                      {n.fornecedor.comprasEm90Dias === 0 ? 'Nenhum pedido nos últimos 90 dias' : `${n.fornecedor.comprasEm90Dias} ${n.fornecedor.comprasEm90Dias === 1 ? 'pedido' : 'pedidos'} nos últimos 90 dias`}
                    </span>
                  )}
                </>
              ) : (
                'Não está no cadastro de fornecedores'
              )}
            </Linha>
            <Linha rotulo="Notas confirmadas antes">
              {n.fornecedor.notasConfirmadas === 0 ? 'Nenhuma' : `${n.fornecedor.notasConfirmadas} ${n.fornecedor.notasConfirmadas === 1 ? 'nota' : 'notas'}`}
            </Linha>
          </Pares>
          <p className={`text-sm ${texto2}`}>
            Chave de acesso: <span className="break-all font-mono text-foreground">{chaveEmGrupos(n.chave)}</span>
          </p>
        </Secao>

        {n.recado && (
          <Secao titulo="O que o fornecedor escreveu na nota">
            <blockquote className="whitespace-pre-line break-words rounded-md border-l-4 border-input bg-secondary px-3 py-2 text-sm">{n.recado}</blockquote>
            <p className={`text-sm ${texto2}`}>Só leitura. Nada do que está escrito na nota vira ação no Regem nem no Mister.</p>
          </Secao>
        )}

        <Secao titulo="O que aconteceu">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {historico(n).map((t, i) => (
              <li key={`${i}-${t.slice(0, 24)}`} className="break-words">
                {t}
              </li>
            ))}
          </ul>
        </Secao>

        {!presidente && n.aberta && <p className={`text-sm ${texto2}`}>Responder à SEFAZ é do presidente.</p>}
      </div>
    );
  }

  let rodape: React.ReactNode = null;
  if (n) {
    const botoes = botoesDaNota(n, { presidente, podeConferir });
    rodape = botoes.length ? (
      <>
        {botoes.map((b) => (
          <Button
            key={b.tipo}
            type="button"
            variant={b.primaria ? 'default' : 'outline'}
            className="h-auto min-h-11 whitespace-normal"
            disabled={(b.tipo === 'conferir' && abrindo) || !!mandando}
            aria-busy={mandando === b.tipo || undefined}
            onClick={() => {
              if (b.tipo === 'conferir') void abrirConferir();
              else if (b.tipo === 'chegou' || b.tipo === 'faltou' || b.tipo === 'avisar') void doGerente(b.tipo);
              else setRespondendo(b.tipo);
            }}
          >
            {b.tipo === 'conferir' && abrindo ? 'Abrindo o pedido…' : b.rotulo}
          </Button>
        ))}
      </>
    ) : (
      <Button type="button" variant="outline" onClick={aoFechar}>
        Fechar
      </Button>
    );
  }

  const titulo = n ? nomeDoFornecedor(n) : 'Nota de compra';
  return (
    <>
      <Gaveta titulo={titulo} aoFechar={aoFechar} rodape={rodape} larga>
        {n && <p className={`-mt-2 mb-3 break-words text-sm ${texto2}`}>{[rotuloDaNota(n), n.loja, n.valor != null ? brl(n.valor) : ''].filter(Boolean).join(' · ')}</p>}
        {corpo}
      </Gaveta>
      {respondendo && n && (
        <DialogoResposta
          nota={n}
          tipo={respondendo}
          aoFechar={() => setRespondendo(null)}
          aoMudar={() => {
            aoMudar();
            carregar();
          }}
        />
      )}
      {conferindo && (
        <ConferirCompra
          lista={conferindo.lista}
          fornecedores={fornecedores as never[]}
          daNota={conferindo.daNota}
          aoFechar={() => setConferindo(null)}
          aoReceber={() => {
            setConferindo(null);
            aoMudar();
            carregar();
          }}
        />
      )}
    </>
  );
}
