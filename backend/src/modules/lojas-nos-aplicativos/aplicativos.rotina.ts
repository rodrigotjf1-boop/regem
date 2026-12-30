import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { lojasNosAplicativosLigado } from '../../common/lojas-nos-aplicativos';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { ConferenciaService } from '../conferencia/conferencia.service';
import { CLIENTE_DA_TV } from '../integracao-api/catalogo-integracao';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { lerVivos } from './achados-guardados';
import { AchadosService } from './achados.service';
import { lerAjuste } from './ajustes.service';
import { linhas, semOsDados, semTabela, sqlInstante } from './comum';
import { lerRelogio } from './fatos-da-loja';
import { LeituraDosAplicativosService } from './leitura-dos-aplicativos.service';
import { lerLeituras } from './leituras-guardadas';
import { oQueLer } from './o-que-ler';

/** Empresas ao mesmo tempo; as lojas de uma empresa vão uma depois da outra. */
const EMPRESAS_JUNTAS = 4;
const GUARDA_DIAS = 180;

export type Volta = { lojas: number; abriu: number; fechou: number };

// A VOLTA DE 5 EM 5 MINUTOS: em cada loja ligada a algum aplicativo, lê o que vale a pena ler agora (`o-que-ler.ts`) e revê. Uma leitura que
// falha não impede as outras, e uma loja com erro não para a volta das demais.
@Injectable()
export class AplicativosRotina {
  private readonly log = new Logger('LojasNosAplicativos');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly achados: AchadosService,
    private readonly leitura: LeituraDosAplicativosService,
    private readonly conferencia: ConferenciaService,
  ) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 646; a chave única `lojasNosAplicativosLigado` é sempre "não" no servidor da loja).
  // O que decide se há o que ler é a hora de cada leitura, que está no banco (V104): o deploy no meio não pula nem repete.
  @Cron('20 */5 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (!lojasNosAplicativosLigado() || this.rodando) return;
    this.rodando = true;
    try {
      const v = await this.volta();
      if (v.abriu || v.fechou) this.log.log(`aplicativos: ${v.lojas} loja(s) revista(s), ${v.abriu} coisa(s) para arrumar, ${v.fechou} arrumada(s).`);
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 646 ainda
      this.log.error(`aplicativos: a volta não terminou em todas as lojas (${semOsDados(e)}). A próxima começa de novo.`);
    } finally {
      this.rodando = false;
    }
  }

  /** `soDaEmpresa` é só do teste (V32). */
  async volta(agora = new Date(), soDaEmpresa?: string): Promise<Volta> {
    const lojas = await this.lojas(soDaEmpresa);
    const v: Volta = { lojas: lojas.length, abriu: 0, fechou: 0 };
    await porEmpresaComLimite(lojas, EMPRESAS_JUNTAS, async ({ tenantId, lojaId }) => {
      const r = await this.umaLoja(tenantId, lojaId, agora);
      v.abriu += r.abriu;
      v.fechou += r.fechou;
    });
    const antigos = new Date(agora.getTime() - GUARDA_DIAS * 864e5).toISOString();
    await this.db.execute(sql`
      delete from aplicativo_achado where situacao = 'resolvido' and resolvido_em < ${antigos}::timestamptz ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}`);
    return v;
  }

  async umaLoja(tenantId: string, lojaId: string, agora: Date): Promise<{ abriu: number; fechou: number }> {
    const le = async (oQue: string, p: Promise<unknown>): Promise<void> => {
      await p.catch((e) => this.log.warn(`não deu para ler ${oQue} (loja ${lojaId}): ${semOsDados(e)}`));
    };
    const [ligados, ajuste, relogio, leituras, cardapio, vivos] = [
      await this.leitura.ligados(tenantId, lojaId), await lerAjuste(this.db, tenantId), await lerRelogio(this.db, tenantId, lojaId, agora),
      (await lerLeituras(this.db, tenantId, [lojaId]))(lojaId), await this.conferencia.itensGuardados(tenantId, lojaId, false), await lerVivos(this.db, tenantId, [lojaId]),
    ];
    const [{ em: mexeuEm }] = linhas(
      await this.db.execute(sql`
        select ${sqlInstante(sql`max(greatest(p.updated_at, pe.updated_at))`)} as em
          from produto p left join produto_pausa_estoque pe on pe.produto_id = p.id and pe.unidade_id = ${lojaId}::uuid and pe.tenant_id = p.tenant_id
         where p.tenant_id = ${tenantId}::uuid and (p.unidade_id = ${lojaId}::uuid or p.unidade_id is null)`),
    );
    const pendentes = vivos.filter((a) => a.situacao === 'aberto' || a.situacao === 'mudei');
    const ler = oQueLer({ ligados, ajuste, relogio, leituras, cardapio, mexeuEm, pendentes }, agora);
    if (ler.vendas) await le('as vendas', this.leitura.contarVendas(tenantId, lojaId, agora));
    for (const app of ler.loja) await le(`a loja no ${app}`, this.leitura.lerLoja(tenantId, lojaId, app, agora));
    if (ler.horario) await le('o horário no iFood', this.leitura.lerHorario(tenantId, lojaId, agora));
    for (const app of ler.cardapio) await le(`o cardápio no ${app}`, this.leitura.lerCardapio(tenantId, lojaId, app));
    const r = await this.achados.rever(tenantId, lojaId, agora);
    return { abriu: r.abriu.length, fechou: r.fechou.length };
  }

  /** As lojas vivas ligadas a algum aplicativo, e as que ainda têm achado para fechar. */
  private async lojas(soDaEmpresa?: string): Promise<{ tenantId: string; lojaId: string }[]> {
    const daLoja = (tabela: string) => sql.raw(`${tabela}.tenant_id = u.tenant_id and (${tabela}.unidade_id is null or ${tabela}.unidade_id = u.id)`);
    const r = await this.db.execute(sql`
      select u.tenant_id::text as "tenantId", u.id::text as "lojaId"
        from unidade u join empresa e on e.id = u.tenant_id and e.deleted_at is null
       where u.deleted_at is null ${soDaEmpresa ? sql`and u.tenant_id = ${soDaEmpresa}::uuid` : sql``}
         and (exists (select 1 from orzuni_ligacao l where l.tenant_id = u.tenant_id and l.unidade_id = u.id and l.revogada_em is null)
              or exists (select 1 from integracao i where ${daLoja('i')} and i.canal = '99food' and i.ativo)
              or exists (select 1 from integracao_token_loja t where ${daLoja('t')} and t.cliente in ('gogem', ${CLIENTE_DA_TV}) and t.revogado_em is null)
              or exists (select 1 from aplicativo_achado a where a.tenant_id = u.tenant_id and a.unidade_id = u.id and a.situacao <> 'resolvido'))
       order by u.tenant_id, u.id`);
    return linhas(r);
  }
}
