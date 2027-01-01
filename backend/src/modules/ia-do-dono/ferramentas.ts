import { somarDias } from '../../common/data';
import { diaDaSemanaDe } from '../../common/horario-da-data';
import { normalizarNome } from '../contas-a-pagar/quem-recebe';
import { FORA, type DeFora, type Motivo } from './consulta.contas';
import type { Alcance } from './acesso';
import { ASSUNTOS, PODE, type Assunto } from './ligacao.contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS QUATRO CONSULTAS QUE A IA DO DONO PODE FAZER (fase VI3), e nenhuma outra. Tudo aqui é lista fechada: os campos que ela manda, os valores de cada
// um e os campos que saem. O que não está na lista é recusado com o motivo, e nada é lido. Funções puras.
//
// Não existe consulta que mude, pague ou aprove, nem campo que peça cliente, pessoa da equipe ou texto de alguém. O que ela escreveu não volta na
// resposta nem vai para o registro: um pedido escondido no nome de um produto não tem o que mandar fazer.

export const PERIODOS = ['hoje', 'ontem', 'ultimos_7_dias', 'esta_semana', 'este_mes', 'mes_passado'] as const;
export const POR = ['canal', 'dia', 'loja'] as const;
export const VER_PEDIDOS = ['quantos', 'por_hora', 'mais_vendidos'] as const;
export const VER_ESTOQUE = ['abaixo_do_minimo', 'saldo'] as const;
export const VER_CONTAS = ['vencidas', 'proximos_7_dias', 'proximos_30_dias'] as const;
export const DIAS_NO_MAXIMO = 31;
/** Quantas linhas uma resposta leva. O que passa disto fica na contagem. */
export const LINHAS_NA_RESPOSTA = 200;

export type Consulta =
  | { assunto: 'vendas'; loja: Loja | null; de: string; ate: string; por: (typeof POR)[number] }
  | { assunto: 'pedidos'; loja: Loja | null; de: string; ate: string; ver: (typeof VER_PEDIDOS)[number] }
  | { assunto: 'estoque'; loja: Loja | null; ver: (typeof VER_ESTOQUE)[number]; nome: string | null }
  | { assunto: 'contas'; loja: Loja | null; ver: (typeof VER_CONTAS)[number] };
type Loja = Alcance['lojas'][number];

const CAMPOS: Record<Assunto, readonly string[]> = {
  vendas: ['periodo', 'de', 'ate', 'loja', 'por'],
  pedidos: ['periodo', 'de', 'ate', 'loja', 'ver'],
  estoque: ['loja', 'ver', 'nome'],
  contas: ['loja', 'ver'],
};

/** O nome de cada loja como a IA o escolhe. Dois nomes iguais ganham o número, para não se confundirem. */
export function nomesDasLojas(lojas: readonly Loja[]): Map<string, Loja> {
  const nomes = new Map<string, Loja>();
  for (const l of lojas) {
    const nome = limpo(l.nome) || 'Loja';
    let escrito = nome;
    for (let n = 2; nomes.has(escrito); n++) escrito = `${nome} (${n})`;
    nomes.set(escrito, l);
  }
  return nomes;
}

// ── o que ela vê da porta ──

const LE = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const DO_PERIODO = {
  periodo: { type: 'string', enum: [...PERIODOS], description: 'Um período pronto. Sem ele e sem `de` e `ate`, vale hoje.' },
  de: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: `O primeiro dia, AAAA-MM-DD. Vai junto com \`ate\`, no lugar de \`periodo\`. Até ${DIAS_NO_MAXIMO} dias por consulta, até hoje.` },
  ate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'O último dia, AAAA-MM-DD, contado.' },
};
const DESCRICAO: Record<Assunto, string> = {
  vendas: 'O valor vendido num período, em reais, sem a gorjeta: por canal, por dia ou por loja. A venda do iFood nunca entra, e a resposta diz o que ficou de fora.',
  pedidos: 'Quantos pedidos num período, quantos em cada hora, ou o que mais saiu. Sem nome de cliente. Os pedidos do iFood nunca entram.',
  estoque: 'O que está abaixo do mínimo, ou o saldo dos produtos do estoque (todos, ou os que têm um texto no nome).',
  contas: 'As contas a pagar em aberto: valor, vencimento e situação. O nome de quem recebe não sai.',
};

