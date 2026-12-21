import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { empresasDoAtendente } from '../atendente/atendente.regras';
import { AgentesService, type ParadaNaTela } from './agentes.service';

// OS AGENTES PARADOS, NA TELA (protótipo `prototipos/agentes.html` do hub, "O que a loja lê"): a faixa no alto da tela quando o
// Mister está parado (presidente e gerente) e a faixa em Atendimento quando o atendente virtual está parado (todos os perfis
// que abrem o Atendimento). Uma leitura só para as duas. Diz o EFEITO, nunca o porquê: quem parou, o limite e a suspeita são da
// DMS. A supervisão e a execução não recebem nada do Mister (`mister: null`), como no resto das telas dele. A empresa que o
// atendente do Regem não atende nunca lê que ele parou: lá, não é ele quem responde.
@Controller('agentes')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AgentesController {
  constructor(private readonly agentes: AgentesService) {}

  @Get('parados')
  @CloudOnly()
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  async parados(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null): Promise<{ mister: ParadaNaTela | null; atendente: ParadaNaTela }> {
    const { mister, atendente } = await this.agentes.naTela(user.tenantId, unidadeId ?? null);
    const quem = empresasDoAtendente();
    const usaOAtendente = quem === 'todas' || quem.has(user.tenantId.toLowerCase());
    return {
      mister: user.categoria === 'presidente' || user.categoria === 'gerente' ? mister : null,
      atendente: usaOAtendente ? atendente : { parado: false, lojas: null },
    };
  }
}
