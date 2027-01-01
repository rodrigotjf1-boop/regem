import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { DistCtx, DistribuicaoGuard, DistUser, PerfilDist, PerfilDistGuard } from '../distribuicao/distribuicao.guard';
import { EntregadorDeForaConsoleService } from './entregador-de-fora-console.service';

// A LALAMOVE DE CADA LOJA, NO CONSOLE DA DMS (EF3): a conta dela é de cada loja, e a credencial entra por aqui, pela Diretoria ou pelo Técnico. A loja
// nunca a vê, e nenhuma rota a devolve: só os 4 últimos da chave, para saber qual é. Cada ação leva a situação que a tela mostrou (409 se mudou), e a
// auditoria da distribuição vai na transação do efeito. Token de loja → 401; outro perfil do console → 403.
@Controller('distribuicao/entregador-de-fora')
@CloudOnly()
@UseGuards(DistribuicaoGuard, PerfilDistGuard)
@PerfilDist('diretoria', 'tecnico')
export class EntregadorDeForaConsoleController {
  constructor(private readonly console: EntregadorDeForaConsoleService) {}

  /** As lojas com a Lalamove e, com `busca`, as que têm aquele nome. */
  @Get()
  lojas(@Query() consulta: unknown) {
    return this.console.lojas(consulta);
  }

  /** Guarda a credencial de uma loja, ou troca a de antes. Antes de guardar, pergunta à Lalamove se ela vale. */
  @Post('lojas/:unidadeId/lalamove')
  @HttpCode(200)
  guardar(@DistUser() u: DistCtx, @Param('unidadeId') unidadeId: string, @Body() corpo: unknown) {
    return this.console.guardar(unidadeId, corpo, u);
  }

  /** Tira a credencial: a Lalamove some da loja. */
  @Post('lojas/:unidadeId/lalamove/tirar')
  @HttpCode(200)
  tirar(@DistUser() u: DistCtx, @Param('unidadeId') unidadeId: string, @Body() corpo: unknown) {
    return this.console.tirar(unidadeId, corpo, u);
  }
}
