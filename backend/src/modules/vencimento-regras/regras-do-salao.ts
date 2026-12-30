import { regrasDoSalaoDisponivel } from '../../common/regras-do-salao';
import type { Prazo } from './vencimento-regras';

// AS REGRAS DO SALÃO, POR CIDADE (fases ST1 e ST2; mig 649). São da distribuição, como as outras regras por cidade, e moram na mesma tabela: a
// mesma escolha pelo lugar da loja e a mesma conferência a cada 180 dias. Não são papel de loja: não aparecem em Vencimentos, e só o console
// as oferece, com a peça ligada. A regra vai em palavras (é a frase que a loja lê), e a observação guarda o que a placa escreve:
//
//   Arte: primeira linha | segunda linha          → o texto da arte para imprimir, com {lotacao}, {couvert}, {de} e {ate}
//   Dica: uma frase                               → o que a loja precisa saber além da regra
//
// O texto que a lei escreve palavra por palavra entra na arte como está na lei, e nunca do nosso jeito.

export interface RegraDoSalao {
  tipo: string;
  nome: string;
  folga: number;
}

const TIPOS: readonly RegraDoSalao[] = [
  { tipo: 'placa_couvert', nome: 'Placa: valor do couvert', folga: 0 },
  { tipo: 'placa_mulher', nome: 'Placa: ajuda à mulher em risco', folga: 0 },
  { tipo: 'placa_lotacao', nome: 'Placa: lotação máxima', folga: 0 },
  { tipo: 'placa_alcool', nome: 'Placa: álcool e direção', folga: 0 },
  { tipo: 'placa_preco', nome: 'Placa: lista de preços da porta', folga: 0 },
  { tipo: 'placa_braile', nome: 'Placa: cardápio em braile', folga: 0 },
  { tipo: 'placa_codigo', nome: 'Placa: Código do Consumidor', folga: 0 },
  { tipo: 'placa_crianca', nome: 'Placa: contra a exploração de crianças', folga: 0 },
  { tipo: 'placa_fumar', nome: 'Placa: proibido fumar', folga: 0 },
  { tipo: 'placa_menor', nome: 'Placa: bebida só para maiores de 18', folga: 0 },
  { tipo: 'placa_peso', nome: 'Placa: peso do prato vazio', folga: 0 },
  { tipo: 'placa_meia', nome: 'Placa: meia-entrada', folga: 0 },
  { tipo: 'cobranca_couvert', nome: 'Cobrança: couvert sem show', folga: 0 },
  { tipo: 'cobranca_minima', nome: 'Cobrança: consumação mínima', folga: 0 },
  { tipo: 'cobranca_multa', nome: 'Cobrança: multa por comanda perdida', folga: 0 },
  { tipo: 'cobranca_balcao', nome: 'Cobrança: os 10% no balcão', folga: 0 },
  { tipo: 'cobranca_precos', nome: 'Cobrança: dois preços para o mesmo item', folga: 0 },
  { tipo: 'cobranca_sem_pedir', nome: 'Cobrança: o que chega sem ninguém pedir', folga: 0 },
  { tipo: 'salao_curso', nome: 'Salão: curso da equipe para ajudar a mulher em risco', folga: 0 },
  { tipo: 'salao_varanda', nome: 'Salão: varanda e mesas na calçada de madrugada', folga: 0 },
];

/** O que o console oferece hoje. */
export const regrasDoSalao = (): readonly RegraDoSalao[] => (regrasDoSalaoDisponivel() ? TIPOS : []);
export const regraDoSalao = (tipo: unknown): RegraDoSalao | undefined => TIPOS.find((t) => t.tipo === tipo);

/** O que falta para a regra do salão valer. Nulo: está certo. */
export function oQueFaltaNaRegraDoSalao(p: Pick<Prazo, 'prazoTipo'>, folgaDias: number | null): string | null {
  if (p.prazoTipo !== 'texto') return 'Escreva a regra em palavras: é a frase que a loja lê.';
  return folgaDias === null ? null : 'A regra do salão não tem folga.';
}
