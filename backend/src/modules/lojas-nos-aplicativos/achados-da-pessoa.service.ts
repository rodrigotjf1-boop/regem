import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { APLICATIVOS, chaveDe, type Assunto } from './achado';
import { estaVivo, lerPelosIds, lerVivos, type Acao, type AchadoLido, type Vivo } from './achados-guardados';
import { AchadosService } from './achados.service';
import { DIAS_DO_PEDIDO } from './linha-do-achado';
import { conflito, exigirLojas, linhas, naoAchei, naVezDaLoja, recusa, uuids, type Loja } from './comum';

/** Quanto tempo o pedido de uma pessoa segura o de outra: passou disto sem resposta, dá para pedir de novo. */
const A_VEZ_VALE = sql`interval '2 minutes'`;

/** Uma linha da tela: o mesmo assunto do mesmo alvo numa loja, um achado para cada aplicativo. */
export type LinhaPedida = { loja: Loja; assunto: Assunto; lidos: AchadoLido[] };

/**
 * O QUE A PESSOA PEDIU SOBRE UMA LINHA: a linha é da loja dela, ainda pede alguém, e um pedido só segue por vez. Toda porta passa por aqui
 * antes de qualquer efeito.
 */
@Injectable()
export class AchadosDaPessoaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly achados: AchadosService,
  ) {}

  /** Pelos ids da tela. O de outra empresa, ou de loja que a pessoa não vê, é o mesmo que não existir. */
  async pegar(u: AuthUser, unidade: string | null, ids: readonly string[], assuntos?: readonly Assunto[]): Promise<LinhaPedida> {
    const lojas = await exigirLojas(this.db, u, unidade);
    const lidos = await lerPelosIds(this.db, u.tenantId, ids);
    const loja = lojas.find((l) => l.id === lidos[0]?.lojaId);
    if (!loja || lidos.length !== ids.length || lidos.some((a) => !lojas.some((l) => l.id === a.lojaId))) throw naoAchei('Isto não está mais na lista. Atualize a tela.', 'ACHADO_NAO_ENCONTRADO');
    const [um] = lidos;
    if (lidos.some((a) => a.lojaId !== um.lojaId || a.assunto !== um.assunto || a.alvo !== um.alvo)) throw recusa('Arrume uma coisa de cada vez.', 'UMA_DE_CADA_VEZ');
    if (assuntos && !assuntos.includes(um.assunto)) throw recusa('Isto não se arruma por aqui.', 'NAO_SE_ARRUMA_AQUI');
    return { loja, assunto: um.assunto, lidos: naOrdem(lidos) };
  }

  /** Revê a loja e devolve o que ainda pede alguém. O que mudou enquanto a pessoa olhava é uma recusa, e a tela se atualiza. */
  async pendentes(u: AuthUser, { loja, lidos }: LinhaPedida, agora: Date): Promise<Vivo[]> {
    await this.achados.rever(u.tenantId, loja.id, agora);
    const deAgora = await lerPelosIds(this.db, u.tenantId, lidos.map((a) => a.id));
    const abertos = deAgora.filter((a): a is Vivo => a.situacao === 'aberto');
    if (abertos.length) return naOrdem(abertos);
    throw deAgora.every((a) => a.situacao === 'resolvido') ? conflito('Isto já foi arrumado.', 'JA_ARRUMADO') : conflito('Isto mudou enquanto você olhava. Confira de novo.', 'MUDOU');
  }

  /** Marca quem vai agir. Devolve só os que esta pessoa pegou: dois toques juntos, e o segundo não leva nenhum. */
  async pegarAVez(u: AuthUser, loja: Loja, o: readonly { id: string; acao: Acao }[]): Promise<string[]> {
    if (!o.length) return [];
    const r = await naVezDaLoja(this.db, loja.id, (tx) =>
      tx.execute(sql`
        update aplicativo_achado a
           set acao = x.acao, acao_em = clock_timestamp(), acao_por = ${u.colaboradorId ?? null}::uuid, acao_por_nome = ${u.nome ?? null}, updated_at = clock_timestamp()
          from jsonb_to_recordset(${JSON.stringify(o)}::jsonb) as x(id uuid, acao text)
         where a.tenant_id = ${u.tenantId}::uuid and a.unidade_id = ${loja.id}::uuid and a.id = x.id and a.situacao = 'aberto'
           and (a.acao_em is null or a.acao_em < clock_timestamp() - ${A_VEZ_VALE})
        returning a.id::text as id`),
    );
    return linhas(r).map((l) => l.id);
  }

  /** Não deu certo: a pessoa pode tentar de novo na hora. */
  async soltar(u: AuthUser, loja: Loja, ids: readonly string[]): Promise<void> {
    if (ids.length) await this.mudar(u, loja, ids, sql`acao = null, acao_em = null, acao_por = null, acao_por_nome = null`, sql`situacao = 'aberto'`);
  }

  /** "É de propósito". `ate` nulo: sem data para acabar. */
  async calar(u: AuthUser, loja: Loja, ids: readonly string[], ate: string | null, agora: Date): Promise<number> {
    return this.mudar(
      u, loja, ids,
      sql`situacao = 'proposito', quieto_ate = ${ate}::date, quieto_em = ${agora.toISOString()}::timestamptz, quieto_por = ${u.colaboradorId ?? null}::uuid, quieto_por_nome = ${u.nome ?? null}, acao = null, acao_em = null`,
      sql`situacao = 'aberto'`,
    );
  }

  /** "Voltar a avisar": o "desde" recomeça, e quem diz se ainda está errado é a revisão que vem em seguida. */
  async voltarAAvisar(u: AuthUser, loja: Loja, ids: readonly string[], agora: Date): Promise<number> {
    return this.mudar(
      u, loja, ids,
      sql`situacao = 'aberto', aberto_em = ${agora.toISOString()}::timestamptz, quieto_ate = null, quieto_em = null, quieto_por = null, quieto_por_nome = null, pedido_em = null, pedido_por = null, pedido_por_nome = null`,
      sql`situacao = 'proposito'`,
    );
  }

  /** A pessoa já mudou, e o aplicativo ainda não mostrou. */
  async jaMudou(u: AuthUser, loja: Loja, ids: readonly string[], agora: Date): Promise<number> {
    return this.mudar(
      u, loja, ids,
      sql`situacao = 'mudei', mudei_em = ${agora.toISOString()}::timestamptz, mudei_por = ${u.colaboradorId ?? null}::uuid, mudei_por_nome = ${u.nome ?? null}, acao = null, acao_em = null`,
      sql`situacao = 'aberto'`,
    );
  }

  /** "Pedir ao presidente". Zero: o pedido de alguém ainda vale, e não se faz outro. */
  async pedir(u: AuthUser, loja: Loja, ids: readonly string[], agora: Date): Promise<number> {
    const em = sql`${agora.toISOString()}::timestamptz`;
    return this.mudar(
      u, loja, ids,
      sql`pedido_em = ${em}, pedido_por = ${u.colaboradorId ?? null}::uuid, pedido_por_nome = ${u.nome ?? null}`,
      sql`situacao = 'aberto' and (pedido_em is null or pedido_em < ${em} - make_interval(days => ${DIAS_DO_PEDIDO}))`,
    );
  }

  private async mudar(u: AuthUser, loja: Loja, ids: readonly string[], para: SQL, onde: SQL): Promise<number> {
    const r = await naVezDaLoja(this.db, loja.id, (tx) =>
      tx.execute(sql`
        update aplicativo_achado set ${para}, updated_at = clock_timestamp()
         where tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid and id in (${uuids(ids)}) and ${onde}
        returning id`),
    );
    return linhas(r).length;
  }

  /** Como a linha está agora. O que fechou e abriu de novo no meio do caminho vem com a linha nova: ele não está certo. */
  async deNovo(u: AuthUser, { loja, lidos }: LinhaPedida): Promise<AchadoLido[]> {
    const deAgora = await lerPelosIds(this.db, u.tenantId, lidos.map((a) => a.id));
    if (deAgora.every(estaVivo)) return naOrdem(deAgora);
    const abertos = new Map((await lerVivos(this.db, u.tenantId, [loja.id])).filter((a) => a.situacao === 'aberto').map((a) => [chaveDe(a), a]));
    return naOrdem(deAgora.map((a) => (estaVivo(a) ? a : abertos.get(chaveDe(a)) ?? a)));
  }
}

const naOrdem = <T extends AchadoLido>(l: readonly T[]): T[] => [...l].sort((a, b) => APLICATIVOS.indexOf(a.aplicativo) - APLICATIVOS.indexOf(b.aplicativo));
