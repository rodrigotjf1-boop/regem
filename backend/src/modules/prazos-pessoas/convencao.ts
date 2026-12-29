import { ehDia } from '../../common/regras-escala';
import { datasDoPapel } from '../vencimentos/leitor/contas';
import { semDadoDePessoa } from '../vencimentos/leitor/dado-de-pessoa';
import {
  campoPronto, catalogoDoTipo, clausulaLimpa, lerCampoDaPessoa, naOrdemDaFicha, numeroDoPapel, type CampoDoCatalogo, type CampoLido, type Partes, type ValorDaParte,
} from '../vencimentos/leitor/ficha';
import type { DataBase } from './contas-dos-prazos';
import { versaoDe } from './prazos-pessoas.comum';
import { comMaiuscula, diaBr, plural } from './textos';

// A CONVENÇÃO DO SINDICATO (DP-9), sem banco: o que o leitor de documentos tirou do PDF mais o que ele não lê e a pessoa digitou, numa lista
// só. As cláusulas não têm outra leitura nem outro lugar: a do papel mora na ficha do leitor, e aqui ficam só as digitadas. A do papel
// sempre vence. O que cada cláusula vale para as contas (a data-base, o piso, a multa, a homologação) sai de `valoresDaConvencao`.

const TIPO = 'convencao';
const MAX_ITENS = 60;
const MAX_CLAUSULAS = 5;
const MAX_DO_RESUMO = 240;

// ─── Os itens que o leitor não lê ───────────────────────────────────────────────

type ParteDaqui = CampoDoCatalogo['partes'][number];
interface ItemDaqui {
  rotulo: string;
  /** Como o formulário pergunta. */
  pergunta: string;
  partes: ParteDaqui[];
  precisa: (p: Partes) => boolean;
  texto: (p: Partes) => string;
}
const parteDaqui = (chave: string, nome: string, tipo: ParteDaqui['tipo'], min: number | null = null, max: number | null = null): ParteDaqui => ({
  chave, nome, tipo, min, max, opcoes: null,
});
const soResumo = (rotulo: string): ItemDaqui => ({
  rotulo, pergunta: rotulo, partes: [parteDaqui('resumo', 'O que diz', 'texto', null, MAX_DO_RESUMO)], precisa: (p) => !!p.resumo, texto: (p) => comMaiuscula(String(p.resumo)),
});
const porcento = (v: ValorDaParte): string => `${String(v).replace('.', ',')}%`;
const PARTE_DA_GORJETA_NA_LOJA = 'gorjeta_loja';

const DAQUI: Readonly<Record<string, ItemDaqui>> = {
  reajuste: {
    rotulo: 'Último reajuste', pergunta: 'Último reajuste',
    partes: [parteDaqui('porcento', 'Quanto, em %', 'numero', 0.01, 100), parteDaqui('desde', 'Desde', 'dia')],
    precisa: (p) => p.porcento !== null && !!p.desde,
    texto: (p) => `${porcento(p.porcento)}, em ${diaBr(String(p.desde))}`,
  },
  homologacao: {
    rotulo: 'Rescisão', pergunta: 'Homologação da saída no sindicato',
    partes: [parteDaqui('anos', 'Com mais de quantos anos de casa (0: toda saída)', 'inteiro', 0, 10)],
    precisa: (p) => p.anos !== null,
    texto: (p) => (Number(p.anos) > 0 ? `Quem tem mais de ${plural(Number(p.anos), 'ano', 'anos')} homologa no sindicato` : 'Toda saída é homologada no sindicato'),
  },
  cadastro: {
    rotulo: 'Cadastro no sindicato', pergunta: 'Cadastro no sindicato',
    partes: [parteDaqui('ate', 'Fazer até', 'dia'), parteDaqui('resumo', 'O que acontece sem ele', 'texto', null, MAX_DO_RESUMO)],
    precisa: (p) => !!p.ate,
    texto: (p) => `Até ${diaBr(String(p.ate))}${p.resumo ? `. ${comMaiuscula(String(p.resumo))}` : ''}`,
  },
  // O que o leitor traz da gorjeta é só o resumo em palavras. Este é o número que a divisão do mês usa (`gorjeta/regras-da-gorjeta.ts`).
  [PARTE_DA_GORJETA_NA_LOJA]: {
    rotulo: 'Parte da gorjeta na loja', pergunta: 'Parte da gorjeta que a loja pode guardar',
    partes: [parteDaqui('porcento', 'Até quanto, em %', 'inteiro', 1, 33)],
    precisa: (p) => p.porcento !== null,
    texto: (p) => `Até ${porcento(p.porcento)}, para os encargos`,
  },
  quebra_material: soResumo('Quebra de material'),
  contribuicao: soResumo('Contribuição'),
  seguro_vida: soResumo('Seguro de vida'),
  refeicao: soResumo('Refeição'),
  uniforme: soResumo('Uniforme'),
  quebra_caixa: soResumo('Quebra de caixa'),
};
const ehDaqui = (chave: string): boolean => Object.prototype.hasOwnProperty.call(DAQUI, chave);

