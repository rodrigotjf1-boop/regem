import { Module } from '@nestjs/common';
import { AgendaObrigacoesModule } from '../agenda-obrigacoes/agenda-obrigacoes.module';
import { FinanceiroModule } from '../financeiro/financeiro.module';
import { CalendarioDaLojaService } from '../perfil-cliente/calendario-da-loja.service';
import { RelatoriosModule } from '../relatorios/relatorios.module';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { BaseDoCaixaService } from './base-do-caixa.service';
import { Caixa90DiasController } from './caixa-90-dias.controller';
import { Caixa90DiasRotina } from './caixa-90-dias.rotina';
import { Caixa90DiasService } from './caixa-90-dias.service';
import { CaixaGravacaoService } from './caixa-gravacao.service';
import { CaixaParaAvisarService } from './caixa-para-avisar.service';
import { JurosDoBancoCentralRotina } from './juros.rotina';
import { PrevisaoGuardadaService } from './previsao-guardada.service';

// O caixa dos próximos dias e o custo do dinheiro (mig 648). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum módulo que
// sobe na loja o importa (ERR-321). A conta dia a dia, o imposto e a folha são os da agenda de impostos; a leitura das contas de todo mês é a de
// Contas a pagar, que é global; a venda é a dos Relatórios. O calendário da loja é um serviço só de leitura do Perfil do cliente, que não sai do
// módulo dele: entra aqui por ele mesmo. O Mister importa este módulo para avisar; daqui, ninguém importa o módulo dele.
@Module({
  imports: [AgendaObrigacoesModule, FinanceiroModule, RelatoriosModule, VencimentoRegrasModule],
  controllers: [Caixa90DiasController],
  providers: [
    BaseDoCaixaService, CalendarioDaLojaService, Caixa90DiasService, CaixaGravacaoService, CaixaParaAvisarService, PrevisaoGuardadaService, Caixa90DiasRotina,
    JurosDoBancoCentralRotina,
  ],
  exports: [CaixaParaAvisarService],
})
export class Caixa90DiasModule {}
