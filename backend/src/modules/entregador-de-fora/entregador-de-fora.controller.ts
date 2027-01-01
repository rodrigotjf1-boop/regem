import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { AjustesDoDeForaService } from './ajustes.service';
import { ChamarDeForaService } from './chamar.service';
import { CorridasDeForaService } from './corridas.service';
import { ListaDoDeForaService } from './lista.service';
import { EntregadorDeForaPinService } from './pin.service';
import { PrecosDoDeForaService } from './precos.service';
import { QuantoCustaService } from './quanto-custa.service';

// ENTREGADOR DE FORA (protótipo `mockups/regem-entregador-de-fora.html`, EF-1 a EF-13; mig 656): Delivery › Painel › "Quem leva?", Delivery ›
// Entregadores › De fora, Delivery › Relatórios de entrega › De fora e Delivery › Configurações › Entregador de fora. Só NUVEM: registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts`.
//
// Vê e pede quem já cuida do Delivery e é presidente ou gerente; chamar e mudar os ajustes são só do presidente, e chamar pede o PIN dele:
// quem confere é o serviço. Cada corpo é conferido campo a campo (`dto/entregador-de-fora.dto.ts`), e sem `ENTREGADOR_DE_FORA=1` toda rota daqui
// responde que não existe, menos `disponivel`.
@Controller('entregador-de-fora')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('delivery')
export class EntregadorDeForaController {
  constructor(
    private readonly tela: ListaDoDeForaService,
    private readonly precosDe: PrecosDoDeForaService,
    private readonly deFora: ChamarDeForaService,
    private readonly corridasDe: CorridasDeForaService,
    private readonly custo: QuantoCustaService,
    private readonly ajustesDe: AjustesDoDeForaService,
    private readonly pin: EntregadorDeForaPinService,
  ) {}

  /** Sem banco: a tela pergunta antes de mostrar qualquer coisa daqui. */
  @Get('disponivel')
  disponivel(@CurrentUser() user: AuthUser) {
    return this.tela.disponivel(user);
  }

  /** Quem da casa chega a tempo em cada pedido pronto, e os preços que já chegaram. */
  @Get()
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.tela.ver(user, unidade);
  }

  /** Pergunta os preços que faltam ao serviço de entrega. Não chama ninguém. */
  @Post('precos')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  precos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.precosDe.pedir(user, unidade, corpo);
  }

  /** Chama, com o PIN do presidente, para um valor. O segundo toque encontra a corrida do primeiro. */
  @Post('chamar')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  chamar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.deFora.chamar(user, unidade, corpo);
  }

  /** O gerente pede ao presidente. */
  @Post('pedir')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  pedir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.deFora.pedir(user, unidade, corpo);
  }

  @Post('recado/fechar')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  fecharRecado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.deFora.fecharRecado(user, unidade, corpo);
  }

  /** A loja espera alguém da casa e, se quiser, avisa o cliente da hora nova. */
  @Post('esperar')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  esperar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.deFora.esperar(user, unidade, corpo);
  }

  /** Oferece o Pix ao cliente que ia pagar na porta. */
  @Post('pix')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  pix(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.deFora.oferecerPix(user, unidade, corpo);
  }

  /** O CEP que faltava no pedido. */
  @Post('cep')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  cep(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.deFora.completarCep(user, unidade, corpo);
  }

  /** Que PIN esta pessoa digita, com a frase secreta dela. */
  @Get('frase')
  frase(@CurrentUser() user: AuthUser) {
    return this.pin.pagina(user);
  }

  @Get('corridas')
  corridas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: unknown) {
    return this.corridasDe.lista(user, unidade, consulta);
  }

  /** Os motivos que o iFood aceita para cancelar esta corrida agora. */
  @Get('corridas/:id/motivos')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  motivos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.corridasDe.motivos(user, unidade, id);
  }

  @Post('corridas/:id/cancelar')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  cancelar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.corridasDe.cancelar(user, unidade, id, corpo);
  }

  /** A pessoa olhou no Portal do Parceiro e diz o que houve com a corrida. */
  @Post('corridas/:id/conferir')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  conferir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.corridasDe.conferir(user, unidade, id, corpo);
  }

  @Get('quanto-custa')
  quantoCusta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: unknown) {
    return this.custo.ver(user, unidade, consulta);
  }

  @Get('ajustes')
  ajustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.ajustesDe.ler(user, unidade);
  }

  @Put('ajustes')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.ajustesDe.salvar(user, corpo);
  }

  /** "Já contratei": pergunta ao iFood se a loja tem o Sob Demanda, e liga. Não chama ninguém. */
  @Post('servicos/ifood/conferir')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  conferirServico(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.ajustesDe.conferirServico(user, unidade, corpo);
  }

  /** "Ligar" a Lalamove na loja que já tem a credencial: pergunta um preço ao lado da loja. Não chama ninguém. */
  @Post('servicos/lalamove/conferir')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  conferirLalamove(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.ajustesDe.conferirServico(user, unidade, corpo, 'lalamove');
  }

  @Post('servicos/lalamove/desligar')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  desligarLalamove(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.ajustesDe.desligarServico(user, unidade, corpo, 'lalamove');
  }

  @Post('servicos/ifood/desligar')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  desligarServico(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.ajustesDe.desligarServico(user, unidade, corpo);
  }
}
