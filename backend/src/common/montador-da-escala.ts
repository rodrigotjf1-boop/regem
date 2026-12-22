// O montador da escala (fase E2 de `docs/plano-escala-pela-conversa.md`): recebe as pessoas, a lei e as regras da loja, escreve
// tudo como um modelo de contas (`otimizador.ts`) e devolve quem trabalha em cada dia. Função pura: não lê banco nem grava.
//
// Três garantias:
//  1. A LEI nunca é quebrada para caber: ela entra como limite fixo e, com ninguém trabalhando, sempre cabe. O que falta de gente
//     vira "turno sem gente" (EC-6), com o motivo de cada pessoa que não cobre.
//  2. O que sai daqui passa pela MESMA régua das telas (`conferirDias` e `conferirRegrasDaLoja`, V74): um aviso da lei que a
//     montagem criou é defeito do modelo — vira erro, nunca uma prévia.
//  3. Duas regras obrigatórias que se contradizem não viram uma escala torta: devolve quais são ("Não cabe").
import { somarDias } from './data';
import { Modelo, resolver, type Soma } from './otimizador';
import {
  conferirDias,
  folgasSemanais,
  horasTrabalhadas,
  limiteDaSemana,
  limiteDoMes,
  regraDaSemana,
  segundaDaSemana,
  type DiaDeTrabalho,
  type TurnoInfo,
  type Violacao,
} from './regras-escala';
import {
  conferirRegrasDaLoja,
  diaDaSemana,
  diasDe,
  DIAS_DE_TRABALHO_DO_TIPO,
  horaDosMinutos,
  minutos,
  type DiaNaConferencia,
  type Escopo,
  type NomesDaLoja,
  type RegraNaConferencia,
  type ResultadoDaRegra,
} from './regras-da-loja';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ===== O que entra =====

export type TurnoDoMontador = { horaInicio: string; horaFim: string; pausaInicio: string | null; pausaFim: string | null };

/** Uma pessoa a escalar, com a vaga dela (o posto, a função e o turno de sempre) e os sinais do cadastro. */
export type PessoaDaMontagem = {
  id: string;
  nome: string;
  jornadaTipo: string | null;
  etiquetaId: string;
  funcaoId: string;
  turnoId: string;
  domingoQuinzenal: boolean;
  menor18: boolean;
  admissaoPendente: boolean;
};

/**
 * O que fazer com a escala que já existe no período (EC-7):
 *  • `menor_mudanca`: fica como está; só muda o que a lei, uma regra obrigatória ou um turno sem gente pede.
 *  • `preferencias`: o mesmo, mudando também para cumprir as preferências da loja.
 *  • `do_zero`: não olha a escala que existe.
 */
export const MODOS_DA_MONTAGEM = ['menor_mudanca', 'preferencias', 'do_zero'] as const;
export type ModoDaMontagem = (typeof MODOS_DA_MONTAGEM)[number];

/** Um turno que já está na escala, de quem entra na montagem: o posto, a função e o horário DAQUELE dia. */
export type TurnoAtual = TurnoDoMontador & { colaboradorId: string; data: string; etiquetaId: string; funcaoId: string | null; turnoId: string };

export type EntradaDoMontador = {
  /** O período da montagem. */
  de: string;
  ate: string;
  /** A faixa lida em volta (os domingos e as semanas de antes e de depois). */
  janelaDe: string;
  janelaAte: string;
  pessoas: PessoaDaMontagem[];
  turnos: Map<string, TurnoDoMontador>;
  /** Os turnos que a montagem NÃO refaz: fora do período, em outra loja e os de quem não entra nela. */
  fixos: DiaNaConferencia[];
  regras: RegraNaConferencia[];
  nomes: NomesDaLoja;
  /** Os dias especiais "fechada" da loja (as regras "dia fechado" somam a eles). */
  fechados: Set<string>;
  /**
   * Os postos (etiquetas) de cada função na loja e os que já têm dono (`${etiqueta}|${dia}|${turno}`): cada posto recebe uma
   * pessoa por dia e turno (o índice da escala). Sem isto, cada pessoa fica no posto dela.
   */
  postos?: { daFuncao: Map<string, string[]>; ocupados: Set<string> };
  /** Sem ele, do zero. */
  modo?: ModoDaMontagem;
  /** Os turnos que a montagem refaz (os do período, desta loja, de quem entra). */
  atual?: TurnoAtual[];
  /** O último dia "em cima da hora": até ele, mudar custa mais. */
  perto?: string;
  prazoMs: number;
};

// ===== O que sai =====

export type TurnoMontado = {
  colaboradorId: string;
  data: string;
  etiquetaId: string;
  funcaoId: string;
  turnoId: string;
  /** Só quando a pausa deste dia não é a do turno (foi revezada, ou já era assim): as horas dela. */
  pausaInicio: string | null;
  pausaFim: string | null;
  /** Só quando o dia já tinha um horário próprio na escala. */
  horaInicio?: string | null;
  horaFim?: string | null;
};

export type TurnoSemGente = {
  regraId: string;
  data: string;
  /** Quantas pessoas a regra pede e quantas há. */
  pede: number;
  tem: number;
  /** Quem poderia cobrir pela função e por que não cobre. */
  porque: { colaboradorId: string; motivo: string }[];
};

export type ResultadoDoMontador =
  | {
      situacao: 'pronta';
      /** Falso: o prazo acabou com uma escala que cumpre tudo, mas pode haver uma um pouco melhor. */
      provada: boolean;
      turnos: TurnoMontado[];
      semGente: TurnoSemGente[];
      regras: ResultadoDaRegra[];
      /** Avisos da lei que já vinham da escala de antes (a montagem não os criou). */
      deAntes: { colaboradorId: string; violacoes: Violacao[] }[];
      fora: ForaDaMontagem[];
      /** A regra da loja diz um tipo de escala e o cadastro da pessoa, outro. */
      tipoDiferente: { colaboradorId: string; noCadastro: string | null; naRegra: string }[];
      /** Os turnos de cada pessoa numa semana inteira, em horas (a maior do período). */
      horasPorSemana: { colaboradorId: string; maior: number }[];
    }
  | {
      situacao: 'nao_cabe';
      /** O menor conjunto de regras da loja que não cabe junto. `solta`: sem ela, o período inteiro cabe. */
      conflito: { regraId: string; solta: boolean }[];
      /** As partes da lei que entram no conflito. */
      lei: ParteDaLei[];
      /** Falso: o prazo acabou antes de provar que o conjunto é o menor. */
      exato: boolean;
      fora: ForaDaMontagem[];
    }
  | { situacao: 'sem_pessoas'; fora: ForaDaMontagem[] }
  | { situacao: 'sem_tempo' }
  /** O modelo disse que cabe e a régua da lei discordou: não se mostra; vai para o registro. */
  | { situacao: 'defeito'; detalhe: { colaboradorId: string; regra: string }[] };

/** Quem não pode ser escalado, e por quê. `inteiro`: em nenhum dia do período; falso = só em alguns. */
export type ForaDaMontagem = { colaboradorId: string; inteiro: boolean; motivos: string[] };

/** As partes fixas do modelo: as da lei e os postos da loja (uma pessoa por posto em cada dia e turno). */
export const PARTES_DA_LEI = ['folgas', 'horas', 'descanso', 'seguidos', 'domingo', 'mes', 'postos'] as const;
export type ParteDaLei = (typeof PARTES_DA_LEI)[number];

