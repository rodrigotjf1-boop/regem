import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { codigoDoErro } from '../governo/governo.comum';
import { instante, linhas } from '../manutencao/manutencao.comum';
import type { FotosDaConversa } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import type { AFoto, FotoDaConversa } from '../manutencao-nuvem/mister/vou-fazer';
import type { UploadedFileLike } from '../midia/midia.service';
import { MisterNumeroService } from './mister-numero.service';

/** Por quanto tempo a foto mandada na conversa ainda pode entrar num caso ou numa ficha. */
export const A_FOTO_VALE_MS = 24 * 3_600_000;

type Dela = { tenantId: string; colaboradorId: string };
const resumoDe = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/**
 * AS FOTOS QUE A PESSOA MANDA AO MISTER PARA A MANUTENÇÃO (fase M4): a etiqueta de um aparelho novo, o visor do freezer que não ligou. Nenhuma foto fica
 * aqui: só o número dela no WhatsApp e o resumo do conteúdo, por um dia. No toque ela é pega de novo lá e, se for a mesma, vai para o caso ou para a ficha.
 */
@Injectable()
export class MisterManutencaoFotosService {
  private readonly logger = new Logger('MisterManutencaoFotos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly numero: MisterNumeroService,
  ) {}

  /** A foto que chegou ganha um número, para a conversa dizer qual é qual. A mesma mensagem outra vez é a mesma foto. */
  async chegou({ tenantId, colaboradorId }: Dela, midiaId: string, bytes: Buffer, agora = Date.now()): Promise<number> {
    return this.db.transaction(async (tx) => {
      // Três fotos seguidas chegam ao mesmo tempo: uma espera a outra, e cada uma fica com o seu número.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`manutencao-foto:${colaboradorId}`}, 0))`);
      const [l] = linhas(
        await tx.execute(sql`
          insert into manutencao_foto_da_conversa as f (tenant_id, colaborador_id, numero, midia_id, sha256, em)
          select ${tenantId}::uuid, ${colaboradorId}::uuid, coalesce(max(numero), 0) + 1, ${midiaId}::text, ${resumoDe(bytes)}::text, ${instante(agora)}
            from manutencao_foto_da_conversa where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid
          on conflict (colaborador_id, midia_id) do update set em = f.em
          returning numero`),
      );
      return Number(l.numero);
    });
  }

  /** As desta pessoa que ainda valem, na ordem em que chegaram. */
  async mandadas({ tenantId, colaboradorId }: Dela, agora = Date.now()): Promise<FotoDaConversa[]> {
    return linhas(
      await this.db.execute(sql`
        select numero, midia_id as "midiaId", sha256, (extract(epoch from em) * 1000)::float8 as em from manutencao_foto_da_conversa
         where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid and em > ${instante(agora - A_FOTO_VALE_MS)}
         order by numero`),
    ).map((l) => ({ numero: Number(l.numero), midiaId: String(l.midiaId), sha256: String(l.sha256), em: Number(l.em) }));
  }

  /** O que a área precisa: as fotos desta pessoa, e cada uma de novo. */
  da(quem: Dela, agora = Date.now()): FotosDaConversa {
    return { mandadas: () => this.mandadas(quem, agora), deNovo: (f) => this.deNovo(f) };
  }

  /** A foto de novo, do WhatsApp, só se for a mesma que a pessoa mandou. */
  private async deNovo({ midiaId, sha256 }: AFoto): Promise<UploadedFileLike | null> {
    const a = await this.numero.baixarMidia(midiaId).catch(() => null);
    if (!a?.buffer?.length || resumoDe(a.buffer) !== sha256) return null;
    return { originalname: 'foto-pelo-mister', buffer: a.buffer, mimetype: a.mime, size: a.buffer.length };
  }

  /** A que entrou num caso não espera mais. Se não sair daqui, ela só aparece de novo na conversa: nada se perde. */
  async entraram({ tenantId, colaboradorId }: Dela, midias: readonly string[]): Promise<void> {
    if (!midias.length) return;
    try {
      await this.db.execute(sql`
        delete from manutencao_foto_da_conversa
         where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid and midia_id in (${sql.join(midias.map((m) => sql`${m}`), sql`, `)})`);
    } catch (e) {
      this.logger.warn(`as fotos que já entraram no caso não saíram da espera (${codigoDoErro(e)})`);
    }
  }

  // ONDE RODA: só na nuvem — o número do Mister e a tabela (mig 641) são só dela.
  @Cron('41 4 * * *')
  async rotina(): Promise<void> {
    if (ehServidorLocal()) return;
    try {
      await this.limpar();
    } catch (e) {
      if (codigoDoErro(e) !== '42P01') this.logger.warn(`a limpeza das fotos da conversa falhou (${codigoDoErro(e)})`);
    }
  }

  /** O que passou de um dia sai. `soDaEmpresa` é só das provas (V32). */
  async limpar(agora = Date.now(), soDaEmpresa?: string): Promise<number> {
    const daEmpresa = soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``;
    return linhas(await this.db.execute(sql`delete from manutencao_foto_da_conversa where em <= ${instante(agora - A_FOTO_VALE_MS)} ${daEmpresa} returning id`)).length;
  }
}
