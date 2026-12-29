import type { Divergencia } from '../../../common/divergencia';
import { oQueCobrar, vaoNaCobranca, type FaltaDizer, type OQueCobrar, type ParaJuntar } from './diferenca';

// O QUE MUDA quando a loja olha as diferenças: as que nascem do recebimento, as que o recebimento corrigido mudou e as que ele desfez. Só a
// decisão, sem banco. A que já foi cobrada não muda mais por baixo da mensagem que o fornecedor leu: a tela diz o que mudou depois.

/** Os motivos em que falta alguma coisa. "Veio a mais" e "certo" não têm o que cobrar. */
export const TEM_O_QUE_COBRAR: readonly Divergencia[] = ['parcial', 'nao_veio', 'danificado', 'validade_curta', 'item_trocado'];
/** Nestes, o motivo é a quantidade: a nota tem de ser maior do que o que chegou. */
export const FALTOU: readonly Divergencia[] = ['parcial', 'nao_veio'];

export type Origem = 'compra' | 'recebimento';
/** A linha recebida, como o recebimento diz agora. */
export type LinhaRecebida = {
  linhaId: string;
  origem: Origem;
  documentoId: string;
  itemId: string;
  fornecedorId: string | null;
  dia: string;
  /** O instante em ISO. */
  conferidaEm: string;
  notaRef: string | null;
  motivo: Divergencia;
  pedido: number | null;
  /** O que a nota cobrou, quando o Regem sabe: a nota avulsa e a nota confirmada na SEFAZ. */
  nota: number | null;
  notaDe: 'recebimento' | 'sefaz' | null;
  /** Nulo: a entrada foi desfeita, ou a mercadoria nunca entrou no estoque. */
  chegou: number | null;
  custo: number | null;
  validade: string | null;
  fotoRef: string | null;
};

/** O que mudou no recebimento depois da cobrança. */
export type Mudou = { desfeita: true } | { chegou?: number; custo?: number };
/** O que se guarda do recebimento, com o que uma pessoa disse. */
export type Retrato = Omit<LinhaRecebida, 'linhaId' | 'origem' | 'documentoId' | 'conferidaEm' | 'chegou' | 'notaDe'> & {
  chegou: number;
  notaDe: 'recebimento' | 'sefaz' | 'pessoa' | null;
  naoServe: number | null;
  /** O recebimento não dizia, e foi uma pessoa que disse aqui: ela pode mudar. */
  precoDito: boolean;
  fornecedorDito: boolean;
  /** Uma pessoa pôs a foto aqui: ela vale no lugar da do recebimento. */
  fotoDita: boolean;
};
export type Conta = Omit<OQueCobrar, 'falta'> & { falta: FaltaDizer | 'fornecedor' | null };
export type Guardada = Retrato &
  Conta & {
    id: string;
    linhaId: string;
    origem: Origem;
    documentoId: string;
    mudou: Mudou | null;
    /** Já foi cobrada, conversada, respondida ou acertada por alguém, ou a mensagem dela está saindo. */
    presa: boolean;
    /** Fechada pela conta: a nota cobrou só o que chegou. */
    soOQueChegou: boolean;
  };

export type Nova = LinhaRecebida & { chegou: number; naoServe: null } & Conta;
export type Plano = {
  nascem: Nova[];
  mudam: (Retrato & Conta & { id: string })[];
  somem: string[];
  /** As presas: o que a tela conta que mudou depois; nulo, voltou a bater. */
  avisam: { id: string; mudou: Mudou | null }[];
};

const digitos = (t: string | null): string => (t ?? '').replace(/\D/g, '').replace(/^0+/, '');
/**
 * A mesma entrega lançada duas vezes: pelo pedido e pela nota avulsa. Com o número da nota nos dois, é ele que decide; sem um deles, o dia. Um
 * pedido e outro pedido na mesma nota são duas entregas de verdade.
 */
export const mesmaEntrega = (
  a: Pick<LinhaRecebida, 'origem' | 'itemId' | 'fornecedorId' | 'notaRef' | 'dia'>, b: Pick<LinhaRecebida, 'origem' | 'itemId' | 'fornecedorId' | 'notaRef' | 'dia'>,
): boolean =>
  a.origem !== b.origem &&
  a.itemId === b.itemId &&
  (!a.fornecedorId || !b.fornecedorId || a.fornecedorId === b.fornecedorId) &&
  (digitos(a.notaRef) && digitos(b.notaRef) ? digitos(a.notaRef) === digitos(b.notaRef) : a.dia === b.dia);

