import { diaCurto, diaDaSemanaDe } from '../../common/horario-da-data';
import { semMarcas } from '../../common/texto-de-fora';
import { diasEntre } from '../vencimento-regras/vencimento-regras';

// AS PALAVRAS das certidões, das caixas e do Diário que dependem de um dia ou de um número — funções puras. A tela e a mensagem
// mostram o que sai daqui; ninguém monta a frase de novo (V74).

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** "23/12/2026". */
export const diaBr = (dia: string): string => `${diaCurto(dia)}/${dia.slice(0, 4)}`;

/** "quarta, 23/12" — com o ano, quando não é o de `hoje`. */
export const diaEscrito = (dia: string, hoje: string): string =>
  `${DIAS[diaDaSemanaDe(dia)]}, ${dia.slice(0, 4) === hoje.slice(0, 4) ? diaCurto(dia) : diaBr(dia)}`;

export const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;

/** Um nome no meio da frase: "a certidão do FGTS", "a caixa postal da Receita". */
export const noMeio = (nome: string): string => nome.charAt(0).toLowerCase() + nome.slice(1);

/** "hoje" · "em 3 dias" · "há 1 dia". */
export function faltam(dia: string, hoje: string): string {
  const n = diasEntre(hoje, dia);
  if (n === 0) return 'hoje';
  return n > 0 ? `em ${plural(n, 'dia', 'dias')}` : `há ${plural(-n, 'dia', 'dias')}`;
}

/** Um passo do "Ver o caminho": o que fazer e, embaixo, o detalhe. */
export type Passo = { texto: string; detalhe: string | null };
export const passo = (texto: string, detalhe: string | null = null): Passo => ({ texto, detalhe });

const ENDERECO = /(?:https?:\/\/|www\.)\S+/gi;

/**
 * O que veio de fora (um PDF, o Diário) ou de um cadastro, numa linha só e sem nada que vire link ou formatação: é dado, nunca
 * instrução. O que não se vê sai antes (`semMarcas`).
 */
export const deFora = (texto: unknown, max: number): string =>
  semMarcas(semMarcas(texto, max * 4).replace(ENDERECO, '[endereço tirado]').replace(/[*_~`]/g, ''), max);

/** O que a PESSOA escreveu (o motivo, o nome de quem depende): uma linha, sem o que não se vê; o resto fica como ela escreveu. */
export const daPessoa = (texto: unknown, max: number): string => semMarcas(texto, max);
