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
import { AjustesDosAlimentosService } from './ajustes.service';
import { CertificadoService } from './certificado.service';
import {
  AjustesDaLojaDto, AssinarDto, ComPedidoDto, ComVersaoDto, CursoDto, DaLojaDto, FotoDaPiaDto, FuncoesDto, LerDaLojaDto, MandarCursoDto, PiaMudadaDto, PiaNovaDto, RespostasDto, TextoDto, VoltouDto,
} from './dto/equipe.dto';
import { idDaRota, lerPelaPorta, semCampos } from './dto/porta';
import { EquipeDaCozinhaService } from './equipe.service';
import { PastaDoFiscalService } from './pasta.service';
import { PiasService } from './pias.service';
import { ProcedimentosService } from './procedimentos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Uma foto por vez, até 8 MB, como o visor da cozinha; o nome chega em UTF-8. */
const FOTO_DO_CERTIFICADO = FileInterceptor('file', { defParamCharset: 'utf8', limits: { files: 1, fileSize: 8 * 1024 * 1024 } });
const daLoja = (q: any): string | undefined => lerPelaPorta(LerDaLojaDto, q).lojaId?.toLowerCase();
const emPdf = ({ bytes, nome }: { bytes: Buffer; nome: string }): StreamableFile => new StreamableFile(bytes, { type: 'application/pdf', disposition: disposicaoDoArquivo(nome), length: bytes.length });

// CHECKLIST & REGISTROS › "EQUIPE E PROCEDIMENTOS" (fase S3 da Segurança dos alimentos; protótipo `mockups/regem-seguranca-dos-alimentos.html`;
// mig 637), e os ajustes dela em Configurações › Cozinha e alimentos. Só NUVEM: é nela que se confere o PIN de aprovação e que moram a Saúde e
// segurança e Vencimentos.
//
// O presidente (todas as lojas) e o gerente (a dele), com a permissão "Checklist & registros"; as funções e os ajustes, só o presidente muda.
// Sem `SEGURANCA_DOS_ALIMENTOS=1`, toda rota responde 409 `ALIMENTOS_INDISPONIVEL` antes de ler o pedido. O corpo e a consulta são lidos
// campo a campo: a tabela está em `dto/equipe.dto.ts`. O PIN que o diálogo pede vem de `GET /seguranca-alimentos/fora-de-venda/aprovacao`.
@Controller('seguranca-alimentos')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('checklist')
@Roles('presidente', 'gerente')
export class EquipeDaCozinhaController {
  constructor(
    private readonly equipe: EquipeDaCozinhaService,
    private readonly procedimentos: ProcedimentosService,
    private readonly pias: PiasService,
    private readonly ajustes: AjustesDosAlimentosService,
    private readonly pasta: PastaDoFiscalService,
    private readonly certificado: CertificadoService,
  ) {}

  // ─── A equipe ────────────────────────────────────────────────────────────────

  @Get('equipe')
  @Header('Cache-Control', 'no-store')
  aba(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.equipe.aba(user, unidade, daLoja(q));
  }

