import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { Caixa90DiasService } from './caixa-90-dias.service';
import { CaixaGravacaoService } from './caixa-gravacao.service';

/** Cada leitura refaz a conta dos 90 dias: o seletor "E se…" cabe com folga, um laço não. */
const A_CONTA = { default: { ttl: 60000, limit: 40 } };

// Financeiro › Contas a pagar › Caixa dos próximos dias e Quanto custa o dinheiro (protótipo `mockups/regem-caixa-e-contratos.html`, CX-1 a CX-9;
// mig 648). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e no servidor da loja a rota nem existe.
//
//  • TUDO é só do presidente: o `@Roles` da classe, e o serviço confere de novo. O saldo do banco, o empréstimo, a proposta e a retirada não saem
//    para mais ninguém, nem o gerente que vê valores em R$. Só a pergunta "está ligado?" (`GET /`) chega ao serviço também pelo gerente, que abre a
//    mesma tela: desligado, ele continua com o fluxo de 30 dias; ligado, o serviço recusa com `SO_PRESIDENTE`, sem ler nada.
//  • Os corpos e a consulta são conferidos campo a campo (`dto/caixa-90-dias.dto.ts`, com a tabela de quem manda o quê).
//  • Com `CAIXA_90_DIAS` desligada, a leitura responde `{ ligada: false }` e o resto recusa com 409.
//  • NENHUMA rota daqui paga, transfere, antecipa, contrata ou manda proposta (CX-8): a data combinada só muda a previsão deste caixa, e a proposta
//    guardada só serve à comparação (`caixa-nada-contrata.spec.ts`).
@Controller('caixa-90-dias')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente')
@RequirePerm('financeiro')
export class Caixa90DiasController {
  constructor(
    private readonly caixa: Caixa90DiasService,
    private readonly gravacao: CaixaGravacaoService,
  ) {}

  @Get()
  @Roles('presidente', 'gerente')
  @Throttle(A_CONTA)
  ler(@CurrentUser() user: AuthUser, @Query() consulta: unknown) {
    return this.caixa.ler(user, consulta);
  }

  // A reserva de dezembro e as retiradas dos sócios: à parte, porque não mudam com o "E se…".
  @Get('apoio')
  apoio(@CurrentUser() user: AuthUser) {
    return this.caixa.apoio(user);
  }

  // Quanto custa o dinheiro: a conta, a comparação das propostas, o Pronampe e o que fica no nome da empresa.
  @Get('credito')
  credito(@CurrentUser() user: AuthUser) {
    return this.caixa.credito(user);
  }

  // A previsão guardada de cada dia contra o que o extrato mostrou depois: a prova de que a conta serve.
  @Get('previsao')
  previsao(@CurrentUser() user: AuthUser) {
    return this.caixa.previsao(user);
  }

  @Get('ajustes')
  ajustes(@CurrentUser() user: AuthUser) {
    return this.caixa.ajustes(user);
  }

  @Put('ajustes')
  mudarAjustes(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.gravacao.mudarAjustes(user, corpo);
  }

  @Post('saldo')
  @HttpCode(200)
  dizerSaldo(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.gravacao.dizerSaldo(user, corpo);
  }

  // ── a data combinada: muda só a previsão deste caixa ─────────────────────────────────

  @Post('mudancas')
  @HttpCode(200)
  @Throttle(A_CONTA)
  mudarData(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.gravacao.mudarData(user, corpo);
  }

  @Post('mudancas/:id/desfazer')
  @HttpCode(200)
  desfazerData(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.gravacao.desfazerData(user, id);
  }

  // ── as propostas que a pessoa recebeu: só para comparar ──────────────────────────────

  @Post('propostas')
  @HttpCode(200)
  porProposta(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.gravacao.porProposta(user, corpo);
  }

  @Post('propostas/:id/tirar')
  @HttpCode(200)
  tirarProposta(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.gravacao.tirarProposta(user, id);
  }

  // ── o que foi cada retirada, e os dois lembretes ─────────────────────────────────

  @Post('retiradas/:id')
  @HttpCode(200)
  dizerRetirada(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() corpo: unknown) {
    return this.gravacao.dizerRetirada(user, id, corpo);
  }

  @Post('lembretes')
  @HttpCode(200)
  lembrete(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.gravacao.lembrete(user, corpo);
  }
}