// ===== Os pesos (inteiros): cobrir um turno vale mais que tudo o que essa troca mexe nos degraus de baixo =====
const PESO_SEM_GENTE = 20000;
const PESO_DIA_A_MENOS = 600; // a pessoa trabalha menos dias que o tipo dela numa semana
const PESO_PREFERENCIA = 200;
const PESO_DIA_DE_QUEM_NAO_TEM_TIPO = 10;
const PESO_DOMINGO = 4; // o domingo a mais de quem mais trabalha aos domingos
const PESO_FOLGAS_JUNTAS = 1; // folgas demais no mesmo dia
/**
 * Cada dia que muda na escala que já existe (a pessoa passa a trabalhar ou a folgar). Na menor mudança ele custa mais que uma
 * preferência e menos que um dia a menos na semana; em cima da hora, mais que os dois — só o turno sem gente vale a troca. Quando a
 * loja pede as preferências, cumprir uma vale até 50 dias mudados (16 em cima da hora), e o dia a menos na semana segue mais caro.
 */
const PESO_DA_MUDANCA: Record<ModoDaMontagem, { longe: number; perto: number; preferencia: number }> = {
  menor_mudanca: { longe: 300, perto: 1000, preferencia: PESO_PREFERENCIA },
  preferencias: { longe: 10, perto: 30, preferencia: 500 },
  do_zero: { longe: 0, perto: 0, preferencia: PESO_PREFERENCIA },
};

const MAX_VOLTAS_DAS_PAUSAS = 8;
const MAX_MOTIVOS = 60; // turnos sem gente com o motivo escrito

const soma = (c = 0): Soma => ({ c, t: [] });
function mais(a: Soma, b: Soma, k = 1): Soma {
  a.c += k * b.c;
  for (const [v, x] of b.t) a.t.push([v, k * x]);
  return a;
}

// ===== O preparo: o que é fixo, o que se escolhe =====

type Preparo = {
  e: EntradaDoMontador;
  dias: string[];
  regras: RegraNaConferencia[];
  fechados: Set<string>;
  pessoas: (PessoaDaMontagem & { tipo: string | null })[];
  fora: ForaDaMontagem[];
  tipoDiferente: { colaboradorId: string; noCadastro: string | null; naRegra: string }[];
  /** `${pessoa}|${dia}` → os turnos fixos dela (todas as lojas). */
  fixosDe: Map<string, DiaNaConferencia[]>;
  /** dia → todos os turnos fixos dele. */
  fixosDoDia: Map<string, DiaNaConferencia[]>;
  /** `${pessoa}|${dia}`: pode ser escolhido. */
  livre: Set<string>;
  ausente: Set<string>;
  limites: Map<string, { primeiro: string; ultimo: string }>;
  /** Onde a pessoa trabalha se trabalhar no dia: a vaga que ela já tem naquele dia ou, sem ela, a de sempre. */
  vagaDe: (p: PessoaDaMontagem, d: string) => VagaDoDia;
  modo: ModoDaMontagem;
  /** `${pessoa}|${dia}` → o turno que ela já tem na escala. Vazio quando a montagem é do zero. */
  atualDe: Map<string, TurnoAtual>;
  /** `${pessoa}|${dia}`: a escala já diz se a pessoa trabalha ou folga (sem turno nela, é folga). */
  escalado: Set<string>;
};
type VagaDoDia = { id: string; t: TurnoDoMontador; funcaoId: string; etiquetaId: string };

/**
 * De que dias fora do período se sabe se a pessoa folgou: do primeiro turno dela na faixa lida até o último. Os dias logo antes do
 * período contam mesmo sem turno depois — ela segue na escala, porque entra nesta montagem (a folga do domingo segura a segunda).
 */
function naEscalaDeFora(p: Preparo, id: string, d: string): boolean {
  const l = p.limites.get(id);
  if (!l || d < l.primeiro) return false;
  return d <= l.ultimo || (d < p.e.de && p.pessoas.some((q) => q.id === id));
}
const chave = (p: string, d: string) => `${p}|${d}`;
const valeEm = (r: RegraNaConferencia, d: string) => (!r.valeDe || d >= r.valeDe) && (!r.valeAte || d <= r.valeAte);
const cita = (escopo: Escopo, pessoa: string) => escopo === 'todas' || escopo.includes(pessoa);

function preparar(e: EntradaDoMontador): Preparo {
  const dias = diasDe(e.de, e.ate);
  const regras = e.regras.filter((r) => r.situacao === 'valendo' && (!r.valeAte || r.valeAte >= e.de) && (!r.valeDe || r.valeDe <= e.ate));

  const fechados = new Set(e.fechados);
  const ausente = new Set<string>();
  for (const r of regras) {
    const p = r.params as any;
    if (r.tipo === 'dia_fechado') for (const d of diasDe(p.de, p.ate ?? p.de)) fechados.add(d);
    if (r.tipo === 'fato' && (p.oQue === 'ferias' || p.oQue === 'afastamento'))
      for (const d of diasDe(p.de, p.ate ?? p.de)) ausente.add(chave(p.colaboradorId, d));
  }

  const fixosDe = new Map<string, DiaNaConferencia[]>();
  const fixosDoDia = new Map<string, DiaNaConferencia[]>();
  const limites = new Map<string, { primeiro: string; ultimo: string }>();
  for (const f of e.fixos) {
    const k = chave(f.colaboradorId, f.data);
    fixosDe.set(k, [...(fixosDe.get(k) ?? []), f]);
    fixosDoDia.set(f.data, [...(fixosDoDia.get(f.data) ?? []), f]);
    const l = limites.get(f.colaboradorId);
    if (!l) limites.set(f.colaboradorId, { primeiro: f.data, ultimo: f.data });
    else {
      if (f.data < l.primeiro) l.primeiro = f.data;
      if (f.data > l.ultimo) l.ultimo = f.data;
    }
  }

  // A escala que já existe: o turno de cada pessoa no dia e os dias de que ela já fala. Uma semana sem nenhum turno da pessoa, ou
  // depois do último dia escalado da loja, ainda não foi montada para ela.
  const modo: ModoDaMontagem = e.modo ?? 'do_zero';
  const atualDe = new Map<string, TurnoAtual>();
  const escalado = new Set<string>();
  if (modo !== 'do_zero') {
    for (const a of e.atual ?? []) if (e.turnos.has(a.turnoId) && !atualDe.has(chave(a.colaboradorId, a.data))) atualDe.set(chave(a.colaboradorId, a.data), a);
    const deTodos = [...e.fixos, ...(e.atual ?? [])];
    const semanasDe = new Set(deTodos.map((x) => chave(x.colaboradorId, segundaDaSemana(x.data))));
    const daLoja = [...e.fixos.filter((f) => f.daLoja), ...(e.atual ?? [])].map((x) => x.data).sort();
    for (const q of e.pessoas)
      for (const d of dias)
        if (d >= daLoja[0] && d <= daLoja[daLoja.length - 1] && semanasDe.has(chave(q.id, segundaDaSemana(d)))) escalado.add(chave(q.id, d));
  }

  // O turno de cada pessoa no dia: o da regra "horário" da função dela (a primeira que vale no dia), senão o da vaga. A vaga que ela já
  // tem naquele dia vence a de sempre (a troca feita à mão fica), com o horário que o dia tem.
  const horarios = regras.filter((r) => r.tipo === 'horario');
  const vagaDe: Preparo['vagaDe'] = (p, d) => {
    const a = atualDe.get(chave(p.id, d));
    const jaTem = a?.funcaoId && (!e.postos || e.postos.daFuncao.get(a.funcaoId)?.includes(a.etiquetaId)) ? a : null;
    const funcaoId = jaTem?.funcaoId ?? p.funcaoId;
    const etiquetaId = jaTem?.etiquetaId ?? p.etiquetaId;
    for (const r of horarios) {
      const x = r.params as { funcaoIds: string[]; turnoId: string };
      const t = e.turnos.get(x.turnoId);
      if (!t || !valeEm(r, d) || !x.funcaoIds.includes(funcaoId)) continue;
      if (jaTem && jaTem.horaInicio === t.horaInicio && jaTem.horaFim === t.horaFim) break;
      return { id: x.turnoId, t, funcaoId, etiquetaId };
    }
    if (jaTem) return { id: jaTem.turnoId, t: jaTem, funcaoId, etiquetaId };
    const t = e.turnos.get(p.turnoId);
    if (!t) throw new Error(`Turno ${p.turnoId} fora da entrada do montador.`);
    return { id: p.turnoId, t, funcaoId, etiquetaId };
  };

  const fora: ForaDaMontagem[] = [];
  const tipoDiferente: Preparo['tipoDiferente'] = [];
  const livre = new Set<string>();
  const pessoas: Preparo['pessoas'] = [];
  for (const p of e.pessoas) {
    // O tipo de escala: o que a loja disse numa regra obrigatória vence o do cadastro.
    const daRegra = regras.find((r) => r.tipo === 'tipo_escala' && r.forca === 'obrigatoria' && cita((r.params as any).pessoas, p.id));
    const tipo: string | null = daRegra ? String((daRegra.params as any).tipo) : p.jornadaTipo;
    if (daRegra && tipo !== p.jornadaTipo) tipoDiferente.push({ colaboradorId: p.id, noCadastro: p.jornadaTipo, naRegra: tipo as string });

    const motivos = new Set<string>();
    let pode = 0;
    let candidatos = 0;
    // O dia sozinho (o tipo na data, a pausa, o teto do dia, menor à noite, admissão): a mesma régua, um dia por turno e data.
    const visto = new Map<string, string[]>();
    for (const d of dias) {
      const k = chave(p.id, d);
      if (fechados.has(d) || ausente.has(k) || fixosDe.has(k)) continue;
      candidatos++;
      const { t } = vagaDe(p, d);
      const kk = `${t.horaInicio}|${t.horaFim}|${t.pausaInicio}|${t.pausaFim}|${regraDaSemana(d).horasSemana}`;
      let nao = visto.get(kk);
      if (!nao) {
        nao = conferirDias({
          jornadaTipo: tipo,
          novos: [{ data: d, turno: t }],
          outras: [],
          de: d,
          ate: d,
          domingoQuinzenal: p.domingoQuinzenal,
          menor18: p.menor18,
          admissaoPendente: p.admissaoPendente,
        }).map((v) => v.msg);
        visto.set(kk, nao);
      }
      if (nao.length) {
        for (const m of nao) motivos.add(m);
        continue;
      }
      pode++;
      livre.add(k);
    }
    if (motivos.size) fora.push({ colaboradorId: p.id, inteiro: !pode, motivos: [...motivos] });
    // Sem nenhum dia que possa (ou de férias o período inteiro), não entra na montagem.
    if (!pode) {
      if (!candidatos && !motivos.size) fora.push({ colaboradorId: p.id, inteiro: true, motivos: ['Sem nenhum dia livre no período (férias, afastamento, outra loja ou loja fechada).'] });
      continue;
    }
    pessoas.push({ ...p, tipo });
  }
  return { e, dias, regras, fechados, pessoas, fora, tipoDiferente, fixosDe, fixosDoDia, livre, ausente, limites, vagaDe, modo, atualDe, escalado };
}

