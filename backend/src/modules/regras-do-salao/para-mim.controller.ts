import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { CloudOnly } from '../../common/cloud-only.decorator';
import * as cozinha from '../cozinha/dto/cozinha.dto';
import { idDaRota, semCampos } from './dto/salao.dto';
import { RecadosService } from './recados.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RECADO QUE CHEGOU PARA A PRÓPRIA PESSOA, em Tarefas (fases ST4 e ST5; mig 663). Qualquer perfil, porque cada um só vê e só dá "Vi" no que é
// dele: a pessoa sai da sessão, nunca do endereço nem do corpo. Desligada, a leitura volta vazia, e a tela de todos não muda. Só NUVEM.
@Controller('regras-do-salao/para-mim')
@CloudOnly()
@UseGuards(JwtAuthGuard)
export class RecadoParaMimController {
  constructor(private readonly recados: RecadosService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  ver(@CurrentUser() user: AuthUser, @Query() q: any) {
    // A conferência que não olha a chave: desligada, esta leitura responde vazio.
    cozinha.semCampos(q);
    return this.recados.paraMim(user);
  }

  @Post(':id/vi')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  vi(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    semCampos(dto);
    return this.recados.vi(user, idDaRota(id));
  }
}
