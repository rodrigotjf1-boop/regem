import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm, RequirePermUmaDe } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { ehServidorLocal } from '../../common/modo';
import { WhatsappService } from './whatsapp.service';
import { WhatsappProvedorService } from './whatsapp-provedor.service';
import { WhatsappCloudService } from './whatsapp-cloud.service';
import { minutosDoPedido } from './whatsapp.controller';
import { PRAZO_DO_REPASSE_DA_FOTO_MS, PRAZO_DO_REPASSE_DA_MIDIA_MS, PedidoDeRepasse, repassarParaNuvem } from './repasse-da-loja';
import { EnviarFotoDto } from './foto-para-mandar';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CAIXA DE CONVERSAS DO WHATSAPP (tela Delivery › WhatsApp) — nas DUAS pontas, com as mesmas travas: a permissão
// `delivery` (a do item do menu) ou a `bot`, em qualquer perfil. A Execução entrou em 31/12/2026, a pedido do dono: é ela
// que fala com o cliente da retirada no balcão; antes, o menu aparecia para ela e a tela respondia 403. O tempo de guarda
// do histórico (apaga mensagens) continua com o presidente e o gerente, com a permissão `bot`.
//  • na NUVEM, atende direto (Evolution, API oficial, histórico, pausa do robô);
//  • no SERVIDOR DA LOJA, confere o login e a permissão do colaborador AQUI e repassa à nuvem (whatsapp/da-loja, com o
//    token do servidor) — o WhatsApp só existe na nuvem. Decisão do dono (29/10/2026): o atendente da loja responde
//    pela caixa do Regem.
// NÃO é @CloudOnly: o WhatsappModule também sobe no servidor da loja (o PontoModule o importa), e uma rota repetida em
// outro módulo perderia para a do WhatsappController (registrada antes) — por isso cada rota existe uma vez só, aqui.
// Configurar números (QR, API oficial) segue no WhatsappController, só pela nuvem.
@Controller('whatsapp')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePermUmaDe('delivery', 'bot')
export class WhatsappCaixaController {
  constructor(
    private readonly service: WhatsappService,
    private readonly provedores: WhatsappProvedorService,
    private readonly cloud: WhatsappCloudService,
  ) {}

  /** No servidor da loja, a nuvem responde; aqui fica só a conferência do login. */
  private repassar(user: AuthUser, p: Omit<PedidoDeRepasse, 'usuario'>) {
    return repassarParaNuvem({ ...p, usuario: { tenantId: user.tenantId, colaboradorId: user.colaboradorId } });
  }

  @Get('status')
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  status(@CurrentUser() user: AuthUser) {
    if (ehServidorLocal()) return this.repassar(user, { metodo: 'GET', caminho: 'status' });
    return this.service.status(user.tenantId);
  }

  // Roteia pelo provedor da loja: Evolution guarda as conversas nele mesmo; na Cloud elas vêm do nosso banco.
  // `busca` (22/12/2026): o nome ou o número em todo o histórico (até 60 letras — mais que isso, 400 com o motivo).
  @Get('conversas')
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  conversas(@CurrentUser() user: AuthUser, @Query('busca') busca?: string) {
    if (ehServidorLocal()) return this.repassar(user, { metodo: 'GET', caminho: 'conversas', query: { busca } });
    return this.provedores.conversas(user.tenantId, busca);
  }

  @Get('mensagens')
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  mensagens(@CurrentUser() user: AuthUser, @Query('jids') jids?: string, @Query('jid') jid?: string) {
    if (ehServidorLocal()) return this.repassar(user, { metodo: 'GET', caminho: 'mensagens', query: { jids, jid } });
    return this.provedores.mensagens(user.tenantId, jids || jid || '');
  }

  // Enviado pelo atendente, o robô fica calado na conversa pelo tempo da loja (robo-pausa.ts).
  @Post('enviar')
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  enviar(@CurrentUser() user: AuthUser, @Body() dto: { numero?: string; jid?: string; texto?: string }) {
    if (ehServidorLocal())
      return this.repassar(user, { metodo: 'POST', caminho: 'enviar', corpo: { numero: dto?.numero, jid: dto?.jid, texto: dto?.texto } });
    const numero = dto?.numero ?? (dto?.jid ?? '').split('@')[0];
    return this.provedores.enviar(user.tenantId, numero ?? '', dto?.texto ?? '', user.colaboradorId);
  }

