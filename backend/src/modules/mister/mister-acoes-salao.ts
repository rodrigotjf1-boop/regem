import { podeAcessar, type Permissoes } from '../../auth/permissoes';
import { minuscula } from '../cozinha/cozinha-contas';
import { comPonto } from '../cozinha/cozinha-textos';
import { deFora } from '../governo/governo.textos';
import { ONDE_FICA_O_SALAO, ONDE_FICAM_OS_TREINOS } from '../regras-do-salao/salao-na-conversa';
import type { ProntoDoSalao } from '../regras-do-salao/salao-pelo-mister.service';

// O QUE O MISTER GRAVA NO SALÃO E NOS TREINOS (fase ST5): quem conta na porta, o vizinho que reclamou, o som que baixou, a pergunta a um colega e a aula que vai à
// equipe. Regras puras; quem lê e grava é `mister-salao.service.ts`, pelos serviços das telas.
//
//  • Cada uma é de quem pediu, na loja dessa pessoa, com o toque num botão. A aula vai inteira na mensagem: é o que a pessoa autoriza (V125).
//  • Mexer numa conta, devolver dinheiro, mudar a escala, guardar um certificado e avisar alguém do curso não existem aqui: são da tela.
//  • A lista da noite e o resumo das cobranças não passam por aqui: saem com "enviar" e o número.

export const ACOES_SO_DO_SALAO = ['salao_na_porta', 'salao_som', 'salao_som_baixou', 'salao_perguntar'] as const;
export const ACOES_DOS_TREINOS = ['aula_mandar'] as const;
export const ACOES_DO_SALAO = [...ACOES_SO_DO_SALAO, ...ACOES_DOS_TREINOS] as const;
export type AcaoDoSalao = (typeof ACOES_DO_SALAO)[number];
export const ehAcaoDoSalao = (a: unknown): a is AcaoDoSalao => (ACOES_DO_SALAO as readonly unknown[]).includes(a);
export const ehDosTreinos = (a: unknown): boolean => (ACOES_DOS_TREINOS as readonly unknown[]).includes(a);

// O que a hora decide vale menos: quem toca meia hora depois anotaria a hora errada.
const def = <A extends AcaoDoSalao>(id: A, prazoMin: number, nome: string) => ({ id, nivel: 'botao', permissao: 'salao', prazoMin, nome }) as const;
export const DEFINICOES_DO_SALAO = {
  salao_na_porta: def('salao_na_porta', 60, 'anotar quem conta as pessoas na porta'),
  salao_som: def('salao_som', 10, 'anotar que o vizinho reclamou do som'),
  salao_som_baixou: def('salao_som_baixou', 10, 'anotar que o som baixou'),
  salao_perguntar: def('salao_perguntar', 60, 'perguntar a um colega sobre uma cobrança'),
  aula_mandar: def('aula_mandar', 60, 'mandar uma aula à equipe'),
};
/** Até 20 letras: é o que cabe no botão do WhatsApp. */
export const BOTOES_DO_SALAO: Record<AcaoDoSalao, { autorizar: string; naoAgora: string }> = {
  salao_na_porta: { autorizar: 'Anotar', naoAgora: 'Agora não' },
  salao_som: { autorizar: 'Anotar', naoAgora: 'Agora não' },
  salao_som_baixou: { autorizar: 'Baixei', naoAgora: 'Ainda não' },
  salao_perguntar: { autorizar: 'Perguntar', naoAgora: 'Agora não' },
  aula_mandar: { autorizar: 'Mandar a aula', naoAgora: 'Agora não' },
};

export interface ParametrosDoSalao { acao: AcaoDoSalao }
/** O que foi ditado se confere com a loja e com o que a tela mostra, no serviço. Na proposta só entra o já conferido. */
export const conferirSalao = (acao: AcaoDoSalao): { parametros: ParametrosDoSalao; resumo: string } => ({ parametros: { acao }, resumo: '' });

/** A MESMA régua das rotas: o presidente, e o gerente que abre Checklist & registros. */
export const veOSalao = (e: { nivel: string; permissoes?: Permissoes | null }): boolean => e.nivel === 'presidente' || (e.nivel === 'gerente' && podeAcessar(e.permissoes, 'checklist'));
export const QUEM_CUIDA_DO_SALAO = 'o presidente, ou um gerente com Checklist & registros no perfil';

