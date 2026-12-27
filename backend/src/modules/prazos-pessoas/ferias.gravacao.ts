import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import type { DrizzleDB } from '../../db/drizzle.module';
import { DiaEspecialService } from '../dia-especial/dia-especial.service';
import { gravarEvento } from './eventos.gravacao';
import type { FeriasEmAberto, FeriasNaEscala } from './ferias-em-aberto';
import { linhas, quemFaz, type Executor } from './prazos-pessoas.comum';
import type { PessoaLida } from './prazos-pessoas.leitura';

// AS FÉRIAS COMBINADAS são três gravações que andam juntas: a Escala (é dela que saem as datas que valem), o período de 12 meses a que
// pertencem e o histórico. Combinar grava as três, e desfazer volta as três, sempre na mesma transação. Quem mexe na Escala é o serviço
// dela, sem mudar nada nele: os turnos desses dias saem como quando as férias são marcadas por lá.

const naEscala = (tx: Executor): DiaEspecialService => new DiaEspecialService(tx as unknown as DrizzleDB);

/** `<pessoa>:<início do período>:<férias>`: a pessoa e o período para o histórico, e as férias para achar o que desfazer. */
const chaveDas = (pessoa: string, inicio: string, ferias: string): string => `ferias:${pessoa}:${inicio}:${ferias}`;
/** O id das férias, da chave de quem combinou. */
export const feriasDaChave = (chave: string): string => chave.split(':')[3] ?? '';

export async function combinarFerias(
  tx: Executor, u: AuthUser, x: PessoaLida, f: FeriasEmAberto, q: { comeca: string; dias: number; pedido: string },
): Promise<{ diaEspecial: string; termina: string; turnos: number }> {
  const { p } = x;
  const termina = somarDias(q.comeca, q.dias - 1);
  // O nome é o que a tela da Escala dá: lá, as daqui e as de lá são iguais.
  const { id: diaEspecial, desmarcadas } = await naEscala(tx).create(u.tenantId, { data: q.comeca, dataFim: termina, tipo: 'ferias', nome: `Férias — ${p.nome}`, colaboradorId: p.id });
  const quem = quemFaz(u);
  const [{ id }] = linhas(
    await tx.execute(sql`
      insert into prazo_pessoa_ferias (tenant_id, colaborador_id, dia_especial_id, periodo, comeca, termina, dias, combinada_por, combinada_por_nome)
      values (${u.tenantId}::uuid, ${p.id}::uuid, ${diaEspecial}::uuid, ${f.numero}, ${q.comeca}::date, ${termina}::date, ${q.dias}, ${quem.id}::uuid, ${quem.nome})
      returning id::text as id`),
  );
  await gravarEvento(tx, u, { tipo: 'ferias', chave: chaveDas(p.id, f.inicio, id), acao: 'combinou', colaboradorId: p.id, dia: q.comeca, ate: termina, pedido: q.pedido });
  return { diaEspecial, termina, turnos: desmarcadas };
}

/** Tira daqui e da Escala, e devolve a linha do histórico que combinou, para quem grava dizer o que foi desfeito. */
export async function tirarFerias(tx: Executor, u: AuthUser, pessoa: string, m: FeriasNaEscala): Promise<string> {
  await naEscala(tx).remover(u.tenantId, m.id);
  const quem = quemFaz(u);
  await tx.execute(sql`
    update prazo_pessoa_ferias set desfeita_em = clock_timestamp(), desfeita_por = ${quem.id}::uuid, desfeita_por_nome = ${quem.nome}
     where id = ${m.combinada!.id}::uuid and tenant_id = ${u.tenantId}::uuid and desfeita_em is null`);
  const [e] = linhas(
    await tx.execute(sql`
      select id::text as id from prazo_pessoa_evento
       where tenant_id = ${u.tenantId}::uuid and colaborador_id = ${pessoa}::uuid and acao = 'combinou' and split_part(chave, ':', 4) = ${m.combinada!.id}`),
  );
  return e.id;
}

/** As férias na Escala de um combinado, pela chave dele: o mesmo toque que volta acha o que já gravou. */
export async function escalaDaChave(ex: Executor, tenantId: string, chave: string): Promise<string> {
  const [l] = linhas(
    await ex.execute(sql`select dia_especial_id::text as id from prazo_pessoa_ferias where id = ${feriasDaChave(chave)}::uuid and tenant_id = ${tenantId}::uuid`),
  );
  return l.id;
}
