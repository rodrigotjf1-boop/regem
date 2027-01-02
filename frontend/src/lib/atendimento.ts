'use client';

import { useSyncExternalStore } from 'react';
import { api } from './api';
import { TRIAGEM_DA_LOJA_PADRAO, ehNivel, passouDoAlvo, type Nivel, type TriagemDaLoja, type TriagemDoCaso } from './triagem';

// CENTRAL DE ATENDIMENTO (Onda 1 — protótipo `mockups/regem-central-atendimento.html`, aprovado em 02/11/2026).
// A fila é lida num lugar só: o ALERTA (montado no Shell, em todas as telas) relê a cada 15 s e no tempo real; a tela
// "Atendimento" e o sino do topo leem daqui. Assim cada tela aberta faz UMA leitura, não três.

export type CasoDaFila = {
  id: string;
  tipo: string;
  canal: string | null;
  cliente: string | null;
  telefone: string | null;
  mensagem: string | null;
  prioridade: 'normal' | 'urgente';
  status: string;
  decisao?: string | null;
  pedidoId: string | null;
  pedidoNumero: string | null;
  pedidoCanal?: string | null;
  pedidoStatus?: string | null;
  pedidoNaPlataforma?: string | null;
  pedidoCliente?: string | null;
  unidadeId?: string | null;
  responsavelId: string | null;
  responsavelNome?: string | null;
  pegoEm: string | null;
  aguardandoDesde: string | null;
  prazoEm: string | null;
  criadoEm: string;
  resolvidoEm?: string | null;
  resolvidoPorNome?: string | null;
  /** `abertura` (mig 379): recado deixado fora do horário da equipe, que entra na fila quando ela começa. */
  /** `responsavel` (mig 381): recado para o responsável (fornecedor, vaga, parceria) — só gerente e presidente recebem. */
  situacao: 'fila' | 'com_alguem' | 'aguardando' | 'resolvido' | 'abertura' | 'responsavel';
  /** O recado (mig 379): chegou fora do horário da equipe (`em`) e entra na fila em `ate`. Fica depois, para o selo. */
  recado?: { ate: string | null; em: string } | null;
  /** O recado para o responsável (mig 381): o assunto (fornecedor, vaga, parceria) e quando chegou. */
  responsavel?: { assunto: string; em: string } | null;
  posicao?: number | null;
  /** O que a plataforma mandou e o que a loja respondeu (mig 351): a disputa do iFood, o pedido da 99. */
  detalhe?: any;
  externoId?: string | null;
  /** A TRIAGEM (mig 534): o nível de agora, o porquê e o histórico da cor — decididos no servidor (`lib/triagem.ts`). */
  triagem?: TriagemDoCaso | null;
  /** A mudança de endereço feita pelo caso (PR 3b-2), pela alteração do pedido: a loja aplicou, recusou; o cliente soube. */
  mudancaDoEndereco?: {
    situacao: 'aplicada' | 'pedida' | 'recusada' | 'vencida';
    motivo: string | null;
    aviso: { em: string; falhou?: string; expirou?: boolean; semTelefone?: boolean } | null;
  } | null;
};

/**
 * O AVISO AO GERENTE (mig 353): o caso que ninguém pegou no tempo do ajuste ("Fila e avisos") ganha `detalhe.escalado`
 * na nuvem. Só conta enquanto o caso continua na fila — pegou, passou ou resolveu, o aviso deixa de valer.
 */
export function escaladoDe(c: CasoDaFila): { em: string; minutos: number; nivel: Nivel | null } | null {
  const e = c.detalhe?.escalado;
  // a triagem (mig 538): a marca leva o nível do aviso (um por nível); a de antes não tinha
  return c.situacao === 'fila' && e?.em ? { em: String(e.em), minutos: Number(e.minutos) || 0, nivel: ehNivel(e.nivel) ? Number(e.nivel) as Nivel : null } : null;
}

export type ContagensDaFila = {
  abertos: number;
  comPrazo: number;
  naFila: number;
  comigo: number;
  aguardando: number;
  resolvidosHoje: number;
};

/**
 * O que a tela sabe da fila. `lida` = já houve uma leitura certa; `erro` = a última leitura falhou (≠ fila vazia);
 * `eu` = o colaborador de quem pediu (o servidor diz — na nuvem a sessão é um cookie que a tela não lê).
 */
