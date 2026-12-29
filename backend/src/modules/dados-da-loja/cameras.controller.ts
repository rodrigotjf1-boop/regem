import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { ENVIO_DA_ADMISSAO } from '../admissao/arquivo-da-admissao';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { CamerasService } from './cameras.service';
import { AcertarCameraDto, ConferiCamerasDto, MudarCamerasDto, VerCamerasDto } from './dto/cameras.dto';
import { baixar } from './papeis.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Configurações › Dados e câmeras › Câmeras (fase CD2; protótipo `mockups/regem-dados-da-loja.html`, CD-8 e CD-9; mig 634). Só NUVEM.
//
//  • Quem cuida: o presidente (e o C&O) em todas as lojas; o gerente, na dele, quando o ajuste deixa. A régua é do serviço.
//  • O Regem não vê, não recebe e não guarda imagem de câmera: não há porta para vídeo, endereço de câmera nem senha de gravador
//    (`cameras-sem-imagem.spec.ts`). A foto que entra é a da câmera no teto ou a da placa na parede.
//  • Câmera em banheiro, vestiário ou provador é recusada, com o motivo.
@Controller('dados-da-loja')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente', 'gerente')
export class CamerasController {
  constructor(private readonly cameras: CamerasService) {}

  @Get('cameras')
  ver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.cameras.ver(user, unidade, lerPelaPorta(VerCamerasDto, q).lojaId);
  }

  @Put('cameras')
  mudar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any) {
    return this.cameras.mudar(user, unidade, lerPelaPorta(MudarCamerasDto, corpo));
  }

  // Multipart: os campos e, se houver, a foto da câmera no teto ou da placa (campo `arquivo`, até 5 MB).
  @Post('cameras/acerto')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DA_ADMISSAO)
  acertar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any, @UploadedFile() arquivo?: { buffer?: Buffer }) {
    return this.cameras.acertar(user, unidade, lerPelaPorta(AcertarCameraDto, corpo), arquivo);
  }

  @Post('cameras/conferi')
  @HttpCode(200)
  conferi(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any) {
    return this.cameras.conferi(user, unidade, lerPelaPorta(ConferiCamerasDto, corpo));
  }

  @Get('cameras/fotos/:id')
  @Header('Cache-Control', 'no-store')
  async foto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return baixar(await this.cameras.foto(user, unidade, id));
  }

  // A placa de 30 por 30 centímetros, com o texto da lei. A mesma para todas as lojas.
  @Get('placa')
  @Header('Cache-Control', 'no-store')
  async placa(@CurrentUser() user: AuthUser) {
    return baixar(await this.cameras.placa(user));
  }
}
