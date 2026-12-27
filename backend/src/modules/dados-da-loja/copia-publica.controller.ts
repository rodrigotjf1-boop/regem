import { Body, Controller, Get, Header, HttpCode, Param, Post, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { CopiaPublicaService } from './copia-publica.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PÁGINA DA CÓPIA (fase CD1, CD-7; a página `/d/<endereço>`). Rotas PÚBLICAS, sem login: o endereço é sorteado e só o resumo dele fica no banco,
// e os dados só saem com o código, que a pessoa recebeu por outro caminho. Vale 7 dias, e cinco códigos errados fecham. Cada rota tem o seu limite
// por minuto e nada fica em cache. O endereço nunca vai ao log (`common/url-para-log.ts`). Só na nuvem.
//
// Sem empresa no pedido, a leitura vai pela conexão de sempre, como a página da admissão (`db/drizzle.module.ts`): é o endereço que diz de quem é.
@Controller('publico/dados')
@CloudOnly()
export class CopiaPublicaController {
  constructor(private readonly copia: CopiaPublicaService) {}

  @Get(':endereco')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  ver(@Param('endereco') endereco: string) {
    return this.copia.ver(endereco);
  }

  @Post(':endereco/abrir')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async abrir(@Param('endereco') endereco: string, @Body() corpo: any) {
    const pdf = await this.copia.abrir(endereco, corpo);
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: 'attachment; filename="meus-dados.pdf"', length: pdf.length });
  }
}
