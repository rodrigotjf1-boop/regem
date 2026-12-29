import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../../auth/permissoes.guard';
import { RequirePerm } from '../../../auth/require-perm.decorator';
import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { UnidadeAtual } from '../../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { FornecedoresDasComprasService } from './fornecedores.service';

// O FORNECEDOR (Cadastros › Fornecedores; CF-13 a CF-15, mig 635): como ele entrega, a licença, por que a loja compra dele e o contato para onde vão os
// pedidos. Só NUVEM, como as outras rotas de compras. Nenhuma resposta daqui traz valor em R$.
//
// Quem edita o cadastro cuida da ficha e da licença. O recado ao fornecedor pede a permissão dos pedidos: daqui ele só fica pronto, e sai por
// `POST envios`. O contato é só do presidente, com o PIN.
@Controller('compras-prontas')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente', 'supervisao')
@RequirePerm('cadastros')
export class FornecedoresDasComprasController {
  constructor(private readonly fornecedores: FornecedoresDasComprasService) {}

  @Get('fornecedores')
  listarFornecedores(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.fornecedores.listar(user, unidade);
  }

  @Get('fornecedores/:id')
  verFornecedor(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.fornecedores.ver(user, unidade, id);
  }

  /** "Não é alimento", e por que a loja compra dele. */
  @Post('fornecedores/:id/ficha')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  mudarFicha(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.fornecedores.mudarFicha(user, unidade, id, corpo);
  }

  @Post('fornecedores/:id/licenca')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  guardarLicenca(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.fornecedores.guardarLicenca(user, unidade, id, corpo);
  }

  @Post('fornecedores/:id/licenca/tirar')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  tirarLicenca(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.fornecedores.tirarLicenca(user, unidade, id, corpo);
  }

  /** "Pedir a licença" e "Pedir outra hora": devolve o rascunho que o diálogo de mandar abre. */
  @Post('fornecedores/:id/recado')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  prepararRecado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.fornecedores.prepararRecado(user, unidade, id, corpo);
  }

  /** Para onde vão os pedidos. O contato antigo recebe um aviso. */
  @Post('fornecedores/:id/contato')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  mudarContato(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.fornecedores.mudarContato(user, unidade, id, corpo);
  }
}
