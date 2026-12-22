import { BadRequestException } from '@nestjs/common';
import { somarCentavos } from '../util/dinheiro';
import { formaDoCaixa } from './forma-do-caixa';
import { rotuloDaFormaDoCaixa } from './apuracao-do-caixa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONTAGEM DO FECHAMENTO E O VALOR DA ABERTURA (frente do caixa, 22/12/2026). Na loja-piloto, o turno do "PDV ATENDIMENTO 1"
// fechou às 03:24 com o campo do Pix em BRANCO: o servidor leu o branco como R$ 0,00 e o fechamento registrou −R$ 574,00 de
// Pix que ninguém contou; os três turnos anteriores da mesma noite fecharam com TUDO em branco, um deles com R$ 7.341 esperados
// virando a mesma "falta". Em branco não é zero: a forma deixada em branco fica NÃO CONFERIDA — o contado e a diferença dela
// são `null`, ela não entra na diferença do turno e o fechamento diz quais ficaram assim. O zero digitado continua valendo zero.
//
// E a abertura: o valor era digitado num `prompt()` e gravado como viesse (`String(dto.valorAbertura ?? 0)`); agora o servidor
// confere o número antes de abrir (V111, V158).

/** O teto do troco de abertura: acima de R$ 1.000.000,00 é engano de digitação (um zero a mais), nunca troco de gaveta. */
export const ABERTURA_MAXIMA_CENTAVOS = 100_000_000;

/** "150", "150.5", "1200.50" (o que a tela manda já convertido): texto de número com até duas casas, com sinal opcional. */
const NUMERO_COM_SINAL = /^-?\d+(\.\d{1,2})?$/;
const NUMERO = /^\d+(\.\d{1,2})?$/;

/**
 * O contado de UMA forma, em centavos: `null` = em branco (a forma não foi conferida). Número ou texto de número valem
 * (o negativo também: o turno que pagou mais do que recebeu numa forma já era aceito); qualquer outra coisa é recusada com o
 * nome da forma — nunca vira zero calado (V158).
 */
export function contadoDaForma(v: unknown, forma: string): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' && v.trim() === '') return null;
  const n =
    typeof v === 'number' ? v : typeof v === 'string' && NUMERO_COM_SINAL.test(v.trim()) ? Number(v.trim()) : Number.NaN;
  if (!Number.isFinite(n))
    throw new BadRequestException(`O valor contado em "${forma}" não é um valor válido. Informe só o número, como 150 ou 1200.50.`);
  return Math.round(n * 100);
}

/**
 * O contado por forma que chegou no fechamento, juntado pela chave de conferência (`formaDoCaixa`, V112): `null` = em branco.
 * "Dinheiro" e "dinheiro" são a mesma forma: em branco + 50 = 50; em branco + em branco = em branco. `valoresInformados`
 * precisa ser um objeto { forma: valor } — lista ou texto é recusado. Sem ele, o `valorInformado` antigo é o dinheiro.
 */
export function contadosDoFechamento(valoresInformados: unknown, valorInformado?: unknown): Record<string, number | null> {
  let crus: Record<string, unknown>;
  if (valoresInformados != null) {
    if (typeof valoresInformados !== 'object' || Array.isArray(valoresInformados))
      throw new BadRequestException('Os valores contados (valoresInformados) chegaram num formato inválido.');
    crus = valoresInformados as Record<string, unknown>;
  } else {
    crus = valorInformado != null ? { dinheiro: valorInformado } : {};
  }
  const saida: Record<string, number | null> = {};
  for (const [f, v] of Object.entries(crus)) {
    const k = formaDoCaixa(f);
    const c = contadoDaForma(v, f);
    const antes = saida[k];
    saida[k] = c === null ? (antes ?? null) : somarCentavos(antes ?? 0, c);
  }
  return saida;
}

/**
 * As formas que a pessoa ESCOLHEU fechar sem contar ("Fechar sem contar Cartão e Pix" na tela), pela chave de conferência.
 * Ausente = nenhuma escolha (a tela antiga, o Mister antigo). Lista de textos de até 60 letras, até 30 formas; o resto é 400.
 */
export function formasSemContarEscolhidas(v: unknown): string[] {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > 30 || v.some((f) => typeof f !== 'string' || !f.trim() || f.length > 60))
    throw new BadRequestException('A lista das formas fechadas sem contar (fecharSemContar) chegou num formato inválido.');
  return [...new Set(v.map((f) => formaDoCaixa(f)))];
}

/** Uma forma do fechamento, em centavos: o esperado e, se foi contada, o contado e a diferença. */
export type FormaDoFechamento = {
  chave: string;
  rotulo: string;
  esperado: number;
  /** `null` = a forma não foi conferida (ficou em branco). */
  contado: number | null;
  /** Contado − esperado; `null` quando a forma não foi conferida. */
  diferenca: number | null;
};

