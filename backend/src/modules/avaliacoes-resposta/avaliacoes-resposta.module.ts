import { Module } from '@nestjs/common';
import { AtendimentoModule } from '../atendimento/atendimento.module';
import { IaModule } from '../ia/ia.module';
import { AvaliacaoPinService } from './avaliacao-pin.service';
import { AvaliacoesController } from './avaliacoes.controller';
import { AvaliacoesService } from './avaliacoes.service';
import { GoogleLeituraRotina } from './google/google-leitura.rotina';
import { GoogleLigacaoService } from './google/google-ligacao.service';
import { PropostaDaRespostaRotina } from './proposta.rotina';
import { PropostaDaRespostaService } from './proposta.service';
import { RespostaDaAvaliacaoService } from './resposta.service';

// As avaliações com resposta, fases RC1 e RC2 (protótipo `mockups/regem-avaliacoes-e-clientes.html`; mig 647). Só NUVEM: registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321). A rotina que lê o iFood continua em
// `integracoes/ifood`, e a nota do cardápio, em `avaliacao-pedido`: as duas são de antes desta peça e valem sem ela.
@Module({
  imports: [AtendimentoModule, IaModule],
  controllers: [AvaliacoesController],
  providers: [AvaliacoesService, AvaliacaoPinService, RespostaDaAvaliacaoService, PropostaDaRespostaService, PropostaDaRespostaRotina, GoogleLigacaoService, GoogleLeituraRotina],
})
export class AvaliacoesRespostaModule {}
