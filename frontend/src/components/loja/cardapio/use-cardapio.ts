'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { avisoDepoisDoNao, perguntaDoRepetido, type PedidoRepetidoPergunta } from './pedido-igual';
import {
  TEMA,
  carregarCliente,
  salvarCliente,
  getClienteToken,
  setClienteToken,
  promocoesRespondida,
  marcarPromocoesRespondida,
  type CartItem,
} from '@/components/loja/tipos';
import { distanciaKm, taxaPorRaio, geocodificar } from '@/lib/geo';
import { cnpjComLetras } from '@/lib/br';
import { areaDoPonto, type AreaNoMapa } from '@/lib/area-entrega';
import { secoesDoCardapio } from '@/lib/secoes-do-cardapio';
import { linhasDoPremio, pontoDoPedido, situacaoDoPremio } from '@/lib/premio-do-plano';
import { capturarOrigem, desfazerRecusa, origemParaPedido, origemRecusada, recusarOrigem } from '@/components/loja/origem-clique';
import type { OrigemClique } from '@/components/loja/origem-clique-regras';
import {
  chaveDoBairro,
  consultaDaRua,
  etapasAtivas,
  falta as faltaDaEtapa,
  foraDaAreaDoRaio,
  pedeBairro,
  type Etapa,
  type EstadoFalta,
  type Falta,
} from './etapas';
import { ruaEscrita } from './endereco-da-entrega';
import { soParaRetirar as itensSoParaRetirar } from './bebida-so-retirada';
import { formasComARecusa, recusaDaRetirada, recusaQueVale, type RetiradaRecusada } from './retirada-recusada';
import { templateDe, type TemplateChave } from './tipos-template';
import { useInteresseDoCardapio } from './interesse-do-cardapio';
import { trocoParaEnviar } from './troco-do-pedido';
import { comNomeCurto, type BairroDoMenu } from './bairro-em-parte';
import { entradasDepois, haSegundos } from './sacola-na-pausa';
import { chaveDaConferencia, codigoDoCupom, conferirNoEnvio, cupomNoEnvio, guardadoNoCampo, type CupomConferido } from './cupom-na-tela';
import { ehObrigatorio, juntarNaSacola, linhaDaSacola, marcadasDeFabrica } from './escolhas-do-produto';
import { avisoDeNovo, cartaoDeNovo, linhasProntas, montarDeNovo, nadaParaRepetir, pedeEscolha, type ItemDeNovo } from './pedir-de-novo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// TODA A LÓGICA DO CARDÁPIO PÚBLICO (`/c/[token]`) — dados, carrinho, checkout, pedido, identidade,
// privacidade e navegação entre as telas. Os templates (Galeria, Balcão, Oferta, Regem Fluxo) só
// desenham; nenhuma regra mora neles (docs/templates-cardapio/00-base-cardapio.md §4.1).
//
// As regras do pedido são as MESMAS do checkout de uma tela que existia antes: idempotência por
// `clientRef`, frete por bairro ou por raio, cupom, prêmio, cashback, nota, encomenda/recorrência,
// origem do anúncio, promoções pelo WhatsApp, QR de mesa e os ramos serviços e indústria. O que
// mudou é a apresentação: o checkout em etapas (`etapas.ts`), o frete "a calcular" antes do
// endereço e o motivo de cada bloqueio dito na tela.

const soNumeros = (v: unknown) => String(v ?? '').replace(/\D/g, '');

const CHK_INICIAL = {
  tipo: 'entrega',
  quando: 'agora',
  agendamento: '',
  rua: '',
  numero: '',
  referencia: '',
  bairroId: '',
  nome: '',
  telefone: '',
  telefone2: '',
  forma: '',
  troco: '',
  /** Tocou em "Não preciso de troco" (`troco-do-pedido.ts`). */
  semTroco: false,
  cupom: '',
  profissional: '',
  cnpj: '',
  // Cupom fiscal: o CPF é opcional no cardápio. Quem marca a caixa passa a ter de preencher.
  cupomFiscal: false,
  cpf: '',
  // A observação GERAL do pedido (mig 346 — "interfone ruim, ligar ao chegar"). Opcional; não vai para o cadastro.
  observacao: '',
  // Distância ou mapa, a rua não achada no mapa (C8, 22/12/2026): o bairro que o cliente diz — o servidor confere a entrega
  // por ele, como o atendente. `pontoPelaRua`: o ponto veio da busca da rua (não do GPS nem do endereço salvo).
  bairroDito: '',
  pontoPelaRua: false,
};

/** O pedido expresso abre com tudo preenchido; o troco ele responde na própria revisão. */
const soFaltaOTroco = (f: Falta) => !f || f.campo === 'troco';

/** Camadas abertas sobre a vitrine, em pilha (o "voltar" do aparelho fecha a de cima). */
export type Camada = 'produto' | 'busca' | 'info' | 'conta' | 'local' | 'regras' | `etapa:${Etapa}`;

export type SituacaoLoja = 'aberta' | 'so_retirada' | 'so_entrega' | 'fechada';

const ehEtapa = (c: Camada | undefined): c is `etapa:${Etapa}` => !!c && c.startsWith('etapa:');

