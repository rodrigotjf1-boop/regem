import { pode, podeAcessar, type Permissoes } from '../../auth/permissoes';
import { ehDia } from '../../common/regras-escala';
import { deFora, diaBr } from '../governo/governo.textos';
import type { Ditado, Pronto } from '../pacote-contador/pacote-na-conversa';
import type { Feito } from '../pacote-contador/pacote-pelo-mister.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER FAZ NO PACOTE DO CONTADOR (fase P5) — regras puras. Quem lê e grava é `mister-pacote.service.ts`, pelos serviços das telas.
//
//  • O envio é do presidente: mandar e corrigir pedem o PIN de aprovação; responder, cobrar e pedir o aviso, o toque. O primeiro envio da empresa e o contato do
//    escritório são só na tela.
//  • O gerente tem uma só: os dias em que alguém ficou fora, com quem é da loja dele. Só as datas: o motivo não tem campo aqui.
//  • A mensagem mostra tudo o que se autoriza, e a proposta guarda o que ela mostrou (V125).

/** As do envio à contabilidade. */
const DO_ENVIO = ['pacote_mandar', 'pacote_corrigir', 'pacote_responder', 'pacote_cobrar', 'pacote_avisar'] as const;
export type AcaoDoEnvio = (typeof DO_ENVIO)[number];
export const ACOES_DO_PACOTE = [...DO_ENVIO, 'afastamento_anotar'] as const;
export type AcaoDoPacote = (typeof ACOES_DO_PACOTE)[number];
export const ehAcaoDoPacote = (a: unknown): a is AcaoDoPacote => (ACOES_DO_PACOTE as readonly unknown[]).includes(a);
export const ehDoEnvio = (a: unknown): a is AcaoDoEnvio => (DO_ENVIO as readonly unknown[]).includes(a);
export const FEITO: Readonly<Record<AcaoDoEnvio, Feito>> = {
  pacote_mandar: 'mandar', pacote_corrigir: 'corrigir', pacote_responder: 'responder', pacote_cobrar: 'cobrar', pacote_avisar: 'avisar',
};

const def = <A extends AcaoDoPacote, N extends 'botao' | 'pin'>(id: A, nivel: N, nome: string) => ({ id, nivel, permissao: 'pacote_contador', prazoMin: nivel === 'pin' ? 15 : 10, nome }) as const;
export const DEFINICOES_DO_PACOTE = {
  pacote_mandar: def('pacote_mandar', 'pin', 'mandar o pacote do mês à contabilidade'),
  pacote_corrigir: def('pacote_corrigir', 'pin', 'mandar a correção do pacote à contabilidade'),
  pacote_responder: def('pacote_responder', 'botao', 'responder a uma pergunta da contabilidade'),
  pacote_cobrar: def('pacote_cobrar', 'botao', 'cobrar o recibo da contabilidade'),
  pacote_avisar: def('pacote_avisar', 'botao', 'avisar quando o pacote fechar'),
  afastamento_anotar: def('afastamento_anotar', 'botao', 'anotar os dias em que alguém ficou fora'),
};
export const BOTOES_DO_PACOTE: Record<AcaoDoPacote, { autorizar: string; naoAgora: string }> = {
  pacote_mandar: { autorizar: 'Mandar', naoAgora: 'Agora não' },
  pacote_corrigir: { autorizar: 'Mandar a correção', naoAgora: 'Agora não' },
  pacote_responder: { autorizar: 'Mandar a resposta', naoAgora: 'Agora não' },
  pacote_cobrar: { autorizar: 'Cobrar', naoAgora: 'Agora não' },
  pacote_avisar: { autorizar: 'Sim, me avise', naoAgora: 'Agora não' },
  afastamento_anotar: { autorizar: 'Anotar', naoAgora: 'Agora não' },
};

/** A MESMA régua das rotas: o envio é do presidente; o afastamento, também do gerente com o ponto. */
export const podeNoPacote = (e: { nivel: string; permissoes?: Permissoes | null }, acao: unknown): boolean =>
  e.nivel === 'presidente' || (acao === 'afastamento_anotar' && e.nivel === 'gerente' && podeAcessar(e.permissoes ?? null, 'ponto_gerencial') && pode(e.permissoes ?? null, 'ponto', 'editar'));

