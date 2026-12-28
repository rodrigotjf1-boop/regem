import { SQL, sql } from 'drizzle-orm';
import { naLoja, quemFez } from '../dados-da-loja/dados.frases';
import { iso } from './casos.leitura';
import { Autor, linhas, listaPg, nomeDoAutor, type Executor, type Loja } from './fiscalizacao.comum';
import type { Orgao } from './fiscalizacao.regras';
import { VisitaDita, visitaNoAlto } from './visita.frases';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VISITA DO FISCAL (mig 633, `fiscalizacao_visita`; fase QF2): ler, e dar como acabada. Ela só tem três fins: ele deixou um papel, só orientou, ou foi engano. Nada
// daqui fala do papel: a visita é da loja, e o papel é do presidente.

export type ComoAcabou = 'papel' | 'orientou' | 'engano';
export interface VisitaLida {
  id: string;
  versao: number;
  lojaId: string;
  orgao: Orgao;
  comecouEm: Date;
  comecouPorId: string | null;
  comecouPor: string | null;
  fiscalNome: string | null;
  fiscalMatricula: string | null;
  saiuEm: Date | null;
  /** `null`: ainda não acabou. */
  acabou: ComoAcabou | null;
  /** Quantas vezes corrigiram quem veio: cada uma é outro aviso ao presidente. */
  correcoes: number;
  /** Desde quando se sabe quem veio: a última correção; sem ela, o começo. */
  sabidaEm: Date;
}

/** As correções de quem veio (alias `v`). A tela e a volta do Mister contam por aqui: é o que diz qual aviso é o desta visita. */
const CORRECOES = `from fiscalizacao_evento e where e.tenant_id = v.tenant_id and e.visita_id = v.id and e.tipo = 'visita_mudou' and e.detalhe->>'orgao' is not null`;
export const CORRECOES_DA_VISITA: SQL = sql.raw(`(select count(*)::int ${CORRECOES})`);

/** As visitas que `onde` escolhe (alias `v`), da mais antiga para a mais nova. `travar`: segura as linhas até o fim da transação. */
export async function lerVisitas(ex: Executor, tenantId: string, onde: SQL, travar = false): Promise<VisitaLida[]> {
  const r = linhas(
    await ex.execute(sql`
      select v.id::text as id, v.versao, v.unidade_id::text as "lojaId", v.orgao, ${iso('v.comecou_em')} as "comecouEm", v.comecou_por::text as "comecouPorId", v.comecou_por_nome as "comecouPor",
             v.fiscal_nome as "fiscalNome", v.fiscal_matricula as "fiscalMatricula", ${iso('v.saiu_em')} as "saiuEm", v.terminou_como as acabou,
             ${CORRECOES_DA_VISITA} as correcoes, ${iso(`coalesce((select max(e.criado_em) ${CORRECOES}), v.comecou_em)`)} as "sabidaEm"
        from fiscalizacao_visita v
       where v.tenant_id = ${tenantId}::uuid and ${onde}
       order by v.comecou_em, v.id ${travar ? sql`for update` : sql``}`),
  );
  return r.map((l) => ({
    ...l, versao: Number(l.versao), comecouEm: new Date(l.comecouEm), saiuEm: l.saiuEm ? new Date(l.saiuEm) : null, correcoes: Number(l.correcoes), sabidaEm: new Date(l.sabidaEm),
  }));
}

/** As que ainda não acabaram, nestas lojas. */
export async function lerAbertas(ex: Executor, tenantId: string, lojas: readonly Loja[]): Promise<VisitaLida[]> {
  return lojas.length ? lerVisitas(ex, tenantId, sql`v.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and v.terminou_em is null`) : [];
}

/** A visita como as frases a dizem: no relógio da loja dela, vista por quem olha. */
export const comoSeDiz = (v: VisitaLida, loja: Loja, eu: string, agora: Date): VisitaDita => ({
  orgao: v.orgao, loja: loja.nome, comecou: naLoja(v.comecouEm, loja.fuso), quem: quemFez(v.comecouPorId, v.comecouPor, eu), saiu: v.saiuEm ? naLoja(v.saiuEm, loja.fuso) : null, hoje: naLoja(agora, loja.fuso).dia,
});

/** A visita aberta, no alto da lista do presidente e da parte do gerente. */
export interface VisitaNoAlto { id: string; lojaId: string; titulo: string; texto: string }
export async function visitasNoAlto(ex: Executor, u: { tenantId: string; colaboradorId: string }, lojas: readonly Loja[], agora: Date): Promise<VisitaNoAlto[]> {
  const porId = new Map(lojas.map((l) => [l.id, l]));
  return (await lerAbertas(ex, u.tenantId, lojas)).map((v) => ({ id: v.id, lojaId: v.lojaId, ...visitaNoAlto(comoSeDiz(v, porId.get(v.lojaId)!, u.colaboradorId, agora)) }));
}

/** O que a loja anotou na visita, na ordem em que aconteceu. */
export interface DaVisita { fotos: { id: string; em: Date }[]; perguntas: { texto: string; em: Date }[] }
export async function lerDasVisitas(ex: Executor, tenantId: string, ids: readonly string[]): Promise<Map<string, DaVisita>> {
  const l = new Map<string, DaVisita>(ids.map((id) => [id, { fotos: [], perguntas: [] }]));
  if (!ids.length) return l;
  const fotos = linhas(
    await ex.execute(sql`
      select f.id::text as id, f.visita_id::text as visita, ${iso('f.criado_em')} as em from fiscalizacao_foto f
       where f.tenant_id = ${tenantId}::uuid and f.visita_id = any(${listaPg(ids)}::uuid[]) and f.tipo = 'visita' order by f.criado_em, f.id`),
  );
  for (const f of fotos) l.get(f.visita)?.fotos.push({ id: f.id, em: new Date(f.em) });
  const perguntas = linhas(
    await ex.execute(sql`
      select e.visita_id::text as visita, e.texto, ${iso('e.criado_em')} as em from fiscalizacao_evento e
       where e.tenant_id = ${tenantId}::uuid and e.visita_id = any(${listaPg(ids)}::uuid[]) and e.tipo = 'pergunta' order by e.ordem`),
  );
  for (const p of perguntas) l.get(p.visita)?.perguntas.push({ texto: p.texto, em: new Date(p.em) });
  return l;
}

/**
 * Dá a visita como acabada. A hora em que ele foi embora é a que alguém anotou; ninguém anotou, a de agora. No engano não houve fiscal nenhum, e hora nenhuma é
 * inventada. Quem chama já segurou a linha.
 */
export async function acabarAVisita(tx: Executor, quem: Autor, visitaId: string, como: ComoAcabou): Promise<void> {
  await tx.execute(sql`
    update fiscalizacao_visita
       set ${como === 'engano' ? sql`` : sql`saiu_em = coalesce(saiu_em, clock_timestamp()),`} terminou_em = clock_timestamp(), terminou_como = ${como}, terminou_por = ${quem.colaboradorId}::uuid,
           terminou_por_nome = ${nomeDoAutor(quem)}, versao = versao + 1
     where id = ${visitaId}::uuid and tenant_id = ${quem.tenantId}::uuid`);
}
