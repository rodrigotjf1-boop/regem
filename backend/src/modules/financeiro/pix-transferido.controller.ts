import { Body, Controller, Get, Header, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { PixTransferidoService } from './pix-transferido.service';

// Financeiro › Formas de pagamento › Pix transferido (protótipo `mockups/regem-caixa-que-bate.html`, PX-4): a lista para o dono bater com
// o extrato da conta dele. SÓ O PRESIDENTE — a conta é dele — e só na nuvem: a resposta (mig 639) não existe no servidor da loja.
@Controller('financeiro/pix-transferido')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente')
export class PixTransferidoController {
  constructor(private readonly service: PixTransferidoService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.service.listar(user.tenantId, unidade);
  }

  @Post(':id/resposta')
  responder(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { resposta?: string; versao?: number }) {
    return this.service.responder(user, id, dto);
  }
}
