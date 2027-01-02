import type { ProntoPeloMister, SemPronto } from '../../common/pelo-mister';
import { quanto } from '../compras-prontas/quanto-pedir.textos';
import { diaCurto, plural } from '../cozinha/cozinha-textos';
import { escrito, umDe } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { acharPeloNome } from '../manutencao-nuvem/mister/na-conversa';
import { diaDaLoja, nome } from '../quanto-preparar/preparo-na-conversa';
import { ONDE_FICA_O_PREPARO } from '../quanto-preparar/preparo.nomes';
import { quantidadeDaPessoa } from '../quanto-preparar/quanto-fazer';
import type { ItemDaSobra, SobraDaLoja } from '../sobra-do-dia/sobra-do-dia.service';
import type { LoteLido } from '../sobra-do-dia/sobra.leitura';
import { ANOTAR_NA_TELA, doLote, O_VENCIDO, palpiteDe } from './lixo-na-conversa';
import type { Proposta } from './lixo-na-tela';
import { nDias, noDia, todoDia } from './lixo-textos';
import { DESTINOS_DA_SOBRA, ROTA_DA_SOBRA, ROTA_DO_LIXO } from './lixo.nomes';
import type { LinhaDoLixo } from './o-que-se-repete';

// O QUE FOI DITO SOBRE O LIXO, CONFERIDO COM A SITUAÇÃO DE AGORA — sem banco. A conversa e os botões dos avisos usam as mesmas funções: o que a
// mensagem mostra é o que se grava (V125). Quem lê e quem faz é `lixo-pelo-mister.service.ts`.

type Dados = Record<string, unknown>;
export type Destino = (typeof DESTINOS_DA_SOBRA)[number];
const NA_TELA = { rota: ROTA_DO_LIXO };
const NA_SOBRA = { rota: ROTA_DA_SOBRA };
const emQual = (loja: string | null): string => (loja ? `, ${nome(loja)}` : '');
const nomes = (l: readonly { nome: string }[]): string => [...new Set(l.map((x) => nome(x.nome)))].slice(0, 30).join('; ');

// ─── O que a IA repassou ─────────────────────────────────────────────────────

export type SobraMandada = { item: string; fim: Destino | null; /** Nulo: a pessoa não disse. */ quanto: number | null };
export type MandadoDoLixo = { item: string; aMenos: number | null; continua: boolean; sobras: SobraMandada[]; osOutros: Destino | null };
/** O vazio e o zero são "não disse" (V134). Nulo: disse, e não é uma quantidade. */
function numeroDito(v: unknown): { n: number | null } | null {
  if (v === null || v === undefined || v === '' || Number(v) === 0) return { n: null };
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return n > 0 && n <= 100_000 ? { n } : null;
}
export function lerMandadoDoLixo(v: unknown): MandadoDoLixo | SemPronto {
  const o = (v && typeof v === 'object' ? v : {}) as Dados;
  const sobras: SobraMandada[] = [];
  for (const x of Array.isArray(o.sobras) ? (o.sobras as Dados[]).slice(0, 60) : []) {
    const item = escrito(x?.qualItem, 120);
    if (!item) continue;
    const q = numeroDito(x.quanto);
    if (!q) return { erro: `Não entendi quanto sobrou de ${item}. Pergunte a quantidade, em número.` };
    sobras.push({ item, fim: umDe(DESTINOS_DA_SOBRA, x.paraOnde), quanto: q.n });
  }
  const menos = numeroDito(o.quantoAMenos);
  if (!menos) return { erro: 'Não entendi quanto fazer a menos. Pergunte a quantidade, em número.' };
  return { item: escrito(o.qualItem, 120), aMenos: menos.n, continua: o.continuaPreparando === true, sobras, osOutros: umDe(DESTINOS_DA_SOBRA, o.todosOsOutros) };
}

// ─── O que sobrou hoje ───────────────────────────────────────────────────────

