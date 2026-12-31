import type { EnvioNaTela, MensagemNaTela } from '../../compras-prontas/envio/envio.telas';
import { NAO_SEI } from '../../compras-prontas/envio/envio.textos';
import { emLista } from '../../compras-prontas/quanto-pedir.textos';
import { dma, mesEscrito } from '../../conciliacao/conciliacao.textos';
import { minuscula } from '../../cozinha/cozinha-contas';
import { acharPeloNome, type TextoInteiro } from '../../manutencao-nuvem/mister/na-conversa';
import type { NumeroDaPergunta, ParaMandar } from './perguntas.service';
import { pedeAPergunta, type TelaDasTaxas, type ValeNaTela } from './tela-das-taxas';

// A PERGUNTA À OPERADORA DO VALE NA CONVERSA COM O MISTER (LP5). Funções puras: de qual vale se fala, a mensagem mostrada e no que deu.
//
//  • QUEM MANDA É A PESSOA, digitando "enviar" e o número. O que ela viu fica na proposta, e só isso vai: mudou no meio, ela vê e digita de novo.
//  • SÓ VAI A QUEM ESTÁ EM CADASTROS › FORNECEDORES. Endereço, telefone ou e-mail escrito na conversa não vale (V126).
//  • A MENSAGEM TRAZ OS NÚMEROS E PERGUNTA. Nada daqui diz que a operadora errou.

export const ONDE_FICA_A_PERGUNTA = 'Financeiro › Formas de pagamento › Taxas do mês';