  @Get('pessoas/:id')
  @Header('Cache-Control', 'no-store')
  pessoa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    return this.equipe.pessoa(user, unidade, idDaRota(id), daLoja(q));
  }

  @Post('pessoas/:id/curso')
  @HttpCode(200)
  anotarCurso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.equipe.anotarCurso(user, unidade, idDaRota(id), lerPelaPorta(CursoDto, dto));
  }

  /** Só lê e propõe: quem guarda é a rota de cima, com o que a pessoa conferiu. */
  @Post('cursos/ler')
  @HttpCode(200)
  @UseInterceptors(FOTO_DO_CERTIFICADO)
  lerCertificado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any, @UploadedFile() foto?: UploadedFileLike) {
    return this.certificado.ler(user, unidade, lerPelaPorta(DaLojaDto, dto).lojaId, foto);
  }

  @Post('cursos/mandar')
  @HttpCode(200)
  mandarCurso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.equipe.mandarCurso(user, unidade, lerPelaPorta(MandarCursoDto, dto));
  }

  @Post('cursos/:id/desfazer')
  @HttpCode(200)
  desfazerCurso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.equipe.desfazerCurso(user, unidade, idDaRota(id), lerPelaPorta(ComVersaoDto, dto));
  }

  /** Só o dia: esta porta não tem onde dizer o motivo. */
  @Post('pessoas/:id/fora-da-comida')
  @HttpCode(200)
  tirarDaComida(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.equipe.tirarDaComida(user, unidade, idDaRota(id), lerPelaPorta(ComPedidoDto, dto));
  }

  @Post('pessoas/:id/voltou')
  @HttpCode(200)
  voltou(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const d = lerPelaPorta(VoltouDto, dto);
    return this.equipe.voltou(user, unidade, idDaRota(id), { lojaId: d.lojaId, fora: d.fora.toLowerCase() });
  }

  // ─── O manual e os procedimentos ─────────────────────────────────────────────

  @Get('procedimentos/:peca')
  @Header('Cache-Control', 'no-store')
  procedimento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('peca') peca: string, @Query() q: any) {
    return this.procedimentos.abrir(user, unidade, peca, daLoja(q));
  }

  @Post('procedimentos/:peca/respostas')
  @HttpCode(200)
  responder(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('peca') peca: string, @Body() dto: any) {
    return this.procedimentos.responder(user, unidade, peca, lerPelaPorta(RespostasDto, dto));
  }

  @Post('procedimentos/:peca/texto')
  @HttpCode(200)
  mudarTexto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('peca') peca: string, @Body() dto: any) {
    return this.procedimentos.mudarTexto(user, unidade, peca, lerPelaPorta(TextoDto, dto));
  }

  @Post('procedimentos/:peca/assinar')
  @HttpCode(200)
  assinar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('peca') peca: string, @Body() dto: any) {
    return this.procedimentos.assinar(user, unidade, peca, lerPelaPorta(AssinarDto, dto));
  }

  @Post('procedimentos/:peca/mandar')
  @HttpCode(200)
  mandarProcedimento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('peca') peca: string, @Body() dto: any) {
    return this.procedimentos.mandar(user, unidade, peca, lerPelaPorta(ComPedidoDto, dto));
  }

  // ─── As pias e o cartaz ──────────────────────────────────────────────────────

  @Post('pias')
  @HttpCode(200)
  incluirPia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.pias.incluir(user, unidade, lerPelaPorta(PiaNovaDto, dto));
  }

  @Post('pias/:id')
  @HttpCode(200)
  mudarPia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.pias.mudarNome(user, unidade, idDaRota(id), lerPelaPorta(PiaMudadaDto, dto));
  }

  /** A foto sobe antes, pela rota de mídia de sempre; aqui vem só o endereço dela. */
  @Post('pias/:id/foto')
  @HttpCode(200)
  fotoDaPia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.pias.porFoto(user, unidade, idDaRota(id), lerPelaPorta(FotoDaPiaDto, dto));
  }

  @Post('pias/:id/tirar')
  @HttpCode(200)
  tirarPia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.pias.tirar(user, unidade, idDaRota(id), lerPelaPorta(ComVersaoDto, dto));
  }

  @Get('cartaz.pdf')
  @Header('Cache-Control', 'no-store')
  async cartaz(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return emPdf(await this.equipe.cartaz(user, unidade, daLoja(q)));
  }

  // ─── A pasta do fiscal ───────────────────────────────────────────────────────

  @Get('pasta.pdf')
  @Header('Cache-Control', 'no-store')
  async aPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return emPdf(await this.pasta.montar(user, unidade, daLoja(q)));
  }

  // ─── As funções e os ajustes ─────────────────────────────────────────────────

  @Get('funcoes')
  @Header('Cache-Control', 'no-store')
  funcoes(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.ajustes.funcoes(user);
  }

  @Post('funcoes')
  @HttpCode(200)
  responderFuncoes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ajustes.responderFuncoes(user, lerPelaPorta(FuncoesDto, dto));
  }

  @Get('ajustes')
  @Header('Cache-Control', 'no-store')
  lerAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.ajustes.ler(user, unidade, daLoja(q));
  }

  @Post('ajustes')
  @HttpCode(200)
  mudarAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.ajustes.mudar(user, unidade, lerPelaPorta(AjustesDaLojaDto, dto));
  }
}
