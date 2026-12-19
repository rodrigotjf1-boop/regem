import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { pode } from '../../auth/permissoes';
import { hojeISO } from '../../common/data';
import { EscalaService } from './escala.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CreateAlocacaoDto } from './dto/create-alocacao.dto';
import { GerarEscalaDto } from './dto/gerar-escala.dto';

@Controller('escala')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('escalas')
export class EscalaController {
  constructor(
    private readonly service: EscalaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  @Post()
  @RequirePerm('escalas', 'criar')
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateAlocacaoDto) {
    const res = await this.service.create(user.tenantId, dto);
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'escala',
      acao: 'criou_alocacao',
      entidadeTipo: 'alocacao',
      entidadeId: (res as { id?: string })?.id,
      detalhe: {
        data: dto.data,
        turnoId: dto.turnoId,
        etiquetaId: dto.etiquetaId,
        colaboradorId: dto.colaboradorId,
        tipo: dto.tipo,
      },
    });
    return res;
  }

  // Geração recorrente: cria a regra + preenche o período (calendário).
  @Post('gerar')
  @RequirePerm('escalas', 'criar')
  async gerar(@CurrentUser() user: AuthUser, @Body() dto: GerarEscalaDto) {
    const res = await this.service.gerarEscala(user.tenantId, dto);
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'escala',
      acao: 'gerou_escala',
      entidadeTipo: 'escala_regra',
      entidadeId: res.regraId,
      detalhe: {
        colaboradorId: dto.colaboradorId,
        jornadaTipo: dto.jornadaTipo,
        dataInicio: dto.dataInicio,
        dataFim: dto.dataFim,
        criadas: res.criadas,
      },
    });
    return res;
  }

  // Relatório de faltas do período (gestão).
  @Get('faltas')
  @Roles('presidente', 'gerente')
  faltas(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeId: string | null,
    @Query('de') de?: string,
    @Query('ate') ate?: string,
  ) {
    return this.service.faltas(user.tenantId, de, ate, unidadeId);
  }

  // Os sinais de cada pessoa que a escala confere (migs 577 e 582) — `[{ colaboradorId, menor18, admissaoPendente,
  // domingoQuinzenal? }]` das pessoas da loja em uso. As marcas "Menor de 18" e "Admissão pendente" são de quem VÊ a Escala,
  // inclusive a supervisão (protótipo da contratação, aba Admissão: "Quem vê a Escala vê a marca"). O `domingoQuinzenal` (o
  // domingo a cada 2 semanas das empregadas, CLT art. 386 — a prévia do "Gerar escala" usa a MESMA regra do servidor) diz o
  // sexo da pessoa: só vai a quem GERA escala; para os outros o campo nem sai. Responde na nuvem e no servidor da loja.
  @Get('regras-das-pessoas')
  @RequirePerm('escalas')
  regrasDasPessoas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null) {
    const comDomingo = user.categoria === 'presidente' || pode(user.permissoes, 'escalas', 'criar');
    return this.service.regrasDasPessoas(user.tenantId, unidadeId, { comDomingo });
  }

  // Marca a presença de uma alocação (presente / falta justificada / injustificada).
  @Patch(':id/presenca')
  @RequirePerm('escalas', 'editar')
  async presenca(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { presenca: string; comprovanteRef?: string | null; obs?: string | null },
  ) {
    const res = await this.service.marcarPresenca(user.tenantId, id, dto);
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'escala',
      acao: 'marcou_presenca',
      entidadeTipo: 'alocacao',
      entidadeId: id,
      detalhe: { presenca: dto.presenca },
    });
    return res;
  }

  // Edita horário/pausa de um dia com escopo (dia | futuras | datas).
  @Patch(':id/horario')
  @RequirePerm('escalas', 'editar')
  async editarHorario(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body()
    dto: {
      escopo: 'dia' | 'futuras' | 'datas';
      horaInicio?: string | null;
      horaFim?: string | null;
      pausaInicio?: string | null;
      pausaFim?: string | null;
      datas?: string[];
    },
  ) {
    const res = await this.service.editarHorario(user.tenantId, id, dto);
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'escala',
      acao: 'editou_horario_escala',
      entidadeTipo: 'alocacao',
      entidadeId: id,
      detalhe: { escopo: dto.escopo, atualizadas: res.atualizadas },
    });
    return res;
  }

  @Patch(':id')
  @RequirePerm('escalas', 'editar')
  async alterar(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { colaboradorId?: string | null; tipo?: string },
  ) {
    const res = await this.service.alterar(user.tenantId, id, dto);
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'escala',
      acao: 'alterou_alocacao',
      entidadeTipo: 'alocacao',
      entidadeId: id,
      detalhe: { colaboradorId: dto.colaboradorId, tipo: dto.tipo },
    });
    return res;
  }

  @Delete(':id')
  @RequirePerm('escalas', 'excluir')
  async remover(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const res = await this.service.remover(user.tenantId, id);
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'escala',
      acao: 'removeu_alocacao',
      entidadeTipo: 'alocacao',
      entidadeId: id,
    });
    return res;
  }

  @Get()
  findAll(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeId: string | null,
    @Query('data') data?: string,
  ) {
    return this.service.findAll(user.tenantId, data, unidadeId);
  }

  // Grade semanal a partir de `inicio` (YYYY-MM-DD, segunda-feira). Sem ele (o Mister chama assim), hoje no fuso
  // da operação — nunca o dia em UTC, que já é o dia seguinte a partir das 21h em São Paulo (V46).
  @Get('semana')
  semana(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeId: string | null,
    @Query('inicio') inicio?: string,
  ) {
    const ini = inicio ?? hojeISO();
    return this.service.semana(user.tenantId, ini, unidadeId);
  }

  // Alocações num período [de, ate] (visões por dia e por mês).
  @Get('periodo')
  periodo(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeId: string | null,
    @Query('de') de: string,
    @Query('ate') ate: string,
  ) {
    return this.service.periodo(user.tenantId, de, ate, unidadeId);
  }
}
