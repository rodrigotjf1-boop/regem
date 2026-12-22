// A CONVERSA DA ESCALA (fase E4 de `docs/plano-escala-pela-conversa.md`; EC-1, EC-4 e EC-10; protótipo
// `mockups/regem-escala-pela-conversa.html`, aba "Montar pela conversa").
//
// A IA só ENTENDE a frase e escreve regras nos 12 tipos fechados de `regras-da-loja.ts`. Quem confere cada campo é o Regem
// (`lerRegraDaLoja`), quem guarda é a pessoa (o toque em "Está certo") e quem monta é o montador. Aqui, tudo puro (sem banco e
// sem rede): o que vai para a IA, o formato fechado da resposta e a leitura dela.
//
//  • A IA vê códigos curtos (P1, F2, T1, R3), nunca o id do banco: um código que não existe não vira regra (V130).
//  • Todos os campos do formato são obrigatórios, com o vazio quando não valem (V134): "não disse" é o vazio, nunca um palpite.
//  • A frase guardada ao lado da regra tem de estar no que a pessoa escreveu; se não estiver, fica sem frase.
//  • A resposta nunca diz que algo já foi guardado, montado ou publicado (V110): se disser, o Regem troca o texto. Os códigos
//    curtos também não aparecem para a pessoa: o de quem está no cadastro vira o nome, o de cartão e de regra sai.
import { isDeepStrictEqual } from 'node:util';
import { somarDias } from './data';
import { ehDia, segundaDaSemana } from './regras-escala';
import {
  forcaDoTipo,
  lerRegraDaLoja,
  MAX_DIAS_DA_CONFERENCIA,
  MAX_LETRAS_DA_FRASE,
  NOMES_DOS_TIPOS,
  REGRAS_DA_LEI,
  resumoDaRegra,
  TIPOS_DE_REGRA_DA_LOJA,
  type ForcaDaRegra,
  type IdsDaLoja,
  type NomesDaLoja,
  type ParamsDaRegra,
  type TipoDeRegraDaLoja,
} from './regras-da-loja';
import { semMarcas } from './texto-de-fora';

/** O tamanho de uma mensagem da pessoa. */
export const MAX_LETRAS_DA_MENSAGEM = 1_500;
/** O tamanho de uma fala de antes: a do Regem leva os cartões dela, com o código de cada um. */
export const MAX_LETRAS_DA_FALA = 3_000;
/** Quantas falas de antes vão junto (as últimas), para a conversa seguir o assunto. */
export const MAX_FALAS = 12;
/** Mensagens por dia em cada loja: o teto do gasto, reservado antes de chamar a IA (V98, V129). */
export const MENSAGENS_POR_DIA = 60;
/** Regras aceitas numa resposta e num "Está certo". */
export const MAX_REGRAS_DE_UMA_VEZ = 30;
/** O raciocínio do modelo conta no teto de saída (ERR-593): folga para 10 regras com o raciocínio. */
export const SAIDA_DA_CONVERSA = { maxTokens: 8_000, esforco: 'medium' } as const;
/** O prazo da primeira leitura e o TOTAL, com a segunda dentro dele (V106). */
export const PRAZO_DA_LEITURA_MS = 25_000;
export const PRAZO_TOTAL_MS = 50_000;

export type CadastroDaConversa = {
  loja: string;
  /** O dia da loja. */
  hoje: string;
  /** O período que a tela mostra agora (o que vai ser montado). */
  periodo: { de: string; ate: string } | null;
  pessoas: { id: string; nome: string; funcao: string | null }[];
  funcoes: { id: string; nome: string }[];
  turnos: { id: string; nome: string; horaInicio: string; horaFim: string; pausa: string | null }[];
  regras: { id: string; versao: string; tipo: TipoDeRegraDaLoja; params: ParamsDaRegra; forca: ForcaDaRegra; valeDe: string | null; valeAte: string | null; resumo: string }[];
};

export type FalaDaConversa = { de: 'eu' | 'regem'; texto: string };

