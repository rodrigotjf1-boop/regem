import { pessoaNaTela, quandoFoi } from '../contas-a-pagar/contas-na-tela';
import { diasEntre } from './contas-dos-prazos';
import { catalogoDaConvencao, datasDaConvencao, type ItemDaConvencao, type PisoDaConvencao } from './convencao';
import type { ConvencaoLida } from './convencao.leitura';
import type { DataDaGaveta, Tom, Topo } from './gaveta-do-prazo';
import { CHEGANDO, FICA_NA_LISTA, ondeVale } from './linhas-dos-prazos';
import type { PessoaLida, PisoAnotado } from './prazos-pessoas.leitura';
import { comMaiuscula, diaBr, diaDoAno, emReais, nomes, primeiroNome, quantoFalta } from './textos';

// A PARTE "SINDICATO" (DP-9): a ficha da convenção que a loja segue, as datas que ela traz e o salário de cada função contra o piso, com as
// palavras do protótipo. Tudo pronto: a tela desenha. Sem banco e sem relógio.
//
// O Regem nunca diz sozinho qual convenção é a da loja: isso é da contabilidade. O piso continua com um lugar só, em Pessoas › Contratação
// › Ajustes: o da convenção é uma proposta, e só vale depois do "sim" do presidente. Salário e piso só entram para quem vê valores.

/** As lojas que a seguem, como a pessoa lê, e quantas a empresa tem. */
export interface OndeVale {
  lojas: readonly string[];
  lojasDaEmpresa: number;
}
/** "(a convenção) da loja", "das duas lojas", "de todas as lojas", "de Loja Centro". */
export const deQuaisLojas = ({ lojas, lojasDaEmpresa: n }: OndeVale): string =>
  lojas.length < n ? `de ${nomes(lojas)}` : n === 1 ? 'da loja' : n === 2 ? 'das duas lojas' : 'de todas as lojas';

// ─── As faixas ───────────────────────────────────────────────────────────────

const faixa = (tom: Tom, titulo: string, texto: string): Topo => ({ tom, titulo, texto });

/** O cadastro que algumas convenções pedem todo ano: avisa um mês antes, e por um mês depois. */
function faixaDoCadastro(itens: readonly ItemDaConvencao[], hoje: string): Topo[] {
  const item = itens.find((i) => i.chave === 'cadastro');
  if (!item?.partes.ate) return [];
  const ate = String(item.partes.ate);
  const dias = diasEntre(hoje, ate);
  if (dias > CHEGANDO || dias < -FICA_NA_LISTA) return [];
  const quando = `em ${diaBr(ate)}, ${quantoFalta(ate, hoje)}`;
  return dias < 0
    ? [faixa('warn', `O cadastro no sindicato venceu ${quando}`, 'Confira com a contabilidade se ele foi feito.')]
    : [faixa('crit', `O cadastro no sindicato vence ${quando}`, item.partes.resumo ? comMaiuscula(String(item.partes.resumo)) : 'É o dia que a convenção dá.')];
}

/** O que a pessoa precisa saber antes de ler a ficha. */
export function faixasDaConvencao(
  c: Pick<ConvencaoLida, 'itens' | 'valores' | 'conferida' | 'mudouDepois' | 'confirmada' | 'papel'>, onde: OndeVale, eu: { id: string; ehPresidente: boolean }, hoje: string,
): Topo[] {
  const { fim } = c.valores;
  const temLoja = onde.lojas.length > 0;
  const aContabilidade = !temLoja
    ? 'Ela entra nas contas quando alguma loja a seguir.'
    : c.confirmada
      ? `A contabilidade confirmou que é a ${deQuaisLojas(onde)}, ${quandoFoi(c.confirmada.em, hoje)}.`
      : `A contabilidade ainda não confirmou que é a ${deQuaisLojas(onde)}.`;
  const conferencia = c.conferida
    ? faixa('ok', `Conferida por ${pessoaNaTela(c.conferida, eu.id)} ${quandoFoi(c.conferida.em, hoje)}`, aContabilidade)
    : c.mudouDepois
      ? faixa('warn', 'Mudou depois da conferência', `${eu.ehPresidente ? 'Confira' : 'O presidente precisa conferir'} de novo. Até lá, a data-base, a multa e a homologação ficam fora das contas.`)
      : faixa('ouro', 'Falta conferir campo a campo', `Até ${eu.ehPresidente ? 'você' : 'o presidente'} conferir, nada dela vale para as contas nem para os avisos.`);
  return [
    ...(fim && fim < hoje ? [faixa('crit', `Vencida em ${diaBr(fim)}`, 'Vencida, ela não continua valendo sozinha. Procure a convenção nova e guarde aqui.')] : []),
    ...(c.conferida ? faixaDoCadastro(c.itens, hoje) : []),
    conferencia,
    ...(temLoja ? [] : [faixa('ouro', 'Nenhuma loja segue esta convenção', 'Marque em quais lojas ela vale.')]),
    ...(c.papel?.maisNovo && eu.ehPresidente
      ? [faixa('info', 'Chegou outro papel no lugar', `"${c.papel.maisNovo.nome}" foi guardado em Vencimentos no lugar do papel desta convenção. Se é a convenção nova, troque o papel aqui.`)]
      : []),
  ];
}

