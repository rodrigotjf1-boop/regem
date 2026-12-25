'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { FileText, FolderOpen } from 'lucide-react';
import { ApiError, getCategoria, handleApiError, podePerm, podeVerFinanceiro } from '@/lib/api';
import { apiNotasCompra } from '@/lib/api-notas-compra';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonList } from '@/components/ui/skeleton';
import { Filtros, FiltroBusca, FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, TituloLista, brl, texto2 } from '@/components/ui/lista';
import {
  NOTAS_INDISPONIVEIS,
  OPCOES_DAS_SITUACOES,
  PERIODOS_DA_LISTA,
  dataCompleta,
  faixaDaBusca,
  nomeDoFornecedor,
  prazoDaLinha,
  rotuloDaNota,
  selosDaNota,
  type ListaDeNotas,
  type NotaDaLista,
  type PeriodoDaLista,
  type SituacaoDasNotas,
} from '@/lib/notas-compra';
import { GavetaDaNota } from './notas-compra/gaveta-da-nota';
import { GavetaLigar } from './notas-compra/gaveta-ligar';
import { DialogoLote } from './notas-compra/dialogo-lote';
import { DialogoChave } from './notas-compra/dialogo-chave';

// ESTOQUE › NOTAS DE COMPRA (fase N2 das notas de compra pela SEFAZ; protótipo `mockups/regem-notas-de-compra-sefaz.html`, aba
// "Notas de compra"; NS-1 a NS-13). O modelo do Estoque: a situação da busca no alto (uma linha quando está tudo certo, uma faixa
// quando não está), o título com a contagem, as situações contadas no SERVIDOR (que filtram), a busca, o período e a loja, e
// "Abrir" mostra a nota numa gaveta. As contagens, o casamento, o prazo e as que estão prontas para o lote são do servidor (V74).
// O gerente lê a loja dele e confere o que chegou; responder à SEFAZ é do presidente (a porta recusa os outros, NS-3).
// Sem a busca nesta conta (`disponivel: false`, o servidor decide), a tela é só o estado vazio, sem botão — a aba nem aparece na
// faixa do Estoque; aqui chega quem abriu pelo endereço.

const ID_TITULO = 'notas-compra-titulo';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O filtro com que a lista foi LIDA (V64): o texto do título sai dele, nunca do seletor que já mudou. */
type FiltroLido = { periodo: PeriodoDaLista; comFiltro: boolean };
type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string; semAcesso: boolean } | { tipo: 'pronto'; dados: ListaDeNotas; filtro: FiltroLido };
type Leitura = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; s: SituacaoDasNotas };