// ───────────────────────────── o que vai para a IA ─────────────────────────────

const SIGLAS_DOS_DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'] as const;
const TIPOS_DE_ESCALA_DA_IA = ['5x2', '6x1', '5x1', '4x3', '12x36'] as const;
const O_QUE = ['folgou', 'trabalhou', 'ferias', 'afastamento', 'folgar_em', 'evitar_domingos_de_folga_seguidos', 'folga', 'trabalho'] as const;

/** As instruções fixas (não mudam de loja para loja). */
export const INSTRUCOES_DA_CONVERSA = [
  'Você ajuda a pessoa que manda numa loja a dizer as regras da escala de trabalho. Você lê a mensagem e escreve as regras no formato pedido. Quem confere cada regra é ela, num cartão na tela; quem monta a escala é o Regem, depois.',
  '',
  'O QUE VOCÊ NÃO FAZ',
  '- Você não guarda regra, não monta, não publica e não avisa ninguém. Nunca diga que fez isso. Diga "entendi assim" e deixe a pessoa conferir.',
  '- Não invente nome, função, turno, data nem regra. Use só os códigos do cadastro (P, F, T, R). Se a pessoa citar alguém ou um horário que não está no cadastro, não crie a regra: diga o que falta em "pergunta".',
  '- Não escreva regra que a lei já garante (a lista "A LEI JÁ VALE"). Se a pessoa disser uma delas, diga em "resposta" que já vale. Se ela pedir algo contra a lei, não crie a regra e diga qual ponto da lei impede.',
  '- Não repita regra que já vale na loja (a lista "REGRAS QUE JÁ VALEM"). Se a frase nova troca uma delas, ponha o código da antiga em "deixa_de_valer" e escreva a nova em "regras".',
  '- Nas suas falas de antes, cada cartão tem um código C. O que diz "ainda não guardado" espera a pessoa: não o escreva de novo. Se ela corrigir um cartão desses, ponha o código dele em "deixa_de_valer" e escreva a regra certa em "regras"; se ela desistir dele, só o código.',
  '',
  'OS TIPOS DE REGRA (use só estes; os campos que não são do tipo ficam vazios: "" ou [] ou 0)',
  '- horario: as funções trabalham num turno do cadastro. Campos: funcoes, turno.',
  '- tipo_escala: 5x2, 6x1, 5x1, 4x3 ou 12x36. Campos: pessoas, tipo_de_escala.',
  '- folga_dias_proibidos: dias da semana em que ninguém folga ("sexta e sábado ninguém folga"). Campos: pessoas, dias.',
  '- folga_domingo_emenda: quem folga no domingo folga também na segunda seguinte. Campos: pessoas.',
  '- domingo_rodizio: cada pessoa folga num domingo a cada N semanas. Campos: pessoas, quantidade (as semanas, de 2 a 6), de (a partir de quando, se ela disse).',
  '- nunca_juntas: duas ou mais pessoas que nunca folgam no mesmo dia (o_que "folga") ou nunca trabalham no mesmo dia (o_que "trabalho"). Campos: pessoas (2 ou mais), o_que.',
  '- minimo_do_dia: pelo menos N pessoas de um grupo de funções em cada dia ("sempre 2 na cozinha"). Campos: funcoes (todas as que contam para o grupo), quantidade, dias (os 7 se ela não disse), nome (o nome do grupo, como "Cozinha").',
  '- quem_cobre: uma função conta como outra ("a chapeira serve de auxiliar"). Campos: cobre, coberta, quantidade (a partir de quantas da que cobre no dia; 1 = sempre; 2 = quando houver mais de uma).',
  '- pausas: no máximo N pessoas do grupo em pausa ao mesmo tempo. Campos: funcoes, quantidade.',
  '- dia_fechado: a loja não abre. Campos: de, ate (igual a "de" ou vazio quando é um dia só).',
  '- fato: o que já aconteceu ou já foi combinado com UMA pessoa. Campos: pessoas (uma), o_que ("folgou", "trabalhou", "ferias" ou "afastamento"), de, ate.',
  '- preferencia: o que UMA pessoa prefere. Campos: pessoas (uma), o_que ("folgar_em" com dias, ou "evitar_domingos_de_folga_seguidos").',
  '',
  'COMO PREENCHER',
  '- pessoas: os códigos P, ou ["todas"] quando vale para todo mundo. Duas pessoas com o mesmo nome no cadastro: pergunte qual.',
  '- forca: "obrigatoria" quando ela diz sempre, nunca, todo dia, não pode, tem que. "preferencia" quando diz de preferência, se der, evitar, prefere, seria bom. Se não der para saber e isso mudar a escala, pergunte.',
  '- vale_de e vale_ate: só quando ela disser um prazo ("a partir de janeiro", "só neste mês"). Vazio = sempre.',
  '- datas: AAAA-MM-DD. Confira o dia da semana no CALENDÁRIO. Data sem ano: a próxima que ainda não passou, menos no fato do que já aconteceu, que é a última que passou.',
  '- frase: o pedaço da mensagem que deu a regra, copiado como ela escreveu. Nunca copie motivo de saúde.',
  '- sugestao: true só quando a ideia é sua e ela ainda não pediu. No máximo uma sugestão por resposta, e só se ajuda a escala a dar certo. Nos outros casos, false.',
  '- periodo: quando ela disser o período a montar ("monta fevereiro"), o primeiro e o último dia. Senão, os dois vazios.',
  '- fora: os códigos de quem ela pediu para não entrar nesta montagem. Férias e afastamento não vão aqui: são "fato".',
  '- pergunta: UMA pergunta curta quando falta algo para a regra ficar certa. Senão, vazio. As regras que você entendeu vão mesmo assim.',
  '- resposta e pergunta: use os nomes, nunca os códigos (P, F, T, R, C), que a pessoa não vê.',
  '- resposta: uma ou duas frases curtas, em português do Brasil, sem repetir as regras uma a uma (os cartões já mostram). Se ela perguntou algo que não é regra da escala, diga que aqui você só cuida das regras da escala.',
].join('\n');

