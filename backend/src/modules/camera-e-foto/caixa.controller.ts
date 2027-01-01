import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { ENVIO_DO_ARQUIVO } from '../agenda-obrigacoes/arquivo-da-agenda';
import type { UploadedFileLike } from '../midia/midia.service';
import { CaixaService } from './caixa.service';
import { AjustesDoCaixaDto, CienciaDoCaixaDto, ConversaDto, ExplicarDto, idDaRota, lerPelaPorta, semCampos } from './dto/caixa.dto';
import { LigarOCaixaService } from './ligar-o-caixa.service';
import { RecortesService } from './recortes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// RELATÓRIOS › CANCELAMENTOS DE ITENS › "CAIXA E CÂMERA" (fase OL2; protótipo `mockups/regem-camera-e-foto.html`; mig 654): os turnos que fugiram do
// comum. Só NUVEM e SÓ O PRESIDENTE, em toda rota: o gerente também fica no caixa. Sem `CAIXA_CONFERIDO=1`, toda rota responde que não existe antes de ler o
// pedido. A tabela dos campos está em `dto/caixa.dto.ts`.
@Controller('camera-e-foto/caixa')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('cancelamentos')
@Roles('presidente')
export class CaixaController {
  constructor(
    private readonly caixa: CaixaService,
    private readonly ligar: LigarOCaixaService,
    private readonly recortes: RecortesService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  aba(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.caixa.aba(user, unidade);
  }

  @Get('ajustes')
  @Header('Cache-Control', 'no-store')
  lerAjustes(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.ligar.ler(user);
  }
  @Post('ajustes')
  @HttpCode(200)
  mudarAjustes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ligar.mudar(user, lerPelaPorta(AjustesDoCaixaDto, dto));
  }
  @Post('ciencia')
  @HttpCode(200)
  ciencia(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ligar.ciencia(user, lerPelaPorta(CienciaDoCaixaDto, dto));
  }
  @Post('impacto')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DO_ARQUIVO)
  impacto(@CurrentUser() user: AuthUser, @UploadedFile() arquivo: UploadedFileLike | undefined, @Body() dto: any) {
    semCampos(dto);
    return this.ligar.impacto(user, arquivo);
  }

  @Get('casos/:id')
  @Header('Cache-Control', 'no-store')
  um(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.caixa.um(user, unidade, idDaRota(id));
  }
  @Post('casos/:id/explicar')
  @HttpCode(200)
  explicar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.caixa.explicar(user, unidade, idDaRota(id), lerPelaPorta(ExplicarDto, dto));
  }
  @Post('casos/:id/conversa')
  @HttpCode(200)
  conversa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.caixa.conversa(user, unidade, idDaRota(id), lerPelaPorta(ConversaDto, dto));
  }

  // O recorte do balcão (fase OL3; mig 667): uma linha do caso, só a área do caixa, com a cabeça de todos apagada na loja.
  @Post('casos/:id/recortes/:linha')
  @HttpCode(200)
  pedirRecorte(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('linha') linha: string, @Body() dto: any) {
    semCampos(dto);
    return this.recortes.pedir(user, unidade, idDaRota(id), idDaRota(linha));
  }
  @Get('casos/:id/recortes/:linha')
  @Header('Cache-Control', 'no-store')
  verRecorte(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('linha') linha: string, @Query() q: any) {
    semCampos(q);
    return this.recortes.um(user, unidade, idDaRota(id), idDaRota(linha));
  }
  // Não existe endereço da imagem: ela só sai por aqui, com a sessão do presidente, e não fica guardada no navegador. O nome do arquivo não diz nada.
  @Get('casos/:id/recortes/:linha/imagem')
  @Header('Cache-Control', 'no-store, private')
  async imagemDoRecorte(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('linha') linha: string, @Query() q: any) {
    semCampos(q);
    const { bytes, mime } = await this.recortes.imagem(user, unidade, idDaRota(id), idDaRota(linha));
    return new StreamableFile(bytes, { type: mime, disposition: 'inline', length: bytes.length });
  }
}
