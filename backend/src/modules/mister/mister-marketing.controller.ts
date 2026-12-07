import { BadRequestException, Controller, ForbiddenException, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { ModuloGuard } from '../../auth/modulo.guard';
import { RequireModulo } from '../../auth/require-modulo.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { MisterFerramentasService } from './mister-ferramentas.service';

// PC11b (`docs/plano-mister-marketing.md`, protótipo P49): o marketing do Liame da loja, pela MESMA régua e o MESMO corte da
// consulta `marketing_da_loja` do Mister — a leitura que o mapa do Regem marca (`le`, com `valores`: os blocos C e D são dinheiro)
// e que a tela "Mister na loja" da PC11c vai usar. Só lê o resumo guardado (nunca chama o Liame), sempre com a data dele.
//  • Presidente e gerente com o módulo do Mister (o escopo da tela, `escopoDaTela`): o gerente só com o ajuste "O gerente vê o
//    marketing da loja dele" ligado, só a loja dele e sem C e D — cortados no servidor, nunca pela tela.
//  • Só na nuvem: as tabelas do Liame e do resumo não existem no servidor da loja.

@ApiTags('Mister')
@Controller('marketing/liame')
@UseGuards(JwtAuthGuard, RolesGuard, ModuloGuard)
export class MisterMarketingController {
  constructor(private readonly ferramentas: MisterFerramentasService) {}

  @Get()
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  @ApiOperation({
    summary:
      'O marketing do Liame da loja (do resumo que o Liame manda): o plano, as postagens, o material, as sugestões e os avisos, com a data do ' +
      'resumo e se está velho; o que virou venda e as campanhas só para o presidente. Sem o Liame, sem a permissão ou esperando o primeiro ' +
      'resumo, diz qual dos três.',
  })
  @ApiQuery({ name: 'loja', required: false, description: 'O nome da loja (só o presidente escolhe; o gerente vê a dele).' })
  async ler(@CurrentUser() user: AuthUser, @Query('loja') loja?: string) {
    if (loja !== undefined && (typeof loja !== 'string' || loja.length > 120)) throw new BadRequestException('Diga a loja pelo nome (até 120 letras).');
    const e = await this.ferramentas.escopoDaTela(user.tenantId, user.colaboradorId);
    if (!e) throw new ForbiddenException('O marketing do Liame é do Mister: abre para o presidente e o gerente com o módulo ligado.');
    const r = await this.ferramentas.marketingParaATela(e, loja);
    if ('erro' in r) throw new ForbiddenException(r.erro);
    return r;
  }

  /**
   * PC11c — o cartão "Marketing (Liame)" do Resumo do Mister (protótipo P49): a situação (recebendo, velho, esperando o primeiro,
   * sem a permissão, sem o Liame, o gerente sem o ajuste), as datas dos resumos, os números principais e os avisos de marketing
   * abertos. O gerente só com o ajuste ligado e sem os pedidos (bloco C) — cortados no servidor.
   */
  @Get('cartao')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  @ApiOperation({
    summary:
      'O cartão do marketing do Liame no Resumo do Mister: a situação, a data de cada resumo, os posts que saíram, o alcance médio e os avisos ' +
      'de marketing abertos; os pedidos pelos posts só para o presidente. Sem o Liame, sem a permissão ou esperando o primeiro resumo, diz qual.',
  })
  async cartao(@CurrentUser() user: AuthUser) {
    const e = await this.ferramentas.escopoDaTela(user.tenantId, user.colaboradorId);
    if (!e) throw new ForbiddenException('O marketing do Liame é do Mister: abre para o presidente e o gerente com o módulo ligado.');
    const r = await this.ferramentas.cartaoParaATela(e);
    if ('erro' in r) throw new ForbiddenException(r.erro);
    return r;
  }
}
