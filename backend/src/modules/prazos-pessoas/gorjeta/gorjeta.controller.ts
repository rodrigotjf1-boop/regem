import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../../auth/permissoes.guard';
import { RequirePerm } from '../../../auth/require-perm.decorator';
import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { UnidadeAtual } from '../../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { disposicaoDoArquivo } from '../../contratacao/contratacao.controller';
import { GorjetaEnvioService } from './gorjeta-envio.service';
import { GorjetaRecadoService } from './gorjeta-recado.service';
import { GorjetaService } from './gorjeta.service';
import { MinhaGorjetaService } from './minha-gorjeta.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Cada uma pede o PIN ou monta uma planilha: poucas por minuto. */
const POUCAS = { default: { ttl: 60000, limit: 10 } };

// Pessoas › Prazos e sindicato › Gorjeta (fase D4; mig 636). Só NUVEM, como o resto dos prazos. Sem `PRAZOS_DAS_PESSOAS=1` todas respondem 409
// `PRAZOS_INDISPONIVEIS`.
//
// O gerente com a permissão "Gerenciamento de ponto" vê as horas e os pontos da loja dele, e diz que conferiu. O resto é do presidente, que o
// método diz e o serviço confere de novo. O corpo e a consulta chegam crus e são conferidos campo a campo (`dto/gorjeta.dto.ts`, V100/V158).
@Controller('prazos-pessoas/gorjeta')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('ponto_gerencial')
@Roles('presidente', 'gerente')
export class GorjetaController {
  constructor(
    private readonly gorjeta: GorjetaService,
    private readonly envio: GorjetaEnvioService,
    private readonly recados: GorjetaRecadoService,
  ) {}

  // O mês de uma loja, com a lista das outras.
  @Get()
  @Header('Cache-Control', 'no-store')
  ver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.gorjeta.ver(user, unidade, q);
  }

  // O gerente: "Conferi as horas e os pontos".
  @Post('conferi')
  @HttpCode(200)
  conferi(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any) {
    return this.gorjeta.conferi(user, unidade, corpo);
  }

  @Get('regra')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  regra(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.gorjeta.verRegra(user, unidade, q);
  }

  @Post('regra')
  @HttpCode(200)
  @Roles('presidente')
  confirmarRegra(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any) {
    return this.gorjeta.confirmarRegra(user, unidade, corpo);
  }

  @Post('fechar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(POUCAS)
  fechar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any) {
    return this.gorjeta.fechar(user, unidade, corpo);
  }

  // A planilha do mês fechado ou, antes, a prévia. Leva o CPF e o valor de cada um.
  @Get('planilha')
  @Roles('presidente')
  @Throttle(POUCAS)
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async planilha(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any): Promise<StreamableFile> {
    const a = await this.gorjeta.baixar(user, unidade, q);
    return new StreamableFile(a.bytes, { type: a.mime, disposition: disposicaoDoArquivo(a.arquivo), length: a.bytes.length });
  }

  // As duas perguntas à contabilidade: a regra e a folha.
  @Get('recado')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  recado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.recados.ver(user, unidade, q);
  }

  @Post('recado')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(POUCAS)
  mandarRecado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any) {
    return this.recados.mandar(user, unidade, corpo);
  }

  // Mandar a planilha do mês fechado, ou mandar de novo a que não foi.
  @Post(':id/mandar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(POUCAS)
  mandar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() corpo: any) {
    return this.envio.mandar(user, id, corpo);
  }

  @Post(':id/reabrir')
  @HttpCode(200)
  @Roles('presidente')
  reabrir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.gorjeta.reabrir(user, unidade, id, corpo);
  }

  // "A gorjeta foi para a folha?" Quem responde é a pessoa.
  @Post(':id/folha')
  @HttpCode(200)
  @Roles('presidente')
  folha(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.gorjeta.folha(user, unidade, id, corpo);
  }
}

// Meu ponto › Minha gorjeta. Qualquer perfil, porque cada um só vê a parte dele: a pessoa sai da sessão, e a rota não recebe nada.
@Controller('minha-gorjeta')
@CloudOnly()
@UseGuards(JwtAuthGuard)
export class MinhaGorjetaController {
  constructor(private readonly minha: MinhaGorjetaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  ver(@CurrentUser() user: AuthUser) {
    return this.minha.ver(user);
  }
}
