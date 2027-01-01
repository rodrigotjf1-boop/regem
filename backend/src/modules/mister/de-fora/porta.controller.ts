import { Body, Controller, HttpCode, Post, Req, Res, UseFilters, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { Escopos, IntegracaoCtx, IntegracaoTokenGuard, type IntegracaoCtxData } from '../../integracao-api/integracao-token.guard';
import { ProblemaFilter } from '../../integracao-api/problema';
import { EncerrarSugestao, EnviarSugestao, SugestaoEncerrada, SugestaoGuardada } from './porta.documentos';
import { PortaDasSugestoesService, type Envio } from './porta.service';

// A PORTA DAS SUGESTÕES AO MISTER (mig 671) — a forma e as conferências são do Padrão DMS (§15.6); quem decide se avisa é o Regem, e quem decide o que fazer
// é a pessoa. Fechada (404) sem `SUGESTOES_DE_FORA=1`: o middleware responde antes do guarda.

const envio = (req: any): Envio => ({ cabecalhos: req?.headers ?? {}, corpoCru: req?.rawBody });

@ApiTags('Integração (token por loja)')
@ApiBearerAuth()
@Controller('integracao/mister/propostas')
@CloudOnly()
@UseGuards(IntegracaoTokenGuard)
@UseFilters(ProblemaFilter)
export class PortaDasSugestoesController {
  constructor(private readonly porta: PortaDasSugestoesService) {}

  @Post()
  @Escopos('mister.propostas.enviar')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Manda ao Mister uma situação que o sistema viu na loja (a mesma chave não abre outra).',
    description:
      'A forma é a da Proposta do Padrão DMS (§15.6): só fatos e opções do catálogo do Regem, nunca texto pronto. Só com a permissão mister.propostas.enviar, ' +
      'opcional e desligada na autorização da loja: sem ela, 403 permissao-retirada (pare de enviar). O envio é assinado (§9) com o segredo da ligação, e o ' +
      'webhook-id é o numero. A mesma chave com o mesmo conteúdo devolve a que já existe (Idempotent-Replayed: true); com conteúdo novo, atualiza. Até 60 por ' +
      'hora em cada ligação (429) e 20 abertas por sistema e loja (422). Empresa ou loja de fora da ligação: 404, igual à que não existe.',
  })
  @ApiBody({ type: EnviarSugestao })
  @ApiOkResponse({ type: SugestaoGuardada })
  async enviar(@IntegracaoCtx() ctx: IntegracaoCtxData, @Body() corpo: unknown, @Req() req: any, @Res({ passthrough: true }) res: any): Promise<SugestaoGuardada> {
    const r = await this.porta.receber(ctx, corpo, envio(req));
    if (r.repetida) res.setHeader('Idempotent-Replayed', 'true');
    return { id: r.id, situacao: r.situacao };
  }

  @Post('encerrar')
  @Escopos('mister.propostas.enviar')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Avisa que a situação acabou do lado do sistema: o aviso ao Mister fecha sem barulho.',
    description: 'O corpo é { chave, motivo }, com motivo "resolvido" ou "cancelado", assinado como o envio. A chave que não existe responde igual à que já fechou.',
  })
  @ApiBody({ type: EncerrarSugestao })
  @ApiOkResponse({ type: SugestaoEncerrada })
  encerrar(@IntegracaoCtx() ctx: IntegracaoCtxData, @Body() corpo: unknown, @Req() req: any): Promise<SugestaoEncerrada> {
    return this.porta.encerrar(ctx, corpo, envio(req));
  }
}
