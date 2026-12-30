import { minuscula } from '../cozinha/cozinha-contas';
import { comPonto } from '../cozinha/cozinha-textos';
import { DO_PRESIDENTE, ONDE_FICA } from '../fiscalizacao/fiscalizacao-na-conversa';
import type { DarComoFeito, NaConversa, Pronto } from '../fiscalizacao/fiscalizacao-pelo-mister.service';
import { deFora } from '../governo/governo.textos';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';

// O QUE O MISTER GRAVA QUANDO O FISCAL CHEGA (fase QF4): abrir a visita, o que se anota nela, "só olhou e foi embora", passar à loja o que é para arrumar, dar como feito e
// escrever a pergunta a quem responde. Regras puras; quem lê e grava é `mister-fiscalizacao.service.ts`, pelo serviço da área, que é o da tela.
//
//  • Cada uma é de quem pediu, na loja dessa pessoa, com o toque. As duas que mexem no papel ou na pasta são só do presidente (QF-11).
//  • Mandar a pasta, liberar dado de cliente, o protocolo e a decisão não existem aqui: são da tela.
//  • O nome do fiscal e o que ele perguntou só aparecem na mensagem com os botões. À IA, à memória da conversa e à auditoria vai a versão sem isso; na proposta eles ficam em
//    `pessoal`, que sai quando ela acaba.

export const ACOES_DA_FISCALIZACAO = [
  'visita_do_fiscal_abrir', 'visita_do_fiscal_anotar', 'visita_do_fiscal_orientou', 'papel_do_fiscal_tarefa', 'papel_do_fiscal_feito', 'papel_do_fiscal_pergunta',
] as const;
export type AcaoDaFiscalizacao = (typeof ACOES_DA_FISCALIZACAO)[number];
export const ehAcaoDaFiscalizacao = (a: unknown): a is AcaoDaFiscalizacao => (ACOES_DA_FISCALIZACAO as readonly unknown[]).includes(a);
const DO_PAPEL: readonly unknown[] = ['papel_do_fiscal_tarefa', 'papel_do_fiscal_pergunta'] satisfies readonly AcaoDaFiscalizacao[];
export const soDoPresidenteNaFiscalizacao = (a: unknown): boolean => DO_PAPEL.includes(a);

// As da visita valem menos: a hora que fica anotada é a do toque.
const def = <A extends AcaoDaFiscalizacao>(id: A, prazoMin: number, nome: string) => ({ id, nivel: 'botao', permissao: 'fiscalizacao', prazoMin, nome }) as const;
export const DEFINICOES_DA_FISCALIZACAO = {
  visita_do_fiscal_abrir: def('visita_do_fiscal_abrir', 10, 'abrir a visita de um fiscal'),
  visita_do_fiscal_anotar: def('visita_do_fiscal_anotar', 10, 'anotar na visita de um fiscal'),
  visita_do_fiscal_orientou: def('visita_do_fiscal_orientou', 10, 'anotar que o fiscal só orientou'),
  papel_do_fiscal_tarefa: def('papel_do_fiscal_tarefa', 60, 'passar à loja o que é para arrumar'),
  papel_do_fiscal_feito: def('papel_do_fiscal_feito', 60, 'dar como feito o que a loja arrumou'),
  papel_do_fiscal_pergunta: def('papel_do_fiscal_pergunta', 60, 'escrever uma pergunta no texto da pasta'),
};
/** Até 20 letras: é o que cabe no botão do WhatsApp. */
export const BOTOES_DA_FISCALIZACAO: Record<AcaoDaFiscalizacao, { autorizar: string; naoAgora: string }> = {
  visita_do_fiscal_abrir: { autorizar: 'Abrir a visita', naoAgora: 'Agora não' },
  visita_do_fiscal_anotar: { autorizar: 'Anotar', naoAgora: 'Agora não' },
  visita_do_fiscal_orientou: { autorizar: 'Anotar', naoAgora: 'Agora não' },
  papel_do_fiscal_tarefa: { autorizar: 'Passar à loja', naoAgora: 'Agora não' },
  papel_do_fiscal_feito: { autorizar: 'Dar como feito', naoAgora: 'Ainda não' },
  papel_do_fiscal_pergunta: { autorizar: 'Escrever', naoAgora: 'Agora não' },
};

