import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { DesperdicioService } from './desperdicio.service';
import { CreateDesperdicioDto } from './dto/create-desperdicio.dto';
import { MOTIVOS_DESPERDICIO, exigirMotivo } from './motivos';

// O custo (base do valor da perda em R$) só sai para quem tem "ver valores em R$" — a MESMA projeção na lista e na resposta
// do registro (EST-R2-04, auditoria do Estoque, 29/11/2026: o POST devolvia a linha inteira, com o custo que a lista escondia).
// O custo continua gravado no registro para o uso interno (relatórios, CMV); só a resposta muda.
export function semCustoSeNaoVe<T extends { custoUnitario?: unknown }>(user: AuthUser, linha: T): T {
  return user.permissoes?.ver_financeiro ? linha : { ...linha, custoUnitario: null };
}

@Controller('desperdicios')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
export class DesperdicioController {
  constructor(private readonly service: DesperdicioService) {}

  // Registro de desperdício: gestão com a permissão `desperdicio` e, quando o presidente
  // libera no perfil, a execução (decisão do dono). Antes a rota listava execucao nos
  // papéis mas exigia `estoque.criar` — permissão ampla demais (também cria insumo) e que
  // nem a supervisão padrão tinha. O rastro (quem, onde, quando) é gravado sempre.
  @Post()
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  @RequirePerm('desperdicio')
  create(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Body() dto: CreateDesperdicioDto,
  ) {
    // Motivo é da LISTA (motivos.ts): o que vier de fora dela é recusado, não vira motivo novo.
    // Sem motivo continua valendo (campo opcional).
    const motivo = dto.motivo === undefined || dto.motivo.trim() === '' ? undefined : exigirMotivo(dto.motivo);
    return this.service
      .create(user.tenantId, { ...dto, motivo }, atual, undefined, user.colaboradorId)
      .then((linha) => semCustoSeNaoVe(user, linha));
  }

  // Lista fechada de motivos (a tela não guarda cópia). Mesma permissão do registro.
  @Get('motivos')
  @RequirePerm('desperdicio')
  motivos() {
    return { motivos: [...MOTIVOS_DESPERDICIO] };
  }

  // O dia de hoje NA LOJA (o fuso gravado dela — EST-R4-10): a data que a gaveta mostra enquanto ninguém a escolhe. Mesma
  // permissão do registro. A gaveta não manda essa data: sem a escolhida, o servidor grava o dia da loja na hora de gravar.
  @Get('hoje')
  @RequirePerm('desperdicio')
  hoje(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.hoje(user.tenantId, atual).then((hoje) => ({ hoje }));
  }

  // `?inicio=AAAA-MM-DD&fim=AAAA-MM-DD` (ou `?dias=N`) limita pela data do desperdício; sem eles, tudo.
  // O custo (base do valor da perda em R$) só sai para quem tem "ver valores em R$" — a mesma
  // regra da lista de produtos. Antes saía para qualquer um com a tela de estoque.
  @Get()
  @RequirePerm('estoque', 'ver')
  async findAll(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
    @Query('dias') dias?: string,
  ) {
    // `?dias=N` (EST-R1-97 R2): os últimos N dias no dia da LOJA, resolvidos aqui — a tela não sabe o fuso dela.
    const periodo = await this.service.periodoDaLista(user.tenantId, atual, { inicio, fim, dias });
    return this.service.findAll(user, atual, periodo).then((lista) => lista.map((d) => semCustoSeNaoVe(user, d)));
  }
}