const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** As semanas em volta de hoje, com a segunda e o domingo de cada uma: a IA não calcula dia da semana de cabeça. */
export function calendarioDaConversa(hoje: string, ate: string | null): string {
  const fim = ate && ate > somarDias(hoje, 70) ? somarDias(hoje, 180) < ate ? somarDias(hoje, 180) : ate : somarDias(hoje, 70);
  const saida: string[] = [];
  for (let s = somarDias(segundaDaSemana(hoje), -14), i = 0; s <= fim && i < 40; s = somarDias(s, 7), i++) saida.push(`seg ${s} a dom ${somarDias(s, 6)}`);
  return saida.join('\n');
}

/** O cadastro da loja em códigos curtos. Só o que a regra usa: nada de documento, salário, sexo ou telefone. */
export function contextoDaConversa(c: CadastroDaConversa): string {
  const linha = (t: string, max = 120) => semMarcas(t, max);
  const diaDeHoje = SIGLAS_DOS_DIAS[new Date(`${c.hoje}T12:00:00Z`).getUTCDay()];
  return [
    `LOJA: ${linha(c.loja)}`,
    `HOJE: ${diaDeHoje} ${c.hoje}. A escala se monta de amanhã (${somarDias(c.hoje, 1)}) em diante, até ${MAX_DIAS_DA_CONFERENCIA} dias de cada vez.`,
    c.periodo ? `PERÍODO NA TELA: ${c.periodo.de} a ${c.periodo.ate}` : 'PERÍODO NA TELA: ainda não escolhido',
    '',
    'PESSOAS',
    ...(c.pessoas.length ? c.pessoas.map((p, i) => `P${i + 1} ${linha(p.nome, 80)}${p.funcao ? ` · ${linha(p.funcao, 60)}` : ''}`) : ['(nenhuma)']),
    '',
    'FUNÇÕES',
    ...(c.funcoes.length ? c.funcoes.map((f, i) => `F${i + 1} ${linha(f.nome, 60)}`) : ['(nenhuma)']),
    '',
    'TURNOS',
    ...(c.turnos.length ? c.turnos.map((t, i) => `T${i + 1} ${linha(t.nome, 60)} · ${t.horaInicio} às ${t.horaFim}${t.pausa ? ` · pausa ${t.pausa}` : ''}`) : ['(nenhum)']),
    '',
    'REGRAS QUE JÁ VALEM',
    ...(c.regras.length
      ? c.regras.map((r, i) => `R${i + 1} ${NOMES_DOS_TIPOS[r.tipo]}: ${linha(r.resumo, 300)} · ${r.forca === 'preferencia' ? 'preferência' : 'obrigatória'}${prazo(r.valeDe, r.valeAte)}`)
      : ['(nenhuma)']),
    '',
    'A LEI JÁ VALE',
    ...REGRAS_DA_LEI.map((x) => `- ${x}`),
    '',
    'CALENDÁRIO',
    calendarioDaConversa(c.hoje, c.periodo?.ate ?? null),
  ].join('\n');
}

