import type { MarcacaoDeAlergenos, SimNao } from './alergenos';

// O RÓTULO QUE FOI CONFERIDO, E A HORA EM QUE ELE DEIXA DE VALER (fase S2 da "Segurança dos alimentos"; protótipo
// `mockups/regem-seguranca-dos-alimentos.html`, SA-8 e SA-9; mig 628).
//
// Quem marca os alérgenos de um insumo olha o rótulo de UMA marca, comprada de UM fornecedor. Quando a loja troca a marca do pão, a
// marcação antiga pode não valer mais, e ninguém percebe. Por isso a conferência guarda um retrato: de que marcas, de que fornecedores,
// quando e por quem. Entrou marca ou fornecedor que não estava no retrato: o insumo pede uma conferência nova, e os pratos que o usam
// também. Tirar uma marca não pede (o rótulo que sobrou foi conferido).
//
// O QUE CONTINUA VALENDO ENQUANTO NINGUÉM CONFERE: o que a marcação diz que CONTÉM. O que ela diz que NÃO contém vira "não se sabe"
// (`marcacaoComRotuloTrocado`), porque o "não" era do rótulo antigo. O "não contém álcool" segue a mesma regra, também no insumo em que
// ninguém conferiu os alérgenos.
//
// O insumo conferido antes desta mudança não tem retrato: nada muda para ele até a primeira troca, que é comparada com as marcas e os
// fornecedores que ele tinha naquela hora.

export type OQueTrocou = 'marca' | 'fornecedor';

export interface TrocaDoRotulo {
  oQue: OQueTrocou;
  /** O instante (ISO) da troca; nulo quando só se percebeu ao ler (a troca veio de um caminho que não a carimba). */
  em: string | null;
}

export interface RetratoDoRotulo {
  marcas: string[];
  /** Os ids dos fornecedores (o principal e os outros). */
  fornecedores: string[];
  /** Quando foi conferido (ISO); nulo no retrato tirado depois, de uma conferência antiga. */
  em: string | null;
  por: string | null;
  porNome: string | null;
  mudou: TrocaDoRotulo | null;
}

/** O que uma pessoa respondeu olhando o rótulo deste insumo. */
export interface RespostaDoRotulo {
  marcacao: MarcacaoDeAlergenos | null;
  /** "Contém álcool": nulo = ninguém disse. */
  alcool: SimNao | null;
}
/** Há uma resposta que o rótulo novo pode desmentir? O "contém álcool" sozinho não pede retrato: ele continua valendo. */
const temConferencia = (r: RespostaDoRotulo): boolean => !!r.marcacao?.conferido || r.alcool === 'nao';

/** O que a comparação precisa saber do insumo. */
export interface OrigemDoInsumo {
  marcas: readonly string[];
  fornecedores: readonly string[];
}

const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const listaDeTextos = (v: unknown): string[] => (Array.isArray(v) ? v.map(texto).filter((x): x is string => x !== null) : []);
const instante = (v: unknown): string | null => {
  const t = texto(v);
  return t && !Number.isNaN(Date.parse(t)) ? t : null;
};

/** O retrato gravado (jsonb) na forma de trabalho; o que não tem a forma certa conta como "sem retrato". */
export function retratoGravado(v: unknown): RetratoDoRotulo | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const d = v as Record<string, unknown>;
  if (!Array.isArray(d.marcas) || !Array.isArray(d.fornecedores)) return null;
  const m = d.mudou && typeof d.mudou === 'object' ? (d.mudou as Record<string, unknown>) : null;
  const mudou: TrocaDoRotulo | null = m && (m.oQue === 'marca' || m.oQue === 'fornecedor') ? { oQue: m.oQue, em: instante(m.em) } : null;
  return { marcas: listaDeTextos(d.marcas), fornecedores: listaDeTextos(d.fornecedores), em: instante(d.em), por: texto(d.por), porNome: texto(d.porNome), mudou };
}

/** "Panco ", "PANCO" e "pancó" são a mesma marca. */
const comoMarca = (m: string): string =>
  m
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Entrou marca ou fornecedor que o retrato não tem? A marca vem primeiro: é ela que muda o rótulo com mais certeza. */
export function oQueTrocou(retrato: OrigemDoInsumo, agora: OrigemDoInsumo): OQueTrocou | null {
  const marcas = new Set(retrato.marcas.map(comoMarca));
  if (agora.marcas.map(comoMarca).some((m) => m && !marcas.has(m))) return 'marca';
  const fornecedores = new Set(retrato.fornecedores.map((f) => f.toLowerCase()));
  return agora.fornecedores.some((f) => f && !fornecedores.has(f.toLowerCase())) ? 'fornecedor' : null;
}