/**
 * O que a nota cobrou, se ainda faz sentido: menor do que o que chegou, a medida mudou no meio e uma pessoa olha de novo. Zero vale quando nada
 * chegou: a nota não cobrou o que não veio.
 */
const notaQueVale = (motivo: Divergencia, nota: number | null, chegou: number): number | null =>
  nota === null || nota < 0 || (nota < chegou && (nota === 0 || FALTOU.includes(motivo))) ? null : nota;

function comAConta(r: Retrato): Retrato & Conta {
  const c = oQueCobrar(r);
  return { ...r, ...c, falta: c.falta ?? (c.quantidade && !r.fornecedorId ? 'fornecedor' : null) };
}

/** O retrato de agora, com o que a pessoa já disse por cima do que o recebimento não sabe. */
function retratar(l: LinhaRecebida & { chegou: number }, g: Guardada | null): Retrato {
  const daPessoa = g?.notaDe === 'pessoa' ? notaQueVale(l.motivo, g.nota, l.chegou) : null;
  const nota = daPessoa ?? notaQueVale(l.motivo, l.nota, l.chegou);
  return {
    itemId: l.itemId, dia: l.dia, notaRef: l.notaRef, motivo: l.motivo, pedido: l.pedido, chegou: l.chegou, validade: l.validade,
    // O preço e o fornecedor que alguém completou aqui valem enquanto o recebimento não disser; a foto que a pessoa pôs, sempre.
    fornecedorId: l.fornecedorId ?? (g?.fornecedorDito ? g.fornecedorId : null), fornecedorDito: !l.fornecedorId && !!g?.fornecedorDito,
    custo: l.custo ?? (g?.precoDito ? g.custo : null), precoDito: l.custo === null && !!g?.precoDito,
    fotoRef: g?.fotoDita ? g.fotoRef : l.fotoRef, fotoDita: !!g?.fotoDita,
    nota, notaDe: nota === null ? null : daPessoa !== null ? 'pessoa' : l.notaDe,
    // Quantas não servem é do que chegou: com a quantidade corrigida para menos, a resposta de antes não cabe mais.
    naoServe: g && g.motivo === l.motivo && g.naoServe !== null && g.naoServe <= l.chegou ? g.naoServe : null,
  };
}

const CAMPOS = [
  'itemId', 'dia', 'notaRef', 'motivo', 'pedido', 'chegou', 'validade', 'fornecedorId', 'fornecedorDito', 'custo', 'precoDito', 'fotoRef', 'fotoDita', 'nota',
  'notaDe', 'naoServe', 'quantidade', 'valorCentavos', 'falta',
] as const satisfies readonly (keyof (Retrato & Conta))[];
const igual = (a: Retrato & Conta, b: Retrato & Conta): boolean => CAMPOS.every((c) => a[c] === b[c]);

/** O que mudou no recebimento, para quem já cobrou. */
function depoisDaCobranca(g: Guardada, l: LinhaRecebida | undefined): Mudou | null {
  if (!l || l.chegou === null) return { desfeita: true };
  const m = { ...(l.chegou !== g.chegou ? { chegou: l.chegou } : {}), ...(l.custo !== null && l.custo !== g.custo ? { custo: l.custo } : {}) };
  return Object.keys(m).length ? m : null;
}

/**
 * `linhas`: as recebidas com problema, e também as de cada guardada, em qualquer motivo. `guardadas`: as desta loja que ainda podem mudar. A ordem
 * das linhas não importa: na entrega lançada duas vezes, fica a que alguém já mexeu e, sem nenhuma, a mais antiga.
 */
