import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query, StreamableFile, UploadedFile, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { ENVIO_DA_ADMISSAO } from '../admissao/arquivo-da-admissao';
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { ENVIO_DO_PAPEL_DO_FISCAL } from '../vencimentos/arquivo-do-papel';
import { AjustesDaFiscalizacaoService } from './ajustes.service';
import { CasosLeituraService } from './casos-leitura.service';
import {
  ComecarVisitaDto, CorrigirDto, CorrigirVisitaDto, DecisaoDto, FeitoDto, FiscalDto, ListarPapeisDto, MandarPapelDto, MostrarDto, NovosPontosDto, OrientouDto, PerguntaDto, ProtocoloDto, SaiuDto,
  SalvarAjustesDto, VersaoDto,
} from './dto/fiscalizacao.dto';
import { LiberarClienteDto, MudarPastaDto, PreparoDto, SaidaDto } from './dto/pasta.dto';
import { Enviada, FotosDaFiscalizacaoService } from './fotos.service';
import { PapeisParaMostrarService } from './mostrar.service';
import { PaginaEnviada, PapeisDoFiscalService } from './papeis.service';
import { PastaEnvioService } from './pasta-envio.service';
import { PastaService } from './pasta.service';
import { PontosDaLojaService } from './pontos.service';
import { RespostasDoFiscalService } from './respostas.service';
import { VisitasService } from './visitas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O freio das portas que recebem arquivo. */
const COM_ARQUIVO = { default: { ttl: 60000, limit: 20 } };

const baixar = (a: { bytes: Buffer; nome: string; mime: string }) => new StreamableFile(a.bytes, { type: a.mime, disposition: disposicaoDoArquivo(a.nome), length: a.bytes.length });

// Vencimentos › Fiscalização (fases QF1 e QF2; protótipo `mockups/regem-quando-o-fiscal-chega.html`, QF-1 a QF-14; mig 633). Só NUVEM: registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts`; no servidor da loja a rota nem existe. Desligada de fábrica (`FISCALIZACAO=1`): toda porta responde 409.
//
//  • O papel, o valor, a defesa, os nomes de quem responde e os ajustes são do presidente e do C&O (QF-11). A gerência manda a foto, vê as visitas da loja dela e dá
//    como feito o que a loja arruma: a resposta dela sai de consultas à parte, sem nenhum campo do papel.
//  • "O fiscal está aqui" é da gerência e do presidente: quem está na loja abre a visita, com o fiscal ao lado. Contrato e seguro nunca estão nos papéis para mostrar.
//  • Os corpos e as consultas são conferidos campo a campo (`dto/fiscalizacao.dto.ts`, com a tabela de quem manda o quê).
//  • Nada aqui assina, entrega defesa ou paga: a pessoa anota o que já fez.
//  • A pasta (QF3) sai por uma porta só, `POST casos/:id/pasta/saida`, e só para o advogado ou a contadora: com "enviar", o número e o PIN de aprovação. Ao fiscal, só uma
//    pessoa entrega; e mandar a pasta não para o prazo.
//  • Quem grava devolve só o número e a versão do caso; a tela relê a lista e a gaveta.
@Controller('fiscalizacao')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente', 'gerente')
export class FiscalizacaoController {
  constructor(
    private readonly leitura: CasosLeituraService,
    private readonly papeis: PapeisDoFiscalService,
    private readonly respostas: RespostasDoFiscalService,
    private readonly pontos: PontosDaLojaService,
    private readonly fotos: FotosDaFiscalizacaoService,
    private readonly ajustes: AjustesDaFiscalizacaoService,
    private readonly visitas: VisitasService,
    private readonly mostrar: PapeisParaMostrarService,
    private readonly pasta: PastaService,
    private readonly envio: PastaEnvioService,
  ) {}

  // A tela pergunta antes de mostrar a parte "Fiscalização" em Vencimentos.
  @Get('disponivel')
  disponivel(@CurrentUser() user: AuthUser) {
    return this.leitura.disponivel(user);
  }

  // ── os papéis ─────────────────────────────────────────────────────────────