export type EstadoDaFila = {
  casos: CasoDaFila[];
  contagens: ContagensDaFila | null;
  lida: boolean;
  erro: boolean;
  eu: string | null;
  /** Os avisos da disputa (ajuste do iFood): avisar o gerente quando chega; avisar de novo quando faltarem N min. */
  avisos: AvisosDaFila;
  /** A ponte do chat do iFood e da 99 (mig 366): a faixa do topo da tela. `null` = não veio (servidor da loja, falha). */
  ponte: SituacaoDaPonte | null;
  /**
   * O alerta "segure o pedido" (mig 373): o robô pôs um item num pedido já pago e espera o Pix do cliente (ou o Pix caiu
   * e a mudança está entrando). Fora da fila. `null` = não li (servidor antigo, sem internet); `[]` = nenhum.
   */
  adicionaisPix: AlertaDoAdicionalPix[] | null;
  /**
   * Os RECADOS PARA A ABERTURA (mig 379): o que o robô deixou fora do horário da equipe. Ficam FORA de `casos` — não tocam,
   * não contam nos abertos nem no sino — até a equipe começar; aí o servidor os devolve como caso da fila.
   */
  recados: CasoDaFila[];
  /**
   * Os RECADOS PARA O RESPONSÁVEL (mig 381): assuntos que não são pedido (fornecedor, vaga, parceria). Fora de `casos` (não
   * tocam, não contam) — o servidor só os manda a gerente e presidente; a tela mostra em "📋 Recados".
   */
  paraOResponsavel: CasoDaFila[];
  /** O horário da equipe agora (mig 379), para a faixa do topo. `null` = não veio (servidor da loja, servidor antigo). */
  equipe: EquipeAgora | null;
  /** A triagem (mig 534): os tempos-alvo e a subida da loja em uso — "alvo: 5 min", "sobe sozinho até". */
  triagem: TriagemDaLoja;
};
export type EquipeAgora = { modo: 'sempre' | 'loja'; atendendo: boolean; voltaEm: string | null; voltaTexto: string | null };
/** O recado da noite (mig 379): a hora em que chegou, para o selo "🌙 Recado das 02:14". */
export function recadoDe(c: CasoDaFila): { em: string; ate: string | null } | null {
  const r = c.recado ?? c.detalhe?.recado;
  return r?.em ? { em: String(r.em), ate: r.ate ? String(r.ate) : null } : null;
}
/** O recado para o responsável (mig 381): o assunto, para o selo "📋 Fornecedor". */
export function responsavelDe(c: CasoDaFila): { assunto: string; em: string | null } | null {
  const r = c.responsavel ?? c.detalhe?.responsavel;
  return r?.assunto ? { assunto: String(r.assunto), em: r.em ? String(r.em) : null } : null;
}
/** Os assuntos que não são pedido, como a equipe fala. */
export const ROTULO_DO_ASSUNTO: Record<string, string> = { fornecedor: 'Fornecedor', vaga: 'Vaga de emprego', parceria: 'Parceria' };
export type AlertaDoAdicionalPix = {
  id: string;
  pedidoId: string;
  numero: string | null;
  descricao: string;
  valor: number;
  situacao: 'aguardando' | 'pago' | 'pedido_a_loja' | string;
  expiraEm: string;
  texto: string;
};
export type AvisosDaFila = { disputa: { avisar: boolean; deNovoMin: number } };
/** Por canal conectado: qual PC responde agora (null = nenhum) e os nomes das pontes de reserva (vivas e logadas). */
export type SituacaoDaPonte =
  | { ligada: false }
  | {
      ligada: true;
      /** As pontes cadastradas da loja (pareadas ou não): 0 = nenhum PC cadastrado como ponte. */
      pontes: number;
      /**
       * `lendo` (4a, a 99): as pontes que leem o chat do canal, mas ainda não enviam por ele (servidor antigo: não vem).
       * `naoAbriu`: a página do canal não abriu em nenhum PC que dá sinal — não é falta de login (ERR-2103).
       */
      canais: Partial<Record<'ifood' | '99food', { responde: { nome: string; maquina: string | null } | null; reservas: string[]; lendo?: string[]; naoAbriu?: boolean }>>;
      /** As pontes pausadas no PC (mig 368), com sinal: não respondem nem são reserva. Servidor antigo: não vem. */
      pausadas?: string[];
      /** Quantas conversas da 99 têm mensagem esperando o chat voltar (ERR-556). Servidor antigo: não vem. */
      chat99SemAbrir?: number;
      /**
       * Os canais que pararam de ENVIAR (ERR-1942): nada do que o Regem escreve chega ao cliente. `caixa`: a janela que a 99
       * deixou aberta na frente do chat ('' = sem o nome dela; null = o motivo é outro). Servidor antigo: não vem.
       */
      mudos?: { canal: 'ifood' | '99food'; desde: string; caixa: string | null }[];
      ultimaMensagemEm: string | null;
    };