// ─── A ficha ─────────────────────────────────────────────────────────────────

export interface ItemNaTela {
  chave: string;
  nome: string;
  valor: string;
  nota: string | null;
  /** "Cláusula 4ª, página 2". */
  onde: string | null;
  /** O que está escrito no papel, copiado pelo leitor. */
  trecho: string | null;
  origem: ItemDaConvencao['origem'] | null;
}

export const itemNaTela = (i: ItemDaConvencao): ItemNaTela => ({ chave: i.chave, nome: i.rotulo, valor: i.texto, nota: null, onde: i.onde, trecho: i.trecho, origem: i.origem });

/** O que vai na ficha de cima; o resto vai em "o que mais ela manda", menos os pisos, que têm a tabela deles. */
const NA_FICHA = ['reajuste', 'multa'];
const FALTA_PREENCHER = 'Falta preencher';

export function fichaDaConvencao(c: Pick<ConvencaoLida, 'nome' | 'itens' | 'valores' | 'papel'>, onde: OndeVale): ItemNaTela[] {
  const { inicio, fim, dataBase } = c.valores;
  const vig = c.itens.find((i) => i.chave === 'vig');
  const daVigencia = (chave: string, nome: string, valor: string | null): ItemNaTela => ({
    chave, nome, valor: valor ?? FALTA_PREENCHER, nota: null, onde: valor ? (vig?.onde ?? null) : null, trecho: valor ? (vig?.trecho ?? null) : null, origem: valor ? (vig?.origem ?? null) : null,
  });
  const so = (chave: string, nome: string, valor: string, nota: string | null): ItemNaTela => ({ chave, nome, valor, nota, onde: null, trecho: null, origem: null });
  return [
    so('nome', 'Convenção', c.nome, c.papel ? (c.papel.pdf ? 'PDF guardado em Vencimentos' : 'Papel guardado em Vencimentos') : 'Preenchida à mão'),
    so('lojas', 'Lojas', ondeVale(onde), null),
    daVigencia('vale', 'Vale', fim ? (inicio ? `${diaBr(inicio)} a ${diaBr(fim)}` : `Até ${diaBr(fim)}`) : null),
    daVigencia('data_base', 'Data-base', dataBase ? diaDoAno(dataBase.dia, dataBase.mes) : null),
    ...NA_FICHA.flatMap((chave) => c.itens.filter((i) => i.chave === chave).map(itemNaTela)),
  ];
}

const ehPiso = (i: Pick<ItemDaConvencao, 'chave'>): boolean => i.chave.startsWith('piso_');
export const oQueMaisElaManda = (itens: readonly ItemDaConvencao[]): ItemNaTela[] => itens.filter((i) => i.chave !== 'vig' && !ehPiso(i) && !NA_FICHA.includes(i.chave)).map(itemNaTela);

/** As datas que ela traz. A que já passou só chama atenção quando é o fim ou o cadastro. */
export const datasNaFicha = (itens: readonly ItemDaConvencao[], hoje: string): DataDaGaveta[] =>
  datasDaConvencao(itens, hoje).map(({ chave, nome, dia, nota }) => ({
    nome, dia, nota, quando: quantoFalta(dia, hoje),
    tom: dia < hoje ? (chave === 'fim' || chave === 'cadastro' ? 'crit' : 'neu') : diasEntre(hoje, dia) <= CHEGANDO ? 'warn' : null,
  }));

