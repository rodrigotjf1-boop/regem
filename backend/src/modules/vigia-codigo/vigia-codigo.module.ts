import { Module } from '@nestjs/common';
import { VigiaCodigoController } from './vigia-codigo.controller';
import { VigiaCodigoService } from './vigia-codigo.service';
import { VigiaNoHubService } from './vigia-no-hub.service';
import { VigiasNoHubService } from './vigias-no-hub.service';

/**
 * O vigia de código no console (protótipo `mockups/regem-vigia-de-codigo.html`, aprovado em 09/12/2026; mig 572 `@cloud-only`).
 * A porta da entrega fica aqui; as rotas do console (aba "Vigia de código") ficam no controlador da distribuição, que importa
 * este módulo. Não confundir com o `VigiaModule` (o vigia do servidor da loja, mig 414).
 */
@Module({
  controllers: [VigiaCodigoController],
  // O `VigiaNoHubService` leva a lista e cada volta à fila de achados do hub e lê de volta o que foi decidido (mig 597).
  // O `VigiasNoHubService` leva os outros vigias do Regem (dependências, incidentes da loja, auditor e provas) à mesma fila.
  providers: [VigiaCodigoService, VigiaNoHubService, VigiasNoHubService],
  exports: [VigiaCodigoService],
})
export class VigiaCodigoModule {}
