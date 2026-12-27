import { BadRequestException } from '@nestjs/common';
import { somarCentavos } from '../util/dinheiro';
import type { FormaDoFechamento } from './contagem-do-caixa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MAQUININHA NO FECHAMENTO DO TURNO (27/12/2026; protótipo `mockups/regem-caixa-que-bate.html`, FT-2 a FT-5). A maquininha dá um
// total só no fim do dia: cartão, Pix e vale juntos. A tela pedia cada um no seu campo, e em 4 das 5 últimas madrugadas da
// loja-piloto o total inteiro entrou em "Cartão", com o Pix e o voucher em branco — um turno que batia saiu com sobra de R$ 1.083.
// Agora quem fecha pode informar um total só, e a comparação junta o esperado das mesmas formas.

/** A chave do total da maquininha no contado, no esperado e na diferença gravados do turno. */
export const MAQUININHA = 'maquininha';

const DA_MAQUININHA = new Set(['cartao', 'pix', 'vr', MAQUININHA]);
const FORA_DELA = new Set(['dinheiro', 'online', 'pix_transferido']);

/**
 * A forma passa na maquininha? Pela chave de conferência e, na forma com nome próprio da loja ("Voucher", "Ticket"), pelo tipo do
 * cadastro ou pelo nome de vale (na leitura de um turno antigo não há cadastro à mão). O dinheiro, o pago no aplicativo, o Pix
 * transferido e a forma própria sem esses nomes ("Fiado") ficam de fora.
 */
export function passaNaMaquininha(chave: string, tipo?: string | null): boolean {
  if (FORA_DELA.has(chave)) return false;
  if (DA_MAQUININHA.has(chave)) return true;
  if (tipo && ['credito', 'debito', 'pix', 'vr'].includes(tipo)) return true;
  return /\bvoucher\b|refei[cç]|alimenta[cç]/.test(chave);
}

/**
 * O esperado e o contado com a maquininha num total só: as formas dela saem das duas listas e viram a chave `maquininha`. O total
 * contado chega em `maquininha` (`null` = em branco). Contar o total E uma das formas em separado contaria o mesmo dinheiro duas
 * vezes: é recusado antes de qualquer gravação.
 */
export function juntarMaquininha(
  esperado: Record<string, number>,
  contados: Record<string, number | null>,
  ehDaMaquininha: (chave: string) => boolean,
): { esperado: Record<string, number>; contados: Record<string, number | null>; juntas: string[] } {
  if (!(MAQUININHA in contados)) throw new BadRequestException('Informe o total da maquininha, ou conte cada forma separada.');
  const repetidas = Object.entries(contados).filter(([k, v]) => k !== MAQUININHA && v !== null && ehDaMaquininha(k)).map(([k]) => k);
  if (repetidas.length)
    throw new BadRequestException(`O total da maquininha já tem ${repetidas.join(' e ')}: informe um total só, ou cada forma separada.`);
  const e: Record<string, number> = {};
  const c: Record<string, number | null> = { [MAQUININHA]: contados[MAQUININHA] };
  const juntas: string[] = [];
  let total = 0;
  for (const [k, v] of Object.entries(esperado)) {
    if (!ehDaMaquininha(k)) {
      e[k] = v;
      continue;
    }
    total = somarCentavos(total, v);
    if (k !== MAQUININHA) juntas.push(k);
  }
  e[MAQUININHA] = total;
  for (const [k, v] of Object.entries(contados)) if (!ehDaMaquininha(k)) c[k] = v;
  return { esperado: e, contados: c, juntas: juntas.sort() };
}

/** Falta numa forma e sobra igual na outra (FT-4): onde a venda foi registrada, onde o dinheiro está e quanto, em centavos. */
export type TrocaEntreFormas = { registradoEm: string; pagoEm: string; valor: number };

/**
 * O turno que bate no total com UMA forma faltando e UMA sobrando: a venda entrou numa forma e foi paga na outra. Só com todas as
 * formas com esperado contadas (a em branco esconderia a causa), e a diferença do total dentro do limite da loja. Fora disso, `null`:
 * a tela mostra só as diferenças, sem adivinhar.
 */
