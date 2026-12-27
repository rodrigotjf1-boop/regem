import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { janelaDoTurno } from '../ponto-oficial/dados';
import { TOLERANCIA_POR_MARCACAO_MIN } from '../ponto-oficial/regras';
import { licencaDoPai } from './contas-dos-prazos';
import { SEM_DETALHES, type DetalhesDaGaveta } from './gaveta-do-prazo';
import { familiaDoHistorico, passoDoHistorico, podeDesfazer, type EventoGravado, type PassoDoHistorico, type TipoDoEvento } from './historico-dos-prazos';
import { feriasDaPessoa, type LinhaDoPrazo } from './linhas-dos-prazos';
import { ehPresidente, linhas, listaPg, type Executor, type Visao } from './prazos-pessoas.comum';
import type { PessoaLida } from './prazos-pessoas.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE SÓ A GAVETA ABERTA LÊ: o que o ponto e a Escala mostram desta pessoa, no período que interessa ao prazo. São contagens: nenhuma
// compara pessoas, e o motivo de uma falta nunca é lido. O que não dá para saber sai nulo, e a frase diz isso em vez de "nenhuma".

/** A experiência tem no máximo 90 dias: sem o dia da admissão, olha até aqui atrás. */
const PERIODO_DA_EXPERIENCIA = 90;
/** Quem chega cedo bate antes do turno: a entrada dele é a primeira marca desde tantas horas antes. */
const ANTES_DO_TURNO_MS = 3 * 3_600_000;

export async function lerDetalhes(ex: Executor, tenantId: string, l: LinhaDoPrazo, x: PessoaLida, agora: Date): Promise<DetalhesDaGaveta> {
  const { p, loja } = x;
  const t = sql`${tenantId}::uuid`;
  const quem = sql`${p.id}::uuid`;
  switch (l.tipo) {
    case 'exper': {
      const de = p.admissao ?? somarDias(loja.hoje, -PERIODO_DA_EXPERIENCIA);
      const { faltas, turnos } = await naEscala(ex, t, quem, de, loja.hoje);
      return { ...SEM_DETALHES, faltas, atrasos: await atrasosEm(ex, t, quem, turnos, agora), tarefasFeitas: await tarefasFeitas(ex, t, quem, de, loja.hoje) };
    }
    case 'ferias': {
      const f = feriasDaPessoa(p, loja.hoje);
      if (!f) return SEM_DETALHES;
      const { faltas } = await naEscala(ex, t, quem, f.inicio, f.fim < loja.hoje ? f.fim : loja.hoje);
      const outros = x.funcaoId
        ? linhas(
            await ex.execute(sql`
              select distinct c.nome
                from dia_especial d
                join colaborador c on c.id = d.colaborador_id and c.tenant_id = d.tenant_id and c.deleted_at is null and c.status = 'ativo'
               where d.tenant_id = ${t} and d.tipo = 'ferias' and d.deleted_at is null and c.id <> ${quem} and c.funcao_id = ${x.funcaoId}::uuid
                 and c.unidade_id is not distinct from ${loja.id}::uuid
                 and d.data <= ${f.limite}::date and coalesce(d.data_fim, d.data) >= ${loja.hoje}::date
               order by c.nome`),
          )
        : [];
      return { ...SEM_DETALHES, faltas, outrosDeFerias: outros.map((o) => String(o.nome).trim()) };
    }
    case 'pai': {
      const { inicio, fim } = licencaDoPai(p.licenca!.dia);
      const [n] = linhas(
        await ex.execute(sql`
          select count(*)::int as da_loja, (count(*) filter (where a.colaborador_id = ${quem}))::int as dela
            from escala_alocacao a
           where a.tenant_id = ${t} and a.deleted_at is null and a.status = 'ativa' and a.data between ${inicio}::date and ${fim}::date
             and a.unidade_id is not distinct from ${loja.id}::uuid`),
      );
      // Ninguém escalado na loja nesses dias: a escala ainda não foi montada, e zero turno não quer dizer que ela folga.
      return { ...SEM_DETALHES, turnosNaLicenca: Number(n?.da_loja ?? 0) > 0 ? Number(n.dela) : null };
    }
    default:
      return SEM_DETALHES;
  }
}

interface Turno {
  inicio: Date;
  fim: Date;
}

