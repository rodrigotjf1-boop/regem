import { Module } from '@nestjs/common';
import { EscalaModule } from '../escala/escala.module';
import { ModuloModule } from '../modulo/modulo.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { ConvocacaoRotinaService } from './convocacao-rotina.service';
import { ConvocacaoController } from './convocacao.controller';
import { ConvocacaoService } from './convocacao.service';
import { OfertaController } from './oferta.controller';
import { OfertaService } from './oferta.service';
import { TrabalhadorPublicoController } from './trabalhador-publico.controller';
import { TrabalhadorPublicoService } from './trabalhador-publico.service';

// A convocação do intermitente (frente 3 da contratação, migs 588 e 589): o turno oferecido na Escala (`turnos-oferecidos`,
// fase 6), a convocação formal (`convocacoes`, fase 7: conferir, convocar, a lista, o histórico, o desmarcar, o motivo da
// repetição), a rotina do prazo (o silêncio em 1 dia útil vale recusa) e a página do trabalhador (`publico/trabalhador`: o
// "Posso" / "Não posso" e o "Aceito" / "Não aceito"). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` (o servidor
// da loja recebe só as contagens de `turno_oferecido`, pela sincronização). O `ModuloModule` é o que o `ModuloGuard` injeta
// (V81); o `WhatsappModule` dá o `WhatsappCloudService` das mensagens; o `EscalaModule`, as regras da Escala que a convocação
// confere. O toque no botão do WhatsApp entra pelo próprio `WhatsappModule` (`convocacao/resposta-pelo-whatsapp.ts`, sem importar
// este módulo). A `AuditoriaService` é global.
@Module({
  imports: [ModuloModule, WhatsappModule, EscalaModule],
  controllers: [OfertaController, ConvocacaoController, TrabalhadorPublicoController],
  providers: [OfertaService, ConvocacaoService, ConvocacaoRotinaService, TrabalhadorPublicoService],
  exports: [OfertaService, ConvocacaoService],
})
export class ConvocacaoModule {}
