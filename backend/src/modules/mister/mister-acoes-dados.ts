import type { NaConversa, Pronto } from '../dados-da-loja/dados-pelo-mister.service';
import { ONDE_FICAM } from '../dados-da-loja/dados.regras';
import type { CasoConferido, PedidoConferido } from '../dados-da-loja/ditado-na-conversa';
import { deFora } from '../governo/governo.textos';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';
import { comMotivo } from './mister-motivo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER ANOTA DOS DADOS E DAS CÂMERAS (fase CD4 de "Dados pessoais e câmeras da loja"): o pedido de quem fala dos próprios dados e o caso do que
// sumiu ou vazou. Regras puras; quem lê e grava é `mister-dados.service.ts`, pelo serviço da área, que é o da tela.
//
//  • São do presidente e do gerente, na loja de cada um, com o toque de quem pediu. Apagar, entregar, marcar um passo e decidir não existem aqui.
//  • O nome, o telefone e o que a pessoa contou só aparecem na mensagem com os botões. À IA, à memória da conversa e à auditoria vai a versão sem nome; na
//    proposta eles ficam em `pessoal`, que sai quando ela acaba.

export const ACOES_DOS_DADOS = ['abrir_pedido_de_dados', 'abrir_caso_de_vazamento'] as const;
export type AcaoDosDados = (typeof ACOES_DOS_DADOS)[number];
export const ehAcaoDosDados = (a: unknown): a is AcaoDosDados => (ACOES_DOS_DADOS as readonly unknown[]).includes(a);

const def = <A extends AcaoDosDados>(id: A, nome: string) => ({ id, nivel: 'botao', permissao: 'dados_da_loja', prazoMin: 10, nome }) as const;
export const DEFINICOES_DOS_DADOS = {
  abrir_pedido_de_dados: def('abrir_pedido_de_dados', 'anotar o pedido de quem fala dos próprios dados'),
  abrir_caso_de_vazamento: def('abrir_caso_de_vazamento', 'abrir o caso do aparelho que sumiu ou do dado que vazou'),
};
export const BOTOES_DOS_DADOS: Record<AcaoDosDados, { autorizar: string; naoAgora: string }> = {
  abrir_pedido_de_dados: { autorizar: 'Anotar', naoAgora: 'Agora não' },
  abrir_caso_de_vazamento: { autorizar: 'Abrir o caso', naoAgora: 'Agora não' },
};

export interface ParametrosDosDados { acao: AcaoDosDados }
/** O que foi ditado se confere com a loja e a equipe dela, no serviço. Aqui não vai adiante nada do que veio: na proposta só entra o já conferido. */
export const conferirDados = (acao: AcaoDosDados): { parametros: ParametrosDosDados; resumo: string } => ({ parametros: { acao }, resumo: '' });

export const TEXTOS_DOS_DADOS_NO_MISTER = {
  indisponivel: 'Os dados e as câmeras da loja não estão disponíveis neste servidor.',
  naoLi: `Não consegui ler os dados e as câmeras agora. Diga isso à pessoa, e que está tudo em ${ONDE_FICAM}.`,
  naoPreparei: `Não consegui preparar agora. Diga isso à pessoa: ela também pode fazer na tela, em ${ONDE_FICAM}.`,
  semBotao: `Pela conexão por QR Code, o WhatsApp não tem os botões. A pessoa anota o pedido ou abre o caso na tela, em ${ONDE_FICAM}. Os passos de quem perdeu um aparelho você diz do mesmo jeito.`,
  noPlano: `o pedido sobre dados e o caso do que sumiu vão num pedido à parte, cada um com o seu botão. Proponha os outros passos sem ele.`,
  // As de baixo saem depois de "Não deu:".
  desligado: 'os dados e as câmeras da loja não estão disponíveis agora. Nada foi anotado.',
  semAcesso: 'o seu perfil não cuida mais dos dados e das câmeras da loja. Nada foi anotado.',
  venceu: 'o que você contou já saiu da conversa. Nada foi anotado: me conte de novo.',
  falhou: `algo falhou no meio. Confira em ${ONDE_FICAM} antes de pedir de novo.`,
} as const;

/** A resposta da área como a IA a recebe. O que não é desta pessoa volta com o motivo e o caminho (versão 10, C6). */
export const respostaDosDados = (r: NaConversa): ResultadoDaFerramenta =>
  r.quemPode ? comMotivo(String(r.dados.erro), { motivo: 'perfil', quemPode: r.quemPode, caminhos: ['perguntar ao presidente'] }) : { ok: r.ok, dados: r.dados };

// ─── A proposta (V125: o toque faz o que a mensagem mostrou) ─────────────────────────────────────────────────────────

