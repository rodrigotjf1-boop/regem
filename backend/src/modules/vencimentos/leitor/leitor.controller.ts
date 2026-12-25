import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, StreamableFile, UploadedFile, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { RolesGuard } from '../../../auth/roles.guard';
import { Roles } from '../../../auth/roles.decorator';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { AuthUser } from '../../../auth/auth-user';
import { UnidadeAtual } from '../../../auth/unidade-atual.decorator';
import { disposicaoDoArquivo } from '../../contratacao/contratacao.controller';
import { ENVIO_COM_FICHA, ENVIO_DAS_FOTOS, ENVIO_DO_PAPEL } from '../arquivo-do-papel';
import type { ArquivoEnviado } from '../vencimentos.service';
import { LeitorAcoesService } from './leitor-acoes.service';
import { LeitorConsultaService } from './leitor-consulta.service';
import { LeitorService } from './leitor.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LEITOR DE DOCUMENTOS (fase LD1; protótipo `mockups/regem-leitor-de-documentos.html`; mig 617). Só NUVEM (LD-13), dentro de
// Vencimentos: a leitura em si é o `POST /vencimentos/ler` de sempre, que com `LEITOR_DE_PAPEIS=1` lê os campos de cada papel.
// Aqui ficam as portas novas. Com a variável desligada, todas respondem 409 `LEITOR_DESLIGADO`. Só o presidente (e o C&O) e o
// gerente entram; os ajustes e a caixa são só do presidente, conferidos no serviço, como a régua de quem vê cada papel (VD-2).
@Controller('vencimentos/leitor')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente', 'gerente')
export class LeitorController {
  constructor(
    private readonly leitor: LeitorService,
    private readonly consultas: LeitorConsultaService,
    private readonly acoes: LeitorAcoesService,
  ) {}

  @Get('ajustes')
  ajustes(@CurrentUser() user: AuthUser) {
    return this.leitor.ajustes(user);
  }

  // Só o que veio muda (V16); campo desconhecido ou valor fora da lista = 400.
  @Put('ajustes')
  mudarAjustes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.leitor.mudarAjustes(user, dto);
  }

  // As datas, o que conferir e o que acontece ao guardar, de novo, a cada campo que a pessoa muda. Não usa a IA nem grava.
  @Post('conta')
  @HttpCode(200)
  conta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.leitor.conta(user, unidade, dto);
  }

  // As fotos das páginas viram um PDF só (multipart, campo `fotos`, em JPG). Volta o arquivo: a tela manda ler e guardar esse.
  @Post('juntar')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DAS_FOTOS)
  juntar(@Body() dto: any, @UploadedFiles() fotos?: ArquivoEnviado[]) {
    const pdf = this.leitor.juntar(dto, fotos);
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: disposicaoDoArquivo('papel.pdf'), length: pdf.length });
  }

  // "Guardar" com a ficha conferida (multipart: `arquivo` e o campo `ficha`, em JSON). Também renova, guarda o aditivo, guarda o
  // suspeito e tira da caixa do presidente.
  @Post('guardar')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_COM_FICHA)
  guardar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any, @UploadedFile() arquivo?: ArquivoEnviado) {
    return this.leitor.guardar(user, unidade, dto, arquivo);
  }

  // O gerente manda ao presidente o papel que não abre, sem leitura nenhuma (multipart, campo `arquivo`).
  @Post('mandar')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DO_PAPEL)
  mandar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any, @UploadedFile() arquivo?: ArquivoEnviado) {
    return this.leitor.mandar(user, unidade, dto, arquivo);
  }

  @Get('mandados')
  mandados(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.leitor.mandados(user, unidade);
  }

  @Get('mandados/:id/arquivo')
  async arquivoDoMandado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    const a = await this.leitor.arquivoDoMandado(user, unidade, id);
    return new StreamableFile(a.bytes, { type: a.mime, disposition: disposicaoDoArquivo(a.nome), length: a.bytes.length });
  }

  @Post('mandados/:id/ler')
  @HttpCode(200)
  lerMandado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.leitor.lerMandado(user, unidade, id, dto);
  }

  @Delete('mandados/:id')
  @HttpCode(200)
  descartarMandado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.leitor.descartarMandado(user, unidade, id);
  }

  // O consumo de luz, água e gás, por dia de leitura (LD-8).
  @Get('consumo')
  consumo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.consultas.consumo(user, unidade, q);
  }

  // A pergunta ao papel (LD-11): os campos lidos, com a página. É a consulta que o Mister usa.
  @Get('fichas')
  fichas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.consultas.fichas(user, unidade, q);
  }

  // "Ler agora", do papel que já está guardado. É proposta: quem grava é o PUT da ficha.
  @Post('papeis/:id/ler')
  @HttpCode(200)
  lerPapel(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.leitor.lerPapel(user, unidade, id, dto);
  }

  @Put('papeis/:id/ficha')
  gravarFicha(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.leitor.gravarFicha(user, unidade, id, dto);
  }

  // "Já conferi" numa linha de "Para conferir" (e o desfazer): { chave, marca, conferi }, como a tela a mostrou.
  @Post('papeis/:id/conferi')
  @HttpCode(200)
  conferi(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.acoes.conferi(user, unidade, id, dto);
  }

  // O auto de infração com a defesa entregue ou a multa paga: { como, dia, protocolo | semProtocolo }.
  @Post('papeis/:id/encerrar')
  @HttpCode(200)
  encerrar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.acoes.encerrar(user, unidade, id, dto);
  }

  // Desfaz o encerramento que a tela mostrou: { encerradoEm }.
  @Post('papeis/:id/reabrir')
  @HttpCode(200)
  reabrir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.acoes.reabrir(user, unidade, id, dto);
  }
}
