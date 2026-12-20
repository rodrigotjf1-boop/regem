import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { corpoDaDisponibilidade, corpoDaResposta, corpoDoSubstituto } from '../delivery/oferta-ao-prestador';
import { OfertaAoPrestadorService } from '../delivery/oferta-ao-prestador.service';

// O MEI PRESTADOR NO APP DO ENTREGADOR (frente 5 da contratação, CI-10): fica disponível de onde estiver, aceita ou recusa o pedido
// que a loja oferece, e indica quem vai no lugar dele. A pessoa é SEMPRE a do token: nenhuma rota aqui recebe o id dela. Os outros
// vínculos leem `prestador: false` em `GET ofertas` e recebem 403 nas gravações — a fila deles continua em `entregador.controller.ts`.
@Controller('entregador')
@CloudOnly()
@UseGuards(JwtAuthGuard)
export class OfertaNoAppController {
  constructor(private readonly ofertas: OfertaAoPrestadorService) {}

  /** A tela do MEI: se está disponível, a loja dele, quem vai no lugar dele e as ofertas (as abertas e as que acabaram de acabar). */
  @Get('ofertas')
  minhas(@CurrentUser() user: AuthUser) {
    return this.ofertas.doApp(user);
  }

  @Post('disponivel')
  @HttpCode(200)
  disponivel(@CurrentUser() user: AuthUser, @Body() dto: unknown) {
    return this.ofertas.ficarDisponivel(user, corpoDaDisponibilidade(dto).disponivel);
  }

  @Post('ofertas/:id/responder')
  @HttpCode(200)
  responder(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: unknown) {
    return this.ofertas.responder(user, id, corpoDaResposta(dto));
  }

  @Put('substituto')
  indicarSubstituto(@CurrentUser() user: AuthUser, @Body() dto: unknown) {
    return this.ofertas.indicarSubstituto(user, corpoDoSubstituto(dto).nome);
  }

  @Delete('substituto')
  tirarSubstituto(@CurrentUser() user: AuthUser) {
    return this.ofertas.tirarSubstituto(user);
  }
}