export type SobraRespondida = { item: string; nome: string; unidade: string; fim: Destino; quanto: number | null; /** A quantidade é a da conta, e não a que a pessoa disse. */ daConta: boolean };
/** `nada`: do resto, não sobrou. */
export type SobraDitada = { dia: string; respostas: SobraRespondida[]; nada: boolean };
const PARA_ONDE: Record<Destino, string> = { lixo: 'para o lixo. Sai do estoque', guardado: 'guardado com etiqueta', nada: 'não sobrou' };
const linhaDaSobra = (r: SobraRespondida, preparado: number): string => {
  const q = r.quanto === null ? '' : `${quanto(r.quanto, r.unidade)}${r.fim === 'guardado' ? ',' : ''} `;
  const demais = !r.daConta && r.quanto !== null && r.quanto > preparado + 1e-6 ? `. Hoje a loja fez ${quanto(preparado, r.unidade)}: confira se é isso mesmo` : '';
  return `${r.nome}: ${q}${PARA_ONDE[r.fim]}${demais}`;
};
export const respostaDaConta = (i: ItemDaSobra, fim: Destino): SobraRespondida => ({ item: i.item, nome: nome(i.nome), unidade: i.unidade, fim, quanto: fim === 'nada' ? null : palpiteDe(i), daConta: fim !== 'nada' });

/** `pelaConta`: quem disse que do resto não sobrou foi a conta, e não a pessoa. */
export function prontoDaSobra(l: SobraDaLoja, varias: boolean, respostas: SobraRespondida[], nada: boolean, pelaConta = false): ProntoPeloMister {
  const feito = new Map(l.itens.map((i) => [i.item, i.preparado]));
  return {
    lojaId: l.loja, alvo: 'sobra', titulo: `Anotar a sobra de ${diaDaLoja(l.dia)}${varias ? `, ${nome(l.nome)}` : ''}`,
    linhas: [...respostas.map((r) => linhaDaSobra(r, feito.get(r.item) ?? 0)), ...(nada ? [respostas.length ? `Dos outros, ${pelaConta ? 'pela conta, ' : ''}não sobrou nada` : 'Não sobrou nada'] : [])],
    ditado: { dia: l.dia, respostas, nada } satisfies SobraDitada,
  };
}

