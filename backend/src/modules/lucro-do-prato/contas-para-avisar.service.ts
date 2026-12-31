import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { dataNoFuso } from '../../common/data';
import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import type { Lidos } from '../compras-prontas/compras-para-avisar';
import { MemoriaPorEmpresa } from '../compras-prontas/memoria-por-empresa';
import { conciliacaoDisponivel, mesAnterior, mesDe } from '../conciliacao/conciliacao.regras';
import { TIPO_DO_VALE } from '../vencimento-regras/regra-do-vale';
import { ConsumoService } from './consumo/consumo.service';
import { lerRelogiosAbertos } from './consumo/relogio.leitura';
import { relogioNaTela } from './consumo/tela-do-consumo';
import { avisoDasFotos, avisosDasTaxas, avisosDoConsumo, type AvisoDasContas } from './contas-para-avisar';
import { linhas, listaPg, lojasDaEmpresa, semOsDados, semTabela } from './lucro.comum';
import { TaxasService } from './taxas/taxas.service';

/** Cada parte por si: a que não deu para ler volta nula, e ninguém conclui nada dela. */
export type ContasParaAvisar = Record<'taxas' | 'consumo' | 'relogios', Lidos<AvisoDasContas> | null>;

/** Sem nada mudar, a conta se refaz de hora em hora: é também a segunda chance da leitura que falhou. */
const VALE = 60 * 60_000;
type Parte = 'taxas' | 'consumo';

/**
 * O QUE O VALE, A MAQUININHA E AS CONTAS DE CONSUMO TÊM A AVISAR (LP5), para a rotina de avisos do Mister, de minuto em minuto. As contas são as das
 * telas. Uma consulta barata de todas as empresas diz em qual algo mudou, e só essa é lida; o pedido das fotos do relógio, que anda com a hora da loja, se
 * lê a cada volta. Nunca lança.
 */
@Injectable()
export class ContasParaAvisarService {
  private readonly log = new Logger('ContasParaAvisar');
  private readonly guardadas: Record<Parte, MemoriaPorEmpresa<AvisoDasContas[]>> = { taxas: new MemoriaPorEmpresa(VALE), consumo: new MemoriaPorEmpresa(VALE) };

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly taxas: TaxasService,
    private readonly consumo: ConsumoService,
  ) {}

  /** `empresas` nulo: todas. Nulo: o lucro de cada prato está desligado, e não há nada a dizer. */
  async ler(empresas: readonly string[] | null, agora = new Date()): Promise<ContasParaAvisar | null> {
    if (!lucroDoPratoLigado()) return null;
    const hoje = dataNoFuso(agora);
    const parte = (qual: Parte, daEmpresa: (tenantId: string) => Promise<AvisoDasContas[]>): Promise<Lidos<AvisoDasContas> | null> =>
      this.semParar(qual, async () => {
        const { lidas, naoLidas } = await this.guardadas[qual].ler(await this.marcas(qual, empresas, hoje), { agora, todas: !empresas, ler: daEmpresa, falhou: (e) => this.falhou(qual, e) });
        return { itens: [...lidas.values()].flat(), naoLidas };
      });
    return {
      // Com a conciliação desligada não há taxa nenhuma, e o aviso que estava de pé perde o assunto.
      taxas: conciliacaoDisponivel() ? await parte('taxas', (t) => this.dasTaxas(t, hoje, agora)) : { itens: [], naoLidas: [] },
      consumo: await parte('consumo', (t) => this.doConsumo(t, hoje, agora)),
      relogios: await this.semParar('o relógio da água', async () => ({
        itens: (await lerRelogiosAbertos(this.db, empresas)).flatMap(({ tenantId, loja, relogio }) => avisoDasFotos(tenantId, loja, relogioNaTela(relogio, loja.nome, agora), agora) ?? []),
        naoLidas: [],
      })),
    };
  }

  private async semParar<T>(qual: string, ler: () => Promise<T>): Promise<T | null> {
    try {
      return await ler();
    } catch (e) {
      this.falhou(qual, e);
      return null;
    }
  }
  private falhou(qual: string, e: unknown): void {
    if (!semTabela(e)) this.log.warn(`Avisos: não deu para ler (${qual}): ${semOsDados(e)}`);
  }

  private async dasTaxas(tenantId: string, hoje: string, agora: Date): Promise<AvisoDasContas[]> {
    const lojas = await lojasDaEmpresa(this.db, tenantId);
    const x = await this.taxas.paraAvisar(tenantId, lojas, agora);
    return x ? avisosDasTaxas(tenantId, lojas, x, hoje, (instante) => dataNoFuso(new Date(instante))) : [];
  }
  private async doConsumo(tenantId: string, hoje: string, agora: Date): Promise<AvisoDasContas[]> {
    const lojas = await lojasDaEmpresa(this.db, tenantId);
    return avisosDoConsumo(tenantId, lojas, await this.consumo.dasLojas({ tenantId, categoria: 'presidente' }, lojas, agora), mesAnterior(mesDe(hoje)));
  }

  /** Empresa → a marca do que muda a conta dela. Só as que têm o que olhar: um relatório da operadora, uma conta lida, um contrato ou uma queda. */
  private async marcas(qual: Parte, empresas: readonly string[] | null, hoje: string): Promise<Map<string, string>> {
    const { marca, tem } = qual === 'taxas' ? DAS_TAXAS : DO_CONSUMO;
    const lidas = linhas(await this.db.execute(sql`
      select e.id::text as empresa, concat_ws('|', ${hoje}::text, (select a.versao::text from lucro_ajuste a where a.tenant_id = e.id), ${marca}) as marca
        from empresa e where e.deleted_at is null and ${tem} ${empresas ? sql`and e.id = any(${listaPg(empresas)}::uuid[])` : sql``}`));
    return new Map(lidas.map((l) => [l.empresa, l.marca]));
  }
}