export interface ParametrosDaFiscalizacao { acao: AcaoDaFiscalizacao }
/** O que foi ditado se confere com a loja e com o que a tela mostra, no serviço. Aqui não vai adiante nada do que veio: na proposta só entra o já conferido. */
export const conferirFiscalizacao = (acao: AcaoDaFiscalizacao): { parametros: ParametrosDaFiscalizacao; resumo: string } => ({ parametros: { acao }, resumo: '' });

/** A MESMA régua das rotas: o presidente e o gerente, cada um com a sua parte. */
export const temAFiscalizacao = (e: { nivel: string }): boolean => e.nivel === 'presidente' || e.nivel === 'gerente';
export const podeNaFiscalizacao = (e: { nivel: string }, acao: unknown): boolean => temAFiscalizacao(e) && (e.nivel === 'presidente' || !soDoPresidenteNaFiscalizacao(acao));

export const TEXTOS_DA_FISCALIZACAO_NO_MISTER = {
  indisponivel: 'O controle dos papéis de fiscal ainda não está disponível neste servidor.',
  semAcesso: 'Este perfil não vê a Fiscalização no Regem. Se o fiscal está na loja, diga para chamar o gerente ou o presidente agora.',
  soPresidente: `Responda só isto: "${DO_PRESIDENTE}" Depois, a parte da loja, se fizer sentido (fiscalizacao_da_loja, assunto minha_parte). Não diga se existe multa.`,
  pedeOPin:
    'Para gravar, falta confirmar o PIN: o link vai logo depois desta resposta. Diga isso em uma frase. Com o fiscal na loja, o que fazer vem antes: leia fiscalizacao_da_loja, assunto agora, que responde sem o PIN.',
  naoLi: `Não consegui ler agora. Diga isso à pessoa, e que está tudo em ${ONDE_FICA}.`,
  naoPreparei: `Não consegui preparar agora. Diga isso à pessoa: ela também pode fazer na tela, em ${ONDE_FICA}.`,
  semBotao: `Pela conexão por QR Code, o WhatsApp não tem os botões. A visita, o que é para arrumar e a pergunta se anotam na tela, em ${ONDE_FICA}. O que fazer com o fiscal na loja você diz do mesmo jeito.`,
  comprido: 'O que foi contado não cabe numa mensagem com botões. Peça para a pessoa dizer em menos palavras, ou em duas vezes.',
  noPlano: 'a visita do fiscal e o papel dele vão num pedido à parte, com os botões deles. Proponha os outros passos sem eles.',
  semEssaFoto: (numero: number, ha: readonly number[]): string =>
    `Não tenho a foto ${numero} desta conversa${ha.length ? `. As que tenho: ${ha.join(', ')}` : ': cada foto vale por um dia'}. Peça a foto de novo, ou proponha sem ela, com a foto vazia.`,
  // As de baixo saem depois de "Não deu:".
  desligado: 'a Fiscalização não está disponível agora. Nada foi gravado.',
  perdeuOAcesso: 'o seu perfil não faz mais isso. Nada foi gravado.',
  venceu: 'o que você contou já saiu da conversa. Nada foi gravado: me conte de novo.',
  aFotoSumiu: 'não consegui pegar a foto de novo no WhatsApp. Nada foi anotado: mande a foto outra vez.',
} as const;

/** A resposta da área como a IA a recebe. */
export const respostaDaFiscalizacao = (r: NaConversa): ResultadoDaFerramenta => ({ ok: r.ok, dados: r.dados });

// ─── A proposta (V125: o toque faz o que a mensagem mostrou) ─────────────────────────────────────────────────────────

