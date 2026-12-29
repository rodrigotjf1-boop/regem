import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { MandarDto } from '../compras-prontas/dto/envio.dto';
import { AjustesDaNuvemService } from './ajustes/ajustes-da-nuvem.service';
import { ConsertosService } from './consertos/consertos.service';
import {
  AjustesDaNuvemDto,
  CasoDeQuemDto,
  CasoMudadoDto,
  CasoNovoDto,
  ComVersao,
  ConsertoDto,
  DecisaoDto,
  DeQueOrcamentoDto,
  DesfazerAnotacaoDto,
  DesfazerPassoDto,
  EscolherDto,
  idDaRota,
  lerPelaPorta,
  LojaDto,
  OrcamentoNovoDto,
  PassoDto,
  PrecoDeUmNovoDto,
  PreviaDoOrcamentoDto,
  ProcurarEmpresaDto,
  QuedaRespondidaDto,
  ResolverEnvioDto,
  RespostaDaEmpresaDto,
  semCampos,
} from './dto/manutencao-nuvem.dto';
import { CasosService } from './luz/casos.service';
import { OrcamentosEnvioService } from './orcamentos/orcamentos-envio.service';
import { OrcamentosService } from './orcamentos/orcamentos.service';
import { PedeService } from './pede/pede.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MANUTENÇÃO QUE É SÓ DA NUVEM (fases M2 e M3; protótipo `mockups/regem-manutencao-preventiva.html`; mig 641): quanto cada aparelho já custou
// e a conta "consertar ou trocar?", os orçamentos lado a lado e "Queimou com a luz". A agenda, os aparelhos e o "já foi feito" continuam em
// `/manutencao`, nos dois lados do sync, com as mesmas respostas; a tela junta os dois pelo id. No servidor da loja estas rotas nem existem.
//
//  • Entra quem tem a permissão "manutencao". O valor em reais é do presidente (e do gerente, com o ajuste da loja e a permissão): quem não vê
//    não recebe o campo, nem a porcentagem.
//  • Nada aqui contrata, paga, diz para trocar o aparelho nem fala com a distribuidora: quem decide e quem pede é uma pessoa.
//  • O corpo e a consulta são lidos campo a campo (V100, V158): a tabela está em `dto/manutencao-nuvem.dto.ts`.
@Controller('manutencao-nuvem')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('manutencao')
export class ManutencaoNuvemController {
  constructor(
    private readonly consertos: ConsertosService,
    private readonly orcamentos: OrcamentosService,
    private readonly envio: OrcamentosEnvioService,
    private readonly casos: CasosService,
    private readonly pedem: PedeService,
    private readonly ajustes: AjustesDaNuvemService,
  ) {}

  // Tarefas › Manutenção › Agenda: o que a queda de luz, os orçamentos e a conta acrescentam a "O que pede você".
  @Get('pede')
  pede(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.pedem.lista(user, unidade);
  }

  // ───────────────────────────────────────────── o que cada aparelho já custou ─────────────────

