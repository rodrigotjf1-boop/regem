import { diaBr } from '../contas-a-pagar/contas.regras';
import { mesDito } from '../cozinha/cozinha-textos';
import { gerenteVe, tipoDePapel } from '../vencimentos/vencimentos.regras';
import { diaCurto, plural, type Tom } from './fiscalizacao.frases';
import type { Orgao } from './fiscalizacao.regras';

// OS PAPÉIS PARA MOSTRAR (fase QF2): o que cada fiscal costuma pedir, e como está nesta loja agora. Função pura: quem lê o banco é `mostrar.service.ts`.
//
// A regra é não enfeitar: o que está vencido sai vencido, a planilha com espaço em branco sai incompleta, e o que o Regem não tem ele diz que não tem. Contrato, seguro,
// papel de sócio e auto de infração não estão em lista nenhuma daqui, e nem são buscados.

/** O que abre no "Mostrar". */
export type Porta =
  | { tipo: 'papel'; id: string; nome: string }
  | { tipo: 'planilha'; mes: string; lojaId: string; nome: string }
  | { tipo: 'tela'; caminho: string; nome: string };
export interface PapelParaMostrar {
  id: string;
  nome: string;
  sub: string;
  tom: Tom;
  rotulo: string;
  portas: Porta[];
}

/** Um papel guardado em Vencimentos, nesta loja. */
export interface PapelDaLoja {
  id: string;
  tipo: string;
  categoria: string;
  nome: string;
  venceEm: string | null;
  situacao: 'guardado' | 'faltando' | 'nao_se_aplica';
  quemAbre: string;
  temArquivo: boolean;
  emAndamento: boolean;
}
export interface MesDaPlanilha {
  mes: string;
  /** Houve alguma hora de medir, ou alguma medida. */
  temMedida: boolean;
  brancos: number;
}
/** O que a loja tem. `undefined` = não deu para ler agora, e a linha diz isso. */
export interface OQueALojaTem {
  hoje: string;
  lojaId: string;
  papeis?: readonly PapelDaLoja[];
  /** As medidas da cozinha. `null`: a loja não mede pelo Regem. */
  planilha?: readonly MesDaPlanilha[] | null;
  /** O cardápio de papel que está na mesa. `null`: ninguém imprimiu pelo Regem. */
  cardapio?: { saiuEm: string; mudou: boolean; taxa: boolean } | null;
  cobraTaxa?: boolean;
  notas?: { quantas: number; desde: string };
  ponto?: { pessoas: number; desde: string; pelaSecullum: boolean };
}
/** O que se lê para cada órgão. O que não está aqui nem é buscado. */
export type Fonte = Exclude<keyof OQueALojaTem, 'hoje' | 'lojaId'>;
export const FONTES: Record<Orgao, readonly Fonte[]> = {
  vigilancia: ['papeis', 'planilha'], procon: ['cardapio', 'cobraTaxa', 'notas'], trabalho: ['ponto'], bombeiros: ['papeis'], prefeitura: ['papeis'], balanca: [], outro: ['papeis'],
};
export interface QuemMostra {
  presidente: boolean;
  /** O gerente abre os papéis por aqui (o ajuste "O gerente abre os papéis para mostrar"). */
  abre: boolean;
}

/** Os tipos de papel que alguma lista daqui usa: só estes são buscados. */
export const TIPOS_PARA_MOSTRAR = ['licenca_sanitaria', 'curso_cozinha', 'pragas', 'caixa_dagua', 'avcb', 'extintores', 'alvara', 'taxa_prefeitura', 'mesa_calcada'] as const;
type Tipo = (typeof TIPOS_PARA_MOSTRAR)[number];

type Linha = PapelParaMostrar | null;
type Estado = Pick<PapelParaMostrar, 'sub' | 'tom' | 'rotulo'>;

const FALTA: Estado = { sub: 'Não está guardado no Regem', tom: 'warn', rotulo: 'Falta' };
const confira = (id: string, nome: string, sub: string, portas: Porta[] = []): PapelParaMostrar => ({ id, nome, sub, tom: 'info', rotulo: 'Confira na loja', portas });
const foraDoRegem = (id: string, nome: string): PapelParaMostrar => confira(id, nome, 'Ainda não está no Regem');
const comAContabilidade = (id: string, nome: string): PapelParaMostrar => ({ id, nome, sub: 'Peça à contabilidade', tom: 'info', rotulo: 'Com a contabilidade', portas: [] });
const naoLi = (id: string, nome: string): PapelParaMostrar => confira(id, nome, 'Não consegui ler isto agora. Mostre o papel da loja');

