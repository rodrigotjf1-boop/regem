'use client';

import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { api, ApiError, getToken, getCategoria } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Shell } from '@/components/app-shell/shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CaixaPanel } from '@/components/pdv/caixa-panel';
import { PedidoDetalhe } from '@/components/delivery/pedido-detalhe';
import { FalhasEnvioAviso } from '@/components/delivery/falhas-envio-aviso';
import { NovoPedido } from '@/components/delivery/novo-pedido';
import { UnidadeSeletor } from '@/components/app-shell/unidade-seletor';
import { ModoOperacao } from '@/components/ui/modo-operacao';
import { Clock } from 'lucide-react';
import { SeloEntregadorDoCanal, textoEntregadorDoCanal } from '@/components/delivery/logistica-canal';
import { ondeSaiu } from '@/lib/reimpressao';
import { ehPausaDeCancelar } from '@/lib/pausa-de-cancelar';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';
import { avisarComprovante } from '@/lib/comprovante';
import { Dialogo } from '@/components/ui/sobreposto';
import { useModoDaLista } from '@/components/ui/lista';
import { ItensDoPedido } from '@/components/delivery/itens-do-pedido';
import { AcertoGaveta } from '@/components/delivery/acerto-gaveta';
import { repetidoAberto, textoDoOutroPedido } from '@/lib/pedido-repetido';
import { ouvirComoGestor } from '@/lib/rt';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { LEITURAS_DO_EVENTO, leiturasDoPainel, lerPainel, veLoteDoEntregador } from '@/lib/leituras-do-painel';
import { usePausas } from '@/components/delivery/pausa/use-pausas';
import { canalSeguePausado } from '@/lib/pausa-dos-pedidos';
import { DialogoPausa } from '@/components/delivery/pausa/dialogo-pausa';
import { FaixasDaPausa } from '@/components/delivery/pausa/faixas-da-pausa';
import { useTempoAgora } from '@/components/delivery/tempo/use-tempo-agora';
import { FaixasDoTempo } from '@/components/delivery/tempo/faixas-do-tempo';
import { BotaoDaChuva } from '@/components/delivery/tempo/botao-da-chuva';
import { lerValorDigitado } from '@/lib/valor-digitado';
import { centavosAReceber, nadaAReceberNaPorta, pedidoSemCusto } from '@/lib/valor-na-porta';
import { descontoEmLinhas } from '@/lib/descontos-do-pedido';
import { aguardaAgendado, horaDe, rotuloDoAgendado } from '@/lib/agendado-aguarda';
import { textoDoTelefone } from '@/lib/telefone-do-pedido';
import { QuemLevaDialogo } from '@/components/delivery/quem-leva-dialogo';
import { PedidoNaLojaDialogo } from '@/components/delivery/pedido-na-loja-dialogo';
import { recusasDoAvancar, recusouPorEstarNaLoja, type PedidoNaLoja } from '@/lib/pedido-na-loja';
import { avisoDosQuePedemCodigo, planoDoFinalizar, resultadoDoFinalizar, semOsMarcados } from '@/lib/finalizar-marcados';
import { OfertaNoPedido } from '@/components/delivery/oferta-ao-mei';
import { RecadoDaEntrega } from '@/components/delivery/recado-da-entrega';
import { useOfertasNoPainel } from '@/components/delivery/use-ofertas';
import {
  recadosDepoisDaLeitura,
  recadosDosPedidos,
  recadosNovos,
  recadosPorPedido,
  type RecadoNaLoja,
} from '@/lib/recado-da-entrega';
import { ofertaNoPedido, type Oferta } from '@/lib/oferta-ao-prestador';
import { entregaDaPlataforma, jaTemQuemLeva, numeroDoPedido, type RespostaDoDespachoDeVarios } from '@/lib/acerto-entregador';
import { codigoExterno } from '@/lib/numero-do-pedido';

/* eslint-disable @typescript-eslint/no-explicit-any */
const brl = (n: number) =>
  Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
// O valor da linha do item: o total que o pedido gravou; sem ele, preço × quantidade.
const valorDaLinha = (it: any): number | null =>
  it?.total != null ? Number(it.total) : it?.precoUnitario != null ? Number(it.precoUnitario) * Number(it.quantidade ?? 1) : null;
const hora = (d?: string) =>
  d ? new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
const dataCurta = (d?: string) =>
  d ? new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '';