// ===== O modelo =====

type Montado = { m: Modelo; x: Map<string, number> };
/** O corte das pausas: neste dia, com este tanto de gente do grupo, as pausas não se revezam. */
type Corte = { dia: string; funcaoIds: string[]; maximo: number; dono: string };

/**
 * A lei e as regras, linha por linha. `ignorar`: o que se deixa de fora para achar o conflito — o id de uma regra ou
 * `lei:<parte>`. `soCabe`: sem os custos (só interessa se existe uma escala).
 */
function modelar(p: Preparo, ignorar: Set<string>, cortes: Corte[], soCabe: boolean): Montado {
  const { e, dias, fechados, fixosDe, livre, ausente } = p;
  const m = new Modelo();
  const peso = (x: number) => (soCabe ? 0 : x);
  const x = new Map<string, number>();
  const semTipo = (q: { tipo: string | null }) => !q.tipo || (folgasSemanais(q.tipo) === null && q.tipo !== '12x36');
  /** O que custa mexer no dia: manter o turno que já existe desconta o peso; pôr um onde a pessoa folga, soma. */
  const mudar = (id: string, d: string): number => {
    if (!p.escalado.has(chave(id, d))) return 0;
    const w = PESO_DA_MUDANCA[p.modo][e.perto && d <= e.perto ? 'perto' : 'longe'];
    return p.atualDe.has(chave(id, d)) ? -w : w;
  };
  for (const q of p.pessoas)
    for (const d of dias)
      if (livre.has(chave(q.id, d))) x.set(chave(q.id, d), m.variavel(peso((semTipo(q) ? PESO_DIA_DE_QUEM_NAO_TEM_TIPO : 0) + mudar(q.id, d)), 0, 1, true));

  /** 1 = trabalha no dia (em qualquer loja): fixo, a escolher ou zero. */
  const trabalha = (id: string, d: string): Soma => {
    if (fixosDe.has(chave(id, d))) return soma(1);
    const v = x.get(chave(id, d));
    return v === undefined ? soma() : { c: 0, t: [[v, 1]] };
  };
  const horas = (q: PessoaDaMontagem, d: string): Soma => {
    const f = fixosDe.get(chave(q.id, d));
    if (f) return soma(f.reduce((s, t) => s + horasTrabalhadas(t), 0));
    const v = x.get(chave(q.id, d));
    return v === undefined ? soma() : { c: 0, t: [[v, horasTrabalhadas(p.vagaDe(q, d).t)]] };
  };

  // ----- A lei. Se o que já está fixo passa do limite, o resto fica em zero: a lei nunca torna o modelo impossível. -----
  const lei = (parte: ParteDaLei, s: Soma, max: number) => {
    if (!ignorar.has(`lei:${parte}`)) m.linha(s, -Infinity, Math.max(max, s.c));
  };
  for (const q of p.pessoas) {
    const maxDoTipo = q.tipo ? folgasSemanais(q.tipo) : null;
    for (let seg = segundaDaSemana(e.de); seg <= e.ate; seg = somarDias(seg, 7)) {
      const semana = Array.from({ length: 7 }, (_, i) => somarDias(seg, i));
      const L = limiteDaSemana(seg);
      const n = semana.reduce((s, d) => mais(s, trabalha(q.id, d)), soma());
      lei('folgas', n, 7 - Math.max(L.folgas, maxDoTipo ?? 0));
      if (q.tipo !== '12x36') lei('horas', semana.reduce((s, d) => mais(s, horas(q, d)), soma()), L.horas + 0.02);
    }
    // Até 6 dias seguidos.
    for (let d = somarDias(e.de, -6); d <= e.ate; d = somarDias(d, 1))
      lei('seguidos', Array.from({ length: 7 }, (_, i) => trabalha(q.id, somarDias(d, i))).reduce((s, t) => mais(s, t), soma()), 6);
    // Domingos: a cada 2 (o sinal do cadastro) ou a cada 3.
    const n = q.domingoQuinzenal ? 2 : 3;
    for (let dom = somarDias(segundaDaSemana(e.de), 6 - 7 * (n - 1)); dom <= e.ate; dom = somarDias(dom, 7))
      lei('domingo', Array.from({ length: n }, (_, i) => trabalha(q.id, somarDias(dom, 7 * i))).reduce((s, t) => mais(s, t), soma()), n - 1);
    // Entre dois turnos: 11 horas de um dia para o outro; e a folga de 24 (ou 48) horas de verdade, além das 11.
    for (let a = somarDias(e.de, -4); a <= e.ate; a = somarDias(a, 1))
      for (let k = 0; k <= 3; k++) {
        const b = somarDias(a, k + 1);
        const tem = trabalha(q.id, a).t.length + trabalha(q.id, b).t.length;
        if (!tem || (!trabalha(q.id, a).t.length && !fixosDe.has(chave(q.id, a))) || (!trabalha(q.id, b).t.length && !fixosDe.has(chave(q.id, b)))) continue;
        if (k === 0 && q.tipo === '12x36') {
          lei('descanso', mais(trabalha(q.id, a), trabalha(q.id, b)), 1);
          continue;
        }
        const minimo = k === 0 ? 11 : 24 * Math.min(k, regraDaSemana(somarDias(a, 1)).folgasSemana) + 11;
        if (descansoEntre(turnosNoDia(p, q, a), turnosNoDia(p, q, b), k + 1) + 1e-9 >= minimo) continue;
        const s = mais(trabalha(q.id, a), trabalha(q.id, b));
        for (let i = 1; i <= k; i++) mais(s, trabalha(q.id, somarDias(a, i)), -1);
        // Com o descanso curto, ou não trabalha num dos dois dias, ou trabalha no meio.
        if (!ignorar.has('lei:descanso')) m.linha(s, -Infinity, 1);
      }
    // 12x36: a média do mês.
    if (q.tipo === '12x36')
      for (let mes = e.de.slice(0, 7); mes <= e.ate.slice(0, 7); mes = somarDias(`${mes}-28`, 7).slice(0, 7))
        lei('mes', diasDe(`${mes}-01`, somarDias(`${somarDias(`${mes}-28`, 7).slice(0, 7)}-01`, -1)).reduce((s, d) => mais(s, horas(q, d)), soma()), limiteDoMes(mes) + 0.02);
  }

  // ----- Os postos: por função e turno, não trabalha mais gente do que os postos livres do dia. -----
  if (e.postos && !ignorar.has('lei:postos'))
    for (const d of dias) {
      const grupos = new Map<string, { funcaoId: string; turnoId: string; s: Soma }>();
      for (const q of p.pessoas) {
        const v = x.get(chave(q.id, d));
        if (v === undefined) continue;
        const { id: turnoId, funcaoId } = p.vagaDe(q, d);
        const k = `${funcaoId}|${turnoId}`;
        const g = grupos.get(k) ?? { funcaoId, turnoId, s: soma() };
        g.s.t.push([v, 1]);
        grupos.set(k, g);
      }
      for (const g of grupos.values()) {
        const livres = postosLivres(p, g.funcaoId, d, g.turnoId).length;
        if (g.s.t.length > livres) m.linha(g.s, -Infinity, livres);
      }
    }

  // ----- As regras da loja: a obrigatória é linha dura; a preferência ganha uma sobra que custa. -----
  const pesoDaPreferencia = PESO_DA_MUDANCA[p.modo].preferencia;
  const regra = (r: RegraNaConferencia, s: Soma, min: number, max: number) => {
    if (ignorar.has(r.id) || !s.t.length) return;
    if (r.forca === 'preferencia') {
      if (min > -Infinity) mais(s, { c: 0, t: [[m.variavel(peso(pesoDaPreferencia), 0, Infinity, false), 1]] });
      if (max < Infinity) mais(s, { c: 0, t: [[m.variavel(peso(pesoDaPreferencia), 0, Infinity, false), -1]] });
    }
    m.linha(s, min, max);
  };
  const entra = (id: string) => p.pessoas.some((q) => q.id === id);
  /** 1 = folga de verdade no dia (a régua de `conferirRegrasDaLoja`): a loja abre, a pessoa está na escala e não de férias. */
  const folga = (id: string, d: string): Soma => {
    if (fechados.has(d) || ausente.has(chave(id, d))) return soma();
    if (!(d >= e.de && d <= e.ate && entra(id)) && !naEscalaDeFora(p, id, d)) return soma();
    return mais(soma(1), trabalha(id, d), -1);
  };
  const pessoasDo = (escopo: Escopo) => p.pessoas.filter((q) => cita(escopo, q.id));
  /** Quem desta loja, com esta função, trabalha no dia (os fixos e os a escolher; cada pessoa uma vez). */
  const daFuncao = (funcaoIds: string[], d: string, semEstes?: Set<string>): Soma => {
    const s = soma();
    const vistos = new Set<string>();
    for (const f of fixosNoDia(p, d)) {
      if (!f.daLoja || !f.funcaoId || !funcaoIds.includes(f.funcaoId) || vistos.has(f.colaboradorId)) continue;
      if (ausente.has(chave(f.colaboradorId, d)) || semEstes?.has(f.colaboradorId)) continue;
      vistos.add(f.colaboradorId);
      s.c++;
    }
    for (const q of p.pessoas) {
      if (semEstes?.has(q.id) || !funcaoIds.includes(p.vagaDe(q, d).funcaoId)) continue;
      const v = x.get(chave(q.id, d));
      if (v !== undefined) s.t.push([v, 1]);
    }
    return s;
  };

  const quemCobre = p.regras.filter((r) => r.tipo === 'quem_cobre');
  for (const r of p.regras) {
    const q = r.params as any;
    const seus = dias.filter((d) => valeEm(r, d));
    switch (r.tipo) {
      case 'folga_dias_proibidos':
        for (const z of pessoasDo(q.pessoas)) for (const d of seus) if (q.dias.includes(diaDaSemana(d))) regra(r, folga(z.id, d), -Infinity, 0);
        break;

      case 'folga_domingo_emenda':
        for (const z of pessoasDo(q.pessoas))
          for (let dom = somarDias(e.de, -1); dom <= e.ate; dom = somarDias(dom, 1)) {
            const seg = somarDias(dom, 1);
            if (diaDaSemana(dom) !== 0 || !valeEm(r, dom) || ausente.has(chave(z.id, seg))) continue;
            // A folga do domingo que já passou também segura a segunda.
            const f = folga(z.id, dom);
            if (f.c || f.t.length) regra(r, mais(f, trabalha(z.id, seg)), -Infinity, 1);
          }
        break;

      case 'domingo_rodizio': {
        const n = q.aCadaSemanas as number;
        const primeiro = somarDias(segundaDaSemana(e.de), 6 - 7 * (n - 1));
        for (const z of pessoasDo(q.pessoas))
          for (let dom = primeiro; dom <= e.ate; dom = somarDias(dom, 7)) {
            const grupo = Array.from({ length: n }, (_, i) => somarDias(dom, 7 * i));
            if (q.desde && grupo[0] < q.desde) continue;
            if (!grupo.some((d) => d >= e.de && d <= e.ate && valeEm(r, d))) continue;
            regra(r, grupo.filter((d) => !fechados.has(d) && !ausente.has(chave(z.id, d))).reduce((s, d) => mais(s, trabalha(z.id, d)), soma()), -Infinity, n - 1);
          }
        break;
      }

      case 'tipo_escala': {
        if (q.tipo === '12x36') break; // o descanso da lei já faz dia sim, dia não
        const esperado = DIAS_DE_TRABALHO_DO_TIPO[q.tipo];
        if (!esperado) break;
        for (const z of pessoasDo(q.pessoas))
          for (const semana of semanasInteiras(p, r))
            if (!semana.some((d) => fechados.has(d) || ausente.has(chave(z.id, d))))
              regra(r, semana.reduce((s, d) => mais(s, trabalha(z.id, d)), soma()), esperado, esperado);
        break;
      }

      case 'nunca_juntas':
        for (const d of seus) {
          if (fechados.has(d)) continue;
          const s = soma();
          for (const id of q.pessoas as string[]) mais(s, q.quando === 'trabalho' ? trabalhaAqui(p, x, id, d) : folga(id, d));
          regra(r, s, -Infinity, 1);
        }
        break;

      case 'minimo_do_dia': {
        const coberturas = quemCobre.filter((c) => !ignorar.has(c.id) && q.funcaoIds.includes((c.params as any).coberta) && !q.funcaoIds.includes((c.params as any).cobre));
        for (const d of seus) {
          if (fechados.has(d) || !q.dias.includes(diaDaSemana(d)) || ignorar.has(r.id)) continue;
          const s = daFuncao(q.funcaoIds, d);
          for (const c of coberturas) {
            if (!valeEm(c, d)) continue;
            const { cobre, aPartirDe } = c.params as any;
            // Quem já conta pela função do grupo não conta de novo cobrindo.
            const n = daFuncao([cobre], d, quemJaConta(p, q.funcaoIds, d));
            if (!n.c && !n.t.length) continue;
            const teto = n.c + n.t.length;
            const extra = m.variavel(0, 0, teto, false);
            if (aPartirDe <= 1) m.linha(mais({ c: 0, t: [[extra, 1]] }, n, -1), -Infinity, 0);
            else {
              // extra ≤ os que cobrem − (a partir de − 1), e só quando há essa quantidade.
              const liga = m.variavel(0, 0, 1, true);
              const linha = mais({ c: 0, t: [[extra, 1], [liga, aPartirDe - 1]] }, n, -1);
              m.linha(linha, -Infinity, 0);
              m.linha({ c: 0, t: [[extra, 1], [liga, -teto]] }, -Infinity, 0);
            }
            s.t.push([extra, 1]);
          }
          // O turno sem gente: em vez de quebrar a lei ou outra regra, falta alguém — e isso custa mais que tudo.
          s.t.push([m.variavel(peso(r.forca === 'obrigatoria' ? PESO_SEM_GENTE : pesoDaPreferencia), 0, q.quantidade, false), 1]);
          m.linha(s, q.quantidade, Infinity);
        }
        break;
      }

      case 'fato':
        if (q.oQue === 'trabalhou' || q.oQue === 'folgou')
          for (const d of diasDe(q.de, q.ate ?? q.de)) {
            if (d < e.de || d > e.ate) continue;
            const s = trabalha(q.colaboradorId, d);
            if (q.oQue === 'trabalhou') regra(r, s, 1, Infinity);
            else regra(r, s, -Infinity, 0);
          }
        break;

      case 'preferencia': {
        if (!entra(q.colaboradorId)) break;
        if (q.oQue === 'folgar_em') {
          for (const semana of semanasInteiras(p, r)) {
            if (semana.some((d) => fechados.has(d) || ausente.has(chave(q.colaboradorId, d)))) continue;
            regra(r, semana.filter((d) => q.dias.includes(diaDaSemana(d))).reduce((s, d) => mais(s, folga(q.colaboradorId, d)), soma()), 1, Infinity);
          }
        } else {
          for (const d of seus) {
            if (diaDaSemana(d) !== 0) continue;
            regra(r, mais(folga(q.colaboradorId, d), folga(q.colaboradorId, somarDias(d, -7))), -Infinity, 1);
          }
        }
        break;
      }

      // "Horário" já escolheu o turno; "dia fechado", os dias; "quem cobre" entra no mínimo; "pausas" se reveza depois.
      default:
        break;
    }
  }
  for (const c of cortes) {
    if (ignorar.has(c.dono)) continue;
    const s = daFuncao(c.funcaoIds, c.dia);
    m.linha(s, -Infinity, Math.max(c.maximo, s.c));
  }

  if (soCabe) return { m, x };

  // ----- O que se quer além de caber -----
  /** Trabalha no dia, pela escala que já existe (e o dia ainda pode ser trabalhado). */
  const jaTrabalha = (id: string, d: string) => fixosDe.has(chave(id, d)) || (p.atualDe.has(chave(id, d)) && livre.has(chave(id, d)));
  /** A escala já fala do dia: o que está fixo, o que veio de antes ou o que já foi montado. */
  const jaDecidido = (id: string, d: string) => d < e.de || d > e.ate || fixosDe.has(chave(id, d)) || p.escalado.has(chave(id, d));
  for (const q of p.pessoas) {
    if (semTipo(q)) continue;
    if (q.tipo === '12x36') {
      // Dia sim, dia não: dois dias abertos seguidos sem trabalhar é um turno a menos.
      for (let d = somarDias(e.de, -1); d < e.ate; d = somarDias(d, 1)) {
        const b = somarDias(d, 1);
        if ([d, b].some((z) => fechados.has(z) || ausente.has(chave(q.id, z)))) continue;
        const s = mais(trabalha(q.id, d), trabalha(q.id, b));
        if (!s.t.length || s.c || (d < e.de && !p.limites.has(q.id))) continue;
        // As duas folgas já estavam na escala: não é a montagem que as cria.
        if (p.escalado.has(chave(q.id, b)) && [d, b].every((z) => jaDecidido(q.id, z) && !jaTrabalha(q.id, z))) continue;
        s.t.push([m.variavel(PESO_DIA_A_MENOS, 0, 1, false), 1]);
        m.linha(s, 1, Infinity);
      }
      continue;
    }
    for (let seg = segundaDaSemana(e.de); seg <= e.ate; seg = somarDias(seg, 7)) {
      // Os dias da semana de que se sabe algo: os do período e os que a pessoa já tinha na escala.
      const sei = Array.from({ length: 7 }, (_, i) => somarDias(seg, i)).filter((d) => (d >= e.de && d <= e.ate) || naEscalaDeFora(p, q.id, d));
      const abertos = sei.filter((d) => !fechados.has(d) && !ausente.has(chave(q.id, d)));
      const doTipo = 7 - (folgasSemanais(q.tipo as string) as number);
      // Semana inteira: os dias do tipo (o dia fechado conta como folga). Semana pela metade: a parte dela.
      let alvo = sei.length === 7 && !sei.some((d) => ausente.has(chave(q.id, d))) ? Math.min(doTipo, abertos.length) : Math.floor((abertos.length * doTipo) / 7);
      // A semana que já está montada fica com os dias que tem: a folga a mais que a loja deu não volta a ser trabalho.
      if (abertos.some((d) => p.escalado.has(chave(q.id, d))) && abertos.every((d) => jaDecidido(q.id, d))) alvo = Math.min(alvo, abertos.filter((d) => jaTrabalha(q.id, d)).length);
      const s = sei.reduce((z, d) => mais(z, trabalha(q.id, d)), soma());
      if (!s.t.length || alvo <= s.c) continue;
      s.t.push([m.variavel(PESO_DIA_A_MENOS, 0, alvo, false), 1]);
      m.linha(s, alvo, Infinity);
    }
  }
  // Os domingos divididos: custa o de quem mais trabalha.
  const domingos = dias.filter((d) => diaDaSemana(d) === 0 && !fechados.has(d));
  if (domingos.length) {
    const maior = m.variavel(PESO_DOMINGO, 0, domingos.length, true);
    for (const q of p.pessoas) m.linha(mais(domingos.reduce((s, d) => mais(s, trabalha(q.id, d)), soma()), { c: 0, t: [[maior, -1]] }), -Infinity, 0);
  }
  // As folgas espalhadas: custa o dia com mais gente de folga que a média.
  const comTipo = p.pessoas.filter((q) => !semTipo(q));
  const media = Math.ceil(comTipo.reduce((s, q) => s + (q.tipo === '12x36' ? 3.5 : (folgasSemanais(q.tipo as string) as number)), 0) / 7);
  if (comTipo.length > 1)
    for (const d of dias) {
      if (fechados.has(d)) continue;
      const s = comTipo.reduce((z, q) => mais(z, folga(q.id, d)), soma());
      if (s.t.length <= media) continue;
      s.t.push([m.variavel(PESO_FOLGAS_JUNTAS, 0, Infinity, false), -1]);
      m.linha(s, -Infinity, media);
    }
  return { m, x };
}

