import { recusaDaPromocaoNoCardapio } from '../../common/preco-do-canal';
import { LUGARES, TEXTO_DO_LUGAR, type Lugar } from './conta-do-prato';
import type { LinhaDoCadastro } from './custos-dos-pratos';
import { conflito, naoAchei, recusa } from './lucro.comum';
import { efeitoDe, precoCobrado, voltaPorMes, type Campos, type Efeito, type PratoDoQuadro } from './quadro-do-lucro';

// O PREÇO NOVO ANTES DE GRAVAR (LP-5 e LP-6). A prévia que a pessoa vê e a gravação saem da mesma função: o que muda para o cliente em cada
// lugar, quanto volta por mês, e a lista exata do que se grava. Só contas, sem banco.

/** Até quantos dias depois dá para voltar ao preço de antes. */
export const DIAS_PARA_VOLTAR = 30;

/** O preço GRAVADO de um lugar, antes e depois, em centavos. Nulo só existe no cardápio digital: em branco, ele segue o do balcão. */
export type Gravacao = { prato: string; lugar: Lugar; de: number | null; para: number | null };
export type Pedida = Omit<Gravacao, 'de'>;

export type PlanoDoPrato = {
  prato: string;
  nome: string;
  /** O que o cliente vê mudar em cada lugar, com a conta de antes e a de depois. */
  efeitos: Efeito[];
  /** Quanto volta por mês se vender igual; nulo sem o custo do prato. */
  volta: number | null;
  /** O preço do cardápio digital muda, e o cliente continua pagando o da promoção. */
  naPromocao: boolean;
  /** Os aplicativos aonde este preço não chega: sem código, ou sem a marca de lá, ele fica só no Regem. */
  soNoRegem: Lugar[];
  gravar: Gravacao[];
};

const chaveDe = (g: Pick<Gravacao, 'prato' | 'lugar'>): string => `${g.prato}|${g.lugar}`;
/** A lista na mesma ordem sempre, sem o que não muda nada: a repetição do mesmo toque se compara com ela. */
export const emOrdem = (gs: readonly Gravacao[]): Gravacao[] =>
  gs.filter((g) => g.de !== g.para).map(({ prato, lugar, de, para }) => ({ prato, lugar, de, para })).sort((a, b) => (chaveDe(a) < chaveDe(b) ? -1 : 1));
export const quantosPratos = (gs: readonly Pick<Gravacao, 'prato'>[]): number => new Set(gs.map((g) => g.prato)).size;

/** O que o plano precisa saber do produto, esteja ele na tela ou não. */
type DoProduto = Pick<LinhaDoCadastro, 'nome' | 'promocao' | 'vaiAoIfood' | 'vaiA99'> & { prato: string; campos: Campos };

function plano({ prato, nome, campos, promocao, ...p }: DoProduto, novos: Partial<Campos>, efeitos: Efeito[]): PlanoDoPrato {
  const gravar = (Object.keys(novos) as Lugar[]).map((lugar): Gravacao => ({ prato, lugar, de: campos[lugar], para: novos[lugar] ?? null }));
  const noCardapio = (c: Campos, daPromocao: number | null) => precoCobrado('cardapio', c, daPromocao);
  const [antes, depois] = [campos, { ...campos, ...novos }];
  return {
    prato, nome, efeitos, volta: efeitos.some((e) => e.volta === null) ? null : voltaPorMes(efeitos),
    naPromocao: noCardapio(antes, null) !== noCardapio(depois, null) && noCardapio(antes, promocao) === noCardapio(depois, promocao),
    // O balcão e o cardápio digital são do Regem: ali, o preço vale na hora.
    soNoRegem: gravar.map((g) => g.lugar).filter((lugar) => (lugar === 'ifood' && !p.vaiAoIfood) || (lugar === '99food' && !p.vaiA99)),
    gravar,
  };
}

/** O plano de um prato que está no quadro, com os preços gravados que mudam. */
export const planoDoPrato = (p: PratoDoQuadro, novos: Partial<Campos>): PlanoDoPrato => plano({ ...p.linha, prato: p.id, campos: p.campos }, novos, efeitoDe(p, novos));

/** O mesmo para o prato que a tela não mostra agora (pausado, inativo, de outra loja): só o preço de antes e o de depois, sem a conta. */
export const planoSemConta = (p: DoProduto, novos: Partial<Campos>): PlanoDoPrato =>
  plano(p, novos, LUGARES.flatMap((lugar): Efeito[] => {
    const [de, para] = [p.campos, { ...p.campos, ...novos }].map((c) => precoCobrado(lugar, c, p.promocao));
    return de === null || para === null || de === para ? [] : [{ lugar, de, para, antes: null, depois: null, volta: null }];
  }));