/** Os campos que se preenchem à mão, do leitor e daqui, na mesma forma: a tela desenha todos do mesmo jeito. */
export const catalogoDaConvencao = (): CampoDoCatalogo[] => [
  ...catalogoDoTipo(TIPO),
  ...Object.entries(DAQUI).map(([chave, d]) => ({ chave, rotulo: d.pergunta, decide: false, lista: null, partes: d.partes })),
];

// ─── O que a pessoa digitou ──────────────────────────────────────────────────

/** Como fica gravado: `prazo_pessoa_convencao.itens`. */
export interface ItemDigitado {
  chave: string;
  partes: Partes;
  /** "3ª" ou "30ª, 33ª e 37ª": um item pode estar em mais de uma cláusula. */
  clausula: string | null;
  pagina: number | null;
}

const ehObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const vazio = (v: unknown): boolean => v === null || v === undefined || (typeof v === 'string' && !v.trim());

/** "cláusulas 30, 33 e 37ª" → "30, 33 e 37ª". Nulo: não disse. Indefinido: não é número de cláusula. */
export function clausulasLimpas(v: unknown): string | null | undefined {
  if (vazio(v)) return null;
  if (typeof v !== 'string' || v.length > 120) return undefined;
  const partes = v.replace(/^\s*cl[áa]usulas?\s+/i, '').split(/\s*,\s*|\s+e\s+/i).filter(Boolean);
  const limpas = partes.map(clausulaLimpa);
  if (!limpas.length || limpas.length > MAX_CLAUSULAS || limpas.some((c) => c === null)) return undefined;
  const unicas = [...new Set(limpas as string[])];
  return unicas.length > 1 ? `${unicas.slice(0, -1).join(', ')} e ${unicas[unicas.length - 1]}` : unicas[0];
}

/** O valor de uma parte daqui: nulo = vazio; indefinido = não cabe. */
function lerParteDaqui(p: ParteDaqui, v: unknown): ValorDaParte | undefined {
  if (vazio(v)) return null;
  if (p.tipo === 'texto') return typeof v === 'string' && v.length <= 2_000 ? semDadoDePessoa(v.replace(/\s+/g, ' ').trim()).slice(0, p.max!) || undefined : undefined;
  if (p.tipo === 'dia') return typeof v === 'string' && ehDia(v) ? v : undefined;
  const n = typeof v === 'number' || typeof v === 'string' ? numeroDoPapel(v) : null;
  if (n === null || n < p.min! || n > p.max!) return undefined;
  return p.tipo === 'inteiro' ? (Number.isInteger(n) ? n : undefined) : Math.round(n * 100) / 100;
}

function lerPartesDaqui(chave: string, v: unknown): { partes: Partes } | { erro: string } {
  const d = DAQUI[chave];
  if (!ehObjeto(v)) return { erro: `${d.pergunta}: preencha o campo.` };
  if (Object.keys(v).some((k) => !d.partes.some((p) => p.chave === k))) return { erro: `${d.pergunta}: há um dado que este campo não tem.` };
  const partes: Partes = {};
  for (const p of d.partes) {
    const lido = lerParteDaqui(p, v[p.chave]);
    if (lido === undefined) return { erro: `${d.pergunta}: confira "${p.nome}".` };
    partes[p.chave] = lido;
  }
  return d.precisa(partes) ? { partes } : { erro: `${d.pergunta}: falta preencher.` };
}

