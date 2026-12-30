import { SQL, sql } from 'drizzle-orm';
import { idTarefaInstancia, uuidDeChave } from '../../common/id-deterministico';
import type { PontoLido } from './casos.leitura';
import { Autor, TEXTOS, anotar, linhas, listaPg, nomeDoAutor, recusar, type Executor } from './fiscalizacao.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A LOJA ARRUMA (QF-13): cada coisa que o fiscal apontou é também uma TAREFA da loja, a de sempre (Tarefas), com a gerência. Não há outra lista de tarefas:
// concluída lá, está feita aqui; dada como feita aqui, conclui a de lá. O título é o que a pessoa escreveu, e nada nele fala do papel, da multa nem do prazo da
// defesa: a tarefa é da loja inteira.

/** Quantas coisas cabem por vez, e em um caso. */
export const MAX_POR_VEZ = 10;
export const MAX_DE_PONTOS = 40;
export const LETRAS_DO_PONTO = 200;

/** Uma coisa por linha. O traço, a bolinha e o número da frente saem. */
export function pontosDoTexto(texto: string | null | undefined): string[] {
  const l = String(texto ?? '')
    .split(/\r?\n/)
    .map((x) => x.replace(/^\s*(?:[-*•–]|\d{1,2}[.)])\s+/, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (l.length > MAX_POR_VEZ) recusar(TEXTOS.muitasDeUmaVez, 'MUITAS_COISAS');
  if (l.some((x) => x.length > LETRAS_DO_PONTO)) recusar(TEXTOS.pontoComprido, 'TEXTO_COMPRIDO');
  return l;
}

/** Quem cuida da loja: a função da gerência e, quando a loja tem uma pessoa só nela, a pessoa. Sem gerente no cadastro, `null`. */
export async function gerenciaDaLoja(ex: Executor, tenantId: string, lojaId: string): Promise<{ funcaoId: string | null; pessoaId: string | null } | null> {
  const r = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.funcao_id::text as "funcaoId"
        from colaborador c
        left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
        left join perfil_acesso p on p.id = c.perfil_acesso_id and p.tenant_id = c.tenant_id
       where c.tenant_id = ${tenantId}::uuid and c.unidade_id = ${lojaId}::uuid and c.status = 'ativo' and c.deleted_at is null
         and coalesce(p.nivel::text, f.categoria::text, 'execucao') = 'gerente'
       order by c.created_at, c.id limit 2`),
  );
  return r.length ? { funcaoId: r[0].funcaoId ?? null, pessoaId: r.length === 1 ? r[0].id : null } : null;
}

/** O endereço de cada coisa de um toque: do caso, da chave e da posição em que a pessoa escreveu. */
const idsDoToque = (tenantId: string, casoId: string, chave: string): string[] =>
  Array.from({ length: MAX_POR_VEZ }, (_, i) => uuidDeChave('fiscalizacao-ponto:', tenantId, ':', casoId, ':', chave.toLowerCase(), ':', String(i)));

/** O que entrou por este toque, na ordem em que a pessoa escreveu: para saber se o pedido que se repete é o mesmo (V149). */
export async function oQueEntrou(ex: Executor, tenantId: string, casoId: string, chave: string): Promise<{ texto: string; ate: string | null }[]> {
  const r = linhas(
    await ex.execute(sql`
      select x.texto, x.ate::text as ate from fiscalizacao_ponto x
       where x.tenant_id = ${tenantId}::uuid and x.id = any(${listaPg(idsDoToque(tenantId, casoId, chave))}::uuid[]) order by x.ordem`),
  );
  return r.map((l) => ({ texto: l.texto, ate: l.ate ?? null }));
}

export interface OQuePor {
  casoId: string;
  visitaId?: string | null;
  lojaId: string;
  /** Do diálogo aberto: o mesmo toque de novo não põe duas vezes. */
  chave: string;
  textos: readonly string[];
  ate: string | null;
  /** O dia da loja. */
  hoje: string;
}

/**
 * Põe na lista da loja, com a tarefa de cada coisa, na mesma transação. O id nasce do caso, da chave e da posição: a repetição não acrescenta nada (V24). Quem
 * chama já segurou o caso. Devolve quantas entraram.
 */
export async function porNaLista(tx: Executor, quem: Autor, o: OQuePor): Promise<number> {
  if (!o.textos.length) return 0;
  const [{ n }] = linhas(await tx.execute(sql`select count(*)::int as n from fiscalizacao_ponto where caso_id = ${o.casoId}::uuid and tenant_id = ${quem.tenantId}::uuid and tirado_em is null`));
  const ids = idsDoToque(quem.tenantId, o.casoId, o.chave);
  const novos = o.textos.map((texto, i) => ({ texto, id: ids[i] }));
  const ja = new Set(linhas(await tx.execute(sql`select id::text as id from fiscalizacao_ponto where id = any(${listaPg(novos.map((p) => p.id))}::uuid[])`)).map((l) => l.id as string));
  const entram = novos.filter((p) => !ja.has(p.id));
  if (!entram.length) return 0;
  if (Number(n) + entram.length > MAX_DE_PONTOS) recusar(TEXTOS.muitosPontos, 'MUITAS_COISAS');

  const gerencia = await gerenciaDaLoja(tx, quem.tenantId, o.lojaId);
  const tarefaDe = (id: string): string => uuidDeChave('fiscalizacao-tarefa:', id);
  const juntas = (f: (p: { id: string; texto: string }) => SQL): SQL => sql.join(entram.map(f), sql`, `);
  await tx.execute(sql`
    insert into fiscalizacao_ponto (id, tenant_id, unidade_id, caso_id, texto, ate, tarefa_def_id, criado_por, criado_por_nome)
    values ${juntas((p) => sql`(${p.id}::uuid, ${quem.tenantId}::uuid, ${o.lojaId}::uuid, ${o.casoId}::uuid, ${p.texto}, ${o.ate}::date, ${gerencia ? tarefaDe(p.id) : null}::uuid,
                                ${quem.colaboradorId}::uuid, ${nomeDoAutor(quem)})`)}`);
  if (gerencia) {
    // No dia do prazo; sem prazo, hoje. Tarefas mostra um dia por vez, e a lista daqui mostra todas.
    const dia = o.ate ?? o.hoje;
    await tx.execute(sql`
      insert into tarefa_def (id, tenant_id, unidade_id, funcao_id, origem, titulo, descricao, colaborador_override_id, recorrencia_tipo, prioridade, criado_por_id, criado_por_nivel)
      values ${juntas((p) => sql`(${tarefaDe(p.id)}::uuid, ${quem.tenantId}::uuid, ${o.lojaId}::uuid, ${gerencia.funcaoId}::uuid, 'avulsa', ${p.texto}, 'Quando terminar, tire uma foto de como ficou.',
                                  ${gerencia.pessoaId}::uuid, 'avulsa', 'alta', ${quem.colaboradorId}::uuid, ${quem.categoria})`)}
      on conflict (id) do nothing`);
    await tx.execute(sql`
      insert into tarefa_instancia (id, tenant_id, unidade_id, tarefa_def_id, data, funcao_id, colaborador_resolvido_id)
      values ${juntas((p) => sql`(${idTarefaInstancia(tarefaDe(p.id), o.lojaId, dia)}::uuid, ${quem.tenantId}::uuid, ${o.lojaId}::uuid, ${tarefaDe(p.id)}::uuid, ${dia}::date,
                                  ${gerencia.funcaoId}::uuid, ${gerencia.pessoaId}::uuid)`)}
      on conflict (id) do nothing`);
  }
  await anotar(tx, quem, { casoId: o.casoId, visitaId: o.visitaId ?? null }, 'ponto_novo', { detalhe: { quantos: entram.length } });
  return entram.length;
}

/** Tira da lista o que não vai ser arrumado, com a tarefa. O que já foi feito fica: é a prova de que a loja arrumou. */
export async function tirarDaLista(tx: Executor, quem: Autor, pontos: readonly PontoLido[]): Promise<void> {
  if (!pontos.length) return;
  await tx.execute(sql`
    update fiscalizacao_ponto set tirado_em = clock_timestamp(), tirado_por = ${quem.colaboradorId}::uuid, tirado_por_nome = ${nomeDoAutor(quem)}
     where tenant_id = ${quem.tenantId}::uuid and id = any(${listaPg(pontos.map((p) => p.id))}::uuid[]) and tirado_em is null`);
  const tarefas = listaPg(pontos.map((p) => p.tarefaId).filter((t): t is string => !!t));
  await tx.execute(sql`
    update tarefa_instancia set deleted_at = clock_timestamp(), motivo = 'Saiu da lista da loja', updated_at = clock_timestamp()
     where tenant_id = ${quem.tenantId}::uuid and tarefa_def_id = any(${tarefas}::uuid[]) and concluido_em is null and deleted_at is null`);
  await tx.execute(sql`
    update tarefa_def set deleted_at = clock_timestamp(), updated_at = clock_timestamp() where tenant_id = ${quem.tenantId}::uuid and id = any(${tarefas}::uuid[]) and deleted_at is null`);
}
