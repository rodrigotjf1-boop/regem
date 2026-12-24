import { Global, Module } from '@nestjs/common';
import { PORTA_DAS_CONTAS } from '../../common/contas-conferidas';
import { FinanceiroModule } from '../financeiro/financeiro.module';
import { FornecedorModule } from '../fornecedor/fornecedor.module';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { ContasAPagarController } from './contas-a-pagar.controller';
import { ContasAPagarRotina } from './contas-a-pagar.rotina';
import { ContasAPagarService } from './contas-a-pagar.service';
import { ContasDeTodoMesService } from './contas-de-todo-mes.service';
import { ContasLeituraService } from './contas-leitura.service';
import { ContasPeloMisterService } from './contas-pelo-mister.service';
import { FornecedorRecebeController } from './fornecedor-recebe.controller';
import { FornecedorRecebeService } from './fornecedor-recebe.service';
import { GravacaoDasContas } from './gravacao-das-contas.service';
import { PinDasContasService } from './pin-das-contas.service';
import { QuemCobraService } from './quem-cobra.service';
import { QuemRecebeService } from './quem-recebe.service';
import { VoltaDasContasService } from './volta-das-contas.service';

// Contas a pagar com a conferência de quem recebe (fase C1; mig 613). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` e
// NENHUM outro módulo o importa (ERR-321: importado por um que sobe na loja, as rotas subiriam lá também). GLOBAL por isso mesmo: o
// Recebimento e o Pedido de compra, que sobem nos dois lados, recebem a porta pelo símbolo `PORTA_DAS_CONTAS` com `@Optional()` — no
// servidor da loja ele não existe, e a conta da mercadoria nasce como sempre. O Mister recebe o `ContasPeloMisterService`, também opcional.
@Global()
@Module({
  imports: [FinanceiroModule, FornecedorModule, VencimentoRegrasModule],
  controllers: [ContasAPagarController, FornecedorRecebeController],
  providers: [
    QuemRecebeService,
    GravacaoDasContas,
    PinDasContasService,
    ContasLeituraService,
    ContasAPagarService,
    ContasPeloMisterService,
    FornecedorRecebeService,
    QuemCobraService,
    ContasDeTodoMesService,
    VoltaDasContasService,
    ContasAPagarRotina,
    { provide: PORTA_DAS_CONTAS, useExisting: QuemRecebeService },
  ],
  exports: [PORTA_DAS_CONTAS, ContasLeituraService, ContasPeloMisterService],
})
export class ContasAPagarModule {}
