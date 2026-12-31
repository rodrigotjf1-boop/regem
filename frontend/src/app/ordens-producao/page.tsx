'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Ban, Check, CheckCheck, Play, Plus } from 'lucide-react';
import { api, getCategoria, getToken } from '@/lib/api';
import { cargaComContinuacao, periodoDaTela } from '@/lib/leitura-mais-nova';
import { consultaDosDias } from '@/lib/periodo-da-lista';
import { toast } from '@/lib/toast';
import { Shell } from '@/components/app-shell/shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import {
  FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, PERIODOS, PERIODO_PADRAO, Selo, Situacoes, TituloLista, Vazio, distintos, semAcento, texto2,
  type Acao, type Situacao,
} from '@/components/ui/lista';
import { CancelarOrdem } from '@/components/ordens/ordem-cancelar';
import { ConcluirOrdem } from '@/components/ordens/ordem-concluir';
import { NovaOrdem } from '@/components/ordens/ordem-form';
import { QuadroOrdens } from '@/components/ordens/quadro';
import { RelatorioOrdens } from '@/components/ordens/relatorio';
import { AjustesDoPreparo, SairSemSalvar } from '@/components/preparo/ajustes-do-preparo';
import { PreparoDeHoje } from '@/components/preparo/preparo-de-hoje';
import { OPrevistoEOReal } from '@/components/preparo/previsto-e-real';
import { ehGestao, usePreparoLigado } from '@/components/preparo/use-preparo-ligado';
import { avisoDaLista, continuacaoDe, juntarSemRepetir, lerPaginas, listaDaResposta, temMais, type Continuacao } from '@/components/ordens/leitura-das-ordens';
import {
  A_FAZER, EM_PRODUCAO, ENCERRADA, PENDENCIA, STATUS_TOM, apoioDe, fichaDe, grupoDe, podeCancelar, podeConcluir, podeIniciar, podeLiberar, quandoDe, rotuloDe,
  situacaoDe,
} from '@/components/ordens/ordem';

/* eslint-disable @typescript-eslint/no-explicit-any */
type DoPreparo = 'preparo' | 'previsto' | 'ajustes';
type Parte = 'ordens' | 'quadro' | 'relatorio' | DoPreparo;
const DO_PREPARO: readonly string[] = ['preparo', 'previsto', 'ajustes'] satisfies DoPreparo[];
const ID_TITULO = 'ordens-titulo';
const buscarOrdens = (consulta: string) => api.ordensProducao(consulta);
const PENDENTES = 'situacao=abertas&pendentes=true';
const ABERTAS = 'situacao=abertas';
const SITUACOES: Situacao<any>[] = [
  { rotulo: 'A fazer', filtro: (o) => grupoDe(o) === A_FAZER },
  { rotulo: 'Em produção', filtro: (o) => grupoDe(o) === EM_PRODUCAO },
  { rotulo: 'Pendências', filtro: (o) => grupoDe(o) === PENDENCIA, tom: 'critico' },
  { rotulo: 'Encerradas', filtro: (o) => grupoDe(o) === ENCERRADA },
];
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

