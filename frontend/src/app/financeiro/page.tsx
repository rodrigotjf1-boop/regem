'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Pencil, Trash2 } from 'lucide-react';
import { api, getCategoria, getToken, podePerm, podeVerFinanceiro } from '@/lib/api';
import { Shell } from '@/components/app-shell/shell';
import { Card } from '@/components/ui/card';
import { usePortaDaAgenda } from '@/components/financeiro/agenda/porta';
import { AbaDaAgenda } from '@/components/financeiro/agenda/secao-da-agenda';
import { BlocoDoCaixa } from '@/components/financeiro/caixa/bloco-do-caixa';
import { usePortaDoCaixa } from '@/components/financeiro/caixa/porta';
import { FormasPagamentoCard } from '@/components/financeiro/formas-pagamento-card';
import { GavetaDaConta } from '@/components/financeiro/contas/gaveta-da-conta';
import { usePortaDasContas } from '@/components/financeiro/contas/porta';
import { SecaoDasContas } from '@/components/financeiro/contas/secao-das-contas';
import { usePortaDoPacote } from '@/components/financeiro/pacote/porta';
import { AbaDoPacote } from '@/components/financeiro/pacote/secao-do-pacote';
import { AbaDoConsumo } from '@/components/lucro/consumo/contas-de-consumo';
import { useLucroLigado } from '@/components/lucro/use-lucro-ligado';
import { SkeletonList } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { EntityForm, type FieldDef } from '@/components/cadastros/entity-form';
import { Partes } from '@/components/ui/partes';
import { ResponsiveTable, type Column } from '@/components/ui/responsive-table';
import { NO_SERVIDOR_DA_LOJA, SoPelaNuvem } from '@/components/ui/so-pela-nuvem';
import { lerConsumoDisponivel } from '@/lib/api-lucro';
import { lerValorDigitado } from '@/lib/valor-digitado';
import { diaBr, type ListaDeContas } from '@/lib/contas-a-pagar';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { janelaLida, opcoesDaJanela, podeSalvarJanela, situacaoDaJanela, JANELA_PADRAO } from '@/lib/janela-do-espelho';
import { chavesAteDarCerto } from '@/lib/intencao-do-caixa';
import { uuid } from '@/lib/uuid';
import { toast } from '@/lib/toast';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/* eslint-disable @typescript-eslint/no-explicit-any */

const brl = (n: number) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const RECORR: Record<string, string> = {
  nenhuma: '',
  semanal: 'semanal',
  quinzenal: 'quinzenal',
  mensal: 'mensal',
};

const FILTROS = [
  { valor: 'pagar', label: 'A pagar' },
  { valor: 'receber', label: 'A receber' },
  { valor: 'pago', label: 'Pagos' },
];
/** A aba da agenda de impostos e obrigações: só aparece quando o servidor diz que ela está ligada. */
const IMPOSTOS = { valor: 'impostos', label: 'Impostos e obrigações' };
/** A aba do pacote do contador, do mesmo jeito. */
const PACOTE = { valor: 'pacote', label: 'Pacote do contador' };
/** A aba da luz, da água, do gás e da internet, do mesmo jeito. */
const CONSUMO = { valor: 'consumo', label: 'Contas de consumo' };

/** O item do menu tocado com a página já aberta muda só o endereço: quem lê a parte pedida é esta peça, e não a montagem da página. */
function ParteDoEndereco({ aoPedir }: { aoPedir: (q: { has: (nome: string) => boolean }) => void }) {
  const q = useSearchParams();
  const pedir = useRef(aoPedir);
  pedir.current = aoPedir;
  useEffect(() => pedir.current(q), [q]);
  return null;
}

/** Contas por página (FIN-R3-13): a lista para em 100 e o "Carregar mais" traz as seguintes — antes, a 301ª nunca aparecia. */
const PAGINA = 100;
const daAba = (f: string, soRecebidos = false): [string | undefined, string] => (f === 'pago' ? [soRecebidos ? 'receber' : undefined, 'pago'] : [f, 'aberto']);

