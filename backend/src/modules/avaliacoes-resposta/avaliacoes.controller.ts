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
import { AvaliacaoPinService } from './avaliacao-pin.service';
import { AvaliacoesService } from './avaliacoes.service';
import { ConferirDto, DecidirMotivoDto, EscolherPerfilDto, FiltrosDto, idDaRota, LerDto, lerPelaPorta, LojaDto, NaoResponderDto, PublicarDto, semCampos, VoltaDoGoogleDto } from './dto/avaliacoes.dto';
import { GoogleLigacaoService } from './google/google-ligacao.service';
import { MotivosService } from './motivos/motivos.service';
import { PropostaDaRespostaService } from './proposta.service';
import { RespostaDaAvaliacaoService } from './resposta.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DELIVERY › AVALIAÇÕES COM RESPOSTA (RC1 e RC2; protótipo `mockups/regem-avaliacoes-e-clientes.html`; mig 647). Só NUVEM. Sem
// `AVALIACOES_COM_RESPOSTA=1`, toda rota responde 409 `AVALIACOES_INDISPONIVEL`, e a tela fica a de sempre (`GET /delivery/avaliacoes`).
//
// A lista é de quem tem Delivery, como a de hoje. Escrever, publicar e "Não responder" são do presidente e do gerente da loja; ligar o Google,
// só do presidente. Nada daqui é aberto: a volta do Google é uma página da tela, que chama `google/concluir` com a sessão de quem começou.
@Controller('avaliacoes')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('delivery')
export class AvaliacoesController {
  constructor(
    private readonly avaliacoes: AvaliacoesService,
    private readonly resposta: RespostaDaAvaliacaoService,
    private readonly proposta: PropostaDaRespostaService,
    private readonly pin: AvaliacaoPinService,
    private readonly google: GoogleLigacaoService,
    private readonly motivos: MotivosService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    const { limite, ...filtros } = lerPelaPorta(FiltrosDto, q);
    return this.avaliacoes.tela(user, unidade, { ...filtros, limite: limite === undefined ? undefined : Number(limite) });
  }

  /** Que PIN esta pessoa digita, com a frase secreta dela. */
  @Get('aprovacao')
  @Roles('presidente', 'gerente')
  @Header('Cache-Control', 'no-store')
  aprovacao(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.pin.pagina(user);
  }

  @Get('google/perfis')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  perfis(@CurrentUser() user: AuthUser, @Query() q: any) {
    return this.google.perfis(user, lerPelaPorta(LojaDto, q).lojaId.toLowerCase());
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  uma(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.avaliacoes.detalhe(user, unidade, idDaRota(id));
  }

  /** "Tentar de novo", ao lado do lugar que não respondeu. */
  @Post('ler')
  @Roles('presidente', 'gerente')
  @HttpCode(200)
  ler(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.avaliacoes.lerDeNovo(user, unidade, lerPelaPorta(LerDto, dto).lugar);
  }

  /** O mesmo motivo, várias vezes: "Avisar a equipe" ou "Agora não". */
  @Post('motivos/decidir')
  @Roles('presidente', 'gerente')
  @HttpCode(200)
  decidirMotivo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    const d = lerPelaPorta(DecidirMotivoDto, dto);
    return this.motivos.decidir(user, unidade, { lojaId: d.lojaId && d.lojaId.toLowerCase(), motivo: d.motivo, decisao: d.decisao });
  }

  @Post('google/ligar')
  @Roles('presidente')
  @HttpCode(200)
  ligar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.google.ligar(user, lerPelaPorta(LojaDto, dto).lojaId.toLowerCase());
  }

  /** A página da volta manda o que o Google pôs no endereço. */
  @Post('google/concluir')
  @Roles('presidente')
  @HttpCode(200)
  concluir(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.google.concluir(user, lerPelaPorta(VoltaDoGoogleDto, dto));
  }

  @Post('google/escolher')
  @Roles('presidente')
  @HttpCode(200)
  escolher(@CurrentUser() user: AuthUser, @Body() dto: any) {
    const d = lerPelaPorta(EscolherPerfilDto, dto);
    return this.google.escolher(user, { lojaId: d.lojaId.toLowerCase(), perfil: d.perfil });
  }

  @Post('google/desligar')
  @Roles('presidente')
  @HttpCode(200)
  desligar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.google.desligar(user, lerPelaPorta(LojaDto, dto).lojaId.toLowerCase());
  }

  /** O texto passa na conferência? A tela pergunta enquanto a pessoa escreve. */
  @Post(':id/conferir')
  @Roles('presidente', 'gerente')
  @HttpCode(200)
  conferir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.resposta.conferir(user, unidade, idDaRota(id), lerPelaPorta(ConferirDto, dto).texto);
  }

  /** "Escrever para mim": quando o texto pronto não está ali. */
  @Post(':id/escrever')
  @Roles('presidente', 'gerente')
  @HttpCode(200)
  escrever(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    semCampos(dto);
    return this.proposta.pedir(user, unidade, idDaRota(id));
  }

  @Post(':id/publicar')
  @Roles('presidente', 'gerente')
  @HttpCode(200)
  publicar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const d = lerPelaPorta(PublicarDto, dto);
    return this.resposta.publicar(user, unidade, idDaRota(id), { pedido: d.pedido.toLowerCase(), versao: d.versao, texto: d.texto, pin: d.pin });
  }

  @Post(':id/nao-responder')
  @Roles('presidente', 'gerente')
  @HttpCode(200)
  naoResponder(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const d = lerPelaPorta(NaoResponderDto, dto);
    return this.avaliacoes.naoResponder(user, unidade, idDaRota(id), { versao: d.versao, motivo: d.motivo });
  }
}
