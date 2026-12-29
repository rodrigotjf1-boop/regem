import { Controller, Get, Param, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { idDaRota } from '../cozinha/dto/cozinha.dto';
import { DestiladosService } from './destilados.service';

/** O DESTILADO NO ESTOQUE (mig 635): só leitura, na nuvem e no servidor da loja. A trava da entrada mora em `common/destilado.ts`. */
@Controller('estoque/destilados')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
export class DestiladosController {
  constructor(private readonly destilados: DestiladosService) {}

  // O que a tela da entrada precisa: os destilados do pedido ou da nota, quem pode ter aberto a caixa e o vendedor. ANTES de `:id`.
  @Get('entrada')
  @RequirePerm('estoque', 'ver')
  daEntrada(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Query('tipo') tipo?: string, @Query('id') id?: string) {
    return this.destilados.daEntrada(user, tipo, idDaRota(id ?? ''), atual);
  }

  // "Desconfiei desta bebida": o que já está junto, o que se vendeu desde a entrada e o que tirar do cardápio. `entrada`: qual delas.
  @Get(':id')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'ver')
  suspeita(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string, @Query('entrada') entrada?: string) {
    return this.destilados.suspeita(user, idDaRota(id), entrada ? idDaRota(entrada) : null, atual);
  }

  @Get(':id/pasta')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'ver')
  async pasta(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string, @Query('entrada') entrada?: string) {
    const p = await this.destilados.pasta(user, idDaRota(id), entrada ? idDaRota(entrada) : null, atual);
    return new StreamableFile(p.bytes, { type: 'application/pdf', disposition: disposicaoDoArquivo(p.nome), length: p.bytes.length });
  }
}
