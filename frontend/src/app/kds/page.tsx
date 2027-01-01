'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import './kds-tela.css';
import { api, getCategoria, getToken, podePerm, type AparelhoDoKds } from '@/lib/api';
import { lerAbertura, type AberturaDoKds, type AberturaEscolhida } from '@/lib/abertura-do-kds';
import { CODIGOS_DO_KDS, ROTULO_DO_CODIGO, codigosDoKds, configDoCodigo, type CodigoDoKds } from '@/lib/codigos-do-kds';
import { useAberturaDoKds } from '@/components/kds/use-abertura-do-kds';
import { KdsLiberarTela } from '@/components/kds/kds-liberar-tela';
import { rotuloSenha, senhaDoCampo } from '@/lib/senha';
import { connectAsGestor, connectAsDevice, type Socket } from '@/lib/rt';
import { KdsMapaEntregadores } from '@/components/kds/kds-mapa-entregadores';
import { HistoricoKds } from '@/components/kds/historico-kds';
import { HistoricoAvisosKds } from '@/components/kds/historico-avisos-kds';
import { KdsCartaoPedido } from '@/components/kds/kds-cartao-pedido';
import { KdsCartaoItem } from '@/components/kds/kds-cartao-item';
import { KdsLados } from '@/components/kds/kds-lados';
import { KdsResumoItens } from '@/components/kds/kds-resumo-itens';
import { KdsProdutosGaveta } from '@/components/kds/kds-produtos-gaveta';
import { KdsDespacho, type KdsDespachoUi, type QuemLevaNoKds, type ResultadoNoDespacho } from '@/components/kds/kds-despacho';
import { MedidasGuardadas } from '@/components/kds/medidas-guardadas';
import { FotoCertaNoKds } from '@/components/kds/foto-certa-no-kds';
import { PedidoDeMedida } from '@/components/kds/pedido-de-medida';
import { avisoNaTela, useMedidasDoKds } from '@/components/kds/use-medidas-do-kds';
import { kdsPerguntaQuemLeva } from '@/lib/acerto-entregador';
import { ACAO_KDS, TEMAS_KDS, variaveisDoKds, type TemaKds } from '@/lib/kds-tema';
import { fotoDoAviso } from '@/lib/kds-foto-certa';
import { botaoDoAviso, lerRefDoAviso, nomeDoAviso } from '@/lib/kds-medidas';
import { ehPausaDeCancelar } from '@/lib/pausa-de-cancelar';
import { ehPausaDoEndereco } from '@/lib/pausa-do-endereco';
import { ehPausaDoPagamento } from '@/lib/pausa-do-pagamento';
import { criarReleituraAgrupada } from '@/lib/releitura-agrupada';
import {
  AVISOS_DA_TELA,
  COR_STATUS,
  FILTROS_ETAPA,
  acoesDoDespacho,
  avisosDoKds,
  avisosPadrao,
  faixaDaPausa,
  recebeAviso,
  alertaParaEstaTela,
  kdsDestaTela,
  tiposQueRecebe,
  TIPOS_DE_AVISO,
  type AvisosDoKds,
  type CanalPausadoNoKds,
  type TipoDeAviso,
  agruparPorItem,
  amostraDoRelogio,
  melhorAmostra,
  type AmostraDoRelogio,
  cartaoOuPedidoNaTela,
  novosNaTela,
  conciliarPendentes,
  classificarReabertos,
  reabertosConferidos,
  resultadoDoCiente,
  avisoDoFinalizar,
  cartaoVistoNoFinalizar,
  emPartes,
  LIMITE_DO_FINALIZAR,
  somarFinalizar,
  leituraNoLimite,
  avisosDaFilaDoAparelho,
  decidirAvisoAoVivo,
  semOsTiposDesligados,
  efeitoDoCiente,
  efeitoDoCienteDoAviso,
  textoDoCienteDoAviso,
  horaNaLoja,
  cartaoDaSenha,
  cartaoNaTela,
  proximaAcaoNaEstacao,
  pedidoDoDespachoNaTela,
  contarEtapas,
  decidirTecla,
  dividirEmLados,
  escolherAlertaDoRodape,
  filtrarEtapa,
  formaDeUso,
  grupoPedido,
  identPedido,
  ladoDaSenha,
  ordenarAlertas,
  passarUmSegundo,
  pedidoTemItem,
  revisaoDoCartao,
  prioridadeDoRodape,
  rotuloDaPrioridade,
  somarItens,
  textoDaAlteracao,
  textoDoToque,
  travadoAgora,
  type CorStatus,
  type FiltroEtapa,
  type FormaUso,
  type PrioridadeKds,
} from '@/lib/kds-fila';
import {
  agendarReposicao,
  escopoDaFila,
  falhaDaFilaVale,
  filaNaTela,
  novoControleDaFila,
  pedirLeituraDaFila,
  respostaDaFilaVale,
} from '@/lib/kds-tela';

/* eslint-disable @typescript-eslint/no-explicit-any */

// KDS web (superfície de teste do tempo real). Base do futuro app nativo empacotado.
// KDS = informativo + avanço de produção. Consultar/alterar/cancelar é no PDV.
//
// Versão 2 (onda 2 da auditoria do KDS, protótipo aprovado pelo dono em 11/11/2026 — `mockups/regem-kds-cozinha.html`,
// aba 1): legível a 1–2 m e com pouca cor. Cabeçalho compacto (o que é do aparelho foi para o ⚙), cartão neutro com a cor
// do tempo só no selo, faixas claras, rodapé PARADO com "Ciente", um aviso curto a cada toque, "Finalizar todos" num
// diálogo da própria tela e o resumo ao lado a partir de 900 px. Desenho em `kds-tela.css`; as regras puras da fila, em
// `lib/kds-fila.ts` (check:kds).

type Alerta = {
  id: string;
  titulo: string;
  detalhe: string;
  prioridade: PrioridadeKds;
  em: string;
  restanteSeg: number; // tempo que ainda deve ficar no rodapé (só conta enquanto é o mostrado)
  fica?: boolean; // fica até alguém tocar (cancelado, alterado) — não conta o tempo
  ciente?: boolean; // mostra o "Ciente" (o que fica e o urgente que veio do cadastro)
  origem: string; // de onde veio ("Pedido cancelado", "Alertas da loja"…), na lista "N avisos"
  cartaoId?: string; // o pedido alterado: o "Visto" do rodapé é o mesmo do cartão
  // Veio do servidor e está GUARDADO (mig 412): o "Ciente" daqui vai ao servidor e sai das outras telas também.
  servidor?: boolean;
  // O tipo do aviso guardado (loja, farol, gestão…): a tela que deixou de receber o tipo o tira do rodapé (KDS-R1-49).
  tipo?: string;
  // Só o das medidas da cozinha (mig 622): o que ele espera e de qual equipamento, ou comida. Abre o quadro de anotar. E o da foto certa
  // (mig 654): o endereço dela, que só abre no toque.
  ref?: string;
};

// ── Fase C: filtros ricos (aninhados por canal) ──────────────────────────────
// Delivery agrupa a plataforma; Balcão/Salão agrupa origem + plataforma (Totem).
const SUBFILTROS: Record<'delivery' | 'balcao', { key: string; label: string }[]> = {
  delivery: [
    { key: 'todos', label: 'Todos' },
    { key: 'marketplace', label: 'Marketplaces' }, // iFood · 99Food · Keeta
    { key: 'digital', label: 'Cardápios digitais' }, // Anota Aí · Cardápio Web · Regem
  ],
  balcao: [
    { key: 'todos', label: 'Todos' },
    { key: 'pdv', label: 'PDV / Balcão' },
    { key: 'mesa', label: 'Mesas / Comandas' },
    { key: 'totem', label: 'Totens' },
    { key: 'garcom', label: 'Garçom' },
  ],
};
// ── Preferências da tela (por aparelho, no localStorage — UI, não dado de negócio) ──────────
type ViewCfg = {
  escala: number; // tamanho da letra (0.85 .. 1.5)
  agregar: boolean; // agregar itens iguais (soma quantidade) vs. mostrar separados
  uso: '' | FormaUso; // forma de uso; '' = adivinha pelo aparelho (tela de toque → toque)
  dividir: boolean; // a tela em duas metades: senhas pares à esquerda, ímpares à direita (dono, 20/12/2026)
};
const VIEW_PADRAO: ViewCfg = { escala: 1, agregar: false, uso: '', dividir: false };
const TAMANHOS = [0.85, 1, 1.25, 1.5] as const;
// Lê o que estava guardado (ou veio num atalho) e descarta o que não existe mais — as cores escolhidas à mão saíram com a
// tela neutra, e a "cor no cartão inteiro" saiu com a versão 2 ("KDS com muita cor").
function normalizarView(v: any): ViewCfg {
  const esc = Number(v?.escala);
  return {
    escala: esc >= 0.85 && esc <= 1.5 ? esc : 1,
    agregar: v?.agregar === true,
    uso: v?.uso === 'toque' || v?.uso === 'teclado' ? v.uso : '',
    dividir: v?.dividir === true,
  };
}

// Temas do KDS (claro, o padrão, nas cores do Regem; escuro, opção do aparelho): em `lib/kds-tema`, medidos nos dois temas
// pelo check:kds.
const TEMAS: Record<'escuro' | 'claro', TemaKds> = TEMAS_KDS;
const ACAO = ACAO_KDS;
const MONO = 'JetBrains Mono, monospace';
const TITULO = 'Archivo, sans-serif';
// A hora no fuso da LOJA, não no do aparelho (KDS-R1-20).
const hm = (d: Date) => horaNaLoja(d);
// O "agora" que a tela MOSTRA (KDS-R1-20): o relógio do aparelho corrigido pelo do servidor — a mesma hora do resto da tela
// (`nowMs`). Na TV 30 min adiantada, "Fila lida às", "sem conexão desde" e a hora dos avisos daqui saíam adiantados.
const agoraCom = (relogio: { current: AmostraDoRelogio | null }) => new Date(Date.now() + (relogio.current?.desvio ?? 0));
// Quantos avisos guardados a leitura dos pendentes devolve no máximo (o `limit 50` de `AlertaKdsService.pendentes`): a lista
// cheia pode estar cortada, e aí a falta de um aviso não prova que ele levou "Ciente" (KDS-R1-23).
const LIMITE_DOS_PENDENTES = 50;
// Depois do último "Ciente" de uma sequência, a releitura dos pendentes que repõe o rodapé (KDS-R3-05) — uma leitura só:
// `agendarReposicao` em `lib/kds-tela.ts` (o Ciente desta tela e o que chega de outra pelo tempo real — rodada 4).
// O token do KDS físico (`/kds?token=…`): lido na hora, do endereço — o mesmo que o tempo real usa (`connectAsDevice`).
const tokenDoAparelho = (): string | null =>
  typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('token') || null;

// De onde veio o aviso, na lista "N avisos" (pelo tipo que o servidor manda — mig 408).
const ORIGEM_DO_AVISO: Record<string, string> = {
  loja: 'Alertas da loja',
  estoque: 'Estoque da cozinha',
  gestao: 'Aviso de gestão',
  farol: 'Farol',
  pausa: 'Pausa dos canais',
  medida: 'Medidas da cozinha',
};

// O aviso que veio do servidor (`kds:alerta` ao vivo, ou o pendente recuperado — mig 412) → o aviso do rodapé. O urgente
// ganha o "Ciente" (A7): sai antes do tempo com um toque; o "até o Ciente" fica sem contar o tempo.
function alertaDoServidor(a: any): Alerta {
  const prioridade = prioridadeDoRodape(a.prioridade ?? 'alta');
  return {
    id: String(a.id),
    titulo: a.titulo,
    detalhe: a.detalhe ?? '',
    prioridade,
    em: a.em,
    restanteSeg: Number(a.duracaoSeg) > 0 ? Number(a.duracaoSeg) : 60,
    fica: a.fica === true,
    ciente: prioridade === 'danger' || a.fica === true,
    origem: ORIGEM_DO_AVISO[String(a.tipo)] ?? 'Alertas da loja',
    servidor: true,
    tipo: typeof a.tipo === 'string' && a.tipo ? a.tipo : 'loja',
    ref: typeof a.ref === 'string' ? a.ref : undefined,
  };
}

// Os sons (A12): o pedido novo, o aviso e o URGENTE (cancelado, alterado) — antes era o mesmo bipe para tudo.
type Som = 'novo' | 'aviso' | 'urgente';
const TONS: Record<Som, { f: number; ini: number; dur: number }[]> = {
  novo: [{ f: 880, ini: 0, dur: 0.38 }],
  aviso: [{ f: 660, ini: 0, dur: 0.3 }],
  urgente: [
    { f: 988, ini: 0, dur: 0.18 },
    { f: 740, ini: 0.22, dur: 0.18 },
    { f: 988, ini: 0.44, dur: 0.18 },
    { f: 740, ini: 0.66, dur: 0.18 },
  ],
};

