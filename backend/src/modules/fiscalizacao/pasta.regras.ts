import { somarDias } from '../../common/data';
import { deMesAMes, diaCurto } from '../dados-da-loja/dados.frases';
import type { Caso } from './caso';
import type { Orgao, Responde } from './fiscalizacao.regras';
import { CHAVES, type Chave, type Periodo } from './pasta.fatos';

// O QUE CADA PAPEL PEDE (QF3): pelo órgão e pelas palavras do próprio papel, quais registros entram na pasta e de que dias. Regra fixa, sem IA: a pessoa tira um
// papel ou põe outro, e o que falta continua à vista (`pasta.itens.ts`).

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const PELAS_PALAVRAS: ReadonlyArray<[readonly Chave[], RegExp]> = [
  [['temperaturas', 'consertos'], /temperatura|camara|geladeira|freezer|refrigera|congela|resfria|estufa|°\s?c\b/],
  [['etiquetas', 'notas'], /etiqueta|validade|vencid|rotul/],
  [['vendas', 'notas', 'fornecedores'], /destilad|cachaca|vodca|vodka|\bgin\b|whisk|uisque|\brum\b|tequila|aguardente|bebidas? alcool/],
  [['notas', 'fornecedores'], /notas? fisca|notas? de compra|fornecedor|procedencia|origem d/],
  [['procedimentos'], /\bmanual\b|procedimento|\bpops?\b|boas praticas/],
  [['curso'], /\bcurso|capacita|manipulador/],
  [['ponto'], /\bponto\b|jornada|horas? extra/],
  [['escala'], /\bescala\b|\bfolga/],
  [['equipamento'], /\bepis?\b|equipamentos? de protecao|entrega de equipamento/],
  [['exames'], /\bexame|\baso\b|\bpcmso\b/],
  [['recibos'], /recibo|holerite|contracheque|folha de pagamento|salario/],
  [['registro'], /registro de empregado|registro dos empregado|\bctps\b|carteira de trabalho/],
  [['licencas'], /alvara|licenca|\bavcb\b|\bclcb\b|dedetiza|praga|caixa.?d.?agua|seguro/],
  [['consertos'], /extintor|manutencao|conserto|coifa|luz de emergencia/],
];
/** O que vai em todo papel deste órgão. */
const SEMPRE: Record<Orgao, readonly Chave[]> = {
  vigilancia: ['papel', 'arrumado', 'curso', 'fotos'], procon: ['papel', 'arrumado', 'fotos'], trabalho: ['papel', 'arrumado', 'fotos'], bombeiros: ['papel', 'arrumado', 'consertos', 'fotos'],
  prefeitura: ['papel', 'arrumado', 'fotos'], balanca: ['papel', 'arrumado', 'consertos', 'fotos'], outro: ['papel', 'arrumado', 'fotos'],
};
/** Quando as palavras não dizem o assunto: o que este órgão costuma pedir. */
const SEM_PISTA: Record<Orgao, readonly Chave[]> = {
  vigilancia: ['temperaturas', 'procedimentos', 'licencas'], procon: ['notas', 'fornecedores'], trabalho: ['ponto', 'escala', 'recibos', 'registro', 'equipamento', 'exames'],
  bombeiros: ['licencas'], prefeitura: ['licencas'], balanca: [], outro: [],
};
export const naOrdem = (l: Iterable<Chave>): Chave[] => {
  const tem = new Set(l);
  return CHAVES.filter((c) => tem.has(c));
};
/** O que entra na pasta deste papel, sem ninguém mexer. */
export function oQuePapelPede(orgao: Orgao, palavras: string): Chave[] {
  const t = semAcento(palavras);
  const pistas = PELAS_PALAVRAS.filter(([, r]) => r.test(t)).flatMap(([c]) => c);
  return naOrdem([...SEMPRE[orgao], ...(pistas.length ? pistas : SEM_PISTA[orgao])]);
}
const SO_LETRAS = /[^a-z0-9]+/;
/**
 * Dos registros da loja, os que o papel cita pelo nome: "câmara fria" acha a câmara fria, "geladeiras" acha todas as que se chamam geladeira. Nenhum citado = todos:
 * o papel que não diz qual vale para a loja inteira.
 */
export function osCitados<T>(l: readonly T[], nome: (x: T) => string, palavras: string): T[] {
  const t = semAcento(palavras);
  const de = l.map((x) => {
    const n = semAcento(nome(x)).trim();
    return { x, inteiro: n.length > 2 && t.includes(n), primeira: n.split(SO_LETRAS).find((p) => p.length > 3) ?? null };
  });
  const jaDitas = new Set(de.filter((d) => d.inteiro).map((d) => d.primeira));
  const citados = de.filter((d) => d.inteiro || (d.primeira !== null && !jaDitas.has(d.primeira) && new RegExp(`\\b${d.primeira}`).test(t)));
  return (citados.length ? citados : de).map((d) => d.x);
}
/** O papel fala de cliente? Só muda a frase: o dado continua fora até alguém liberar. */
export const falaDeCliente = (palavras: string): boolean => /\bclientes?\b|consumidor(es)?\b(?! ?(do|de) codigo)|comprador|reclamante/.test(semAcento(palavras).replace(/codigo de defesa do consumidor|defesa do consumidor/g, ''));

/** O que a pessoa ainda pode pôr. O do cliente não está aqui: ele só entra pela liberação. */
export const PODE_POR: readonly Chave[] = CHAVES.filter((c) => c !== 'papel' && c !== 'clientes');

// ── de que dias ─────────────────────────────────────────────────────────────────────────────

