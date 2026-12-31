import { perfilPadrao, podeAcessar, type Permissoes } from '../../auth/permissoes';
import { deFora } from '../governo/governo.textos';
import type { PedidoNaConversa, PerguntaDosAplicativos } from '../lojas-nos-aplicativos/aplicativos-pelo-mister.service';
import {
  ASSUNTOS_NA_CONVERSA, O_QUE_ANOTAR, O_QUE_ARRUMAR, ONDE_FICAM_OS_CANCELAMENTOS, ONDE_SE_ARRUMA, type AssuntoNaConversa, type Ditado, type OQueAnotar, type OQueArrumar, type Pronto,
} from '../lojas-nos-aplicativos/na-conversa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER FAZ NAS LOJAS DOS APLICATIVOS (fase AP5) — regras puras. Quem lê e grava é `mister-aplicativos.service.ts`, pelos serviços das telas.
//
//  • Arrumar com um toque e anotar um cancelamento vão pelo botão; acertar o preço e pôr a foto, pelo PIN do presidente.
//  • Nada daqui contesta um cancelamento nem entra no Portal: anotar é guardar o que a pessoa já fez.
//  • A mensagem mostra tudo o que se autoriza, e a proposta guarda o que ela mostrou (V125). "Feito" só com a resposta do aplicativo.

export const ACOES_DOS_APLICATIVOS = ['aplicativo_arrumar', 'aplicativo_acertar', 'cancelamento_anotar'] as const;
export type AcaoDosAplicativos = (typeof ACOES_DOS_APLICATIVOS)[number];
export const ehAcaoDosAplicativos = (a: unknown): a is AcaoDosAplicativos => (ACOES_DOS_APLICATIVOS as readonly unknown[]).includes(a);

const def = <A extends AcaoDosAplicativos, N extends 'botao' | 'pin'>(id: A, nivel: N, nome: string) => ({ id, nivel, permissao: 'aplicativos', prazoMin: nivel === 'pin' ? 15 : 10, nome }) as const;
export const DEFINICOES_DOS_APLICATIVOS = {
  aplicativo_arrumar: def('aplicativo_arrumar', 'botao', 'arrumar a loja num aplicativo'),
  aplicativo_acertar: def('aplicativo_acertar', 'pin', 'acertar o preço ou a foto num aplicativo'),
  cancelamento_anotar: def('cancelamento_anotar', 'botao', 'anotar a contestação de um cancelamento'),
};
export const BOTOES_DOS_APLICATIVOS: Record<AcaoDosAplicativos, { autorizar: string; naoAgora: string }> = {
  aplicativo_arrumar: { autorizar: 'Pode fazer', naoAgora: 'Agora não' },
  aplicativo_acertar: { autorizar: 'Acertar', naoAgora: 'Agora não' },
  cancelamento_anotar: { autorizar: 'Anotar', naoAgora: 'Agora não' },
};

type Quem = { nivel?: string | null; permissoes?: Permissoes | null };
const temATela = (e: Quem, tela: 'loja' | 'pedidos'): boolean => e.nivel === 'presidente' || (e.nivel === 'gerente' && podeAcessar(e.permissoes ?? perfilPadrao('gerente').permissoes, tela));
/** A MESMA régua das rotas: preço e foto são do presidente; o resto, também do gerente com a tela de cada assunto. */
export const podeNosAplicativos = (e: Quem, acao: unknown): boolean =>
  acao === 'aplicativo_acertar' ? e.nivel === 'presidente' : temATela(e, acao === 'cancelamento_anotar' ? 'pedidos' : 'loja');

