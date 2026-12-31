import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { agrupar, type Guardado } from './achado';
import { lerQuandoContestar } from './ajustes.service';
import { bebidaParaAvisar, contestarDa, paraAvisar, type AchadoParaAvisar, type BebidaParaAvisar, type ContestarDaLoja } from './avisos-dos-aplicativos';
import { BebidaPelaInternetService } from './bebida/bebida.service';
import { desdeQuando, lerCancelados } from './cancelamentos/fatos-do-cancelamento';
import { linhas, listaPg, lojasDaEmpresa, UUID } from './comum';
import { contextoDe } from './quadro';
import { QuadroService } from './quadro.service';

/** Quem lê é o Mister, para a empresa inteira: a régua de quem recebe o quê é dele, aviso por aviso. */
const PELA_EMPRESA = (tenantId: string): AuthUser => ({ tenantId, colaboradorId: null, categoria: 'presidente', unidadeId: null, origem: 'mister' }) as unknown as AuthUser;

/** Do que um aviso já mandado fala, para conferir se aquilo ainda pede alguém. */
export type DoQueFala = { ids?: unknown; pedidos?: unknown; pergunta?: unknown };

/**
 * O QUE HÁ PARA AVISAR (AP5), pelas mesmas contas das telas: o que está errado nos aplicativos, o cancelamento que dá para contestar e a data da
 * bebida. Só lê o que está guardado: não chama aplicativo nenhum, e não grava nada.
 */
@Injectable()
export class AplicativosParaAvisarService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly quadro: QuadroService,
    private readonly bebida: BebidaPelaInternetService,
  ) {}

  /** As empresas em que algo pede alguém agora, e quando os achados delas mudaram pela última vez. */
  async comAlgoAberto(empresas: readonly string[]): Promise<Map<string, number>> {
    if (!empresas.length) return new Map();
    const r = await this.db.execute(sql`
      select tenant_id::text as id, extract(epoch from max(updated_at))::float8 as em from aplicativo_achado
       where tenant_id = any(${listaPg(empresas)}::uuid[]) group by tenant_id having bool_or(situacao = 'aberto')`);
    return new Map(linhas(r).map((l) => [String(l.id), Number(l.em)]));
  }

  async achados(tenantId: string, agora: Date): Promise<AchadoParaAvisar[]> {
    const e = await this.quadro.guardado(PELA_EMPRESA(tenantId), null, agora);
    const c = contextoDe(e);
    const da = new Map(e.lojas.map((l) => [l.id, l]));
    return agrupar(e.achados.filter((a) => a.situacao === 'aberto' && c.lojas.has(a.lojaId))).map((g) => {
      const loja = da.get(g[0].lojaId);
      return paraAvisar(g as [Guardado, ...Guardado[]], c, loja?.naHora ?? null, loja?.fuso ?? null);
    });
  }

  /** Quando alguém mexeu pela última vez num cancelamento de cada empresa. */
  async mudouNaContestacao(empresas: readonly string[]): Promise<Map<string, number>> {
    if (!empresas.length) return new Map();
    const r = await this.db.execute(sql`
      select tenant_id::text as id, extract(epoch from max(updated_at))::float8 as em from aplicativo_contestacao where tenant_id = any(${listaPg(empresas)}::uuid[]) group by tenant_id`);
    return new Map(linhas(r).map((l) => [String(l.id), Number(l.em)]));
  }

  async contestar(tenantId: string, agora: Date): Promise<(ContestarDaLoja & { lembrar: number })[]> {
    const lojas = await lojasDaEmpresa(this.db, tenantId);
    if (!lojas.length) return [];
    const { de, lembrar } = await lerQuandoContestar(this.db, tenantId);
    const fatos = await lerCancelados(this.db, tenantId, lojas, desdeQuando(agora));
    return lojas.map((l) => ({ ...contestarDa(l, fatos, de, lojas.length > 1, agora), lembrar }));
  }

  async daBebida(tenantId: string, agora: Date): Promise<BebidaParaAvisar | null> {
    const lojas = await lojasDaEmpresa(this.db, tenantId);
    return lojas.length ? bebidaParaAvisar(await this.bebida.resumo(tenantId, lojas, agora)) : null;
  }

  /**
   * Isto ainda pede alguém AGORA? Conferido na hora de mandar e a cada vez que o aviso é mostrado: entre a leitura e a mensagem, alguém pode ter
   * arrumado pela tela. Um lugar para cada aviso, na mesma ordem.
   */
  async aindaPedem(tenantId: string, avisos: readonly DoQueFala[]): Promise<boolean[]> {
    const so = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && UUID.test(x)) : []);
    const daPergunta = (a: DoQueFala): string[] => so([(a.pergunta as { id?: unknown } | undefined)?.id]);
    const achados = [...new Set(avisos.flatMap((a) => so(a.ids)))];
    const pedidos = [...new Set(avisos.flatMap((a) => [...so(a.pedidos), ...daPergunta(a)]))];
    const abertos = new Set(
      achados.length ? linhas(await this.db.execute(sql`select id::text as id from aplicativo_achado where tenant_id = ${tenantId}::uuid and situacao = 'aberto' and id = any(${listaPg(achados)}::uuid[])`)).map((l) => l.id as string) : [],
    );
    const marcas = new Map(
      pedidos.length
        ? linhas(
            await this.db.execute(sql`
              select pedido_id::text as id, largado_em is not null as largou, contestado_em is not null as contestou, resposta, voltou_em is not null as voltou
                from aplicativo_contestacao where tenant_id = ${tenantId}::uuid and pedido_id = any(${listaPg(pedidos)}::uuid[])`),
          ).map((l) => [l.id as string, l])
        : [],
    );
    return avisos.map((a) => {
      const [ids, meus, [perguntado]] = [so(a.ids), so(a.pedidos), daPergunta(a)];
      if (ids.length) return ids.some((id) => abertos.has(id));
      if (meus.length) return meus.some((id) => !marcas.get(id)?.largou && !marcas.get(id)?.contestou);
      if (!perguntado) return true;
      const m = marcas.get(perguntado);
      if (!m?.contestou || m.voltou || m.resposta === 'nao_aceitou') return false;
      return (a.pergunta as { qual?: unknown }).qual === 'dinheiro' ? m.resposta === 'aceitou' : m.resposta === null;
    });
  }
}