const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const dois = (n: number): string => String(n).padStart(2, '0');
const fimDoMes = (ano: number, mes: number): string => somarDias(`${mes === 11 ? ano + 1 : ano}-${dois(mes === 11 ? 1 : mes + 2)}-01`, -1);
const mesAntes = (dia: string, n: number): { ano: number; mes: number } => {
  const total = Number(dia.slice(0, 4)) * 12 + Number(dia.slice(5, 7)) - 1 - n;
  return { ano: Math.floor(total / 12), mes: total % 12 };
};
const ehDia = (iso: string): boolean => !Number.isNaN(Date.parse(`${iso}T12:00:00Z`)) && somarDias(iso, 0) === iso;

/** "De janeiro a março", "março de 2027", "de 01/01/2027 a 31/03/2027": os dias que o papel escreve. Mês sem ano é o último que já começou. */
export function periodoEscrito(palavras: string, recebido: string): Periodo | null {
  const t = semAcento(palavras);
  const datas = [...t.matchAll(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g)].map((m) => `${m[3]}-${m[2]}-${m[1]}`).filter(ehDia).sort();
  if (datas.length > 1) return { de: datas[0], ate: datas[datas.length - 1] };
  const ditos = [...t.matchAll(new RegExp(String.raw`\b(${MESES.join('|')})\b(?:\s+de\s+(\d{4}))?`, 'g'))].map((m) => ({ mes: MESES.indexOf(m[1]), ano: m[2] ? Number(m[2]) : null }));
  if (!ditos.length) return null;
  const ultimo = ditos[ditos.length - 1];
  const [anoDele, mesDele] = [Number(recebido.slice(0, 4)), Number(recebido.slice(5, 7)) - 1];
  const anoFim = ultimo.ano ?? (ultimo.mes > mesDele ? anoDele - 1 : anoDele);
  const primeiro = ditos[0];
  const anoIni = primeiro.ano ?? (primeiro.mes > ultimo.mes ? anoFim - 1 : anoFim);
  const p = { de: `${anoIni}-${dois(primeiro.mes + 1)}-01`, ate: fimDoMes(anoFim, ultimo.mes) };
  return p.de <= p.ate ? p : null;
}
/** Sem os dias escritos: na Vigilância, do mês anterior à visita; no do trabalho, o mês anterior inteiro; nos outros, os três últimos meses inteiros. */
export function periodoDaPasta(orgao: Orgao, palavras: string, recebido: string): Periodo {
  const escrito = periodoEscrito(palavras, recebido);
  if (escrito) return escrito;
  const antes = (n: number) => { const m = mesAntes(recebido, n); return `${m.ano}-${dois(m.mes + 1)}-01`; };
  if (orgao === 'vigilancia' || orgao === 'bombeiros' || orgao === 'balanca') return { de: antes(1), ate: recebido };
  const ultimo = mesAntes(recebido, 1);
  return { de: antes(orgao === 'trabalho' ? 1 : 3), ate: fimDoMes(ultimo.ano, ultimo.mes) };
}
/** O mais comprido que a pasta junta: um ano. */
export const DIAS_DA_PASTA = 366;

const mesInteiro = (p: Periodo): boolean => p.de.endsWith('-01') && somarDias(p.ate, 1).endsWith('-01');
/** "janeiro a março", "março", "01/03 a 06/04". */
export const dizerPeriodo = (p: Periodo, hoje: string): string =>
  mesInteiro(p) ? deMesAMes(p.de.slice(0, 7), p.ate.slice(0, 7)) : `${diaCurto(p.de, hoje)} a ${diaCurto(p.ate, hoje)}`;
/** Um mês só: "de março"; mais de um: "de janeiro a março". */
export const doPeriodo = (p: Periodo, hoje: string): string => `de ${dizerPeriodo(p, hoje)}`;

/** Os meses do período, "AAAA-MM". */
export function mesesDo(p: Periodo): string[] {
  const l: string[] = [];
  for (let m = p.de.slice(0, 7); m <= p.ate.slice(0, 7) && l.length < 14; m = somarDias(`${m}-28`, 7).slice(0, 7)) l.push(m);
  return l;
}

// ── quem recebe ────────────────────────────────────────────────────────────────────────────

/** A loja responde sozinha: a resposta sai para a pessoa assinar e entregar. A advertência dos bombeiros, sem multa, é uma delas. */
export const aLojaResponde = (c: Pick<Caso, 'responde' | 'orgao' | 'multa'>): boolean => c.responde === 'loja' || (c.orgao === 'bombeiros' && !c.multa);
/** Como o caminho do pacote chama a pasta: a do trabalho é de quem cuida da folha. O órgão pode ser corrigido depois, e por isso o que já foi se lê pelos dois nomes. */
export const QUE_DA_PASTA = ['fiscalizacao', 'fiscalizacao_trabalho'] as const;
export const queDaPasta = (orgao: Orgao): (typeof QUE_DA_PASTA)[number] => (orgao === 'trabalho' ? 'fiscalizacao_trabalho' : 'fiscalizacao');
/** O que a pasta deste papel é: para mandar, ou o texto que a pessoa assina e entrega. Sem papel, não há pasta. */
export type ComoEAPasta = 'mandar' | 'texto';
export const aPastaDoCaso = (c: Pick<Caso, 'papel' | 'responde' | 'orgao' | 'multa'>): ComoEAPasta | null => (c.papel !== 'papel' ? null : aLojaResponde(c) ? 'texto' : 'mandar');
/** Para quem a pasta vai; `null` = para ninguém: a loja responde. */
export const quemRecebe = (c: Pick<Caso, 'responde' | 'orgao' | 'multa'>): Exclude<Responde, 'loja'> | null => (aLojaResponde(c) ? null : (c.responde as Exclude<Responde, 'loja'>));
