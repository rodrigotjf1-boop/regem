'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, Printer } from 'lucide-react';
import { api, podeVerFinanceiro } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useEscopoDeLoja } from '@/components/relatorios/escopo';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { diasAtrasNaLoja, hojeNaLoja } from '@/lib/hoje-na-loja';
import { ondeSaiu } from '@/lib/reimpressao';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import {
  FiltroBusca,
  FiltroSelect,
  Filtros,
  ListaDados,
  NomeComApoio,
  Selo,
  SituacoesContadas,
  TituloLista,
  Vazio,
  texto2,
} from '@/components/ui/lista';
import { AcertoGaveta } from '@/components/delivery/acerto-gaveta';
import { RelatorioPedidoGaveta } from '@/components/delivery/relatorio-pedido-gaveta';
import {
  FORMAS_DO_FILTRO,
  SITUACOES,
  brl,
  entregadorNaLinha,
  formaComIcone,
  horaDoPedido,
  linhaDoPeriodo,
  numeroDoPedido,
  opcaoDoTurno,
  origemNaLinha,
  pagamentoNaLinha,
  podeReimprimir,
  situacaoNaLinha,
  type ConsultaDoRelatorio,
  type GrupoDoRelatorio,
  type PedidoDoRelatorio,
  type RelatorioDePedidos,
  type SituacaoDoRelatorio,
} from '@/lib/acerto-entregador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DELIVERY › RELATÓRIOS DE ENTREGA › PEDIDOS (AE-15, protótipo `regem-acerto-entregador.html`, "Pedidos do dia e do turno";
// pedido do dono na aprovação, 07/12/2026: "pedidos do dia ou do turno, com opções de filtros por formas de pagamento, ou por
// entregadores, com opção de reimpressão"). O modelo do Estoque: o título com a contagem, as situações com a quantidade que
// filtram, os filtros, a soma por forma e as ações na linha; sem espaço, a tabela vira cartões. As contagens e a soma vêm do
// servidor (valem para o período inteiro, antes da página — V39); a lista chega de 50 em 50.
// Com `cupons`, é Delivery › Cupons (pedido do dono, 02/01/2027: "uma opção de cupons somente com os cupons do delivery para consultas
// e cancelamentos quando necessário"): a mesma lista, sem a soma, o entregador e a lista impressa, abrindo no turno aberto, e com o
// "Cancelar" na gaveta do pedido.
// A régua dos relatórios (V48): a loja em uso, escrita junto do período, e "Somar todas as lojas" para o presidente com mais de
// uma; os valores em R$ só com "Ver valores em R$" — a permissão E o que o servidor disse (`verFinanceiro`), que já manda nulo
// a quem não a tem. Sem ela, a soma vira a contagem por forma e a coluna "Total" sai.

const PAGINA = 50;
/** O teto da porta (`LIMITE_MAXIMO_DA_LISTA`): a tela mostra até ele; "Imprimir a lista" sai com todos. */
const LIMITE_MAXIMO = 500;
const ESPERA_DA_BUSCA_MS = 400;

type Periodo = ConsultaDoRelatorio['periodo'];
const PERIODOS: { valor: Periodo; rotulo: string }[] = [
  { valor: 'hoje', rotulo: 'Hoje' },
  { valor: 'turno', rotulo: 'Turno' },
  { valor: 'dia', rotulo: 'Outro dia' },
];
const OPCOES_DE_SITUACAO = SITUACOES.filter((s): s is { valor: SituacaoDoRelatorio; rotulo: string } => s.valor !== 'todos');
const SEM_ENTREGADOR = 'sem';
const DO_CANAL = 'canal';

/** Como a leitura aparece: a primeira (esqueleto), "Mostrar mais" (a lista fica) ou depois do acerto (sem piscar). */
type ComoLer = 'novo' | 'mais' | 'silencioso';

