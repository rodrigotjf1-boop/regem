import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { ModuloGuard } from '../../auth/modulo.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequireModulo } from '../../auth/require-modulo.decorator';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { MODULO_VAGAS } from '../vagas/pagina-para-o-robo';
import { AjustesDasVagasService } from './ajustes-das-vagas.service';
import { AvisarOBancoService } from './avisar-o-banco.service';
import { AvisoDaEscolhaService } from './aviso-da-escolha.service';
import { ConvitesService } from './convites.service';
import {
  AbrirHorariosDto, AbrirVagaDto, AjustesDasVagasDto, AvisarOBancoDto, ConvidarDto, idDaRota, lerPelaPorta, MudarVagaDto, PrepararConviteDto, ResponderDto, semCampos, TextoDaVagaDto, VagaDaFichaDto,
  VersaoDto,
} from './dto/vagas.dto';
import { HorariosDeEntrevistaService } from './horarios-de-entrevista.service';
import { TelaDasVagasService } from './tela-das-vagas.service';
import { VagasAbertasService } from './vagas-abertas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PESSOAS › CANDIDATOS, AS VAGAS EM ORDEM (CV4; protótipo `mockups/regem-campanhas-e-vagas.html`; mig 664). Só NUVEM. Sem `VAGAS_EM_ORDEM=1`, toda
// rota responde 409 `VAGAS_EM_ORDEM_INDISPONIVEL`, e a tela de Candidatos fica como sempre foi.
//
// O gerente vê e chama as pessoas da loja dele; o presidente, as de todas. Onde as pessoas desistem, os ajustes e o aviso ao banco de talentos, que
// custa, são só do presidente. Nenhuma rota daqui aprova ou recusa alguém: isso é da decisão, com o PIN, na ficha.
@Controller('vagas/em-ordem')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
@RequirePerm('candidatos')
@RequireModulo(MODULO_VAGAS)
@Roles('presidente', 'gerente')
export class VagasEmOrdemController {
  constructor(
    private readonly telas: TelaDasVagasService,
    private readonly abertas: VagasAbertasService,
    private readonly convites: ConvitesService,
    private readonly horarios: HorariosDeEntrevistaService,
    private readonly ajustes: AjustesDasVagasService,
    private readonly banco: AvisarOBancoService,
    private readonly avisoDaEscolha: AvisoDaEscolhaService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  tela(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.telas.tela(user, unidade);
  }

  @Get('fichas/:id')
  @Header('Cache-Control', 'no-store')
  ficha(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    const { vaga } = lerPelaPorta(VagaDaFichaDto, q);
    return this.telas.ficha(user, unidade, idDaRota(id), vaga);
  }

  @Post('vagas')
  @HttpCode(200)
  abrir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.abertas.abrir(user, unidade, lerPelaPorta(AbrirVagaDto, dto));
  }

  @Post('vagas/:id')
  @HttpCode(200)
  mudar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.abertas.mudar(user, unidade, idDaRota(id), lerPelaPorta(MudarVagaDto, dto));
  }

  @Post('vagas/:id/fechar')
  @HttpCode(200)
  fechar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.abertas.fechar(user, unidade, idDaRota(id), lerPelaPorta(VersaoDto, dto));
  }

  @Get('vagas/:id/texto')
  @Header('Cache-Control', 'no-store')
  textos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.telas.textos(user, unidade, idDaRota(id));
  }

  @Post('vagas/:id/texto')
  @HttpCode(200)
  guardarTexto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.abertas.guardarTexto(user, unidade, idDaRota(id), lerPelaPorta(TextoDaVagaDto, dto));
  }

  @Get('vagas/:id/convite')
  @Header('Cache-Control', 'no-store')
  prepararConvite(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    const { mudar } = lerPelaPorta(PrepararConviteDto, q);
    return this.convites.preparar(user, unidade, idDaRota(id), mudar === 'sim');
  }

  @Post('vagas/:id/convidar')
  @HttpCode(200)
  async convidar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const r = await this.convites.convidar(user, unidade, idDaRota(id), lerPelaPorta(ConvidarDto, dto));
    return { ...r, avisa: await this.avisoDaEscolha.chegaA(user, idDaRota(id)) };
  }

  @Post('vagas/:id/responder')
  @HttpCode(200)
  responder(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const { candidatoId, ...d } = lerPelaPorta(ResponderDto, dto);
    return this.convites.responder(user, unidade, idDaRota(id), candidatoId, d);
  }

  /** O link de um convite que ainda não saiu, para mandar do próprio WhatsApp. O código é outro a cada vez. */
  @Post('convites/:id/link')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  linkDoConvite(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    semCampos(dto);
    return this.convites.link(user, unidade, idDaRota(id));
  }

  @Post('convites/:id/mandei')
  @HttpCode(200)
  mandei(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    semCampos(dto);
    return this.convites.mandei(user, unidade, idDaRota(id));
  }

  @Post('horarios')
  @HttpCode(200)
  abrirHorarios(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.horarios.abrir(user, unidade, lerPelaPorta(AbrirHorariosDto, dto));
  }

  @Post('horarios/:id/tirar')
  @HttpCode(200)
  tirarHorario(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    semCampos(dto);
    return this.horarios.tirar(user, unidade, idDaRota(id));
  }

  @Post('ajustes')
  @Roles('presidente')
  @HttpCode(200)
  mudarAjustes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ajustes.mudar(user, lerPelaPorta(AjustesDasVagasDto, dto));
  }

  @Get('vagas/:id/banco')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  prepararAviso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.banco.preparar(user, unidade, idDaRota(id));
  }

  @Post('vagas/:id/banco')
  @Roles('presidente')
  @HttpCode(200)
  avisarOBanco(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.banco.mandar(user, unidade, idDaRota(id), lerPelaPorta(AvisarOBancoDto, dto));
  }
}
