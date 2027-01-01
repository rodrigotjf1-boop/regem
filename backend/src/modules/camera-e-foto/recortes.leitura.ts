import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { lerCasos, type CasoGravado } from './caixa.leitura';
import { asLojasDe, emMs, exigirCaixa, exigirPresidente, linhas, naoAchei, type Executor } from './foto.comum';
import { naHoraDela, type LojaNaFoto } from './fotos.leitura';
import type { CameraDoFarol } from './cameras-do-farol';
import { GUARDA_DE_FABRICA } from './recorte-do-caixa';

// O QUE O RECORTE E AS CÂMERAS LEEM DO BANCO (fase OL3; mig 667). A imagem nunca sai por aqui: só a rota do presidente a lê, e ela confere tudo de novo.

/** As lojas do presidente que pede, no relógio de cada uma. Sem a chave, ou sem ser presidente, nada é lido. */
export async function asLojasDoCaixa(ex: Executor, u: AuthUser, unidade: string | null, agora: number): Promise<Map<string, LojaNaFoto>> {
  exigirCaixa();
  exigirPresidente(u);
  return new Map(naHoraDela(await asLojasDe(ex, u, unidade), agora).map((l) => [l.id, l]));
}
export async function acharCaso(ex: Executor, u: AuthUser, lojas: ReadonlyMap<string, LojaNaFoto>, id: string): Promise<CasoGravado> {
  const [c] = await lerCasos(ex, u.tenantId, sql`k.id = ${id}::uuid`);
  if (!c || !lojas.has(c.lojaId)) throw naoAchei('Este caso não está mais aqui. Atualize a tela.', 'CASO_NAO_ENCONTRADO');
  return c;
}

export interface RecorteGravado {
  id: string;
  tenantId: string;
  lojaId: string;
  casoId: string;
  linhaId: string;
  /** O turno do caso: só para contar o teto. Nunca sai para a tela. */
  sessaoId: string;
  /** O nome do caixa, como foi pedido ao Farol. */
  caixa: string;
  em: number;
  situacao: 'pedido' | 'pronto' | 'sem_recorte';
  tentativa: number;
  farolId: string | null;
  noFarol: boolean;
  motivo: string | null;
  camera: string | null;
  canal: number | null;
  relogioS: number | null;
  largura: number | null;
  altura: number | null;
  pedidoEm: number;
  /** Quando o Regem pediu sem ninguém tocar. Nula: o presidente pediu. */
  sozinhoEm: number | null;
  abertoEm: number | null;
  abertoPor: string | null;
  abertoPorNome: string | null;
  noMaximo: string;
}
const ms = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
/** Sem a imagem. `onde` fala de `r` (o recorte) e de `k` (o caso). */
export const lerRecortes = async (ex: Executor, onde: SQL): Promise<RecorteGravado[]> =>
  linhas(
    await ex.execute(sql`
      select r.id::text as id, r.tenant_id::text as "tenantId", r.unidade_id::text as "lojaId", r.caso_id::text as "casoId", r.linha_id::text as "linhaId", k.sessao_id::text as "sessaoId", k.caixa, ${emMs(sql`r.em`)} as em, r.situacao, r.tentativa,
             r.farol_id::text as "farolId", r.no_farol as "noFarol", r.motivo, r.camera, r.canal, r.relogio_s as "relogioS", r.largura, r.altura, ${emMs(sql`r.pedido_em`)} as "pedidoEm",
             ${emMs(sql`r.sozinho_em`)} as "sozinhoEm", ${emMs(sql`r.aberto_em`)} as "abertoEm", r.aberto_por::text as "abertoPor", q.nome as "abertoPorNome", r.no_maximo::text as "noMaximo"
        from caixa_recorte r join caixa_caso k on k.id = r.caso_id and k.tenant_id = r.tenant_id left join colaborador q on q.id = r.aberto_por and q.tenant_id = r.tenant_id
       where ${onde} order by r.pedido_em, r.id`),
  ).map((l) => ({
    ...l, em: Number(l.em), tentativa: Number(l.tentativa), canal: ms(l.canal), relogioS: ms(l.relogioS), largura: ms(l.largura), altura: ms(l.altura), pedidoEm: Number(l.pedidoEm), abertoEm: ms(l.abertoEm),
    sozinhoEm: ms(l.sozinhoEm),
  }));

/** "Guardar o recorte por": 15, 30 ou 60 dias. Ninguém mexeu: 30. */
export async function lerGuarda(ex: Executor, tenantId: string): Promise<number> {
  const [l] = linhas(await ex.execute(sql`select guarda_dias from caixa_recorte_ajuste where tenant_id = ${tenantId}::uuid`));
  return l ? Number(l.guarda_dias) : GUARDA_DE_FABRICA;
}

/** "Pedir o recorte quando o caso nasce", e desde quando. Ninguém mexeu: desligado. */
export async function lerSozinho(ex: Executor, tenantId: string): Promise<{ ligado: boolean; desde: number | null }> {
  const [l] = linhas(await ex.execute(sql`select pede_sozinho as ligado, ${emMs(sql`pede_sozinho_em`)} as desde from caixa_recorte_ajuste where tenant_id = ${tenantId}::uuid`));
  return { ligado: l?.ligado === true, desde: ms(l?.desde) };
}

export interface LeituraGuardada {
  lidoEm: number | null;
  tentouEm: number;
  falha: string | null;
  programaLigado: boolean | null;
  programaVistoEm: number | null;
  mandaRecorte: boolean | null;
  cameras: CameraDoFarol[];
}
/** O que o Farol disse das câmeras desta loja na última vez. Nula: ninguém perguntou ainda. */
export async function lerLeitura(ex: Executor, tenantId: string, lojaId: string): Promise<LeituraGuardada | null> {
  const [l] = linhas(
    await ex.execute(sql`
      select ${emMs(sql`lido_em`)} as "lidoEm", ${emMs(sql`tentou_em`)} as "tentouEm", falha, programa_ligado as "programaLigado", ${emMs(sql`programa_visto_em`)} as "programaVistoEm", manda_recorte as "mandaRecorte",
             cameras from camera_leitura where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid`),
  );
  return l ? { ...(l as LeituraGuardada), lidoEm: ms(l.lidoEm), tentouEm: Number(l.tentouEm), programaVistoEm: ms(l.programaVistoEm), cameras: Array.isArray(l.cameras) ? l.cameras : [] } : null;
}
