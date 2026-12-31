import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../../auth/permissoes.guard';
import { RequirePerm } from '../../../auth/require-perm.decorator';
import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { UnidadeAtual } from '../../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { AvaliacaoPinService } from '../avaliacao-pin.service';
import { idDaRota, lerPelaPorta, semCampos } from '../dto/avaliacoes.dto';
import { DesculpaService } from './desculpa.service';
import { ChegouDto, ConferirProblemaDto, FiltrosDosProblemasDto, LimiteDto, MandarDesculpaDto, NaoMandarDto, VersaoDto } from './problemas.dto';
import { ProblemasService } from './problemas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ATENDIMENTO › QUEM TEVE PROBLEMA (RC3; protótipo `mockups/regem-avaliacoes-e-clientes.html`; mig 662). Só NUVEM, atrás da mesma chave das
// avaliações com resposta. É de quem tem Atendimento e é presidente ou gerente da loja: a supervisão e a execução continuam vendo o caso em
// Atendimento, como sempre. Cada corpo é conferido em `problemas.dto.ts`.
@Controller('quem-teve-problema')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('pedidos')
@Roles('presidente', 'gerente')
export class ProblemasController {
  constructor(
    private readonly problemas: ProblemasService,
    private readonly desculpa: DesculpaService,
    private readonly pin: AvaliacaoPinService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    const { limite, ...filtros } = lerPelaPorta(FiltrosDosProblemasDto, q);
    return this.problemas.tela(user, unidade, { ...filtros, limite: limite === undefined ? undefined : Number(limite) });
  }

  /** Que PIN esta pessoa digita, com a frase secreta dela. */
  @Get('aprovacao')
  @Header('Cache-Control', 'no-store')
  aprovacao(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.pin.pagina(user);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  um(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.problemas.detalhe(user, unidade, idDaRota(id));
  }

  /** "Trocar o brinde": o que cabe hoje no limite, para esta pessoa. */
  @Get(':id/brindes')
  @Header('Cache-Control', 'no-store')
  brindes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.problemas.trocas(user, unidade, idDaRota(id));
  }

  /** Quanto a loja pode dar. */
  @Post('limite')
  @Roles('presidente')
  @HttpCode(200)
  limite(@CurrentUser() user: AuthUser, @Body() dto: any) {
    const { caso, diasPorCliente, dia, mes, versao, pin } = lerPelaPorta(LimiteDto, dto);
    return this.desculpa.definirLimite(user, { caso, diasPorCliente, dia, mes, versao, pin });
  }

  @Post('modelo')
  @Roles('presidente')
  @HttpCode(200)
  modelo(@CurrentUser() user: AuthUser, @Body() dto: any) {
    semCampos(dto);
    return this.desculpa.pedirModelo(user);
  }

  @Post(':id/conferir')
  @HttpCode(200)
  conferir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const { versao, resposta } = lerPelaPorta(ConferirProblemaDto, dto);
    return this.problemas.conferir(user, unidade, idDaRota(id), { versao, resposta });
  }

  @Post(':id/nao-mandar')
  @HttpCode(200)
  naoMandar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const { versao, motivo } = lerPelaPorta(NaoMandarDto, dto);
    return this.problemas.naoMandar(user, unidade, idDaRota(id), { versao, motivo });
  }

  @Post(':id/voltar-atras')
  @HttpCode(200)
  voltarAtras(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const { versao } = lerPelaPorta(VersaoDto, dto);
    return this.problemas.voltarAtras(user, unidade, idDaRota(id), { versao });
  }

  @Post(':id/esperar')
  @HttpCode(200)
  esperar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const { versao } = lerPelaPorta(VersaoDto, dto);
    return this.problemas.esperar(user, unidade, idDaRota(id), { versao });
  }

  @Post(':id/pedir-foto')
  @HttpCode(200)
  pedirFoto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const { versao } = lerPelaPorta(VersaoDto, dto);
    return this.desculpa.pedirFoto(user, unidade, idDaRota(id), { versao });
  }

  @Post(':id/pedir-ao-presidente')
  @HttpCode(200)
  pedirAoPresidente(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const { versao } = lerPelaPorta(VersaoDto, dto);
    return this.problemas.pedirAoPresidente(user, unidade, idDaRota(id), { versao });
  }

  @Post(':id/mandar')
  @HttpCode(200)
  mandar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const d = lerPelaPorta(MandarDesculpaDto, dto);
    return this.desculpa.mandar(user, unidade, idDaRota(id), { pedido: d.pedido.toLowerCase(), versao: d.versao, texto: d.texto, brinde: d.brinde, marca: d.marca, paga: d.paga, pin: d.pin });
  }

  @Post(':id/chegou')
  @HttpCode(200)
  chegou(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const { versao, chegou } = lerPelaPorta(ChegouDto, dto);
    return this.desculpa.chegou(user, unidade, idDaRota(id), { versao, chegou });
  }
}