export const ONDE_FICA_O_PACOTE = 'Financeiro › Pacote do contador';
export const ONDE_FICA_O_PONTO = 'Pessoas › Gerenciamento de ponto';
export const ondeConferirOPacote = (acao: AcaoDoPacote): string => (acao === 'afastamento_anotar' ? ONDE_FICA_O_PONTO : ONDE_FICA_O_PACOTE);
export const TEXTOS_DO_PACOTE_NO_MISTER = {
  indisponivel: 'O pacote do contador ainda não está disponível neste servidor.',
  soPresidente: 'O envio à contabilidade, quem recebe, as perguntas e as guias são só com o presidente. Esta pessoa vê o que falta da loja dela: consulte pacote_do_contador.',
  semPonto: 'Este perfil não anota afastamento no Regem.',
  pinDaSessao: 'O pacote tem dados da empresa e da equipe, e espera o PIN: o link para confirmar vai logo depois desta resposta. Diga isso em uma frase.',
  semPin: 'Falta o PIN de aprovação desta pessoa: sem ele, nada vai à contabilidade.',
  naoLi: `Não consegui ler o pacote agora. Diga isso à pessoa, e que está tudo em ${ONDE_FICA_O_PACOTE}.`,
  naoPreparei: (acao: AcaoDoPacote): string => `Não consegui preparar agora. Diga isso à pessoa: ela também pode fazer na tela, em ${ondeConferirOPacote(acao)}.`,
  semBotao: (acao: AcaoDoPacote): string => `Pela conexão por QR Code, o WhatsApp não tem os botões. Isto se faz na tela, em ${ondeConferirOPacote(acao)}.`,
  comprido: `Isto não cabe numa mensagem. A pessoa faz na tela, em ${ONDE_FICA_O_PACOTE}.`,
  noPlano: 'o pacote do contador e o afastamento vão num pedido à parte, com a confirmação deles. Proponha os outros passos sem eles.',
  // As de baixo saem depois de "Não deu:".
  desligado: 'o pacote do contador não está disponível agora. Nada foi feito.',
  perdeuOAcesso: 'o seu perfil não faz mais isso. Nada foi feito.',
  incompleto: 'este pedido chegou incompleto. Peça de novo.',
  mudou: 'alguma coisa mudou depois que eu mostrei. Nada saiu: peça de novo, e eu mostro como está agora.',
} as const;

// ─── O pedido ───────────────────────────────────────────────────────────────────────────────

const texto = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const campos = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export type ParametrosDoPacote =
  | { acao: AcaoDoEnvio; mes: string | null; quem: string; texto: string }
  | { acao: 'afastamento_anotar'; quem: string; primeiroDia: string; volta: string };

/** Entre o primeiro dia fora e a volta. */
const diasFora = (primeiroDia: string, volta: string): number => Math.round((Date.parse(`${volta}T12:00:00Z`) - Date.parse(`${primeiroDia}T12:00:00Z`)) / 86_400_000);
export const quantosDiasFora = (p: { primeiroDia: string; volta: string }): number => diasFora(p.primeiroDia, p.volta);

/** O que a IA preencheu. O vazio é "não disse" (V134); o resto se confere com o pacote e com a equipe, no serviço. */
export function conferirPacote(acao: AcaoDoPacote, en: Record<string, unknown>): { parametros: ParametrosDoPacote; resumo: string } | { erro: string } {
  if (acao !== 'afastamento_anotar') {
    const d = campos(en.pacoteDoContador);
    const mes = texto(d.mes);
    if (mes && !/^20\d{2}-(0[1-9]|1[0-2])$/.test(mes)) return { erro: 'O mês do pacote vai como AAAA-MM, e vazio é o último que fechou.' };
    return { parametros: { acao, mes: mes || null, quem: texto(d.quem).slice(0, 80), texto: texto(d.resposta) }, resumo: '' };
  }
  const d = campos(en.foraDaLoja);
  const [quem, primeiroDia, volta] = [texto(d.quem).slice(0, 80), texto(d.primeiroDia), texto(d.volta)];
  if (quem.length < 2) return { erro: 'Falta o nome de quem ficou fora. Pergunte.' };
  if (!primeiroDia) return { erro: 'Falta o primeiro dia fora. Pergunte desde que dia a pessoa não vem.' };
  if (!volta) return { erro: 'Falta o dia em que a pessoa volta. Pergunte.' };
  if (!ehDia(primeiroDia) || !ehDia(volta)) return { erro: 'O primeiro dia fora e o dia da volta vão como AAAA-MM-DD. Confirme as datas com a pessoa.' };
  if (volta <= primeiroDia) return { erro: 'O dia da volta tem de ser depois do primeiro dia fora. Confirme as datas com a pessoa.' };
  return { parametros: { acao, quem, primeiroDia, volta }, resumo: '' };
}

