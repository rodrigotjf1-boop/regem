import { SQL, sql } from 'drizzle-orm';
import { uuids } from './a-pessoa';
import type { AEquipeSabe } from './cameras.frases';
import { AsCameras, CameraDaLoja, LUGARES, LUGARES_DA_PLACA, LugarDaPlaca, QuemVe } from './cameras.regras';
import { ehPresidente, linhas, type Executor } from './dados.comum';

// O QUE CADA LOJA DISSE DAS CÂMERAS DELA (mig 634), lido de uma vez para todas as lojas pedidas. A tela, a gravação, o pedido de uma gravação, a
// folha e o aviso do Mister leem por aqui. Só o combinado: imagem, endereço de câmera e senha de gravador não existem em lugar nenhum.

export interface PlacaLida { id: string; lugar: LugarDaPlaca; postaEm: string }
export interface CamerasLidas extends AsCameras {
  lojaId: string;
  /** Zero: ninguém respondeu ainda por esta loja. */
  versao: number;
  placas: readonly PlacaLida[];
  /** O documento que a equipe confirmou, em Checklist & registros. */
  avisoId: string | null;
  quemConferiu: { id: string | null; nome: string | null } | null;
  /** A foto de cada câmera e de cada placa, pelo id dela. */
  fotos: ReadonlyMap<string, string>;
}

const compara = (a: string | null, b: string | null): number => ((a ?? '') < (b ?? '') ? -1 : (a ?? '') > (b ?? '') ? 1 : 0);
const PAPEL_NA_ORDEM: readonly QuemVe['papel'][] = ['equipe', 'empresa', 'instalou'];

