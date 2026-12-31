import { Module } from '@nestjs/common';
import { ComprasModule } from '../compras/compras.module';
import { ComprasPinService } from '../compras-prontas/compras-pin.service';
import { DesfechoService } from '../compras-prontas/envio/desfecho.service';
import { EntregaService } from '../compras-prontas/envio/entrega.service';
import { ConferenciaModule } from '../conferencia/conferencia.module';
import { GraphModule } from '../graph/graph.module';
import { ProdutoModule } from '../produto/produto.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { ConsumoController } from './consumo/consumo.controller';
import { ConsumoService } from './consumo/consumo.service';
import { QuedasDaInternetRotina } from './consumo/quedas.rotina';
import { RelogioFotoService } from './consumo/relogio-foto.service';
import { RelogioRotina } from './consumo/relogio.rotina';
import { RelogioService } from './consumo/relogio.service';
import { ContasParaAvisarService } from './contas-para-avisar.service';
import { CustoQueMudouService } from './custo-que-mudou.service';
import { InflacaoRotina } from './inflacao.rotina';
import { LucroAjustesService } from './lucro-ajustes.service';
import { LucroDoPratoController } from './lucro-do-prato.controller';
import { LucroDoPratoService } from './lucro-do-prato.service';
import { LucroParaAvisarService } from './lucro-para-avisar.service';
import { LucroPeloMisterService } from './lucro-pelo-mister.service';
import { LucroPinService } from './lucro-pin.service';
import { LucroPrecoService } from './lucro-preco.service';
import { LucroReajusteService } from './lucro-reajuste.service';
import { QuadroDoLucroService } from './quadro-do-lucro.service';
import { PerguntasService } from './taxas/perguntas.service';
import { TaxasController } from './taxas/taxas.controller';
import { TaxasService } from './taxas/taxas.service';

// Quanto sobra de cada prato em cada lugar, o preço novo com a prévia e o PIN, e a volta por 30 dias (mig 645). Só NUVEM: registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321). O preço muda pelo `ProdutoService` de sempre, e
// as taxas são as de "Taxas e margem". Quem precisar da sobra de um prato lê pelo `QuadroDoLucroService`: a conta é uma só. O que há para avisar
// sai pelo `LucroParaAvisarService`, e o que a pessoa pergunta ou pede na conversa, pelo `LucroPeloMisterService`: o Mister lê os dois.
//
// "Vale e maquininha" (`taxas/`, mig 659) lê o que a conciliação guarda. A pergunta à operadora sai pelo envio numerado das compras: a entrega, o
// desfecho e o PIN são os de lá (só dependem do banco e do WhatsApp da loja), e a rotina que completa o que ficou no meio também.
//
// "Contas de consumo" (`consumo/`, mig 659) lê o que o leitor de documentos guardou de cada conta, e a foto do relógio da água passa pela leitura de
// fotos que já existe (o DMS Graph). As contas que não chegaram vêm de Contas a pagar, que é global.
@Module({
  imports: [ProdutoModule, ConferenciaModule, ComprasModule, WhatsappModule, GraphModule],
  controllers: [LucroDoPratoController, TaxasController, ConsumoController],
  providers: [
    QuadroDoLucroService, LucroPinService, LucroPrecoService, LucroReajusteService, LucroAjustesService, LucroDoPratoService, InflacaoRotina, CustoQueMudouService, LucroParaAvisarService,
    TaxasService, PerguntasService, EntregaService, DesfechoService, ComprasPinService,
    ConsumoService, RelogioService, RelogioFotoService, RelogioRotina, QuedasDaInternetRotina, ContasParaAvisarService, LucroPeloMisterService,
  ],
  exports: [QuadroDoLucroService, LucroPrecoService, LucroParaAvisarService, LucroPeloMisterService],
})
export class LucroDoPratoModule {}