export const TEXTOS_DO_SALAO_NO_MISTER = {
  salaoIndisponivel: 'As regras do salão ainda não estão disponíveis neste servidor.',
  treinosIndisponivel: 'As aulas da equipe ainda não estão disponíveis neste servidor.',
  semAcesso: 'Este perfil não abre as regras do salão nem os treinos no Regem. Diga que é com o gerente ou com o presidente.',
  pedeOPin: 'Para gravar, falta confirmar o PIN: o link vai logo depois desta resposta. Diga isso em uma frase. Se o vizinho está reclamando agora, diga antes para baixar o som, fechar as portas e não discutir.',
  naoLi: `Não consegui ler agora. Diga isso à pessoa, e que está tudo em ${ONDE_FICA_O_SALAO} e em ${ONDE_FICAM_OS_TREINOS}.`,
  naoPreparei: 'Não consegui preparar agora. Diga isso à pessoa, e que nada foi gravado: ela também pode fazer na tela, em Checklist & registros.',
  semBotao: 'Pela conexão por QR Code, o WhatsApp não tem os botões. Isto se faz na tela, em Checklist & registros. O que você tem a dizer sobre o assunto, diga do mesmo jeito.',
  comprido: `Isto não cabe numa mensagem com botões, e a pessoa tem de ver tudo o que autoriza. Diga que se manda pela tela, em ${ONDE_FICAM_OS_TREINOS}, ou peça uma aula mais curta.`,
  noPlano: 'o que se grava no salão e a aula da equipe vão num pedido à parte, com os botões deles. Proponha os outros passos sem eles.',
  // As de baixo saem depois de "Não deu:".
  desligado: 'isto não está disponível agora. Nada foi gravado.',
  perdeuOAcesso: 'o seu perfil não faz mais isso. Nada foi gravado.',
  // O "enviar" digitado.
  umDeCadaVez: 'Os recados do salão saem um de cada vez. Digite *enviar* e um número só.',
  confira: 'Confira antes de mandar:',
  mudou: 'Alguma coisa mudou depois que eu mostrei. Veja como ficou:',
  jaFoi: (para: string): string => `Este já foi para ${para}. Se quiser mandar de novo, me peça outra vez.`,
  mandei: (para: string): string => `Mandado para ${para}. Aparece em Tarefas, no Regem, e eu mostro quando for visto.`,
  falhou: `Não consegui mandar agora, e nada saiu. Tente de novo, ou mande pela tela, em ${ONDE_FICA_O_SALAO}.`,
} as const;

// ─── A proposta ──────────────────────────────────────────────────────────────────────────────

export interface PropostaDoSalao { parametros: Record<string, unknown>; resumo: string; alvo: string; unidadeId: string }
export const preparadaNoSalao = (acao: AcaoDoSalao, p: ProntoDoSalao): PropostaDoSalao => ({
  parametros: { acao, titulo: p.titulo, linhas: p.linhas, lojaId: p.lojaId, ditado: p.ditado },
  resumo: [`${p.titulo}.`, ...p.linhas].join('\n'),
  alvo: p.alvo,
  unidadeId: p.lojaId,
});
const PERGUNTA: Record<AcaoDoSalao, string> = {
  salao_na_porta: 'Anoto assim?', salao_som: 'Anoto a reclamação?', salao_som_baixou: 'O som já baixou?', salao_perguntar: 'Mando a pergunta?', aula_mandar: 'Mando a aula?',
};
/** A mensagem com os botões. */
export const perguntaDoSalao = (acao: AcaoDoSalao, resumo: string, prazoMin: number): string => `${resumo}\n\n${PERGUNTA[acao]} A pergunta vale por ${prazoMin === 60 ? '1 hora' : `${prazoMin} minutos`}.`;
/** Com botões, o WhatsApp corta em 1.024 letras. O que a pessoa autoriza tem de aparecer inteiro (V125). */
export const cabeNaMensagemDoSalao = (acao: AcaoDoSalao, resumo: string): boolean => perguntaDoSalao(acao, resumo, DEFINICOES_DO_SALAO[acao].prazoMin).length <= 1000;

const CHEGA = (acao: AcaoDoSalao, oQue: string): string =>
  `Avise em uma frase que ${oQue} chega logo abaixo para conferir, com os botões "${BOTOES_DO_SALAO[acao].autorizar}" e "${BOTOES_DO_SALAO[acao].naoAgora}", e não repita o que ela traz.`;
