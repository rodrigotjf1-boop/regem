import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, StreamableFile, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { AjustesDoSalaoService } from './ajustes.service';
import { CobrancasService } from './cobrancas.service';
import {
  AjustesDoSalaoDto, CursoDto, DaLojaDto, DecisaoDto, DesmarcarDto, FotoDaPlacaDto, FotoVelhaDto, idDaRota, ItensDto, LerDaLojaDto, lerPelaPorta, NaPortaDto, NoiteMudadaDto, NoiteNovaDto, RespostasDaLojaDto, semCampos,
} from './dto/salao.dto';
import { NoiteService } from './noite.service';
import { PlacasService } from './placas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const daLoja = (q: any): string => lerPelaPorta(DaLojaDto, q).lojaId.toLowerCase();

// CHECKLIST & REGISTROS › "SALÃO": as placas e a noite de show (fase ST1; protótipo `mockups/regem-salao-e-treino.html`; mig 649), as cobranças
// que a regra não deixa (fase ST2) e os ajustes. Só NUVEM: as regras por cidade moram nela. O aviso na comanda, que a loja vê sem internet, é
// outra porta (`aviso-da-conta`).
//
// O presidente (todas as lojas) e o gerente (a dele), com a permissão "Checklist & registros"; os ajustes, só o presidente muda. Sem
// `REGRAS_DO_SALAO=1`, toda rota responde 409 `SALAO_INDISPONIVEL` antes de ler o pedido. A tabela dos campos está em `dto/salao.dto.ts`.
@Controller('regras-do-salao')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('checklist')
@Roles('presidente', 'gerente')
export class SalaoController {
  constructor(
    private readonly placas: PlacasService,
    private readonly noites: NoiteService,
    private readonly ajustes: AjustesDoSalaoService,
    private readonly cobrancas: CobrancasService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  aba(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.placas.aba(user, unidade);
  }

  @Post('respostas')
  @HttpCode(200)
  responder(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.placas.responder(user, unidade, lerPelaPorta(RespostasDaLojaDto, dto));
  }

  // ─── As placas ───────────────────────────────────────────────────────────────

  @Get('placas/:placa')
  @Header('Cache-Control', 'no-store')
  placa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('placa') placa: string, @Query() q: any) {
    return this.placas.uma(user, unidade, daLoja(q), placa);
  }

  @Get('placas/:placa/arte.pdf')
  @Header('Cache-Control', 'no-store')
  async arte(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('placa') placa: string, @Query() q: any): Promise<StreamableFile> {
    const { bytes, nome } = await this.placas.arte(user, unidade, daLoja(q), placa);
    return new StreamableFile(bytes, { type: 'application/pdf', disposition: disposicaoDoArquivo(nome), length: bytes.length });
  }

  @Post('placas/:placa/foto')
  @HttpCode(200)
  porFoto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('placa') placa: string, @Body() dto: any) {
    return this.placas.porFoto(user, unidade, placa, lerPelaPorta(FotoDaPlacaDto, dto));
  }

  @Post('fotos/:id/velha')
  @HttpCode(200)
  ficouVelha(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.placas.ficouVelha(user, unidade, idDaRota(id), lerPelaPorta(FotoVelhaDto, dto));
  }

  @Post('fotos/:id/tirar')
  @HttpCode(200)
  tirarFoto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.placas.tirarFoto(user, unidade, daLoja(dto), idDaRota(id));
  }

  // ─── A noite de show ─────────────────────────────────────────────────────────

  @Post('noites')
  @HttpCode(200)
  marcar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.noites.marcar(user, unidade, lerPelaPorta(NoiteNovaDto, dto));
  }

  @Get('noites/:id')
  @Header('Cache-Control', 'no-store')
  noite(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    return this.noites.uma(user, unidade, daLoja(q), idDaRota(id));
  }

  @Post('noites/:id')
  @HttpCode(200)
  mudarNoite(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.noites.mudar(user, unidade, idDaRota(id), lerPelaPorta(NoiteMudadaDto, dto));
  }

  @Post('noites/:id/desmarcar')
  @HttpCode(200)
  desmarcar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.noites.desmarcar(user, unidade, idDaRota(id), lerPelaPorta(DesmarcarDto, dto));
  }

  @Post('noites/:id/na-porta')
  @HttpCode(200)
  naPorta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.noites.naPorta(user, unidade, idDaRota(id), lerPelaPorta(NaPortaDto, dto));
  }

  // ─── O curso da ajuda à mulher em risco ──────────────────────────────────────

  @Get('pessoas/:id')
  @Header('Cache-Control', 'no-store')
  pessoa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    return this.noites.pessoa(user, unidade, daLoja(q), idDaRota(id));
  }

  @Post('pessoas/:id/curso')
  @HttpCode(200)
  anotarCurso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.noites.anotarCurso(user, unidade, idDaRota(id), lerPelaPorta(CursoDto, dto));
  }

  @Post('cursos/:id/desfazer')
  @HttpCode(200)
  desfazerCurso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.noites.desfazerCurso(user, unidade, daLoja(dto), idDaRota(id));
  }

  // ─── As cobranças da conta ───────────────────────────────────────────────────

  /** O valor só sai para o presidente. */
  @Get('cobrancas')
  @Header('Cache-Control', 'no-store')
  asCobrancas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.cobrancas.aba(user, unidade);
  }

  @Post('cobrancas')
  @HttpCode(200)
  decidir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.cobrancas.decidir(user, unidade, lerPelaPorta(DecisaoDto, dto));
  }

  @Post('cobrancas/:id/desfazer')
  @HttpCode(200)
  desfazerDecisao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.cobrancas.desfazer(user, unidade, daLoja(dto), idDaRota(id));
  }

  /** O que cada item do cardápio é: a comanda só avisa do que a loja marcou. */
  @Post('itens')
  @HttpCode(200)
  marcarItens(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.cobrancas.marcar(user, unidade, lerPelaPorta(ItensDto, dto));
  }

  // ─── Os ajustes ──────────────────────────────────────────────────────────────

  @Get('ajustes')
  @Header('Cache-Control', 'no-store')
  lerAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.ajustes.ler(user, unidade, lerPelaPorta(LerDaLojaDto, q).lojaId?.toLowerCase());
  }

  @Post('ajustes')
  @HttpCode(200)
  mudarAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.ajustes.mudar(user, unidade, lerPelaPorta(AjustesDoSalaoDto, dto));
  }
}