export function planejarDiferencas(linhas: readonly LinhaRecebida[], guardadas: readonly Guardada[]): Plano {
  const plano: Plano = { nascem: [], mudam: [], somem: [], avisam: [] };
  const daLinha = new Map(guardadas.map((g) => [g.linhaId, g]));
  const porLinha = new Map(linhas.map((l) => [l.linhaId, l]));

  for (const g of guardadas) {
    if (!g.presa) continue;
    const mudou = depoisDaCobranca(g, porLinha.get(g.linhaId));
    if (JSON.stringify(mudou) !== JSON.stringify(g.mudou)) plano.avisam.push({ id: g.id, mudou });
  }

  const vivas = linhas.filter((l): l is LinhaRecebida & { chegou: number } => l.chegou !== null && TEM_O_QUE_COBRAR.includes(l.motivo));
  const presa = (l: LinhaRecebida): boolean => !!daLinha.get(l.linhaId)?.presa;
  const ficam: (LinhaRecebida & { chegou: number })[] = [];
  for (const l of [...vivas].sort((a, b) => Number(presa(b)) - Number(presa(a)) || a.conferidaEm.localeCompare(b.conferidaEm) || a.linhaId.localeCompare(b.linhaId))) {
    const i = ficam.findIndex((f) => mesmaEntrega(f, l));
    if (i < 0) {
      ficam.push(l);
      continue;
    }
    // A outra ponta pode saber o que esta não sabe: a nota avulsa diz quanto cobrou, e o pedido, quanto se pediu.
    const f = ficam[i];
    ficam[i] = {
      ...f, pedido: f.pedido ?? l.pedido, nota: f.nota ?? l.nota, notaDe: f.nota === null ? l.notaDe : f.notaDe, notaRef: f.notaRef ?? l.notaRef,
      custo: f.custo ?? l.custo, fotoRef: f.fotoRef ?? l.fotoRef, fornecedorId: f.fornecedorId ?? l.fornecedorId, validade: f.validade ?? l.validade,
    };
  }

  const vale = new Set<string>();
  for (const l of ficam) {
    vale.add(l.linhaId);
    const g = daLinha.get(l.linhaId) ?? null;
    if (g?.presa) continue;
    const r = comAConta(retratar(l, g));
    if (g) {
      if (!igual(g, r)) plano.mudam.push({ ...r, id: g.id });
    } else if (!fechaSozinha(r)) plano.nascem.push({ ...l, ...r, naoServe: null, notaDe: r.notaDe as Nova['notaDe'] });
  }
  for (const g of guardadas) if (!g.presa && !vale.has(g.linhaId)) plano.somem.push(g.id);
  return plano;
}

/** A conta de uma diferença depois do que a pessoa disse. */
export const refazerAConta = (r: Retrato): Retrato & Conta => comAConta({ ...r, nota: notaQueVale(r.motivo, r.nota, r.chegou) });
/** Fechada sozinha: não falta dizer nada, e a nota cobrou só o que chegou. */
export const fechaSozinha = (c: Conta): boolean => c.falta === null && c.quantidade === 0;

// ─── As cobranças prontas ────────────────────────────────────────────────────

export type ParaCobrarDe = ParaJuntar & { fornecedorId: string | null; versao: number };
export type CobrancaAberta = {
  id: string;
  fornecedorId: string;
  /** O que está dentro dela: cada diferença com a versão. A cobrança muda de versão quando isto muda. */
  leva: string;
  /** A mensagem está saindo, ou não se sabe se foi: nada muda até alguém dizer. */
  dePe: boolean;
};
export type PlanoDaCobranca = { fornecedorId: string; id: string | null; diferencas: string[]; leva: string; valorCentavos: number };

/** O texto que diz o que a cobrança leva. */
export const oQueLeva = (delas: readonly { id: string; versao: number }[]): string =>
  [...delas].sort((a, b) => a.id.localeCompare(b.id)).map((d) => `${d.id}:${d.versao}`).join(' ');

/** Uma cobrança aberta por fornecedor, com tudo o que há para cobrar dele. A que ficou sem nada se fecha. */
export function planejarCobrancas(
  diferencas: readonly ParaCobrarDe[], abertas: readonly CobrancaAberta[], minimoCentavos: number,
): { gravar: PlanoDaCobranca[]; fechar: string[] } {
  const porFornecedor = new Map<string, ParaCobrarDe[]>();
  for (const d of diferencas) if (d.fornecedorId) porFornecedor.set(d.fornecedorId, [...(porFornecedor.get(d.fornecedorId) ?? []), d]);
  const daVez = new Map(abertas.map((c) => [c.fornecedorId, c]));
  const gravar: PlanoDaCobranca[] = [];
  for (const [fornecedorId, delas] of porFornecedor) {
    const aberta = daVez.get(fornecedorId);
    const vao = vaoNaCobranca(delas, minimoCentavos);
    if (!vao.length || aberta?.dePe) continue;
    daVez.delete(fornecedorId);
    const leva = oQueLeva(vao);
    if (aberta?.leva === leva) continue;
    gravar.push({ fornecedorId, id: aberta?.id ?? null, diferencas: vao.map((d) => d.id), leva, valorCentavos: vao.reduce((s, d) => s + (d.valorCentavos as number), 0) });
  }
  return { gravar, fechar: [...daVez.values()].filter((c) => !c.dePe).map((c) => c.id) };
}