/** Os padrões do servidor (`AJUSTE_IFOOD_PADRAO`): a tela usa enquanto não leu. */
export const AVISOS_PADRAO: AvisosDaFila = { disputa: { avisar: true, deNovoMin: 2 } };

let estado: EstadoDaFila = {
  casos: [],
  contagens: null,
  lida: false,
  erro: false,
  eu: null,
  avisos: AVISOS_PADRAO,
  ponte: null,
  adicionaisPix: null,
  recados: [],
  paraOResponsavel: [],
  equipe: null,
  triagem: TRIAGEM_DA_LOJA_PADRAO,
};
const ouvintes = new Set<() => void>();
const avisar = () => ouvintes.forEach((f) => f());

export function useFilaDeAtendimento(): EstadoDaFila {
  return useSyncExternalStore(
    (f) => {
      ouvintes.add(f);
      return () => ouvintes.delete(f);
    },
    () => estado,
    () => estado,
  );
}

/** O caso já está na fila desta tela? O que nasceu na nuvem só chega ao servidor da loja na volta seguinte do sincronismo (ERR-2196). */
export const casoJaNaFila = (f: EstadoDaFila, id: string) => [...f.casos, ...f.recados, ...f.paraOResponsavel].some((c) => c.id === id);
/** A mesma pergunta fora do render, logo depois de `relerFila()`. */
export const casoChegou = (id: string) => casoJaNaFila(estado, id);

let lendo: Promise<void> | null = null;
/** Relê a fila (uma leitura por vez: quem chama durante uma leitura espera a mesma). */
export function relerFila(): Promise<void> {
  if (lendo) return lendo;
  lendo = (async () => {
    try {
      const r: any = await api.atendimentoFila();
      // Os recados para a abertura (mig 379) saem da fila de agora: quem lê `casos` (o alerta, o sino, a contagem) não os
      // vê até a equipe começar — aí o servidor os devolve como caso da fila e eles entram como novidade, uma vez.
      const todos: CasoDaFila[] = Array.isArray(r?.casos) ? r.casos : [];
      const e = r?.equipe;
      estado = {
        casos: todos.filter((c) => c.situacao !== 'abertura' && c.situacao !== 'responsavel'),
        recados: todos.filter((c) => c.situacao === 'abertura'),
        // Os recados para o responsável (mig 381): o servidor só os manda a gerente e presidente.
        paraOResponsavel: todos.filter((c) => c.situacao === 'responsavel'),
        equipe:
          e && typeof e.atendendo === 'boolean'
            ? { modo: e.modo === 'loja' ? 'loja' : 'sempre', atendendo: e.atendendo, voltaEm: e.voltaEm ?? null, voltaTexto: e.voltaTexto ?? null }
            : null,
        contagens: r?.contagens ?? null,
        lida: true,
        erro: false,
        eu: typeof r?.eu === 'string' ? r.eu : null,
        avisos:
          typeof r?.avisos?.disputa?.avisar === 'boolean' && typeof r?.avisos?.disputa?.deNovoMin === 'number'
            ? { disputa: { avisar: r.avisos.disputa.avisar, deNovoMin: r.avisos.disputa.deNovoMin } }
            : AVISOS_PADRAO,
        ponte: r?.ponte && typeof r.ponte.ligada === 'boolean' ? (r.ponte as SituacaoDaPonte) : null,
        adicionaisPix: Array.isArray(r?.adicionaisPix) ? (r.adicionaisPix as AlertaDoAdicionalPix[]) : null,
        // A triagem (mig 534): os tempos da loja em uso; o servidor antigo não manda — valem os padrões do protótipo.
        triagem: r?.triagem?.alvos ? (r.triagem as TriagemDaLoja) : TRIAGEM_DA_LOJA_PADRAO,
      };
    } catch {
      // A leitura falhou: o que já estava na tela fica, marcado como "não li agora" — nunca vira "fila vazia" (V37).
      estado = { ...estado, erro: true };
    } finally {
      lendo = null;
      avisar();
    }
  })();
  return lendo;
}

