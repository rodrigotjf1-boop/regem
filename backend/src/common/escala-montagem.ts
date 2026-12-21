// A MONTAGEM DA ESCALA — as contas puras em volta do montador (fase E2 de `docs/plano-escala-pela-conversa.md`; protótipo
// `mockups/regem-escala-pela-conversa.html`, aba "Prévia e publicar"): o que a montagem leu (o resumo que o publicar confere de
// novo), o que muda de antes para depois, a prévia que a tela mostra e o plano do que se grava. Sem banco.
import { createHash } from 'node:crypto';
import type { NomesDaLoja, RegraNaConferencia } from './regras-da-loja';
import { NOMES_DOS_TIPOS, REGRAS_DA_LEI, resumoDaRegra } from './regras-da-loja';
import { horarioDoTurno, type ModoDaMontagem, type ParteDaLei, type ResultadoDoMontador, type TurnoDoMontador, type TurnoMontado } from './montador-da-escala';

/** Uma linha viva da escala como a montagem lê (com o horário efetivo do dia). */
export type LinhaDaEscala = {
  id: string;
  colaboradorId: string | null;
  data: string;
  daLoja: boolean;
  etiquetaId: string;
  funcaoId: string | null;
  turnoId: string;
  horaInicio: string;
  horaFim: string;
  pausaInicio: string | null;
  pausaFim: string | null;
  presenca: string;
  oferecida: boolean;
};

/** Uma regra da loja como a prévia mostra (com a versão que a montagem leu, para a tela poder mudar a força dela). */
export type RegraLida = RegraNaConferencia & { frase: string | null; versao: string | null };

export type PessoaDaPrevia = { id: string; nome: string; funcaoId: string | null; funcao: string; jornadaTipo: string | null; naMontagem: boolean };

export type TurnoDaPrevia = {
  p: string; // a pessoa
  d: string; // o dia
  t: string; // o turno
  f: string | null; // a função
  hi: string;
  hf: string;
  pi: string | null;
  pf: string | null;
  /** nulo = a montagem escolheu; senão, por que ela não mexeu. */
  fixo: 'outra_loja' | 'fora_da_montagem' | 'presenca' | null;
};

export type MudancaDaEscala = { p: string; d: string; antes: string | null; depois: string | null };

export type PreviaDaMontagem = {
  pessoas: PessoaDaPrevia[];
  funcoes: Record<string, string>;
  turnos: TurnoDaPrevia[];
  /** Os dias em que a pessoa está de férias ou afastada (só do período). */
  ausencias: { p: string; d: string; oQue: 'ferias' | 'afastamento' }[];
  fechados: string[];
  minimos: { regraId: string; nome: string; resumo: string; funcaoIds: string[]; dias: number[]; quantidade: number; valeDe: string | null; valeAte: string | null }[];
  semGente: { regraId: string; data: string; pede: number; tem: number; porque: { nome: string; motivo: string }[] }[];
  regras: {
    regraId: string;
    nomeDoTipo: string;
    resumo: string;
    frase: string | null;
    forca: string;
    versao: string | null;
    semConferencia: boolean;
    cumprida: boolean;
    total: number;
    ocorrencias: { data: string | null; msg: string }[];
  }[];
  /** O que a montagem fez com a escala que já existia. */
  modo: ModoDaMontagem;
  /** O último dia "em cima da hora": a mudança até ele a tela marca (EC-7). */
  perto: string;
  /** Alguém que entrou já tinha turno nesta loja no período (a escala muda, em vez de nascer). */
  haviaEscala: boolean;
  mudancas: MudancaDaEscala[];
  horasPorSemana: { p: string; maior: number }[];
  deAntes: { p: string; avisos: string[] }[];
  fora: { p: string; nome: string; inteiro: boolean; motivos: string[] }[];
  tipoDiferente: { p: string; noCadastro: string | null; naRegra: string }[];
  lei: readonly string[];
  provada: boolean;
};

export type NaoCabe = {
  conflito: { regraId: string; nomeDoTipo: string; resumo: string; frase: string | null; forca: string; versao: string | null; solta: boolean; podeSerPreferencia: boolean }[];
  lei: string[];
  exato: boolean;
  fora: { p: string; nome: string; inteiro: boolean; motivos: string[] }[];
};

