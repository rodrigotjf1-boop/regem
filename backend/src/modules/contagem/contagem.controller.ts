import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { ContagemService } from './contagem.service';
import { AtualizarContagemListaDto, CreateContagemListaDto, SalvarContagemDto } from './dto/create-contagem-lista.dto';

// Contagem de estoque — listar/iniciar/salvar = qualquer autenticado (o
// executor pode ser o colaborador delegado); criar/remover lista = gestão.
@Controller('contagem')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
export class ContagemController {
  constructor(private readonly service: ContagemService) {}

  @Get('listas')
  @RequirePerm('estoque', 'ver')
  listListas(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.listListas(user.tenantId, atual);
  }

  @Post('listas')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'criar')
  createLista(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Body() dto: CreateContagemListaDto,
  ) {
    return this.service.createLista(user.tenantId, dto, atual);
  }

  // Editar a lista (nome, recorrência, responsável, produtos): a mesma gestão que cria. Só os campos que mudaram (EST-R1-93): o
  // ausente fica como está, e trocar os produtos leva o conjunto que a gaveta abriu (`itemIdsAntes`).
  @Patch('listas/:id')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'editar')
  updateLista(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Body() dto: AtualizarContagemListaDto,
  ) {
    return this.service.updateLista(user.tenantId, id, dto, atual);
  }

  // Histórico: as contagens já feitas desta lista.
  @Get('listas/:id/execucoes')
  @RequirePerm('estoque', 'ver')
  historico(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string) {
    return this.service.historico(user.tenantId, id, atual);
  }

  @Delete('listas/:id')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'excluir')
  removerLista(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string) {
    return this.service.removerLista(user.tenantId, id, atual);
  }

  @Post('listas/:id/iniciar')
  @RequirePerm('estoque', 'editar')
  iniciar(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string) {
    return this.service.iniciarExecucao(user.tenantId, id, user.colaboradorId, atual);
  }

  @Get('execucoes/:id')
  @RequirePerm('estoque', 'ver')
  execucao(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.getExecucao(user.tenantId, id);
  }

  @Post('execucoes/:id/salvar')
  @RequirePerm('estoque', 'editar')
  salvar(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    // DTO tipado, NÃO `any`: com `any` o ValidationPipe global não valida nada e o
    // DTO que já existia nunca era usado — `contado` podia chegar como texto.
    @Body() dto: SalvarContagemDto,
  ) {
    return this.service.salvarContagem(user.tenantId, id, user.colaboradorId, dto);
  }
}
