import { applyDecorators, Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Res, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { PacotePaginaService } from './pacote-pagina.service';
import { PacotePessoasService } from './pacote-pessoas.service';
import { entregar } from './pacote.entrega';
import { ENVIO_DAS_GUIAS, PodeMandarDeVolta, SESSAO } from './pacote.volta-envio';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Por minuto e por IP. O teto de cada link (tentativas, códigos, aberturas, vagas de baixar) é o do serviço, contado no banco. */
const porMinuto = (limit: number) => Throttle({ default: { ttl: 60000, limit } });
/** O que esta página responde não fica guardado no caminho, não leva o endereço a outro site e não entra em busca. */
const SoDaPagina = () => applyDecorators(Header('Cache-Control', 'no-store'), Header('Referrer-Policy', 'no-referrer'), Header('X-Robots-Tag', 'noindex, nofollow'));

// A PÁGINA DO ESCRITÓRIO (`/k/<endereço>`). Rotas PÚBLICAS, sem login: a pessoa do escritório não é usuária do Regem. A prova são duas coisas que chegam por caminhos
// diferentes: o endereço, no e-mail (só o resumo dele fica no banco), e o código, no WhatsApp. O endereço sozinho diz só que o link existe; o mês, os arquivos e os botões
// pedem a sessão que o código abre. O mesmo endereço serve ao contato novo, que confirma os dois códigos. Só na nuvem.
@Controller('publico/pacote')
@CloudOnly()
export class PacotePublicoController {
  constructor(
    private readonly pagina: PacotePaginaService,
    private readonly pessoas: PacotePessoasService,
  ) {}

  // Sem efeito nenhum: o antivírus do e-mail abre o link antes da pessoa.
  @Get(':endereco')
  @SoDaPagina()
  @porMinuto(30)
  ver(@Param('endereco') endereco: string, @Headers(SESSAO) sessao?: string) {
    return this.pagina.ver(endereco, sessao);
  }

  @Post(':endereco/codigo')
  @HttpCode(200)
  @SoDaPagina()
  @porMinuto(5)
  codigo(@Param('endereco') endereco: string) {
    return this.pagina.codigo(endereco);
  }

  @Post(':endereco/abrir')
  @HttpCode(200)
  @SoDaPagina()
  @porMinuto(10)
  abrir(@Param('endereco') endereco: string, @Body() corpo: any) {
    return this.pagina.abrir(endereco, corpo);
  }

  // "Pedir outro link", quando este não abre mais: o pedido aparece na tela do presidente, e quem manda o link novo é ele.
  @Post(':endereco/outro-link')
  @HttpCode(200)
  @SoDaPagina()
  @porMinuto(5)
  pedirOutro(@Param('endereco') endereco: string) {
    return this.pagina.pedirOutro(endereco);
  }

  @Post(':endereco/recebi')
  @HttpCode(200)
  @SoDaPagina()
  @porMinuto(10)
  recebi(@Param('endereco') endereco: string, @Headers(SESSAO) sessao?: string) {
    return this.pagina.recebi(endereco, sessao);
  }

  @Post(':endereco/pergunta')
  @HttpCode(200)
  @SoDaPagina()
  @porMinuto(5)
  perguntar(@Param('endereco') endereco: string, @Body() corpo: any, @Headers(SESSAO) sessao?: string) {
    return this.pagina.perguntar(endereco, sessao, corpo);
  }

  // As guias e os contracheques que voltam. A guarda confere a sessão, a loja e a vez do dia ANTES de o arquivo ser lido.
  @Post(':endereco/guias')
  @HttpCode(200)
  @SoDaPagina()
  @porMinuto(6)
  @UseGuards(PodeMandarDeVolta)
  @UseInterceptors(...ENVIO_DAS_GUIAS)
  mandarDeVolta(@Param('endereco') endereco: string, @Body() corpo: any, @UploadedFiles() arquivos: any[], @Headers(SESSAO) sessao?: string) {
    return this.pagina.mandarDeVolta(endereco, sessao, corpo, arquivos);
  }

  @Get(':endereco/arquivos/:id')
  @SoDaPagina()
  @porMinuto(20)
  async arquivo(@Param('endereco') endereco: string, @Param('id') id: string, @Res({ passthrough: true }) res: Response, @Headers(SESSAO) sessao?: string) {
    return entregar(await this.pagina.arquivo(endereco, sessao, id), res);
  }

  @Get(':endereco/tudo')
  @SoDaPagina()
  @porMinuto(5)
  async tudo(@Param('endereco') endereco: string, @Res({ passthrough: true }) res: Response, @Headers(SESSAO) sessao?: string) {
    return entregar(await this.pagina.tudo(endereco, sessao), res);
  }

  // O contato novo confirma os dois códigos: o do e-mail e o do WhatsApp.
  @Post(':endereco/contato')
  @HttpCode(200)
  @SoDaPagina()
  @porMinuto(10)
  confirmarContato(@Param('endereco') endereco: string, @Body() corpo: any) {
    return this.pessoas.confirmar(endereco, corpo);
  }
}
