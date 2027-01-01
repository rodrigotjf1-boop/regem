import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { dataNoFuso, somarDias } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { padraoPorFotoDisponivel } from '../../common/padrao-por-foto';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { derivarAsCertas } from './derivar-as-certas';
import { linhas, oErro, RelogioDaPeca } from './foto.comum';
import { DIAS_DA_FOTO } from './fotos.leitura';
import { LerFotosService } from './ler-fotos.service';
import { RecadosDaFotoService } from './recados-da-foto.service';

const EMPRESAS_AO_MESMO_TEMPO = 2;

// O QUE A CONFERÊNCIA PELA FOTO FAZ SOZINHA (fase OL1): deixa pronto o que desce à loja, põe na fila as fotos das tarefas com foto certa, lê cada
// uma uma vez só, e manda para a cozinha o que esperava a hora. Não conclui nada: quem decide o que fazer com a diferença é uma pessoa.
@Injectable()
export class FotosRotina {
  private readonly log = new Logger('PadraoPorFoto');
  private andando = false;
  private limpando = false;
  /** Com a chave desligada, o que já tinha descido à loja volta a "não confere", uma vez. */
  private desligou = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relogio: RelogioDaPeca,
    private readonly fotos: LerFotosService,
    private readonly recados: RecadosDaFotoService,
  ) {}

  // ONDE RODA: só na nuvem (mig 654). De minuto em minuto: a espera de cada foto está gravada na linha dela, e um deploy não pula ninguém (V104).
  @Cron('25 * * * * *')
  async volta(): Promise<void> {
    if (ehServidorLocal() || this.andando) return;
    this.andando = true;
    try {
      if (padraoPorFotoDisponivel()) {
        this.desligou = false;
        const { lidas, falharam } = await this.umaVolta();
        if (lidas || falharam) this.log.log(`${lidas} foto(s) comparada(s); ${falharam} empresa(s) ficaram para a próxima volta.`);
      } else if (!this.desligou) {
        await derivarAsCertas(this.db, { ligada: false });
        this.desligou = true;
      }
    } catch (e) {
      if (!semTabela(e)) this.log.error(`A volta das fotos falhou: ${oErro(e)}`);
    } finally {
      this.andando = false;
    }
  }

  /** `soDaEmpresa`: só para os testes (V32). */
  async umaVolta(soDaEmpresa?: string): Promise<{ lidas: number; falharam: number }> {
    await derivarAsCertas(this.db, { ligada: true, tenantId: soDaEmpresa });
    await this.recados.mandarOsQueChegaramAHora(soDaEmpresa).catch((e) => this.log.warn(`a foto certa que ia para a cozinha fica para a próxima volta (${oErro(e)})`));
    await this.fotos.colher(soDaEmpresa);
    await this.fotos.desistir(soDaEmpresa);
    const total = { lidas: 0, falharam: 0 };
    await porEmpresaComLimite((await this.fotos.asEmpresas(soDaEmpresa)).map((tenantId) => ({ tenantId })), EMPRESAS_AO_MESMO_TEMPO, async ({ tenantId }) => {
      try {
        total.lidas += await this.fotos.lerDaEmpresa(tenantId);
      } catch (e) {
        total.falharam++;
        this.log.warn(`As fotos de uma empresa ficaram para a próxima volta (${oErro(e)}).`);
      }
    });
    return total;
  }

  // ONDE RODA: só na nuvem, com a peça ligada ou não: o prazo vale sempre. De madrugada, pelo relógio: o que não saiu hoje sai amanhã.
  @Cron('0 45 4 * * *', { timeZone: 'America/Sao_Paulo' })
  async limpar(): Promise<void> {
    if (ehServidorLocal() || this.limpando) return;
    this.limpando = true;
    try {
      const n = await this.tirarAntigas();
      if (n) this.log.log(`Saíram ${n} comparação(ões) de foto com mais de ${DIAS_DA_FOTO} dias.`);
    } catch (e) {
      if (!semTabela(e)) this.log.error(`A limpeza das fotos comparadas falhou: ${oErro(e)}`);
    } finally {
      this.limpando = false;
    }
  }

  /** A comparação sai com a foto, em 30 dias; o recado para a cozinha, junto. */
  async tirarAntigas(soDaEmpresa?: string): Promise<number> {
    const de = somarDias(dataNoFuso(new Date(this.relogio.agora())), -DIAS_DA_FOTO);
    const so = soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``;
    const [l] = linhas(
      await this.db.execute(sql`
        with fotos as (delete from foto_conferida where dia < ${de}::date ${so} returning 1), recados as (delete from foto_recado where criado_em < ${de}::date ${so} returning 1)
        select (select count(*) from fotos)::int as fotos, (select count(*) from recados)::int as recados`),
    );
    return Number(l.fotos);
  }
}