const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const comE = (l: readonly string[]): string => (l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);

// ── o que está em Vencimentos ──────────────────────────────────────────────────────────────────────────────

const VALE: Partial<Record<Tipo, readonly [string, string]>> = { extintores: ['Vencem em', 'Venceram em'] };

function comoEsta(p: PapelDaLoja, hoje: string, q: QuemMostra): Estado {
  // O papel que o presidente marcou só para ele: nem a data vai ao gerente.
  if (!q.presidente && !gerenteVe(p)) return { sub: 'Só o presidente abre este papel. Peça a ele', tom: 'info', rotulo: 'Com o presidente' };
  const [vale, venceu] = VALE[p.tipo as Tipo] ?? ['Vale até', 'Venceu em'];
  if (p.venceEm && p.venceEm < hoje) return { sub: `${venceu} ${diaBr(p.venceEm)}${p.emAndamento ? '. A renovação está em andamento' : ''}`, tom: 'crit', rotulo: 'Vencido' };
  const ate = p.venceEm ? `${vale} ${diaBr(p.venceEm)}` : 'Sem data de validade';
  if (!p.temArquivo) return { sub: `${ate}, mas a foto do papel não está no Regem`, tom: 'warn', rotulo: 'Sem a foto' };
  return { sub: ate, tom: 'ok', rotulo: 'Pronto' };
}

const PIOR: readonly Tom[] = ['crit', 'warn', 'info', 'neu', 'ok'];

/** Um tipo de papel (ou dois que se mostram juntos). O que não se aplica a esta loja some; `seHouver` = só aparece quando está guardado. */
function deVencimentos(id: string, nome: string, tipos: readonly Tipo[], t: OQueALojaTem, q: QuemMostra, seHouver = false): Linha {
  if (!t.papeis) return naoLi(id, nome);
  const partes: { tipo: Tipo; estado: Estado; portas: Porta[] }[] = [];
  for (const tipo of tipos) {
    const doTipo = t.papeis.filter((p) => p.tipo === tipo);
    const guardados = doTipo.filter((p) => p.situacao === 'guardado');
    if (!guardados.length) {
      if (!seHouver && !doTipo.some((p) => p.situacao === 'nao_se_aplica')) partes.push({ tipo, estado: FALTA, portas: [] });
      continue;
    }
    const estados = guardados.map((p) => comoEsta(p, t.hoje, q));
    const portas = guardados
      .filter((p) => q.abre && p.temArquivo && (q.presidente || gerenteVe(p)))
      .map((p): Porta => ({ tipo: 'papel', id: p.id, nome: `${p.nome}${guardados.length > 1 && p.venceEm ? `, até ${diaBr(p.venceEm)}` : ''}` }));
    partes.push({ tipo, estado: estados.length === 1 || estados.every((e) => e.tom === 'ok') ? estados[0] : variosJuntos(estados), portas });
  }
  if (!partes.length) return null;
  const portas = partes.flatMap((p) => p.portas);
  if (partes.length === 1) return { id, nome, ...partes[0].estado, portas };
  if (partes.every((p) => p.estado.tom === 'ok')) return { id, nome, sub: 'Os comprovantes estão em Vencimentos', tom: 'ok', rotulo: 'Pronto', portas };
  const faltam = partes.filter((p) => p.estado.tom !== 'ok').sort((a, b) => PIOR.indexOf(a.estado.tom) - PIOR.indexOf(b.estado.tom));
  return { id, nome, sub: faltam.map((p) => `${tipoDePapel(p.tipo)!.nome}: ${minuscula(p.estado.sub)}`).join('. '), tom: faltam[0].estado.tom, rotulo: faltam[0].estado.rotulo, portas };
}

/** Dois papéis do mesmo tipo que não estão iguais: qual vale, só quem está na loja sabe. Os dois são ditos. */
function variosJuntos(estados: readonly Estado[]): Estado {
  return { sub: `${estados.length} papéis guardados: ${[...new Set(estados.map((e) => minuscula(e.sub)))].join('; ')}`, tom: 'warn', rotulo: 'Confira' };
}

