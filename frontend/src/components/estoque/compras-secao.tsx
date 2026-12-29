'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CalendarClock, Check, ClipboardList, List, ListPlus, MessageSquareText, Plus, Send, Sparkles, Trash2 } from 'lucide-react';
import { api, getCategoria, getColaboradorDaSessao, getUnidadeAtual, handleApiError, podePerm, podeVerFinanceiro } from '@/lib/api';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { chaveDaIntencao, donoDaIntencao, liberarIntencao, respostaDecidiu, sessaoDoNavegador } from '@/lib/intencao-pendente';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { faltaMarca, linhasDoPedido, marcaDaLinha, marcasDe, segundaMarcaDaLinha } from '@/lib/produto-compra';
import { ConferirCompra } from './compra-conferir';
import { InformarValidade } from './compra-validade';
import { GerarListaDoQueFaltou, VerItensDaCompra } from './compra-itens';
import { EscolhaProdutos, type Escolha } from './escolha-produtos';
import { EnviarPedido, textoDoEnvio } from './pedido-enviar';
import { PreviaDoPedido } from './pedido-previa';
import { useDiferencas } from './diferencas/usar-diferencas';
import { FaixaDosProntos, type OndePreencher } from './pedidos-prontos/faixa-dos-prontos';
import { GavetaDoPronto } from './pedidos-prontos/gaveta-do-pronto';
import { buscaDoPronto, comOsProntos, linhaDoPronto } from './pedidos-prontos/linhas-dos-prontos';
import { GavetaDoCaminho } from '@/components/compras/envio/gaveta-do-caminho';
import { useComprasLigadas } from '@/components/compras/use-compras-ligadas';
import { useLeitura } from '@/components/relatorios/leitura';
import { apiCompras } from '@/lib/api-compras-prontas';
import { mandaAoFornecedor, minuscula } from '@/lib/compras-prontas';
import { abertaAinda, doDocumento } from '@/lib/diferencas-da-entrega';
import { TOM_DO_ENVIO } from '@/lib/envio-ao-fornecedor';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import {
  FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, PERIODOS, PERIODO_PADRAO, Selo, Situacoes, TituloLista, Vazio,
  brl, consultaDoPeriodo, dataBr, diasAte, distintos, semAcento, texto2, type Situacao,
} from '@/components/ui/lista';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** A gaveta "Novo pedido de compra" na sessão da aba (`intencao-pendente.ts`, EST-R1-44). */
const TIPO_DO_PEDIDO = 'pedido-compra';
const recebida = (l: any) => l.status === 'recebida';
const atrasada = (l: any) => !recebida(l) && !!l.dataRecebimento && diasAte(l.dataRecebimento) < 0;
// Itens da lista RECEBIDA que vieram a menos do que o pedido (uma parte, ou nada).
const comFalta = (l: any) => (recebida(l) ? Number(l.itensComFalta) || 0 : 0);
// Itens da lista RECEBIDA que vieram diferentes: a menos, estragados, vencendo, outro produto.
const comDivergencia = (l: any) => recebida(l) && Number(l.itensComDivergencia) > 0;
// O que o valor da linha é (EST-R1-68): conferido só com a quantidade aferida em toda linha (`conferida` do servidor; o servidor
// antigo, sem o campo, segue como antes); recebido sem conferência é a estimativa do pedido.
const rotuloDoValor = (l: any) => (!recebida(l) ? 'estimado' : l.conferida === false ? 'estimativa · recebido sem conferência' : 'conferido');
// Itens recebidos com "não sei" na validade (mig 504): esperam alguém informar.
const pendentes = (l: any) => Number(l.validadesPendentes) || 0;
const SITUACOES: Situacao<any>[] = [
  { rotulo: 'Aguardando', filtro: (l) => !l.pronto && !recebida(l), tom: 'aviso' },
  { rotulo: 'Atrasados', filtro: atrasada, tom: 'critico' },
  { rotulo: 'Validade pendente', filtro: (l) => pendentes(l) > 0, tom: 'aviso' },
  { rotulo: 'Recebidos', filtro: recebida },
  { rotulo: 'Com falta', filtro: (l) => comFalta(l) > 0, tom: 'aviso' },
];
// O pedido que o Regem deixou pronto (compras prontas, mig 623): ainda não é pedido de compra, e só existe com a chave ligada.
const PRONTOS: Situacao<any> = { rotulo: 'Prontos para mandar', filtro: (l) => !!l.pronto, tom: 'aviso' };
const ID_TITULO = 'compras-titulo';
/** Enquanto uma mensagem ainda está saindo, a lista pergunta no que deu. */
const RELER_MS = 5_000;

