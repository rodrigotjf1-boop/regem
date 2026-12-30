import { podeAcessar, type Permissoes } from '../../auth/permissoes';
import { deFora } from '../governo/governo.textos';
import { ONDE_FICA } from '../saude-trabalho/frases-da-saude';
import type { AbrirDitado, AnotarDitado, NaConversa, PassarDitado, Pronto } from '../saude-trabalho/saude-pelo-mister.service';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';
import { comMotivo, motivoDoPerfil } from './mister-motivo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER GRAVA NA SAÚDE E SEGURANÇA (fase SS4): abrir a ficha de quem se machucou, completar as respostas e passar a tarefa da máquina a quem tem o
// treino. Regras puras; quem lê e grava é `mister-saude.service.ts`, pelo serviço da área, que é o da tela.
//
//  • Cada uma é de quem pediu, na loja dessa pessoa, com o toque. Mandar ao contador, anotar o número e nomear não existem aqui: são da tela, com o PIN.
//  • Quem se machucou e o que aconteceu só aparecem na mensagem com os botões. À IA, à memória da conversa e à auditoria vai a versão sem isso; na proposta
//    eles ficam em `pessoal`, que sai quando ela acaba.

export const ACOES_DA_SAUDE = ['acidente_abrir', 'acidente_anotar', 'passar_tarefa_da_maquina'] as const;
export type AcaoDaSaude = (typeof ACOES_DA_SAUDE)[number];
export const ehAcaoDaSaude = (a: unknown): a is AcaoDaSaude => (ACOES_DA_SAUDE as readonly unknown[]).includes(a);
/** As duas que contam o que houve com alguém. */
export const ACOES_DO_ACIDENTE = ['acidente_abrir', 'acidente_anotar'] as const;
export const ehAcaoDoAcidente = (a: unknown): a is (typeof ACOES_DO_ACIDENTE)[number] => (ACOES_DO_ACIDENTE as readonly unknown[]).includes(a);

// A ficha espera mais: quem está socorrendo alguém não olha o celular na hora.
const daFicha = <A extends AcaoDaSaude>(id: A, nome: string) => ({ id, nivel: 'botao', permissao: 'saude_trabalho', prazoMin: 60, nome }) as const;
export const DEFINICOES_DA_SAUDE = {
  acidente_abrir: daFicha('acidente_abrir', 'abrir a ficha de quem se machucou'),
  acidente_anotar: daFicha('acidente_anotar', 'guardar uma resposta na ficha do acidente'),
  // A mesma permissão de mudar a pessoa de uma tarefa na tela.
  passar_tarefa_da_maquina: { id: 'passar_tarefa_da_maquina', nivel: 'botao', permissao: 'checklist', prazoMin: 10, nome: 'passar a tarefa da máquina a quem tem o treino' } as const,
};
export const BOTOES_DA_SAUDE: Record<AcaoDaSaude, { autorizar: string; naoAgora: string }> = {
  acidente_abrir: { autorizar: 'Abrir a ficha', naoAgora: 'Agora não' },
  acidente_anotar: { autorizar: 'Guardar', naoAgora: 'Agora não' },
  passar_tarefa_da_maquina: { autorizar: 'Passar', naoAgora: 'Agora não' },
};

export interface ParametrosDaSaude { acao: AcaoDaSaude }
/** O que foi ditado se confere com a loja e a equipe dela, no serviço. Aqui não vai adiante nada do que veio: na proposta só entra o já conferido. */
export const conferirSaude = (acao: AcaoDaSaude): { parametros: ParametrosDaSaude; resumo: string } => ({ parametros: { acao }, resumo: '' });

/** A MESMA régua das rotas: o presidente, ou o gerente com o Gerenciamento de ponto. */
export const veASaude = (e: { nivel: string; permissoes?: Permissoes | null }): boolean => e.nivel === 'presidente' || (e.nivel === 'gerente' && podeAcessar(e.permissoes ?? null, 'ponto_gerencial'));