// ── o que está em outras telas ─────────────────────────────────────────────────────────────────────────────

function temperatura(t: OQueALojaTem, q: QuemMostra): Linha {
  const [id, nome] = ['temperatura', 'Planilha de temperatura'];
  if (t.planilha === undefined) return naoLi(id, nome);
  if (!t.planilha) return confira(id, nome, 'A loja não mede pelo Regem. Mostre a planilha de papel, como ela está');
  const meses = t.planilha.filter((m) => m.temMedida);
  if (!meses.length) return confira(id, nome, 'Nenhuma medida anotada ainda no Regem');
  const doMes = (m: MesDaPlanilha): string => mesDito(m.mes, t.hoje);
  const portas = q.abre ? meses.map((m): Porta => ({ tipo: 'planilha', mes: m.mes, lojaId: t.lojaId, nome: maiuscula(doMes(m)) })) : [];
  const brancos = meses.filter((m) => m.brancos > 0);
  if (!brancos.length) return { id, nome, sub: `Sem espaço em branco em ${comE(meses.map(doMes))}`, tom: 'ok', rotulo: 'Pronto', portas };
  const sub = comE(brancos.map((m, i) => `${i ? m.brancos : plural(m.brancos, 'espaço em branco', 'espaços em branco')} em ${doMes(m)}`));
  return { id, nome, sub, tom: 'warn', rotulo: 'Incompleta', portas };
}

/** O curso do responsável pela cozinha é um papel de Vencimentos; o da equipe ainda não tem onde ser guardado. */
function curso(t: OQueALojaTem, q: QuemMostra): Linha {
  const [id, nome] = ['curso', 'Curso de quem mexe com comida'];
  const l = deVencimentos(id, nome, ['curso_cozinha'], t, q, true);
  if (!l) return foraDoRegem(id, nome);
  return l.tom === 'ok' ? confira(id, nome, `O do responsável pela cozinha: ${minuscula(l.sub)}. O da equipe ainda não está no Regem`, l.portas) : l;
}

function cardapio(t: OQueALojaTem): Linha {
  const [id, nome] = ['cardapio', 'Cardápio com preço'];
  if (t.cardapio === undefined) return naoLi(id, nome);
  if (!t.cardapio) return confira(id, nome, 'À vista do cliente, com os preços de hoje');
  const impresso = `Impresso em ${diaBr(t.cardapio.saiuEm)}`;
  return t.cardapio.mudou
    ? { id, nome, sub: `${impresso}. Algum preço ou produto mudou depois`, tom: 'warn', rotulo: 'Preço antigo', portas: [] }
    : { id, nome, sub: `${impresso}, com os preços de hoje`, tom: 'ok', rotulo: 'Pronto', portas: [] };
}

/** Só na loja que cobra a taxa. Na conta impressa ela sai sempre como opcional; no cardápio, só se a folha diz. */
function taxaDeServico(t: OQueALojaTem): Linha {
  const [id, nome] = ['taxa', 'Taxa de serviço'];
  if (t.cobraTaxa === undefined || t.cardapio === undefined) return naoLi(id, nome);
  if (!t.cobraTaxa) return null;
  if (!t.cardapio) return confira(id, nome, 'Na conta ela sai como opcional. Veja se o cardápio diz o mesmo');
  return t.cardapio.taxa
    ? { id, nome, sub: 'Escrita como opcional no cardápio e na conta', tom: 'ok', rotulo: 'Pronto', portas: [] }
    : { id, nome, sub: 'Na conta ela sai como opcional. No cardápio impresso ela não está escrita', tom: 'warn', rotulo: 'Falta no cardápio', portas: [] };
}

function notas(t: OQueALojaTem, q: QuemMostra): Linha {
  const [id, nome] = ['notas', 'Notas de compra do mês'];
  if (!t.notas) return naoLi(id, nome);
  const desde = `desde ${diaCurto(t.notas.desde, t.hoje)}`;
  const portas: Porta[] = q.abre ? [{ tipo: 'tela', caminho: '/operacao?aba=recebimento', nome: 'Recebimento' }] : [];
  return t.notas.quantas
    ? { id, nome, sub: `Estão em Recebimento: ${t.notas.quantas} ${desde}`, tom: 'ok', rotulo: 'Pronto', portas }
    : confira(id, nome, `Nenhum recebimento no Regem ${desde}`);
}