export function NotasCompraSecao({ fornecedores, aoMudarEstoque }: { fornecedores: unknown[]; aoMudarEstoque: () => void }) {
  const presidente = getCategoria() === 'presidente';
  const podeConferir = podePerm('estoque', 'editar');
  const verValores = podeVerFinanceiro();
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [leitura, setLeitura] = useState<Leitura>({ tipo: 'carregando' });
  const [situacao, setSituacao] = useState(-1);
  const [busca, setBusca] = useState('');
  const [buscaAplicada, setBuscaAplicada] = useState('');
  const [periodo, setPeriodo] = useState<PeriodoDaLista>('90');
  const [loja, setLoja] = useState('');
  const [pagina, setPagina] = useState(1);
  const [recarga, setRecarga] = useState(0);
  const [aberta, setAberta] = useState<string | null>(null);
  const [ligar, setLigar] = useState(false);
  const [lote, setLote] = useState(false);
  const [chave, setChave] = useState(false);
  const lerLista = useRef(soAMaisNova()).current;
  const lerSituacao = useRef(soAMaisNova()).current;

  const carregarSituacao = useCallback(() => {
    setLeitura((l) => (l.tipo === 'pronto' ? l : { tipo: 'carregando' }));
    lerSituacao(
      () => apiNotasCompra.situacao(),
      (s) => setLeitura({ tipo: 'pronto', s }),
      (e) => setLeitura({ tipo: 'erro', msg: handleApiError(e, 'Não consegui ler a situação da busca na SEFAZ.') }),
    );
  }, [lerSituacao]);
  useEffect(() => {
    carregarSituacao();
    return () => lerSituacao.invalidar();
  }, [carregarSituacao, lerSituacao]);

  // O "Ver a nota" de um aviso abre `/operacao?aba=notas&nota=<id>` com a gaveta; a nota que a pessoa não vê volta 404 na gaveta.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('nota');
    if (id && UUID.test(id)) setAberta(id);
  }, []);

  // A busca espera a pessoa parar de digitar (uma leitura, não uma por letra).
  useEffect(() => {
    const t = setTimeout(() => setBuscaAplicada(busca.trim()), 300);
    return () => clearTimeout(t);
  }, [busca]);
  // Mudou um filtro: volta à primeira página.
  useEffect(() => setPagina(1), [situacao, buscaAplicada, periodo, loja]);

  const filtroSituacao = situacao >= 0 ? OPCOES_DAS_SITUACOES[situacao].id : 'todas';
  useEffect(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    const filtro: FiltroLido = { periodo, comFiltro: !!(buscaAplicada || loja || filtroSituacao !== 'todas' || periodo !== '90') };
    lerLista(
      () => apiNotasCompra.listar({ situacao: filtroSituacao, busca: buscaAplicada || undefined, unidadeId: loja || undefined, periodo, pagina }),
      (dados) => setEstado({ tipo: 'pronto', dados, filtro }),
      (e) =>
        setEstado({
          tipo: 'erro',
          semAcesso: e instanceof ApiError && e.status === 403,
          msg: handleApiError(e, 'Não consegui abrir as notas de compra agora. A busca na SEFAZ e os prazos continuam.'),
        }),
    );
  }, [lerLista, filtroSituacao, buscaAplicada, loja, periodo, pagina, recarga]);
  useEffect(() => () => lerLista.invalidar(), [lerLista]);

  const recarregar = () => {
    lerLista.invalidar();
    setRecarga((n) => n + 1);
    carregarSituacao();
  };
  const limpar = () => {
    setSituacao(-1);
    setBusca('');
    setBuscaAplicada('');
    setPeriodo('90');
    setLoja('');
  };

  const s = leitura.tipo === 'pronto' ? leitura.s : null;
  // A busca não existe nesta conta: só o estado vazio, sem botão (nada a ligar nem a buscar).
  if (s && !s.disponivel)
    return (
      <EmptyState
        icon={<FileText className="h-6 w-6" aria-hidden="true" />}
        title={NOTAS_INDISPONIVEIS.titulo}
        description={NOTAS_INDISPONIVEIS.texto}
      />
    );
  const lojas = s?.lojas ?? [];
  const variasLojas = lojas.length > 1;
  const lojasLigadas = lojas.filter((l) => l.ligada);
  const hoje = hojeNaLoja();
  const faixa = s ? faixaDaBusca(s, loja, new Date()) : null;
  const dados = estado.tipo === 'pronto' ? estado.dados : null;
  const lido = estado.tipo === 'pronto' ? estado.filtro : null;
  const prontas = dados?.lote?.prontas.length ?? 0;

  // A situação da busca: a linha (tudo certo) ou a faixa (algo para ou atrapalha), com o botão do que resolve.
  let topo: React.ReactNode = null;
  if (leitura.tipo === 'erro')
    topo = (
      <Card className="flex flex-wrap items-center gap-3 p-3 text-sm" role="alert">
        <span className="min-w-0 flex-1 basis-60">{leitura.msg}</span>
        <Button type="button" variant="outline" size="sm" onClick={carregarSituacao}>
          Tentar de novo
        </Button>
      </Card>
    );
  else if (faixa?.tipo === 'linha')
    topo = (
      <p className={`flex items-start gap-2 text-sm ${texto2}`} role="status">
        <span className="mt-1.5 h-2 w-2 flex-none rounded-full bg-ok" aria-hidden="true" />
        <span className="min-w-0">{faixa.texto}</span>
      </p>
    );
  else if (faixa?.tipo === 'faixa') {
    const cor = faixa.tom === 'critico' ? 'border-destructive bg-destructive/10' : faixa.tom === 'aviso' ? 'border-warn bg-warn/10' : 'border-info bg-info/10';
    topo = (
      <div className={`rounded-md border-l-4 p-3 text-sm ${cor}`} role={faixa.tom === 'critico' ? 'alert' : 'status'}>
        <b className="block">{faixa.titulo}</b>
        <span className="block">{faixa.texto}</span>
        {presidente && faixa.acao && (
          <div className="mt-2 flex flex-wrap gap-2">
            {faixa.acao === 'certificado' && (
              <Link href="/fiscal-config" className="inline-flex min-h-10 items-center rounded-md border border-input bg-card px-3 text-sm font-semibold hover:bg-secondary">
                Abrir Certificado digital e CSC
              </Link>
            )}
            {faixa.acao === 'ligar' && (
              <Button type="button" size="sm" onClick={() => setLigar(true)}>
                Ligar a busca
              </Button>
            )}
            {faixa.acao === 'combinar' && (
              <Button type="button" size="sm" variant="outline" onClick={() => setLigar(true)}>
                Ver como combinar
              </Button>
            )}
          </div>
        )}
        {!presidente && faixa.acao && <span className={`mt-1 block ${texto2}`}>Quem resolve é o presidente.</span>}
      </div>
    );
  }

  let corpo: React.ReactNode;
  // A lista só aparece depois de a situação dizer que a busca existe nesta conta (sem piscar a lista antes do estado vazio).
  if (estado.tipo === 'carregando' || leitura.tipo === 'carregando') {
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando as notas…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  } else if (estado.tipo === 'erro') {
    corpo = (
      <Card className="flex flex-wrap items-center gap-3 p-4 text-sm" role="alert">
        <span className="min-w-0 flex-1 basis-60">{estado.semAcesso ? 'As notas de compra são do presidente e do gerente da loja.' : estado.msg}</span>
        {!estado.semAcesso && (
          <Button type="button" variant="outline" size="sm" onClick={recarregar}>
            Tentar de novo
          </Button>
        )}
      </Card>
    );
  } else {
    const d = estado.dados;
    const nada = d.contagens.todas === 0 && !estado.filtro.comFiltro;
    corpo = nada ? (
      <Card className="flex flex-col items-center gap-3 p-8 text-center text-sm">
        <p className="font-display text-base font-bold">Nenhuma nota ainda</p>
        <p className={texto2}>
          {lojasLigadas.length
            ? 'Na primeira vez, a SEFAZ responde "nada novo" e pede 1 hora. As notas começam a chegar na busca seguinte.'
            : 'As notas chegam quando a busca na SEFAZ estiver ligada.'}
        </p>
        {lojasLigadas.length > 0 && (
          <Button type="button" variant="outline" onClick={() => setChave(true)}>
            Buscar uma nota pela chave
          </Button>
        )}
      </Card>
    ) : (
      <div className="space-y-3">
        <SituacoesContadas
          todas={{ rotulo: 'Todas', n: d.contagens.todas ?? 0 }}
          opcoes={OPCOES_DAS_SITUACOES.map((o) => ({ rotulo: o.rotulo, n: d.contagens[o.id] ?? 0, tom: o.tom }))}
          valor={situacao}
          aoMudar={setSituacao}
        />
        <Filtros>
          <FiltroBusca id="notas-busca" valor={busca} aoMudar={setBusca} placeholder="Fornecedor, CNPJ, número ou chave" />
          <FiltroSelect id="notas-periodo" rotulo="Autorizadas em" opcoes={PERIODOS_DA_LISTA} valor={periodo} aoMudar={(v) => setPeriodo(v as PeriodoDaLista)} />
          {presidente && variasLojas && (
            <FiltroSelect id="notas-loja" rotulo="Loja" todos="Todas as lojas" opcoes={lojas.map((l) => ({ v: l.unidadeId, rotulo: l.loja }))} valor={loja} aoMudar={setLoja} />
          )}
        </Filtros>
        {!presidente && lojas.length === 1 && <p className={`text-sm ${texto2}`}>Loja: {lojas[0].loja}</p>}
        {d.itens.length === 0 ? (
          <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
            <b className="text-foreground">Nenhuma nota nesta situação</b>
            Mude a situação, a busca ou o período.
            <Button type="button" variant="outline" size="sm" onClick={limpar}>
              Limpar os filtros
            </Button>
          </Card>
        ) : (
          <ListaDados<NotaDaLista>
            legenda="Notas de compra"
            linhas={d.itens}
            chave={(n) => n.id}
            nome={(n) => `${rotuloDaNota(n).toLowerCase()} de ${nomeDoFornecedor(n)}`}
            colunas={[
              {
                titulo: 'Nota',
                celula: (n) => <NomeComApoio nome={nomeDoFornecedor(n)} apoio={[rotuloDaNota(n), variasLojas ? n.loja : ''].filter(Boolean).join(' · ')} />,
              },
              {
                titulo: 'Situação',
                celula: (n) => (
                  <span className="inline-flex flex-wrap justify-end gap-1 lg:justify-start">
                    {selosDaNota(n).map((x) => (
                      <Selo key={x.texto} tom={x.tom} quebrar>
                        {x.texto}
                      </Selo>
                    ))}
                  </span>
                ),
              },
              ...(verValores ? [{ titulo: 'Valor', celula: (n: NotaDaLista) => <span className="font-mono">{n.valor != null ? brl(n.valor) : '—'}</span> }] : []),
              { titulo: 'Autorizada', celula: (n: NotaDaLista) => <span className="font-mono">{dataCompleta(n.autorizadaEm ?? n.emitidaEm)}</span> },
              {
                titulo: 'Último dia seguro',
                celula: (n: NotaDaLista) => {
                  const p = prazoDaLinha(n, hoje);
                  return (
                    <span className="block">
                      <span className={n.resposta || !n.aberta ? '' : 'font-mono'}>{p.principal}</span>
                      {p.apoio && <span className={`block text-xs ${n.passouDoDiaSeguro ? 'font-semibold text-foreground' : texto2}`}>{p.apoio}</span>}
                    </span>
                  );
                },
              },
            ]}
            acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (n) => setAberta(n.id), tom: 'primaria' }]}
          />
        )}
        {d.total > d.porPagina && (
          <nav className="flex flex-wrap items-center justify-between gap-2 text-sm" aria-label="Páginas das notas">
            <span className={texto2}>
              Página {d.pagina} de {Math.ceil(d.total / d.porPagina)}
            </span>
            <span className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" disabled={d.pagina <= 1} onClick={() => setPagina((p) => Math.max(1, p - 1))}>
                Anterior
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={d.pagina * d.porPagina >= d.total} onClick={() => setPagina((p) => p + 1)}>
                Próxima
              </Button>
            </span>
          </nav>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {topo}
      <TituloLista
        id={ID_TITULO}
        titulo="Notas de compra"
        total={dados?.contagens.todas ?? 0}
        mostrando={dados?.total ?? 0}
        um="nota"
        varios="notas"
        extra={lido ? PERIODOS_DA_LISTA.find((p) => p.v === lido.periodo)?.rotulo.toLowerCase() : undefined}
        semLeitura={!dados}
      >
        {presidente && (
          <Button type="button" disabled={!prontas} onClick={() => setLote(true)}>
            {prontas === 1 ? 'Confirmar a que bateu' : prontas ? `Confirmar as ${prontas} que bateram` : 'Confirmar as que bateram'}
          </Button>
        )}
        <Button type="button" variant="outline" disabled={!lojasLigadas.length} onClick={() => setChave(true)}>
          Buscar pela chave
        </Button>
        {presidente && (
          <Button type="button" variant="outline" disabled={!s} onClick={() => setLigar(true)}>
            Ajustes
          </Button>
        )}
      </TituloLista>
      {corpo}
      {!presidente && (
        <p className={`text-sm ${texto2}`}>
          Responder à SEFAZ é do presidente. Você vê as notas {lojas.length === 1 ? `da ${lojas[0].loja}` : 'da sua loja'} e confere o que chegou pelo recebimento.
        </p>
      )}
      <p className={`text-sm ${texto2}`}>
        A nota da SEFAZ sozinha não entra no estoque nem vira conta a pagar: isso continua saindo do recebimento conferido.
      </p>

      {aberta && (
        <GavetaDaNota
          id={aberta}
          presidente={presidente}
          podeConferir={podeConferir}
          verValores={verValores}
          fornecedores={fornecedores}
          aoFechar={() => setAberta(null)}
          aoMudar={() => {
            recarregar();
            aoMudarEstoque();
          }}
        />
      )}
      {ligar && s && <GavetaLigar situacao={s} aoFechar={() => setLigar(false)} aoMudar={recarregar} />}
      {lote && dados?.lote && <DialogoLote lote={dados.lote} aoFechar={() => setLote(false)} aoMudar={recarregar} />}
      {chave && (
        <DialogoChave
          lojas={lojasLigadas}
          unidadeInicial={loja}
          aoFechar={() => setChave(false)}
          aoMudar={carregarSituacao}
          aoAchar={(n) => {
            setChave(false);
            recarregar();
            setAberta(n.id);
          }}
        />
      )}
    </div>
  );
}
