import { Module } from '@nestjs/common';
import { CardapioModule } from '../cardapio/cardapio.module';
import { CozinhaModule } from '../cozinha/cozinha.module';
import { EtiquetaValidadeModule } from '../etiqueta-validade/etiqueta-validade.module';
import { GraphModule } from '../graph/graph.module';
import { MidiaModule } from '../midia/midia.module';
import { ProdutoModule } from '../produto/produto.module';
import { PublicarIntegracoesModule } from '../publicar-integracoes/publicar-integracoes.module';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { VencimentosModule } from '../vencimentos/vencimentos.module';
import { AjustesDosAlimentosService } from './ajustes.service';
import { AlimentosMisterService } from './alimentos-mister.service';
import { AlimentosPinService } from './alimentos-pin.service';
import { AnvisaRotina } from './anvisa.rotina';
import { CasoController } from './caso.controller';
import { CasoService } from './caso.service';
import { CertificadoService } from './certificado.service';
import { EquipeDaCozinhaController } from './equipe.controller';
import { EquipeDaCozinhaService } from './equipe.service';
import { ForaDeVendaController } from './fora-de-venda.controller';
import { ForaDeVendaService } from './fora-de-venda.service';
import { AlimentosLimpezaRotina } from './limpeza.rotina';
import { LoteDaFotoService } from './lote-foto.service';
import { OQueFaltaService } from './o-que-falta.service';
import { AlimentosParaAvisarService } from './para-avisar.service';
import { ParaMimController } from './para-mim.controller';
import { ParaMimService } from './para-mim.service';
import { PastaDoFiscalService } from './pasta.service';
import { PiasService } from './pias.service';
import { ProcedimentosService } from './procedimentos.service';
import { RecolhidosController } from './recolhidos.controller';
import { RecolhidosService } from './recolhidos.service';

// Segurança dos alimentos, fases S3 a S5 (protótipo `mockups/regem-seguranca-dos-alimentos.html`; mig 637): a equipe e os procedimentos, os
// recolhidos da Anvisa, o caso do "passei mal" e o prato tirado de venda. Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e
// nenhum módulo que sobe na loja o importa (ERR-321). A cozinha (fase S1, `modules/cozinha`) é outra peça e roda também lá.
@Module({
  imports: [CardapioModule, CozinhaModule, EtiquetaValidadeModule, GraphModule, MidiaModule, ProdutoModule, PublicarIntegracoesModule, VencimentoRegrasModule, VencimentosModule],
  controllers: [ForaDeVendaController, ParaMimController, EquipeDaCozinhaController, RecolhidosController, CasoController],
  providers: [
    AlimentosPinService, ForaDeVendaService, OQueFaltaService, PastaDoFiscalService, EquipeDaCozinhaService, ProcedimentosService, PiasService, AjustesDosAlimentosService, ParaMimService,
    CertificadoService, AlimentosLimpezaRotina, AnvisaRotina, RecolhidosService, LoteDaFotoService, CasoService, AlimentosMisterService, AlimentosParaAvisarService,
  ],
  // `PastaDoFiscalService`: "Quando o fiscal chega" monta a mesma pasta. Os dois últimos: o Mister os acha na hora, pelo `ModuleRef`.
  exports: [PastaDoFiscalService, AlimentosMisterService, AlimentosParaAvisarService],
})
export class SegurancaAlimentosModule {}