export const ondeConferirOsAplicativos = (acao: AcaoDosAplicativos): string => (acao === 'cancelamento_anotar' ? ONDE_FICAM_OS_CANCELAMENTOS : ONDE_SE_ARRUMA);
export const TEXTOS_DOS_APLICATIVOS_NO_MISTER = {
  indisponivel: 'A conferência da loja nos aplicativos ainda não está disponível neste servidor.',
  soPresidente: `Acertar o preço e pôr a foto num aplicativo são só com o presidente. Se a tela mostrar "Pedir ao presidente", em ${ONDE_SE_ARRUMA}, o pedido vai a ele por lá; senão, é falar com ele.`,
  semPermissao: 'O perfil desta pessoa não abre essa parte do Regem.',
  pinDaSessao: 'Isto tem valores da empresa, e espera o PIN: o link para confirmar vai logo depois desta resposta. Diga isso em uma frase.',
  semPin: 'Falta o PIN de aprovação desta pessoa: sem ele, nenhum preço e nenhuma foto mudam nos aplicativos.',
  naoLi: `Não consegui ler agora. Diga isso à pessoa, e que está tudo em ${ONDE_SE_ARRUMA}.`,
  naoPreparei: (acao: AcaoDosAplicativos): string => `Não consegui preparar agora. Diga isso à pessoa: ela também pode fazer na tela, em ${ondeConferirOsAplicativos(acao)}.`,
  semBotao: (acao: AcaoDosAplicativos): string => `Pela conexão por QR Code, o WhatsApp não tem os botões. Isto se faz na tela, em ${ondeConferirOsAplicativos(acao)}.`,
  noPlano: 'arrumar nos aplicativos e anotar uma contestação vão num pedido à parte, com a confirmação deles. Proponha os outros passos sem eles.',
  // As de baixo saem depois de "Não deu:".
  desligado: 'a conferência nos aplicativos não está disponível agora. Nada foi feito.',
  perdeuOAcesso: 'o seu perfil não faz mais isso. Nada foi feito.',
  incompleto: 'este pedido chegou incompleto. Peça de novo.',
  mudou: 'alguma coisa mudou depois que eu mostrei. Nada foi feito: peça de novo, e eu mostro como está agora.',
} as const;

// ─── O pedido ───────────────────────────────────────────────────────────────────────────────

const texto = (v: unknown, letras = 80): string => (typeof v === 'string' ? v.trim().slice(0, letras) : '');
const campos = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const ou = (v: string): string | null => v || null;

/** O que a consulta pede. O assunto que veio de outro jeito volta com a lista. */
export function lerPerguntaDosAplicativos(en: Record<string, unknown>): PerguntaDosAplicativos | { erro: string } {
  const assunto = texto(en.assuntoDosAplicativos) as AssuntoNaConversa;
  if (!ASSUNTOS_NA_CONVERSA.includes(assunto)) return { erro: `O assunto é um destes: ${ASSUNTOS_NA_CONVERSA.join(', ')}.` };
  return { assunto, pedido: assunto === 'cancelamentos' ? texto(en.pedidoCancelado, 40) : '', aplicativo: ou(texto(en.aplicativo, 40)) };
}

export type ParametrosDosAplicativos = { acao: AcaoDosAplicativos; pedido: PedidoNaConversa };

/** O que a IA preencheu. O vazio é "não disse" (V134); o resto se confere com a tela, no serviço. */
export function conferirAplicativos(acao: AcaoDosAplicativos, en: Record<string, unknown>): { parametros: ParametrosDosAplicativos; resumo: string } | { erro: string } {
  const certo = (pedido: PedidoNaConversa) => ({ parametros: { acao, pedido }, resumo: '' });
  if (acao === 'cancelamento_anotar') {
    const d = campos(en.cancelamentoContestado);
    const oQue = texto(d.oQue) as OQueAnotar;
    if (!O_QUE_ANOTAR.includes(oQue)) return { erro: `Falta dizer o que aconteceu com o cancelamento: ${O_QUE_ANOTAR.join(', ')}.` };
    if (!/\d/.test(texto(d.pedido, 40))) return { erro: 'Falta o número do pedido. Pergunte, ou consulte aplicativos_da_loja, com assunto cancelamentos.' };
    return certo({ faz: 'anotar', oQue, pedido: texto(d.pedido, 40), aplicativo: ou(texto(d.aplicativo, 40)), dia: ou(texto(d.dia)), protocolo: ou(texto(d.protocolo)), motivo: ou(texto(d.motivo, 200)) });
  }
  const d = campos(en.noAplicativo);
  const [item, aplicativo] = [texto(d.item, 120), ou(texto(d.aplicativo, 40))];
  if (acao === 'aplicativo_acertar') return item ? certo({ faz: 'acertar', item, aplicativo }) : { erro: 'Falta o produto. Pergunte de qual é o preço ou a foto.' };
  const oQue = texto(d.oQue) as OQueArrumar;
  if (!O_QUE_ARRUMAR.includes(oQue)) return { erro: `Falta dizer o que fazer: ${O_QUE_ARRUMAR.join(', ')}.` };
  if (!item) return { erro: 'Falta dizer o quê: o produto, o dia especial ou "a loja". Pergunte.' };
  return certo({ faz: 'arrumar', oQue, item, aplicativo });
}

// ─── A proposta (V125: o toque e o PIN fazem o que a mensagem mostrou) ──────────────────────────────────────────────

export interface PropostaDosAplicativos { parametros: { acao: AcaoDosAplicativos; titulo: string; linhas: string[]; ditado: Ditado }; resumo: string; alvo: string; unidadeId: string | null }
const PERGUNTA: Partial<Record<AcaoDosAplicativos, string>> = { aplicativo_arrumar: 'Faço assim?', cancelamento_anotar: 'Anoto assim?' };
/** A mensagem com os botões. */
export const perguntaDosAplicativos = (acao: AcaoDosAplicativos, resumo: string, prazoMin: number): string => `${resumo}\n\n${PERGUNTA[acao] ?? 'Faço assim?'} A pergunta vale por ${prazoMin} minutos.`;