/** Uma entrada por loja pedida, sempre: a que ninguém respondeu vem vazia, com a versão zero. */
export async function lerCameras(ex: Executor, tenantId: string, lojas: readonly string[]): Promise<Map<string, CamerasLidas>> {
  if (!lojas.length) return new Map();
  const daqui = (t: string): SQL => sql`${sql.raw(t)}.tenant_id = ${tenantId}::uuid and ${sql.raw(t)}.unidade_id = any(${uuids(lojas)})`;
  const cabecas = linhas(
    await ex.execute(sql`
      select l.unidade_id::text as loja, l.tem_camera, l.guarda_dias, l.som, l.aviso_documento_id::text as aviso, l.conferida_em::text as conferida, l.conferida_por::text as por, l.conferida_por_nome as por_nome, l.versao
        from dados_camera_loja l where ${daqui('l')}`),
  );
  const cameras = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.unidade_id::text as loja, c.lugar, c.nome, c.mostra, c.pega_porta, a.id::text as foto
        from dados_camera c left join dados_anexo a on a.camera_id = c.id and a.tenant_id = c.tenant_id where ${daqui('c')} and c.saiu_em is null`),
  );
  const quem = linhas(
    await ex.execute(sql`
      select q.id::text as id, q.unidade_id::text as loja, q.papel, coalesce(c.nome, q.nome) as nome, q.colaborador_id::text as colaborador,
             (q.papel = 'equipe' and (c.id is null or c.deleted_at is not null or c.status = 'desligado')) as saiu
        from dados_camera_quem q left join colaborador c on c.id = q.colaborador_id and c.tenant_id = q.tenant_id where ${daqui('q')} and q.saiu_em is null`),
  );
  const placas = linhas(
    await ex.execute(sql`
      select p.id::text as id, p.unidade_id::text as loja, p.lugar, p.posta_em::text as posta, a.id::text as foto
        from dados_camera_placa p left join dados_anexo a on a.placa_id = p.id and a.tenant_id = p.tenant_id where ${daqui('p')} and p.saiu_em is null`),
  );
  return new Map(
    lojas.map((lojaId): [string, CamerasLidas] => {
      const minhas = (l: any[]) => l.filter((x) => x.loja === lojaId);
      const l = minhas(cabecas)[0];
      const aqui = [...minhas(cameras), ...minhas(placas)];
      return [lojaId, {
        lojaId, versao: Number(l?.versao ?? 0), tem: l?.tem_camera ?? null, guardaDias: l?.guarda_dias == null ? null : Number(l.guarda_dias), som: l?.som ?? null,
        conferidaEm: l?.conferida ?? null, quemConferiu: l?.conferida ? { id: l.por ?? null, nome: l.por_nome ?? null } : null, avisoId: l?.aviso ?? null,
        cameras: minhas(cameras)
          .map((c): CameraDaLoja => ({ id: c.id, lugar: c.lugar, nome: c.nome ?? null, mostra: c.mostra ?? null, pegaPorta: c.pega_porta === true }))
          .sort((a, b) => LUGARES.indexOf(a.lugar) - LUGARES.indexOf(b.lugar) || compara(a.nome, b.nome) || compara(a.id, b.id)),
        quem: minhas(quem)
          .map((q): QuemVe => ({ id: q.id, papel: q.papel, nome: q.nome ?? null, colaboradorId: q.colaborador ?? null, ...(q.saiu === true ? { saiu: true } : {}) }))
          .sort((a, b) => PAPEL_NA_ORDEM.indexOf(a.papel) - PAPEL_NA_ORDEM.indexOf(b.papel) || compara(a.nome, b.nome) || compara(a.id, b.id)),
        placas: minhas(placas)
          .map((p): PlacaLida => ({ id: p.id, lugar: p.lugar, postaEm: p.posta }))
          .sort((a, b) => LUGARES_DA_PLACA.indexOf(a.lugar) - LUGARES_DA_PLACA.indexOf(b.lugar)),
        fotos: new Map(aqui.filter((x) => x.foto).map((x) => [x.id, x.foto])),
      }];
    }),
  );
}

/** Quem trabalha hoje: não saiu, nem foi desligado. */
const trabalha = (c: string): SQL => sql`${sql.raw(c)}.deleted_at is null and ${sql.raw(c)}.status <> 'desligado'`;
export const NIVEL = sql`coalesce(p.nivel, f.categoria::text)`;
/** Toda pessoa da empresa, com a função e o perfil dela; `comNivel`, só quem trabalha hoje. */
export const todaAEquipe = (tenantId: string): SQL => sql`
  colaborador c left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id left join perfil_acesso p on p.id = c.perfil_acesso_id and p.tenant_id = c.tenant_id
  where c.tenant_id = ${tenantId}::uuid`;
const comNivel = (tenantId: string): SQL => sql`${todaAEquipe(tenantId)} and ${trabalha('c')}`;

/** Quem pode entrar na lista de quem vê. O gerente escolhe entre os da loja dele, os sem loja e os presidentes; o presidente, entre todos. */
export function quemPodeVer(u: { tenantId: string; categoria: string }, lojaId: string | null): SQL {
  const alcance = ehPresidente(u) ? sql`true` : sql`(c.unidade_id = ${lojaId}::uuid or c.unidade_id is null or ${NIVEL} = 'presidente')`;
  return sql`${comNivel(u.tenantId)} and ${alcance}`;
}
export async function aEquipeQuePodeVer(ex: Executor, u: { tenantId: string; categoria: string }, lojaId: string): Promise<{ id: string; nome: string; detalhe: string }[]> {
  const r = linhas(
    await ex.execute(sql`
      select x.id, x.nome, x.funcao, l.nome as loja from (
        select c.id::text as id, c.nome, f.nome as funcao, c.unidade_id, c.tenant_id from ${quemPodeVer(u, lojaId)}) x
        left join unidade l on l.id = x.unidade_id and l.tenant_id = x.tenant_id
       order by (x.unidade_id is distinct from ${lojaId}::uuid), lower(x.nome) collate "C", x.id`),
  );
  return r.map((l) => ({ id: l.id, nome: l.nome, detalhe: [l.funcao, l.loja].filter(Boolean).join(' · ') }));
}

/** Os documentos que valem nesta loja: é um deles que conta à equipe das câmeras. */
export const documentosQueValem = (tenantId: string, lojaId: string): SQL =>
  sql`d.tenant_id = ${tenantId}::uuid and d.deleted_at is null and d.estado = 'vigente' and (d.unidade_id = ${lojaId}::uuid or d.unidade_id is null)`;
export async function osAvisos(ex: Executor, tenantId: string, lojaId: string): Promise<{ id: string; titulo: string }[]> {
  const r = linhas(await ex.execute(sql`select d.id::text as id, d.titulo from documento_controlado d where ${documentosQueValem(tenantId, lojaId)} order by d.publicado_em desc nulls last, d.id`));
  return r.map((l) => ({ id: l.id, titulo: l.titulo }));
}

/**
 * O aviso escolhido e quantos, dos que trabalham na loja hoje, confirmaram a versão que vale. O documento que saiu do ar não conta: falta escolher
 * outro. O presidente fica de fora da conta (o aviso é dele à equipe); quem não tem loja só conta na empresa de uma loja.
 */
export async function aEquipeSabe(ex: Executor, tenantId: string, lojaId: string, avisoId: string | null): Promise<AEquipeSabe> {
  if (!avisoId) return { titulo: null, confirmaram: 0, de: 0 };
  const [l] = linhas(
    await ex.execute(sql`
      with gente as (
        select c.id from ${comNivel(tenantId)} and ${NIVEL} is distinct from 'presidente'
           and (c.unidade_id = ${lojaId}::uuid
                or (c.unidade_id is null and (select count(*) from unidade x where x.tenant_id = ${tenantId}::uuid and x.deleted_at is null) = 1)))
      select d.titulo, (select count(*) from gente)::int as de,
             (select count(*) from gente g where exists (
                select 1 from ciencia k where k.tenant_id = d.tenant_id and k.documento_id = d.id and k.versao = d.versao and k.colaborador_id = g.id))::int as confirmaram
        from documento_controlado d where d.id = ${avisoId}::uuid and ${documentosQueValem(tenantId, lojaId)}`),
  );
  return l ? { titulo: l.titulo, confirmaram: Number(l.confirmaram), de: Number(l.de) } : { titulo: null, confirmaram: 0, de: 0 };
}

/** Por quantos dias o gravador de cada loja guarda, pelo que está em Câmeras. A loja que ainda não disse não aparece (V37). */
export async function guardaDosGravadores(ex: Executor, tenantId: string, lojas: readonly string[]): Promise<Map<string, number>> {
  if (!lojas.length) return new Map();
  const r = linhas(
    await ex.execute(sql`
      select unidade_id::text as loja, guarda_dias from dados_camera_loja
       where tenant_id = ${tenantId}::uuid and unidade_id = any(${uuids(lojas)}) and tem_camera and guarda_dias is not null`),
  );
  return new Map(r.map((l) => [l.loja, Number(l.guarda_dias)]));
}