  // A foto da equipe ao cliente (Fase 2 do protótipo `regem-foto-na-conversa.html`): os mesmos perfis do texto; mandada, o
  // robô fica calado como depois do texto. No servidor da loja, repassa à nuvem com prazo maior (subir a foto à Meta e mandar).
  @Post('enviar-foto')
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  enviarFoto(@CurrentUser() user: AuthUser, @Body() dto: EnviarFotoDto) {
    if (ehServidorLocal())
      return this.repassar(user, {
        metodo: 'POST',
        caminho: 'enviar-foto',
        corpo: { numero: dto?.numero, jid: dto?.jid, foto: dto?.foto, legenda: dto?.legenda },
        prazoMs: PRAZO_DO_REPASSE_DA_FOTO_MS,
      });
    const numero = dto?.numero ?? (dto?.jid ?? '').split('@')[0];
    return this.provedores.enviarFoto(user.tenantId, numero ?? '', dto?.foto, dto?.legenda, user.colaboradorId);
  }

  // Baixa a mídia de uma mensagem sob demanda (a foto, o áudio, o vídeo, o documento). No servidor da loja, repassa à nuvem
  // com o prazo da mídia (a nuvem pede o endereço à Meta e baixa o arquivo).
  @Get('midia')
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  midia(
    @CurrentUser() user: AuthUser,
    @Query('id') id?: string,
    @Query('jid') jid?: string,
    @Query('fromMe') fromMe?: string,
  ) {
    if (ehServidorLocal())
      return this.repassar(user, { metodo: 'GET', caminho: 'midia', query: { id, jid, fromMe }, prazoMs: PRAZO_DO_REPASSE_DA_MIDIA_MS });
    return this.provedores.midia(user.tenantId, id ?? '', jid ?? '', fromMe === 'true');
  }

  // Cardápios ativos (para o inbox perguntar de qual, se houver mais de um).
  @Get('cardapios')
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  cardapios(@CurrentUser() user: AuthUser) {
    if (ehServidorLocal()) return this.repassar(user, { metodo: 'GET', caminho: 'cardapios' });
    return this.service.listarCardapios(user.tenantId);
  }

  // Envia o cardápio em PDF para o número da conversa.
  @Post('enviar-cardapio')
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  enviarCardapio(@CurrentUser() user: AuthUser, @Body() dto: { numero?: string; cardapioId?: string }) {
    if (ehServidorLocal())
      return this.repassar(user, {
        metodo: 'POST',
        caminho: 'enviar-cardapio',
        corpo: { numero: dto?.numero, cardapioId: dto?.cardapioId },
      });
    // Pela via da loja: Evolution ou API oficial (Bloco 6 — antes só a Evolution).
    return this.provedores.enviarCardapio(user.tenantId, dto?.numero ?? '', dto?.cardapioId);
  }

  // Pausa/retoma o robô só nesta conversa (o humano assume). `minutos`: por quanto tempo (0 = até alguém retomar;
  // ausente = o tempo da loja em robo-config).
  @Post('pausar-conversa')
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  pausarConversa(@CurrentUser() user: AuthUser, @Body() dto: { numero?: string; pausar?: boolean; minutos?: number }) {
    const minutos = minutosDoPedido(dto?.minutos);
    if (ehServidorLocal())
      return this.repassar(user, {
        metodo: 'POST',
        caminho: 'pausar-conversa',
        corpo: { numero: dto?.numero, pausar: dto?.pausar, minutos: minutos ?? undefined },
      });
    return this.service.pausarConversa(user.tenantId, dto?.numero ?? '', dto?.pausar !== false, {
      minutos,
      por: user.colaboradorId,
    });
  }

  // Retenção do histórico de conversas da API oficial — lê/salva wa_retencao_dias da loja.
  @Get('historico-config')
  @Roles('presidente', 'gerente', 'supervisao')
  historicoConfig(@CurrentUser() user: AuthUser) {
    if (ehServidorLocal()) return this.repassar(user, { metodo: 'GET', caminho: 'historico-config' });
    return this.cloud.historicoConfig(user.tenantId);
  }

  @Post('historico-config')
  @Roles('presidente', 'gerente')
  @RequirePerm('bot')
  salvarHistoricoConfig(@CurrentUser() user: AuthUser, @Body() dto: any) {
    if (ehServidorLocal())
      return this.repassar(user, { metodo: 'POST', caminho: 'historico-config', corpo: { retencaoDias: dto?.retencaoDias } });
    return this.cloud.salvarHistoricoConfig(user.tenantId, Number(dto?.retencaoDias) || 0);
  }

  // Por quanto tempo o robô fica calado depois que o humano assume (mig 342) — a caixa mostra nas opções de Pausar.
  @Get('robo-config')
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  roboConfig(@CurrentUser() user: AuthUser) {
    if (ehServidorLocal()) return this.repassar(user, { metodo: 'GET', caminho: 'robo-config' });
    return this.provedores.roboConfig(user.tenantId);
  }
}
