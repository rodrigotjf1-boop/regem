import { Module } from '@nestjs/common';
import { FinanceiroController } from './financeiro.controller';
import { FinanceiroService } from './financeiro.service';
import { PixTransferidoController } from './pix-transferido.controller';
import { PixTransferidoService } from './pix-transferido.service';
import { SangriasController } from './sangrias.controller';
import { SangriasService } from './sangrias.service';
import { ProducaoPedidoModule } from '../producao-pedido/producao-pedido.module';

@Module({
  imports: [ProducaoPedidoModule], // impressão dos cupons de caixa (sangria/suprimento/fechamento)
  controllers: [FinanceiroController, PixTransferidoController, SangriasController],
  providers: [FinanceiroService, PixTransferidoService, SangriasService],
  // M3a: o Mister lança a conta a pagar do boleto por foto pelo MESMO serviço da tela.
  exports: [FinanceiroService],
})
export class FinanceiroModule {}
