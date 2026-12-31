import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { AjustesDoTetoService } from './ajustes-do-teto.service';
import { CampanhaPinService } from './campanha-pin.service';
import { DecidirPropostaService } from './decidir.service';
import { AgoraNaoDto, AjustesDto, ConferirDto, idDaRota, lerPelaPorta, MandarDto, PedirDto, PrecoDto, semCampos, TetoDto, TextoDto, VersaoDto } from './dto/campanhas.dto';
import { MandarPropostaService } from './mandar.service';
import { MontarPropostaService } from './montar-proposta.service';
import { PropostasService } from './propostas.service';
import { ResultadosService } from './resultados.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DELIVERY › MARKETING › PROPOSTAS E RESULTADOS (CV1 a CV3; protótipo `mockups/regem-campanhas-e-vagas.html`; mig 650). Só NUVEM. Sem
// `CAMPANHAS_COM_TETO=1`, toda rota responde 409 `CAMPANHAS_INDISPONIVEL`, e as duas abas não existem.
//
// Ver é do presidente e do gerente com Delivery; o teto, o custo e a receita só saem para o presidente. Mandar, desistir, mudar o texto e o teto
// também são só dele. O gerente pede.
@Controller('campanhas-com-teto')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('delivery')
@Roles('presidente', 'gerente')
export class CampanhasComTetoController {
  constructor(
    private readonly propostas: PropostasService,
    private readonly resultados: ResultadosService,
    private readonly mandar: MandarPropostaService,
    private readonly decidir: DecidirPropostaService,
    private readonly ajustes: AjustesDoTetoService,
    private readonly montar: MontarPropostaService,
    private readonly pin: CampanhaPinService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  tela(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.propostas.tela(user, unidade);
  }

  @Get('resultados')
  @Header('Cache-Control', 'no-store')
  osResultados(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.resultados.tela(user, unidade);
  }

  /** Que PIN esta pessoa digita, com a frase secreta dela. */
  @Get('aprovacao')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  aprovacao(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.pin.pagina(user);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  uma(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.propostas.uma(user, unidade, idDaRota(id));
  }

  @Post('teto')
  @Roles('presidente')
  @HttpCode(200)
  teto(@CurrentUser() user: AuthUser, @Body() dto: any) {
    const d = lerPelaPorta(TetoDto, dto);
    return this.ajustes.mudarOTeto(user, { versao: d.versao, centavos: d.centavos, pin: d.pin });
  }

  @Post('ajustes')
  @Roles('presidente')
  @HttpCode(200)
  osAjustes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    const d = lerPelaPorta(AjustesDto, dto);
    return this.ajustes.mudarOsAjustes(user, { versao: d.versao, porSemana: d.porSemana, pctSemReceber: d.pctSemReceber });
  }

  /** Pedir à Meta que aprove o modelo da mensagem, ou perguntar se ela já respondeu. */
  @Post('modelo')
  @Roles('presidente')
  @HttpCode(200)
  modelo(@CurrentUser() user: AuthUser, @Body() dto: any) {
    semCampos(dto);
    return this.ajustes.pedirOModelo(user);
  }

  /** "Tentar de novo", quando a proposta da semana não foi montada. */
  @Post('montar')
  @HttpCode(200)
  async procurar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    semCampos(dto);
    await this.montar.olhar(user.tenantId, Date.now(), true);
    return this.propostas.tela(user, unidade);
  }

  /** O texto passa na regra da lei? A tela pergunta enquanto a pessoa escreve. */
  @Post('conferir')
  @HttpCode(200)
  conferir(@Body() dto: any) {
    return this.decidir.conferir(lerPelaPorta(ConferirDto, dto).texto);
  }

  @Post('pedir')
  @HttpCode(200)
  pedirNova(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    const d = lerPelaPorta(PedirDto, dto);
    return this.decidir.pedirNova(user, unidade, { pedido: d.pedido.toLowerCase(), texto: d.texto, lojaId: d.lojaId?.toLowerCase() ?? null });
  }

  @Post(':id/mandar')
  @Roles('presidente')
  @HttpCode(200)
  mandarEsta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const d = lerPelaPorta(MandarDto, dto);
    return this.mandar.mandar(user, unidade, idDaRota(id), { pedido: d.pedido.toLowerCase(), versao: d.versao, quantos: d.quantos, frase: d.frase, pin: d.pin });
  }

  @Post(':id/desistir')
  @Roles('presidente')
  @HttpCode(200)
  desistir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.mandar.desistir(user, unidade, idDaRota(id), lerPelaPorta(VersaoDto, dto).versao);
  }

  @Post(':id/texto')
  @Roles('presidente')
  @HttpCode(200)
  texto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const d = lerPelaPorta(TextoDto, dto);
    return this.decidir.texto(user, unidade, idDaRota(id), { versao: d.versao, texto: d.texto });
  }

  /** O mesmo texto com o preço que o cardápio digital cobra agora. */
  @Post(':id/preco')
  @Roles('presidente')
  @HttpCode(200)
  preco(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const d = lerPelaPorta(PrecoDto, dto);
    return this.decidir.preco(user, unidade, idDaRota(id), { versao: d.versao, para: d.para });
  }

  @Post(':id/agora-nao')
  @Roles('presidente')
  @HttpCode(200)
  agoraNao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const d = lerPelaPorta(AgoraNaoDto, dto);
    return this.decidir.agoraNao(user, unidade, idDaRota(id), { versao: d.versao, motivo: d.motivo });
  }

  /** O texto que a regra propôs no lugar do que a lei segurou. */
  @Post(':id/usar')
  @Roles('presidente')
  @HttpCode(200)
  usar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.decidir.usar(user, unidade, idDaRota(id), lerPelaPorta(VersaoDto, dto).versao);
  }

  /** O gerente pede ao presidente que mande esta. */
  @Post(':id/pedir')
  @HttpCode(200)
  pedirEsta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    semCampos(dto);
    return this.decidir.pedirEsta(user, unidade, idDaRota(id));
  }
}
