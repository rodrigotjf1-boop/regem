import { Module } from '@nestjs/common';
import { KdsModule } from '../kds/kds.module';
import { ModuloModule } from '../modulo/modulo.module';
import { PacoteAvulsoService } from '../pacote-contador/pacote-avulso.service';
import { PacoteRecadosService } from '../pacote-contador/pacote-recados.service';
import { PacoteWhatsappService } from '../pacote-contador/pacote-whatsapp.service';
import { VencimentosModule } from '../vencimentos/vencimentos.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { MinhaSaudeController, SaudeDoTrabalhadorController } from './minha-saude.controller';
import { MinhaSaudeService } from './minha-saude.service';
import { SaudeAcidenteContadorService } from './saude-acidente-contador.service';
import { SaudeAcidenteDepoisService } from './saude-acidente-depois.service';
import { SaudeAcidentesController } from './saude-acidentes.controller';
import { SaudeAcidentesRotina } from './saude-acidentes.rotina';
import { SaudeAcidentesService } from './saude-acidentes.service';
import { SaudeAcoesService } from './saude-acoes.service';
import { SaudeCamaraService } from './saude-camara.service';
import { SaudeCasoService } from './saude-caso.service';
import { SaudeLojaController } from './saude-loja.controller';
import { SaudeLojaRotina } from './saude-loja.rotina';
import { SaudeLojaService } from './saude-loja.service';
import { SaudeMuralService } from './saude-mural.service';
import { SaudeNomeacaoService } from './saude-nomeacao.service';
import { SaudePinService } from './saude-pin.service';
import { SaudePeloMisterService } from './saude-pelo-mister.service';
import { SaudeProgramaService } from './saude-programa.service';
import { SaudeTarefasService } from './saude-tarefas.service';
import { SaudeTextosService } from './saude-textos.service';
import { SaudeTrabalhoAjustesService } from './saude-trabalho-ajustes.service';
import { SaudeTrabalhoAnotarService } from './saude-trabalho-anotar.service';
import { SaudeTrabalhoCelularService } from './saude-trabalho-celular.service';
import { SaudeTrabalhoClinicaService } from './saude-trabalho-clinica.service';
import { SaudeTrabalhoDatasService } from './saude-trabalho-datas.service';
import { SaudeTrabalhoEntregasService } from './saude-trabalho-entregas.service';
import { SaudeTrabalhoGruposService } from './saude-trabalho-grupos.service';
import { SaudeTrabalhoPapelService } from './saude-trabalho-papel.service';
import { SaudeTrabalhoController } from './saude-trabalho.controller';
import { SaudeTrabalhoRotina } from './saude-trabalho.rotina';
import { SaudeTrabalhoService } from './saude-trabalho.service';

// Saúde e segurança do trabalho (fase SS1, mig 632): o exame, os treinos e o equipamento de cada pessoa, só as datas; e o que é da loja (fase
// SS2, mig 642), nos arquivos que começam por `loja` e `saude-loja`; e os acidentes (fase SS3), nos que têm `acidente` no nome. Só NUVEM:
// registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum outro módulo o importa (ERR-321: importado por outro, a rota subiria também
// no servidor da loja). Quem precisa das datas em outra peça lê por `lerEquipeDaSaude`, que recebe o banco. A admissão, a rescisão e o ponto
// são só lidos, pelas tabelas deles, e a auditoria vem do módulo global. O do WhatsApp leva à pessoa o link da página onde ela confirma, e o
// do KDS leva a pausa da câmara fria à tela da cozinha. O das ativações diz se o aviso do acidente sai mesmo para o presidente.
//
// A conversa com o Mister (fase SS4) entra por uma porta só, `SaudePeloMisterService`: quem o chama o acha na hora, sem importar este módulo.
//
// O papel do acidente sai pela página do escritório do contador: os três serviços do pacote entram aqui como providers, sem o módulo dele, e
// quem abre a página continua sendo aquele módulo.
@Module({
  imports: [WhatsappModule, VencimentosModule, KdsModule, ModuloModule],
  controllers: [SaudeTrabalhoController, SaudeLojaController, SaudeAcidentesController, MinhaSaudeController, SaudeDoTrabalhadorController],
  providers: [
    SaudeTrabalhoService, SaudeTrabalhoAnotarService, SaudeTrabalhoEntregasService, SaudeTrabalhoPapelService, SaudeTrabalhoCelularService, SaudeTrabalhoClinicaService,
    SaudeTrabalhoDatasService, SaudeTrabalhoGruposService, SaudeTrabalhoAjustesService, MinhaSaudeService, SaudeTrabalhoRotina, SaudeLojaService, SaudeProgramaService, SaudeAcoesService,
    SaudeNomeacaoService, SaudePinService, SaudeTarefasService, SaudeMuralService, SaudeCamaraService, SaudeTextosService, SaudeLojaRotina,
    SaudeCasoService, SaudeAcidentesService, SaudeAcidenteContadorService, SaudeAcidenteDepoisService, SaudeAcidentesRotina, SaudePeloMisterService, PacoteAvulsoService, PacoteRecadosService, PacoteWhatsappService,
  ],
})
export class SaudeTrabalhoModule {}