/** O que veio do formulário, campo a campo. O que não cabe volta com a frase que diz qual campo é, e nada é gravado. */
export function lerItensDigitados(v: unknown, hoje: string): { itens: ItemDigitado[] } | { erro: string } {
  if (!Array.isArray(v) || v.length > MAX_ITENS) return { erro: 'Confira os itens da convenção.' };
  const itens: ItemDigitado[] = [];
  for (const x of v) {
    if (!ehObjeto(x) || typeof x.chave !== 'string' || Object.keys(x).some((k) => !['chave', 'partes', 'clausula', 'pagina'].includes(k)))
      return { erro: 'Confira os itens da convenção.' };
    const lido = ehDaqui(x.chave) ? { chave: x.chave, ...lerPartesDaqui(x.chave, x.partes) } : lerCampoDaPessoa(TIPO, x.chave, x.partes, hoje);
    if ('erro' in lido) return { erro: lido.erro === 'Este papel não tem este campo.' ? 'Confira os itens da convenção.' : lido.erro };
    const rotulo = rotuloDe(lido.chave, lido.partes);
    if (itens.some((i) => i.chave === lido.chave)) return { erro: `${rotulo}: este item está duas vezes.` };
    if (lido.chave === 'vig') {
      const { inicio, fim, dataBaseDia, dataBaseMes } = lido.partes;
      if (inicio && fim && inicio > fim) return { erro: `${rotulo}: o fim é antes do começo.` };
      if ((dataBaseDia === null) !== (dataBaseMes === null)) return { erro: `${rotulo}: diga o dia e o mês da data-base.` };
      if (dataBaseDia && dataBaseMes && !ehDia(`2024-${dois(Number(dataBaseMes))}-${dois(Number(dataBaseDia))}`)) return { erro: `${rotulo}: a data-base não existe no calendário.` };
    }
    const clausula = clausulasLimpas(x.clausula);
    if (clausula === undefined) return { erro: `${rotulo}: confira o número da cláusula. Exemplo: 3ª, ou 30ª, 33ª e 37ª.` };
    const pagina = vazio(x.pagina) ? null : Number(x.pagina);
    if (pagina !== null && !(Number.isInteger(pagina) && pagina >= 1 && pagina <= 2_000)) return { erro: `${rotulo}: confira a página.` };
    itens.push({ chave: lido.chave, partes: lido.partes, clausula, pagina });
  }
  return { itens: emOrdem(itens) };
}
const dois = (n: number): string => String(n).padStart(2, '0');

// ─── A ficha: o papel e o digitado, juntos ─────────────────────────────────────────

export interface ItemDaConvencao {
  chave: string;
  rotulo: string;
  partes: Partes;
  /** Pronto para a tela: "R$ 1.907,62; ou R$ 1.733,45, para quem pode usar o piso especial". */
  texto: string;
  clausula: string | null;
  pagina: number | null;
  /** "Cláusula 3ª, página 5". */
  onde: string | null;
  /** O que está escrito no papel, copiado pelo leitor. */
  trecho: string | null;
  origem: 'papel' | 'digitado';
}

const doLeitor = (chave: string, partes: Partes, l: Pick<ItemDaConvencao, 'clausula' | 'pagina'> = { clausula: null, pagina: null }): CampoLido | null =>
  campoPronto(TIPO, chave, partes, { ...l, trecho: null, duasVezes: false, origem: 'pessoa', noArquivo: null });
/** O nome com que o formulário chama o campo: é por ele que a tela acha de qual é a recusa. */
const rotuloDe = (chave: string, partes: Partes): string => (ehDaqui(chave) ? DAQUI[chave].pergunta : (doLeitor(chave, partes)?.rotulo ?? 'Convenção'));

