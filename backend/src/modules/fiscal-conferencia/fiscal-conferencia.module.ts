import { Module } from '@nestjs/common';
import { FiscalModule } from '../fiscal/fiscal.module';
import { ProdutoModule } from '../produto/produto.module';
import { RelatoriosModule } from '../relatorios/relatorios.module';
import { FiscalConferenciaAjustesService } from './fiscal-conferencia-ajustes.service';
import { FiscalConferenciaContadorService } from './fiscal-conferencia-contador.service';
import { FiscalConferenciaCorrecaoService } from './fiscal-conferencia-correcao.service';
import { FiscalConferenciaDentroForaService } from './fiscal-conferencia-dentro-fora.service';
import { FiscalConferenciaNotaTesteService } from './fiscal-conferencia-nota-teste.service';
import { FiscalConferenciaPinService } from './fiscal-conferencia-pin.service';
import { FiscalConferenciaController } from './fiscal-conferencia.controller';
import { FiscalConferenciaService } from './fiscal-conferencia.service';

// A conferência fiscal dos produtos (mig 614). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` e nenhum outro
// módulo o importa (ERR-321: importado por outro, a rota subiria também no servidor da loja). O código corrigido é gravado pelo serviço
// do cadastro (`ProdutoModule`) e desce à loja como qualquer mudança dele; a venda é a do relatório (`RelatoriosModule`). O PIN de
// aprovação é o do Mister (as funções de `mister-aprovacao.service.ts`, sem o módulo); a auditoria vem do módulo global. Da emissão
// (`FiscalModule`), só a nota de teste, no ambiente de teste (FR-8): o resto usa as REGRAS dela, nunca ela.
@Module({
  imports: [FiscalModule, ProdutoModule, RelatoriosModule],
  controllers: [FiscalConferenciaController],
  providers: [
    FiscalConferenciaService, FiscalConferenciaContadorService, FiscalConferenciaCorrecaoService, FiscalConferenciaPinService,
    FiscalConferenciaAjustesService, FiscalConferenciaNotaTesteService, FiscalConferenciaDentroForaService,
  ],
})
export class FiscalConferenciaModule {}
