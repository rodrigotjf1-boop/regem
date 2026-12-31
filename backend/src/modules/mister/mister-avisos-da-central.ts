import { horaNoFuso } from '../../common/data';
import { linkDoCaso } from '../atendimento/gestor-whatsapp';
import type { Opcao, Rascunho } from '../atendimento/gestor-whatsapp-decisao';
import type { TipoDoAvisoDaCentral } from '../atendimento/gestor-whatsapp-voz';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS CASOS DA CENTRAL NOS AVISOS DO MISTER (PV2c, "uma voz só"): regras puras. O que aparece na lista de avisos, no cartão de Para você e no
// botão. Quem decide se o caso pede um gestor é a Central (`gestor-whatsapp-regua.ts`), quem manda é o `mister-central.service.ts` e o texto da
// mensagem mora em `mister-casos.ts`.
//
//  • Os dois nascem desligados. Ligados, valem no lugar do "Gerente no WhatsApp" para quem tem o Mister, e nunca em dobro.
//  • O título e o detalhe são gravados e aparecem no Histórico: nunca levam o nome do cliente nem o que ele escreveu.
//  • Nenhum é obrigatório.

export const TIPOS_DA_CENTRAL = ['caso_decisao', 'caso_sem_dono'] as const;
export type TipoDaCentral = (typeof TIPOS_DA_CENTRAL)[number];
export const ehAvisoDaCentral = (t: unknown): t is TipoDaCentral => (TIPOS_DA_CENTRAL as readonly unknown[]).includes(t);
/** Só pelo WhatsApp de quem decide: a equipe já vê o caso em Atendimento. */
export const DESTINOS_DA_CENTRAL = ['presidente', 'gerente'] as const;

const NA_CENTRAL: Readonly<Record<TipoDaCentral, TipoDoAvisoDaCentral>> = { caso_decisao: 'decisao', caso_sem_dono: 'ninguem_pegou' };
export const comoNaCentral = (t: TipoDaCentral): TipoDoAvisoDaCentral => NA_CENTRAL[t];
export const comoNoMister = (t: TipoDoAvisoDaCentral): TipoDaCentral => (t === 'decisao' ? 'caso_decisao' : 'caso_sem_dono');

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** Um aviso por caso: o que sobe de nível fala de novo no mesmo aviso. */
export const chaveDoCaso = (chamadoId: string): string => `caso:${chamadoId}`;
export const casoDaChave = (chave: unknown): string | null => new RegExp(`^caso:(${UUID})$`).exec(String(chave ?? ''))?.[1] ?? null;

// ─── Os botões ───────────────────────────────────────────────────────────────

export const PREFIXO_DO_CASO = 'mister_caso:';
/** O motivo vai no botão por uma marca curta, e não pelo código dele, que na 99 é uma frase. */
export type EscolhaDoBotao = Pick<Rascunho, 'acao' | 'reaproveitado'> & { motivo?: string };
export type BotaoDoCaso = { chamadoId: string; ver: true } | { chamadoId: string; ver: false; escolha: EscolhaDoBotao };

export const botaoDeVer = (chamadoId: string): { id: string; titulo: string } => ({ id: `${PREFIXO_DO_CASO}${chamadoId}:ver`, titulo: 'Ver o caso' });
export function idDoBotaoDoCaso(chamadoId: string, e: EscolhaDoBotao): string {
  const resto = e.motivo ? `:m:${e.motivo}` : e.reaproveitado === undefined ? '' : `:i:${e.reaproveitado ? 'reutilizados' : 'perda'}`;
  return `${PREFIXO_DO_CASO}${chamadoId}:${e.acao === 'aceitar' ? 'a' : 'r'}${resto}`;
}
const BOTAO = new RegExp(`^${PREFIXO_DO_CASO}(${UUID}):(?:(ver)|([ar])(?::m:([0-9a-f]{12})|:i:(reutilizados|perda))?)$`);
export function lerBotaoDoCaso(id: unknown): BotaoDoCaso | null {
  const m = BOTAO.exec(String(id ?? ''));
  if (!m) return null;
  if (m[2]) return { chamadoId: m[1], ver: true };
  return {
    chamadoId: m[1],
    ver: false,
    escolha: { acao: m[3] === 'a' ? 'aceitar' : 'recusar', ...(m[4] ? { motivo: m[4] } : {}), ...(m[5] ? { reaproveitado: m[5] === 'reutilizados' } : {}) },
  };
}