function ondeEstaEscrito(clausula: string | null, pagina: number | null): string | null {
  const c = clausula ? `${/,| e /.test(clausula) ? 'Cláusulas' : 'Cláusula'} ${clausula}` : '';
  return c ? `${c}${pagina ? `, página ${pagina}` : ''}` : pagina ? `Página ${pagina}` : null;
}

function digitadoNaFicha(i: ItemDigitado): ItemDaConvencao | null {
  const pronto = ehDaqui(i.chave)
    ? DAQUI[i.chave].precisa(i.partes) ? { rotulo: DAQUI[i.chave].rotulo, partes: i.partes, texto: DAQUI[i.chave].texto(i.partes) } : null
    : doLeitor(i.chave, i.partes);
  if (!pronto) return null;
  const { rotulo, partes, texto } = pronto;
  return { chave: i.chave, rotulo, partes, texto, clausula: i.clausula, pagina: i.pagina, onde: ondeEstaEscrito(i.clausula, i.pagina), trecho: null, origem: 'digitado' };
}

/** Primeiro os do leitor, na ordem da ficha dele; depois os daqui. */
function emOrdem<T extends { chave: string }>(lista: readonly T[]): T[] {
  const daqui = Object.keys(DAQUI);
  return [...naOrdemDaFicha(TIPO, lista.filter((x) => !ehDaqui(x.chave))), ...lista.filter((x) => ehDaqui(x.chave)).sort((a, b) => daqui.indexOf(a.chave) - daqui.indexOf(b.chave))];
}

/** O que vale: o que está no papel e, no que ele não trouxe, o que a pessoa digitou. */
export function itensDaConvencao(doPapel: readonly CampoLido[], digitados: readonly ItemDigitado[]): ItemDaConvencao[] {
  const lidos = doPapel.map(
    (c): ItemDaConvencao => ({
      chave: c.chave, rotulo: c.rotulo, partes: c.partes, texto: c.texto, clausula: c.clausula, pagina: c.pagina, onde: c.onde, trecho: c.trecho,
      origem: c.origem === 'pessoa' ? 'digitado' : 'papel',
    }),
  );
  const noPapel = new Set(lidos.map((i) => i.chave));
  return emOrdem([...lidos, ...digitados.filter((i) => !noPapel.has(i.chave)).map(digitadoNaFicha).filter((i): i is ItemDaConvencao => i !== null)]);
}

/** O que a gerência lê da convenção: o que ela manda na rotina da loja. Piso, reajuste, multa e o que estiver escrito em reais são do presidente. */
const DA_GERENCIA = /^(?:vig|homologacao|cadastro|atest|gorj|gorjeta_loja|quebra_material|uniforme|refeicao|seguro_vida|quebra_caixa|esc_.+)$/;
const EM_REAIS = /R\$|\breais\b|\d,\d{2}(?!\d)/i;
export const soOQueAGerenciaVe = (itens: readonly ItemDaConvencao[]): ItemDaConvencao[] =>
  itens.filter((i) => DA_GERENCIA.test(i.chave) && !EM_REAIS.test(i.texto)).map((i) => (i.trecho && EM_REAIS.test(i.trecho) ? { ...i, trecho: null } : i));

