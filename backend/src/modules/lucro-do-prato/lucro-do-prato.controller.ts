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
import { CustoQueMudouService } from './custo-que-mudou.service';
import { LucroAjustesService } from './lucro-ajustes.service';
import { LucroDoPratoService } from './lucro-do-prato.service';
import { LucroPinService } from './lucro-pin.service';
import { LucroPrecoService } from './lucro-preco.service';
import { LucroReajusteService } from './lucro-reajuste.service';

// O LUCRO DE CADA PRATO (protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-1 a LP-8 e LP-14; mig 645): Delivery › Gestão do catálogo,
// aba "Lucro de cada prato". Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`; no servidor da loja a rota nem existe.
//
// Lê o presidente e o gerente, e a resposta do gerente sai sem custo, sem sobra e sem taxa até o presidente ligar o ajuste: quem decide é o
// serviço, e não a tela. Mudar preço, voltar ao de antes, adiar e os ajustes são só do presidente; preço, sempre com a prévia e o PIN de
// aprovação. Cada corpo é conferido campo a campo no serviço (`dto/lucro.dto.ts`), e sem `LUCRO_DO_PRATO=1` toda rota recusa com 409, menos
// `disponivel`. O lápis de "Produtos e preços" e a calculadora não passam por aqui.
@Controller('lucro-do-prato')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
@RequirePerm('loja')
export class LucroDoPratoController {
  constructor(
    private readonly tela: LucroDoPratoService,
    private readonly preco: LucroPrecoService,
    private readonly ajustes: LucroAjustesService,
    private readonly pin: LucroPinService,
    private readonly reajuste: LucroReajusteService,
    private readonly custos: CustoQueMudouService,
  ) {}

  /** Sem banco: a tela pergunta antes de mostrar qualquer coisa daqui. */
  @Get('disponivel')
  disponivel() {
    return this.tela.disponivel();
  }

  @Get()
  ler(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.tela.ler(user, unidade);
  }

  @Post('deixar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  deixar(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.tela.deixar(user, corpo);
  }

  /** "Está certo": quem cuida da loja olhou a nota em que o insumo subiu. Nenhum custo muda. */
  @Post('notas/conferir')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  conferirNota(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.custos.conferirNota(user, unidade, corpo);
  }

  // ── O preço novo, e a volta ──────────────────────────────────────────────────

  /** O que muda em cada lugar, com a conta refeita. Nada é gravado: a tela pergunta a cada preço digitado, por isso o limite folgado. */
  @Post('previa')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60_000, limit: 90 } })
  previa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.preco.previa(user, unidade, corpo);
  }

  /** A tela repete o mesmo toque enquanto não sabe no que deu: a chave faz a repetição devolver a mesma mudança. */
  @Post('mudancas')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  mudar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.preco.mudar(user, unidade, corpo);
  }

  @Get('mudancas')
  @Roles('presidente')
  mudancas(@CurrentUser() user: AuthUser, @Query() consulta: unknown) {
    return this.preco.listar(user, consulta);
  }

  /** Uma mudança, com o que o iFood e a 99 fizeram com o preço novo. */
  @Get('mudancas/:id')
  @Roles('presidente')
  mudanca(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.preco.ver(user, id);
  }

  @Post('mudancas/:id/volta/previa')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  previaDaVolta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.preco.previaDaVolta(user, unidade, id, corpo);
  }

  @Post('mudancas/:id/volta')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  voltar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.preco.voltar(user, unidade, id, corpo);
  }

  /** Os pratos parados há um ano, com o preço que a inflação de comer fora sugere. Quem muda é `POST /mudancas`, com a lista `gravar` daqui. */
  @Get('reajuste')
  @Roles('presidente')
  lerReajuste(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.reajuste.ler(user, unidade);
  }

  /** Que PIN o diálogo pede a esta pessoa, com a frase secreta dela. */
  @Get('pin')
  @Roles('presidente')
  lerPin(@CurrentUser() user: AuthUser) {
    return this.pin.pagina(user);
  }

  // ── Os ajustes (Mister › Avisos e relatórios) ────────────────────────────────

  @Get('ajustes')
  @Roles('presidente')
  lerAjustes(@CurrentUser() user: AuthUser) {
    return this.ajustes.ler(user);
  }

  @Put('ajustes')
  @Roles('presidente')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.ajustes.salvar(user, corpo);
  }
}
