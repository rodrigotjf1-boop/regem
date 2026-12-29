import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { ENVIO_DA_ADMISSAO } from '../admissao/arquivo-da-admissao';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { semCampos } from '../cozinha/dto/cozinha.dto';
import { AdvogadoDosDadosService } from './advogado-dos-dados.service';
import { CasoEnviosService } from './caso-envios.service';
import { CasosLeituraService } from './casos-leitura.service';
import { CasosService, type Enviado } from './casos.service';
import {
  CompleteiDto, CorrigirCasoDto, DeclareiDto, DesligarAparelhoDto, DesmarcarPassoDto, FotosDoAparelhoDto, JaAviseiDto, MandarAoAdvogadoDto, NaoAvisarDto, NovoCasoDto, OpcoesDoCasoDto,
  PassoFeitoDto, ResponderDto, SalvarAdvogadoDto, SoAVersaoDto,
} from './dto/casos.dto';
import { baixar } from './papeis.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Cada porta com PIN: 10 por minuto, como as do pedido. */
const COM_PIN = { default: { ttl: 60_000, limit: 10 } };

// Configurações › Dados e câmeras › Vazou (fase CD3; protótipo `mockups/regem-dados-da-loja.html`, CD-11 a CD-13; mig 634). Só NUVEM.
//
//  • O presidente (e o C&O) e o gerente da loja abrem o caso e fazem os passos. O prazo, o que estava no aparelho, as perguntas da lei, a decisão, os
//    rascunhos e o registro são só do presidente: a régua é do serviço, e a gerência não recebe nada disso em resposta nenhuma.
//  • Nada acontece sem um toque. O Regem nunca diz se precisa avisar, não avisa as pessoas nem a ANPD, e não preenche o site dela.
@Controller('dados-da-loja/casos')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente', 'gerente')
export class CasosController {
  constructor(
    private readonly casos: CasosService,
    private readonly leitura: CasosLeituraService,
    private readonly envios: CasoEnviosService,
  ) {}

  @Get()
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.leitura.listar(user, unidade);
  }

  @Get('opcoes')
  opcoes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.leitura.opcoes(user, unidade, lerPelaPorta(OpcoesDoCasoDto, q).lojaId);
  }

  @Post()
  @HttpCode(200)
  abrir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any) {
    return this.casos.abrir(user, unidade, lerPelaPorta(NovoCasoDto, corpo));
  }

  @Get(':id')
  ver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.leitura.ver(user, unidade, id);
  }

  @Get(':id/registro')
  @Header('Cache-Control', 'no-store')
  async registro(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return baixar(await this.leitura.registro(user, unidade, id));
  }

  @Get(':id/anexos/:anexoId')
  @Header('Cache-Control', 'no-store')
  async anexo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('anexoId') anexoId: string) {
    return baixar(await this.leitura.anexo(user, unidade, id, anexoId));
  }

  // ── os passos: quem está na loja ──────────────────────────────────────────────────────
  // Multipart: os campos e, no boletim, a foto (campo `arquivo`, até 5 MB).
  @Post(':id/passo')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DA_ADMISSAO)
  passo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any, @UploadedFile() arquivo?: Enviado) {
    return this.casos.passo(user, unidade, id, lerPelaPorta(PassoFeitoDto, corpo), arquivo);
  }

  @Post(':id/desmarcar')
  @HttpCode(200)
  desmarcar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.casos.desmarcar(user, unidade, id, lerPelaPorta(DesmarcarPassoDto, corpo));
  }

  @Post(':id/sessoes')
  @HttpCode(200)
  sessoes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.casos.sessoes(user, unidade, id, lerPelaPorta(SoAVersaoDto, corpo));
  }

  @Post(':id/aparelho')
  @HttpCode(200)
  aparelho(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.casos.aparelho(user, unidade, id, lerPelaPorta(DesligarAparelhoDto, corpo));
  }

  @Post(':id/pins')
  @HttpCode(200)
  pins(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.casos.pins(user, unidade, id, lerPelaPorta(SoAVersaoDto, corpo));
  }

  @Post(':id/fotos')
  @HttpCode(200)
  fotos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.casos.fotos(user, unidade, id, lerPelaPorta(FotosDoAparelhoDto, corpo));
  }

  // ── a decisão: só o presidente ────────────────────────────────────────────────────────
  @Post(':id/respostas')
  @HttpCode(200)
  responder(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.casos.responder(user, unidade, id, lerPelaPorta(ResponderDto, corpo));
  }

  @Post(':id/corrigir')
  @HttpCode(200)
  corrigir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.casos.corrigir(user, unidade, id, lerPelaPorta(CorrigirCasoDto, corpo));
  }

  @Post(':id/dms')
  @HttpCode(200)
  @Throttle(COM_PIN)
  dms(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.envios.dms(user, unidade, id, lerPelaPorta(SoAVersaoDto, corpo));
  }

  @Post(':id/advogado')
  @HttpCode(200)
  @Throttle(COM_PIN)
  advogado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.envios.advogado(user, unidade, id, lerPelaPorta(MandarAoAdvogadoDto, corpo));
  }

  @Post(':id/avisei')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DA_ADMISSAO)
  avisei(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any, @UploadedFile() arquivo?: Enviado) {
    return this.casos.avisei(user, unidade, id, lerPelaPorta(JaAviseiDto, corpo), arquivo);
  }

  @Post(':id/nao-avisar')
  @HttpCode(200)
  @Throttle(COM_PIN)
  naoAvisar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.casos.naoAvisar(user, unidade, id, lerPelaPorta(NaoAvisarDto, corpo));
  }

  @Post(':id/declarei')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DA_ADMISSAO)
  declarei(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any, @UploadedFile() arquivo?: Enviado) {
    return this.casos.declarei(user, unidade, id, lerPelaPorta(DeclareiDto, corpo), arquivo);
  }

  @Post(':id/completei')
  @HttpCode(200)
  completei(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.casos.completei(user, unidade, id, lerPelaPorta(CompleteiDto, corpo));
  }
}

// Ajustes › "Quem ajuda a decidir" › "Ver o contato": o mesmo advogado de Vencimentos. Só o presidente, e mudar pede o PIN.
@Controller('dados-da-loja/advogado')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente', 'gerente')
export class AdvogadoDosDadosController {
  constructor(private readonly contato: AdvogadoDosDadosService) {}

  @Get()
  ver(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.contato.ver(user);
  }

  @Put()
  @Throttle(COM_PIN)
  salvar(@CurrentUser() user: AuthUser, @Body() corpo: any) {
    return this.contato.salvar(user, lerPelaPorta(SalvarAdvogadoDto, corpo));
  }
}