/** O nome do produto e o da loja são texto de cadastro: vão limpos à mensagem e à IA. */
export function propostaDosAplicativos(acao: AcaoDosAplicativos, p: Pronto): PropostaDosAplicativos {
  const [titulo, linhas] = [deFora(p.titulo, 200), p.linhas.map((l) => deFora(l, 300)).filter(Boolean)];
  return { parametros: { acao, titulo, linhas, ditado: p.ditado }, resumo: [`${titulo}.`, ...linhas].join('\n'), alvo: p.alvo, unidadeId: p.lojaId };
}

/** O que a IA faz com a resposta de `propor_acao`. */
const siga = (oQue: string, botao: string, fim: string): string => `Avise que ${oQue} chega logo abaixo para conferir, com os botões "${botao}" e "Agora não", e não repita o que ela traz. ${fim}`;
const SIGA: Record<AcaoDosAplicativos, string> = {
  aplicativo_arrumar: siga('a pergunta', 'Pode fazer', 'Nada muda no aplicativo antes do toque, e só está feito quando ele confirma: não diga que abriu, pausou ou religou.'),
  aplicativo_acertar:
    'Mostre o "oQueVouFazer" como veio e diga que o link "Abrir no Regem" chega logo abaixo e pede o PIN. Nada muda no aplicativo sem o PIN; nunca peça o PIN na conversa. Não diga que acertou.',
  cancelamento_anotar: siga('a anotação', 'Anotar', 'O Regem só guarda o que a pessoa fez: não diga que contestou por ela, nem prometa que o dinheiro volta.'),
};
export const sigaDosAplicativos = (acao: AcaoDosAplicativos): string => SIGA[acao];
const COMECOU: Record<AcaoDosAplicativos, string> = { aplicativo_arrumar: 'Fazendo agora…', aplicativo_acertar: 'Mandando ao aplicativo agora…', cancelamento_anotar: 'Anotando agora…' };
export const comecouNosAplicativos = (acao: AcaoDosAplicativos): string => COMECOU[acao];
const RECUSADA: Record<AcaoDosAplicativos, string> = {
  aplicativo_arrumar: `Certo, não mexi em nada. Continua em ${ONDE_SE_ARRUMA}.`,
  aplicativo_acertar: 'Certo, não mandei nada ao aplicativo.',
  cancelamento_anotar: 'Certo, não anotei nada.',
};
export const recusadaNosAplicativos = (acao: AcaoDosAplicativos): string => RECUSADA[acao];

/** O que a página do PIN e o cartão de Mister › Para você mostram: só o que ficou gravado na proposta, nunca relido. */
export function apresentacaoDosAplicativos(p: { procedimento: string; parametros?: any }): { titulo: string; itens: string[]; detalhe: string | null; valor: null; botao: string } | null {
  const d = p.parametros ?? {};
  if (!ehAcaoDosAplicativos(p.procedimento) || !d.titulo || !Array.isArray(d.linhas)) return null;
  return { titulo: `${d.titulo}?`, itens: d.linhas.map(String), detalhe: null, valor: null, botao: BOTOES_DOS_APLICATIVOS[p.procedimento].autorizar };
}

// ─── O desfecho ─────────────────────────────────────────────────────────────────────────────────

export const falhouNosAplicativos = (acao: AcaoDosAplicativos): string => `algo falhou no meio. Confira em ${ondeConferirOsAplicativos(acao)} antes de pedir de novo.`;

const COMECO_COMUM = /^(O|A|Os|As|Já|Falta|Faltam|Nada|Isto|Isso|Esta|Este|Sem|Ninguém|Não|Só|Quem|Diga|Escolha|Alguém|Agora|Para)\s/;
/** "Não deu: …": o motivo da tela (V131), começando em minúscula. O nome no começo da frase continua com a maiúscula dele. */
export function motivoDaRecusaDosAplicativos(r: { message?: unknown; code?: unknown }): string {
  if (r.code === 'MUDOU') return TEXTOS_DOS_APLICATIVOS_NO_MISTER.mudou;
  const frase = deFora(String(r.message ?? ''), 300).trim() || 'O Regem recusou. Nada foi feito';
  return `${(COMECO_COMUM.test(frase) ? `${frase.charAt(0).toLowerCase()}${frase.slice(1)}` : frase).replace(/[.\s]+$/, '')}.`;
}