// Tarefas → Pedidos de produção (mockup `mockups/regem-configuracoes.html`). Três partes:
//  • Ordens — a lista: o que ainda pede ação (a fazer, em produção e as pendências de lançamento),
//    sempre inteiro, e as encerradas do período escolhido.
//  • Quadro — as três colunas, como painel da produção interna.
//  • Relatório — planejado × produzido.
// Com o "Quanto preparar" ligado (mockup `mockups/regem-quanto-preparar.html`; só nuvem, desligado de fábrica), mais três: Preparo de hoje, Previsto
// e real e Ajustes. Sem ele, a tela é a de sempre.
export default function OrdensProducaoPage() {
  const router = useRouter();
  const [parte, setParte] = useState<Parte>('ordens');
  const comPreparo = usePreparoLigado() === true;
  const [porSalvar, setPorSalvar] = useState(0);
  const [indoPara, setIndoPara] = useState<Parte | null>(null);
  const [gestao, setGestao] = useState(false);
  const [lidas, setAbertas] = useState<any[] | null>(null);
  const [continuar, setContinuar] = useState<Continuacao>({ pendencias: '', abertas: '' });
  const [lendoMais, setLendoMais] = useState(false);
  const [lidasEncerradas, setEncerradas] = useState<any[] | null>(null);
  const [erroCarga, setErroCarga] = useState('');
  const [periodo, setPeriodo] = useState<string>(PERIODO_PADRAO);
  // O período das encerradas que ESTÃO na tela (o da leitura que pintou), não o da seleção (EST-R5-06).
  const [periodoLido, setPeriodoLido] = useState<string>(PERIODO_PADRAO);
  const periodoAgora = useRef(periodo);
  periodoAgora.current = periodo;
  // Só a leitura mais nova pinta — a do período anterior, chegando depois, é descartada (inclusive o erro dela) (V64). A carga e o
  // "Mostrar mais" em filas SEPARADAS (EST-R6-04): a continuação nunca descarta a troca de período e é presa à lista que gerou o cursor.
  const ler = useRef(cargaComContinuacao()).current;
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const [filtroSituacao, setFiltroSituacao] = useState('');
  const [filtroSetor, setFiltroSetor] = useState('');
  const [filtroResp, setFiltroResp] = useState('');
  const [agindo, setAgindo] = useState<string | null>(null);
  const [nova, setNova] = useState(false);
  const [concluindo, setConcluindo] = useState<any | null>(null);
  const [cancelando, setCancelando] = useState<any | null>(null);

  // Duas leituras: o que está ABERTO (sem período — uma pendência antiga não pode sumir) e o
  // que foi ENCERRADO no período. O corte é do servidor, antes do limite dele.
  // As abertas vêm INTEIRAS, página a página pelo cursor do servidor (EST-R4-09): com mais de 500
  // abertas, a pendência crítica antiga ficava atrás das 500 mais recentes. As pendências são pedidas
  // primeiro, já filtradas no servidor; o resto completa sem repetir (a mesma ordem vem uma vez só).
  // As TRÊS leituras são UMA vez de `ler` (EST-R5-06, rodada 5): escolher 30 dias e trocar para 7 antes da resposta — a de 7
  // voltava primeiro e a de 30 entrava depois, com as encerradas de 30 dias sob o rótulo "7 dias". Só a mais nova pinta (o erro
  // também), e o rótulo é o do período que ela leu.
  const carregar = useCallback((dias: string) => {
    setErroCarga('');
    return ler.carregar(
      () =>
        Promise.all([
          lerPaginas(buscarOrdens, PENDENTES),
          lerPaginas(buscarOrdens, ABERTAS),
          // "Últimos 7 dias" no dia da LOJA (EST-R1-97): a tela manda `dias=N` e o servidor resolve o início pelo fuso gravado dela.
          api.ordensProducao(`situacao=encerradas${consultaDosDias(dias) ? `&${consultaDosDias(dias)}` : ''}`).then(listaDaResposta),
        ]),
      ([p, a, e]) => {
        setAbertas(juntarSemRepetir(p.linhas, a.linhas));
        setContinuar(continuacaoDe(p, a));
        setEncerradas(e);
        setPeriodoLido(dias);
      },
      (e) => setErroCarga(e instanceof Error ? e.message : 'Erro ao carregar'),
    );
  }, [ler]);

  // "Mostrar mais" (EST-R4-09, rodada 5): as leituras que pararam no teto continuam de onde pararam, sem repetir. Na fila da
  // CONTINUAÇÃO (EST-R6-04): ela não descarta a troca de período em curso; e, se outra carga pintou a tela depois de ela sair, a
  // página (ou o erro) que chegar daqui é descartada — o cursor era da lista anterior.
  async function mostrarMais() {
    if (lendoMais || !temMais(continuar)) return;
    setLendoMais(true);
    const c = continuar;
    await ler.continuar(
      () =>
        Promise.all([
          c.pendencias ? lerPaginas(buscarOrdens, PENDENTES, c.pendencias) : Promise.resolve(null),
          c.abertas ? lerPaginas(buscarOrdens, ABERTAS, c.abertas) : Promise.resolve(null),
        ]),
      ([p, a]) => {
        setAbertas((antes) => juntarSemRepetir(antes ?? [], p?.linhas ?? [], a?.linhas ?? []));
        setContinuar(continuacaoDe(p, a));
      },
      (e) => toast.error(e instanceof Error ? e.message : 'Não deu para trazer mais ordens. Tente de novo.'),
    );
    setLendoMais(false);
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    // Cancelar e "repetir todo dia" o servidor só aceita de presidente, gerente e supervisão.
    setGestao(['presidente', 'gerente', 'supervisao', 'suporte'].includes(getCategoria() ?? ''));
  }, [router]);
  useEffect(() => {
    if (getToken()) void carregar(periodo);
  }, [carregar, periodo]);

  // `?aba=preparo` abre direto na parte do preparo, quando ela existe para esta pessoa.
  useEffect(() => {
    const aba = new URLSearchParams(window.location.search).get('aba') ?? '';
    if (comPreparo && DO_PREPARO.includes(aba) && (aba !== 'ajustes' || ehGestao())) setParte(aba as Parte);
  }, [comPreparo]);
  const irPara = (p: Parte) => (porSalvar && parte === 'ajustes' && p !== parte ? setIndoPara(p) : setParte(p));

  // Depois de uma ação (liberar, iniciar, concluir, cancelar, nova ordem): relê o período da tela de AGORA, não o do clique.
  const recarregar = () => carregar(periodoDaTela(periodoAgora));
  async function agir(o: any, pedido: () => Promise<unknown>, feito: string) {
    if (agindo) return;
    setAgindo(o.id);
    try {
      await pedido();
      toast.success(feito);
      await recarregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro');
    } finally {
      setAgindo(null);
    }
  }
  const liberar = (o: any) => void agir(o, () => api.liberarOrdem(o.id), 'Ordem liberada.');
  const iniciar = (o: any) => void agir(o, () => api.iniciarOrdem(o.id), 'Produção iniciada.');

  const semOrdens = erroCarga ? (
    <Card className="space-y-3 p-5 text-sm">
      <p role="alert">{erroCarga}</p>
      <Button type="button" variant="outline" size="sm" onClick={() => void recarregar()}>Tentar de novo</Button>
    </Card>
  ) : !lidas || !lidasEncerradas ? (
    <SkeletonList rows={6} />
  ) : null;
  // As partes do preparo não esperam as ordens, nem somem com a falha delas. Sem o preparo, a página inteira espera, como sempre.
  if (semOrdens && !comPreparo)
    return (
      <Shell eyebrow="Tarefas" title="Ordens de produção">
        {semOrdens}
      </Shell>
    );
  const abertas = lidas ?? [];
  const encerradas = lidasEncerradas ?? [];

  const ordens = [...abertas, ...encerradas];
  const pendencias = abertas.filter((o) => grupoDe(o) === PENDENCIA).length;
  const b = semAcento(busca);
  const setorDe = (o: any) => o.setorNome ?? 'Sem setor';
  const respDe = (o: any) => o.colaboradorNome ?? 'Sem responsável';
  const base = ordens.filter(
    (o) =>
      (!b || semAcento(fichaDe(o)).includes(b)) &&
      (!filtroSituacao || situacaoDe(o) === filtroSituacao) &&
      (!filtroSetor || setorDe(o) === filtroSetor) &&
      (!filtroResp || respDe(o) === filtroResp),
  );
  const linhas = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  const filtrando = !!(busca.trim() || filtroSituacao || filtroSetor || filtroResp || sit >= 0);
  const limpar = () => { setBusca(''); setFiltroSituacao(''); setFiltroSetor(''); setFiltroResp(''); setSit(-1); };
  // O rótulo das encerradas é o do período que a tela MOSTRA (o da leitura que pintou), não o da seleção ainda em leitura.
  const rotuloPeriodo = PERIODOS.find((p) => p.v === periodoLido)?.rotulo.toLowerCase() ?? '';
  const aviso = avisoDaLista({ continuar, abertas: abertas.length, pendencias, encerradas: encerradas.length });
  const ocupada = (o: any) => agindo === o.id;
  const acoesDe = (o: any): Acao<any>[] => [
    ...(podeLiberar(o) ? [{ rotulo: 'Liberar', icone: Check, aoClicar: liberar, ocupada }] : []),
    ...(podeIniciar(o) ? [{ rotulo: 'Iniciar', icone: Play, aoClicar: iniciar, ocupada }] : []),
    ...(podeConcluir(o) ? [{ rotulo: 'Concluir', icone: CheckCheck, aoClicar: setConcluindo, tom: 'primaria' as const, ocupada }] : []),
    ...(gestao && podeCancelar(o) ? [{ rotulo: 'Cancelar', icone: Ban, aoClicar: setCancelando, tom: 'perigo' as const, ocupada }] : []),
  ];

  const doPreparo = { aoAbrirOrdem: () => void recarregar(), aoVerOrdens: () => irPara('ordens') };

  return (
    <Shell eyebrow="Tarefas" title="Ordens de produção">
      <div className="space-y-4">
        <Partes<Parte>
          rotulo="Partes de Ordens de produção"
          ativa={parte}
          aoEscolher={irPara}
          partes={[
            ...(comPreparo ? [{ key: 'preparo' as const, label: 'Preparo de hoje' }] : []),
            { key: 'ordens', label: 'Ordens', conta: semOrdens ? null : abertas.length },
            { key: 'quadro', label: 'Quadro', conta: semOrdens ? null : abertas.filter((o) => [A_FAZER, EM_PRODUCAO].includes(grupoDe(o))).length },
            { key: 'relatorio', label: 'Relatório' },
            ...(comPreparo ? [{ key: 'previsto' as const, label: 'Previsto e real' }] : []),
            ...(comPreparo && ehGestao() ? [{ key: 'ajustes' as const, label: 'Ajustes' }] : []),
          ]}
        />

        {comPreparo && parte === 'preparo' && <PreparoDeHoje {...doPreparo} />}
        {comPreparo && parte === 'previsto' && <OPrevistoEOReal presidente={getCategoria() === 'presidente'} {...doPreparo} />}
        {comPreparo && parte === 'ajustes' && <AjustesDoPreparo aoPender={setPorSalvar} />}
        {(parte === 'ordens' || parte === 'quadro') && semOrdens}
        {parte === 'ordens' && !semOrdens && (
          <section className="space-y-3" aria-labelledby={ID_TITULO}>
            <TituloLista id={ID_TITULO} titulo="Ordens de produção" total={ordens.length} mostrando={linhas.length} um="ordem" varios="ordens"
              extra={`${pendencias ? `${plural(pendencias, 'pendência', 'pendências')} para lançar` : 'nenhuma pendência'} · encerradas: ${periodoLido ? rotuloPeriodo : 'todo o período'}`}>
              <Button type="button" onClick={() => setNova(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Nova ordem</Button>
            </TituloLista>
            {pendencias > 0 && (
              <p className="rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2 text-sm">
                <b>{plural(pendencias, 'ordem espera', 'ordens esperam')} lançamento.</b> São as que ficaram para lançar depois. Passado 1 dia da data prevista viram{' '}
                <b>pendência crítica</b> e exigem desfecho: lançar o resultado ou cancelar.
              </p>
            )}
            <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} />
            <Filtros>
              <FiltroBusca id="ordens-busca" valor={busca} aoMudar={setBusca} placeholder="Nome da ficha" />
              <FiltroSelect id="ordens-situacao" rotulo="Situação" todos="Todas as situações" opcoes={distintos(ordens, situacaoDe)} valor={filtroSituacao} aoMudar={setFiltroSituacao} />
              <FiltroSelect id="ordens-setor" rotulo="Setor" todos="Todos os setores" opcoes={distintos(ordens, setorDe)} valor={filtroSetor} aoMudar={setFiltroSetor} />
              <FiltroSelect id="ordens-responsavel" rotulo="Responsável" todos="Todas as pessoas" opcoes={distintos(ordens, respDe)} valor={filtroResp} aoMudar={setFiltroResp} />
              <FiltroSelect id="ordens-periodo" rotulo="Encerradas no período" opcoes={PERIODOS} valor={periodo} aoMudar={setPeriodo} />
            </Filtros>
            {aviso && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm" role="status">
                <span className="min-w-0 flex-1">{aviso}</span>
                {temMais(continuar) && (
                  <Button type="button" variant="outline" size="sm" onClick={() => void mostrarMais()} disabled={lendoMais} aria-busy={lendoMais}>
                    {lendoMais ? 'Trazendo…' : 'Mostrar mais'}
                  </Button>
                )}
              </div>
            )}

            {ordens.length === 0 ? (
              <Vazio>Nenhuma ordem em aberto nem encerrada neste período. Crie a primeira em “Nova ordem”.</Vazio>
            ) : linhas.length === 0 ? (
              <Vazio aoLimpar={limpar} />
            ) : (
              <ListaDados
                legenda="Ordens de produção"
                linhas={linhas}
                chave={(o) => o.id}
                nome={rotuloDe}
                colunas={[
                  { titulo: 'Ficha', celula: (o) => <NomeComApoio nome={fichaDe(o)} apoio={apoioDe(o)} /> },
                  { titulo: 'Data e hora', celula: (o) => <span className="whitespace-nowrap font-mono">{quandoDe(o)}</span> },
                  { titulo: 'Setor', celula: (o) => o.setorNome ?? '—' },
                  { titulo: 'Responsável', celula: (o) => o.colaboradorNome ?? '—' },
                  { titulo: 'Situação', celula: (o) => <Selo tom={STATUS_TOM[o.status] ?? 'neutro'}>{situacaoDe(o).toLowerCase()}</Selo> },
                ]}
                acoes={acoesDe}
              />
            )}
            {filtrando && linhas.length > 0 && (
              <p><Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button></p>
            )}
          </section>
        )}

        {parte === 'quadro' && !semOrdens && (
          <section className="space-y-3" aria-labelledby="quadro-titulo">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 id="quadro-titulo" tabIndex={-1} className="font-display text-xl font-bold outline-none">Quadro</h2>
                <p className={`text-sm ${texto2}`} role="status">
                  {abertas.filter((o) => grupoDe(o) === A_FAZER).length} a fazer · {abertas.filter((o) => grupoDe(o) === EM_PRODUCAO).length} em produção ·{' '}
                  {encerradas.length} {encerradas.length === 1 ? 'encerrada' : 'encerradas'} ({periodoLido ? rotuloPeriodo : 'todo o período'})
                  {pendencias > 0 ? ` · ${plural(pendencias, 'pendência', 'pendências')} na lista` : ''}
                </p>
              </div>
              <Button type="button" onClick={() => setNova(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Nova ordem</Button>
            </div>
            <QuadroOrdens ordens={ordens} gestao={gestao} agindo={agindo} aoLiberar={liberar} aoIniciar={iniciar} aoConcluir={setConcluindo} aoCancelar={setCancelando} />
          </section>
        )}

        {parte === 'relatorio' && <RelatorioOrdens />}
      </div>

      {indoPara && <SairSemSalvar aoFicar={() => setIndoPara(null)} aoSair={() => { setPorSalvar(0); setParte(indoPara); setIndoPara(null); }} />}
      {nova && <NovaOrdem gestao={gestao} voltarPara={ID_TITULO} aoFechar={() => setNova(false)} aoSalvar={() => { setNova(false); void recarregar(); }} />}
      {concluindo && <ConcluirOrdem ordem={concluindo} voltarPara={ID_TITULO} aoFechar={() => setConcluindo(null)} aoSalvar={() => { setConcluindo(null); void recarregar(); }} />}
      {cancelando && <CancelarOrdem ordem={cancelando} voltarPara={ID_TITULO} aoFechar={() => setCancelando(null)} aoCancelar={() => { setCancelando(null); void recarregar(); }} />}
    </Shell>
  );
}