export const ROTULO_DO_CANAL: Record<string, string> = {
  whatsapp: 'WhatsApp',
  cardapio: 'Cardápio',
  anotaai: 'Anota AI',
  ifood: 'iFood',
  '99food': '99Food',
  // O Direct da loja (mig 377).
  instagram: 'Instagram',
  // O Messenger da página do Facebook (mig 386).
  messenger: 'Messenger',
  // O cancelamento em andamento no Cardápio Web (`canceling`, auditoria de Integrações R3).
  cardapio_web: 'Cardápio Web',
};

/** Classes do chip do canal (cores de identificação do canal, com contraste conferido). */
export const COR_DO_CANAL: Record<string, string> = {
  whatsapp: 'bg-[#0B6E3A] text-white',
  ifood: 'bg-[#C3122B] text-white',
  '99food': 'bg-[#FFD21F] text-[#2A2300]',
  // Magenta do Instagram escurecido para o branco ler (5,97:1).
  instagram: 'bg-[#B02E7A] text-white',
  // Azul do Facebook com o branco (4,82:1).
  messenger: 'bg-[#0866FF] text-white',
  cardapio: 'border border-[#E9CF9E] bg-[#FCF1DD] text-[#7A5209]',
  anotaai: 'bg-secondary text-foreground',
  cardapio_web: 'bg-secondary text-foreground',
};

/** O motivo do caso, como a equipe fala. */
export const ROTULO_DO_TIPO: Record<string, string> = {
  mudanca: 'Mudança no pedido',
  erro: 'Problema no pedido',
  humano: 'Quer falar com alguém',
  cancelamento: 'Pedido de cancelamento',
  outro: 'Atendimento',
  disputa: 'Disputa',
  // A avaliação do iFood que pede uma pessoa (comentário ou nota até 3 — 06/11/2026).
  avaliacao: 'Avaliação',
  // O pedido pronto que ninguém buscou (mig 629).
  retirada: 'Retirada não buscada',
  // O endereço do pedido do Anota AI que parece fora da área (mig 652).
  fora_da_area: 'Endereço fora da área',
  cancelamento_99: 'Cancelamento pedido à 99',
  reembolso_99: 'Reembolso pedido à 99',
  // A mensagem do cliente no chat do iFood ou da 99, trazida pela ponte (Etapa 2).
  chat: 'Mensagem no chat',
  // A conversa do Direct da loja (mig 377).
  instagram: 'Mensagem no Direct',
  // O comentário num post em que o atendente virtual chamou a equipe (F6, mig 384).
  instagram_comentario: 'Comentário no post',
  // A conversa do Messenger da página do Facebook (mig 386).
  messenger: 'Mensagem no Messenger',
  // Os recados para o responsável (mig 381): assuntos que não são pedido.
  fornecedor: 'Fornecedor',
  vaga: 'Vaga de emprego',
  parceria: 'Parceria',
};

/** A situação do pedido ligado ao caso ou à conversa, como a equipe fala. */
export const STATUS_DO_PEDIDO: Record<string, string> = {
  novo: 'Novo',
  confirmado: 'Em produção',
  pronto: 'Pronto',
  despachado: 'Em rota',
  entregue: 'Entregue',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
};

/** Casos que se resolvem pela resposta à plataforma (ou pelo prazo): "aguardar" e "resolver" à mão os esconderiam. */
export const CASO_DA_PLATAFORMA = new Set(['disputa', 'cancelamento_99', 'reembolso_99']);

/** Casos do iFood e da 99 que nascem de uma mensagem no chat: a conversa do pedido vem dentro do caso. "mudanca" é o pedido de
 *  mudança que o cliente faz pelo app do iFood (ERR-1961). */
export const CASO_DO_CHAT = new Set(['chat', 'mudanca']);

