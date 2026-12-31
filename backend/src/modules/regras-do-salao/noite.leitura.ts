import { sql } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import type { LojaNoSalao } from './base-do-salao.service';
import {
  cursoValeNoDia, faixaDasHoras, fraseDaFaixa, horaDosMinutos, semNinguemComOCurso, trocaQueResolve, venceOCurso, type NoTurno, type SituacaoDaPlaca,
} from './contas-do-salao';
import { TURNO_QUE_VALE } from './equipe-e-turnos';
import { ehCerta } from './regra-daqui';
import { linhas, listaPg, type Executor } from './salao.comum';

// A NOITE DE SHOW, lida: a marca que a loja pôs, quem está na Escala naquela noite e quem tem o curso em dia. A Escala é só lida: aqui não há
// gravação nenhuma nela, e a troca que resolve é uma sugestão.

export interface NoiteGuardada {
  id: string;
  lojaId: string;
  dia: string;
  tocaDe: string;
  tocaAte: string;
  abre: string;
  fecha: string;
  /** Em centavos por pessoa. Nulo: sem couvert. */
  couvert: number | null;
  naPortaId: string | null;
  versao: number;
  desmarcada: boolean;
  naoTeve: boolean;
}

const COLUNAS = sql`n.id::text as id, n.unidade_id::text as "lojaId", to_char(n.dia, 'YYYY-MM-DD') as dia, n.toca_de as "tocaDe", n.toca_ate as "tocaAte", n.abre, n.fecha,
  n.couvert_centavos as couvert, n.na_porta_id::text as "naPortaId", n.versao, (n.desmarcada_em is not null) as desmarcada, n.nao_teve as "naoTeve"`;
const daLinha = (l: Record<string, unknown>): NoiteGuardada => ({
  id: String(l.id), lojaId: String(l.lojaId), dia: String(l.dia), tocaDe: String(l.tocaDe), tocaAte: String(l.tocaAte), abre: String(l.abre), fecha: String(l.fecha),
  couvert: l.couvert === null ? null : Number(l.couvert), naPortaId: (l.naPortaId as string | null) ?? null, versao: Number(l.versao), desmarcada: l.desmarcada === true, naoTeve: l.naoTeve === true,
});

/** As noites marcadas entre dois dias. As desmarcadas só voltam quando o show não aconteceu e quem pergunta as quer. */
export async function noitesEntre(ex: Executor, tenantId: string, lojas: readonly string[], de: string, ate: string, comAsQueNaoTiveram = false): Promise<NoiteGuardada[]> {
  if (!lojas.length) return [];
  return linhas(
    await ex.execute(sql`
      select ${COLUNAS} from salao_noite n
       where n.tenant_id = ${tenantId}::uuid and n.unidade_id = any(${listaPg(lojas)}::uuid[]) and n.dia between ${de}::date and ${ate}::date
         and (n.desmarcada_em is null ${comAsQueNaoTiveram ? sql`or n.nao_teve` : sql``})
       order by n.dia, n.unidade_id, n.desmarcada_em nulls first, n.id`),
  ).map(daLinha);
}
export async function umaNoite(ex: Executor, tenantId: string, loja: string, id: string): Promise<NoiteGuardada | null> {
  const [l] = linhas(await ex.execute(sql`select ${COLUNAS} from salao_noite n where n.id = ${id}::uuid and n.tenant_id = ${tenantId}::uuid and n.unidade_id = ${loja}::uuid`));
  return l ? daLinha(l) : null;
}

/** Quem está na Escala de cada noite, em minutos desde a meia-noite dela: o turno da véspera e o da madrugada seguinte entram no lugar certo. */
export async function escalaDasNoites(ex: Executor, tenantId: string, noites: readonly Pick<NoiteGuardada, 'id' | 'lojaId' | 'dia' | 'abre' | 'fecha'>[]): Promise<Map<string, NoTurno[]>> {
  const saida = new Map<string, NoTurno[]>(noites.map((n) => [n.id, []]));
  if (!noites.length) return saida;
  const pedidas = noites.flatMap((n) => [-1, 0, 1].map((d) => ({ noite: n.id, loja: n.lojaId, dia: somarDias(n.dia, d), soma: d * 1440 })));
  const lidas = linhas(
    await ex.execute(sql`
      select p.noite, p.soma, c.id::text as "pessoaId", btrim(c.nome) as nome, c.funcao_id::text as funcao,
             to_char(coalesce(e.hora_inicio_override, t.hora_inicio), 'HH24:MI') as de, to_char(coalesce(e.hora_fim_override, t.hora_fim), 'HH24:MI') as ate
        from jsonb_to_recordset(${JSON.stringify(pedidas)}::jsonb) as p(noite text, loja uuid, dia date, soma int)
        join escala_alocacao e on e.tenant_id = ${tenantId}::uuid and e.unidade_id = p.loja and e.data = p.dia
         and ${TURNO_QUE_VALE}
        join turno t on t.id = e.turno_id and t.tenant_id = e.tenant_id
        join colaborador c on c.id = e.colaborador_id and c.tenant_id = e.tenant_id and c.deleted_at is null
       order by p.dia, 6, lower(c.nome) collate "C", c.id`),
  );
  for (const l of lidas) {
    const n = noites.find((x) => x.id === l.noite)!;
    const aberto = faixaDasHoras(n.abre, n.fecha);
    const t = faixaDasHoras(String(l.de), String(l.ate));
    const de = t.de + Number(l.soma);
    const ate = t.ate + Number(l.soma);
    if (ate > aberto.de && de < aberto.ate) saida.get(n.id)!.push({ pessoaId: String(l.pessoaId), nome: String(l.nome), funcao: (l.funcao as string | null) ?? null, de, ate });
  }
  return saida;
}