function prazo(de: string | null, ate: string | null): string {
  if (de && ate) return ` · de ${br(de)} a ${br(ate)}`;
  if (de) return ` · a partir de ${br(de)}`;
  if (ate) return ` · até ${br(ate)}`;
  return '';
}

const texto = { type: 'string' } as const;
const textos = { type: 'array', items: { type: 'string' } } as const;

/** O formato fechado da resposta (JSON Schema): todos os campos vêm sempre. */
export const FORMATO_DA_CONVERSA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['resposta', 'pergunta', 'periodo', 'fora', 'deixa_de_valer', 'regras'],
  properties: {
    resposta: texto,
    pergunta: texto,
    periodo: { type: 'object', additionalProperties: false, required: ['de', 'ate'], properties: { de: texto, ate: texto } },
    fora: textos,
    deixa_de_valer: textos,
    regras: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['tipo', 'pessoas', 'funcoes', 'turno', 'tipo_de_escala', 'dias', 'quantidade', 'cobre', 'coberta', 'o_que', 'de', 'ate', 'nome', 'forca', 'vale_de', 'vale_ate', 'frase', 'sugestao'],
        properties: {
          tipo: { type: 'string', enum: [...TIPOS_DE_REGRA_DA_LOJA] },
          pessoas: textos,
          funcoes: textos,
          turno: texto,
          tipo_de_escala: { type: 'string', enum: ['', ...TIPOS_DE_ESCALA_DA_IA] },
          dias: { type: 'array', items: { type: 'string', enum: [...SIGLAS_DOS_DIAS] } },
          quantidade: { type: 'integer' },
          cobre: texto,
          coberta: texto,
          o_que: { type: 'string', enum: ['', ...O_QUE] },
          de: texto,
          ate: texto,
          nome: texto,
          forca: { type: 'string', enum: ['obrigatoria', 'preferencia'] },
          vale_de: texto,
          vale_ate: texto,
          frase: texto,
          sugestao: { type: 'boolean' },
        },
      },
    },
  },
};

/** As falas no formato da IA: começa pela pessoa, sem duas seguidas do mesmo lado, e a mensagem de agora por último. */
export function mensagensDaConversa(antes: FalaDaConversa[], agora: string): Array<{ role: 'user' | 'assistant'; content: string }> {
  const saida: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const f of [...antes.slice(-MAX_FALAS), { de: 'eu' as const, texto: agora }]) {
    const role = f.de === 'eu' ? ('user' as const) : ('assistant' as const);
    const t = String(f.texto ?? '').trim();
    if (!t || (!saida.length && role === 'assistant')) continue;
    const ultima = saida[saida.length - 1];
    if (ultima?.role === role) ultima.content += `\n${t}`;
    else saida.push({ role, content: t });
  }
  return saida;
}

// ───────────────────────────── a leitura da resposta ─────────────────────────────