export function aSobraDita(l: SobraDaLoja, varias: boolean, m: MandadoDoLixo): ProntoPeloMister | SemPronto {
  if (!l.itens.length) return { erro: `Nenhuma ordem de produção ficou pronta hoje: não há sobra do preparo para anotar. O que foi para o lixo se anota em ${ANOTAR_NA_TELA}.`, porque: 'so_na_tela', ...NA_SOBRA };
  if (!m.sobras.length && !m.osOutros) return { erro: `Falta dizer o que sobrou e para onde foi: para o lixo, guardado com etiqueta, ou não sobrou. O que a loja fez hoje: ${nomes(l.itens)}. Pergunte.` };
  const respostas = new Map<string, SobraRespondida>();
  for (const s of m.sobras) {
    const achados = acharPeloNome(l.itens, s.item, (i) => [i.nome]);
    if (!achados.length)
      return {
        erro: `"${nome(s.item)}" não está no que a loja fez hoje: ${nomes(l.itens)}. Se for outro nome para um destes, chame de novo com o nome da lista. Se não for, o que foi para o lixo se anota em ${ANOTAR_NA_TELA}.`, ...NA_SOBRA,
      };
    if (achados.length > 1) return { erro: `Há mais de um: ${nomes(achados)}. Pergunte qual.` };
    const r = umaSobra(achados[0], s);
    if ('erro' in r) return r;
    respostas.set(r.item, r);
  }
  const faltam = l.itens.filter((i) => !i.resposta && !respostas.has(i.item));
  if (m.osOutros && m.osOutros !== 'nada') for (const i of faltam) if (palpiteDe(i)) respostas.set(i.item, respostaDaConta(i, m.osOutros));
  // O que a conta diz que não sobrou só vai junto se a pessoa falou de todos.
  const nada = m.osOutros !== null && !l.nada && faltam.some((i) => !respostas.has(i.item));
  if (!respostas.size && !nada) return { erro: 'O que a loja fez hoje já foi respondido. Não há mais nada para anotar.', ...NA_SOBRA };
  return prontoDaSobra(l, varias, l.itens.flatMap((i) => respostas.get(i.item) ?? []), nada, m.osOutros !== 'nada');
}
function umaSobra(i: ItemDaSobra, s: SobraMandada): SobraRespondida | SemPronto {
  const n = nome(i.nome);
  if (i.resposta?.fim === 'lixo') return { erro: `${n}: hoje já foram ${quanto(i.resposta.quanto ?? 0, i.unidade)} para o lixo. O que foi a mais se anota em ${ANOTAR_NA_TELA}.`, porque: 'so_na_tela', ...NA_SOBRA };
  if (!s.fim) return { erro: `${n}: falta dizer para onde foi. Pergunte se foi para o lixo, se foi guardado com etiqueta, ou se não sobrou.` };
  if (s.fim === 'nada') return respostaDaConta(i, 'nada');
  if (s.quanto === null) return palpiteDe(i) ? respostaDaConta(i, s.fim) : { erro: `${n}: pela conta, não sobrou. Pergunte quanto foi.` };
  const q = quantidadeDaPessoa(s.quanto, i.unidade);
  return q === null ? { erro: `${n}: a quantidade é em ${i.unidade}. Pergunte de novo quanto foi.` } : { item: i.item, nome: n, unidade: i.unidade, fim: s.fim, quanto: q, daConta: false };
}

// ─── Usar um lote primeiro ───────────────────────────────────────────────────

export type LoteDaLoja = LoteLido & { preparado: boolean; primeiro: boolean; naoPreparar: boolean };
export type LoteDitado = { lote: string; item: string; nome: string; unidade: string; naoPreparar: boolean };
type ParaUsar = Pick<LoteDaLoja, 'id' | 'item' | 'nome' | 'unidade' | 'codigo' | 'validade' | 'resta' | 'preparado'>;
/** A mesma proposta, da conversa e do botão do aviso. `naLoja`: o nome dela, quando a empresa tem mais de uma. */
export function prontoDoLote(loja: string, l: ParaUsar, naoPreparar: boolean, naLoja: string | null = null): ProntoPeloMister {
  return {
    lojaId: loja, alvo: `lote:${l.id}`, titulo: `Usar primeiro: ${nome(l.nome)}${doLote(l.codigo)}${emQual(naLoja)}`,
    linhas: [
      `Restam ${quanto(l.resta, l.unidade)}${l.validade ? `, até ${diaCurto(l.validade)}` : ', sem a data lançada: confira na etiqueta'}`, 'A cozinha recebe o recado na tela dela',
      ...(l.preparado ? [naoPreparar ? 'A lista do preparo para de pedir este item até o lote acabar ou vencer' : 'A lista do preparo continua pedindo este item'] : []),
    ],
    ditado: { lote: l.id, item: l.item, nome: nome(l.nome), unidade: l.unidade, naoPreparar } satisfies LoteDitado,
  };
}
/** O lote que vence primeiro, do item que a pessoa disse. O que já venceu não se usa. */
export function oLoteDito(loja: string, hoje: string, lotes: readonly LoteDaLoja[], m: MandadoDoLixo, naLoja: string | null = null): ProntoPeloMister | SemPronto {
  if (!m.item) return { erro: 'Falta o item. Pergunte o que a cozinha deve usar primeiro.' };
  const achados = acharPeloNome(lotes, m.item, (l) => [l.nome]);
  if (!achados.length) return { erro: `Não vejo nenhum lote de "${nome(m.item)}" nesta loja.${lotes.length ? ` Os que têm lote: ${nomes(lotes)}. Se for outro nome para um destes, chame de novo com o nome da lista.` : ''}`, ...NA_TELA };
  if (new Set(achados.map((l) => nome(l.nome))).size > 1) return { erro: `Há mais de um: ${nomes(achados)}. Pergunte qual.` };
  const servem = achados.filter((l) => l.validade === null || l.validade >= hoje);
  if (!servem.length) return { erro: `O que resta de ${nome(achados[0].nome)} venceu em ${diaCurto(achados[achados.length - 1].validade!)}. ${O_VENCIDO} Não se usa nem se doa.`, porque: 'seguranca', ...NA_TELA };
  const [l] = servem;
  const naoPreparar = l.preparado && !m.continua;
  if (l.primeiro && l.naoPreparar === naoPreparar) return { erro: `A cozinha já recebeu o recado de usar este lote de ${nome(l.nome)} primeiro${naoPreparar ? ', e a lista do preparo já não pede mais' : ''}.`, ...NA_TELA };
  return prontoDoLote(loja, l, naoPreparar, naLoja);
}

