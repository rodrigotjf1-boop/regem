import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { lerPelaPorta, LojaDto } from '../cozinha/dto/cozinha.dto';
import { PacoteDaEntregaService } from './pacote-da-entrega.service';

// O pacote da entrega em Cadastros › Cardápio › Avisos ao cliente: a mesma permissão da tela. Ligar a frase é dos ajustes da cozinha
// (`PUT /cozinha/ajustes`, gerente e presidente).
@Controller('pacote-da-entrega')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente', 'supervisao')
@RequirePerm('loja')
export class PacoteDaEntregaController {
  constructor(private readonly servico: PacoteDaEntregaService) {}

  @Get()
  ler(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.servico.ler(user, atual);
  }

  @Post('teste')
  imprimirTeste(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Body() dto: unknown) {
    return this.servico.imprimirTeste(user, atual, lerPelaPorta(LojaDto, dto).lojaId);
  }
}
