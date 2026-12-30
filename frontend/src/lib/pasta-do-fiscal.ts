// A PASTA DE UM PAPEL DO FISCAL na tela (fase QF3; protótipo `mockups/regem-quando-o-fiscal-chega.html`, "A pasta", QF-7 a QF-11): o que o servidor devolve, os limites dos
// formulários e as contas sem tela. O que vai, o que falta e o que fica de fora vêm prontos do servidor, com os números da tela de onde cada papel veio: aqui nada é
// contado nem completado. O `check:fiscalizacao` compara o que está aqui com o servidor.
import type { FaixaDoPedido, TomDoServidor } from './dados-da-loja';

/** O papel que abre na gaveta, em vez de baixar. */
export type Gaveta = 'temperaturas' | 'vendas' | 'notas';
export type EstadoDoItem = 'vai' | 'contabilidade';
export type Especie = 'falta' | 'favor' | 'contra' | 'confirmar' | 'saber' | 'conta' | 'tirado';
export interface ItemQueVai { chave: string; nome: string; sub: string; estado: EstadoDoItem; abre: Gaveta | null }
/** O que só o presidente e quem responde veem: o que falta, o que ajuda e o que atrapalha. */
export interface ItemSo { chave: string; nome: string; sub: string; especie: Especie; tom: TomDoServidor; rotulo: string; abre: Gaveta | null }

export interface LinkNaTela { id: string; nome: string; tom: TomDoServidor; rotulo: string; texto: string }
export interface EnvioNaTela { id: string; quando: string; quem: string; nomes: string; soONovo: boolean; papeis: number; links: LinkNaTela[] }
export interface Mudanca { chave: string; nome: string; como: 'novo' | 'mudou' }
export interface PastaNaTela {
  id: string;
  versao: number;
  titulo: string;
  topo: FaixaDoPedido;
  /** Nulo: a loja responde, e a resposta sai para a pessoa assinar. */
  recebe: { quem: 'advogado' | 'contadora'; nome: string; para: string } | null;
  dias: { de: string; ate: string; dito: string; mudados: boolean };
  hoje: string;
  vai: (ItemQueVai & { posto: boolean })[];
  tirados: ItemQueVai[];
  outros: { chave: string; nome: string }[];
  /** O que a pessoa pôs e não achou registro. */
  postos: { chave: string; nome: string }[];
  so: ItemSo[];
  fora: string[];
  liberado: { campos: string[]; de: string; ate: string; pedidos: string[]; motivo: string } | null;
  /** `marca`: a do texto que o Regem escreve agora. `mudou`: ele já é outro, e a pessoa escreveu sobre o de antes. */
  texto: { texto: string; dica: string; marca: string; editado: boolean; mudou: boolean };
  pode: { mudar: boolean; protocolo: boolean };
  /** Nulo: não há a quem mandar. */
  envio: { impede: { code: string; frase: string; onde: { texto: string; rota: string } | null } | null; pessoas: { id: string; nome: string }[]; papeis: number; deFora: number; jaFoi: boolean } | null;
  envios: EnvioNaTela[];
  mudouDepois: Mudanca[];
  historia: { quando: string; texto: string }[];
  visto: string;
}

export interface LinhaDaGaveta { id: string; nome: string; sub: string; chip: { tom: TomDoServidor; texto: string } | null; peca: string | null; pediu: boolean | null }
export interface TabelaDaGaveta { titulo: string; colunas: string[]; linhas: { id: string; celulas: string[] }[] }
export interface ParteDaGaveta { titulo: string; texto: string | null; linhas: LinhaDaGaveta[]; tabela: TabelaDaGaveta | null; frases: string[]; dica: string | null }
export interface GavetaDaPasta { qual: Gaveta; titulo: string; sub: string; topo: FaixaDoPedido; partes: ParteDaGaveta[]; baixar: string | null }

/** A cópia do que saiu, com o resumo de cada arquivo. `abre`: o prazo do link ainda não passou. */
export interface CopiaDoEnvio {
  id: string;
  nomes: string;
  soONovo: boolean;
  papeis: number;
  texto: string;
  arquivo: { nome: string; bytes: number; sha256: string; abre: boolean; pecas: { nome: string; bytes: number; sha256: string }[] } | null;
}

export interface PreparoDaPasta { versao: number; numero: number | null; frase: string | null; pin: { tipo: 'aprovacao' | 'dia_a_dia' | 'criar'; frase: string | null } }
export interface Saiu { feito: string; repetido: boolean; pendente: boolean; envio: string }
export interface Liberou { id: string; versao: number; feito: string; repetido: boolean }

/** Uma mudança por vez, com a versão que a pessoa viu. */
export type MudancaNaPasta =
  | { tirar: string } | { por: string } | { perguntar: string } | { naoPerguntar: string } | { de: string; ate: string } | { de: null; ate: null } | { texto: string; textoDe: string } | { texto: null };

// ── os limites da porta ──────────────────────────────────────────────────────

