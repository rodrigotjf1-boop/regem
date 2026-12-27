import { Module } from '@nestjs/common';
import { EstoqueController } from './estoque.controller';
import { EstoqueService } from './estoque.service';
import { ProdutosPlanilhaService } from './produtos-planilha.service';
import { MovimentacoesService } from './movimentacoes.service';
import { DestiladosService } from './destilados.service';
import { MidiaModule } from '../midia/midia.module';

@Module({
  imports: [MidiaModule],
  controllers: [EstoqueController],
  providers: [EstoqueService, ProdutosPlanilhaService, MovimentacoesService, DestiladosService],
  exports: [EstoqueService],
})
export class EstoqueModule {}
