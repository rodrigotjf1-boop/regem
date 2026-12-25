import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { AfastamentoService } from './afastamento.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ANOTAR UM AFASTAMENTO (LD-9; protótipo `mockups/regem-leitor-de-documentos.html`, aba "Exame e atestado"): Pessoas ›
// Gerenciamento de ponto. Só o presidente e a gerência da loja veem e anotam (a supervisão não), e só na NUVEM — o abono dos dias
// escalados desce ao servidor da loja pelo ajuste do ponto. Não depende do leitor de documentos nem de IA. O corpo fica como
// objeto livre de propósito: o serviço recusa o campo a mais com o nome dele, em vez de o pipe da API descartar calado (V158).
@Controller('ponto/afastamentos')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
@RequirePerm('ponto_gerencial')
export class AfastamentoController {
  constructor(private readonly afastamentos: AfastamentoService) {}

  // `de`, `ate` e `colaboradorId` são opcionais; sem período, o que terminou nos últimos 60 dias em diante.
  @Get()
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Query() consulta: any) {
    return this.afastamentos.listar(user, atual, consulta);
  }

  // Quem a tela oferece em "Quem", pela mesma régua da prévia e da gravação.
  @Get('pessoas')
  pessoas(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.afastamentos.pessoas(user, atual);
  }

  // O que vai acontecer, sem gravar: as datas, a soma dos 60 dias e os dias da escala que saem abonados.
  @Get('previa')
  previa(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Query() consulta: any) {
    return this.afastamentos.previa(user, atual, consulta);
  }

  @Post()
  @HttpCode(200)
  @RequirePerm('ponto', 'editar')
  anotar(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Body() corpo: any) {
    return this.afastamentos.anotar(user, atual, corpo);
  }
}