const formaLabel = (f?: string | null) => {
  const s = String(f ?? '').trim();
  if (!s) return '';
  if (/dinheiro|cash|money|especie|espécie/i.test(s)) return 'Dinheiro';
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const countdown = (ms: number) => {
  if (ms <= 0) return null;
  const s = Math.floor(ms / 1000);
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${p2(Math.floor(s / 3600))}:${p2(Math.floor((s % 3600) / 60))}:${p2(s % 60)}`;
};

const CANAL_LABEL: Record<string, string> = {
  ifood: 'iFood',
  cardapio: 'Cardápio',
  cardapio_web: 'Cardápio Web',
  anotaai: 'Anota Aí',
  keeta: 'Keeta',
  rappi: 'Rappi',
  '99food': '99Food',
  totem: 'Totem',
  whatsapp: 'WhatsApp',
  manual: 'Manual',
};
const CANAL_ESTILO: Record<string, { bg: string; fg: string }> = {
  ifood: { bg: '#EA1D2C', fg: '#FFFFFF' },
  whatsapp: { bg: '#25D366', fg: '#0B241B' },
  totem: { bg: '#334155', fg: '#FFFFFF' },
  ubereats: { bg: '#06C167', fg: '#0B241B' },
  rappi: { bg: '#FF4E1B', fg: '#FFFFFF' },
  '99food': { bg: '#FFD400', fg: '#0B141B' },
};
const CANAL_LOGO: Record<string, string> = {
  ifood: '/integracoes/ifood.png',
  anotaai: '/integracoes/anotaai.png',
  '99food': '/integracoes/99food.png',
  cardapio_web: '/integracoes/cardapio-web.png',
  rappi: '/integracoes/rappi.jpg',
  keeta: '/integracoes/keeta.png',
};

// Badge de status (cores vivas) usado nas listas.
const STATUS_VIVO: Record<string, { label: string; cls: string }> = {
  novo: { label: 'Em análise', cls: 'bg-sky-500 text-white' },
  confirmado: { label: 'Em produção', cls: 'bg-amber-500 text-white' },
  pronto: { label: 'Pronto', cls: 'bg-emerald-500 text-white' },
  despachado: { label: 'Em rota', cls: 'bg-indigo-500 text-white' },
  entregue: { label: 'Entregue · conferir', cls: 'bg-teal-500 text-white' },
  concluido: { label: 'Concluído', cls: 'bg-emerald-600 text-white' },
  cancelado: { label: 'Cancelado', cls: 'bg-red-500 text-white' },
};

// Pedidos "pendentes" (pré-despacho) e "em andamento" (em rota).
const ST_PENDENTES = ['novo', 'confirmado', 'pronto'];

/**
 * O pedido pede o código do cliente na entrega? O servidor diz (`pedeCodigoNaEntrega`, 07/12/2026). O servidor da loja de
 * versão antiga não manda: vale a regra de antes — a entrega própria do iFood (deliveredBy MERCHANT) e da 99 (delivery_type 2).
 */
function pedeOCodigo(p: any): boolean {
  if (typeof p?.pedeCodigoNaEntrega === 'boolean') return p.pedeCodigoNaEntrega;
  if (p?.tipo === 'retirada') return false;
  const raw = p?.raw ?? {};
  return (
    (p?.canal === '99food' && Number(raw?.delivery_type) === 2) ||
    (p?.canal === 'ifood' && String(raw?.delivery?.deliveredBy ?? '').toUpperCase() === 'MERCHANT')
  );
}

// Pedido AGENDADO (mig 455, D4) que ainda não entrou em preparo: "Agendado" (situação que filtra), sem contar atraso; na
// hora, vira "Em produção". A regra é a mesma da Retirada e da agenda das Encomendas (`lib/agendado-aguarda.ts`).
const ORDEM_PENDENTE: Record<string, number> = { novo: 0, confirmado: 1, pronto: 2 };

export default function DeliveryPage() {
  const router = useRouter();
  const [cat, setCat] = useState<string | null>(null);
  const isGestor = ['presidente', 'gerente', 'supervisao'].includes(cat ?? '');
  const [pedidos, setPedidos] = useState<any[] | null>(null);
  const [fila, setFila] = useState<any[]>([]); // Frente 2c — fila de entregadores
  // Por que a fila pode estar vazia sem estar: o servidor da loja sem a nuvem, ou a leitura falhou.
  const [filaAviso, setFilaAviso] = useState<string | null>(null);
  const [cfg, setCfg] = useState<any>({ ativo: false, autoAceitar: false, finalizadoHoras: 5 });
  // Config GERAL do entregador (uma p/ toda a loja) — o "lote por entregador"
  // (max_pedidos_entregador) fica aqui no painel p/ ajuste rápido conforme a demanda.
  const [entCfg, setEntCfg] = useState<any>(null);
  const [caixa, setCaixa] = useState<any>(null);
  const [erro, setErro] = useState('');
  const [sel, setSel] = useState<any>(null); // pedido selecionado (preview + botões)
  // O "Quem leva?" (AE-8): os pedidos de entrega da loja a despachar (um ou vários).
  const [quemLeva, setQuemLeva] = useState<any[] | null>(null);
  const [reabrir, setReabrir] = useState<any>(null); // pedido finalizado que o gestor vai reabrir
  const [detalhe, setDetalhe] = useState<any>(null); // modal detalhe (alterar/cancelar)
  const [detalheModo, setDetalheModo] = useState<'view' | 'alterar' | 'liberar'>('view'); // abre em edição pelo botão "Editar pedido"
  // "Pronto"/"Despachar" recusado porque o cliente está alterando o pedido pelo WhatsApp (mig 517): "Esperar" ou "Liberar".
  const [recusaTrava, setRecusaTrava] = useState<{ pedido: any; mensagem: string } | null>(null);
  // O aceite recusado porque o servidor da loja já está com o pedido (ERR-1921): "Esperar a loja" ou "Aceitar assim mesmo".
  const [naLoja, setNaLoja] = useState<PedidoNaLoja<any> | null>(null);
  const [filaConferencia, setFilaConferencia] = useState<any[]>([]); // fila de conferência (abre o 1º)
  const [codigoEntrega, setCodigoEntrega] = useState<{ pedido: any; codigo: string } | null>(null); // entrega própria 99food/iFood
  const [marcadosPend, setMarcadosPend] = useState<Set<string>>(new Set()); // seleção múltipla (pendentes)
  const [marcadosAnd, setMarcadosAnd] = useState<Set<string>>(new Set()); // seleção múltipla (em andamento)
  const [entregadores, setEntregadores] = useState<any[]>([]);
  const [tipoFiltro, setTipoFiltro] = useState<'todos' | 'entrega' | 'retirada'>('todos');
  // "Agendados" (mig 455): a situação que mostra só os pedidos agendados que ainda não entraram em preparo.
  const [soAgendados, setSoAgendados] = useState(false);
  // "Ver os agendados" dos dias especiais (Configurações › Horários) abre o painel com a situação ligada:
  // `/delivery?situacao=agendados`. Lido depois de montar (a página é pré-renderizada no build).
  useEffect(() => {
    try {
      if (new URLSearchParams(window.location.search).get('situacao') === 'agendados') setSoAgendados(true);
    } catch { /* endereço sem consulta */ }
  }, []);
  const [novoPedido, setNovoPedido] = useState(false);
  // "🧾 Receber do entregador" (AE-1, frente 2): a gaveta do acerto, com o seletor de entregador.
  const [acertoAberto, setAcertoAberto] = useState(false);
  // A pausa dos pedidos por canal (mig 392): as faixas e o "⏸ Pausar" leem daqui.
  const pausas = usePausas(true);
  const [pausarOpen, setPausarOpen] = useState(false);
  // O canal que reabriu no aplicativo dele antes do fim não conta (ERR-1939): a faixa dele diz o que houve.
  const canaisPausados = (pausas.estado?.canais ?? []).filter((c) => canalSeguePausado(c.pausa)).length;
  // O tempo estimado automático (F2b, mig 561): a faixa "Tempo agora", a chuva e os episódios da cozinha.
  const tempo = useTempoAgora(true);
  const [configOpen, setConfigOpen] = useState(false);
  const [agora, setAgora] = useState(() => Date.now());
  // O relógio do topo só aparece depois de montar: a página é pré-renderizada no build, e a
  // hora do build nunca é a do navegador — o React desistia da hidratação e refazia a tela.
  const [montado, setMontado] = useState(false);
  useEffect(() => setMontado(true), []);
  const [somAtivo, setSomAtivo] = useState(false);
  const audioRef = useRef<AudioContext | null>(null);
  const prevNovosRef = useRef<number | null>(null);
  const [piscar, setPiscar] = useState(false);
  const [atendimentos, setAtendimentos] = useState<any[]>([]);
  // Os recados do cliente à entrega (F2b da Q9): os abertos da loja, se a última leitura falhou e qual está sendo marcado.
  const [recados, setRecados] = useState<RecadoNaLoja[]>([]);
  const [recadosNaoLidos, setRecadosNaoLidos] = useState(false);
  const [marcandoRecado, setMarcandoRecado] = useState<string | null>(null);
  const recadosDoPedido = useMemo(() => recadosPorPedido(recados), [recados]);
  // O pedido oferecido ao MEI prestador (frente 5 da contratação): a oferta de cada pendente, relida com o quadro.
  const { porPedido: ofertasDoPedido, avisarQueTemMei } = useOfertasNoPainel(pedidos);
  const [roboAtivo, setRoboAtivo] = useState(false);
  const [cardapioAtivo, setCardapioAtivo] = useState(false);
  const [lojaCfg, setLojaCfg] = useState<any>(null);
  const [integracoes, setIntegracoes] = useState<any[]>([]);
  const corPorCanal = useMemo(() => {
    const m: Record<string, string> = {};
    for (const it of integracoes) if (it?.cor) m[it.canal] = it.cor;
    return m;
  }, [integracoes]);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;

  useEffect(() => {
    if (!isGestor) return;
    api.integracoesDelivery().then((list: any) => setIntegracoes((list as any[]) ?? [])).catch(() => {});
  }, [isGestor]);

  // A fila de atendimento tem dois leitores (a reconciliação completa e o caso novo pelo tempo real): só a leitura pedida por
  // último pinta (V64).
  const lerAtendimentos = useRef(soAMaisNova()).current;
  // O RECADO DO CLIENTE À ENTREGA (F2b da Q9): leitor próprio — na releitura de 15 s e no sinal `entrega:recado` —, fora do
  // `lerPainel` (as oito leituras do quadro seguem as mesmas). Só a leitura pedida por último pinta (V64); a que falha guarda a
  // última lista (V37); o recado que a tela não tinha toca o som.
  const lerRecados = useRef(soAMaisNova()).current;
  const recadosRef = useRef<RecadoNaLoja[]>([]);
  const conhecidosRef = useRef<Set<string> | null>(null);
  const avisarRecadoRef = useRef<() => void>(() => {});
  const relerRecados = useCallback(() => {
    void lerRecados(
      () => api.recadosDaEntrega().catch(() => null),
      (r) => {
        const d = recadosDepoisDaLeitura(recadosRef.current, r);
        recadosRef.current = d.recados;
        setRecados(d.recados);
        setRecadosNaoLidos(d.naoLidos);
        if (d.naoLidos) return;
        const { novos, conhecidos } = recadosNovos(conhecidosRef.current, d.recados);
        conhecidosRef.current = conhecidos;
        if (novos.length) avisarRecadoRef.current();
      },
    );
  }, [lerRecados]);
  // A faixa "Não deu para atualizar" só vale para a leitura MAIS NOVA (V64): a que volta depois de outra mais nova não acende
  // nem apaga nada. A leitura que volta bem apaga a faixa — antes ela ficava no topo para sempre (pedido do dono, 22/12/2026:
  // "sumir com avisos vermelhos de erros no delivery que ficam no topo da página").
  const leituraRef = useRef(0);
  const reload = useCallback(async () => {
    relerRecados();
    const esta = ++leituraRef.current;
    try {
      // DES-R1-12: o ajuste do entregador só para quem o vê (a mesma regra do "Lote/entregador" abaixo e do servidor).
      const leitura = lerPainel(api, leiturasDoPainel(getCategoria()), cfgRef.current);
      void lerAtendimentos(() => leitura.then((r) => r.atendimentos), (at) => setAtendimentos(at as any[]));
      const r = await leitura;
      const [ps, c, cx, ent, lc, ec, fl] = [r.pedidos, r.config, r.caixa, r.entregadores, r.cardapio, r.configEntregador, r.fila];
      setPedidos(ps as any[]);
      setFila(fl?.entregadores ?? []);
      setFilaAviso(!fl ? 'fila indisponível' : fl.semConexao ? 'sem conexão com a nuvem' : null);
      setCfg(c);
      if (ec) setEntCfg(ec);
      setCaixa(cx);
      setEntregadores(ent as any[]);
      if (lc) {
        setLojaCfg(lc);
        setRoboAtivo(!!(lc as any).roboAtivo);
        setCardapioAtivo(!!(lc as any).ativo);
      }
      // Mantém preview e modal sincronizados com os dados novos.
      setSel((s: any) => (s ? (ps as any[]).find((x) => x.id === s.id) ?? null : null));
      setDetalhe((d: any) => (d ? (ps as any[]).find((x) => x.id === d.id) ?? null : null));
      if (esta === leituraRef.current) setErro('');
    } catch (e) {
      if (esta === leituraRef.current) setErro(e instanceof Error ? e.message : 'erro ao ler os pedidos');
    }
  }, [lerAtendimentos, relerRecados]);
  // O caso novo do Atendimento (DES-R1-10): relê só a fila de atendimento — o resto não muda com ele e vem na reconciliação
  // completa (a cada 15 s, no botão e depois de cada ação).
  const relerAtendimentos = useCallback(() => {
    void lerAtendimentos(
      () => lerPainel(api, LEITURAS_DO_EVENTO['atendimento:novo'], cfgRef.current).then((r) => r.atendimentos),
      (at) => setAtendimentos(at as any[]),
    );
  }, [lerAtendimentos]);

  useEffect(() => {
    setCat(getCategoria());
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    reload();
    const t = setInterval(reload, 15000);
    const c = setInterval(() => setAgora(Date.now()), 1000);
    return () => { clearInterval(t); clearInterval(c); };
  }, [reload, router]);

  useEffect(() => {
    try { setSomAtivo(localStorage.getItem('som_pedido') === '1'); } catch {}
  }, []);
  function garantirAudio() {
    try {
      if (!audioRef.current) {
        const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (AC) audioRef.current = new AC();
      }
      if (audioRef.current?.state === 'suspended') audioRef.current.resume();
    } catch {}
    return audioRef.current;
  }
  function tocarBeep() {
    const ctx = garantirAudio();
    if (!ctx || ctx.state !== 'running') return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.36);
  }
  /**
   * O aviso de "falta pouco para reabrir" da pausa (F2, mig 393): bipe (três toques) ou campainha (dois tons, duas vezes).
   * Só com o "🔔 Som" ligado nesta tela (o navegador só toca depois de um clique). Devolve se tocou.
   */
  function tocarAvisoDaPausa(som: 'bipe' | 'campainha'): boolean {
    if (!somAtivo) return false;
    const ctx = garantirAudio();
    if (!ctx || ctx.state !== 'running') return false;
    const toque = (freq: number, inicio: number, dura: number) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = freq;
      const t = ctx.currentTime + inicio;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dura);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + dura + 0.01);
    };
    const notas: [number, number, number][] =
      som === 'campainha'
        ? [[988, 0, 0.45], [659, 0.5, 0.6], [988, 1.3, 0.45], [659, 1.8, 0.6]]
        : [[880, 0, 0.3], [880, 0.45, 0.3], [880, 0.9, 0.3]];
    for (const [f, i, d] of notas) toque(f, i, d);
    return true;
  }
  function alternarSom() {
    const ligar = !somAtivo;
    garantirAudio();
    setSomAtivo(ligar);
    try { localStorage.setItem('som_pedido', ligar ? '1' : '0'); } catch {}
    if (ligar) tocarBeep();
  }
  // O recado novo toca a campainha (o mesmo som do aviso da pausa), só com o "🔔 Som" ligado nesta tela.
  avisarRecadoRef.current = () => {
    tocarAvisoDaPausa('campainha');
  };

  // "Visto" no recado: sai da tela na hora; a leitura depois do "Visto" é a mais nova (a que estava no caminho não pinta — V64).
  async function marcarRecadoVisto(id: string) {
    setMarcandoRecado(id);
    try {
      await api.vistoNoRecado(id);
      recadosRef.current = recadosRef.current.filter((r) => r.id !== id);
      setRecados(recadosRef.current);
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : 'Não deu para marcar o recado como visto. Tente de novo.');
    } finally {
      setMarcandoRecado(null);
      relerRecados();
    }
  }

  async function acao(fn: Promise<any>, ok: string, pedido?: any) {
    try {
      const res = await fn;
      // Impressão: o backend devolve { enfileirados, aviso }. 0 = nenhuma impressora
      // com alvo válido (erro); aviso com fallback = info; senão sucesso normal.
      if (res && typeof res === 'object' && 'enfileirados' in res && res.enfileirados === 0) {
        toast.error(res.aviso || 'Nenhuma impressora disponível.');
      } else if (res && typeof res === 'object' && res.aviso) {
        toast.info(res.aviso);
      } else {
        toast.success(`${ok}${ondeSaiu(res)}`);
      }
      avisarComprovante(res); // o cancelamento aceito pelo atendimento imprime o comprovante
      await reload();
    } catch (e) {
      // O cliente está alterando o pedido (mig 517): o diálogo com "Esperar" e "Liberar o pedido", em vez do aviso solto.
      if (pedido && e instanceof ApiError && e.code === 'PEDIDO_EM_ALTERACAO') {
        setRecusaTrava({ pedido, mensagem: e.message });
        void reload();
        return;
      }
      // O servidor da loja já está com o pedido (ERR-1921): aceitar por aqui faria a segunda venda — a pessoa decide no diálogo.
      if (pedido && e instanceof ApiError && recusouPorEstarNaLoja(e)) {
        setNaLoja({ pedido, mensagem: e.message });
        void reload();
        return;
      }
      toast.error(e instanceof Error ? e.message : 'Erro');
    }
  }

  async function toggleCfg(patch: any) {
    try {
      // Só o que mudou: o servidor mantém o campo que não vem. Mandar a configuração inteira, lida
      // quando a tela abriu, regravava por cima o que outra tela salvou depois — os perfis e o texto
      // do cupom (Impressoras e cupons), o momento da impressão (Produção & KDS) e a pausa da loja.
      const c = await api.setDeliveryConfig(patch);
      setCfg(c);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar');
    }
  }

  // Lote por entregador (GERAL, 1..15): quantos pedidos saem por entregador. Ajuste
  // rápido conforme a demanda — poucos pedidos = 1; muitos = aumenta. Preserva os
  // demais campos da config do entregador (modelo/taxas) ao salvar.
  async function salvarMaxLote(novo: number) {
    const n = Math.min(15, Math.max(1, Math.round(novo)));
    const anterior = entCfg;
    setEntCfg((c: any) => ({ ...(c ?? {}), maxPedidosEntregador: n })); // otimista
    try {
      const c = await api.entregadorPagamentoConfigSalvar({ ...(anterior ?? {}), maxPedidosEntregador: n });
      setEntCfg(c);
    } catch (e) {
      setEntCfg(anterior);
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar o lote por entregador');
    }
  }

  async function salvarTipo(patch: any) {
    try {
      // Só o que mudou, pelo mesmo motivo do `toggleCfg`: a configuração do cardápio é editada
      // também em Configurações → Loja, e esta tela fica aberta o dia todo.
      const c = await api.setCardapioConfig(patch);
      setLojaCfg(c);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar');
    }
  }

  async function toggleRobo() {
    const novo = !roboAtivo;
    setRoboAtivo(novo);
    try {
      await api.setCardapioConfig({ roboAtivo: novo });
      toast.success(novo ? 'Robô online — respondendo os clientes.' : 'Robô offline — não responde os clientes.');
    } catch (e) {
      setRoboAtivo(!novo);
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar');
    }
  }

  // Avanço de UM passo (retirada e botão PRONTO usam este).
  function avancar(p: any) {
    acao(api.avancarDelivery(p.id, { de: p.status }), 'Status atualizado.', p);
  }
  // Despacha a entrega para "em rota" (AVANÇAR do delivery — pula 'pronto') — o "Quem leva?" (AE-8):
  //  • a entrega da plataforma (o entregador do iFood ou da 99) sai direto: não é de ninguém da loja;
  //  • o pedido que um entregador já pegou pelo QR (a reserva da fila) sai direto com ele — "Se o entregador ler o QR antes do
  //    despacho, ele leva sem o diálogo";
  //  • a entrega da loja, com entregador cadastrado, abre o "Quem leva?" — também com o QR do cupom ligado; nada vem marcado;
  //  • a loja sem entregador cadastrado despacha como sempre e orienta como passar a escolher quem leva.
  // Um pedido ou vários: a mesma chamada (`despachar-varios`), com a etapa que a tela viu (V141). Cada grupo é uma chamada; a
  // resposta de uma não fecha o "Quem leva?" aberto para outro.
  function despacharFlow(lista: any[]) {
    if (!lista.length) return;
    if (lista.length > 50) {
      toast.error('Despache até 50 pedidos de uma vez.');
      return;
    }
    const daPlataforma = lista.filter((p) => entregaDaPlataforma(p));
    const daLoja = lista.filter((p) => !entregaDaPlataforma(p));
    const reservados = daLoja.filter((p) => jaTemQuemLeva(p));
    const semQuemLeva = daLoja.filter((p) => !jaTemQuemLeva(p));
    if (daPlataforma.length) void despacharSemPerguntar(daPlataforma);
    if (reservados.length) {
      // O nome no aviso só quando é um entregador só ("Pedido despachado com Carlos — em rota.").
      const nomes = [...new Set(reservados.map((p) => String(p.entregadorNome ?? '').trim()).filter(Boolean))];
      void despacharSemPerguntar(reservados, undefined, nomes.length === 1 ? nomes[0] : null);
    }
    if (!semQuemLeva.length) return;
    if (entregadores.length > 0) {
      setQuemLeva(semQuemLeva);
      return;
    }
    void despacharSemPerguntar(semQuemLeva, 'Para escolher quem leva, cadastre um colaborador com a função "Entregador".');
  }

  // Sem o diálogo: a entrega da plataforma, o pedido que o entregador já pegou pelo QR (o servidor mantém quem o reservou) e a
  // loja sem entregador. O servidor pediu quem leva (alguém acabou de cadastrar um entregador, ou a reserva foi desfeita): abre o
  // "Quem leva?".
  async function despacharSemPerguntar(lista: any[], dica?: string, nome: string | null = null) {
    try {
      const r = await api.despacharVarios(lista.map((p) => ({ id: p.id, de: p.status })), null);
      depoisDoDespacho(lista, r, nome, dica);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'QUEM_LEVA') {
        setQuemLeva(lista);
      } else {
        toast.error(e instanceof Error ? e.message : 'Não deu para despachar.');
      }
      void reload();
    }
  }

  // O que saiu e o que não saiu, pedido a pedido (a resposta diz o que foi feito — V150): o QR que chegou antes, o cliente
  // alterando (o diálogo de sempre, com um pedido só), a etapa que mudou.
  function depoisDoDespacho(lista: any[], r: RespostaDoDespachoDeVarios, nome: string | null, dica?: string) {
    const com = nome ? ` com ${nome}` : '';
    if (r.despachados > 0)
      toast.success(
        `${lista.length === 1 ? 'Pedido despachado' : `${r.despachados} pedido(s) despachado(s)`}${com} — em rota.${dica ? ` ${dica}` : ''}`,
      );
    for (const f of r.resultados.filter((x) => !x.ok)) {
      const p = lista.find((x) => x.id === f.id);
      if (p && lista.length === 1 && f.code === 'PEDIDO_EM_ALTERACAO') {
        setRecusaTrava({ pedido: p, mensagem: f.erro ?? '' });
        continue;
      }
      toast.error(`${p ? numeroDoPedido(p) : 'Pedido'}: ${f.erro ?? 'não saiu.'}`);
    }
    void reload();
  }
  function retornar(p: any) {
    acao(api.retornarDelivery(p.id), 'Pedido voltou para a produção.');
  }
  // Reabrir pede a senha de um gestor num diálogo (`ReabrirModal`). Era `window.prompt`: a senha aparecia em texto
  // aberto, e o diálogo fechava mesmo com a senha errada.
  function voltar(p: any) {
    setReabrir(p);
  }

  // Finalizar o pedido EM ROTA que pede o código do cliente (pedido do dono, 07/12/2026 — o nº 22 foi finalizado sem ele):
  // abre o diálogo do código; sem o código, o presidente finaliza direto e os outros só com a senha de um gerente. O
  // servidor diz quem pede (`pedeCodigoNaEntrega`, a entrega da loja com o código do Regem e a do iFood/99 com o deles) e
  // recusa o Finalizar sem ele. O "entregue" (o app do entregador já conferiu) finaliza direto.
  async function finalizarFlow(p: any) {
    if (p.status === 'despachado' && pedeOCodigo(p)) {
      setCodigoEntrega({ pedido: p, codigo: '' });
      return;
    }
    await finalizarDireto(p);
  }

  // "Conferir esta" do acerto do entregador (e o `/delivery?conferir=<id>` que Entregadores e os Relatórios de entrega abrem):
  // a conferência de hoje, pedido a pedido — o mesmo "Finalizar" (com o código, quando pede). O pedido vem da lista do Painel;
  // fora dela (a tela ainda não releu), da leitura da lista agora.
  async function conferirPedido(id: string) {
    let p = (pedidos ?? []).find((x: any) => x.id === id);
    if (!p) {
      try {
        const ps = (await api.deliveryPedidos()) as any[];
        p = (Array.isArray(ps) ? ps : []).find((x: any) => x.id === id);
      } catch {
        /* o aviso abaixo */
      }
    }
    if (!p) {
      toast.error('Este pedido não está mais em aberto no Painel. Confira em Delivery › Relatórios de entrega.');
      return;
    }
    setSel(p);
    await finalizarFlow(p);
  }
  // `/delivery?conferir=<id>`: depois da primeira leitura, uma vez; o endereço volta a `/delivery` (recarregar não repete).
  const conferirDaUrl = useRef(false);
  useEffect(() => {
    if (conferirDaUrl.current || pedidos == null) return;
    conferirDaUrl.current = true;
    let id: string | null = null;
    try {
      id = new URLSearchParams(window.location.search).get('conferir');
    } catch {
      /* endereço sem consulta */
    }
    if (!id) return;
    window.history.replaceState(null, '', window.location.pathname);
    void conferirPedido(id);
    // Só na primeira leitura da lista.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedidos]);

  // Conclui direto (pago online conclui; a-receber abre a conferência valor + forma).
  async function finalizarDireto(p: any) {
    try {
      const r: any = await api.finalizarDelivery(p.id);
      if (r?.precisaConferencia) {
        setFilaConferencia([p]);
      } else {
        toast.success('Pedido finalizado.');
        await reload();
      }
    } catch (e) {
      // A lista estava velha (ou o servidor da loja é o que decide): o servidor pediu o código — abre o diálogo.
      if (e instanceof ApiError && e.code === 'CODIGO_DE_ENTREGA') {
        setCodigoEntrega({ pedido: p, codigo: '' });
        return;
      }
      toast.error(e instanceof Error ? e.message : 'Erro ao finalizar');
    }
  }

  // ---- Seleção múltipla (checkbox) + ações em massa ----
  const toggleMarcado = (set: 'pend' | 'and', id: string) => {
    const upd = (s: Set<string>) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    };
    if (set === 'pend') setMarcadosPend(upd);
    else setMarcadosAnd(upd);
  };
  const marcarTodos = (set: 'pend' | 'and', ids: string[], marcar: boolean) => {
    const val = marcar ? new Set(ids) : new Set<string>();
    if (set === 'pend') setMarcadosPend(val);
    else setMarcadosAnd(val);
  };

  // Avança em massa os pendentes marcados: aceita os em análise, avança as retiradas e despacha as entregas — um "Quem leva?"
  // só para as da loja (AE-8). O aviso diz o que avançou e o que não avançou.
  async function avancarEmMassa() {
    const alvos = pendentes.filter((p) => marcadosPend.has(p.id));
    if (!alvos.length) return;
    const aDespachar = alvos.filter((p) => p.tipo !== 'retirada' && ['confirmado', 'pronto'].includes(p.status));
    const outros = alvos.filter((p) => !aDespachar.includes(p));
    setMarcadosPend(new Set());
    if (outros.length) {
      const rs = await Promise.allSettled(
        outros.map((p) => (p.status === 'novo' ? api.aceitarDelivery(p.id) : api.avancarDelivery(p.id, { de: p.status }))),
      );
      const recusas = outros.flatMap((p, i) => {
        const r = rs[i];
        return r.status === 'rejected' ? [{ pedido: p, erro: r.reason as unknown }] : [];
      });
      const ok = outros.length - recusas.length;
      if (ok) toast.success(`${ok} pedido(s) avançado(s).`);
      // Um só recusado porque está com a loja: o diálogo dele; mais de um, o aviso (ERR-1921).
      const { dialogo, avisos } = recusasDoAvancar(recusas);
      for (const a of avisos) toast.error(a);
      if (dialogo) setNaLoja(dialogo);
      void reload();
    }
    despacharFlow(aDespachar);
  }

  // Finaliza em massa os "em andamento" marcados. Os que não têm nada a receber (pago online, ou o prêmio cobriu tudo) concluem
  // direto; os a-receber entram na FILA de conferência (abre a tela p/ cada um antes de concluir).
  // Em rota com o código pedido: só o presidente finaliza sem ele (07/12/2026); para os outros, um a um pelo diálogo do
  // código — o código do cliente ou a senha de um gerente. Eles continuam marcados e o diálogo do primeiro abre já (ERR-1886:
  // antes o lote só avisava "finalize um a um" e nada abria — com o pedido marcado, o gerente não tinha por onde finalizar).
  async function finalizarEmMassa() {
    const marcados = andamento.filter((p) => marcadosAnd.has(p.id));
    const plano = planoDoFinalizar(marcados, cat, pedeOCodigo);
    setMarcadosAnd(new Set(plano.pedemCodigo.map((p) => p.id)));
    if (plano.abrirCodigo) {
      setSel(plano.abrirCodigo);
      setCodigoEntrega({ pedido: plano.abrirCodigo, codigo: '' });
    }
    const aviso = avisoDosQuePedemCodigo(plano);
    if (aviso) toast.info(aviso);
    const alvos = plano.noLote;
    if (!alvos.length) return;
    const direto = alvos.filter((p) => nadaAReceberNaPorta(p));
    const { finalizados, conferir, recusas } = resultadoDoFinalizar(
      direto,
      await Promise.allSettled(direto.map((p) => api.finalizarDelivery(p.id))),
    );
    if (finalizados) toast.success(`${finalizados} pedido(s) finalizado(s).`);
    for (const r of recusas) toast.error(r);
    const aReceber = [...alvos.filter((p) => !nadaAReceberNaPorta(p)), ...conferir];
    if (aReceber.length) {
      setFilaConferencia(aReceber); // abre a conferência de cada a-receber
    } else {
      await reload();
    }
  }

  // ---- Botões do painel de ação (contexto = pedido selecionado `sel`) ----
  const st = sel?.status;
  const acoes = {
    avancar: {
      show: true,
      enabled: marcadosPend.size > 0 || (!!sel && ST_PENDENTES.includes(st)),
      onClick: () => {
        if (marcadosPend.size > 0) { avancarEmMassa(); return; }
        if (!sel) return;
        // Análise → aceita (fica em produção). Delivery em produção/pronto → despacha
        // direto para "em rota" (pula 'pronto'). Retirada → avança um passo normal.
        if (sel.status === 'novo') {
          acao(api.aceitarDelivery(sel.id), 'Pedido aceito e enviado à produção.', sel);
        } else if (sel.tipo !== 'retirada' && ['confirmado', 'pronto'].includes(sel.status)) {
          despacharFlow([sel]);
        } else {
          avancar(sel);
        }
      },
    },
    voltar: {
      show: true,
      // Pedido cancelado não volta: o servidor recusa (a venda foi estornada e a cozinha, avisada).
      enabled: !!sel && ['despachado', 'concluido'].includes(st),
      onClick: () => {
        if (!sel) return;
        if (sel.status === 'despachado') retornar(sel);
        else voltar(sel);
      },
    },
    finalizar: {
      show: true,
      enabled: marcadosAnd.size > 0 || (!!sel && ['despachado', 'entregue'].includes(st ?? '')),
      onClick: () => {
        if (marcadosAnd.size > 0) { finalizarEmMassa(); return; }
        if (sel) finalizarFlow(sel);
      },
    },
    cancelar: {
      show: true,
      enabled: !!sel && !['concluido', 'cancelado'].includes(st),
      onClick: () => { if (sel) { setDetalheModo('view'); setDetalhe(sel); } }, // modal trata senha + motivo + reuso/perda
    },
    pronto: {
      show: true,
      enabled: !!sel && sel.status === 'confirmado',
      onClick: () => sel && acao(api.avancarDelivery(sel.id, { de: sel.status }), 'Pedido marcado como pronto.', sel),
    },
    reimprimir: {
      show: true,
      enabled: !!sel && !!sel.comandaId,
      onClick: () => sel && acao(api.reimprimirDelivery(sel.id), 'Via reenviada à impressão.'),
    },
    // "Editar pedido" (antes "Cupom entregador"): abre o detalhe já em modo ALTERAR —
    // mesma função de detalhes → Alterar. 99food/iFood NÃO editam (marketplace controla).
    editarPedido: {
      show: true,
      enabled: !!sel && ['confirmado', 'pronto'].includes(st) && !['99food', 'ifood'].includes(sel?.canal),
      onClick: () => { if (sel) { setDetalheModo('alterar'); setDetalhe(sel); } },
    },
    nf: {
      show: true,
      enabled: !!sel && !!sel.comandaId,
      onClick: () => sel && acao(api.nfDelivery(sel.id), 'NF emitida.'),
    },
  };

  // ---- Listas ----
  const pendentes = useMemo(
    () =>
      (pedidos ?? [])
        .filter((p) => ST_PENDENTES.includes(p.status))
        .filter((p) => tipoFiltro === 'todos' || p.tipo === tipoFiltro)
        .filter((p) => !soAgendados || aguardaAgendado(p))
        .sort((a, b) => {
          // O agendado que aguarda vai para o fim (pela hora de começar): a fila de agora vem primeiro.
          const ga = aguardaAgendado(a) ? 1 : 0;
          const gb = aguardaAgendado(b) ? 1 : 0;
          if (ga !== gb) return ga - gb;
          if (ga) return new Date(a.agendadoComeca).getTime() - new Date(b.agendadoComeca).getTime();
          const oa = ORDEM_PENDENTE[a.status] ?? 9;
          const ob = ORDEM_PENDENTE[b.status] ?? 9;
          if (oa !== ob) return oa - ob;
          return new Date(a.criadoEm).getTime() - new Date(b.criadoEm).getTime();
        }),
    [pedidos, tipoFiltro, soAgendados],
  );
  const nAgendados = useMemo(() => (pedidos ?? []).filter((p) => aguardaAgendado(p)).length, [pedidos]);
  const andamento = useMemo(
    () =>
      (pedidos ?? [])
        .filter((p) => ['despachado', 'entregue'].includes(p.status))
        .filter((p) => tipoFiltro === 'todos' || p.tipo === tipoFiltro),
    [pedidos, tipoFiltro],
  );
  const totais = useMemo(() => {
    const lista = pedidos ?? [];
    return {
      total: lista.length,
      cancelados: lista.filter((p) => p.status === 'cancelado').length,
      concluidos: lista.filter((p) => p.status === 'concluido').length,
    };
  }, [pedidos]);

  // O aviso e o som de chamado novo ficam no alerta da central de atendimento (Shell, todas as telas — 02/11/2026).
  const urgentesAbertos = (atendimentos ?? []).filter((c: any) => c.prioridade === 'urgente').length;

  // Tempo real (nuvem): chamado aberto pelo robô → relê na hora, sem esperar os 15 s.
  // A conexão compartilhada da aba (DES-R1-15): o alerta e os avisos do Shell já a usam; aqui entra e sai só este ouvinte.
  useEffect(() => {
    let sair: (() => void) | null = null;
    try {
      sair = ouvirComoGestor({ 'atendimento:novo': () => relerAtendimentos() });
    } catch {
      /* sem tempo real: segue a leitura a cada 15 s */
    }
    return () => sair?.();
  }, [relerAtendimentos]);
  // O recado do cliente à entrega (F2b): o sinal da nuvem relê só os recados. No servidor da loja o sinal não chega — vale a
  // releitura de 15 s (que pede à nuvem).
  useEffect(() => {
    let sair: (() => void) | null = null;
    try {
      sair = ouvirComoGestor({ 'entrega:recado': () => relerRecados() });
    } catch {
      /* sem tempo real: segue a leitura a cada 15 s */
    }
    return () => sair?.();
  }, [relerRecados]);

  const novosPendentes = (pedidos ?? []).filter((p) => p.status === 'novo').length;
  useEffect(() => {
    if (prevNovosRef.current != null && novosPendentes > prevNovosRef.current && somAtivo) {
      tocarBeep();
      setPiscar(true);
      const t = setTimeout(() => setPiscar(false), 4000);
      prevNovosRef.current = novosPendentes;
      return () => clearTimeout(t);
    }
    prevNovosRef.current = novosPendentes;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [novosPendentes, somAtivo]);

  const rel = montado ? new Date(agora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '--:--';

  return (
    <Shell fill>
      {/* `painel-delivery`: o cinza do texto secundário mais escuro, legível (dono, 28/10/2026 — só no painel; ver
          globals.css). `contents`: não cria caixa, o layout do Shell segue igual; o tom vale até nas janelas do pedido. */}
      <div className="painel-delivery contents">
      <div className="flex h-full min-h-0 flex-col gap-2">
        {erro && (
          <div role="status" data-teste="erro-da-leitura" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2 text-sm">
            <span className="font-semibold text-destructive">Não deu para atualizar o painel: {erro}</span>
            <span className="text-muted-foreground">
              {pedidos ? 'Os pedidos na tela são da última leitura; ' : 'Os pedidos ainda não foram lidos; '}o painel tenta de novo a cada 15 s e este aviso some sozinho.
            </span>
            <button type="button" onClick={() => void reload()} className="ml-auto min-h-9 font-semibold text-destructive hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Tentar agora
            </button>
          </div>
        )}

        {/* Um canal pausado = uma faixa (mig 392): o motivo, quem pausou e a hora de reabrir. */}
        <FaixasDaPausa
          estado={pausas.estado}
          podeReabrir={isGestor}
          aoMudar={pausas.receber}
          aoAvisar={tocarAvisoDaPausa}
          aoAcabar={pausas.recarregar}
        />

        {/* O tempo estimado (protótipo `regem-tempo-estimado`): o modo sombra, a chuva e a cozinha lenta ou com pouco pedido. */}
        <FaixasDoTempo
          tempo={tempo.tempo}
          erro={tempo.erro}
          recarregar={tempo.recarregar}
          receber={tempo.receber}
          isGestor={isGestor}
          canais={pausas.estado?.canais ?? null}
          aoPausar={pausas.receber}
        />

        {/* O que o Regem tentou enviar ao canal ou ao cliente e falhou (últimas 24 h) */}
        <FalhasEnvioAviso
          onAbrirPedido={(id) => {
            const alvo = (pedidos ?? []).find((x) => x.id === id);
            if (alvo) { setDetalheModo('view'); setDetalhe(alvo); }
            else toast.info('Este pedido não está mais na lista do painel.');
          }}
        />

        {/* Barra operacional: identidade + matriz/modo/hora + turno + filtros + recursos */}
        <Card className="px-3 py-2">
          {/* Turno (esq.) + matriz · modo nuvem · hora (dir.) na MESMA linha */}
          <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border pb-2">
            {(isGestor || cat === 'execucao') && (
              <div className="min-w-0 flex-1 basis-72">
                <CaixaPanel
                  caixa={caixa}
                  onChange={reload}
                  origem="delivery"
                  embedded
                  avisoVazio="Caixa de entregas fechado — abra para controlar troco e dinheiro na entrega."
                  aoConferirPedido={(id) => void conferirPedido(id)}
                />
              </div>
            )}
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              <UnidadeSeletor />
              <ModoOperacao className="!py-1 !px-2" />
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 font-mono text-xs text-muted-foreground">
                <Clock className="h-3.5 w-3.5" /> {rel}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="inline-flex rounded-lg border border-border p-0.5 text-sm" role="group" aria-label="Filtrar por tipo">
              {([['todos', 'Todos'], ['entrega', '🛵'], ['retirada', '🏪']] as const).map(([k, lb]) => {
                const ativo = tipoFiltro === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTipoFiltro(k)}
                    aria-pressed={ativo}
                    className={`rounded-md px-3 py-1 ${ativo ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}
                    title={k === 'entrega' ? 'Delivery' : k === 'retirada' ? 'Retirada no balcão' : 'Todos'}
                  >
                    {lb}
                  </button>
                );
              })}
            </div>
            {(nAgendados > 0 || soAgendados) && (
              <button
                type="button"
                aria-pressed={soAgendados}
                onClick={() => setSoAgendados((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm font-semibold ${soAgendados ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-muted-foreground'}`}
                title="Pedidos agendados que ainda não entraram em preparo"
              >
                🗓️ Agendados <span className="rounded-full bg-secondary px-1.5 font-mono text-xs text-foreground">{nAgendados}</span>
              </button>
            )}
            {novosPendentes > 0 && (
              <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${piscar ? 'animate-pulse bg-primary/20 text-primary' : 'bg-info/15 text-info'}`}>
                {novosPendentes} em análise
              </span>
            )}
            <button
              type="button"
              onClick={alternarSom}
              aria-pressed={somAtivo}
              title={somAtivo ? 'Som de pedido novo ligado' : 'Clique para ativar o som de pedido novo'}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${somAtivo ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border text-muted-foreground'}`}
            >
              {somAtivo ? '🔔 Som on' : '🔕 Ativar som'}
            </button>
            {isGestor && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={!!cfg.autoAceitar} onChange={(e) => toggleCfg({ autoAceitar: e.target.checked })} className="h-4 w-4 accent-primary" />
                Aceitar automaticamente
              </label>
            )}
            {veLoteDoEntregador(cat) && entCfg && (
              <div className="flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-sm" title="Quantos pedidos saem por entregador (geral). Ajuste conforme a demanda: poucos pedidos = 1; muitos = aumente.">
                <span className="text-xs font-semibold text-muted-foreground">Lote/entregador</span>
                <button type="button" aria-label="Diminuir lote" onClick={() => salvarMaxLote((Number(entCfg.maxPedidosEntregador) || 1) - 1)} disabled={(Number(entCfg.maxPedidosEntregador) || 1) <= 1} className="grid h-6 w-6 place-items-center rounded border border-border disabled:opacity-40">−</button>
                <span className="min-w-[1.25rem] text-center font-mono font-bold">{Number(entCfg.maxPedidosEntregador) || 1}</span>
                <button type="button" aria-label="Aumentar lote" onClick={() => salvarMaxLote((Number(entCfg.maxPedidosEntregador) || 1) + 1)} disabled={(Number(entCfg.maxPedidosEntregador) || 1) >= 15} className="grid h-6 w-6 place-items-center rounded border border-border disabled:opacity-40">＋</button>
              </div>
            )}
            {(isGestor || cat === 'execucao') && (
              <Link
                href="/delivery/relatorios"
                className="flex h-8 items-center gap-1.5 rounded-md border border-border px-2 text-sm font-medium hover:bg-muted"
                title="Relatórios de entrega — os pedidos do dia e do turno, e as entregas, o tempo e os ganhos por entregador"
              >
                📊 Relatórios
              </Link>
            )}
            {/* Quebra a linha no estreito: sem o flex-wrap, "Pausar" e a ⚙️ saíam da tela em 375 px (ERR-430). */}
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
              {/* "🌧 Está chovendo" (tempo estimado, F2b): soma o extra da chuva ao trajeto por 2 h. */}
              {isGestor && <BotaoDaChuva tempo={tempo.tempo} receber={tempo.receber} />}
              {isGestor && cardapioAtivo && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={roboAtivo}
                  aria-label={roboAtivo ? 'Robô online' : 'Robô offline'}
                  onClick={toggleRobo}
                  title={roboAtivo ? 'Robô respondendo os clientes — clique para desligar' : 'Robô sem responder — clique para ligar'}
                  className="flex h-8 items-center gap-2 whitespace-nowrap rounded-md border border-border px-2 text-sm"
                >
                  <span className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${roboAtivo ? 'bg-ok' : 'bg-destructive'}`}>
                    <span className={`inline-block h-3 w-3 rounded-full bg-white transition-transform ${roboAtivo ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
                  </span>
                  <span className={`font-medium ${roboAtivo ? 'text-ok' : 'text-destructive'}`}>
                    {roboAtivo ? 'Robô online' : 'Robô offline'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => router.push('/atendimento')}
                title={urgentesAbertos ? `Chamados de atendimento — ${urgentesAbertos} urgente(s)` : 'Chamados de atendimento'}
                aria-label={urgentesAbertos ? `Chamados de atendimento, ${urgentesAbertos} urgente(s)` : 'Chamados de atendimento'}
                className={`relative flex h-8 items-center rounded-md border px-2 text-sm ${
                  urgentesAbertos
                    ? 'border-destructive bg-destructive text-white motion-safe:animate-pulse'
                    : atendimentos.length
                      ? 'border-destructive/50 bg-destructive/10 text-destructive'
                      : 'border-border text-muted-foreground hover:border-primary/50'
                }`}
              >
                {urgentesAbertos ? '🚨' : '🔔'}
                {atendimentos.length > 0 && (
                  <span className={`ml-1 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-bold ${urgentesAbertos ? 'bg-white text-destructive' : 'bg-destructive text-white'}`}>
                    {atendimentos.length}
                  </span>
                )}
              </button>
              <Button type="button" size="sm" className="h-8 text-sm" onClick={() => setNovoPedido(true)}>＋ Novo pedido</Button>
              {isGestor && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-haspopup="dialog"
                  className={`h-8 text-sm ${canaisPausados ? 'border-warn bg-warn/15 font-semibold' : ''}`}
                  onClick={() => {
                    setPausarOpen(true);
                    pausas.recarregar(); // o estado mais novo antes de escolher
                  }}
                >
                  {canaisPausados ? `⏸ Pausados · ${canaisPausados}` : '⏸ Pausar'}
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" className="h-8 px-2.5 text-sm" onClick={() => setConfigOpen(true)} title="Configurações do delivery">⚙️</Button>
            </div>
          </div>
        </Card>

        {configOpen && (
          <ConfigModal cfg={cfg} onToggle={toggleCfg} loja={lojaCfg} onTipo={salvarTipo} pode={isGestor} onClose={() => setConfigOpen(false)} />
        )}

        {/* Corpo: listas (esq.) + preview/ações (dir.) */}
        {!pedidos ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : (
          <div className="grid gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-[1.7fr_1fr] lg:grid-rows-[minmax(0,1fr)]">
            {/* Coluna esquerda: 2 listviews (rolam por dentro) */}
            <div className="flex min-w-0 flex-col gap-3 lg:min-h-0">
              {/* A leitura dos recados falhou (o servidor da loja sem a nuvem): a tela guarda os últimos e diz (V37). */}
              {recadosNaoLidos && (
                <p role="status" className="flex-none break-words text-xs text-muted-foreground" data-recados-nao-lidos>
                  ⚠ Recados do cliente à entrega: sem conexão com a nuvem agora — {recados.length ? 'mostrando os últimos lidos' : 'nenhum lido ainda'}.
                </p>
              )}
              <ListaPedidos
                className="lg:min-h-0 lg:flex-1"
                titulo="Pedidos pendentes"
                cor="var(--warn)"
                variante="pendentes"
                lista={pendentes}
                ofertas={ofertasDoPedido}
                selId={sel?.id}
                agora={agora}
                cfg={cfg}
                corPorCanal={corPorCanal}
                onSelecionar={setSel}
                marcados={marcadosPend}
                onToggle={(id) => toggleMarcado('pend', id)}
                onToggleTodos={(m) => marcarTodos('pend', pendentes.map((p) => p.id), m)}
                recados={recadosDoPedido}
                onVisto={marcarRecadoVisto}
                marcandoRecado={marcandoRecado}
              />
              <ListaPedidos
                className="lg:min-h-0 lg:flex-1"
                titulo="Entregas em andamento"
                cor="var(--primary)"
                variante="andamento"
                lista={andamento}
                selId={sel?.id}
                agora={agora}
                cfg={cfg}
                corPorCanal={corPorCanal}
                onSelecionar={setSel}
                marcados={marcadosAnd}
                onToggle={(id) => toggleMarcado('and', id)}
                onToggleTodos={(m) => marcarTodos('and', andamento.map((p) => p.id), m)}
                recados={recadosDoPedido}
                onVisto={marcarRecadoVisto}
                marcandoRecado={marcandoRecado}
              />
            </div>

            {/* Coluna direita: preview + painel de botões */}
            <div className="flex min-w-0 flex-col gap-3 lg:min-h-0">
              <PreviewPedido className="lg:min-h-0 lg:flex-1" pedido={sel} onAbrirDetalhe={() => { if (sel) { setDetalheModo('view'); setDetalhe(sel); } }} />
              <PainelAcoes
                acoes={acoes}
                temSel={!!sel}
                nPend={marcadosPend.size}
                nAnd={marcadosAnd.size}
                fila={fila}
                filaAviso={filaAviso}
                onReceber={() => setAcertoAberto(true)}
              />
            </div>
          </div>
        )}

        {/* Rodapé: status por canal + totais */}
        {pedidos && (
          <RodapeDelivery
            integracoes={integracoes}
            cardapioAtivo={cardapioAtivo}
            totais={totais}
            cancelados={(pedidos ?? []).filter((p) => p.status === 'cancelado')}
            onAbrir={(p) => { setDetalheModo('view'); setDetalhe(p); }}
          />
        )}
      </div>

      {/* "Quem leva?" (AE-8): o despacho de entrega da loja, um pedido ou vários */}
      {quemLeva && (
        <QuemLevaDialogo
          pedidos={quemLeva}
          recados={recadosDosPedidos(recados, quemLeva.map((p: any) => String(p.id)))}
          aoFechar={() => setQuemLeva(null)}
          aoMudar={() => {
            avisarQueTemMei();
            void reload();
          }}
          aoTerminar={(r, nome) => {
            // Só o fim do próprio diálogo o fecha: a resposta de um despacho "sem perguntar" (o iFood da mesma seleção) não.
            const doDialogo = quemLeva;
            setQuemLeva(null);
            depoisDoDespacho(doDialogo, r, nome);
          }}
        />
      )}

      {/* O acerto do entregador (AE-1 a AE-9): "Conferir esta" fecha a gaveta e abre a conferência de hoje do pedido. */}
      {acertoAberto && (
        <AcertoGaveta
          entregadorId={null}
          comSeletor
          aoFechar={() => setAcertoAberto(false)}
          aoConferir={(id) => {
            setAcertoAberto(false);
            void conferirPedido(id);
          }}
          aoMudar={() => void reload()}
        />
      )}

      {/* Fila de conferência do recebimento (a-receber na entrega) — abre um por vez */}
      {filaConferencia.length > 0 && (
        <ConferenciaModal
          pedido={filaConferencia[0]}
          restantes={filaConferencia.length}
          // A seleção perde só os pedidos desta conferência: os em rota que pedem o código continuam marcados (ERR-1886).
          onFechar={async () => {
            const ids = filaConferencia.map((p) => p.id);
            setFilaConferencia([]);
            setMarcadosAnd((s) => semOsMarcados(s, ids));
            await reload();
          }}
          onConfirmar={async (forma, valorRecebido, pagamentos) => {
            const atual = filaConferencia[0];
            try {
              await api.finalizarDelivery(atual.id, { forma, valorRecebido, pagamentos });
            } catch (e) {
              toast.error(e instanceof Error ? e.message : 'Erro ao finalizar');
              return;
            }
            setMarcadosAnd((s) => semOsMarcados(s, [atual.id]));
            const resto = filaConferencia.slice(1);
            setFilaConferencia(resto);
            if (resto.length === 0) {
              await reload();
              toast.success('Recebimento(s) registrado(s) — finalizado(s).');
            }
          }}
        />
      )}

      {/* Modal detalhe do pedido (reimprimir/alterar/cancelar) */}
      {detalhe && (
        <PedidoDetalhe pedido={detalhe} modoInicial={detalheModo} onClose={() => { setDetalhe(null); setDetalheModo('view'); }} onChanged={reload} />
      )}

      {/* "Pronto"/"Despachar" recusado: o cliente está alterando o pedido pelo WhatsApp (mig 517, TR-2/TR-4). */}
      {recusaTrava && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onClick={() => setRecusaTrava(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="recusa-trava-titulo"
            className="w-full max-w-sm rounded-xl border border-border bg-card p-5 shadow-lg"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setRecusaTrava(null);
            }}
            data-recusa-trava
          >
            <h3 id="recusa-trava-titulo" className="font-display text-lg font-bold">
              {ehPausaDeCancelar(recusaTrava.pedido.travaQuer) ? 'O cliente quer cancelar o pedido' : 'O cliente está alterando o pedido'}{' '}
              {recusaTrava.pedido.numero != null ? `#${recusaTrava.pedido.numero}` : ''}
            </h3>
            <p className="mt-2 text-sm">{recusaTrava.mensagem}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              {ehPausaDeCancelar(recusaTrava.pedido.travaQuer)
                ? 'Na gaveta do pedido: cancele, ou siga com o pedido e escreva ao cliente por que ele não foi cancelado.'
                : 'Se precisar seguir agora, libere o pedido: ele sai como estava, sem a mudança.'}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" className="flex-1" onClick={() => setRecusaTrava(null)} autoFocus>
                Esperar
              </Button>
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={() => {
                  const p = (pedidos ?? []).find((x: any) => x.id === recusaTrava.pedido.id) ?? recusaTrava.pedido;
                  setRecusaTrava(null);
                  // A pausa do cancelamento abre a gaveta no aviso (cancelar ou seguir); a da alteração, direto no "Liberar".
                  setDetalheModo(ehPausaDeCancelar(p.travaQuer) ? 'view' : 'liberar');
                  setDetalhe(p);
                }}
              >
                {ehPausaDeCancelar(recusaTrava.pedido.travaQuer) ? 'Abrir o pedido' : 'Liberar o pedido'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* O aceite recusado: o pedido já está com o servidor da loja (ERR-1921). Espera o "Quem leva?" fechar — um diálogo por vez. */}
      {naLoja && !quemLeva && (
        <PedidoNaLojaDialogo
          key={`na-loja-${naLoja.pedido.id}`}
          pedidoId={naLoja.pedido.id}
          numero={numeroDoPedido(naLoja.pedido)}
          mensagem={naLoja.mensagem}
          aoFechar={() => setNaLoja(null)}
          aoAceitar={() => {
            setNaLoja(null);
            toast.success('Pedido aceito e enviado à produção.');
            void reload();
          }}
        />
      )}

      {/* A entrega que pede o código do cliente: o código, ou sem ele o presidente / a senha de um gerente (07/12/2026). */}
      {codigoEntrega && (
        <EntregaComCodigoModal
          pedido={codigoEntrega.pedido}
          nivel={cat}
          onFechar={() => setCodigoEntrega(null)}
          onEntregue={(p) => {
            setCodigoEntrega(null);
            // Saiu da seleção: o próximo "Finalizar" abre o código do seguinte que ainda está marcado (ERR-1886).
            setMarcadosAnd((s) => semOsMarcados(s, [p.id]));
            // A entrega ficou confirmada ("entregue"): o Finalizar conclui na hora (pago) ou abre a conferência (a receber).
            void finalizarDireto(p);
          }}
        />
      )}

      {reabrir && (
        <ReabrirModal
          pedido={reabrir}
          onFechar={() => setReabrir(null)}
          onReaberto={() => {
            setReabrir(null);
            void reload();
          }}
        />
      )}

      {novoPedido && <NovoPedido onFechar={() => setNovoPedido(false)} onCriado={reload} />}

      {/* "Pausar pedidos" (mig 392): sem ter lido as pausas, diz isso — não mostra "nada pausado" à toa (V37). */}
      {pausarOpen && pausas.estado && (
        <DialogoPausa
          estado={pausas.estado}
          aoTentarDeNovo={pausas.recarregar}
          aoFechar={() => setPausarOpen(false)}
          aoPausar={(novo) => {
            pausas.receber(novo);
            setPausarOpen(false);
          }}
        />
      )}
      {pausarOpen && !pausas.estado && (
        <Dialogo
          titulo="Pausar pedidos"
          aoFechar={() => setPausarOpen(false)}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setPausarOpen(false)}>Fechar</Button>
              <Button type="button" onClick={() => pausas.recarregar()}>Tentar de novo</Button>
            </>
          }
        >
          <p role={pausas.erro ? 'alert' : 'status'} className="text-sm">
            {pausas.erro ? `Não deu para ler as pausas: ${pausas.erro}` : 'Lendo as pausas…'}
          </p>
        </Dialogo>
      )}

      </div>
    </Shell>
  );
}

// ---- Listview de pedidos (tabela): seleção múltipla + ordenação por coluna ----
// `w` = largura fixa da coluna (classe Tailwind). Usada nas colunas de texto livre
// (código do canal e endereço), que sem trava esticam a tabela e quebram a linha em duas.
type ColDef = { k: string; t: string; w?: string };

// Larguras travadas. Ficam aqui (e não soltas no JSX) porque o <th> e o <td> TÊM de
// usar o mesmo valor — é o conteúdo com largura fixa que prende a coluna, já que numa
// tabela `table-auto` a largura do <th> é só sugestão e o texto longo vence.
// O código do canal é curto (mono, ~10 chars); o endereço é o campo mais longo da
// linha e fica com a folga. O rótulo da coluna precisa caber na largura: com
// `whitespace-nowrap` no <th>, um título longo vira o piso da coluna e impede o
// estreitamento — por isso "Cód. ext." e não "Cod. externo".
const W_COD_EXTERNO = 'w-[76px]';
const W_ENDERECO = 'w-[280px]';
const W_ENDERECO_COMPACTO = 'w-[110px]'; // a tabela compacta (ERR-430): o bairro; o endereço inteiro fica no title e na prévia
function ListaPedidos({
  titulo, cor, variante, lista, selId, agora, cfg, corPorCanal, onSelecionar, className,
  marcados, onToggle, onToggleTodos, recados, onVisto, marcandoRecado, ofertas,
}: {
  /** O pedido oferecido ao MEI prestador, só nos pendentes: "Oferecido a Elias", ou a recusa, que pede outra pessoa. */
  ofertas?: Map<string, Oferta>;
  /** Os recados do cliente à entrega de cada pedido (F2b da Q9): o bloco debaixo da linha, com o "Visto". */
  recados: Map<string, RecadoNaLoja[]>;
  onVisto: (id: string) => void;
  marcandoRecado: string | null;
  titulo: string;
  cor: string;
  variante: 'pendentes' | 'andamento';
  lista: any[];
  selId?: string;
  agora: number;
  cfg: any;
  corPorCanal: Record<string, string>;
  onSelecionar: (p: any) => void;
  className?: string;
  marcados: Set<string>;
  onToggle: (id: string) => void;
  onToggleTodos: (marcar: boolean) => void;
}) {
  const cols: ColDef[] = variante === 'andamento'
    ? [{ k: 'numero', t: 'Pedido' }, { k: 'displayId', t: 'Cód. ext.', w: W_COD_EXTERNO }, { k: 'canal', t: 'Origem' }, { k: 'criadoEm', t: 'Hora' }, { k: 'clienteNome', t: 'Cliente' }, { k: 'entregadorNome', t: 'Entregador' }, { k: 'status', t: 'Status' }]
    : [{ k: 'numero', t: 'Pedido' }, { k: 'displayId', t: 'Cód. ext.', w: W_COD_EXTERNO }, { k: 'canal', t: 'Origem' }, { k: 'criadoEm', t: 'Hora' }, { k: 'clienteNome', t: 'Cliente' }, { k: 'endereco', t: 'Endereço', w: W_ENDERECO }, { k: 'status', t: 'Status' }];
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  function clickHeader(k: string) {
    if (sortKey === k) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(k); setSortDir('asc'); }
  }
  const valDe = (p: any, k: string): any => {
    if (k === 'numero') return Number(p.numero) || 0;
    if (k === 'criadoEm') return new Date(p.criadoEm).getTime() || 0;
    if (k === 'endereco') return String(p.endereco || p.enderecoBairro || '').toLowerCase();
    if (k === 'displayId') return codigoExterno(p).toLowerCase();
    const v = p[k];
    return typeof v === 'string' ? v.toLowerCase() : v ?? '';
  };
  const ordenada = useMemo(() => {
    if (!sortKey) return lista;
    return [...lista].sort((a, b) => {
      const va = valDe(a, sortKey), vb = valDe(b, sortKey);
      const c = va < vb ? -1 : va > vb ? 1 : 0;
      return sortDir === 'asc' ? c : -c;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lista, sortKey, sortDir]);
  const todosMarcados = lista.length > 0 && lista.every((p) => marcados.has(p.id));
  // A lista NUNCA rola para o lado (ERR-430, V45): mede-se a tabela no espaço que ela tem. 0 = a tabela inteira;
  // 1 = compacta (sem o código externo e a data, endereço mais curto); 2 = cartões. A tabela pedia 877 px numa coluna de
  // ~690 px e rolava em toda largura, até 1366 px.
  const { caixa, modo } = useModoDaLista(`${variante}:${cols.map((c) => c.k).join(',')}`);
  const compacta = modo === 1;
  const emCartoes = modo === 2;
  const colsVisiveis = compacta ? cols.filter((c) => c.k !== 'displayId') : cols;
  const nCols = colsVisiveis.length + 1; // +1 = coluna do checkbox
  const idOrdem = useId();

  // O que cada pedido mostra — o mesmo na tabela e no cartão.
  const linha = (p: any) => {
    // Pedido agendado que ainda aguarda (mig 455): "Agendado · começa HH:MM", neutro, sem contar atraso.
    const aguarda = aguardaAgendado(p, agora);
    const sv = aguarda
      ? { label: rotuloDoAgendado(p), cls: 'bg-secondary text-foreground' }
      : STATUS_VIVO[p.status] ?? { label: p.status, cls: 'bg-muted text-foreground' };
    // Atraso (só nos pendentes): prazo de preparo estourado — no agendado, contado do começo do preparo.
    const prepMax = p.tipo === 'retirada' ? cfg?.prepBalcaoMax ?? 25 : cfg?.prepDeliveryMax ?? 55;
    const base = p.agendadoComeca ? new Date(p.agendadoComeca).getTime() : new Date(p.criadoEm).getTime();
    const restanteMs = base + prepMax * 60000 - agora;
    const atrasado = variante === 'pendentes' && !aguarda && restanteMs <= 0;
    const cd = variante === 'pendentes' && !aguarda ? countdown(restanteMs) : null;
    const enderecoTexto =
      p.tipo === 'retirada'
        ? 'Retirada no balcão'
        : p.endereco || [p.enderecoRua, p.enderecoNumero, p.enderecoBairro].filter(Boolean).join(', ') || '—';
    // Na tabela compacta cabe só o bairro (o que a pessoa olha para juntar entregas).
    const bairro = p.tipo === 'retirada' ? 'Retirada' : p.enderecoBairro || enderecoTexto;
    return { sv, atrasado, cd, enderecoTexto, bairro, selecionado: selId === p.id, marcado: marcados.has(p.id) };
  };
  const fundoDaLinha = (l: { selecionado: boolean; marcado: boolean }) =>
    l.selecionado ? 'bg-primary/15 shadow-[inset_3px_0_0_hsl(var(--primary))]' : l.marcado ? 'bg-primary/5' : 'hover:bg-muted/50';
  const numero = (p: any) => (
    <>
      <span className="font-mono font-bold">#{p.numero ?? '—'}</span>
      <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[10px]">{p.tipo === 'retirada' ? '🏪' : '🛵'}</span>
      {p.alterado && <span className="ml-1 rounded bg-warn/15 px-1 text-[9px] font-bold text-warn">ALT</span>}
      {/* CLIENTE ALTERANDO (mig 517): ícone compacto (a célula não quebra linha); a gaveta tem o aviso e o "Liberar". */}
      {p.travadoAte && new Date(p.travadoAte).getTime() > agora && (
        <span
          className="ml-1 rounded bg-warn/15 px-1 text-[10px] font-bold text-warn"
          title={
            ehPausaDeCancelar(p.travaQuer)
              ? 'Cliente quer cancelar — a cozinha segura o pedido até a equipe decidir'
              : `Cliente alterando até ${horaDe(p.travadoAte)}${p.travaQuer ? `: ${p.travaQuer}` : ''} — a cozinha segura o pedido`
          }
          aria-label={ehPausaDeCancelar(p.travaQuer) ? 'Cliente quer cancelar' : `Cliente alterando até ${horaDe(p.travadoAte)}`}
          data-pedido-travado-lista
        >
          ⏸
        </span>
      )}
      {/* Pedido igual (mig 360) ainda sem o "São dois pedidos": ícone compacto como o 📝 (a célula não
          quebra linha — uma etiqueta larga alargaria a coluna); a gaveta do pedido tem o aviso e as saídas. */}
      {repetidoAberto(p.repetido) && (
        <span
          className="ml-1 text-[10px]"
          title={`Possível repetido do ${textoDoOutroPedido(p.repetido)}: confirme com o cliente`}
          aria-label={`Possível repetido do ${textoDoOutroPedido(p.repetido)}`}
          data-repetido-lista
        >
          ⚠️
        </span>
      )}
      {p.observacao && (
        <span className="ml-1 text-[10px]" title={`Observação do pedido: ${p.observacao}`} aria-label="Pedido com observação">
          📝
        </span>
      )}
      {p.autoAceiteFalhou && <span className="ml-1 text-[10px] font-bold text-destructive" title="Falha no aceite automático">⚠️</span>}
    </>
  );
  const canal = (p: any) => {
    const bg = corPorCanal[p.canal] ?? CANAL_ESTILO[p.canal]?.bg;
    const fg = corPorCanal[p.canal] ? '#FFFFFF' : CANAL_ESTILO[p.canal]?.fg ?? '#FFFFFF';
    return (
      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold" style={bg ? { background: bg, color: fg } : { background: 'hsl(var(--secondary))', color: 'hsl(var(--muted-foreground))' }}>
        {CANAL_LOGO[p.canal] && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={CANAL_LOGO[p.canal]} alt="" className="h-3.5 w-3.5 rounded-[3px] object-cover" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
        )}
        {CANAL_LABEL[p.canal] ?? p.canal}
      </span>
    );
  };
  const horaDoPedido = (p: any, l: ReturnType<typeof linha>, comData: boolean) => (
    <>
      <span>{hora(p.criadoEm)}</span>
      {l.cd && <span className={`ml-1 ${l.atrasado ? 'text-destructive' : 'text-muted-foreground'}`}>{l.atrasado ? '⏱!' : ''}</span>}
      {comData && <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">{dataCurta(p.criadoEm)}</span>}
    </>
  );
  const cliente = (p: any) => (
    <>
      <span className="font-medium">{p.clienteNome ?? 'Cliente'}</span>
      {p.clientePedidosCount > 0 && (
        p.clientePedidosCount === 1
          ? <span title="Primeiro pedido deste cliente" className="ml-1.5 inline-grid h-4 w-4 place-items-center rounded-full bg-ok/15 align-middle text-[8px] font-bold text-ok">1º</span>
          : <span title={`${p.clientePedidosCount} pedidos deste cliente`} className="ml-1.5 rounded-full bg-primary/15 px-1.5 align-middle text-[10px] font-bold text-primary">{p.clientePedidosCount}×</span>
      )}
    </>
  );
  const status = (l: ReturnType<typeof linha>) => <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${l.sv.cls}`}>{l.sv.label}</span>;
  const entregador = (p: any) =>
    textoEntregadorDoCanal(p.logistica)
      ? <SeloEntregadorDoCanal l={p.logistica} />
      : p.entregadorNome ? <span className="text-xs font-medium">🛵 {p.entregadorNome}</span> : <span className="text-xs text-muted-foreground">—</span>;
  const statusDoPendente = (p: any, l: ReturnType<typeof linha>) => (
    <span className="inline-flex items-center gap-1.5">
      {status(l)}
      {/* Pedido que o entregador da 99 busca: quem vem e se já chegou (mig 294). */}
      <SeloEntregadorDoCanal l={p.logistica} />
    </span>
  );

  return (
    <Card className={`flex max-h-[46vh] min-h-[160px] flex-col overflow-hidden p-0 lg:max-h-none ${className ?? ''}`}>
      <div className="flex flex-none flex-wrap items-center gap-2 border-b border-border px-3 py-2" style={{ background: `hsl(${cor} / 0.10)` }}>
        <span className="h-3 w-3 rounded-full" style={{ background: `hsl(${cor})` }} />
        <h2 className="font-display text-sm font-bold tracking-tight" style={{ color: `hsl(${cor})` }}>{titulo}</h2>
        <span className="grid h-5 min-w-5 place-items-center rounded-full px-1 font-mono text-xs font-bold text-white" style={{ background: `hsl(${cor})` }}>{lista.length}</span>
        {marcados.size > 0 && <span className="ml-1 text-xs font-semibold text-primary">{marcados.size} selecionado(s)</span>}
        {/* Nos cartões não há cabeçalho: marcar todos e ordenar ficam aqui. */}
        {emCartoes && (
          <div className="ml-auto flex flex-wrap items-center gap-2" data-controles-cartoes>
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={todosMarcados} onChange={(e) => onToggleTodos(e.target.checked)} />
              Todos
            </label>
            <label htmlFor={idOrdem} className="sr-only">Ordenar {titulo.toLowerCase()} por</label>
            <select
              id={idOrdem}
              value={sortKey ?? ''}
              onChange={(e) => { setSortKey(e.target.value || null); setSortDir('asc'); }}
              className="h-8 max-w-full rounded-md border border-border bg-card px-1.5 text-xs"
            >
              <option value="">Ordem do painel</option>
              {cols.map((c) => <option key={c.k} value={c.k}>{c.t}</option>)}
            </select>
            {sortKey && (
              <button
                type="button"
                onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                className="h-8 rounded-md border border-border bg-card px-2 text-xs"
                aria-label={sortDir === 'asc' ? 'Ordem crescente — trocar para decrescente' : 'Ordem decrescente — trocar para crescente'}
              >
                {sortDir === 'asc' ? '▲' : '▼'}
              </button>
            )}
          </div>
        )}
      </div>
      <div ref={caixa} className="scroll-fino overflow-auto lg:min-h-0 lg:flex-1">
        {emCartoes ? (
          <ul className="divide-y divide-border/60" aria-label={titulo} data-pedidos-cartoes>
            {ordenada.length === 0 && <li className="px-3 py-6 text-center text-xs text-muted-foreground">Nenhum pedido.</li>}
            {ordenada.map((p) => {
              const l = linha(p);
              return (
                <li
                  key={p.id}
                  onClick={() => onSelecionar(p)}
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onSelecionar(p); }}
                  aria-current={l.selecionado ? 'true' : undefined}
                  data-pedido-cartao
                  className={`cursor-pointer px-3 py-2 text-[13px] transition-colors ${fundoDaLinha(l)}`}
                >
                  <div className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 flex-none accent-primary"
                      checked={l.marcado}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => onToggle(p.id)}
                      aria-label={`Selecionar pedido ${p.numero ?? ''}`}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="whitespace-nowrap">{numero(p)}</span>
                        {canal(p)}
                        <span className="ml-auto whitespace-nowrap font-mono text-xs">{horaDoPedido(p, l, false)}</span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        <span className="min-w-0 break-words">{cliente(p)}</span>
                        {variante === 'andamento' ? status(l) : statusDoPendente(p, l)}
                      </div>
                      {variante === 'pendentes' ? (
                        <div className="truncate text-xs text-muted-foreground" title={l.enderecoTexto}>{l.enderecoTexto}</div>
                      ) : (
                        <div className="text-xs">{entregador(p)}</div>
                      )}
                      <OfertaNoPedido oferta={ofertas?.get(p.id)} />
                      {(recados.get(p.id) ?? []).map((r) => (
                        <RecadoDaEntrega key={`rec-${r.id}`} recado={r} aoVisto={onVisto} marcando={marcandoRecado === r.id} />
                      ))}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <table className="w-full text-left text-[13px] [&_td]:!py-1 [&_th]:!py-1">
            <caption className="sr-only">{titulo}</caption>
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="w-8 px-2">
                  <input type="checkbox" className="h-4 w-4 accent-primary align-middle" checked={todosMarcados} onChange={(e) => onToggleTodos(e.target.checked)} aria-label="Selecionar todos" />
                </th>
                {colsVisiveis.map((c) => (
                  <th key={c.k} scope="col" className={`whitespace-nowrap px-2 font-semibold ${c.k === 'endereco' && compacta ? W_ENDERECO_COMPACTO : c.w ?? ''}`}>
                    <button type="button" onClick={() => clickHeader(c.k)} className="inline-flex items-center gap-1 hover:text-foreground" aria-label={`Ordenar por ${c.t}`}>
                      {c.t}
                      <span className="text-[9px] opacity-70">{sortKey === c.k ? (sortDir === 'asc' ? '▲' : '▼') : '↕'}</span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ordenada.length === 0 && (
                <tr>
                  <td colSpan={nCols} className="px-3 py-6 text-center text-xs text-muted-foreground">
                    Nenhum pedido.
                  </td>
                </tr>
              )}
              {ordenada.map((p) => {
                const l = linha(p);
                const recs = recados.get(p.id) ?? [];
                const oferta = ofertas?.get(p.id);
                const comOferta = !!ofertaNoPedido(oferta);
                return (
                  <Fragment key={p.id}>
                  <tr
                    onClick={() => onSelecionar(p)}
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter') onSelecionar(p); }}
                    aria-selected={l.selecionado}
                    className={`cursor-pointer transition-colors ${recs.length || comOferta ? '' : 'border-b border-border/60'} ${fundoDaLinha(l)}`}
                  >
                    <td className="w-8 px-2" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" className="h-4 w-4 accent-primary align-middle" checked={l.marcado} onChange={() => onToggle(p.id)} aria-label={`Selecionar pedido ${p.numero ?? ''}`} />
                    </td>
                    {/* Conteúdo de forma fixa (nº, badge, hora, status): nunca deve quebrar
                        — era isso que dobrava a altura da linha quando o espaço apertava. */}
                    <td className="whitespace-nowrap px-3">{numero(p)}</td>
                    {!compacta && (
                      <td className="px-2 py-2 font-mono text-xs text-muted-foreground">
                        <div className={`${W_COD_EXTERNO} truncate`} title={codigoExterno(p)}>{codigoExterno(p) || '—'}</div>
                      </td>
                    )}
                    <td className="whitespace-nowrap px-2 py-2">{canal(p)}</td>
                    <td className="whitespace-nowrap px-2 py-2 font-mono text-xs">{horaDoPedido(p, l, !compacta)}</td>
                    <td className="px-2 py-2">{cliente(p)}</td>
                    {variante === 'pendentes' && (
                      <td className="px-2 py-2 text-xs text-muted-foreground">
                        {/* Largura travada + truncate: mostra só o que cabe e não deixa o
                            endereço longo esticar a coluna nem quebrar a linha em duas.
                            O endereço inteiro fica no title (e no preview ao lado). */}
                        <div className={`${compacta ? W_ENDERECO_COMPACTO : W_ENDERECO} truncate`} title={l.enderecoTexto}>{compacta ? l.bairro : l.enderecoTexto}</div>
                      </td>
                    )}
                    <td className="whitespace-nowrap px-3 py-2">{variante === 'andamento' ? entregador(p) : statusDoPendente(p, l)}</td>
                    {variante === 'andamento' && <td className="whitespace-nowrap px-3 py-2">{status(l)}</td>}
                  </tr>
                  {comOferta && (
                    <tr className={`${recs.length ? '' : 'border-b border-border/60'} ${fundoDaLinha(l)}`} data-oferta-do-pedido={p.id}>
                      <td colSpan={nCols} className="px-3 pb-2 pt-0">
                        <OfertaNoPedido oferta={oferta} />
                      </td>
                    </tr>
                  )}
                  {/* O recado do cliente à entrega (F2b): debaixo da linha do pedido, na largura da tabela — o texto quebra. */}
                  {recs.length > 0 && (
                    <tr className={`border-b border-border/60 ${fundoDaLinha(l)}`} data-recados-do-pedido={p.id}>
                      <td colSpan={nCols} className="px-3 pb-2 pt-0">
                        <div className="space-y-1.5">
                          {recs.map((r) => (
                            <RecadoDaEntrega key={`rec-${r.id}`} recado={r} aoVisto={onVisto} marcando={marcandoRecado === r.id} />
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </Card>
  );
}

// ---- Preview do pedido (detalhe estilo cupom, painel direito) ----
function PreviewPedido({ pedido: p, onAbrirDetalhe, className }: { pedido: any; onAbrirDetalhe: () => void; className?: string }) {
  if (!p) {
    return (
      <Card className={`grid min-h-[200px] place-items-center p-6 text-center ${className ?? ''}`}>
        <div>
          <p className="text-3xl">🧾</p>
          <p className="mt-2 text-sm font-medium">Preview do pedido</p>
          <p className="text-xs text-muted-foreground">Clique em um pedido nas listas ao lado para ver todos os detalhes.</p>
        </div>
      </Card>
    );
  }
  const sv = STATUS_VIVO[p.status] ?? { label: p.status, cls: 'bg-muted text-foreground' };
  const itens: any[] = Array.isArray(p.itens) ? p.itens : [];
  const endereco = p.tipo === 'retirada' ? 'Retirada no balcão'
    : (p.endereco || [p.enderecoRua && `${p.enderecoRua}, ${p.enderecoNumero ?? ''}`, p.enderecoBairro, p.enderecoReferencia].filter(Boolean).join(' · ') || '—');
  return (
    <Card className={`flex flex-col overflow-hidden p-0 ${className ?? ''}`}>
      <div className="flex flex-none items-center gap-2 border-b border-border px-3 py-2">
        <span className="font-mono text-base font-bold">#{p.numero ?? '—'}</span>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">{p.tipo === 'retirada' ? '🏪 Retirada' : '🛵 Delivery'}</span>
        <span className="text-xs text-muted-foreground">{CANAL_LABEL[p.canal] ?? p.canal}{codigoExterno(p) ? ` · #${codigoExterno(p)}` : ''}</span>
        <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-bold ${sv.cls}`}>{sv.label}</span>
      </div>
      <div className="scroll-fino max-h-[50vh] flex-1 space-y-2 overflow-y-auto px-3 py-2.5 text-sm lg:max-h-none lg:min-h-0">
        <div>
          <p className="font-bold">
            {p.clienteNome ?? 'Cliente'}
            {p.clientePedidosCount > 0 && (
              p.clientePedidosCount === 1
                ? <span title="Primeiro pedido deste cliente" className="ml-1.5 inline-grid h-4 w-4 place-items-center rounded-full bg-ok/15 align-middle text-[8px] font-bold text-ok">1º</span>
                : <span title={`${p.clientePedidosCount} pedidos deste cliente`} className="ml-1.5 rounded-full bg-primary/15 px-1.5 align-middle text-[10px] font-bold text-primary">{p.clientePedidosCount}× pedidos</span>
            )}
          </p>
          {textoDoTelefone(p) && <p className="break-words text-xs text-muted-foreground">{textoDoTelefone(p)}</p>}
          <p className="mt-0.5 text-xs text-muted-foreground">{endereco}</p>
          {/* A observação GERAL do pedido (mig 346): o recado do cliente, em destaque. */}
          {p.observacao && (
            <p className="mt-1 break-words rounded-md border border-warn/40 bg-warn/10 px-2 py-1 text-xs">
              <span className="font-semibold">📝 Observação:</span> {p.observacao}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 border-y border-border py-1.5 text-xs">
          <span className="text-muted-foreground">{dataCurta(p.criadoEm)} · {hora(p.criadoEm)}</span>
          {/* "Sem custo": o prêmio do plano, o cupom ou o cashback cobriu tudo — não tem forma de pagamento (25/12/2026). */}
          {pedidoSemCusto(p) ? (
            <span className="font-bold text-ok">Sem custo</span>
          ) : nadaAReceberNaPorta(p) ? (
            <span className="font-bold text-ok">Pago online</span>
          ) : (
            <span className="font-bold text-warn">A pagar {p.formaPagamento ? `· ${formaLabel(p.formaPagamento)}` : ''}</span>
          )}
          {p.trocoPara != null && Number(p.trocoPara) > 0 && <span className="text-muted-foreground">troco p/ {brl(Number(p.trocoPara))}</span>}
          {textoEntregadorDoCanal(p.logistica)
            ? <SeloEntregadorDoCanal l={p.logistica} />
            : p.entregadorNome && <span className="font-medium">🛵 {p.entregadorNome}</span>}
          {p.agendamento && <span className="text-info">agendado {dataCurta(p.agendamento)} {hora(p.agendamento)}</span>}
          {p.cupom && <span className="text-muted-foreground">cupom {p.cupom}</span>}
        </div>
        {/* Como no Anota AI (dono, 28/10/2026): o produto e, embaixo, recuadas, as escolhas — uma por linha. */}
        <ItensDoPedido itens={itens} compacto valor={valorDaLinha} />
        <div className="space-y-0.5 border-t border-border pt-1.5 text-xs">
          {descontoEmLinhas(p).map((d) => (
            <div key={d.rotulo} className="flex justify-between gap-2 text-ok"><span>{d.rotulo}</span><span className="whitespace-nowrap font-mono">- {brl(d.valor)}</span></div>
          ))}
          {p.taxaEntrega != null && Number(p.taxaEntrega) > 0 && <div className="flex justify-between text-muted-foreground"><span>Taxa de entrega</span><span className="font-mono">{brl(Number(p.taxaEntrega))}</span></div>}
          <div className="flex justify-between text-sm font-bold"><span>Total</span><span className="font-mono">{brl(Number(p.total))}</span></div>
        </div>
      </div>
      <div className="flex-none border-t border-border px-3 py-2">
        <button type="button" onClick={onAbrirDetalhe} className="text-xs font-semibold text-primary hover:underline">Ver / editar detalhes completos →</button>
      </div>
    </Card>
  );
}

// ---- Painel de ações (botões do mockup) ----
function PainelAcoes({
  acoes,
  temSel,
  nPend,
  nAnd,
  fila,
  filaAviso,
  onReceber,
}: {
  acoes: any;
  temSel: boolean;
  nPend: number;
  nAnd: number;
  fila: any[];
  filaAviso: string | null;
  onReceber: () => void;
}) {
  const Btn = ({ a, label, variant = 'outline' as const }: { a: any; label: string; variant?: 'default' | 'outline' }) => (
    <Button
      type="button"
      variant={variant}
      className="h-10 justify-center text-xs font-bold"
      disabled={!a.enabled}
      onClick={a.onClick}
    >
      {label}
    </Button>
  );
  return (
    <Card className="p-3">
      {!temSel && nPend === 0 && nAnd === 0 && (
        <p className="mb-2 text-center text-xs text-muted-foreground">Selecione um pedido (ou marque vários com a caixinha) para agir.</p>
      )}
      <div className="flex gap-3">
        <div className="grid flex-1 grid-cols-2 gap-2">
          <Btn a={acoes.avancar} label={nPend > 0 ? `AVANÇAR (${nPend})` : 'AVANÇAR'} variant="default" />
          <Btn a={acoes.voltar} label="VOLTAR" />
          <Btn a={acoes.finalizar} label={nAnd > 0 ? `FINALIZAR (${nAnd})` : 'FINALIZAR'} variant="default" />
          <Btn a={acoes.cancelar} label="CANCELAR" />
          <Btn a={acoes.pronto} label="PRONTO" />
          <Btn a={acoes.reimprimir} label="REIMPRIMIR" />
          <Btn a={acoes.editarPedido} label="EDITAR PEDIDO" />
          <Btn a={acoes.nf} label="NF-e" />
          {/* O acerto do entregador (AE-1): não depende do pedido selecionado — abre a gaveta com o seletor. */}
          <Button type="button" variant="outline" className="col-span-2 h-10 justify-center text-xs font-bold" onClick={onReceber}>
            🧾 RECEBER DO ENTREGADOR
          </Button>
        </div>
        {/* Frente 2c — fila de entregadores (iniciais). 1º da fila = destaque; em entrega = apagado. */}
        <div className="w-14 shrink-0">
          <div className="mb-1 text-center text-[10px] font-bold uppercase tracking-wide text-muted-foreground">🛵 Fila</div>
          <div className="flex flex-col gap-1.5">
            {fila.length === 0 ? (
              <div
                role={filaAviso ? 'status' : undefined}
                className={`rounded-lg border border-dashed py-3 text-center text-[10px] leading-tight ${
                  filaAviso ? 'border-warn font-bold text-foreground' : 'border-border text-muted-foreground'
                }`}
              >
                {filaAviso ?? 'fila vazia'}
              </div>
            ) : (
              fila.map((f, i) => (
                <div
                  key={f.colaboradorId}
                  title={`${f.nome ?? ''} — ${f.status === 'em_entrega' ? 'em entrega' : `${i + 1}º da fila`}`}
                  className={`flex h-10 items-center justify-center rounded-lg border text-xs font-bold ${
                    f.status === 'em_entrega'
                      ? 'border-border bg-muted text-muted-foreground'
                      : i === 0
                        ? 'border-primary bg-primary/15 text-foreground'
                        : 'border-border bg-card text-foreground'
                  }`}
                >
                  {f.iniciais ?? '?'}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

// ---- Rodapé: status por canal + totais ----
function RodapeDelivery({
  integracoes,
  cardapioAtivo,
  totais,
  cancelados,
  onAbrir,
}: {
  integracoes: any[];
  cardapioAtivo: boolean;
  totais: { total: number; cancelados: number; concluidos: number };
  cancelados: any[];
  onAbrir: (p: any) => void;
}) {
  // Só os canais de PEDIDOS: o robô (n8n) e os gateways de PIX do cardápio (Mercado Pago, PagBank, Rede) não são canal.
  const naoSaoCanal = ['n8n', 'mercadopago', 'pagseguro', 'rede'];
  const canais = [
    { nome: 'Cardápio Regem', on: cardapioAtivo },
    ...integracoes.filter((it) => !naoSaoCanal.includes(it.canal)).map((it) => ({ nome: CANAL_LABEL[it.canal] ?? it.canal, on: !!it.ativo })),
  ];
  // Os cancelados não aparecem nas colunas do painel: daqui se abre cada um (o "Registrar perda" do que o canal, o
  // cliente ou o sistema cancelou — dono, 28/10/2026).
  const [verCancelados, setVerCancelados] = useState(false);
  const semPerda = cancelados.filter((p) => p.comandaId && p.estoqueReaproveitado == null).length;
  return (
    <Card className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-xs">
      {verCancelados && (
        <Dialogo titulo={`Cancelados (${cancelados.length})`} aoFechar={() => setVerCancelados(false)}>
          <ul className="divide-y divide-border">
            {cancelados.map((p) => {
              const pendente = p.comandaId && p.estoqueReaproveitado == null;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    className="flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 py-2 text-left text-sm hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={() => {
                      setVerCancelados(false);
                      onAbrir(p);
                    }}
                  >
                    <span className="font-mono font-bold">#{p.numero ?? '—'}</span>
                    <span className="text-muted-foreground">{CANAL_LABEL[p.canal] ?? p.canal}{codigoExterno(p) ? ` ${codigoExterno(p)}` : ''}</span>
                    <span className="min-w-0 flex-1 truncate">{p.clienteNome ?? 'Cliente'}</span>
                    {pendente && <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[11px] font-bold text-foreground">perda a registrar</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </Dialogo>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {canais.map((c) => (
          <span key={c.nome} className="inline-flex items-center gap-1">
            <span className={`h-2 w-2 rounded-full ${c.on ? 'bg-ok' : 'bg-muted-foreground/40'}`} />
            {c.nome} <span className={c.on ? 'font-bold text-ok' : 'text-muted-foreground'}>{c.on ? 'on' : 'off'}</span>
          </span>
        ))}
      </div>
      <div className="ml-auto flex items-center gap-3 font-mono">
        <span>Total <strong>{totais.total}</strong></span>
        {cancelados.length > 0 ? (
          <button
            type="button"
            className="rounded text-destructive underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => setVerCancelados(true)}
            title={semPerda ? `${semPerda} cancelado(s) fora da loja, com a perda a registrar` : 'Ver os pedidos cancelados'}
          >
            Cancelados <strong>{totais.cancelados}</strong>
            {semPerda > 0 && <span className="ml-1 rounded-full bg-warn/15 px-1.5 font-sans font-bold text-foreground">{semPerda} perda</span>}
          </button>
        ) : (
          <span className="text-destructive">Cancelados <strong>{totais.cancelados}</strong></span>
        )}
        <span className="text-ok">Concluídos <strong>{totais.concluidos}</strong></span>
      </div>
    </Card>
  );
}

// ---- Reabrir pedido finalizado: senha de quem libera (presidente, gerente ou supervisão) ----
// O diálogo fica aberto até reabrir de fato: senha errada mostra o motivo ali mesmo. O campo é texto mascarado, para o
// navegador não oferecer guardar a senha no PC da loja (`useSenhaSemSalvar`).
function ReabrirModal({ pedido, onFechar, onReaberto }: { pedido: any; onFechar: () => void; onReaberto: () => void }) {
  const formId = useId();
  const campoId = useId();
  const campoSenha = useSenhaSemSalvar();
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  async function confirmar(e: React.FormEvent) {
    e.preventDefault();
    if (enviando) return;
    if (!senha.trim()) {
      setErro('Informe a senha de autorização.');
      return;
    }
    setErro('');
    setEnviando(true);
    try {
      await api.voltarDelivery(pedido.id, senha);
      toast.success('Pedido reaberto.');
      onReaberto();
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Não foi possível reabrir o pedido.');
      setEnviando(false);
    }
  }
  return (
    <Dialogo
      titulo={`Reabrir o pedido ${pedido.displayId ?? ''}`.trim()}
      aoFechar={onFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={onFechar} disabled={enviando}>Cancelar</Button>
          <Button type="submit" form={formId} disabled={enviando}>{enviando ? 'Reabrindo…' : 'Reabrir pedido'}</Button>
        </>
      }
    >
      <form id={formId} onSubmit={confirmar} noValidate className="space-y-2 text-sm">
        <p>
          Reabrir exige a senha de quem libera (presidente, gerente ou supervisão). O pedido volta para{' '}
          {pedido.tipo === 'retirada' ? '"pronto"' : '"em rota"'}, e quem liberou fica na auditoria.
        </p>
        <label htmlFor={campoId} className="block font-medium">Senha de quem libera</label>
        <Input id={campoId} data-foco-inicial {...campoSenha} value={senha} onChange={(e) => setSenha(e.target.value)} />
        {erro && <p role="alert" className="font-medium text-destructive">{erro}</p>}
      </form>
    </Dialogo>
  );
}

// ---- A entrega que pede o código do cliente (pedido do dono, 07/12/2026) ----
// O código que o cliente recebeu (o de 4 dígitos do Regem, com o link de acompanhamento, ou o do app do iFood/99). Sem o
// código: o presidente finaliza direto; o gerente confirma com a senha de gerência; os outros, só com a senha de um gerente
// (o servidor confere — `entregue-sem-codigo`). Fica aberto até dar certo: código ou senha errados mostram o motivo ali.
function EntregaComCodigoModal({
  pedido,
  nivel,
  onFechar,
  onEntregue,
}: {
  pedido: any;
  nivel: string | null;
  onFechar: () => void;
  onEntregue: (p: any) => void;
}) {
  const formId = useId();
  const codigoId = useId();
  const senhaId = useId();
  const campoSenha = useSenhaSemSalvar();
  const [modo, setModo] = useState<'codigo' | 'senha'>('codigo');
  const [codigo, setCodigo] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const presidente = nivel === 'presidente';
  const doCanal = pedido.canal === 'ifood' || pedido.canal === '99food';
  const canal = CANAL_LABEL[pedido.canal] ?? pedido.canal;

  async function confirmarCodigo() {
    if (!codigo.trim()) {
      setErro('Digite o código de entrega.');
      return;
    }
    setErro('');
    setEnviando(true);
    try {
      const r: any = await api.confirmarCodigoDelivery(pedido.id, codigo.trim());
      if (!r?.valid) {
        setErro(r?.msg || 'Código inválido — confira com o cliente.');
        setEnviando(false);
        return;
      }
      onEntregue(pedido);
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Não foi possível confirmar a entrega.');
      setEnviando(false);
    }
  }

  async function semCodigo() {
    if (!presidente && !senha.trim()) {
      setErro('Digite a senha de um gerente.');
      return;
    }
    setErro('');
    setEnviando(true);
    try {
      await api.entregueSemCodigoDelivery(pedido.id, presidente ? undefined : senha);
      onEntregue(pedido);
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Não foi possível confirmar a entrega.');
      setEnviando(false);
    }
  }

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (enviando) return;
    void (modo === 'codigo' ? confirmarCodigo() : semCodigo());
  }

  return (
    <Dialogo
      titulo={`Código de entrega ${pedido.displayId ?? ''}`.trim()}
      aoFechar={onFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={onFechar} disabled={enviando}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} disabled={enviando}>
            {enviando ? 'Confirmando…' : modo === 'codigo' ? 'Confirmar entrega' : 'Finalizar sem código'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={enviar} noValidate className="space-y-2 text-sm">
        {modo === 'codigo' ? (
          <>
            <p className="text-muted-foreground">
              {doCanal
                ? `Peça ao cliente o código que aparece no app do ${canal} e digite abaixo.`
                : 'Peça ao cliente o código de 4 dígitos que ele recebeu com o link de acompanhamento do pedido.'}
            </p>
            <label htmlFor={codigoId} className="block font-medium">
              Código do cliente
            </label>
            <Input
              id={codigoId}
              data-foco-inicial
              inputMode="numeric"
              autoComplete="off"
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              className="text-center text-lg tracking-widest"
            />
            {erro && (
              <p role="alert" className="font-medium text-destructive">
                {erro}
              </p>
            )}
            <div className="pt-1">
              {presidente ? (
                <button
                  type="button"
                  disabled={enviando}
                  onClick={() => void semCodigo()}
                  className="text-sm font-medium text-muted-foreground underline-offset-2 hover:underline"
                >
                  Finalizar sem código
                </button>
              ) : (
                <button
                  type="button"
                  disabled={enviando}
                  onClick={() => {
                    setErro('');
                    setModo('senha');
                  }}
                  className="text-sm font-medium text-muted-foreground underline-offset-2 hover:underline"
                >
                  O cliente está sem o código?
                </button>
              )}
              <p className="mt-1 text-xs text-muted-foreground">A entrega sem o código fica na auditoria, com quem liberou.</p>
            </div>
          </>
        ) : (
          <>
            <p className="text-muted-foreground">
              {nivel === 'gerente'
                ? 'Sem o código, a entrega só é finalizada com a senha de gerência. Confirme com a sua senha.'
                : 'Sem o código, só um gerente libera: peça para ele digitar a senha dele aqui.'}
            </p>
            <label htmlFor={senhaId} className="block font-medium">
              Senha de um gerente
            </label>
            <Input id={senhaId} autoFocus {...campoSenha} value={senha} onChange={(e) => setSenha(e.target.value)} />
            {erro && (
              <p role="alert" className="font-medium text-destructive">
                {erro}
              </p>
            )}
            <button
              type="button"
              disabled={enviando}
              onClick={() => {
                setErro('');
                setModo('codigo');
              }}
              className="text-sm font-medium text-muted-foreground underline-offset-2 hover:underline"
            >
              Voltar ao código
            </button>
          </>
        )}
      </form>
    </Dialogo>
  );
}

// ---- Modal de conferência do recebimento (entregador próprio, a-receber) ----
function ConferenciaModal({ pedido, onFechar, onConfirmar, restantes = 1 }: {
  pedido: any;
  onFechar: () => void;
  onConfirmar: (forma: string, valorRecebido: number, pagamentos?: { forma: string; valor: number }[]) => void;
  restantes?: number;
}) {
  // O que o cliente deve na porta: o total (com o frete, sem o desconto) menos a parte já paga no canal (CAR-C-03/D-04). É o mesmo
  // número que o servidor confere — e o valor que entra no caixa de entregas.
  const totalCent = centavosAReceber(pedido);
  const total = totalCent / 100;
  const [forma, setForma] = useState('dinheiro');
  const [valor, setValor] = useState(total.toFixed(2));
  // Valor em reais pelo leitor comum (`lerValorDigitado`): "1.200,00" é R$ 1.200 e o que não é valor não vira zero calado.
  const lido = lerValorDigitado(valor);
  const recebidoCent = lido !== null && Number.isFinite(lido) ? Math.round(lido * 100) : 0;
  const recebido = recebidoCent / 100;
  const troco = forma === 'dinheiro' ? Math.max(0, recebidoCent - totalCent) / 100 : 0;
  // Dinheiro a menos NÃO quita o pedido (CAR-C-04): o botão trava e o servidor também recusa.
  const faltou = forma === 'dinheiro' && recebidoCent < totalCent;
  const FORMAS: [string, string][] = [['dinheiro', 'Dinheiro'], ['cartao', 'Cartão'], ['pix', 'Pix']];
  // Split de pagamento (mais de uma forma).
  const [dividir, setDividir] = useState(false);
  const [pagamentos, setPagamentos] = useState<{ forma: string; valor: string }[]>([{ forma: 'dinheiro', valor: total.toFixed(2) }]);
  const centavosDaLinha = (v: string) => {
    const n = lerValorDigitado(v);
    return n !== null && Number.isFinite(n) ? Math.round(n * 100) : 0;
  };
  const somaCent = pagamentos.reduce((s, p) => s + centavosDaLinha(p.valor), 0);
  const restanteCent = totalCent - somaCent;
  const setLinha = (i: number, patch: any) => setPagamentos((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const addLinha = () => setPagamentos((ps) => [...ps, { forma: 'dinheiro', valor: restanteCent > 0 ? (restanteCent / 100).toFixed(2) : '' }]);
  const delLinha = (i: number) => setPagamentos((ps) => ps.filter((_, j) => j !== i));
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onClick={onFechar}>
      <Card className="w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-display font-semibold">
          Conferência do recebimento
          {restantes > 1 && <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">{restantes} na fila</span>}
        </h3>
        <p className="mb-3 mt-0.5 text-xs text-muted-foreground">
          Pedido #{pedido.numero ?? '—'} · a receber <strong className="text-warn">{brl(total)}</strong>
        </p>
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-xs font-medium">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={dividir} onChange={(e) => setDividir(e.target.checked)} />
            Dividir pagamento (mais de uma forma)
          </label>
          {!dividir ? (
            <>
              <div>
                <p className="mb-1 text-xs font-medium">Forma recebida</p>
                <div className="inline-flex flex-wrap gap-1.5">
                  {FORMAS.map(([k, lb]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setForma(k)}
                      aria-pressed={forma === k}
                      className={`rounded-lg border px-3 py-1.5 text-sm ${forma === k ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
                    >
                      {lb}
                    </button>
                  ))}
                </div>
              </div>
              <label className="block">
                <span className="mb-1 block text-xs font-medium">Valor recebido</span>
                <Input value={valor} inputMode="decimal" onChange={(e) => setValor(e.target.value)} />
              </label>
              {forma === 'dinheiro' && (
                <p className={`text-sm ${faltou ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {faltou ? `Faltam ${brl(total - recebido)}` : `Troco: ${brl(troco)}`}
                </p>
              )}
            </>
          ) : (
            <div className="space-y-2">
              {pagamentos.map((p, i) => (
                <div key={i} className="flex items-center gap-2">
                  <select className="flex-1 rounded-lg border border-border bg-card p-2 text-sm" value={p.forma} onChange={(e) => setLinha(i, { forma: e.target.value })}>
                    {FORMAS.map(([k, lb]) => <option key={k} value={k}>{lb}</option>)}
                  </select>
                  <Input className="w-28 text-right" inputMode="decimal" placeholder="0,00" value={p.valor} onChange={(e) => setLinha(i, { valor: e.target.value })} aria-label="Valor da forma" />
                  {pagamentos.length > 1 && <button type="button" onClick={() => delLinha(i)} className="px-1 text-destructive" aria-label="Remover">×</button>}
                </div>
              ))}
              <div className="flex items-center justify-between text-xs">
                <button type="button" onClick={addLinha} className="font-semibold text-primary">＋ adicionar forma</button>
                <span className={restanteCent === 0 ? 'text-ok' : 'text-warn'}>
                  {restanteCent === 0 ? 'fecha o total ✓' : `${restanteCent > 0 ? 'falta' : 'excede'} ${brl(Math.abs(restanteCent) / 100)}`}
                </span>
              </div>
            </div>
          )}
        </div>
        <div className="mt-4 flex gap-2">
          <Button type="button" variant="ghost" className="flex-1" onClick={onFechar}>Cancelar</Button>
          <Button
            type="button"
            className="flex-1"
            disabled={dividir ? restanteCent !== 0 : faltou}
            onClick={() => {
              if (dividir) {
                const pags = pagamentos
                  .map((p) => ({ forma: p.forma, valor: centavosDaLinha(p.valor) / 100 }))
                  .filter((p) => p.forma && p.valor > 0);
                onConfirmar('', total, pags);
              } else {
                onConfirmar(forma, recebido);
              }
            }}
          >
            Confirmar recebimento
          </Button>
        </div>
      </Card>
    </div>
  );
}

// ---- Modal ⚙️: tipos de delivery + tempos de preparo + retenção do histórico ----
const TIPOS_DELIVERY: { key: string; label: string; desc: string; def: boolean }[] = [
  { key: 'tipoDelivery', label: 'Delivery (entrega)', desc: 'Cliente pede para receber em casa.', def: true },
  { key: 'tipoRetirada', label: 'Retirar na loja', desc: 'Cliente busca o pedido no balcão.', def: false },
  { key: 'tipoLocal', label: 'Consumir no local', desc: 'Para lojas com salão.', def: false },
];
function ConfigModal({ cfg, onToggle, loja, onTipo, pode, onClose }: { cfg: any; onToggle: (patch: any) => void; loja: any; onTipo: (patch: any) => void; pode: boolean; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-t-2xl bg-background p-4 shadow-xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-bold">Configurações do delivery</h3>
          <button type="button" onClick={onClose} className="text-muted-foreground hover:text-foreground" aria-label="Fechar">✕</button>
        </div>

        <div className="mb-3 border-b border-border pb-3">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tipos de delivery</p>
          <p className="mb-2 text-xs text-muted-foreground">O que o cliente pode escolher no cardápio digital.</p>
          <div className="flex flex-col gap-2">
            {TIPOS_DELIVERY.map((t) => (
              <label key={t.key} className={`flex items-center gap-2 text-sm ${pode ? '' : 'opacity-60'}`}>
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  disabled={!pode || !loja}
                  checked={loja && loja[t.key] != null ? !!loja[t.key] : t.def}
                  onChange={(e) => onTipo({ [t.key]: e.target.checked })}
                />
                <span>{t.label}<span className="ml-1 text-xs text-muted-foreground">— {t.desc}</span></span>
              </label>
            ))}
          </div>
        </div>

        <label className="mb-3 flex items-start gap-2 border-b border-border pb-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" disabled={!pode} checked={!!cfg.qrDespacho} onChange={(e) => onToggle({ qrDespacho: e.target.checked })} />
          <span>
            Usar QR no cupom do entregador
            <span className="block text-xs text-muted-foreground">Ligado: o entregador lê o QR do cupom e despacha sozinho. Desligado: ao avançar, você escolhe o entregador na lista.</span>
          </span>
        </label>

        <label className="mb-3 flex items-start gap-2 border-b border-border pb-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" disabled={!pode} checked={cfg.imprimirQrComanda !== false} onChange={(e) => onToggle({ imprimirQrComanda: e.target.checked })} />
          <span>
            Imprimir QR na comanda
            <span className="block text-xs text-muted-foreground">Ligado: a 1ª via do caixa dos pedidos de delivery já sai com o QR de despacho — o entregador escaneia direto da comanda, sem o cupom do entregador separado. (Impressão automática no servidor local.)</span>
          </span>
        </label>

        <label className="mb-3 flex items-start gap-2 border-b border-border pb-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" disabled={!pode} checked={cfg.kdsMapaEntregadores === true} onChange={(e) => onToggle({ kdsMapaEntregadores: e.target.checked })} />
          <span>
            Mostrar o mapa dos entregadores no KDS
            <span className="block text-xs text-muted-foreground">Ligado: o mapa com a posição dos entregadores pode aparecer no KDS no lugar dos pedidos — mandado em Delivery › Mapa ao vivo (&quot;Mostrar num KDS&quot;) ou escolhido no ⚙ da própria tela. É a localização de pessoas — fica registrado quem liga e desliga.</span>
          </span>
        </label>

        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tempos de preparo</p>
        <PrepTempoCard cfg={cfg} podeEditar={pode} onSave={onToggle} />

        <label className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-sm">
          <span className="font-medium">Manter finalizados no histórico por</span>
          <input
            type="number"
            min={1}
            max={240}
            disabled={!pode}
            value={cfg.finalizadoHoras ?? 5}
            onChange={(e) => onToggle({ finalizadoHoras: Number(e.target.value) || 5 })}
            className="h-8 w-16 rounded-md border border-input bg-card px-2 text-sm"
          />
          <span>horas</span>
        </label>

        <div className="mt-4 flex justify-end">
          <Button type="button" size="sm" onClick={onClose}>Fechar</Button>
        </div>
      </div>
    </div>
  );
}

// ---- Editor de tempos de preparo (balcão/delivery min–max + setor) ----
function PrepTempoCard({ cfg, podeEditar, onSave }: { cfg: any; podeEditar: boolean; onSave: (patch: any) => void }) {
  const [editando, setEditando] = useState(false);
  const [bMin, setBMin] = useState('');
  const [bMax, setBMax] = useState('');
  const [dMin, setDMin] = useState('');
  const [dMax, setDMax] = useState('');
  const [setorId, setSetorId] = useState('');
  const [setores, setSetores] = useState<any[]>([]);
  useEffect(() => {
    api.setores().then((r: any) => setSetores(r ?? [])).catch(() => {});
  }, []);
  const setorNome = setores.find((s) => s.id === cfg?.setorId)?.nome;
  function abrir() {
    setBMin(String(cfg?.prepBalcaoMin ?? 15));
    setBMax(String(cfg?.prepBalcaoMax ?? 25));
    setDMin(String(cfg?.prepDeliveryMin ?? 45));
    setDMax(String(cfg?.prepDeliveryMax ?? 55));
    setSetorId(cfg?.setorId ?? '');
    setEditando(true);
  }
  function salvar() {
    onSave({
      prepBalcaoMin: Number(bMin) || 0, prepBalcaoMax: Number(bMax) || 0,
      prepDeliveryMin: Number(dMin) || 0, prepDeliveryMax: Number(dMax) || 0,
      setorId: setorId || null,
    });
    setEditando(false);
  }
  return (
    <div className="rounded-lg border border-border bg-card p-2.5 text-xs">
      {!editando ? (
        <div className="flex flex-wrap items-center gap-2">
          <span><strong>Balcão:</strong> {cfg?.prepBalcaoMin ?? 15} a {cfg?.prepBalcaoMax ?? 25} min</span>
          <span className="text-muted-foreground">·</span>
          <span><strong>Delivery:</strong> {cfg?.prepDeliveryMin ?? 45} a {cfg?.prepDeliveryMax ?? 55} min</span>
          {setorNome && (<><span className="text-muted-foreground">·</span><span><strong>Setor:</strong> {setorNome}</span></>)}
          {podeEditar && <button type="button" className="ml-auto font-semibold text-primary" onClick={abrir}>Editar</button>}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center gap-1"><span className="w-16">Balcão</span>
            <Input value={bMin} onChange={(e) => setBMin(e.target.value)} inputMode="numeric" className="h-7" />
            <span>a</span>
            <Input value={bMax} onChange={(e) => setBMax(e.target.value)} inputMode="numeric" className="h-7" /><span>min</span>
          </div>
          <div className="flex items-center gap-1"><span className="w-16">Delivery</span>
            <Input value={dMin} onChange={(e) => setDMin(e.target.value)} inputMode="numeric" className="h-7" />
            <span>a</span>
            <Input value={dMax} onChange={(e) => setDMax(e.target.value)} inputMode="numeric" className="h-7" /><span>min</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="w-16">Setor</span>
            <select value={setorId} onChange={(e) => setSetorId(e.target.value)} className="h-7 flex-1 rounded-md border border-input bg-card px-2" aria-label="Setor de produção do delivery">
              <option value="">— nenhum —</option>
              {setores.map((s) => (<option key={s.id} value={s.id}>{s.nome}</option>))}
            </select>
          </div>
          <div className="flex gap-1.5">
            <Button type="button" size="sm" variant="ghost" className="flex-1" onClick={() => setEditando(false)}>Cancelar</Button>
            <Button type="button" size="sm" className="flex-1" onClick={salvar}>Salvar</Button>
          </div>
        </div>
      )}
    </div>
  );
}
