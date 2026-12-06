import { Module } from '@nestjs/common';
import { EstoqueController } from './estoque.controller';
import { EstoqueService } from './estoque.service';
import { ProdutosPlanilhaService } from './produtos-planilha.service';
import { MovimentacoesService } from './movimentacoes.service';

@Module({
  controllers: [EstoqueController],
  providers: [EstoqueService, ProdutosPlanilhaService, MovimentacoesService],
  exports: [EstoqueService],
})
export class EstoqueModule {}
