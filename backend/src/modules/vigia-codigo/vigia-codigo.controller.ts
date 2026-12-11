import { Body, Controller, Get, Header, Headers, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { VigiaCodigoService } from './vigia-codigo.service';

/**
 * A porta da entrega do vigia de código (VG-2; mig 572). O vigia é a rotina na nuvem da Anthropic: no fim de toda volta ele
 * manda o que viu. A chave vem no cabeçalho `X-Regem-Vigia-Token`, posta pelo segredo de rede do ambiente da nuvem (o vigia
 * nunca a vê). Ela só abre esta porta: o resto da API continua pedindo o login de sempre. Só na nuvem.
 */
@Controller('vigia')
@CloudOnly()
export class VigiaCodigoController {
  constructor(private readonly vigia: VigiaCodigoService) {}

  @Post('voltas')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @Header('Cache-Control', 'no-store')
  entregar(@Headers('x-regem-vigia-token') token: string | undefined, @Body() corpo: unknown) {
    return this.vigia.entregar(token, corpo);
  }

  // A memória do vigia: a última volta entregue e os achados que já conhecemos (só leitura, a mesma chave). O começo de
  // toda volta lê aqui para revisar desde a última entrega e repetir o mesmo título do achado já visto.
  @Get('memoria')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @Header('Cache-Control', 'no-store')
  memoria(@Headers('x-regem-vigia-token') token: string | undefined) {
    return this.vigia.memoria(token);
  }

  // Os erros da produção (telemetria aberta dos últimos 30 dias, o mesmo erro de várias empresas numa linha, sem dado de
  // loja). Cada volta procura a causa no código e entrega como achado (regra `telemetria:<chave>`).
  @Get('erros')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @Header('Cache-Control', 'no-store')
  erros(@Headers('x-regem-vigia-token') token: string | undefined) {
    return this.vigia.erros(token);
  }
}
