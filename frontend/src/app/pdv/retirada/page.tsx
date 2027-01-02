'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { api, getCategoria, getPermissoes } from '@/lib/api';
import { toast } from '@/lib/toast';
import { avisarEstornoGogem } from '@/lib/estorno-gogem';
import { Shell } from '@/components/app-shell/shell';
import { Card } from '@/components/ui/card';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CaixaPanel } from '@/components/pdv/caixa-panel';
import { PedidoDetalhe } from '@/components/delivery/pedido-detalhe';
import { DividirConta, type PagamentoDaVenda } from '@/components/pdv/balcao/dividir-conta';
import { FormaDoRecebimento, ID_DIVIDIR_CONTA, useRecebimento } from '@/components/pdv/forma-do-recebimento';
import { itemComEscolhas } from '@/lib/escolhas-do-item';
import { ehDinheiro, formaParaEnviar } from '@/lib/forma-recebida';
import { itensParaDividir } from '@/lib/itens-para-dividir';
import { ehPixTransferido, type CorpoDoRecebimento } from '@/lib/pix-transferido';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';
import { avisarComprovante, avisarViaDaRetirada } from '@/lib/comprovante';
import { BotaoDeConversa } from '@/components/delivery/botao-de-conversa';
import { ItensDaPerda, type MarcaDaPerda } from '@/components/delivery/itens-da-perda';
import { AvisoDoPix, useAvisoDoPix } from '@/components/delivery/aviso-do-pix';
import { MotivoDoCancelamento, useMotivoDoCancelamento } from '@/components/delivery/motivo-do-cancelamento';
import { SituacoesContadas } from '@/components/ui/lista';
import { ClientesEsperando, minutosDesde, ondeDaChegada } from '@/components/pdv/clientes-esperando';
import { avisarTotemMudou } from '@/components/pdv/totem-a-pagar-dados';
import { aguardaAgendado, esperaPagamentoOnline, horaDe } from '@/lib/agendado-aguarda';
import { acessoAsConversas, conversaDoPedido, type AcessoAsConversas } from '@/lib/conversa-do-pedido';
import { textoDoTelefone } from '@/lib/telefone-do-pedido';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { fusoDoPedidoNoTurno, pedidoDeOutroDia } from '@/lib/pedido-de-outro-dia';
import { numerosDoCartao, pedidoCasaNaBusca, pedidoNoTitulo } from '@/lib/numero-do-pedido';
import { PedidoNaLojaDialogo } from '@/components/delivery/pedido-na-loja-dialogo';
import { recusouPorEstarNaLoja, type PedidoNaLoja } from '@/lib/pedido-na-loja';
import { nadaAReceberNaPorta, pedidoSemCusto } from '@/lib/valor-na-porta';
import { horaDaEspera, jaAvisado, linhaDosAvisos, marcaDoCliente, situacaoDaEspera, type NivelDaEspera } from '@/lib/retirada-espera';

/* "Cheguei" na retirada (mig 354): o pedido que ainda espera o cliente e já tem a chegada dele. */
const esperandoCliente = (p: any) => !!p?.chegada && p.status !== 'concluido' && p.status !== 'cancelado';

/* A espera do pedido pronto que ninguém buscou (mig 629). Quem tocou em "Cheguei" sai do contador: está na loja. */
const esperaDe = (p: any, agora: number) => (esperandoCliente(p) ? null : situacaoDaEspera(p.espera, agora));
const NIVEIS: { v: NivelDaEspera; rotulo: string; tom: 'aviso' | 'critico' }[] = [
  { v: 'atencao', rotulo: 'Atenção', tom: 'aviso' },
  { v: 'nao_buscou', rotulo: 'Não buscou', tom: 'critico' },
];
const COR_DA_ESPERA: Record<NivelDaEspera, string> = {
  no_prazo: 'bg-muted text-muted-foreground',
  // Amarelo, como o dono pediu (o `warn` do Regem é laranja) e como está no protótipo.
  atencao: 'bg-yellow-400 text-yellow-950',
  nao_buscou: 'bg-destructive text-white',
};

/* eslint-disable @typescript-eslint/no-explicit-any */
const brl = (n: number) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const hora = (d?: string) =>
  d ? new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
// Data + hora (encomenda pode ser para dias à frente → sempre mostrar a data).
const dataHora = (d?: string) =>
  d
    ? new Date(d).toLocaleString('pt-BR', {
        day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
      })
    : '—';
/** "2026-12-15" → "15/12". */
const diaEMes = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

const CANAL_LABEL: Record<string, string> = {
  ifood: 'iFood', cardapio: 'Cardápio', cardapio_web: 'Cardápio Web', anotaai: 'Anota Aí',
  keeta: 'Keeta', rappi: 'Rappi', '99food': '99Food',
  manual: 'Manual', n8n: 'WhatsApp',
};
const CANAL_COR: Record<string, string> = {
  ifood: '#EA1D2C', rappi: '#FF4E1B', '99food': '#FFD400', anotaai: '#6C2BD9',
  cardapio_web: '#0F62FE', keeta: '#00B14F',
};

// Grupos de origem que o hub agrupa. Cada coluna só aparece se a origem está EM USO
// (integração conectada) ou tem pedido — ver `gruposVisiveis`.
const GRUPOS = [
  { key: 'regem', titulo: 'Cardápio Regem', dica: 'pedidos do seu cardápio', icone: '🟡' },
  { key: 'integrado', titulo: 'Cardápio integrado', dica: 'Anota Aí · Cardápio Web · Rappi', icone: '🔗' },
  { key: 'marketplace', titulo: 'Marketplaces', dica: 'iFood · 99Food · Keeta', icone: '🏬' },
  { key: 'totem', titulo: 'Totem GoGeM', dica: 'pedidos em dinheiro — cobrar no balcão', icone: '🕹️' },
] as const;

// Nº de colunas visíveis → classe de grid (Tailwind precisa de classes estáticas).
const GRID_COLS: Record<number, string> = {
  1: 'lg:grid-cols-1', 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4',
};

const STATUS_LABEL: Record<string, { txt: string; cls: string }> = {
  novo: { txt: 'Novo', cls: 'bg-info/10 text-info' },
  confirmado: { txt: 'Em preparo', cls: 'bg-warn/10 text-warn' },
  pronto: { txt: 'Pronto', cls: 'bg-primary/10 text-primary' },
  concluido: { txt: 'Concluído', cls: 'bg-ok/10 text-ok' },
  cancelado: { txt: 'Cancelado', cls: 'bg-danger/10 text-danger' },
};