/** Os postos da função sem dono neste dia e turno, na ordem da loja. */
function postosLivres(p: Preparo, funcaoId: string, d: string, turnoId: string): string[] {
  const postos = p.e.postos;
  return postos ? (postos.daFuncao.get(funcaoId) ?? []).filter((id) => !postos.ocupados.has(`${id}|${d}|${turnoId}`)) : [];
}
/**
 * O posto de cada turno: o da própria pessoa quando está livre; senão, outro livre da função (o modelo já garantiu que há). Quem já
 * estava no posto naquele dia escolhe antes de quem chega.
 */
function porNosPostos(p: Preparo, turnos: TurnoMontado[]): void {
  if (!p.e.postos) return;
  const grupos = new Map<string, TurnoMontado[]>();
  for (const t of turnos) {
    const k = `${t.data}|${t.funcaoId}|${t.turnoId}`;
    grupos.set(k, [...(grupos.get(k) ?? []), t]);
  }
  for (const g of grupos.values()) {
    const livres = new Set(postosLivres(p, g[0].funcaoId, g[0].data, g[0].turnoId));
    const jaEstava = (t: TurnoMontado) => (p.atualDe.has(chave(t.colaboradorId, t.data)) ? 0 : 1);
    const semPosto = [...g].sort((a, b) => jaEstava(a) - jaEstava(b)).filter((t) => !livres.delete(t.etiquetaId));
    for (const t of semPosto) {
      const [outro] = livres;
      livres.delete(outro);
      t.etiquetaId = outro;
    }
  }
}
function fixosNoDia(p: Preparo, d: string): DiaNaConferencia[] {
  return p.fixosDoDia.get(d) ?? [];
}
/** Quem conta no grupo pela própria função (fixo ou da montagem). */
function quemJaConta(p: Preparo, funcaoIds: string[], d: string): Set<string> {
  const s = new Set<string>();
  for (const f of fixosNoDia(p, d)) if (f.daLoja && f.funcaoId && funcaoIds.includes(f.funcaoId)) s.add(f.colaboradorId);
  return s;
}
function trabalhaAqui(p: Preparo, x: Map<string, number>, id: string, d: string): Soma {
  if (p.fixosDe.get(chave(id, d))?.some((f) => f.daLoja)) return soma(1);
  const v = x.get(chave(id, d));
  return v === undefined ? soma() : { c: 0, t: [[v, 1]] };
}
/** As semanas (segunda a domingo) inteiras dentro do período e do prazo da regra. */
function semanasInteiras(p: Preparo, r: RegraNaConferencia): string[][] {
  const ini = r.valeDe && r.valeDe > p.e.de ? r.valeDe : p.e.de;
  const fim = r.valeAte && r.valeAte < p.e.ate ? r.valeAte : p.e.ate;
  const out: string[][] = [];
  for (let seg = segundaDaSemana(ini); seg <= fim; seg = somarDias(seg, 7)) if (seg >= ini && somarDias(seg, 6) <= fim) out.push(Array.from({ length: 7 }, (_, i) => somarDias(seg, i)));
  return out;
}
function turnosNoDia(p: Preparo, q: PessoaDaMontagem, d: string): TurnoInfo[] {
  return p.fixosDe.get(chave(q.id, d)) ?? [p.vagaDe(q, d).t];
}
/** As horas entre o fim do último turno de um dia e o começo do primeiro, `dias` dias depois. */
function descansoEntre(a: TurnoInfo[], b: TurnoInfo[], dias: number): number {
  const fim = Math.max(...a.map((t) => { const i = minutos(t.horaInicio) ?? 0; const f = minutos(t.horaFim) ?? 0; return f <= i ? f + 1440 : f; }));
  const ini = Math.min(...b.map((t) => minutos(t.horaInicio) ?? 0));
  return (dias * 1440 + ini - fim) / 60;
}

