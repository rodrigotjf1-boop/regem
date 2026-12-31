import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { AjustesDoTreinoService } from './ajustes.service';
import { AulasService } from './aulas.service';
import { AjustesDoTreinoDto, AulaNovaDto, DaLojaDto, EscreverDto, idDaRota, LerDaLojaDto, lerPelaPorta, MandarDto, semCampos, TextoDaAulaDto, TirarDto } from './dto/treino.dto';
import { EscreverAulaService } from './escrever-aula.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const daLoja = (q: any): string => lerPelaPorta(DaLojaDto, q).lojaId.toLowerCase();

// CHECKLIST & REGISTROS › "TREINOS": as aulas de 2 minutos (fase ST3; protótipo `mockups/regem-salao-e-treino.html`; mig 663) e os ajustes delas.
// Só NUVEM. O curso que a lei pede é outra porta (`regras-do-salao`), com outra chave: a aula nunca conta como curso.
//
// O presidente (todas as lojas) e o gerente (a dele), com a permissão "Checklist & registros"; os ajustes, só o presidente muda. Sem
// `TREINO_DA_EQUIPE=1`, toda rota responde 409 `TREINO_INDISPONIVEL` antes de ler o pedido. A tabela dos campos está em `dto/treino.dto.ts`.
@Controller('treino-equipe')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('checklist')
@Roles('presidente', 'gerente')
export class TreinoController {
  constructor(
    private readonly aulas: AulasService,
    private readonly ia: EscreverAulaService,
    private readonly ajustes: AjustesDoTreinoService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  aba(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.aulas.aba(user, unidade);
  }

  @Get('procedimentos')
  @Header('Cache-Control', 'no-store')
  procedimentos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.aulas.procedimentos(user, unidade, daLoja(q));
  }

  @Get('aulas/:id')
  @Header('Cache-Control', 'no-store')
  uma(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    return this.aulas.uma(user, unidade, daLoja(q), idDaRota(id));
  }

  @Post('aulas')
  @HttpCode(200)
  nova(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.aulas.nova(user, unidade, comIdPequeno(lerPelaPorta(AulaNovaDto, dto)));
  }

  @Post('aulas/:id/texto')
  @HttpCode(200)
  texto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.aulas.mudarTexto(user, unidade, idDaRota(id), daLojaPequena(lerPelaPorta(TextoDaAulaDto, dto)));
  }

  @Post('aulas/:id/escrever')
  @HttpCode(200)
  escrever(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const d = lerPelaPorta(EscreverDto, dto);
    return this.ia.pedir(user, unidade, d.lojaId.toLowerCase(), d.versao, idDaRota(id));
  }

  @Post('aulas/:id/mandar')
  @HttpCode(200)
  mandar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.aulas.mandar(user, unidade, idDaRota(id), daLojaPequena(lerPelaPorta(MandarDto, dto)));
  }

  @Post('aulas/:id/lembrar')
  @HttpCode(200)
  lembrar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.aulas.lembrar(user, unidade, daLoja(dto), idDaRota(id));
  }

  @Post('aulas/:id/tirar')
  @HttpCode(200)
  tirar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const d = lerPelaPorta(TirarDto, dto);
    return this.aulas.tirar(user, unidade, d.lojaId.toLowerCase(), d.versao, idDaRota(id));
  }

  // ─── Os ajustes ──────────────────────────────────────────────────────────────

  @Get('ajustes')
  @Header('Cache-Control', 'no-store')
  lerAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.ajustes.ler(user, unidade, lerPelaPorta(LerDaLojaDto, q).lojaId?.toLowerCase());
  }

  @Post('ajustes')
  @HttpCode(200)
  mudarAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.ajustes.mudar(user, unidade, daLojaPequena(lerPelaPorta(AjustesDoTreinoDto, dto)));
  }
}

const daLojaPequena = <T extends { lojaId: string }>(d: T): T => Object.assign(d, { lojaId: d.lojaId.toLowerCase() });
const comIdPequeno = (d: AulaNovaDto): AulaNovaDto => Object.assign(daLojaPequena(d), { id: d.id.toLowerCase() });