/**
 * O plano de cada prato, na ordem do pedido. Só muda o lugar em que o prato está e tem preço; o que não cabe recusa a lista inteira, com o
 * nome do prato: ou tudo vale, ou nada. O que já tem o preço pedido sai do plano.
 */
export function planejar(pratos: readonly PratoDoQuadro[], pedidas: readonly Pedida[]): PlanoDoPrato[] {
  const doQuadro = new Map(pratos.map((p) => [p.id, p]));
  const novosDe = new Map<string, Partial<Campos>>();
  for (const { prato, lugar, para } of pedidas) {
    const p = doQuadro.get(prato);
    if (!p) throw naoAchei('Um dos pratos não está mais na lista. Abra a tela de novo.', 'PRATO_NAO_ENCONTRADO');
    const { nome, variacaoId } = p.linha;
    if (variacaoId) throw recusa(`${nome}: o preço de cada variação se muda em Cadastros › Cardápio.`, 'PRECO_DA_VARIACAO');
    if (!p.onde.some((o) => o.lugar === lugar)) throw recusa(`${nome} não está ${TEXTO_DO_LUGAR[lugar].onde} agora, ou não tem preço lá. Veja em "Produtos e preços".`, 'LUGAR_SEM_PRECO');
    if (para === null && lugar !== 'cardapio') throw recusa(`${nome}: diga o preço ${TEXTO_DO_LUGAR[lugar].onde}.`, 'PRECO_EM_BRANCO');
    const novos = novosDe.get(prato) ?? {};
    if (lugar in novos) throw recusa(`${nome}: um preço só para cada lugar.`, 'LUGAR_REPETIDO');
    novosDe.set(prato, { ...novos, [lugar]: para });
  }
  const planos: PlanoDoPrato[] = [];
  for (const [prato, pedidos] of novosDe) {
    const p = doQuadro.get(prato)!;
    const novos = Object.fromEntries(Object.entries(pedidos).filter(([lugar, para]) => p.campos[lugar as Lugar] !== para)) as Partial<Campos>;
    if (!Object.keys(novos).length) continue;
    const { balcao, cardapio } = { ...p.campos, ...novos };
    // A promoção se confere como vai ficar, e só quando o preço contra o qual ela vale muda (a régua de quem grava).
    const daPromocao = 'balcao' in novos || 'cardapio' in novos ? recusaDaPromocaoNoCardapio(balcao / 100, cardapio === null ? null : cardapio / 100, p.linha.promocao) : null;
    if (daPromocao) throw recusa(`${p.linha.nome}: ${daPromocao}`, 'PROMOCAO');
    planos.push(planoDoPrato(p, novos));
  }
  if (!planos.length) throw recusa('Estes já são os preços de hoje.', 'NADA_MUDA');
  return planos;
}

export type PrecoDeAgora = { prato: string; nome: string; lugar: Lugar; agora: number | null };
/** Um preço mudou depois que a pessoa abriu a tela: nada se grava, e ela vê o de agora. */
export const precoMudou = (agora: readonly PrecoDeAgora[]) =>
  conflito('Um preço mudou depois que você abriu esta tela. Nada foi mudado: confira os de agora.', 'PRECO_MUDOU', agora);

/** O que a pessoa viu ainda é o que está gravado? Quem saiu da lista é recusado no plano. */
export function conferirOVisto(pratos: readonly PratoDoQuadro[], pedidas: readonly Gravacao[]): void {
  const doQuadro = new Map(pratos.map((p) => [p.id, p]));
  const mudaram = pedidas.flatMap(({ prato, lugar, de }): PrecoDeAgora[] => {
    const p = doQuadro.get(prato);
    return p && p.campos[lugar] !== de ? [{ prato, nome: p.linha.nome, lugar, agora: p.campos[lugar] }] : [];
  });
  if (mudaram.length) throw precoMudou(mudaram);
}

// ─── A frase digitada (LP-6) ─────────────────────────────────────────────────

export type Verbo = 'mudar' | 'voltar';
/** O que a pessoa escreve quando são vários: o verbo e quantos pratos. */
export const fraseDe = (verbo: Verbo, quantos: number): string => `${verbo} ${quantos}`;

/** Com mais de um prato, a frase é obrigatória e tem de ser exata; com um só, quem a manda também acerta. */
export function conferirAFrase(verbo: Verbo, quantos: number, dita: string | undefined): void {
  if (quantos <= 1 && dita === undefined) return;
  const certa = fraseDe(verbo, quantos);
  if ((dita ?? '').trim().toLowerCase().replace(/\s+/g, ' ') !== certa) throw recusa(`Para ${verbo} ${quantos === 1 ? 'este prato' : `os ${quantos} pratos`}, escreva: ${certa}.`, 'FRASE_ERRADA');
}
