import { perfilPadrao, podeAcessar, type Permissoes } from '../../auth/permissoes';
import type { PedidoDaReputacao, PerguntaDaReputacao } from '../avaliacoes-resposta/pelo-mister/avaliacoes-pelo-mister.service';
import {
  ASSUNTOS_DA_REPUTACAO, ONDE_FICA_QUEM_TEVE_PROBLEMA, ONDE_FICAM_AS_AVALIACOES, textoLimpo, type AssuntoDaReputacao, type Ditado, type Pronto,
} from '../avaliacoes-resposta/pelo-mister/na-conversa';
import { deFora } from '../governo/governo.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER FAZ COM AS AVALIAÇÕES E COM QUEM TEVE PROBLEMA (fase RC5) — regras puras. Quem lê e grava é `mister-reputacao.service.ts`, pelos serviços das telas.
//
//  • Publicar uma resposta pede o PIN, e só na página do Regem: nem o botão, nem o "publica" escrito, nem o PIN falado publicam.
//  • A desculpa com brinde pede o PIN, porque é valor; sem nada junto, vai pelo botão. O recado à cozinha também.
//  • A mensagem mostra o que se autoriza, e a proposta guarda o texto inteiro, letra por letra (V125).

export const ACOES_DA_REPUTACAO = ['resposta_publicar', 'desculpa_com_brinde', 'desculpa_sem_brinde', 'motivo_decidir'] as const;
export type AcaoDaReputacao = (typeof ACOES_DA_REPUTACAO)[number];
export const ehAcaoDaReputacao = (a: unknown): a is AcaoDaReputacao => (ACOES_DA_REPUTACAO as readonly unknown[]).includes(a);
/** O que fica público com o nome da loja se lê inteiro antes: o PIN dela só vale na página, nunca falado num áudio. */
export const soNaPagina = (acao: unknown): boolean => acao === 'resposta_publicar';

const def = <A extends AcaoDaReputacao, N extends 'botao' | 'pin'>(id: A, nivel: N, nome: string) => ({ id, nivel, permissao: 'reputacao', prazoMin: nivel === 'pin' ? 15 : 10, nome }) as const;
export const DEFINICOES_DA_REPUTACAO = {
  resposta_publicar: def('resposta_publicar', 'pin', 'publicar a resposta a uma avaliação'),
  desculpa_com_brinde: def('desculpa_com_brinde', 'pin', 'mandar a desculpa com um brinde'),
  desculpa_sem_brinde: def('desculpa_sem_brinde', 'botao', 'mandar a desculpa'),
  motivo_decidir: def('motivo_decidir', 'botao', 'decidir sobre a reclamação que se repete'),
};
export const BOTOES_DA_REPUTACAO: Record<AcaoDaReputacao, { autorizar: string; naoAgora: string }> = {
  resposta_publicar: { autorizar: 'Publicar', naoAgora: 'Agora não' },
  desculpa_com_brinde: { autorizar: 'Mandar', naoAgora: 'Agora não' },
  desculpa_sem_brinde: { autorizar: 'Mandar', naoAgora: 'Agora não' },
  motivo_decidir: { autorizar: 'Pode ser', naoAgora: 'Cancelar' },
};

type Quem = { nivel?: string | null; permissoes?: Permissoes | null };
const daDesculpa = (acao: unknown): boolean => acao === 'desculpa_com_brinde' || acao === 'desculpa_sem_brinde';
/** A MESMA régua das rotas: o presidente, ou o gerente com a tela daquele assunto. A loja e o "quem manda" se conferem no serviço. */
export const podeNaReputacao = (e: Quem, acao: unknown): boolean =>
  e.nivel === 'presidente' || (e.nivel === 'gerente' && podeAcessar(e.permissoes ?? perfilPadrao('gerente').permissoes, daDesculpa(acao) ? 'pedidos' : 'delivery'));
/** O que traz valor em reais ao presidente: o limite dos brindes e o preço do brinde. */
export const temValorNaReputacao = (o: AssuntoDaReputacao | AcaoDaReputacao): boolean => o === 'problemas' || o === 'desculpa_com_brinde';

