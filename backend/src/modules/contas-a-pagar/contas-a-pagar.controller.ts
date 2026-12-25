import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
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
import { ContasAPagarService } from './contas-a-pagar.service';
import { ContasDeTodoMesService } from './contas-de-todo-mes.service';
import { ContasLeituraService } from './contas-leitura.service';
import { QuemCobraService } from './quem-cobra.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O freio da porta que pede o PIN; quem conta as tentativas erradas é o banco (`pin-das-contas.service.ts`). */
const COM_PIN = { default: { ttl: 60000, limit: 10 } };

// Financeiro › Contas a pagar, com a conferência de quem recebe (fase C1; protótipo `mockups/regem-contas-a-pagar.html`, CB-1 a CB-15;
// mig 613). Só NUVEM (CB-15): registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` — no servidor da loja a rota nem existe.
//
//  • O presidente e o gerente leem, com a permissão "financeiro" de sempre; o gerente, só a loja dele (a régua é do serviço). O que é só do
//    presidente leva o `@Roles` do método, e o serviço confere de novo.
//  • Os corpos e as consultas são conferidos campo a campo (`dto/contas-a-pagar.dto.ts`, com a tabela de quem manda o quê).
//  • Com `CONTAS_CONFERIDAS` desligada, a lista responde `{ ligada: false }` e o resto recusa com 409: a tela é a de hoje.
//  • NENHUMA rota daqui paga nada: a baixa registra um pagamento que já foi feito, com a prova (`nada-paga.spec.ts`).
@Controller('contas-a-pagar')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
@RequirePerm('financeiro')
export class ContasAPagarController {
  constructor(
    private readonly contas: ContasAPagarService,
    private readonly leitura: ContasLeituraService,
    private readonly quemCobra: QuemCobraService,
    private readonly todoMes: ContasDeTodoMesService,
    private readonly aviso: AvisoAoPresidenteService,
  ) {}

  // ── ler ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

  @Get()
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.leitura.listar(user, unidade, q);
  }

  // As rotas fixas vêm antes das de `:id`.
  @Get('primeiro')
  primeiro(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.leitura.primeiro(user, unidade);
  }

  @Get('nao-chegaram')
  naoChegaram(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.leitura.naoChegaram(user, unidade);
  }

  // Que PIN a pessoa digita aqui, com a frase secreta dela (ou como criar o PIN). Nunca o PIN.
  @Get('pin')
  pin(@CurrentUser() user: AuthUser) {
    return this.contas.pagina(user);
  }

  // ── Ajustes: "Quem cobra de verdade" e "Contas de todo mês" ───────────────────────────────────────────────────────────────

  @Get('quem-cobra')
  @Roles('presidente')
  listarQuemCobra(@CurrentUser() user: AuthUser) {
    return this.quemCobra.listar(user);
  }

  @Post('quem-cobra')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(COM_PIN)
  incluirQuemCobra(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.quemCobra.incluir(user, dto);
  }

  @Put('quem-cobra/:id')
  @Roles('presidente')
  @Throttle(COM_PIN)
  mudarQuemCobra(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.quemCobra.mudar(user, id, dto);
  }

  @Get('de-todo-mes')
  @Roles('presidente')
  listarDeTodoMes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.todoMes.listar(user, unidade);
  }

  @Post('de-todo-mes')
  @HttpCode(200)
  @Roles('presidente')
  incluirDeTodoMes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.todoMes.incluir(user, unidade, dto);
  }

  @Post('de-todo-mes/:id/nao-vem-mais')
  @HttpCode(200)
  naoVemMais(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.todoMes.naoVemMais(user, unidade, id);
  }

  // ── lançar, liberar e tirar ───────────────────────────────────────────────────────────────────────────────────────────────

  @Post('lancar-a-mao')
  @HttpCode(200)
  @Throttle(COM_PIN)
  lancarAMao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.contas.lancarAMao(user, unidade, dto);
  }

  @Get(':id')
  ver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.leitura.ver(user, unidade, id);
  }

  @Post(':id/lancar')
  @HttpCode(200)
  @Throttle(COM_PIN)
  lancar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contas.lancar(user, unidade, id, dto);
  }

  @Post(':id/liberar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(COM_PIN)
  liberar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contas.liberar(user, unidade, id, dto);
  }

  @Post(':id/descartar')
  @HttpCode(200)
  @Roles('presidente')
  descartar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contas.descartar(user, unidade, id, dto);
  }

  @Post(':id/desfazer-lancamento')
  @HttpCode(200)
  @Roles('presidente')
  desfazerLancamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contas.desfazerLancamento(user, unidade, id, dto);
  }

  // ── "Já paguei" e a baixa com a prova ─────────────────────────────────────────────────────────────────────────────────────

  @Post(':id/ja-paguei')
  @HttpCode(200)
  @Roles('presidente')
  jaPaguei(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contas.jaPaguei(user, unidade, id, dto);
  }

  @Post(':id/desfazer-ja-paguei')
  @HttpCode(200)
  @Roles('presidente')
  desfazerJaPaguei(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contas.desfazerJaPaguei(user, unidade, id, dto);
  }

  @Post(':id/baixa-pelo-extrato')
  @HttpCode(200)
  @Roles('presidente')
  baixaPeloExtrato(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contas.baixaPeloExtrato(user, unidade, id, dto);
  }

  @Post(':id/baixa-com-pin')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(COM_PIN)
  baixaComPin(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contas.baixaComPin(user, unidade, id, dto);
  }

  @Post(':id/desfazer-baixa')
  @HttpCode(200)
  @Roles('presidente')
  desfazerBaixa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contas.desfazerBaixa(user, unidade, id, dto);
  }

  // Quem libera é o presidente: o gerente pede que ele olhe.
  @Post(':id/avisar-presidente')
  @HttpCode(200)
  @Roles('gerente')
  avisarPresidente(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.aviso.pelaTela(user, unidade, id, dto);
  }

  // Um POST porque fica anotado quem abriu o papel.
  @Post(':id/abrir-foto')
  @HttpCode(200)
  abrirFoto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contas.abrirFoto(user, unidade, id, dto);
  }
}
