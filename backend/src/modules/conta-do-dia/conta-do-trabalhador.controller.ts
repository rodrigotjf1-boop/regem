import { Body, Controller, Get, Header, HttpCode, Param, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { comoAnexo } from './conta-do-dia.controller';
import { ContaDoTrabalhadorService } from './conta-do-trabalhador.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "SUAS CONTAS" NA PÁGINA DO TRABALHADOR (frente 3 da contratação, fase 8; a página `/t/<código>`). Rotas PÚBLICAS, sem login, como
// as da convocação (`convocacao/trabalhador-publico.controller.ts`): a prova é o código do link (só o resumo dele fica no banco;
// vence em 7 dias), com o limite por minuto pelo IP real; nada fica em cache. O `:id` é o da convocação, conferido contra a pessoa
// do link. Só na nuvem.
@Controller('publico/trabalhador')
@CloudOnly()
export class ContaDoTrabalhadorController {
  constructor(private readonly contas: ContaDoTrabalhadorService) {}

  @Get(':codigo/contas/:id')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  ver(@Param('codigo') codigo: string, @Param('id') id: string) {
    return this.contas.ver(codigo, id);
  }

  // O mesmo PDF que foi ao WhatsApp.
  @Get(':codigo/contas/:id/recibo')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async recibo(@Param('codigo') codigo: string, @Param('id') id: string, @Res({ passthrough: true }) res: any) {
    return comoAnexo(res, await this.contas.recibo(codigo, id));
  }

  // "Confirmo que recebi".
  @Post(':codigo/contas/:id/confirmar')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  confirmar(@Param('codigo') codigo: string, @Param('id') id: string, @Body() corpo: any) {
    return this.contas.confirmar(codigo, id, corpo);
  }

  // "Tenho uma dúvida".
  @Post(':codigo/contas/:id/duvida')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  duvidar(@Param('codigo') codigo: string, @Param('id') id: string, @Body() corpo: any) {
    return this.contas.duvidar(codigo, id, corpo);
  }
}
