import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { ConferenciaService, QUEM_CONFERE } from './conferencia.service';

/** Mudar preço pede "Ver valores em R$" (o presidente sempre) — a mesma regra das rotas de produto. */
function exigirVerValores(user: AuthUser) {
  if (user.categoria !== 'presidente' && !user.permissoes?.ver_financeiro) {
    throw new ForbiddenException('Seu perfil não tem "Ver valores em R$": quem tem pode mudar o preço.');
  }
}

const ator = (user: AuthUser) => ({ id: user.colaboradorId ?? null, perfil: user.categoria ?? null });

// "Conferir com os apps" (R3 F4a; mig 405): Delivery › Gestão do catálogo › "Conferir com os apps". A loja é a do topo da
// tela (`@UnidadeAtual()`; sem escolha, a única da empresa). Nasce desligada (direito `conferir_apps`, da distribuição).
// No servidor da loja, o serviço pede tudo à nuvem (V37).
@Controller('catalogo/conferencia')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('loja')
export class ConferenciaController {
  constructor(private readonly service: ConferenciaService) {}

  // A aba só aparece com o direito ligado.
  @Get('ligada')
  async ligada(@CurrentUser() user: AuthUser) {
    return { ligada: await this.service.ligada(user.tenantId) };
  }

  // A conferência de um app: lê ao abrir (no máximo uma vez por dia) e com `ler=1` ("Ler agora").
  @Get()
  @Roles(...QUEM_CONFERE)
  conferir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query('canal') canal: string, @Query('ler') ler?: string) {
    return this.service.conferir(user.tenantId, unidade, canal, ler === '1');
  }

  @Post('ignorar')
  @HttpCode(200)
  @Roles(...QUEM_CONFERE)
  ignorar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: unknown) {
    return this.service.ignorar(user.tenantId, unidade, dto, ator(user));
  }

  @Post('desfazer')
  @HttpCode(200)
  @Roles(...QUEM_CONFERE)
  desfazer(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: unknown) {
    return this.service.desfazer(user.tenantId, unidade, dto, ator(user));
  }

  @Post('usar-preco-do-app')
  @HttpCode(200)
  @Roles(...QUEM_CONFERE)
  usarPrecoDoApp(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: unknown) {
    exigirVerValores(user);
    return this.service.usarPrecoDoApp(user.tenantId, unidade, dto, ator(user));
  }

  @Post('mandar-preco-ao-app')
  @HttpCode(200)
  @Roles(...QUEM_CONFERE)
  mandarPrecoAoApp(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: unknown) {
    exigirVerValores(user);
    return this.service.mandarPrecoAoApp(user.tenantId, unidade, dto, ator(user));
  }

  @Post('tirar-do-app')
  @HttpCode(200)
  @Roles(...QUEM_CONFERE)
  tirarDoApp(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: unknown) {
    return this.service.tirarDoApp(user.tenantId, unidade, dto, ator(user));
  }

  // As fotos dos apps pela última leitura (R3 F6): `produtoId → endereço` por app. Sem a conferência ligada, vazio.
  @Get('fotos')
  @Roles(...QUEM_CONFERE)
  fotos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.service.fotos(user.tenantId, unidade);
  }

  // "Mandar esta foto à 99" (R3 F6): a foto do Regem vai à 99 pelo endereço público dela (a fila da 99).
  @Post('foto-99')
  @HttpCode(200)
  @Roles(...QUEM_CONFERE)
  mandarFotoA99(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: unknown) {
    return this.service.mandarFotoA99(user.tenantId, unidade, dto, ator(user));
  }

  // "Mandar esta foto ao iFood" (R3 F6b): pela porta do Orzuni, na hora (`item_foto_definir`, `catalogo.escrever`).
  @Post('foto-ifood')
  @HttpCode(200)
  @Roles(...QUEM_CONFERE)
  mandarFotoAoIfood(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: unknown) {
    return this.service.mandarFotoAoIfood(user.tenantId, unidade, dto, ator(user));
  }

  // "Usar esta foto no Regem" (R3 G1): a foto do app (da última leitura) vem para o armazenamento do Regem; a tela põe o
  // endereço novo no campo da foto e a pessoa salva.
  @Post('usar-foto')
  @HttpCode(200)
  @Roles(...QUEM_CONFERE)
  usarFotoDoApp(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: unknown) {
    return this.service.usarFotoDoApp(user.tenantId, unidade, dto, ator(user));
  }

  // "Ligar a um produto" e "Corrigir o código" (R3 F4b): o produto ganha o código do item do app e copia o preço e a pausa
  // de lá (o preço muda no Regem: pede "Ver valores em R$").
  @Post('ligar')
  @HttpCode(200)
  @Roles(...QUEM_CONFERE)
  ligar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: unknown) {
    exigirVerValores(user);
    return this.service.ligar(user.tenantId, unidade, dto, ator(user));
  }

  // "Marcar os que batem pelo código" (protótipo `regem-conferir-marcar-pelo-codigo.html`): o produto "sem a marca" fica
  // marcado "Está no <app>" e copia a pausa e o preço de lá, sem mandar nada ao app (o preço muda no Regem: pede "Ver
  // valores em R$" — MP-6).
  @Post('marcar-pelo-codigo')
  @HttpCode(200)
  @Roles(...QUEM_CONFERE)
  marcarPeloCodigo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: unknown) {
    exigirVerValores(user);
    return this.service.marcarPeloCodigo(user.tenantId, unidade, dto, ator(user));
  }

  // Quantos produtos estão "sem a marca" em cada app pela última leitura (o aviso de Produtos e preços — MP-10). Só lê.
  @Get('sem-marca')
  @Roles(...QUEM_CONFERE)
  semMarca(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.service.semMarca(user.tenantId, unidade);
  }
}
