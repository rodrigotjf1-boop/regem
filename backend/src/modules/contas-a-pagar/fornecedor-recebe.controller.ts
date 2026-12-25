import { Body, Controller, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { AvisoAoPresidenteService } from './aviso-ao-presidente.service';
import { FornecedorRecebeService } from './fornecedor-recebe.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Cadastros › Fornecedores › "Como ele recebe" (CB-7; fase C1). Fica fora do `FornecedorModule` porque só existe na NUVEM: a conta do
// banco e a chave Pix nunca vão ao servidor da loja. A permissão é a de Fornecedores (`cadastros`); o CNPJ, a conta e o Pix, só o
// presidente; o telefone e o e-mail, também o gerente — sempre com o PIN de aprovação.
@Controller('fornecedores')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
@RequirePerm('cadastros')
export class FornecedorRecebeController {
  constructor(
    private readonly recebe: FornecedorRecebeService,
    private readonly aviso: AvisoAoPresidenteService,
  ) {}

  // Que PIN a pessoa digita aqui, com a frase secreta dela. A do Financeiro pede outra permissão, e quem cuida dos cadastros pode não a ter.
  @Get('recebe/pin')
  paginaDoPin(@CurrentUser() user: AuthUser) {
    return this.recebe.paginaDoPin(user);
  }

  @Get(':id/recebe')
  ver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.recebe.ver(user, id, unidade);
  }

  @Put(':id/recebe')
  @Roles('presidente')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  mudar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.recebe.mudar(user, id, dto, unidade);
  }

  @Put(':id/contato')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  mudarContato(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.recebe.mudarContato(user, id, dto, unidade);
  }

  // "Avisar o presidente": pediram para mudar a conta deste fornecedor. Sem corpo: o número que veio no pedido não é guardado.
  @Post(':id/avisar-presidente')
  @HttpCode(200)
  @Roles('gerente')
  avisarPresidente(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.aviso.doFornecedor(user, id);
  }
}
