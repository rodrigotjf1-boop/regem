import { Controller, Get, UseGuards } from '@nestjs/common';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { PontoOficialLeituraService } from './ponto-oficial-leitura.service';

// O "MEU PONTO" NA LOJA DA SECULLUM (protótipo `regem-ponto-secullum.html`, aba "Terminal do Regem" › "Meu ponto", aprovado pelo
// dono em 19/12/2026): as batidas da PRÓPRIA pessoa na Secullum, dos últimos 7 dias — sempre o colaborador do token, de qualquer
// nível; não há parâmetro para pedir outra pessoa. Só nuvem: as cópias da Secullum (mig 588) não descem para o servidor da loja
// (lá, a tela mostra só a nota de abrir no Regem da nuvem).
@Controller('ponto-oficial/meu')
@CloudOnly()
@UseGuards(JwtAuthGuard)
export class PontoOficialMeuController {
  constructor(private readonly leitura: PontoOficialLeituraService) {}

  @Get('batidas')
  batidas(@CurrentUser() user: AuthUser) {
    return this.leitura.minhasBatidas(user.tenantId, user.colaboradorId);
  }
}
