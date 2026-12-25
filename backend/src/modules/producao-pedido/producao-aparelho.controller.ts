import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ProducaoPedidoService } from './producao-pedido.service';
import { lerLadoDoToque, lerRevisaoDoCartao } from './revisao-do-cartao';
import { AparelhoKds, KdsAparelhoGuard, type KdsAparelhoCtx } from './kds-aparelho.guard';
import { ipDoPc } from '../equipamento/presenca.service';
import { AlertaKdsService } from '../kds/alerta-kds.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const CANAIS = new Set(['balcao', 'delivery', 'todos']);

// O KDS FÍSICO pelo token do aparelho (TV box, tela da cozinha — 16/11/2026): as três coisas que a tela da cozinha faz —
// ler a fila, avançar o cartão e o "Visto" do pedido alterado —, com a empresa, a loja e o KDS tirados do APARELHO (nunca
// da query nem do corpo). As mesmas regras das rotas de quem está logado (`ProducaoPedidoController`): o mesmo serviço, o
// `de` que impede o toque duplo de pular etapa, o "vai para" e o KDS de entrega pelo cadastro do aparelho.
@Controller('producao/aparelho')
@UseGuards(KdsAparelhoGuard)
export class ProducaoAparelhoController {
  constructor(
    private readonly service: ProducaoPedidoService,
    private readonly alertas: AlertaKdsService,
  ) {}

  // `aparelho` (17/11/2026, pedido do dono): o nome do cadastro e o IP com que ESTE aparelho chegou ao servidor, para o
  // cabeçalho do KDS dizer qual TV box é e onde ela está na rede. O IP é o que o servidor vê (`req.ip`, o mesmo da presença
  // dos PCs — `ipDoPc`): nada é gravado, só se mostra. Campo novo, ao lado da fila de sempre (aditivo).
  // `id` (KDS-R1-11): QUAL KDS é este aparelho (o do cadastro, tirado do token). Sem ele a tela tratava todo alerta como
  // "para esta tela" e a Chapa tocava o aviso cadastrado só para a Fritadeira.
  // `avisos` (KDS-R1-49, auditoria do KDS de 03/12/2026): os tipos de aviso que ESTE KDS recebe (os mesmos da pessoa logada
  // nesta estação) — o aparelho pedia os pendentes e filtrava o ao vivo pelo padrão. Campo novo dentro de `aparelho`, ao lado
  // do `nome` e do `ip` que as TV boxes já leem (aditivo; o formato de antes não muda).
  @Get('fila')
  async fila(@AparelhoKds() kds: KdsAparelhoCtx, @Query('canal') canal?: string, @Req() req?: any) {
    const [fila, abertura, avisos] = await Promise.all([
      this.service.filaKds(kds.tenantId, {
        unidadeId: kds.unidadeId ?? undefined,
        canal: canal && CANAIS.has(canal) ? canal : undefined,
        equipamentoId: kds.equipamentoId,
      }),
      // Como esta tela abre (mig 547): o KDS físico não lê a lista das telas, então a configuração vem junto da fila — a
      // mesma de quem está logado (ERR-802: a identidade e o que vale para ela, em TODA porta).
      this.service.aberturaDoAparelho(kds.tenantId, kds.equipamentoId),
      this.service.avisosDoAparelho(kds.tenantId, kds.equipamentoId),
    ]);
    return {
      ...fila,
      aparelho: { id: kds.equipamentoId, nome: kds.nome, ip: ipDoPc(req?.ip ?? req?.socket?.remoteAddress), abertura, avisos },
      agora: new Date().toISOString(), // a hora do servidor: a TV corrige o próprio relógio (KDS-R1-20)
    };
  }

  @Post('pedidos/:id/avancar')
  async avancar(@AparelhoKds() kds: KdsAparelhoCtx, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: any) {
    await this.service.conferirCartaoDaLoja(kds.tenantId, id, kds.unidadeId);
    const de = typeof dto?.de === 'string' ? dto.de : undefined;
    // `revisao` = o conteúdo que a tela mostrava (KDS-R6-01): o cartão alterado depois da leitura não avança calado.
    // `lado` = a metade da tela dividida em que o cartão estava (vai na passagem do cartão).
    return this.service.avancar(
      kds.tenantId, kds.equipamentoId, id, undefined, kds.equipamentoId, de, lerRevisaoDoCartao(dto), undefined, lerLadoDoToque(dto),
    );
  }

  // "Liberar com a senha do gerente" no KDS físico (mig 547): o KDS sai do token, nunca do corpo. A senha de um gerente ou do
  // presidente libera, só nesta tela e até fechar, as opções que o presidente configurou. Tentativas apertadas como o login.
  @Post('liberar-tela')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  liberarTela(@AparelhoKds() kds: KdsAparelhoCtx, @Body('senha') senha: unknown) {
    return this.service.liberarTelaDoKds(kds.tenantId, kds.equipamentoId, senha, { id: null, perfil: null, nome: kds.nome });
  }

  @Post('pedidos/:id/visto')
  async visto(@AparelhoKds() kds: KdsAparelhoCtx, @Param('id', new ParseUUIDPipe()) id: string, @Body('evento') evento?: unknown) {
    await this.service.conferirCartaoDaLoja(kds.tenantId, id, kds.unidadeId);
    return this.service.marcarVisto(kds.tenantId, id, { nome: kds.nome }, evento);
  }

  // OS AVISOS GUARDADOS no KDS físico (auditoria do KDS, rodada 2, de passagem R2-07-b): a TV box só com o token não
  // recuperava o urgente que esperava o "Ciente" (a tela saía sem login de pessoa) e o "Ciente" dela valia só nela. As
  // mesmas regras das rotas de quem está logado (`KdsAvisosController`), com a loja e o KDS tirados do APARELHO: os
  // pendentes deste KDS (o filtro antes do limite — KDS-R2-07) e o "Ciente" só no aviso desta loja ou da empresa inteira
  // (ERR-661), registrado em nome do aparelho.
  @Get('avisos/pendentes')
  avisosPendentes(@AparelhoKds() kds: KdsAparelhoCtx, @Query('tipos') tipos?: string) {
    return this.alertas.pendentes(kds.tenantId, kds.unidadeId ?? null, {
      kdsId: kds.equipamentoId,
      tipos: typeof tipos === 'string' ? tipos.split(',').map((t) => t.trim()) : undefined,
    });
  }

  @Post('avisos/:id/ciente')
  avisoCiente(@AparelhoKds() kds: KdsAparelhoCtx, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.alertas.ciente(kds.tenantId, id, { id: null, nome: kds.nome }, kds.equipamentoId, kds.unidadeId ?? null);
  }
}
