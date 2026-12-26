import { Module } from '@nestjs/common';
import { ConciliacaoAjustesService } from './conciliacao-ajustes.service';
import { ConciliacaoDecisoesService } from './conciliacao-decisoes.service';
import { ConciliacaoMisterService } from './conciliacao-mister.service';
import { ConciliacaoPinService } from './conciliacao-pin.service';
import { ConciliacaoResumoService } from './conciliacao-resumo.service';
import { ConciliacaoTaxasService } from './conciliacao-taxas.service';
import { ConciliacaoController } from './conciliacao.controller';
import { ConciliacaoService } from './conciliacao.service';

// A conciliação de vendas, taxas e banco (mig 619). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` e nenhum outro módulo o
// importa (ERR-321: importado por outro, a rota subiria também no servidor da loja). Não importa módulo nenhum: o extrato, os repasses da
// 99 e as vendas são lidos das tabelas, pelas mesmas consultas de Banco e repasses e de Relatórios; o PIN de aprovação é o do Mister (as
// funções de `mister-aprovacao.service.ts`, sem o módulo); a auditoria vem do módulo global. O Mister acha o `ConciliacaoMisterService` na
// hora, pelo `ModuleRef`. Aqui não entra nenhum serviço que pague, transfira ou fale com um canal: `conciliacao-nada-paga.spec.ts` confere.
@Module({
  controllers: [ConciliacaoController],
  providers: [ConciliacaoService, ConciliacaoDecisoesService, ConciliacaoTaxasService, ConciliacaoAjustesService, ConciliacaoPinService, ConciliacaoMisterService, ConciliacaoResumoService],
})
export class ConciliacaoModule {}