export type ApuracaoDoFechamento = {
  /** Cada forma do turno (as do esperado, as contadas e as escolhidas sem contar), em ordem de chave. */
  formas: FormaDoFechamento[];
  /** O esperado de TODAS as formas (com a abertura no dinheiro). */
  esperadoTotal: number;
  /** O esperado só das formas contadas: é contra ele que o contado se compara. */
  esperadoContado: number;
  /** O contado das formas contadas. */
  contado: number;
  /** Contado − esperado das formas contadas: a forma em branco não entra. */
  diferenca: number;
  /** As formas que ficaram sem contagem (em branco), com o esperado de cada uma. */
  naoConferidas: FormaDoFechamento[];
};

/**
 * A conta do fechamento por forma (pura): o esperado em centavos (`esperadoPorFormaDaSessao`), o contado em centavos com `null`
 * nas formas em branco (`contadosDoFechamento`) e as escolhidas sem contar. A forma que não está no contado, ou está em branco,
 * fica NÃO CONFERIDA — nunca vira zero.
 */
export function apurarFechamento(
  esperado: Record<string, number>,
  contados: Record<string, number | null>,
  semContar: readonly string[] = [],
): ApuracaoDoFechamento {
  const chaves = [...new Set([...Object.keys(esperado), ...Object.keys(contados), ...semContar])].sort();
  const formas: FormaDoFechamento[] = chaves.map((chave) => {
    const e = esperado[chave] ?? 0;
    const c = contados[chave] ?? null;
    return { chave, rotulo: rotuloDaFormaDoCaixa(chave), esperado: e, contado: c, diferenca: c === null ? null : somarCentavos(c, -e) };
  });
  const contadas = formas.filter((f) => f.contado !== null);
  const esperadoContado = somarCentavos(...contadas.map((f) => f.esperado));
  const contado = somarCentavos(...contadas.map((f) => f.contado as number));
  return {
    formas,
    esperadoTotal: somarCentavos(...formas.map((f) => f.esperado)),
    esperadoContado,
    contado,
    diferenca: somarCentavos(contado, -esperadoContado),
    naoConferidas: formas.filter((f) => f.contado === null),
  };
}

/**
 * As formas NÃO CONFERIDAS de um fechamento GRAVADO (o jsonb do contado e o do esperado). A forma com o contado `null` é a que
 * ficou em branco (o fechamento desde 22/12/2026). O fechamento de antes gravava o branco como zero: quando NENHUMA forma foi
 * contada com valor (tudo zero ou em branco), as formas com esperado são as que ficaram sem contar — é a mesma leitura do aviso
 * "caixa fechando sem contagem" do Mister (`lerFechamento`).
 */
export function naoConferidasDoGravado(informados: unknown, esperados: unknown): string[] {
  const inf = informados && typeof informados === 'object' ? (informados as Record<string, unknown>) : {};
  const esp = esperados && typeof esperados === 'object' ? (esperados as Record<string, unknown>) : {};
  const emBranco = Object.entries(inf).filter(([, v]) => v === null).map(([f]) => f);
  const contouAlgo = Object.values(inf).some((v) => v !== null && Math.round(Number(v) * 100) !== 0);
  const zeradas = contouAlgo
    ? []
    : Object.entries(esp)
        .filter(([f, v]) => Math.round(Number(v) * 100) !== 0 && (inf[f] === undefined || Math.round(Number(inf[f]) * 100) === 0))
        .map(([f]) => f);
  return [...new Set([...emBranco, ...zeradas])].sort();
}

/**
 * O troco de abertura em centavos, conferido no servidor (V111, V158): ausente = R$ 0,00 (a chamada antiga, sem o campo);
 * número ou texto de número (até duas casas), nunca negativo e no máximo R$ 1.000.000,00. O resto é 400 com o motivo.
 */
export function valorDeAbertura(v: unknown): number {
  if (v === undefined || v === null) return 0;
  const n = typeof v === 'number' ? v : typeof v === 'string' && NUMERO.test(v.trim()) ? Number(v.trim()) : Number.NaN;
  if (!Number.isFinite(n) || n < 0)
    throw new BadRequestException('Valor de abertura inválido. Informe quanto há na gaveta, como 150 ou 1200.50 (0 se não houver troco).');
  const c = Math.round(n * 100);
  if (c > ABERTURA_MAXIMA_CENTAVOS)
    throw new BadRequestException('Valor de abertura acima de R$ 1.000.000,00. Confira o valor digitado.');
  return c;
}

/** Um rótulo para a lista de formas não conferidas ("Cartão e Pix"; "Dinheiro, Cartão e Pix"). */
export function listaDeFormas(rotulos: readonly string[]): string {
  if (rotulos.length <= 1) return rotulos.join('');
  return `${rotulos.slice(0, -1).join(', ')} e ${rotulos[rotulos.length - 1]}`;
}

/** Uma forma do `apurarFechamento` em reais, para a resposta da API e o papel do fechamento. */
export function emReais(f: FormaDoFechamento): { chave: string; rotulo: string; esperado: number; contado: number | null; diferenca: number | null } {
  return {
    chave: f.chave,
    rotulo: f.rotulo,
    esperado: Math.round(f.esperado) / 100,
    contado: f.contado === null ? null : Math.round(f.contado) / 100,
    diferenca: f.diferenca === null ? null : Math.round(f.diferenca) / 100,
  };
}
