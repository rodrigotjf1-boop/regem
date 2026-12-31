import { Body, ConflictException, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { vagasEmOrdem } from '../../common/vagas-em-ordem';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ModuloGuard } from '../../auth/modulo.guard';
import { RequireModulo } from '../../auth/require-modulo.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { MODULO_VAGAS, VagasService } from './vagas.service';
import { VagasAvisoService } from './vagas-aviso.service';
import { DecisaoService } from './decisao/decisao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A página PÚBLICA de vagas (sem login): `/v/<codigo>` no front. O código da página identifica a loja; só responde com a
// página LIGADA e o módulo ligado. O envio da ficha tem limite curto por IP (o mesmo celular reenvia, um robô não).
@Controller('publico/vagas')
@CloudOnly()
export class VagasPublicoController {
  constructor(private readonly vagas: VagasService) {}

  @Get(':codigo')
  @Throttle({ default: { ttl: 60000, limit: 60 } })
  pagina(@Param('codigo') codigo: string) {
    return this.vagas.paginaPublica(codigo);
  }

  @Post(':codigo/ficha')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  ficha(@Param('codigo') codigo: string, @Body() dto: any) {
    return this.vagas.receberFicha(codigo, dto);
  }

  // F5a (mig 430): a página aberta conta uma abertura (uma por aparelho por dia — o cookie do dia na página). Limite por IP
  // folgado (a rede da loja, um Wi-Fi aberto), mas que segura um robô.
  @Post(':codigo/abertura')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  abertura(@Param('codigo') codigo: string, @Body() dto: any) {
    return this.vagas.contarAbertura(codigo, dto);
  }
}

// Pessoas › Candidatos (a loja). Dado pessoal de candidato: só com a permissão `candidatos` (gerente e presidente por
// padrão; supervisão só se o presidente liberar no perfil) e com o módulo "Vagas e candidatos" ligado na loja. A loja é a
// do usuário (presidente: a escolhida no topo; na rede, a lista mostra todas e os ajustes pedem uma loja).
@Controller('vagas')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
@RequirePerm('candidatos')
@RequireModulo(MODULO_VAGAS)
export class VagasController {
  constructor(
    private readonly vagas: VagasService,
    private readonly aviso: VagasAvisoService,
    private readonly decisoes: DecisaoService,
  ) {}

