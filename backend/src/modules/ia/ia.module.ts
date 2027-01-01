import { Module } from '@nestjs/common';
import { DolarDoBancoCentralRotina } from './dolar.rotina';
import { IaController } from './ia.controller';
import { IaEmpresaService } from './ia-empresa.service';
import { UsoDaIaNoConsoleService } from './uso-da-ia-no-console.service';
import { UsoDaIaService } from './uso-da-ia.service';

// IA POR EMPRESA (mig 415): a chave de IA do lojista e o medidor de uso — a base da F2 do plano do Mister
// (`docs/plano-mister.md`). Quem fala com um modelo de IA em nome de uma empresa passa pelo `IaEmpresaService`.
// As rotas são só da nuvem (`@CloudOnly`) e o serviço não dá acesso no servidor da loja.
@Module({
  controllers: [IaController],
  providers: [IaEmpresaService, UsoDaIaService, UsoDaIaNoConsoleService, DolarDoBancoCentralRotina],
  exports: [IaEmpresaService, UsoDaIaNoConsoleService],
})
export class IaModule {}
