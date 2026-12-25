import { Module } from '@nestjs/common';
import { ProdutoModule } from '../produto/produto.module';
import { RelatoriosModule } from '../relatorios/relatorios.module';
import { FiscalConferenciaAjustesService } from './fiscal-conferencia-ajustes.service';
import { FiscalConferenciaContadorService } from './fiscal-conferencia-contador.service';
import { FiscalConferenciaCorrecaoService } from './fiscal-conferencia-correcao.service';
import { FiscalConferenciaPinService } from './fiscal-conferencia-pin.service';
import { FiscalConferenciaController } from './fiscal-conferencia.controller';
import { FiscalConferenciaService } from './fiscal-conferencia.service';

// A conferência fiscal dos produtos (mig 614). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` e nenhum outro
// módulo o importa (ERR-321: importado por outro, a rota subiria também no servidor da loja). O código corrigido é gravado pelo serviço
// do cadastro (`ProdutoModule`) e desce à loja como qualquer mudança dele; a venda é a do relatório (`RelatoriosModule`). O PIN de
// aprovação é o do Mister (as funções de `mister-aprovacao.service.ts`, sem o módulo); a auditoria vem do módulo global. Nada daqui
// importa o módulo fiscal: a conferência usa as REGRAS da emissão, nunca a emissão.
@Module({
  imports: [ProdutoModule, RelatoriosModule],
  controllers: [FiscalConferenciaController],
  providers: [
    FiscalConferenciaService, FiscalConferenciaContadorService, FiscalConferenciaCorrecaoService, FiscalConferenciaPinService,
    FiscalConferenciaAjustesService,
  ],
})
export class FiscalConferenciaModule {}
