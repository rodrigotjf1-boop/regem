import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, StreamableFile, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { CasoService } from './caso.service';
import { CopiasDto, PassoDto } from './dto/caso.dto';
import { idDaRota, lerPelaPorta, semCampos } from './dto/porta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PAINEL DO "PASSEI MAL", NO ATENDIMENTO (fase S4 da Segurança dos alimentos; mig 637): o que fazer agora e o que o Regem juntou. Só NUVEM,
// onde o Atendimento, as medidas e o estoque se encontram. As mesmas pessoas e a mesma permissão do caso ("Pedidos"): quem está no balcão
// precisa dele na hora. Sem `SEGURANCA_DOS_ALIMENTOS=1`, toda rota responde 409 `ALIMENTOS_INDISPONIVEL`. A tabela de campos está em
// `dto/caso.dto.ts`.
@Controller('seguranca-alimentos/casos')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('pedidos')
export class CasoController {
  constructor(private readonly servico: CasoService) {}

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  abrir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.servico.abrir(user, unidade, idDaRota(id));
  }

  @Get(':id/pdf')
  @Header('Cache-Control', 'no-store')
  async pdf(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    const { bytes, nome } = await this.servico.pdf(user, unidade, idDaRota(id));
    return new StreamableFile(bytes, { type: 'application/pdf', disposition: `attachment; filename="${nome}"`, length: bytes.length });
  }

  @Post(':id/passos')
  @HttpCode(200)
  marcar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.servico.marcar(user, unidade, idDaRota(id), lerPelaPorta(PassoDto, dto));
  }

  @Post(':id/passos/:marca/desfazer')
  @HttpCode(200)
  desfazer(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('marca') marca: string, @Body() dto: any) {
    semCampos(dto);
    return this.servico.desfazer(user, unidade, idDaRota(id), idDaRota(marca));
  }

  @Post(':id/etiquetas')
  @HttpCode(200)
  etiquetas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.servico.imprimir(user, unidade, idDaRota(id), lerPelaPorta(CopiasDto, dto ?? {}).copias);
  }
}