export type PropostaDeRegra = {
  tipo: TipoDeRegraDaLoja;
  nomeDoTipo: string;
  params: ParamsDaRegra;
  resumo: string;
  forca: ForcaDaRegra;
  /** O tipo em que não se escolhe a força (o fato, o dia fechado e a preferência). */
  forcaFixa: boolean;
  valeDe: string | null;
  valeAte: string | null;
  frase: string | null;
  origem: 'conversa' | 'sugestao';
  /** Já há uma igual valendo na loja: o cartão diz, e ela não entra de novo. */
  jaVale: boolean;
};

export type LeituraDaConversa = {
  resposta: string;
  pergunta: string | null;
  periodo: { de: string; ate: string } | null;
  /** Quem a pessoa pediu para não entrar nesta montagem. */
  semEstas: { id: string; nome: string }[];
  propostas: PropostaDeRegra[];
  /** As regras que deixam de valer (o "Está certo" pausa; nada é apagado), com a versão lida. */
  deixamDeValer: { id: string; versao: string; nomeDoTipo: string; resumo: string }[];
  /** Os cartões da conversa, ainda não guardados, que a pessoa corrigiu ou dispensou (os códigos C, que são da tela). */
  cartoesQueSaem: string[];
  /** O que a IA escreveu e o Regem não aceitou, com o motivo. */
  naoVirouRegra: { frase: string | null; motivo: string }[];
};

/** Os campos na mesma ordem e as listas ordenadas: duas regras iguais escritas em ordem diferente são a mesma. */
function canonico(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonico).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .filter(([, x]) => x !== null && x !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, x]) => [k, canonico(x)]),
    );
  return v;
}

type ParaComparar = { tipo: string; params: unknown; forca: string; valeDe: string | null; valeAte: string | null };
/** A mesma regra: o tipo, os campos, a força e o prazo iguais (a frase e a origem não contam). */
export function mesmaRegra(a: ParaComparar, b: ParaComparar): boolean {
  return (
    a.tipo === b.tipo &&
    a.forca === b.forca &&
    (a.valeDe ?? null) === (b.valeDe ?? null) &&
    (a.valeAte ?? null) === (b.valeAte ?? null) &&
    isDeepStrictEqual(canonico(a.params), canonico(b.params))
  );
}