/** O que cada parte fixa do montador é, na fala da loja. */
export const TEXTO_DA_PARTE: Record<ParteDaLei, string> = {
  folgas: 'as 2 folgas por semana',
  horas: 'o teto de horas da semana',
  descanso: 'o descanso entre um turno e outro',
  seguidos: 'no máximo 6 dias seguidos de trabalho',
  domingo: 'o domingo de folga',
  mes: 'a média de horas do mês (12x36)',
  postos: 'os postos da loja (uma pessoa por posto em cada turno)',
};

const hora = (h: string | null) => (h ? h.slice(0, 5) : null);
const resumir = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

/**
 * O resumo da escala que a montagem leu: cada turno (de quem entra e dos outros), com o horário, o posto e, dentro do período, a
 * presença e a oferta. A presença de um dia que já passou não entra: marcar quem veio hoje não derruba a montagem do mês que vem.
 */
export function resumoDaEscala(linhas: LinhaDaEscala[], de: string, ate: string): string {
  return resumir(
    linhas
      .map((l) => [
        l.id,
        l.colaboradorId,
        l.data,
        l.daLoja,
        l.etiquetaId,
        l.turnoId,
        hora(l.horaInicio),
        hora(l.horaFim),
        hora(l.pausaInicio),
        hora(l.pausaFim),
        ...(l.data >= de && l.data <= ate ? [l.presenca, l.oferecida] : []),
      ])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
  );
}
/** O resumo do resto do que a montagem leu (as regras, os dias fechados, as férias, os sinais, os horários e os postos). */
export const resumoDoResto = (partes: unknown[]): string => resumir(partes);

const faixa = (hi: string, hf: string, pi: string | null) => `${hi.slice(0, 5)}–${hf.slice(0, 5)}${pi ? ` (pausa ${pi.slice(0, 5)})` : ''}`;

/** O que muda por pessoa e dia. Trocar só o posto (a etiqueta) não é mudança para quem trabalha. */
export function mudancas(antes: LinhaDaEscala[], turnos: TurnoMontado[], horarios: Map<string, TurnoDoMontador>): MudancaDaEscala[] {
  const de = new Map<string, string[]>();
  const para = new Map<string, string[]>();
  const por = (m: Map<string, string[]>, k: string, v: string) => m.set(k, [...(m.get(k) ?? []), v].sort());
  for (const a of antes) if (a.colaboradorId) por(de, `${a.colaboradorId}|${a.data}`, faixa(a.horaInicio, a.horaFim, a.pausaInicio));
  for (const t of turnos) {
    const h = horarioDoTurno(t, horarios);
    por(para, `${t.colaboradorId}|${t.data}`, faixa(h.horaInicio, h.horaFim, h.pausaInicio));
  }
  const out: MudancaDaEscala[] = [];
  for (const k of new Set([...de.keys(), ...para.keys()])) {
    const a = de.get(k)?.join(' e ') ?? null;
    const b = para.get(k)?.join(' e ') ?? null;
    if (a === b) continue;
    const [p, d] = k.split('|');
    out.push({ p, d, antes: a, depois: b });
  }
  return out.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : x.p < y.p ? -1 : 1));
}

export type LidoParaAPrevia = {
  de: string;
  ate: string;
  linhas: LinhaDaEscala[];
  antes: LinhaDaEscala[];
  regras: RegraLida[];
  nomes: NomesDaLoja;
  /** A função de cada pessoa (a da vaga dela na loja), para quem aparece na grade. */
  pessoas: Map<string, { funcaoId: string | null; jornadaTipo: string | null }>;
  naMontagem: Set<string>;
  horarios: Map<string, TurnoDoMontador>;
  fechados: string[];
  modo: ModoDaMontagem;
  perto: string;
};

const nomeDaPessoa = (n: NomesDaLoja, id: string) => n.pessoas.get(id) ?? 'Pessoa sem nome';
const foraComNome = (n: NomesDaLoja, fora: { colaboradorId: string; inteiro: boolean; motivos: string[] }[]) =>
  fora.map((f) => ({ p: f.colaboradorId, nome: nomeDaPessoa(n, f.colaboradorId), inteiro: f.inteiro, motivos: f.motivos }));

