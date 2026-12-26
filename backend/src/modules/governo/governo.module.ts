import { Module } from '@nestjs/common';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { VencimentosModule } from '../vencimentos/vencimentos.module';
import { CaixasService } from './caixas.service';
import { CertidoesService } from './certidoes.service';
import { DiarioFonte } from './diario.fonte';
import { DiarioLeituraService } from './diario-leitura.service';
import { DiarioRotina } from './diario.rotina';
import { DiarioService } from './diario.service';
import { GovernoAjustesService } from './governo-ajustes.service';
import { GovernoController } from './governo.controller';
import { GovernoMisterService } from './governo-mister.service';
import { GovernoPinService } from './governo-pin.service';
import { GovernoTarefasService } from './governo-tarefas.service';
import { RelatorioLeituraService } from './relatorio-leitura.service';

// As certidões, as caixas do governo e o Diário da Justiça (mig 621). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` e
// nenhum outro módulo o importa (ERR-321: importado por outro, a rota subiria também no servidor da loja). A cidade e o estado de cada loja
// são os das regras de Vencimentos (`VencimentoRegrasModule`), e a leitura do arquivo da certidão é a de lá (`VencimentosModule`, também só
// nuvem: a IA da empresa, a parada do agente e o teto do dia são os mesmos). O PIN de aprovação é o do Mister (as funções de
// `mister-aprovacao.service.ts`, sem o módulo); a auditoria vem do módulo global. Quem lê daqui para o Mister é o `GovernoMisterService`,
// achado na hora pelo `ModuleRef`.
@Module({
  imports: [VencimentoRegrasModule, VencimentosModule],
  controllers: [GovernoController],
  providers: [
    CertidoesService, CaixasService, DiarioService, GovernoTarefasService, GovernoAjustesService, GovernoPinService, DiarioFonte,
    DiarioLeituraService, DiarioRotina, RelatorioLeituraService, GovernoMisterService,
  ],
})
export class GovernoModule {}
