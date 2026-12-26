import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import type { UploadedFileLike } from '../midia/midia.service';
import { AgendaLeituraService } from './agenda-leitura.service';
import { AgendaObrigacoesService } from './agenda-obrigacoes.service';
import { ENVIO_DO_ARQUIVO } from './arquivo-da-agenda';
import { ArquivosDaAgendaService } from './arquivos-da-agenda.service';
import { CaixaDaAgendaService } from './caixa-da-agenda.service';
import { ContaDaJanelaService } from './conta-da-janela.service';
import { ContadorDaAgendaService } from './contador-da-agenda.service';
import { GuiasDaAgendaService } from './guias.service';
import { PedidoAoPresidenteService } from './pedido-ao-presidente.service';
import { PerguntaAoContadorService } from './pergunta-ao-contador.service';

/** O freio das portas que pedem o PIN; quem conta as tentativas erradas é o banco (`contas-a-pagar/pin-das-contas.service.ts`). */
const COM_PIN = { default: { ttl: 60000, limit: 10 } };

// Financeiro › Impostos e obrigações (protótipo `mockups/regem-agenda-obrigacoes.html`, AO-1 a AO-16; mig 620). Só NUVEM (AO-16):
// registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e no servidor da loja a rota nem existe.
//
//  • O gerente só lê, com a permissão "financeiro", e só o salário, o 13º e a taxa da loja dele (AO-15; a régua é da `BaseDaAgenda`); do que vê,
//    ele pode pedir que o presidente olhe. Tudo o mais é do presidente: o `@Roles` do método, e o serviço confere de novo.
//  • Os corpos e a consulta são conferidos campo a campo (`dto/agenda-obrigacoes.dto.ts`, com a tabela de quem manda o quê).
//  • Com `AGENDA_OBRIGACOES` desligada, a lista responde `{ ligada: false }` e o resto recusa com 409.
//  • NENHUMA rota daqui paga, transmite declaração ou abre mensagem do governo: a baixa e o recibo registram o que já foi feito, e a guia vira
//    uma conta em Contas a pagar (`nada-paga-nem-transmite.spec.ts`).
@Controller('agenda-obrigacoes')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
@RequirePerm('financeiro')
export class AgendaObrigacoesController {
  constructor(
    private readonly leitura: AgendaLeituraService,
    private readonly obrigacoes: AgendaObrigacoesService,
    private readonly guias: GuiasDaAgendaService,
    private readonly contador: ContadorDaAgendaService,
    private readonly dinheiro: CaixaDaAgendaService,
    private readonly arquivos: ArquivosDaAgendaService,
    private readonly conta: ContaDaJanelaService,
    private readonly perguntas: PerguntaAoContadorService,
    private readonly pedido: PedidoAoPresidenteService,
  ) {}