export function RelatorioPedidos({ cupons = false }: { cupons?: boolean }) {
  const router = useRouter();
  const loja = useEscopoDeLoja();
  // A permissão "Ver valores em R$" vem do token: lida só no navegador, depois da montagem (como o dia da loja).
  const [verFin, setVerFin] = useState(false);
  // O dia da loja só no navegador, depois da montagem (V35): a página é desenhada antes no servidor.
  const [hoje, setHoje] = useState('');
  // Cupons abre no turno aberto: depois da meia-noite, "Hoje" esconderia os pedidos da noite. Fechado há mais de
  // 6 horas, "Hoje".
  const [periodo, setPeriodo] = useState<Periodo>(cupons ? 'turno' : 'hoje');
  const procurandoOTurno = useRef(cupons);
  const [turnoId, setTurnoId] = useState('');
  const [dia, setDia] = useState('');
  const [forma, setForma] = useState<'' | GrupoDoRelatorio>('');
  const [entregador, setEntregador] = useState('');
  const [buscaDigitada, setBuscaDigitada] = useState('');
  const [busca, setBusca] = useState('');
  const [situacao, setSituacao] = useState<'' | SituacaoDoRelatorio>('');
  const [limite, setLimite] = useState(PAGINA);

  const [dados, setDados] = useState<RelatorioDePedidos | null>(null);
  const [estado, setEstado] = useState<'lendo' | 'erro' | 'pronto'>('lendo');
  const [erro, setErro] = useState('');
  const [lendoMais, setLendoMais] = useState(false);

  const [aviso, setAviso] = useState<{ titulo: string; texto: string } | null>(null);
  const [reimpressas, setReimpressas] = useState<Set<string>>(() => new Set());
  const [reimprimindo, setReimprimindo] = useState<string | null>(null);
  const [imprimindoLista, setImprimindoLista] = useState(false);
  const [ver, setVer] = useState<PedidoDoRelatorio | null>(null);
  const [acertoAberto, setAcertoAberto] = useState(false);

  const ler = useRef(soAMaisNova()).current;
  // A leitura que falha confere se a tela ainda espera uma leitura nova que ela substituiu (ex.: "Mostrar mais" logo depois
  // de trocar o filtro): aí a falha vale pela leitura nova, e a tela não fica presa em "lendo".
  const estadoAgora = useRef(estado);
  estadoAgora.current = estado;

  useEffect(() => {
    setHoje(hojeNaLoja());
    setDia(diasAtrasNaLoja(1)); // "Outro dia" abre em ontem
    setVerFin(podeVerFinanceiro());
  }, []);

  // A busca espera a pessoa parar de digitar.
  useEffect(() => {
    const t = setTimeout(() => setBusca(buscaDigitada.trim()), ESPERA_DA_BUSCA_MS);
    return () => clearTimeout(t);
  }, [buscaDigitada]);

  const consulta = useMemo<ConsultaDoRelatorio>(
    () => ({
      periodo,
      dia: periodo === 'dia' ? dia || null : null,
      turnoId: periodo === 'turno' ? turnoId || null : null,
      forma: forma || null,
      entregador: entregador || null,
      busca: busca || null,
      situacao: situacao || null,
    }),
    [periodo, dia, turnoId, forma, entregador, busca, situacao],
  );

  /** Lê a consulta até `lim` pedidos. `voltarPara`: no "Mostrar mais" que falha, o limite volta ao que estava. */
  function lerRelatorio(q: ConsultaDoRelatorio, lim: number, como: ComoLer, voltarPara?: number) {
    if (como === 'novo') setEstado('lendo');
    if (como === 'mais') setLendoMais(true);
    void ler(
      () => api.relatorioPedidosDelivery(q, lim, loja.total),
      (r) => {
        if (procurandoOTurno.current) {
          procurandoOTurno.current = false;
          const fechou = r.periodo.turno?.fechadaEm;
          if (fechou && Date.now() - new Date(fechou).getTime() > 6 * 3_600_000) return setPeriodo('hoje');
        }
        setDados(r);
        setErro('');
        setEstado('pronto');
      },
      (e) => {
        const msg = e instanceof Error ? e.message : 'A conexão com o servidor falhou.';
        // A loja que nunca abriu o caixa de entregas não tem turno: a tela abre em "Hoje".
        if (procurandoOTurno.current && (e as { status?: number })?.status === 400) {
          procurandoOTurno.current = false;
          return setPeriodo('hoje');
        }
        if (voltarPara != null) setLimite(voltarPara);
        if (como === 'novo' || estadoAgora.current === 'lendo') {
          setErro(msg);
          setEstado('erro');
          return;
        }
        toast.error(como === 'mais' ? `Não deu para ler mais pedidos agora. ${msg}` : `Não deu para atualizar a lista agora. ${msg}`);
      },
      () => setLendoMais(false),
    );
  }

  // A consulta (ou a loja: "Somar todas as lojas") mudou: volta à primeira página e lê de novo.
  const chave = JSON.stringify({ ...consulta, todas: loja.total });
  useEffect(() => {
    setLimite(PAGINA);
    setAviso(null);
    lerRelatorio(consulta, PAGINA, 'novo');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);

  function mostrarMais() {
    const antes = limite;
    const depois = Math.min(antes + PAGINA, LIMITE_MAXIMO);
    setLimite(depois);
    lerRelatorio(consulta, depois, 'mais', antes);
  }

  function limparFiltros() {
    setForma('');
    setEntregador('');
    setBuscaDigitada('');
    setBusca('');
    setSituacao('');
  }

  // "🖨 Reimprimir": a mesma via do "Reimprimir" do Painel (com o QR do entregador), no mesmo lugar onde ela sai.
  async function reimprimir(p: PedidoDoRelatorio, daGaveta = false) {
    if (reimprimindo) return;
    setReimprimindo(p.pedidoId);
    try {
      const res: any = await api.reimprimirDelivery(p.pedidoId);
      if (res && typeof res === 'object' && res.enfileirados === 0) {
        toast.error(res.aviso || 'Nenhuma impressora disponível.');
        return;
      }
      const titulo = `Via do ${numeroDoPedido(p)} reenviada à impressão.`;
      const texto = res?.aviso ? String(res.aviso) : `A mesma via do "Reimprimir" do Painel, com o QR do entregador.${ondeSaiu(res)}`;
      setReimpressas((s) => new Set(s).add(p.pedidoId));
      setAviso({ titulo, texto });
      if (daGaveta) toast.success(titulo);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para reimprimir agora.');
    } finally {
      setReimprimindo(null);
    }
  }

  // "🖨 Imprimir a lista": todos os pedidos do filtro (não só os da tela), montados no servidor, na impressora do caixa.
  async function imprimirLista() {
    if (imprimindoLista) return;
    setImprimindoLista(true);
    try {
      const r = await api.relatorioPedidosImprimir(consulta, loja.total);
      if (!r || r.enfileirados === 0) {
        toast.error(r?.aviso || 'Nenhuma impressora do caixa recebeu a lista. Confira em Configurações › Impressoras e cupons.');
        return;
      }
      setAviso({
        titulo: 'A lista foi para a impressora do caixa.',
        texto: r.aviso
          ? String(r.aviso)
          : veValores
            ? 'Todos os pedidos do filtro (não só os da tela), com a soma por forma.'
            : 'Todos os pedidos do filtro (não só os da tela), com a contagem por forma, sem os valores.',
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para imprimir a lista agora.');
    } finally {
      setImprimindoLista(false);
    }
  }

  const umEntregador = !!entregador && entregador !== SEM_ENTREGADOR && entregador !== DO_CANAL;
  const nomeDoEntregador = umEntregador ? dados?.entregadores.find((e) => e.id === entregador)?.nome ?? null : null;
  const rotuloDaForma = forma ? FORMAS_DO_FILTRO.find((f) => f.grupo === forma)?.rotulo ?? forma : '';
  const rotuloDoEntregador =
    entregador === SEM_ENTREGADOR ? 'Sem entregador' : entregador === DO_CANAL ? 'Entregador do iFood ou da 99' : nomeDoEntregador ?? 'Entregador';
  const comFiltro = !!(forma || entregador || busca);
  const indiceDaSituacao = situacao ? OPCOES_DE_SITUACAO.findIndex((s) => s.valor === situacao) : -1;
  const atualizando = estado === 'lendo' && !!dados;
  // Os valores em R$ só com a permissão E com o servidor dizendo que mandou (V48 c): quem não a tem recebe nulo.
  const veValores = verFin && dados?.verFinanceiro !== false;
  const nPedidos = (n: number) => (n === 1 ? '1 pedido' : `${n} pedidos`);

  return (
    <div className="flex flex-col gap-4">
      {/* O período: hoje, um turno do caixa de entregas ou outro dia. */}
      <Card className="space-y-2 p-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Período">
            {PERIODOS.map((p) => (
              <button
                key={p.valor}
                type="button"
                aria-pressed={periodo === p.valor}
                onClick={() => {
                  procurandoOTurno.current = false;
                  setPeriodo(p.valor);
                }}
                className={`rounded-full px-3 py-1.5 text-sm font-semibold transition ${
                  periodo === p.valor ? 'bg-primary text-primary-foreground' : 'border border-border text-muted-foreground hover:bg-muted'
                }`}
              >
                {p.rotulo}
              </button>
            ))}
          </div>
          {periodo === 'turno' && !!dados?.turnos.length && (
            <div className="w-full min-w-0 space-y-1 sm:w-auto">
              <Label htmlFor="rel-pedidos-turno">Turno do caixa de entregas</Label>
              <Select
                id="rel-pedidos-turno"
                value={turnoId || dados.periodo.turno?.id || ''}
                onChange={(e) => setTurnoId(e.target.value)}
                className="w-full min-w-0 max-w-full"
              >
                {dados.turnos.map((t) => (
                  <option key={t.id} value={t.id}>
                    {opcaoDoTurno(t, hoje)}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {periodo === 'dia' && (
            <div className="space-y-1">
              <Label htmlFor="rel-pedidos-dia">O dia</Label>
              <Input
                id="rel-pedidos-dia"
                type="date"
                value={dia}
                max={hoje || undefined}
                onChange={(e) => e.target.value && setDia(e.target.value)}
                className="w-auto"
              />
            </div>
          )}
          {loja.opcao && (
            <label htmlFor="rel-pedidos-total" className="flex min-h-10 items-center gap-2 text-sm font-semibold">
              <input
                id="rel-pedidos-total"
                type="checkbox"
                className="h-5 w-5 flex-none accent-[hsl(var(--ok))]"
                checked={loja.opcao.ligado}
                onChange={(e) => loja.opcao?.aoMudar(e.target.checked)}
              />
              Somar todas as lojas
            </label>
          )}
        </div>
        {dados && (
          <p className={`text-xs ${texto2}`}>
            {linhaDoPeriodo(dados.periodo, hoje)} · {loja.texto}
          </p>
        )}
      </Card>

      {estado === 'erro' && (
        <div role="alert" className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm">
          <p className="font-semibold">Não deu para ler os pedidos agora.</p>
          <p className="text-xs">{erro} O Painel do Delivery continua funcionando.</p>
          <Button type="button" size="sm" variant="outline" onClick={() => lerRelatorio(consulta, limite, 'novo')}>
            Tentar de novo
          </Button>
        </div>
      )}

      {estado === 'lendo' && !dados && (
        <div className="space-y-2">
          <p className={`text-sm ${texto2}`}>Lendo os pedidos…</p>
          <SkeletonList rows={5} />
        </div>
      )}

      {dados && estado !== 'erro' && (
        <div className={`flex flex-col gap-4 ${atualizando ? 'opacity-60' : ''}`} aria-busy={atualizando}>
          {aviso && (
            <div role="status" className="rounded-md border border-ok/40 bg-ok/10 px-4 py-3 text-sm">
              <p className="font-semibold">{aviso.titulo}</p>
              <p className="mt-0.5 text-xs">{aviso.texto}</p>
            </div>
          )}

          <TituloLista id="rel-pedidos-titulo" titulo={cupons ? 'Cupons do delivery' : 'Pedidos'} total={dados.total} mostrando={dados.pedidos.length} um="pedido" varios="pedidos" />

          <SituacoesContadas
            todas={{ rotulo: 'Todos', n: dados.contagem.todos }}
            opcoes={OPCOES_DE_SITUACAO.map((s) => ({ rotulo: s.rotulo, n: dados.contagem[s.valor] ?? 0 }))}
            valor={indiceDaSituacao}
            aoMudar={(i) => setSituacao(i < 0 ? '' : OPCOES_DE_SITUACAO[i].valor)}
          />

          <Filtros>
            <FiltroSelect
              id="rel-pedidos-forma"
              rotulo="Forma de pagamento"
              todos="Todas"
              opcoes={FORMAS_DO_FILTRO.map((f) => ({ v: f.grupo, rotulo: formaComIcone(f.grupo, f.rotulo) }))}
              valor={forma}
              aoMudar={(v) => setForma(v as '' | GrupoDoRelatorio)}
            />
            {!cupons && <FiltroSelect
              id="rel-pedidos-entregador"
              rotulo="Entregador"
              todos="Todos"
              opcoes={[
                ...dados.entregadores.map((e) => ({ v: e.id, rotulo: e.nome || 'Entregador sem nome' })),
                { v: SEM_ENTREGADOR, rotulo: 'Sem entregador' },
                { v: DO_CANAL, rotulo: 'Entregador do iFood ou da 99' },
              ]}
              valor={entregador}
              aoMudar={setEntregador}
            />}
            <FiltroBusca id="rel-pedidos-busca" valor={buscaDigitada} aoMudar={setBuscaDigitada} placeholder="Número, cliente ou bairro" />
          </Filtros>

          {comFiltro && (
            <div className="flex flex-wrap items-center gap-2">
              {forma && <Selo>Forma: {rotuloDaForma}</Selo>}
              {entregador && <Selo>Entregador: {rotuloDoEntregador}</Selo>}
              {busca && <Selo quebrar>Busca: {busca}</Selo>}
              <Button type="button" variant="ghost" size="sm" onClick={limparFiltros}>
                Limpar os filtros
              </Button>
            </div>
          )}

          {/* Com um entregador escolhido: o que ele tem em aberto com a loja, de qualquer dia (abre o acerto dele). */}
          {umEntregador && dados.emAberto && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-card px-4 py-2.5 text-sm">
              {dados.emAberto.comandas > 0 ? (
                <>
                  <span>
                    🧾 Em aberto com a loja:{' '}
                    <b className="font-mono">
                      {dados.emAberto.comandas === 1 ? '1 comanda' : `${dados.emAberto.comandas} comandas`}
                      {veValores && dados.emAberto.apresentar != null && ` · ${brl(dados.emAberto.apresentar)}`}
                    </b>
                    {veValores && dados.emAberto.apresentar != null && ' (com o troco)'}
                  </span>
                  {/* O nome inteiro do entregador cabe no celular: o botão quebra a linha (V45; a 320 px passava da janela). */}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-auto min-h-11 whitespace-normal py-2 text-left"
                    onClick={() => setAcertoAberto(true)}
                  >
                    {nomeDoEntregador ? `Abrir o acerto de ${nomeDoEntregador}` : 'Abrir o acerto'}
                  </Button>
                </>
              ) : (
                <span>
                  🧾 Nada em aberto com a loja <span className="text-ok">✓</span>
                </span>
              )}
            </div>
          )}

          {dados.total === 0 ? (
            dados.contagem.todos === 0 && !comFiltro ? (
              <Vazio>
                <span>
                  <b className="block text-foreground">Nenhum pedido de entrega neste período</b>
                  Escolha outro dia ou outro turno.
                </span>
              </Vazio>
            ) : (
              <Vazio aoLimpar={limparFiltros} />
            )
          ) : (
            <>
              {/* A soma por forma, fora os cancelados: do filtro inteiro, não só da página. Sem "Ver valores em R$", a contagem. */}
              {!cupons && <Card className="p-4">
                <h3 className="font-display text-sm font-bold">
                  {veValores ? 'Soma por forma · fora os cancelados' : 'Pedidos por forma · fora os cancelados'}
                </h3>
                <ul className="mt-2 text-sm">
                  {dados.soma.formas.map((f) => (
                    <li key={f.grupo} className="flex items-baseline justify-between gap-3 border-b border-border/60 py-1.5">
                      <span className="min-w-0">
                        {formaComIcone(f.grupo, f.rotulo)}
                        {veValores && (
                          <>
                            {' '}
                            <span className="ml-1 rounded-full bg-secondary px-2 py-px font-mono text-xs">{f.pedidos}</span>
                          </>
                        )}
                      </span>
                      <span className="whitespace-nowrap font-mono font-semibold">
                        {veValores && f.valor != null ? brl(f.valor) : nPedidos(f.pedidos)}
                      </span>
                    </li>
                  ))}
                  <li className="flex items-baseline justify-between gap-3 py-1.5 font-bold">
                    {veValores && dados.soma.total.valor != null ? (
                      <>
                        <span>
                          Total <span className={`ml-1 text-xs font-normal ${texto2}`}>{nPedidos(dados.soma.total.pedidos)}</span>
                        </span>
                        <span className="whitespace-nowrap font-mono">{brl(dados.soma.total.valor)}</span>
                      </>
                    ) : (
                      <>
                        <span>Total</span>
                        <span className="whitespace-nowrap font-mono">{nPedidos(dados.soma.total.pedidos)}</span>
                      </>
                    )}
                  </li>
                </ul>
                <p className={`mt-2 text-xs ${texto2}`}>
                  {forma
                    ? veValores
                      ? `Com o filtro, a soma é só da parte de cada pedido em ${formaComIcone(forma, rotuloDaForma)}.`
                      : `Com o filtro, contam só os pedidos com uma parte em ${formaComIcone(forma, rotuloDaForma)}.`
                    : veValores
                      ? 'O pedido dividido entra em cada forma com a sua parte.'
                      : 'O pedido dividido conta em cada forma em que foi pago.'}
                </p>
              </Card>}

              <ListaDados<PedidoDoRelatorio>
                legenda={
                  cupons
                    ? 'Cupons dos pedidos de entrega do período, com o pagamento, a situação e as ações'
                    : veValores
                    ? 'Pedidos de entrega do período, com o entregador, o pagamento, o total, a situação e as ações'
                    : 'Pedidos de entrega do período, com o entregador, o pagamento, a situação e as ações'
                }
                linhas={dados.pedidos}
                chave={(p) => p.pedidoId}
                nome={(p) => numeroDoPedido(p)}
                colunas={[
                  { titulo: 'Pedido', celula: (p) => <NomeComApoio nome={numeroDoPedido(p)} apoio={horaDoPedido(p) || undefined} /> },
                  {
                    titulo: 'Cliente',
                    celula: (p) => (
                      <span className="block min-w-0 break-words">
                        {p.cliente || '—'}
                        {origemNaLinha(p) && <span className={`block text-xs ${texto2}`}>{origemNaLinha(p)}</span>}
                      </span>
                    ),
                  },
                  ...(cupons
                    ? []
                    : [
                        {
                          titulo: 'Entregador',
                          celula: (p: PedidoDoRelatorio) => {
                            const e = entregadorNaLinha(p);
                            return e.alerta ? <Selo tom="aviso">{e.texto}</Selo> : e.texto;
                          },
                        },
                      ]),
                  { titulo: 'Pagamento', celula: (p) => <span className="block min-w-0 break-words">{pagamentoNaLinha(p, veValores)}</span> },
                  ...(veValores
                    ? [
                        {
                          titulo: 'Total',
                          celula: (p: PedidoDoRelatorio) => <span className="whitespace-nowrap font-mono">{p.total != null ? brl(p.total) : '—'}</span>,
                          classe: 'text-right',
                        },
                      ]
                    : []),
                  {
                    titulo: 'Situação',
                    celula: (p) => {
                      const s = situacaoNaLinha(p);
                      return (
                        <Selo tom={s.tom} quebrar>
                          {s.texto}
                        </Selo>
                      );
                    },
                  },
                ]}
                acoes={(p) => [
                  ...(podeReimprimir(p)
                    ? [
                        {
                          rotulo: reimpressas.has(p.pedidoId) ? 'Reimpressa ✓' : 'Reimprimir',
                          icone: Printer,
                          aoClicar: (r: PedidoDoRelatorio) => void reimprimir(r),
                          ocupada: () => reimprimindo != null,
                        },
                      ]
                    : []),
                  { rotulo: cupons ? 'Abrir' : 'Ver', icone: Eye, aoClicar: (r: PedidoDoRelatorio) => setVer(r) },
                ]}
              />

              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-sm ${texto2}`}>
                  Mostrando {dados.pedidos.length} de {dados.total}
                </span>
                {dados.pedidos.length < dados.total &&
                  (limite < LIMITE_MAXIMO ? (
                    <Button type="button" variant="ghost" size="sm" onClick={mostrarMais} disabled={lendoMais}>
                      {lendoMais ? 'Lendo…' : 'Mostrar mais'}
                    </Button>
                  ) : (
                    <span className={`text-xs ${texto2}`}>A tela mostra até {LIMITE_MAXIMO}: use os filtros para achar o resto.{!cupons && ' A lista impressa sai com todos.'}</span>
                  ))}
                {!cupons && (
                  <Button type="button" variant="outline" className="ml-auto" onClick={() => void imprimirLista()} disabled={imprimindoLista}>
                    {imprimindoLista ? 'Imprimindo…' : '🖨 Imprimir a lista'}
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {ver && (
        <RelatorioPedidoGaveta
          pedido={ver}
          comValores={veValores}
          reimprimindo={reimprimindo === ver.pedidoId}
          aoReimprimir={(p) => void reimprimir(p, true)}
          aoCancelar={
            cupons
              ? () => {
                  setVer(null);
                  lerRelatorio(consulta, limite, 'silencioso');
                }
              : undefined
          }
          aoFechar={() => setVer(null)}
        />
      )}

      {acertoAberto && umEntregador && (
        <AcertoGaveta
          entregadorId={entregador}
          comSeletor={false}
          aoFechar={() => setAcertoAberto(false)}
          aoConferir={(id) => router.push(`/delivery?conferir=${encodeURIComponent(id)}`)}
          aoMudar={() => lerRelatorio(consulta, limite, 'silencioso')}
        />
      )}
    </div>
  );
}
