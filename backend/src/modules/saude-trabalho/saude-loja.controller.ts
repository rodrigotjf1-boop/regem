import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { ENVIO_DO_PAPEL } from '../vencimentos/arquivo-do-papel';
import { SaudeAcoesService } from './saude-acoes.service';
import { SaudeCamaraService } from './saude-camara.service';
import { SaudeLojaService } from './saude-loja.service';
import { SaudeMuralService } from './saude-mural.service';
import { SaudeNomeacaoService } from './saude-nomeacao.service';
import { SaudePinService } from './saude-pin.service';
import { SaudeProgramaService } from './saude-programa.service';
import { SaudeTarefasService } from './saude-tarefas.service';
import { SaudeTextosService } from './saude-textos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PARTE "LOJA" de Pessoas › Saúde e segurança (fase SS2; protótipo `mockups/regem-saude-e-seguranca.html`; mig 642). As mesmas regras do
// `saude-trabalho.controller.ts`: só nuvem, 409 `SAUDE_INDISPONIVEL` sem a chave, o presidente em todas as lojas e o gerente só na dele, e o
// corpo conferido campo a campo pela porta (`dto/loja.dto.ts`).
@Controller('saude-trabalho/loja')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('ponto_gerencial')
@Roles('presidente', 'gerente')
export class SaudeLojaController {
  constructor(
    private readonly loja: SaudeLojaService,
    private readonly programas: SaudeProgramaService,
    private readonly acoes: SaudeAcoesService,
    private readonly nomeacoes: SaudeNomeacaoService,
    private readonly pin: SaudePinService,
    private readonly tarefas: SaudeTarefasService,
    private readonly mural: SaudeMuralService,
    private readonly camara: SaudeCamaraService,
    private readonly textos: SaudeTextosService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  ver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.loja.ver(user, unidade, q);
  }

  /** Que PIN a pessoa digita, com a frase secreta dela. */
  @Get('pin')
  @Header('Cache-Control', 'no-store')
  oPin(@CurrentUser() user: AuthUser) {
    return this.pin.pagina(user);
  }

  // ─── A pessoa da prevenção ───────────────────────────────────────────────

  @Post(':loja/nomeacao')
  @HttpCode(200)
  nomear(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Body() dto: any) {
    return this.nomeacoes.nomear(user, unidade, loja, dto);
  }

  @Post(':loja/nomeacao/:id/treino')
  @HttpCode(200)
  treinoDaPrevencao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Param('id') id: string, @Body() dto: any) {
    return this.nomeacoes.treino(user, unidade, loja, id, dto);
  }

  @Post(':loja/nomeacao/:id/desfazer')
  @HttpCode(200)
  desfazerNomeacao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Param('id') id: string, @Body() dto: any) {
    return this.nomeacoes.desfazer(user, unidade, loja, id, dto);
  }

  // ─── As tarefas da loja, o mural, a câmara fria e o texto segurado ───────

  @Post(':loja/saida/foto')
  @HttpCode(200)
  pedirFoto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Body() dto: any) {
    return this.tarefas.pedirFoto(user, unidade, loja, dto);
  }

  @Post(':loja/saida/todo-dia')
  @HttpCode(200)
  saidaTodoDia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Body() dto: any) {
    return this.tarefas.todoDia(user, unidade, loja, dto);
  }

  @Post(':loja/vistoria')
  @HttpCode(200)
  vistoria(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Body() dto: any) {
    return this.tarefas.vistoria(user, unidade, loja, dto);
  }

  @Post(':loja/mural')
  @HttpCode(200)
  publicarNoMural(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Body() dto: any) {
    return this.mural.publicar(user, unidade, loja, dto);
  }

  @Post(':loja/mural/:id/lembrar')
  @HttpCode(200)
  lembrarDoMural(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Param('id') id: string, @Body() dto: any) {
    return this.mural.lembrar(user, unidade, loja, id, dto);
  }

  @Post(':loja/camara')
  @HttpCode(200)
  entraram(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Body() dto: any) {
    return this.camara.entraram(user, unidade, loja, dto);
  }

  @Post(':loja/camara/:id/sairam')
  @HttpCode(200)
  sairam(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Param('id') id: string, @Body() dto: any) {
    return this.camara.sairam(user, unidade, loja, id, dto);
  }

  @Post(':loja/textos/:id')
  @HttpCode(200)
  decidirTexto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Param('id') id: string, @Body() dto: any) {
    return this.textos.decidir(user, unidade, loja, id, dto);
  }

  // ─── O programa de riscos ────────────────────────────────────────────────

  @Post(':loja/programa')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DO_PAPEL)
  programa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Body() dto: any, @UploadedFile() arquivo?: { buffer: Buffer }) {
    return this.programas.revisto(user, unidade, loja, dto, arquivo);
  }

  @Post(':loja/programa/:id/desfazer')
  @HttpCode(200)
  desfazerPrograma(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Param('id') id: string, @Body() dto: any) {
    return this.programas.desfazer(user, unidade, loja, id, dto);
  }

  // ─── As ações ────────────────────────────────────────────────────────────

  @Post(':loja/acoes')
  @HttpCode(200)
  acao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Body() dto: any) {
    return this.acoes.criar(user, unidade, loja, dto);
  }

  @Post(':loja/acoes/:id/feita')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DO_PAPEL)
  acaoFeita(
    @CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Param('id') id: string, @Body() dto: any, @UploadedFile() arquivo?: { buffer: Buffer },
  ) {
    return this.acoes.feita(user, unidade, loja, id, dto, arquivo);
  }

  @Post(':loja/acoes/:id/desfazer')
  @HttpCode(200)
  tirarAcao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Param('id') id: string, @Body() dto: any) {
    return this.acoes.desfazer(user, unidade, loja, id, dto);
  }

  @Get(':loja/fotos/:foto')
  @Header('Cache-Control', 'no-store')
  async foto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('loja') loja: string, @Param('foto') foto: string, @Res({ passthrough: true }) res: any) {
    const f = await this.acoes.verFoto(user, unidade, loja, foto);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(f.bytes, { type: f.mime, disposition: disposicaoDoArquivo(f.nome), length: f.bytes.length });
  }
}
