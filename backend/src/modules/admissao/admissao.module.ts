import { Module } from '@nestjs/common';
import { ColaboradorModule } from '../colaborador/colaborador.module';
import { ContratoModule } from '../contrato/contrato.module';
import { ModuloModule } from '../modulo/modulo.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AdmissaoPublicoController } from './admissao-publico.controller';
import { AdmissaoPublicoService } from './admissao-publico.service';
import { AdmissaoRotinaService } from './admissao-rotina.service';
import { AdmissaoController } from './admissao.controller';
import { AdmissaoService } from './admissao.service';

// Pessoas › Contratação › Admissões (frente 2 da contratação, migs 582 e 583): o "Contratar" com o vínculo, o link seguro,
// as conferências, o ASO, o encerramento e a rotina (o link vencido, a marca "Menor de 18", o expurgo). Só NUVEM:
// registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. O `ModuloModule` é o que o `ModuloGuard` injeta (V81); o
// `WhatsappModule` manda o link ao trabalhador (`comum/mensagem-ao-trabalhador.ts`); o `ColaboradorModule` cria o colaborador
// na transação do "Contratar". O "Contratar" da ficha (Pessoas › Candidatos) mora no `VagasService`, que chama as mesmas
// funções de `contratar.ts`. A `AuditoriaService` é global. O `ContratoModule` dá o `ContratoService`: o "Encerrar" fecha
// na ZapSign, depois do commit, o documento do envelope que ele cancelou (a fila e as novas tentativas são da rotina do contrato).
@Module({
  imports: [ModuloModule, WhatsappModule, ColaboradorModule, ContratoModule],
  controllers: [AdmissaoController, AdmissaoPublicoController],
  providers: [AdmissaoService, AdmissaoPublicoService, AdmissaoRotinaService],
  exports: [AdmissaoService],
})
export class AdmissaoModule {}
