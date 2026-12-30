import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { dataNoFuso } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { regrasDoSalaoDisponivel } from '../../common/regras-do-salao';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { passouDoPrazo } from '../saude-trabalho/saude-trabalho.rotina';
import { BaseDoSalaoService } from './base-do-salao.service';
import { NaContaService } from './na-conta.service';
import { PlacasService } from './placas.service';
import { linhas, naVezDoSalao, oErro, type LojaVista } from './salao.comum';

/** Quantas empresas ao mesmo tempo: a leitura é curta, e quem está vendendo não espera. */
const EMPRESAS_AO_MESMO_TEMPO = 3;
/** A foto que já tem outra mais nova no lugar fica um ano, como prova do que estava na parede. */
const MESES_DA_FOTO_TROCADA = 12;
const FOTOS_POR_VOLTA = 200;

// O QUE O SALÃO FAZ SOZINHO: refaz a linha que desce à loja (a regra que venceu, a noite que passou, a chave desligada) e apaga o que passou do
// prazo de guardar: o arquivo da foto tirada ou trocada há um ano e o curso de quem saiu da empresa.
@Injectable()
export class SalaoRotina {
  private readonly log = new Logger('RegrasDoSalao');
  private derivando = false;
  private limpando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly naConta: NaContaService,
    private readonly placas: PlacasService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ONDE RODA: só na nuvem, também com a chave desligada: é esta volta que diz "desligado" às lojas que tinham o aviso. A cada quarto de hora,
  // pelo relógio: a condição olha o que está gravado, e um deploy não pula ninguém (V104).
  @Cron('20 */15 * * * *', { timeZone: 'America/Sao_Paulo' })
  async refazer(): Promise<void> {
    if (ehServidorLocal() || this.derivando) return;
    this.derivando = true;
    try {
      const { mudaram, falharam } = await this.derivarTodas();
      if (mudaram || falharam) this.log.log(`Regras do salão: o aviso da comanda mudou em ${mudaram} loja(s); ${falharam} empresa(s) ficaram para a próxima volta.`);
    } catch (e) {
      if (!semTabela(e)) this.log.error(`A volta do aviso da comanda falhou: ${oErro(e)}`); // sem a 649 ou a 658 ainda, sai calada
    } finally {
      this.derivando = false;
    }
  }