// ===== As pausas revezadas =====

/**
 * Reveza as pausas de cada dia para a regra "no máximo N em pausa ao mesmo tempo": quem chega depois na fila para uma pausa mais
 * tarde, da mesma duração, com ao menos 1 hora de trabalho depois dela. Devolve o que não coube (o corte para o modelo).
 */
function revezarPausas(p: Preparo, turnos: TurnoMontado[], ignorar: Set<string>): Corte[] {
  const cortes: Corte[] = [];
  const regras = p.regras.filter((r) => r.tipo === 'pausas' && !ignorar.has(r.id));
  if (!regras.length) return cortes;
  const pessoa = new Map(p.pessoas.map((q) => [q.id, q]));
  const porDia = new Map<string, TurnoMontado[]>();
  for (const t of turnos) porDia.set(t.data, [...(porDia.get(t.data) ?? []), t]);
  type Pausa = { ini: number; fim: number; funcaoId: string };
  for (const d of p.dias) {
    const hoje = regras.filter((r) => valeEm(r, d));
    const doDia = porDia.get(d);
    if (!hoje.length || !doDia) continue;
    const marcadas: Pausa[] = [];
    const lerPausa = (t: TurnoInfo): { ini: number; fim: number; entra: number; sai: number } | null => {
      const entra = minutos(t.horaInicio);
      let sai = minutos(t.horaFim);
      let ini = minutos(t.pausaInicio);
      let fim = minutos(t.pausaFim);
      if (entra === null || sai === null || ini === null || fim === null) return null;
      if (sai <= entra) sai += 1440;
      if (ini < entra) ini += 1440;
      if (fim < entra) fim += 1440;
      if (fim <= ini) fim += 1440;
      return { ini, fim, entra, sai };
    };
    for (const f of fixosNoDia(p, d)) {
      const z = f.daLoja && f.funcaoId ? lerPausa(f) : null;
      if (z) marcadas.push({ ini: z.ini, fim: z.fim, funcaoId: f.funcaoId as string });
    }
    // Quem tem pausa mais cedo primeiro; no empate, a ordem do cadastro (a mesma pessoa pega o mesmo lugar todo dia que dá).
    const fila = doDia
      .map((t) => ({ t, q: pessoa.get(t.colaboradorId) as PessoaDaMontagem, z: lerPausa(p.vagaDe(pessoa.get(t.colaboradorId) as PessoaDaMontagem, d).t) }))
      .filter((y): y is typeof y & { z: NonNullable<typeof y.z> } => y.z !== null)
      .sort((a, b) => a.z.ini - b.z.ini || a.q.nome.localeCompare(b.q.nome, 'pt-BR') || (a.q.id < b.q.id ? -1 : 1));
    for (const { t, z } of fila) {
      const dura = z.fim - z.ini;
      const cabe = (ini: number) =>
        hoje.every((r) => {
          const { funcaoIds, maximo } = r.params as { funcaoIds: string[]; maximo: number };
          if (!funcaoIds.includes(t.funcaoId)) return true;
          // O pior instante dentro da pausa: o começo dela ou o de outra que começa no meio.
          const grupo = marcadas.filter((o) => funcaoIds.includes(o.funcaoId) && o.ini < ini + dura && o.fim > ini);
          return [ini, ...grupo.map((o) => o.ini).filter((i) => i > ini)].every((i) => grupo.filter((o) => o.ini <= i && o.fim > i).length + 1 <= maximo);
        });
      let ini: number | null = null;
      for (let i = z.ini; i + dura <= z.sai - 60; i += 15) if (cabe(i)) { ini = i; break; }
      if (ini === null) {
        for (const r of hoje) {
          const { funcaoIds } = r.params as { funcaoIds: string[] };
          if (!funcaoIds.includes(t.funcaoId) || r.forca !== 'obrigatoria' || cortes.some((c) => c.dia === d && c.dono === r.id)) continue;
          const n = fixosNoDia(p, d).filter((f) => f.daLoja && f.funcaoId && funcaoIds.includes(f.funcaoId)).length + doDia.filter((o) => funcaoIds.includes(o.funcaoId)).length;
          cortes.push({ dia: d, funcaoIds, maximo: n - 1, dono: r.id });
        }
        ini = z.ini;
      }
      marcadas.push({ ini, fim: ini + dura, funcaoId: t.funcaoId });
      if (ini === z.ini) continue;
      t.pausaInicio = horaDosMinutos(ini);
      t.pausaFim = horaDosMinutos(ini + dura);
    }
  }
  return cortes;
}