// ─── Testar fazer menos ──────────────────────────────────────────────────────

export type TesteDitado = { item: string; nome: string; unidade: string; menos: number; datas: string[] };
/** A mesma proposta, da conversa e do botão do resumo da semana. */
export function prontoDoTeste(loja: string, l: Pick<LinhaDoLixo, 'item' | 'nome' | 'unidade'>, p: Proposta, naLoja: string | null = null): ProntoPeloMister {
  const q = (v: number): string => quanto(Number(v.toPrecision(6)), l.unidade);
  return {
    lojaId: loja, alvo: `teste:${l.item}`, titulo: `Testar: ${nome(l.nome)}, ${q(p.menos)} a menos ${noDia(p.diaSemana)}${emQual(naLoja)}`,
    linhas: [
      `Vale em ${nDias(p.datas.length, p.diaSemana)}: ${p.datas.map(diaCurto).join(', ')}`,
      p.fazia === null ? 'Não sei quanto a loja faz nesse dia, e a lista do preparo não muda: quem faz menos é a cozinha' : `A loja faz ${q(p.fazia)} ${todoDia(p.diaSemana)}: a lista do preparo passa a pedir no máximo ${q(Math.max(0, p.fazia - p.menos))}`,
      'Depois, a tela mostra o antes e o depois, e você decide se fica assim',
    ],
    ditado: { item: l.item!, nome: nome(l.nome), unidade: l.unidade, menos: p.menos, datas: [...p.datas] } satisfies TesteDitado,
  };
}
export function oTesteDito(loja: string, l: LinhaDoLixo, p: Proposta | null, acho: readonly string[], m: MandadoDoLixo, naLoja: string | null = null): ProntoPeloMister | SemPronto {
  const n = nome(l.nome);
  if (l.teste) return { erro: `${n} já tem uma mudança em teste. Quem decide se fica assim ou se volta é a pessoa, na tela.`, porque: 'so_na_tela', ...NA_TELA };
  if (!p) return { erro: `${n}: não há uma quantidade menor para testar.${acho.length ? ` O que eu acho: ${acho.join(' ')}` : l.repete ? '' : ' Não vi repetição.'} Quanto preparar hoje a pessoa muda em ${ONDE_FICA_O_PREPARO}.`, ...NA_TELA };
  if (m.aMenos !== null && Math.abs(m.aMenos - p.menos) > 1e-6) return { erro: `${n}: o que dá para testar é ${quanto(p.menos, l.unidade)} a menos, o menor dos ${plural(l.repete!.dias.length, 'dia', 'dias')} que se repetiram, para não faltar. Pergunte se testa assim.` };
  return prontoDoTeste(loja, l, p, naLoja);
}