const mesmaLista = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
const mesmaMarcacao = (a: MarcacaoDeAlergenos | null, b: MarcacaoDeAlergenos | null): boolean =>
  !!a &&
  !!b &&
  a.conferido === b.conferido &&
  a.gluten === b.gluten &&
  a.lactose === b.lactose &&
  mesmaLista(a.contem, b.contem) &&
  mesmaLista(a.podeConter, b.podeConter);

/**
 * O retrato que se grava junto do insumo. `undefined` = não mexer na coluna.
 *
 * Um retrato NOVO (a conferência vale para as marcas e os fornecedores de agora) nasce de três jeitos, e só deles: a pessoa disse
 * "conferi com o rótulo novo" (`conferiu`); é a primeira resposta deste insumo; ou a marcação dos alérgenos mudou de conteúdo já
 * conferida. A tela manda a marcação inteira em todo salvar: a que volta igual NÃO renova nada, senão bastaria salvar o preço para
 * "conferir" o rótulo. Responder só do álcool também não renova a conferência dos alérgenos.
 *
 * Ele guarda as marcas que a tela MOSTRAVA (`vistas`): a que outra pessoa pôs no cadastro enquanto esta respondia, ninguém olhou. Fica
 * fora do retrato, e a comparação com o cadastro continua pedindo a conferência dela.
 */
export function retratoAoGravar(p: {
  antes: { retrato: RetratoDoRotulo | null } & RespostaDoRotulo & OrigemDoInsumo;
  depois: RespostaDoRotulo & OrigemDoInsumo;
  conferiu: boolean;
  /** Sem isso, valem as marcas que ficam gravadas. */
  vistas?: readonly string[];
  /** O instante de agora (ISO) e quem está gravando. */
  em: string;
  por: string | null;
  porNome: string | null;
}): RetratoDoRotulo | null | undefined {
  const { antes, depois } = p;
  // Sem conferência não há rótulo conferido para guardar.
  if (!temConferencia(depois)) return antes.retrato ? null : undefined;
  const vista = (marca: string) => !p.vistas || oQueTrocou({ marcas: p.vistas, fornecedores: [] }, { marcas: [marca], fornecedores: [] }) === null;
  const novo: RetratoDoRotulo = { marcas: depois.marcas.filter(vista), fornecedores: [...depois.fornecedores], em: p.em, por: p.por, porNome: p.porNome, mudou: null };
  const conferiuOsAlergenos = !!depois.marcacao?.conferido && !mesmaMarcacao(antes.marcacao, depois.marcacao);
  if (p.conferiu || !temConferencia(antes) || conferiuOsAlergenos) return novo;
  // Conferido antes do retrato existir: compara com o que o insumo tinha até aqui.
  const base = antes.retrato ?? { marcas: [...antes.marcas], fornecedores: [...antes.fornecedores], em: null, por: null, porNome: null, mudou: null };
  const oQue = oQueTrocou(base, depois);
  // A marca que entrou por engano e saiu: o que sobrou é o que foi conferido.
  if (!oQue) return antes.retrato?.mudou ? { ...base, mudou: null } : undefined;
  if (base.mudou?.oQue === oQue) return undefined;
  return { ...base, mudou: { oQue, em: p.em } };
}

/**
 * O rótulo deste insumo trocou depois da conferência? Vale a troca carimbada e, sem ela, a comparação das marcas e do fornecedor
 * principal com o retrato: é o que pega a troca feita por um caminho que não carimba (a loja com a versão antiga, por exemplo).
 */
export function trocaDoInsumo(i: RespostaDoRotulo & { rotulo: unknown; marcas: unknown; fornecedorId: unknown }): TrocaDoRotulo | null {
  if (!temConferencia(i)) return null;
  const retrato = retratoGravado(i.rotulo);
  if (!retrato) return null;
  if (retrato.mudou) return retrato.mudou;
  const principal = texto(i.fornecedorId);
  const oQue = oQueTrocou(retrato, { marcas: listaDeTextos(i.marcas), fornecedores: principal ? [principal] : [] });
  return oQue ? { oQue, em: null } : null;
}

/** A marcação que vale enquanto ninguém confere o rótulo novo: o que contém continua; o "não contém" não se sabe mais. */
export function marcacaoComRotuloTrocado(m: MarcacaoDeAlergenos): MarcacaoDeAlergenos {
  return { ...m, conferido: false, gluten: m.gluten === 'sim' ? 'sim' : null, lactose: m.lactose === 'sim' ? 'sim' : null };
}

/** "Pão brioche trocou de marca em 08/01". `dia` diz o dia do instante no fuso da loja (AAAA-MM-DD). */
export function textoDaTroca(nome: string, t: TrocaDoRotulo, dia: (iso: string) => string): string {
  const d = t.em ? dia(t.em) : null;
  return `${nome} trocou de ${t.oQue}${d ? ` em ${d.slice(8, 10)}/${d.slice(5, 7)}` : ''}`;
}