export const ondeConferirAReputacao = (acao: AcaoDaReputacao): string => (daDesculpa(acao) ? ONDE_FICA_QUEM_TEVE_PROBLEMA : ONDE_FICAM_AS_AVALIACOES);
export const TEXTOS_DA_REPUTACAO_NO_MISTER = {
  indisponivel: 'As avaliações com resposta e a desculpa ainda não estão disponíveis neste servidor.',
  semPermissao: 'O perfil desta pessoa não abre essa parte do Regem.',
  pinDaSessao: 'Isto tem valores da empresa, e espera o PIN: o link para confirmar vai logo depois desta resposta. Diga isso em uma frase.',
  semPin: 'Falta o PIN de aprovação desta pessoa: sem ele, nenhuma resposta é publicada e nenhum brinde sai.',
  naoLi: `Não consegui ler agora. Diga isso à pessoa, e que está tudo em ${ONDE_FICAM_AS_AVALIACOES} e em ${ONDE_FICA_QUEM_TEVE_PROBLEMA}.`,
  naoPreparei: (acao: AcaoDaReputacao): string => `Não consegui preparar agora. Diga isso à pessoa: ela também pode fazer na tela, em ${ondeConferirAReputacao(acao)}.`,
  semBotao: (acao: AcaoDaReputacao): string => `Pela conexão por QR Code, o WhatsApp não tem os botões. Isto se faz na tela, em ${ondeConferirAReputacao(acao)}.`,
  noPlano: 'publicar uma resposta, mandar uma desculpa e decidir sobre a reclamação que se repete vão num pedido à parte, com o texto à vista. Proponha os outros passos sem eles.',
  // As de baixo saem depois de "Não deu:".
  desligado: 'as avaliações e as desculpas não estão disponíveis agora. Nada foi feito.',
  perdeuOAcesso: 'o seu perfil não faz mais isso. Nada foi feito.',
  incompleto: 'este pedido chegou incompleto. Peça de novo.',
  mudou: 'alguma coisa mudou depois que eu mostrei. Nada foi feito: peça de novo, e eu mostro como está agora.',
} as const;

// ─── O pedido ───────────────────────────────────────────────────────────────────────────────

const texto = (v: unknown, letras = 80): string => (typeof v === 'string' ? v.trim().slice(0, letras) : '');
const campos = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
/** O texto ditado chega inteiro, mesmo comprido demais: quem o recusa é a conta da tela, com o motivo, e nunca um corte calado. */
const LETRAS_DITADAS = 4000;

/** O que a consulta pede. O assunto que veio de outro jeito volta com a lista. */
export function lerPerguntaDaReputacao(en: Record<string, unknown>): PerguntaDaReputacao | { erro: string } {
  const assunto = texto(en.assuntoDosClientes) as AssuntoDaReputacao;
  if (!ASSUNTOS_DA_REPUTACAO.includes(assunto)) return { erro: `O assunto é um destes: ${ASSUNTOS_DA_REPUTACAO.join(', ')}.` };
  return { assunto, qual: assunto === 'avaliacoes' || assunto === 'problemas' ? texto(en.qualDeles) : '', mes: en.mesDoRegistro === 'anterior' ? 'anterior' : 'este' };
}

export type ParametrosDaReputacao = { acao: AcaoDaReputacao; pedido: PedidoDaReputacao };

