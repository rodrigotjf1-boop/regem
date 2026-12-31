import { dataNoFuso } from '../../../common/data';
import type { NivelDoMister } from '../mister-agente.regras';
import { areasDe, type Area } from '../mister-areas';
import { textoDaMemoria } from '../mister-memoria';
import { DIAS, type Resposta } from './perfil.conta';
import { porQueNaoCabe, semAcento } from './perfil.recusas';
import { conferirLinha, lerValores, VIVAS_MAX, type Assunto, type Sobre } from './perfil.regras';

// "PERCEBER O MEU JEITO" (fase PV2b): uma vez por noite, a IA lê a CONTAGEM do que a pessoa fez com os avisos e propõe até cinco linhas e um resumo.
//  • Ela recebe números, assuntos e horas: nenhum texto de conversa, nenhum nome e nenhum telefone, nem o nome da loja.
//  • Cada linha vem com a conta em campos fechados, e o código refaz a conta sobre as respostas de verdade. Não bateu, a linha cai.
//  • A que a pessoa recusou, apagou ou deixou vencer não volta por 90 dias. A de ontem que não se sustenta mais sai, sem depender da IA.
//  • A linha proposta não vale para nada até o "É isso", e o resumo não entra em decisão nenhuma.
// Funções puras; o serviço está em `perfil.noite.service.ts`.

