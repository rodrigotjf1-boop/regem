// AS PALAVRAS da conferência fiscal que dependem de um número, de um dia ou de uma lista — funções puras. A tela, a planilha, a
// mensagem ao contador e o Mister mostram o que sai daqui; ninguém monta a frase de novo (V74).
import type { CampoFiscal } from '../../common/codigos-fiscais';
import { diaCurto, diaDaSemanaDe } from '../../common/horario-da-data';
import { NOME_DA_CLASSIFICACAO } from './fiscal-conferencia.regras';

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** "22/12/2026". */
export const diaBr = (dia: string): string => `${diaCurto(dia)}/${dia.slice(0, 4)}`;

/** "terça, 22/12" — com o ano, quando não é o de `hoje`. */
export const diaComSemana = (dia: string, hoje: string): string =>
  `${DIAS[diaDaSemanaDe(dia)]}, ${dia.slice(0, 4) === hoje.slice(0, 4) ? diaCurto(dia) : diaBr(dia)}`;

/** "na terça, 22/12" · "no sábado, 19/12". */
export const noDia = (dia: string, hoje: string): string =>
  `${[0, 6].includes(diaDaSemanaDe(dia)) ? 'no' : 'na'} ${diaComSemana(dia, hoje)}`;

/** "dezembro". */
export const mesEscrito = (dia: string): string =>
  new Date(`${dia.slice(0, 10)}T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', timeZone: 'UTC' });

/** "12/2026", de uma competência "2026-12". */
export const competenciaBr = (c: string): string => `${c.slice(5, 7)}/${c.slice(0, 4)}`;

export const comMaiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

export const plural = (n: number, um: string, varios: string): string => (n === 1 ? `1 ${um}` : `${n} ${varios}`);

/** "A, B e C". Lista comprida: os primeiros e "mais N". */
export function nomes(lista: readonly string[], ate = 4): string {
  const partes = lista.length > ate ? [...lista.slice(0, ate - 1), `mais ${lista.length - ate + 1}`] : [...lista];
  if (partes.length <= 1) return partes.join('');
  return `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
}

const CONTROLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
const ENDERECO = /(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+/gi;

/**
 * O nome de um cadastro dentro de uma mensagem do WhatsApp: uma linha, sem formatação e sem nada que vire link ("promo.com" ganha um
 * espaço). O "·" separa as partes do aviso no modelo da Meta: vira traço.
 */
export function deFora(texto: string | null | undefined, max = 60): string {
  const limpo = String(texto ?? '')
    .replace(CONTROLE, ' ').replace(ENDERECO, '[endereço tirado]').replace(/[*_~`]/g, '').replace(/·/g, '-')
    .replace(/\.(?=\p{L}{2})/gu, '. ').replace(/\s+/g, ' ').trim();
  return limpo.length > max ? `${limpo.slice(0, max - 1).trimEnd()}…` : limpo;
}

/** O caminho do menu, como a pessoa lê, e a rota dele. Quem confere contra o menu de verdade é o check da tela (V65). */
export type OndeFica = { texto: string; rota: string };
export const CONFIGURACAO: OndeFica = { texto: 'Financeiro › Configuração', rota: '/fiscal-config' };
/** O contador é cadastrado no cartão "Contador", ao lado do desligamento (`components/pessoas/desligamento-card.tsx`). */
export const CADASTRO_DO_CONTADOR: OndeFica = { texto: 'Pessoas › Gerenciamento de ponto › Desligamento de colaborador', rota: '/pessoas' };

/** R$ 1.234,56, dos centavos. */
export const emReais = (centavos: number): string =>
  `R$ ${(centavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** O NCM com a pontuação oficial: "2106.90.90". O incompleto sai como está. */
export const ncmComPontos = (ncm: string): string => ncm.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1.$2.$3');

/** O código como a pessoa lê. Em branco: a classificação é "automático" (a sugestão da emissão); os outros, "em branco". */
export function codigoEscrito(campo: CampoFiscal, valor: string | null): string {
  if (!valor) return campo === 'cClassTrib' ? 'automático' : 'em branco';
  if (campo === 'ncm') return ncmComPontos(valor);
  const nome = campo === 'cClassTrib' ? NOME_DA_CLASSIFICACAO[valor] : null;
  return nome ? `${valor} (${nome})` : valor;
}