/** As faltas sem justificativa e os turnos que ela trabalhou, entre dois dias. Sem turno nenhum no período, não dá para dizer. */
async function naEscala(ex: Executor, t: SQL, quem: SQL, de: string, ate: string): Promise<{ faltas: number | null; turnos: Turno[] }> {
  const lidos = linhas(
    await ex.execute(sql`
      select to_char(a.data, 'YYYY-MM-DD') as data, a.presenca, a.status, u.timezone as fuso,
             to_char(coalesce(a.hora_inicio_override, tu.hora_inicio), 'HH24:MI') as inicio, to_char(coalesce(a.hora_fim_override, tu.hora_fim), 'HH24:MI') as fim
        from escala_alocacao a
        join unidade u on u.id = a.unidade_id and u.tenant_id = a.tenant_id
        left join turno tu on tu.id = a.turno_id and tu.tenant_id = a.tenant_id
       where a.tenant_id = ${t} and a.colaborador_id = ${quem} and a.deleted_at is null and a.data between ${de}::date and ${ate}::date
       order by a.data`),
  );
  const faltou = (l: { presenca: unknown }): boolean => l.presenca === 'falta_injustificada' || l.presenca === 'falta_justificada';
  const turnos = lidos
    .filter((l) => l.status === 'ativa' && l.inicio && l.fim && !faltou(l as { presenca: unknown }))
    .map((l) => janelaDoTurno({ data: l.data, inicio: l.inicio, fim: l.fim }, fusoValido(l.fuso)))
    .filter((j): j is Turno => j !== null);
  return { faltas: lidos.length ? new Set(lidos.filter((l) => l.presenca === 'falta_injustificada').map((l) => l.data)).size : null, turnos };
}

/** As entradas que ela bateu, no terminal do Regem ou no relógio da Secullum. */
async function atrasosEm(ex: Executor, t: SQL, quem: SQL, turnos: readonly Turno[], agora: Date): Promise<number | null> {
  const passados = turnos.filter((x) => x.inicio.getTime() <= agora.getTime());
  if (!passados.length) return null;
  const de = new Date(Math.min(...passados.map((x) => x.inicio.getTime())) - ANTES_DO_TURNO_MS).toISOString();
  const ate = new Date(Math.max(...passados.map((x) => x.fim.getTime()))).toISOString();
  const marcas = linhas(
    await ex.execute(sql`
      select m.marcado_em as em from ponto_marcacao m
       where m.tenant_id = ${t} and m.colaborador_id = ${quem} and m.tipo = 'entrada' and m.marcado_em between ${de}::timestamptz and ${ate}::timestamptz
      union all
      select (s.data + s.hora::time) at time zone coalesce(u.timezone, 'America/Sao_Paulo')
        from colaborador c
        join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
        join secullum_marcacao s on s.tenant_id = c.tenant_id and s.cpf = dp.cpf
        left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
       where c.tenant_id = ${t} and c.id = ${quem} and s.data between (${de}::timestamptz)::date - 1 and (${ate}::timestamptz)::date + 1
       order by em`),
  ).map((m) => new Date(m.em));
  return contarAtrasos(passados, marcas);
}

/** Quantos turnos começaram com a primeira marca depois da tolerância. O turno sem marca não é atraso: é falta, ou esqueceu de bater. */
export function contarAtrasos(turnos: readonly Turno[], marcas: readonly Date[]): number | null {
  let comMarca = 0;
  let atrasos = 0;
  for (const { inicio, fim } of turnos) {
    const primeira = marcas.find((m) => m.getTime() >= inicio.getTime() - ANTES_DO_TURNO_MS && m.getTime() <= fim.getTime());
    if (!primeira) continue;
    comMarca++;
    if (primeira.getTime() > inicio.getTime() + TOLERANCIA_POR_MARCACAO_MIN * 60_000) atrasos++;
  }
  return comMarca ? atrasos : null;
}

/** Quantos passos a gaveta mostra: a contagem é sempre a inteira. */
const PASSOS_NA_GAVETA = 20;

/** As colunas de um evento, como a tela as lê. Sem `comValores`, o nome do dado "salário" sai da lista do que foi dito. */
export const colunasDoEvento = (e: SQL, comValores: boolean): SQL => sql`
  ${e}.id::text as id, ${e}.tipo, ${e}.chave, ${e}.acao, to_char(${e}.dia, 'YYYY-MM-DD') as dia, to_char(${e}.ate, 'YYYY-MM-DD') as ate, ${e}.assunto,
  ${comValores ? sql`${e}.campos` : sql`array_remove(${e}.campos, 'salario')`} as campos, ${e}.quem_id::text as por, ${e}.quem_nome as nome, ${e}.perfil, ${e}.criado_em as em,
  exists (select 1 from prazo_pessoa_evento d where d.desfaz = ${e}.id) as foi_desfeito`;

