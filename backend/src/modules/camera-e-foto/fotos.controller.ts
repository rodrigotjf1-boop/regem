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
import { AjustesDasFotosService } from './ajustes-das-fotos.service';
import { AjustesDasFotosDto, CopiarDto, DaLojaDto, EstaCertoDto, FotoCertaDto, idDaRota, lerPelaPorta, MandarACertaDto, semCampos } from './dto/fotos.dto';
import { FotoCertaService } from './foto-certa.service';
import { FotosService } from './fotos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const daLoja = (q: any): string => lerPelaPorta(DaLojaDto, q).lojaId.toLowerCase();
const comLoja = <T extends { lojaId: string }>(d: T): T => Object.assign(d, { lojaId: d.lojaId.toLowerCase() });
const comId = <T extends { lojaId: string; id: string }>(d: T): T => Object.assign(comLoja(d), { id: d.id.toLowerCase() });

// CHECKLIST & REGISTROS › "FOTOS" (fase OL1; protótipo `mockups/regem-camera-e-foto.html`; mig 654): a foto da tarefa ao lado da foto certa da casa.
// Só NUVEM. A foto repetida se confere na porta das tarefas, nas duas pontas.
//
// O presidente (todas as lojas) e o gerente (a dele), com a permissão "Checklist & registros"; os ajustes, só o presidente muda. Sem
// `PADRAO_POR_FOTO=1`, toda rota responde que não existe antes de ler o pedido. A tabela dos campos está em `dto/fotos.dto.ts`.
@Controller('camera-e-foto/fotos')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('checklist')
@Roles('presidente', 'gerente')
export class FotosController {
  constructor(
    private readonly fotos: FotosService,
    private readonly certas: FotoCertaService,
    private readonly ajustes: AjustesDasFotosService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  aba(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.fotos.aba(user, unidade);
  }

  @Get('tarefas')
  @Header('Cache-Control', 'no-store')
  tarefas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.fotos.tarefas(user, unidade, daLoja(q));
  }

  // ─── A foto certa ────────────────────────────────────────────────────────────

  @Post('certas')
  @HttpCode(200)
  guardar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.certas.guardar(user, unidade, comId(lerPelaPorta(FotoCertaDto, dto)));
  }

  @Post('certas/:id/copiar')
  @HttpCode(200)
  copiar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.certas.copiar(user, unidade, idDaRota(id), comId(lerPelaPorta(CopiarDto, dto)));
  }

  @Post('certas/:id/tirar')
  @HttpCode(200)
  tirar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.certas.tirar(user, unidade, daLoja(dto), idDaRota(id));
  }

  @Post('certas/:id/mandar')
  @HttpCode(200)
  mandar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.certas.mandar(user, unidade, idDaRota(id), comId(lerPelaPorta(MandarACertaDto, dto)));
  }

  // ─── Os ajustes ──────────────────────────────────────────────────────────────

  @Get('ajustes')
  @Header('Cache-Control', 'no-store')
  lerAjustes(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.ajustes.ler(user);
  }

  @Post('ajustes')
  @HttpCode(200)
  mudarAjustes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ajustes.mudar(user, lerPelaPorta(AjustesDasFotosDto, dto));
  }

  // ─── A foto conferida: depois das rotas com nome ─────────────────────────────

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  uma(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    return this.fotos.uma(user, unidade, daLoja(q), idDaRota(id));
  }

  @Post(':id/outra')
  @HttpCode(200)
  outra(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.fotos.pedirOutra(user, unidade, daLoja(dto), idDaRota(id));
  }

  @Post(':id/certo')
  @HttpCode(200)
  certo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.certas.estaCerto(user, unidade, idDaRota(id), comLoja(lerPelaPorta(EstaCertoDto, dto)));
  }
}