export const LETRAS_DO_TEXTO = 6000;
export const LETRAS_DO_MOTIVO = { de: 5, ate: 300 } as const;
/** Quantos dias a pasta junta, e de quantos se libera o dado de cliente. */
export const DIAS_DA_PASTA = 366;
export const DIAS_DO_CLIENTE = 32;
export const PEDIDOS_POR_VEZ = 20;

export type CampoDoCliente = 'nome' | 'telefone' | 'endereco';
export const CAMPOS_DO_CLIENTE: readonly { v: CampoDoCliente; rotulo: string }[] = [
  { v: 'nome', rotulo: 'Nome' },
  { v: 'telefone', rotulo: 'Telefone' },
  { v: 'endereco', rotulo: 'Endereço' },
];

/** Os dois dias de um período, os dois inteiros. */
export interface OsDias { de: string; ate: string }
const quantosDias = (d: OsDias): number => Math.round((Date.parse(`${d.ate}T00:00:00Z`) - Date.parse(`${d.de}T00:00:00Z`)) / 86_400_000) + 1;
/** O que falta nos dias, pela regra que o servidor confere de novo. */
export function faltaNosDias(d: OsDias, o: { hoje: string; max: number }): { de?: string; ate?: string } {
  if (!d.de) return { de: 'Diga o primeiro dia.' };
  if (!d.ate) return { ate: 'Diga o último dia.' };
  if (d.ate > o.hoje) return { ate: 'Vai até hoje.' };
  if (d.de > d.ate) return { de: 'O primeiro dia vem antes do último.' };
  return quantosDias(d) > o.max ? { ate: o.max === DIAS_DA_PASTA ? 'A pasta junta até um ano. Escolha menos dias.' : `Até ${o.max} dias. Escolha só os que o papel pede.` } : {};
}

/** "123, #124 125" → ["123", "124", "125"]. Vale o número do pedido como a loja o conhece. */
export const osPedidos = (texto: string): string[] => [...new Set(texto.split(/[\s,;]+/).map((p) => p.replace(/^#/, '')).filter(Boolean))];

export interface FormDoCliente extends OsDias { campos: readonly CampoDoCliente[]; pedidos: string; motivo: string }
export function faltaNaLiberacao(f: FormDoCliente, hoje: string): Partial<Record<'campos' | 'de' | 'ate' | 'pedidos' | 'motivo', string>> {
  const pedidos = osPedidos(f.pedidos);
  const motivo = f.motivo.trim().length;
  return {
    ...(f.campos.length ? {} : { campos: 'Marque pelo menos um dado.' }),
    ...faltaNosDias(f, { hoje, max: DIAS_DO_CLIENTE }),
    ...(pedidos.length > PEDIDOS_POR_VEZ ? { pedidos: `Até ${PEDIDOS_POR_VEZ} pedidos.` } : pedidos.some((p) => !/^[A-Za-z0-9-]{1,40}$/.test(p)) ? { pedidos: 'Só o número de cada pedido, separado por vírgula.' } : {}),
    ...(motivo < LETRAS_DO_MOTIVO.de ? { motivo: 'Escreva o que o papel pede, com as palavras dele.' } : {}),
  };
}

// ── o que a tela mostra ──────────────────────────────────────────────────────

const DO_TIRADO = 'tirado:';
/** A linha de "Você tirou" aponta o papel que volta. O dado de cliente só volta com outra liberação. */
export const oQueVolta = (i: Pick<ItemSo, 'chave' | 'especie'>): string | null =>
  i.especie === 'tirado' && i.chave.startsWith(DO_TIRADO) && i.chave !== `${DO_TIRADO}clientes` ? i.chave.slice(DO_TIRADO.length) : null;

/** A página separada e o texto vão em todo envio: não são papel novo. */
const NAO_E_PAPEL: ReadonlySet<string> = new Set(['#cuidados', '#texto']);
export const papeisNovos = (l: readonly Mudanca[]): Mudanca[] => l.filter((m) => !NAO_E_PAPEL.has(m.chave));

export const emLista = (l: readonly string[]): string => (l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);
/** "Notas de compra" → "notas de compra"; a sigla ("AVCB") fica como é. */
const minuscula = (t: string): string => (/^\p{Lu}[\p{Ll} ]/u.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
export const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
/** "2027-04-08" → "08/04/2027". */
export const diaEmBr = (dia: string): string => dia.split('-').reverse().join('/');
/** "temperaturas, notas de compra e AVCB", para o meio de uma frase. */
export const nomesDe = (l: readonly { nome: string }[]): string => emLista(l.map((x) => minuscula(x.nome)));

export const quantosPapeis = (n: number): string => `${n} ${n === 1 ? 'papel' : 'papéis'}`;
/** O que sai desta vez. */
export function oQueVai(p: PastaNaTela, soONovo: boolean): string {
  if (!soONovo) return `${quantosPapeis(p.envio?.papeis ?? 0)}, num arquivo só`;
  const n = papeisNovos(p.mudouDepois).length;
  return n ? `Só o que é novo: ${quantosPapeis(n)}, num arquivo só` : 'Só o texto e a página separada, num arquivo só';
}