/** A prévia da escala pronta: a grade, a cobertura, o que muda e o que não deu, com os nomes. */
export function previaDaMontagem(l: LidoParaAPrevia, r: Extract<ResultadoDoMontador, { situacao: 'pronta' }>): PreviaDaMontagem {
  const { nomes } = l;
  const idsAntes = new Set(l.antes.map((a) => a.id));
  const turnos: TurnoDaPrevia[] = [];
  for (const x of l.linhas) {
    if (!x.colaboradorId || x.data < l.de || x.data > l.ate || idsAntes.has(x.id)) continue;
    turnos.push({
      p: x.colaboradorId,
      d: x.data,
      t: x.turnoId,
      f: x.funcaoId,
      hi: hora(x.horaInicio) as string,
      hf: hora(x.horaFim) as string,
      pi: hora(x.pausaInicio),
      pf: hora(x.pausaFim),
      fixo: !x.daLoja ? 'outra_loja' : l.naMontagem.has(x.colaboradorId) ? 'presenca' : 'fora_da_montagem',
    });
  }
  for (const t of r.turnos) {
    const h = horarioDoTurno(t, l.horarios);
    turnos.push({
      p: t.colaboradorId,
      d: t.data,
      t: t.turnoId,
      f: t.funcaoId,
      hi: hora(h.horaInicio) as string,
      hf: hora(h.horaFim) as string,
      pi: hora(h.pausaInicio),
      pf: hora(h.pausaFim),
      fixo: null,
    });
  }
  turnos.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.p < b.p ? -1 : a.p > b.p ? 1 : a.hi < b.hi ? -1 : 1));

  // Quem aparece na grade: quem entrou na montagem e quem já estava na loja no período (de outra loja, só se também entrou).
  const naGrade = new Set<string>([...l.naMontagem]);
  for (const t of turnos) if (t.fixo !== 'outra_loja') naGrade.add(t.p);
  const funcaoDoTurno = new Map(turnos.filter((t) => t.f).map((t) => [t.p, t.f as string]));
  const pessoas: PessoaDaPrevia[] = [...naGrade]
    .map((id) => {
      const funcaoId = l.pessoas.get(id)?.funcaoId ?? funcaoDoTurno.get(id) ?? null;
      return {
        id,
        nome: nomeDaPessoa(nomes, id),
        funcaoId,
        funcao: funcaoId ? (nomes.funcoes.get(funcaoId) ?? '') : '',
        jornadaTipo: l.pessoas.get(id)?.jornadaTipo ?? null,
        naMontagem: l.naMontagem.has(id),
      };
    })
    .sort((a, b) => a.funcao.localeCompare(b.funcao, 'pt-BR') || a.nome.localeCompare(b.nome, 'pt-BR') || (a.id < b.id ? -1 : 1));

  const ausencias: PreviaDaMontagem['ausencias'] = [];
  for (const x of l.regras) {
    const p = x.params as { colaboradorId?: string; de?: string; ate?: string | null; oQue?: string };
    if (x.tipo !== 'fato' || x.situacao !== 'valendo' || (p.oQue !== 'ferias' && p.oQue !== 'afastamento') || !p.colaboradorId || !naGrade.has(p.colaboradorId)) continue;
    const ini = (p.de as string) < l.de ? l.de : (p.de as string);
    const fim = (p.ate ?? (p.de as string)) > l.ate ? l.ate : (p.ate ?? (p.de as string));
    for (let d = ini; d <= fim; d = diaSeguinte(d)) ausencias.push({ p: p.colaboradorId, d, oQue: p.oQue });
  }

  const porId = new Map(l.regras.map((x) => [x.id, x]));
  const texto = (id: string) => {
    const x = porId.get(id);
    return x
      ? { nomeDoTipo: id.startsWith('ferias:') ? 'Férias' : NOMES_DOS_TIPOS[x.tipo], resumo: resumoDaRegra(x.tipo, x.params as never, nomes), frase: x.frase, forca: x.forca, versao: x.versao }
      : { nomeDoTipo: 'Regra', resumo: '', frase: null, forca: 'obrigatoria', versao: null };
  };
  return {
    pessoas,
    funcoes: Object.fromEntries([...new Set(turnos.map((t) => t.f).concat(l.regras.flatMap((x) => (x.tipo === 'minimo_do_dia' ? (x.params as { funcaoIds: string[] }).funcaoIds : []))))].filter((f): f is string => !!f).map((f) => [f, nomes.funcoes.get(f) ?? ''])),
    turnos,
    ausencias,
    fechados: l.fechados.filter((d) => d >= l.de && d <= l.ate).sort(),
    minimos: l.regras
      .filter((x) => x.tipo === 'minimo_do_dia' && x.situacao === 'valendo')
      .map((x) => {
        const p = x.params as { funcaoIds: string[]; dias: number[]; quantidade: number; nome?: string | null };
        return { regraId: x.id, nome: p.nome || p.funcaoIds.map((f) => nomes.funcoes.get(f) ?? '(fora do cadastro)').join(' ou '), resumo: resumoDaRegra(x.tipo, x.params as never, nomes), funcaoIds: p.funcaoIds, dias: p.dias, quantidade: p.quantidade, valeDe: x.valeDe, valeAte: x.valeAte };
      }),
    semGente: r.semGente.map((s) => ({
      regraId: s.regraId,
      data: s.data,
      pede: s.pede,
      tem: s.tem,
      porque: s.porque.map((q) => ({ nome: nomeDaPessoa(nomes, q.colaboradorId), motivo: q.motivo })),
    })),
    regras: r.regras
      .filter((x) => !x.regraId.startsWith('ferias:') || !x.cumprida)
      .map((x) => ({
        regraId: x.regraId,
        ...texto(x.regraId),
        semConferencia: x.semConferencia,
        cumprida: x.cumprida,
        total: x.total,
        ocorrencias: x.ocorrencias.map((o) => ({ data: o.data, msg: o.msg })),
      })),
    modo: l.modo,
    perto: l.perto,
    haviaEscala: l.antes.length > 0,
    mudancas: mudancas(l.antes, r.turnos, l.horarios),
    horasPorSemana: r.horasPorSemana.map((h) => ({ p: h.colaboradorId, maior: h.maior })),
    deAntes: r.deAntes.map((d) => ({ p: d.colaboradorId, avisos: d.violacoes.map((v) => v.msg) })),
    fora: foraComNome(nomes, r.fora),
    tipoDiferente: r.tipoDiferente.map((t) => ({ p: t.colaboradorId, noCadastro: t.noCadastro, naRegra: t.naRegra })),
    lei: REGRAS_DA_LEI,
    provada: r.provada,
  };
}