export const comoEvento = (l: { [coluna: string]: any }, desfez: EventoGravado['desfez'] = null): EventoGravado => ({
  id: l.id, tipo: l.tipo, chave: l.chave, acao: l.acao, dia: l.dia ?? null, ate: l.ate ?? null, assunto: l.assunto ?? null, campos: Array.isArray(l.campos) ? l.campos : [],
  por: l.por ?? null, nome: l.nome ?? null, perfil: l.perfil ?? null, em: new Date(l.em).toISOString(), foiDesfeito: l.foi_desfeito === true, desfez,
});

export interface Historico {
  /** Quantos passos há ao todo: a tela mostra os mais novos. */
  total: number;
  itens: PassoDoHistorico[];
}

/** O que aconteceu com este prazo e com os parentes dele, do mais novo ao mais antigo. */
export const lerHistorico = (ex: Executor, u: AuthUser, v: Visao, l: LinhaDoPrazo, mexe: boolean, hoje: string, agora: Date): Promise<Historico> =>
  lerPassos(ex, u, v, l.colaboradorId ? { pessoa: l.colaboradorId } : { convencao: l.id.split('_')[1] }, familiaDoHistorico(l.tipo), { mexe, chave: l.chave }, hoje, agora);

/** O que aconteceu com uma convenção: na ficha dela, nada se desfaz. */
export const lerHistoricoDaConvencao = (ex: Executor, u: AuthUser, v: Visao, convencao: string, hoje: string, agora: Date): Promise<Historico> =>
  lerPassos(ex, u, v, { convencao }, familiaDoHistorico('base'), { mexe: false, chave: null }, hoje, agora);

/** O que é só do presidente nem é lido para os outros. */
async function lerPassos(
  ex: Executor, u: AuthUser, v: Visao, de: { pessoa: string } | { convencao: string }, tipos: readonly TipoDoEvento[], agoraE: { mexe: boolean; chave: string | null },
  hoje: string, agora: Date,
): Promise<Historico> {
  const deQuem = 'pessoa' in de ? sql`e.colaborador_id = ${de.pessoa}::uuid` : sql`e.convencao_id = ${de.convencao}::uuid`;
  const lidos = linhas(
    await ex.execute(sql`
      select ${colunasDoEvento(sql`e`, v.comValores)}, (count(*) over ())::int as total, x.id is not null as desfez,
             x.tipo as x_tipo, x.acao as x_acao, to_char(x.dia, 'YYYY-MM-DD') as x_dia, to_char(x.ate, 'YYYY-MM-DD') as x_ate, x.criado_em as x_em
        from prazo_pessoa_evento e
        left join prazo_pessoa_evento x on x.id = e.desfaz and x.tenant_id = e.tenant_id
       where e.tenant_id = ${v.tenantId}::uuid and ${deQuem} and e.tipo = any(${listaPg(tipos)}::text[])
         ${v.comValores ? sql`` : sql`and not e.so_presidente`}
       order by e.ordem desc limit ${PASSOS_NA_GAVETA}`),
  );
  const quem = { mexe: agoraE.mexe, ehPresidente: ehPresidente(u) };
  return {
    total: Number(lidos[0]?.total ?? 0),
    itens: lidos.map((y) => {
      const e = comoEvento(y, y.desfez ? { tipo: y.x_tipo, acao: y.x_acao, dia: y.x_dia ?? null, ate: y.x_ate ?? null, assunto: null, campos: [], em: new Date(y.x_em).toISOString() } : null);
      return passoDoHistorico(e, u.colaboradorId, hoje, podeDesfazer(e, quem, agoraE.chave, agora));
    }),
  };
}

/** Das tarefas que já eram dela no período, quantas em cada cem foram feitas. A que ninguém podia fazer não conta. Sem tarefa: nulo. */
async function tarefasFeitas(ex: Executor, t: SQL, quem: SQL, de: string, hoje: string): Promise<number | null> {
  const [n] = linhas(
    await ex.execute(sql`
      select count(*)::int as todas, (count(*) filter (where i.estado = 'feita'))::int as feitas
        from tarefa_instancia i
       where i.tenant_id = ${t} and i.colaborador_resolvido_id = ${quem} and i.deleted_at is null and i.estado <> 'impossibilitada' and i.data >= ${de}::date
         and (i.data < ${hoje}::date or (i.data = ${hoje}::date and i.estado = 'feita'))`),
  );
  const todas = Number(n?.todas ?? 0);
  return todas ? Math.round((Number(n.feitas) / todas) * 100) : null;
}