  @Get()
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: unknown) {
    return this.leitura.listar(user, unidade, consulta);
  }

  // As rotas fixas vêm antes das de `:id`.

  // Que PIN a pessoa digita aqui, com a frase secreta dela (ou como criar o PIN). Nunca o PIN.
  @Get('pin')
  @Roles('presidente')
  pin(@CurrentUser() user: AuthUser) {
    return this.obrigacoes.paginaDoPin(user);
  }

  // ── o dinheiro: quanto guardar para o 13º e o caixa dia a dia ────────────────────────────────────────────

  @Get('decimo-terceiro')
  @Roles('presidente')
  decimoTerceiro(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.dinheiro.decimoTerceiro(user, unidade);
  }

  // Da empresa inteira, com qualquer loja no seletor: o imposto e o dinheiro são dela.
  @Get('caixa')
  @Roles('presidente')
  caixa(@CurrentUser() user: AuthUser) {
    return this.dinheiro.caixa(user);
  }

  // ── os ajustes, o contador e o que a empresa responde uma vez só ────────────────────────────────────────

  @Get('ajustes')
  @Roles('presidente')
  ajustes(@CurrentUser() user: AuthUser) {
    return this.contador.ajustes(user);
  }

  @Put('ajustes')
  @Roles('presidente')
  mudarAjustes(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.contador.mudarAjustes(user, corpo);
  }

  @Put('contador')
  @Roles('presidente')
  @Throttle(COM_PIN)
  mudarContador(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.contador.mudarContador(user, corpo);
  }

  @Put('perguntas')
  @Roles('presidente')
  responder(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.contador.responder(user, corpo);
  }

  // ── o mês que o contador confere ─────────────────────────────────────────────────────────

  @Get('mes/:mes')
  @Roles('presidente')
  mes(@CurrentUser() user: AuthUser, @Param('mes') mes: string) {
    return this.contador.mes(user, mes);
  }

  @Post('mes/:mes/mandei')
  @HttpCode(200)
  @Roles('presidente')
  mandei(@CurrentUser() user: AuthUser, @Param('mes') mes: string) {
    return this.contador.mandei(user, mes);
  }

  @Post('mes/:mes/conferir')
  @HttpCode(200)
  @Roles('presidente')
  conferir(@CurrentUser() user: AuthUser, @Param('mes') mes: string, @Body() corpo: unknown) {
    return this.contador.conferir(user, mes, corpo);
  }

  // ── a guia que chegou ──────────────────────────────────────────────────────────────

  // Lê a foto ou o PDF da guia para preencher os campos. Nada é guardado: a tela manda o arquivo de novo, depois de a pessoa conferir.
  @Post('guias/ler')
  @HttpCode(200)
  @Roles('presidente')
  @UseInterceptors(...ENVIO_DO_ARQUIVO)
  lerGuia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown, @UploadedFile() arquivo?: UploadedFileLike) {
    return this.arquivos.paraATela(user, unidade, corpo, arquivo);
  }

  // O arquivo da guia, do comprovante ou do recibo, já conferido pela pessoa.
  @Post('arquivos')
  @HttpCode(200)
  @Roles('presidente')
  @UseInterceptors(...ENVIO_DO_ARQUIVO)
  guardarArquivo(@CurrentUser() user: AuthUser, @UploadedFile() arquivo?: UploadedFileLike) {
    return this.arquivos.guardar(user, arquivo);
  }

  @Post('guias')
  @HttpCode(200)
  @Roles('presidente')
  registrarGuia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.guias.registrar(user, unidade, corpo);
  }

  @Post('guias/:guiaId/lancar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(COM_PIN)
  lancarGuia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('guiaId') guiaId: string, @Body() corpo: unknown) {
    return this.guias.lancar(user, unidade, guiaId, corpo);
  }

  @Post('guias/:guiaId/descartar')
  @HttpCode(200)
  @Roles('presidente')
  descartarGuia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('guiaId') guiaId: string, @Body() corpo: unknown) {
    return this.guias.descartar(user, unidade, guiaId, corpo);
  }

  // ── uma obrigação ─────────────────────────────────────────────────────────────────

  @Get(':id')
  abrir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.leitura.abrir(user, unidade, id);
  }

  // Os números da janela de escolha do IBS e da CBS: a conta "por dentro × por fora" do Fiscal. A gaveta abre sem esperar por ela.
  @Get(':id/conta')
  @Roles('presidente')
  contaDaJanela(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.conta.ler(user, unidade, id);
  }

  @Put(':id/folha')
  @Roles('presidente')
  informarFolha(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.obrigacoes.informarFolha(user, unidade, id, corpo);
  }

  @Post(':id/baixa')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(COM_PIN)
  darBaixa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.obrigacoes.darBaixa(user, unidade, id, corpo);
  }

  @Post(':id/desfazer-baixa')
  @HttpCode(200)
  @Roles('presidente')
  desfazerBaixa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.obrigacoes.desfazerBaixa(user, unidade, id, corpo);
  }

  @Post(':id/recibo')
  @HttpCode(200)
  @Roles('presidente')
  juntarRecibo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.obrigacoes.juntarRecibo(user, unidade, id, corpo);
  }

  @Post(':id/desfazer-recibo')
  @HttpCode(200)
  @Roles('presidente')
  desfazerRecibo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.obrigacoes.desfazerRecibo(user, unidade, id, corpo);
  }

  // Devolve o WhatsApp do contador aberto com o texto que a pessoa leu: quem manda é ela.
  @Post(':id/perguntar')
  @HttpCode(200)
  @Roles('presidente')
  perguntar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.obrigacoes.perguntar(user, unidade, id, corpo);
  }

  // A mesma pergunta, mandada pelo Regem no WhatsApp da loja: só com o toque da pessoa, e só para o contato que ela viu.
  @Post(':id/mandar-pergunta')
  @HttpCode(200)
  @Roles('presidente')
  mandarPergunta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.perguntas.pelaTela(user, unidade, id, corpo);
  }

  // O gerente pede que o presidente olhe. Quem leva o aviso é o Mister, e a resposta diz se há quem receba.
  @Post(':id/avisar-presidente')
  @HttpCode(200)
  @Roles('gerente')
  avisarPresidente(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.pedido.avisar(user, unidade, id);
  }
}