  /** Ligada: as lojas que contaram o que fazem. Desligada: só as que ainda têm o aviso de pé. `soDaEmpresa`: só para os testes (V32). */
  async derivarTodas(soDaEmpresa?: string): Promise<{ mudaram: number; falharam: number }> {
    const so = soDaEmpresa ? sql`and u.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    const quais = regrasDoSalaoDisponivel()
      ? sql`(exists (select 1 from salao_config c where c.unidade_id = u.id and c.tenant_id = u.tenant_id) or exists (select 1 from salao_na_conta n where n.unidade_id = u.id and n.tenant_id = u.tenant_id and n.ligado))`
      : sql`exists (select 1 from salao_na_conta n where n.unidade_id = u.id and n.tenant_id = u.tenant_id and n.ligado)`;
    const lojas = linhas(await this.db.execute(sql`select u.tenant_id::text as "tenantId", u.id::text as id, u.nome, u.timezone as fuso from unidade u where u.deleted_at is null and ${quais} ${so} order by 1, 2`));
    const porEmpresa = new Map<string, LojaVista[]>();
    for (const l of lojas) porEmpresa.set(l.tenantId, [...(porEmpresa.get(l.tenantId) ?? []), { id: l.id, nome: String(l.nome ?? ''), fuso: l.fuso ?? null }]);
    const total = { mudaram: 0, falharam: 0 };
    if (!porEmpresa.size) return total;
    const regras = await this.base.asRegras();
    await porEmpresaComLimite([...porEmpresa].map(([tenantId, dela]) => ({ tenantId, dela })), EMPRESAS_AO_MESMO_TEMPO, async ({ tenantId, dela }) => {
      try {
        total.mudaram += await naVezDoSalao(this.db, tenantId, (tx) => this.naConta.derivar(tx, tenantId, dela, regras));
      } catch (e) {
        total.falharam++;
        this.log.warn(`O aviso da comanda não saiu numa empresa nesta volta (${oErro(e)}); fica para a próxima.`);
      }
    });
    return total;
  }

  // ONDE RODA: só na nuvem, com a peça ligada (as tabelas são só nuvem, mig 649). De madrugada, pelo relógio: o que não saiu hoje sai amanhã.
  @Cron('0 35 4 * * *', { timeZone: 'America/Sao_Paulo' })
  async limpar(): Promise<void> {
    if (ehServidorLocal() || !regrasDoSalaoDisponivel() || this.limpando) return;
    this.limpando = true;
    try {
      const fotos = await this.apagarFotos();
      const { pessoas } = await this.tirarCursosAntigos();
      if (fotos || pessoas) this.log.log(`Regras do salão: saíram ${fotos} foto(s) de placa trocada e o curso de ${pessoas} pessoa(s) que deixaram a empresa.`);
    } catch (e) {
      if (!semTabela(e)) this.log.error(`A limpeza do salão falhou: ${oErro(e)}`);
    } finally {
      this.limpando = false;
    }
  }

  /** O arquivo da foto que alguém tirou, ou que tem outra no lugar há um ano. A que vale nunca sai. */
  async apagarFotos(soDaEmpresa?: string): Promise<number> {
    const saem = linhas(
      await this.db.execute(sql`
        select f.tenant_id::text as t, f.id::text as id from salao_placa_foto f
         where f.foto_ref is not null ${soDaEmpresa ? sql`and f.tenant_id = ${soDaEmpresa}::uuid` : sql``}
           and (f.tirada_em is not null or exists (
             select 1 from salao_placa_foto n where n.tenant_id = f.tenant_id and n.unidade_id = f.unidade_id and n.placa = f.placa and n.ordem > f.ordem and n.tirada_em is null
                and n.criado_em < now() - make_interval(months => ${MESES_DA_FOTO_TROCADA}::int)))
         order by f.ordem limit ${FOTOS_POR_VOLTA}`),
    );
    let fotos = 0;
    for (const { t, id } of saem) if (await this.placas.apagarOArquivo(t, id).catch(() => false)) fotos++;
    if (fotos < saem.length) this.log.warn(`${saem.length - fotos} foto(s) de placa não saíram do armazenamento; ficam para amanhã.`);
    return fotos;
  }

  /** O curso de quem saiu vale como prova pelo mesmo prazo do exame e dos treinos (o ajuste da Saúde e segurança, 5 anos de fábrica). */
  async tirarCursosAntigos(agora = new Date(), soDaEmpresa?: string): Promise<{ pessoas: number }> {
    const passou = passouDoPrazo(dataNoFuso(agora));
    const empresas = linhas(
      await this.db.execute(sql`
        select distinct c.tenant_id::text as id from colaborador c left join sst_ajuste a on a.tenant_id = c.tenant_id
         where ${passou} and exists (select 1 from salao_curso x where x.tenant_id = c.tenant_id and x.colaborador_id = c.id) ${soDaEmpresa ? sql`and c.tenant_id = ${soDaEmpresa}::uuid` : sql``} order by 1`),
    );
    let pessoas = 0;
    for (const { id } of empresas) {
      pessoas += await naVezDoSalao(this.db, id, async (tx) => {
        const [l] = linhas(
          await tx.execute(sql`
            with quem as materialized (
              select c.id from colaborador c left join sst_ajuste a on a.tenant_id = c.tenant_id where c.tenant_id = ${id}::uuid and ${passou}),
            sairam as (delete from salao_curso x using quem where x.tenant_id = ${id}::uuid and x.colaborador_id = quem.id returning x.colaborador_id)
            select count(distinct colaborador_id)::int as pessoas from sairam`),
        );
        const n = Number(l.pessoas);
        if (n) await this.auditoria.registrarNaTransacao(tx, { tenantId: id, atorId: null, atorPerfil: null, atorTipo: 'sistema', tipo: 'colaborador', acao: 'salao_expurgo', detalhe: { pessoas: n }, origem: 'rotina' });
        return n;
      });
    }
    return { pessoas };
  }
}
