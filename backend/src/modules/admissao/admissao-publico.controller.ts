import { Body, Controller, Get, Header, HttpCode, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { AdmissaoPublicoService } from './admissao-publico.service';
import { ENVIO_DA_ADMISSAO } from './arquivo-da-admissao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LINK SEGURO DA ADMISSÃO (frente 2 da contratação; a página `/a/<código>`). Rotas PÚBLICAS, sem login: a prova é o código
// do link que chegou no WhatsApp da pessoa (só o resumo dele fica no banco; vence em 7 dias). Cada endereço tem o seu limite
// por minuto; nada fica em cache (o link morre quando a loja pede outro ou encerra). Só na nuvem.
@Controller('publico/admissao')
@CloudOnly()
export class AdmissaoPublicoController {
  constructor(private readonly links: AdmissaoPublicoService) {}

  @Get(':codigo')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  ver(@Param('codigo') codigo: string) {
    return this.links.ver(codigo);
  }

  // A frente ou o verso do documento (até 5 MB, conferido antes de ler tudo — o multer para no limite; V127).
  @Post(':codigo/documento')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @UseInterceptors(...ENVIO_DA_ADMISSAO)
  documento(@Param('codigo') codigo: string, @Body() dto: any, @UploadedFile() arquivo?: { buffer?: Buffer; size?: number }) {
    return this.links.documento(codigo, dto, arquivo);
  }

  // O "Mandar tudo para a loja": os dados de uma vez.
  @Post(':codigo')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  enviar(@Param('codigo') codigo: string, @Body() corpo: any) {
    return this.links.enviar(codigo, corpo);
  }
}
