import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { AppMisterEntradaService } from './app-mister-entrada.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ENTRADA NO APLICATIVO DO MISTER (App F1). Rotas PÚBLICAS: ainda não há quem entrou. A prova é o código que chega ao WhatsApp daquele
// número e, depois, a assinatura da chave que mora no celular. Cada endereço tem o seu limite por minuto, além do teto por número e das
// três tentativas por código. Nenhuma resposta diz se um número usa o Mister. Só na nuvem; nada fica em cache.
@Controller('publico/mister/app')
@CloudOnly()
export class AppMisterPublicoController {
  constructor(private readonly entrada: AppMisterEntradaService) {}

  @Post('entrar')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 6 } })
  entrar(@Body() dto: any) {
    return this.entrada.entrar(dto);
  }

  @Post('codigo')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  codigo(@Body() dto: any) {
    return this.entrada.codigo(dto);
  }

  @Post('desafio')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  desafio(@Body() dto: any) {
    return this.entrada.desafio(dto);
  }

  @Post('sessao')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  sessao(@Body() dto: any) {
    return this.entrada.sessao(dto);
  }
}