export default function FinanceiroPage() {
  const router = useRouter();
  // Títulos/resumo/fluxo/DRE exigem a permissão "financeiro". Sem ela, o usuário
  // só gerencia as formas de pagamento (operacional). Trava real é no servidor.
  // V35 (ERR-513, ERR-547): a permissão vem do token do navegador — o servidor desenha sem token. Em estado, lida depois
  // do primeiro desenho (`null` = ainda não leu: nem o aviso do gerente nem os quadros aparecem até lá).
  const [isPresidente, setIsPresidente] = useState<boolean | null>(null);
  const [presidente, setPresidente] = useState(false);
  const [verValores, setVerValores] = useState(false);
  /** O pacote do contador é do presidente e do gerente, tenha ele a permissão "financeiro" ou não: o que ele vê é só o que falta da loja dele. */
  const [doPacote, setDoPacote] = useState<boolean | null>(null);
  useEffect(() => {
    const categoria = getCategoria();
    setIsPresidente(podePerm('financeiro'));
    setPresidente(categoria === 'presidente');
    setDoPacote(categoria === 'presidente' || categoria === 'gerente');
    setVerValores(podeVerFinanceiro());
  }, []);
  // As contas a pagar com a conferência de quem recebe (fase C2): quem diz qual tela mostrar é o servidor. Desligada, a de sempre.
  const { porta, tentar } = usePortaDasContas(isPresidente === true);
  const ligada = porta.tipo === 'ligada';
  // A agenda de impostos pergunta junto, e a página não espera por ela: desligada, tudo continua como é hoje.
  const agenda = usePortaDaAgenda(isPresidente === true);
  const pacote = usePortaDoPacote(doPacote === true);
  // As contas de consumo seguem a mesma regra do pacote: o gerente vê as da loja dele, sem os valores.
  const consumo = useLucroLigado(lerConsumoDisponivel);
  // O caixa dos próximos dias toma o lugar do fluxo de 30 dias. Desligado, o fluxo continua onde está.
  const caixa = usePortaDoCaixa(isPresidente === true);
  // Com ela, quem não tem "Ver valores em R$" fica só com a lista das contas a pagar, que já vem do servidor sem os valores; e o
  // gerente vê só os recebidos: as contas pagas de aluguel e de seguro são do presidente.
  const comValores = porta.tipo === 'desligada' || presidente || verValores;
  const soRecebidos = ligada && !presidente;
  const [resumo, setResumo] = useState<any>(null);
  const [fluxo, setFluxo] = useState<any>(null);
  const [dre, setDre] = useState<any>(null);
  const [titulos, setTitulos] = useState<any[] | null>(null);
  // De qual aba é a lista que está na tela: a da aba anterior nunca aparece sob a aba nova (FIN-R2-31).
  const [titulosDe, setTitulosDe] = useState<string | null>(null);
  const [fornecedores, setFornecedores] = useState<any[]>([]);
  const [filtro, setFiltro] = useState('pagar');
  const [ver, setVer] = useState(0);
  const [erro, setErro] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editVals, setEditVals] = useState<any>(null);
  // Config: janela de espelho que o servidor local puxa da nuvem (empresa.mirror_dias).
  // EDGE-R2-21 (V37): nasce SEM valor ("não li" ≠ 60) — com a leitura que não trouxe o valor, o Salvar gravava 60 por cima da
  // janela configurada. `mirrorSemValor` = a leitura terminou (falhou ou veio sem o campo) e não há valor lido para mostrar.
  const [mirrorDias, setMirrorDias] = useState<number | null>(null);
  const [mirrorSemValor, setMirrorSemValor] = useState(false);
  const [snapshotHora, setSnapshotHora] = useState('06:00');
  const [savingSnap, setSavingSnap] = useState(false);
  const [snapMsg, setSnapMsg] = useState('');
  const [savingMirror, setSavingMirror] = useState(false);
  const [mirrorMsg, setMirrorMsg] = useState('');
  const [pagando, setPagando] = useState<null | {
    id: string;
    tipo: string;
    descricao: string;
    saldo: number;
    chave: string;
    valor: string;
    forma: string;
  }>(null);
  const [pagandoOcupado, setPagandoOcupado] = useState(false);
  /** A conta paga que está aberta na gaveta das contas conferidas. */
  const [contaPaga, setContaPaga] = useState<string | null>(null);
  const chavesDoEstorno = useRef(chavesAteDarCerto(uuid));
  // Uma chave por formulário de conta nova (FIN-R3-06): o "Cadastrar conta" de novo depois de a resposta se perder devolve a
  // conta já criada, em vez de criar outra. Troca a cada cadastro feito.
  const chaveDoCadastro = useRef(uuid());
  // A aba de AGORA (FIN-R2-31): a recarga depois de estornar, pagar ou excluir é da aba que está na tela quando a ação
  // termina — a que estava no clique deixava a lista em "carregando" para sempre se a pessoa trocou de aba no meio.
  const filtroAtual = useRef(filtro);
  filtroAtual.current = filtro;
  const naAgenda = filtro === IMPOSTOS.valor;
  const temAgenda = agenda.porta.tipo === 'ligada' || agenda.porta.tipo === 'erro' || (naAgenda && agenda.porta.tipo === 'lendo');
  const noPacote = filtro === PACOTE.valor;
  const temPacote = pacote.porta.tipo === 'ligada' || pacote.porta.tipo === 'erro' || (noPacote && pacote.porta.tipo === 'lendo');
  const noConsumo = filtro === CONSUMO.valor;
  const temConsumo = consumo === true || (noConsumo && consumo === null);
  /** Nas abas da agenda, do pacote e do consumo, nada das contas aparece. */
  const foraDasContas = naAgenda || noPacote || noConsumo;
  // O link de um aviso da agenda (`?obrigacao=`), o de uma guia que o escritório mandou (`?chegou=`) e o dos ajustes dela (`?impostos=`) abrem
  // na aba dela; o do pacote do contador (`?pacote=`) e o das contas de consumo (`?consumo=`), na deles. Com a aba desligada, ou se o servidor
  // a desligou, volta para "A pagar".
  const abrirAParte = (q: { has: (nome: string) => boolean }) => {
    if (q.has('obrigacao') || q.has('chegou') || q.has('impostos')) setFiltro(IMPOSTOS.valor);
    else if (q.has('pacote')) setFiltro(PACOTE.valor);
    else if (q.has('consumo')) setFiltro(CONSUMO.valor);
  };
  useEffect(() => {
    if (naAgenda && agenda.porta.tipo === 'desligada') setFiltro('pagar');
    if (noPacote && (doPacote === false || pacote.porta.tipo === 'desligada')) setFiltro('pagar');
    if (noConsumo && consumo === false) setFiltro('pagar');
  }, [naAgenda, agenda.porta.tipo, noPacote, doPacote, pacote.porta.tipo, noConsumo, consumo]);
  /** "Ver em Contas a pagar": a gaveta da conta abre pelo endereço, como o link de um aviso. */
  const verNasContas = (contaId: string | null) => {
    window.history.replaceState(null, '', contaId && ligada ? `${window.location.pathname}?conta=${contaId}` : window.location.pathname);
    setFiltro('pagar');
  };
  /** "Conferir" no pacote do contador: a gaveta da guia abre em Impostos e obrigações, pelo endereço. */
  const conferirAGuia = (id: string) => {
    window.history.replaceState(null, '', `${window.location.pathname}?chegou=${encodeURIComponent(id)}`);
    setFiltro(IMPOSTOS.valor);
  };
  const [temMais, setTemMais] = useState(false);
  const [carregandoMais, setCarregandoMais] = useState(false);
  // Cada lista nova (recarga) invalida o "Carregar mais" que ainda estava no caminho: ele não emenda na lista nova.
  const geracaoDaLista = useRef(0);

  // Só a leitura mais nova pinta a tela (V64, FIN-R2-31): trocar de "A pagar" para "Pagos" antes de a primeira voltar
  // deixava a lista de contas EM ABERTO, com o botão "Pagar", embaixo da aba "Pagos".
  const ler = useRef(soAMaisNova()).current;
  const carregar = useCallback(async (f: string, quantas = PAGINA) => {
    // Gerente não acessa dados financeiros — só as formas de pagamento (card próprio). E espera o servidor dizer qual tela é.
    if (!isPresidente || porta.tipo === 'lendo') return;
    setErro('');
    const limite = Math.min(500, Math.max(PAGINA, quantas));
    await ler(
      async () => {
        const [res, forn, flx, dr, emp] = await Promise.all([
          comValores ? api.financeiroResumo() : null,
          api.fornecedores(),
          comValores ? api.financeiroFluxo(30) : null,
          comValores ? api.financeiroDre() : null,
          api.empresaMinha(),
        ]);
        const [tipo, status] = daAba(f, soRecebidos);
        // As contas a pagar conferidas têm a lista delas (`SecaoDasContas`), e a agenda de impostos, o pacote do contador e as contas de
        // consumo também: a de sempre só existe com a chave desligada.
        const comListaPropria = f === IMPOSTOS.valor || f === PACOTE.valor || f === CONSUMO.valor || (porta.tipo !== 'desligada' && f === 'pagar');
        const t = comListaPropria ? [] : ((await api.financeiroTitulos(tipo, status, { limite })) as any[]);
        return { res, forn, flx, dr, emp, t };
      },
      ({ res, forn, flx, dr, emp, t }) => {
        setResumo(res);
        setFornecedores(forn);
        setFluxo(flx);
        setDre(dr);
        const janela = janelaLida(emp);
        setMirrorDias(janela);
        setMirrorSemValor(janela == null);
        setSnapshotHora(String((emp as any)?.snapshotHora ?? '06:00').slice(0, 5));
        geracaoDaLista.current += 1;
        setTitulos(t);
        setTitulosDe(f);
        setTemMais(t.length === limite);
      },
      (e) => {
        setErro(e instanceof Error ? e.message : 'Erro ao carregar');
        // A janela já lida antes fica (falha de passagem guarda); sem ela, o cartão diz que não leu.
        setMirrorSemValor(true);
      },
    );
  }, [isPresidente, ler, porta.tipo, comValores, soRecebidos]);
  // Recarrega a aba de agora mantendo quantas contas a pessoa já tinha aberto na lista.
  const recarregar = () => carregar(filtroAtual.current, titulosDe === filtroAtual.current ? titulos?.length ?? PAGINA : PAGINA);

  async function carregarMais() {
    const f = filtroAtual.current;
    const ultima = titulosDe === f ? titulos?.[titulos.length - 1] : null;
    if (!ultima?.posicao || carregandoMais) return;
    const geracao = geracaoDaLista.current;
    setCarregandoMais(true);
    try {
      const [tipo, status] = daAba(f, soRecebidos);
      const mais = (await api.financeiroTitulos(tipo, status, { limite: PAGINA, apos: ultima.posicao })) as any[];
      if (geracao !== geracaoDaLista.current || filtroAtual.current !== f) return;
      setTitulos((atuais) => {
        const ja = new Set((atuais ?? []).map((x) => x.id));
        return [...(atuais ?? []), ...mais.filter((x) => !ja.has(x.id))];
      });
      setTemMais(mais.length === PAGINA);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível carregar mais contas.');
    } finally {
      setCarregandoMais(false);
    }
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    carregar(filtro);
  }, [carregar, filtro, router]);

  // Pagar/receber em diálogo: o valor desta baixa (o saldo, ou menos = parcial) e a forma — decisão recomendada da rodada 2
  // da auditoria (29/11/2026). A chave é uma por diálogo aberto: o "Confirmar" de novo depois de a resposta se perder não
  // lança a baixa duas vezes (FIN-R2-05).
  function abrirPagar(t: any) {
    const saldo = t.saldo != null ? Number(t.saldo) : Number(t.valor);
    setPagando({
      id: t.id,
      tipo: t.tipo,
      descricao: t.descricao,
      saldo,
      chave: uuid(),
      valor: saldo.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      forma: '',
    });
  }
  async function confirmarPagar() {
    if (!pagando) return;
    const valor = lerValorDigitado(pagando.valor);
    if (valor === null || !Number.isFinite(valor) || valor <= 0) {
      toast.error('Confira o valor: digite em reais, como 1.200,50.');
      return;
    }
    setPagandoOcupado(true);
    try {
      const r: any = await api.pagarTitulo(pagando.id, { valor, chave: pagando.chave, ...(pagando.forma ? { forma: pagando.forma } : {}) });
      toast.success(r?.quitado ? 'Conta quitada.' : `Baixa registrada. Falta ${brl(Number(r?.saldoRestante ?? 0))}.`);
      setPagando(null);
      await recarregar();
    } catch (e) {
      // A baixa desta chave já foi gravada com OUTRO valor ou forma (FIN-R2-05): o aviso diz o que ficou gravado; o diálogo
      // fecha e a lista recarrega — outra baixa é um pagamento novo (chave nova).
      if ((e as any)?.code === 'BAIXA_JA_REGISTRADA') {
        toast.error(e instanceof Error ? e.message : 'Esta baixa já foi registrada.');
        setPagando(null);
        await recarregar();
        return;
      }
      // O diálogo fica aberto com a MESMA chave: confirmar de novo não duplica a baixa.
      toast.error(e instanceof Error ? e.message : 'Erro ao pagar');
    } finally {
      setPagandoOcupado(false);
    }
  }
  async function estornar(id: string) {
    if (!confirm('Estornar o último pagamento desta conta? Gera um lançamento inverso e reabre o título.'))
      return;
    try {
      // A chave fica até dar certo: o clique de novo depois de uma falha de rede não estorna OUTRA baixa (FIN-R2-06).
      await api.estornarTitulo(id, { chave: chavesDoEstorno.current.de(id) });
      chavesDoEstorno.current.concluir(id);
      toast.success('Pagamento estornado.');
      await recarregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao estornar');
    }
  }
  function editar(t: any) {
    setEditId(t.id);
    setEditVals({
      tipo: t.tipo,
      descricao: t.descricao ?? '',
      categoria: t.categoria ?? '',
      valor: String(t.valor ?? '').replace('.', ','),
      vencimento: t.vencimento ?? '',
      recorrencia: t.recorrencia ?? 'nenhuma',
      fornecedorId: t.fornecedorId ?? '',
      fotoRef: t.fotoRef ?? '',
    });
    setVer((n) => n + 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function cancelarEdicao() {
    setEditId(null);
    setEditVals(null);
    setVer((n) => n + 1);
  }
  async function excluir(id: string) {
    if (!confirm('Excluir esta conta? (fica cancelada, para auditoria)')) return;
    try {
      await api.excluirTitulo(id);
      if (editId === id) cancelarEdicao();
      await recarregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao excluir');
    }
  }
  async function salvarSnapshotHora() {
    setSavingSnap(true);
    setSnapMsg('');
    try {
      await api.atualizarConfigEmpresa({ snapshotHora });
      setSnapMsg(`Salvo. A partir de amanhã, o estoque do dia anterior é fechado às ${snapshotHora}.`);
    } catch (e) {
      setSnapMsg(e instanceof Error ? e.message : 'Erro ao salvar');
    } finally {
      setSavingSnap(false);
    }
  }

  async function salvarMirror() {
    // Só com o valor lido (ou escolhido depois de lido) — nunca um padrão por cima do configurado.
    const valor = mirrorDias;
    if (valor == null || !podeSalvarJanela(valor, savingMirror, NO_SERVIDOR_DA_LOJA)) return;
    setSavingMirror(true);
    setMirrorMsg('');
    try {
      await api.atualizarConfigEmpresa({ mirrorDias: valor });
      setMirrorMsg('Salvo. Vale no próximo sync do servidor local.');
    } catch (e) {
      setMirrorMsg(e instanceof Error ? e.message : 'Erro ao salvar');
    } finally {
      setSavingMirror(false);
    }
  }

  const optForn = [
    { value: '', label: '— nenhum —' },
    ...fornecedores.map((f: any) => ({ value: f.id, label: f.nome })),
  ];

  const campos: FieldDef[] = [
    {
      name: 'tipo',
      label: 'Tipo',
      type: 'select',
      options: [
        { value: 'pagar', label: 'A pagar' },
        { value: 'receber', label: 'A receber' },
      ],
      defaultValue: editVals?.tipo ?? 'pagar',
    },
    { name: 'descricao', label: 'Descrição', type: 'text', required: true, placeholder: 'Ex.: Aluguel', defaultValue: editVals?.descricao },
    { name: 'categoria', label: 'Tipo de conta', type: 'text', placeholder: 'Ex.: aluguel, energia, fornecedor', defaultValue: editVals?.categoria },
    { name: 'valor', label: 'Valor (R$)', type: 'text', required: true, placeholder: '0,00', defaultValue: editVals?.valor },
    { name: 'vencimento', label: 'Vencimento', type: 'date', defaultValue: editVals?.vencimento },
    {
      name: 'recorrencia',
      label: 'Recorrência',
      type: 'select',
      options: [
        { value: 'nenhuma', label: 'Não repete' },
        { value: 'semanal', label: 'Semanal' },
        { value: 'quinzenal', label: 'Quinzenal' },
        { value: 'mensal', label: 'Mensal' },
      ],
      defaultValue: editVals?.recorrencia ?? 'nenhuma',
    },
    { name: 'fornecedorId', label: 'Fornecedor', type: 'select', options: optForn, defaultValue: editVals?.fornecedorId },
    { name: 'fotoRef', label: 'Comprovante / boleto (opcional)', type: 'image', defaultValue: editVals?.fotoRef },
  ];
  // A lista só aparece sob a aba de onde veio; enquanto a da aba nova não chega, o esqueleto (FIN-R2-31).
  const listaDaAba = titulosDe === filtro ? titulos : null;

  // Os blocos da página, com nome: a ordem deles muda com a chave das contas conferidas.
  const totais = (
    <>
      {/* Resumo */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Kpi label="A pagar (aberto)" value={resumo ? brl(resumo.aPagar) : '—'} tone="warn" />
        <Kpi label="A receber (aberto)" value={resumo ? brl(resumo.aReceber) : '—'} tone="ok" />
        <Kpi label="Saldo de caixa" value={resumo ? brl(resumo.saldoCaixa) : '—'} />
      </div>

      {erro && (!ligada || filtro === 'pagar') && <p className="text-destructive">{erro}</p>}

      <BlocoDoCaixa porta={caixa.porta} tentar={caixa.tentar} />

      {/* Fluxo de caixa projetado (H2) */}
      {caixa.porta.tipo === 'desligada' && fluxo && fluxo.projecao?.length > 0 && (
        <ResponsiveTable<any>
          caption="Projeção de caixa por vencimento"
          title="Fluxo de caixa projetado"
          subtitle={`próximos ${fluxo.horizonteDias} dias · saldo final ${brl(fluxo.saldoFinal)}`}
          variant="scroll-sticky"
          rows={fluxo.projecao}
          rowKey={(p) => p.data}
          columns={[
            { key: 'data', header: 'Data', mono: true, sticky: true },
            {
              key: 'aReceber',
              header: 'A receber',
              mono: true,
              align: 'right',
              render: (p) => (
                <span className="text-muted-foreground">
                  {p.aReceber > 0 ? brl(p.aReceber) : '—'}
                </span>
              ),
            },
            {
              key: 'aPagar',
              header: 'A pagar',
              mono: true,
              align: 'right',
              render: (p) => (
                <span className="text-muted-foreground">
                  {p.aPagar > 0 ? brl(p.aPagar) : '—'}
                </span>
              ),
            },
            {
              key: 'saldoProjetado',
              header: 'Saldo projetado',
              mono: true,
              align: 'right',
              render: (p) => (
                <span
                  className="font-bold"
                  style={{ color: p.negativo ? 'hsl(var(--destructive))' : undefined }}
                >
                  {brl(p.saldoProjetado)}
                </span>
              ),
            },
          ] as Column<any>[]}
        />
      )}

      {/* DRE gerencial — regime de caixa (H3) */}
      {dre && (
        <Card className="p-5">
          <div className="mb-3 flex flex-wrap items-baseline gap-x-3">
            <h2 className="font-display text-lg font-semibold">Resultado do mês</h2>
            <span className="text-xs text-muted-foreground">regime de caixa · {dre.periodo?.inicio} a {dre.periodo?.fim}</span>
          </div>
          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Receitas (entradas)</span>
              <span className="font-mono" style={{ color: 'hsl(var(--ok))' }}>{brl(dre.receitas)}</span>
            </div>
            {dre.despesas?.map((d: any) => (
              <div key={d.categoria} className="flex justify-between">
                <span className="text-muted-foreground capitalize">− {d.categoria}</span>
                <span className="font-mono text-muted-foreground">{brl(d.valor)}</span>
              </div>
            ))}
            <div className="mt-2 flex justify-between border-t border-border pt-2 font-semibold">
              <span>Resultado</span>
              <span
                className="font-mono"
                style={{ color: dre.resultado < 0 ? 'hsl(var(--destructive))' : 'hsl(var(--ok))' }}
              >
                {brl(dre.resultado)}
              </span>
            </div>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Valor pleno (receita de vendas, CMV, folha) chega com o PDV e a folha de pessoal.
          </p>
        </Card>
      )}
    </>
  );
  const formulario = (
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold">
          {editId ? 'Editar conta' : ligada ? 'Nova conta a receber' : 'Nova conta'}
        </h2>
        {editId && (
          <Button type="button" variant="ghost" size="sm" onClick={cancelarEdicao}>
            Cancelar edição
          </Button>
        )}
      </div>
      <EntityForm
        key={`tit-${ver}`}
        fields={ligada ? campos.filter((c) => c.name !== 'tipo') : campos}
        submitLabel={editId ? 'Salvar alterações' : 'Cadastrar conta'}
        onSubmit={async (v) => {
          // FIN-R1-03: "1.200,50" virava R$ 0,00 com `Number(texto.replace(',', '.')) || 0`. O leitor comum entende o
          // valor em reais; o que não é valor recusa com aviso, nunca vira zero.
          const valor = lerValorDigitado(v.valor);
          if (valor === null || !Number.isFinite(valor) || valor <= 0) {
            throw new Error('Confira o valor: digite em reais, como 1.200,50.');
          }
          const body = {
            tipo: ligada ? 'receber' : v.tipo,
            descricao: v.descricao,
            categoria: v.categoria || undefined,
            valor,
            vencimento: v.vencimento || undefined,
            recorrencia: v.recorrencia || 'nenhuma',
            fornecedorId: v.fornecedorId || undefined,
            fotoRef: v.fotoRef || undefined,
          };
          if (editId) {
            const r: any = await api.atualizarTitulo(editId, body);
            cancelarEdicao();
            // "Não repete" (achado 2 da FIN3-B): a próxima da série que estava livre saiu junto; a que já tinha baixa ficou.
            if (r?.proximaMantida?.aviso) toast.info(r.proximaMantida.aviso);
            else if (r?.proximaCancelada) toast.success('A conta não repete mais — a próxima da série, que ainda não tinha baixa, saiu junto.');
            // Religou a recorrência (FIN-R4-05): a próxima que o "Não repete" tinha tirado voltou.
            else if (r?.proximaReaberta) toast.success(`A conta voltou a repetir — a próxima (vence ${diaBr(String(r.proximaReaberta.vencimento))}) voltou para a lista.`);
          } else {
            try {
              await api.criarTitulo({ ...body, chave: chaveDoCadastro.current });
            } catch (e) {
              // Esta chave já cadastrou a conta com outro conteúdo: o aviso diz o que ficou gravado, a lista recarrega e
              // o próximo "Cadastrar" é uma conta nova.
              if ((e as any)?.code === 'CONTA_JA_CADASTRADA') {
                chaveDoCadastro.current = uuid();
                void recarregar();
              }
              throw e;
            }
            chaveDoCadastro.current = uuid();
            setVer((n) => n + 1);
          }
          await recarregar();
        }}
      />
    </Card>
  );
  const filtros = (
    <div className="flex flex-wrap gap-2">
      {FILTROS.map((f) => (
        <button
          key={f.valor}
          type="button"
          aria-pressed={filtro === f.valor}
          onClick={() => setFiltro(f.valor)}
          className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
            filtro === f.valor
              ? 'border-primary bg-primary/15 text-primary'
              : 'border-border bg-card text-muted-foreground hover:text-foreground'
          }`}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
  const lista = (
    <div className="space-y-2">
      {listaDaAba === null && <SkeletonList rows={4} />}
      {listaDaAba?.length === 0 && (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          Nenhuma conta {filtro === 'pago' ? 'paga' : 'em aberto'} aqui.
        </Card>
      )}
      {listaDaAba?.map((t) => (
        <Card key={t.id} className="flex flex-wrap items-center justify-end gap-3 p-4">
          <div className="min-w-0 flex-1 basis-56">
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 break-words font-medium">{t.descricao}</p>
              {t.categoria && (
                <span className="rounded bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground">
                  {t.categoria}
                </span>
              )}
              {t.recorrencia && t.recorrencia !== 'nenhuma' && (
                <span className="rounded bg-info/10 px-1.5 py-0.5 text-xs text-info">
                  {RECORR[t.recorrencia]}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t.fornecedorNome ? `${t.fornecedorNome} · ` : ''}
              {t.vencimento ? `vence ${diaBr(t.vencimento)}` : 'sem vencimento'}
              {t.origem === 'recebimento' ? ' · do recebimento' : t.origem === 'compra' ? ' · da compra' : ''}
            </p>
          </div>
          <p
            className="whitespace-nowrap font-mono text-sm font-bold"
            style={{ color: t.tipo === 'pagar' ? 'hsl(var(--warn))' : 'hsl(var(--ok))' }}
          >
            {brl(t.status === 'aberto' && t.saldo != null ? Number(t.saldo) : Number(t.valor))}
            {/* Baixa parcial: o que falta e o valor cheio da conta (FIN-R1-02). */}
            {t.status === 'aberto' && t.saldo != null && Number(t.saldo) !== Number(t.valor) && (
              <span className="block text-xs font-normal text-muted-foreground">falta de {brl(Number(t.valor))}</span>
            )}
          </p>
          {t.status === 'aberto' ? (
            <div className="flex flex-wrap items-center justify-end gap-1">
              <Button type="button" size="sm" onClick={() => abrirPagar(t)}>
                {t.tipo === 'pagar' ? 'Pagar' : 'Receber'}
              </Button>
              {/* Com baixa parcial a conta segue aberta: o estorno da baixa fica aqui (para excluir, estorne antes — FIN-R2-21). */}
              {t.saldo != null && Number(t.saldo) < Number(t.valor) && (
                <Button type="button" size="sm" variant="ghost" className="text-muted-foreground" onClick={() => estornar(t.id)}>
                  Estornar
                </Button>
              )}
              <Button type="button" variant="ghost" size="icon" aria-label="Editar" onClick={() => editar(t)}>
                <Pencil className="h-4 w-4" />
              </Button>
              <Button type="button" variant="ghost" size="icon" aria-label="Excluir" onClick={() => excluir(t.id)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ) : ligada && t.tipo === 'pagar' ? (
            // Com a conferência, a baixa se desfaz na gaveta da conta, que mostra como ela foi paga.
            <Button type="button" size="sm" variant="outline" aria-label={`Abrir: ${t.descricao}`} onClick={() => setContaPaga(t.id)}>
              Abrir
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-muted-foreground"
              onClick={() => estornar(t.id)}
            >
              Estornar
            </Button>
          )}
        </Card>
      ))}
      {listaDaAba && listaDaAba.length > 0 && temMais && (
        <div className="flex justify-center pt-1">
          <Button type="button" variant="outline" size="sm" onClick={() => void carregarMais()} disabled={carregandoMais}>
            {carregandoMais ? 'Carregando…' : `Carregar mais (mostrando ${listaDaAba.length})`}
          </Button>
        </div>
      )}
    </div>
  );

  // As partes que esta pessoa tem: sem os valores, ou com as contas sem abrir, só "A pagar", a agenda, o pacote do contador e o consumo.
  const partes = [
    ...(porta.tipo === 'erro' || !comValores ? FILTROS.slice(0, 1) : FILTROS),
    ...(temAgenda ? [IMPOSTOS] : []),
    ...(temPacote ? [PACOTE] : []),
    ...(temConsumo ? [CONSUMO] : []),
  ];
  const abas = partes.length > 1 && (ligada || temAgenda || temPacote || temConsumo) && (
    <Partes
      rotulo="Partes do Financeiro"
      partes={partes.map((f) => ({ key: f.valor, label: f.valor === 'pago' && soRecebidos ? 'Recebidos' : f.label }))}
      ativa={filtro}
      aoEscolher={setFiltro}
    />
  );

  // Sem a permissão "financeiro" não há abas: o pacote do contador, que o gerente também vê, vem embaixo do aviso; ou antes de tudo, quando
  // foi por ele que a pessoa veio (o item "Pacote do contador" do menu).
  const doGerente = isPresidente === false && temPacote && (
    <section className="space-y-3" aria-labelledby="pacote-do-contador">
      <h2 id="pacote-do-contador" className="font-display text-xl font-bold">
        {PACOTE.label}
      </h2>
      <AbaDoPacote porta={pacote.porta} tentar={pacote.tentar} presidente={presidente} aoConferir={conferirAGuia} />
    </section>
  );

  const consumoDoGerente = isPresidente === false && temConsumo && (
    <section className="space-y-3" aria-labelledby="contas-de-consumo">
      <h2 id="contas-de-consumo" className="font-display text-xl font-bold">
        {CONSUMO.label}
      </h2>
      <AbaDoConsumo ligado={consumo} presidente={presidente} />
    </section>
  );

  // A lista que a porta já leu, uma vez só: voltar para "A pagar" depois lê de novo.
  const usada = useRef<ListaDeContas | null>(null);
  const primeira = () => {
    if (porta.tipo !== 'ligada' || usada.current === porta.primeira) return null;
    usada.current = porta.primeira;
    return porta.primeira;
  };

  return (
    <Shell eyebrow="Gestão · financeiro" title="Financeiro">
      <Suspense fallback={null}>
        <ParteDoEndereco aoPedir={abrirAParte} />
      </Suspense>
      <div className="space-y-5">
        {noPacote && doGerente}
        {noConsumo && consumoDoGerente}
        <FormasPagamentoCard />

        {isPresidente === false && (
          <Card className="p-5 text-sm text-muted-foreground">
            Contas a pagar/receber, fluxo de caixa e resultado são da alçada do
            presidente/C&O. Como gerente, você gerencia as formas de pagamento acima e
            opera o caixa/turno no PDV.
          </Card>
        )}
        {!noPacote && doGerente}
        {!noConsumo && consumoDoGerente}

        {isPresidente && porta.tipo === 'lendo' && <SkeletonList rows={6} />}

        {isPresidente && porta.tipo !== 'lendo' && (
        <>
        {abas}
        {naAgenda && <AbaDaAgenda porta={agenda.porta} primeira={agenda.primeira} tentar={agenda.tentar} comPacote={presidente && pacote.porta.tipo === 'ligada'} aoVerNasContas={verNasContas} />}
        {noPacote && <AbaDoPacote porta={pacote.porta} tentar={pacote.tentar} presidente={presidente} aoConferir={conferirAGuia} />}
        {noConsumo && <AbaDoConsumo ligado={consumo} presidente={presidente} />}
        {porta.tipo === 'desligada' && !foraDasContas && (
          <>
            {totais}
            {formulario}
            {!abas && filtros}
            {lista}
          </>
        )}
        {porta.tipo === 'erro' && !foraDasContas && (
          <Card className="flex flex-wrap items-center gap-3 p-4 text-sm" role="alert">
            <span className="min-w-0 flex-1 basis-60 break-words">{porta.msg}</span>
            <Button type="button" variant="outline" size="sm" onClick={tentar}>
              Tentar de novo
            </Button>
          </Card>
        )}
        {porta.tipo === 'ligada' && !foraDasContas && (
          <>
            {filtro === 'pagar' ? (
              <SecaoDasContas primeira={primeira} presidente={presidente} aoMudar={() => void recarregar()} aoDesligar={tentar} />
            ) : (
              <>
                {filtro === 'receber' && formulario}
                {erro && <p role="alert" className="text-destructive">{erro}</p>}
                {lista}
              </>
            )}
            {contaPaga && (
              <GavetaDaConta
                key={contaPaga}
                id={contaPaga}
                presidente={presidente}
                categorias={porta.primeira.categorias}
                aoFechar={() => setContaPaga(null)}
                aoMudar={() => void recarregar()}
                aoLerDeNovo={setContaPaga}
              />
            )}
          </>
        )}
        {(porta.tipo !== 'desligada' || foraDasContas) && (comValores && !foraDasContas ? totais : erro && <p className="text-destructive">{erro}</p>)}

        {/* Pagar/receber: o valor desta baixa (o saldo, ou menos = parcial) e a forma. */}
        {pagando && (
          <div className="fixed inset-0 z-40 grid place-items-center overflow-y-auto bg-black/50 p-4" onClick={() => !pagandoOcupado && setPagando(null)}>
            <Card
              role="dialog"
              aria-modal="true"
              aria-labelledby="pagar-titulo"
              aria-describedby="pagar-texto"
              className="w-full max-w-sm p-5"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !pagandoOcupado) setPagando(null);
              }}
            >
              <h3 id="pagar-titulo" className="font-display font-semibold">
                {pagando.tipo === 'pagar' ? 'Pagar conta' : 'Receber conta'}
              </h3>
              <p id="pagar-texto" className="mt-0.5 text-sm text-muted-foreground">
                {pagando.descricao} · em aberto <span className="font-mono">{brl(pagando.saldo)}</span>
              </p>
              <div className="mt-3 space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="pagar-valor" className="text-xs">Valor desta baixa (R$)</Label>
                  <Input
                    id="pagar-valor"
                    inputMode="decimal"
                    value={pagando.valor}
                    onChange={(e) => setPagando((p) => (p ? { ...p, valor: e.target.value } : p))}
                    autoFocus
                  />
                  <p className="text-xs text-muted-foreground">Menos que o saldo é uma baixa parcial: a conta segue aberta com o que falta.</p>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pagar-forma" className="text-xs">Forma</Label>
                  <select
                    id="pagar-forma"
                    value={pagando.forma}
                    onChange={(e) => setPagando((p) => (p ? { ...p, forma: e.target.value } : p))}
                    className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                  >
                    <option value="">Não informar</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="pix">Pix</option>
                    <option value="cartao">Cartão</option>
                    <option value="transferencia">Transferência</option>
                  </select>
                </div>
              </div>
              <div className="mt-4 flex gap-2">
                <Button type="button" variant="ghost" className="flex-1" onClick={() => setPagando(null)} disabled={pagandoOcupado}>
                  Cancelar
                </Button>
                <Button type="button" className="flex-1" onClick={confirmarPagar} disabled={pagandoOcupado}>
                  {pagandoOcupado ? 'Registrando…' : 'Confirmar'}
                </Button>
              </div>
            </Card>
          </div>
        )}

        {/* Fechamento do estoque — hora do snapshot diário do CMV (empresa.snapshot_hora, mig 250) */}
        <Card className="p-5">
          <h2 className="font-display text-lg font-semibold">Fechamento do estoque</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Todo dia, a partir deste horário, o sistema registra quanto havia em estoque no{' '}
            <strong className="text-foreground">fim do dia anterior</strong>. É esse registro que
            o CMV real usa como estoque inicial e final. Escolha um horário em que a loja já
            fechou e o servidor local já teve tempo de enviar as vendas da noite.
          </p>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="block w-full sm:w-auto">
              <span className="mb-1 block font-display text-[10px] font-bold uppercase tracking-[.14em] text-muted-foreground">
                Horário do fechamento
              </span>
              <input
                type="time"
                value={snapshotHora}
                onChange={(e) => setSnapshotHora(e.target.value)}
                className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm sm:w-40"
              />
            </label>
            <Button type="button" onClick={salvarSnapshotHora} disabled={savingSnap || !snapshotHora || NO_SERVIDOR_DA_LOJA}>
              {savingSnap ? 'Salvando…' : 'Salvar'}
            </Button>
            {snapMsg && <span className="text-sm text-muted-foreground">{snapMsg}</span>}
          </div>
          <SoPelaNuvem className="mt-3" />
        </Card>

        {/* Sincronização com a nuvem — janela do servidor local (empresa.mirror_dias) */}
        <Card className="p-5">
          <h2 className="font-display text-lg font-semibold">Sincronização com a nuvem</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Período que o <strong className="text-foreground">servidor local da loja</strong>{' '}
            puxa da nuvem — vendas, caixa, pedidos e movimentações de estoque dos últimos
            dias. Dados mais antigos continuam disponíveis para consulta{' '}
            <strong className="text-foreground">na nuvem</strong>; o servidor local guarda só
            esta janela, para operar rápido e offline. Aumentar o período usa mais espaço no
            computador da loja.
          </p>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="block w-full sm:w-auto">
              <span className="mb-1 block font-display text-[10px] font-bold uppercase tracking-[.14em] text-muted-foreground">
                Janela do servidor local
              </span>
              <select
                value={mirrorDias ?? ''}
                onChange={(e) => setMirrorDias(Number(e.target.value))}
                disabled={situacaoDaJanela(mirrorDias, mirrorSemValor) !== 'lida'}
                className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm sm:w-56"
              >
                {mirrorDias == null && (
                  <option value="">
                    {situacaoDaJanela(mirrorDias, mirrorSemValor) === 'lendo' ? 'Carregando…' : '— janela atual não lida —'}
                  </option>
                )}
                {opcoesDaJanela(mirrorDias).map((d) => (
                  <option key={d} value={d}>
                    {d} dias{d === JANELA_PADRAO ? ' (padrão)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              onClick={salvarMirror}
              disabled={!podeSalvarJanela(mirrorDias, savingMirror, NO_SERVIDOR_DA_LOJA)}
            >
              {savingMirror ? 'Salvando…' : 'Salvar'}
            </Button>
            {mirrorMsg && (
              <span className="text-sm text-muted-foreground">{mirrorMsg}</span>
            )}
          </div>
          {situacaoDaJanela(mirrorDias, mirrorSemValor) === 'nao-lida' && (
            <p role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-destructive">
              Não foi possível ler a janela atual — nada foi alterado.
              <Button type="button" variant="outline" size="sm" onClick={() => void recarregar()}>
                Tentar de novo
              </Button>
            </p>
          )}
          <SoPelaNuvem className="mt-3" />
        </Card>
        </>
        )}
      </div>
    </Shell>
  );
}

function Kpi({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'warn' | 'ok';
}) {
  const cor =
    tone === 'warn'
      ? 'hsl(var(--warn))'
      : tone === 'ok'
        ? 'hsl(var(--ok))'
        : undefined;
  return (
    <Card className="p-4">
      <p className="font-display text-[10px] font-bold uppercase tracking-[.14em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 font-mono text-2xl font-bold" style={{ color: cor }}>
        {value}
      </p>
    </Card>
  );
}
