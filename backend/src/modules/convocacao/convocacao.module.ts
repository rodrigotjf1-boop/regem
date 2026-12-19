import { Module } from '@nestjs/common';
import { ModuloModule } from '../modulo/modulo.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { OfertaController } from './oferta.controller';
import { OfertaService } from './oferta.service';
import { TrabalhadorPublicoController } from './trabalhador-publico.controller';
import { TrabalhadorPublicoService } from './trabalhador-publico.service';

// A convocação do intermitente (frente 3 da contratação, migs 588 e 589). Nesta fase (6): o turno oferecido na Escala
// (`turnos-oferecidos`) e a página do trabalhador (`publico/trabalhador`, o "Posso" / "Não posso"); a fase 7 acrescenta a
// convocação, a resposta "Aceito" / "Não aceito" e a rotina do prazo. Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do
// `app.module.ts` (o servidor da loja recebe só as contagens de `turno_oferecido`, pela sincronização). O `ModuloModule` é o
// que o `ModuloGuard` injeta (V81); o `WhatsappModule` dá o `WhatsappCloudService` do aviso. O toque no botão do WhatsApp entra
// pelo próprio `WhatsappModule` (`convocacao/resposta-pelo-whatsapp.ts`, sem importar este módulo). A `AuditoriaService` é global.
@Module({
  imports: [ModuloModule, WhatsappModule],
  controllers: [OfertaController, TrabalhadorPublicoController],
  providers: [OfertaService, TrabalhadorPublicoService],
  exports: [OfertaService],
})
export class ConvocacaoModule {}