// Aba Pedidos (até 10/10/2026 se chamava "Compras"; a chave e as rotas continuam `compras`): os
// pedidos de compra — os que aguardam (sempre à vista, com os atrasados) e os recebidos no período,
// com a falta de cada um à vista. O novo pedido abre na gaveta, com a prévia ao lado; enviar ao
// fornecedor (`pedido-enviar.tsx`), conferir e receber (`compra-conferir.tsx`), ver os itens,
// gerar o pedido do que faltou (`compra-itens.tsx`) e excluir, em diálogo.
export function ComprasSecao({ itens, fornecedores, aoMudarEstoque, aoIrPara }: {
  itens: any[]; fornecedores: any[]; aoMudarEstoque?: () => void;
  /** Leva a pessoa a preencher o que falta para o pedido sair pronto. */
  aoIrPara?: (onde: OndePreencher) => void;
}) {
  const [listas, setListas] = useState<any[] | null>(null);
  const [colabs, setColabs] = useState<any[]>([]);
  const [erro, setErro] = useState('');
  const [periodo, setPeriodo] = useState<string>(PERIODO_PADRAO);
  const [busca, setBusca] = useState('');
  // Pelo nome, e não pela posição: "Prontos para mandar" entra na frente quando a leitura chega. Vazia = todas.
  const [situacao, setSituacao] = useState('');
  const [fornecedor, setFornecedor] = useState('');
  const [responsavel, setResponsavel] = useState('');
  const [novo, setNovo] = useState(false);
  const [conferindo, setConferindo] = useState<any>(null);
  const [vendo, setVendo] = useState<any>(null);
  // Pedido aberto no diálogo "informar a validade" (mig 504).
  const [informando, setInformando] = useState<any>(null);
  // Pedido recebido com falta, aberto no diálogo "gerar pedido com o que faltou".
  const [faltou, setFaltou] = useState<any>(null);
  // Pedido aberto no diálogo "enviar ao fornecedor".
  const [enviando, setEnviando] = useState<any>(null);
  const [excluir, setExcluir] = useState<any>(null);
  const [excluindo, setExcluindo] = useState(false);
  const pedido = useRef(0);
  const verFin = podeVerFinanceiro();
  const prontas = useComprasLigadas();
  const leituraDosProntos = useLeitura(apiCompras.pedidos, 'prontos', prontas);
  const [pronto, setPronto] = useState<string | null>(null);
  // `?pronto=<id>` abre direto: é por onde um aviso manda a pessoa.
  useEffect(() => {
    const id = prontas ? new URLSearchParams(window.location.search).get('pronto') : null;
    if (!id) return;
    setPronto(id);
    // O endereço já foi atendido: recarregar a página não abre a gaveta de novo.
    window.history.replaceState(null, '', `${window.location.pathname}?aba=compras`);
  }, [prontas]);
  // O pedido que o Regem mandou, aberto em "O caminho".
  const [mandado, setMandado] = useState<any>(null);
  const [refazendo, setRefazendo] = useState(false);
  // O que chegou diferente num pedido recebido: só se lê quando algum da tela veio assim. Receber um pedido lê de novo.
  const [recebidosAgora, setRecebidosAgora] = useState(0);
  const { itens: diferencas, abrir: verDiferenca, gaveta: gavetaDaDiferenca } = useDiferencas({
    ligada: prontas && !!listas?.some(comDivergencia), versao: recebidosAgora, fornecedores, voltarPara: ID_TITULO,
  });
  // O que a pessoa acabou de resolver sai da tela quando os prontos releem: o foco que estava ali vai ao título, em vez de se perder.
  const resolveu = useRef(false);
  const lendoProntos = leituraDosProntos.carregando;
  const relerProntos = () => {
    resolveu.current = true;
    leituraDosProntos.recarregar();
  };
  useEffect(() => {
    if (lendoProntos || !resolveu.current) return;
    resolveu.current = false;
    if (document.activeElement === document.body) document.getElementById(ID_TITULO)?.focus();
  }, [lendoProntos]);
  const { dados: daConta, recarregar: relerAConta } = leituraDosProntos;
  const saindo = !!daConta && [...daConta.pedidos.map((p) => p.envio.ultimo), ...daConta.enviados].some((e) => e?.situacao === 'mandando');
  const relerJa = useRef(relerAConta);
  relerJa.current = relerAConta;
  useEffect(() => (saindo ? lerComAbaVisivel(() => relerJa.current(), RELER_MS) : undefined), [saindo]);

  const carregar = useCallback(async () => {
    const meu = ++pedido.current; // trocar o período depressa: só a última resposta vale
    setErro('');
    try {
      const [ls, cs] = await Promise.all([api.get(`/compras/listas${consultaDoPeriodo(periodo)}`), api.colaboradores().catch(() => [])]);
      if (meu !== pedido.current) return;
      setListas(Array.isArray(ls) ? (ls as any[]) : []);
      setColabs(Array.isArray(cs) ? (cs as any[]) : []);
    } catch (e) {
      if (meu !== pedido.current) return;
      setListas([]);
      setErro(e instanceof Error ? e.message : 'Erro ao carregar os pedidos');
    }
  }, [periodo]);
  useEffect(() => { carregar(); }, [carregar]);
  // A mensagem que acabou de sair pôs o pedido em Estoque › Pedidos, e ele ainda não está nesta lista: relê uma vez por pedido.
  const jaProcurados = useRef(new Set<string>());
  useEffect(() => {
    if (!listas) return;
    const faltam = (daConta?.enviados ?? []).flatMap(({ listaId }) => (listaId && !jaProcurados.current.has(listaId) && !listas.some((l) => l.id === listaId) ? [listaId] : []));
    if (!faltam.length) return;
    for (const id of faltam) jaProcurados.current.add(id);
    void carregar();
  }, [daConta, listas, carregar]);

  async function abrir(l: any, para: 'conferir' | 'ver' | 'faltou' | 'validade') {
    try {
      const det: any = await api.compraLista(l.id);
      if (para === 'conferir') setConferindo(det);
      else if (para === 'validade') setInformando(det);
      else if (para === 'faltou') setFaltou(det);
      else setVendo(det);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao abrir o pedido');
    }
  }
  async function refazerAConta() {
    if (refazendo) return;
    setRefazendo(true);
    try {
      const r = await apiCompras.refazer();
      if (r.conta?.falhou) toast.error('A conta não saiu de novo. Tente daqui a pouco.');
      else toast.success('Conta refeita agora.');
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui refazer a conta agora.'));
    } finally {
      setRefazendo(false);
      relerProntos();
    }
  }
  async function confirmarExclusao() {
    if (!excluir || excluindo) return;
    setExcluindo(true);
    try {
      await api.removerCompraLista(excluir.id);
      toast.success('Pedido excluído.');
      setExcluir(null);
      await carregar();
      document.getElementById(ID_TITULO)?.focus(); // a linha (e o botão que abriu) saiu da tela
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao excluir');
    } finally {
      setExcluindo(false);
    }
  }

  if (listas === null) return <SkeletonList rows={4} />;

  // O servidor é quem autoriza; aqui só não se oferece o que ele recusaria.
  const gestao = ['presidente', 'gerente', 'supervisao', 'suporte'].includes(getCategoria() ?? '');
  const podeCriar = gestao && podePerm('estoque', 'criar');
  const podeExcluir = gestao && podePerm('estoque', 'excluir');
  const podeReceber = podePerm('estoque', 'editar');

  const nomeForn = (l: any) => l.fornecedorNome ?? 'Sem fornecedor';
  const nomeResp = (l: any) => l.delegadoNome ?? 'Sem conferente';
  const b = semAcento(busca);
  const prontos = daConta?.ligado ? daConta.pedidos.map(linhaDoPronto) : [];
  // A mensagem que o Regem mandou por este pedido, até ele chegar.
  const caminhos = new Map((daConta?.enviados ?? []).map((e) => [e.listaId, e]));
  const caminhoDe = (l: any) => (recebida(l) ? undefined : caminhos.get(l.id));
  const seloDoCaminho = (l: any) => {
    const e = caminhoDe(l);
    return e && <span className="mt-1 block"><Selo tom={TOM_DO_ENVIO[e.situacao]}>{minuscula(e.selo)}</Selo></span>;
  };
  // A que mais pede alguém; as outras do mesmo pedido aparecem dentro da gaveta.
  const diferencaDe = (l: any) => (recebida(l) ? doDocumento(diferencas, 'pedido', l.id)[0] : undefined);
  const manda = mandaAoFornecedor(getCategoria());
  const todas: any[] = [...prontos, ...listas];
  const situacoes = daConta?.ligado ? [PRONTOS, ...SITUACOES] : SITUACOES;
  const sit = situacoes.findIndex((s) => s.rotulo === situacao);
  const base = todas.filter(
    (l) => (!b || semAcento(`${l.nome} ${nomeForn(l)}${l.pronto ? ` ${buscaDoPronto(l.pronto)}` : ''}`).includes(b)) && (!fornecedor || nomeForn(l) === fornecedor) && (!responsavel || nomeResp(l) === responsavel),
  );
  const linhas = sit < 0 ? base : base.filter(situacoes[sit].filtro);
  const filtrando = !!(busca.trim() || fornecedor || responsavel || sit >= 0);
  const limpar = () => { setBusca(''); setFornecedor(''); setResponsavel(''); setSituacao(''); };
  // Quem preenche cada coisa que falta; a porta de cada tela confere de novo.
  const podeIr = (onde: OndePreencher) =>
    !!aoIrPara && (onde === 'fornecedor' ? ['presidente', 'gerente', 'suporte'].includes(getCategoria() ?? '') && podePerm('cadastros', 'ver') : podePerm('estoque', 'editar'));
  const aReceber = linhas.filter((l) => !recebida(l)).reduce((s, l) => s + Number(l.valorEstimado ?? 0), 0);
  const prazo = (l: any) => {
    if (!l.dataRecebimento) return 'sem data marcada';
    const d = diasAte(l.dataRecebimento);
    return d === 0 ? 'hoje' : d > 0 ? `em ${d} dia(s)` : `${-d === 1 ? '1 dia' : `${-d} dias`} de atraso`;
  };

  return (
    <section className="space-y-3" aria-labelledby={ID_TITULO}>
      <TituloLista id={ID_TITULO} titulo="Pedidos" total={todas.length} mostrando={linhas.length} um="pedido" varios="pedidos"
        extra={[periodo ? `recebidos nos ${PERIODOS.find((p) => p.v === periodo)?.rotulo.toLowerCase()}` : 'todo o período', verFin ? `${brl(aReceber)} a receber` : ''].filter(Boolean).join(' · ')}>
        {podeCriar && <Button type="button" onClick={() => setNovo(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Novo pedido</Button>}
      </TituloLista>
      {erro && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium">{erro}</p>}
      {prontas && (
        <FaixaDosProntos leitura={leituraDosProntos} podeIr={podeIr} aoIrPara={(onde) => aoIrPara?.(onde)} aoRefazer={podeCriar ? refazerAConta : undefined} refazendo={refazendo} />
      )}
      <Situacoes base={base} opcoes={situacoes} valor={sit} aoMudar={(i) => setSituacao(situacoes[i]?.rotulo ?? '')} />
      <Filtros>
        <FiltroBusca id="compras-busca" valor={busca} aoMudar={setBusca} placeholder="Nome do pedido ou fornecedor" />
        <FiltroSelect id="compras-periodo" rotulo="Recebidos no período" opcoes={PERIODOS} valor={periodo} aoMudar={setPeriodo} />
        <FiltroSelect id="compras-fornecedor" rotulo="Fornecedor" todos="Todos os fornecedores" opcoes={distintos(todas, nomeForn)} valor={fornecedor} aoMudar={setFornecedor} />
        <FiltroSelect id="compras-responsavel" rotulo="Conferente" todos="Todos os conferentes" opcoes={distintos(todas, nomeResp)} valor={responsavel} aoMudar={setResponsavel} />
      </Filtros>

      {todas.length === 0 ? (
        <Vazio>Nenhum pedido de compra. Faça um com os produtos e as quantidades — o que está abaixo do mínimo já vem sugerido.</Vazio>
      ) : linhas.length === 0 ? (
        <Vazio aoLimpar={limpar} />
      ) : (
        <ListaDados
          legenda="Pedidos de compra"
          linhas={linhas}
          chave={(l) => l.id}
          nome={(l) => l.nome}
          colunas={comOsProntos([
            { titulo: 'Pedido', celula: (l) => <NomeComApoio nome={l.nome} apoio={[nomeForn(l), textoDoEnvio(l)].filter(Boolean).join(' · ')} /> },
            { titulo: 'Itens', celula: (l) => <span className="font-mono">{l.itens}</span> },
            {
              titulo: 'Previsão',
              celula: (l) => (
                <>
                  <span className="font-mono">{l.dataRecebimento ? dataBr(l.dataRecebimento) : '—'}</span>
                  {!recebida(l) && <span className={`block text-xs ${atrasada(l) ? 'font-semibold text-foreground' : texto2}`}>{prazo(l)}</span>}
                </>
              ),
            },
            { titulo: 'Conferente', celula: (l) => l.delegadoNome ?? '—' },
            ...(verFin
              ? [{
                  titulo: 'Valor',
                  celula: (l: any) => (
                    <>
                      <span className="whitespace-nowrap font-mono">{Number(l.valorEstimado) > 0 ? brl(l.valorEstimado) : '—'}</span>
                      {/* Antes de receber é estimativa (pedido × valor informado); depois, o que chegou × o valor da nota. Recebido SEM
                          conferência (EST-R1-68: a nota do Mister com "Não"), ninguém aferiu a quantidade: o valor é a estimativa. */}
                      {Number(l.valorEstimado) > 0 && <span className={`block text-xs ${texto2}`}>{rotuloDoValor(l)}{l.notaRef ? ` · nota ${l.notaRef}` : ''}</span>}
                      {Number(l.itensSemCusto) > 0 && <span className={`block text-xs ${texto2}`}>{l.itensSemCusto} sem custo</span>}
                    </>
                  ),
                }]
              : []),
            {
              titulo: 'Situação',
              celula: (l) => (
                <>
                  {recebida(l) ? <Selo tom="ok">recebido</Selo> : atrasada(l) ? <Selo tom="critico">atrasado</Selo> : <Selo tom="aviso">aguardando</Selo>}
                  {seloDoCaminho(l)}
                  {comFalta(l) > 0 && (
                    <span className="mt-0.5 block text-xs font-semibold">
                      {comFalta(l)} {comFalta(l) === 1 ? 'item' : 'itens'} com falta{l.temListaDoQueFaltou ? ' · já pedido de novo' : ''}
                    </span>
                  )}
                  {diferencaDe(l) && (
                    <span className="mt-0.5 block text-xs">
                      <b className="block break-words">{diferencaDe(l)?.titulo}</b>
                      <span className={`block break-words ${texto2}`}>{diferencaDe(l)?.sub}</span>
                    </span>
                  )}
                  {pendentes(l) > 0 && (
                    <span className="mt-1 block">
                      <Selo tom="aviso">validade pendente</Selo>
                      <span className="mt-0.5 block text-xs font-semibold">{pendentes(l) === 1 ? '1 validade a confirmar' : `${pendentes(l)} validades a confirmar`}</span>
                    </span>
                  )}
                </>
              ),
            },
          ], new Set(prontos.map((l) => l.pronto.loja.id)).size > 1)}
          acoes={(l) => l.pronto ? [{ rotulo: 'Abrir', icone: ClipboardList, aoClicar: (x: any) => setPronto(x.pronto.id), tom: 'primaria' as const }] : [
            ...(!recebida(l) && podeReceber ? [{ rotulo: 'Conferir e receber', icone: Check, aoClicar: (x: any) => abrir(x, 'conferir'), tom: 'primaria' as const }] : []),
            ...(pendentes(l) > 0 && podeReceber ? [{ rotulo: 'Informar a validade', icone: CalendarClock, aoClicar: (x: any) => abrir(x, 'validade'), tom: 'primaria' as const }] : []),
            ...(caminhoDe(l) ? [{ rotulo: 'Ver o caminho', icone: MessageSquareText, aoClicar: setMandado }] : []),
            ...[diferencaDe(l)].flatMap((d) => (d ? [{ rotulo: 'Ver a diferença', icone: ClipboardList, aoClicar: () => verDiferenca(d.id), tom: abertaAinda(d) ? ('primaria' as const) : undefined }] : [])),
            ...(comFalta(l) > 0 && !l.temListaDoQueFaltou && podeCriar ? [{ rotulo: 'Gerar pedido com o que faltou', icone: ListPlus, aoClicar: (x: any) => abrir(x, 'faltou') }] : []),
            ...(!recebida(l) && podeCriar ? [{ rotulo: 'Enviar ao fornecedor', icone: Send, aoClicar: setEnviando }] : []),
            { rotulo: 'Ver itens', icone: List, aoClicar: (x: any) => abrir(x, 'ver') },
            ...(podeExcluir ? [{ rotulo: 'Excluir', icone: Trash2, aoClicar: setExcluir, tom: 'perigo' as const }] : []),
          ]}
        />
      )}
      {filtrando && linhas.length > 0 && (
        <p><Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button></p>
      )}

      {novo && (
        <NovaListaForm itens={itens} fornecedores={fornecedores} colabs={colabs} verFin={verFin}
          aoFechar={() => setNovo(false)}
          aoSalvar={(criado) => {
            setNovo(false);
            carregar();
            // Pedido com fornecedor: a tela já oferece enviar a ele (não é obrigatório).
            if (criado?.id && criado.fornecedorId) setEnviando(criado);
          }} />
      )}
      {pronto && (
        <GavetaDoPronto key={pronto} id={pronto} podePedir={podeCriar} voltarPara={ID_TITULO} aoFechar={() => setPronto(null)} aoMudar={relerProntos}
          aoEscrever={(feito) => { setPronto(null); setEnviando(feito); carregar(); }}
          aoMandar={() => { setPronto(null); relerProntos(); carregar(); }} />
      )}
      {gavetaDaDiferenca}
      {mandado && caminhoDe(mandado) && (
        <GavetaDoCaminho key={mandado.id} nome={mandado.nome} envio={caminhoDe(mandado)!} manda={manda} voltarPara={ID_TITULO} aoFechar={() => setMandado(null)} aoMudar={relerAConta}
          aoReceber={podeReceber ? () => { setMandado(null); abrir(mandado, 'conferir'); } : undefined}
          aoEscrever={podeCriar ? () => { setMandado(null); setEnviando(mandado); } : undefined} />
      )}
      {conferindo && (
        <ConferirCompra lista={conferindo} fornecedores={fornecedores} aoFechar={() => setConferindo(null)}
          aoReceber={async (itensComFalta) => {
            const recebidaAgora = conferindo;
            setConferindo(null);
            setRecebidosAgora((n) => n + 1);
            await carregar();
            document.getElementById(ID_TITULO)?.focus(); // o botão "Conferir e receber" da linha deixou de existir
            aoMudarEstoque?.();
            // Veio a menos: a falta fica na lista e a tela já oferece pedir de novo.
            if (itensComFalta > 0 && podeCriar) abrir(recebidaAgora, 'faltou');
          }} />
      )}
      {informando && (
        <InformarValidade lista={informando} voltarPara={ID_TITULO} aoFechar={() => setInformando(null)}
          aoSalvar={async () => { setInformando(null); await carregar(); document.getElementById(ID_TITULO)?.focus(); aoMudarEstoque?.(); }} />
      )}
      {vendo && (
        <VerItensDaCompra lista={vendo} verFin={verFin} podeGerar={podeCriar} aoFechar={() => setVendo(null)}
          aoGerar={() => { setFaltou(vendo); setVendo(null); }} />
      )}
      {faltou && (
        <GerarListaDoQueFaltou lista={faltou} voltarPara={ID_TITULO} aoFechar={() => setFaltou(null)}
          aoGerar={async () => { setFaltou(null); await carregar(); document.getElementById(ID_TITULO)?.focus(); }} />
      )}
      {enviando && (
        <EnviarPedido pedido={enviando} voltarPara={ID_TITULO} aoFechar={() => setEnviando(null)}
          aoMarcar={async () => { setEnviando(null); await carregar(); document.getElementById(ID_TITULO)?.focus(); }} />
      )}
      {excluir && (
        <Dialogo alerta titulo="Excluir pedido de compra" aoFechar={() => setExcluir(null)} voltarPara={ID_TITULO}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setExcluir(null)} disabled={excluindo}>Cancelar</Button>
              <Button type="button" variant="destructive" onClick={confirmarExclusao} disabled={excluindo}>{excluindo ? 'Excluindo…' : 'Excluir pedido'}</Button>
            </>
          }>
          <div className="space-y-3 text-sm">
            <p>Excluir <b>{excluir.nome}</b>?</p>
            <p className="rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2">
              {recebida(excluir)
                ? 'O pedido sai da tela. O que entrou no estoque por ele e a conta a pagar continuam valendo.'
                : 'O pedido sai da tela e ninguém mais é avisado do recebimento. Nada entrou no estoque por ele.'}{' '}
              Não dá para desfazer por aqui.
            </p>
          </div>
        </Dialogo>
      )}
    </section>
  );
}

// ── novo pedido (gaveta larga, com a prévia ao lado) ────────────────────────────────────────
function NovaListaForm({ itens, fornecedores, colabs, verFin, aoFechar, aoSalvar }: { itens: any[]; fornecedores: any[]; colabs: any[]; verFin: boolean; aoFechar: () => void; aoSalvar: (criado: any) => void }) {
  const formId = useId();
  const [nome, setNome] = useState('');
  const [fornecedorId, setFornecedorId] = useState('');
  const [dataRecebimento, setDataRecebimento] = useState('');
  const [vencimento, setVencimento] = useState('');
  const [delegadoId, setDelegadoId] = useState('');
  const [enviarKds, setEnviarKds] = useState(true);
  const [enviarDashboard, setEnviarDashboard] = useState(true);
  const [escolha, setEscolha] = useState<Escolha>({});
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);

  const comQtd = Object.entries(escolha).filter(([id, l]) => Number(l.quantidade) > 0 && itens.some((i) => i.id === id));
  const total = comQtd.reduce((s, [, l]) => s + Number(l.quantidade) * (Number(l.custoUnitario) || 0), 0);
  // Produto com duas ou mais marcas: o pedido só sai com a marca escolhida (o servidor recusa sem).
  const porId = new Map<string, any>(itens.map((i) => [i.id, i]));
  const semMarca = comQtd.filter(([id, l]) => faltaMarca(marcasDe(porId.get(id)), l.marca));
  const falta = nome.trim().length < 2 || comQtd.length === 0 || semMarca.length > 0;

  async function sugerir() {
    try {
      const s: any[] = await api.comprasSugestao();
      if (!s.length) { toast.info('Nenhum produto abaixo do mínimo.'); return; }
      const n: Escolha = { ...escolha };
      // Mantém o custo e a marca que a pessoa já tinha informado para o produto.
      for (const r of s) n[r.itemId] = { ...n[r.itemId], quantidade: String(r.sugerido), custoUnitario: n[r.itemId]?.custoUnitario ?? '' };
      setEscolha(n);
      toast.success(`${s.length} produto(s) abaixo do mínimo marcados, com a quantidade sugerida.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao sugerir');
    }
  }
  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (falta || salvando) return;
    setErro('');
    setSalvando(true);
    const corpo = {
      nome: nome.trim(),
      fornecedorId: fornecedorId || undefined,
      dataRecebimento: dataRecebimento || undefined,
      vencimento: vencimento || undefined,
      delegadoId: delegadoId || undefined,
      enviarKds,
      enviarDashboard,
      itens: comQtd.map(([itemId, l]) => ({
        itemId,
        quantidade: Number(l.quantidade),
        custoUnitario: l.custoUnitario ? Number(l.custoUnitario) : undefined,
        marca: marcaDaLinha(marcasDe(porId.get(itemId)), l.marca) || undefined,
        marcaAlternativa: segundaMarcaDaLinha(marcasDe(porId.get(itemId)), l.marca, l.marcaAlternativa) || undefined,
        // A unidade que a gaveta mostrou (EST-R1-72): trocada no cadastro depois de abrir, o servidor recusa (409).
        unidade: porId.get(itemId)?.unidadeMedida || undefined,
      })),
    };
    // A INTENÇÃO deste pedido (EST-R1-44, auditoria do Estoque, prompt único; V149): o reenvio depois de a resposta se perder leva a
    // MESMA chave e o servidor devolve o pedido já criado (o cabeçalho e as linhas gravados juntos), em vez de nascer o segundo —
    // e sobrevive ao recarregar (`intencao-pendente.ts`). O servidor compara o conteúdo (outro = 409), então a pendente vale para
    // qualquer conteúdo. Só a resposta (ou a recusa) a libera.
    const armazem = sessaoDoNavegador();
    const dono = donoDaIntencao(getColaboradorDaSessao(), getUnidadeAtual());
    const chave = chaveDaIntencao(armazem, TIPO_DO_PEDIDO, dono, corpo, uuid, { qualquerConteudo: true }); // ANTES do envio
    try {
      const criado: any = await api.criarCompraLista({ chave, ...corpo });
      liberarIntencao(armazem, TIPO_DO_PEDIDO, chave);
      toast.success('Pedido criado.');
      aoSalvar(criado);
    } catch (err) {
      if (respostaDecidiu(err)) liberarIntencao(armazem, TIPO_DO_PEDIDO, chave); // recusado (4xx): a próxima é outra intenção
      setErro(err instanceof Error ? err.message : 'Erro ao criar');
      setSalvando(false);
    }
  }

  return (
    <Gaveta
      larga
      titulo="Novo pedido de compra"
      aoFechar={aoFechar}
      rodape={
        <>
          <span className={`mr-auto self-center text-sm ${texto2}`} role="status" aria-live="polite">
            {comQtd.length} produto(s) com quantidade{verFin && total > 0 ? ` · ${brl(total)} estimado` : ''}
            {semMarca.length > 0 && <b className="block text-foreground">Falta escolher a marca de {semMarca.length} produto(s).</b>}
          </span>
          <Button type="button" variant="outline" onClick={aoFechar}>Cancelar</Button>
          <Button type="submit" form={formId} disabled={falta || salvando}>{salvando ? 'Criando…' : 'Criar pedido'}</Button>
        </>
      }
    >
      <form id={formId} onSubmit={salvar} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="compra-nome">Nome do pedido</Label>
            <Input id="compra-nome" data-foco-inicial value={nome} onChange={(e) => setNome(e.target.value)} required minLength={2} placeholder="Ex.: Compra da semana" autoComplete="off" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="compra-forn">Fornecedor (opcional)</Label>
            <Select id="compra-forn" value={fornecedorId} onChange={(e) => setFornecedorId(e.target.value)} aria-describedby="compra-forn-ajuda">
              <option value="">— sem fornecedor —</option>
              {fornecedores.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </Select>
            <p id="compra-forn-ajuda" className={`text-xs ${texto2}`}>Com fornecedor, ao criar o pedido a tela oferece enviar a ele por WhatsApp ou e-mail.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="compra-resp">Conferente (opcional)</Label>
            <Select id="compra-resp" value={delegadoId} onChange={(e) => setDelegadoId(e.target.value)} aria-describedby="compra-resp-ajuda">
              <option value="">— ninguém —</option>
              {colabs.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </Select>
            <p id="compra-resp-ajuda" className={`text-xs ${texto2}`}>Quem confere o pedido quando ele chegar na loja.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="compra-data">Previsão de recebimento</Label>
            <Input id="compra-data" type="date" value={dataRecebimento} onChange={(e) => setDataRecebimento(e.target.value)} aria-describedby="compra-data-ajuda" />
            {/* P3 de "Pedidos e recebimento" (PR-6): o aviso do Mister no dia seguinte à previsão, às 10h, até receber. */}
            <p id="compra-data-ajuda" className={`text-xs ${texto2}`}>Passou da data sem receber: o Mister avisa no dia seguinte.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="compra-venc">Data de pagamento</Label>
            <Input id="compra-venc" type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} aria-describedby="compra-venc-ajuda" />
            <p id="compra-venc-ajuda" className={`text-xs ${texto2}`}>Pode ficar para a conferência. Em branco nos dois, usa o prazo do fornecedor.</p>
          </div>
        </div>
        <div>
          <Button type="button" variant="outline" onClick={sugerir}><Sparkles className="h-4 w-4" aria-hidden="true" /> Sugerir do estoque baixo</Button>
        </div>
        {/* A escolha dos produtos e, ao lado, a prévia do pedido (abaixo dela no celular). */}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_19rem]">
          <EscolhaProdutos itens={itens} valor={escolha} aoMudar={setEscolha} comQuantidade deCompra rotulo="Produtos e quantidades" />
          <PreviaDoPedido linhas={linhasDoPedido(itens, escolha)} verFin={verFin}
            aoTirar={(id) => setEscolha((e) => { const n = { ...e }; delete n[id]; return n; })} />
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <label className="flex min-h-10 items-center gap-2">
            <input type="checkbox" className="h-5 w-5 accent-primary" checked={enviarKds} onChange={(e) => setEnviarKds(e.target.checked)} /> Avisar no KDS ao receber
          </label>
          <label className="flex min-h-10 items-center gap-2">
            <input type="checkbox" className="h-5 w-5 accent-primary" checked={enviarDashboard} onChange={(e) => setEnviarDashboard(e.target.checked)} /> Avisar no painel
          </label>
        </div>
        {erro && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium">{erro}</p>}
      </form>
    </Gaveta>
  );
}