/** As consultas que esta ligação tem agora, sempre na mesma ordem. */
export function catalogo(alcance: Alcance): Record<string, unknown>[] {
  const lojas = [...nomesDasLojas(alcance.lojas).keys()];
  const loja = lojas.length > 1 ? { loja: { type: 'string', enum: lojas, description: 'Uma loja. Sem ela, todas as que esta ligação vê.' } } : {};
  const campos: Record<Assunto, Record<string, unknown>> = {
    vendas: { ...DO_PERIODO, ...loja, por: { type: 'string', enum: [...POR], description: 'Como separar. Sem ele, por canal.' } },
    pedidos: { ...DO_PERIODO, ...loja, ver: { type: 'string', enum: [...VER_PEDIDOS], description: 'Sem ele, quantos.' } },
    estoque: { ...loja, ver: { type: 'string', enum: [...VER_ESTOQUE], description: 'Sem ele, o que está abaixo do mínimo.' }, nome: { type: 'string', minLength: 2, maxLength: 60, description: 'Só com `ver: saldo`: um pedaço do nome do produto.' } },
    contas: { ...loja, ver: { type: 'string', enum: [...VER_CONTAS], description: 'Sem ele, os próximos 7 dias.' } },
  };
  return ASSUNTOS.filter((a) => alcance.assuntos.includes(a)).map((a) => ({
    name: a,
    title: PODE[a].nome,
    description: DESCRICAO[a],
    inputSchema: { type: 'object', properties: campos[a], additionalProperties: false },
    annotations: { title: PODE[a].nome, ...LE },
    // Como o ChatGPT quer ler que esta consulta pede a autorização (https://developers.openai.com/apps-sdk/build/auth).
    _meta: { securitySchemes: [{ type: 'oauth2', scopes: ['consultar'] }] },
  }));
}

// ── o que ela pediu ──

/**
 * Por que uma consulta ou um campo que não existe foi recusado. Só escolhe a FRASE da recusa — quem recusa é a lista fechada, com ou sem isto —, e
 * lê só o nome que ela inventou, nunca um texto. Os nomes chegam como identificador, em português ou em inglês.
 */
const PEDE: readonly [Motivo, RegExp][] = [
  // Só a forma de quem manda fazer: "contas_a_pagar", "pedidos_cancelados" e "ultima_atualizacao" são nome de leitura, e não caem aqui.
  [
    'mudar',
    /(^|_)((mud|alter|edit|atualiz|cri|cadastr|apag|cancel|aprov|envi|mand|paus|lanc|troc|fech|desativ|ativ)(ar|a|e)|(exclu|abr)(ir|i|a)|(remov)(er|a|e)|troque|pague|(?<!(^|_)(a|para)_)pagar|update|create|delete|remove|pay|approve|send|write|cancel|edit|change)(_|$)|^set_/,
  ],
  ['cliente', /(^|_)(clientes?|telefones?|celular(es)?|cpf|enderecos?|customers?|phones?|address(es)?|contatos?|contacts?)(_|$)/],
  ['texto', /(^|_)(avaliac(ao|oes)|comentarios?|observac(ao|oes)|recados?|mensage(m|ns)|reviews?|comments?|notes?|emails?|messages?)(_|$)/],
];
export function porQueNaoExiste(nome: string, senao: Motivo): Motivo {
  const n = nome
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 80);
  return PEDE.find(([, r]) => r.test(n))?.[0] ?? senao;
}

const nega = (motivo: Motivo) => ({ motivo });
const daLista = <T extends string>(v: unknown, lista: readonly T[], padrao: T): T | null => (v === undefined ? padrao : (lista.find((x) => x === v) ?? null));