const SIGA: Record<AcaoDoSalao, string> = {
  salao_na_porta: `${CHEGA('salao_na_porta', 'a anotação')} Nada fica anotado antes do toque.`,
  salao_som: `Diga primeiro para baixar o som, fechar as portas e não discutir com o vizinho. ${CHEGA('salao_som', 'a anotação')} Nada fica anotado antes do toque: não diga que anotou.`,
  salao_som_baixou: `${CHEGA('salao_som_baixou', 'a anotação')} A hora que fica é a do toque.`,
  salao_perguntar: `${CHEGA('salao_perguntar', 'a pergunta')} Ela só sai depois do toque: não diga que perguntou.`,
  aula_mandar: `${CHEGA('aula_mandar', 'a aula inteira, com quem recebe,')} Ninguém recebe antes do toque: não diga que mandou. Se o texto mudou, diga que o procedimento da casa continua com o de antes, e onde ele se muda.`,
};
export const sigaDoSalao = (acao: AcaoDoSalao): string => SIGA[acao];
const COMECOU: Record<AcaoDoSalao, string> = {
  salao_na_porta: 'Anotando agora…', salao_som: 'Anotando agora…', salao_som_baixou: 'Anotando agora…', salao_perguntar: 'Mandando a pergunta agora…', aula_mandar: 'Mandando a aula agora…',
};
export const comecouNoSalao = (acao: AcaoDoSalao): string => COMECOU[acao];
const RECUSADA: Record<AcaoDoSalao, string> = {
  salao_na_porta: 'Certo, não anotei ninguém. Sem uma pessoa na porta, a noite continua com isso faltando.',
  salao_som: 'Certo, não anotei nada. Mesmo assim, baixe o som e feche as portas.',
  salao_som_baixou: 'Certo. Quando baixar, me diga "baixei".',
  salao_perguntar: 'Certo, não perguntei a ninguém.',
  aula_mandar: `Certo, não mandei. A aula continua esperando em ${ONDE_FICAM_OS_TREINOS}.`,
};
export const recusadaNoSalao = (acao: AcaoDoSalao): string => RECUSADA[acao];

/** O cartão de Mister › Para você, que só quem pediu vê. */
export function apresentacaoDoSalao(p: { procedimento: string; parametros?: unknown }): { titulo: string; itens: string[]; detalhe: null; valor: null; botao: string } | null {
  const d = (p.parametros ?? {}) as { titulo?: unknown; linhas?: unknown };
  if (!ehAcaoDoSalao(p.procedimento) || !d.titulo || !Array.isArray(d.linhas)) return null;
  return { titulo: `${String(d.titulo)}?`, itens: d.linhas.map(String), detalhe: null, valor: null, botao: BOTOES_DO_SALAO[p.procedimento].autorizar };
}

// ─── O desfecho ──────────────────────────────────────────────────────────────────────────────

export const ondeConferirNoSalao = (acao: unknown): string => (ehDosTreinos(acao) ? ONDE_FICAM_OS_TREINOS : ONDE_FICA_O_SALAO);
export const falhouNoSalao = (acao: unknown): string => `algo falhou no meio. Confira em ${ondeConferirNoSalao(acao)} antes de pedir de novo.`;
/** O que a auditoria da empresa guarda do desfecho: o salão e os treinos têm a trilha deles. */
export const naAuditoriaDoSalao = (acao: unknown): string => `O que mudou está em ${ondeConferirNoSalao(acao)}.`;
/** "Não deu: …": o motivo da tela (V131), começando em minúscula. */
export const motivoDaRecusaDoSalao = (r: { message?: unknown }): string => minuscula(comPonto(deFora(String(r.message ?? ''), 260).trim() || 'O Regem recusou. Nada foi gravado'));

// ─── "Enviar 12" ─────────────────────────────────────────────────────────────────────────────

/** A marca das mensagens daqui: a frase responde ao último pedido, e outras áreas também usam "enviar" e um número. */
const FALA_DO_SALAO = /\brecado do salão nº \d/i;
export const pedidoDoSalao = (texto: string): boolean => FALA_DO_SALAO.test(texto);
export interface RecadoNaMensagem { numero: number; texto: string; frase: string; para: { nome: string } }
/** A mensagem que a pessoa confere, com o texto inteiro. `antes`: por que ela está vendo de novo. */
export function mensagemDoRecadoDoSalao(r: RecadoNaMensagem, antes: string | null = null): { texto: string; memoria: string; chave: string } {
  return {
    texto: [antes, `*Recado do salão nº ${r.numero}*, para ${r.para.nome}`, r.texto, `Aparece em Tarefas, no Regem, só para ${r.para.nome}. Para mandar, digite *${r.frase}*.`].filter(Boolean).join('\n\n'),
    memoria: `Mostrei o recado do salão nº ${r.numero}, para ${r.para.nome}. Ainda não foi. Para mandar, a pessoa digita "${r.frase}".`,
    chave: `salao:${r.numero}`,
  };
}
