import { Module } from '@nestjs/common';
import { PedidoManutencaoModule } from '../pedido-manutencao/pedido-manutencao.module';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { VencimentosController } from './vencimentos.controller';
import { VencimentoLeituraService } from './vencimento-leitura.service';
import { VencimentosService } from './vencimentos.service';
import { IaModule } from '../ia/ia.module';
import { CaixaDoPresidenteService } from './leitor/caixa.service';
import { LeitorAcoesService } from './leitor/leitor-acoes.service';
import { LeitorConsultaService } from './leitor/leitor-consulta.service';
import { LeitorController } from './leitor/leitor.controller';
import { LeitorService } from './leitor/leitor.service';

// Vencimentos (fase V1; mig 602). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. O pedido de manutenção é
// o de Operação › Manutenção (`PedidoManutencaoModule` exporta o serviço); a auditoria vem do módulo global. As regras por
// cidade (fase V3; mig 605) são da distribuição: a loja só lê o resultado (`VencimentoRegrasModule`). A leitura da foto (fase
// V2) é da IA da empresa (`IaModule`); o Mister usa a mesma leitura e o mesmo serviço pela conversa (exportados).
// O leitor de documentos (LD1; mig 617) mora aqui dentro: o controlador dele vem antes, para `vencimentos/leitor/…` nunca cair
// numa rota de `:id`; a caixa do presidente também é a do Mister, quando o gerente manda a foto pela conversa.
@Module({
  imports: [PedidoManutencaoModule, VencimentoRegrasModule, IaModule],
  controllers: [LeitorController, VencimentosController],
  providers: [VencimentosService, VencimentoLeituraService, CaixaDoPresidenteService, LeitorService, LeitorConsultaService, LeitorAcoesService],
  exports: [VencimentosService, VencimentoLeituraService, CaixaDoPresidenteService, LeitorService, LeitorConsultaService],
})
export class VencimentosModule {}
