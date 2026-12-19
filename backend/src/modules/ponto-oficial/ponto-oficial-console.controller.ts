import { Controller, Get, UseGuards } from '@nestjs/common';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { DistribuicaoGuard, PerfilDist, PerfilDistGuard } from '../distribuicao/distribuicao.guard';
import { PontoOficialConsoleService } from './ponto-oficial-console.service';

// O PONTO OFICIAL NO CONSOLE DA DMS (PS-10): a Diretoria e o Técnico veem, por empresa, a ligação e as contagens — nada de
// pessoa. Token de loja → 401 (o `DistribuicaoGuard` só aceita o escopo `distribuicao`); outro perfil do console → 403.
@Controller('distribuicao/ponto-oficial')
@CloudOnly()
@UseGuards(DistribuicaoGuard, PerfilDistGuard)
@PerfilDist('diretoria', 'tecnico')
export class PontoOficialConsoleController {
  constructor(private readonly console: PontoOficialConsoleService) {}

  @Get()
  visao() {
    return this.console.visao();
  }
}