// ─── O salário contra o piso ─────────────────────────────────────────────────────

export interface OpcaoDePiso {
  /** Em reais, como a porta da Contratação recebe: 1907.62. */
  valorMes: number;
  texto: string;
  /** "Piso do garçom". */
  nota: string;
}
/** O piso que a convenção diz e o Regem ainda não tem: quem grava é a pessoa, em Pessoas › Contratação, uma loja por vez. */
export interface PropostaDePiso {
  funcaoId: string;
  frase: string;
  opcoes: OpcaoDePiso[];
  /** Nula: a convenção não diz desde quando, e a pessoa escolhe. */
  vigenciaInicio: string | null;
  fonte: string;
  lojas: Array<{ id: string; nome: string }>;
}
export interface PisoNaTela {
  chave: string;
  funcao: string;
  /** Só quando a mesma função tem pisos diferentes nas lojas. */
  lojas: string | null;
  piso: string | null;
  nota: string | null;
  quem: string;
  situacao: { tom: Tom; texto: string };
  /** "Elisa: R$ 57,62". */
  detalhe: string | null;
  notas: string[];
  proposta: PropostaDePiso | null;
}

type NoPiso = Pick<PessoaLida, 'p' | 'loja' | 'funcaoId'>;

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** O nome que a loja deu à função → a função da convenção. A que não é nenhuma destas fica com o piso geral, se houver. */
const FUNCAO_DA_CONVENCAO: ReadonlyArray<readonly [chave: string, comeca: RegExp]> = [
  ['auxiliar_cozinha', /^(?:auxiliar|aux\.?|ajudante) (?:de |da )?cozinha\b/],
  ['garcom', /^garco(?:m|n|nete)\b/],
  ['cozinheiro', /^cozinheir[oa]\b/],
  ['balconista', /^balconista\b/],
  ['caixa', /^(?:operador(?:a|\(a\))? de |frente de )?caixa\b/],
  ['entregador', /^(?:entregadora?|motoboy|motociclista)\b/],
  ['gerente', /^gerente\b/],
];
function pisosDaFuncaoNaConvencao(pisos: readonly PisoDaConvencao[], funcao: string): PisoDaConvencao[] {
  const nome = semAcento(funcao);
  const chave = FUNCAO_DA_CONVENCAO.find(([, comeca]) => comeca.test(nome))?.[0];
  const dela = pisos.filter((p) => p.funcao === chave);
  return dela.length ? dela : pisos.filter((p) => p.funcao === 'geral');
}

/** "3ª" → "na cláusula 3ª"; "3ª e 4ª" → "nas cláusulas 3ª e 4ª". */
const naClausula = (clausula: string): string => `${/,| e /.test(clausula) ? 'nas cláusulas' : 'na cláusula'} ${clausula}`;
const clausulaDoPiso = (itens: readonly ItemDaConvencao[], chave?: string): string | null => itens.find((i) => (chave ? i.chave === chave : ehPiso(i)) && i.clausula)?.clausula ?? null;

const MAX_DA_FONTE = 120;
function fonteDoPiso(nome: string, clausula: string | null): string {
  const fim = clausula ? `, ${clausula.includes(' e ') ? 'cláusulas' : 'cláusula'} ${clausula}` : '';
  return `${nome.slice(0, MAX_DA_FONTE - fim.length)}${fim}`;
}

/** "Ana", ou o nome inteiro quando há duas. */
function comoChamar(todos: readonly string[]): (nome: string) => string {
  const vezes = new Map<string, number>();
  for (const n of todos) vezes.set(primeiroNome(n), (vezes.get(primeiroNome(n)) ?? 0) + 1);
  return (n) => (vezes.get(primeiroNome(n)) === 1 ? primeiroNome(n) : n.trim());
}

const SEM_FUNCAO = 'Sem função no cadastro';

/**
 * Cada função das lojas que seguem esta convenção: o piso anotado, quem está nela e quem está abaixo. `pedem`: quem a lista dos prazos
 * ainda cobra. O intermitente ganha por hora e fica fora, como na lista.
 */