export interface PerguntaDita {
  /** Vazio: a única que há para perguntar. */
  operadora: string;
  /** AAAA-MM; nulo: o último que fechou. */
  mes: string | null;
}
const texto = (v: unknown, ate: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, ate) : '');
export function lerPerguntaDita(en: Readonly<Record<string, unknown>>): PerguntaDita | { erro: string } {
  const mes = texto(en.mesDasTaxas, 10);
  if (mes && !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return { erro: 'O mês vai como AAAA-MM, e vazio é o último que fechou.' };
  return { operadora: texto(en.operadora, 80), mes: mes || null };
}

const comALoja = (v: Pick<ValeNaTela, 'operadora' | 'loja'>, varias: boolean): string => `${v.operadora}${varias ? `, ${v.loja}` : ''}`;
/** Por que esta não tem o que perguntar agora, na palavra da tela. */
function porQueNao(v: ValeNaTela): string {
  if (v.situacao === 'sem_norma') return 'A comparação com o limite do vale não está disponível agora, e sem ela não há o que perguntar.';
  if (v.naoPede === 'certo') return `A taxa e o prazo da ${v.operadora} estão dentro do limite neste mês. Não há o que perguntar.`;
  if (v.naoPede === 'pouco') return `A diferença da ${v.operadora} é menor que a mínima dos ajustes. O presidente muda isso em Mister › Avisos e relatórios.`;
  return v.pergunta.frase ?? `A pergunta à ${v.operadora} já foi feita.`;
}

/** De qual vale se fala. Dois possíveis: a pessoa diz qual. Nenhum: por quê. */
export function escolherOVale(t: Pick<TelaDasTaxas, 'vales' | 'semVales'>, dita: string): ValeNaTela | { erro: string; quais?: string[] } {
  if (!t.vales.length) return { erro: t.semVales === 'desligado' ? 'A conferência dos vales está desligada nos ajustes.' : 'Nenhum relatório de operadora do vale foi lido neste mês.' };
  const varias = new Set(t.vales.map((v) => v.unidadeId)).size > 1;
  const achados = dita ? acharPeloNome(t.vales, dita, (v) => [v.operadora, `${v.operadora} ${v.loja}`]) : t.vales;
  if (!achados.length) return { erro: `Não achei "${dita}" entre as operadoras do mês.`, quais: t.vales.map((v) => comALoja(v, varias)) };
  const pedem = achados.filter(pedeAPergunta);
  if (pedem.length === 1) return pedem[0];
  if (pedem.length > 1) return { erro: 'Há mais de uma para perguntar, e cada uma é uma mensagem. Pergunte qual delas vem primeiro.', quais: pedem.map((v) => comALoja(v, varias)) };
  return { erro: achados.slice(0, 3).map(porQueNao).join(' ') };
}

// ─── Os números ditos ────────────────────────────────────────────────────────

export type DestaPergunta = { que: 'desta'; perguntaId: string; loja: string; mes: string; operadora: string } | { que: 'nao_achei' | 'de_outra' | 'misturados' | 'de_varias' };
/** De quem são estes números. O número é um só para todas as mensagens da empresa, e cada pergunta vai sozinha. */
export function dequalPergunta(numeros: readonly number[], achados: readonly NumeroDaPergunta[]): DestaPergunta {
  const de = new Map(achados.map((a) => [a.numero, a.daqui]));
  if (!numeros.length || numeros.some((n) => !de.has(n))) return { que: 'nao_achei' };
  const daqui = numeros.flatMap((n) => de.get(n) ?? []);
  if (!daqui.length) return { que: 'de_outra' };
  if (daqui.length < numeros.length) return { que: 'misturados' };
  return daqui.length > 1 ? { que: 'de_varias' } : { que: 'desta', ...daqui[0] };
}

// ─── A mensagem mostrada ─────────────────────────────────────────────────────

export interface PerguntaPronta {
  perguntaId: string;
  lojaId: string;
  operadora: string;
  mes: string;
  previa: ParaMandar;
}
const semPonto = (t: string): string => t.replace(/[.\s]+$/, '');
const numeroDe = (p: ParaMandar): number => p.mensagens[0].numero;
/** "Caio, por e-mail, em …"; sem o nome do contato, "Vale Sol, por e-mail, em …". */
function paraQuem({ fornecedor: { nome }, quem, onde, canal }: Pick<MensagemNaTela, 'fornecedor' | 'quem' | 'onde' | 'canal'>): string {
  const ela = quem ?? nome;
  return `${ela.startsWith(nome) ? '' : `${nome}: `}${ela}${!onde ? '' : canal === 'email' ? `, em ${onde}` : `. ${semPonto(onde)}`}`;
}

/**
 * A mensagem inteira, como a operadora vai ler, para quem vai, os cuidados e, por último, o que digitar. A lembrança também diz "pergunta à
 * operadora": é por ela que o "enviar 71" digitado depois volta para cá.
 */
export function mensagemDaPergunta({ operadora, mes, previa }: PerguntaPronta, loja: string | null, antes: string | null = null): TextoInteiro {
  const [m] = previa.mensagens;
  const doMes = `sobre o vale de ${mesEscrito(mes)}`;
  const cuidados = [
    m.emPdf && 'O texto vai num PDF, junto da mensagem.',
    ...previa.avisosDoPin,
    previa.pin && !previa.avisosDoPin.some((a) => a.includes('PIN')) && 'Depois de digitar, peço o seu PIN de aprovação.',
  ];
  return {
    texto: [antes, `*Pergunta à operadora ${m.numero}: ${operadora}, ${doMes}*${loja ? `\n${loja}` : ''}`, `Vai para ${paraQuem(m)}.`, m.texto, cuidados.filter(Boolean).join('\n'), `Para mandar, digite *${previa.frase}*.`]
      .filter(Boolean)
      .join('\n\n'),
    memoria: `Mostrei a pergunta à operadora ${m.numero} (${operadora}, ${doMes}). Ainda não foi. Para mandar, a pessoa digita "${previa.frase}".`,
  };
}
/** O que a página do PIN e a tela "Para você" repetem. */
export const resumoDaPergunta = ({ operadora, mes, previa }: PerguntaPronta): string =>
  [`Mandar a pergunta à operadora ${numeroDe(previa)}: ${operadora}.`, `• ${paraQuem(previa.mensagens[0])}`, `• Sobre o vale de ${mesEscrito(mes)}, com os números do relatório dela`].join('\n');

/** Sem para quem mandar, ou com o envio desligado: o texto vai inteiro numa mensagem só dele, e quem manda é a pessoa. */
export const perguntaParaCopiar = (operadora: string, corpo: string): TextoInteiro => ({ texto: corpo, memoria: `(mandei o texto da pergunta à operadora ${operadora}, para a pessoa copiar)` });

// ─── No que deu ──────────────────────────────────────────────────────────────

/** Sem dizer que foi o que não se sabe. "Feito" só com a mensagem que saiu de verdade. */
export function desfechoDaPergunta(operadora: string, envios: readonly EnvioNaTela[], avisos: readonly string[], responderAte: string | null): { feita: boolean; texto: string } {
  const [e] = envios;
  const foi = e?.situacao === 'mandado' || e?.situacao === 'respondido';
  if (foi)
    return { feita: true, texto: [`Mandada à ${operadora}, para ${e.para}.`, responderAte && `Se não responderem até ${dma(responderAte)}, eu lembro você.`, ...avisos].filter(Boolean).join(' ') };
  if (e?.situacao === 'nao_saiu' || e?.situacao === 'nao_entregue') return { feita: false, texto: [`a mensagem à ${operadora} não saiu${e.frase ? `: ${minuscula(semPonto(e.frase))}` : ''}.`, ...avisos].join(' ') };
  return { feita: false, texto: `não deu para saber se a mensagem à ${operadora} chegou. ${NAO_SEI} Confira em ${ONDE_FICA_A_PERGUNTA} antes de mandar de novo.` };
}

/** "Vale Sol e Vale Verde". */
export const asOperadoras = (vales: readonly Pick<ValeNaTela, 'operadora'>[]): string => emLista([...new Set(vales.map((v) => v.operadora))]);
