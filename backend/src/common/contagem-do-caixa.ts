import { BadRequestException } from '@nestjs/common';
import { formatarReais, somarCentavos } from '../util/dinheiro';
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
 * Ausente = nenhuma escolha (a tela antiga, o Mister antigo). Uma lista de textos não vazios; o resto é 400. O tamanho do nome
 * não é limitado aqui: a chave é o nome da forma do cadastro em minúsculas, e o cadastro não limita o nome (revisão de
 * 22/12/2026 — o teto de 60 letras recusava a forma de nome longo, e o fechamento pelo Mister, que manda todas as formas, caía
 * inteiro). Quem confere se cada chave é do turno é `formasSemContarDoTurno`.
 */
export function formasSemContarEscolhidas(v: unknown): string[] {
  if (v == null) return [];
  if (!Array.isArray(v) || v.some((f) => typeof f !== 'string' || !f.trim()))
    throw new BadRequestException('A lista das formas fechadas sem contar (fecharSemContar) chegou num formato inválido.');
  return [...new Set(v.map((f) => formaDoCaixa(f)))];
}

/**
 * As escolhidas sem contar conferidas contra as formas DO TURNO (V74, V158): as que a contagem pede (`formasParaContar`, com as
 * que já entraram no turno) e as que chegaram no próprio contado. A tela manda só formas que ela mostrou (e cada uma também vai
 * no contado, em branco); o Mister manda as `formasParaContar` que acabou de ler. A que não é do turno é recusada com o nome —
 * nunca vira uma forma inventada no registro do fechamento.
 */
