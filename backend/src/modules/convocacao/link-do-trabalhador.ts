import { NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { codigoTemFormato, hashDoCodigo, nomeDaLoja, novoCodigo } from '../admissao/link-da-admissao';
import { baseDoApp } from '../vagas/pagina-para-o-robo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LINK DA PÁGINA DO TRABALHADOR (frente 3 da contratação; protótipo, aba "Convocação", seção 6; mig 590 `trabalhador_link`).
// O trabalhador não tem login: o código de 32 letras que chega no WhatsApp abre a página `/t/<código>` com os turnos DELE
// (e só dele). É o mesmo código da admissão (`randomBytes(24)` em base64url; no banco só o sha256, índice único) — o protótipo
// mostra 8 letras só para ilustrar. Vale 7 dias [confirmar com o dono]; cada aviso (e, na fase 7, cada convocação) gera um
// código novo, e qualquer um ainda válido abre a página.

export { codigoTemFormato, hashDoCodigo, novoCodigo };

/** Quantos dias o link vale [confirmar com o dono]. */
export const VALIDADE_DO_LINK_DO_TRABALHADOR_DIAS = 7;

/** O endereço da página sem o código (`${APP_URL}/t`) — o mesmo no link e no botão do modelo da Meta (`/t/{{1}}`). */
export function enderecoDaPaginaDoTrabalhador(): string {
  return `${baseDoApp()}/t`;
}

/** O endereço da página: `${APP_URL}/t/<código>`. */
export function linkDoTrabalhador(codigo: string): string {
  return `${enderecoDaPaginaDoTrabalhador()}/${codigo}`;
}

/**
 * Os links novos, um por pessoa, numa instrução só (dentro da transação de quem chama — a oferta). Devolve o código de cada
 * pessoa (só na memória: o banco guarda o resumo). A validade conta da hora do BANCO (V144).
 */
export async function criarLinksDoTrabalhador(
  tx: any,
  p: { tenantId: string; unidadeId: string | null; colaboradorIds: string[] },
): Promise<Map<string, string>> {
  const codigos = new Map<string, string>();
  const ids = [...new Set(p.colaboradorIds)];
  if (!ids.length) return codigos;
  for (const id of ids) codigos.set(id, novoCodigo());
  const pessoas = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
  const resumos = sql.join(ids.map((id) => sql`${hashDoCodigo(codigos.get(id)!)}`), sql`, `);
  await tx.execute(sql`
    insert into trabalhador_link (tenant_id, unidade_id, colaborador_id, codigo_hash, vence_em)
    select ${p.tenantId}::uuid, ${p.unidadeId}::uuid, x.colaborador_id, x.codigo_hash,
           clock_timestamp() + make_interval(days => ${VALIDADE_DO_LINK_DO_TRABALHADOR_DIAS}::int)
      from unnest(array[${pessoas}]::uuid[], array[${resumos}]::text[]) as x(colaborador_id, codigo_hash)`);
  return codigos;
}

/**
 * O nome da loja que a pessoa vê no aviso e na página: o nome público (o mesmo da admissão — `nomeDaLoja`) e, quando a loja
 * tem nome próprio que ele não traz, " · <loja>" ("Burger da Praça · Centro", como o protótipo).
 */
export async function lojaParaOTrabalhador(conn: any, tenantId: string, unidadeId: string | null): Promise<string> {
  const marca = await nomeDaLoja(conn, tenantId, unidadeId);
  if (!unidadeId) return marca;
  const r: any = await conn.execute(sql`
    select btrim(coalesce(nome, '')) as nome from unidade where id = ${unidadeId}::uuid and tenant_id = ${tenantId}::uuid`);
  const loja = String((r.rows ?? r)[0]?.nome ?? '');
  if (!loja || marca.toLocaleLowerCase('pt-BR').includes(loja.toLocaleLowerCase('pt-BR'))) return marca;
  return `${marca} · ${loja}`;
}

/** O link de um código ainda no prazo, com a pessoa dele. */
export interface LinkVivo {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  colaboradorId: string;
  primeiroNome: string;
}

/** A resposta do link errado, vencido ou de outra pessoa: a MESMA em todos os casos (ninguém descobre se o código existe). */
export function linkVencido(): NotFoundException {
  return new NotFoundException({ message: 'Este link venceu.', vencido: true });
}

/**
 * O link do código, no prazo (a hora do BANCO — V144), com a pessoa viva da mesma empresa. Nulo = a resposta de "vencido". Código
 * fora do formato nem consulta o banco. Uma função só para a página inteira: as convocações, os turnos e as contas.
 */
export async function linkVivoPeloCodigo(db: any, codigo: unknown): Promise<LinkVivo | null> {
  if (!codigoTemFormato(codigo)) return null;
  const r: any = await db.execute(sql`
    select l.id::text as id, l.tenant_id::text as tenant_id, l.unidade_id::text as unidade_id,
           l.colaborador_id::text as colaborador_id,
           split_part(btrim(coalesce(nullif(btrim(dp.nome_social), ''), c.nome, '')), ' ', 1) as primeiro_nome
      from trabalhador_link l
      join colaborador c on c.id = l.colaborador_id and c.tenant_id = l.tenant_id and c.deleted_at is null
      left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
     where l.codigo_hash = ${hashDoCodigo(codigo)} and l.vence_em > now()`);
  const l = (r?.rows ?? r ?? [])[0];
  if (!l) return null;
  return {
    id: String(l.id),
    tenantId: String(l.tenant_id),
    unidadeId: l.unidade_id ? String(l.unidade_id) : null,
    colaboradorId: String(l.colaborador_id),
    primeiroNome: String(l.primeiro_nome ?? '').trim(),
  };
}
