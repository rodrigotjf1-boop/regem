import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { SaudeTrabalhoAjustesService } from './saude-trabalho-ajustes.service';
import { SaudeTrabalhoGruposService } from './saude-trabalho-grupos.service';
import { SaudeTrabalhoService } from './saude-trabalho.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Pessoas › Saúde e segurança (fase SS1; protótipo `mockups/regem-saude-e-seguranca.html`, SST-1 a SST-14; mig 632). Só NUVEM: registrado
// em CLOUD_ONLY_IMPORTS do `app.module.ts`, no servidor da loja a rota nem existe. Sem `SAUDE_E_SEGURANCA=1` todas respondem 409
// `SAUDE_INDISPONIVEL`, menos a `disponivel`.
//
// O presidente e o gerente com a permissão "Gerenciamento de ponto". O gerente vê as datas de quem é da loja dele e de quem ainda não tem
// loja: quem decide isso é o serviço, que nem busca no banco o que é de outra. O que é só do presidente leva o `@Roles` do método, e o
// serviço confere de novo. A consulta e o corpo chegam crus e são conferidos campo a campo pela porta (`dto/saude-trabalho.dto.ts`,
// V100/V158).
@Controller('saude-trabalho')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('ponto_gerencial')
@Roles('presidente', 'gerente')
export class SaudeTrabalhoController {
  constructor(
    private readonly equipe: SaudeTrabalhoService,
    private readonly grupos: SaudeTrabalhoGruposService,
    private readonly ajustes: SaudeTrabalhoAjustesService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.equipe.lista(user, unidade, q);
  }

  // A leitura leve do menu: o item só aparece com a peça ligada.
  @Get('disponivel')
  disponivel() {
    return this.equipe.disponibilidade();
  }

  @Get('pessoas/:id')
  @Header('Cache-Control', 'no-store')
  gaveta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.equipe.gaveta(user, unidade, id);
  }

  // ─── O que cada função pede ──────────────────────────────────────────────

  @Get('funcoes')
  @Header('Cache-Control', 'no-store')
  @Roles('presidente')
  verFuncoes(@CurrentUser() user: AuthUser) {
    return this.grupos.ler(user);
  }

  @Post('funcoes')
  @HttpCode(200)
  @Roles('presidente')
  dizerOGrupo(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.grupos.dizerOGrupo(user, dto);
  }

  @Post('grupos/:grupo')
  @HttpCode(200)
  @Roles('presidente')
  mudarGrupo(@CurrentUser() user: AuthUser, @Param('grupo') grupo: string, @Body() dto: any) {
    return this.grupos.mudar(user, grupo, dto);
  }

  // ─── Os ajustes ──────────────────────────────────────────────────────────

  @Get('ajustes')
  @Header('Cache-Control', 'no-store')
  @Roles('presidente')
  verAjustes(@CurrentUser() user: AuthUser) {
    return this.ajustes.ler(user);
  }

  @Post('ajustes')
  @HttpCode(200)
  @Roles('presidente')
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ajustes.salvar(user, dto);
  }

  @Post('clinicas/:loja')
  @HttpCode(200)
  @Roles('presidente')
  salvarClinica(@CurrentUser() user: AuthUser, @Param('loja') loja: string, @Body() dto: any) {
    return this.ajustes.salvarClinica(user, loja, dto);
  }
}