const plano = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** A frase só vale se a pessoa a escreveu (as letras, sem acento nem pontuação). */
function fraseDaPessoa(frase: unknown, falas: string[]): string | null {
  const f = String(frase ?? '').replace(/\s+/g, ' ').trim().replace(/^["'“”]+|["'“”]+$/g, '').trim();
  if (!f || f.length > MAX_LETRAS_DA_FRASE) return null;
  const alvo = plano(f);
  return alvo && falas.some((x) => ` ${plano(x)} `.includes(` ${alvo} `)) ? f : null;
}

// O que a IA não pode afirmar: ela só escreve o cartão.
const PROMESSA = /(^|[^a-záéíóúâêôãõç])(guardei|salvei|gravei|publiquei|montei|criei|apliquei|ativei|pausei|exclu[ií]|apaguei|avisei|registrei|anotei|est[aá] (salv[ao]|guardad[ao]|publicad[ao]|valendo))(?![a-záéíóúâêôãõç])/i;

/** Os códigos que só a IA vê: P, F e T viram o nome; C e R (o cartão, a regra) saem da frase. */
function semCodigos(t: string, nomes: Map<string, string>): string {
  return t
    .replace(/(?<![A-Za-zÀ-ú0-9])([PFT]\d{1,3})(?![A-Za-zÀ-ú0-9])/g, (x) => nomes.get(x) ?? x)
    .replace(/\s*\((?:[CR]\d{1,3}(?:,\s*|\s+e\s+)?)+\)/g, '')
    .replace(/\s+[CR]\d{1,3}(?![A-Za-zÀ-ú0-9])/g, '');
}

function limparResposta(v: unknown, temCartao: boolean, nomes: Map<string, string>): string {
  const t = semMarcas(semCodigos(String(v ?? '').replace(/\*+/g, ''), nomes), 600);
  if (!t || PROMESSA.test(t)) return temCartao ? 'Entendi assim. Confira antes de valer.' : 'Ainda não mudei nada. Diga a regra do seu jeito.';
  return t;
}

const listaDe = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const semNada = (v: unknown): string => String(v ?? '').trim();

class NaoVirou extends Error {}

type Codigos = { pessoas: Map<string, string>; funcoes: Map<string, string>; turnos: Map<string, string> };

function doCodigo(v: unknown, mapa: Map<string, string>, oQue: string): string {
  const id = mapa.get(semNada(v).toUpperCase());
  if (!id) throw new NaoVirou(`${oQue} não está no cadastro desta loja.`);
  return id;
}

/** Os campos do tipo, com os ids no lugar dos códigos. Uma regra de uma pessoa só, dita para duas, vira duas. */
function paramsDaIa(tipo: TipoDeRegraDaLoja, r: Record<string, unknown>, c: Codigos): Record<string, unknown>[] {
  const pessoas = () => listaDe(r.pessoas).map((x) => doCodigo(x, c.pessoas, 'A pessoa citada'));
  const escopo = (): 'todas' | string[] => {
    const p = listaDe(r.pessoas).map((x) => semNada(x).toLowerCase());
    if (p.includes('todas') || p.includes('todos')) return 'todas';
    if (!p.length) throw new NaoVirou('Faltou dizer para quem a regra vale.');
    return pessoas();
  };
  const funcoes = () => listaDe(r.funcoes).map((x) => doCodigo(x, c.funcoes, 'A função citada'));
  const dias = () => listaDe(r.dias).map((x) => SIGLAS_DOS_DIAS.indexOf(semNada(x).toLowerCase() as (typeof SIGLAS_DOS_DIAS)[number]));
  const n = Number(r.quantidade);
  switch (tipo) {
    case 'horario':
      return [{ funcaoIds: funcoes(), turnoId: doCodigo(r.turno, c.turnos, 'O turno com esse horário') }];
    case 'tipo_escala':
      return [{ pessoas: escopo(), tipo: semNada(r.tipo_de_escala) }];
    case 'folga_dias_proibidos':
      return [{ pessoas: escopo(), dias: dias() }];
    case 'folga_domingo_emenda':
      return [{ pessoas: escopo() }];
    case 'domingo_rodizio':
      return [{ pessoas: escopo(), aCadaSemanas: n, desde: semNada(r.de) || null }];
    case 'nunca_juntas':
      return [{ pessoas: pessoas(), quando: semNada(r.o_que) === 'trabalho' ? 'trabalho' : 'folga' }];
    case 'minimo_do_dia': {
      const d = dias();
      return [{ funcaoIds: funcoes(), quantidade: n, dias: d.length ? d : [0, 1, 2, 3, 4, 5, 6], nome: semNada(r.nome).slice(0, 40) || null }];
    }
    case 'quem_cobre':
      return [{ cobre: doCodigo(r.cobre, c.funcoes, 'A função que cobre'), coberta: doCodigo(r.coberta, c.funcoes, 'A função coberta'), aPartirDe: n > 0 ? n : 2 }];
    case 'pausas':
      return [{ funcaoIds: funcoes(), maximo: n }];
    case 'dia_fechado':
      return [{ de: semNada(r.de), ate: semNada(r.ate) || null }];
    case 'fato':
    case 'preferencia': {
      const quem = pessoas();
      if (!quem.length) throw new NaoVirou('Faltou dizer de quem é.');
      const oQue = semNada(r.o_que);
      return quem.map((colaboradorId) =>
        tipo === 'fato' ? { colaboradorId, de: semNada(r.de), ate: semNada(r.ate) || null, oQue } : { colaboradorId, oQue, dias: oQue === 'folgar_em' ? dias() : [] },
      );
    }
  }
}

/** O JSON da resposta; o que não é o formato combinado devolve null (quem chama tenta o outro modelo ou avisa). */
export function jsonDaResposta(t: string): Record<string, unknown> | null {
  const s = String(t ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v.regras) && typeof v.resposta === 'string' ? v : null;
  } catch {
    return null;
  }
}

/** Lê o que a IA devolveu e confere tudo contra o cadastro. `falas`: o que a pessoa escreveu (a frase só sai daí). */
export function lerConversa(bruto: Record<string, unknown>, c: CadastroDaConversa, falas: string[]): LeituraDaConversa {
  const codigos: Codigos = {
    pessoas: new Map(c.pessoas.map((p, i) => [`P${i + 1}`, p.id])),
    funcoes: new Map(c.funcoes.map((f, i) => [`F${i + 1}`, f.id])),
    turnos: new Map(c.turnos.map((t, i) => [`T${i + 1}`, t.id])),
  };
  const ids: IdsDaLoja = { pessoas: new Set(c.pessoas.map((p) => p.id)), funcoes: new Set(c.funcoes.map((f) => f.id)), turnos: new Set(c.turnos.map((t) => t.id)) };
  const nomes: NomesDaLoja = {
    pessoas: new Map(c.pessoas.map((p) => [p.id, p.nome])),
    funcoes: new Map(c.funcoes.map((f) => [f.id, f.nome])),
    turnos: new Map(c.turnos.map((t) => [t.id, { nome: t.nome, horaInicio: t.horaInicio, horaFim: t.horaFim }])),
  };
  const naoVirouRegra: LeituraDaConversa['naoVirouRegra'] = [];
  const propostas: PropostaDeRegra[] = [];
  const amanha = somarDias(c.hoje, 1);

  // O que deixa de valer: só código que existe, com a versão lida agora.
  const tirar = new Set<number>();
  const cartoesQueSaem = new Set<string>();
  for (const x of listaDe(bruto.deixa_de_valer)) {
    const cartao = semNada(x).toUpperCase();
    if (/^C\d{1,3}$/.test(cartao)) cartoesQueSaem.add(cartao);
    const n = /^R(\d{1,3})$/i.exec(semNada(x));
    const i = n ? Number(n[1]) - 1 : -1;
    if (c.regras[i]) tirar.add(i);
  }

  for (const x of listaDe(bruto.regras).slice(0, MAX_REGRAS_DE_UMA_VEZ)) {
    const r = (x ?? {}) as Record<string, unknown>;
    const frase = fraseDaPessoa(r.frase, falas);
    try {
      const tipo = semNada(r.tipo) as TipoDeRegraDaLoja;
      if (!TIPOS_DE_REGRA_DA_LOJA.includes(tipo)) throw new NaoVirou('O Regem ainda não tem esse tipo de regra.');
      const pedida: ForcaDaRegra = r.forca === 'preferencia' ? 'preferencia' : 'obrigatoria';
      const forca = forcaDoTipo(tipo, pedida);
      const dataOuNada = (v: unknown, oQue: string): string | null => {
        const s = semNada(v);
        if (!s) return null;
        if (!ehDia(s)) throw new NaoVirou(`${oQue}: a data não é um dia do calendário.`);
        return s;
      };
      // O fato e o dia fechado têm as próprias datas: o prazo da regra não se aplica.
      const comPrazo = tipo !== 'fato' && tipo !== 'dia_fechado';
      const valeDe = comPrazo ? dataOuNada(r.vale_de, 'Vale a partir de') : null;
      const valeAte = comPrazo ? dataOuNada(r.vale_ate, 'Vale até') : null;
      if (valeDe && valeAte && valeAte < valeDe) throw new NaoVirou('O fim do prazo vem antes do começo.');
      const sugestao = r.sugestao === true;
      for (const params of paramsDaIa(tipo, r, codigos)) {
        const lida = lerRegraDaLoja(tipo, params, ids);
        if (!lida.ok) throw new NaoVirou(lida.motivo);
        // O afastamento guarda só o dia: a frase pode trazer o motivo de saúde (LGPD).
        const semFrase = sugestao || (tipo === 'fato' && (params as { oQue?: string }).oQue === 'afastamento');
        const nova: PropostaDeRegra = {
          tipo,
          nomeDoTipo: NOMES_DOS_TIPOS[tipo],
          params: lida.params,
          resumo: resumoDaRegra(tipo, lida.params, nomes),
          forca,
          forcaFixa: forcaDoTipo(tipo, 'obrigatoria') === forcaDoTipo(tipo, 'preferencia'),
          valeDe,
          valeAte,
          frase: semFrase ? null : frase,
          origem: sugestao ? 'sugestao' : 'conversa',
          jaVale: c.regras.some((g, i) => !tirar.has(i) && mesmaRegra(g, { tipo, params: lida.params, forca, valeDe, valeAte })),
        };
        if (!propostas.some((p) => mesmaRegra(p, nova))) propostas.push(nova);
      }
    } catch (e) {
      if (!(e instanceof NaoVirou)) throw e;
      naoVirouRegra.push({ frase, motivo: e.message });
    }
  }

  let periodo: LeituraDaConversa['periodo'] = null;
  const p = (bruto.periodo ?? {}) as Record<string, unknown>;
  const de = semNada(p.de);
  const ate = semNada(p.ate);
  if (de || ate) {
    if (!ehDia(de) || !ehDia(ate) || ate < de) naoVirouRegra.push({ frase: null, motivo: 'O período não ficou claro: escolha o primeiro e o último dia na tela.' });
    else if (ate < amanha) naoVirouRegra.push({ frase: null, motivo: 'Esse período já passou: a montagem começa de amanhã em diante.' });
    else {
      const comeco = de < amanha ? amanha : de;
      if (somarDias(comeco, MAX_DIAS_DA_CONFERENCIA - 1) < ate) naoVirouRegra.push({ frase: null, motivo: `O período passa de ${MAX_DIAS_DA_CONFERENCIA} dias: monte uma parte de cada vez.` });
      else periodo = { de: comeco, ate };
    }
  }

  const semEstas = [...new Set(listaDe(bruto.fora).map((x) => codigos.pessoas.get(semNada(x).toUpperCase())).filter((x): x is string => !!x))].map((id) => ({
    id,
    nome: nomes.pessoas.get(id) as string,
  }));
  // A regra que "deixa de valer" e volta igual não muda nada.
  const deixamDeValer = [...tirar].map((i) => c.regras[i]).filter((r) => !propostas.some((x) => mesmaRegra(r, x)));
  const ficaram = propostas.map((x) => (c.regras.some((r) => mesmaRegra(r, x)) ? { ...x, jaVale: true } : x));
  const nomeDoCodigo = new Map([...c.pessoas.map((x, i) => [`P${i + 1}`, x.nome] as const), ...c.funcoes.map((x, i) => [`F${i + 1}`, x.nome] as const), ...c.turnos.map((x, i) => [`T${i + 1}`, x.nome] as const)]);
  const temCartao = ficaram.length > 0 || deixamDeValer.length > 0 || cartoesQueSaem.size > 0 || !!periodo || semEstas.length > 0;
  return {
    resposta: limparResposta(bruto.resposta, temCartao, nomeDoCodigo),
    pergunta: semMarcas(semCodigos(String(bruto.pergunta ?? '').replace(/\*+/g, ''), nomeDoCodigo), 400) || null,
    periodo,
    semEstas,
    propostas: ficaram,
    deixamDeValer: deixamDeValer.map((r) => ({ id: r.id, versao: r.versao, nomeDoTipo: NOMES_DOS_TIPOS[r.tipo], resumo: r.resumo })),
    cartoesQueSaem: [...cartoesQueSaem],
    naoVirouRegra,
  };
}

/** Vale tentar o outro modelo? O formato quebrou, ou alguma regra que a IA escreveu não passou na conferência. */
export function precisaDeOutraLeitura(l: LeituraDaConversa | null): boolean {
  return !l || l.naoVirouRegra.length > 0;
}