/** Como o medidor e a tela "IA e uso" chamam este recurso. */
export const RECURSO_DO_PERFIL = 'mister_perfil';
/** O teto do dia por empresa (US$). A distribuição muda por `MISTER_PERFIL_TETO_USD`; valor que não é número positivo não conta. */
export const TETO_DO_PERFIL_USD = 0.1;
export function tetoDoPerfilUsd(env: NodeJS.ProcessEnv = process.env): number {
  const v = Number(String(env.MISTER_PERFIL_TETO_USD ?? '').replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : TETO_DO_PERFIL_USD;
}
export const SAIDA_DA_NOITE = 3000;
export const PRAZO_DA_NOITE_MS = 60_000;
/** Com menos respostas do que isso, não há o que perceber. */
export const RESPOSTAS_PARA_A_NOITE = 5;
export const PROPOSTAS_MAX = 5;
export const RETRATO_MAX = 600;
/** Aconteceu três vezes, e em duas de cada três: menos do que isso é acaso. */
const VEZES_MIN = 3;
/** Uma faixa maior que isto cabe em qualquer pessoa. */
const FAIXA_MAX_H = 4;

/** O que ele pode perceber sozinho: limite em reais e quem decide, só a pessoa diz. */
const SOBRES_DA_NOITE = ['hora', 'quantidade', 'jeito'] as const satisfies readonly Sobre[];
/** Do que mais diz sobre a vontade da pessoa para o que menos diz. Cada resposta conta por um só: dois toques no mesmo aviso não viram duas respostas. */
const SINAIS = ['calou', 'recusou', 'adiou', 'aceitou', 'fez_falta', 'tudo_bem', 'ciente', 'tocou'] as const;
type SinalDaNoite = (typeof SINAIS)[number];
const sinalDe = (r: Resposta): SinalDaNoite | undefined => SINAIS.find((s) => r.sinais.includes(s));
const horaDe = (r: Resposta): number => Math.floor(r.minutos / 60);

/** O que se contou, em campos fechados: os sinais, e a faixa de horas OU o dia da semana. Sem os dois, a conta é quantas vezes foi aquele sinal. */
export interface Prova {
  sinais: SinalDaNoite[];
  faixa: { das: number; as: number } | null;
  /** 0 = domingo. */
  dia: number | null;
}
const naFaixa = (h: number, f: { das: number; as: number }): boolean => (f.das < f.as ? h >= f.das && h < f.as : h >= f.das || h < f.as);
const eixoDe = (p: Prova): string => (p.faixa ? 'faixa' : p.dia !== null ? 'dia' : 'sinal');
export const chaveDa = (assunto: string, sobre: string, p: Prova): string => `${assunto}|${sobre}|${eixoDe(p)}`;

export interface Conta {
  vezes: number;
  de: number;
  desde: string;
}
/** A conta refeita sobre as respostas de verdade. Nula: não se sustenta (pouca vez, ou menos de duas em cada três). */
export function refazerConta(respostas: readonly Resposta[], area: string, p: Prova): Conta | null {
  const daArea = respostas.filter((r) => r.area === area);
  const comSinal = daArea.filter((r) => p.sinais.includes(sinalDe(r)!));
  const base = eixoDe(p) === 'sinal' ? daArea : comSinal;
  const vezes = p.faixa ? comSinal.filter((r) => naFaixa(horaDe(r), p.faixa!)).length : p.dia !== null ? comSinal.filter((r) => r.diaDaSemana === p.dia).length : comSinal.length;
  if (vezes < VEZES_MIN || vezes * 3 < base.length * 2) return null;
  return { vezes, de: base.length, desde: dataNoFuso(new Date(Math.min(...base.map((r) => r.em.getTime())))) };
}

// ───────────────────────────── o que vai para a IA ─────────────────────────────

/** O que já existe, só com o assunto e o sobre: a frase da pessoa não sai daqui. */
export interface JaExiste {
  assunto: string;
  sobre: string;
  limiteCentavos?: number | null;
}
const contar = (l: readonly Resposta[], de: (r: Resposta) => string): Record<string, number> => l.reduce<Record<string, number>>((s, r) => ({ ...s, [de(r)]: (s[de(r)] ?? 0) + 1 }), {});

/** A contagem de cada assunto, por sinal, com as horas e os dias. É tudo o que a IA lê sobre a pessoa. */
export function materialDaNoite(nivel: NivelDoMister, respostas: readonly Resposta[], ditas: readonly JaExiste[]) {
  return {
    assuntos: areasDe(nivel).flatMap((area) => {
      const dela = respostas.filter((r) => r.area === area && sinalDe(r));
      if (!dela.length) return [];
      const sinais = SINAIS.flatMap((sinal) => {
        const l = dela.filter((r) => sinalDe(r) === sinal);
        return l.length ? [{ sinal, vezes: l.length, por_hora: contar(l, (r) => String(horaDe(r))), por_dia: contar(l, (r) => DIAS[r.diaDaSemana]) }] : [];
      });
      return [{ assunto: area, respostas: dela.length, sinais }];
    }),
    ja_disse: ditas.map((d) => ({ assunto: d.assunto, sobre: d.sobre, ...(d.limiteCentavos ? { limite_em_reais: d.limiteCentavos / 100 } : {}) })),
  };
}

const INSTRUCOES_DA_NOITE = `Você ajuda o Mister, o assistente de gestão de um restaurante, a atender uma pessoa do jeito dela. Você recebe só a contagem do que ela fez com os avisos que ele mandou, por assunto. Não há texto de conversa.

O que cada sinal quer dizer: aceitou (fez o que ele propôs), recusou, adiou (pediu para lembrar depois), calou (pediu para não mandar aquele aviso), ciente (leu e só confirmou), fez_falta (disse que um aviso guardado fez falta), tudo_bem (disse que não fez falta), tocou (abriu o cartão). "por_hora" é a hora do dia, de 0 a 23, e "por_dia" é o dia da semana em que ela respondeu.

Devolva até ${PROPOSTAS_MAX} propostas de como atender esta pessoa. Cada uma é uma ordem curta para o Mister, que a pessoa vai ler e confirmar: "Mostrar a lista de compras de manhã, entre 7h e 9h." Regras:
- Cada proposta vem com a conta que a sustenta, que será refeita. "sinais": os sinais somados. "contar": "faixa" (de "das" a "as", em horas inteiras, no máximo ${FAIXA_MAX_H} horas, com "as" de fora: das 7 às 9 soma as horas 7 e 8), "dia" (um dia da semana) ou "sinal" (o sinal sozinho, contra todas as respostas do assunto). O que não se usa vai -1 ou vazio.
- "vezes" é quantas respostas caem na faixa, no dia ou no sinal. "de" é o total: para "faixa" e "dia", as respostas do assunto com aqueles sinais; para "sinal", todas as respostas do assunto.
- Só proponha com pelo menos ${VEZES_MIN} vezes e duas de cada três. Sem isso, não proponha: uma lista vazia é uma boa resposta.
- "sobre": hora, quantidade ou jeito. Uma proposta por assunto e sobre. Não proponha sobre o que ela já disse ("ja_disse").
- A frase tem até 160 letras, em português simples, sem travessão. Hora se escreve com número ("8h"), e só a hora, o dia e os números que estão na conta.
- A proposta fala só de como e quando falar com a pessoa. Nunca de fazer algo sem perguntar, de permissão, de dinheiro, de horário de silêncio, de parar de avisar, nem da vida, da saúde ou do humor dela.

"retrato": o que se percebe dela em até ${RETRATO_MAX} letras, em duas ou três frases, falando com ela ("Você costuma..."). Diga só o que os números mostram, sem adjetivo sobre a pessoa e sem valor em reais. Com pouco dado, diga pouco.`;

const objeto = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const texto = { type: 'string' };
const inteiro = { type: 'integer' };
const FORMATO_DA_NOITE = objeto({
  propostas: {
    type: 'array',
    items: objeto({
      assunto: texto, sobre: { type: 'string', enum: [...SOBRES_DA_NOITE] }, frase: texto, sinais: { type: 'array', items: { type: 'string', enum: [...SINAIS] } },
      contar: { type: 'string', enum: ['faixa', 'dia', 'sinal'] }, das: inteiro, as: inteiro, dia: { type: 'string', enum: ['', ...DIAS] }, vezes: inteiro, de: inteiro,
    }),
  },
  retrato: texto,
});

export const pedidoDaNoite = (modelo: string, material: ReturnType<typeof materialDaNoite>) => ({
  recurso: RECURSO_DO_PERFIL,
  modelo,
  maxTokens: SAIDA_DA_NOITE,
  system: INSTRUCOES_DA_NOITE,
  messages: [{ role: 'user' as const, content: JSON.stringify(material) }],
  esforco: 'low' as const,
  formato: FORMATO_DA_NOITE,
  prazoMs: PRAZO_DA_NOITE_MS,
});

// ───────────────────────────── a conferência do que volta ─────────────────────────────

export interface PropostaDaNoite extends Conta {
  assunto: Assunto;
  sobre: Sobre;
  ordem: string;
  prova: Prova;
  chave: string;
}
type Descartada = { erro: 'malformada' | 'conta' | 'texto' | 'numero' };

const HORA_ESCRITA = /\b(\d{1,2})(?::(\d{2})|\s?h(?:oras?)?(\d{2})?)(?![a-z\d])/g;
const PERIODOS: [RegExp, (h: number) => boolean][] = [
  [/\bmanha\b|\bcedo\b/, (h) => h >= 4 && h < 12],
  [/\btarde\b/, (h) => h >= 12 && h < 19],
  [/\bnoite\b/, (h) => h >= 17 || h < 5],
  [/\bmadrugada\b/, (h) => h < 7],
];
/** As horas da faixa, com a do fim: "entre 7h e 9h" diz as duas pontas. */
const horasDa = (f: { das: number; as: number }): number[] => {
  const l = [f.das];
  while (l[l.length - 1] !== f.as && l.length <= FAIXA_MAX_H) l.push((l[l.length - 1] + 1) % 24);
  return l;
};
/** Toda hora, dia, período e número da frase tem de sair da conta: "às 8h" com a conta feita às 20h é outra proposta. */
function saiDaConta(frase: string, p: Prova, c: Conta): boolean {
  const t = semAcento(frase);
  const horas = p.faixa ? horasDa(p.faixa) : [];
  for (const m of t.matchAll(HORA_ESCRITA)) if (!horas.includes(Number(m[1]) % 24)) return false;
  if ([...t.replace(HORA_ESCRITA, ' ').matchAll(/\d+/g)].some((m) => ![c.vezes, c.de].includes(Number(m[0])))) return false;
  if (DIAS.some((d, i) => new RegExp(String.raw`\b${semAcento(d)}s?\b`).test(t) && i !== p.dia)) return false;
  if (/\bfi(?:m|nal) de semana\b/.test(t) && p.dia !== 0 && p.dia !== 6) return false;
  return PERIODOS.every(([diz, cabe]) => !diz.test(t) || horas.slice(0, -1).some(cabe));
}

const lerProva = (x: any): Prova | null => {
  const sinais = [...new Set(Array.isArray(x.sinais) ? x.sinais : [])] as SinalDaNoite[];
  if (!sinais.length || !sinais.every((s) => SINAIS.includes(s))) return null;
  if (x.contar === 'sinal') return sinais.length < SINAIS.length ? { sinais, faixa: null, dia: null } : null;
  if (x.contar === 'dia') {
    const dia = (DIAS as readonly unknown[]).indexOf(x.dia);
    return dia >= 0 ? { sinais, faixa: null, dia } : null;
  }
  const [das, as] = [x.das, x.as === 24 ? 0 : x.as];
  if (x.contar !== 'faixa' || ![das, as].every((h) => Number.isInteger(h) && h >= 0 && h < 24)) return null;
  const horas = (as - das + 24) % 24;
  return horas >= 1 && horas <= FAIXA_MAX_H ? { sinais, faixa: { das, as }, dia: null } : null;
};

/** Uma proposta da IA, com a conta refeita. O número que ela disse tem de ser o mesmo. */
export function conferirProposta(x: any, nivel: NivelDoMister, respostas: readonly Resposta[]): PropostaDaNoite | Descartada {
  if (!x || typeof x !== 'object' || !SOBRES_DA_NOITE.includes(x.sobre) || !(areasDe(nivel) as readonly unknown[]).includes(x.assunto)) return { erro: 'malformada' };
  const prova = lerProva(x);
  if (!prova) return { erro: 'malformada' };
  const conta = refazerConta(respostas, x.assunto as Area, prova);
  if (!conta || conta.vezes !== x.vezes || conta.de !== x.de) return { erro: 'conta' };
  const c = conferirLinha({ assunto: x.assunto, sobre: x.sobre, ordem: x.frase }, nivel);
  if ('erro' in c || c.limiteCentavos !== null) return { erro: 'texto' };
  if (!saiDaConta(c.ordem, prova, conta)) return { erro: 'numero' };
  return { ...conta, assunto: c.assunto, sobre: c.sobre, ordem: c.ordem, prova, chave: chaveDa(c.assunto, c.sobre, prova) };
}

/** O resumo escrito: sem número que não esteja no que ela leu, sem reais e sem nada que não caberia numa linha. Nulo: fica o de ontem. */
export function conferirRetrato(v: unknown, material: unknown): string | null {
  const t = typeof v === 'string' ? textoDaMemoria(v) : '';
  if (!/\p{L}/u.test(t) || t.length > RETRATO_MAX) return null;
  const { centavos, semQuantia } = lerValores(t);
  if (centavos.length || t.split(/(?<=[.!?])\s+/).some((f) => porQueNaoCabe(f, f, true)) || porQueNaoCabe(t, semQuantia, true)) return null;
  const lidos = new Set([...JSON.stringify(material).matchAll(/\d+/g)].map((m) => Number(m[0])));
  return [...t.matchAll(/\d+/g)].every((m) => lidos.has(Number(m[0]))) ? t : null;
}

/** O que a IA devolveu. Nulo: não veio no formato, e a noite não conta como feita. */
export function lerANoite(resposta: string): { propostas: unknown[]; retrato: unknown } | null {
  try {
    const x = JSON.parse(resposta.slice(resposta.indexOf('{'), resposta.lastIndexOf('}') + 1));
    return Array.isArray(x?.propostas) ? { propostas: x.propostas.slice(0, PROPOSTAS_MAX), retrato: x.retrato } : null;
  } catch {
    return null;
  }
}

// ───────────────────────────── a noite de ontem e a de hoje ─────────────────────────────

/** Uma proposta que já está gravada, esperando a pessoa. */
export interface PropostaGuardada {
  id: string;
  assunto: string;
  sobre: string;
  ordem: string;
  chave: string;
  prova: Prova;
  /** Já foi perguntada na conversa: a frase não muda mais, porque o botão responde ao que a mensagem mostrou. */
  perguntada: boolean;
}
export interface OQueMuda {
  /** A mesma frase, com a conta de hoje. */
  continuam: { id: string; prova: Prova; conta: Conta }[];
  /** Não se sustenta mais, ou a frase mudou: a linha sai, e a nova entra com outro número. */
  saem: string[];
  entram: PropostaDaNoite[];
}

/**
 * Junta a noite de hoje com o que já estava proposto. `ativas`: o que já vale (do mesmo assunto e sobre, não se propõe). `negadas`: as chaves que a pessoa
 * recusou, apagou ou deixou vencer nos últimos 90 dias.
 */
export function juntarANoite(p: { guardadas: readonly PropostaGuardada[]; novas: readonly PropostaDaNoite[]; ativas: readonly JaExiste[]; negadas: ReadonlySet<string>; respostas: readonly Resposta[] }): OQueMuda {
  const repete = (x: JaExiste, l: readonly JaExiste[]) => l.some((y) => y.assunto === x.assunto && y.sobre === x.sobre);
  const novas = p.novas.filter((n, i) => !p.negadas.has(n.chave) && !repete(n, p.ativas) && !repete(n, p.novas.slice(0, i)));
  const muda: OQueMuda = { continuam: [], saem: [], entram: [] };
  const ficam: JaExiste[] = [];
  for (const g of p.guardadas) {
    const nova = novas.find((n) => n.chave === g.chave);
    // A mesma frase com a conta nova da IA; senão, a conta de ontem refeita com as respostas de hoje.
    const prova = nova && nova.ordem === g.ordem ? nova.prova : g.prova;
    const conta = repete(g, p.ativas) || (nova && nova.ordem !== g.ordem && !g.perguntada) ? null : refazerConta(p.respostas, g.assunto, prova);
    if (!conta) muda.saem.push(g.id);
    else {
      muda.continuam.push({ id: g.id, prova, conta });
      ficam.push(g);
    }
  }
  const cabem = VIVAS_MAX - p.ativas.length - ficam.length;
  muda.entram = novas.filter((n) => !repete(n, ficam)).slice(0, Math.max(0, Math.min(cabem, PROPOSTAS_MAX - ficam.length)));
  return muda;
}
