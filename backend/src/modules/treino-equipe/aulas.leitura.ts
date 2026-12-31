import { sql } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import type { LojaNoSalao } from '../regras-do-salao/base-do-salao.service';
import { lerEquipe, lerTurnos, type PessoaDaEquipe, type TurnosLidos } from '../regras-do-salao/equipe-e-turnos';
import { emMicros, instanteDoApp, linhas, listaPg, type Executor } from '../regras-do-salao/salao.comum';
import {
  DIAS_PARA_A_FRENTE, ehNova, ERROS, fezAAula, fraseDaGenteNova, ORDEM_DAS_AULAS, quandoChegam, semanaDe, situacaoDaAula, type AulaNaConta, type Erro, type Motivo, type NoRelogio, type SituacaoDaAula, type TurnoDaPessoa,
} from './contas-do-treino';
import { chaveDoProcedimento, lerProcedimentos, type Origem, type ProcedimentoDaCasa } from './procedimentos-da-casa';
import type { TextoDaAula } from './so-do-procedimento';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS AULAS COMO O BANCO AS CONHECE, prontas para a lista, a gaveta, o celular de quem trabalha e o Mister. É a única leitura delas: a regra de
// quem recebe, de quando chega e de "mudou, refazer" é a de `contas-do-treino.ts`, aplicada aqui sobre o que está gravado agora.

export interface QuemRecebe {
  id: string;
  nome: string;
  novaDesde: string | null;
  feitoEm: string | null;
  lembradoEm: string | null;
}
export interface AulaGuardada {
  id: string;
  ordem: number;
  lojaId: string;
  origem: Origem;
  procedimentoId: string;
  procedimento: string;
  marca: string;
  versaoEm: string;
  motivo: Motivo;
  erro: Erro | null;
  erroQuantos: number | null;
  funcoes: string[];
  novos: boolean;
  /** Nulo: ela ainda é só a proposta. */
  texto: TextoDaAula | null;
  escritaPor: 'ia' | 'pessoa' | null;
  escrevendo: boolean;
  tentativas: number;
  versao: number;
  criadoEm: string;
  mandadaEm: string | null;
  mandadaPorNome: string | null;
  quem: QuemRecebe[];
}

/** Quem pediu há menos que isto ainda pode estar esperando a IA escrever. */
export const ESPERA_DA_IA_MS = 60_000;

const daLinha = (l: any, agora: number): AulaGuardada => ({
  id: String(l.id), ordem: Number(l.ordem), lojaId: String(l.lojaId), origem: l.origem, procedimentoId: String(l.procedimentoId), procedimento: String(l.procedimento), marca: String(l.marca), versaoEm: String(l.versaoEm),
  motivo: l.motivo, erro: l.erro ?? null, erroQuantos: l.erroQuantos === null ? null : Number(l.erroQuantos), funcoes: (l.funcoes ?? []).map(String), novos: l.novos === true,
  texto: l.nome === null ? null : { nome: String(l.nome), passos: l.passos.map(String), pergunta: String(l.pergunta), certa: String(l.certa), erradas: l.erradas.map(String), passoCerto: Number(l.passoCerto) },
  escritaPor: l.escritaPor ?? null, escrevendo: l.iaEscrevendo === true && l.iaEm !== null && Number(l.iaEm) > agora - ESPERA_DA_IA_MS, tentativas: Number(l.tentativas), versao: Number(l.versao), criadoEm: String(l.criadoEm),
  mandadaEm: l.mandadaEm ?? null, mandadaPorNome: l.mandadaPorNome ?? null,
  quem: (l.quem ?? []).map((q: any): QuemRecebe => ({ id: String(q.id), nome: String(q.nome), novaDesde: q.nova ?? null, feitoEm: q.feito ?? null, lembradoEm: q.lembrado ?? null })),
});

