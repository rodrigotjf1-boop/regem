import { Body, Controller, Get, HttpCode, Param, Post, Put, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ModuloGuard } from '../../auth/modulo.guard';
import { RequireModulo } from '../../auth/require-modulo.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { EsocialService } from './esocial.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O REGISTRO NO eSOCIAL NA GAVETA DA ADMISSÃO (frente 2 da contratação, mig 585). Só NUVEM. Pessoas › Contratação ›
// Admissões, aba "eSocial": a permissão `admissoes`, o módulo "Contratação" ligado e o presidente ou o gerente. A loja em uso
// (`@UnidadeAtual()`) recorta: a admissão de outra loja ou de outra empresa é 404.
@Controller('admissoes')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
@RequirePerm('admissoes')
@RequireModulo('contratacao')
@Roles('presidente', 'gerente')
export class EsocialDaAdmissaoController {
  constructor(private readonly esocial: EsocialService) {}

  // O registro: o envio ligado ou não, o que falta, o resumo (sem o CPF inteiro) e os envios da produção.
  @Get(':id/esocial')
  daAdmissao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.esocial.daAdmissao(user, id, unidade);
  }

  // "Informar a matrícula": `{ matricula?, dataInicio? }` — a contabilidade informa.
  @Put(':id/esocial/dados')
  dados(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.esocial.gravarDados(user, id, unidade, dto);
  }

  // "Enviar ao eSocial": `{ evento: 'S-2190'|'S-2200', conferi: true }` — só com o envio ligado na empresa.
  @Post(':id/esocial/enviar')
  @HttpCode(200)
  enviar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.esocial.enviar(user, id, unidade, dto);
  }

  // "Consultar agora": a consulta do envio a confirmar (uma a cada 30 s).
  @Post(':id/esocial/consultar')
  @HttpCode(200)
  consultar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.esocial.consultar(user, id, unidade);
  }

  // "Lançar o recibo": `{ evento, recibo }` — o número que a contabilidade mandou; a repetição igual devolve o gravado.
  @Post(':id/esocial/recibo')
  @HttpCode(200)
  recibo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.esocial.lancarRecibo(user, id, unidade, dto);
  }

  // "Baixar os dados para a contabilidade": texto com o CPF inteiro (a tela não mostra). Auditado; nada fica no navegador.
  @Get(':id/esocial/para-a-contabilidade')
  async paraAContabilidade(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { nome, texto } = await this.esocial.paraAContabilidade(user, id, unidade);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nome}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(texto);
  }
}

// O GRUPO "eSocial" DOS AJUSTES DA EMPRESA (Pessoas › Contratação › Ajustes): presidente e gerente leem; só o PRESIDENTE muda
// (os dados da contabilidade, o liga/desliga e o "Já dei a procuração").
@Controller('esocial')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
@RequirePerm('admissoes')
@RequireModulo('contratacao')
@Roles('presidente', 'gerente')
export class EsocialAjustesController {
  constructor(private readonly esocial: EsocialService) {}

  @Get('ajustes')
  ajustes(@CurrentUser() user: AuthUser) {
    return this.esocial.ajustes(user);
  }

  // `{ cnpjSindicato?, lojas?: [{ unidadeId, cnpj }], funcoes?: [{ funcaoId, cbo, nomeCargo }], envioLigado? }`.
  @Put('ajustes')
  @Roles('presidente')
  gravar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.esocial.gravarAjustes(user, dto);
  }

  // "Já dei a procuração": avisa a DMS, que confere.
  @Post('ajustes/procuracao')
  @HttpCode(200)
  @Roles('presidente')
  procuracao(@CurrentUser() user: AuthUser) {
    return this.esocial.informarProcuracao(user);
  }
}
