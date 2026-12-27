import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { idDaRota, lerPelaPorta } from '../cozinha/dto/cozinha.dto';
import { fonteDaRota, PrazoDaEtiquetaDto } from './dto/prazo-da-etiqueta.dto';
import { EtiquetaValidadeService } from './etiqueta-validade.service';
import { PrazosDaEtiquetaService } from './prazos-da-etiqueta.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
const GESTAO = ['presidente', 'gerente', 'supervisao'];
// Ponto de baixa: equipamento com leitor óptico na rede da loja. Aberto aos quatro
// papéis, mas travado pela permissão `desperdicio` — ligada na gestão e, na execução, só
// quando o presidente libera no perfil (decisão do dono).
const TODOS = ['presidente', 'gerente', 'supervisao', 'execucao'];

// Os decorators ficam em CADA rota, não na classe: uma permissão declarada na classe não
// tem como ser anulada num método (o guard devolve a da classe quando o método não tem a
// sua). Duas famílias:
//  • GESTÃO — template, fontes, listagem e criação de etiqueta: perfil de gestão E o
//    pacote de permissões configurável (#49).
//  • PONTO DE BAIXA — buscar, ler, abrir, finalizar e perda: os quatro papéis, travados
//    pela permissão `desperdicio` (não pela de estoque, que a execução não tem e que é
//    ampla demais). A perda grava quem registrou e em qual ponto (mig 251).
@Controller('etiquetas-validade')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
export class EtiquetaValidadeController {
  constructor(
    private readonly service: EtiquetaValidadeService,
    private readonly prazos: PrazosDaEtiquetaService,
  ) {}

  @Get('template')
  @Roles(...GESTAO)
  @RequirePerm('estoque', 'ver')
  template(@CurrentUser() user: AuthUser) {
    return this.service.getTemplate(user.tenantId);
  }

  @Put('template')
  @Roles(...GESTAO)
  @RequirePerm('estoque', 'editar')
  salvarTemplate(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.salvarTemplate(user.tenantId, dto);
  }

  @Get('fontes')
  @Roles(...GESTAO)
  @RequirePerm('estoque', 'ver')
  fontes(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.fontes(user.tenantId, atual);
  }

  // O prazo cadastrado contra o máximo do estado da loja (mig 628): a tela avisa e propõe a troca; gerar a etiqueta não passa por aqui.
  @Get('prazos')
  @Roles(...GESTAO)
  @RequirePerm('estoque', 'ver')
  lerPrazos(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.prazos.ler(user.tenantId, atual);
  }

  @Put('prazos/:fonte/:id')
  @Roles(...GESTAO)
  @RequirePerm('estoque', 'editar')
  mudarPrazo(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('fonte') fonte: string, @Param('id') id: string, @Body() dto: unknown) {
    return this.prazos.mudar(user, atual, fonteDaRota(fonte), idDaRota(id), lerPelaPorta(PrazoDaEtiquetaDto, dto));
  }

  // `?situacao=vivas` = só as fechadas e em uso (a aba Etiquetas). Sem o parâmetro, as 300 mais
  // recentes de qualquer situação, como sempre foi.
  // Com `busca`, `filtro`, `limite` ou `apos` (EST-R4-06), só as vivas, buscadas e filtradas AQUI, por página — a resposta traz
  // `{ etiquetas, total, filtrados, contagens, proximo }`. Sem nenhum deles, a lista de sempre.
  @Get()
  @ApiQuery({ name: 'situacao', required: false, enum: ['vivas'], description: 'Só as etiquetas fechadas e em uso, por ordem de validade.' })
  @ApiQuery({ name: 'busca', required: false, description: 'Parte do produto ou do código (liga o modo por página).' })
  @ApiQuery({ name: 'filtro', required: false, enum: ['vencidas', 'vencem_ate_amanha', 'em_uso', 'fechadas'], description: 'A situação (liga o modo por página).' })
  @ApiQuery({ name: 'limite', required: false, description: 'Quantas por página (1–500; padrão 200).' })
  @ApiQuery({ name: 'apos', required: false, description: 'Onde a página começa: o `proximo` da página anterior.' })
  @Roles(...GESTAO)
  @RequirePerm('estoque', 'ver')
  listar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('situacao') situacao?: string,
    @Query('busca') busca?: string,
    @Query('filtro') filtro?: string,
    @Query('limite') limite?: string,
    @Query('apos') apos?: string,
  ) {
    const porPagina = [busca, filtro, limite, apos].some((v) => v != null && v !== '');
    return this.service.listar(user.tenantId, atual, situacao === 'vivas', porPagina ? { busca, filtro, limite, apos } : undefined);
  }

  @Post()
  @Roles(...GESTAO)
  @RequirePerm('estoque', 'editar')
  criar(@CurrentUser() user: AuthUser, @Body() dto: any, @UnidadeAtual() atual: string | null) {
    return this.service.criar(user.tenantId, user.colaboradorId, dto, atual);
  }

  // Leitura do código (baixa por uso).
  @Post('ler')
  @Roles(...TODOS)
  @RequirePerm('desperdicio')
  ler(@CurrentUser() user: AuthUser, @Body() dto: any) {
    // `chave`: a tentativa de leitura (EST-R3-04) — a mesma leitura repetida devolve o que a 1ª fez.
    return this.service.lerCodigo(user.tenantId, user.colaboradorId, dto?.codigo, dto?.chave);
  }

  // Busca por código (read-only) — o Ponto de baixa lê, mostra e decide a ação.
  @Post('buscar')
  @Roles(...TODOS)
  @RequirePerm('desperdicio')
  buscar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.buscarPorCodigo(user.tenantId, dto?.codigo);
  }

  // Abrir por id (fechado → em uso; reimprime se a validade após aberto encurtar).
  @Post(':id/abrir')
  @Roles(...TODOS)
  @RequirePerm('desperdicio')
  abrir(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.abrir(user.tenantId, user.colaboradorId, id);
  }

  @Post(':id/finalizar')
  @Roles(...TODOS)
  @RequirePerm('desperdicio')
  finalizar(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.finalizar(user.tenantId, user.colaboradorId, id);
  }

  @Post(':id/perda')
  @Roles(...TODOS)
  @RequirePerm('desperdicio')
  perda(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @UnidadeAtual() atual: string | null,
    @Body() dto: any,
  ) {
    const q = dto?.quantidade != null && dto.quantidade !== '' ? Number(dto.quantidade) : undefined;
    return this.service.perda(user.tenantId, user.colaboradorId, id, atual, q);
  }
}