const ONDE = ONDE_FICA.equipe.texto;
const NOS_ACIDENTES = `${ONDE}, em Acidentes`;
export const QUEM_CUIDA_DA_SAUDE = 'o presidente, ou um gerente com o Gerenciamento de ponto no perfil';
export const TEXTOS_DA_SAUDE_NO_MISTER = {
  indisponivel: 'A saúde e segurança ainda não está disponível neste servidor.',
  semAcesso: 'Este perfil não cuida da saúde e segurança no Regem.',
  acidenteSemAcesso: 'Este perfil não abre a ficha de acidente no Regem. Diga o 192 primeiro e, depois, para avisar o presidente agora: o prazo para comunicar é o dia útil seguinte.',
  pedeOPin: 'Os dados das pessoas esperam o PIN: o link para confirmar vai logo depois desta resposta. Diga isso em uma frase. Se alguém se machucou agora, o 192 e as três perguntas vêm antes.',
  naoLi: `Não consegui ler agora. Diga isso à pessoa, e que está tudo em ${ONDE}.`,
  naoPreparei: `Não consegui preparar agora. Diga isso à pessoa: ela também pode fazer na tela, em ${ONDE}.`,
  semBotao: `Pela conexão por QR Code, o WhatsApp não tem os botões. A ficha do acidente se abre e se completa na tela, em ${NOS_ACIDENTES}, e a tarefa se passa em Tarefas. O 192 e as três perguntas você diz do mesmo jeito.`,
  comprido: `O que foi contado não cabe numa mensagem com botões. Peça para a pessoa dizer em menos palavras onde foi e o que fazia, ou preencher na tela, em ${NOS_ACIDENTES}.`,
  noPlano: 'a ficha de um acidente e a tarefa da máquina vão num pedido à parte, com o botão delas. Proponha os outros passos sem elas.',
  // As de baixo saem depois de "Não deu:".
  desligado: 'a saúde e segurança não está disponível agora. Nada foi gravado.',
  perdeuOAcesso: 'o seu perfil não cuida mais disso. Nada foi gravado.',
  venceu: 'o que você contou já saiu da conversa. Nada foi gravado: me conte de novo.',
} as const;

/** A resposta da área como a IA a recebe. O que não é desta pessoa volta com o motivo e o caminho (versão 10, C6). */
export const respostaDaSaude = (r: NaConversa): ResultadoDaFerramenta =>
  r.quemPode ? comMotivo(String(r.dados.erro), { motivo: 'perfil', quemPode: r.quemPode, caminhos: ['avisar o presidente agora'] }) : { ok: r.ok, dados: r.dados };
export const semAcessoASaude = (): ResultadoDaFerramenta => comMotivo(TEXTOS_DA_SAUDE_NO_MISTER.semAcesso, motivoDoPerfil(QUEM_CUIDA_DA_SAUDE));

// ─── A proposta (V125: o toque faz o que a mensagem mostrou) ─────────────────────────────────────────────────────────

type Ditado = AbrirDitado | AnotarDitado | PassarDitado;
/** `resumo` é o da mensagem, com os nomes; `paraAIa`, o mesmo sem eles. */
export interface PropostaDaSaude { parametros: Record<string, unknown>; resumo: string; paraAIa: string; alvo: string; unidadeId: string }
export const preparada = (acao: AcaoDaSaude, p: Pronto<Ditado>, alvo: string): PropostaDaSaude => ({
  parametros: { acao, titulo: p.titulo, linhas: p.semNome, lojaId: p.lojaId, pessoal: { linhas: p.linhas, ditado: p.ditado } },
  resumo: [`${p.titulo}.`, ...p.linhas].join('\n'),
  paraAIa: [`${p.titulo}.`, ...p.semNome].join('\n'),
  alvo, unidadeId: p.lojaId,
});
/** O mesmo pedido corrigido troca o anterior. Respostas diferentes da mesma ficha convivem: tocar numa não apaga a outra. */
export const alvoDeAbrir = (d: AbrirDitado): string => `${d.pessoa}:${d.dia}`;
export const alvoDeAnotar = (d: AnotarDitado): string => `${d.caso}:${Object.keys(d.respostas).sort().join(',')}`;
export const alvoDePassar = (d: PassarDitado): string => d.tarefa;

const PERGUNTA: Record<AcaoDaSaude, string> = { acidente_abrir: 'Abro a ficha assim?', acidente_anotar: 'Guardo assim?', passar_tarefa_da_maquina: 'Passo assim?' };
/** A mensagem com os botões. */
export const perguntaDaSaude = (acao: AcaoDaSaude, resumo: string, prazoMin: number): string =>
  `${resumo}\n\n${PERGUNTA[acao]} A pergunta vale por ${prazoMin === 60 ? '1 hora' : `${prazoMin} minutos`}.`;
