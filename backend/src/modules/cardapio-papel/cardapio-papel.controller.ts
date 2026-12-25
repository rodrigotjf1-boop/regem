import { Body, Controller, Get, HttpCode, Post, StreamableFile, UseGuards } from '@nestjs/common';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { CardapioPapelService } from './cardapio-papel.service';

// O cardápio de papel (protótipo `mockups/regem-cardapio-de-papel.html`; mig 616). Só NUVEM (PA-10): registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts` — no servidor da loja a rota nem existe, e a tela aponta o endereço da nuvem. A régua é a
// de mudar o produto (PA-9): presidente, gerente e supervisão com o cadastro (`loja`) no perfil.
@Controller('cardapio-papel')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente', 'supervisao')
@RequirePerm('loja')
export class CardapioPapelController {
  constructor(private readonly papel: CardapioPapelService) {}

  /** A faixa: as folhas que saíram e têm preço antigo. */
  @Get()
  situacao(@CurrentUser() user: AuthUser) {
    return this.papel.situacao(user);
  }

  /** A gaveta: as categorias, o que fica de fora e a última folha. */
  @Get('opcoes')
  opcoes(@CurrentUser() user: AuthUser) {
    return this.papel.opcoes(user);
  }

  /** O arquivo (PDF, ou texto para a gráfica de braile). */
  @Post('folha')
  @HttpCode(200)
  async folha(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: Record<string, unknown>) {
    const a = await this.papel.gerar(user, unidade, dto);
    return new StreamableFile(a.bytes, { type: a.tipo, disposition: disposicaoDoArquivo(a.nome), length: a.bytes.length });
  }

  @Post('dispensar')
  @HttpCode(200)
  dispensar(@CurrentUser() user: AuthUser, @Body() dto: Record<string, unknown>) {
    return this.papel.dispensar(user, dto);
  }
}