// ===== Montar =====

export async function montarEscala(e: EntradaDoMontador): Promise<ResultadoDoMontador> {
  const fim = Date.now() + e.prazoMs;
  const resta = () => fim - Date.now();
  const p = preparar(e);
  if (!p.pessoas.length) return { situacao: 'sem_pessoas', fora: p.fora };

  const nada = new Set<string>();
  const cortes: Corte[] = [];
  let turnos: TurnoMontado[] = [];
  let provada = true;
  for (let volta = 0; ; volta++) {
    const { m, x } = modelar(p, nada, cortes, false);
    // Guarda um pedaço do prazo para dizer o que trava, se não couber.
    const s = await resolver(m, resta() * 0.8);
    if (s.situacao === 'sem_tempo') return { situacao: 'sem_tempo' };
    if (s.situacao === 'impossivel') return acharConflito(p, cortes, resta);
    provada = s.provada;
    turnos = [];
    for (const q of p.pessoas)
      for (const d of p.dias) {
        const v = x.get(chave(q.id, d));
        if (v !== undefined && s.valores[v] > 0.5) turnos.push(turnoMontado(p, q, d));
      }
    const novos = revezarPausas(p, turnos, nada);
    if (!novos.length || volta >= MAX_VOLTAS_DAS_PAUSAS) break;
    cortes.push(...novos);
  }
  porNosPostos(p, turnos);
  return conferirMontagem(p, turnos, provada);
}