/** O que o cartão diz embaixo do botão: responder ao caso termina no PIN, e "Ver o caso" é um toque. Os botões dos outros avisos, um toque. */
export const nivelNoCartao = (id: string): 'toque' | 'ao_pin' => (lerBotaoDoCaso(id)?.ver === false ? 'ao_pin' : 'toque');

/** O WhatsApp corta o botão em 20 letras. O valor inteiro ou nenhum: cortado, "R$ 1.234,56" viraria outro número. */
export const LETRAS_DO_BOTAO = 20;
export function tituloDaOpcao(o: Opcao): string {
  if (o.titulo.length <= LETRAS_DO_BOTAO) return o.titulo;
  const semPonto = o.titulo.replace(' · ', ' ');
  return o.valor !== 'aceitar' ? o.titulo : semPonto.length <= LETRAS_DO_BOTAO ? semPonto : 'Aceitar';
}

type AvisoGravado = { tipo: string; dados?: any };
const idDoCaso = (a: AvisoGravado): string | null => (typeof a.dados?.chamadoId === 'string' ? a.dados.chamadoId : null);

/** Aceitar e Recusar, quando dá por aqui, e "Ver o caso". O toque confere tudo de novo, e responder pede o PIN. */
export function botoesDoCaso(a: AvisoGravado): { id: string; titulo: string }[] {
  const chamadoId = ehAvisoDaCentral(a.tipo) ? idDoCaso(a) : null;
  if (!chamadoId) return [];
  const opcoes: Opcao[] = a.tipo === 'caso_decisao' && Array.isArray(a.dados?.opcoes) ? a.dados.opcoes : [];
  return [
    ...opcoes.filter((o) => o?.valor === 'aceitar' || o?.valor === 'recusar').map((o) => ({ id: idDoBotaoDoCaso(chamadoId, { acao: o.valor as 'aceitar' | 'recusar' }), titulo: tituloDaOpcao(o) })),
    botaoDeVer(chamadoId),
  ];
}

/** Pela conexão por QR Code não há botão: vai o endereço do caso. */
export function centralPelaConexao<B extends { id: string }>(a: AvisoGravado, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } {
  const chamadoId = semJanela && ehAvisoDaCentral(a.tipo) ? idDoCaso(a) : null;
  return chamadoId ? { texto: `${m.texto}\n\nVer o caso: ${linkDoCaso(chamadoId)}`, botoes: [] } : m;
}

// ─── Em Mister › Para você ───────────────────────────────────────────────────

/** O instante em que a plataforma decide sozinha. */
export function prazoDoCaso(a: AvisoGravado): string | null {
  const p = ehAvisoDaCentral(a.tipo) ? a.dados?.prazoEm : null;
  return typeof p === 'string' && !Number.isNaN(Date.parse(p)) ? p : null;
}

export function semRespostaNoCaso(a: AvisoGravado): string | null {
  if (!ehAvisoDaCentral(a.tipo)) return null;
  if (typeof a.dados?.semResposta === 'string' && a.dados.semResposta) return a.dados.semResposta;
  return a.tipo === 'caso_decisao' ? 'o caso continua aberto em Atendimento até alguém responder' : 'o caso continua na fila do Atendimento até alguém pegar';
}

/** Os casos que já estão num pedido do PIN à espera, ou sendo feito: o cartão é um só. */
export const casosNoPedido = (pedidos: readonly { procedimento: string; parametros?: any }[]): ReadonlySet<string> =>
  new Set(pedidos.filter((p) => ehDoCaso(p.procedimento) && typeof p.parametros?.chamadoId === 'string').map((p) => p.parametros.chamadoId as string));
export const casoJaNoPedido = (a: AvisoGravado, noPedido: ReadonlySet<string>): boolean => a.tipo === 'caso_decisao' && noPedido.has(idDoCaso(a) ?? '');

// ─── O pedido do PIN ─────────────────────────────────────────────────────────

