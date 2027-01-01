import { Module } from '@nestjs/common';
import { AtendimentoModule } from '../atendimento/atendimento.module';
import { IaModule } from '../ia/ia.module';
import { ModuloModule } from '../modulo/modulo.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AjustesDasAvaliacoesController } from './ajustes/ajustes.controller';
import { AjustesDasAvaliacoesService } from './ajustes/ajustes.service';
import { AvaliacaoPinService } from './avaliacao-pin.service';
import { AvaliacoesController } from './avaliacoes.controller';
import { AvaliacoesService } from './avaliacoes.service';
import { GoogleLeituraRotina } from './google/google-leitura.rotina';
import { GoogleLigacaoService } from './google/google-ligacao.service';
import { MotivosService } from './motivos/motivos.service';
import { AvaliacoesPeloMisterService } from './pelo-mister/avaliacoes-pelo-mister.service';
import { ReputacaoParaAvisarService } from './pelo-mister/reputacao-para-avisar.service';
import { DesculpaRotina } from './problemas/desculpa.rotina';
import { DesculpaService } from './problemas/desculpa.service';
import { ProblemasController } from './problemas/problemas.controller';
import { ProblemasService } from './problemas/problemas.service';
import { PropostaDaRespostaRotina } from './proposta.rotina';
import { PropostaDaRespostaService } from './proposta.service';
import { RegistroDoMesController } from './registro/registro.controller';
import { RegistroDoMesService } from './registro/registro.service';
import { RespostaDaAvaliacaoService } from './resposta.service';

// As avaliações com resposta e quem teve problema (protótipo `mockups/regem-avaliacoes-e-clientes.html`; migs 647 e 662). Só NUVEM: registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321). A rotina que lê o iFood continua em
// `integracoes/ifood`, e a nota do cardápio, em `avaliacao-pedido`: as duas são de antes desta peça e valem sem ela.
@Module({
  imports: [AtendimentoModule, IaModule, ModuloModule, WhatsappModule],
  controllers: [AvaliacoesController, ProblemasController, RegistroDoMesController, AjustesDasAvaliacoesController],
  providers: [
    AvaliacoesService, MotivosService, AvaliacaoPinService, RespostaDaAvaliacaoService, PropostaDaRespostaService, PropostaDaRespostaRotina, GoogleLigacaoService, GoogleLeituraRotina,
    ProblemasService, DesculpaService, DesculpaRotina, RegistroDoMesService, AjustesDasAvaliacoesService, ReputacaoParaAvisarService, AvaliacoesPeloMisterService,
  ],
  // A ligação de cada loja com o Google serve também à comparação do cartão "Assistentes de IA" (fase VI2).
  exports: [GoogleLigacaoService],
})
export class AvaliacoesRespostaModule {}