/** O turno da pessoa no dia, só com o que ele tem de diferente do turno do cadastro. */
function turnoMontado(p: Preparo, q: PessoaDaMontagem, d: string): TurnoMontado {
  const v = p.vagaDe(q, d);
  const h = p.e.turnos.get(v.id) as TurnoDoMontador;
  const outraPausa = v.t.pausaInicio !== h.pausaInicio || v.t.pausaFim !== h.pausaFim;
  const outraHora = v.t.horaInicio !== h.horaInicio || v.t.horaFim !== h.horaFim;
  return {
    colaboradorId: q.id,
    data: d,
    etiquetaId: v.etiquetaId,
    funcaoId: v.funcaoId,
    turnoId: v.id,
    pausaInicio: outraPausa ? v.t.pausaInicio : null,
    pausaFim: outraPausa ? v.t.pausaFim : null,
    ...(outraHora ? { horaInicio: v.t.horaInicio, horaFim: v.t.horaFim } : {}),
  };
}

/** O horário de verdade de um turno montado: o do cadastro, com o que o dia tem de próprio. */
export function horarioDoTurno(t: TurnoMontado, horarios: Map<string, TurnoDoMontador>): TurnoDoMontador {
  const h = horarios.get(t.turnoId) as TurnoDoMontador;
  return { horaInicio: t.horaInicio ?? h.horaInicio, horaFim: t.horaFim ?? h.horaFim, pausaInicio: t.pausaInicio ?? h.pausaInicio, pausaFim: t.pausaFim ?? h.pausaFim };
}

/** Os dias da montagem no formato da conferência. */
export function diasDaMontagem(turnos: TurnoMontado[], horarios: Map<string, TurnoDoMontador>): DiaNaConferencia[] {
  return turnos.map((t) => ({ colaboradorId: t.colaboradorId, data: t.data, daLoja: true, funcaoId: t.funcaoId, turnoId: t.turnoId, ...horarioDoTurno(t, horarios) }));
}

const paraALei = (d: DiaNaConferencia): DiaDeTrabalho => ({
  data: d.data,
  turno: { horaInicio: d.horaInicio, horaFim: d.horaFim, pausaInicio: d.pausaInicio, pausaFim: d.pausaFim },
});

function conferirMontagem(p: Preparo, turnos: TurnoMontado[], provada: boolean): ResultadoDoMontador {
  const { e } = p;
  const novos = diasDaMontagem(turnos, e.turnos);
  const porPessoa = new Map<string, { novos: DiaDeTrabalho[]; outras: DiaDeTrabalho[] }>();
  for (const q of p.pessoas) porPessoa.set(q.id, { novos: [], outras: [] });
  for (const d of novos) porPessoa.get(d.colaboradorId)?.novos.push(paraALei(d));
  for (const d of e.fixos) porPessoa.get(d.colaboradorId)?.outras.push(paraALei(d));

  const defeitos: { colaboradorId: string; regra: string }[] = [];
  const deAntes: { colaboradorId: string; violacoes: Violacao[] }[] = [];
  const horasPorSemana: { colaboradorId: string; maior: number }[] = [];
  for (const q of p.pessoas) {
    const g = porPessoa.get(q.id) as { novos: DiaDeTrabalho[]; outras: DiaDeTrabalho[] };
    const sinais = { jornadaTipo: q.tipo, de: e.de, ate: e.ate, domingoQuinzenal: q.domingoQuinzenal, menor18: q.menor18, admissaoPendente: q.admissaoPendente };
    const v = conferirDias({ ...sinais, novos: g.novos, outras: g.outras });
    if (v.length) {
      // O que já era aviso sem nenhum turno novo vinha da escala de antes; o resto a montagem criou.
      const antes = new Set(conferirDias({ ...sinais, novos: [], outras: g.outras }).map((z) => z.regra));
      for (const z of v) if (!antes.has(z.regra)) defeitos.push({ colaboradorId: q.id, regra: z.regra });
      if (antes.size) deAntes.push({ colaboradorId: q.id, violacoes: v.filter((z) => antes.has(z.regra)) });
    }
    const semanas = new Map<string, number>();
    for (const d of [...g.novos, ...g.outras]) {
      const seg = segundaDaSemana(d.data);
      if (somarDias(seg, 6) < e.de || seg > e.ate) continue;
      semanas.set(seg, (semanas.get(seg) ?? 0) + horasTrabalhadas(d.turno));
    }
    horasPorSemana.push({ colaboradorId: q.id, maior: Math.round(Math.max(0, ...semanas.values()) * 100) / 100 });
  }
  if (defeitos.length) return { situacao: 'defeito', detalhe: defeitos };

  const dias = [...e.fixos, ...novos];
  const regras = conferirRegrasDaLoja({ de: e.de, ate: e.ate, janelaDe: e.janelaDe, janelaAte: e.janelaAte, dias, regras: e.regras, nomes: e.nomes, fechados: e.fechados });
  return {
    situacao: 'pronta',
    provada,
    turnos,
    semGente: turnosSemGente(p, novos, regras),
    regras,
    deAntes,
    fora: p.fora,
    tipoDiferente: p.tipoDiferente,
    horasPorSemana,
  };
}

