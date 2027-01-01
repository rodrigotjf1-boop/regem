import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { AutorizacaoDaIaService, RecusaDaTroca } from './autorizacao.service';
import { ehSegredo } from './comum';
import { CAMINHO_DO_EMISSOR, CAMINHO_DO_RECURSO_PROTEGIDO, recursoProtegido, servidorDeAutorizacao } from './enderecos';
import { ligacaoDoPedido, PortaDaIaGuard } from './porta.guard';
import { PortaDaIaService } from './porta.service';
import { soAceitaEventos } from './protocolo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS ROTAS DA PORTA QUE NÃO TÊM SESSÃO DO REGEM (fase VI3): quem chama é o servidor da IA. Sem `IA_DO_DONO=1`, todas são 404 (`porta-fechada.middleware`).
//
// O servidor de uma IA atende muitas lojas pelo mesmo endereço de rede: o limite por IP daqui é folgado. O que protege a loja é o de consultas por
// hora, que é de cada ligação.

/** A descoberta (RFC 9728 e RFC 8414), fora do prefixo `/api/v1`. Só endereços: nada da loja. */
@Controller()
@CloudOnly()
export class DescobertaDaIaController {
  @Get(CAMINHO_DO_RECURSO_PROTEGIDO)
  @ApiExcludeEndpoint()
  @Throttle({ default: { ttl: 60000, limit: 300 } })
  recurso(@Param('codigo') codigo: string) {
    if (!ehSegredo(codigo)) throw new NotFoundException({ message: 'Não encontrado.', code: 'NAO_EXISTE' });
    return recursoProtegido(codigo);
  }

  @Get(CAMINHO_DO_EMISSOR)
  @ApiExcludeEndpoint()
  @Throttle({ default: { ttl: 60000, limit: 300 } })
  emissor() {
    return servidorDeAutorizacao();
  }
}

@Controller('conector')
@CloudOnly()
export class PortaDaIaController {
  constructor(
    private readonly autorizacao: AutorizacaoDaIaService,
    private readonly porta: PortaDaIaService,
  ) {}

  /** A troca do código, ou da renovação, por um acesso (RFC 6749 §4.1.3 e §6). A recusa sai no formato dela, e não diz o que não conferiu. */
  @Post('token')
  @Throttle({ default: { ttl: 60000, limit: 120 } })
  async token(@Req() req: any, @Res() res: any, @Body() corpo: any): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!req.is?.('application/x-www-form-urlencoded')) throw new RecusaDaTroca('invalid_request', 'Mande o pedido como formulário.');
      res.status(200).json(await this.autorizacao.trocar(corpo ?? {}));
    } catch (e) {
      if (!(e instanceof RecusaDaTroca)) throw e;
      res.status(e.erro === 'invalid_client' ? 401 : 400).json({ error: e.erro, error_description: e.descricao });
    }
  }

  @Post(':codigo')
  @UseGuards(PortaDaIaGuard)
  @Throttle({ default: { ttl: 60000, limit: 600 } })
  async conversar(@Req() req: any, @Res() res: any, @Body() corpo: any): Promise<void> {
    const r = await this.porta.atender(ligacaoDoPedido(req), req.headers, corpo, req.rawBody?.length ?? Number(req.headers['content-length'] ?? 0));
    res.status(r.status);
    if (!r.corpo) return void res.end();
    if (r.status === 200 && soAceitaEventos(req.headers.accept)) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      return void res.end(`event: message\ndata: ${JSON.stringify(r.corpo)}\n\n`);
    }
    res.json(r.corpo);
  }

  /** A porta não guarda conversa: não há o que ouvir (GET) nem o que encerrar (DELETE). */
  @Get(':codigo')
  @UseGuards(PortaDaIaGuard)
  @Throttle({ default: { ttl: 60000, limit: 600 } })
  ouvir(@Res() res: any): void {
    soPost(res);
  }
  @Delete(':codigo')
  @UseGuards(PortaDaIaGuard)
  @Throttle({ default: { ttl: 60000, limit: 600 } })
  encerrar(@Res() res: any): void {
    soPost(res);
  }
}

function soPost(res: any): void {
  res.setHeader('Allow', 'POST');
  res.status(405).end();
}