  @Get('candidatos')
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.vagas.lista(user.tenantId, unidade);
  }

  // F5b: a condução dos aprovados e dos contratados nos últimos 30 dias (o valor que informaram × os dias da escala). Vem
  // ANTES de `candidatos/:id`, senão o `:id` pegaria "conducao".
  @Get('candidatos/conducao')
  conducao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.vagas.conducao(user.tenantId, unidade);
  }

  @Get('candidatos/:id')
  ficha(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.vagas.ficha(user.tenantId, unidade, id);
  }

  @Patch('candidatos/:id/situacao')
  situacao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.vagas.mudarSituacao(user, unidade, id, dto);
  }

  @Post('candidatos/:id/anotacao')
  anotacao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.vagas.anotar(user, unidade, id, dto);
  }

  @Post('candidatos/:id/entrevista')
  entrevista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.vagas.marcarEntrevista(user, unidade, id, dto);
  }

  // F4: Contratar cria o colaborador com o que a ficha tem (presidente ou gerente com "Cadastros" — o serviço confere). Com o
  // módulo "Contratação" ligado na loja (frente 2), o corpo leva o vínculo e as horas, e o serviço exige "Admissões".
  @Post('candidatos/:id/contratar')
  @Roles('presidente', 'gerente')
  contratar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.vagas.contratar(user, unidade, id, dto);
  }

  // Frente 1 da contratação: a DECISÃO sobre o candidato (seguir no intermitente, numa vaga CLT aberta, ou não seguir com o
  // motivo da lista) com o PIN da própria pessoa. Só presidente e gerente (o serviço confere o nível de novo — V96); as
  // senhas erradas contam por pessoa (5 em 15 min travam — 423). Não volta atrás.
  @Post('candidatos/:id/decisao')
  @Roles('presidente', 'gerente')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  decisao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.decisoes.decidir(user, unidade, id, dto);
  }

  // "Já respondi": a loja falou com o candidato que pediu uma pessoa (ou a explicação da decisão).
  @Post('candidatos/:id/pessoa-respondida')
  @HttpCode(200)
  pessoaRespondida(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.vagas.pessoaRespondida(user, unidade, id);
  }

  // "A conversa" da ficha: as mensagens do WhatsApp da loja com o candidato nos últimos 90 dias, só para ler. Lê o WhatsApp
  // (a Evolution, na conexão por QR Code): limite por minuto.
  @Get('candidatos/:id/conversa')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  conversa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.vagas.conversa(user.tenantId, unidade, id);
  }

  // F2: medir de novo a distância até a loja (mapa auto-hospedado). Chama o Nominatim e o OSRM: limite por minuto.
  @Post('candidatos/:id/distancia')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  distancia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.vagas.medirDeNovo(user.tenantId, unidade, id);
  }

  // Apagar os dados (LGPD) — irreversível: só gerente e presidente.
  @Delete('candidatos/:id')
  @Roles('presidente', 'gerente')
  apagar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.vagas.apagar(user, unidade, id);
  }

  @Get('pagina')
  pagina(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.vagas.pagina(user.tenantId, unidade);
  }

  // O que o candidato vê (e o que liga a página na internet): só gerente e presidente.
  @Put('pagina')
  @Roles('presidente', 'gerente')
  salvarPagina(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.vagas.salvarPagina(user, unidade, dto);
  }

  @Get('qr')
  qrs(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.vagas.qrs(user.tenantId, unidade);
  }

  // F5a: "De onde vêm as fichas" — aberturas e fichas por origem no período (?dias=7|30|90).
  @Get('aberturas')
  aberturas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query('dias') dias?: string) {
    return this.vagas.aberturas(user.tenantId, unidade, dias);
  }

  // F4b, parte 1: quem do banco de talentos pode ser avisado de uma função aberta (?funcao=chapeiro) e "Marquei como avisado".
  // F4b parte 2 (mig 438): a leitura traz também por onde o aviso sai (a via do número de marketing) e quem já está na fila.
  @Get('banco/aviso')
  async avisoDoBanco(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query('funcao') funcao?: string) {
    return this.aviso.comAFila(user.tenantId, unidade, await this.vagas.avisoDoBanco(user.tenantId, unidade, funcao));
  }

  @Post('banco/aviso')
  @HttpCode(200)
  marcarAvisado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.vagas.marcarAvisado(user, unidade, dto);
  }

  // F4b parte 2: "Avisar pelo número de marketing" (a fila, uma por vez no ritmo das campanhas) e "Enviar o modelo à Meta".
  @Post('banco/aviso/fila')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  avisarPeloMarketing(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    // Com as vagas em ordem, este aviso custa e é do presidente, com o PIN (`vagas-em-ordem/avisar-o-banco.service.ts`): por aqui ninguém passa por fora.
    if (vagasEmOrdem()) throw new ConflictException({ message: 'Avise o banco de talentos pela vaga aberta, no alto de Candidatos. Atualize a tela.', code: 'AVISAR_PELA_VAGA' });
    return this.aviso.enfileirar(user, unidade, dto);
  }

  @Post('banco/aviso/modelo')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  pedirModeloDaVaga(@CurrentUser() user: AuthUser) {
    return this.aviso.pedirModelo(user);
  }

  @Post('qr')
  @Roles('presidente', 'gerente')
  criarQr(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.vagas.criarQr(user, unidade, dto);
  }

  @Delete('qr/:id')
  @Roles('presidente', 'gerente')
  apagarQr(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.vagas.apagarQr(user, unidade, id);
  }
}