/** Só esta aula, ou só as mandadas que esta pessoa ainda não fez. */
export interface SoEstas {
  aula?: string;
  pessoa?: string;
}
/** As aulas vivas de cada loja, na ordem em que nasceram. */
export async function lerAulas(ex: Executor, tenantId: string, lojas: readonly string[], agora: number, so: SoEstas = {}): Promise<AulaGuardada[]> {
  if (!lojas.length) return [];
  const estas = [
    so.aula ? sql`and a.id = ${so.aula}::uuid` : sql``,
    so.pessoa
      ? sql`and a.mandada_em is not null and exists (select 1 from treino_quem m where m.aula_id = a.id and m.tenant_id = a.tenant_id and m.colaborador_id = ${so.pessoa}::uuid and (m.feito_em is null or m.feito_em < a.versao_em))`
      : sql``,
  ];
  return linhas(
    await ex.execute(sql`
      select a.id::text as id, a.ordem, a.unidade_id::text as "lojaId", a.origem, a.procedimento_id as "procedimentoId", a.procedimento, a.procedimento_marca as marca, ${emMicros(sql`a.versao_em`)} as "versaoEm",
             a.motivo, a.erro, a.erro_quantos as "erroQuantos", a.funcoes::text[] as funcoes, a.novos, a.nome, a.passos, a.passo_certo as "passoCerto", a.pergunta, a.certa, a.erradas, a.escrita_por as "escritaPor",
             a.ia_escrevendo as "iaEscrevendo", floor(extract(epoch from a.ia_em) * 1000)::float8 as "iaEm", a.ia_tentativas as tentativas, a.versao, ${emMicros(sql`a.criado_em`)} as "criadoEm",
             ${emMicros(sql`a.mandada_em`)} as "mandadaEm", a.mandada_por_nome as "mandadaPorNome",
             (select json_agg(json_build_object('id', q.colaborador_id, 'nome', btrim(c.nome), 'nova', to_char(q.nova_desde, 'YYYY-MM-DD'), 'feito', ${emMicros(sql`q.feito_em`)}, 'lembrado', ${emMicros(sql`q.lembrado_em`)})
                              order by lower(c.nome) collate "C", c.id)
                from treino_quem q join colaborador c on c.id = q.colaborador_id and c.tenant_id = q.tenant_id and c.deleted_at is null
               where q.aula_id = a.id and q.tenant_id = a.tenant_id) as quem
        from treino_aula a
       where a.tenant_id = ${tenantId}::uuid and a.unidade_id = any(${listaPg(lojas)}::uuid[]) and a.apagada_em is null ${sql.join(estas, sql` `)}
       order by a.ordem`),
  ).map((l) => daLinha(l, agora));
}

export interface ConfigDoTreino {
  porSemana: number;
  porErro: number;
  versao: number;
}
export const CONFIG_DO_TREINO: ConfigDoTreino = { porSemana: 2, porErro: 5, versao: 0 };
export async function lerConfig(ex: Executor, tenantId: string, lojas: readonly string[]): Promise<(loja: string) => ConfigDoTreino> {
  const lidas = lojas.length
    ? linhas(await ex.execute(sql`select unidade_id::text as id, por_semana as semana, por_erro as erro, versao from treino_config where tenant_id = ${tenantId}::uuid and unidade_id = any(${listaPg(lojas)}::uuid[])`))
    : [];
  const porLoja = new Map(lidas.map((l) => [String(l.id), { porSemana: Number(l.semana), porErro: Number(l.erro), versao: Number(l.versao) }]));
  return (loja) => porLoja.get(loja) ?? CONFIG_DO_TREINO;
}

// ─── A aula com o procedimento de agora ──────────────────────────────────────

/** A aula com o que o procedimento dela diz hoje, quem ainda trabalha na loja e o que falta. */
export interface AulaDeAgora {
  aula: AulaGuardada;
  loja: LojaNoSalao;
  /** O procedimento como está agora. Nulo: saiu do ar, e a aula não é mandada nem chega. */
  procedimento: ProcedimentoDaCasa | null;
  mudou: boolean;
  /** Quando ele mudou. Nulo: não mudou, ou quem o guarda não anota a data. */
  mudouEm: string | null;
  /** Os números que as contas pedem, com a versão que vale agora. */
  conta: AulaNaConta;
  situacao: SituacaoDaAula;
  /** Quem recebe e ainda trabalha na loja. Antes de mandar, quem ela alcançaria. */
  quem: QuemRecebe[];
}

/** O microssegundo seguinte, no mesmo formato: a mudança vem sempre depois do que já foi mandado. */
const depoisDe = (instante: string): string => {
  const [, base, micros] = /^(.*\.)(\d{6})Z$/.exec(instante)!;
  const n = Number(micros) + 1;
  return n < 1_000_000 ? `${base}${String(n).padStart(6, '0')}Z` : instanteDoApp(Date.parse(`${base.slice(0, -1)}Z`) + 1000);
};

const maisTarde = (instantes: readonly string[]): string => instantes.reduce((a, b) => (b > a ? b : a));

/** Quem a aula alcança, pela função: a do procedimento, ou a equipe toda. */
export const alcanca = (a: Pick<AulaGuardada, 'funcoes'>, equipe: readonly PessoaDaEquipe[]): PessoaDaEquipe[] =>
  a.funcoes.length ? equipe.filter((p) => p.funcaoId !== null && a.funcoes.includes(p.funcaoId)) : [...equipe];

