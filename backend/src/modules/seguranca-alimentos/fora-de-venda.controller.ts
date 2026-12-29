import { BadRequestException, Body, Controller, Get, Header, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePermUmaDe } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { idDaRota, lerPelaPorta, semCampos } from '../cozinha/dto/cozinha.dto';
import { TIRA_DE_VENDA } from './alimentos.comum';
import { AlimentosPinService } from './alimentos-pin.service';
import { DeOndeDto, TirarDto, VoltarDto } from './dto/fora-de-venda.dto';
import * as comAPeca from './dto/porta';
import { ForaDeVendaService, type DeOnde } from './fora-de-venda.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** À mão, a origem não tem id; no caso e no recolhido, quem diz a loja é ela. */
function deOnde(d: DeOndeDto): DeOnde {
  if (d.origem === 'a_mao' ? d.origemId !== undefined : d.lojaId !== undefined || d.todas !== undefined)
    throw new BadRequestException({ message: d.origem === 'a_mao' ? 'origemId: à mão, não há caso nem aviso.' : 'lojaId, todas: a loja é a do caso ou do aviso.', code: 'CORPO_INVALIDO' });
  return { origem: d.origem, origemId: d.origemId ?? null, lojaId: d.lojaId ?? null, todas: d.todas === 'sim' };
}

// "Tirar de venda" e "Voltar a vender" (fase S4; SA-13; mig 637). Só NUVEM: é nela que o PIN é conferido e que a trava nasce e morre; o
// servidor da loja só a obedece (`common/fora-de-venda.ts`).
//
// O presidente e o gerente com uma destas áreas: o Atendimento (o caso), o cadastro (a lista), o checklist ou o "editar" do Estoque (o
// recolhido). Sem `SEGURANCA_DOS_ALIMENTOS=1`, tirar responde 409 `ALIMENTOS_INDISPONIVEL`; a lista e o "voltar a vender" continuam, para
// ninguém ficar com um prato preso.
@Controller('seguranca-alimentos/fora-de-venda')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePermUmaDe(...TIRA_DE_VENDA)
@Roles('presidente', 'gerente')
export class ForaDeVendaController {
  constructor(
    private readonly servico: ForaDeVendaService,
    private readonly pin: AlimentosPinService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.servico.lista(user, unidade);
  }

  /** Que PIN esta pessoa digita, com a frase secreta dela. */
  @Get('aprovacao')
  @Header('Cache-Control', 'no-store')
  aprovacao(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.pin.pagina(user);
  }

  @Get(':produtoId')
  @Header('Cache-Control', 'no-store')
  retrato(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('produtoId') produtoId: string, @Query() q: any) {
    return this.servico.retrato(user, unidade, comAPeca.idDaRota(produtoId), deOnde(comAPeca.lerPelaPorta(DeOndeDto, q)));
  }

  @Post()
  @HttpCode(200)
  tirar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    const d = comAPeca.lerPelaPorta(TirarDto, dto);
    return this.servico.tirar(user, unidade, { ...deOnde(d), produtoId: d.produtoId.toLowerCase(), pedido: d.pedido.toLowerCase() });
  }

  @Post(':produtoId/voltar')
  @HttpCode(200)
  voltar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('produtoId') produtoId: string, @Body() dto: any) {
    const d = lerPelaPorta(VoltarDto, dto);
    return this.servico.voltar(user, unidade, { produtoId: idDaRota(produtoId), lojaIds: d.lojaIds.map((l) => l.toLowerCase()), visto: d.visto, pin: d.pin });
  }
}