/** Os turnos sem gente: os dias em que um mínimo OBRIGATÓRIO não fechou, com quem poderia cobrir e por que não cobre. */
function turnosSemGente(p: Preparo, novos: DiaNaConferencia[], resultado: ResultadoDaRegra[]): TurnoSemGente[] {
  const { e } = p;
  const out: TurnoSemGente[] = [];
  const todos = [...e.fixos, ...novos];
  const minimos = p.regras.filter((r) => r.tipo === 'minimo_do_dia' && r.forca === 'obrigatoria');
  const trabalham = new Set(todos.map((d) => chave(d.colaboradorId, d.data)));
  const obrigatorias = e.regras.filter((r) => r.forca === 'obrigatoria' && r.tipo !== 'minimo_do_dia');
  const conferir = (dias: DiaNaConferencia[], de: string, ate: string) =>
    conferirRegrasDaLoja({ de, ate, janelaDe: e.janelaDe, janelaAte: e.janelaAte, dias, regras: obrigatorias, nomes: e.nomes, fechados: e.fechados });
  for (const r of minimos) {
    const res = resultado.find((z) => z.regraId === r.id);
    if (!res || res.cumprida) continue;
    const q = r.params as { funcaoIds: string[]; quantidade: number; dias: number[] };
    const cobrem = p.regras.filter((c) => c.tipo === 'quem_cobre' && q.funcaoIds.includes((c.params as any).coberta)).map((c) => (c.params as any).cobre as string);
    for (const d of p.dias) {
      if (!valeEm(r, d) || p.fechados.has(d) || !q.dias.includes(diaDaSemana(d))) continue;
      const tem = quantosNoDia(p, r, todos, d);
      if (tem >= q.quantidade) continue;
      const porque: TurnoSemGente['porque'] = [];
      if (out.length < MAX_MOTIVOS)
        for (const z of p.pessoas) {
          const { funcaoId } = p.vagaDe(z, d);
          if (!q.funcaoIds.includes(funcaoId) && !cobrem.includes(funcaoId)) continue;
          if (trabalham.has(chave(z.id, d))) continue;
          porque.push({ colaboradorId: z.id, motivo: porqueNaoCobre(p, z, d, todos, conferir) });
        }
      out.push({ regraId: r.id, data: d, pede: q.quantidade, tem, porque });
    }
  }
  return out.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : a.regraId < b.regraId ? -1 : 1));
}

/** Quantos contam no mínimo do dia (a conta de `conferirRegrasDaLoja`: a própria régua, num período de um dia só). */
function quantosNoDia(p: Preparo, r: RegraNaConferencia, dias: DiaNaConferencia[], d: string): number {
  const q = r.params as { funcaoIds: string[]; quantidade: number };
  // Pede cada vez menos até cumprir: a quantidade é pequena (de 1 a 50) e a conta continua num lugar só.
  for (let n = q.quantidade; n > 0; n--) {
    const res = conferirRegrasDaLoja({
      de: d,
      ate: d,
      janelaDe: d,
      janelaAte: d,
      dias: dias.filter((x) => x.data === d),
      regras: [...p.regras.filter((x) => x.tipo !== 'minimo_do_dia'), { ...r, params: { ...(r.params as any), quantidade: n } }],
      nomes: p.e.nomes,
      fechados: p.e.fechados,
    });
    if (res.find((x) => x.regraId === r.id)?.cumprida) return n;
  }
  return 0;
}

/** Por que esta pessoa não cobre o dia: a lei, uma regra da loja, ou o dia em que ela faria falta. */
function porqueNaoCobre(
  p: Preparo,
  q: Preparo['pessoas'][number],
  d: string,
  todos: DiaNaConferencia[],
  conferir: (dias: DiaNaConferencia[], de: string, ate: string) => ResultadoDaRegra[],
): string {
  const { e } = p;
  if (p.ausente.has(chave(q.id, d))) return 'está de férias ou afastada';
  if (!p.livre.has(chave(q.id, d))) return 'não pode trabalhar neste dia pelo tipo de escala ou pelo turno';
  const { id, t, funcaoId } = p.vagaDe(q, d);
  const novo: DiaNaConferencia = { colaboradorId: q.id, data: d, daLoja: true, funcaoId, turnoId: id, horaInicio: t.horaInicio, horaFim: t.horaFim, pausaInicio: t.pausaInicio, pausaFim: t.pausaFim };
  const dela = todos.filter((x) => x.colaboradorId === q.id).map(paraALei);
  const sinais = { jornadaTipo: q.tipo, de: d, ate: d, domingoQuinzenal: q.domingoQuinzenal, menor18: q.menor18, admissaoPendente: q.admissaoPendente };
  const v = conferirDias({ ...sinais, novos: [paraALei(novo)], outras: dela });
  if (v.length) return Object.entries(MOTIVO_DA_LEI).find(([regra]) => v.some((z) => z.regra === regra))?.[1] ?? 'a lei não deixa';
  const de = somarDias(segundaDaSemana(d), -7);
  const ate = somarDias(de, 20);
  const antes = new Map(conferir(todos, de, ate).map((r) => [r.regraId, r.total]));
  const depois = conferir([...todos, novo], de, ate).find((r) => r.total > (antes.get(r.regraId) ?? 0));
  if (depois) return `uma regra da loja: ${depois.ocorrencias.find((o) => o.pessoas.includes(q.id))?.msg ?? depois.ocorrencias[0]?.msg ?? ''}`.trim();
  if (e.postos && postosLivres(p, funcaoId, d, id).length <= todos.filter((x) => x.data === d && x.turnoId === id && x.funcaoId === funcaoId && p.pessoas.some((z) => z.id === x.colaboradorId)).length)
    return 'a função não tem outro posto livre neste turno';
  if (q.tipo === '12x36') return 'a 12x36 é dia sim, dia não';
  if (q.tipo === '4x3') return 'já trabalha os 4 dias da semana da 4x3';
  return 'as pausas não teriam como revezar, ou o tempo acabou antes de achar lugar para ela';
}
/** A frase de cada regra da lei, da que mais explica para a que menos explica (o dia a mais costuma quebrar várias juntas). */
const MOTIVO_DA_LEI: Record<string, string> = {
  domingo: 'é o domingo de folga que a lei pede',
  folgas: 'já trabalha todos os dias que a lei deixa nesta semana',
  dias_seguidos: 'faria mais de 6 dias seguidos',
  sobreposicao: 'já está em outro turno neste horário',
  interjornada: 'não teria as 11 horas entre um turno e outro',
  folga_curta: 'a folga ficaria com menos de 24 horas',
  horas_semana: 'já está no limite de horas da semana',
  media_do_mes: 'já está no limite de horas do mês',
};

/** As partes da lei que se tiram primeiro na procura: sobram as que a pessoa entende na hora (as folgas, o domingo). */
const DA_MENOS_CLARA: ParteDaLei[] = ['postos', 'mes', 'horas', 'seguidos', 'descanso', 'domingo', 'folgas'];

/**
 * Não cabe: o menor conjunto de regras da loja que se contradiz. Tira uma de cada vez — se sem ela ainda não cabe, ela não faz
 * parte; o que sobra é o conflito. Com a lei, o mesmo (o teto de horas e os 6 dias seguidos também travam quem perde as folgas: tirar
 * só uma parte não basta para achar qual entra na conta). A lei nunca é tirada para montar, só para dizer o que trava.
 */
async function acharConflito(p: Preparo, cortes: Corte[], resta: () => number): Promise<ResultadoDoMontador> {
  let exato = true;
  const cabe = async (ignorar: Set<string>): Promise<boolean | null> => {
    const s = await resolver(modelar(p, ignorar, cortes, true).m, Math.min(resta(), 4000));
    if (s.situacao === 'sem_tempo') exato = false;
    return s.situacao === 'sem_tempo' ? null : s.situacao === 'resolvida';
  };
  const duras = p.regras.filter((r) => r.forca === 'obrigatoria' && !['horario', 'dia_fechado', 'quem_cobre', 'minimo_do_dia', 'preferencia'].includes(r.tipo));
  const tiradas = new Set<string>();
  for (const r of duras) {
    tiradas.add(r.id);
    if ((await cabe(tiradas)) !== false) tiradas.delete(r.id);
  }
  const nucleo = duras.filter((r) => !tiradas.has(r.id));
  const semEstas = new Set(tiradas);
  for (const parte of DA_MENOS_CLARA) {
    semEstas.add(`lei:${parte}`);
    if ((await cabe(semEstas)) !== false) semEstas.delete(`lei:${parte}`);
  }
  const lei = PARTES_DA_LEI.filter((parte) => !semEstas.has(`lei:${parte}`));
  const conflito: { regraId: string; solta: boolean }[] = [];
  for (const r of nucleo) conflito.push({ regraId: r.id, solta: (await cabe(new Set([r.id]))) === true });
  return { situacao: 'nao_cabe', conflito, lei, exato, fora: p.fora };
}