export function deAgora(aula: AulaGuardada, loja: LojaNoSalao, procedimento: ProcedimentoDaCasa | null, equipe: readonly PessoaDaEquipe[]): AulaDeAgora {
  const mudou = !!procedimento && procedimento.marca !== aula.marca;
  const naLoja = new Set(equipe.map((p) => p.id));
  const guardados = aula.quem.filter((q) => naLoja.has(q.id));
  const quem = aula.mandadaEm || guardados.length ? guardados : alcanca(aula, equipe).map((p): QuemRecebe => ({ id: p.id, nome: p.nome, novaDesde: null, feitoEm: null, lembradoEm: null }));
  // Mudou depois de mandada: quem já fez vê de novo, mesmo quando o procedimento guarda o texto novo sem mexer na data dele.
  const minima = mudou && aula.mandadaEm ? depoisDe(maisTarde([aula.mandadaEm, ...aula.quem.flatMap((q) => q.feitoEm ?? [])])) : aula.versaoEm;
  const versaoEm = mudou ? maisTarde([procedimento.versaoEm, minima]) : aula.versaoEm;
  const mudouEm = mudou && (!aula.mandadaEm || procedimento.versaoEm > aula.mandadaEm) ? procedimento.versaoEm : null;
  const conta: AulaNaConta = { versaoEm, mandadaEm: aula.mandadaEm, quem: quem.map((q) => ({ pessoaId: q.id, feitoEm: q.feitoEm })) };
  return { aula, loja, procedimento, mudou, mudouEm, conta, situacao: situacaoDaAula(conta), quem };
}

/** Ela pode chegar a alguém: mandada, com o procedimento no ar e sem mudança esperando o gestor. */
export const estaNoAr = (a: AulaDeAgora): boolean => !!a.aula.texto && !!a.procedimento && (a.situacao === 'noar' || a.situacao === 'feita');
export const falta = (a: AulaDeAgora, q: QuemRecebe): boolean => !fezAAula(a.conta, { feitoEm: q.feitoEm });

export interface LidoDosTreinos {
  lojas: LojaNoSalao[];
  aulas: AulaDeAgora[];
  equipe: ReadonlyMap<string, PessoaDaEquipe[]>;
  config(loja: string): ConfigDoTreino;
}

/** Tudo o que a lista e a rotina perguntam, com os procedimentos das aulas lidos uma vez por loja. */
export async function lerTreinos(ex: Executor, tenantId: string, lojas: LojaNoSalao[], agora: number, so: SoEstas = {}): Promise<LidoDosTreinos> {
  const guardadas = await lerAulas(ex, tenantId, lojas.map((l) => l.id), agora, so);
  const comAula = so.aula || so.pessoa ? lojas.filter((l) => guardadas.some((a) => a.lojaId === l.id)) : lojas;
  const equipe = await lerEquipe(ex, tenantId, comAula);
  const config = await lerConfig(ex, tenantId, comAula.map((l) => l.id));
  const aulas: AulaDeAgora[] = [];
  for (const loja of comAula) {
    const dela = guardadas.filter((a) => a.lojaId === loja.id);
    if (!dela.length) continue;
    const pedidos = [...new Map(dela.map((a) => [chaveDoProcedimento({ origem: a.origem, id: a.procedimentoId }), { origem: a.origem, id: a.procedimentoId }])).values()];
    const noAr = new Map((await lerProcedimentos(ex, tenantId, { id: loja.id, hoje: loja.hoje, uf: loja.lugar?.uf ?? null }, pedidos)).map((p) => [chaveDoProcedimento(p), p]));
    for (const a of dela) aulas.push(deAgora(a, loja, noAr.get(chaveDoProcedimento({ origem: a.origem, id: a.procedimentoId })) ?? null, equipe.get(loja.id) ?? []));
  }
  return { lojas: comAula, aulas, equipe, config };
}

export const naOrdem = (l: readonly AulaDeAgora[]): AulaDeAgora[] => [...l].sort((a, b) => ORDEM_DAS_AULAS[a.situacao] - ORDEM_DAS_AULAS[b.situacao] || b.aula.ordem - a.aula.ordem);

// ─── Quando ela chega ────────────────────────────────────────────────────────

export const noRelogio = (loja: Pick<LojaNoSalao, 'relogio'>, ms: number): NoRelogio => {
  const [h, m] = loja.relogio.hora(ms).split(':').map(Number);
  return { dia: loja.relogio.dia(ms), min: h * 60 + m };
};

/** A fila de uma pessoa numa loja: as aulas no ar que ela ainda não fez. A que alguém mandou lembrar vem primeiro. */
export const filaDe = (pessoa: string, aulas: readonly AulaDeAgora[]): AulaDeAgora[] =>
  aulas
    .filter(estaNoAr)
    .flatMap((a) => {
      const q = a.quem.find((x) => x.id === pessoa);
      return q && falta(a, q) ? [{ a, lembrado: q.lembradoEm && q.lembradoEm > a.aula.mandadaEm! ? q.lembradoEm : '' }] : [];
    })
    .sort((x, y) => (x.lembrado && y.lembrado ? (x.lembrado < y.lembrado ? -1 : 1) : x.lembrado ? -1 : y.lembrado ? 1 : x.a.aula.mandadaEm! < y.a.aula.mandadaEm! ? -1 : 1))
    .map((x) => x.a);