/** A foto que vai junto: o número dela no WhatsApp e o resumo do conteúdo, para ser a mesma na hora do toque. */
export interface FotoDaProposta { numero: number; midiaId: string; sha256: string }
/** `resumo` é o da mensagem; `paraAIa`, o mesmo sem o nome do fiscal nem o que ele perguntou. */
export interface PropostaDaFiscalizacao { parametros: Record<string, unknown>; resumo: string; paraAIa: string; alvo: string; unidadeId: string }
export const preparada = (acao: AcaoDaFiscalizacao, p: Pronto<unknown>, foto: FotoDaProposta | null = null): PropostaDaFiscalizacao => ({
  parametros: { acao, titulo: p.titulo, linhas: p.paraAIa, lojaId: p.lojaId, pessoal: { linhas: p.linhas, ditado: p.ditado, ...(foto ? { foto } : {}) } },
  resumo: [`${p.titulo}.`, ...p.linhas].join('\n'),
  paraAIa: [`${p.titulo}.`, ...p.paraAIa].join('\n'),
  alvo: p.alvo,
  unidadeId: p.lojaId,
});
/** O número da foto que a pessoa quer junto. Nulo: sem foto. */
export const fotoPedida = (p: Pronto<unknown>): number | null => (p.ditado as Partial<DarComoFeito> | null)?.foto ?? null;

const PERGUNTA: Record<AcaoDaFiscalizacao, string> = {
  visita_do_fiscal_abrir: 'Abro a visita?',
  visita_do_fiscal_anotar: 'Anoto assim?',
  visita_do_fiscal_orientou: 'Anoto assim?',
  papel_do_fiscal_tarefa: 'Passo à loja assim?',
  papel_do_fiscal_feito: 'Está pronto mesmo?',
  papel_do_fiscal_pergunta: 'Escrevo assim?',
};
/** A mensagem com os botões. */
export const perguntaDaFiscalizacao = (acao: AcaoDaFiscalizacao, resumo: string, prazoMin: number): string =>
  `${resumo}\n\n${PERGUNTA[acao]} A pergunta vale por ${prazoMin === 60 ? '1 hora' : `${prazoMin} minutos`}.`;
/** Com botões, o WhatsApp corta em 1.024 letras. O que a pessoa autoriza tem de aparecer inteiro (V125). */
export const cabeNaMensagem = (acao: AcaoDaFiscalizacao, resumo: string): boolean => perguntaDaFiscalizacao(acao, resumo, DEFINICOES_DA_FISCALIZACAO[acao].prazoMin).length <= 1000;

