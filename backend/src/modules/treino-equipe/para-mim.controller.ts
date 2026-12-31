import { Body, Controller, Get, Header, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { semCampos } from '../cozinha/dto/cozinha.dto';
import { lerPelaPorta, ResponderDto } from './dto/treino.dto';
import { AulaParaMimService } from './para-mim.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A AULA DA PRÓPRIA PESSOA, em Tarefas e no Mural (fase ST3). Qualquer perfil, porque cada um só vê e só responde a dele: a pessoa sai da sessão,
// nunca do endereço nem do corpo. Desligada, a leitura volta vazia, e a tela de todos não muda. Só NUVEM.
@Controller('treino-equipe/para-mim')
@CloudOnly()
@UseGuards(JwtAuthGuard)
export class AulaParaMimController {
  constructor(private readonly paraMim: AulaParaMimService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  ver(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.paraMim.ler(user);
  }

  /** O que a pessoa tocou. A resposta errada volta com o passo certo, e não fica gravada em lugar nenhum. */
  @Post('responder')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  responder(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.paraMim.responder(user, lerPelaPorta(ResponderDto, dto));
  }
}