  @Get('papeis')
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.leitura.listar(user, unidade, lerPelaPorta(ListarPapeisDto, q));
  }

  // "Guardar um papel", "Mandar um papel ao presidente" e "Sim, fotografar": as fotos das páginas, e o que a loja sabe dele.
  @Post('papeis')
  @HttpCode(200)
  @Throttle(COM_ARQUIVO)
  @UseInterceptors(...ENVIO_DO_PAPEL_DO_FISCAL)
  mandar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any, @UploadedFiles() fotos?: PaginaEnviada[]) {
    return this.papeis.mandar(user, unidade, lerPelaPorta(MandarPapelDto, corpo), fotos);
  }

  @Get('casos/:id')
  @Roles('presidente')
  abrir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.leitura.abrir(user, unidade, id);
  }

  @Get('casos/:id/arquivo')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  async arquivo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return baixar(await this.leitura.arquivo(user, unidade, id));
  }

  @Put('casos/:id')
  @Roles('presidente')
  corrigir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.papeis.editar(user, unidade, id, lerPelaPorta(CorrigirDto, corpo));
  }

  // Só com o leitor de documentos desligado: com ele, quem confere é a gaveta de "Guardar um papel".
  @Post('casos/:id/conferir')
  @HttpCode(200)
  @Roles('presidente')
  conferir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.papeis.conferir(user, unidade, id, lerPelaPorta(CorrigirDto, corpo));
  }

  @Post('casos/:id/descartar')
  @HttpCode(200)
  @Roles('presidente')
  descartar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.papeis.descartar(user, unidade, id, lerPelaPorta(VersaoDto, corpo).versao);
  }

  // ── a resposta e a decisão ────────────────────────────────────────────────

  @Post('casos/:id/protocolo')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(COM_ARQUIVO)
  @UseInterceptors(...ENVIO_DA_ADMISSAO)
  protocolo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any, @UploadedFile() arquivo?: Enviada) {
    return this.respostas.protocolo(user, unidade, id, lerPelaPorta(ProtocoloDto, corpo), arquivo);
  }

  @Post('casos/:id/decisao')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(COM_ARQUIVO)
  @UseInterceptors(...ENVIO_DA_ADMISSAO)
  decisao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any, @UploadedFile() arquivo?: Enviada) {
    return this.respostas.decisao(user, unidade, id, lerPelaPorta(DecisaoDto, corpo), arquivo);
  }

  @Post('casos/:id/desfazer')
  @HttpCode(200)
  @Roles('presidente')
  desfazer(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.respostas.desfazer(user, unidade, id, lerPelaPorta(VersaoDto, corpo).versao);
  }

  // ── a pasta para quem responde ────────────────────────────────────────────

  @Get('casos/:id/pasta')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  verPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.pasta.ver(user, unidade, id);
  }

  @Put('casos/:id/pasta')
  @Roles('presidente')
  mudarPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.pasta.mudar(user, unidade, id, lerPelaPorta(MudarPastaDto, corpo));
  }

  @Get('casos/:id/pasta/arquivo')
  @Roles('presidente')
  @Throttle(COM_ARQUIVO)
  @Header('Cache-Control', 'no-store')
  async baixarPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return baixar(await this.pasta.baixar(user, unidade, id));
  }

  @Get('casos/:id/pasta/papeis/:chave')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  gavetaDaPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('chave') chave: string) {
    return this.pasta.gaveta(user, unidade, id, chave);
  }

  // `peca`: só a foto de uma das notas.
  @Get('casos/:id/pasta/papeis/:chave/arquivo')
  @Roles('presidente')
  @Throttle(COM_ARQUIVO)
  @Header('Cache-Control', 'no-store')
  async papelDaPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('chave') chave: string, @Query('peca') peca?: string) {
    return baixar(await this.pasta.papel(user, unidade, id, chave, typeof peca === 'string' && peca ? peca : undefined));
  }

  @Get('casos/:id/pasta/envios/:envio')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  envioDaPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('envio') envio: string) {
    return this.pasta.envio(user, unidade, id, envio);
  }

  @Get('casos/:id/pasta/envios/:envio/arquivo')
  @Roles('presidente')
  @Throttle(COM_ARQUIVO)
  @Header('Cache-Control', 'no-store')
  async copiaDaPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('envio') envio: string) {
    return baixar(await this.pasta.copia(user, unidade, id, envio));
  }

  // O número do "enviar" e a frase secreta, ao abrir um dos dois diálogos com PIN.
  @Post('casos/:id/pasta/preparo')
  @HttpCode(200)
  @Roles('presidente')
  prepararPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.envio.preparo(user, unidade, id, lerPelaPorta(PreparoDto, corpo).para);
  }

  // A única porta por onde a pasta sai.
  @Post('casos/:id/pasta/saida')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(COM_ARQUIVO)
  saidaDaPasta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.envio.mandar(user, unidade, id, lerPelaPorta(SaidaDto, corpo));
  }

  @Post('casos/:id/pasta/cliente')
  @HttpCode(200)
  @Roles('presidente')
  liberarCliente(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.envio.liberarCliente(user, unidade, id, lerPelaPorta(LiberarClienteDto, corpo));
  }

  // ── o que a loja arruma ───────────────────────────────────────────────────

  @Post('casos/:id/pontos')
  @HttpCode(200)
  @Roles('presidente')
  novosPontos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.pontos.criar(user, unidade, id, lerPelaPorta(NovosPontosDto, corpo));
  }

  @Post('pontos/:id/feito')
  @HttpCode(200)
  @Throttle(COM_ARQUIVO)
  @UseInterceptors(...ENVIO_DA_ADMISSAO)
  feito(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any, @UploadedFile() arquivo?: Enviada) {
    return this.pontos.feito(user, unidade, id, lerPelaPorta(FeitoDto, corpo), arquivo);
  }

  @Post('pontos/:id/desfazer')
  @HttpCode(200)
  desfazerPonto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.pontos.desfazer(user, unidade, id);
  }

  @Post('pontos/:id/tirar')
  @HttpCode(200)
  @Roles('presidente')
  tirarPonto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.pontos.tirar(user, unidade, id);
  }

  @Get('fotos/:id')
  @Header('Cache-Control', 'no-store')
  async foto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return baixar(await this.fotos.abrir(user, unidade, id));
  }

  // ── "O fiscal está aqui" ──────────────────────────────────────────────────

  @Get('visitas')
  verVisitas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.visitas.ver(user, unidade);
  }

  @Get('mostrar')
  paraMostrar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.mostrar.listar(user, unidade, lerPelaPorta(MostrarDto, q));
  }

  @Post('visitas')
  @HttpCode(200)
  comecarVisita(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any) {
    return this.visitas.comecar(user, unidade, lerPelaPorta(ComecarVisitaDto, corpo));
  }

  @Put('visitas/:id')
  corrigirVisita(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.visitas.corrigir(user, unidade, id, lerPelaPorta(CorrigirVisitaDto, corpo));
  }

  @Post('visitas/:id/fiscal')
  @HttpCode(200)
  quemEOFiscal(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.visitas.fiscal(user, unidade, id, lerPelaPorta(FiscalDto, corpo));
  }

  @Post('visitas/:id/perguntas')
  @HttpCode(200)
  pergunta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.visitas.pergunta(user, unidade, id, lerPelaPorta(PerguntaDto, corpo));
  }

  @Post('visitas/:id/fotos')
  @HttpCode(200)
  @Throttle(COM_ARQUIVO)
  @UseInterceptors(...ENVIO_DA_ADMISSAO)
  fotoDaVisita(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @UploadedFile() arquivo?: Enviada) {
    return this.visitas.foto(user, unidade, id, arquivo);
  }

  @Post('visitas/:id/saiu')
  @HttpCode(200)
  saiu(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.visitas.saiu(user, unidade, id, lerPelaPorta(SaiuDto, corpo));
  }

  // "Não deixou papel". Com papel, é o "Sim, fotografar", que entra por POST /papeis com a visita.
  @Post('visitas/:id/orientou')
  @HttpCode(200)
  orientou(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.visitas.orientou(user, unidade, id, lerPelaPorta(OrientouDto, corpo));
  }

  @Post('visitas/:id/engano')
  @HttpCode(200)
  engano(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.visitas.engano(user, unidade, id, lerPelaPorta(VersaoDto, corpo).versao);
  }

  // ── os ajustes ────────────────────────────────────────────────────────────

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