export function useCardapio(token: string, mesa: string, search: { get(nome: string): string | null } | null, temaForcado?: TemplateChave | null) {
  const [menu, setMenu] = useState<any>(null);
  const [temaCliente, setTemaCliente] = useState(''); // '' = segue a loja
  const [prefereDark, setPrefereDark] = useState(false);
  /** Erro de carga do cardápio (antes de existir tela). */
  const [erro, setErro] = useState('');
  /** Motivo de o pedido (ou o endereço) não ter saído — mostrado acima do botão (ERR-140). */
  const [erroEnvio, setErroEnvio] = useState('');
  /**
   * PEDIDO IGUAL em até 30 min (mig 360): o servidor perguntou se é outro pedido igual. `provado`: o cliente entrou pelo
   * link/conta — só então vêm o número, a hora e a situação do outro pedido (V79).
   */
  const [repetido, setRepetido] = useState<PedidoRepetidoPergunta | null>(null);
  /** A retirada recusada para este telefone (mig 629): só com o Pix pago agora, ou nenhuma. Trocou o telefone, não vale mais. */
  const [retiradaRecusada, setRetiradaRecusada] = useState<RetiradaRecusada | null>(null);
  /** O aviso depois do "Não, foi engano" (some ao enviar de novo). */
  const [avisoRepetido, setAvisoRepetido] = useState('');
  const [cat, setCat] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  // Idempotência: 1 ref por carrinho, reenviado em qualquer retry; zera no sucesso.
  const [clientRef, setClientRef] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [ped, setPed] = useState<any>(null);
  const [verificando, setVerificando] = useState(false);
  const [agora, setAgora] = useState<number>(() => Date.now());
  const [chk, setChk] = useState<any>(CHK_INICIAL);
  const [cupomOk, setCupomOk] = useState<any>(null);
  const [sel, setSel] = useState<any>(null);
  const [busca, setBusca] = useState('');
  const [toast, setToast] = useState('');
  const [pulo, setPulo] = useState(0); // "bump" da barra da sacola a cada item que entra
  const [expressoOff, setExpressoOff] = useState(false);

  // ───────────────────────── navegação: camadas em pilha ─────────────────────────
  // Produto, busca, conta, informações e as etapas do checkout abrem por cima da vitrine. O
  // "voltar" do aparelho fecha a camada de cima em vez de sair do cardápio: enquanto há camada
  // aberta, existe UMA entrada nossa no histórico do navegador.
  const [pilha, setPilha] = useState<Camada[]>([]);
  const entradaHist = useRef(false);
  const ignorarPop = useRef(false);
  const pilhaRef = useRef<Camada[]>([]);
  pilhaRef.current = pilha;
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (pilha.length > 0 && !entradaHist.current) {
      window.history.pushState({ lpMenu: true }, '');
      entradaHist.current = true;
    } else if (pilha.length === 0 && entradaHist.current) {
      entradaHist.current = false;
      ignorarPop.current = true;
      window.history.back();
    }
  }, [pilha.length]);
  useEffect(() => {
    const onPop = () => {
      if (ignorarPop.current) {
        ignorarPop.current = false;
        // Fechou tudo e reabriu antes de o navegador voltar: a entrada nova foi a consumida.
        if (pilhaRef.current.length > 0) window.history.pushState({ lpMenu: true }, '');
        return;
      }
      if (!entradaHist.current) return;
      entradaHist.current = false; // o navegador consumiu a nossa entrada
      setPilha((p) => p.slice(0, -1));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const topo = pilha[pilha.length - 1];
  const abrir = useCallback((c: Camada) => setPilha((p) => (p[p.length - 1] === c ? p : [...p, c])), []);
  const voltar = useCallback(() => setPilha((p) => p.slice(0, -1)), []);
  const fecharTudo = useCallback(() => setPilha([]), []);
  const checkoutAberto = pilha.some((c) => ehEtapa(c));
  // A etapa à mostra é a última aberta — continua valendo com um produto aberto por cima dela.
  const camadaEtapa = [...pilha].reverse().find((c) => ehEtapa(c));
  const etapaAtual: Etapa | null = camadaEtapa ? (camadaEtapa.slice(6) as Etapa) : null;

  // Toast curto (item na sacola, cupom, código copiado); a frase comprida fica o tempo de ler.
  const toastT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const avisar = useCallback((m: string) => {
    setToast(m);
    if (toastT.current) clearTimeout(toastT.current);
    toastT.current = setTimeout(() => setToast(''), Math.max(2400, m.length * 60));
  }, []);
  useEffect(() => () => { if (toastT.current) clearTimeout(toastT.current); }, []);

  // Funil (F4): beacons ANÔNIMOS das etapas (uma vez por etapa/sessão). Best-effort,
  // nunca quebra a UX. Sessão gerada por visita; sem PII.
  const sessRef = useRef<string>('');
  if (!sessRef.current) sessRef.current = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const beaconEnviados = useRef<Set<string>>(new Set());
  const beacon = useCallback(
    (tipo: string, meta?: any) => {
      if (!token || beaconEnviados.current.has(tipo)) return;
      beaconEnviados.current.add(tipo);
      void api.cardapioEvento(token, sessRef.current, tipo, meta).catch(() => {});
    },
    [token],
  );
  useEffect(() => { if (menu) beacon('view_menu'); }, [menu, beacon]);
  useEffect(() => { if (cart.length > 0) beacon('add_carrinho'); }, [cart, beacon]);
  useEffect(() => { if (checkoutAberto) beacon('checkout'); }, [checkoutAberto, beacon]);
  useEffect(() => {
    // Funil por etapa (o servidor já aceitava `pagamento` e a tela nunca o enviou).
    if (etapaAtual === 'entrega') beacon('etapa_entrega');
    else if (etapaAtual === 'dados') beacon('etapa_dados');
    else if (etapaAtual === 'pagamento' || etapaAtual === 'revisar') beacon('pagamento');
  }, [etapaAtual, beacon]);
  useEffect(() => { if (ped?.pedidoId) beacon('pedido'); }, [ped, beacon]);

  const [ultimoPedido, setUltimoPedido] = useState<any>(null);
  const [ident, setIdent] = useState(0);
  // Recalcula a cada render: o token nasce no 1º pedido, no login por código e no link `?u=`.
  const temCliente = typeof window !== 'undefined' && !!getClienteToken(token);

  // ───────────────────────── carga do cardápio ─────────────────────────
  // `?evento=natal` no link = prévia de um evento sazonal (o "Ver prévia" do painel).
  const previaEvento = search?.get('evento') ?? '';
  const carregar = useCallback(async () => {
    try {
      // A mesa do QR (mig 609, P-5): na loja em modo mesa, o servidor devolve o preço do balcão — o que a comanda cobra.
      setMenu(await api.cardapioMenu(token, previaEvento, mesa || null));
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Cardápio indisponível');
    }
  }, [token, previaEvento, mesa]);
  useEffect(() => {
    carregar();
  }, [carregar]);

  // Prefill: dados do cliente lembrados neste aparelho.
  useEffect(() => {
    if (!menu) return;
    const c = carregarCliente(token);
    if (Object.keys(c).length) setChk((s: any) => ({ ...s, ...c }));
  }, [menu, token]);

  const loja = menu?.loja;
  const isServico = loja?.ramo === 'servicos';
  const isIndustria = loja?.ramo === 'industria';
  const produtos: any[] = useMemo(() => menu?.produtos ?? [], [menu]);
  const bairros: any[] = useMemo(() => (menu?.bairros ?? []).map(comNomeCurto), [menu]);
  // Distância (faixas) ou área DESENHADA no mapa (mig 425): as duas acham a entrega pelo PONTO do cliente (não pelo bairro).
  const areaMapa = loja?.areaModo === 'mapa';
  const areaRaio = loja?.areaModo === 'raio';
  const precisaPonto = areaRaio || areaMapa;
  const areasMapa: AreaNoMapa[] = useMemo(() => (Array.isArray(menu?.areas) ? menu.areas : []), [menu]);
  const template: TemplateChave = temaForcado ?? templateDe(loja?.menuTheme);
  const mesaDireta = menu?.modo === 'mesa' && !!mesa;

  // Personalização do tema (botão "Editar tema"): cor primária + chaves de exibição.
  const tc = loja?.temaConfig ?? {};
  const accent: string = tc.corPrimaria || TEMA[loja?.ramo] || '#E2A340';
  // Cor do cabeçalho escolhida pela loja ("Editar tema"): pinta o bloco com o nome da loja.
  // Sem cor de fundo escolhida, vale o cabeçalho do template (a cor do texto sozinha não se aplica).
  const corCabecalho: string | null = tc.corCabecalho || null;
  const corTextoCabecalho: string = tc.corTextoCabecalho || '#ffffff';
  const showDestaques = tc.mostrarDestaques !== false;
  const showBanner = tc.mostrarBanner !== false;
  const showUltimos = tc.mostrarUltimos !== false;
  const bannerIntervalo = Math.max(1, Number(tc.bannerIntervalo) || 2);

  // ───────────────────────── privacidade: origem do anúncio ─────────────────────────
  // De onde o cliente veio (link de anúncio, trilha C): só na loja que mede anúncios e nunca no
  // QR da mesa. Lido UMA vez por carregamento; guardado só nesta aba (`origem-clique.ts`).
  const [origem, setOrigem] = useState<OrigemClique | null>(null);
  const [origemDesfazer, setOrigemDesfazer] = useState<OrigemClique | null>(null); // para o "Desfazer"
  const origemLida = useRef(false);
  const medeAnuncios = !!loja?.medeAnuncios && !mesa;
  useEffect(() => {
    if (!menu || origemLida.current) return;
    origemLida.current = true;
    if (medeAnuncios) setOrigem(capturarOrigem(token, search));
  }, [menu, medeAnuncios, token, search]);
  function recusarOrigemPedido() {
    setOrigemDesfazer(origem);
    recusarOrigem(token);
    setOrigem(null);
  }
  function desfazerRecusaOrigem() {
    desfazerRecusa(token, origemDesfazer);
    setOrigem(origemDesfazer);
    setOrigemDesfazer(null);
  }
  const estadoOrigem: 'aviso' | 'recusado' | null = !medeAnuncios
    ? null
    : origem
      ? 'aviso'
      : origemDesfazer && origemRecusada(token)
        ? 'recusado'
        : null;

  // ───────────────────────── promoções pelo WhatsApp ─────────────────────────
  // Na loja que manda promoção, a caixinha aparece no PRIMEIRO pedido deste aparelho, já marcada;
  // respondida, não volta (o cliente identificado que já respondeu em outro aparelho também não é
  // perguntado). Nunca no QR da mesa.
  const promoLoja = (loja?.promocoes ?? null) as { frase: string; apoio: string } | null;
  const [promoRespondida, setPromoRespondida] = useState(true); // até ler o aparelho, não pergunta
  const [promoMarcada, setPromoMarcada] = useState(true);
  useEffect(() => {
    setPromoRespondida(promocoesRespondida(token));
  }, [token]);
  const perguntaPromocoes = !!promoLoja && !mesa && !promoRespondida;
  // A frase de ciência acima do botão que envia (31/12/2026): o texto é do servidor, e o pedido leva a versão que apareceu. Na mesa,
  // pelo QR, o pedido é da comanda e não tem cliente.
  const ciencia: { versao: string; texto: string; detalhe: string } | null = !mesa && loja?.ciencia?.texto ? loja.ciencia : null;

  // ───────────────────────── identidade do cliente ─────────────────────────
  // Identidade por link no ?u=. Aceita slug curto (resolve no servidor) ou o
  // token JWT assinado (legado). Não expõe nome/telefone na URL.
  useEffect(() => {
    const u = search?.get('u');
    if (!u) return;
    if (u.includes('.')) {
      setClienteToken(token, u);
      setIdent((n) => n + 1);
    } else {
      api.cardapioResolverLink(token, u).then((r: any) => {
        if (r?.clienteToken) {
          setClienteToken(token, r.clienteToken);
          setIdent((n) => n + 1);
        }
      }).catch(() => {});
    }
  }, [search, token]);

  // Compat: link antigo com ?nome=...&tel=... (só prefill, sem identidade).
  useEffect(() => {
    const nome = search?.get('nome');
    const tel = search?.get('tel');
    if (!nome && !tel) return;
    setChk((s: any) => ({ ...s, nome: s.nome || nome || '', telefone: s.telefone || tel || '' }));
  }, [search]);

  // Cliente identificado: perfil (endereços, último pedido completo) e pré-preenchimento.
  const [perfil, setPerfil] = useState<any>(null);
  const [enderecosSalvos, setEnderecosSalvos] = useState<any[]>([]);
  const recarregarPerfil = useCallback(async () => {
    const ct = getClienteToken(token);
    if (!ct) {
      setPerfil(null);
      setEnderecosSalvos([]);
      return null;
    }
    try {
      const p: any = await api.clientePerfil(token, ct);
      setPerfil(p);
      setEnderecosSalvos(p.enderecos ?? []);
      return p;
    } catch {
      return null; /* sem perfil: lista vazia */
    }
  }, [token]);
  useEffect(() => {
    const ct = getClienteToken(token);
    if (!menu || !ct) return;
    recarregarPerfil().then((p: any) => {
      if (!p) return;
      // Já respondeu sobre as promoções (aqui ou em outro aparelho): o checkout não pergunta de novo.
      if (p.promocoes?.respondeu) {
        marcarPromocoesRespondida(token);
        setPromoRespondida(true);
      }
      const pr = (p.enderecos ?? []).find((e: any) => e.principal) ?? (p.enderecos ?? [])[0];
      setChk((s: any) => ({
        ...s,
        nome: s.nome || p.cliente?.nome || '',
        telefone: s.telefone || p.cliente?.telefone || '',
        // O "R" que um pedido antigo deixou no aparelho (ERR-2008) cede ao endereço salvo na conta.
        rua: (ruaEscrita(s.rua) ? s.rua : pr?.logradouro || s.rua) || '',
        numero: s.numero || pr?.numero || '',
        referencia: s.referencia || pr?.referencia || pr?.complemento || '',
        bairroId: s.bairroId || pr?.bairroId || '',
        lat: s.lat || pr?.lat || '',
        lng: s.lng || pr?.lng || '',
      }));
    });
  }, [menu, token, ident, recarregarPerfil]);

  // O cardápio para o cliente identificado (F8 do perfil do cliente): só com o módulo ligado (`loja.interesse`) e com a
  // prova (o `clienteToken` do código). O servidor manda ids; aqui viram os produtos do cardápio (o que saiu ou esgotou
  // não aparece). Sem as recomendações, só o "seu de sempre" (vem dos pedidos).
  const [paraVoceIds, setParaVoceIds] = useState<{ deSempre: string | null; voceViu: string[]; ordemCategorias: string[] } | null>(null);
  useEffect(() => {
    const ct = getClienteToken(token);
    if (!menu || (menu as any)?.loja?.interesse !== true || !ct) {
      setParaVoceIds(null);
      return;
    }
    let vivo = true;
    api
      .cardapioParaVoce(token, ct)
      .then((r: any) => vivo && setParaVoceIds(r ?? null))
      .catch(() => vivo && setParaVoceIds(null));
    return () => {
      vivo = false;
    };
  }, [menu, token, ident]);
  const paraVoce = useMemo(() => {
    if (!paraVoceIds) return null;
    const porId = new Map(produtos.map((p: any) => [String(p.id), p]));
    const vale = (id: string | null) => {
      const p: any = id ? porId.get(String(id)) : null;
      return p && !p.esgotado ? p : null;
    };
    const sempre = vale(paraVoceIds.deSempre);
    const viu = (paraVoceIds.voceViu ?? []).map(vale).filter(Boolean);
    const ordemCategorias = (paraVoceIds.ordemCategorias ?? []).map(String);
    if (!sempre && !viu.length && !ordemCategorias.length) return null;
    const nome = String(perfil?.cliente?.nome ?? '').trim().split(/\s+/)[0] || null;
    return { sempre, viu, ordemCategorias, nome };
  }, [paraVoceIds, produtos, perfil]);

  // Último pedido do cliente ("Peça de novo").
  useEffect(() => {
    if (!menu) return;
    const tel = soNumeros(chk.telefone);
    if (tel.length < 10) {
      setUltimoPedido(null);
      return;
    }
    api.cardapioUltimoPedido(token, getClienteToken(token) || undefined).then(setUltimoPedido).catch(() => setUltimoPedido(null));
  }, [menu, token, chk.telefone, ident]);
  const pecaDeNovo = useMemo(() => cartaoDeNovo(montarDeNovo(ultimoPedido?.itens, produtos)), [ultimoPedido, produtos]);

  // Modo raio ou mapa: se o endereço não tem coordenadas, geocodifica o endereço
  // digitado (CEP/rua) para calcular o frete (pela distância ou pela área).
  // C8 (22/12/2026): a última rua procurada e se foi achada — a não achada abre a saída pelo bairro no checkout; o ponto achado
  // pela rua só vale para a rua que o achou (mudou a rua ou o número, procura de novo; antes, o ponto velho ficava).
  const [buscaDaRua, setBuscaDaRua] = useState<{ q: string; achou: boolean } | null>(null);
  const cidadeDaLoja = loja?.endereco?.cidade ?? '';
  const qDaRua = consultaDaRua(chk.rua, chk.numero, cidadeDaLoja);
  useEffect(() => {
    if (!checkoutAberto || !menu || !precisaPonto || chk.tipo !== 'entrega' || !qDaRua) return;
    // O ponto do GPS ou do endereço salvo vale (é da casa); o achado pela rua vale enquanto a rua for a mesma.
    if (chk.lat && chk.lng && !(chk.pontoPelaRua && buscaDaRua?.q !== qDaRua)) return;
    if (buscaDaRua?.q === qDaRua) return; // esta rua já foi procurada
    const q = qDaRua;
    const t = setTimeout(() => {
      geocodificar(q)
        .then((c) => {
          setBuscaDaRua({ q, achou: !!c });
          // A resposta de uma rua que o cliente já trocou não vale.
          setChk((s: any) => {
            if (consultaDaRua(s.rua, s.numero, cidadeDaLoja) !== q) return s;
            if (c) return { ...s, lat: c.lat, lng: c.lng, pontoPelaRua: true };
            return s.pontoPelaRua ? { ...s, lat: '', lng: '', pontoPelaRua: false } : s;
          });
        })
        .catch(() => setBuscaDaRua({ q, achou: false }));
    }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkoutAberto, menu, precisaPonto, qDaRua, chk.tipo, chk.lat, chk.lng, chk.pontoPelaRua, buscaDaRua]);

  // Prefill do nome pelo telefone (se a fidelidade estiver ativa).
  useEffect(() => {
    const tel = soNumeros(chk.telefone);
    if (!loja?.fidelidadeAtiva || tel.length < 8 || (chk.nome ?? '').trim()) return;
    const t = setTimeout(async () => {
      try {
        const r: any = await api.cardapioPontos(token, getClienteToken(token) || undefined);
        if (r?.nome) setChk((s: any) => (s.nome ? s : { ...s, nome: r.nome }));
      } catch {
        /* ignora */
      }
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chk.telefone, chk.nome, menu, token]);

  // ───────────────────────── aparência: claro/escuro ─────────────────────────
  // O lojista escolhe (loja.tema: claro|escuro|auto); o cliente pode alternar (guardado por
  // cardápio no aparelho). 'auto' segue o sistema do cliente.
  useEffect(() => {
    try {
      setTemaCliente(localStorage.getItem(`cardapio_tema_${token}`) || '');
    } catch {}
    if (typeof window !== 'undefined' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      setPrefereDark(mq.matches);
      const on = (e: MediaQueryListEvent) => setPrefereDark(e.matches);
      mq.addEventListener?.('change', on);
      return () => mq.removeEventListener?.('change', on);
    }
  }, [token]);
  const temaBase = temaCliente || loja?.tema || 'claro';
  const dark = temaBase === 'escuro' || (temaBase === 'auto' && prefereDark);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('tema-escuro', dark);
    return () => document.body.classList.remove('tema-escuro');
  }, [dark]);
  function alternarTema() {
    const prox = dark ? 'claro' : 'escuro';
    setTemaCliente(prox);
    try {
      localStorage.setItem(`cardapio_tema_${token}`, prox);
    } catch {}
  }

  // ───────────────────────── vitrine: seções, destaques, busca ─────────────────────────
  const destaques = useMemo(
    () =>
      produtos
        .filter((p) => !p.esgotado && (p.destaque || (p.selos ?? []).some((s: string) => ['novo', 'mais_pedido'].includes(s))))
        .slice(0, 12),
    [produtos],
  );
  const produtosPromo = useMemo(() => produtos.filter((p) => p.precoDe != null && !p.esgotado), [produtos]);
  /** Seções da vitrine: produtos sem categoria primeiro (sem título), depois cada categoria com produto (numa passagem: DES-R1-33). */
  const secoes = useMemo(() => secoesDoCardapio(menu?.categorias ?? [], produtos), [menu, produtos]);
  const resultadosBusca = useMemo(() => {
    const q = busca.trim().toLowerCase();
    if (!q) return [];
    return produtos.filter((p) => `${p.nome} ${p.descricao ?? ''}`.toLowerCase().includes(q));
  }, [produtos, busca]);
  // Os cliques (F4 do perfil do cliente): produto aberto, carrinho e busca — só com o módulo ligado (`loja.interesse`).
  const interesse = useInteresseDoCardapio({
    token,
    sessao: sessRef.current,
    ativo: (menu as any)?.loja?.interesse === true,
    topo,
    produtoAbertoId: sel?.id ? String(sel.id) : null,
    busca,
    resultados: resultadosBusca.length,
  });

  // ───────────────────────── carrinho ─────────────────────────
  const total = useMemo(() => cart.reduce((s, i) => s + i.preco * i.qtd, 0), [cart]);
  const qtdItens = cart.reduce((s, i) => s + i.qtd, 0);
  // Quando cada item entrou na sacola: a loja que pausa no meio deixa quem já montava o pedido terminar (`sacola-na-pausa.ts`).
  const entradas = useRef<{ em: number[]; qtd: number }>({ em: [], qtd: 0 });
  useEffect(() => {
    entradas.current = { em: entradasDepois(entradas.current.em, entradas.current.qtd, qtdItens, Date.now()), qtd: qtdItens };
  }, [qtdItens]);

  /** Produto que pede escolha antes de entrar na sacola (variação ou grupo obrigatório). */
  const precisaEscolha = useCallback(
    (p: any) => (p?.variacoes?.length ?? 0) > 0 || (p?.grupos ?? []).some(ehObrigatorio),
    [],
  );

  function onAdd(item: CartItem) {
    interesse.adicionado(item.produtoId);
    setCart((c) => juntarNaSacola(c, [item]));
    setSel(null);
    setPulo((n) => n + 1);
    // Com a sacola aberta, o item já aparece na lista: o aviso só cobriria o total.
    if (!checkoutAberto) avisar(`${item.nome} está na sacola`);
  }
  /** Fecha o produto (camada de cima) e põe o item na sacola. No "Pedir de novo", o próximo que pede escolha entra no lugar. */
  function adicionarDoProduto(item: CartItem) {
    onAdd(item);
    filaDeEscolha.current = filaDeEscolha.current.slice(1);
    const [proximo] = filaDeEscolha.current;
    if (proximo) {
      abrirDaFila();
      avisar(`${item.nome} está na sacola. ${pedeEscolha(proximo)}`);
      return;
    }
    setPilha((p) => (p[p.length - 1] === 'produto' ? p.slice(0, -1) : p));
  }
  function abrirProduto(p: any) {
    if (!p || p.esgotado) return;
    setSel(p);
    abrir('produto');
  }
  // LINK DIRETO DO PRODUTO (`?produto=<id>` — o robô do WhatsApp manda o link do X-Bacon, não o cardápio inteiro;
  // Fase 5, F2): abre o produto assim que o cardápio carrega, uma vez só. Produto que saiu ou está esgotado: fica o
  // cardápio, sem erro.
  const produtoDoLinkRef = useRef(false);
  useEffect(() => {
    const alvo = search?.get('produto');
    if (!alvo || produtoDoLinkRef.current || !produtos.length) return;
    produtoDoLinkRef.current = true;
    const p = produtos.find((x: any) => x.id === alvo);
    if (p && !p.esgotado) abrirProduto(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, produtos]);
  // LINK DIRETO DE SUA CONTA (`?conta=beneficios` — o botão "Ver meu saldo" do aviso do cashback; Onda 3): abre Sua
  // conta na aba pedida assim que o cardápio carrega, uma vez só.
  const [abaInicialConta, setAbaInicialConta] = useState<'pedidos' | 'beneficios' | 'perfil' | null>(null);
  const contaDoLinkRef = useRef(false);
  useEffect(() => {
    const alvo = search?.get('conta');
    if (!menu || contaDoLinkRef.current || (alvo !== 'beneficios' && alvo !== 'pedidos' && alvo !== 'perfil')) return;
    contaDoLinkRef.current = true;
    setAbaInicialConta(alvo);
    abrir('conta');
  }, [search, menu, abrir]);
  /**
   * "+" direto (produto sem escolha obrigatória): entra como entraria pelo produto — com as
   * opções que o cadastro traz pré-marcadas ("Talheres? Sim"), respeitando o máximo do grupo.
   * Produto que pede escolha abre a tela dele.
   */
  function adicionarRapido(p: any) {
    if (!p || p.esgotado) return;
    const full = produtos.find((x: any) => x.id === p.id) ?? p;
    if (precisaEscolha(full)) return abrirProduto(full);
    onAdd(linhaDaSacola(full, { complementos: marcadasDeFabrica(full.grupos), obs: '', qtd: 1 }));
  }
  function mudarQtd(key: string, d: number) {
    setCart((c) => c.map((i) => (i.key === key ? { ...i, qtd: i.qtd + d } : i)).filter((i) => i.qtd > 0));
  }
  function removeItem(key: string) {
    setCart((c) => c.filter((i) => i.key !== key));
  }

  // "PEDIR DE NOVO" (ERR-1917; a conta está em `pedir-de-novo.ts`): o que dá para pedir igual entra na sacola; o que pede
  // escolha abre a tela do produto, um por vez — o primeiro desta fila é o que está aberto.
  const filaDeEscolha = useRef<ItemDeNovo[]>([]);
  const vezDoProduto = useRef(0);
  function abrirDaFila() {
    const [item] = filaDeEscolha.current;
    if (!item) return;
    vezDoProduto.current += 1;
    // `vez`: a tela nasce de novo a cada item, também quando o próximo é o mesmo produto.
    setSel({ ...item.produto, inicial: item.escolhas, vez: vezDoProduto.current });
    abrir('produto');
  }
  // Fechou a tela sem escolher: o "Pedir de novo" para aqui e diz o que não entrou.
  useEffect(() => {
    if (!filaDeEscolha.current.length || pilha.includes('produto')) return;
    avisar(`Ficou de fora: ${filaDeEscolha.current.map((i) => i.produto.nome).join(', ')}`);
    filaDeEscolha.current = [];
  }, [pilha, avisar]);
  /** Leva o pedido antigo para a sacola. Devolve o motivo quando nada dele pode entrar (quem chamou mostra). */
  function reordenar(itens: any[]): string | null {
    const d = montarDeNovo(itens, produtos);
    if (!d.itens.length) return nadaParaRepetir(d);
    const prontas = linhasProntas(d);
    fecharTudo();
    if (prontas.length) {
      for (const l of prontas) interesse.adicionado(l.produtoId);
      setCart((c) => juntarNaSacola(c, prontas));
      setPulo((n) => n + 1);
    }
    filaDeEscolha.current = d.itens.filter((i) => !i.pronto);
    abrirDaFila();
    avisar(avisoDeNovo(d));
    return null;
  }
  // Com a resposta a caminho, o botão espera: o segundo toque punha o pedido em dobro na sacola.
  const [repetindo, setRepetindo] = useState(false);
  async function reordenarUltimo() {
    const ct = getClienteToken(token);
    if (!ct || !ultimoPedido || repetindo) return;
    setRepetindo(true);
    try {
      const r: any = await api.clientePedirDeNovo(token, ultimoPedido.id, ct);
      const motivo = reordenar(r.itens);
      if (motivo) avisar(motivo);
    } catch (e) {
      // A recusa com motivo (o pedido foi um prêmio, e não há outro para usar) é dita como veio.
      avisar(e instanceof ApiError && e.status === 400 ? e.message : 'Não foi possível repetir o pedido agora.');
    } finally {
      setRepetindo(false);
    }
  }

  // "Peça também" inteligente: cadastro vinculado (prioridade) → senão os destaques.
  const upsell = useMemo(
    () => produtos.filter((p) => p.destaque && !p.esgotado && !cart.some((c) => c.produtoId === p.id)).slice(0, 6),
    [produtos, cart],
  );
  const [pecaTambem, setPecaTambem] = useState<any[]>([]);
  useEffect(() => {
    if (!checkoutAberto || cart.length === 0) return;
    let cancel = false;
    const ids = [...new Set(cart.map((c) => c.produtoId))];
    api
      .cardapioPecaTambem(token, ids, mesa || null)
      .then((r: any) => {
        if (!cancel)
          setPecaTambem(
            Array.isArray(r) ? r.map((p: any) => ({ ...p, precoVenda: p.preco, imagemRef: p.imagem })) : [],
          );
      })
      .catch(() => {
        if (!cancel) setPecaTambem([]);
      });
    return () => {
      cancel = true;
    };
  }, [checkoutAberto, cart, token, mesa]);
  const upsellFinal = (pecaTambem.length ? pecaTambem : upsell).filter((p: any) => !cart.some((c) => c.produtoId === p.id));

  // ───────────────────────── situação da loja (base §5.5) ─────────────────────────
  const tp = menu?.tipos ?? { delivery: true };
  const temPorTipo = !!menu?.abertoPorTipo;
  const abt = menu?.abertoPorTipo ?? {};
  const habEntrega = !!tp.delivery && !isServico;
  const habRetirada = !!tp.retirada || !!tp.local;
  const entregaAberta = habEntrega && (!temPorTipo || abt.entrega !== false);
  const retiradaAberta = habRetirada && (!temPorTipo || abt.retirada !== false || abt.local !== false);
  // Fechada = nenhum modo disponível agora. No payload antigo (sem abertoPorTipo), vale o geral.
  const fechada = temPorTipo ? !entregaAberta && !retiradaAberta : menu?.abertaAgora === false;
  // Encomenda (mig 186): food/varejo só oferecem data futura se a loja liga o modo.
  const enc = loja?.encomenda;
  const encAtiva = !isServico && !isIndustria && enc?.ativa === true;
  // Pedido agendado (mig 455, D4): o pedido comum com hora marcada numa janela de 15 min — o dia e a janela vêm de
  // `agendado/janelas`. Com os dois ligados, "Agendar" é o agendado e a encomenda vira a opção "Encomenda" (G1).
  const agendado = loja?.agendado ?? null;
  const agAtivo = !isServico && !isIndustria && agendado?.ativo === true;
  // `modo` do agendamento: 'agendado' (janelas) ou 'encomenda' (data e hora livres, como antes).
  const modoAgenda: 'agendado' | 'encomenda' = agAtivo && chk.modoAgenda !== 'encomenda' ? 'agendado' : 'encomenda';
  // Loja fechada com encomenda ou agendado: o pedido só pode ser agendado.
  const soAgendado = fechada && (encAtiva || agAtivo);
  const agendar = isServico || ((encAtiva || agAtivo) && (chk.quando === 'agendar' || soAgendado));
  const fechadaSemAgenda = fechada && !agendar;
  const situacao: SituacaoLoja = fechada
    ? 'fechada'
    : habEntrega && !entregaAberta && retiradaAberta
      ? 'so_retirada'
      : habRetirada && !retiradaAberta && entregaAberta
        ? 'so_entrega'
        : 'aberta';
  // O que o cliente pode escolher: o tipo habilitado e aberto agora (ou qualquer habilitado, se o
  // pedido só pode ser agendado — o servidor libera a encomenda mesmo com a loja fechada).
  const dispEntrega = habEntrega && (soAgendado || entregaAberta);
  const dispRetirada = habRetirada && (soAgendado || retiradaAberta);
  const tipoDisponivel = isServico ? true : chk.tipo === 'entrega' ? dispEntrega : dispRetirada;

  // Tipo padrão respeita a config e o que está aberto (se só há retirada, começa em retirada).
  useEffect(() => {
    if (!menu || isServico) return;
    setChk((s: any) => {
      const ok = s.tipo === 'entrega' ? dispEntrega : dispRetirada;
      if (ok) return s;
      if (dispEntrega) return { ...s, tipo: 'entrega' };
      if (dispRetirada) return { ...s, tipo: 'retirada' };
      // nada aberto: fica no tipo que a loja oferece (o botão final é que bloqueia)
      const hab = (s.tipo === 'entrega' && habEntrega) || (s.tipo === 'retirada' && habRetirada);
      return hab ? s : { ...s, tipo: habEntrega ? 'entrega' : 'retirada' };
    });
  }, [menu, isServico, dispEntrega, dispRetirada, habEntrega, habRetirada]);
  // G5 (mig 455): o pedido agendado vai no Pix na hora quando a loja tem o Pix online — as outras formas saem da lista
  // (a escolhida que não serve é desfeita; o servidor recusa de novo).
  const soPix = agendar && agAtivo && modoAgenda === 'agendado' && agendado?.pixObrigatorio === true;
  // A retirada de quem não busca (mig 629): a recusa do servidor vale para este telefone, na retirada; "pagar antes" deixa só o Pix.
  const recusaRetirada = isServico ? null : recusaQueVale(retiradaRecusada, chk);
  const pagamentosDoPedido: string[] = formasComARecusa(
    soPix ? (loja?.pagamentos ?? []).filter((p: string) => p === 'pix') : loja?.pagamentos ?? [],
    recusaRetirada,
  );
  const soOPix = soPix || recusaRetirada === 'pagar_antes';
  useEffect(() => {
    if (soOPix) setChk((s: any) => (s.forma && s.forma !== 'pix' ? { ...s, forma: '', bandeira: '' } : s));
  }, [soOPix]);
  // Loja fechada com encomenda: "o quanto antes" não existe.
  useEffect(() => {
    if (soAgendado) setChk((s: any) => (s.quando === 'agendar' ? s : { ...s, quando: 'agendar' }));
  }, [soAgendado]);

  // ───────────────────────── frete, cupom, benefícios, totais ─────────────────────────
  const entregaSel = !isServico && chk.tipo === 'entrega';
  // Área DESENHADA no mapa (mig 425): a de cima da lista que contém o ponto do cliente (a mesma conta do servidor).
  const temPonto = chk.lat != null && chk.lat !== '' && chk.lng != null && chk.lng !== '';
  const areaDaEntrega = useMemo(
    () => (entregaSel && areaMapa && temPonto ? areaDoPonto(areasMapa, Number(chk.lat), Number(chk.lng)) : null),
    [entregaSel, areaMapa, temPonto, areasMapa, chk.lat, chk.lng],
  );
  const km = useMemo(
    () => (areaRaio ? distanciaKm(loja?.lojaLat, loja?.lojaLng, chk.lat, chk.lng) : null),
    [areaRaio, loja, chk.lat, chk.lng],
  );
  const bairroSel = bairros.find((b) => b.id === chk.bairroId);
  // O bairro que a loja atende só em parte: o cliente confirma o endereço antes de pagar (só na loja que cobra pelo bairro da lista).
  const bairroEmParte: BairroDoMenu | null = entregaSel && !precisaPonto && bairroSel?.soEmParte ? bairroSel : null;
  // Além da maior faixa (ERR-470) ou fora de todas as áreas desenhadas, pelo PONTO: o pedido não sai — antes até do frete
  // grátis e do cupom (o servidor recusa igual).
  const foraPeloPonto = useMemo(() => {
    if (!entregaSel) return null;
    if (areaRaio) return foraDaAreaDoRaio(loja?.raios, km);
    if (areaMapa && temPonto && !areaDaEntrega) return { mapa: true as const };
    return null;
  }, [entregaSel, areaRaio, areaMapa, temPonto, areaDaEntrega, loja, km]);
  // C8 (22/12/2026, a primeira noite do Mister Burguer só no Regem): a rua que o mapa do navegador não acha (ou que achou
  // fora da área sem o bairro) abre a saída pelo BAIRRO — o servidor confere pela MESMA conta do pedido e pela regra do
  // atendente (o bairro inteiro numa área, ou o da lista da loja; o cortado pelas áreas pede a localização).
  const ofereceBairro = pedeBairro({
    entrega: entregaSel,
    precisaPonto,
    temPonto,
    pontoPelaRua: !!chk.pontoPelaRua,
    foraPeloPonto: !!foraPeloPonto,
    ruaProcurada: !!qDaRua && buscaDaRua?.q === qDaRua,
  });
  const chaveBairro = chaveDoBairro(chk.rua, chk.numero, chk.bairroDito);
  const [conferenciaDoBairro, setConferenciaDoBairro] = useState<{ chave: string; r: any; erro?: string } | null>(null);
  const [conferindoBairro, setConferindoBairro] = useState(false);
  const bairroDitoTexto = String(chk.bairroDito ?? '').trim();
  useEffect(() => {
    if (!ofereceBairro || bairroDitoTexto.length < 2) return;
    // A falha de passagem (rede, limite) não prende: mexer no campo e voltar ao mesmo texto confere de novo.
    if (conferenciaDoBairro?.chave === chaveBairro && !conferenciaDoBairro.erro) return;
    const chave = chaveBairro;
    const t = setTimeout(() => {
      setConferindoBairro(true);
      api
        .cardapioConferirEntrega(token, { rua: String(chk.rua ?? '').trim(), numero: String(chk.numero ?? '').trim() || undefined, bairro: bairroDitoTexto })
        .then((r: any) => setConferenciaDoBairro({ chave, r }))
        .catch((e: unknown) => setConferenciaDoBairro({ chave, r: null, erro: e instanceof Error ? e.message : 'Não deu para conferir o bairro agora.' }))
        .finally(() => setConferindoBairro(false));
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ofereceBairro, chaveBairro, bairroDitoTexto, token]);
  // Só a resposta DESTA rua, número e bairro vale (V64); o ponto do GPS, quando chega, vence.
  const conferenciaAtual = ofereceBairro && conferenciaDoBairro?.chave === chaveBairro ? conferenciaDoBairro : null;
  const entregaPeloBairro = conferenciaAtual?.r?.situacao === 'ok' ? conferenciaAtual.r : null;
  const foraDaArea = useMemo(() => {
    if (entregaPeloBairro) return null; // o bairro decidiu: o ponto achado pela rua (sem o bairro) não vale
    if (conferenciaAtual?.r?.situacao === 'fora' && !temPonto) return { mapa: true as const };
    return foraPeloPonto;
  }, [entregaPeloBairro, conferenciaAtual, temPonto, foraPeloPonto]);
  // A área que decide a taxa: a do ponto ou a do bairro (o pedido mínimo, o "frete grátis acima de" e o tempo dela).
  const areaDecidida = entregaPeloBairro ?? areaDaEntrega;
  // Frete grátis só se o limite for > 0 (0/vazio = função desligada). No modo mapa, o da ÁREA vence o da loja.
  const limiteGratis = areaDecidida?.freteGratisAcima ?? loja?.freteGratisAcima;
  const freteGratisAcima = limiteGratis != null && Number(limiteGratis) > 0 ? Number(limiteGratis) : null;
  const gratisAcima = freteGratisAcima != null && total >= freteGratisAcima;
  // O pedido mínimo da área (só os itens; a taxa não conta) — o servidor recusa igual.
  const minimoDaArea =
    areaDecidida?.pedidoMinimo != null && total + 0.005 < Number(areaDecidida.pedidoMinimo) ? { minimo: Number(areaDecidida.pedidoMinimo) } : null;
  // A taxa SEM o cupom (com o "frete grátis acima de" já aplicado) — a que o servidor confere no cupom de frete grátis
  // (PROMO-R1-45) e a que a conferência do cupom guardado leva (PROMO-R1-41). O cupom de frete só zera a que existe.
  const freteSemCupom = useMemo(() => {
    if (!entregaSel) return { taxa: 0, pendente: false };
    if (foraDaArea) return { taxa: 0, pendente: true };
    if (entregaPeloBairro) return { taxa: gratisAcima ? 0 : Number(entregaPeloBairro.taxa ?? 0), pendente: false };
    if (areaMapa && !areaDaEntrega) return { taxa: 0, pendente: true }; // sem localização ainda
    if (gratisAcima) return { taxa: 0, pendente: false };
    if (areaMapa) return { taxa: Number(areaDaEntrega?.taxa ?? 0), pendente: false };
    if (areaRaio) {
      if (km == null) return { taxa: 0, pendente: true }; // sem localização ainda
      return { taxa: taxaPorRaio(loja?.raios ?? [], km), pendente: false };
    }
    if (!bairroSel) return { taxa: 0, pendente: true }; // sem bairro ainda
    return { taxa: Number(bairroSel.taxa ?? 0), pendente: false };
  }, [entregaSel, foraDaArea, entregaPeloBairro, areaMapa, areaDaEntrega, gratisAcima, areaRaio, km, loja, bairroSel]);

  // O PRÊMIO DA FIDELIDADE (ERR-1977): o que o cliente já resgatou entra sozinho no pedido. Quanto ele tira, de qual item da sacola e o
  // que falta para ele entrar saem de `lib/premio-do-plano.ts`, as mesmas contas do servidor. Vem antes da taxa e do cupom porque a loja
  // pode não somar os dois. Mesa e orçamento não usam prêmio.
  const [premios, setPremios] = useState<any[]>([]);
  // `null` = o cliente não mexeu (entra o primeiro); '' = ele desmarcou, ou o servidor disse que o prêmio não vale mais.
  const [premioSel, setPremioSel] = useState<string | null>(null);
  const [versaoDaFidelidade, setVersaoDaFidelidade] = useState(0);
  /** Relê os prêmios, os pontos e o cashback (o cliente resgatou um prêmio, ou o servidor recusou o total da tela). */
  const relerFidelidade = useCallback(() => setVersaoDaFidelidade((n) => n + 1), []);
  const semPremio = mesaDireta || isIndustria;
  useEffect(() => {
    if (!checkoutAberto || !menu || semPremio) return;
    const ct = getClienteToken(token);
    if (!ct) {
      setPremios([]);
      return;
    }
    let vale = true; // só a resposta da leitura mais nova entra (V64)
    api
      .cardapioFidelidadePremios(token, ct)
      .then((l: any) => {
        if (!vale) return;
        const lidos: any[] = Array.isArray(l) ? l : [];
        setPremios(lidos);
        setPremioSel((s) => (s === '' || lidos.some((p) => p.id === s) ? s : (lidos[0]?.id ?? null)));
      })
      .catch(() => undefined); // a falha de passagem guarda a última lista: o servidor confere o prêmio no envio
    return () => {
      vale = false;
    };
  }, [checkoutAberto, menu, token, ident, semPremio, versaoDaFidelidade]);
  const premio = semPremio ? null : (premios.find((p) => p.id === premioSel) ?? null);
  const premioNaSacola = useMemo(
    () => (premio ? situacaoDoPremio(premio, linhasDoPremio(cart), total, entregaSel ? (loja?.pedidoMinimo ?? null) : null) : null),
    [premio, cart, total, entregaSel, loja],
  );
  const premioDesc = premioNaSacola?.desconto ?? 0;
  /** O item da sacola que sai por conta da loja (só no prêmio que dá um produto). */
  const premioItem = premioNaSacola?.linha != null ? (cart[premioNaSacola.linha] ?? null) : null;
  // A loja que não soma cupom com prêmio: com o prêmio no pedido, o cupom espera (o servidor tira o desconto dele do mesmo jeito).
  const cupomNaoSoma = premioDesc > 0 && loja?.cupomNaoSomaComPremio === true;
  const cupomParado = cupomNaoSoma && !!cupomOk?.valido;

  const freteInfo = useMemo(() => {
    // Fora da área e sem localização no mapa: o pedido não sai — nem com o cupom de frete grátis.
    if (!entregaSel || foraDaArea || (areaMapa && !areaDaEntrega && !entregaPeloBairro)) return freteSemCupom;
    if (cupomParado) return freteSemCupom;
    if (cupomOk?.valido && cupomOk.freteGratis) return { taxa: 0, pendente: false }; // cupom de frete grátis
    return freteSemCupom;
  }, [entregaSel, foraDaArea, areaMapa, areaDaEntrega, entregaPeloBairro, cupomOk, cupomParado, freteSemCupom]);
  const taxa = freteInfo.taxa;
  /** Entrega sem bairro (ou sem localização, no modo raio): o frete ainda não se conhece. */
  const taxaPendente = freteInfo.pendente;
  const desc = cupomOk?.valido && !cupomParado ? cupomOk.desconto : 0;

  // O CUPOM GUARDADO (PROMO-R1-41): o código que o cliente PEDIU — o "Aplicar", a sugestão, o banner, o link, o "Usar" de
  // Benefícios, o jogo dos eventos — fica guardado até ele tirar ou digitar outro no campo. Abaixo do mínimo (o do banner com
  // a sacola vazia) ele espera; é conferido de novo quando a sacola, o tipo ou a taxa mudam e antes de enviar (`submitPedido`).
  // Antes, só o cupom já valendo e o do link eram relidos: o do banner, recusado pelo mínimo aos R$ 0, nunca voltava e o
  // pedido de R$ 60 saía sem ele. A conferência é a MESMA para todos os caminhos (`POST .../cupom`, com o tipo e a taxa SEM o
  // cupom — PROMO-R1-45) e guarda a chave do que conferiu; só a resposta da mais nova entra (V64).
  const [cupomGuardado, setCupomGuardado] = useState('');
  const conferenciaDoCupom = useRef(0);
  const tipoDoCupom: 'entrega' | 'retirada' = entregaSel ? 'entrega' : 'retirada';
  const taxaDoCupom = !entregaSel || freteSemCupom.pendente ? null : freteSemCupom.taxa;
  const chaveDoCupom = chaveDaConferencia(total, tipoDoCupom, taxaDoCupom);
  /** Confere o código com o pedido de agora. `undefined` = sem resposta (a tela diz "não consegui conferir", não "inválido"). */
  async function conferirCupom(cod: string): Promise<CupomConferido | undefined> {
    const vez = ++conferenciaDoCupom.current;
    const chave = chaveDoCupom;
    try {
      // O token de Sua conta prova quem usa (o cupom pessoal e o "só aniversariantes" — Onda 3).
      const r: any = await api.cardapioCupomValidar(token, cod, total, chk.telefone, getClienteToken(token) || undefined, {
        tipo: tipoDoCupom,
        taxa: taxaDoCupom,
      });
      const conferido: CupomConferido = { ...(r ?? {}), chave };
      if (vez === conferenciaDoCupom.current) setCupomOk(conferido);
      return conferido;
    } catch {
      if (vez === conferenciaDoCupom.current)
        setCupomOk({ valido: false, naoConferido: true, chave, motivo: 'Não consegui conferir o cupom agora. Confira a conexão e toque em Aplicar de novo.' });
      return undefined;
    }
  }
  async function aplicarCupom(codigo?: string) {
    const cod = codigoDoCupom(codigo ?? chk.cupom);
    if (!cod) return;
    if (codigo) setChk((s: any) => ({ ...s, cupom: cod }));
    setCupomGuardado(cod);
    await conferirCupom(cod);
  }
  function tirarCupom() {
    cupomDoLinkRef.current = '';
    conferenciaDoCupom.current++; // a conferência em voo não aplica mais nada
    setCupomGuardado('');
    setCupomOk(null);
    setChk((s: any) => ({ ...s, cupom: '' }));
  }
  // O CUPOM DO LINK (`?cupom=` — o "Peça agora" do presente de aniversário; Onda 3): já vem no carrinho (dá para tirar).
  const cupomDoLinkRef = useRef('');
  useEffect(() => {
    const cod = (search?.get('cupom') ?? '').trim().toUpperCase();
    if (!cod || !menu || cupomDoLinkRef.current) return;
    cupomDoLinkRef.current = cod;
    setChk((s: any) => ({ ...s, cupom: cod }));
    setCupomGuardado(cod);
    avisar(`Seu cupom ${cod} já está no carrinho`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, menu]);
  // A sacola, o tipo (entrega × retirada) ou a taxa mudaram com um cupom guardado no campo: confere de novo (o mínimo, o
  // desconto em %, o cupom de frete na retirada ou na entrega sem taxa).
  useEffect(() => {
    if (total > 0 && guardadoNoCampo(cupomGuardado, chk.cupom)) void conferirCupom(cupomGuardado);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total, tipoDoCupom, taxaDoCupom]);

  // Cupons que o cliente pode usar agora (sugestão no checkout).
  const [cuponsSugeridos, setCuponsSugeridos] = useState<any[]>([]);
  // O tipo e a taxa SEM o cupom (PROMO-R1-45): o de frete grátis só aparece quando tira uma taxa — não na retirada, nem na
  // entrega que já sai sem taxa. Taxa ainda não conhecida (sem bairro/localização, ou um cupom de frete já aplicado) não vai.
  const tipoDaSugestao = entregaSel ? 'entrega' : 'retirada';
  const taxaDaSugestao = !entregaSel || taxaPendente || (cupomOk?.valido && cupomOk.freteGratis) ? null : taxa;
  useEffect(() => {
    if (!checkoutAberto || !menu) return;
    let vale = true; // só a resposta da leitura mais nova entra (V64) — a troca de bairro/tipo relê
    api
      .cardapioCuponsDisponiveis(token, soNumeros(chk.telefone), Math.round(total), { tipo: tipoDaSugestao, taxa: taxaDaSugestao })
      .then((l: any) => vale && setCuponsSugeridos(Array.isArray(l) ? l : []))
      .catch(() => vale && setCuponsSugeridos([]));
    return () => {
      vale = false;
    };
  }, [checkoutAberto, menu, token, chk.telefone, total, tipoDaSugestao, taxaDaSugestao]);

  // Saldo de cashback (valor) — opção de usar no pedido.
  const [cashbackSaldo, setCashbackSaldo] = useState(0);
  const [usarCashback, setUsarCashback] = useState(true);
  useEffect(() => {
    if (!checkoutAberto || !menu) return;
    const tel = soNumeros(chk.telefone);
    if (tel.length < 10) {
      setCashbackSaldo(0);
      return;
    }
    api.cardapioCashback(token, getClienteToken(token) || undefined).then((c: any) => setCashbackSaldo(Number(c?.valor) || 0)).catch(() => setCashbackSaldo(0));
  }, [checkoutAberto, menu, token, chk.telefone, versaoDaFidelidade]);
  // Preview do saldo de cashback aplicado (uso máximo sobre o que restou).
  const cashbackDesc = useMemo(() => {
    if (!usarCashback || cashbackSaldo <= 0) return 0;
    const restante = Math.max(0, total - desc - premioDesc);
    return Number(Math.min(cashbackSaldo, restante).toFixed(2));
  }, [usarCashback, cashbackSaldo, total, desc, premioDesc]);
  // Os descontos param no valor dos itens: a taxa de entrega é cobrada sempre (a mesma conta do servidor).
  const totalFinal = Math.max(0, total - desc - premioDesc - cashbackDesc) + taxa;
  // NADA A PAGAR (ERR-1978): o prêmio cobriu o pedido, e a tela não pede a forma de pagamento. Se o servidor disser que esta conta não
  // fecha em zero (409 `TOTAL_MUDOU`), a forma volta a ser pedida para ela.
  const chaveDoTotal = [total, desc, premioSel, cashbackDesc, taxa].join('|');
  const [contaRecusada, setContaRecusada] = useState('');
  const nadaAPagar =
    !isIndustria && !mesaDireta && !taxaPendente && total > 0 && Math.round(totalFinal * 100) === 0 && contaRecusada !== chaveDoTotal;

  // Benefícios para a vitrine e o bloco "Seus benefícios": cupons públicos e planos da loja (uma
  // vez por carga) e, para quem está identificado, o progresso no plano de fidelidade.
  const [promosLoja, setPromosLoja] = useState<any>(null);
  useEffect(() => {
    if (!menu) return;
    api.cardapioPromos(token).then(setPromosLoja).catch(() => setPromosLoja(null));
  }, [menu, token]);
  const [fidStatus, setFidStatus] = useState<any>(null);
  const [cashbackInfo, setCashbackInfo] = useState<any>(null);
  useEffect(() => {
    const ct = getClienteToken(token);
    if (!menu || !ct) {
      setFidStatus(null);
      setCashbackInfo(null);
      return;
    }
    let vale = true; // só a resposta da leitura mais nova entra (V64)
    if (loja?.fidelidadeAtiva) api.cardapioPontos(token, ct).then((s: any) => vale && setFidStatus(s)).catch(() => vale && setFidStatus(null));
    api.cardapioCashback(token, ct).then((s: any) => vale && setCashbackInfo(s)).catch(() => vale && setCashbackInfo(null));
    return () => {
      vale = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu, token, ident, ped?.pedidoId, versaoDaFidelidade]);

  // O PONTO DESTE PEDIDO (ERR-1979): cada pedido que conta soma UM ponto, seja qual for o valor — a tela prometia pontos pelo total ("35
  // pontos a caminho"). A régua é a do servidor: os itens do plano (pela categoria principal do produto) e o intervalo entre dois pontos.
  const semFidelidade = semPremio || !loja?.fidelidadeAtiva;
  const ponto = useMemo(() => {
    if (semFidelidade) return null;
    const categoriaDe = new Map<string, string | null>(produtos.map((p: any) => [p.id, p.categoriaPrincipalId ?? p.categoriaId ?? null]));
    const itens = cart.map((i) => ({ produtoId: i.produtoId, categoriaId: categoriaDe.get(i.produtoId) ?? null }));
    return pontoDoPedido(promosLoja?.planos ?? [], fidStatus, itens, new Date());
  }, [semFidelidade, produtos, cart, promosLoja, fidStatus]);
  /** Os prêmios que o cliente ganhou e ainda não usou: o que vence antes vem primeiro. */
  const premiosGanhos: any[] = useMemo(() => {
    if (semFidelidade) return [];
    const ganhos: any[] = (fidStatus?.resgates ?? []).filter((r: any) => r.status === 'disponivel' && r.premio);
    return ganhos.sort((a, b) => String(a.prazoEm ?? '9').localeCompare(String(b.prazoEm ?? '9'))); // sem prazo: no fim
  }, [semFidelidade, fidStatus]);
  const [resgatando, setResgatando] = useState(false);
  /** Resgata o prêmio que o cliente ganhou e já o deixa escolhido para o pedido. `false` = não deu (o motivo já foi dito). */
  async function usarPremioGanho(id: string): Promise<boolean> {
    const ct = getClienteToken(token);
    if (!ct || resgatando) return false;
    setResgatando(true);
    try {
      await api.cardapioFidelidadeResgatar(token, id, ct);
      setPremioSel(id);
      return true;
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Não deu para usar o prêmio agora. Tente de novo.');
      return false;
    } finally {
      setResgatando(false);
      relerFidelidade();
    }
  }

  // ───────────────────────── endereços salvos ─────────────────────────
  // Usar um endereço salvo: preenche o checkout de entrega.
  function usarEndereco(e: any) {
    setChk((s: any) => ({
      ...s,
      tipo: dispEntrega || !menu ? 'entrega' : s.tipo,
      rua: e.logradouro || s.rua,
      numero: e.numero || s.numero,
      referencia: e.referencia || e.complemento || s.referencia,
      bairroId: e.bairroId || s.bairroId, // já traz o frete da área de atendimento
      lat: e.lat ?? s.lat,
      lng: e.lng ?? s.lng,
      pontoPelaRua: false, // o ponto do endereço salvo é da casa (C8)
    }));
  }
  // Cadastra um novo endereço a partir do checkout (mesmo processo do Perfil). Falhou: o motivo
  // aparece acima do botão e o formulário continua aberto (quem chama só fecha se não houver erro).
  async function cadastrarEndereco(dados: any) {
    const ct = getClienteToken(token);
    if (!ct) {
      const msg = 'Confirme seu telefone no Perfil para salvar endereços.';
      setErroEnvio(msg);
      throw new Error(msg);
    }
    setErroEnvio('');
    const b = bairros.find((x: any) => x.id === dados.bairroId);
    try {
      await api.clienteAddEndereco(token, {
        clienteToken: ct,
        apelido: dados.apelido || undefined,
        cep: dados.cep || undefined,
        logradouro: dados.logradouro,
        numero: dados.numero,
        referencia: dados.referencia,
        bairroId: dados.bairroId || undefined,
        bairro: b?.nome ?? undefined,
        cidade: dados.cidade || undefined,
        lat: dados.lat || undefined,
        lng: dados.lng || undefined,
      });
    } catch (e) {
      setErroEnvio(e instanceof Error ? e.message : 'Não foi possível salvar o endereço. Tente de novo.');
      throw e;
    }
    await recarregarPerfil();
    usarEndereco({
      logradouro: dados.logradouro,
      numero: dados.numero,
      referencia: dados.referencia,
      bairroId: dados.bairroId,
      lat: dados.lat,
      lng: dados.lng,
    });
  }

  // ───────────────────────── checkout em etapas ─────────────────────────
  // Com o frete a calcular ou com sinal (a encomenda paga uma parte antes), o que ele paga na porta ainda não é o total.
  const aPagarNaPorta = taxaPendente || (encAtiva && agendar && !!enc?.sinal) ? null : totalFinal;
  const trocoDoPedido = { forma: chk.forma, troco: chk.troco, semTroco: chk.semTroco, aPagar: aPagarNaPorta };
  // A bebida alcoólica que só sai para retirar (AP-12): a tela diz antes; o servidor confere de novo no envio.
  const soParaRetirar = mesaDireta || isServico ? [] : itensSoParaRetirar(cart, produtos);
  const estadoFalta: EstadoFalta = {
    template,
    qtdItens,
    chk,
    mesaDireta,
    isServico,
    isIndustria,
    // Distância ou mapa: não pede bairro, pede a localização (a entrega sai do ponto).
    areaRaio: precisaPonto,
    foraDaArea,
    minimoDaArea,
    // C8: a entrega pelo bairro conferida no servidor vale como a localização; a saída aparece com a rua não achada.
    entregaPeloBairro,
    pedeBairro: ofereceBairro,
    temBairros: bairros.length > 0,
    fechadaSemAgenda,
    horarioLabel: menu?.horarioLabel ?? null,
    pausada: !!menu?.pausa,
    precisaAgendar: agendar,
    tipoDisponivel: tipoDisponivel && recusaRetirada !== 'indisponivel',
    soParaRetirar: soParaRetirar.length,
    pagamentos: pagamentosDoPedido,
    formasCartao: loja?.formasCartao ?? [],
    nadaAPagar,
    aPagarNaPorta,
  };
  // Pedido expresso (Regem Fluxo): cliente reconhecido, com o último pedido, e nada faltando.
  const ultimoDoPerfil = (perfil?.historico ?? [])[0] ?? null;
  // Já na revisão, continua expresso mesmo que algo passe a faltar (o rodapé diz o quê). E quem já está preenchendo a entrega
  // segue pelas etapas normais: o endereço completado no meio dela trocava a lista de etapas, e "Continuar" voltava à sacola.
  const nasEtapasNormais = pilha.some((x) => x === 'etapa:entrega' || x === 'etapa:dados' || x === 'etapa:pagamento');
  const podeExpresso =
    template === 'fluxo' && !mesaDireta && !isServico && !isIndustria && temCliente && !!ultimoDoPerfil && !expressoOff && !nasEtapasNormais &&
    (pilha.includes('etapa:revisar') || soFaltaOTroco(faltaDaEtapa('revisar', estadoFalta)));
  const etapas = etapasAtivas({ template, mesaDireta, isServico, isIndustria, expresso: podeExpresso });
  const falta = (e: Etapa): Falta => faltaDaEtapa(e, estadoFalta);

  // Cliente reconhecido: a forma de pagamento e o tipo do último pedido já vêm escolhidos (se a
  // loja ainda os oferece). Só preenche o que está vazio — nunca troca o que o cliente escolheu.
  const expressoPreenchido = useRef(false);
  useEffect(() => {
    if (!menu || !ultimoDoPerfil || expressoPreenchido.current) return;
    expressoPreenchido.current = true;
    const pg: string[] = loja?.pagamentos ?? [];
    setChk((s: any) => {
      const n = { ...s };
      if (!n.forma && ultimoDoPerfil.formaPagamento && pg.includes(ultimoDoPerfil.formaPagamento)) {
        n.forma = ultimoDoPerfil.formaPagamento;
        const bandeiras: string[] = loja?.formasCartao ?? [];
        if (n.forma === 'cartao' && ultimoDoPerfil.bandeira && bandeiras.includes(ultimoDoPerfil.bandeira)) n.bandeira = ultimoDoPerfil.bandeira;
      }
      return n;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu, ultimoDoPerfil]);

  function abrirSacola() {
    if (!cart.length) return;
    setToast('');
    setErroEnvio(''); // recomeça sem o aviso de uma tentativa anterior
    setPilha((p) => [...p.filter((c) => !ehEtapa(c)), 'etapa:sacola']);
  }
  function fecharCheckout() {
    setErroEnvio('');
    setPilha((p) => p.filter((c) => !ehEtapa(c)));
  }
  /** Avança uma etapa. Devolve o que falta (para a tela rolar até o campo) ou `null`. */
  function avancar(): Falta {
    if (!etapaAtual) return null;
    const f = falta(etapaAtual);
    if (f) return f;
    const i = etapas.indexOf(etapaAtual);
    const prox = etapas[i + 1];
    if (prox) {
      setErroEnvio('');
      abrir(`etapa:${prox}`);
      return null;
    }
    void submitPedido();
    return null;
  }
  /** "Trocar" no pedido expresso: volta ao fluxo normal, direto na etapa do item. */
  function trocarNoExpresso(alvo: Etapa) {
    setExpressoOff(true);
    const normais = etapasAtivas({ template, mesaDireta, isServico, isIndustria, expresso: false });
    const ate = Math.max(0, normais.indexOf(alvo));
    setPilha((p) => [...p.filter((c) => !ehEtapa(c)), ...normais.slice(0, ate + 1).map((e) => `etapa:${e}` as Camada)]);
  }

  // `confirmarRepetido`: o cliente respondeu "Sim, fazer outro igual" à pergunta do PEDIDO IGUAL (mig 360).
  async function submitPedido(opts: { confirmarRepetido?: boolean } = {}) {
    // Cliente é obrigado a informar nome e telefone (exceto QR de mesa).
    if (!mesa) {
      if (!chk.nome?.trim()) { setErroEnvio('Informe seu nome.'); return; }
      if (soNumeros(chk.telefone).length < 10) { setErroEnvio('Informe um telefone válido (com DDD).'); return; }
      // Pediu a nota, então o documento tem de estar certo: o servidor confere os dígitos e
      // recusaria o pedido inteiro — melhor avisar aqui, antes de tentar cobrar. O CNPJ com letras (alfanumérico) que confere:
      // a nota ainda não sai com ele (o servidor recusa pela mesma regra, `cnpjComLetras`, com o mesmo motivo).
      if (chk.cupomFiscal && cnpjComLetras(String(chk.cpf ?? ''))) {
        setErroEnvio('A nota fiscal ainda não sai com CNPJ com letras. Informe o CPF ou desmarque a opção.');
        return;
      }
      if (chk.cupomFiscal && ![11, 14].includes(soNumeros(chk.cpf).length)) {
        setErroEnvio('Informe um CPF (11 dígitos) ou CNPJ (14) para o cupom fiscal, ou desmarque a opção.');
        return;
      }
    }
    setErroEnvio(''); // some o aviso da tentativa anterior; se esta falhar, o motivo novo aparece
    setAvisoRepetido('');
    setEnviando(true);
    try {
      const entrega = !isServico && chk.tipo === 'entrega';
      // Mesmo ref em qualquer retry deste carrinho → o backend não duplica o pedido.
      const ref =
        clientRef ||
        (globalThis.crypto?.randomUUID?.() ??
          `${Date.now()}-${Math.random().toString(36).slice(2)}`);
      if (ref !== clientRef) setClientRef(ref);
      // O cupom guardado (PROMO-R1-41): conferido de novo quando a última conferência não é a do pedido de agora (ainda em voo,
      // ou de antes da última mudança). Efeito diferente do que a tela mostrava (entrou, saiu, mudou) = não envia: o cliente
      // confere o total e toca de novo. Sem resposta, vai se a tela o mostrava valendo (o fechamento confere de novo).
      // O que não soma com o prêmio deste pedido não vai: a tela já diz que ele espera (`cupomNaoSoma`).
      let cupomEnvio: string | undefined = cupomOk?.valido && !cupomNaoSoma ? codigoDoCupom(chk.cupom) : undefined;
      if (!cupomNaoSoma && guardadoNoCampo(cupomGuardado, chk.cupom)) {
        const conferido = conferirNoEnvio(cupomOk, chaveDoCupom) ? await conferirCupom(cupomGuardado) : cupomOk;
        const noEnvio = cupomNoEnvio(cupomGuardado, cupomOk, conferido);
        if (noEnvio.aviso) {
          setErroEnvio(noEnvio.aviso);
          return;
        }
        cupomEnvio = noEnvio.enviar ? cupomGuardado : undefined;
      }
      const r: any = await api.cardapioPedido(token, {
        mesa: mesa || undefined,
        clientRef: ref,
        cliente: chk.nome || 'Cliente',
        telefone: chk.telefone || undefined,
        clienteToken: getClienteToken(token) || undefined,
        telefone2: entrega ? chk.telefone2 || undefined : undefined,
        tipo: isServico ? 'retirada' : chk.tipo,
        rua: entrega ? chk.rua || undefined : undefined,
        numero: entrega ? chk.numero || undefined : undefined,
        referencia: entrega ? chk.referencia || undefined : undefined,
        bairroId: entrega ? chk.bairroId || undefined : undefined,
        // C8: a entrega decidida pelo BAIRRO vai sem o ponto achado pela rua (o servidor decide pela rua e pelo bairro, a
        // mesma conta da conferência); o ponto do GPS e o do endereço salvo vão como sempre.
        lat: entrega && chk.lat && !entregaPeloBairro ? Number(chk.lat) : undefined,
        lng: entrega && chk.lng && !entregaPeloBairro ? Number(chk.lng) : undefined,
        bairro: entrega && precisaPonto && String(chk.bairroDito ?? '').trim() ? String(chk.bairroDito).trim().slice(0, 80) : undefined,
        formaPagamento: nadaAPagar ? undefined : chk.forma || undefined,
        bandeira: !nadaAPagar && chk.forma === 'cartao' ? chk.bandeira || undefined : undefined,
        trocoPara: nadaAPagar ? undefined : trocoParaEnviar(trocoDoPedido),
        cupom: cupomEnvio,
        resgateId: premioDesc > 0 ? premio?.id : undefined,
        // O que a tela mostrou: o prêmio que caiu nesse meio-tempo, ou a conta que não fecha em zero, volta como 409 antes de gravar.
        premioMostrado: premioDesc > 0 ? premioDesc : undefined,
        nadaAPagar: nadaAPagar || undefined,
        usarCashback,
        agendamento: agendar && chk.agendamento ? chk.agendamento : undefined,
        // Pedido agendado (mig 455): a janela escolhida vai como "agendado" (o servidor confere a janela de novo).
        modoAgendamento: agendar && agAtivo && modoAgenda === 'agendado' && chk.agendamento ? 'agendado' : undefined,
        // Recorrência leve da encomenda (mig 190): dias da semana + hora do agendamento.
        recorrencia:
          modoAgenda === 'encomenda' && chk.recorrente && (chk.recorrenciaDias ?? []).length && chk.agendamento
            ? { dias: chk.recorrenciaDias, hora: String(chk.agendamento).slice(11, 16) }
            : undefined,
        profissional: chk.profissional || undefined,
        cnpj: chk.cnpj || undefined,
        cpf: chk.cupomFiscal ? soNumeros(chk.cpf) : undefined,
        // Lido do aparelho na hora: o que foi recusado ou apagado não vai.
        origem: medeAnuncios ? origemParaPedido(token) ?? undefined : undefined,
        // A caixinha de promoções só vai quando apareceu (true = como vem; false = desmarcou).
        promocoes: perguntaPromocoes ? promoMarcada : undefined,
        ciencia: ciencia?.versao,
        // A observação do pedido (mig 346): uma linha — o servidor limpa de novo e corta em 300.
        observacao: String(chk.observacao ?? '').replace(/\s+/g, ' ').trim() || undefined,
        // Pedido igual (mig 360): só o "sim" do cliente manda — e só `true` de verdade vale no servidor.
        confirmarRepetido: opts.confirmarRepetido === true ? true : undefined,
        itensHaSegundos: haSegundos(entradas.current.em, Date.now()),
        itens: cart.map((i) => ({
          produtoId: i.produtoId,
          variacaoId: i.variacaoId,
          complementos: i.complementos,
          quantidade: i.qtd,
          observacao: i.obs || undefined,
        })),
      });
      // Pagamento online: com gateway configurado, retorna o PIX (QR + copia-e-cola) para exibir. Não engolir o erro: se
      // falhar, mostrar o motivo ao cliente, em palavras dele.
      let pixResp: any = null;
      let pixErro: string | null = null;
      if (r.pagamentoOnline && r.pedidoId) {
        try {
          pixResp = await api.cardapioPagar(token, r.pedidoId);
          if (!pixResp?.pix?.qrCode && !pixResp?.jaPago)
            pixErro = 'O pagamento online não saiu agora. Fale com a loja para concluir o pedido.';
        } catch (e) {
          pixErro = e instanceof Error ? e.message : 'Não foi possível gerar o PIX.';
        }
      }
      // Identidade do cliente (token aleatório) criada/confirmada no 1º pedido.
      if (r.clienteToken) {
        setClienteToken(token, r.clienteToken);
        setIdent((n) => n + 1);
      }
      // A pergunta das promoções foi respondida neste pedido: não volta neste aparelho.
      if (perguntaPromocoes) {
        marcarPromocoesRespondida(token);
        setPromoRespondida(true);
      }
      // Lembra o cliente neste aparelho para o próximo pedido.
      salvarCliente(token, {
        nome: chk.nome,
        telefone: chk.telefone,
        telefone2: chk.telefone2,
        rua: chk.rua,
        numero: chk.numero,
        referencia: chk.referencia,
        bairroId: chk.bairroId,
      });
      // O que a tela de confirmação precisa e o servidor não devolve (não se mistura ao status).
      const resumo = { tipo: isServico ? 'retirada' : chk.tipo, tempoMin: entrega ? loja?.tempoEntregaMin : loja?.tempoRetiradaMin, enviadoEm: Date.now(), totalPrevisto: totalFinal };
      setCart([]);
      // A observação, o cupom e o troco eram DESTE pedido — o próximo começa sem eles (o cupom guardado não volta sozinho no outro).
      setChk((s: any) => ({ ...s, observacao: '', cupom: '', troco: '', semTroco: false }));
      setCupomGuardado('');
      setCupomOk(null);
      conferenciaDoCupom.current++;
      // O prêmio usado neste pedido não fica para o próximo: a lista é relida quando a sacola abrir de novo.
      setPremios([]);
      setPremioSel(null);
      setContaRecusada('');
      setClientRef(''); // pedido concluído: próximo carrinho recebe um novo ref
      setPilha([]);
      setExpressoOff(false);
      setAgora(Date.now()); // o cronômetro do Pix começa a contar de agora, não da abertura da página
      if (r.modo === 'mesa') setPed({ mesa: r.mesa, modo: 'mesa', resumo });
      else
        setPed({
          pedidoId: r.pedidoId,
          displayId: r.displayId,
          status: 'novo',
          statusPagamento: pixResp?.statusPagamento ?? (r.pagamentoOnline ? 'aguardando' : null),
          fidelidade: r.fidelidade ?? null,
          orcamento: r.orcamento,
          agendamento: r.agendamento,
          total: r.total,
          ref,
          pix: pixResp?.pix ?? null,
          pixErro,
          pixExpira: pixResp?.pix?.qrCode ? Date.now() + 10 * 60 * 1000 : null,
          avisos: Array.isArray(r.avisos) ? r.avisos : [],
          resumo,
        });
    } catch (e) {
      // PEDIDO IGUAL (mig 360): não é erro — o servidor pergunta. Nada foi gravado; o mesmo `clientRef` segue livre.
      const daApi = e instanceof ApiError ? e : null;
      const pergunta = perguntaDoRepetido(daApi);
      const naRetirada = recusaDaRetirada(daApi, chk.telefone);
      if (pergunta) setRepetido(pergunta);
      else if (naRetirada) {
        // A RETIRADA DE QUEM NÃO BUSCA (mig 629): nada foi gravado. A tela volta à etapa em que o cliente resolve — a forma de
        // pagamento (só o Pix) ou o tipo do pedido (a entrega) —, com o aviso no rodapé.
        setRetiradaRecusada(naRetirada);
        trocarNoExpresso(naRetirada.tipo === 'pagar_antes' ? 'pagamento' : 'entrega');
      } else {
        // O TOTAL MUDOU (ERR-1977): nada foi gravado, e a mensagem traz o motivo e o total novo. O prêmio que caiu sai da conta, a forma de
        // pagamento volta a ser pedida e os saldos são relidos.
        if (daApi?.code === 'TOTAL_MUDOU') {
          if ((daApi.details as { premioSaiu?: boolean } | undefined)?.premioSaiu) setPremioSel('');
          setContaRecusada(chaveDoTotal);
          relerFidelidade();
        }
        setErroEnvio(e instanceof Error ? e.message : 'Erro ao enviar');
      }
    } finally {
      setEnviando(false);
    }
  }

  /** "Sim, fazer outro igual": manda o MESMO pedido de novo, agora confirmado. */
  function repetidoSim() {
    setRepetido(null);
    void submitPedido({ confirmarRepetido: true });
  }

  /** "Não, foi engano" (ou Esc): fecha sem enviar; o carrinho continua, se o cliente quiser mudar algo. */
  function repetidoNao() {
    if (repetido) setAvisoRepetido(avisoDepoisDoNao(repetido));
    setRepetido(null);
  }

  // ───────────────────────── pedido enviado: acompanhamento ─────────────────────────
  useEffect(() => {
    if (!ped?.pedidoId) return;
    const t = setInterval(async () => {
      try {
        const s: any = await api.cardapioStatus(token, ped.pedidoId);
        setPed((p: any) => (p ? { ...p, ...s } : p));
      } catch {
        /* */
      }
    }, 5000);
    return () => clearInterval(t);
  }, [ped?.pedidoId, token]);

  // Enquanto aguarda o PIX, consulta o pagamento no gateway (não depende do webhook chegar). Se
  // aprovado, o backend marca pago + aceita; o poll de status acima pega a mudança.
  useEffect(() => {
    if (!ped?.pedidoId || ped.statusPagamento !== 'aguardando') return;
    const t = setInterval(() => {
      api.cardapioVerificarPagamento(token, ped.pedidoId).catch(() => {});
    }, 7000);
    return () => clearInterval(t);
  }, [ped?.pedidoId, ped?.statusPagamento, token]);

  // Relógio de 1s para o cronômetro de expiração do PIX (só enquanto aguarda).
  useEffect(() => {
    if (ped?.statusPagamento !== 'aguardando') return;
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [ped?.statusPagamento]);

  async function verificarPagamento() {
    if (!ped?.pedidoId) return;
    setVerificando(true);
    try {
      const r: any = await api.cardapioVerificarPagamento(token, ped.pedidoId);
      const s: any = await api.cardapioStatus(token, ped.pedidoId).catch(() => ({}));
      setPed((p: any) => (p ? { ...p, ...s, ...r } : p));
    } catch {
      /* segue aguardando */
    } finally {
      setVerificando(false);
    }
  }
  function novoPedido() {
    setPed(null);
    setCupomOk(null);
  }

  // ───────────────────────── banner: deep-link ─────────────────────────
  // `item:ID` abre o produto, `category:ID` vai à categoria, `coupon:CODE` aplica o cupom e abre a
  // sacola, senão trata como URL. Reusa o campo `link` do banner — sem estrutura nova.
  function abrirBanner(b: any): { categoria?: string } | void {
    const alvo: string = b?.deepLink || b?.link || '';
    if (!alvo) return;
    const [tipo, ...resto] = alvo.split(':');
    const valor = resto.join(':');
    if (tipo === 'item') {
      const it = produtos.find((p: any) => p.id === valor);
      if (it) abrirProduto(it);
    } else if (tipo === 'category') {
      return { categoria: valor };
    } else if (tipo === 'coupon') {
      void aplicarCupom(valor);
      if (cart.length) abrirSacola();
      else avisar(`Cupom ${valor.toUpperCase()} guardado para o seu pedido`);
    } else if (tipo === 'vagas' && valor) {
      // A página de vagas da loja (o servidor resolve o código; B3), com a origem "banner" na ficha.
      window.location.assign(`/v/${encodeURIComponent(valor)}?o=banner`);
    } else if (alvo === 'clube:premios') {
      setAbaInicialConta('beneficios');
      abrir('conta');
    } else if (alvo === 'regem:avaliar') {
      setAbaInicialConta('pedidos');
      abrir('conta');
    } else if (alvo === 'clube:regras' || alvo === 'regem:regras') {
      abrir('regras');
    } else if (/^https:\/\//.test(alvo)) {
      window.open(alvo, '_blank', 'noopener,noreferrer');
    }
  }
  /** Foto do produto de uma linha da sacola. */
  const fotoDe = (produtoId: string): string | null => produtos.find((p: any) => p.id === produtoId)?.imagemRef ?? null;
  /** "18:00" ou "sex 18:00": quando o tipo volta a atender (o servidor calcula). */
  const proximaAbertura = (menu?.proximaAbertura ?? {}) as { entrega?: string | null; retirada?: string | null };

  /** O produto para o qual o banner aponta (legenda da Galeria: selo e preço). */
  const produtoDoBanner = (b: any) => {
    const alvo: string = b?.deepLink || b?.link || '';
    return alvo.startsWith('item:') ? produtos.find((p: any) => p.id === alvo.slice(5)) ?? null : null;
  };

  /** Sessão do cliente mudou (login por código, sair, excluir conta): recarrega o que depende dela. */
  function sessaoMudou() {
    setIdent((n) => n + 1);
    if (!getClienteToken(token)) {
      setPerfil(null);
      setEnderecosSalvos([]);
      setUltimoPedido(null);
      setParaVoceIds(null);
    }
  }

  return {
    // identidade da página
    token, mesa, template, menu, loja, erro, carregar,
    // `areaRaio` para a tela = "a entrega sai do PONTO (pede a localização), não do bairro": distância OU área no mapa.
    isServico, isIndustria, mesaDireta, areaRaio: precisaPonto, areaMapa,
    accent, corCabecalho, corTextoCabecalho, dark, alternarTema, showDestaques, showBanner, showUltimos, bannerIntervalo,
    // vitrine
    produtos, bairros, secoes, destaques, produtosPromo, cat, setCat, busca, setBusca, resultadosBusca,
    situacao, fechada, fechadaSemAgenda, soAgendado, habEntrega, habRetirada, dispEntrega, dispRetirada,
    freteGratisAcima, gratisAcima, promosLoja, fidStatus, cashbackInfo,
    abrirBanner, produtoDoBanner, precisaEscolha, fotoDe, proximaAbertura,
    // navegação
    pilha, topo, abrir, voltar, fecharTudo, etapaAtual, checkoutAberto, toast, avisar, pulo, abaInicialConta,
    // produto e carrinho
    sel, abrirProduto, adicionarRapido, adicionarDoProduto, onAdd,
    cart, qtdItens, total, mudarQtd, removeItem, soParaRetirar, upsell: upsellFinal, reordenar, reordenarUltimo, repetindo, pecaDeNovo, paraVoce,
    // checkout
    chk, setChk, etapas, falta, avancar, abrirSacola, fecharCheckout, podeExpresso, trocarNoExpresso, ultimoDoPerfil,
    encAtiva, enc, agendar, km, bairroSel, bairroEmParte,
    // Pedido agendado (mig 455): ligado, os dados do menu e o modo escolhido.
    agAtivo, agendado, modoAgenda, pagamentosDoPedido, soPix,
    taxa, taxaPendente, foraDaArea, areaDaEntrega, minimoDaArea, desc, cupomOk, cupomGuardado, aplicarCupom, tirarCupom, cuponsSugeridos,
    // C8: a saída pelo bairro (a rua não achada no mapa) e a conferência dele no servidor.
    pedeBairro: ofereceBairro, entregaPeloBairro, conferenciaDoBairro: conferenciaAtual, conferindoBairro,
    premios, premio, premioSel: premioSel ?? '', setPremioSel, premioNaSacola, premioDesc, premioItem, cupomNaoSoma, cupomParado,
    premiosGanhos, usarPremioGanho, resgatando, ponto,
    cashbackSaldo, cashbackDesc, usarCashback, setUsarCashback,
    totalFinal, nadaAPagar,
    enderecosSalvos, usarEndereco, cadastrarEndereco, temCliente, perfil, recarregarPerfil, sessaoMudou,
    estadoOrigem, recusarOrigemPedido, desfazerRecusaOrigem,
    perguntaPromocoes, promoLoja, promoMarcada, setPromoMarcada, ciencia,
    submitPedido, enviando, erroEnvio, setErroEnvio,
    repetido, repetidoSim, repetidoNao, avisoRepetido, recusaRetirada,
    // pós-pedido
    ped, agora, verificando, verificarPagamento, novoPedido,
  };
}

export type Cardapio = ReturnType<typeof useCardapio>;
