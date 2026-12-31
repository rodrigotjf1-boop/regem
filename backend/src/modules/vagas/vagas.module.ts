import { Module } from '@nestjs/common';
import { TetoModule } from '../campanhas-com-teto/teto.module';
import { ColaboradorModule } from '../colaborador/colaborador.module';
import { ModuloModule } from '../modulo/modulo.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { ConfirmacaoDaFichaService } from './confirmacao-da-ficha.service';
import { VagasController, VagasPublicoController } from './vagas.controller';
import { VagasService } from './vagas.service';
import { VagasAvisoService } from './vagas-aviso.service';
import { DecisaoService } from './decisao/decisao.service';
import { IaModule } from '../ia/ia.module';
import { PreEntrevistaService } from './pre-entrevista/pre-entrevista.service';
import { PreEntrevistaResumoService } from './pre-entrevista/resumo.service';

// Vagas e candidatos (F1, mig 389): a página pública de vagas e Pessoas › Candidatos. Só NUVEM (CLOUD_ONLY_IMPORTS). O
// ModuloModule dá o ModuloService ao ModuloGuard e à conferência da página pública (V81). O ColaboradorModule dá o
// cadastro de colaborador ao "Contratar" (F4). O WhatsappModule dá o envio da API oficial à confirmação da ficha (F3b,
// mig 427).
@Module({
  // O IaModule dá a IA da empresa à pré-entrevista (o resumo da ficha e a leitura da resposta, quando a loja liga).
  // O TetoModule: o aviso da vaga é marketing para a Meta, e pede licença ao teto do mês antes de cada mensagem.
  imports: [ModuloModule, ColaboradorModule, WhatsappModule, IaModule, TetoModule],
  controllers: [VagasPublicoController, VagasController],
  // F4b parte 2 (mig 438): o aviso da vaga pelo número de marketing (a fila e a rotina da nuvem; o envio do WhatsAppModule).
  // Frente 1 da contratação (migs 580 e 581): a decisão sobre o candidato com o PIN e o retorno a ele no WhatsApp.
  // A pré-entrevista pelo atendente (o portão das entradas do WhatsApp, a ferramenta e o resumo pela IA).
  providers: [VagasService, ConfirmacaoDaFichaService, VagasAvisoService, DecisaoService, PreEntrevistaService, PreEntrevistaResumoService],
  exports: [VagasService, VagasAvisoService, PreEntrevistaService],
})
export class VagasModule {}