export const PROCEDIMENTO_DO_CASO = 'caso_decidir' as const;
export const ehDoCaso = (procedimento: unknown): boolean => procedimento === PROCEDIMENTO_DO_CASO;
/** Quanto a página do PIN espera. O caso com menos tempo que isto leva o que falta para o prazo dele. */
export const PRAZO_DO_PIN_DO_CASO_MIN = 15;
export function minutosParaOPin(prazoEm: Date | string | null, agora: Date): number {
  const falta = prazoEm ? Math.floor((new Date(prazoEm).getTime() - agora.getTime()) / 60_000) : PRAZO_DO_PIN_DO_CASO_MIN;
  return Math.min(PRAZO_DO_PIN_DO_CASO_MIN, Math.max(1, falta));
}

/** O que fica guardado no pedido: o que a mensagem mostrou, sem o nome do cliente. */
export interface PedidoDoCaso {
  colaboradorId: string;
  nivel: string;
  chamadoId: string;
  acao: 'aceitar' | 'recusar';
  motivo: string | null;
  reaproveitado: boolean | null;
  valorCentavos: number | null;
  loja: string | null;
  /** "Aceitar a disputa do pedido 4521, devolvendo R$ 12,90". */
  resumo: string;
  /** "A resposta vai ao iFood, que aceita uma só." */
  detalhe: string;
}

export const apresentacaoDoCaso = (p: Partial<PedidoDoCaso>): { titulo: string; itens: string[]; detalhe: string | null; valor: number | null; botao: string } => ({
  titulo: `${p.resumo || 'Responder o caso'}?`,
  itens: p.loja ? [p.loja] : [],
  detalhe: p.detalhe ?? null,
  valor: null,
  botao: 'Autorizar',
});

const ONDE_MUDA = 'Mister › Avisos e relatórios';
export const TEXTOS_DO_CASO = {
  pedeOPin: (p: Pick<PedidoDoCaso, 'resumo' | 'detalhe'>, hora: string): string => `${p.resumo}. ${p.detalhe}\n\nPara responder, confirme no Regem com o seu PIN. O pedido vale até ${hora}.`,
  venceu: (resumo: unknown, hora: string): string =>
    `O pedido para ${minuscula(String(resumo || 'responder o caso'))} venceu às ${hora} sem o seu PIN, e nada foi enviado. Se o caso ainda estiver aberto, ele está em Mister › Para você e em Atendimento.`,
  ver: 'O caso está em Atendimento.',
  naoESeu: 'Este caso não é mais para você: o seu acesso mudou.',
  desligado: `Este aviso foi desligado em ${ONDE_MUDA}. Responda pelo Regem, em Atendimento.`,
  mudou: 'As respostas deste caso mudaram. O que dá para fazer agora:',
  soPeloRegem: 'Este caso se responde pelo Regem, em Atendimento.',
  andando: 'Esta resposta já está sendo enviada. O resultado chega aqui.',
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes, ou responda em Atendimento.',
  // O desfecho do pedido: entra depois de "Não deu:".
  indisponivel: 'os casos pelo Mister não estão disponíveis agora. Nada foi enviado: responda em Atendimento.',
  naoConfirmado: 'não tive a confirmação de que a resposta saiu. Confira o caso em Atendimento antes de responder de novo.',
  soQuemPediu: 'só quem pediu pode confirmar. Nada foi enviado.',
  semAcesso: 'o seu acesso a este caso mudou. Nada foi enviado.',
  naoAchei: 'não achei este caso. Nada foi enviado.',
  avisoDesligado: `este aviso foi desligado em ${ONDE_MUDA}. Nada foi enviado: responda em Atendimento.`,
  acimaDoLimite: 'o valor passa do limite de "Aceitar pelo WhatsApp até", em Delivery › Configurações › Atendimento. Nada foi enviado: para aceitar, responda em Atendimento.',
  outraVez: 'este caso já está sendo respondido. Nada foi enviado de novo.',
} as const;

function minuscula(t: string): string {
  return t ? t[0].toLowerCase() + t.slice(1) : t;
}

/** "às 20:41, o iFood aceita sozinho": o fim do prazo numa linha, sem o ponto. */
export const fimDoPrazo = (s: { hora: string; oQue: string } | null): string | null => (s ? `às ${s.hora}, ${s.oQue.replace(/\.$/, '')}` : null);
export const desdeQuando = (criadoEm: Date | string): string => horaNoFuso(new Date(criadoEm));