  // Tarefas › Manutenção › Aparelhos.
  @Get('consertos')
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.consertos.lista(user, unidade);
  }

  @Get('consertos/:id')
  ficha(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.consertos.ficha(user, unidade, idDaRota(id));
  }

  @Post('consertos/:id/conserto')
  @HttpCode(200)
  async anotarConserto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.consertos.conserto(user, unidade, idDaRota(id), await lerPelaPorta(ConsertoDto, dto));
  }

  @Post('consertos/:id/preco-de-um-novo')
  @HttpCode(200)
  async precoDeUmNovo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.consertos.precoDeUmNovo(user, unidade, idDaRota(id), await lerPelaPorta(PrecoDeUmNovoDto, dto));
  }

  @Post('consertos/:id/decisao')
  @HttpCode(200)
  async decidir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.consertos.decisao(user, unidade, idDaRota(id), await lerPelaPorta(DecisaoDto, dto));
  }

  @Post('consertos/:id/desfazer')
  @HttpCode(200)
  async desfazerAnotacao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.consertos.desfazer(user, unidade, idDaRota(id), await lerPelaPorta(DesfazerAnotacaoDto, dto));
  }

  // ───────────────────────────────────────────── os orçamentos ──────────────────────────────────

  // As rotas de nome fixo vêm antes da que tem o id.
  @Get('orcamentos/novo')
  async novoOrcamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.orcamentos.novo(user, unidade, await lerPelaPorta(DeQueOrcamentoDto, q));
  }

  @Get('orcamentos/empresas')
  async empresas(@CurrentUser() user: AuthUser, @Query() q: any) {
    return this.orcamentos.empresas(user, await lerPelaPorta(ProcurarEmpresaDto, q));
  }

  /** Que PIN o diálogo de mandar pede a esta pessoa, com a frase secreta dela. Vale para quem não mexe nas compras. */
  @Get('orcamentos/pin')
  @Roles('presidente', 'gerente')
  pinDoOrcamento(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.envio.pagina(user);
  }

  @Get('orcamentos/do-servico/:id')
  orcamentoDoServico(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.orcamentos.doServico(user, unidade, idDaRota(id));
  }

  @Get('orcamentos/:id')
  verOrcamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.orcamentos.ver(user, unidade, idDaRota(id));
  }

  @Post('orcamentos')
  @HttpCode(200)
  async pedirOrcamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.orcamentos.pedir(user, unidade, await lerPelaPorta(OrcamentoNovoDto, dto));
  }

  // O diálogo de mandar: nada sai daqui, e cada mensagem ganha o número que a pessoa vai digitar.
  @Post('orcamentos/:id/previa')
  @HttpCode(200)
  async previaDoOrcamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.envio.previa(user, unidade, idDaRota(id), (await lerPelaPorta(PreviaDoOrcamentoDto, dto)).empresas);
  }

  @Post('orcamentos/:id/mandar')
  @HttpCode(200)
  async mandarOrcamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.envio.mandar(user, unidade, idDaRota(id), await lerPelaPorta(MandarDto, dto));
  }

  @Post('orcamentos/:id/resolver')
  @HttpCode(200)
  async resolverEnvio(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.envio.resolver(user, unidade, idDaRota(id), await lerPelaPorta(ResolverEnvioDto, dto));
  }

  @Post('orcamentos/:id/resposta')
  @HttpCode(200)
  async anotarResposta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.orcamentos.resposta(user, unidade, idDaRota(id), await lerPelaPorta(RespostaDaEmpresaDto, dto));
  }

  @Post('orcamentos/:id/escolher')
  @HttpCode(200)
  async escolher(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.orcamentos.escolher(user, unidade, idDaRota(id), await lerPelaPorta(EscolherDto, dto));
  }

  @Post('orcamentos/:id/encerrar')
  @HttpCode(200)
  async encerrarOrcamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.orcamentos.encerrar(user, unidade, idDaRota(id), (await lerPelaPorta(ComVersao, dto)).versao);
  }

  // ───────────────────────────────────────────── queimou com a luz ───────────────────────────────

  // Tarefas › Manutenção › Queimou com a luz: as perguntas que esperam resposta e os casos.
  @Get('luz')
  luz(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.casos.lista(user, unidade);
  }

  // A rota de nome fixo vem antes da que tem o id.
  @Get('luz/novo')
  async casoNovo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.casos.novo(user, unidade, (await lerPelaPorta(CasoDeQuemDto, q)).aparelhoId);
  }

  @Post('luz/quedas/:id/resposta')
  @HttpCode(200)
  async responderDaQueda(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.casos.responder(user, unidade, idDaRota(id), await lerPelaPorta(QuedaRespondidaDto, dto));
  }

  @Post('luz/casos')
  @HttpCode(200)
  async abrirCaso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.casos.abrir(user, unidade, await lerPelaPorta(CasoNovoDto, dto));
  }

  @Get('luz/casos/:id')
  verCaso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.casos.ver(user, unidade, idDaRota(id));
  }

  @Put('luz/casos/:id')
  async mudarCaso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.casos.mudar(user, unidade, idDaRota(id), await lerPelaPorta(CasoMudadoDto, dto));
  }

  @Post('luz/casos/:id/passo')
  @HttpCode(200)
  async anotarPasso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.casos.passo(user, unidade, idDaRota(id), await lerPelaPorta(PassoDto, dto));
  }

  @Post('luz/casos/:id/desfazer')
  @HttpCode(200)
  async desfazerPasso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.casos.desfazer(user, unidade, idDaRota(id), await lerPelaPorta(DesfazerPassoDto, dto));
  }

  // ───────────────────────────────────────────── os ajustes ─────────────────────────────────

  // Configurações › Manutenção, os que são só da nuvem.
  @Get('ajustes')
  @Roles('presidente')
  async lerAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.ajustes.ler(user, unidade, await lerPelaPorta(LojaDto, q));
  }

  @Put('ajustes')
  @Roles('presidente')
  async mudarAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.ajustes.mudar(user, unidade, await lerPelaPorta(AjustesDaNuvemDto, dto));
  }
}
