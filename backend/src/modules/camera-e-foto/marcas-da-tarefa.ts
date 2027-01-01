import { createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { asMarcas, asRepetidas, DIAS_DA_REPETIDA, type MarcaDaFoto, type OutraFoto } from '../../common/foto-repetida';
import { conflito, emMs, linhas, UUID, type Executor } from '../cozinha/cozinha.comum';
import { brs } from './contas-das-fotos';

// A IMPRESSÃO DE CADA FOTO DA TAREFA (fase OL1, OL-11; mig 654), nas duas pontas: é por ela que a mesma foto mandada em dois dias aparece antes de
// a tarefa fechar, na nuvem e no servidor da loja sem internet. Tudo aqui depende da foto certa que a nuvem derivou (`foto_certa.recusa_repetida`):
// sem ela, nenhuma destas funções muda a tarefa, e quem conclui recebe o mesmo de sempre.

/** A tarefa pedida no lugar de outra ("Pedir outra") aponta a tarefa da foto certa por aqui: a foto dela se compara com a mesma certa. */
export const DE_QUAL_TAREFA = 'padraoPorFoto';
const CHAVE = sql.raw(`'${DE_QUAL_TAREFA}'`);
/** O título sem as diferenças de quem digita: maiúscula e espaço a mais. */
export const tituloIgual = (t: SQL): SQL => sql`lower(btrim(regexp_replace(${t}, '\\s+', ' ', 'g')))`;
/** Esta tarefa foi pedida no lugar de outra. `d` é a `tarefa_def`. */
export const foiPedida = (d: SQL): SQL => sql`coalesce(jsonb_exists(${d}.recorrencia_config, ${CHAVE}), false)`;
/**
 * A foto certa `c` vale para a tarefa `d`? A tarefa de todo dia nasce de novo a cada dia, com outro id: ela é a mesma pelo título, na mesma loja (quem
 * chama junta a loja). A que foi pedida no lugar de outra aponta a dela.
 */
export const valeParaATarefa = (c: SQL, d: SQL): SQL => sql`(
  case when ${foiPedida(d)} then ${c}.tarefa_def_id::text = ${d}.recorrencia_config->>${CHAVE}
       else ${c}.tarefa_def_id = ${d}.id or ${tituloIgual(sql`${c}.tarefa`)} = ${tituloIgual(sql`${d}.titulo`)} end)`;

/** A impressão dos bytes da foto. */
export const impressaoDoArquivo = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/** Esta empresa confere a foto repetida em alguma tarefa? É o que faz o envio da foto devolver a impressão dela. Na dúvida, não. */
export async function empresaRecusaRepetida(ex: Executor, tenantId: string): Promise<boolean> {
  try {
    const [l] = linhas(await ex.execute(sql`
      select exists (select 1 from foto_certa where tenant_id = ${tenantId}::uuid and saiu_em is null and recusa_repetida) as sim`));
    return l?.sim === true;
  } catch {
    return false; // o envio da foto nunca cai por causa disto
  }
}

export interface FotosQueFecham {
  tenantId: string;
  tarefaId: string;
  fotos: readonly string[];
  /** O que a tela mandou de cada foto. */
  marcas: unknown;
  /** "É esta mesmo", ou a fila sem internet mandando de novo: fecha, e a repetida fica marcada. */
  mesmaFoto: boolean;
}

/**
 * Antes de a tarefa fechar: alguma destas fotos já apareceu nesta tarefa, nesta loja, nos últimos 30 dias? Se sim, 409 `FOTO_REPETIDA` com o dia da
 * outra. O que volta é o que se guarda com a tarefa; `null`, quando nada disto vale para ela.
 */
export async function conferirAsMarcas(ex: Executor, a: FotosQueFecham): Promise<MarcaDaFoto[] | null> {
  const novas = asMarcas(a.marcas, a.fotos).map(({ foto, arquivo, imagem }): MarcaDaFoto => ({ foto, arquivo, imagem }));
  if (!novas.length || !UUID.test(a.tarefaId)) return null;
  const [t] = linhas(
    await ex.execute(sql`
      select i.data::text as dia, c.id::text as certa
        from tarefa_instancia i
        join tarefa_def d on d.id = i.tarefa_def_id and d.tenant_id = i.tenant_id
        join foto_certa c on c.tenant_id = i.tenant_id and c.unidade_id = i.unidade_id and c.saiu_em is null and c.recusa_repetida and ${valeParaATarefa(sql`c`, sql`d`)}
       where i.id = ${a.tarefaId}::uuid and i.tenant_id = ${a.tenantId}::uuid and i.deleted_at is null
       order by c.tarefa_def_id = d.id desc, c.versao desc, c.id limit 1`),
  );
  if (!t) return null;
  const outras = await asOutras(ex, { tenantId: a.tenantId, certaId: t.certa, tarefaId: a.tarefaId, dia: t.dia });
  const dias = asRepetidas(novas, outras);
  if (dias.size && !a.mesmaFoto) throw repetida([...dias.values()].sort().reverse()[0], t.dia, [...dias.keys()]);
  return novas.map((m) => (dias.has(m.foto) ? { ...m, repetida: dias.get(m.foto)! } : m));
}

/** As fotos que a mesma tarefa já teve, nas outras datas: as dela e as das que foram pedidas no lugar dela. `em`: quando a tarefa fechou (ms). */
export async function asOutras(ex: Executor, a: { tenantId: string; certaId: string; tarefaId: string; dia: string }): Promise<(OutraFoto & { em: number })[]> {
  const lidas = linhas(
    await ex.execute(sql`
      select i.data::text as dia, i.fotos_marcas as marcas, coalesce(${emMs(sql`i.concluido_em`)}, 0) as em
        from foto_certa c
        join tarefa_instancia i on i.tenant_id = c.tenant_id and i.unidade_id = c.unidade_id
        join tarefa_def d on d.id = i.tarefa_def_id and d.tenant_id = i.tenant_id
       where c.id = ${a.certaId}::uuid and c.tenant_id = ${a.tenantId}::uuid and i.id <> ${a.tarefaId}::uuid and i.deleted_at is null
         and i.data between ${a.dia}::date - ${DIAS_DA_REPETIDA}::int and ${a.dia}::date + ${DIAS_DA_REPETIDA}::int
         and jsonb_typeof(i.fotos_marcas) = 'array' and i.fotos_marcas <> '[]'::jsonb and ${valeParaATarefa(sql`c`, sql`d`)}
       order by i.data desc, i.id`),
  );
  return lidas.flatMap((l) => asMarcas(l.marcas).map((marca) => ({ dia: String(l.dia), em: Number(l.em), marca })));
}

function repetida(dia: string, hoje: string, fotos: string[]) {
  return conflito(
    `Esta foto é a mesma de ${brs(dia, hoje)}. Tire outra agora, ou diga que é esta mesmo.`,
    'FOTO_REPETIDA',
    { dia, fotos },
  );
}

/** Grava com a tarefa o que se sabe de cada foto dela. */
export async function guardarAsMarcas(ex: Executor, tenantId: string, tarefaId: string, marcas: readonly MarcaDaFoto[]): Promise<void> {
  await ex.execute(sql`
    update tarefa_instancia set fotos_marcas = ${JSON.stringify(marcas)}::jsonb
     where id = ${tarefaId}::uuid and tenant_id = ${tenantId}::uuid`);
}

/** Troca, na tarefa, o endereço de uma foto que subiu da loja para a nuvem: na lista, na principal e na impressão dela. */
export async function trocarOEndereco(ex: Executor, tarefaId: string, velho: string, novo: string): Promise<void> {
  await ex.execute(sql`
    update tarefa_instancia i set
      foto_ref = case when i.foto_ref = ${velho} then ${novo} else i.foto_ref end,
      fotos = case when jsonb_typeof(i.fotos) = 'array' then coalesce((
        select jsonb_agg(case when f.u = to_jsonb(${velho}::text) then to_jsonb(${novo}::text) else f.u end order by f.n)
          from jsonb_array_elements(i.fotos) with ordinality f(u, n)), '[]'::jsonb) else i.fotos end,
      fotos_marcas = case when jsonb_typeof(i.fotos_marcas) = 'array' then coalesce((
        select jsonb_agg(case when m.v->>'foto' = ${velho} then jsonb_set(m.v, '{foto}', to_jsonb(${novo}::text)) else m.v end order by m.n)
          from jsonb_array_elements(i.fotos_marcas) with ordinality m(v, n)), '[]'::jsonb) else i.fotos_marcas end,
      updated_at = now()
    where i.id = ${tarefaId}::uuid and (i.foto_ref = ${velho} or i.fotos @> to_jsonb(${velho}::text))`);
}

/** As tarefas com foto no disco desta loja que a nuvem vai comparar: em ordem, a partir de onde a volta anterior parou (V84). */
export async function fotosQueSobem(ex: Executor, a: { padraoLocal: string; depoisDe: string; lote: number; soEmpresas?: string[] }): Promise<{ id: string; fotos: string[] }[]> {
  return linhas(
    await ex.execute(sql`
      select i.id::text as id, i.fotos
        from tarefa_instancia i join tarefa_def d on d.id = i.tarefa_def_id and d.tenant_id = i.tenant_id
       where i.id > ${a.depoisDe}::uuid and i.concluido_em is not null and i.deleted_at is null and jsonb_typeof(i.fotos) = 'array'
         ${Array.isArray(a.soEmpresas) && a.soEmpresas.length ? sql`and i.tenant_id in (${sql.join(a.soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``}
         and exists (select 1 from jsonb_array_elements_text(i.fotos) f(u) where f.u ~ ${a.padraoLocal} and f.u not like '%/storage/v1/object/public/%')
         and exists (select 1 from foto_certa c where c.tenant_id = i.tenant_id and c.unidade_id = i.unidade_id and c.saiu_em is null and c.compara and ${valeParaATarefa(sql`c`, sql`d`)})
       order by i.id limit ${a.lote}`),
  ).map((l) => ({ id: String(l.id), fotos: (l.fotos as unknown[]).filter((x): x is string => typeof x === 'string') }));
}
