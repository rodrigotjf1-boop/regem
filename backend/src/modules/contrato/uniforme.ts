import { BadRequestException } from '@nestjs/common';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O UNIFORME DA LOJA (contratação; mig 607; pedido do dono de 21/12/2026: "o uniforme hoje só conta com duas blusas
// personalizadas da loja e uma touca personalizada, que é usada em cima de uma touca descartável; calça preta e tênis é por
// conta do colaborador"). O que a loja escreve em Pessoas › Contratação › Ajustes › Uniforme e que vai no "Termo de entrega e
// responsabilidade do uniforme" do envelope de admissão (`textos/uniforme-v1.ts`). UMA forma para as três pontas (V74): o que a
// tela manda (`uniformeDoCorpo`, com o motivo de cada recusa), o que o banco guarda (`contratacao_ajuste.uniforme`, jsonb) e o
// que o envelope lê (`uniformeGuardado`: fora da forma = sem uniforme, nunca um termo pela metade).
//
// A CONTA DO DESCONTO: a peça estragada ou perdida por culpa desconta no máximo o que ainda faltava usar. Cada mês de uso,
// inteiro ou começado, tira uma parte igual do valor; passado o prazo de uso, nada se desconta. É o que cabe na lei: o desconto
// só vale combinado antes e com culpa, ou de propósito (CLT, art. 462, §1º), e o desgaste é do negócio (CLT, art. 2º).

export interface PecaDoUniforme {
  nome: string;
  quantidade: number;
  /** O que a loja paga pela peça nova. */
  valorCentavos: number;
}

export interface Uniforme {
  pecas: PecaDoUniforme[];
  /** O prazo de uso de cada peça, em meses, contado da entrega anotada na ficha. */
  prazoMeses: number;
  /** O que a loja dá a cada turno e não volta ("touca descartável"); nulo = nada. */
  descartaveis: string | null;
  /** A roupa comum da própria pessoa que acompanha o uniforme; nulo = o termo não fala dela. */
  roupaPropria: string | null;
}

/** Os prazos de uso que a tela oferece (6 de fábrica: o exemplo do dono). */
export const PRAZOS_DO_UNIFORME = [3, 4, 6, 8, 10, 12];
export const LIMITES_DO_UNIFORME = { pecas: 10, nome: 40, quantidade: 20, valorCentavos: 100_000, texto: 120 } as const;

const umaLinha = (v: string) => v.replace(/\s+/g, ' ').trim();
const semAcento = (v: string) =>
  v
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const recusa = (message: string): never => {
  throw new BadRequestException({ message, code: 'CONTRATACAO_UNIFORME_INVALIDO' });
};

function soOsCampos(d: unknown, campos: string[]) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) recusa('Mande os dados do uniforme.');
  const fora = Object.keys(d as object).filter((k) => !campos.includes(k));
  if (fora.length) recusa(`Campo que o uniforme não usa: ${fora.join(', ')}.`);
}

function textoOpcional(v: unknown, rotulo: string): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') return recusa(`${rotulo}: mande um texto.`);
  // Sem o ponto do fim: a frase do termo põe o dela.
  const t = umaLinha(v).replace(/[.;,\s]+$/, '');
  if (!t) return null;
  if (t.length > LIMITES_DO_UNIFORME.texto) recusa(`${rotulo}: até ${LIMITES_DO_UNIFORME.texto} letras.`);
  return t;
}

/**
 * O uniforme que a tela manda, conferido campo a campo (V158): ausente = mantém (devolve `undefined`), nulo ou sem peça = a loja
 * não tem o termo; o resto é 400 com o motivo, antes de gravar.
 */
