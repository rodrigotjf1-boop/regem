import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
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
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { RecebimentoService } from './recebimento.service';
import { ConfirmarRecebimentoDto, CreateRecebimentoDto } from './dto/create-recebimento.dto';

@Controller('recebimentos')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
export class RecebimentoController {
  constructor(private readonly service: RecebimentoService) {}

  // `?inicio=AAAA-MM-DD&fim=AAAA-MM-DD` (ou `?dias=N`) limita pela data do recebimento; sem eles, tudo.
  @Get()
  @RequirePerm('estoque', 'ver')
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

  // O dia de hoje NA LOJA (o fuso gravado dela — EST-R4-10): a data que a gaveta da nota mostra enquanto ninguém a escolhe.
  // ANTES de `:id`. A gaveta não manda essa data: sem a escolhida, o servidor grava o dia da loja na hora de gravar.
  @Get('hoje')
  @RequirePerm('estoque', 'ver')
  hoje(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.hoje(user.tenantId, atual).then((hoje) => ({ hoje }));
  }

  @Get(':id')
  @RequirePerm('estoque', 'ver')
  findOne(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string) {
    return this.service.findOne(user.tenantId, id, atual);
  }

  @Post()
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'criar')
  create(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Body() dto: CreateRecebimentoDto) {
    return this.service.create(user.tenantId, dto, atual);
  }

  // O corpo só vem quando a nota traz destilado (mig 635): a prova de cada linha dele. As outras notas continuam confirmando sem corpo.
  @Post(':id/confirmar')
  @Roles('presidente', 'gerente')
  @RequirePerm('estoque', 'editar')
  confirmar(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string, @Body() corpo?: unknown) {
    const { destilados } = lerPelaPorta(ConfirmarRecebimentoDto, corpo ?? {});
    return this.service.confirmar(
      user.tenantId,
      user.colaboradorId,
      user.categoria,
      id,
      atual,
      { destilados },
    );
  }
}