function ponto(t: OQueALojaTem, q: QuemMostra): Linha {
  const [id, nome] = ['ponto', 'Ponto e escala do mês'];
  if (!t.ponto) return naoLi(id, nome);
  const portas: Porta[] = q.abre ? [{ tipo: 'tela', caminho: '/pessoas', nome: 'Gerenciamento de ponto' }] : [];
  if (t.ponto.pelaSecullum) return confira(id, nome, 'O ponto desta loja é na Secullum. O espelho sai por lá', portas);
  return t.ponto.pessoas
    ? { id, nome, sub: `${plural(t.ponto.pessoas, 'pessoa', 'pessoas')} com ponto desde ${diaCurto(t.ponto.desde, t.hoje)}`, tom: 'ok', rotulo: 'Pronto', portas }
    : confira(id, nome, `Ninguém marcou o ponto pelo Regem desde ${diaCurto(t.ponto.desde, t.hoje)}`);
}

// ── a lista de cada órgão ──────────────────────────────────────────────────────────────────────────────────

const papel = (id: string, nome: string, tipos: readonly Tipo[], seHouver = false) => (t: OQueALojaTem, q: QuemMostra): Linha => deVencimentos(id, nome, tipos, t, q, seHouver);
const alvara = papel('alvara', 'Alvará de funcionamento', ['alvara']);
const sanitaria = papel('sanitaria', 'Licença sanitária', ['licenca_sanitaria']);
const bombeiros = papel('bombeiros', 'Licença dos bombeiros', ['avcb']);

/** Os quatro primeiros são os do protótipo. A prefeitura, a balança e o outro órgão mostram só o que a loja guarda. */
const DE_CADA_ORGAO: Record<Orgao, readonly ((t: OQueALojaTem, q: QuemMostra) => Linha)[]> = {
  vigilancia: [sanitaria, temperatura, () => foraDoRegem('procedimentos', 'Manual e procedimentos'), curso, papel('pragas', "Dedetização e caixa-d'água", ['pragas', 'caixa_dagua'])],
  procon: [cardapio, () => confira('codigo', 'Código do Consumidor', 'Um exemplar à vista do cliente'), taxaDeServico, notas],
  // O equipamento e os exames podem estar em Pessoas › Saúde e segurança, que esta lista ainda não lê: a frase diz com quem está o papel, e não que o Regem não tem.
  trabalho: [
    ponto, () => comAContabilidade('registro', 'Registro dos empregados'), () => foraDoRegem('riscos', 'Programa de riscos'),
    () => confira('equipamento', 'Entrega de equipamento', 'Mostre o papel assinado de cada pessoa'), () => comAContabilidade('exames', 'Datas dos exames'),
  ],
  bombeiros: [
    bombeiros, papel('extintores', 'Extintores', ['extintores']), () => confira('luz', 'Luz de emergência', 'Teste antes: ela acende sem a energia'),
    () => confira('saida', 'Saída livre', 'Nada na frente da porta nem do corredor'),
  ],
  prefeitura: [alvara, papel('taxa_prefeitura', 'Taxa anual da prefeitura', ['taxa_prefeitura'], true), papel('mesa', 'Mesa na calçada', ['mesa_calcada'], true)],
  balanca: [() => confira('selo', 'Selo da balança', 'O selo deste ano, colado nela')],
  outro: [alvara, sanitaria, bombeiros],
};

export interface ListaParaMostrar {
  papeis: PapelParaMostrar[];
  prontos: number;
  total: number;
  /** Embaixo da lista. */
  nota: string;
}
export function papeisParaMostrar(orgao: Orgao, t: OQueALojaTem, q: QuemMostra): ListaParaMostrar {
  const papeis = DE_CADA_ORGAO[orgao].map((f) => f(t, q)).filter((p): p is PapelParaMostrar => !!p);
  const prontos = papeis.filter((p) => p.tom === 'ok').length;
  const nota = prontos === papeis.length ? 'Tudo pronto para mostrar.' : 'O que está incompleto aparece incompleto. Mostre como está.';
  return { papeis, prontos, total: papeis.length, nota: q.abre ? nota : `${nota} Para abrir um papel por aqui, peça ao presidente.` };
}