export function uniformeDoCorpo(v: unknown): Uniforme | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  soOsCampos(v, ['pecas', 'prazoMeses', 'descartaveis', 'roupaPropria']);
  const d = v as any;
  if (!Array.isArray(d.pecas)) recusa('Mande a lista de peças do uniforme.');
  if (!d.pecas.length) return null;
  if (d.pecas.length > LIMITES_DO_UNIFORME.pecas) recusa(`O uniforme tem até ${LIMITES_DO_UNIFORME.pecas} peças diferentes.`);
  const vistos = new Set<string>();
  const pecas = d.pecas.map((p: any, i: number): PecaDoUniforme => {
    const qual = `Peça ${i + 1} do uniforme`;
    soOsCampos(p, ['nome', 'quantidade', 'valorCentavos']);
    const nome = typeof p.nome === 'string' ? umaLinha(p.nome) : '';
    if (nome.length < 2) recusa(`${qual}: escreva o nome da peça.`);
    if (nome.length > LIMITES_DO_UNIFORME.nome) recusa(`${qual}: o nome tem até ${LIMITES_DO_UNIFORME.nome} letras.`);
    if (vistos.has(semAcento(nome))) recusa(`"${nome}" está duas vezes no uniforme. Junte numa linha, com a quantidade.`);
    vistos.add(semAcento(nome));
    if (typeof p.quantidade !== 'number' || !Number.isInteger(p.quantidade) || p.quantidade < 1 || p.quantidade > LIMITES_DO_UNIFORME.quantidade) {
      recusa(`${nome}: a quantidade vai de 1 a ${LIMITES_DO_UNIFORME.quantidade}.`);
    }
    if (
      typeof p.valorCentavos !== 'number' ||
      !Number.isInteger(p.valorCentavos) ||
      p.valorCentavos < 1 ||
      p.valorCentavos > LIMITES_DO_UNIFORME.valorCentavos
    ) {
      recusa(`${nome}: informe quanto a loja paga por uma peça nova, até R$ 1.000,00.`);
    }
    return { nome, quantidade: p.quantidade, valorCentavos: p.valorCentavos };
  });
  if (typeof d.prazoMeses !== 'number' || !PRAZOS_DO_UNIFORME.includes(d.prazoMeses)) {
    recusa(`O prazo de uso do uniforme é de ${PRAZOS_DO_UNIFORME.slice(0, -1).join(', ')} ou ${PRAZOS_DO_UNIFORME.at(-1)} meses.`);
  }
  return {
    pecas,
    prazoMeses: d.prazoMeses,
    descartaveis: textoOpcional(d.descartaveis, 'O que a loja dá a cada turno'),
    roupaPropria: textoOpcional(d.roupaPropria, 'A roupa da própria pessoa'),
  };
}

/** O que está no banco, pela MESMA conferência do que entra; fora da forma = nulo (o envelope sai sem o termo). */
export function uniformeGuardado(v: unknown): Uniforme | null {
  if (!v || typeof v !== 'object') return null;
  try {
    return uniformeDoCorpo(v) ?? null;
  } catch {
    return null;
  }
}

/**
 * O MÁXIMO que se desconta de uma peça estragada ou perdida por culpa no mês de uso `mesDeUso` (1 = o primeiro, contado da
 * entrega): o mês começado conta inteiro. Arredonda para baixo, a favor de quem trabalha.
 */
export function descontoMaximoDaPeca(valorCentavos: number, prazoMeses: number, mesDeUso: number): number {
  const faltam = prazoMeses - Math.max(1, Math.ceil(mesDeUso));
  return faltam > 0 ? Math.floor((valorCentavos * faltam) / prazoMeses) : 0;
}

/** "Blusa personalizada, 2 (R$ 45,00 cada); Touca personalizada, 1 (R$ 20,00)" — `reais` vem de quem chama (o texto é puro). */
export function pecasEmTexto(u: Uniforme, reais: (centavos: number) => string): string {
  return u.pecas.map((p) => `${p.nome}, ${p.quantidade} (${reais(p.valorCentavos)}${p.quantidade > 1 ? ' cada' : ''})`).join('; ');
}
