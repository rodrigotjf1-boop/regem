import { Body, Controller, Get, Header, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { MinhaSaudeService } from './minha-saude.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O que a PRÓPRIA PESSOA confirma na saúde e segurança (SST-7). Duas portas para o mesmo serviço, as duas só na nuvem e com o corpo vazio:
//
// - Tarefas, com login: qualquer perfil, porque cada um só vê e só confirma o que é dele (a pessoa sai da sessão, nunca do endereço).
// - A página `/t/<código>`, sem login, a mesma da convocação e do recibo: a prova é o código que chegou no celular dela (só o resumo fica no
//   banco, e vence em 7 dias), com o limite por minuto pelo IP de verdade.

@Controller('minha-saude')
@CloudOnly()
@UseGuards(JwtAuthGuard)
export class MinhaSaudeController {
  constructor(private readonly minha: MinhaSaudeService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  ver(@CurrentUser() user: AuthUser) {
    return this.minha.emTarefas(user);
  }

  @Post(':que/:id/confirmar')
  @HttpCode(200)
  confirmar(@CurrentUser() user: AuthUser, @Param('que') que: string, @Param('id') id: string, @Body() corpo: any) {
    return this.minha.confirmarEmTarefas(user, que, id, corpo);
  }
}

@Controller('publico/trabalhador')
@CloudOnly()
export class SaudeDoTrabalhadorController {
  constructor(private readonly minha: MinhaSaudeService) {}

  @Get(':codigo/saude')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  ver(@Param('codigo') codigo: string) {
    return this.minha.naPagina(codigo);
  }

  @Post(':codigo/saude/:que/:id/confirmar')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  confirmar(@Param('codigo') codigo: string, @Param('que') que: string, @Param('id') id: string, @Body() corpo: any) {
    return this.minha.confirmarNaPagina(codigo, que, id, corpo);
  }
}