/** "Ana P. · pedido iFood 4521": cliente + plataforma + número (o da plataforma quando há; senão o da loja). */
export function tituloDoCaso(c: CasoDaFila): string {
  const quem = c.cliente || c.pedidoCliente || 'Cliente';
  // O Direct: o nome do perfil e o @ (o Instagram não manda telefone nem pedido).
  if (c.tipo === 'instagram') {
    const u = typeof c.detalhe?.instagram?.usuario === 'string' ? `@${c.detalhe.instagram.usuario}` : '';
    return [quem, u && u !== quem ? u : '', 'Direct'].filter(Boolean).join(' · ');
  }
  // O comentário no post (F6): o @ de quem comentou (o Instagram não manda nome nem telefone).
  if (c.tipo === 'instagram_comentario') {
    const u = typeof c.detalhe?.comentario?.autorUsuario === 'string' ? `@${c.detalhe.comentario.autorUsuario}` : '';
    return [u || quem, 'comentário no post'].filter(Boolean).join(' · ');
  }
  // O Messenger: o nome do perfil (o Facebook não manda telefone nem pedido).
  if (c.tipo === 'messenger') {
    const nome = typeof c.detalhe?.messenger?.nome === 'string' && c.detalhe.messenger.nome ? c.detalhe.messenger.nome : quem;
    return [nome, 'Messenger'].join(' · ');
  }
  const plataforma = c.canal === 'ifood' ? 'iFood' : c.canal === '99food' ? '99Food' : '';
  const numero = c.pedidoNaPlataforma && plataforma ? c.pedidoNaPlataforma : c.pedidoNumero;
  if (!numero) return quem;
  return `${quem} · pedido ${plataforma ? `${plataforma} ` : '#'}${numero}`;
}

/** Uma mensagem do chat do iFood/99 (a conversa do pedido). */
export type MensagemDaConversa = {
  id: string;
  direcao: 'entrada' | 'saida';
  autor: 'cliente' | 'loja' | 'robo' | 'equipe' | 'aviso';
  texto: string;
  estado: string;
  motivo: string | null;
  em: string;
};
/**
 * "Conversas agora": a conversa que o robô (ou os avisos) atende, sem caso aberto — do chat do iFood/99 (ponte do chat,
 * com as últimas mensagens) ou do WhatsApp (o número e a última mensagem; a conversa a tela lê da caixa ao abrir).
 */
export type ConversaAgora = {
  /** `instagram` = o Direct que o robô está atendendo (mig 378): com as últimas mensagens e o perfil (nome e @).
   *  `messenger` = o Messenger da página (mig 386): as últimas mensagens e o nome do perfil. */
  canal: 'ifood' | '99food' | 'whatsapp' | 'instagram' | 'messenger';
  chave: string;
  ultima: string;
  cliente: string | null;
  pedidoId: string | null;
  pedidoNumero: string | null;
  pedidoStatus: string | null;
  mensagens: MensagemDaConversa[];
  /** O robô está atendendo (no iFood/99, se o robô do chat está ligado; no WhatsApp, sempre — só vem com ele ligado). */
  comRobo?: boolean;
  /** WhatsApp: o número (só dígitos), os jids da caixa e a última mensagem. */
  telefone?: string | null;
  jids?: string[];
  ultimaMensagem?: string | null;
  /** Direct: o @ do perfil e se o cliente segue a loja (o Instagram não manda telefone). */
  usuario?: string | null;
  segue?: boolean | null;
};
export const idDaConversa = (c: { canal: string; chave: string }) => `${c.canal}|${c.chave}`;
/** "(21) 97654-3210" a partir dos dígitos (com ou sem o 55). */
export function telefoneLegivel(t: string | null | undefined): string {
  const d = String(t ?? '').replace(/\D/g, '');
  const n = d.length > 11 && d.startsWith('55') ? d.slice(2) : d;
  if (n.length === 11) return `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}`;
  if (n.length === 10) return `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`;
  return d;
}
/** "Maria S. · pedido iFood 4821" — como o título do caso; no WhatsApp, o nome (do perfil do WhatsApp) ou o número. */
export function tituloDaConversa(c: ConversaAgora): string {
  if (c.canal === 'whatsapp') return c.cliente || telefoneLegivel(c.telefone) || 'Cliente';
  // Direct: "Lívia Ramos · @livia.ramos · Direct" (o protótipo v8) — o nome do perfil, o @ e o canal.
  if (c.canal === 'instagram')
    return [c.cliente && c.cliente !== c.usuario ? c.cliente : null, c.usuario, 'Direct'].filter(Boolean).join(' · ') || 'Cliente do Instagram';
  // Messenger: "Marcos Lima · Messenger" (o Facebook não manda telefone).
  if (c.canal === 'messenger') return `${c.cliente || 'Cliente'} · Messenger`;
  const plataforma = c.canal === 'ifood' ? 'iFood' : '99Food';
  return `${c.cliente || 'Cliente'}${c.pedidoNumero ? ` · pedido ${plataforma} ${c.pedidoNumero}` : ` · chat ${c.canal === 'ifood' ? 'do iFood' : 'da 99'}`}`;
}
/** O que aconteceu por último: a fala do cliente e, se houve, o que o robô (ou o aviso) disse depois. */
export function resumoDaConversa(c: ConversaAgora): string {
  // WhatsApp: a última mensagem da conversa, sem aspas — a lista da caixa não diz se foi o cliente ou a loja.
  if (!c.mensagens.length) return c.ultimaMensagem ?? '';
  const ultimaDoCliente = [...c.mensagens].reverse().find((m) => m.direcao === 'entrada' && m.autor === 'cliente');
  const ultima = c.mensagens[c.mensagens.length - 1];
  if (ultima && ultima.direcao === 'saida') {
    const quem = ultima.autor === 'aviso' ? 'aviso automático' : ultima.autor === 'robo' ? 'o robô' : 'a equipe';
    return ultimaDoCliente ? `"${ultimaDoCliente.texto}" · ${quem} respondeu` : `${quem}: ${ultima.texto}`;
  }
  return ultimaDoCliente ? `"${ultimaDoCliente.texto}"` : ultima?.texto ?? '';
}

