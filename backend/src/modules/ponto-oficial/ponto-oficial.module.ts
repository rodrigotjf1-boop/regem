import { Global, Module } from '@nestjs/common';
import { PONTO_OFICIAL_LEITURA } from '../../common/ponto-oficial-leitura';
import { DistribuicaoService } from '../distribuicao/distribuicao.service';
import { DistribuicaoGuard, PerfilDistGuard } from '../distribuicao/distribuicao.guard';
import { PontoOficialConsoleController } from './ponto-oficial-console.controller';
import { PontoOficialConsoleService } from './ponto-oficial-console.service';
import { PontoOficialConsultaService } from './ponto-oficial-consulta.service';
import { PontoOficialLeitorService } from './ponto-oficial-leitor.service';
import { PontoOficialLeituraService } from './ponto-oficial-leitura.service';
import { PontoOficialLigacaoService } from './ponto-oficial-ligacao.service';
import { PontoOficialController } from './ponto-oficial.controller';
import { PontoOficialMeuController } from './ponto-oficial-meu.controller';
import { SecullumCliente } from './secullum-cliente';

// O PONTO OFICIAL PELA SECULLUM (fase P1 do Jeito A, mig 588; `docs/plano-ponto-secullum.md`): o Regem SÓ LÊ a Secullum — as
// batidas, o cartão tratado e o cálculo do mês — com o usuário que a loja criou para isso. Só NUVEM: registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts` (as tabelas `secullum_*` estão em SO_NUVEM no `sync-daemon`).
//
// GLOBAL: outros módulos (a contratação) leem por FUNÇÃO pelo símbolo `PONTO_OFICIAL_LEITURA` (o contrato em
// `common/ponto-oficial-leitura.ts`), sem importar este módulo e sem tocar nas tabelas; onde o módulo não sobe (o servidor da
// loja), quem injeta usa `@Optional()` e cai no `PONTO_SEM_RELOGIO`.
//
// O console usa os guardas da distribuição: o `DistribuicaoGuard` injeta o `DistribuicaoService` (que o módulo da
// distribuição não exporta) — por isso os três estão nos providers daqui (V81; o `JwtService` e o `AuditoriaService` são globais).
@Global()
@Module({
  controllers: [PontoOficialController, PontoOficialConsoleController, PontoOficialMeuController],
  providers: [
    SecullumCliente,
    PontoOficialLeitorService,
    PontoOficialLigacaoService,
    PontoOficialConsultaService,
    PontoOficialLeituraService,
    PontoOficialConsoleService,
    { provide: PONTO_OFICIAL_LEITURA, useExisting: PontoOficialLeituraService },
    DistribuicaoService,
    DistribuicaoGuard,
    PerfilDistGuard,
  ],
  exports: [PONTO_OFICIAL_LEITURA, PontoOficialLeituraService],
})
export class PontoOficialModule {}