export function formasSemContarDoTurno(escolhidas: readonly string[], doTurno: Iterable<string>): string[] {
  const permitidas = new Set([...doTurno].map((f) => formaDoCaixa(f)));
  const fora = escolhidas.filter((f) => !permitidas.has(f));
  if (fora.length)
    throw new BadRequestException(
      `Fechar sem contar: ${listaDeFormas(fora.map((f) => `"${f}"`))} não ${fora.length === 1 ? 'é forma' : 'são formas'} deste turno. Atualize a tela e feche de novo.`,
    );
  return [...escolhidas];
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
 * A partir de quando todo fechamento grava a forma em branco como `null` (frente do caixa, 22/12/2026): 23/12/2026, 06:00 em
 * Brasília — depois da primeira noite em que a regra nova pode estar no ar (a loja-piloto fecha os turnos de madrugada). Antes
 * dele, o fechamento gravava o branco como zero; depois, o zero gravado é zero DIGITADO. O fechamento feito no servidor da loja
 * com a versão antiga (até o `.zip`) depois desta data não é lido como "sem contagem" — como antes desta frente, nada a mais.
 */
export const FECHAMENTO_COM_BRANCO_DESDE = Date.parse('2026-12-23T09:00:00Z');

/** O fechamento foi gravado ANTES da regra do branco (ou não tem a data): o zero dele pode ser um branco. */
function fechamentoDoFormatoAntigo(fechadaEm: unknown): boolean {
  if (fechadaEm == null || fechadaEm === '') return true;
  const t = fechadaEm instanceof Date ? fechadaEm.getTime() : Date.parse(String(fechadaEm));
  return !Number.isFinite(t) || t < FECHAMENTO_COM_BRANCO_DESDE;
}

/**
 * As formas NÃO CONFERIDAS de um fechamento GRAVADO (o jsonb do contado, o do esperado e a hora do fechamento). A forma com o
 * contado `null` é a que ficou em branco (o fechamento desde 22/12/2026): com algum `null` no gravado, ele é do formato NOVO, e
 * o zero dele foi digitado — é falta contada, nunca "não conferida" (revisão de 22/12/2026: a gaveta contada 0 com R$ 800
 * esperados virava "fechou sem contar: Dinheiro" no aviso de abrir e na auditoria, e Relatórios › Turnos mostrava a falta).
 *
 * Sem nenhum `null`, o gravado é ambíguo: o fechamento de antes gravava o branco como zero. Só para ele (fechado antes de
 * `FECHAMENTO_COM_BRANCO_DESDE`, ou sem a data), quando NENHUMA forma foi contada com valor (tudo zero), as formas com esperado
 * são as que ficaram sem contar — a mesma leitura do aviso "caixa fechando sem contagem" do Mister (`lerFechamento`).
 */
export function naoConferidasDoGravado(informados: unknown, esperados: unknown, fechadaEm: unknown = null): string[] {
  const inf = informados && typeof informados === 'object' ? (informados as Record<string, unknown>) : {};
  const esp = esperados && typeof esperados === 'object' ? (esperados as Record<string, unknown>) : {};
  const emBranco = Object.entries(inf).filter(([, v]) => v === null).map(([f]) => f);
  if (emBranco.length || !fechamentoDoFormatoAntigo(fechadaEm)) return emBranco.sort();
  const contouAlgo = Object.values(inf).some((v) => v !== null && Math.round(Number(v) * 100) !== 0);
  const zeradas = contouAlgo
    ? []
    : Object.entries(esp)
        .filter(([f, v]) => Math.round(Number(v) * 100) !== 0 && (inf[f] === undefined || Math.round(Number(inf[f]) * 100) === 0))
        .map(([f]) => f);
  return [...new Set([...emBranco, ...zeradas])].sort();
}

/** O fechamento gravado de um turno, como as colunas de `caixa_sessao` o guardam (reais). */
export type FechamentoGravado = {
  informados: unknown;
  esperados: unknown;
  diferencas: unknown;
  /** As colunas antigas, só o dinheiro da gaveta: valem para o turno que não guardou o detalhe por forma. */
  informado: unknown;
  esperado: unknown;
  diferenca: unknown;
};

/**
 * Os totais de um turno FECHADO, em centavos, somando TODAS as formas contadas (FT-7, 27/12/2026). As colunas antigas guardam só o
 * dinheiro da gaveta: Relatórios de vendas › Turnos e o Mister diziam "faltou" no turno em que a falta do dinheiro estava na
 * maquininha. A forma em branco fica fora dos três números; nenhuma contada: contado e diferença `null` (não conferido), com o
 * esperado inteiro. É a mesma régua da tela Turnos (`frontend/src/lib/diferenca-do-turno.ts`).
 */
export function totaisDoGravado(g: FechamentoGravado): { esperado: number | null; informado: number | null; diferenca: number | null } {
  const cent = (v: unknown): number => Math.round(Number(v ?? 0) * 100) || 0;
  const mapa = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
  const esp = mapa(g.esperados);
  const dif = Object.entries(mapa(g.diferencas));
  if (!dif.length || !Object.keys(esp).length) {
    const ou = (v: unknown) => (v === null || v === undefined ? null : cent(v));
    return { esperado: ou(g.esperado), informado: ou(g.informado), diferenca: ou(g.diferenca) };
  }
  const contadas = dif.filter(([, v]) => v !== null && v !== undefined);
  if (!contadas.length) return { esperado: somarCentavos(...Object.values(esp).map(cent)), informado: null, diferenca: null };
  const esperado = somarCentavos(...contadas.map(([f]) => cent(esp[f])));
  const diferenca = somarCentavos(...contadas.map(([, v]) => cent(v)));
  return { esperado, informado: somarCentavos(esperado, diferenca), diferenca };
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

/**
 * O resultado no papel do fechamento (FT-7): o turno bateu, faltou ou sobrou, pela soma de tudo o que foi contado. Com alguma forma
 * sem contar, `null`: quem lê o papel vê o "Nao conferido", e ninguém diz que bateu.
 */
export function resultadoDoFechamento(ap: Pick<ApuracaoDoFechamento, 'diferenca' | 'naoConferidas'>): string | null {
  if (ap.naoConferidas.some((f) => f.esperado !== 0)) return null;
  if (ap.diferenca === 0) return 'O CAIXA BATEU';
  return `${ap.diferenca < 0 ? 'FALTARAM' : 'SOBRARAM'} ${formatarReais(Math.abs(ap.diferenca))}`;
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