/**
 * O resumo do topo da tela Atendimento: "o robô está em 3 conversas no WhatsApp, no iFood e na 99" — os canais em que o
 * robô atende para quem está na tela —; com a ponte ligada e o robô do chat desligado, "2 conversas no chat do iFood e da
 * 99 sem caso".
 */
export function resumoDasConversas(
  conversas: ConversaAgora[],
  o: { comWhatsapp: boolean; comPonte: boolean; roboResponde: boolean; comInstagram?: boolean; comMessenger?: boolean },
): string {
  const fmt = (n: number) => (n === 1 ? '1 conversa' : `${n} conversas`);
  const comRobo = conversas.filter((c) => c.comRobo ?? o.roboResponde).length;
  const onde = [
    o.comWhatsapp ? 'no WhatsApp' : '',
    o.comInstagram ? 'no Instagram' : '',
    o.comMessenger ? 'no Messenger' : '',
    o.comPonte && o.roboResponde ? 'no iFood e na 99' : '',
  ].filter(Boolean);
  const partes: string[] = [];
  if (onde.length) partes.push(`o robô está em ${fmt(comRobo)} ${onde.join(', ')}`);
  if (o.comPonte && !o.roboResponde) partes.push(`${fmt(conversas.length - comRobo)} no chat do iFood e da 99 sem caso`);
  return partes.join(' · ');
}