// ─── A proposta (V125: o toque e o PIN fazem o que a mensagem mostrou) ──────────────────────────────────────────────

export type DitadoDoAfastamento = { colaboradorId: string; primeiroDia: string; dias: number };
/** `lojaId`: a de quem ficou fora; o envio é da empresa. */
export interface PropostaDoPacote { parametros: Record<string, unknown>; resumo: string; alvo: string; unidadeId: string | null }
type Mostrado = { titulo: string; linhas: readonly string[] };

/** O WhatsApp corta em 1.024 letras a mensagem com botões ou com link. */
const LETRAS = 1000;
/** O que a mensagem do link diz além do resumo: "Para valer, autorize no Regem com o seu PIN. O pedido vale até 23:59." */
const DO_LINK = 110;
const emTexto = (m: Mostrado): string => [`${m.titulo}.`, ...m.linhas].join('\n');
const PERGUNTA: Partial<Record<AcaoDoPacote, string>> = {
  pacote_responder: 'Mando esta resposta?', pacote_cobrar: 'Mando esta cobrança?', pacote_avisar: 'Aviso você?', afastamento_anotar: 'Anoto assim?',
};
/** A mensagem com os botões. */
export const perguntaDoPacote = (acao: AcaoDoPacote, resumo: string, prazoMin: number): string => `${resumo}\n\n${PERGUNTA[acao] ?? 'Mando assim?'} A pergunta vale por ${prazoMin} minutos.`;

/** O que a mensagem mostra. O que não cabe junto do link do PIN sai dela e é dito: a página do PIN mostra tudo. Nulo: nem assim cabe. */
export function resumoDoPacote(acao: AcaoDoPacote, m: Mostrado): string | null {
  const inteiro = emTexto(m);
  const { nivel, prazoMin } = DEFINICOES_DO_PACOTE[acao];
  if (nivel === 'botao') return perguntaDoPacote(acao, inteiro, prazoMin).length <= LETRAS ? inteiro : null;
  if (inteiro.length + DO_LINK <= LETRAS) return inteiro;
  const semALista = emTexto({ titulo: m.titulo, linhas: [...m.linhas.filter((l) => !l.startsWith('•')).map((l) => l.replace(/:$/, '.')), 'A lista inteira aparece na página do PIN, antes de você confirmar.'] });
  return semALista.length + DO_LINK <= LETRAS ? semALista : null;
}

export function propostaDoPacote(acao: AcaoDoPacote, p: Mostrado & { ditado: Ditado | DitadoDoAfastamento; alvo: string }, lojaId: string | null = null): PropostaDoPacote | { erro: string } {
  const resumo = resumoDoPacote(acao, p);
  return resumo === null
    ? { erro: TEXTOS_DO_PACOTE_NO_MISTER.comprido }
    : { parametros: { acao, titulo: p.titulo, linhas: [...p.linhas], ditado: p.ditado }, resumo, alvo: p.alvo, unidadeId: lojaId };
}

/** O afastamento como a mensagem o mostra: quem, as duas datas e o que muda no ponto. `texto`: o que a prévia da tela diz do ponto. */
export function doAfastamento(a: { nome: string; loja: string | null; primeiroDia: string; volta: string; dias: number; soma: string; ponto: string }, ditado: DitadoDoAfastamento): Mostrado & Pick<Pronto, 'alvo'> & { ditado: DitadoDoAfastamento } {
  return {
    titulo: `Anotar que ${deFora(a.nome, 60)} ficou fora${a.loja ? `, na ${deFora(a.loja, 60)}` : ''}`,
    linhas: [
      `Primeiro dia fora: ${diaBr(a.primeiroDia)}.`, `Volta: ${diaBr(a.volta)}. ${a.dias === 1 ? 'É 1 dia' : `São ${a.dias} dias`}.`, ...[a.soma, a.ponto].filter(Boolean),
      'Vão só as datas. O motivo eu não guardo.',
    ],
    ditado, alvo: `${ditado.colaboradorId}:${ditado.primeiroDia}`,
  };
}

