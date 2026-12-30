import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { QualLojaDto } from './dto/loja.dto';
import type { LojaNaTela } from './loja-na-tela';
import { abrirLoja, lojaParaEla } from './na-loja';
import { exigirDisponivel } from './saude-trabalho.comum';

/** A PARTE "LOJA" da saúde e segurança (fase SS2): uma loja por vez, com a gaveta de cada item já escrita. */
@Injectable()
export class SaudeLojaService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async ver(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()): Promise<LojaNaTela> {
    exigirDisponivel();
    const { loja } = lerPelaPorta(QualLojaDto, consulta);
    return lojaParaEla(u, await abrirLoja(this.db, u, unidade, loja ?? null, agora));
  }
}
