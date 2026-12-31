import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { ENVIO_DO_PAPEL } from '../vencimentos/arquivo-do-papel';
import type { ArquivoEnviado } from '../vencimentos/vencimentos.service';
import { ContratosAjustesService } from './contratos-ajustes.service';
import { ContratosGravacaoService } from './contratos-gravacao.service';
import { ContratosPastaService } from './contratos-pasta.service';
import { ContratosPinService } from './contratos-pin.service';
import { ContratosRecadosService } from './contratos-recados.service';
import { ContratosDaLojaService } from './contratos.service';
import { RespostaDto } from './dto/contratos-da-loja.dto';

/** Mandar arquivo: cabe quem fotografa o contrato folha a folha; um laço, não. */
const COM_ARQUIVO = { default: { ttl: 60000, limit: 20 } };

// Vencimentos › Contratos (protótipo `mockups/regem-caixa-e-contratos.html`, CX-10 a CX-14; mig 660). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do
// `app.module.ts`, e no servidor da loja a rota nem existe.
//
//  • O gerente vê e anota só o que é da loja dele e não tem valor: a internet, os serviços e o que é emprestado. O aluguel, o seguro, a marca, a
//    exclusividade e todo valor são do presidente (`contratos.regras.ts` › `gerenteVeOContrato`): o que não é dele responde 404, como o que não existe.
//  • Os corpos são conferidos campo a campo (`dto/contratos-da-loja.dto.ts`, com a tabela de quem manda o quê).
//  • Com `CONTRATOS_DA_LOJA` desligada, `GET /` responde `{ ligada: false }` e o resto recusa com 409: Vencimentos fica como sempre.
//  • O recado pede; quem responde é a empresa. Ele só sai com "enviar" e o número, pelo envio numerado das compras (`contratos-recados.service.ts`).
//  • A pasta do advogado leva só o que é do contrato (`pasta.itens.ts`), e vai com "enviar", o número e o PIN. Sem o envio ligado, ela se baixa.
//  • NENHUMA rota daqui assina, renova, contrata, cancela ou paga (`contratos-nada-contrata.spec.ts`).
@Controller('contratos-da-loja')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente', 'gerente')
export class ContratosDaLojaController {
  constructor(
    private readonly contratos: ContratosDaLojaService,
    private readonly gravacao: ContratosGravacaoService,
    private readonly ajustes: ContratosAjustesService,
    private readonly recados: ContratosRecadosService,
    private readonly pin: ContratosPinService,
    private readonly pasta: ContratosPastaService,
  ) {}