/** `resumo` é o da mensagem, com os nomes; `paraAIa`, o mesmo sem eles. */
export interface PropostaDosDados { parametros: Record<string, unknown>; resumo: string; paraAIa: string; alvo: string; unidadeId: string }
export const preparada = (acao: AcaoDosDados, p: Pronto<PedidoConferido | CasoConferido>, alvo: string): PropostaDosDados => ({
  parametros: { acao, titulo: p.titulo, linhas: p.semNome, lojaId: p.lojaId, pessoal: { linhas: p.linhas, ditado: p.ditado } },
  resumo: [`${p.titulo}.`, ...p.linhas].join('\n'),
  paraAIa: [`${p.titulo}.`, ...p.semNome].join('\n'),
  alvo, unidadeId: p.lojaId,
});

/** A mensagem com os botões. */
export const perguntaDosDados = (acao: AcaoDosDados, resumo: string, prazoMin: number): string =>
  `${resumo}\n\n${acao === 'abrir_pedido_de_dados' ? 'Anoto' : 'Abro o caso'} assim? A pergunta vale por ${prazoMin} minutos.`;
/** O que a IA faz com a resposta de `propor_acao`: o resumo vai na mensagem do Regem, e não na dela. */
export const sigaDosDados = (acao: AcaoDosDados): string =>
  acao === 'abrir_pedido_de_dados'
    ? 'Diga em uma frase que o resumo chega logo abaixo, com os botões "Anotar" e "Agora não". Não repita o resumo. Nada fica anotado antes do toque: não diga que anotou.'
    : 'Se ainda não disse os passos, diga agora. Avise que o resumo do caso chega logo abaixo, com os botões "Abrir o caso" e "Agora não", e não o repita. O caso só abre no toque: não diga que abriu.';
export const comecouOsDados = (acao: AcaoDosDados): string => (acao === 'abrir_pedido_de_dados' ? 'Anotando agora…' : 'Abrindo o caso agora…');
/** O "Agora não". */
export const recusadaNosDados = (acao: AcaoDosDados): string =>
  acao === 'abrir_pedido_de_dados' ? 'Certo, não anotei nada.' : `Certo, não abri o caso. Os passos valem do mesmo jeito, e o caso se abre também em ${ONDE_FICAM}.`;

/** O cartão de Mister › Para você, que só quem pediu vê. Depois do desfecho, o que ela contou já saiu: ficam as linhas sem nome. */
export function apresentacaoDosDados(p: { procedimento: string; parametros?: any }): { titulo: string; itens: string[]; detalhe: string | null; valor: null; botao: string } | null {
  const d = p.parametros ?? {};
  const itens = d.pessoal?.linhas ?? d.linhas;
  if (!ehAcaoDosDados(p.procedimento) || !d.titulo || !Array.isArray(itens)) return null;
  return { titulo: `${d.titulo}?`, itens: itens.map(String), detalhe: null, valor: null, botao: BOTOES_DOS_DADOS[p.procedimento].autorizar };
}

// ─── O desfecho ─────────────────────────────────────────────────────────────────────────────────────────────────

/** O que a auditoria da empresa guarda do desfecho. O pedido e o caso têm a trilha deles. */
export const NA_AUDITORIA_DOS_DADOS = `O que foi anotado fica em ${ONDE_FICAM}.`;
/** Na proposta fica a primeira frase do desfecho: os passos e o endereço são da mensagem, e cortados no meio não serviriam a ninguém. */
export function oQueFicaDosDados(resultado: string): string {
  const [primeira, ...resto] = resultado.split('\n\n');
  return resto.length ? `${primeira} Está em ${ONDE_FICAM}.` : primeira;
}

/** O que já estava lá: a recusa diz onde ver. */
const JA_ESTAVA: readonly unknown[] = ['JA_ABERTO', 'CHAVE_USADA'];
/** "Não deu: …": o motivo da tela (V131), começando em minúscula. O número do pedido que já está aberto só vem a quem pode vê-lo. */
export function motivoDaRecusaDosDados(r: { message?: unknown; code?: unknown; details?: any }): string {
  const frase = deFora(String(r.message ?? ''), 260).replace(/[.\s]+$/, '');
  const numero = Number(r.details?.numero);
  return [
    `${frase.charAt(0).toLowerCase()}${frase.slice(1)}.`,
    ...(r.code === 'JA_ABERTO' && Number.isInteger(numero) && numero > 0 ? [`É o nº ${numero}.`] : []),
    ...(JA_ESTAVA.includes(r.code) ? [`Está em ${ONDE_FICAM}.`] : []),
  ].join(' ');
}
