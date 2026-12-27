import { Module } from '@nestjs/common';
import { FinanceiroModule } from '../financeiro/financeiro.module';
import { FiscalConferenciaDentroForaService } from '../fiscal-conferencia/fiscal-conferencia-dentro-fora.service';
import { IaModule } from '../ia/ia.module';
import { MidiaModule } from '../midia/midia.module';
import { RelatoriosModule } from '../relatorios/relatorios.module';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AgendaLeituraService } from './agenda-leitura.service';
import { AgendaObrigacoesController } from './agenda-obrigacoes.controller';
import { AgendaObrigacoesService } from './agenda-obrigacoes.service';
import { AgendaParaAvisarService } from './agenda-para-avisar.service';
import { ArquivosDaAgendaService } from './arquivos-da-agenda.service';
import { BaseDaAgenda } from './base-da-agenda.service';
import { CaixaDaAgendaService } from './caixa-da-agenda.service';
import { ContaDaJanelaService } from './conta-da-janela.service';
import { ContadorDaAgendaService } from './contador-da-agenda.service';
import { GravacaoDaAgenda } from './gravacao-da-agenda.service';
import { GuiasDaAgendaService } from './guias.service';
import { PedidoAoPresidenteService } from './pedido-ao-presidente.service';
import { PerguntaAoContadorService } from './pergunta-ao-contador.service';

// A agenda de impostos e obrigações (mig 620). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum módulo que sobe na
// loja o importa (ERR-321). O PIN de aprovação, a porta da guia e o "algum presidente recebe este aviso?" vêm de Contas a pagar, que é global;
// a venda do mês é a dos Relatórios, a data da taxa é a das regras por cidade, e do Financeiro ela só lê as contas que se repetem. A guia é
// lida pela IA da empresa, e o arquivo dela fica na mídia. A pergunta ao contador sai pelo WhatsApp da loja, só com o "sim" da pessoa. A conta
// "por dentro × por fora" é o serviço do Fiscal, que só depende do banco e dos Relatórios: entra aqui por ele mesmo, porque o módulo do Fiscal
// não é importado por nenhum outro. O Mister importa este módulo e usa os serviços da tela; daqui, ninguém importa o módulo dele.
@Module({
  imports: [FinanceiroModule, IaModule, MidiaModule, RelatoriosModule, VencimentoRegrasModule, WhatsappModule],
  controllers: [AgendaObrigacoesController],
  providers: [
    BaseDaAgenda, AgendaLeituraService, GravacaoDaAgenda, AgendaObrigacoesService, GuiasDaAgendaService, ContadorDaAgendaService, CaixaDaAgendaService, ArquivosDaAgendaService,
    ContaDaJanelaService, FiscalConferenciaDentroForaService, AgendaParaAvisarService, PerguntaAoContadorService, PedidoAoPresidenteService,
  ],
  exports: [
    BaseDaAgenda, AgendaLeituraService, AgendaObrigacoesService, GuiasDaAgendaService, ContadorDaAgendaService, CaixaDaAgendaService, ArquivosDaAgendaService, AgendaParaAvisarService,
    PerguntaAoContadorService,
  ],
})
export class AgendaObrigacoesModule {}
