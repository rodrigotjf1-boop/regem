import { DependenciasModule } from '../dependencias/dependencias.module';
import { Module } from '@nestjs/common';
import { AtendenteModule } from '../atendente/atendente.module';
import { DistribuicaoService } from './distribuicao.service';
import { DistribuicaoController } from './distribuicao.controller';
import { DistribuicaoCadastroGuard, DistribuicaoGuard, PerfilDistGuard } from './distribuicao.guard';
import { IbptModule } from '../fiscal/ibpt/ibpt.module';
import { IaModule } from '../ia/ia.module';
import { IntegracaoApiModule } from '../integracao-api/integracao-api.module';
import { OrzuniModule } from '../orzuni/orzuni.module';
import { PrecosNa99Service } from './precos-na-99.service';
import { ConferirAppsService } from './conferir-apps.service';
import { MisterModule } from '../mister/mister.module';
import { VigiaCodigoModule } from '../vigia-codigo/vigia-codigo.module';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';

// Console da distribuição — realm de auth próprio (JwtModule é global via AuthModule).
// `IbptModule`: a tabela do IBPT (Lei 12.741) é enviada por aqui, na aba Atualizações.
// `IntegracaoApiModule`: emissão e revogação dos tokens de integração por loja (aba Integrações).
// `OrzuniModule`: a ligação de cada loja com o Orzuni e o direito "iFood pelo Orzuni" (aba Integrações; mig 370).
// `PrecosNa99Service`: o direito "Preço e pausa na 99" (aba Integrações; mig 401).
// `ConferirAppsService`: o direito "Conferir com os apps" (aba Integrações; mig 405).
// `MisterModule`: o número do Mister, a chave geral e as empresas com o módulo (aba Mister; mig 417).
// `IaModule`: o uso da IA por empresa, com o modelo e os tokens (aba Mister; D-AG-79).
// `VigiaCodigoModule`: os achados, as voltas e a chave do vigia de código (aba Vigia de código; mig 572).
// `VencimentoRegrasModule`: o prazo, a folga e a norma de cada papel por lugar (aba Regras por cidade; mig 605).
@Module({
  imports: [IbptModule, IntegracaoApiModule, OrzuniModule, MisterModule, DependenciasModule, AtendenteModule, VigiaCodigoModule, VencimentoRegrasModule, IaModule],
  controllers: [DistribuicaoController],
  providers: [DistribuicaoService, DistribuicaoGuard, DistribuicaoCadastroGuard, PerfilDistGuard, PrecosNa99Service, ConferirAppsService],
})
export class DistribuicaoModule {}