/** O que a IA preencheu. O vazio é "não disse" (V134); o resto se confere com a tela, no serviço. */
export function conferirReputacao(acao: AcaoDaReputacao, en: Record<string, unknown>): { parametros: ParametrosDaReputacao; resumo: string } | { erro: string } {
  const certo = (pedido: PedidoDaReputacao) => ({ parametros: { acao, pedido }, resumo: '' });
  if (acao === 'motivo_decidir') {
    const d = campos(en.motivoRepetido);
    if (!texto(d.motivo)) return { erro: 'Falta dizer qual reclamação se repete. Consulte clientes_e_avaliacoes, com assunto motivos.' };
    if (d.decisao !== 'avisar' && d.decisao !== 'agora_nao') return { erro: 'Falta a decisão: avisar ou agora_nao. Pergunte.' };
    return certo({ faz: 'motivo', motivo: texto(d.motivo), loja: texto(d.loja), decisao: d.decisao === 'avisar' ? 'avisada' : 'agora_nao' });
  }
  if (acao === 'resposta_publicar') {
    const d = campos(en.respostaPublica);
    return certo({ faz: 'publicar', qual: texto(d.qual), texto: texto(d.texto, LETRAS_DITADAS) });
  }
  const d = campos(en.desculpaAoCliente);
  if (!texto(d.qual)) return { erro: 'Falta dizer a quem. Pergunte, ou consulte clientes_e_avaliacoes, com assunto problemas.' };
  const comBrinde = acao === 'desculpa_com_brinde';
  return certo({ faz: 'desculpa', qual: texto(d.qual), texto: texto(d.texto, LETRAS_DITADAS), comBrinde, brinde: comBrinde ? texto(d.brinde) : '' });
}

// ─── A proposta (V125: o toque e o PIN fazem o que a mensagem mostrou) ──────────────────────────────────────────────

type Guardado = { acao: AcaoDaReputacao; titulo: string; texto: string | null; linhas: string[]; ditado: Ditado };
export interface PropostaDaReputacao { parametros: Guardado; resumo: string; alvo: string; unidadeId: string | null }

/** A mensagem com link ou botão leva até 1.024 letras. A resposta do Google pode passar disso: na mensagem ela vai cortada, com o aviso, e a página do PIN mostra inteira. */
const LETRAS_DO_RESUMO = 930;
const AVISO_DO_CORTE = 'O texto inteiro está na página, antes do PIN.';
function oResumo(titulo: string, dito: string | null, linhas: readonly string[]): string {
  const fim = linhas.length ? `\n${linhas.join('\n')}` : '';
  if (!dito) return `${titulo}.${fim}`;
  const letras = Array.from(dito);
  const cabem = LETRAS_DO_RESUMO - titulo.length - fim.length - AVISO_DO_CORTE.length - 8;
  return letras.length + titulo.length + fim.length + 6 <= LETRAS_DO_RESUMO ? `${titulo}:\n"${dito}"${fim}` : `${titulo}:\n"${letras.slice(0, cabem).join('')}…"\n${AVISO_DO_CORTE}${fim}`;
}

/** O nome do cliente, o da loja e o do brinde são texto de cadastro: vão limpos à mensagem e à IA. */
export function propostaDaReputacao(acao: AcaoDaReputacao, p: Pronto): PropostaDaReputacao {
  const [titulo, linhas] = [deFora(p.titulo, 200), p.linhas.map((l) => deFora(l, 300)).filter(Boolean)];
  const dito = p.texto ? textoLimpo(p.texto) : null;
  return { parametros: { acao, titulo, texto: dito, linhas, ditado: p.ditado }, resumo: oResumo(titulo, dito, linhas), alvo: p.alvo, unidadeId: p.lojaId };
}
const PERGUNTA: Partial<Record<AcaoDaReputacao, string>> = { desculpa_sem_brinde: 'Mando assim?', motivo_decidir: 'Pode ser?' };
/** A mensagem com os botões. */
export const perguntaDaReputacao = (acao: AcaoDaReputacao, resumo: string, prazoMin: number): string => `${resumo}\n\n${PERGUNTA[acao] ?? 'Faço assim?'} A pergunta vale por ${prazoMin} minutos.`;

/** O que a IA faz com a resposta de `propor_acao`. */
const PELO_BOTAO = (oQue: string, acao: AcaoDaReputacao, fim: string): string =>
  `Avise que ${oQue} chega logo abaixo para conferir, com os botões "${BOTOES_DA_REPUTACAO[acao].autorizar}" e "${BOTOES_DA_REPUTACAO[acao].naoAgora}", e não repita o que ela traz. ${fim}`;
const PELO_PIN = (nada: string, fim: string): string =>
  `Mostre o "oQueVouFazer" como veio, com o texto inteiro, e diga que o link "Abrir no Regem" chega logo abaixo e pede o PIN. ${nada} Nunca peça o PIN na conversa. ${fim}`;
