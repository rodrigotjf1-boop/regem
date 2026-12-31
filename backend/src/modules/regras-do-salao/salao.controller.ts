import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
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
import type { UploadedFileLike } from '../midia/midia.service';
import { AjustesDoSalaoService } from './ajustes.service';
import { CertificadoDoCursoService } from './certificado-do-curso.service';
import { CobrancasService } from './cobrancas.service';
import { CursoService } from './curso.service';
import {
  AjustesDoSalaoDto, AvisarDoCursoDto, CursoDto, DaLojaDto, DecisaoDto, DesmarcarDto, EnviarRecadoDto, FotoDaPlacaDto, FotoVelhaDto, idDaRota, ItensDto, LerDaLojaDto, lerPelaPorta, NaPortaDto, NoiteMudadaDto,
  NoiteNovaDto, PerguntarDto, RecadoNovoDto, RespostasDaLojaDto, semCampos, SomDto,
} from './dto/salao.dto';
import { NoiteService } from './noite.service';
import { PlacasService } from './placas.service';
import { RecadosService } from './recados.service';
import { SomService } from './som.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Uma foto por vez, até 8 MB; o nome chega em UTF-8. */
const FOTO_DO_CERTIFICADO = FileInterceptor('file', { defParamCharset: 'utf8', limits: { files: 1, fileSize: 8 * 1024 * 1024 } });
const daLoja = (q: any): string => lerPelaPorta(DaLojaDto, q).lojaId.toLowerCase();

// CHECKLIST & REGISTROS › "SALÃO": as placas e a noite de show (fase ST1; protótipo `mockups/regem-salao-e-treino.html`; mig 649), as cobranças
// que a regra não deixa (fase ST2), o curso que a lei pede (fase ST4), os recados a um colega e os ajustes. Só NUVEM: as regras por cidade moram nela. O aviso na comanda, que a loja vê sem internet, é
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
    private readonly curso: CursoService,
    private readonly certificado: CertificadoDoCursoService,
    private readonly recados: RecadosService,
    private readonly som: SomService,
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

  /** Quem da equipe tem, quem falta, quando vence, e a hora da escala sem ninguém com ele. */
  @Get('curso')
  @Header('Cache-Control', 'no-store')
  oCurso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.curso.aba(user, unidade);
  }

  /** Só lê e propõe o dia: quem guarda é `pessoas/:id/curso`, com o que a pessoa conferiu. */
  @Post('curso/ler')
  @HttpCode(200)
  @UseInterceptors(FOTO_DO_CERTIFICADO)
  lerCertificado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any, @UploadedFile() foto?: UploadedFileLike) {
    return this.certificado.ler(user, unidade, daLoja(dto), foto);
  }

  @Post('pessoas/:id/avisar')
  @HttpCode(200)
  avisarDoCurso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.recados.avisarDoCurso(user, unidade, idDaRota(id), lerPelaPorta(AvisarDoCursoDto, dto));
  }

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

  /** Quem recebe lê em Tarefas. */
  @Post('cobrancas/perguntar')
  @HttpCode(200)
  perguntar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.recados.perguntar(user, unidade, lerPelaPorta(PerguntarDto, dto));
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

  // ─── A lista da noite e as cobranças, a um colega ─────────────────────────────

  /** O texto de agora, com o número. Nada sai. */
  @Post('recados')
  @HttpCode(200)
  prepararRecado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.recados.preparar(user, unidade, lerPelaPorta(RecadoNovoDto, dto));
  }

  /** Só com "enviar" e o número. Se mudou alguma coisa, 409 com o texto novo, e nada sai. */
  @Post('recados/:id/enviar')
  @HttpCode(200)
  enviarRecado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.recados.enviar(user, unidade, idDaRota(id), lerPelaPorta(EnviarRecadoDto, dto));
  }

  // ─── O som ───────────────────────────────────────────────────────────────────

  @Post('sons')
  @HttpCode(200)
  reclamouDoSom(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.som.reclamou(user, unidade, lerPelaPorta(SomDto, dto));
  }

  @Post('sons/:id/baixou')
  @HttpCode(200)
  baixouOSom(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.som.baixou(user, unidade, daLoja(dto), idDaRota(id));
  }

  @Post('sons/:id/desfazer')
  @HttpCode(200)
  desfazerOSom(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.som.desfazer(user, unidade, daLoja(dto), idDaRota(id));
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