export default function KdsPage() {
  const [conectado, setConectado] = useState(false);
  const [temSessao, setTemSessao] = useState<boolean | null>(null);
  const [alertas, setAlertas] = useState<Alerta[]>([]);
  const [pedidos, setPedidos] = useState<any[]>([]);
  // O despacho tem a lista dele (o pedido inteiro, com o andamento): nunca se mistura com a fila de cartões. Com uma lista
  // só, a tela que virava despacho desenhava por um instante os cartões da fila antiga como pedidos — chaves repetidas, e
  // sobrava um cartão "fantasma" (medido na tela de verdade, 21/10/2026).
  const [pedidosDespacho, setPedidosDespacho] = useState<any[]>([]);
  const [dialogoDespacho, setDialogoDespacho] = useState(false); // "… assim mesmo (gestor)" aberto: o teclado é dele
  // `codigos`: os códigos do teclado (mig 599) vêm junto das cores, em toda leitura da fila.
  const [cores, setCores] = useState<{ verdeAteMin: number; amareloAteMin: number; usaPreparo?: boolean; usaEntregue?: boolean; codigos?: unknown }>({
    verdeAteMin: 5,
    amareloAteMin: 10,
  });
  // A última leitura da fila falhou (a tela mostra a faixa) e se alguma leitura já deu certo (só então "nenhum pedido").
  // `escopo`: a estação/canal/setor da leitura que falhou (KDS-R4-07, rodada 4).
  const [falhaFila, setFalhaFila] = useState<{ em: Date; motivo: string; escopo: string } | null>(null);
  const [filaLida, setFilaLida] = useState(false);
  // O ESCOPO da fila que está na memória (KDS-R4-07): a lista só se desenha sob o escopo que a leu — trocar de estação com
  // a 1ª leitura falhando mostrava os cartões da anterior sob o nome da nova. `modoAparelho`: o KDS físico (`?token=`).
  const [escopoLido, setEscopoLido] = useState<string | null>(null);
  const [modoAparelho, setModoAparelho] = useState(false);
  // KDS aberto pela internet numa loja com o servidor ligado (R15): a via da etapa ficaria sem quem imprima.
  const [nuvemComServidor, setNuvemComServidor] = useState(false);
  // KDS pelo token do aparelho (TV box — 17/11/2026, pedido do dono): o nome do cadastro e o IP que o servidor vê, no
  // cabeçalho. Só existe no modo aparelho (a fila do aparelho manda); com pessoa logada fica nulo.
  const [aparelhoInfo, setAparelhoInfo] = useState<AparelhoDoKds | null>(null);
  // Cartões com um toque a caminho do servidor: o segundo toque no mesmo cartão espera (toque duplo não pula etapa).
  const avancandoRef = useRef<Set<string>>(new Set());
  const [avancando, setAvancando] = useState<Set<string>>(() => new Set());
  const [setores, setSetores] = useState<any[]>([]);
  const [setorSel, setSetorSel] = useState('');
  const [kdsList, setKdsList] = useState<any[]>([]); // Fase E — KDS da loja p/ o seletor
  // A lista das telas já veio do servidor ao menos uma vez (antes disso, "não li" ≠ "sem configuração" — V37).
  const [telasLidas, setTelasLidas] = useState(false);
  // Como esta tela abre (mig 547), para o KDS físico: vem junto da fila do aparelho (`undefined` = a fila ainda não voltou).
  const [aberturaDoAparelho, setAberturaDoAparelho] = useState<AberturaDoKds | null | undefined>(undefined);
  // Os tipos de aviso que o KDS físico recebe (KDS-R1-49): vêm junto da fila do aparelho (null = servidor antigo, o padrão).
  const [avisosDoAparelho, setAvisosDoAparelho] = useState<AvisosDoKds | null>(null);
  // Quem está logado é gerente ou presidente: muda as opções configuradas sem pedir senha (lido depois de montar — V35).
  const [souGestor, setSouGestor] = useState(false);
  const [pedindoSenha, setPedindoSenha] = useState(false); // o diálogo "Liberar com a senha do gerente"
  const [produtosAberto, setProdutosAberto] = useState(false); // "Configurar este KDS" (Cozinha em estações)
  const [kdsSel, setKdsSel] = useState(''); // qual KDS este aparelho opera (cadeia)
  const [canal, setCanal] = useState<'balcao' | 'delivery' | 'todos'>('balcao');
  // Fase C — filtros de sub-origem, um por canal (na gaveta ⚙).
  const [subDelivery, setSubDelivery] = useState('todos');
  const [subBalcao, setSubBalcao] = useState('todos');
  // A fila vista POR PEDIDO (um cartão por pedido) ou POR ITEM (um cartão por item, somado).
  const [ver, setVer] = useState<'pedido' | 'item'>('pedido');
  const [etapaSel, setEtapaSel] = useState<FiltroEtapa>('todos');
  // Resumo de itens (painel ao lado) e o item escolhido nele, que destaca os pedidos.
  const [resumoAberto, setResumoAberto] = useState(false);
  const [itemSel, setItemSel] = useState('');
  const [senhaDigitada, setSenhaDigitada] = useState(''); // Fase F — teclado de senha
  const [senhaErro, setSenhaErro] = useState(false);
  const [senhaMsg, setSenhaMsg] = useState<{ texto: string; erro: boolean } | null>(null);
  const [senhaFocada, setSenhaFocada] = useState(false);
  const [mudo, setMudo] = useState(false);
  // O navegador não deixou tocar som sem um toque na tela (política de som automático): a faixa pede o toque.
  const [somBloqueado, setSomBloqueado] = useState(false);
  // Preferências da tela (por aparelho; guardadas no localStorage).
  const [view, setView] = useState<ViewCfg>(VIEW_PADRAO);
  const [telaDeToque, setTelaDeToque] = useState(false); // só para adivinhar a forma de uso
  // A gaveta ⚙ (o que é do aparelho, os avisos desta tela e o histórico), a lista "N avisos" e o diálogo do "Finalizar todos".
  const [gaveta, setGaveta] = useState<null | 'tela' | 'avisos' | 'historico'>(null);
  // Na aba "Histórico": os avisos que foram ao rodapé (mig 412) ou as ações de quem mexeu na tela.
  const [histVer, setHistVer] = useState<'avisos' | 'acoes'>('avisos');
  // A aba "Avisos": o rascunho do que esta tela recebe (salvo no servidor, mig 408) e o estado do "Salvar".
  const [rascunhoAvisos, setRascunhoAvisos] = useState<AvisosDoKds | null>(null);
  const [salvandoAvisos, setSalvandoAvisos] = useState(false);
  const [erroAvisos, setErroAvisos] = useState('');
  // A faixa da pausa dos canais (onda 2): os pausados agora na loja e o aviso antes de reabrir.
  const [pausas, setPausas] = useState<{ canais: CanalPausadoNoKds[]; avisoMinutos: number }>({ canais: [], avisoMinutos: 5 });
  const [pausasLidas, setPausasLidas] = useState(0); // o número da última leitura das pausas que voltou (KDS-R1-22)
  const [listaAberta, setListaAberta] = useState(false);
  const [dialogoFinalizar, setDialogoFinalizar] = useState(false);
  // O aviso curto depois de cada toque (L13).
  const [toque, setToque] = useState<{ texto: string; erro: boolean; n: number } | null>(null);
  const toqueTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // O que ESTA tela mostra (por aparelho): os pedidos (padrão) ou o mapa dos entregadores —
  // o mapa só se o gestor ligou a chave da loja (mig 293, Delivery → Configurações).
  const [tela, setTela] = useState<'pedidos' | 'mapa'>('pedidos');
  const [mapaHabilitado, setMapaHabilitado] = useState<boolean | null>(null);
  const cfgBtRef = useRef<HTMLButtonElement | null>(null);
  const histBtRef = useRef<HTMLButtonElement | null>(null);
  const fimBtRef = useRef<HTMLButtonElement | null>(null);
  const maisBtRef = useRef<HTMLButtonElement | null>(null);
  const gavetaFecharRef = useRef<HTMLButtonElement | null>(null);
  const dialogoNaoRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    try {
      const s = localStorage.getItem('kds-view');
      if (s) setView(normalizarView(JSON.parse(s)));
      if (localStorage.getItem('kds-tela') === 'mapa') setTela('mapa');
      if (localStorage.getItem('kds-ver') === 'item') setVer('item');
      // Resumo: aberto por padrão em tela larga; a escolha do aparelho vale sobre o padrão.
      const r = localStorage.getItem('kds-resumo');
      setResumoAberto(r ? r === '1' : window.innerWidth >= 1280);
      setTelaDeToque(window.matchMedia?.('(pointer: coarse)').matches === true);
    } catch { /* ignora */ }
  }, []);
  function escolherTela(t: 'pedidos' | 'mapa') {
    setTela(t);
    try { localStorage.setItem('kds-tela', t); } catch { /* ignora */ }
  }
  function escolherVer(v: 'pedido' | 'item') {
    setVer(v);
    try { localStorage.setItem('kds-ver', v); } catch { /* ignora */ }
  }
  function abrirResumo(aberto: boolean) {
    setResumoAberto(aberto);
    if (!aberto) setItemSel('');
    try { localStorage.setItem('kds-resumo', aberto ? '1' : '0'); } catch { /* ignora */ }
  }
  // O gestor desligou a chave com a tela no mapa: volta aos pedidos (sem apagar a escolha —
  // se ligarem de novo, a tela volta sozinha ao mapa na próxima abertura).
  const mapaDesligado = useCallback(() => setMapaHabilitado(false), []);
  // O painel do Delivery mandou ESTE KDS mostrar o mapa (entrega 5, mig 338): vale sobre a escolha do aparelho, e o ⚙ diz
  // de onde veio. Tirado do KDS no painel, a tela volta aos pedidos (também se o aparelho tinha escolhido o mapa).
  const mapaDoPainel = !!kdsSel && kdsList.some((k) => k.id === kdsSel && k.mapa === true);
  const mostrarMapa = (tela === 'mapa' || mapaDoPainel) && mapaHabilitado === true;
  const mapaDoPainelAntes = useRef(false);
  useEffect(() => {
    if (mapaDoPainelAntes.current && !mapaDoPainel) {
      setTela('pedidos');
      try { localStorage.setItem('kds-tela', 'pedidos'); } catch { /* ignora */ }
    }
    mapaDoPainelAntes.current = mapaDoPainel;
  }, [mapaDoPainel]);
  // Marcado pelo painel com a chave da loja desligada: confere a chave de novo a cada 30 s — ligada, a tela troca sozinha.
  useEffect(() => {
    if (!mapaDoPainel || mapaHabilitado === true) return;
    const conferir = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      api.entregadoresAoVivoKds()
        .then((r: any) => setMapaHabilitado(r?.habilitado === true))
        .catch(() => { /* mantém */ });
    };
    conferir();
    const t = setInterval(conferir, 30000);
    return () => clearInterval(t);
  }, [mapaDoPainel, mapaHabilitado]);
  function setViewCfg(patch: Partial<ViewCfg>) {
    setView((v) => {
      const novo = { ...v, ...patch };
      try { localStorage.setItem('kds-view', JSON.stringify(novo)); } catch { /* ignora */ }
      return novo;
    });
  }
  const esc = view.escala; // tamanho da letra
  // Forma de uso: TECLADO (o campo da senha é o dono do foco) ou TOQUE (nada depende do foco).
  const uso = formaDeUso(view.uso, telaDeToque);
  const [pedirTelaCheia, setPedirTelaCheia] = useState(false);
  // Tema do KDS (preferência do aparelho — UI, não dado de negócio). CLARO por padrão.
  const [claro, setClaro] = useState(true);
  // Armazenamento bloqueado (janela privada, dados limpos) não quebra a tela (auditoria do KDS, 11/11/2026): fica no claro.
  useEffect(() => {
    try {
      setClaro(localStorage.getItem('kds-tema') !== 'escuro');
    } catch {
      /* sem armazenamento: o padrão (claro) */
    }
  }, []);
  const T = claro ? TEMAS.claro : TEMAS.escuro;
  function escolherTema(novoClaro: boolean) {
    setClaro(novoClaro);
    try {
      localStorage.setItem('kds-tema', novoClaro ? 'claro' : 'escuro');
    } catch {
      /* sem armazenamento: vale só nesta sessão */
    }
  }
  // null no SSR/1ª render → evita hydration mismatch do relógio (server ≠ client).
  const [now, setNow] = useState<Date | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const mudoRef = useRef(mudo);
  mudoRef.current = mudo;
  const pedidosRef = useRef<any[]>([]); // a lista desta tela (cartões ou, no despacho, pedidos) — atribuída abaixo
  // As leituras da fila (KDS-R1-41): a resposta entra se é mais nova que a última APLICADA no mesmo escopo; trocar de escopo
  // ou de credencial é uma barreira (`lib/kds-tela.ts`).
  const filaCtl = useRef(novoControleDaFila());
  const setorRef = useRef(setorSel);
  setorRef.current = setorSel;
  const canalRef = useRef(canal);
  canalRef.current = canal;
  // Sub-filtro de origem em uso (o mesmo que filtra a tela, mais abaixo): o som e o alerta só valem para o que se vê.
  const subAtivoRef = useRef('todos');
  subAtivoRef.current = canal === 'delivery' ? subDelivery : canal === 'balcao' ? subBalcao : 'todos';
  const kdsRef = useRef(kdsSel);
  kdsRef.current = kdsSel;
  // KDS físico pelo token do aparelho: QUAL KDS ele é vem na fila (`aparelho.id`, KDS-R1-11) — os alertas são filtrados
  // por ele (antes a TV box não sabia e tocava o aviso cadastrado só para outra estação).
  const kdsAparelhoRef = useRef<string | null>(null);
  // O KDS físico já sabe qual KDS é (a 1ª leitura da fila voltou)? Até lá, o alerta DIRECIONADO espera aqui (KDS-R1-11).
  const aparelhoIdentificadoRef = useRef(false);
  const alertasEsperandoRef = useRef<any[]>([]);
  const receberAlertaRef = useRef<((a: any) => void) | null>(null);
  const despachoRef = useRef(false); // este aparelho é o KDS de despacho (Cozinha em estações, entrega 2)
  // O relógio do SERVIDOR (KDS-R1-20): a fila devolve `agora`; a tela corrige o próprio relógio pela melhor amostra (a TV
  // adiantada marcava o agendado como atrasado). O desvio entra em toda conta de tempo do cartão (`nowMs`, as travas).
  const relogioRef = useRef<AmostraDoRelogio | null>(null);
  // Os pedidos NOVOS que o tempo real anunciou e ainda não apareceram (KDS-R1-24): qualquer leitura boa que os traga apita.
  const novosEsperadosRef = useRef<Map<string, number>>(new Map());
  // Os avisos guardados (KDS-R1-23): quando cada um chegou aqui e os que esta tela já soube que levaram "Ciente".
  const pendentesSeq = useRef(0);
  // A última leitura dos pendentes veio CHEIA (o limite do servidor): pode haver mais guardados (KDS-R3-05).
  const pendentesNoLimiteRef = useRef(false);
  const reposicaoRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (reposicaoRef.current) clearTimeout(reposicaoRef.current);
    },
    [],
  );
  const chegouEmRef = useRef<Map<string, number>>(new Map());
  const confirmadosRef = useRef<Map<string, number>>(new Map());
  const marcarConfirmado = useCallback((id: string) => {
    const agora = Date.now();
    confirmadosRef.current.set(id, agora);
    for (const [k, em] of confirmadosRef.current) if (agora - em > 12 * 3600_000) confirmadosRef.current.delete(k); // a janela dos avisos
  }, []);
  // Os avisos que esta tela recebe (mig 408) — os ouvintes do tempo real leem pela ref (atribuída abaixo, com o KDS).
  const avisosRef = useRef<AvisosDoKds>(avisosPadrao(null));
  const usoRef = useRef(uso);
  usoRef.current = uso;
  const senhaRef = useRef<HTMLInputElement | null>(null); // Fase F — campo de senha (foco)
  const senhaDigitadaRef = useRef('');
  senhaDigitadaRef.current = senhaDigitada;
  const senhaMsgTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // O aviso curto depois de cada toque: some sozinho; o de erro fica um pouco mais.
  const mostrarToque = useCallback((texto: string, erro = false) => {
    if (toqueTimer.current) clearTimeout(toqueTimer.current);
    setToque((t) => ({ texto, erro, n: (t?.n ?? 0) + 1 }));
    toqueTimer.current = setTimeout(() => setToque(null), erro ? 6000 : 3200);
  }, []);
  useEffect(() => () => { if (toqueTimer.current) clearTimeout(toqueTimer.current); }, []);

  // UM contexto de áudio para a tela inteira (auditoria do KDS, 11/11/2026): antes cada bipe criava um e nunca fechava —
  // num turno de 8 h eram centenas abertos (o navegador limita e o som parava). Se o navegador o suspendeu (aba em
  // segundo plano, economia de energia, ou a página abriu sem nenhum toque), retoma antes de tocar; sem conseguir, a
  // faixa "Som pausado pelo navegador" pede um toque.
  const audioRef = useRef<AudioContext | null>(null);
  const contextoDeAudio = useCallback((): AudioContext | null => {
    try {
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AC) return null;
      if (!audioRef.current || audioRef.current.state === 'closed') audioRef.current = new AC();
      return audioRef.current;
    } catch {
      return null;
    }
  }, []);
  const liberarSom = useCallback(() => {
    const ctx = contextoDeAudio();
    if (!ctx) return;
    void ctx
      .resume()
      .then(() => setSomBloqueado(ctx.state !== 'running'))
      .catch(() => undefined);
  }, [contextoDeAudio]);
  useEffect(() => {
    const ctx = contextoDeAudio();
    if (ctx?.state === 'suspended') setSomBloqueado(true);
    // O primeiro toque (ou tecla) em qualquer lugar libera o som.
    const primeiro = () => liberarSom();
    window.addEventListener('pointerdown', primeiro, { once: true });
    window.addEventListener('keydown', primeiro, { once: true });
    return () => {
      window.removeEventListener('pointerdown', primeiro);
      window.removeEventListener('keydown', primeiro);
      void audioRef.current?.close().catch(() => undefined);
      audioRef.current = null;
    };
  }, [contextoDeAudio, liberarSom]);
  const bip = useCallback(
    (som: Som = 'novo') => {
      if (mudoRef.current) return;
      try {
        const ctx = contextoDeAudio();
        if (!ctx) return;
        if (ctx.state === 'suspended') {
          // A retomada é assíncrona: se em pouco tempo o som não voltou, o navegador está esperando um toque.
          void ctx.resume().then(() => setSomBloqueado(ctx.state !== 'running')).catch(() => undefined);
          setTimeout(() => {
            if (ctx.state === 'suspended') setSomBloqueado(true);
          }, 400);
        }
        const forte = som === 'urgente' ? 0.32 : 0.26;
        for (const t of TONS[som]) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = som === 'urgente' ? 'square' : 'sine';
          osc.frequency.value = t.f;
          const ini = ctx.currentTime + t.ini;
          gain.gain.setValueAtTime(0.0001, ini);
          gain.gain.exponentialRampToValueAtTime(som === 'urgente' ? forte / 2 : forte, ini + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, ini + t.dur);
          osc.connect(gain).connect(ctx.destination);
          osc.start(ini);
          osc.stop(ini + t.dur + 0.02);
        }
      } catch {
        /* áudio indisponível — ignora */
      }
    },
    [contextoDeAudio],
  );

  // "Cheguei" na retirada (mig 354): o cartão desta tela ganhou a chegada do cliente (ou ele avisou de novo) entre uma
  // leitura e outra → aviso no rodapé + som. Montado aqui, na tela (como o do cancelamento): vale na nuvem e no servidor
  // da loja, onde a chegada desce pelo sync sem evento. A primeira leitura é a base (não avisa o que já estava lá).
  const chegadasVistas = useRef<Map<string, string> | null>(null);
  const avisarChegadas = useCallback(
    (lista: any[]) => {
      const base = chegadasVistas.current === null;
      const mapa = chegadasVistas.current ?? new Map<string, string>();
      const novos: any[] = [];
      for (const p of lista) {
        const c = p?.chegada;
        if (!c || !p.comandaId || p.situacao === 'cancelado' || p.status === 'cancelado') continue;
        const aviso = String(c.deNovoEm ?? c.chegouEm);
        if (mapa.get(p.comandaId) !== aviso) {
          if (!base) novos.push(p);
          mapa.set(p.comandaId, aviso);
        }
      }
      chegadasVistas.current = mapa;
      // A tela que não recebe "Cliente chegou" (a de preparo, por padrão — mig 408) só anota que viu: a etiqueta segue no
      // cartão, sem aviso nem som.
      if (!novos.length || !recebeAviso(avisosRef.current, 'chegou')) return;
      const ondeTxt = (c: any) =>
        c?.onde === 'balcao' ? `No balcão${c.obs ? ` · ${c.obs}` : ''}` : c?.onde === 'porta' ? `Na porta${c.obs ? `: ${c.obs}` : ''}` : c?.obs ?? 'Para retirar';
      const em = agoraCom(relogioRef).toISOString();
      setAlertas((prev) => [
        ...novos.map((p) => ({
          id: `cheg-${p.comandaId}`,
          titulo: `🙋 Cliente chegou — ${identPedido(p)}`,
          detalhe: ondeTxt(p.chegada),
          prioridade: 'alta' as const,
          em,
          restanteSeg: 30,
          origem: 'Cliente chegou (retirada)',
        })),
        ...prev.filter((x) => !novos.some((p) => x.id === `cheg-${p.comandaId}`)),
      ]);
      bip('aviso');
    },
    [bip],
  );

  // PEDIDO ALTERADO (mig 362): o cartão desta tela ganhou uma alteração que a cozinha ainda não viu → aviso no rodapé e
  // som. Pela leitura da fila (como o "Cheguei"): vale na nuvem e no servidor da loja, onde a mudança desce pelo sync. A
  // primeira leitura é a base — o som que repete até o "Visto" cobre o que já estava lá. Fica no rodapé até o "Visto".
  const alteracoesVistas = useRef<Map<string, string> | null>(null);
  const avisarAlteracoes = useCallback(
    (lista: any[]) => {
      const base = alteracoesVistas.current === null;
      const mapa = alteracoesVistas.current ?? new Map<string, string>();
      const novos: any[] = [];
      for (const p of lista) {
        if (!p?.alteracaoNaoVista || p.status === 'cancelado' || !p.alteradoEm) continue;
        if (!cartaoNaTela(lista, p.id, canalRef.current, subAtivoRef.current)) continue;
        const em = String(p.alteradoEm);
        if (mapa.get(p.id) !== em) {
          if (!base) novos.push(p);
          mapa.set(p.id, em);
        }
      }
      alteracoesVistas.current = mapa;
      if (!novos.length) return;
      const em = agoraCom(relogioRef).toISOString();
      setAlertas((prev) => [
        ...novos.map((p) => ({
          id: `alt-${p.id}`,
          titulo: `! Pedido alterado — ${identPedido(p)}`,
          detalhe: textoDaAlteracao(p),
          prioridade: 'danger' as const,
          em,
          restanteSeg: 60,
          fica: true,
          origem: 'Pedido alterado',
          cartaoId: p.id,
        })),
        ...prev.filter((x) => !novos.some((p) => x.id === `alt-${p.id}`)),
      ]);
      bip('urgente');
    },
    [bip],
  );

  // CLIENTE ALTERANDO (mig 517, TR-6): o pedido desta tela que o cliente está mudando pelo WhatsApp → o rodapé "Pausado" e
  // o som UMA vez (não repete). O rodapé sai sozinho quando a trava acaba (confirmou, desistiu, venceu, liberado). Pela
  // leitura da fila, como o "Pedido alterado": vale na nuvem e no servidor da loja, onde a trava desce pelo sync.
  const travasVistas = useRef<Map<string, string> | null>(null);
  const avisarTravas = useCallback(
    (lista: any[]) => {
      const agora = Date.now() + (relogioRef.current?.desvio ?? 0); // o relógio do servidor (KDS-R1-20)
      const base = travasVistas.current === null;
      const mapa = travasVistas.current ?? new Map<string, string>();
      const ativas = new Set<string>();
      const novos: any[] = [];
      for (const p of lista) {
        if (!travadoAgora(p, agora)) continue;
        if (!despachoRef.current && !cartaoNaTela(lista, p.id, canalRef.current, subAtivoRef.current)) continue;
        ativas.add(`trava-${p.id}`);
        if (mapa.get(p.id) !== String(p.travadoAte)) {
          if (!base) novos.push(p);
          mapa.set(p.id, String(p.travadoAte));
        }
      }
      travasVistas.current = mapa;
      const em = agoraCom(relogioRef).toISOString();
      setAlertas((prev) => {
        const sem = prev.filter((x) => !String(x.id).startsWith('trava-') || ativas.has(String(x.id)));
        const ja = new Set(sem.map((x) => String(x.id)));
        const entram = lista
          .filter((p) => ativas.has(`trava-${p.id}`) && !ja.has(`trava-${p.id}`))
          .map((p) => ({
            id: `trava-${p.id}`,
            // C12: a pausa do cancelamento pedido pelo cliente — sem a hora (o prazo dela é técnico).
            ...(ehPausaDeCancelar(p.travaQuer)
              ? { titulo: `⏸ Cliente quer cancelar — ${identPedido(p)}`, detalhe: 'segure o pedido: a equipe está vendo com o cliente' }
              : ehPausaDoEndereco(p.travaQuer)
                ? { titulo: `⏸ Conferir o endereço — ${identPedido(p)}`, detalhe: `até ${hm(new Date(p.travadoAte))} · parece fora da área — segure o pedido` }
                : ehPausaDoPagamento(p.travaQuer)
                  ? { titulo: `⏸ Cliente pagando no Pix — ${identPedido(p)}`, detalhe: `até ${hm(new Date(p.travadoAte))} · não despache até o pagamento cair` }
                  : {
                      titulo: `⏸ Cliente alterando — ${identPedido(p)}`,
                      detalhe: `até ${hm(new Date(p.travadoAte))}${p.travaQuer ? ` · ${p.travaQuer}` : ''} — segure o pedido`,
                    }),
            prioridade: 'alta' as const,
            em,
            restanteSeg: 60,
            fica: true,
            origem: 'Pausado',
            cartaoId: p.id,
          }));
        return entram.length || sem.length !== prev.length ? [...entram, ...sem] : prev;
      });
      if (novos.length) bip('aviso');
    },
    [bip],
  );

  // Devolve a fila nova (ou null se falhou) — o som de pedido novo confere se o cartão entrou NESTA tela.
  // O urgente que ainda espera o "Ciente" (mig 412): a tela recarregada, ou que ficou sem conexão, recupera do servidor —
  // antes ele se perdia. Só os tipos que esta tela recebe e os que são para este KDS; o que já está no rodapé não repete.
  // Rota ausente (servidor da loja antes do `.zip`): segue só com o que chega ao vivo. O KDS físico (só o token do
  // aparelho) recupera pela rota do APARELHO (KDS-R2-07-b): antes ele saía aqui e a TV box que ficou sem conexão perdia o
  // urgente guardado.
  const recuperarPendentes = useCallback(async () => {
    const aparelho = getToken() ? null : tokenDoAparelho();
    if (!getToken() && !aparelho) return;
    // KDS-R1-49: o KDS físico só sabe os TIPOS que recebe quando a 1ª leitura da fila volta — antes disso pedia os do padrão
    // (o do Farol vinha numa estação que não o recebe; o de Gestão, ligado nela, não). A 1ª leitura chama esta de novo.
    if (aparelho && !aparelhoIdentificadoRef.current) return;
    // KDS-R1-23: só a leitura mais nova vale, e ela CONCILIA o rodapé (`conciliarPendentes`): o aviso que levou "Ciente"
    // noutra tela sai, e a leitura antiga que volta depois do evento do Ciente não o traz de volta.
    const seq = ++pendentesSeq.current;
    const inicioMs = Date.now();
    try {
      // KDS-R2-07: o servidor filtra por este KDS e pelos tipos desta tela ANTES do limite (os 50 de outra estação não
      // escondem mais o urgente desta); o filtro daqui fica de segurança (servidor antigo, sem o filtro).
      const kds = kdsDestaTela(kdsRef.current, kdsAparelhoRef.current);
      const r: any = aparelho
        ? await api.kdsAparelhoAvisosPendentes(aparelho, tiposQueRecebe(avisosRef.current))
        : await api.kdsAvisosPendentes({ kds, tipos: tiposQueRecebe(avisosRef.current) });
      if (seq !== pendentesSeq.current) return;
      const lista: any[] = Array.isArray(r) ? r : [];
      pendentesNoLimiteRef.current = leituraNoLimite(lista.length, LIMITE_DOS_PENDENTES);
      const doServidor = lista
        .filter((a) => recebeAviso(avisosRef.current, a.tipo ?? 'loja') && alertaParaEstaTela(a, kds))
        .map(alertaDoServidor);
      const agora = Date.now();
      for (const a of doServidor) if (!chegouEmRef.current.has(a.id)) chegouEmRef.current.set(a.id, agora);
      // O pedido de medida que saiu sem resposta volta com o mesmo id quando volta a valer (as medidas religadas, o equipamento
      // de volta ao uso): a marca de "resolvido" de antes desta leitura não o esconde.
      for (const a of doServidor) if (a.tipo === 'medida' && (confirmadosRef.current.get(a.id) ?? inicioMs) < inicioMs) confirmadosRef.current.delete(a.id);
      setAlertas((prev) =>
        conciliarPendentes(prev, doServidor, {
          inicioMs,
          chegouEm: chegouEmRef.current,
          confirmados: new Set(confirmadosRef.current.keys()),
          completa: lista.length < LIMITE_DOS_PENDENTES,
        }),
      );
    } catch {
      /* segue com o ao vivo */
    }
  }, []);

  // Um "Ciente" abriu lugar numa leitura CHEIA dos pendentes (51 guardados, 50 lidos): relê UMA vez depois da sequência de
  // toques e o 51º aparece. Vale para o Ciente desta tela e para o que chega de OUTRA tela pelo tempo real (rodada 4,
  // KDS-R3-05: 50 Cientes vindos da outra tela tiravam todos daqui e nenhuma releitura era feita).
  const reporPendentes = useCallback(() => {
    reposicaoRef.current = agendarReposicao(pendentesNoLimiteRef.current, reposicaoRef.current, {
      agendar: (fn, ms) =>
        setTimeout(() => {
          reposicaoRef.current = null;
          fn();
        }, ms),
      cancelar: (h) => clearTimeout(h),
      reler: () => void recuperarPendentes(),
    });
  }, [recuperarPendentes]);

  const carregarFila = useCallback(async (): Promise<any[] | null> => {
    // O KDS físico (`?token=`, TV box da cozinha — 16/11/2026) lê pela rota do APARELHO: a empresa, a loja e o KDS saem do
    // token no servidor. Antes a fila exigia pessoa logada e a tela com o token ficava "online" e vazia para sempre.
    const aparelho = getToken() ? null : tokenDoAparelho();
    if (!getToken() && !aparelho) return null;
    const despacho = !aparelho && despachoRef.current && !!kdsRef.current;
    // De QUAL escopo é esta leitura (KDS-R4-07): o mesmo cálculo que a tela usa para decidir se a lista vale.
    const escopo = escopoDaFila({ aparelho: !!aparelho, despacho, kds: kdsRef.current, setor: setorRef.current, canal: canalRef.current });
    // KDS-R1-41: o número desta leitura; o escopo e a credencial dela formam a barreira (outra estação, outro canal, outro
    // token: as leituras de antes não pintam mais nada, nem o erro).
    const seq = pedirLeituraDaFila(filaCtl.current, `${escopo}#${aparelho ? `aparelho:${aparelho}` : 'sessao'}`);
    try {
      const enviadoEm = Date.now();
      // O despacho lê o pedido inteiro, com o andamento de cada estação; os outros KDS, os cartões deles.
      const r: any = aparelho
        ? await api.kdsAparelhoFila(aparelho, canalRef.current)
        : despacho
          ? await api.kdsDespacho(kdsRef.current, canalRef.current)
          : await api.producaoFila(setorRef.current || undefined, undefined, canalRef.current, kdsRef.current || undefined);
      // O relógio do servidor (KDS-R1-20): a amostra desta ida e volta, se for melhor que a guardada.
      relogioRef.current = melhorAmostra(relogioRef.current, amostraDoRelogio(r?.agora, enviadoEm, Date.now()));
      // A tela já mostra uma resposta mais nova (esta chegou atrasada) ou a estação/canal/credencial mudou depois que esta
      // leitura saiu: não vale — senão a fila de antes cobria a de agora. Uma leitura mais nova ainda EM VOO não impede esta
      // de entrar (KDS-R1-41: com um aviso atrás do outro, toda resposta tinha uma mais nova em voo e nenhuma pintava).
      if (!respostaDaFilaVale(filaCtl.current, seq)) return null;
      const lista = r.pedidos ?? [];
      if (despacho) setPedidosDespacho(lista);
      else setPedidos(lista);
      setEscopoLido(escopo);
      // Sem os códigos do teclado nesta resposta (a leitura deles falhou), ficam os últimos que vieram — V37.
      if (r.cores) setCores((antes) => ({ ...r.cores, codigos: r.cores.codigos ?? antes.codigos }));
      setNuvemComServidor(r?.nuvemComServidor === true);
      if (aparelho) {
        const a = r?.aparelho;
        if (typeof a?.id === 'string' && a.id) kdsAparelhoRef.current = a.id; // qual KDS é este aparelho (KDS-R1-11)
        // Como esta tela abre (mig 547): o servidor manda junto da fila (ausente = servidor de loja ainda sem a função).
        const ab = lerAbertura(null, a?.abertura);
        setAberturaDoAparelho((antes) => (antes !== undefined && JSON.stringify(antes) === JSON.stringify(ab) ? antes : ab));
        // Os tipos de aviso DESTE KDS (KDS-R1-49), os mesmos da pessoa logada nesta estação: valem já (na ref, antes de soltar
        // os avisos que esperavam) e no próximo desenho. Servidor antigo (sem o campo): o padrão, como antes.
        const avisosLidos = avisosDaFilaDoAparelho(a?.avisos);
        const tiposAgora = avisosLidos ?? avisosPadrao(null);
        const primeira = !aparelhoIdentificadoRef.current;
        const tiposMudaram = JSON.stringify(tiposAgora) !== JSON.stringify(avisosRef.current);
        avisosRef.current = tiposAgora;
        setAvisosDoAparelho((antes) => (JSON.stringify(antes) === JSON.stringify(avisosLidos) ? antes : avisosLidos));
        // A 1ª leitura voltou: os avisos que chegaram antes dela seguem agora a regra de sempre, com os tipos desta estação.
        if (primeira) {
          aparelhoIdentificadoRef.current = true;
          const esperando = alertasEsperandoRef.current;
          alertasEsperandoRef.current = [];
          for (const x of esperando) receberAlertaRef.current?.(x);
        }
        // Soube os tipos agora, ou a estação foi reconfigurada (`kds:telas` relê a fila): o rodapé larga o tipo que esta tela
        // não recebe mais e os pendentes são lidos de novo com os tipos de agora.
        if (primeira || tiposMudaram) {
          setAlertas((prev) => semOsTiposDesligados(prev, tiposAgora));
          void recuperarPendentes();
        }
        const novo: AparelhoDoKds | null =
          a && typeof a.nome === 'string' ? { nome: a.nome, ip: typeof a.ip === 'string' && a.ip ? a.ip : null } : null;
        setAparelhoInfo((antes) => (antes?.nome === novo?.nome && antes?.ip === novo?.ip ? antes : novo));
      }
      avisarChegadas(lista);
      if (!despacho) avisarAlteracoes(lista);
      avisarTravas(lista);
      // O pedido NOVO anunciado pelo tempo real apita na leitura que o trouxer — esta ou outra que chegou na frente
      // (KDS-R1-24: a leitura do aviso era descartada e o cartão aparecia mudo).
      if (novosEsperadosRef.current.size) {
        const { tocar, restam } = novosNaTela(
          novosEsperadosRef.current,
          lista,
          (l, id) => cartaoOuPedidoNaTela(l, id, despachoRef.current, canalRef.current, subAtivoRef.current),
          Date.now(),
        );
        novosEsperadosRef.current = restam;
        if (tocar.length) bip('novo');
      }
      setFalhaFila(null);
      setFilaLida(true);
      return lista;
    } catch (e: any) {
      // Mantém a fila atual, mas a cozinha FICA SABENDO que ela pode estar velha (erro, limite de chamadas, módulo
      // desligado, rede): antes a falha sumia e a tela vazia dizia "Nenhum pedido" com o "online" aceso (auditoria do
      // KDS, 11/11/2026; V37: a tela separa "vazio" de "não li"). A releitura de 30 s tenta de novo.
      // A falha de uma leitura mais velha que a lista na tela, ou de antes de trocar a estação/credencial, não vale (KDS-R1-41).
      if (falhaDaFilaVale(filaCtl.current, seq)) setFalhaFila({ em: agoraCom(relogioRef), motivo: String(e?.message ?? '').slice(0, 120), escopo });
      return null;
    }
  }, [avisarChegadas, avisarAlteracoes, avisarTravas, bip, recuperarPendentes]);

  // A chave da leitura da fila de AGORA — o escopo + a credencial, a MESMA conta do `carregarFila` para a barreira do
  // KDS-R1-41 (o `check:leituras-da-tela` compara as duas): agrupa as releituras dos eventos de cartão por estação e sessão
  // (DES-R1-05).
  const chaveDaFilaAgora = useCallback(() => {
    const aparelho = getToken() ? null : tokenDoAparelho();
    const despacho = !aparelho && despachoRef.current && !!kdsRef.current;
    const escopo = escopoDaFila({ aparelho: !!aparelho, despacho, kds: kdsRef.current, setor: setorRef.current, canal: canalRef.current });
    return `${escopo}#${aparelho ? `aparelho:${aparelho}` : 'sessao'}`;
  }, []);

  useEffect(() => {
    setNow(new Date()); // só no cliente
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // A FAIXA DA PAUSA (onda 2 da auditoria do KDS — "incluir o status das lojas de delivery pausadas nos alertas"): os
  // canais pausados agora na loja. Relida a cada 30 s, no aviso do servidor (`kds:pausa`) e quando o contador de um canal
  // chega ao fim. Só a resposta da leitura mais nova vale (V64); a falha mantém a faixa como estava (servidor antigo sem a
  // rota: a faixa só não aparece).
  const pausasSeq = useRef(0);
  const relerPausas = useCallback(() => {
    if (!getToken()) return;
    const seq = ++pausasSeq.current;
    api
      .kdsPausas()
      .then((r) => {
        if (seq !== pausasSeq.current) return;
        const novo = {
          canais: Array.isArray(r?.canais) ? r.canais : [],
          avisoMinutos: Number(r?.avisoMinutos) >= 0 ? Number(r.avisoMinutos) : 5,
        };
        setPausas((antes) => (JSON.stringify(antes) === JSON.stringify(novo) ? antes : novo));
        setPausasLidas(seq); // a leitura `seq` do servidor chegou: o "reabriu" que esperava por ela é conferido (KDS-R1-22)
      })
      .catch(() => {
        /* mantém a faixa */
      });
  }, []);
  const relerPausasRef = useRef(relerPausas);
  relerPausasRef.current = relerPausas;

  // Fase E — KDS da loja (p/ o seletor de cadeia). Pela lista das telas de KDS (quem tem o módulo vê): a de equipamentos
  // pede gerente, e o aparelho da cozinha ficava sem escolher qual KDS é. Relida a cada 30 s e no aviso do painel
  // (`kds:telas`): o mapa mandado pelo Delivery (entrega 5) chega sem recarregar — do painel na nuvem para o servidor da
  // loja, pelo sync. Só a resposta da leitura mais nova vale (V64); lista igual não troca o estado.
  const telasSeq = useRef(0);
  const relerTelas = useCallback(() => {
    if (!getToken()) return;
    const seq = ++telasSeq.current;
    api.kdsTelas()
      .then((telas: any) => {
        if (seq !== telasSeq.current) return;
        const nova = Array.isArray(telas) ? telas : [];
        setKdsList((antes) => (JSON.stringify(antes) === JSON.stringify(nova) ? antes : nova));
        setTelasLidas(true);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    const t = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      relerTelas();
      relerPausas();
    }, 30000);
    return () => clearInterval(t);
  }, [relerTelas, relerPausas]);

  useEffect(() => {
    if (getToken()) {
      api.setores().then(setSetores).catch(() => {});
      api.entregadoresAoVivoKds()
        .then((r: any) => setMapaHabilitado(r?.habilitado === true))
        .catch(() => setMapaHabilitado(false));
      relerTelas();
      relerPausas();
      // Restaura a última escolha de "Este KDS" e do canal.
      try {
        const s = localStorage.getItem('kds-equip');
        if (s) setKdsSel(s);
        const c = localStorage.getItem('kds-canal');
        if (c === 'balcao' || c === 'delivery' || c === 'todos') setCanal(c);
      } catch { /* ignora */ }
    }
  }, [relerTelas, relerPausas]);

  function escolherKds(id: string) {
    setKdsSel(id);
    try { localStorage.setItem('kds-equip', id); } catch { /* ignora */ }
  }
  function escolherCanal(c: 'balcao' | 'delivery' | 'todos') {
    setCanal(c);
    try { localStorage.setItem('kds-canal', c); } catch { /* ignora */ }
  }

  // Atalho: um .url que carrega o KDS já com a config atual + tela cheia. O usuário
  // salva na área de trabalho; ao abrir, o KDS lê `?cfg=` e aplica tudo.
  function criarAtalho() {
    const cfg = {
      view, tema: claro ? 'claro' : 'escuro', canal, setor: setorSel,
      kds: kdsSel, subDelivery, subBalcao, mudo, tela, ver,
    };
    const enc = btoa(encodeURIComponent(JSON.stringify(cfg)));
    const url = `${window.location.origin}/kds?cfg=${enc}&full=1`;
    const blob = new Blob([`[InternetShortcut]\r\nURL=${url}\r\n`], { type: 'application/x-mswinurl' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `KDS Regem${kdsAtual?.nome ? ' - ' + kdsAtual.nome : ''}.url`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // Ao abrir por um atalho (?cfg=…), aplica a config; ?full=1 oferece tela cheia.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const cfg = params.get('cfg');
    if (cfg) {
      try {
        const c = JSON.parse(decodeURIComponent(atob(cfg)));
        if (c.view) setView(normalizarView(c.view));
        if (c.tema) setClaro(c.tema !== 'escuro');
        if (c.canal) setCanal(c.canal);
        if (c.setor != null) setSetorSel(c.setor);
        if (c.kds != null) setKdsSel(c.kds);
        if (c.subDelivery) setSubDelivery(c.subDelivery);
        if (c.subBalcao) setSubBalcao(c.subBalcao);
        if (c.mudo != null) setMudo(!!c.mudo);
        if (c.tela === 'mapa' || c.tela === 'pedidos') setTela(c.tela);
        if (c.ver === 'item' || c.ver === 'pedido') setVer(c.ver);
      } catch { /* ignora cfg inválida */ }
    }
    if (params.get('full') === '1') setPedirTelaCheia(true);
  }, []);
  const kdsAtual = kdsList.find((k) => k.id === kdsSel) || null;

  // ── Como esta tela abre (mig 547; pedido do dono, 02/12/2026) ──────────────────────────────────────────────────────────
  // O que foi configurado em Configurações › Produção & KDS › Telas de KDS: aplicado ao abrir, ao vivo (`kds:telas`) e sem
  // rede (a cópia do aparelho) — `useAberturaDoKds`. Na cozinha, as opções configuradas só mudam com a senha de um gerente
  // ou do presidente (ou com um deles logado nesta tela), e a mudança vale até fechar a tela.
  const aberturaDoServidor: AberturaDoKds | null | undefined = modoAparelho
    ? aberturaDoAparelho
    : !kdsSel
      ? null
      : telasLidas
        ? lerAbertura(kdsAtual?.escopo ?? null, kdsAtual?.abertura)
        : undefined;
  const aplicarAbertura = (a: AberturaEscolhida) => {
    if (a.canal) escolherCanal(a.canal);
    if (a.filtroDelivery) setSubDelivery(a.filtroDelivery);
    if (a.filtroBalcao) setSubBalcao(a.filtroBalcao);
    if (a.etapa) setEtapaSel(a.etapa);
    if (a.ver) escolherVer(a.ver);
    const v: Partial<ViewCfg> = {};
    if (a.itensIguais) v.agregar = a.itensIguais === 'somados';
    if (a.letra) v.escala = Number(a.letra) / 100;
    if (a.uso) v.uso = a.uso;
    if (a.dividir) v.dividir = a.dividir === 'dividida';
    if (Object.keys(v).length) setViewCfg(v);
    if (a.resumo) abrirResumo(a.resumo === 'aberto');
    if (a.tema) escolherTema(a.tema === 'claro');
    if (a.som) setMudo(a.som === 'desligado');
  };
  const { abertura, liberado, liberar, voltarAoConfigurado } = useAberturaDoKds({
    chave: modoAparelho ? 'aparelho' : kdsSel || null,
    doServidor: aberturaDoServidor,
    aplicar: aplicarAbertura,
    avisar: (texto) => mostrarToque(texto),
  });
  useEffect(() => {
    setSouGestor(!!getToken() && ['presidente', 'gerente'].includes(getCategoria() ?? ''));
  }, []);
  const travado = !!abertura && !liberado && !souGestor;
  /** Muda uma opção da tela — ou, travada pela configuração, diz como liberar (o toque não some calado). */
  function livre(acao: () => void) {
    if (travado) {
      mostrarToque('Esta tela abre como o presidente configurou. Para mudar agora, um gerente libera no ⚙ com a senha.', true);
      return;
    }
    acao();
  }
  async function liberarTela(senha: string): Promise<string | null> {
    try {
      const aparelho = getToken() ? null : tokenDoAparelho();
      const r = aparelho ? await api.kdsAparelhoLiberarTela(aparelho, senha) : kdsSel ? await api.kdsLiberarTela(kdsSel, senha) : null;
      if (!r) return 'Escolha antes qual KDS este aparelho opera.';
      liberar(r.liberadoPor);
      fecharPedidoDeSenha();
      mostrarToque(`Liberado por ${r.liberadoPor} até fechar a tela.`);
      return null;
    } catch (e: any) {
      if (e?.status === 403) return 'A senha não confere. Vale a senha de um gerente ou do presidente.';
      if (e?.status === 429) return 'Tentativas demais. Espere um minuto e tente de novo.';
      return e?.message || 'Não deu para conferir a senha. Tente de novo.';
    }
  }

  // Os avisos que esta tela recebe: os do KDS escolhido (o salvo por cima do padrão do tipo dele), ou o padrão da loja de
  // um KDS só (sem os de gestão). Servidor da loja ainda sem a mig 408: o padrão do tipo. O KDS físico (token do aparelho)
  // não lê a lista das telas: os tipos do KDS dele vêm na fila (KDS-R1-49); servidor antigo, o padrão.
  const avisosDaTela = modoAparelho
    ? avisosDoAparelho ?? avisosPadrao(null)
    : avisosDoKds(kdsAtual?.escopo ?? null, kdsAtual?.avisos);
  avisosRef.current = avisosDaTela;
  const modoEntrega = kdsAtual?.escopo === 'entrega'; // Fase E3 — board só-senha
  const modoDespacho = kdsAtual?.escopo === 'despacho'; // o pedido inteiro, com o andamento das estações
  despachoRef.current = modoDespacho;
  // A lista desta tela: no despacho, os pedidos inteiros; nos outros KDS, os cartões — só a lida PARA a estação, o canal e o
  // setor de agora (KDS-R4-07, rodada 4): trocou a seleção, "carregando" até a 1ª resposta boa, ou o erro DESTE escopo.
  const escopoAtual = escopoDaFila({
    aparelho: modoAparelho,
    despacho: !modoAparelho && modoDespacho && !!kdsSel,
    kds: kdsSel,
    setor: setorSel,
    canal,
  });
  const fila = filaNaTela(modoDespacho ? pedidosDespacho : pedidos, escopoLido, escopoAtual, falhaFila);
  const lista = fila.lista;
  const falhaDaFila = falhaFila && falhaFila.escopo === escopoAtual ? falhaFila : null;
  pedidosRef.current = lista;
  // No fluxo entre KDS: o botão diz para onde o cartão vai ("Pronto → Montagem") e o cartão, de onde veio.
  const nomeKds = (id?: string | null) => (id ? kdsList.find((k) => k.id === id)?.nome ?? null : null);
  const proximoDoCartao = (p: any) => nomeKds(kdsList.find((k) => k.id === (p.destinoEquipamentoId ?? kdsSel))?.proximoKdsId);
  const veioDoCartao = (p: any) => {
    const passagens = Array.isArray(p.estacoes) ? p.estacoes : [];
    return passagens.length ? nomeKds(passagens[passagens.length - 1]?.kds) : null;
  };

  // Recarrega quando muda o setor, o canal ou o KDS operado (e quando o aparelho vira, ou deixa de ser, despacho). Trocou
  // de KDS: os pedidos do despacho anterior saem da tela antes da leitura nova.
  useEffect(() => {
    setPedidosDespacho([]);
  }, [kdsSel]);
  useEffect(() => {
    carregarFila();
  }, [setorSel, canal, kdsSel, modoDespacho, carregarFila]);

  // A situação do entregador da 99 (mig 294) chega ao servidor da loja pelo sync, sem evento de
  // tela: uma recarga leve a cada 30 s mantém o "chegou na loja" em dia.
  useEffect(() => {
    const t = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void carregarFila();
    }, 30000);
    return () => clearInterval(t);
  }, [carregarFila]);

  useEffect(() => {
    // Device real: ?token=… (um KDS físico abre app.dmsregem.com/kds?token=…).
    // Sem token, cai para sessão de gestor (JWT) — modo de teste/monitoramento.
    const deviceToken = new URLSearchParams(window.location.search).get('token');
    if (!deviceToken && !getToken()) {
      setTemSessao(false);
      return;
    }
    setTemSessao(true);
    setModoAparelho(!getToken() && !!deviceToken); // o mesmo critério da leitura (`carregarFila`)
    void carregarFila();
    void recuperarPendentes();
    const socket = deviceToken
      ? connectAsDevice(deviceToken)
      : connectAsGestor();
    socketRef.current = socket;

    socket.on('connect', () => setConectado(true));
    socket.on('disconnect', () => setConectado(false));

    // A tela que conecta (ou reconecta depois de uma queda) recupera o urgente que ainda espera o "Ciente" (mig 412) E relê
    // a fila desta estação (rodada 4, KDS-R4-06): o que mudou durante a queda (o 71 saiu, o 72 entrou) não manda evento de
    // novo — antes o "online" voltava com os cartões de antes até o próximo evento ou a releitura de 30 s. A leitura passa
    // pelo controle de sequência de sempre (só a mais nova vale).
    socket.on('connect', () => {
      void recuperarPendentes();
      void carregarFila();
    });

    // Aviso para o rodapé (alertas cadastrados, estoque, gestão, Farol), já guardado no servidor (mig 412).
    const receberAlerta = (a: any) => {
      // Cada tela escolhe os tipos que recebe (aba "Avisos" do ⚙, mig 408): o de gestão não toca na tela de preparo. O alerta
      // cadastrado para outros KDS (a troca do óleo só na Fritadeira — mig 409) não toca aqui. O KDS físico que ainda não sabe
      // qual KDS é nem os TIPOS que recebe (os dois vêm na 1ª leitura da fila) guarda TODO aviso até saber (KDS-R1-11, rodada
      // 3; KDS-R1-49: antes ele decidia pelo padrão — tocava o do Farol numa estação sem Farol e descartava o de Gestão).
      const destino = decidirAvisoAoVivo(a, {
        avisos: avisosRef.current,
        kdsSel: kdsDestaTela(kdsRef.current, kdsAparelhoRef.current),
        aguardandoIdentificacao: !!deviceToken && !aparelhoIdentificadoRef.current,
      });
      if (destino === 'esperar') {
        alertasEsperandoRef.current = [...alertasEsperandoRef.current.filter((x) => x?.id !== a?.id), a].slice(-50);
        return;
      }
      if (destino === 'ignorar') return;
      const novo = alertaDoServidor(a);
      // O pedido de medida que o servidor manda de novo voltou a valer (ele não repete o que foi respondido).
      if (novo.tipo === 'medida') confirmadosRef.current.delete(novo.id);
      if (confirmadosRef.current.has(novo.id)) return; // já levou "Ciente" (KDS-R1-23)
      chegouEmRef.current.set(novo.id, Date.now()); // a leitura dos pendentes que começou antes dele não o tira
      setAlertas((prev) => [novo, ...prev.filter((x) => x.id !== novo.id)]);
      if (a.som !== false) bip(novo.prioridade === 'danger' ? 'urgente' : 'aviso');
    };
    receberAlertaRef.current = receberAlerta;
    socket.on('kds:alerta', receberAlerta);

    // "Ciente" dado noutra tela (mig 412): o aviso sai daqui também — e a leitura antiga dos pendentes que voltar depois não
    // o traz de volta (KDS-R1-23).
    socket.on('kds:aviso-ciente', (p: any) => {
      if (!p?.id) return;
      marcarConfirmado(String(p.id));
      alertasEsperandoRef.current = alertasEsperandoRef.current.filter((x) => String(x?.id) !== String(p.id));
      setAlertas((prev) => prev.filter((x) => x.id !== String(p.id)));
      // O Ciente de outra tela também abre lugar na leitura cheia: a mesma reposição (uma por sequência — KDS-R3-05).
      reporPendentes();
    });

    // Nudge de produção → refaz o GET (fonte da verdade). Novo pedido = som. O evento vem para a empresa inteira: só
    // apita e alerta o que é DESTA tela (cartaoNaTela — fila deste KDS + sub-filtro escolhido aqui).
    // O evento vem por CARTÃO; no despacho a tela mostra o pedido inteiro (o cartão é um dos dele).
    const naTela = (lista: any[], cartaoId: string) =>
      despachoRef.current
        ? pedidoDoDespachoNaTela(lista, cartaoId, canalRef.current, subAtivoRef.current)
        : cartaoNaTela(lista, cartaoId, canalRef.current, subAtivoRef.current);
    // A releitura do evento de cartão se agrupa por estação e sessão (DES-R1-05): uma rajada de 20 cartões fazia 20 leituras
    // da fila inteira ao mesmo tempo; agora, uma em curso e mais uma no fim se chegou evento no meio.
    const releituraDoEvento = criarReleituraAgrupada();
    socket.on('producao:atualizado', (p: any) => {
      // Cancelamento: avisa a cozinha ANTES de sumir da fila (som + aviso) — se o cartão estava nesta tela. Fica no rodapé
      // até alguém tocar em "Ciente": a cozinha precisa saber para não fazer.
      const alvo = p?.tipo === 'cancelado' ? naTela(pedidosRef.current, p.pedidoId) : undefined;
      if (alvo) {
        const ref = alvo?.senha
          ? `Senha ${rotuloSenha(alvo.senha, alvo.senhaPrefixo)}`
          : alvo?.mesa
            ? `Mesa ${alvo.mesa}`
            : alvo?.plataforma
              ? `${alvo.plataforma}${alvo.senhaPlataforma ? ` #${alvo.senhaPlataforma}` : ''}`
              : 'Pedido';
        setAlertas((prev) => [
          {
            id: `canc-${p.pedidoId}`,
            // C12 (correção do dono, 30/11/2026): só NÃO PREPARAR — o que já saiu pode ir para outro pedido; e quem cancelou,
            // quando foi o cliente (o servidor manda só a marca `peloCliente`, nunca o texto dele).
            titulo: p?.peloCliente === true ? `❌ Cancelado pelo cliente — ${ref}` : `❌ Cancelado — ${ref}`,
            detalhe: 'Não preparar este pedido.',
            prioridade: 'danger',
            em: p.em ?? agoraCom(relogioRef).toISOString(),
            restanteSeg: 0,
            fica: true,
            ciente: true,
            origem: 'Pedido cancelado',
          },
          ...prev.filter((x) => x.id !== `canc-${p.pedidoId}`),
        ]);
        bip('urgente');
      }
      // Pedido novo: fica esperado até uma leitura boa o trazer — ESTA ou outra que chegue na frente (KDS-R1-24); o som sai
      // em `carregarFila`, uma vez.
      if (p?.tipo === 'novo' && p?.pedidoId) novosEsperadosRef.current.set(String(p.pedidoId), Date.now());
      // Só a RELEITURA se agrupa (o aviso, o som e o esperado acima seguem por evento).
      releituraDoEvento.pedir(chaveDaFilaAgora(), () => carregarFila());
    });

    // O painel do Delivery mandou o mapa para KDS (ou tirou), ou mudaram os avisos de uma tela, ou como ela abre (mig 547):
    // relê a lista das telas — a deste aparelho diz o que mostrar e o que recebe. E a fila: no KDS físico é ela que traz como
    // a tela abre, e em todos ela traz os códigos do teclado (mig 599), que também avisam por aqui quando mudam.
    socket.on('kds:telas', () => {
      relerTelas();
      if (getToken() || deviceToken) void carregarFila();
    });
    // Pausaram, reabriram ou estenderam um canal: a faixa relê na hora.
    socket.on('kds:pausa', () => relerPausasRef.current());

    return () => {
      releituraDoEvento.encerrar();
      socket.close();
      socketRef.current = null;
    };
  }, [bip, carregarFila, relerTelas, recuperarPendentes, marcarConfirmado, reporPendentes, chaveDaFilaAgora]);

  // Sem conexão: avisa em faixa (a fila na tela pode estar velha). Espera 4 s para não piscar na abertura nem numa queda
  // momentânea.
  const [semConexao, setSemConexao] = useState(false);
  const [semConexaoDesde, setSemConexaoDesde] = useState<Date | null>(null);
  useEffect(() => {
    if (temSessao !== true || conectado) {
      setSemConexao(false);
      setSemConexaoDesde(null);
      return;
    }
    const desde = agoraCom(relogioRef);
    const t = setTimeout(() => {
      setSemConexao(true);
      setSemConexaoDesde(desde);
    }, 4000);
    return () => clearTimeout(t);
  }, [conectado, temSessao]);

  // "Visto" no cartão alterado (mig 362): o aviso grande, o som e o rodapé param; o item tirado sai do cartão.
  async function visto(id: string): Promise<{ ok: boolean; motivo?: string }> {
    // O "Visto" confirma o que ESTA tela viu (auditoria do KDS, rodada 2, KDS-R1-02): o cancelamento, ou a alteração da
    // hora lida. Se o cartão mudou depois (cancelado, alterado de novo), o servidor recusa e a releitura mostra o novo.
    const c = pedidos.find((x) => x.id === id);
    const evento = c ? (c.status === 'cancelado' ? 'cancelado' : c.alteradoEm ? String(c.alteradoEm) : undefined) : undefined;
    let falha: any = null;
    try {
      const aparelho = getToken() ? null : tokenDoAparelho();
      if (aparelho) await api.kdsAparelhoVisto(aparelho, id, evento);
      else await api.producaoVisto(id, evento);
    } catch (e: any) {
      falha = e ?? {};
    }
    // 404: o cartão já saiu (outra tela marcou e ele foi embora) — vale como feito. O resto (sem rede, 409: o cartão
    // mudou depois do que esta tela viu, 5xx) NÃO é feito: o aviso fica e a tela diz (KDS-R1-10, KDS-R1-35).
    const ef = efeitoDoCiente(falha);
    const r: { ok: boolean; motivo?: string } = ef.tirar ? { ok: true } : { ok: false, motivo: ef.motivo };
    if (r.ok) setAlertas((prev) => prev.filter((a) => a.id !== `alt-${id}`));
    await carregarFila();
    return r;
  }

  // "Ciente" no rodapé ou na lista: o aviso sai — só depois de o servidor confirmar, quando é um aviso guardado (KDS-R1-10:
  // a tela tirava o aviso, a chamada falhava calada e a reconexão o devolvia). O do pedido alterado é o mesmo "Visto".
  async function ciente(a: Alerta) {
    const nome = a.titulo.replace(/^[^\p{L}\p{N}]+/u, '');
    if (a.cartaoId) {
      const r = await visto(a.cartaoId);
      mostrarToque(r.ok ? `Ciente: ${nome}` : `Não confirmei o Ciente: ${r.motivo}. Tente de novo.`, !r.ok);
      return;
    }
    // O aviso guardado (mig 412): o "Ciente" fica registrado (quem e quando) e sai das outras telas. O KDS físico (só o token
    // do aparelho) também, pela rota do aparelho — o KDS e a loja saem do token (KDS-R2-07-b; antes valia só nesta tela).
    const aparelho = getToken() ? null : tokenDoAparelho();
    if (a.servidor && (getToken() || aparelho)) {
      let falha: any = null;
      try {
        if (aparelho) await api.kdsAparelhoAvisoCiente(aparelho, a.id);
        else await api.kdsAvisoCiente(a.id, kdsRef.current || null);
      } catch (e: any) {
        falha = e ?? {};
      }
      // KDS-R1-47: "Ciente" só com a confirmação GRAVADA no servidor (que tira o aviso das outras telas). O 404 é o aviso que
      // existe só nas telas (a gravação dele falhou): sai desta, mas a tela diz que o Ciente não foi registrado.
      const ef = efeitoDoCienteDoAviso(falha);
      const aviso = textoDoCienteDoAviso(nome, ef);
      if (ef.resultado === 'fica') {
        mostrarToque(aviso.texto, true);
        return; // o aviso fica na tela
      }
      marcarConfirmado(a.id); // nesta tela ele não volta (nem pela leitura dos pendentes)
      // A leitura veio cheia (51 guardados, 50 lidos): cada Ciente confirmado abre lugar — relê os pendentes (uma vez depois
      // da sequência de toques), e o 51º aparece. Antes o rodapé ficava vazio com um urgente sem Ciente (KDS-R3-05).
      if (ef.resultado === 'registrado') reporPendentes();
      setAlertas((prev) => prev.filter((x) => x.id !== a.id));
      mostrarToque(aviso.texto, aviso.erro);
      return; // o aviso guardado não cai no "Ciente" genérico de baixo
    }
    setAlertas((prev) => prev.filter((x) => x.id !== a.id));
    mostrarToque(`Ciente: ${nome}`);
  }

  // Avança UM toque. Manda a etapa que esta tela viu (`de`): o servidor só avança se o cartão ainda está nela — o toque
  // duplo e a tela velha de outro aparelho não pulam etapa. Enquanto a resposta não volta, o segundo toque no mesmo
  // cartão é ignorado e o botão diz "Aguarde…". Depois, o aviso curto diz o que o SERVIDOR fez ("Senha B-12 → Em
  // preparo") — e a recusa aparece (antes era calada: R15). Quem diz se esta tela conclui o pedido (KDS de entrega) é o
  // cadastro do KDS escolhido, no servidor.
  async function avancar(p: any, de?: string) {
    const id = p.id;
    if (avancandoRef.current.has(id)) return;
    avancandoRef.current.add(id);
    setAvancando(new Set(avancandoRef.current));
    try {
      const aparelho = getToken() ? null : tokenDoAparelho();
      // E o CONTEÚDO que esta tela mostra (KDS-R6-01): a batata posta no cartão depois da leitura não sai pronta calada.
      const revisao = revisaoDoCartao(p);
      // Com a tela dividida, o lado em que o cartão está (pares ou ímpares): cada metade é uma bancada, e o "Pronto" fica
      // gravado com ele. A tela inteira não manda nada.
      const lado = divididaRef.current ? ladoDaSenha(p) : undefined;
      const r: any = aparelho
        ? await api.kdsAparelhoAvancar(aparelho, id, de, revisao, lado)
        : await api.producaoAvancar(id, kdsSel || undefined, de, modoEntrega ? 'entrega' : undefined, revisao, lado);
      mostrarToque(textoDoToque(identPedido(p), r, nomeKds));
      await carregarFila();
    } catch (e: any) {
      // Outra tela já avançou (409), o pedido foi cancelado, a etapa é de outro KDS: a tela diz por quê e relê.
      mostrarToque(`${identPedido(p)}: ${e?.message || 'não avançou. Tente de novo.'}`, true);
      void carregarFila();
    } finally {
      avancandoRef.current.delete(id);
      setAvancando(new Set(avancandoRef.current));
    }
  }

  // Despacho: a ação vale para o PEDIDO inteiro (todos os cartões, numa requisição). Devolve o motivo da recusa (ex.:
  // "Falta: Montagem.", "Senha de gestor inválida.") para a tela mostrar e, no "Entregue ao entregador" com quem leva (AE-8), o
  // que aconteceu com o pedido do canal (saiu com quem, ou por que não saiu).
  async function acaoDespacho(p: any, acao: 'pronto' | 'entregue', senha?: string, quem?: QuemLevaNoKds): Promise<ResultadoNoDespacho> {
    if (!kdsSel) return { erro: 'Escolha qual KDS é este aparelho no ⚙.' };
    try {
      // A revisão do pedido que esta tela mostra (KDS-R6-01): o pedido alterado depois da leitura não é confirmado calado.
      const revisao = typeof p.revisao === 'string' && p.revisao ? { revisao: p.revisao } : {};
      const r = await api.kdsDespachoAcao(kdsSel, {
        comandaId: p.comandaId,
        acao,
        ...revisao,
        ...(senha ? { forcar: true, senha } : {}),
        ...(quem ?? {}),
      });
      await carregarFila();
      return { erro: null, despacho: r?.despacho ?? null };
    } catch (e: any) {
      void carregarFila();
      return { erro: e?.message || 'Não consegui agora. Tente de novo.', code: typeof e?.code === 'string' ? e.code : null };
    }
  }
  // Os entregadores do "Quem leva?" deste KDS de despacho (AE-8).
  const lerEntregadoresDoDespacho = useCallback(
    () => api.kdsDespachoEntregadores(kdsSel).then((r) => (Array.isArray(r?.entregadores) ? r.entregadores : [])),
    [kdsSel],
  );
  const despachoUi = useRef<KdsDespachoUi | null>(null);

  // Um segundo do rodapé: só o aviso mostrado conta; o que fica até o "Ciente" não conta (regra em `passarUmSegundo`).
  useEffect(() => {
    const t = setInterval(() => setAlertas((prev) => passarUmSegundo(prev, avisoNaTela)), 1000);
    return () => clearInterval(t);
  }, []);

  // AS MEDIDAS DA COZINHA (mig 622): o "Anotar" e o "Abrir" do rodapé, o quadro com o teclado de números e as medidas que ficaram
  // guardadas nesta tela. O pedido já respondido aqui, com a medida esperando a conexão, não aparece no rodapé (`naTela`).
  const tirarAvisos = useCallback((sai: (a: Alerta) => boolean) => setAlertas((prev) => (prev.some(sai) ? prev.filter((x) => !sai(x)) : prev)), []);
  const medidas = useMedidasDoKds({ alertas, conectado, tirar: tirarAvisos });
  const { naTela: avisosNaTela, aberto: medidaAberta, fechar: fecharMedida } = medidas;
  /** O aviso da foto certa aberto (mig 654). */
  const [fotoAberta, setFotoAberta] = useState<Alerta | null>(null);
  const fecharFoto = useCallback(() => setFotoAberta(null), []);
  /** O botão do aviso: "Anotar" ou "Abrir" no das medidas, "Ver a foto" no da foto certa, "Visto" no pedido alterado, "Ciente" nos outros. */
  const acaoDoAviso = (a: Alerta) => {
    if (fotoDoAviso(a.ref)) return { rotulo: 'Ver a foto', nome: `Ver a foto: ${nomeDoAviso(a.titulo)}` };
    const ref = lerRefDoAviso(a.ref);
    return ref ? { rotulo: botaoDoAviso(ref), nome: `${botaoDoAviso(ref)}: ${nomeDoAviso(a.titulo)}` } : { rotulo: a.cartaoId ? 'Visto' : 'Ciente', nome: undefined };
  };
  function responderAviso(a: Alerta) {
    const temFoto = !!fotoDoAviso(a.ref);
    if (!temFoto && !lerRefDoAviso(a.ref)) return void ciente(a);
    if (listaAberta) {
      setListaAberta(false);
      maisBtRef.current?.focus({ preventScroll: true }); // a lista fecha: é para cá que o foco volta depois do quadro
    }
    if (temFoto) setFotoAberta(a);
    else medidas.abrir(a);
  }

  const mostrado = escolherAlertaDoRodape(avisosNaTela);
  // O "agora" de toda conta de tempo do cartão é o do SERVIDOR (KDS-R1-20): a TV 30 min adiantada marcava o agendado como
  // atrasado. Sem amostra ainda (antes da 1ª leitura), o relógio do aparelho.
  const nowMs = (now ? now.getTime() : Date.now()) + (relogioRef.current?.desvio ?? 0);

  // A faixa da pausa: só os canais ainda dentro da hora; nos minutos do aviso da loja antes de reabrir, o contador fica em
  // âmbar (com um bipe). O canal que sai da faixa (reabriram antes, ou a hora chegou) vira o aviso positivo "reabriu".
  const recebePausa = recebeAviso(avisosDaTela, 'pausa');
  const faixasDaPausa = pausas.canais
    .map((c) => ({ c, f: faixaDaPausa(c, nowMs, pausas.avisoMinutos) }))
    .filter((x): x is { c: CanalPausadoNoKds; f: NonNullable<ReturnType<typeof faixaDaPausa>> } => !!x.f);
  const chaveDasPausas = faixasDaPausa.map((x) => `${x.c.canal}@${x.c.ate}`).join('|');
  const logoDasPausas = faixasDaPausa.filter((x) => x.f.logo).map((x) => `${x.c.canal}@${x.c.ate}`).join('|');
  const pausasAntes = useRef<Map<string, CanalPausadoNoKds> | null>(null);
  // "Reabriu" SÓ com o servidor (KDS-R1-22): quando a hora chega NESTA tela, o canal espera a leitura nova (estenderam a
  // pausa noutra tela?); o que o servidor já tirou da lista é anunciado na hora. `depoisDe` = a leitura que vale.
  const aConferirRef = useRef<{ c: CanalPausadoNoKds; depoisDe: number }[]>([]);
  const anunciarReabertos = (reabertos: CanalPausadoNoKds[]) => {
    if (!reabertos.length || !recebeAviso(avisosRef.current, 'pausa')) return;
    const em = agoraCom(relogioRef).toISOString();
    setAlertas((prev) => [
      ...reabertos.map((c) => ({
        id: `reab-${c.canal}-${c.ate}`,
        titulo: `✓ ${c.nome} reabriu`,
        detalhe: 'Os pedidos voltaram a entrar.',
        prioridade: 'ok' as const,
        em,
        restanteSeg: 30,
        origem: 'Pausa dos canais',
      })),
      ...prev.filter((x) => !reabertos.some((c) => x.id === `reab-${c.canal}-${c.ate}`)),
    ]);
    bip('aviso');
  };
  useEffect(() => {
    const atuais = new Map(faixasDaPausa.map((x) => [x.c.canal, x.c]));
    const antes = pausasAntes.current;
    pausasAntes.current = atuais;
    if (!antes) return; // a primeira leitura é a base
    const reabertos = [...antes.values()].filter((c) => !atuais.has(c.canal));
    if (!reabertos.length) return;
    const { anunciar, conferir } = classificarReabertos(reabertos, pausas.canais);
    if (conferir.length) {
      const depoisDe = pausasSeq.current + 1; // a leitura que sai agora
      aConferirRef.current = [
        ...aConferirRef.current.filter((x) => !conferir.some((c) => c.canal === x.c.canal)),
        ...conferir.map((c) => ({ c, depoisDe })),
      ];
      relerPausasRef.current(); // a hora chegou nesta tela: confere com o servidor (estenderam noutra?)
    }
    anunciarReabertos(anunciar);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveDasPausas]);
  useEffect(() => {
    const prontos = aConferirRef.current.filter((x) => x.depoisDe <= pausasLidas);
    if (!prontos.length) return;
    aConferirRef.current = aConferirRef.current.filter((x) => x.depoisDe > pausasLidas);
    const agora = Date.now() + (relogioRef.current?.desvio ?? 0);
    anunciarReabertos(reabertosConferidos(prontos.map((x) => x.c), pausas.canais, agora, pausas.avisoMinutos));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pausasLidas]);
  const avisadosLogo = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const k of logoDasPausas.split('|').filter(Boolean)) {
      if (avisadosLogo.current.has(k)) continue;
      avisadosLogo.current.add(k);
      if (recebeAviso(avisosRef.current, 'pausa')) bip('aviso');
    }
  }, [logoDasPausas, bip]);

  // Fase C — pedidos filtrados pela sub-origem do canal ativo (client-side).
  // canal 'todos' (KDS único) não aplica sub-filtro.
  const subAtivo = canal === 'delivery' ? subDelivery : canal === 'balcao' ? subBalcao : 'todos';
  const pedidosOrigem =
    canal === 'todos' || subAtivo === 'todos'
      ? lista
      : lista.filter((p) => grupoPedido(p, canal as 'delivery' | 'balcao') === subAtivo);
  // Etapas: os contadores valem para a fila inteira; o filtro escolhe o que aparece.
  const contagem = contarEtapas(pedidosOrigem, nowMs, cores);
  const pedidosVisiveis = filtrarEtapa(pedidosOrigem, etapaSel, nowMs, cores);
  // A tela dividida (pares à esquerda, ímpares à direita): vale na visão por pedido, por item e no despacho; nunca na entrega
  // (só as senhas) nem no mapa.
  const dividir = view.dividir && !modoEntrega && !mostrarMapa;
  // Num ref, para o toque dizer de que lado o cartão estava: a senha + Enter chega pelo ouvinte do teclado, que não acompanha
  // cada desenho da tela.
  const divididaRef = useRef(dividir);
  divididaRef.current = dividir;
  const [pares, impares] = dividir && !modoDespacho ? dividirEmLados(pedidosVisiveis) : [[], []];
  const grupos = ver === 'item' && !dividir ? agruparPorItem(pedidosVisiveis, nowMs) : [];
  const gruposPares = ver === 'item' ? agruparPorItem(pares, nowMs) : [];
  const gruposImpares = ver === 'item' ? agruparPorItem(impares, nowMs) : [];
  const nadaAMostrar = ver === 'item' ? grupos.length + gruposPares.length + gruposImpares.length === 0 : pedidosVisiveis.length === 0;
  const telaDividida =
    dividir && (modoDespacho ? pedidosOrigem.length > 0 : temSessao !== null && fila.situacao !== 'carregando' && !nadaAMostrar);
  // O resumo ao lado só existe na visão por pedido (na visão por item seria a mesma soma duas vezes).
  const resumoVisivel = resumoAberto && ver === 'pedido' && !modoEntrega && !modoDespacho && !mostrarMapa;
  const itensResumo = resumoVisivel ? somarItens(pedidosOrigem, nowMs) : [];
  const itemAtivo = resumoVisivel && itensResumo.some((i) => i.descricao === itemSel) ? itemSel : '';
  // "Finalizar todos" leva só o que a tela MOSTRA; o diálogo diz quantos o filtro esconde.
  const finalizaveis = pedidosVisiveis.filter((p) => p.status !== 'cancelado' && p.status !== 'entregue');
  const escondidos = pedidosRef.current.filter((p) => p.status !== 'cancelado' && p.status !== 'entregue').length - finalizaveis.length;

  // PEDIDO ALTERADO (mig 362, decisão 6A): enquanto um cartão desta tela tiver alteração sem "Visto", o som repete — a cada
  // 1 ou 2 minutos (Delivery › Configurações › Operação › Atendimento › "Pedido alterado"); "uma vez" não repete.
  const somDoAlterado = String((cores as any).alteradoSom ?? '1min');
  const temAlteracaoNaoVista = !modoDespacho && pedidosOrigem.some((p: any) => p.alteracaoNaoVista && p.status !== 'cancelado');
  useEffect(() => {
    if (!temAlteracaoNaoVista || somDoAlterado === 'uma') return;
    const t = setInterval(() => bip('urgente'), somDoAlterado === '2min' ? 120_000 : 60_000);
    return () => clearInterval(t);
  }, [temAlteracaoNaoVista, somDoAlterado, bip]);

  function avisarSenha(texto: string, erro: boolean) {
    if (senhaMsgTimer.current) clearTimeout(senhaMsgTimer.current);
    setSenhaMsg({ texto, erro });
    // O erro fica até a próxima tecla; a confirmação some sozinha.
    if (!erro) senhaMsgTimer.current = setTimeout(() => setSenhaMsg(null), 3500);
  }
  function limparErroSenha() {
    setSenhaErro(false);
    setSenhaMsg((m) => (m?.erro ? null : m));
  }

  // O cartão "anda" nesta tela? A MESMA regra do botão do cartão (as etapas da loja e o "vai para"); no despacho, a ação
  // do pedido liberada. Num ref: o Enter chega pelo ouvinte do teclado, que não acompanha cada desenho da tela.
  const podeAndarRef = useRef<(p: any) => boolean>(() => true);
  podeAndarRef.current = (p: any) =>
    despachoRef.current ? !!acoesDoDespacho(p).principal?.liberada : proximaAcaoNaEstacao(p.status, proximoDoCartao(p), cores) != null;

  // OS CÓDIGOS DO TECLADO (pedido do dono, 20/12/2026; mig 599): o código + Enter LIGA a configuração; de novo, DESLIGA. O
  // presidente escolhe os números em Configurações › Produção & KDS; por isso o código vale também na tela com as opções
  // fixadas por ele (o toque no ⚙ continua pedindo a senha do gerente). Em refs: o Enter chega pelo ouvinte do teclado, que
  // não acompanha cada desenho da tela.
  const codigos = codigosDoKds(cores.codigos);
  const codigosRef = useRef(codigos);
  codigosRef.current = codigos;
  const ligarPeloCodigoRef = useRef<(c: CodigoDoKds) => void>(() => undefined);
  ligarPeloCodigoRef.current = (c) => {
    const soNoPreparo = c === 'porItem' || c === 'somar' || c === 'resumo';
    if ((modoEntrega && (soNoPreparo || c === 'dividir')) || (modoDespacho && soNoPreparo)) {
      mostrarToque(`"${ROTULO_DO_CODIGO[c]}" não vale para esta tela.`, true);
      return;
    }
    if (c === 'dividir') {
      setViewCfg({ dividir: !view.dividir });
      mostrarToque(view.dividir ? 'Tela inteira de novo.' : 'Tela dividida: pares à esquerda, ímpares à direita.');
    } else if (c === 'porItem') {
      escolherVer(ver === 'item' ? 'pedido' : 'item');
      mostrarToque(ver === 'item' ? 'Mostrando por pedido.' : 'Mostrando por item.');
    } else if (c === 'somar') {
      setViewCfg({ agregar: !view.agregar });
      mostrarToque(view.agregar ? 'Itens iguais separados.' : 'Itens iguais somados.');
    } else if (c === 'resumo') {
      if (ver === 'item') return mostrarToque('O resumo de itens só aparece na visão por pedido.', true);
      abrirResumo(!resumoAberto);
      mostrarToque(resumoAberto ? 'Resumo de itens fechado.' : 'Resumo de itens aberto.');
    } else if (c === 'som') {
      setMudo(!mudo);
      mostrarToque(mudo ? 'Som ligado.' : 'Som desligado.');
    } else {
      escolherTema(!claro);
      mostrarToque(claro ? 'Tema escuro.' : 'Tema claro.');
    }
  };

  // Fase F — teclado numérico FÍSICO do equipamento: Enter avança o card daquela senha.
  // Vale para a fila INTEIRA do aparelho, não só para o que os filtros da tela mostram.
  function avancarPorSenha() {
    const s = senhaDigitadaRef.current.trim();
    if (!s) return;
    // O código vence a senha igual: digitar 5555 nunca avança um pedido (o 5555, se houver, anda com a série — "D-5555" — ou no
    // botão do cartão). O campo esvazia já, para um segundo Enter não desfazer o que o primeiro ligou.
    const config = configDoCodigo(codigosRef.current, s);
    if (config) {
      senhaDigitadaRef.current = '';
      setSenhaDigitada('');
      limparErroSenha();
      ligarPeloCodigoRef.current(config);
      if (usoRef.current === 'teclado') senhaRef.current?.focus({ preventScroll: true });
      return;
    }
    // Digitar só o número encontra as duas origens; digitar D12 ou D-12 separa o delivery
    // do balcão (mig 275 — cada origem tem a própria sequência). Entre os cartões da senha, o que ainda anda; sem vivo, o
    // CANCELADO sai da tela com o Enter (16/11/2026 — ficava 30 min preso, sem botão e sem senha). `lib/kds-fila.ts`.
    const achado = cartaoDaSenha(pedidosRef.current, s, (p) => podeAndarRef.current(p));
    if (!achado) {
      setSenhaErro(true);
      avisarSenha(`Senha ${s} não está na fila`, true);
      return;
    }
    if (achado.acao === 'ciente') {
      const c = achado.cartao as any;
      setSenhaDigitada('');
      const ids: string[] = Array.isArray(c.cartoes) && c.cartoes.length ? c.cartoes.map((x: any) => String(x.id)) : [String(c.id)];
      // O texto segue o resultado de CADA Visto (KDS-R1-35: dizia "saiu da tela" com o Visto recusado e o cartão ali).
      void Promise.all(ids.map((id) => visto(id))).then((rs) => {
        const r = resultadoDoCiente(identPedido(c), rs.map((x) => x.ok));
        if (r.erro) setSenhaErro(true);
        avisarSenha(r.texto, r.erro);
      });
      if (usoRef.current === 'teclado') senhaRef.current?.focus({ preventScroll: true });
      return;
    }
    const alvo = achado.cartao as any;
    // No despacho, o Enter faz a ação do PEDIDO (despachar, chamar a senha ou entregar) — e só quando está liberada.
    if (despachoRef.current) {
      const { principal } = acoesDoDespacho(alvo);
      if (!principal?.liberada) {
        setSenhaErro(true);
        avisarSenha(`${identPedido(alvo)}: falta ${(alvo.falta ?? []).join(', ') || 'estação'}`, true);
        return;
      }
      setSenhaDigitada('');
      // "Entregue ao entregador" do pedido de entrega da loja (AE-8): o Enter abre o mesmo "Quem leva?" do toque.
      if (principal.acao === 'entregue' && kdsPerguntaQuemLeva(alvo) && despachoUi.current) {
        despachoUi.current.perguntarQuemLeva(alvo);
        return;
      }
      void acaoDespacho(alvo, principal.acao).then((r) =>
        r.erro ? avisarSenha(`${identPedido(alvo)}: ${r.erro}`, true) : avisarSenha(`${identPedido(alvo)}: ${principal.rotulo.toLowerCase()}`, false),
      );
      if (usoRef.current === 'teclado') senhaRef.current?.focus({ preventScroll: true });
      return;
    }
    setSenhaDigitada('');
    // O aviso curto do toque (com a resposta do servidor) diz o que aconteceu.
    void avancar(alvo, alvo.status);
    if (usoRef.current === 'teclado') senhaRef.current?.focus({ preventScroll: true });
  }

  // Os cartões da fila: a tela inteira desenha uma grade; a dividida, uma em cada metade.
  const grade = (daGrade: any[], gruposDaGrade: typeof grupos) => (
    <div className="k-grade">
      {ver === 'item'
        ? gruposDaGrade.map((g) => <KdsCartaoItem key={g.descricao} g={g} limites={cores} />)
        : daGrade.map((p) => (
            <KdsCartaoPedido
              key={p.id}
              p={p}
              agoraMs={nowMs}
              limites={cores}
              agregar={view.agregar}
              realce={!itemAtivo ? 'nenhum' : pedidoTemItem(p, itemAtivo) ? 'destaque' : 'apagado'}
              itemEmDestaque={itemAtivo}
              onAvancar={avancar}
              etapas={cores}
              ocupado={avancando.has(p.id)}
              proximoNome={proximoDoCartao(p)}
              veioDe={veioDoCartao(p)}
              onVisto={(id) =>
                void visto(id).then((r) => {
                  if (!r.ok) mostrarToque(`${identPedido(p)}: não confirmei o Visto — ${r.motivo}. Tente de novo.`, true);
                })
              }
            />
          ))}
    </div>
  );

  function abrirGaveta(aba: 'tela' | 'historico') {
    setListaAberta(false);
    setGaveta((g) => (g === aba ? null : aba));
  }
  const fecharGaveta = useCallback(() => {
    setGaveta((g) => {
      const voltar = g === 'historico' ? histBtRef.current : cfgBtRef.current;
      setTimeout(() => voltar?.focus({ preventScroll: true }), 0);
      return null;
    });
  }, []);
  // A aba "Avisos": o rascunho nasce do que a tela recebe agora; fechar a gaveta descarta o que não foi salvo.
  const podeMudarAvisos = podePerm('producao_kds');
  const chaveDosAvisos = JSON.stringify(avisosDaTela);
  // A estação desta tela mudou (outro "Este KDS") ou os tipos dela foram reconfigurados (KDS-R1-49): o rodapé larga o tipo
  // que ela não recebe mais e os pendentes são lidos de novo para ESTE KDS, com os tipos de agora (antes ficavam os da
  // abertura, lidos com o padrão antes de a lista das telas chegar). O KDS físico faz isso na leitura da fila, onde os tipos
  // dele chegam. A 1ª vez é a abertura, que já lê os pendentes.
  const estacaoDosAvisos = `${kdsSel}|${chaveDosAvisos}`;
  const estacaoDosAvisosRef = useRef<string | null>(null);
  useEffect(() => {
    if (modoAparelho) return;
    const antes = estacaoDosAvisosRef.current;
    estacaoDosAvisosRef.current = estacaoDosAvisos;
    if (antes === null || antes === estacaoDosAvisos) return;
    setAlertas((prev) => semOsTiposDesligados(prev, avisosRef.current));
    void recuperarPendentes();
  }, [estacaoDosAvisos, modoAparelho, recuperarPendentes]);
  useEffect(() => {
    if (gaveta !== 'avisos') {
      setRascunhoAvisos(null);
      setErroAvisos('');
    }
  }, [gaveta]);
  useEffect(() => {
    // O que está salvo mudou (outra tela, o sync): o rascunho recomeça dele se ninguém mexeu.
    setRascunhoAvisos((r) => (r && JSON.stringify(r) !== chaveDosAvisos ? r : null));
  }, [chaveDosAvisos]);
  const avisosMudados = rascunhoAvisos ? TIPOS_DE_AVISO.filter((t) => rascunhoAvisos[t] !== avisosDaTela[t]) : [];
  async function salvarAvisos() {
    if (!kdsAtual || !rascunhoAvisos || !avisosMudados.length) return;
    setSalvandoAvisos(true);
    setErroAvisos('');
    try {
      await api.salvarKdsAvisos(kdsAtual.id, Object.fromEntries(avisosMudados.map((t) => [t, rascunhoAvisos[t]])));
      relerTelas();
      mostrarToque('Avisos desta tela salvos');
      fecharGaveta();
    } catch (e: any) {
      setErroAvisos(e?.message || 'Não salvei os avisos. Tente de novo.');
    } finally {
      setSalvandoAvisos(false);
    }
  }
  const fecharDialogo = useCallback(() => {
    setDialogoFinalizar(false);
    setTimeout(() => fimBtRef.current?.focus({ preventScroll: true }), 0);
  }, []);
  // O diálogo da senha do gerente fecha e o foco volta ao "Liberar" da gaveta (ou ao ⚙, se a gaveta já fechou).
  const liberarBtRef = useRef<HTMLButtonElement | null>(null);
  const fecharPedidoDeSenha = useCallback(() => {
    setPedindoSenha(false);
    setTimeout(() => (liberarBtRef.current ?? cfgBtRef.current)?.focus({ preventScroll: true }), 0);
  }, []);
  // Gaveta e diálogo abertos: o foco entra neles (o fechar da gaveta; o "Cancelar" do diálogo, o lado seguro).
  useEffect(() => {
    if (gaveta) setTimeout(() => gavetaFecharRef.current?.focus({ preventScroll: true }), 0);
  }, [gaveta]);
  useEffect(() => {
    if (dialogoFinalizar) setTimeout(() => dialogoNaoRef.current?.focus({ preventScroll: true }), 0);
  }, [dialogoFinalizar]);

  // TECLADO do equipamento, mesmo com o foco fora do campo. A decisão é de `decidirTecla`:
  //  · forma de uso TECLADO — número, Enter e Backspace são SEMPRE da senha; a tecla é tomada
  //    antes de chegar ao botão em foco (fase de captura) e o foco vai para o campo. Enter sem
  //    número só leva o foco para o campo.
  //  · forma de uso TOQUE — como sempre foi: número solto cai na senha; Enter num botão é do botão.
  // Esc fecha só o que está por cima: o diálogo, depois a lista de avisos, depois a gaveta.
  const painelAberto = !!gaveta || dialogoFinalizar || produtosAberto || dialogoDespacho || pedindoSenha || !!medidaAberta || !!fotoAberta;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        // O diálogo da senha abre por cima da gaveta ⚙: o Esc fecha só ele (ERR-275).
        if (pedindoSenha) return fecharPedidoDeSenha();
        if (medidaAberta) return fecharMedida();
        if (fotoAberta) return fecharFoto();
        if (dialogoFinalizar) return fecharDialogo();
        if (listaAberta) {
          setListaAberta(false);
          setTimeout(() => maisBtRef.current?.focus({ preventScroll: true }), 0);
          return;
        }
        if (gaveta) return fecharGaveta();
        return;
      }
      // Com painel aberto o teclado é do painel; no mapa não há card a avançar.
      if (painelAberto || pedirTelaCheia || mostrarMapa || temSessao !== true) return;
      const t = e.target as HTMLElement | null;
      const d = decidirTecla(uso, e.key, { tag: t?.tagName ?? '', ehCampoSenha: t === senhaRef.current }, !!senhaDigitadaRef.current);
      if (d.acao === 'ignorar') return;
      if (d.tomar) e.preventDefault();
      if (d.acao === 'digito' || d.acao === 'serie') {
        // A letra da origem e o hífen também são da senha (KDS-R2-01): "D-17" no teclado físico não vira mais "17".
        limparErroSenha();
        setSenhaDigitada((v) => senhaDoCampo(v + e.key));
      } else if (d.acao === 'enter') avancarPorSenha();
      else setSenhaDigitada((v) => v.slice(0, -1));
      // No toque nada puxa o foco para o campo (na TV com Android abriria o teclado da tela).
      if (d.tomar && uso === 'teclado') senhaRef.current?.focus({ preventScroll: true });
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uso, painelAberto, pedirTelaCheia, mostrarMapa, temSessao, dialogoFinalizar, listaAberta, gaveta, fecharDialogo, fecharGaveta, pedindoSenha, fecharPedidoDeSenha, medidaAberta, fecharMedida, fotoAberta, fecharFoto]);

  // Forma de uso TECLADO: o campo da senha é o dono do foco — ao abrir a tela, ao fechar um
  // painel, ao voltar para a janela e depois de QUALQUER clique (botão, filtro, cartão, fundo).
  // Assim não há como digitar um número com o foco em outro lugar. No TOQUE nada puxa o foco.
  const focoNaSenha = uso === 'teclado' && temSessao === true && !painelAberto && !pedirTelaCheia && !mostrarMapa;
  const focoNaSenhaRef = useRef(focoNaSenha);
  focoNaSenhaRef.current = focoNaSenha;
  useEffect(() => {
    if (!focoNaSenha) return;
    const focar = () => {
      if (focoNaSenhaRef.current) senhaRef.current?.focus({ preventScroll: true });
    };
    focar();
    const onClick = (e: MouseEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'SELECT' || tag === 'OPTION' || tag === 'INPUT' || tag === 'TEXTAREA') return; // o seletor precisa abrir
      setTimeout(focar, 0);
    };
    const onChange = (e: Event) => {
      if ((e.target as HTMLElement | null)?.tagName === 'SELECT') focar();
    };
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    window.addEventListener('focus', focar);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('change', onChange);
      window.removeEventListener('focus', focar);
    };
  }, [focoNaSenha]);
  // Passou para TOQUE: solta o campo (num tablet, o foco manteria o teclado da tela aberto).
  useEffect(() => {
    if (uso === 'toque' && document.activeElement === senhaRef.current) senhaRef.current?.blur();
  }, [uso]);

  // "Finalizar todos": o SERVIDOR avança todos os cartões num único request (vão para o próximo KDS ou concluem) — um
  // POST por cartão estourava o 429. Só os que a tela MOSTRA (sub-filtro e etapa): com "Totens" escolhido, antes finalizava
  // também o PDV e as mesas escondidos (auditoria do KDS, 11/11/2026). O servidor recebe os ids e confere que são da fila
  // deste KDS. A pergunta é um diálogo da própria tela (o `confirm` do navegador não seguia o tema nem a letra).
  // Cada cartão vai com a etapa, a estação e a revisão que ESTA tela mostra (KDS-R1-43): o que outra tela iniciou depois da
  // leitura fica onde está e volta como "parado". Em partes de até 500 (KDS-R1-51: o servidor cortava o 501º calado).
  async function finalizarTela() {
    const vistos = finalizaveis.map(cartaoVistoNoFinalizar);
    setDialogoFinalizar(false);
    setTimeout(() => fimBtRef.current?.focus({ preventScroll: true }), 0);
    if (!vistos.length) return;
    let r: any = null;
    let falha = '';
    let naoEnviados = 0;
    const partes = emPartes(vistos, LIMITE_DO_FINALIZAR);
    for (let i = 0; i < partes.length; i++) {
      try {
        const parte = await api.producaoLimparFila({
          canal,
          setorId: setorSel || undefined,
          equipamentoId: kdsSel || undefined,
          ids: partes[i].map((c) => c.id),
          cartoes: partes[i],
        });
        r = somarFinalizar(r, parte);
      } catch (e: any) {
        falha = e?.message || 'tente de novo.';
        naoEnviados = partes.slice(i).reduce((n, x) => n + x.length, 0);
        break;
      }
    }
    if (!r) mostrarToque(`Não finalizei os pedidos: ${falha || 'tente de novo.'}`, true);
    else {
      // Por CARTÃO, não por etapa, e com o que ficou na tela e o porquê (KDS-R3-04).
      const aviso = avisoDoFinalizar(r);
      if (falha) mostrarToque(`${aviso.texto} · ${naoEnviados} não ${naoEnviados === 1 ? 'foi enviado' : 'foram enviados'}: ${falha}`, true);
      else mostrarToque(aviso.texto, aviso.erro);
    }
    await carregarFila();
  }

  // O rodapé: o aviso que passa de 2 linhas ganha o "Ver tudo"; com vários, "N avisos" abre a lista.
  const letreiroRef = useRef<HTMLSpanElement | null>(null);
  const [cortado, setCortado] = useState(false);
  const [larguraTick, setLarguraTick] = useState(0);
  useEffect(() => {
    const r = () => setLarguraTick((n) => n + 1);
    window.addEventListener('resize', r);
    return () => window.removeEventListener('resize', r);
  }, []);
  useEffect(() => {
    const el = letreiroRef.current;
    setCortado(!!el && el.scrollHeight > el.clientHeight + 1);
  }, [mostrado?.id, mostrado?.titulo, mostrado?.detalhe, larguraTick, esc]);
  const ordenados = ordenarAlertas(avisosNaTela);
  useEffect(() => {
    if (!avisosNaTela.length) setListaAberta(false);
  }, [avisosNaTela.length]);

  const nomeDaTela = kdsAtual?.nome ?? 'KDS da loja';
  const tipoDaTela = kdsAtual ? (modoDespacho ? 'Despacho' : modoEntrega ? 'Entrega' : 'KDS') : 'todos';
  const subtituloGaveta = kdsAtual
    ? `${tipoDaTela} · ${mostrarMapa ? 'mapa dos entregadores' : 'pedidos'}`
    : 'Este aparelho ainda não escolheu qual KDS é';

  return (
    <div
      className="kds-app"
      data-tema={claro ? 'claro' : 'escuro'}
      style={{ ...(variaveisDoKds(T, COR_STATUS) as React.CSSProperties), ['--esc' as any]: String(esc) }}
    >
      {/* Cabeçalho compacto: duas linhas de 48 px no tablet, uma só a partir de 1720 px. "Este KDS", setor, por pedido/item,
          tema e tamanho da letra ficam no ⚙ (são do aparelho); o nome do KDS no canto abre o ⚙. Relógio sem segundos. */}
      <header className="k-top">
        <span className="k-logo" aria-hidden="true">
          R
        </span>
        <button type="button" className="k-nome" onClick={() => abrirGaveta('tela')} aria-label={`Este KDS: ${nomeDaTela}. Abrir a configuração`}>
          {nomeDaTela} <small>{tipoDaTela}</small>
        </button>
        {aparelhoInfo && (
          /* KDS pelo token do aparelho (TV box): qual aparelho é e o IP com que ele chegou ao servidor. */
          <span className="k-aparelho" title="Este aparelho e o endereço (IP) com que ele chegou ao servidor">
            {aparelhoInfo.nome}
            {aparelhoInfo.ip ? ` · ${aparelhoInfo.ip}` : ''}
          </span>
        )}
        {!mostrarMapa && (
          <div className="k-seg" role="group" aria-label="Canal">
            {([
              ['balcao', 'Balcão / Salão'],
              ['delivery', 'Delivery'],
              ['todos', 'Tudo'],
            ] as const).map(([c, rotulo]) => (
              <button key={c} type="button" aria-pressed={canal === c} aria-disabled={travado || undefined} onClick={() => livre(() => escolherCanal(c))}>
                {rotulo}
              </button>
            ))}
          </div>
        )}
        <span className="k-esp k-esp1" />
        {!mostrarMapa && (
          /* Senha (Fase F): a caixa recebe o número e, se vier, a série (B-, D- — KDS-R2-01), pelo teclado físico ou pela captura global. Enter avança o card daquela
             senha. No modo TECLADO ela é o dono do foco. */
          <div className="k-senha" data-uso={uso}>
            <label htmlFor="kds-senha">Senha</label>
            <input
              id="kds-senha"
              ref={senhaRef}
              inputMode="numeric"
              autoComplete="off"
              value={senhaDigitada}
              onChange={(e) => { limparErroSenha(); setSenhaDigitada(senhaDoCampo(e.target.value)); /* guarda a série: D-17 (KDS-R2-01) */ }}
              onKeyDown={(e) => { if (e.key === 'Enter') avancarPorSenha(); }}
              onFocus={() => setSenhaFocada(true)}
              onBlur={() => setSenhaFocada(false)}
              placeholder="—"
              aria-label="Senha do pedido (Enter avança)"
              aria-describedby="kds-senha-msg"
              aria-invalid={senhaErro || undefined}
            />
            <span id="kds-senha-msg" role="status" aria-live="polite" className={senhaMsg ? 'k-senha-msg' : 'k-sr'} data-erro={senhaMsg?.erro ? 'true' : undefined}>
              {senhaMsg?.texto ?? ''}
            </span>
            {/* Modo teclado com o foco fora do campo (janela em segundo plano): diz como voltar. */}
            {now && uso === 'teclado' && !senhaFocada && !senhaMsg && !painelAberto && (
              <span className="k-senha-dica" aria-hidden="true">
                Enter para digitar a senha
              </span>
            )}
          </div>
        )}
        <span className={`k-conn${semConexao ? ' off' : ''}`}>
          <i aria-hidden="true" />
          <span>{conectado ? 'online' : 'offline'}</span>
        </span>
        <span className="k-hora" aria-label="Hora">
          {now ? hm(now) : '--:--'}
        </span>
        <span className="k-quebra" aria-hidden="true" />
        {!mostrarMapa && !modoEntrega && !modoDespacho && (
          <>
            <select
              className="k-etapa-sel"
              aria-label="Filtrar por etapa"
              aria-disabled={travado || undefined}
              value={etapaSel}
              onChange={(e) => {
                const v = e.target.value as FiltroEtapa;
                livre(() => setEtapaSel(v));
              }}
            >
              {FILTROS_ETAPA.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label} ({contagem[f.key]})
                </option>
              ))}
            </select>
            {/* Quebra a linha no estreito (nada de rolagem para o lado — V45). "Atrasados": só o número em vermelho. */}
            <div className="k-etapas" role="group" aria-label="Filtrar por etapa">
              {FILTROS_ETAPA.map((f) => {
                const n = contagem[f.key];
                return (
                  <button
                    key={f.key}
                    type="button"
                    className={`k-etapa${f.key === 'atrasados' && n > 0 ? ' atraso' : ''}`}
                    aria-pressed={etapaSel === f.key}
                    aria-disabled={travado || undefined}
                    onClick={() => livre(() => setEtapaSel(f.key))}
                  >
                    {f.label} <b>{n}</b>
                  </button>
                );
              })}
            </div>
          </>
        )}
        <span className="k-esp k-esp2" />
        <div className="k-util">
          {!mostrarMapa && !modoEntrega && !modoDespacho && ver === 'pedido' && (
            <button
              type="button"
              className="k-ib"
              onClick={() => livre(() => abrirResumo(!resumoAberto))}
              aria-pressed={resumoAberto}
              aria-expanded={resumoAberto}
              aria-controls="kds-resumo"
              title="Resumo de itens: a soma do que falta produzir"
            >
              📋<span className="rot">Resumo</span>
              <span className="k-sr">Resumo de itens</span>
            </button>
          )}
          {/* No despacho não há "finalizar todos": cada pedido sai só com as estações prontas (ou com o gestor). */}
          {!mostrarMapa && !modoDespacho && (
            <button
              ref={fimBtRef}
              type="button"
              className="k-ib"
              aria-haspopup="dialog"
              onClick={() => setDialogoFinalizar(true)}
              disabled={!finalizaveis.length}
              title="Finalizar os pedidos que aparecem na tela"
            >
              🧹<span className="rot">Finalizar todos</span>
              <span className="k-sr">Finalizar os pedidos da tela</span>
            </button>
          )}
          <button
            type="button"
            className="k-ib"
            onClick={() => livre(() => setMudo((m) => !m))}
            aria-pressed={mudo}
            aria-label={mudo ? 'Som dos avisos: desligado' : 'Som dos avisos: ligado'}
            title={mudo ? 'Som desligado' : 'Som ligado'}
          >
            {mudo ? '🔇' : '🔊'}
          </button>
          <button
            ref={histBtRef}
            type="button"
            className="k-ib"
            onClick={() => abrirGaveta('historico')}
            aria-expanded={gaveta === 'historico'}
            aria-controls="kds-gaveta"
            aria-label="Histórico: os avisos desta tela e quem finalizou, cancelou ou mudou a configuração"
            title="Histórico"
          >
            🕘
          </button>
          <button
            ref={cfgBtRef}
            type="button"
            className="k-ib"
            onClick={() => abrirGaveta('tela')}
            aria-expanded={gaveta === 'tela'}
            aria-controls="kds-gaveta"
            aria-label="Configurar este KDS"
            title="Configurar este KDS"
          >
            ⚙️
          </button>
        </div>
      </header>

      {/* Faixas CLARAS: só a palavra da gravidade leva cor. */}
      <div className="k-faixas">
        {semConexao && (
          <div className="k-faixa" role="alert">
            <span className="k-ic" aria-hidden="true">
              ⚠
            </span>
            <span>
              <b className="k-vermelho">Sem conexão</b> com o servidor{semConexaoDesde ? ` desde ${hm(semConexaoDesde)}` : ''}. A fila pode
              estar desatualizada — reconectando…
            </span>
          </div>
        )}
        <MedidasGuardadas fila={medidas.fila} />
        {!semConexao && falhaDaFila && (
          <div className="k-faixa" role="alert">
            <span className="k-ic" aria-hidden="true">
              ⚠
            </span>
            <span>
              <b>Não consegui ler a fila às {hm(falhaDaFila.em)}.</b> Tentando de novo… Os pedidos abaixo podem estar desatualizados.
              {falhaDaFila.motivo ? ` (${falhaDaFila.motivo})` : ''}
            </span>
            <button
              type="button"
              className="k-fbt"
              onClick={() => void carregarFila().then((l) => l && mostrarToque(`Fila lida às ${hm(agoraCom(relogioRef))}`))}
            >
              Tentar agora
            </button>
          </div>
        )}
        {somBloqueado && !mudo && (
          <button type="button" className="k-faixa" onClick={liberarSom}>
            <span className="k-ic" aria-hidden="true">
              🔇
            </span>
            <span>
              <b>Som pausado pelo navegador</b> — toque aqui para ligar o som dos pedidos e avisos
            </span>
          </button>
        )}
        {nuvemComServidor && (
          <div className="k-faixa" role="status">
            <span className="k-ic" aria-hidden="true">
              🌐
            </span>
            <span>
              <b>Este KDS está aberto pela internet</b>, mas a loja tem o servidor ligado. Abra o KDS pelo atalho “Regem neste PC”, da
              área de trabalho, para a via de cada etapa sair na impressora da loja.
            </span>
          </div>
        )}
        {/* A pausa dos canais: clara, com o contador em negrito — em âmbar nos minutos finais. A faixa não é pintada. */}
        {recebePausa && faixasDaPausa.length > 0 && (
          <div className="k-pausas" role="status" aria-label="Canais pausados">
            {faixasDaPausa.map(({ c, f }) => (
              <div key={c.canal} className={`k-pausa${f.logo ? ' logo' : ''}`} data-kds-pausa={c.canal}>
                <span className="q">
                  <span aria-hidden="true">⏸</span> {f.texto}
                  {f.detalhe ? <small>{f.detalhe}</small> : null}
                </span>
                {f.contador && (
                  <span className="t">
                    <small>faltam</small>
                    {f.contador}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
        {mostrarMapa && mapaDoPainel && (
          <div className="k-faixa" role="status">
            <span className="k-ic" aria-hidden="true">
              🗺
            </span>
            <span>
              <b>Mapa enviado pelo painel.</b> Os pedidos voltam quando tirarem este KDS de lá.
            </span>
          </div>
        )}
      </div>

      <div className={`k-meio${resumoVisivel ? ' com-resumo' : ''}`}>
        <main className={`k-fila${telaDividida ? ' dividida' : ''}`} aria-label={mostrarMapa ? 'Mapa dos entregadores' : ver === 'item' ? 'Itens a produzir' : 'Pedidos em produção'}>
          {mostrarMapa ? (
            <KdsMapaEntregadores T={T} escuro={!claro} esc={esc} onDesligado={mapaDesligado} />
          ) : modoDespacho ? (
            <KdsDespacho
              ref={despachoUi}
              pedidos={pedidosOrigem}
              limites={cores}
              agoraMs={nowMs}
              T={T}
              esc={esc}
              dividida={telaDividida}
              carregando={temSessao === null || fila.situacao === 'carregando'}
              onAcao={acaoDespacho}
              onDialogo={setDialogoDespacho}
              lerEntregadores={kdsSel ? lerEntregadoresDoDespacho : undefined}
            />
          ) : modoEntrega ? (
            <EntregaBoard pedidos={pedidosOrigem} onEntregar={avancar} T={T} esc={esc} />
          ) : temSessao === null || fila.situacao === 'carregando' ? (
            <div className="k-grade">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="k-esq" aria-hidden="true">
                  <i style={{ width: '55%' }} />
                  <i style={{ width: '80%' }} />
                  <i style={{ width: '40%' }} />
                </div>
              ))}
              <span className="k-sr" role="status">
                Carregando os pedidos…
              </span>
            </div>
          ) : nadaAMostrar ? (
            /* "Nenhum pedido" só depois de uma leitura que deu certo: a que falhou não é fila vazia (V37). */
            /* KDS-R4-07: o erro é o DESTE escopo (estação, canal, setor) — o da estação anterior não vale aqui. */
            (fila.situacao === 'erro' || !filaLida) && falhaDaFila ? (
              <div className="k-vazio erro">
                <b>Não consegui ler a fila às {hm(falhaDaFila.em)}</b>
                Tentando de novo. Não é fila vazia: confira a internet ou o servidor da loja se demorar.
              </div>
            ) : pedidosOrigem.length > 0 && etapaSel !== 'todos' ? (
              <div className="k-vazio">
                <b>Nenhum pedido nesta etapa</b>
                Escolha “Todos” para ver a fila inteira.
              </div>
            ) : ver === 'item' && pedidosVisiveis.length > 0 ? (
              <div className="k-vazio">
                <b>Nada a produzir agora</b>
                Os pedidos da tela já estão prontos ou são encomendas para mais tarde.
              </div>
            ) : (
              <div className="k-vazio">
                <b>Nenhum pedido em produção</b>
                Os pedidos novos aparecem aqui na hora, com som.
              </div>
            )
          ) : telaDividida ? (
            <KdsLados
              par={{ quantos: ver === 'item' ? gruposPares.length : pares.length, corpo: grade(pares, gruposPares) }}
              impar={{ quantos: ver === 'item' ? gruposImpares.length : impares.length, corpo: grade(impares, gruposImpares) }}
              unidade={ver === 'item' ? ['item', 'itens'] : undefined}
            />
          ) : (
            grade(pedidosVisiveis, grupos)
          )}
        </main>
        {resumoVisivel && <KdsResumoItens itens={itensResumo} escolhido={itemAtivo} onEscolher={setItemSel} onFechar={() => abrirResumo(false)} />}
      </div>

      {/* RODAPÉ de avisos (versão 2): PARADO, numa faixa clara. O mais urgente aparece; o urgente que fica (cancelado,
          alterado) espera o "Ciente" / "Visto"; os outros saem sozinhos no tempo deles. Vários: "N avisos" abre a lista. */}
      <div className="k-pe">
        {mostrado && (
          <footer className={`k-rodape ${mostrado.prioridade}`}>
            <span className="k-lado">{rotuloDaPrioridade(mostrado.prioridade)}</span>
            <div className="k-txt" role="status" aria-live={mostrado.prioridade === 'danger' ? 'assertive' : 'polite'}>
              <span className="k-letreiro" ref={letreiroRef}>
                {mostrado.titulo}
                {mostrado.detalhe ? <small> {mostrado.detalhe}</small> : null}
              </span>
            </div>
            {(mostrado.ciente || mostrado.cartaoId) && (
              <button type="button" className="k-ciente" aria-label={acaoDoAviso(mostrado).nome} onClick={() => responderAviso(mostrado)}>
                {acaoDoAviso(mostrado).rotulo}
              </button>
            )}
            {(avisosNaTela.length > 1 || cortado) && (
              <button
                ref={maisBtRef}
                type="button"
                className="k-mais"
                aria-expanded={listaAberta}
                aria-controls="kds-avisos"
                aria-label={avisosNaTela.length > 1 ? `${avisosNaTela.length} avisos na tela: abrir a lista` : 'Ver o aviso inteiro'}
                onClick={() => setListaAberta((v) => !v)}
              >
                {avisosNaTela.length > 1 ? `${avisosNaTela.length} avisos` : 'Ver tudo'}
              </button>
            )}
          </footer>
        )}
        {listaAberta && avisosNaTela.length > 0 && (
          <div className="k-lista" id="kds-avisos" role="dialog" aria-label="Avisos na tela">
            <header>
              <span>Avisos na tela ({avisosNaTela.length})</span>
              <button
                type="button"
                className="k-x"
                aria-label="Fechar a lista de avisos"
                onClick={() => {
                  setListaAberta(false);
                  setTimeout(() => maisBtRef.current?.focus({ preventScroll: true }), 0);
                }}
              >
                ✕
              </button>
            </header>
            <ol>
              {ordenados.map((a) => (
                <li key={a.id} className={`k-av ${a.prioridade}`}>
                  <span className="barra" aria-hidden="true" />
                  <b>{a.titulo}</b>
                  <p>{a.detalhe}</p>
                  <div className="meta">
                    <span>
                      <span className="pri">{rotuloDaPrioridade(a.prioridade)}</span> · {a.origem} · {hm(new Date(a.em))}
                    </span>
                    {a.ciente || a.cartaoId ? (
                      <button type="button" aria-label={acaoDoAviso(a).nome} onClick={() => responderAviso(a)}>
                        {acaoDoAviso(a).rotulo}
                      </button>
                    ) : (
                      <span>sai sozinho em {a.restanteSeg} s</span>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}
        <div className={`k-toast${toque ? ' on' : ''}`} role="status" aria-live="polite" data-erro={toque?.erro ? 'true' : undefined}>
          {toque?.texto ?? ''}
        </div>
      </div>

      {produtosAberto && kdsAtual && (
        <KdsProdutosGaveta
          kds={{ id: kdsAtual.id, nome: kdsAtual.nome, escopo: kdsAtual.escopo, proximoKdsId: kdsAtual.proximoKdsId ?? null }}
          telas={kdsList}
          T={T}
          onFechar={() => setProdutosAberto(false)}
          // O lugar no fluxo mudou: relê as telas (o "Pronto → …" dos cartões e o modo despacho vêm delas).
          onFluxoSalvo={() => {
            api.kdsTelas()
              .then((telas: any) => setKdsList(Array.isArray(telas) ? telas : []))
              .catch(() => {});
          }}
        />
      )}

      {/* Gaveta ⚙: "Esta tela" (o que é deste aparelho) e "Histórico". */}
      {gaveta && (
        <>
          <button type="button" className="k-fundo" aria-label="Fechar a configuração" tabIndex={-1} onClick={fecharGaveta} />
          <aside id="kds-gaveta" className="k-gaveta" role="dialog" aria-modal="true" aria-labelledby="kds-gaveta-titulo">
            <div className="k-gcab">
              <div>
                <h2 id="kds-gaveta-titulo">Configurar este KDS · {nomeDaTela}</h2>
                <p>{subtituloGaveta}</p>
              </div>
              <button ref={gavetaFecharRef} type="button" className="k-x" aria-label="Fechar" onClick={fecharGaveta}>
                ✕
              </button>
            </div>
            <div className="k-gtabs" role="tablist" aria-label="Partes da configuração">
              {([
                ['tela', 'Esta tela'],
                ['avisos', 'Avisos'],
                ['historico', 'Histórico'],
              ] as const).map(([aba, rotulo]) => (
                <button key={aba} type="button" role="tab" className="k-gtab" aria-selected={gaveta === aba} onClick={() => setGaveta(aba)}>
                  {rotulo}
                </button>
              ))}
            </div>
            <div className="k-gcorpo" role="tabpanel">
              {gaveta === 'historico' ? (
                <>
                  {/* Os avisos que foram ao rodapé (mig 412) e as ações de quem mexeu na tela (a auditoria). */}
                  <div className="k-seg2" role="group" aria-label="O que ver no histórico">
                    <button type="button" aria-pressed={histVer === 'avisos'} onClick={() => setHistVer('avisos')}>
                      Avisos
                    </button>
                    <button type="button" aria-pressed={histVer === 'acoes'} onClick={() => setHistVer('acoes')}>
                      Ações
                    </button>
                  </div>
                  {histVer === 'avisos' ? <HistoricoAvisosKds avisos={avisosDaTela} kdsId={kdsSel || null} /> : <HistoricoKds />}
                </>
              ) : gaveta === 'avisos' ? (
                !kdsAtual ? (
                  <p className="k-nota">
                    Escolha qual KDS é este aparelho (aba <b>Esta tela</b>) para escolher os avisos dele. Sem escolher, a tela
                    recebe tudo, menos os avisos de gestão.
                  </p>
                ) : (
                  <>
                    <p className="k-nota">
                      O que aparece no rodapé <b>desta tela</b> ({kdsAtual.nome}). Fica guardado no servidor e vale para qualquer
                      aparelho que opere este KDS. Quem mudar fica no histórico.
                    </p>
                    <ul className="k-tipos">
                      {AVISOS_DA_TELA.map((t) => {
                        const ligado = t.trava ? true : (rascunhoAvisos ?? avisosDaTela)[t.k as TipoDeAviso];
                        return (
                          <li key={t.k} className="k-tipo">
                            <div>
                              <b>
                                {t.ic} {t.nome}
                              </b>
                              <p>{t.det}</p>
                              <span className="pri">{t.pri}</span>
                            </div>
                            <button
                              type="button"
                              className="k-liga"
                              aria-pressed={ligado}
                              aria-label={`${t.nome}: ${t.trava ? 'sempre recebe' : ligado ? 'recebe' : 'não recebe'}`}
                              disabled={t.trava || !podeMudarAvisos || salvandoAvisos}
                              onClick={() =>
                                setRascunhoAvisos((r) => {
                                  const base = r ?? avisosDaTela;
                                  return { ...base, [t.k]: !base[t.k as TipoDeAviso] };
                                })
                              }
                            >
                              {t.trava ? 'Sempre recebe' : ligado ? 'Recebe' : 'Não recebe'}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    <p className="k-nota">Cancelado e alterado não desligam: a cozinha precisa saber para não fazer.</p>
                    {!podeMudarAvisos && <p className="k-nota">Só quem configura a produção (a gerência) muda os avisos desta tela.</p>}
                  </>
                )
              ) : (
                <>
                  {/* Como esta tela abre (mig 547): de onde vem e como mudar agora. */}
                  {abertura && (
                    <div className="k-configurado" role="status">
                      <p>
                        <b>Esta tela abre como foi configurado</b> em Configurações › Produção &amp; KDS › Telas de KDS
                        {abertura.por ? ` (por ${abertura.por})` : ''}.
                      </p>
                      {liberado ? (
                        <p>Liberado por {liberado}: o que mudar aqui vale até fechar a tela.</p>
                      ) : souGestor ? (
                        <p>Você é da gerência: o que mudar aqui vale até fechar a tela. Para mudar de vez, use Telas de KDS.</p>
                      ) : (
                        <p>Para mudar agora, um gerente ou o presidente libera com a senha. Vale até fechar a tela.</p>
                      )}
                      <div className="k-acoes">
                        {travado && (
                          <button ref={liberarBtRef} type="button" className="k-bt pri" aria-haspopup="dialog" onClick={() => setPedindoSenha(true)}>
                            Liberar com a senha do gerente
                          </button>
                        )}
                        {!travado && (
                          <button
                            type="button"
                            className="k-bt"
                            onClick={() => {
                              voltarAoConfigurado();
                              mostrarToque('A tela voltou ao que foi configurado.');
                            }}
                          >
                            Voltar ao configurado
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {kdsList.length > 0 && (
                    <div className="k-grupo">
                      <b>Este aparelho opera</b>
                      {/* Trocar de KDS também trava (mig 547): senão a cozinha escaparia da configuração escolhendo outra tela. */}
                      <select
                        className="k-sel"
                        aria-label="Qual KDS este aparelho opera"
                        aria-disabled={travado || undefined}
                        value={kdsSel}
                        onChange={(e) => {
                          const id = e.target.value;
                          livre(() => escolherKds(id));
                        }}
                      >
                        <option value="">Todos os KDS da loja (por setor)</option>
                        {kdsList.map((k) => (
                          <option key={k.id} value={k.id}>
                            {k.nome}
                            {k.escopo === 'entrega' ? ' (entrega)' : k.escopo === 'despacho' ? ' (despacho)' : ''}
                          </option>
                        ))}
                      </select>
                      {/* Cozinha em estações: os produtos que este KDS mostra e o lugar dele no fluxo — de quem configura a
                          produção. */}
                      {podePerm('producao_kds') && kdsAtual && (
                        <button
                          type="button"
                          className="k-bt"
                          onClick={() => {
                            setGaveta(null);
                            setProdutosAberto(true);
                          }}
                        >
                          Produtos e lugar no fluxo ({kdsAtual.nome})
                        </button>
                      )}
                    </div>
                  )}
                  {setores.length > 0 && (
                    <div className="k-grupo">
                      <b>Setor</b>
                      <select className="k-sel" aria-label="Filtrar por setor" value={setorSel} onChange={(e) => setSetorSel(e.target.value)}>
                        <option value="">Todos os setores</option>
                        {setores.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.nome}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {!modoEntrega && !modoDespacho && (
                    <div className="k-grupo">
                      <b>Como mostra</b>
                      <div className="k-seg2" role="group" aria-label="Como mostra">
                        {([
                          ['pedido', 'Por pedido'],
                          ['item', 'Por item'],
                        ] as const).map(([v, rotulo]) => (
                          <button key={v} type="button" aria-pressed={ver === v} aria-disabled={travado || undefined} onClick={() => livre(() => escolherVer(v))}>
                            {rotulo}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {!modoEntrega && (
                    <div className="k-grupo">
                      <b>Dividir a tela</b>
                      <div className="k-seg2" role="group" aria-label="Dividir a tela">
                        {([
                          [false, 'Tela inteira'],
                          [true, 'Pares e ímpares'],
                        ] as const).map(([v, rotulo]) => (
                          <button key={rotulo} type="button" aria-pressed={view.dividir === v} aria-disabled={travado || undefined} onClick={() => livre(() => setViewCfg({ dividir: v }))}>
                            {rotulo}
                          </button>
                        ))}
                      </div>
                      <p className="k-nota">Para duas pessoas na mesma tela: as senhas pares à esquerda e as ímpares à direita.</p>
                    </div>
                  )}
                  <div className="k-grupo">
                    <b>Tamanho da letra</b>
                    <div className="k-seg2" role="group" aria-label="Tamanho da letra">
                      {TAMANHOS.map((t) => (
                        <button
                          key={t}
                          type="button"
                          aria-pressed={Math.abs(esc - t) < 0.001}
                          aria-disabled={travado || undefined}
                          onClick={() => livre(() => setViewCfg({ escala: t }))}
                        >
                          {Math.round(t * 100)}%
                        </button>
                      ))}
                    </div>
                    <p className="k-nota">O botão de avançar fica com 48 px no mínimo em qualquer tamanho.</p>
                  </div>
                  <div className="k-grupo">
                    <b>Tema</b>
                    <div className="k-seg2" role="group" aria-label="Tema">
                      <button type="button" aria-pressed={claro} aria-disabled={travado || undefined} onClick={() => livre(() => escolherTema(true))}>
                        Claro
                      </button>
                      <button type="button" aria-pressed={!claro} aria-disabled={travado || undefined} onClick={() => livre(() => escolherTema(false))}>
                        Escuro
                      </button>
                    </div>
                  </div>
                  <div className="k-grupo">
                    <b>Forma de uso</b>
                    <div className="k-seg2" role="group" aria-label="Forma de uso">
                      {([
                        ['toque', 'Toque'],
                        ['teclado', 'Teclado'],
                      ] as const).map(([v, rotulo]) => (
                        <button key={v} type="button" aria-pressed={uso === v} aria-disabled={travado || undefined} onClick={() => livre(() => setViewCfg({ uso: v }))}>
                          {rotulo}
                        </button>
                      ))}
                    </div>
                    <p className="k-nota">
                      {uso === 'teclado'
                        ? 'Teclado: o campo da senha fica sempre pronto; Enter com o número avança o pedido.'
                        : 'Toque: os pedidos avançam pelo botão do cartão. Nada puxa o cursor para o campo da senha.'}
                    </p>
                  </div>
                  <div className="k-grupo">
                    <b>Itens iguais</b>
                    <div className="k-seg2" role="group" aria-label="Itens iguais">
                      <button type="button" aria-pressed={!view.agregar} aria-disabled={travado || undefined} onClick={() => livre(() => setViewCfg({ agregar: false }))}>
                        Separados
                      </button>
                      <button type="button" aria-pressed={view.agregar} aria-disabled={travado || undefined} onClick={() => livre(() => setViewCfg({ agregar: true }))}>
                        Somados
                      </button>
                    </div>
                  </div>
                  {/* O que esta tela mostra (mig 293). Mandado pelo painel do Delivery (entrega 5): o painel decide. */}
                  <div className="k-grupo">
                    <b>Esta tela mostra</b>
                    {mapaDoPainel ? (
                      <p className="k-nota">
                        {mapaHabilitado
                          ? 'O mapa dos entregadores, mandado pelo painel em Delivery › Mapa ao vivo. Os pedidos voltam quando tirarem este KDS de lá.'
                          : 'Pedidos. O painel mandou o mapa dos entregadores para este KDS; ele aparece quando o gestor ligar o mapa no KDS em Delivery › Configurações.'}
                      </p>
                    ) : mapaHabilitado ? (
                      <div className="k-seg2" role="group" aria-label="Esta tela mostra">
                        {([
                          ['pedidos', 'Pedidos'],
                          ['mapa', 'Mapa dos entregadores'],
                        ] as const).map(([v, rotulo]) => (
                          <button key={v} type="button" aria-pressed={tela === v} onClick={() => escolherTela(v)}>
                            {rotulo}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="k-nota">Pedidos. O mapa dos entregadores fica disponível quando o gestor liga em Delivery › Configurações.</p>
                    )}
                  </div>
                  {/* Filtros (Fase C) — um conjunto para delivery, outro para o balcão. */}
                  {([
                    ['Filtrar delivery', 'delivery', subDelivery, setSubDelivery],
                    ['Filtrar balcão / salão', 'balcao', subBalcao, setSubBalcao],
                  ] as const).map(([rotulo, cnl, valor, setar]) => (
                    <div key={cnl} className="k-grupo">
                      <b>{rotulo}</b>
                      <div className="k-seg2" role="group" aria-label={rotulo}>
                        {SUBFILTROS[cnl].map((s) => (
                          <button key={s.key} type="button" aria-pressed={valor === s.key} aria-disabled={travado || undefined} onClick={() => livre(() => setar(s.key))}>
                            {s.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  {/* Os códigos do teclado (mig 599): o que cada número liga e desliga, e onde se troca. */}
                  <div className="k-grupo">
                    <b>Códigos do teclado</b>
                    {CODIGOS_DO_KDS.some((c) => codigos[c]) ? (
                      <ul className="k-codigos" data-kds-codigos>
                        {CODIGOS_DO_KDS.filter((c) => codigos[c]).map((c) => (
                          <li key={c}>
                            <kbd>{codigos[c]}</kbd> {ROTULO_DO_CODIGO[c]}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="k-nota">Nenhum código ligado.</p>
                    )}
                    <p className="k-nota">
                      Digite o código e aperte Enter para ligar; de novo, para desligar. O presidente troca os números em Configurações › Produção & KDS.
                    </p>
                  </div>
                  <div className="k-grupo">
                    <b>Atalho</b>
                    <button type="button" className="k-bt" onClick={criarAtalho}>
                      🔗 Criar atalho na área de trabalho
                    </button>
                    <p className="k-nota">Baixa um atalho que abre este KDS já com estas configurações, em tela cheia.</p>
                  </div>
                  {/* Com a tela configurada, o "padrão" é o configurado (o "Voltar ao configurado" lá em cima). */}
                  {!abertura && (
                    <div className="k-grupo">
                      <button type="button" className="k-bt" onClick={() => setViewCfg(VIEW_PADRAO)}>
                        Restaurar o padrão desta tela
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="k-gpe">
              {gaveta === 'tela' && (
                <span className="k-nota">{abertura ? 'Abre como foi configurado em Produção & KDS.' : 'Guardado neste aparelho.'}</span>
              )}
              {gaveta === 'avisos' && kdsAtual ? (
                <>
                  <span className="k-nota" role="status" style={erroAvisos ? { color: 'var(--k-erro)' } : undefined}>
                    {erroAvisos || (avisosMudados.length ? 'Alterações ainda não salvas' : '')}
                  </span>
                  <button type="button" className="k-bt" onClick={fecharGaveta} disabled={salvandoAvisos}>
                    {avisosMudados.length ? 'Cancelar' : 'Fechar'}
                  </button>
                  {podeMudarAvisos && (
                    <button type="button" className="k-bt pri" onClick={() => void salvarAvisos()} disabled={!avisosMudados.length || salvandoAvisos}>
                      {salvandoAvisos ? 'Salvando…' : 'Salvar avisos desta tela'}
                    </button>
                  )}
                </>
              ) : (
                <button type="button" className={gaveta === 'tela' ? 'k-bt pri' : 'k-bt'} onClick={fecharGaveta}>
                  {gaveta === 'tela' ? 'Pronto' : 'Fechar'}
                </button>
              )}
            </div>
          </aside>
        </>
      )}

      {/* "Finalizar todos": a pergunta num diálogo da própria tela, com o número do que vai e do que o filtro esconde. */}
      {dialogoFinalizar && (
        <>
          <button type="button" className="k-fundo" aria-label="Cancelar" tabIndex={-1} onClick={fecharDialogo} />
          <div className="k-dialogo" role="alertdialog" aria-modal="true" aria-labelledby="kds-finalizar-titulo">
            <h2 id="kds-finalizar-titulo">
              Finalizar {finalizaveis.length === 1 ? 'o pedido' : `os ${finalizaveis.length} pedidos`} da tela?
            </h2>
            <div className="k-dcorpo">
              <p>Eles avançam para a próxima etapa (ou concluem). Fica no histórico, com o seu nome.</p>
              {escondidos > 0 && (
                <p>
                  <b>
                    {escondidos} pedido{escondidos === 1 ? '' : 's'} escondido{escondidos === 1 ? '' : 's'} pelo filtro não entra
                    {escondidos === 1 ? '' : 'm'}.
                  </b>
                </p>
              )}
            </div>
            <div className="k-gpe">
              <button ref={dialogoNaoRef} type="button" className="k-bt" onClick={fecharDialogo}>
                Cancelar
              </button>
              <button type="button" className="k-bt pri" onClick={() => void finalizarTela()} disabled={!finalizaveis.length}>
                Finalizar {finalizaveis.length} pedido{finalizaveis.length === 1 ? '' : 's'}
              </button>
            </div>
          </div>
        </>
      )}

      {/* "Liberar com a senha do gerente" (mig 547): por cima da gaveta ⚙; o Esc fecha só ele. */}
      {pedindoSenha && <KdsLiberarTela aoFechar={fecharPedidoDeSenha} aoLiberar={liberarTela} />}

      {/* A medida da cozinha, com o teclado de números da tela. O Esc fecha; tocar fora, não. */}
      {medidaAberta && (
        <PedidoDeMedida key={medidaAberta.aviso.id} aberto={medidaAberta} m={medidas} aoCiente={ciente} aoMudar={() => void recuperarPendentes()} avisar={mostrarToque} />
      )}

      {/* A foto certa que a gestão mandou. O Esc fecha; tocar fora, não. */}
      {fotoAberta && (
        <FotoCertaNoKds
          key={fotoAberta.id}
          titulo={fotoAberta.titulo}
          detalhe={fotoAberta.detalhe}
          foto={fotoDoAviso(fotoAberta.ref) ?? ''}
          fechar={fecharFoto}
          ciente={
            avisosNaTela.some((a) => a.id === fotoAberta.id)
              ? () => {
                  fecharFoto();
                  void ciente(fotoAberta);
                }
              : undefined
          }
        />
      )}

      {/* Atalho abriu com ?full=1 → oferece tela cheia (o navegador exige um clique). */}
      {pedirTelaCheia && (
        <button
          type="button"
          onClick={() => {
            document.documentElement.requestFullscreen?.().catch(() => {});
            setPedirTelaCheia(false);
            liberarSom();
            if (uso === 'teclado') senhaRef.current?.focus();
          }}
          className="fixed inset-0 z-[60] grid place-items-center"
          style={{ background: 'rgba(11,17,23,.92)', color: '#fff' }}
        >
          <span className="px-8 py-4 text-lg font-bold" style={{ background: ACAO.fundo, color: ACAO.texto }}>
            Toque para entrar em tela cheia
          </span>
        </button>
      )}

      {temSessao === false && (
        <div className="fixed inset-0 z-[60] grid place-items-center px-4" style={{ background: 'rgba(11,17,23,.94)', color: '#fff' }}>
          <div className="text-center">
            <p className="mb-4 text-lg">Entre para operar o KDS.</p>
            <Link href="/entrar" className="inline-block px-6 py-3 text-sm font-bold" style={{ background: ACAO.fundo, color: ACAO.texto }}>
              Ir para o login
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

// Fase E3 — KDS de ENTREGA (só senha): duas colunas Preparando / Pronto. O pedido
// entra em "Preparando" (recebido/preparo) e chega em "Pronto"; tocar numa senha
// pronta conclui (entrega). Tela limpa, senhas gigantes p/ o balcão de retirada.
function EntregaBoard({
  pedidos,
  onEntregar,
  T,
  esc,
}: {
  pedidos: any[];
  onEntregar: (p: any, de?: string) => void;
  T: { panel: string; panel2: string; border: string; text: string; muted: string };
  esc: number;
}) {
  const preparando = pedidos.filter((p) => p.status === 'recebido' || p.status === 'preparo');
  const pronto = pedidos.filter((p) => p.status === 'pronto');
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <ColunaDeSenhas titulo="Preparando" itens={preparando} cor={COR_STATUS.atencao} onEntregar={onEntregar} T={T} esc={esc} />
      <ColunaDeSenhas titulo="Pronto — chamar / entregar" itens={pronto} cor={COR_STATUS.ok} tocavel onEntregar={onEntregar} T={T} esc={esc} />
    </div>
  );
}

const rotuloDaSenhaNoPainel = (p: any) =>
  p.senha ? rotuloSenha(p.senha, p.senhaPrefixo) : p.mesa ? p.mesa : p.numero ? `#${p.numero}` : '—';

// Uma coluna do painel de entrega. Fica FORA do EntregaBoard (auditoria do KDS, 11/11/2026): declarada dentro dele, era
// um componente novo a cada segundo (o relógio da tela redesenha a página) — o React desmontava as casas e o toque que
// cruzava esse instante se perdia. As casas se medem pelo espaço (a senha "D-123" a 48 px pede ~190 px): com 2/3/4
// colunas fixas a senha passava por cima da vizinha em 1024–1440 px, e a barra escondida não denunciava.
function ColunaDeSenhas({
  titulo,
  itens,
  cor,
  tocavel,
  onEntregar,
  T,
  esc,
}: {
  titulo: string;
  itens: any[];
  cor: CorStatus;
  tocavel?: boolean;
  onEntregar: (p: any, de?: string) => void;
  T: { panel: string; panel2: string; border: string; text: string; muted: string };
  esc: number;
}) {
  return (
    <section className="min-w-0">
      <div className="mb-3 flex items-center gap-2">
        <span className="inline-block h-3 w-3 rounded-full" style={{ background: cor.fundo }} />
        <span className="text-[15px] font-bold uppercase tracking-wider" style={{ color: T.muted, fontFamily: TITULO }}>
          {titulo}
        </span>
        <span className="text-[15px] font-bold" style={{ color: T.muted, fontFamily: MONO }}>{itens.length}</span>
      </div>
      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${Math.round(190 * esc)}px), 1fr))` }}>
        {itens.length === 0 && (
          <div className="col-span-full border border-dashed px-6 py-10 text-center text-sm" style={{ borderColor: T.border, color: T.muted }}>
            Vazio
          </div>
        )}
        {itens.map((p) => (
          <button
            key={p.id}
            type="button"
            disabled={!tocavel}
            onClick={() => tocavel && onEntregar(p, p.status)}
            className="grid min-w-0 place-items-center border font-extrabold tabular-nums [overflow-wrap:anywhere] disabled:cursor-default"
            style={{
              background: tocavel ? cor.fundo : T.panel,
              color: tocavel ? cor.texto : T.text,
              borderColor: tocavel ? cor.fundo : T.border,
              fontFamily: MONO,
              fontSize: Math.round(48 * esc),
              padding: Math.round(22 * esc),
              minHeight: Math.round(96 * esc),
            }}
            title={tocavel ? 'Entregar (concluir)' : undefined}
          >
            {rotuloDaSenhaNoPainel(p)}
            {p.logistica?.status === 130 && (
              <span className="block text-center" style={{ fontSize: Math.round(13 * esc), fontFamily: 'Figtree, sans-serif' }}>
                🛵 entregador da 99 chegou
              </span>
            )}
          </button>
        ))}
      </div>
    </section>
  );
}