/** Os dias desta semana em que cada pessoa já fez uma aula, em qualquer loja da empresa: a semana dela é uma só. */
export async function feitasNaSemana(ex: Executor, tenantId: string, pessoas: readonly string[], loja: Pick<LojaNoSalao, 'hoje' | 'relogio'>): Promise<Map<string, string[]>> {
  if (!pessoas.length) return new Map();
  const segunda = loja.relogio.instante(semanaDe(loja.hoje), '00:00');
  const saida = new Map<string, string[]>();
  for (const l of linhas(
    await ex.execute(sql`
      select colaborador_id::text as pessoa, floor(extract(epoch from feito_em) * 1000)::float8 as em from treino_quem
       where tenant_id = ${tenantId}::uuid and colaborador_id = any(${listaPg(pessoas)}::uuid[]) and feito_em >= ${new Date(segunda).toISOString()}::timestamptz`),
  ))
    saida.set(String(l.pessoa), [...(saida.get(String(l.pessoa)) ?? []), loja.relogio.dia(Number(l.em))]);
  return saida;
}

/** Em que turno cada aula chega a cada pessoa: `chega(aula, pessoa)`. A que ainda não foi mandada entra no fim da fila, como se saísse agora. */
export async function quandoChega(ex: Executor, tenantId: string, loja: LojaNoSalao, aulas: readonly AulaDeAgora[], porSemana: number, agora: number): Promise<(aula: string, pessoa: string) => TurnoDaPessoa | null> {
  const daLoja = aulas.filter((a) => a.loja.id === loja.id);
  const pessoas = [...new Set(daLoja.flatMap((a) => a.quem.filter((q) => falta(a, q)).map((q) => q.id)))];
  const turnos: TurnosLidos = await lerTurnos(ex, tenantId, [{ id: loja.id, de: somarDias(loja.hoje, -1), ate: somarDias(loja.hoje, DIAS_PARA_A_FRENTE) }], pessoas);
  const feitas = await feitasNaSemana(ex, tenantId, pessoas, loja);
  const relogio = noRelogio(loja, agora);
  const porPessoa = new Map(
    pessoas.map((p) => {
      const fila = filaDe(p, daLoja);
      const esperando = daLoja.filter((a) => !estaNoAr(a) && a.quem.some((q) => q.id === p && falta(a, q)));
      return [p, quandoChegam({ turnos: turnos.de(loja.id, p), diasEmQueFez: feitas.get(p) ?? [], porSemana }, [...fila, ...esperando].map((a) => a.aula.id), relogio)];
    }),
  );
  return (aula, pessoa) => porPessoa.get(pessoa)?.get(aula) ?? null;
}

// ─── Por que agora ───────────────────────────────────────────────────────────

export const diaDaFrase = (dia: string, hoje: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}${dia.slice(0, 4) === hoje.slice(0, 4) ? '' : `/${dia.slice(0, 4)}`}`;

/** A frase do alto da gaveta e da faixa. */
export function porQueAgora(a: AulaDeAgora): string {
  const { loja, aula } = a;
  const noDia = (instante: string): string => diaDaFrase(loja.relogio.dia(Date.parse(instante)), loja.hoje);
  if (!a.procedimento) return `O procedimento "${aula.procedimento}" saiu do ar. Sem ele, a aula não chega a ninguém.`;
  if (a.mudou && aula.mandadaEm) return `O procedimento mudou${a.mudouEm ? ` em ${noDia(a.mudouEm)}` : ''}. Quem já fez vê de novo.`;
  if (aula.motivo === 'gente' && !aula.mandadaEm) {
    const novas = aula.quem.filter((q) => q.novaDesde && ehNova(q.novaDesde, loja.hoje)).map((q) => ({ id: q.id, nome: q.nome, primeiro: q.novaDesde! }));
    if (novas.length) return fraseDaGenteNova(novas, loja.hoje);
  }
  if (aula.motivo === 'erro' && aula.erro && !aula.mandadaEm) return ERROS[aula.erro].frase(aula.erroQuantos ?? 1, diaDaFrase(loja.relogio.dia(Date.parse(aula.criadoEm)), loja.hoje));
  if (!aula.mandadaEm) return `Sai do procedimento "${aula.procedimento}".`;
  return aula.novos ? 'Toda pessoa nova passa por esta.' : `Mandada em ${noDia(aula.mandadaEm)}.`;
}