export function trocaEntreFormas(
  formas: readonly Pick<FormaDoFechamento, 'chave' | 'esperado' | 'contado' | 'diferenca'>[],
  limite: number,
): TrocaEntreFormas | null {
  if (formas.some((f) => f.contado === null && f.esperado !== 0)) return null;
  const comDiferenca = formas.filter((f) => f.diferenca !== null && Math.abs(f.diferenca) > limite);
  const faltam = comDiferenca.filter((f) => (f.diferenca as number) < 0);
  const sobram = comDiferenca.filter((f) => (f.diferenca as number) > 0);
  if (faltam.length !== 1 || sobram.length !== 1) return null;
  const total = somarCentavos(...formas.map((f) => f.diferenca ?? 0));
  if (Math.abs(total) > limite) return null;
  return {
    registradoEm: faltam[0].chave,
    pagoEm: sobram[0].chave,
    valor: Math.min(-(faltam[0].diferenca as number), sobram[0].diferenca as number),
  };
}

/** A leitura de um turno fechado em que o Cartão contado parece ser o total da maquininha (FT-5), em centavos. */
export type LeituraDaMaquininha = {
  /** As formas juntas, pela chave: o cartão e as que ficaram em branco ou em zero. */
  juntas: string[];
  contado: number;
  esperadoSoCartao: number;
  esperadoJunto: number;
  /** A diferença do turno inteiro lendo assim. */
  diferenca: number;
  /** A diferença que sobra na maquininha e a das outras formas, lendo assim. */
  diferencaDaMaquininha: number;
  diferencaDasOutras: number;
};

const emCentavos = (m: unknown): Record<string, number | null> => {
  const saida: Record<string, number | null> = {};
  if (!m || typeof m !== 'object') return saida;
  for (const [k, v] of Object.entries(m as Record<string, unknown>)) saida[k] = v === null || v === undefined ? null : Math.round(Number(v) * 100);
  return saida;
};

/**
 * O Cartão contado de um turno JÁ FECHADO parece o total da maquininha? Sim quando ele passa do esperado do cartão, todas as outras
 * formas da maquininha com esperado ficaram em branco ou em zero, e o contado está mais perto da soma delas do que só do cartão. É
 * leitura: o fechamento gravado não muda. Recebe os jsonb gravados (reais); `null` = nada a dizer.
 */
export function lerCartaoComoMaquininha(informados: unknown, esperados: unknown): LeituraDaMaquininha | null {
  const inf = emCentavos(informados);
  const esp = emCentavos(esperados);
  const cartao = inf.cartao;
  const esperadoSoCartao = esp.cartao ?? 0;
  if (cartao === null || cartao === undefined || cartao <= esperadoSoCartao) return null;
  const outras = Object.keys(esp).filter((k) => k !== 'cartao' && passaNaMaquininha(k) && (esp[k] ?? 0) !== 0);
  if (!outras.length || outras.some((k) => (inf[k] ?? 0) !== 0)) return null;
  const esperadoJunto = somarCentavos(esperadoSoCartao, ...outras.map((k) => esp[k] ?? 0));
  if (Math.abs(cartao - esperadoJunto) >= Math.abs(cartao - esperadoSoCartao)) return null;
  const doGrupo = new Set(['cartao', ...outras]);
  const diferencaDasOutras = somarCentavos(
    ...Object.keys({ ...esp, ...inf })
      .filter((k) => !doGrupo.has(k) && inf[k] !== null && inf[k] !== undefined)
      .map((k) => (inf[k] as number) - (esp[k] ?? 0)),
  );
  const diferencaDaMaquininha = cartao - esperadoJunto;
  return {
    juntas: ['cartao', ...outras.sort()],
    contado: cartao,
    esperadoSoCartao,
    esperadoJunto,
    diferencaDaMaquininha,
    diferencaDasOutras,
    diferenca: somarCentavos(diferencaDaMaquininha, diferencaDasOutras),
  };
}

/**
 * O esperado recalculado do turno, no formato em que ele foi gravado: com `maquininha` no gravado, as formas dela voltam juntas. A forma
 * que não passa nela e não está no gravado continua à parte — é divergência de verdade.
 */
export function recalculadoComoOGravado(
  recalculado: Record<string, number>,
  gravado: Record<string, number>,
  ehDaMaquininha: (chave: string) => boolean,
): Record<string, number> {
  if (!(MAQUININHA in gravado)) return recalculado;
  const saida: Record<string, number> = { [MAQUININHA]: 0 };
  for (const [k, v] of Object.entries(recalculado)) {
    const alvo = k in gravado || !ehDaMaquininha(k) ? k : MAQUININHA;
    saida[alvo] = somarCentavos(saida[alvo] ?? 0, v);
  }
  return saida;
}
