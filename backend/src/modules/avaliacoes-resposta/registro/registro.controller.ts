import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, StreamableFile, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../../auth/permissoes.guard';
import { RequirePerm } from '../../../auth/require-perm.decorator';
import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { UnidadeAtual } from '../../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { disposicaoDoArquivo } from '../../contratacao/contratacao.controller';
import { idDaRota, lerPelaPorta, semCampos } from '../dto/avaliacoes.dto';
import { folhaDoRegistro, nomeDaLista, pdfDoRegistro } from './registro-pdf';
import { AnotarDto, FiltrosDoRegistroDto, MudarAnotadaDto, QueMesDto, TirarAnotadaDto } from './registro.dto';
import { RegistroDoMesService } from './registro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DELIVERY › AVALIAÇÕES › REGISTRO DO MÊS (RC4; protótipo `mockups/regem-avaliacoes-e-clientes.html`; mig 662). Só NUVEM, atrás da mesma chave das
// avaliações com resposta. Do presidente e do gerente da loja. Cada corpo é conferido em `registro.dto.ts`.
@Controller('reclamacoes-do-mes')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('delivery')
@Roles('presidente', 'gerente')
export class RegistroDoMesController {
  constructor(private readonly registro: RegistroDoMesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    const { limite, ...filtros } = lerPelaPorta(FiltrosDoRegistroDto, q);
    return this.registro.tela(user, unidade, { ...filtros, limite: limite === undefined ? undefined : Number(limite) });
  }

  @Get('lista.pdf')
  @Header('Cache-Control', 'no-store')
  async listaEmPdf(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    const { mes } = lerPelaPorta(QueMesDto, q);
    const folha = folhaDoRegistro(await this.registro.mes(user, unidade, mes), user.nome ?? null, Date.now());
    const bytes = await pdfDoRegistro(folha);
    return new StreamableFile(bytes, { type: 'application/pdf', disposition: disposicaoDoArquivo(nomeDaLista(folha)), length: bytes.length });
  }

  /** A que a equipe anotou. */
  @Get('anotadas/:id')
  @Header('Cache-Control', 'no-store')
  anotada(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.registro.anotada(user, unidade, idDaRota(id));
  }

  @Post('anotadas')
  @HttpCode(200)
  anotar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    const d = lerPelaPorta(AnotarDto, dto);
    return this.registro.anotar(user, unidade, {
      tentativa: d.tentativa.toLowerCase(), lojaId: d.lojaId.toLowerCase(), lugar: d.lugar, dia: d.dia, hora: d.hora, oQue: d.oQue, feito: d.feito, resolvida: d.resolvida,
    });
  }

  @Post('anotadas/:id/mudar')
  @HttpCode(200)
  mudar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const d = lerPelaPorta(MudarAnotadaDto, dto);
    return this.registro.mudar(user, unidade, idDaRota(id), { versao: d.versao, lugar: d.lugar, dia: d.dia, hora: d.hora, oQue: d.oQue, feito: d.feito, resolvida: d.resolvida });
  }

  @Post('anotadas/:id/tirar')
  @HttpCode(200)
  tirar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    const { versao } = lerPelaPorta(TirarAnotadaDto, dto);
    return this.registro.tirar(user, unidade, idDaRota(id), { versao });
  }
}
