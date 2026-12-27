import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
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
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { AjustesDosDadosService } from './ajustes.service';
import { ApagarService } from './apagar.service';
import { CopiaService } from './copia.service';
import {
  ApagarDadosDto, AvisarDoCashbackDto, BuscarEquipeDto, ConferirCodigoDto, DocumentoVistoDto, EntregarCopiaDto, EntregarGravacaoDto, FecharPedidoDto, LigarCadastroDto, ListarPedidosDto,
  NovoPedidoDto, SalvarAjustesDto, SepareiDto, VersaoDoPedidoDto,
} from './dto/dados-da-loja.dto';
import { GravacaoService } from './gravacao.service';
import { PapeisService, type Papel } from './papeis.service';
import { PedidosLeituraService } from './pedidos-leitura.service';
import { PedidosService } from './pedidos.service';
import { PinDosDadosService } from './pin-dos-dados.service';
import { QuemEService } from './quem-e.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O freio da porta que pede o PIN; quem conta as tentativas erradas é o banco (`pin-dos-dados.service.ts`). */
const COM_PIN = { default: { ttl: 60000, limit: 10 } };

const baixar = (p: Papel) => new StreamableFile(p.bytes, { type: p.mime, disposition: disposicaoDoArquivo(p.nome), length: p.bytes.length });

// Configurações › Dados e câmeras (fase CD1; protótipo `mockups/regem-dados-da-loja.html`, CD-1 a CD-14; mig 624). Só NUVEM: registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts`; no servidor da loja a rota nem existe.
//
//  • O presidente e a diretoria (C&O) veem e fazem tudo. A gerência recebe só a parte dela (chamar a pessoa, ver o documento, separar o
//    trecho), sem a lista dos dados: a régua é do serviço (`recorteDe`), e a resposta nem leva os campos.
//  • Os corpos e as consultas são conferidos campo a campo (`dto/dados-da-loja.dto.ts`, com a tabela de quem manda o quê).
//  • Nada aqui apaga nem entrega sozinho: apagar, entregar a cópia e entregar a gravação pedem o PIN de aprovação.
//  • Quem grava devolve só o número e a versão do pedido; a tela relê a lista e a gaveta.
@Controller('dados-da-loja')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente', 'gerente')
export class DadosDaLojaController {
  constructor(
    private readonly leitura: PedidosLeituraService,
    private readonly pedidos: PedidosService,
    private readonly quemE: QuemEService,
    private readonly apagarDados: ApagarService,
    private readonly copia: CopiaService,
    private readonly gravacao: GravacaoService,
    private readonly papeis: PapeisService,
    private readonly ajustes: AjustesDosDadosService,
    private readonly pin: PinDosDadosService,
  ) {}

  // ── ler ─────────────────────────────────────────────────────────────────────────────────────────