const DAS_TAXAS: { marca: SQL; tem: SQL } = {
  tem: sql`exists (select 1 from conciliacao_informado i where i.tenant_id = e.id and i.canal in ('vale', 'maq'))`,
  marca: sql`
    (select concat_ws(',', r.conferida_em::text, r.ativa::text, r.prazo_texto) from vencimento_regra r where r.tipo = ${TIPO_DO_VALE} and r.abrangencia = 'brasil'),
    (select concat_ws(',', count(*)::text, max(i.lido_em)::text) from conciliacao_informado i where i.tenant_id = e.id and i.canal in ('vale', 'maq')),
    (select concat_ws(',', max(p.enviada_em)::text, max(p.desfecho_em)::text, max(p.espera_leitura_em)::text, max(v.terminou_em)::text, max(v.respondido_em)::text)
       from lucro_reclamacao p left join compra_envio v on v.rascunho_id = p.rascunho_id and v.tenant_id = p.tenant_id where p.tenant_id = e.id)`,
};
const DO_CONSUMO: { marca: SQL; tem: SQL } = {
  tem: sql`(exists (select 1 from vencimento_consumo c where c.tenant_id = e.id) or exists (select 1 from lucro_internet n where n.tenant_id = e.id)
    or exists (select 1 from lucro_relogio r where r.tenant_id = e.id))`,
  marca: sql`
    (select concat_ws(',', count(*)::text, max(c.atualizado_em)::text) from vencimento_consumo c where c.tenant_id = e.id),
    (select max(l.em)::text from lucro_iluminacao l where l.tenant_id = e.id),
    (select max(n.updated_at)::text from lucro_internet n where n.tenant_id = e.id),
    (select concat_ws(',', count(q.voltou_em)::text, max(q.voltou_em)::text) from lucro_internet_queda q where q.tenant_id = e.id),
    (select concat_ws(',', count(*)::text, sum(r.versao)::text, max(r.abriu_em)::text, max(r.resolvido_em)::text) from lucro_relogio r where r.tenant_id = e.id)`,
};