/** "agora", "4 min", "1 h 20 min" desde o instante. */
export function tempoDesde(iso: string | null | undefined, agora: number): string {
  if (!iso) return '';
  const min = Math.max(0, Math.floor((agora - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return `${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
}

/** "03:40" (ou "1:05:00") até o prazo; "venceu" depois. */
export function tempoAte(iso: string | null | undefined, agora: number): string {
  if (!iso) return '';
  const s = Math.round((new Date(iso).getTime() - agora) / 1000);
  if (s <= 0) return 'venceu';
  const dd = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${dd(Math.floor((s % 3600) / 60))}:${dd(s % 60)}` : `${dd(Math.floor(s / 60))}:${dd(s % 60)}`;
}

export const hora = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '';

/**
 * O que o robô faz na conversa do caso aberto. O recado que espera a abertura (mig 379) NÃO cala o robô — a regra do
 * servidor (`robo-pausa.ts`) —; os outros casos calam até serem resolvidos.
 */
export function fraseDoRoboNoCaso(c: CasoDaFila): string {
  if (c.situacao === 'responsavel') return 'Recado para o responsável: o robô segue respondendo esta conversa (o recado não o cala).';
  if (c.situacao === 'abertura') {
    const ate = recadoDe(c)?.ate;
    return `Recado para a abertura: o robô segue respondendo esta conversa até a equipe começar${ate ? ` (às ${hora(ate)})` : ''}. Depois, fica quieto até o caso ser resolvido.`;
  }
  return 'O robô fica quieto nesta conversa enquanto o caso está aberto, e volta quando ele for resolvido.';
}

// A TELA LIMPA (protótipo `mockups/regem-atendimento-limpo.html`): o que a linha da fila e o cabeçalho do caso escrevem. O título
// inteiro (`tituloDoCaso`) continua valendo nas outras telas e na busca.

/** O WhatsApp sem nome manda o próprio número no lugar dele: vai escrito como telefone, e uma vez só. */
const nomeOuNumero = (n: string) => (!/\p{L}/u.test(n) && n.replace(/\D/g, '').length >= 10 ? telefoneLegivel(n) : n);

/** Só quem é: "Ana P.", "@ana.p", o telefone ou "Cliente" — o canal e o pedido têm o seu lugar na tela. */
export function nomeDoCliente(c: CasoDaFila): string {
  const nome = nomeOuNumero((c.cliente || c.pedidoCliente || '').trim());
  const arroba = (u: unknown) => (typeof u === 'string' && u.trim() ? `@${u.trim().replace(/^@/, '')}` : '');
  if (c.tipo === 'instagram') return nome || arroba(c.detalhe?.instagram?.usuario) || 'Cliente';
  if (c.tipo === 'instagram_comentario') return arroba(c.detalhe?.comentario?.autorUsuario) || nome || 'Cliente';
  if (c.tipo === 'messenger') return String(c.detalhe?.messenger?.nome ?? '').trim() || nome || 'Cliente';
  return nome || telefoneDoCliente(c) || 'Cliente';
}

/** O telefone do cliente para ler. No iFood e na 99 é o da central (com o localizador): vai como a plataforma mandou. */
export function telefoneDoCaso(c: CasoDaFila): string {
  if (!c.telefone) return '';
  return c.canal === 'ifood' || c.canal === '99food' ? c.telefone : telefoneLegivel(c.telefone) || c.telefone;
}

/** Só o telefone de verdade: o do iFood e o da 99 são da central, e ficam nos detalhes. */
const telefoneDoCliente = (c: CasoDaFila) => (c.canal === 'ifood' || c.canal === '99food' ? '' : telefoneDoCaso(c));

/** O telefone para pôr ao lado do nome, nunca repetido. */
export function telefoneAoLadoDoNome(c: CasoDaFila): string {
  const telefone = telefoneDoCliente(c);
  return telefone === nomeDoCliente(c) ? '' : telefone;
}

/** "WhatsApp · (21) 90000-0000": por onde ele fala. */
export function contatoDoCaso(c: CasoDaFila): { canal: string; telefone: string } {
  return { canal: ROTULO_DO_CANAL[c.canal ?? ''] ?? 'Atendimento', telefone: telefoneAoLadoDoNome(c) };
}

/** De onde o PEDIDO veio, como o dono chama. Quem escreve pelo WhatsApp quase sempre pediu no cardápio, no Anota AI ou na 99. */
export const NOME_DA_ORIGEM: Record<string, string> = { ...ROTULO_DO_CANAL, cardapio: 'Cardápio Regem', totem: 'Totem', keeta: 'Keeta', rappi: 'Rappi', manual: 'Lançado na loja' };
export const nomeDaOrigem = (canal: string | null | undefined): string => NOME_DA_ORIGEM[canal ?? ''] ?? 'Atendimento';

/** O canal do pedido; sem pedido, o da conversa. */
export const origemDoCaso = (c: Pick<CasoDaFila, 'canal' | 'pedidoCanal'>): string | null => c.pedidoCanal ?? c.canal ?? null;

/** "1041": o número que o cliente conhece (o de onde ele pediu); sem ele, o que está no caso. */
export function numeroDeOrigem(c: Pick<CasoDaFila, 'pedidoNaPlataforma' | 'pedidoNumero'>): string | null {
  return (c.pedidoNaPlataforma || c.pedidoNumero || '').trim().replace(/^#+/, '') || null;
}

export const nomeDoProblema = (c: Pick<CasoDaFila, 'tipo'>): string => ROTULO_DO_TIPO[c.tipo] ?? 'Atendimento';

/** "iFood #4521", "#162" (o nosso cardápio) ou null: o número que o cliente conhece, com o nome da plataforma quando é de outra. */
export function numeroDoPedidoDoCaso(c: CasoDaFila): string | null {
  const numero = numeroDeOrigem(c);
  if (!numero) return null;
  const origem = origemDoCaso(c) ?? '';
  return ['ifood', '99food', 'anotaai', 'cardapio_web'].includes(origem) ? `${nomeDaOrigem(origem)} #${numero}` : `#${numero}`;
}

/** "AP" de "Ana Paula"; vazio quando não há letra (o telefone no lugar do nome). */
export function iniciaisDe(nome: string): string {
  const letras = nome
    .split(/\s+/)
    .map((p) => p.match(/\p{L}/u)?.[0] ?? '')
    .filter(Boolean);
  if (!letras.length) return '';
  return (letras.length === 1 ? letras[0] : letras[0] + letras[letras.length - 1]).toLocaleUpperCase('pt-BR');
}

const CORES_DAS_INICIAIS = [
  'bg-[#E4E3FB] text-[#45439A]',
  'bg-[#D9F0EA] text-[#0F5F4D]',
  'bg-[#FDE8D9] text-[#8A4313]',
  'bg-[#F6DDEB] text-[#8A2B63]',
  'bg-[#DFEAF8] text-[#2A5788]',
  'bg-[#E4EFD8] text-[#456320]',
  'bg-[#E6E8F3] text-[#474F7D]',
];
/** A cor sai do nome: a mesma pessoa tem a mesma cor em toda a tela. */
export function corDasIniciais(nome: string): string {
  let soma = 0;
  for (const ch of nome) soma = (soma * 31 + ch.codePointAt(0)!) >>> 0;
  return CORES_DAS_INICIAIS[soma % CORES_DAS_INICIAIS.length];
}

/** "agora", "12 min", "1 h 20", "3 dias" — cabe na linha da fila. */
function esperaCurta(iso: string, agora: number): string {
  const min = Math.max(0, Math.floor((agora - new Date(iso).getTime()) / 60_000));
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  if (min < 24 * 60) return min % 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min / 60} h`;
  const dias = Math.floor(min / (24 * 60));
  return dias === 1 ? '1 dia' : `${dias} dias`;
}

export type TempoDaFila = { texto: string; urgente: boolean; /** Para o leitor de tela, com o que o número quer dizer. */ leitura: string };
/**
 * O tempo da linha: a contagem do prazo da plataforma no lugar da espera; vermelho quando passou do alvo ou o prazo está por um fio
 * (menos de 2 min). Resolvido: a hora em que acabou; recado para a abertura: a hora em que entra na fila.
 */
export function tempoDaFila(c: CasoDaFila, agora: number | null): TempoDaFila | null {
  if (c.situacao === 'resolvido') {
    const h = hora(c.resolvidoEm);
    return h ? { texto: h, urgente: false, leitura: `resolvido às ${h}` } : null;
  }
  if (c.situacao === 'abertura') {
    const h = hora(recadoDe(c)?.ate);
    return h ? { texto: h, urgente: false, leitura: `entra na fila às ${h}` } : { texto: 'na abertura', urgente: false, leitura: 'entra na fila na abertura' };
  }
  if (agora === null) return null;
  if (c.situacao === 'responsavel') {
    const desde = responsavelDe(c)?.em ?? c.criadoEm;
    return { texto: esperaCurta(desde, agora), urgente: false, leitura: `recebido há ${tempoDesde(desde, agora)}` };
  }
  if (c.prazoEm) {
    const falta = tempoAte(c.prazoEm, agora);
    if (falta === 'venceu') return { texto: falta, urgente: true, leitura: 'o prazo venceu' };
    const texto = falta.replace(/^0(\d:)/, '$1');
    return { texto, urgente: new Date(c.prazoEm).getTime() - agora < 120_000, leitura: `faltam ${texto} para o prazo` };
  }
  const passou = passouDoAlvo(c, agora);
  return { texto: esperaCurta(c.criadoEm, agora), urgente: passou, leitura: `esperando há ${tempoDesde(c.criadoEm, agora)}${passou ? ', passou do alvo' : ''}` };
}

export type OrdemDaFila = 'prioridade' | 'espera' | 'recentes';
/**
 * `prioridade` é a ordem do servidor (o nível e, dentro dele, a espera): vai como veio. Nas outras, o caso com prazo da plataforma continua
 * em primeiro, do que vence antes ao que vence depois: nenhuma ordem pode escondê-lo (a mesma regra do app, `app-atendimento/lib/fila.dart`).
 */
export function ordenarFila(casos: CasoDaFila[], ordem: OrdemDaFila): CasoDaFila[] {
  if (ordem === 'prioridade') return casos;
  const chegada = (c: CasoDaFila) => new Date(c.criadoEm).getTime();
  const sinal = ordem === 'espera' ? 1 : -1;
  const vence = (c: CasoDaFila) => (c.prazoEm ? new Date(c.prazoEm).getTime() : Infinity);
  return [...casos].sort((a, b) => {
    const [va, vb] = [vence(a), vence(b)];
    if (va !== vb) return va < vb ? -1 : 1;
    return sinal * (chegada(a) - chegada(b)) || (a.id < b.id ? -1 : 1);
  });
}
