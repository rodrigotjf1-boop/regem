import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { CamerasDoFarolService } from './cameras-do-farol.service';
import { lerPelaPorta, VerAsCamerasDto } from './dto/caixa.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CONFIGURAÇÕES › DADOS E CÂMERAS › CÂMERAS, "Como elas estão" (fase OL3; protótipo `mockups/regem-camera-e-foto.html`, aba "As câmeras"; mig 667). Só
// NUVEM. O presidente vê as de todas as lojas; o gerente, as da dele, quando o ajuste de lá deixa, e sem nada do que é do caixa. Sem imagem, endereço de
// câmera nem senha de gravador. Sem `CAIXA_CONFERIDO=1`, a rota responde que não existe.
@Controller('camera-e-foto/cameras')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente', 'gerente')
export class CamerasDoFarolController {
  constructor(private readonly cameras: CamerasDoFarolService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  ver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.cameras.ver(user, unidade, lerPelaPorta(VerAsCamerasDto, q).lojaId);
  }
}
