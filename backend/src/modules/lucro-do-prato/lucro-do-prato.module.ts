import { Module } from '@nestjs/common';
import { ConferenciaModule } from '../conferencia/conferencia.module';
import { ProdutoModule } from '../produto/produto.module';
import { CustoQueMudouService } from './custo-que-mudou.service';
import { InflacaoRotina } from './inflacao.rotina';
import { LucroAjustesService } from './lucro-ajustes.service';
import { LucroDoPratoController } from './lucro-do-prato.controller';
import { LucroDoPratoService } from './lucro-do-prato.service';
import { LucroParaAvisarService } from './lucro-para-avisar.service';
import { LucroPinService } from './lucro-pin.service';
import { LucroPrecoService } from './lucro-preco.service';
import { LucroReajusteService } from './lucro-reajuste.service';
import { QuadroDoLucroService } from './quadro-do-lucro.service';

// Quanto sobra de cada prato em cada lugar, o preço novo com a prévia e o PIN, e a volta por 30 dias (mig 645). Só NUVEM: registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321). O preço muda pelo `ProdutoService` de sempre, e
// as taxas são as de "Taxas e margem". Quem precisar da sobra de um prato lê pelo `QuadroDoLucroService`: a conta é uma só. O que há para avisar
// sai pelo `LucroParaAvisarService`, que o Mister lê.
@Module({
  imports: [ProdutoModule, ConferenciaModule],
  controllers: [LucroDoPratoController],
  providers: [
    QuadroDoLucroService, LucroPinService, LucroPrecoService, LucroReajusteService, LucroAjustesService, LucroDoPratoService, InflacaoRotina, CustoQueMudouService, LucroParaAvisarService,
  ],
  exports: [QuadroDoLucroService, LucroPrecoService, LucroParaAvisarService],
})
export class LucroDoPratoModule {}