export function salariosContraOPiso(
  c: Pick<ConvencaoLida, 'nome' | 'itens' | 'valores' | 'conferida'>, pessoas: readonly NoPiso[], pedem: ReadonlySet<string>, pisos: readonly PisoAnotado[], hoje: string,
): PisoNaTela[] {
  const daCasa = pessoas.filter((x) => !x.p.saiuEm && x.p.contrato !== 'intermitente');
  const chamar = comoChamar(daCasa.map((x) => x.p.nome));
  const grupos = new Map<string, NoPiso[]>();
  for (const x of daCasa) {
    const chave = `${x.funcaoId ?? 'nenhuma'}:${x.p.piso?.centavos ?? 'sem'}`;
    grupos.set(chave, [...(grupos.get(chave) ?? []), x]);
  }
  const quantas = (funcaoId: string | null): number => [...grupos.values()].filter(([x]) => x.funcaoId === funcaoId).length;
  const linhas = [...grupos].map(([chave, delas]) => ({ abaixo: delas.filter((x) => pedem.has(x.p.id)).length, linha: linhaDoPiso(c, { chave, delas, dividida: quantas(delas[0].funcaoId) > 1 }, pedem, pisos, chamar, hoje) }));
  return linhas
    .sort((a, b) => Number(b.abaixo > 0) - Number(a.abaixo > 0) || a.linha.funcao.localeCompare(b.linha.funcao, 'pt-BR') || (a.linha.chave < b.linha.chave ? -1 : 1))
    .map((x) => x.linha);
}