export interface CursoGuardado {
  id: string;
  pessoaId: string;
  dia: string;
  /** A foto do certificado. Nula: ninguém guardou. */
  foto: string | null;
  porNome: string | null;
}
/** O curso mais novo de cada pessoa, sem os desfeitos. */
export async function cursosDe(ex: Executor, tenantId: string, pessoas: readonly string[]): Promise<Map<string, CursoGuardado>> {
  if (!pessoas.length) return new Map();
  const lidos = linhas(
    await ex.execute(sql`
      select distinct on (colaborador_id) id::text as id, colaborador_id::text as "pessoaId", to_char(dia, 'YYYY-MM-DD') as dia, foto_ref as foto, por_nome as "porNome" from salao_curso
       where tenant_id = ${tenantId}::uuid and colaborador_id = any(${listaPg([...new Set(pessoas)])}::uuid[]) and desfeito_em is null
       order by colaborador_id, dia desc, ordem desc`),
  );
  return new Map(lidos.map((l) => [String(l.pessoaId), { id: String(l.id), pessoaId: String(l.pessoaId), dia: String(l.dia), foto: (l.foto as string | null) ?? null, porNome: (l.porNome as string | null) ?? null }]));
}

/** O que falta para a noite, com as palavras prontas para a gaveta e para o Mister. */
export type FaltaNaNoite =
  | { tipo: 'couvert'; nome: string; porque: string }
  | { tipo: 'curso'; nome: string; porque: string }
  | { tipo: 'porta'; nome: string; porque: string };
export interface NoiteContada {
  noite: NoiteGuardada;
  turnos: NoTurno[];
  /** Quem tem o curso em dia na noite. */
  comOCurso: ReadonlySet<string>;
  faltam: FaltaNaNoite[];
  /** Os dois que trocam de turno e resolvem. */
  troca: [NoTurno, NoTurno] | null;
}

/** As contas da noite, com o que já foi lido. Puro. */
export function contarANoite(
  noite: NoiteGuardada, loja: Pick<LojaNoSalao, 'config' | 'regra'>, turnos: NoTurno[], cursos: ReadonlyMap<string, CursoGuardado>, placaDoCouvert: SituacaoDaPlaca | null,
): NoiteContada {
  const comOCurso = new Set(turnos.filter((t) => cursoValeNoDia(cursos.get(t.pessoaId)?.dia, noite.dia)).map((t) => t.pessoaId));
  const tem = (id: string) => comOCurso.has(id);
  const aberto = faixaDasHoras(noite.abre, noite.fecha);
  const faltam: FaltaNaNoite[] = [];
  if (noite.couvert !== null && (placaDoCouvert === 'falta' || placaDoCouvert === 'trocar'))
    faltam.push({ tipo: 'couvert', nome: 'Placa do couvert na entrada', porque: 'Sem o valor avisado antes, o cliente pode não pagar' });
  let troca: NoiteContada['troca'] = null;
  if (ehCerta(loja.regra('salao_curso'))) {
    const buracos = semNinguemComOCurso(turnos, tem, aberto);
    if (buracos.length) {
      troca = trocaQueResolve(turnos, tem, aberto);
      faltam.push({
        tipo: 'curso', nome: `Alguém com o curso, ${buracos.map(fraseDaFaixa).join(' e ')}`,
        porque: !turnos.length ? 'Ninguém está na escala desta noite ainda' : troca ? `Trocar ${troca[0].nome} com ${troca[1].nome} resolve` : 'Quem está na escala não tem o curso em dia',
      });
    }
  }
  if (!noite.naPortaId)
    faltam.push({
      tipo: 'porta', nome: 'Quem conta as pessoas na porta',
      porque: loja.config.lotacao ? `A licença diz ${loja.config.lotacao.toLocaleString('pt-BR')} ${loja.config.lotacao === 1 ? 'pessoa' : 'pessoas'}` : 'Diga também quantas pessoas a licença permite',
    });
  return { noite, turnos, comOCurso, faltam, troca };
}

/** Lê e conta as noites pedidas, todas de uma vez. `couvert`: a situação da placa do couvert em cada loja. */
export async function contarAsNoites(
  ex: Executor, tenantId: string, lojas: readonly LojaNoSalao[], noites: readonly NoiteGuardada[], couvert: ReadonlyMap<string, SituacaoDaPlaca>,
): Promise<NoiteContada[]> {
  const escala = await escalaDasNoites(ex, tenantId, noites);
  const cursos = await cursosDe(ex, tenantId, [...escala.values()].flat().map((t) => t.pessoaId));
  return noites.map((n) => contarANoite(n, lojas.find((l) => l.id === n.lojaId)!, escala.get(n.id)!, cursos, couvert.get(n.lojaId) ?? null));
}

/** Os turnos da noite como a tabela mostra: quem tem a mesma hora fica na mesma linha. */
export function turnosNaTela(c: NoiteContada, cursos: ReadonlyMap<string, CursoGuardado>): { horas: string; quem: { id: string; nome: string; comOCurso: boolean; vence: string | null }[] }[] {
  const porHora = new Map<string, NoTurno[]>();
  for (const t of c.turnos) {
    const chave = `${horaDosMinutos((t.de + 1440) % 1440)} às ${horaDosMinutos((t.ate + 1440) % 1440)}`;
    porHora.set(chave, [...(porHora.get(chave) ?? []), t]);
  }
  return [...porHora].map(([horas, quem]) => ({
    horas, quem: quem.map((t) => ({ id: t.pessoaId, nome: t.nome, comOCurso: c.comOCurso.has(t.pessoaId), vence: cursos.has(t.pessoaId) ? venceOCurso(cursos.get(t.pessoaId)!.dia) : null })),
  }));
}
