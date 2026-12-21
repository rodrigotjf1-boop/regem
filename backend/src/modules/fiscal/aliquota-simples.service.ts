import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { configsDoSimples, gravarFotoDaAliquota, precisaRefazer } from './aliquota-simples';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A ROTINA da alíquota do Simples (`aliquota-simples.ts`): a cada 10 minutos, as configurações fiscais do Simples que emitem
 * ganham a foto da competência — na virada do mês (no fuso da UF de cada uma) e, no primeiro dia, de hora em hora, porque a
 * venda do fim do mês pode chegar atrasada da loja. Uma configuração que falha não para as outras.
 */
@Injectable()
export class AliquotaSimplesService {
  private readonly log = new Logger(AliquotaSimplesService.name);
  private rodando = false;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ONDE RODA: só na nuvem (a RBT12 soma as vendas de todas as lojas da empresa, que só a nuvem tem; a guarda abaixo sai cedo no
  // servidor da loja, que recebe a foto pelo sync). Pelo relógio, a cada 10 minutos: quem decide se refaz é a foto GRAVADA (a
  // competência e a hora da conta — o deploy não recomeça a cadência, V104).
  @Cron('40 */10 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      const r = await this.umaVolta(new Date());
      if (r.gravadas || r.falhas) this.log.log(`Alíquota do Simples: ${r.gravadas} foto(s) nova(s), ${r.falhas} falha(s).`);
    } catch (e: any) {
      const code = e?.code ?? e?.cause?.code;
      if (code === '42P01' || code === '42703') return; // o banco sem a 601 ainda
      this.log.error(`A rotina da alíquota do Simples falhou: ${e?.code ? `[${e.code}] ` : ''}${String(e?.message ?? e).slice(0, 200)}`, e?.stack);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma volta (o teste chama direto, com o relógio que quiser e SÓ a empresa dele — `soDaEmpresa`, V32). */
  async umaVolta(agora: Date, soDaEmpresa?: string): Promise<{ gravadas: number; falhas: number }> {
    let gravadas = 0;
    let falhas = 0;
    for (const cfg of await configsDoSimples(this.db, soDaEmpresa)) {
      if (!precisaRefazer(cfg, agora)) continue;
      try {
        if ((await gravarFotoDaAliquota(this.db, cfg, agora, { sempre: true })).gravou) gravadas++;
      } catch (e: any) {
        falhas++;
        this.log.warn(`Alíquota do Simples da configuração ${cfg.id}: ${String(e?.message ?? e).slice(0, 200)}`);
      }
    }
    return { gravadas, falhas };
  }
}
