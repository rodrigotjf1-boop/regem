import { Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { TrabalhadorPublicoService } from './trabalhador-publico.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PÁGINA DO TRABALHADOR (frente 3 da contratação; a página `/t/<código>`). Rotas PÚBLICAS, sem login: a prova é o código do
// link que chegou no WhatsApp da pessoa (só o resumo dele fica no banco; vence em 7 dias). O limite por minuto é pelo IP real
// (a guarda global); nada fica em cache. Só na nuvem. A fase 7 acrescenta o "Aceito" / "Não aceito" das convocações.
@Controller('publico/trabalhador')
@CloudOnly()
export class TrabalhadorPublicoController {
  constructor(private readonly pagina: TrabalhadorPublicoService) {}

  @Get(':codigo')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  ver(@Param('codigo') codigo: string) {
    return this.pagina.ver(codigo);
  }

  // O "Posso" / "Não posso" de um turno oferecido.
  @Post(':codigo/ofertas/:id')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  responder(@Param('codigo') codigo: string, @Param('id') id: string, @Body() corpo: any) {
    return this.pagina.responder(codigo, id, corpo);
  }
}