/** O pedido lido, ou o motivo de não responder. A ordem é a do que a pessoa precisa saber primeiro: a consulta existe? ela pode? o que veio serve? */
export function lerConsulta(ferramenta: string, argumentos: Record<string, unknown>, alcance: Alcance, hoje: string): Consulta | { motivo: Motivo } {
  const assunto = ASSUNTOS.find((a) => a === ferramenta);
  if (!assunto) return nega(porQueNaoExiste(ferramenta, 'nao_existe'));
  if (!alcance.assuntos.includes(assunto)) return nega('assunto');
  const amais = Object.keys(argumentos).find((k) => !CAMPOS[assunto].includes(k));
  if (amais !== undefined) return nega(porQueNaoExiste(amais, 'pedido'));

  let loja: Loja | null = alcance.lojas.length === 1 ? alcance.lojas[0] : null;
  if (argumentos.loja !== undefined) {
    if (typeof argumentos.loja !== 'string') return nega('pedido');
    // A que existe e ela não vê, e a que não existe, respondem igual.
    const pedida = nomesDasLojas(alcance.lojas).get(argumentos.loja);
    if (!pedida) return nega('loja');
    loja = pedida;
  }

  if (assunto === 'estoque') {
    const ver = daLista(argumentos.ver, VER_ESTOQUE, argumentos.nome === undefined ? 'abaixo_do_minimo' : 'saldo');
    if (!ver) return nega('pedido');
    if (argumentos.nome === undefined) return { assunto, loja, ver, nome: null };
    const nome = typeof argumentos.nome === 'string' ? argumentos.nome.replace(/\s+/g, ' ').trim() : '';
    return ver === 'saldo' && nome.length >= 2 && nome.length <= 60 ? { assunto, loja, ver, nome } : nega('pedido');
  }
  if (assunto === 'contas') {
    const ver = daLista(argumentos.ver, VER_CONTAS, 'proximos_7_dias');
    return ver ? { assunto, loja, ver } : nega('pedido');
  }

  const dias = lerPeriodo(argumentos, hoje);
  if ('motivo' in dias) return dias;
  if (assunto === 'vendas') {
    const por = daLista(argumentos.por, POR, 'canal');
    return por ? { assunto, loja, ...dias, por } : nega('pedido');
  }
  const ver = daLista(argumentos.ver, VER_PEDIDOS, 'quantos');
  return ver ? { assunto, loja, ...dias, ver } : nega('pedido');
}

function lerPeriodo(a: Record<string, unknown>, hoje: string): { de: string; ate: string } | { motivo: Motivo } {
  if (a.de === undefined && a.ate === undefined) {
    const p = daLista(a.periodo, PERIODOS, 'hoje');
    return p ? periodoPronto(p, hoje) : nega('pedido');
  }
  if (a.periodo !== undefined || !ehDia(a.de) || !ehDia(a.ate)) return nega('pedido');
  const dias = Math.round((Date.parse(`${a.ate}T12:00:00Z`) - Date.parse(`${a.de}T12:00:00Z`)) / 86_400_000) + 1;
  return dias >= 1 && dias <= DIAS_NO_MAXIMO && a.ate <= hoje ? { de: a.de, ate: a.ate } : nega('periodo');
}
/** Um dia que existe no calendário: 30/02 não passa. */
const ehDia = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && somarDias(v, 0) === v;

export function periodoPronto(p: (typeof PERIODOS)[number], hoje: string): { de: string; ate: string } {
  if (p === 'hoje') return { de: hoje, ate: hoje };
  if (p === 'ontem') return { de: somarDias(hoje, -1), ate: somarDias(hoje, -1) };
  if (p === 'ultimos_7_dias') return { de: somarDias(hoje, -6), ate: hoje };
  // A semana começa na segunda.
  if (p === 'esta_semana') return { de: somarDias(hoje, -((diaDaSemanaDe(hoje) + 6) % 7)), ate: hoje };
  const primeiro = `${hoje.slice(0, 7)}-01`;
  if (p === 'este_mes') return { de: primeiro, ate: hoje };
  const fim = somarDias(primeiro, -1);
  return { de: `${fim.slice(0, 7)}-01`, ate: fim };
}

// ── o que sai ──

