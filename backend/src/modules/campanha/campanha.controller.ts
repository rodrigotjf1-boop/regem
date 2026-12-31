import { BadRequestException, Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { CampanhaService } from './campanha.service';
import { exigirBooleano } from '../../common/exigir';
import { lerConsultaDaSaida, lerConsultaDoHistorico } from './regras-da-campanha';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Campanhas de WhatsApp por segmento — só nuvem, só gestão (dado de cliente é PII).
@Controller('campanhas')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('delivery')
@Roles('presidente', 'gerente')
export class CampanhaController {
  constructor(private readonly service: CampanhaService) {}

  // O histórico em páginas (PROMO-R1-55): `situacao` (enviando | pausada | concluida), `apos` (a posição da última linha) e
  // `limite` (1 a 100). Devolve { itens, total, situacoes, proxima } — o total e as contagens do conjunto inteiro, no banco.
  @Get()
  listar(
    @CurrentUser() user: AuthUser,
    @Query('situacao') situacao?: string,
    @Query('apos') apos?: string,
    @Query('limite') limite?: string,
  ) {
    return this.service.historico(user.tenantId, lerConsultaDoHistorico({ situacao, apos, limite }));
  }

  // A conferência do cupom da campanha ANTES de criar (PROMO-R1-32/54): a mesma decisão do criar — "criar", "usar" o que existe
  // ou a recusa (não existe, desativado, vencido, esgotado, outros dados) com o cupom gravado e as diferenças. Não grava nada.
  @Get('cupom')
  conferirCupom(
    @CurrentUser() user: AuthUser,
    @Query('tipo') tipo?: string,
    @Query('codigo') codigo?: string,
    @Query('criar') criar?: string,
    @Query('valor') valor?: string,
    @Query('duracao') duracao?: string,
  ) {
    if (criar !== undefined && criar !== '1' && criar !== '0') throw new BadRequestException('criar: use 1 ou 0.');
    return this.service.conferirCupom(user.tenantId, tipo, {
      cupomCodigo: codigo,
      criarCupom: criar === '1',
      cupomTipo: tipo === 'frete_gratis' ? 'fretegratis' : 'percentual',
      cupomValor: valor,
      cupomDuracaoDias: duracao,
    });
  }

  // Métricas/ROI de uma campanha (enviados/falhas + cupons resgatados + pedidos atribuídos).
  @Get(':id/metricas')
  metricas(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.metricas(user.tenantId, id);
  }

  @Get('previa')
  async previa(
    @CurrentUser() user: AuthUser,
    @Query('segmento') segmento?: string,
    @Query('recuperacaoDias') recuperacaoDias?: string,
    @Query('habitual') habitual?: string,
    @Query('horaInicio') horaInicio?: string,
    @Query('horaFim') horaFim?: string,
  ) {
    // Segmento "pelo perfil" (F7 parte 1): módulo ligado e na nuvem (o papel a rota inteira já confere).
    await this.service.conferirSegmentoDoPerfil(user, segmento);
    // "Na hora habitual de cada cliente" (F7 parte 4b): as mesmas regras do perfil.
    const naHora = await this.service.conferirEnvioHabitual(user, habitual);
    // Os dias da Recuperação vão como vieram: o serviço confere (inteiro de 1 em diante — PROMO-R1-18); `Number(x) || undefined`
    // transformava −1 e 0 em "sem filtro".
    return this.service.previa(
      user.tenantId,
      segmento ?? 'todos',
      recuperacaoDias,
      naHora ? { horaInicio: horaInicio || null, horaFim: horaFim || null } : null,
    );
  }

  @Post()
  async criar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    await this.service.conferirSegmentoDoPerfil(user, dto?.segmento);
    const envioHabitual = await this.service.conferirEnvioHabitual(user, dto?.envioHabitual);
    return this.service.criar(user.tenantId, user.colaboradorId ?? null, user.unidadeId ?? null, { ...dto, envioHabitual }, { verOTeto: user.categoria === 'presidente' });
  }

  // Envia a campanha (a mesma mensagem/modelo) para UM número, só para o gestor conferir
  // como fica antes de disparar para o público. Não cria campanha nem grava envios.
  @Post('teste')
  teste(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.enviarTeste(user.tenantId, dto);
  }

  // Pausar/retomar o disparo (presidente/gerência — mesma regra da tela).
  @Post(':id/pausar')
  pausar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.pausar(user.tenantId, id, dto?.pausar !== false, user.colaboradorId ?? null);
  }

  // Excluir campanha PERMANENTEMENTE — presidente por padrão; gerência só se o presidente
  // conceder a permissão `campanha_excluir` (o RequirePerm do método sobrepõe o da classe).
  @Delete(':id')
  @RequirePerm('campanha_excluir')
  excluir(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.excluir(user.tenantId, id);
  }

  // Opt-out de um CLIENTE cadastrado (toggle do flag).
  @Post('opt-out')
  optOut(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.toggleOptOut(
      user.tenantId,
      String(dto?.clienteId ?? ''),
      exigirBooleano(dto?.optOut, 'optOut'),
      user.colaboradorId,
    );
  }

  // Lista de exclusão (opt-out) — só leitura, para o lojista visualizar quem saiu. Em páginas, com busca (parte do número ou do
  // nome) e o total contado no banco (PROMO-R1-56): { itens, total, naLista, proxima }.
  @Get('optout')
  listarOptout(
    @CurrentUser() user: AuthUser,
    @Query('busca') busca?: string,
    @Query('apos') apos?: string,
    @Query('limite') limite?: string,
  ) {
    return this.service.listarOptout(user.tenantId, lerConsultaDaSaida({ busca, apos, limite }));
  }

  // Adiciona um TELEFONE à lista de exclusão. NÃO é usado pela UI (a lista é automática);
  // fica para o fluxo n8n do Evolution repassar o "SAIR" recebido no bot.
  @Post('excluir-telefone')
  excluirTelefone(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.optOutPorTelefone(user.tenantId, String(dto?.telefone ?? ''), 'manual');
  }
}
