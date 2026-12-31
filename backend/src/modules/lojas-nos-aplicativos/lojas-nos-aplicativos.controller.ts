import { Body, Controller, Get, HttpCode, Post, Put, UseGuards } from '@nestjs/common';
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
import { lojasNosAplicativosLigado } from '../../common/lojas-nos-aplicativos';
import { AplicativosAjustesService } from './ajustes.service';
import { ArrumarService } from './arrumar.service';
import { EscolhasService } from './escolhas.service';
import { MudancasComPinService } from './mudancas-com-pin.service';
import { PausaDaLojaService } from './pausa-da-loja.service';
import { AplicativosPinService } from './pin.service';
import { QuadroService } from './quadro.service';

const UM_TOQUE = { default: { ttl: 60_000, limit: 30 } };

// A LOJA CERTA EM TODOS OS APLICATIVOS (protótipo `mockups/regem-lojas-nos-aplicativos.html`, AP-1 a AP-6, AP-14 e AP-15; mig 646): Delivery ›
// Gestão do catálogo, aba "Arrumar nos aplicativos". Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`; no servidor da loja a rota
// nem existe.
//
// Quem lê é o presidente e o gerente, este só da loja dele e sem valor em reais: quem decide é o serviço, e não a tela. Um toque é dos dois;
// preço, foto, horário e a loja inteira são do presidente, com o PIN de aprovação. Nada aqui entra no Portal do iFood nem da 99: o que só existe
// lá, a pessoa muda, e o Regem confere. Cada corpo é conferido campo a campo (`dto/aplicativos.dto.ts`), e sem `LOJAS_NOS_APLICATIVOS=1` toda
// rota recusa com 409, menos `disponivel`.
@Controller('lojas-nos-aplicativos')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
@RequirePerm('loja')
export class LojasNosAplicativosController {
  constructor(
    private readonly quadro: QuadroService,
    private readonly umToque: ArrumarService,
    private readonly comPin: MudancasComPinService,
    private readonly escolhas: EscolhasService,
    private readonly pausa: PausaDaLojaService,
    private readonly pin: AplicativosPinService,
    private readonly ajustes: AplicativosAjustesService,
  ) {}

  /** Sem banco: a tela pergunta antes de mostrar qualquer coisa daqui. */
  @Get('disponivel')
  disponivel() {
    return { ligado: lojasNosAplicativosLigado() };
  }

  @Get()
  ler(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.quadro.ler(user, unidade);
  }

  /** "Olhar agora" e "Tentar de novo": é a única leitura que chama os aplicativos na hora. */
  @Post('reler')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 6 } })
  reler(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.quadro.reler(user, unidade);
  }

  /** Abrir a loja, pausar, religar, tirar da TV. */
  @Post('arrumar')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  arrumar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.umToque.arrumar(user, unidade, corpo);
  }

  /** De 2 em 2 segundos enquanto o aplicativo não responde: só olha, e nunca pede de novo. */
  @Post('acompanhar')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  acompanhar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.umToque.acompanhar(user, unidade, corpo);
  }

  @Post('acertar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(UM_TOQUE)
  acertar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.comPin.acertar(user, unidade, corpo);
  }

  @Post('foto')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(UM_TOQUE)
  foto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.comPin.foto(user, unidade, corpo);
  }

  @Post('de-proposito')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  deProposito(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.escolhas.deProposito(user, unidade, corpo);
  }

  /** Do gerente: o preço, a foto e o horário são do presidente, e ele recebe o pedido pelo Mister. */
  @Post('pedir')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  pedir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.escolhas.pedir(user, unidade, corpo);
  }

  @Post('voltar-a-avisar')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  voltarAAvisar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.escolhas.voltarAAvisar(user, unidade, corpo);
  }

  /** Só hoje e "até eu dizer" são de quem está na loja; "nunca neste dia" muda o horário, e o serviço pede o presidente e o PIN. */
  @Post('hoje-nao-abre')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  hojeNaoAbre(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.escolhas.hojeNaoAbre(user, unidade, corpo);
  }

  /** A pessoa entrou no Portal e mudou: aqui só se anota e se confere. */
  @Post('ja-mudei')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  jaMudei(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.escolhas.jaMudei(user, unidade, corpo);
  }

  @Post('pausar-loja')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(UM_TOQUE)
  pausarLoja(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.pausa.pausar(user, unidade, corpo);
  }

  @Post('reabrir-loja')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  reabrirLoja(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.pausa.reabrir(user, unidade, corpo);
  }

  /** Que PIN a pessoa digita aqui, com a frase secreta dela. */
  @Get('pin')
  @Roles('presidente')
  oPin(@CurrentUser() user: AuthUser) {
    return this.pin.pagina(user);
  }

  @Get('ajustes')
  @Roles('presidente')
  lerAjustes(@CurrentUser() user: AuthUser) {
    return this.ajustes.ler(user);
  }

  @Put('ajustes')
  @Roles('presidente')
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.ajustes.salvar(user, corpo);
  }
}