/** O tipo de regra que nunca vira preferência (vale sempre) — o mesmo de `forcaDoTipo`. */
export function naoCabeDaMontagem(
  regras: RegraLida[],
  nomes: NomesDaLoja,
  r: Extract<ResultadoDoMontador, { situacao: 'nao_cabe' }>,
  podeSerPreferencia: (tipo: RegraNaConferencia['tipo']) => boolean,
): NaoCabe {
  const porId = new Map(regras.map((x) => [x.id, x]));
  return {
    conflito: r.conflito
      .map((c) => {
        const x = porId.get(c.regraId);
        if (!x) return null;
        const ferias = x.id.startsWith('ferias:');
        return {
          regraId: x.id,
          nomeDoTipo: ferias ? 'Férias' : NOMES_DOS_TIPOS[x.tipo],
          resumo: resumoDaRegra(x.tipo, x.params as never, nomes),
          frase: x.frase,
          forca: x.forca,
          versao: x.versao,
          solta: c.solta,
          podeSerPreferencia: !ferias && x.forca === 'obrigatoria' && podeSerPreferencia(x.tipo),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
    lei: r.lei.map((p) => TEXTO_DA_PARTE[p]),
    exato: r.exato,
    fora: foraComNome(nomes, r.fora),
  };
}

function diaSeguinte(d: string): string {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + 1);
  return x.toISOString().slice(0, 10);
}

// ===== O que se grava ao publicar =====

export type NovoTurno = { data: string; turnoId: string; etiquetaId: string; colaboradorId: string; horaInicio: string | null; horaFim: string | null; pausaInicio: string | null; pausaFim: string | null };
export type VagaNova = { data: string; turnoId: string; etiquetaId: string; funcaoId: string };
/** `vagasDeAntes`: as vagas que já estavam na Escala e servem a um turno sem gente (a tela oferece as duas). */
export type PlanoDaPublicacao = { manter: string[]; tirar: string[]; por: NovoTurno[]; vagas: VagaNova[]; vagasDeAntes: LinhaDaEscala[]; vagasSemPosto: number };

/**
 * O plano do que se grava: o turno igual (a mesma pessoa, o mesmo dia, o mesmo posto, turno e pausa) fica como está, com o id dele;
 * o resto do que a montagem refaz sai, e entram os novos. A vaga sem gente cujo posto a montagem ocupou sai junto. Com
 * `criarVagas`, cada turno que faltou vira uma vaga na Escala (num posto livre da função), pronta para "Oferecer o turno".
 */
export function planoDaPublicacao(
  l: { antes: LinhaDaEscala[]; vagos: LinhaDaEscala[]; ocupados: Set<string>; postos: Map<string, string[]>; horarios: Map<string, TurnoDoMontador> },
  r: { turnos: TurnoMontado[]; semGente: { regraId: string; data: string; pede: number; tem: number }[] },
  funcoesDaRegra: Map<string, string[]>,
  criarVagas: boolean,
): PlanoDaPublicacao {
  const chave = (x: { colaboradorId: string | null; data: string; turnoId: string; etiquetaId: string }) => `${x.colaboradorId}|${x.data}|${x.turnoId}|${x.etiquetaId}`;
  const novos = new Map(r.turnos.map((t) => [chave(t), t]));
  const manter: string[] = [];
  const tirar: string[] = [];
  for (const a of l.antes) {
    const t = novos.get(chave(a));
    const h = t && l.horarios.has(t.turnoId) ? horarioDoTurno(t, l.horarios) : null;
    const igual =
      !!h &&
      hora(a.horaInicio) === hora(h.horaInicio) &&
      hora(a.horaFim) === hora(h.horaFim) &&
      hora(a.pausaInicio) === hora(h.pausaInicio) &&
      hora(a.pausaFim) === hora(h.pausaFim);
    if (igual) {
      manter.push(a.id);
      novos.delete(chave(a));
    } else tirar.push(a.id);
  }
  const posto = (e: string, d: string, t: string) => `${e}|${d}|${t}`;
  const tomados = new Set(l.ocupados);
  for (const t of r.turnos) tomados.add(posto(t.etiquetaId, t.data, t.turnoId));
  const vagosQueFicam: LinhaDaEscala[] = [];
  for (const v of l.vagos) {
    if (tomados.has(posto(v.etiquetaId, v.data, v.turnoId))) tirar.push(v.id);
    else {
      vagosQueFicam.push(v);
      tomados.add(posto(v.etiquetaId, v.data, v.turnoId));
    }
  }

  const vagas: VagaNova[] = [];
  const vagasDeAntes = new Set<LinhaDaEscala>();
  let vagasSemPosto = 0;
  if (criarVagas) {
    // O turno da vaga: o que a função mais usa na montagem (na falta, o que a loja mais usa).
    const usos = new Map<string, Map<string, number>>();
    for (const t of r.turnos)
      for (const f of [t.funcaoId, '*']) {
        const m = usos.get(f) ?? new Map<string, number>();
        m.set(t.turnoId, (m.get(t.turnoId) ?? 0) + 1);
        usos.set(f, m);
      }
    const maisUsado = (f: string) => [...(usos.get(f) ?? usos.get('*') ?? new Map<string, number>())].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];
    for (const s of r.semGente) {
      const funcoes = funcoesDaRegra.get(s.regraId) ?? [];
      const deAntes = vagosQueFicam.filter((v) => v.data === s.data && v.funcaoId && funcoes.includes(v.funcaoId));
      for (const v of deAntes) vagasDeAntes.add(v);
      const jaVagas = deAntes.length + vagas.filter((v) => v.data === s.data && funcoes.includes(v.funcaoId)).length;
      for (let falta = s.pede - s.tem - jaVagas; falta > 0; falta--) {
        let achou: VagaNova | null = null;
        for (const f of funcoes) {
          const t = maisUsado(f);
          const e = t && (l.postos.get(f) ?? []).find((id) => !tomados.has(posto(id, s.data, t)));
          if (t && e) {
            achou = { data: s.data, turnoId: t, etiquetaId: e, funcaoId: f };
            break;
          }
        }
        if (!achou) {
          vagasSemPosto++;
          continue;
        }
        tomados.add(posto(achou.etiquetaId, achou.data, achou.turnoId));
        vagas.push(achou);
      }
    }
  }
  return {
    manter,
    tirar,
    por: [...novos.values()].map((t) => ({ data: t.data, turnoId: t.turnoId, etiquetaId: t.etiquetaId, colaboradorId: t.colaboradorId, horaInicio: t.horaInicio ?? null, horaFim: t.horaFim ?? null, pausaInicio: t.pausaInicio, pausaFim: t.pausaFim })),
    vagas,
    vagasDeAntes: [...vagasDeAntes],
    vagasSemPosto,
  };
}