/**
 * Um nome do cadastro (produto, insumo, loja) numa linha só, sem endereço de página e sem os sinais que montam comando ou marcação, cortado em 60
 * letras. O nome é dado da loja; o que alguém escrever nele não pode virar página, lista ou ordem na conversa da IA.
 */
export function limpo(nome: unknown): string {
  const t = String(nome ?? '')
    .normalize('NFC')
    .replace(/(https?:\/\/|www\.)\S*/gi, ' ')
    .replace(/[\p{C}<>{}[\]`|\\*_#]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > 60 ? `${t.slice(0, 59).trimEnd()}…` : t;
}

/**
 * A conta que é pagamento da equipe: salário e dado da equipe não saem por ligação nenhuma, nem só o valor com o dia. A conta a pagar é texto livre, e
 * quem diz é o nome ou a categoria dela. O que escapar daqui sai como qualquer conta: valor e vencimento, sem o nome.
 */
const DA_EQUIPE =
  /\b(salarios?|holerites?|contracheques?|ferias|rescis(ao|oes)|pro ?labore|diaristas?|free ?lancers?|gorjetas?|horas? extras?|decimo terceiro|13o? salario|vales? transportes?|intermitentes?|fgts|folha (de|do|da) (pagamento|pessoal|salarios?|funcionarios?|equipe|mes))\b|^(folha|pessoal|diarias?|funcionarios?|equipe|13o?)$|\b(diarias?|adiantamentos?|vales?|pagamento|despesas?|gastos?) (de|do|da|dos|das|com|ao?|aos?) (entregador(es)?|motoboys?|funcionari[oa]s?|colaborador(es)?|garcom|garcons|equipe|pessoal|cozinheir[oa]s?|atendentes?|salario)\b/;
export const ehDaEquipe = (descricao: unknown, categoria: unknown): boolean => [descricao, categoria].some((t) => DA_EQUIPE.test(normalizarNome(t)));

/** Os campos de cada resposta. O que não está aqui não sai: a resposta que trouxer outro é barrada antes de ir. */
export const SAI: Record<Assunto, readonly string[]> = {
  vendas: ['de', 'ate', 'loja', 'por', 'linhas[].nome', 'linhas[].reais', 'linhas[].vendas', 'total_reais', 'total_vendas', 'ficou_de_fora[]'],
  pedidos: ['de', 'ate', 'loja', 'ver', 'linhas[].nome', 'linhas[].pedidos', 'linhas[].quantidade', 'total_pedidos', 'ha_mais', 'ficou_de_fora[]'],
  estoque: ['loja', 'ver', 'linhas[].nome', 'linhas[].loja', 'linhas[].saldo', 'linhas[].minimo', 'linhas[].unidade', 'quantos', 'ha_mais', 'ficou_de_fora[]'],
  contas: ['loja', 'ver', 'linhas[].reais', 'linhas[].vence_em', 'linhas[].situacao', 'linhas[].loja', 'total_reais', 'quantas', 'ha_mais', 'ficou_de_fora[]'],
};
export class CampoQueNaoSai extends Error {
  constructor(campo: string) {
    super(`a resposta tinha um campo fora da lista: ${campo}`);
  }
}
export function conferirSaida(assunto: Assunto, dados: Record<string, unknown>): void {
  const pode = new Set(SAI[assunto]);
  const ver = (v: unknown, caminho: string): void => {
    if (Array.isArray(v)) return v.forEach((x) => ver(x, `${caminho}[]`));
    if (v && typeof v === 'object') return Object.entries(v).forEach(([k, x]) => ver(x, caminho ? `${caminho}.${k}` : k));
    if (!pode.has(caminho)) throw new CampoQueNaoSai(caminho);
  };
  ver(dados, '');
}

/** O que ficou de fora, na ordem da tela, sem repetir. */
export const foraEmOrdem = (quais: Iterable<DeFora>): DeFora[] => {
  const s = new Set(quais);
  return (Object.keys(FORA) as DeFora[]).filter((k) => s.has(k));
};
/** "A venda do iFood" etc. */
export const deFora = (quais: Iterable<DeFora>): string[] => foraEmOrdem(quais).map((k) => FORA[k]);
