import { Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { lerPelaPorta, semCampos } from '../cozinha/dto/cozinha.dto';
import { EscolherHorarioDto } from './dto/vagas.dto';
import { EscolhaDoHorarioService } from './escolha-do-horario.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PÁGINA EM QUE A PESSOA CONVIDADA ESCOLHE O HORÁRIO (`/h/<código>`, CV4). Rotas PÚBLICAS, sem login: a prova é o código do link que chegou no
// WhatsApp dela (no banco fica só a marca dele; vence em 7 dias). Nenhum dado da pessoa sai daqui. Limite por endereço, nada em cache, só na nuvem.
@Controller('publico/entrevista')
@CloudOnly()
export class EntrevistaPublicaController {
  constructor(private readonly escolha: EscolhaDoHorarioService) {}

  @Get(':codigo')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  ver(@Param('codigo') codigo: string) {
    return this.escolha.ver(codigo);
  }

  @Post(':codigo')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  escolher(@Param('codigo') codigo: string, @Body() dto: any) {
    return this.escolha.escolher(codigo, lerPelaPorta(EscolherHorarioDto, dto).horarioId);
  }

  @Post(':codigo/nao-posso')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  naoPosso(@Param('codigo') codigo: string, @Body() dto: any) {
    semCampos(dto);
    return this.escolha.naoPosso(codigo);
  }
}