  @Get('pedidos')
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.leitura.listar(user, unidade, lerPelaPorta(ListarPedidosDto, q));
  }

  @Get('pedidos/:id')
  @Roles('presidente')
  abrir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.leitura.abrir(user, unidade, id);
  }

  // "Não receber promoção" já valeu na hora (o SAIR): a gaveta dele só conta o que foi feito.
  @Get('saidas/:id')
  @Roles('presidente')
  abrirSaida(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.leitura.abrirSaida(user, id);
  }

  // O mesmo pedido, na faixa de Atendimento, com o mesmo prazo.
  @Get('no-atendimento')
  noAtendimento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.leitura.noAtendimento(user, unidade);
  }

  // Quem trabalha ou trabalhou na loja, para o "Alguém pediu" e o "Achar o cadastro".
  @Get('equipe')
  equipe(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.leitura.equipe(user, unidade, lerPelaPorta(BuscarEquipeDto, q).busca);
  }

  // Que PIN a pessoa digita aqui, com a frase secreta dela (ou como criar o PIN). Nunca o PIN.
  @Get('pin')
  @Roles('presidente')
  comoPedirOPin(@CurrentUser() user: AuthUser) {
    return this.pin.pagina(user);
  }

  // ── o pedido ──────────────────────────────────────────────────────────────────────────────────────

  @Post('pedidos')
  @HttpCode(200)
  criar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any) {
    return this.pedidos.criar(user, unidade, lerPelaPorta(NovoPedidoDto, corpo));
  }

  @Post('pedidos/:id/cadastro')
  @HttpCode(200)
  ligar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.pedidos.ligar(user, unidade, id, lerPelaPorta(LigarCadastroDto, corpo));
  }

  @Post('pedidos/:id/fechar')
  @HttpCode(200)
  @Roles('presidente')
  fechar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.pedidos.fechar(user, unidade, id, lerPelaPorta(FecharPedidoDto, corpo));
  }

  // ── quem é a pessoa ─────────────────────────────────────────────────────────────────────────────────

  // Cada código é uma mensagem ao telefone do cadastro: o freio da porta vem antes do que o serviço conta por pedido.
  @Post('pedidos/:id/codigo')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 6 } })
  mandarOCodigo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.quemE.mandar(user, unidade, id, lerPelaPorta(VersaoDoPedidoDto, corpo).versao);
  }

  @Post('pedidos/:id/conferir-codigo')
  @HttpCode(200)
  @Throttle(COM_PIN)
  conferirOCodigo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.quemE.conferir(user, unidade, id, lerPelaPorta(ConferirCodigoDto, corpo).codigo);
  }

  @Post('pedidos/:id/documento')
  @HttpCode(200)
  documento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.pedidos.documento(user, unidade, id, lerPelaPorta(DocumentoVistoDto, corpo));
  }

  // ── a gravação da câmera ──────────────────────────────────────────────────────────────────────────────

  @Post('pedidos/:id/separei')
  @HttpCode(200)
  separei(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.pedidos.separei(user, unidade, id, lerPelaPorta(SepareiDto, corpo));
  }

  @Post('pedidos/:id/lembrar')
  @HttpCode(200)
  @Roles('presidente')
  lembrar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.pedidos.lembrar(user, unidade, id, lerPelaPorta(VersaoDoPedidoDto, corpo).versao);
  }

  // Multipart: os campos e, se houver, a foto do pedido assinado (campo `arquivo`, até 5 MB). O vídeo nunca passa por aqui.
  @Post('pedidos/:id/entregar-gravacao')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(COM_PIN)
  @UseInterceptors(...ENVIO_DA_ADMISSAO)
  entregarAGravacao(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('id') id: string,
    @Body() corpo: any,
    @UploadedFile() arquivo?: { buffer?: Buffer },
  ) {
    return this.gravacao.entregar(user, unidade, id, lerPelaPorta(EntregarGravacaoDto, corpo), arquivo);
  }

  @Get('pedidos/:id/pedido-assinado')
  @Header('Cache-Control', 'no-store')
  @Roles('presidente')
  async pedidoAssinado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return baixar(await this.papeis.pedidoAssinado(user, unidade, id));
  }

  // ── apagar e entregar a cópia ───────────────────────────────────────────────────────────────────────────

  @Post('pedidos/:id/cashback')
  @HttpCode(200)
  @Roles('presidente')
  avisarDoCashback(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.apagarDados.avisarDoCashback(user, unidade, id, lerPelaPorta(AvisarDoCashbackDto, corpo));
  }

  @Post('pedidos/:id/apagar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(COM_PIN)
  apagar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.apagarDados.apagar(user, unidade, id, lerPelaPorta(ApagarDadosDto, corpo));
  }

  @Post('pedidos/:id/copia')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles('presidente')
  @Throttle(COM_PIN)
  entregarACopia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.copia.entregar(user, unidade, id, lerPelaPorta(EntregarCopiaDto, corpo));
  }

  // A cópia para imprimir na loja, por 24 horas. A do link só abre com o código, na página da pessoa.
  @Get('pedidos/:id/copia')
  @Header('Cache-Control', 'no-store')
  @Roles('presidente')
  async copiaImpressa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return baixar(await this.papeis.impressa(user, unidade, id));
  }

  @Get('pedidos/:id/prova')
  @Header('Cache-Control', 'no-store')
  @Roles('presidente')
  async prova(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return baixar(await this.papeis.prova(user, unidade, id));
  }

  // ── ajustes ─────────────────────────────────────────────────────────────────────────────────────

  @Get('ajustes')
  @Roles('presidente')
  verAjustes(@CurrentUser() user: AuthUser) {
    return this.ajustes.ver(user);
  }

  @Put('ajustes')
  @Roles('presidente')
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() corpo: any) {
    return this.ajustes.salvar(user, lerPelaPorta(SalvarAjustesDto, corpo));
  }
}
