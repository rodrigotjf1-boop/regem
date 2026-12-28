import { Body, Controller, Get, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { ConferiFolhaDto } from './dto/folha.dto';
import { FolhaService } from './folha.service';
import { baixar } from './papeis.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Configurações › Dados e câmeras › O que a loja guarda (fase CD2; protótipo `mockups/regem-dados-da-loja.html`, CD-14; mig 634). Só NUVEM e só do
// presidente (e do C&O). A folha é da empresa inteira: a loja escolhida no alto da tela não muda nada aqui.
@Controller('dados-da-loja/folha')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente')
export class FolhaController {
  constructor(private readonly folha: FolhaService) {}

  @Get()
  ver(@CurrentUser() user: AuthUser) {
    return this.folha.ver(user);
  }

  @Post('conferi')
  @HttpCode(200)
  conferi(@CurrentUser() user: AuthUser, @Body() corpo: any) {
    return this.folha.conferir(user, lerPelaPorta(ConferiFolhaDto, corpo));
  }

  @Get('pdf')
  @Header('Cache-Control', 'no-store')
  async pdf(@CurrentUser() user: AuthUser) {
    return baixar(await this.folha.pdf(user));
  }
}