/** Com botões, o WhatsApp corta em 1.024 letras. O que a pessoa autoriza tem de aparecer inteiro (V125). */
export const cabeNaMensagem = (acao: AcaoDaSaude, resumo: string): boolean => perguntaDaSaude(acao, resumo, DEFINICOES_DA_SAUDE[acao].prazoMin).length <= 1000;
/** O que a IA faz com a resposta de `propor_acao`: o resumo vai na mensagem do Regem, e não na dela. */
const SIGA: Record<AcaoDaSaude, string> = {
  acidente_abrir:
    'Se ainda não disse, comece por "Ela precisa de ajuda agora? Ligue 192.". Avise que a ficha chega logo abaixo, com os botões "Abrir a ficha" e "Agora não", e não repita o que ela traz. ' +
    'Se faltar a hora, o que a pessoa fazia ou quem viu, pergunte junto. A ficha só abre no toque: não diga que abriu nem que comunicou.',
  acidente_anotar: 'Avise que as respostas chegam logo abaixo para conferir, com os botões "Guardar" e "Agora não", e não as repita. Nada fica guardado antes do toque: não diga que guardou.',
  passar_tarefa_da_maquina: 'Avise que chega logo abaixo para conferir, com os botões "Passar" e "Agora não". A tarefa só muda no toque: não diga que passou.',
};
export const sigaDaSaude = (acao: AcaoDaSaude): string => SIGA[acao];
const COMECOU: Record<AcaoDaSaude, string> = { acidente_abrir: 'Abrindo a ficha agora…', acidente_anotar: 'Guardando agora…', passar_tarefa_da_maquina: 'Passando agora…' };
export const comecouASaude = (acao: AcaoDaSaude): string => COMECOU[acao];
/** O "Agora não". O da ficha lembra o prazo, que corre com ela ou sem ela. */
const RECUSADA: Record<AcaoDaSaude, string> = {
  acidente_abrir: `Certo, não abri a ficha. O prazo para comunicar corre do mesmo jeito: a loja tem até o dia útil seguinte. A ficha se abre também em ${NOS_ACIDENTES}.`,
  acidente_anotar: 'Certo, não guardei nada.',
  passar_tarefa_da_maquina: 'Certo, a tarefa ficou como estava.',
};
export const recusadaNaSaude = (acao: AcaoDaSaude): string => RECUSADA[acao];

/** O cartão de Mister › Para você, que só quem pediu vê. Depois do desfecho, o que ela contou já saiu: ficam as linhas sem nome. */
export function apresentacaoDaSaude(p: { procedimento: string; parametros?: any }): { titulo: string; itens: string[]; detalhe: string | null; valor: null; botao: string } | null {
  const d = p.parametros ?? {};
  const itens = d.pessoal?.linhas ?? d.linhas;
  if (!ehAcaoDaSaude(p.procedimento) || !d.titulo || !Array.isArray(itens)) return null;
  return { titulo: `${d.titulo}?`, itens: itens.map(String), detalhe: null, valor: null, botao: BOTOES_DA_SAUDE[p.procedimento].autorizar };
}

// ─── O desfecho ─────────────────────────────────────────────────────────────────────────────────────────────────

export const ondeConferirASaude = (acao: AcaoDaSaude): string => (acao === 'passar_tarefa_da_maquina' ? 'Tarefas' : NOS_ACIDENTES);
export const falhouNaSaude = (acao: AcaoDaSaude): string => `algo falhou no meio. Confira em ${ondeConferirASaude(acao)} antes de pedir de novo.`;
/** O que a auditoria da empresa guarda do desfecho. A ficha e a tarefa têm a trilha delas. */
export const naAuditoriaDaSaude = (acao: AcaoDaSaude): string => `O que mudou está em ${ondeConferirASaude(acao)}.`;
/** Na proposta fica a primeira parte do desfecho: o que falta, o endereço e o pedido da foto são da mensagem. */
export const oQueFicaDaSaude = (resultado: string): string => resultado.split('\n\n')[0];

/** "Não deu: …": o motivo da tela (V131), começando em minúscula. A palavra que não cabe na ficha não vem no motivo: ela só vai à tela. */
export function motivoDaRecusaDaSaude(r: { message?: unknown }): string {
  const frase = deFora(String(r.message ?? ''), 260).trim() || 'O Regem recusou. Nada foi gravado';
  return `${frase.charAt(0).toLowerCase()}${frase.slice(1).replace(/[.\s]+$/, '')}.`;
}
