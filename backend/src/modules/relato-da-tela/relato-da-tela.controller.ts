import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { RelatoDaTelaService } from './relato-da-tela.service';

/**
 * A porta do relato da política de segurança da tela (A33; mig 587). O navegador manda sozinho, sem login, quando algo
 * sairia da política em modo "só relatar" (`report-uri` da tela da nuvem). Só conta: a diretiva, a origem do que saiu e a
 * primeira parte do caminho da página. O limite é por IP e só desta rota (não gasta o balde das outras), e a gravação tem
 * teto de linhas novas por dia. Responde 204 sempre. Só na nuvem.
 */
@Controller('csp')
@CloudOnly()
export class RelatoDaTelaController {
  constructor(private readonly relatos: RelatoDaTelaService) {}

  @Post('relato')
  @HttpCode(204)
  @Throttle({ default: { ttl: 60000, limit: 60 } })
  @Header('Cache-Control', 'no-store')
  async relato(@Body() corpo: unknown): Promise<void> {
    await this.relatos.registrar(corpo);
  }
}