function linhaDoPiso(
  c: Pick<ConvencaoLida, 'nome' | 'itens' | 'valores' | 'conferida'>, g: { chave: string; delas: readonly NoPiso[]; dividida: boolean }, pedem: ReadonlySet<string>,
  pisos: readonly PisoAnotado[], chamar: (nome: string) => string, hoje: string,
): PisoNaTela {
  const [{ funcaoId, p }] = g.delas;
  const centavos = p.piso?.centavos ?? null;
  const juntar = (l: readonly NoPiso[]): string => nomes(l.map((x) => chamar(x.p.nome)), l.length);
  const comSalario = g.delas.filter((x) => x.p.salario !== null);
  const semSalario = g.delas.filter((x) => x.p.salario === null);
  const menores = centavos === null ? [] : comSalario.filter((x) => x.p.salario! < centavos);
  const abaixo = menores.filter((x) => pedem.has(x.p.id));
  const certos = menores.filter((x) => !pedem.has(x.p.id));
  const naConvencao = funcaoId ? pisosDaFuncaoNaConvencao(c.valores.pisos, p.funcao) : [];
  const proposta = funcaoId && c.conferida ? propostaDePiso(c, funcaoId, g.delas, centavos, naConvencao, pisos, hoje) : null;
  const vem = funcaoId ? pisos.filter((x) => x.funcao === funcaoId && x.desde > hoje && (!x.loja || g.delas.some((y) => y.loja.id === x.loja))).sort((a, b) => (a.desde < b.desde ? -1 : 1))[0] : undefined;
  return {
    chave: g.chave, funcao: p.funcao || SEM_FUNCAO, lojas: g.dividida ? nomes([...new Set(g.delas.map((x) => x.loja.nome).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'))) || null : null,
    piso: centavos === null ? null : emReais(centavos),
    nota: notaDoPiso(c.itens, centavos, naConvencao, funcaoId, proposta),
    quem: juntar(g.delas),
    situacao: situacaoDoPiso(centavos, comSalario, abaixo.length, certos.length),
    detalhe: abaixo.length ? abaixo.map((x) => `${chamar(x.p.nome)}: ${emReais(centavos! - x.p.salario!)}`).join(' · ') : null,
    notas: [
      ...(vem ? [`A partir de ${diaBr(vem.desde)}: ${emReais(vem.centavos)}`] : []),
      ...(certos.length ? [`A contabilidade disse que o salário de ${juntar(certos)} está certo`] : []),
      ...(semSalario.length ? [`Falta o salário de ${juntar(semSalario)}`] : []),
    ],
    proposta,
  };
}

function situacaoDoPiso(centavos: number | null, comSalario: readonly NoPiso[], abaixo: number, certos: number): PisoNaTela['situacao'] {
  if (centavos === null) return { tom: 'neu', texto: 'Sem o piso para comparar' };
  if (abaixo) return { tom: 'crit', texto: `${abaixo} abaixo` };
  if (!comSalario.length) return { tom: 'neu', texto: 'Sem o salário para comparar' };
  if (certos) return { tom: 'ok', texto: 'Conferido' };
  return { tom: 'ok', texto: comSalario.some((x) => x.p.salario === centavos) ? 'No piso ou acima' : 'Acima do piso' };
}

function notaDoPiso(itens: readonly ItemDaConvencao[], centavos: number | null, naConvencao: readonly PisoDaConvencao[], funcaoId: string | null, proposta: PropostaDePiso | null): string | null {
  if (!funcaoId) return 'Diga a função em Cadastros › Colaboradores';
  if (centavos !== null) {
    const especial = naConvencao.find((x) => x.centavos === centavos && x.especial !== null)?.especial;
    if (especial) return `Ou ${emReais(especial)}, no piso especial`;
    return naConvencao.some((x) => x.especial === centavos) ? 'É o piso especial' : null;
  }
  if (proposta) return null;
  const clausula = clausulaDoPiso(itens);
  return clausula ? `Falta ler ${naClausula(clausula)}` : 'Falta o piso desta função';
}

/** O que a convenção diz e ainda não está anotado, para as lojas em que alguém tem esta função. Só a convenção conferida propõe. */
function propostaDePiso(
  c: Pick<ConvencaoLida, 'nome' | 'itens' | 'valores'>, funcaoId: string, delas: readonly NoPiso[], centavos: number | null, naConvencao: readonly PisoDaConvencao[],
  pisos: readonly PisoAnotado[], hoje: string,
): PropostaDePiso | null {
  const valores = naConvencao.flatMap((x) => [x.centavos, ...(x.especial === null ? [] : [x.especial])]);
  const cheios = naConvencao.map((x) => x.centavos);
  if (!cheios.length || (centavos !== null && (valores.includes(centavos) || centavos >= Math.max(...cheios)))) return null;
  const jaVem = (loja: string): boolean => pisos.some((x) => x.funcao === funcaoId && x.desde > hoje && (!x.loja || x.loja === loja) && valores.includes(x.centavos));
  const lojas = new Map(delas.filter((x) => x.loja.id && !jaVem(x.loja.id)).map((x) => [x.loja.id!, x.loja.nome]));
  if (!lojas.size) return null;
  const clausula = clausulaDoPiso(c.itens, naConvencao[0].chave);
  const diz = `A convenção diz ${nomes([...new Set(cheios)].map(emReais), cheios.length)}${clausula ? `, ${naClausula(clausula)}` : ''}`;
  const { desde } = c.itens.find((i) => i.chave === 'reajuste')?.partes ?? {};
  return {
    funcaoId, frase: centavos === null ? `${diz}.` : `${diz}. Aqui está ${emReais(centavos)}.`,
    opcoes: naConvencao.flatMap((x): OpcaoDePiso[] => [
      { valorMes: x.centavos / 100, texto: emReais(x.centavos), nota: x.nome },
      ...(x.especial === null ? [] : [{ valorMes: x.especial / 100, texto: emReais(x.especial), nota: 'Piso especial, só para a loja que pode usar' }]),
    ]),
    vigenciaInicio: typeof desde === 'string' ? desde : c.valores.inicio, fonte: fonteDoPiso(c.nome, clausula),
    lojas: [...lojas].map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
  };
}

// ─── O formulário ────────────────────────────────────────────────────────────────

export type CampoDoFormulario = ReturnType<typeof catalogoDaConvencao>[number];
export interface GrupoDoFormulario {
  titulo: string;
  campos: CampoDoFormulario[];
}
/** Os campos de preencher à mão, nos três grupos da ficha. */
export function gruposDoFormulario(): GrupoDoFormulario[] {
  const todos = catalogoDaConvencao();
  const daFicha = ['vig', ...NA_FICHA];
  return [
    { titulo: 'A convenção', campos: daFicha.flatMap((chave) => todos.filter((x) => x.chave === chave)) },
    { titulo: 'Os pisos', campos: todos.filter((x) => x.lista?.prefixo === 'piso') },
    { titulo: 'O que mais ela manda', campos: todos.filter((x) => !daFicha.includes(x.chave) && x.lista?.prefixo !== 'piso') },
  ];
}
