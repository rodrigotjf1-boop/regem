import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePermUmaDe } from '../../auth/require-perm.decorator';
import { TerminalAtual } from '../../auth/terminal-atual.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AvisoDaContaService } from './aviso-da-conta.service';

// O AVISO NA HORA DE LANÇAR (regras do salão, fase ST2; protótipo `mockups/regem-salao-e-treino.html`; mig 658): o Balcão, a comanda, a mesa e o
// garçom perguntam ao abrir. Sobe na NUVEM e no SERVIDOR DA LOJA. Desligado ou sem a tabela, responde `ligado: false`, e a tela não muda.
@Controller('aviso-da-conta')
@UseGuards(JwtAuthGuard, PermissoesGuard)
@RequirePermUmaDe('pdv', 'mesas')
export class AvisoDaContaController {
  constructor(private readonly service: AvisoDaContaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  ler(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @TerminalAtual() terminalId: string | null) {
    return this.service.ler(user.tenantId, unidade, terminalId);
  }
}