const SIGA: Record<AcaoDaReputacao, string> = {
  resposta_publicar: PELO_PIN('Nada fica público sem o PIN, e ele só vale na página.', 'Não diga que publicou.'),
  desculpa_com_brinde: PELO_PIN('Nada sai sem o PIN.', 'Não diga que mandou.'),
  desculpa_sem_brinde: PELO_BOTAO('a mensagem', 'desculpa_sem_brinde', 'Nada sai antes do toque: não diga que mandou.'),
  motivo_decidir: PELO_BOTAO('a pergunta', 'motivo_decidir', 'Ninguém é avisado antes do toque: não diga que avisou.'),
};
export const sigaDaReputacao = (acao: AcaoDaReputacao): string => SIGA[acao];
const COMECOU: Record<AcaoDaReputacao, string> = { resposta_publicar: 'Publicando agora…', desculpa_com_brinde: 'Mandando agora…', desculpa_sem_brinde: 'Mandando agora…', motivo_decidir: 'Anotando agora…' };
export const comecouNaReputacao = (acao: AcaoDaReputacao): string => COMECOU[acao];
const RECUSADA: Record<AcaoDaReputacao, string> = {
  resposta_publicar: `Certo, não publiquei. A avaliação continua em ${ONDE_FICAM_AS_AVALIACOES}.`,
  desculpa_com_brinde: `Certo, não mandei nada. A pessoa continua em ${ONDE_FICA_QUEM_TEVE_PROBLEMA}.`,
  desculpa_sem_brinde: `Certo, não mandei nada. A pessoa continua em ${ONDE_FICA_QUEM_TEVE_PROBLEMA}.`,
  motivo_decidir: 'Certo, não anotei nada.',
};
export const recusadaNaReputacao = (acao: AcaoDaReputacao): string => RECUSADA[acao];

/** O que a página do PIN e o cartão de Mister › Para você mostram: o que ficou gravado na proposta, inteiro, nunca relido. */
export function apresentacaoDaReputacao(p: { procedimento: string; parametros?: any }): { titulo: string; itens: string[]; detalhe: string | null; valor: null; botao: string } | null {
  const d = p.parametros ?? {};
  if (!ehAcaoDaReputacao(p.procedimento) || !d.titulo || !Array.isArray(d.linhas)) return null;
  return { titulo: `${d.titulo}?`, itens: [...(d.texto ? [`"${String(d.texto)}"`] : []), ...d.linhas.map(String)], detalhe: null, valor: null, botao: BOTOES_DA_REPUTACAO[p.procedimento].autorizar };
}

// ─── O desfecho ─────────────────────────────────────────────────────────────────────────────────

export const falhouNaReputacao = (acao: AcaoDaReputacao): string => `algo falhou no meio. Confira em ${ondeConferirAReputacao(acao)} antes de pedir de novo.`;

/** O que estava na mensagem não é mais o que está lá. */
const MUDOU: readonly unknown[] = ['AVALIACAO_MUDOU', 'PROBLEMA_MUDOU', 'MOTIVO_MUDOU', 'BRINDE_MUDOU', 'PEDIDO_USADO', 'NAO_SE_APLICA'];
const COMECO_COMUM = /^(O|A|Os|As|Já|Falta|Faltam|Nada|Isto|Isso|Esta|Este|Sem|Ninguém|Não|Só|Quem|Diga|Escolha|Alguém|Agora|Para|Nesta|No|Na|Hoje)\s/;
/** "Não deu: …": o motivo da tela (V131), começando em minúscula. O nome no começo da frase continua com a maiúscula dele. */
export function motivoDaRecusaDaReputacao(r: { message?: unknown; code?: unknown }): string {
  if (MUDOU.includes(r.code)) return TEXTOS_DA_REPUTACAO_NO_MISTER.mudou;
  const frase = deFora(String(r.message ?? ''), 300).trim() || 'O Regem recusou. Nada foi feito';
  return `${(COMECO_COMUM.test(frase) ? `${frase.charAt(0).toLowerCase()}${frase.slice(1)}` : frase).replace(/[.\s]+$/, '')}.`;
}