/** O que a IA faz com a resposta de `propor_acao`. */
const SIGA_DO_PIN = 'Mostre o "oQueVouFazer" como veio e diga que o link "Abrir no Regem" chega logo abaixo e pede o PIN. Nada vai à contabilidade sem o PIN; nunca peça o PIN na conversa. Não diga que mandou.';
const siga = (oQueChega: string, botao: string, fim: string): string => `Avise que ${oQueChega} chega logo abaixo para conferir, com os botões "${botao}" e "Agora não", e não repita o que ela traz. ${fim}`;
const SIGA: Record<AcaoDoPacote, string> = {
  pacote_mandar: SIGA_DO_PIN,
  pacote_corrigir: SIGA_DO_PIN,
  pacote_responder: siga('a resposta', 'Mandar a resposta', 'Nada vai ao escritório antes do toque: não diga que respondeu.'),
  pacote_cobrar: siga('a cobrança', 'Cobrar', 'Nada sai antes do toque: não diga que cobrou.'),
  pacote_avisar: siga('a pergunta', 'Sim, me avise', 'O Regem não manda o pacote sozinho: quando fechar, quem decide é a pessoa.'),
  afastamento_anotar: siga('a anotação', 'Anotar', 'São só as datas: se contaram o motivo, não repita, e diga que ele não fica no Regem nem vai à contabilidade por aqui. Nada é anotado antes do toque.'),
};
export const sigaDoPacote = (acao: AcaoDoPacote): string => SIGA[acao];
const COMECOU: Record<AcaoDoPacote, string> = {
  pacote_mandar: 'Mandando o pacote agora…', pacote_corrigir: 'Mandando a correção agora…', pacote_responder: 'Mandando a resposta agora…', pacote_cobrar: 'Cobrando agora…',
  pacote_avisar: 'Anotando agora…', afastamento_anotar: 'Anotando agora…',
};
export const comecouOPacote = (acao: AcaoDoPacote): string => COMECOU[acao];
const RECUSADA: Record<AcaoDoPacote, string> = {
  pacote_mandar: `Certo, não mandei nada. O pacote continua montado em ${ONDE_FICA_O_PACOTE}.`,
  pacote_corrigir: 'Certo, não mandei a correção. Ela continua guardada, e você manda quando quiser.',
  pacote_responder: 'Certo, não respondi. A pergunta continua esperando.',
  pacote_cobrar: 'Certo, não cobrei.',
  pacote_avisar: 'Certo, não aviso.',
  afastamento_anotar: 'Certo, não anotei nada.',
};
export const recusadaNoPacote = (acao: AcaoDoPacote): string => RECUSADA[acao];

/** O que a página do PIN e o cartão de Mister › Para você mostram: só o que ficou gravado na proposta, nunca relido. */
export function apresentacaoDoPacote(p: { procedimento: string; parametros?: any }): { titulo: string; itens: string[]; detalhe: string | null; valor: null; botao: string } | null {
  const d = p.parametros ?? {};
  if (!ehAcaoDoPacote(p.procedimento) || !d.titulo || !Array.isArray(d.linhas)) return null;
  return { titulo: `${d.titulo}?`, itens: d.linhas.map(String), detalhe: null, valor: null, botao: BOTOES_DO_PACOTE[p.procedimento].autorizar };
}

// ─── O desfecho ─────────────────────────────────────────────────────────────────────────────────

/** Depois do "Anotar": as datas, e o que não fica. */
export const anoteiAVolta = (nome: string, volta: string, jaEstava: boolean, ponto: string): string =>
  [`${jaEstava ? 'Já estava anotado' : 'Anotei'}: ${nome} volta em ${diaBr(volta)}.`, ponto, 'O motivo eu não guardo, e não vai para a contabilidade por aqui.'].filter(Boolean).join(' ');
export const falhouNoPacote = (acao: AcaoDoPacote): string => `algo falhou no meio. Confira em ${ondeConferirOPacote(acao)} antes de pedir de novo.`;
/** O que a auditoria da empresa guarda do desfecho. O pacote e o ponto têm a trilha deles. */
export const naAuditoriaDoPacote = (acao: AcaoDoPacote): string => `O que mudou está em ${ondeConferirOPacote(acao)}.`;

/** "Não deu: …": o motivo da tela (V131), começando em minúscula. */
export function motivoDaRecusaDoPacote(r: { message?: unknown; code?: unknown }): string {
  if (r.code === 'MUDOU') return TEXTOS_DO_PACOTE_NO_MISTER.mudou;
  const frase = deFora(String(r.message ?? ''), 260).trim() || 'O Regem recusou. Nada saiu';
  // O mês e o nome no começo da frase continuam com a maiúscula do nome.
  const comeca = /^(O|A|Os|As|Já|Falta|Faltam|Nada|Isto|Isso|Esta|Este|Sem|Ninguém|Não|Só|Quem|Escreva|Escolha)\s/.test(frase) ? `${frase.charAt(0).toLowerCase()}${frase.slice(1)}` : frase;
  return `${comeca.replace(/[.\s]+$/, '')}.`;
}