const CHEGA = (acao: AcaoDaFiscalizacao, oQue: string): string => {
  const { autorizar, naoAgora } = BOTOES_DA_FISCALIZACAO[acao];
  return `Avise em uma frase que ${oQue} chega logo abaixo para conferir, com os botões "${autorizar}" e "${naoAgora}", e não repita o que ela traz.`;
};
/** O que a IA faz com a resposta de `propor_acao`: o resumo vai na mensagem do Regem, e não na dela. */
const SIGA: Record<AcaoDaFiscalizacao, string> = {
  visita_do_fiscal_abrir:
    `Se ainda não disse, comece pelo que fazer agora: pedir o nome e a matrícula dele e acompanhar a visita. ${CHEGA('visita_do_fiscal_abrir', 'a visita')} ` +
    'O presidente só é avisado depois do toque: não diga que avisou nem que abriu.',
  visita_do_fiscal_anotar: `${CHEGA('visita_do_fiscal_anotar', 'a anotação')} Nada fica anotado antes do toque: não diga que anotou. Se foi uma pergunta dele, a pessoa responde ao fiscal que vai confirmar.`,
  visita_do_fiscal_orientou: `${CHEGA('visita_do_fiscal_orientou', 'a anotação')} Nada fica anotado antes do toque: não diga que anotou, nem que virou tarefa.`,
  papel_do_fiscal_tarefa: `${CHEGA('papel_do_fiscal_tarefa', 'a lista')} A loja só recebe depois do toque: não diga que passou.`,
  papel_do_fiscal_feito: `${CHEGA('papel_do_fiscal_feito', 'a confirmação')} Não diga que anotou, nem que ficou certo para o fiscal: quem olha é ele.`,
  papel_do_fiscal_pergunta:
    `Diga que não tira a compra da conta, porque a contagem do estoque mostra e o fiscal faz a mesma conta. ${CHEGA('papel_do_fiscal_pergunta', 'a pergunta a quem responde')} Não diga que escreveu, nem que mandou.`,
};
export const sigaDaFiscalizacao = (acao: AcaoDaFiscalizacao): string => SIGA[acao];
const COMECOU: Record<AcaoDaFiscalizacao, string> = {
  visita_do_fiscal_abrir: 'Abrindo a visita agora…',
  visita_do_fiscal_anotar: 'Anotando agora…',
  visita_do_fiscal_orientou: 'Anotando agora…',
  papel_do_fiscal_tarefa: 'Passando à loja agora…',
  papel_do_fiscal_feito: 'Anotando agora…',
  papel_do_fiscal_pergunta: 'Escrevendo agora…',
};
export const comecouAFiscalizacao = (acao: AcaoDaFiscalizacao): string => COMECOU[acao];
/** O segundo botão. O da visita lembra que, sem ela, ninguém é avisado. */
const RECUSADA: Record<AcaoDaFiscalizacao, string> = {
  visita_do_fiscal_abrir: `Certo, não abri a visita, e o presidente não foi avisado por aqui. Se o fiscal estiver na loja, a visita também se abre em ${ONDE_FICA}.`,
  visita_do_fiscal_anotar: 'Certo, não anotei nada.',
  visita_do_fiscal_orientou: 'Certo, não anotei nada. Se ele deixou um papel, mande a foto de cada página.',
  papel_do_fiscal_tarefa: 'Certo, não passei nada à loja.',
  papel_do_fiscal_feito: 'Certo, continua na lista do que falta arrumar.',
  papel_do_fiscal_pergunta: 'Certo, não escrevi a pergunta. A compra continua na conta, à vista.',
};
export const recusadaNaFiscalizacao = (acao: AcaoDaFiscalizacao): string => RECUSADA[acao];

/** O cartão de Mister › Para você, que só quem pediu vê. Depois do desfecho, o que ela contou já saiu: ficam as linhas sem o nome do fiscal. */
export function apresentacaoDaFiscalizacao(p: { procedimento: string; parametros?: unknown }): { titulo: string; itens: string[]; detalhe: null; valor: null; botao: string } | null {
  const d = (p.parametros ?? {}) as { titulo?: unknown; linhas?: unknown; pessoal?: { linhas?: unknown } };
  const itens = d.pessoal?.linhas ?? d.linhas;
  if (!ehAcaoDaFiscalizacao(p.procedimento) || !d.titulo || !Array.isArray(itens)) return null;
  return { titulo: `${String(d.titulo)}?`, itens: itens.map(String), detalhe: null, valor: null, botao: BOTOES_DA_FISCALIZACAO[p.procedimento].autorizar };
}

// ─── O desfecho ─────────────────────────────────────────────────────────────────────────────────────────────────

export const ONDE_CONFERIR_A_FISCALIZACAO = ONDE_FICA;
export const FALHOU_NA_FISCALIZACAO = `algo falhou no meio. Confira em ${ONDE_FICA} antes de pedir de novo.`;
/** O que a auditoria da empresa guarda do desfecho: a visita e o papel têm a trilha deles. */
export const NA_AUDITORIA_DA_FISCALIZACAO = `O que mudou está em ${ONDE_FICA}.`;
/** Na proposta fica a primeira parte do desfecho: o que falta e o endereço são da mensagem. */
export const oQueFicaDaFiscalizacao = (resultado: string): string => resultado.split('\n\n')[0];

/** "Não deu: …": o motivo da tela (V131), começando em minúscula. */
export const motivoDaRecusaDaFiscalizacao = (r: { message?: unknown }): string =>
  minuscula(comPonto(deFora(String(r.message ?? ''), 260).trim() || 'O Regem recusou. Nada foi gravado'));
