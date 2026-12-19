import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { PontoOficialConsultaService } from './ponto-oficial-consulta.service';
import { PontoOficialLigacaoService } from './ponto-oficial-ligacao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PONTO OFICIAL PELA SECULLUM NA LOJA (fase P1, mig 588): Pessoas › Gerenciamento de ponto, cartão "Ponto oficial". Só NUVEM.
// A permissão `ponto_gerencial` e o presidente ou o gerente para LER (a loja em uso recorta — o gerente só a dele); ligar,
// religar, desligar e as lojas são só do PRESIDENTE (a rota e o serviço conferem). O login tem teto de 5 por minuto.
@Controller('ponto-oficial')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('ponto_gerencial')
@Roles('presidente', 'gerente')
export class PontoOficialController {
  constructor(
    private readonly consulta: PontoOficialConsultaService,
    private readonly ligacao: PontoOficialLigacaoService,
  ) {}

  // A situação da ligação, a frase do que fazer, as lojas ligadas e a última leitura.
  @Get('situacao')
  situacao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.consulta.situacao(user, unidade);
  }

  // O ponto de hoje: quem bateu, atrasou, ainda não bateu, entra mais tarde, está de folga ou sem leitura.
  @Get('hoje')
  hoje(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.consulta.hoje(user, unidade);
  }

  // `?competencia=AAAA-MM[&colaboradorId=]`: as horas do mês pelo cálculo da Secullum, os atrasos e as faltas.
  @Get('mes')
  mes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() query: any) {
    return this.consulta.mes(user, unidade, query);
  }

  // PS-4: as marcações do terminal do Regem feitas sem internet depois da ligação, recusadas quando chegaram (30 dias), com as
  // batidas da Secullum da pessoa no dia. O CPF nunca sai.
  @Get('marcacoes-nao-gravadas')
  marcacoesNaoGravadas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.consulta.marcacoesNaoGravadas(user, unidade);
  }

  // Quem está ligado: o CPF sempre mascarado.
  @Get('pessoas')
  pessoas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.consulta.pessoas(user, unidade);
  }

  // "Conferir de novo" (a gaveta da pessoa): a lista de pessoas da Secullum relida na próxima volta (no máximo uma por minuto).
  @Post('pessoas/conferir')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  conferirPessoas(@CurrentUser() user: AuthUser) {
    return this.ligacao.conferirPessoas(user);
  }

  // As lojas do passo 3 (o CNPJ e a empresa da Secullum que casou, o tipo do relógio). Só o presidente.
  @Get('ligacao/lojas')
  @Roles('presidente')
  lojasDaLigacao(@CurrentUser() user: AuthUser) {
    return this.ligacao.lojasDaLigacao(user);
  }

  // "Ligar a Secullum": `{ email, senha }` do usuário que a loja criou só para o Regem.
  @Post('ligacao')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  ligar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ligacao.ligar(user, dto);
  }

  // `{ bancoId }`: o banco do Ponto Web, quando o usuário vê mais de um.
  @Post('ligacao/banco')
  @HttpCode(200)
  @Roles('presidente')
  banco(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ligacao.escolherBanco(user, dto);
  }

  // `{ lojas: [{ unidadeId, usar, tipoRelogio, terminalVoltaAMarcar? }], ciente }`: as lojas com o ponto oficial e o tipo do
  // relógio de cada uma; a loja desmarcada sai com a escolha do terminal (PS-5; sem ela, continua sem marcar).
  @Post('ligacao/lojas')
  @HttpCode(200)
  @Roles('presidente')
  lojas(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ligacao.gravarLojas(user, dto);
  }

  // "Religar": `{ email, senha }` com a senha nova (ou outro usuário que veja o mesmo banco).
  @Post('ligacao/religar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  religar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ligacao.religar(user, dto);
  }

  // "Desligar": `{ terminalVoltaAMarcar }` (PS-5, obrigatório) — a credencial sai na hora; o que foi lido fica para consulta; as
  // lojas saem do ponto oficial e o terminal do Regem volta a marcar (true) ou continua sem marcar até o presidente religar o
  // Terminal de Ponto em Visão C&O › Módulos do produto (false).
  @Post('ligacao/desligar')
  @HttpCode(200)
  @Roles('presidente')
  desligar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ligacao.desligar(user, dto);
  }
}