export default function RetiradaPage() {
  const [pedidos, setPedidos] = useState<any[]>([]);
  const [caixa, setCaixa] = useState<any>(null);
  const [formas, setFormas] = useState<any[]>([]);
  const [carregando, setCarregando] = useState(true);
  // A leitura da lista recusada ou sem resposta (V37): a tela diz o motivo em vez de "Nenhum pedido" — antes o perfil sem
  // "Delivery" via a lista sempre vazia, calada (ERR-1884). A leitura seguinte que der certo limpa.
  const [semLeitura, setSemLeitura] = useState<string | null>(null);
  const [cobrar, setCobrar] = useState<any>(null); // pedido a-pagar em cobrança
  const [cancelar, setCancelar] = useState<any>(null); // pedido em cancelamento
  const [detalhe, setDetalhe] = useState<any>(null); // pedido aberto no painel de detalhe
  // O aceite recusado porque o servidor da loja já está com o pedido (ERR-1921): "Esperar a loja" ou "Aceitar assim mesmo".
  const [naLoja, setNaLoja] = useState<PedidoNaLoja<any> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [origensEmUso, setOrigensEmUso] = useState<Record<string, boolean>>({});
  const [totemAposPagamento, setTotemAposPagamento] = useState(true);
  // A partir de quantos minutos sem pagar o pedido do totem em dinheiro fica em alerta.
  const [totemAlertaMin, setTotemAlertaMin] = useState(8);
  // Pedido do totem JÁ PAGO: sai da lista quando a cozinha marca pronto (true) ou fica até o
  // "Entregar" (false, padrão). Mig 301.
  const [totemConcluiPronto, setTotemConcluiPronto] = useState(false);
  // O fuso de cada loja (loja → fuso), para o aviso do pedido de outro dia usar a régua do servidor; sem ele (servidor da loja
  // antes do `.zip`), o fuso da operação.
  const [fusosDasLojas, setFusosDasLojas] = useState<Record<string, string> | null>(null);
  const [cobrarModo, setCobrarModo] = useState<'entregar' | 'receber'>('entregar');
  // "Cheguei" (mig 354): o ajuste da loja ("avisar de novo" em N min) e o relógio do "há X min" (posto depois de
  // montar e a cada leitura — V35: nada de hora no primeiro desenho).
  const [deNovoMin, setDeNovoMin] = useState(5);
  const [agora, setAgora] = useState(0);
  const [cat, setCat] = useState<string | null>(null);
  const ehGestor = ['presidente', 'gerente', 'supervisao'].includes(cat ?? '');
  // Quem conversa com o cliente da retirada é quem tem a tela do WhatsApp — também o perfil Execução (pedido do dono, 31/12/2026).
  const [acesso, setAcesso] = useState<AcessoAsConversas>({ whatsapp: false, atendimento: false });
  // "Buscar pedido" (pedido do dono, 24/12/2026): o cliente chega com o nº do app; a busca acha pelo nº do app, pelo nº do
  // Regem, pela senha (a do papel e do KDS), pelo código da 99 ou pelo nome (`lib/numero-do-pedido.ts`).
  const [busca, setBusca] = useState('');
  const buscando = busca.trim() !== '';
  // Todas (-1), Atenção (0) ou Não buscou (1): a retirada pronta que ninguém busca (mig 629).
  const [nivel, setNivel] = useState(-1);

  // O ícone e a faixa do totem relêem na hora quando a lista do totem muda aqui (pagou, cancelou, entregou).
  const totemVisto = useRef<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const [p, c, f] = await Promise.all([
        api.retiradaPedidos(),
        api.caixaAberta('pdv').catch(() => null),
        api.formasPagamento().catch(() => []),
      ]);
      // Backend novo devolve { pedidos, origensEmUso }; compat com o array antigo.
      const pedidosArr = Array.isArray(p) ? p : ((p as any)?.pedidos ?? []);
      setPedidos(pedidosArr);
      const totem = pedidosArr
        .filter((x: any) => /^(totem|gogem)$/i.test(String(x.canal ?? '')))
        .map((x: any) => `${x.id}:${x.status}:${x.pago ? 1 : 0}`)
        .join(',');
      if (totemVisto.current !== null && totemVisto.current !== totem) avisarTotemMudou();
      totemVisto.current = totem;
      setOrigensEmUso(Array.isArray(p) ? {} : ((p as any)?.origensEmUso ?? {}));
      if (!Array.isArray(p) && (p as any)?.totemAposPagamento != null)
        setTotemAposPagamento(!!(p as any).totemAposPagamento);
      if (!Array.isArray(p) && (p as any)?.totemConcluiAoFicarPronto != null)
        setTotemConcluiPronto(!!(p as any).totemConcluiAoFicarPronto);
      if (!Array.isArray(p) && Number((p as any)?.totemAlertaMinutos) > 0)
        setTotemAlertaMin(Number((p as any).totemAlertaMinutos));
      if (!Array.isArray(p) && Number((p as any)?.cheguei?.deNovoMin) > 0) setDeNovoMin(Number((p as any).cheguei.deNovoMin));
      if (!Array.isArray(p) && (p as any)?.fusosDasLojas && typeof (p as any).fusosDasLojas === 'object')
        setFusosDasLojas((p as any).fusosDasLojas);
      setAgora(Date.now());
      setCaixa(c);
      setFormas(Array.isArray(f) ? f : []);
      setSemLeitura(null);
    } catch (e: any) {
      // A leitura periódica tenta de novo; até lá, a tela diz que não leu (a lista que já estava fica, marcada).
      setSemLeitura(e?.message || 'Não foi possível ler os pedidos de retirada.');
      setAgora(Date.now()); // o contador da espera anda mesmo sem a leitura
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    setCat(getCategoria());
    setAcesso(acessoAsConversas(getCategoria(), getPermissoes()));
    reload();
    // A releitura de 15 s (três consultas) para com a aba oculta e, na volta, lê uma vez na hora (DES-R1-16). O aviso de
    // "Cheguei" (Shell) e o pagamento em andamento têm ciclo próprio e não passam por aqui.
    return lerComAbaVisivel(() => void reload(), 15000);
  }, [reload]);

  // Quem já chegou sobe para o topo da coluna (o que esperou mais primeiro); o resto fica na ordem de sempre, e o pedido
  // AGENDADO que ainda não começou vai para o fim, do que começa antes para o que começa depois (mig 455, G4).
  const porGrupo = useMemo(() => {
    const m: Record<string, any[]> = { regem: [], integrado: [], marketplace: [], totem: [] };
    const aguarda = (p: any) => !esperandoCliente(p) && aguardaAgendado(p, agora);
    const daBusca = (busca.trim() ? pedidos.filter((p) => pedidoCasaNaBusca(p, busca)) : pedidos).filter(
      (p) => nivel < 0 || esperaDe(p, agora)?.nivel === NIVEIS[nivel].v,
    );
    const ordem = [
      ...daBusca.filter(esperandoCliente).sort((a, b) => Date.parse(a.chegada.chegouEm) - Date.parse(b.chegada.chegouEm)),
      ...daBusca.filter((p) => !esperandoCliente(p) && !aguarda(p)),
      ...daBusca.filter(aguarda).sort((a, b) => Date.parse(a.agendadoComeca) - Date.parse(b.agendadoComeca)),
    ];
    for (const p of ordem) (m[p.grupoCanal] ?? m.regem).push(p);
    return m;
  }, [pedidos, agora, busca, nivel]);
  const porNivel = NIVEIS.map((x) => pedidos.filter((p) => esperaDe(p, agora)?.nivel === x.v).length);

  // "Clientes esperando": de quem esperou mais para quem chegou agora.
  const esperando = useMemo(
    () => pedidos.filter(esperandoCliente).sort((a, b) => Date.parse(a.chegada.chegouEm) - Date.parse(b.chegada.chegouEm)),
    [pedidos],
  );

  // Coluna visível: origem EM USO (integração conectada) OU tem pedido agora — nunca
  // esconde uma coluna que tenha pedido. Fallback: se o backend não informou origens
  // (edge sem as tabelas de config), mostra só as que têm pedido.
  // Com a busca, só as colunas que têm o pedido procurado (uma coluna "Vazio" ao lado confundiria).
  const gruposVisiveis = GRUPOS.filter(
    (g) => (!buscando && nivel < 0 && origensEmUso[g.key]) || porGrupo[g.key].length > 0,
  );
  const achados = GRUPOS.reduce((s, g) => s + porGrupo[g.key].length, 0);

  const abertos = pedidos.filter((p) => p.status !== 'concluido' && p.status !== 'cancelado').length;

  async function aceitar(p: any) {
    setBusy(p.id);
    try {
      await api.aceitarDelivery(p.id);
      toast.success('Pedido aceito.');
      await reload();
    } catch (e: any) {
      if (recusouPorEstarNaLoja(e)) {
        setNaLoja({ pedido: p, mensagem: e?.message ?? '' });
        void reload();
        return;
      }
      toast.error(e?.message || 'Falha ao aceitar.');
    } finally {
      setBusy(null);
    }
  }

  async function avisarPronto(p: any) {
    setBusy(p.id);
    try {
      const r: any = await api.avisarProntoDelivery(p.id);
      // O aviso acabou de sair (o "Pronto" da cozinha ou o toque anterior): o servidor não manda outro igual.
      if (r?.avisadoHaPouco)
        toast.info(
          p.avisoDoPronto?.saiu === false
            ? 'O aviso acabou de ser tentado e não saiu. Para tentar de novo, espere 2 minutos.'
            : 'O cliente já foi avisado agora há pouco. Para lembrar de novo, espere 2 minutos.',
        );
      else toast.success('Cliente avisado que está pronto.');
      await reload();
    } catch (e: any) {
      toast.error(e?.message || 'Falha ao avisar.');
    } finally {
      setBusy(null);
    }
  }

  // "Esperar mais 10 min" (mig 629): o pedido fica guardado, e o caso aberto no Atendimento sai da fila até o prazo novo.
  async function esperarMais(p: any) {
    setBusy(p.id);
    try {
      const r: any = await api.esperarMaisRetirada(p.id);
      setPedidos((l) => l.map((x) => (x.id === p.id && x.espera ? { ...x, espera: { ...x.espera, guardadoAte: r?.guardadoAte ?? null, adiadoPor: 'loja' } } : x)));
      toast.success(`O pedido fica guardado até as ${horaDaEspera(r?.guardadoAte)}.`);
    } catch (e: any) {
      toast.error(e?.message || 'Não foi possível guardar o pedido por mais tempo.');
    } finally {
      setBusy(null);
    }
  }

  // Entregar: nada a receber (pago online, ou o prêmio, o cupom ou o cashback cobriu tudo) → conclui direto; a-pagar → abre a
  // cobrança. O pedido sem custo não tem forma de pagamento e não precisa de caixa aberto (pedido do dono, 25/12/2026).
  async function entregar(p: any) {
    if (!nadaAReceberNaPorta(p)) {
      setCobrarModo('entregar');
      setCobrar(p);
      return;
    }
    setBusy(p.id);
    try {
      const r = await api.entregarBalcao(p.id);
      toast.success('Pedido entregue.');
      avisarViaDaRetirada(r); // a via da retirada "na entrega" sai aqui, na impressora deste PDV (24/12/2026)
      await reload();
    } catch (e: any) {
      toast.error(e?.message || 'Falha ao entregar.');
    } finally {
      setBusy(null);
    }
  }

  // Totem (modo "após pagamento"): recebe o dinheiro no balcão e manda pra produção.
  function receberPagamento(p: any) {
    setCobrarModo('receber');
    setCobrar(p);
  }

  // Gestor alterna o modo de produção do totem (persiste na config da loja).
  async function alternarTotemModo() {
    const novo = !totemAposPagamento;
    setTotemAposPagamento(novo); // otimista
    try {
      await api.setTotemModo(novo);
      toast.success(novo ? 'Totem: produção só após o pagamento.' : 'Totem: produção antes de cobrar.');
    } catch (e: any) {
      setTotemAposPagamento(!novo);
      toast.error(e?.message || 'Falha ao salvar o modo.');
    }
  }

  // Gestor escolhe quando o pedido PAGO do totem sai da lista (persiste na config da loja).
  async function alternarTotemConcluiPronto() {
    const novo = !totemConcluiPronto;
    setTotemConcluiPronto(novo); // otimista
    try {
      await api.setTotemConcluiPronto(novo);
      toast.success(novo ? 'Totem: o pago sai da lista quando ficar pronto.' : 'Totem: o pago fica na lista até entregar.');
    } catch (e: any) {
      setTotemConcluiPronto(!novo);
      toast.error(e?.message || 'Falha ao salvar a opção.');
    }
  }

  return (
    <Shell eyebrow="PDV · balcão" title="Retirada / Encomendas">
      <div className="mb-4">
        <CaixaPanel caixa={caixa} onChange={reload} embedded origem="pdv" />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span className="rounded-full bg-primary/10 px-3 py-1 font-semibold text-primary">
          {abertos} aberto{abertos === 1 ? '' : 's'}
        </span>
        <span>Entregue e cobre os pedidos de retirada e encomenda no balcão.</span>
      </div>

      <ClientesEsperando
        pedidos={esperando}
        deNovoMin={deNovoMin}
        agora={agora}
        busy={busy}
        onAbrir={(p) => setDetalhe(p)}
        onAceitar={aceitar}
        onAvisar={avisarPronto}
        onEntregar={entregar}
      />

      {semLeitura && pedidos.length > 0 && (
        <p role="alert" className="mb-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
          Não consegui ler os pedidos agora: {semLeitura} A lista abaixo é a da última leitura.
        </p>
      )}

      {!carregando && pedidos.length > 0 && (
        <div className="mb-4 flex w-full max-w-md flex-col gap-1">
          <label htmlFor="busca-da-retirada" className="text-xs font-semibold text-muted-foreground">
            Buscar pedido
          </label>
          <Input
            id="busca-da-retirada"
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Nº do pedido, senha ou nome do cliente"
            autoComplete="off"
            maxLength={60}
          />
          {buscando && (
            <p className="text-xs text-muted-foreground" role="status">
              {achados === 0
                ? 'Nenhum pedido encontrado.'
                : `${achados} pedido${achados === 1 ? '' : 's'} encontrado${achados === 1 ? '' : 's'}.`}
            </p>
          )}
        </div>
      )}

      {!carregando && (nivel >= 0 || porNivel.some((n) => n > 0)) && (
        <div className="mb-4">
          <SituacoesContadas
            todas={{ rotulo: 'Todas', n: pedidos.length }}
            opcoes={NIVEIS.map((x, i) => ({ rotulo: x.rotulo, n: porNivel[i], tom: x.tom }))}
            valor={nivel}
            aoMudar={setNivel}
          />
        </div>
      )}

      {carregando ? (
        <p className="text-sm text-muted-foreground">Carregando…</p>
      ) : semLeitura && pedidos.length === 0 ? (
        <Card role="alert" className="p-8 text-center">
          <p className="text-lg font-semibold">Não consegui ler os pedidos de retirada.</p>
          <p className="mt-1 text-sm text-muted-foreground">{semLeitura}</p>
          <Button className="mt-4" variant="outline" onClick={() => void reload()}>
            Tentar de novo
          </Button>
        </Card>
      ) : abertos === 0 && pedidos.length === 0 ? (
        <Card className="p-8 text-center text-muted-foreground">
          <p className="text-lg">Nenhum pedido de retirada ou encomenda por enquanto.</p>
          <p className="mt-1 text-sm">Pedidos do seu cardápio e das integrações aparecem aqui.</p>
        </Card>
      ) : buscando && achados === 0 ? (
        <Card className="p-8 text-center text-muted-foreground">
          <p className="break-words text-lg">Nenhum pedido com “{busca.trim()}”.</p>
          <p className="mt-1 text-sm">Vale o nº que o cliente recebeu, a senha do papel, o nº do Regem ou o nome do cliente.</p>
          <Button className="mt-4" variant="outline" onClick={() => setBusca('')}>
            Limpar a busca
          </Button>
        </Card>
      ) : nivel >= 0 && achados === 0 ? (
        <Card className="p-8 text-center text-muted-foreground">
          <p className="text-lg">Nenhum pedido em “{NIVEIS[nivel].rotulo}”.</p>
          <Button className="mt-4" variant="outline" onClick={() => setNivel(-1)}>
            Ver todas
          </Button>
        </Card>
      ) : (
        <div className={`grid grid-cols-1 gap-4 md:grid-cols-2 ${GRID_COLS[gruposVisiveis.length] ?? 'lg:grid-cols-3'}`}>
          {gruposVisiveis.map((g) => (
            <div key={g.key} className="min-w-0">
              <div className="mb-2 flex items-baseline gap-2">
                <h2 className="text-sm font-bold uppercase tracking-wide">
                  {g.icone} {g.titulo}
                </h2>
                <span className="text-xs text-muted-foreground">{porGrupo[g.key].length}</span>
              </div>
              <p className="mb-3 text-xs text-muted-foreground">{g.dica}</p>
              {/* Modo de produção do totem: gestor alterna; os demais só veem o estado. */}
              {g.key === 'totem' && ehGestor && (
                <button
                  type="button"
                  onClick={alternarTotemModo}
                  aria-pressed={totemAposPagamento}
                  title="Define quando o pedido do totem em dinheiro vai pra cozinha"
                  className="mb-3 flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] hover:border-primary/50"
                >
                  <span className="text-muted-foreground">Produção</span>
                  <span className={`rounded-full px-2 py-0.5 font-semibold ${totemAposPagamento ? 'bg-warn/15 text-warn' : 'bg-ok/15 text-ok'}`}>
                    {totemAposPagamento ? 'só após pagamento' : 'antes de cobrar'}
                  </span>
                </button>
              )}
              {/* Quando o pedido PAGO do totem sai da lista (mig 301): no pronto da cozinha ou no
                  "Entregar" do balcão. */}
              {g.key === 'totem' && ehGestor && (
                <button
                  type="button"
                  onClick={alternarTotemConcluiPronto}
                  aria-pressed={totemConcluiPronto}
                  title="Define quando o pedido do totem já pago sai desta lista"
                  className="-mt-1 mb-3 flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] hover:border-primary/50"
                >
                  <span className="text-muted-foreground">Pago sai da lista</span>
                  <span className={`rounded-full px-2 py-0.5 font-semibold ${totemConcluiPronto ? 'bg-ok/15 text-ok' : 'bg-muted text-muted-foreground'}`}>
                    {totemConcluiPronto ? 'ao ficar pronto' : 'só ao entregar'}
                  </span>
                </button>
              )}
              {g.key === 'totem' && !ehGestor && (
                <p className="mb-3 text-[11px] text-muted-foreground">
                  Produção: {totemAposPagamento ? 'só após pagamento' : 'antes de cobrar'} · Pago sai da lista:{' '}
                  {totemConcluiPronto ? 'ao ficar pronto' : 'só ao entregar'}
                </p>
              )}
              <div className="flex flex-col gap-3">
                {porGrupo[g.key].length === 0 && (
                  <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                    Vazio
                  </p>
                )}
                {porGrupo[g.key].map((p) => (
                  <PedidoCard
                    key={p.id}
                    p={p}
                    busy={busy === p.id}
                    totemAposPagamento={totemAposPagamento}
                    totemAlertaMin={totemAlertaMin}
                    agora={agora}
                    acesso={acesso}
                    onEsperar={() => esperarMais(p)}
                    onAbrir={() => setDetalhe(p)}
                    onAceitar={() => aceitar(p)}
                    onReceber={() => receberPagamento(p)}
                    onAvisar={() => avisarPronto(p)}
                    onEntregar={() => entregar(p)}
                    onCancelar={() => setCancelar(p)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {cobrar && (
        <CobrarModal
          pedido={cobrar}
          formas={formas}
          temCaixa={!!caixa}
          caixaAbertaEm={caixa?.abertaEm ?? null}
          caixaUnidadeId={caixa?.unidadeId ?? null}
          fusosDasLojas={fusosDasLojas}
          modo={cobrarModo}
          onClose={() => setCobrar(null)}
          onDone={async () => {
            setCobrar(null);
            await reload();
          }}
        />
      )}
      {cancelar && (
        <CancelarModal
          pedido={cancelar}
          onClose={() => setCancelar(null)}
          onDone={async () => {
            setCancelar(null);
            await reload();
          }}
        />
      )}
      {naLoja && (
        <PedidoNaLojaDialogo
          key={`na-loja-${naLoja.pedido.id}`}
          pedidoId={naLoja.pedido.id}
          numero={pedidoNoTitulo(naLoja.pedido)}
          mensagem={naLoja.mensagem}
          aoFechar={() => setNaLoja(null)}
          aoAceitar={() => {
            setNaLoja(null);
            toast.success('Pedido aceito.');
            void reload();
          }}
        />
      )}
      {detalhe && (
        <PedidoDetalhe
          pedido={detalhe}
          onClose={() => setDetalhe(null)}
          onChanged={async () => {
            setDetalhe(null);
            await reload();
          }}
        />
      )}
    </Shell>
  );
}

function ChipCanal({ canal }: { canal: string }) {
  const cor = CANAL_COR[canal];
  return (
    <span
      className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
      style={cor ? { background: cor, color: '#fff' } : { background: 'var(--primary)', color: '#0F2230' }}
    >
      {CANAL_LABEL[canal] ?? canal}
    </span>
  );
}

function PedidoCard({
  p, busy, totemAposPagamento, totemAlertaMin, agora, acesso, onEsperar, onAbrir, onAceitar, onReceber, onAvisar, onEntregar, onCancelar,
}: {
  p: any; busy: boolean; totemAposPagamento: boolean; totemAlertaMin: number; agora: number; acesso: AcessoAsConversas;
  onEsperar: () => void;
  onAbrir: () => void;
  onAceitar: () => void; onReceber: () => void; onAvisar: () => void; onEntregar: () => void; onCancelar: () => void;
}) {
  const itens: any[] = Array.isArray(p.itens) ? p.itens : [];
  const semCusto = pedidoSemCusto(p);
  const nadaAReceber = nadaAReceberNaPorta(p);
  const st = STATUS_LABEL[p.status] ?? { txt: p.status, cls: 'bg-muted text-muted-foreground' };
  // Totem em CARTÃO/PIX ainda em aprovação: o pagamento é NO TOTEM. Entra na produção sozinho
  // quando aprova (ou expira em 5 min) — o balcão não aceita nem cobra (o servidor também recusa).
  const pagandoNoTotem =
    p.grupoCanal === 'totem' && !p.pago && p.status === 'novo' && !p.comandaId &&
    String(p.formaPagamento ?? 'dinheiro').trim().toLowerCase() !== 'dinheiro';
  // Totem no modo "após pagamento": o pedido novo em DINHEIRO é cobrado antes de ir pra cozinha.
  const totemReceberPrimeiro = p.grupoCanal === 'totem' && totemAposPagamento && !p.pago && !pagandoNoTotem;
  // O Pix do agendado (ou o sinal da encomenda) ainda não entrou: o pedido vai para a cozinha sozinho quando entrar — o
  // servidor recusa o "Aceitar". O agendado já pago que ainda não começou: "Agendado · começa HH:MM", neutro (G4).
  const esperaPix = !pagandoNoTotem && esperaPagamentoOnline(p);
  const aguarda = aguardaAgendado(p, agora);
  // Nesse caso o 'novo' NÃO está em produção — está aguardando o pagamento no balcão.
  const stMostra = pagandoNoTotem
    ? { txt: 'Pagando no totem', cls: 'bg-warn/10 text-warn' }
    : esperaPix
      ? { txt: 'Aguardando o Pix', cls: 'bg-warn/10 text-warn' }
    : aguarda
      ? { txt: 'Agendado', cls: 'bg-secondary text-foreground' }
    : totemReceberPrimeiro && p.status === 'novo'
      ? { txt: 'Aguardando pagamento', cls: 'bg-warn/10 text-warn' }
      // Totem em dinheiro PRONTO e ainda não pago (a loja produz antes de cobrar — 16/11/2026): cobre antes de entregar.
      : p.grupoCanal === 'totem' && p.status === 'pronto' && !nadaAReceber
        ? { txt: 'Pronto · não pago', cls: 'bg-destructive text-white' }
        : st;
  // Há quanto tempo o cliente do totem espera para pagar (a lista se atualiza a cada 15 s).
  const esperaMin =
    totemReceberPrimeiro && p.status === 'novo' && p.criadoEm
      ? Math.max(0, Math.floor((Date.now() - new Date(p.criadoEm).getTime()) / 60_000))
      : null;
  const esperaAlerta = esperaMin != null && esperaMin >= totemAlertaMin;
  // "Cheguei" (mig 354): o cliente já está na loja — o cartão ganha a marca e o contorno dourado.
  const chegou = esperandoCliente(p);
  const chegouMin = chegou ? minutosDesde(p.chegada.chegouEm, agora) : 0;
  // O contador do pronto que ninguém buscou, a marca de quem já deixou pedido para trás e o que foi dito ao cliente (mig 629).
  const espera = esperaDe(p, agora);
  const marca = p.status !== 'concluido' && p.status !== 'cancelado' ? marcaDoCliente(p.naoBusca) : null;
  const avisos = linhaDosAvisos(p.avisadoProntoEm, p.espera, p.avisoDoPronto);
  const avisoNaoSaiu = p.avisoDoPronto?.saiu === false;
  const passou = espera !== null && espera.nivel !== 'no_prazo';
  const contorno = chegou ? 'ring-2 ring-primary' : espera?.nivel === 'nao_buscou' ? 'ring-2 ring-destructive' : espera?.nivel === 'atencao' ? 'ring-2 ring-yellow-500' : '';
  // A conversa com o cliente: o botão ao lado do telefone, sempre; passado o prazo, também o "Falar com o cliente" no lugar do aviso.
  const conversa = conversaDoPedido(p, acesso);
  const falar = passou && conversa?.onde === 'whatsapp' ? conversa.href : null;
  // O número em destaque é o que o CLIENTE traz (o do app; no totem, a senha impressa); a senha da venda (a do papel no saco e
  // do KDS) e o nº do Regem vão embaixo, pequenos (pedido do dono, 24/12/2026).
  const nums = numerosDoCartao(p);
  return (
    <Card
      className={`cursor-pointer p-3 transition-colors hover:bg-secondary/40 ${contorno}`}
      data-espera={espera?.nivel}
      role="button"
      tabIndex={0}
      onClick={onAbrir}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onAbrir(); } }}
      title="Ver detalhes do pedido"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="break-all font-mono text-lg font-bold leading-tight" title="O número que o cliente recebeu">
              {nums.rotulo === 'Senha' ? 'Senha ' : '#'}
              {nums.principal || '—'}
            </span>
            <ChipCanal canal={p.canal} />
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">
              {p.retiradaTipo === 'agendado' ? '🗓 Agendado' : p.retiradaTipo === 'encomenda' ? '📅 Encomenda' : '🏪 Retirada'}
            </span>
            {/* 99Food: o cliente mostra este código na retirada — confira antes de entregar. */}
            {p.codigoRetirada && (
              <span
                className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[11px] font-bold text-primary"
                title="Código de retirada da 99Food — confira com o cliente antes de entregar"
              >
                Código {p.codigoRetirada}
              </span>
            )}
          </div>
          {nums.apoio.length > 0 && (
            <p className="mt-0.5 break-words font-mono text-[11px] text-muted-foreground" title="A senha do papel e do KDS e o nº do pedido no Regem">
              {nums.apoio.join(' · ')}
            </p>
          )}
          {chegou && (
            <span className="mt-1 inline-block max-w-full break-words rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-bold text-foreground">
              {chegouMin < 1 ? 'Chegou agora' : `Chegou há ${chegouMin} min`} · {ondeDaChegada(p.chegada)}
            </span>
          )}
          <p className="mt-1 truncate text-sm font-medium">{p.clienteNome || 'Cliente'}</p>
          {(p.clienteTelefone || conversa) && (
            <div className="mt-0.5 flex items-center gap-1.5">
              {conversa && <BotaoDeConversa conversa={conversa} />}
              {p.clienteTelefone && <p className="min-w-0 break-words text-xs text-muted-foreground">{textoDoTelefone(p)}</p>}
            </div>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${stMostra.cls}`}>
            {stMostra.txt}
          </span>
          {/* O agendado que ainda aguarda: a hora em que a cozinha começa, embaixo (a coluna estreita não aperta o nome). */}
          {aguarda && !esperaPix && (
            <span className="text-[11px] text-muted-foreground">começa {horaDe(p.agendadoComeca)}</span>
          )}
          {esperaMin != null && esperaMin >= 1 && (
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${esperaAlerta ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground'}`}
              title={esperaAlerta ? `Sem pagar há mais de ${totemAlertaMin} min` : 'Tempo de espera do cliente'}
            >
              ⏱ há {esperaMin < 60 ? `${esperaMin} min` : `${Math.floor(esperaMin / 60)} h ${String(esperaMin % 60).padStart(2, '0')}`}
            </span>
          )}
        </div>
      </div>

      {(espera || marca) && (
        <div className="mt-2 flex flex-wrap gap-1.5 text-xs font-semibold">
          {espera && <span className={`rounded-full px-2.5 py-1 ${COR_DA_ESPERA[espera.nivel]}`}>⏱ {espera.texto}</span>}
          {espera?.apoio && <span className="rounded-full bg-info/10 px-2.5 py-1 text-foreground">{espera.apoio}</span>}
          {marca && (
            <span className={`rounded-full px-2.5 py-1 text-foreground ${p.naoBusca?.classe === 'bloqueado' ? 'bg-destructive/15' : 'bg-warn/15'}`}>{marca}</span>
          )}
        </div>
      )}

      <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
        {itens.slice(0, 4).map((it, i) => (
          <li key={i} className="truncate">
            {it.quantidade ?? it.qtd ?? 1}× {it.nome ?? it.descricao ?? 'item'}
          </li>
        ))}
        {itens.length > 4 && <li>+{itens.length - 4} item(ns)…</li>}
      </ul>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-xs">
        <span className="font-mono font-bold">{brl(Number(p.total))}</span>
        {/* Pago no BALCÃO (passou por sessão de caixa) → "Pagamento em [forma]".
            "Pago online" só p/ pedido externo pré-pago (sem sessão de caixa). "Sem custo": o prêmio do plano, o cupom ou o
            cashback cobriu o pedido inteiro — não tem forma de pagamento. */}
        {semCusto ? (
          <span className="rounded-full bg-ok/10 px-2 py-0.5 font-semibold text-ok">Sem custo</span>
        ) : !nadaAReceber ? (
          <span className="rounded-full bg-warn/10 px-2 py-0.5 font-semibold text-warn">A pagar</span>
        ) : p.caixaSessaoId ? (
          <span className="rounded-full bg-ok/10 px-2 py-0.5 font-semibold text-ok">
            Pagamento em {p.formaPagamentoLabel || p.formaPagamento || 'balcão'}
          </span>
        ) : (
          <span className="rounded-full bg-ok/10 px-2 py-0.5 font-semibold text-ok">Pago online</span>
        )}
        {/* Chip de forma separado só quando NÃO virou "Pagamento em [forma]". */}
        {p.formaPagamentoLabel && !semCusto && !(p.pago && p.caixaSessaoId) && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{p.formaPagamentoLabel}</span>
        )}
        {p.agendamento && (
          <span className="text-muted-foreground">🗓 {dataHora(p.agendamento)}</span>
        )}
      </div>

      {avisos && (
        <p className={`mt-1 break-words text-[11px] ${avisoNaoSaiu ? 'font-semibold text-destructive' : 'text-primary'}`} data-aviso-do-pronto={avisoNaoSaiu ? 'nao-saiu' : 'saiu'}>
          {avisos}
        </p>
      )}

      {p.status !== 'concluido' && p.status !== 'cancelado' && (
        <div className="mt-3 flex flex-wrap gap-1.5" onClick={(e) => e.stopPropagation()}>
          {p.status === 'novo' ? (
            pagandoNoTotem ? (
              <span className="self-center text-[11px] text-muted-foreground">Aguardando a aprovação no totem</span>
            ) : esperaPix ? (
              <span className="self-center text-[11px] text-muted-foreground">Vai para a cozinha quando o Pix entrar</span>
            ) : totemReceberPrimeiro ? (
              <Button size="sm" onClick={onReceber} disabled={busy}>Receber pagamento</Button>
            ) : (
              <Button size="sm" onClick={onAceitar} disabled={busy}>Aceitar</Button>
            )
          ) : (
            <>
              {/* Totem: cliente está no balcão (e sem telefone) — "Avisar pronto" (WhatsApp)
                  não faz sentido, então some no card do totem. O agendado que ainda não começou também não: o aviso
                  chamaria o cliente antes da hora marcada. */}
              {falar ? (
                <Link href={falar} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                  Falar com o cliente
                </Link>
              ) : (
                p.grupoCanal !== 'totem' && !aguarda && (
                  <Button size="sm" variant="outline" onClick={onAvisar} disabled={busy}>
                    {/* O "Pronto" da cozinha já avisou (a linha acima diz a hora): o botão é o lembrete de propósito. */}
                    {p.status === 'pronto' && jaAvisado(p) ? 'Avisar de novo' : 'Avisar pronto'}
                  </Button>
                )
              )}
              <Button size="sm" onClick={onEntregar} disabled={busy}>
                {nadaAReceber ? 'Entregar' : 'Cobrar e entregar'}
              </Button>
              {espera?.nivel === 'nao_buscou' && (
                <Button size="sm" variant="outline" onClick={onEsperar} disabled={busy}>
                  Esperar mais 10 min
                </Button>
              )}
            </>
          )}
          <Button size="sm" variant="ghost" onClick={onCancelar} disabled={busy}>
            Cancelar
          </Button>
        </div>
      )}
    </Card>
  );
}

// Cobrança no balcão de um pedido a-pagar → valor entra no caixa do atendente.
// modo='entregar' cobra + entrega (conclui); modo='receber' (totem após pagamento)
// cobra e manda pra produção — o "Entregar" (já pago) conclui depois.
function CobrarModal({
  pedido, formas, temCaixa, caixaAbertaEm = null, caixaUnidadeId = null, fusosDasLojas = null, modo = 'entregar', onClose, onDone,
}: {
  pedido: any; formas: any[]; temCaixa: boolean; caixaAbertaEm?: string | null; caixaUnidadeId?: string | null;
  fusosDasLojas?: Record<string, string> | null; modo?: 'entregar' | 'receber';
  onClose: () => void; onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  // O pedido de OUTRO DIA (frente do caixa, 22/12/2026): em 21/12, 105 retiradas do Anota AI de 11/12 a 20/12, paradas em
  // Retirada, foram cobradas uma a uma no turno aberto — R$ 4.765,49 entraram no caixa de 21/12 sem ninguém perceber. Antes
  // de lançar, a tela diz de que dia é o pedido e que o valor entra no turno de agora, pela MESMA régua do servidor
  // (`lib/pedido-de-outro-dia.ts`): o dia do pedido — o agendado pelo dia marcado — contra o dia em que o turno abriu, os dois no
  // fuso da loja do pedido (sem loja, a do turno). Antes a tela usava sempre o fuso de São Paulo (revisão de 22/12/2026).
  const { diaDoPedido, diaDoTurno, deOutroDia } = pedidoDeOutroDia({
    instanteDoPedido: pedido.agendamento ?? pedido.criadoEm,
    aberturaDoTurno: caixaAbertaEm,
    fuso: fusoDoPedidoNoTurno(pedido.unidadeId, caixaUnidadeId, fusosDasLojas),
  });
  // Abre com a forma que o cliente escolheu no pedido (ERR-2061), pela mesma peça do "Finalizar e pagar" do delivery — com as opções do
  // balcão (pedido do dono, 29/12/2026): o dinheiro recebido com o troco e o "Dividir conta".
  const total = Number(pedido.total || 0);
  const r = useRecebimento({ naPorta: pedido.naPorta, cadastro: formas, total, recebidoOpcional: true });
  const [dividindo, setDividindo] = useState(false);

  async function confirmar(partes?: PagamentoDaVenda[]) {
    const corpo: CorpoDoRecebimento = partes
      ? { pagamentos: partes.map((p) => ({ forma: formaParaEnviar(p.forma, r.formas), valor: p.valor, ...(p.conferencia ? { conferencia: p.conferencia } : {}) })) }
      : r.corpo(false);
    const comPix = partes ? partes.some((p) => ehPixTransferido(p.forma)) : r.temPix;
    const troco = !partes && r.trocoCent > 0 ? ` Troco: ${brl(r.trocoCent / 100)}.` : '';
    setBusy(true);
    try {
      if (modo === 'receber') {
        await api.receberPagamentoTotem(pedido.id, corpo);
        toast.success(`Pagamento recebido.${troco} Pedido foi pra produção.`);
      } else {
        const v = await api.entregarBalcao(pedido.id, corpo);
        toast.success(`${comPix ? 'Cobrado e entregue. O Pix transferido fica fora do caixa.' : 'Cobrado e entregue. Valor no seu caixa.'}${troco}`);
        avisarViaDaRetirada(v);
      }
      onDone();
    } catch (e: any) {
      toast.error(e?.message || 'Falha ao cobrar.');
      setBusy(false);
    }
  }

  if (dividindo) {
    const { itens, servico } = itensParaDividir(pedido.itens, total, (it: any) => itemComEscolhas(it).nome);
    return (
      <DividirConta
        total={total}
        servico={servico}
        itens={itens}
        formas={r.formas.map((f) => ({ ...f, id: f.id ?? f.nome }))}
        enviando={busy}
        impedido={temCaixa ? '' : 'Abra o caixa do PDV antes de cobrar.'}
        voltarPara={ID_DIVIDIR_CONTA}
        aoReceber={(partes) => void confirmar(partes)}
        aoFechar={() => setDividindo(false)}
      />
    );
  }

  return (
    <Modal
      largo
      onClose={onClose}
      titulo={`${modo === 'receber' ? 'Receber pagamento' : 'Cobrar retirada'} ${pedidoNoTitulo(pedido)}`}
    >
      <p className="text-sm text-muted-foreground">
        {r.temPix
          ? r.dividir ? 'A parte em Pix transferido fica fora do seu caixa' : 'Vai direto para a conta do dono, fora do seu caixa'
          : modo === 'receber' ? 'O valor entra no seu caixa' : 'O valor entra no turno aberto do seu caixa'}
        {modo === 'receber' ? ' e o pedido vai pra produção.' : '.'}
      </p>
      {!temCaixa && (
        <p className="mt-2 rounded-lg bg-danger/10 p-2 text-xs text-danger">
          Abra o caixa do PDV antes de cobrar.
        </p>
      )}
      {temCaixa && deOutroDia && diaDoPedido && (
        <p role="alert" data-pedido-de-outro-dia className="mt-2 rounded-lg border border-warn/40 bg-warn/10 p-2 text-xs">
          <b>Este pedido é de {diaEMes(diaDoPedido)}</b>; o valor entra no caixa de agora (turno aberto em {diaEMes(diaDoTurno)}). Se ele já foi
          pago em outro turno, não cobre de novo: fale com o gerente.
        </p>
      )}
      <div className="mt-3">
        <FormaDoRecebimento r={r} aoDividirConta={() => setDividindo(true)} />
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
        <div data-total-a-receber>
          <span className="block text-sm font-semibold text-secondary-foreground">Total a receber</span>
          <span className="whitespace-nowrap font-mono text-3xl font-bold leading-none">{brl(total)}</span>
          {!r.dividir && ehDinheiro(r.forma, r.formas) && r.valor && !r.falta && (
            <span className="mt-1 block text-base font-semibold" aria-live="polite">Troco <b className="whitespace-nowrap font-mono text-ok">{brl(r.trocoCent / 100)}</b></span>
          )}
        </div>
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancelar</Button>
          <Button size="lg" className="h-auto min-h-12 whitespace-normal text-base font-bold" onClick={() => void confirmar()} disabled={busy || !temCaixa || !!r.falta}>
            {busy ? 'Recebendo…' : modo === 'receber' ? 'Receber e produzir' : 'Receber e entregar'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// Cancelamento com senha de gestor + decisão perda × reaproveitamento (mig 128).
function CancelarModal({
  pedido, onClose, onDone,
}: {
  pedido: any; onClose: () => void; onDone: () => void;
}) {
  const motivo = useMotivoDoCancelamento(pedido);
  const pix = useAvisoDoPix({ valor: pedido.voltaNoPix, pedidoId: pedido.id });
  const [senha, setSenha] = useState('');
  const campoSenha = useSenhaSemSalvar(); // o navegador não oferece guardar a senha do gestor (PC da loja)
  const [reaproveitado, setReaproveitado] = useState(true);
  // Perda parcial (dono, 28/10/2026): os itens marcados como perdidos.
  const [perda, setPerda] = useState<MarcaDaPerda[] | null>(null);
  const [busy, setBusy] = useState(false);
  const jaProduziu = pedido.status === 'confirmado' || pedido.status === 'pronto' || pedido.status === 'despachado';

  async function confirmar() {
    if (!senha) return toast.error('Informe a senha de quem libera.');
    setBusy(true);
    try {
      const r: any = await api.cancelarDelivery(pedido.id, motivo.escolha.motivo, senha, reaproveitado, reaproveitado ? null : perda, motivo.escolha.naoRetirou);
      toast.success(r?.estoqueAviso || 'Pedido cancelado.');
      avisarEstornoGogem(r);
      avisarComprovante(r);
      onDone();
    } catch (e: any) {
      toast.error(e?.message || 'Falha ao cancelar.');
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} titulo={`Cancelar pedido ${pedidoNoTitulo(pedido)}`}>
      <div className="space-y-3">
        <AvisoDoPix id="retirada-pix" m={pix} />
        <MotivoDoCancelamento id="retirada-motivo" m={motivo} />
      </div>

      {jaProduziu && (
        <>
          <p className="mt-3 text-sm font-medium">Os insumos já preparados:</p>
          <div className="mt-1 grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={reaproveitado}
              onClick={() => setReaproveitado(true)}
              className={`rounded-lg border p-2 text-xs font-semibold ${reaproveitado ? 'border-ok bg-ok/10 text-ok' : 'border-border'}`}
            >
              ♻️ Reutilizados<br />(ficam no estoque)
            </button>
            <button
              type="button"
              aria-pressed={!reaproveitado}
              onClick={() => setReaproveitado(false)}
              className={`rounded-lg border p-2 text-xs font-semibold ${!reaproveitado ? 'border-danger bg-danger/10 text-danger' : 'border-border'}`}
            >
              🗑️ Perda<br />(saem do estoque)
            </button>
          </div>
          {!reaproveitado && (
            <div className="mt-2">
              <ItensDaPerda pedidoId={pedido.id} onChange={setPerda} />
            </div>
          )}
        </>
      )}

      <label htmlFor="retirada-senha" className="mt-3 block text-sm font-medium">Senha de quem libera</label>
      <Input id="retirada-senha" {...campoSenha} aria-label="Senha de quem libera (presidente, gerente ou supervisão)" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="presidente, gerente ou supervisão" />

      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={busy}>Voltar</Button>
        <Button variant="destructive" onClick={confirmar} disabled={busy || !pix.liberado}>Cancelar pedido</Button>
      </div>
    </Modal>
  );
}

function Modal({ titulo, children, onClose, largo = false }: { titulo: string; children: React.ReactNode; onClose: () => void; largo?: boolean }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className={`max-h-[92vh] w-full ${largo ? 'max-w-xl' : 'max-w-md'} overflow-y-auto rounded-t-2xl bg-background p-4 shadow-xl sm:rounded-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="mb-3 text-base font-bold">{titulo}</h3>
        {children}
      </div>
    </div>
  );
}
