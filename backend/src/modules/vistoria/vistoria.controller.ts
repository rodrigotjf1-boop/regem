import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { VistoriaService } from './vistoria.service';
import { CreateVistoriaDto } from './dto/create-vistoria.dto';

@Controller('vistorias')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('vistoria')
export class VistoriaController {
  constructor(private readonly service: VistoriaService) {}

  @Post()
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  create(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Body() dto: CreateVistoriaDto,
  ) {
    return this.service.create(user.tenantId, dto, atual, user.colaboradorId);
  }

  // O dia de hoje NA LOJA (o fuso gravado dela — EST-R1-34): a data que a gaveta mostra enquanto ninguém a escolhe. A gaveta não
  // manda essa data: sem a escolhida, o servidor grava o dia da loja na hora de gravar (a mesma régua de `GET /desperdicios/hoje`).
  @Get('hoje')
  hoje(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.hoje(user.tenantId, atual).then((hoje) => ({ hoje }));
  }

  // `?inicio=AAAA-MM-DD&fim=AAAA-MM-DD` (ou `?dias=N`) limita pela data da vistoria; sem eles, tudo.
  @Get()
  async findAll(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
    @Query('dias') dias?: string,
  ) {
    // `?dias=N` (EST-R1-97 R2): os últimos N dias no dia da LOJA, resolvidos aqui — a tela não sabe o fuso dela.
    const periodo = await this.service.periodoDaLista(user.tenantId, atual, { inicio, fim, dias });
    return this.service.findAll(user.tenantId, atual, periodo);
  }
}