/** A assinatura do que está escrito: mudou uma cláusula, confere de novo. O texto que a tela mostra não entra: ele muda com o Regem. */
export const resumoDaConvencao = (itens: readonly ItemDaConvencao[]): string =>
  versaoDe(
    itens
      .map((i) => [i.chave, Object.entries(i.partes).filter(([, v]) => v !== null).sort(([a], [b]) => (a < b ? -1 : 1))] as const)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

// ─── O que ela vale para as contas ────────────────────────────────────────────────

export interface PisoDaConvencao {
  chave: string;
  /** "garcom", "geral". */
  funcao: string;
  /** "Piso do garçom". */
  nome: string;
  /** Centavos por mês. */
  centavos: number;
  especial: number | null;
  onde: string | null;
}
export interface ValoresDaConvencao {
  inicio: string | null;
  fim: string | null;
  dataBase: DataBase | null;
  /** Centavos, e só quando ela é por trabalhador: é assim que as frases a dizem. */
  multa: number | null;
  /** Mais de tantos anos de casa homologa no sindicato. Zero: toda saída. */
  homologaDepoisDe: number | null;
  /** Quanto da gorjeta a loja pode guardar, em %. Nulo: a cláusula não está marcada. */
  gorjetaNaLoja: number | null;
  pisos: PisoDaConvencao[];
}

const centavos = (v: ValorDaParte | undefined): number | null => (typeof v === 'number' ? Math.round(v * 100) : null);
const texto = (v: ValorDaParte | undefined): string | null => (typeof v === 'string' ? v : null);

export function valoresDaConvencao(itens: readonly ItemDaConvencao[]): ValoresDaConvencao {
  const partes = (chave: string): Partes => itens.find((i) => i.chave === chave)?.partes ?? {};
  const { inicio, fim, dataBaseDia: dia, dataBaseMes: mes } = partes('vig');
  const multa = partes('multa');
  const { anos } = partes('homologacao');
  const { porcento: naLoja } = partes(PARTE_DA_GORJETA_NA_LOJA);
  return {
    inicio: texto(inicio), fim: texto(fim),
    dataBase: typeof dia === 'number' && typeof mes === 'number' ? { dia, mes } : null,
    multa: multa.por === 'trabalhador' ? centavos(multa.valor) : null,
    homologaDepoisDe: typeof anos === 'number' ? anos : null,
    gorjetaNaLoja: typeof naLoja === 'number' ? naLoja : null,
    pisos: itens.flatMap((i) => {
      const valor = i.chave.startsWith('piso_') ? centavos(i.partes.valor) : null;
      return valor === null ? [] : [{ chave: i.chave, funcao: String(i.partes.funcao ?? ''), nome: i.rotulo, centavos: valor, especial: centavos(i.partes.especial), onde: i.onde }];
    }),
  };
}

/** O piso especial da convenção para quem tem este piso: achado pelo valor, nunca pelo nome da função. Dois diferentes: não dá para dizer. */
export function pisoEspecialDe(v: Pick<ValoresDaConvencao, 'pisos'>, piso: number | null): number | null {
  const achados = new Set(v.pisos.filter((p) => p.centavos === piso && p.especial !== null).map((p) => p.especial!));
  return achados.size === 1 ? [...achados][0] : null;
}

export interface DataDaConvencao {
  chave: string;
  nome: string;
  dia: string;
  nota: string;
}
const NOTA_DA_DATA: Readonly<Record<string, string>> = {
  procurar_valores: 'Começam os 30 dias em que demitir custa mais',
  data_base: 'Salário e piso mudam',
  procurar_nova: '60 dias antes do fim',
  fim: 'Vencida, não continua valendo sozinha',
};

/** As datas que ela traz, da mais perto à mais longe: as mesmas contas do papel em Vencimentos, mais o cadastro no sindicato. */
export function datasDaConvencao(itens: readonly ItemDaConvencao[], hoje: string): DataDaConvencao[] {
  const vig = itens.find((i) => i.chave === 'vig');
  const campo = vig ? doLeitor('vig', vig.partes, vig) : null;
  const cadastro = itens.find((i) => i.chave === 'cadastro');
  return [
    ...datasDoPapel({ tipo: TIPO, campos: campo ? [campo] : [], hoje }).map((d) => ({ chave: d.chave, nome: d.chave === 'fim' ? 'Fim da convenção' : d.nome, dia: d.dia, nota: NOTA_DA_DATA[d.chave] ?? d.conta })),
    ...(cadastro ? [{ chave: 'cadastro', nome: cadastro.rotulo, dia: String(cadastro.partes.ate), nota: cadastro.partes.resumo ? comMaiuscula(String(cadastro.partes.resumo)) : 'O dia que a convenção dá' }] : []),
  ].sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0));
}

/** Dentro da frase: "A convenção do Rio". O nome que não começa por "convenção" vai entre aspas. */
export function comoAFrase(nome: string): string {
  const semOComeco = nome.trim().replace(/^(?:a\s+)?conven[çc][ãa]o\s+/i, '');
  return semOComeco === nome.trim() ? `A convenção "${nome.trim()}"` : `A convenção ${semOComeco}`;
}
