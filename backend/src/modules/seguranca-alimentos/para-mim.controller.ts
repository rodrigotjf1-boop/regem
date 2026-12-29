import { Body, Controller, Get, Header, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { semCampos } from '../cozinha/dto/cozinha.dto';
import { LiDto } from './dto/equipe.dto';
import { lerPelaPorta } from './dto/porta';
import { ParaMimService } from './para-mim.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O que a loja mandou para a PRÓPRIA PESSOA, em Tarefas: o curso e os procedimentos para ler. Qualquer perfil, porque cada um só vê e só
// confirma o que é dele: a pessoa sai da sessão, nunca do endereço nem do corpo. Só NUVEM, como a saúde e segurança (`minha-saude`).
@Controller('seguranca-alimentos/para-mim')
@CloudOnly()
@UseGuards(JwtAuthGuard)
export class ParaMimController {
  constructor(private readonly paraMim: ParaMimService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  ver(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.paraMim.ler(user);
  }

  @Post('li')
  @HttpCode(200)
  li(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.paraMim.li(user, lerPelaPorta(LiDto, dto));
  }
}