  @Get()
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.contratos.listar(user, unidade);
  }

  @Get('opcoes')
  @Roles('presidente')
  opcoes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.contratos.opcoes(user, unidade);
  }

  @Get('encerrados')
  encerrados(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.contratos.encerrados(user, unidade);
  }

  @Get('ajustes')
  @Roles('presidente')
  verAjustes(@CurrentUser() user: AuthUser) {
    return this.ajustes.ler(user);
  }

  @Put('ajustes')
  @Roles('presidente')
  mudarAjustes(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.ajustes.mudar(user, corpo);
  }

  // ── os recados: o texto fica pronto, e só sai com "enviar" e o número ────────────────

  /** O PIN de aprovação de quem olha, para o recado que o pede. */
  @Get('pin')
  verPin(@CurrentUser() user: AuthUser) {
    return this.pin.pagina(user);
  }

  /** A compra que o caixa dos próximos dias sugere entregar outro dia. */
  @Post('recados/compra')
  @HttpCode(200)
  @Roles('presidente')
  recadoDaCompra(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.recados.abrirDaCompra(user, corpo);
  }

  @Post('recados/mandar')
  @HttpCode(200)
  @Throttle(COM_ARQUIVO)
  mandarRecado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.recados.mandar(user, unidade, corpo);
  }

  @Post('recados/:envioId/resolver')
  @HttpCode(200)
  resolverRecado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('envioId') envioId: string, @Body() corpo: unknown) {
    return this.recados.resolver(user, unidade, envioId, corpo);
  }

  @Post('recados/:envioId/resposta')
  @HttpCode(200)
  respostaDoRecado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('envioId') envioId: string, @Body() corpo: unknown) {
    return this.recados.responderam(user, unidade, envioId, corpo);
  }

  /** O texto de agora, com quem recebe e por onde. Nada sai. */
  @Post(':id/recado/:qual')
  @HttpCode(200)
  abrirRecado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('qual') qual: string) {
    return this.recados.abrir(user, unidade, id, qual);
  }

  // ── a pasta do advogado ──────────────────────────────────────────────────────────────

  /** O que pode ir, o que vai escrito e quem recebe. Nada sai. */
  @Get(':id/pasta')
  @Roles('presidente')
  verPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.pasta.abrir(user, unidade, id);
  }

  @Post(':id/pasta/arquivo')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(COM_ARQUIVO)
  @Header('Cache-Control', 'no-store')
  async baixarPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    const a = await this.pasta.baixar(user, unidade, id, corpo);
    return new StreamableFile(a.bytes, { type: a.mime, disposition: disposicaoDoArquivo(a.nome), length: a.bytes.length });
  }

  @Post(':id/pasta/mandar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(COM_ARQUIVO)
  mandarPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.pasta.mandar(user, unidade, id, corpo);
  }

  @Post(':id/pasta/:pastaId/lembrar')
  @HttpCode(200)
  @Roles('presidente')
  lembrarPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('pastaId') pastaId: string) {
    return this.pasta.lembrar(user, unidade, id, pastaId);
  }

  @Post(':id/pasta/:pastaId/parar')
  @HttpCode(200)
  @Roles('presidente')
  pararPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('pastaId') pastaId: string) {
    return this.pasta.parar(user, unidade, id, pastaId);
  }

  @Get(':id')
  detalhe(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.contratos.detalhe(user, unidade, id);
  }

  // ── guardar, mudar e o papel ─────────────────────────────────────────────────────────

  @Post()
  @HttpCode(200)
  @Roles('presidente')
  guardar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.gravacao.guardar(user, unidade, corpo);
  }

  @Put(':id')
  @Roles('presidente')
  mudar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.gravacao.mudarDados(user, unidade, id, corpo);
  }

  @Post(':id/papel')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(COM_ARQUIVO)
  @UseInterceptors(...ENVIO_DO_PAPEL)
  papel(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown, @UploadedFile() arquivo?: ArquivoEnviado) {
    return this.gravacao.ligarPapel(user, unidade, id, corpo, arquivo);
  }

  // ── as datas ─────────────────────────────────────────────────────────────────────────

  @Post(':id/conferir')
  @HttpCode(200)
  @Roles('presidente')
  conferir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.gravacao.conferir(user, unidade, id, corpo);
  }

  @Post(':id/data')
  @HttpCode(200)
  @Roles('presidente')
  data(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.gravacao.corrigirData(user, unidade, id, corpo);
  }

  @Post(':id/lembrete')
  @HttpCode(200)
  @Roles('presidente')
  lembrete(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.gravacao.lembrar(user, unidade, id, corpo);
  }

  @Post(':id/certificado')
  @HttpCode(200)
  @Roles('presidente')
  certificado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.gravacao.certificado(user, unidade, id, corpo);
  }

  // ── o boleto do reajuste ─────────────────────────────────────────────────────────────

  @Post(':id/reajuste')
  @HttpCode(200)
  @Roles('presidente')
  reajuste(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.gravacao.conferirBoleto(user, unidade, id, corpo);
  }

  @Post(':id/reajuste/:reajusteId/desfazer')
  @HttpCode(200)
  @Roles('presidente')
  desfazerReajuste(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('reajusteId') reajusteId: string, @Body() corpo: unknown) {
    return this.gravacao.desfazerBoleto(user, unidade, id, reajusteId, corpo);
  }

  // ── a proposta ───────────────────────────────────────────────────────────────────────

  @Get(':id/vendas-por-aplicativo')
  @Roles('presidente')
  vendas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.contratos.vendasPorAplicativo(user, unidade, id);
  }

  @Post(':id/exclusividade')
  @HttpCode(200)
  @Roles('presidente')
  exclusividade(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.gravacao.fazerConta(user, unidade, id, corpo);
  }

  /** Só o texto: quem responde no Portal é a pessoa. */
  @Get(':id/resposta')
  @Roles('presidente')
  resposta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() consulta: unknown) {
    return this.contratos.resposta(user, unidade, id, lerPelaPorta(RespostaDto, consulta).qual);
  }

  // ── as quedas da internet: o gerente também anota ────────────────────────────────────

  @Post(':id/quedas')
  @HttpCode(200)
  anotarQueda(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.gravacao.anotarQueda(user, unidade, id, corpo);
  }

  @Post(':id/quedas/:quedaId/tirar')
  @HttpCode(200)
  tirarQueda(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('quedaId') quedaId: string) {
    return this.gravacao.tirarQueda(user, unidade, id, quedaId);
  }

  // ── acabou, voltou ───────────────────────────────────────────────────────────────────

  @Post(':id/encerrar')
  @HttpCode(200)
  @Roles('presidente')
  encerrar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.gravacao.encerrar(user, unidade, id, corpo);
  }

  @Post(':id/voltar')
  @HttpCode(200)
  @Roles('presidente')
  voltar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.gravacao.voltar(user, unidade, id, corpo);
  }
}
