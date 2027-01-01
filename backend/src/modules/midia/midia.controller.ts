import {
  Controller,
  Inject,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { empresaRecusaRepetida, impressaoDoArquivo } from '../camera-e-foto/marcas-da-tarefa';
import { SyncCtx, SyncCtxData, SyncTokenGuard } from '../sync/sync-token.guard';
import { MidiaService, UploadedFileLike } from './midia.service';

@Controller('midia')
export class MidiaController {
  constructor(
    private readonly service: MidiaService,
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
  ) {}

  // multipart/form-data, campo "file". Qualquer usuário autenticado pode enviar.
  @Post('upload')
  @UseGuards(JwtAuthGuard)
  // Corta no Multer antes de bufferizar arquivo gigante (defesa em profundidade;
  // o service ainda valida os magic bytes de imagem).
  @UseInterceptors(FileInterceptor('file', { defParamCharset: 'utf8', limits: { fileSize: 8 * 1024 * 1024 } }))
  async upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: UploadedFileLike,
  ) {
    const guardada = await this.service.upload(user.tenantId, file);
    // Só quem confere a foto repetida (mig 654) recebe também a impressão dela: a tela a manda de volta ao concluir a tarefa.
    return (await empresaRecusaRepetida(this.db, user.tenantId)) ? { ...guardada, arquivo: impressaoDoArquivo(file.buffer) } : guardada;
  }

  // P4 seguro: o EDGE posta a imagem local aqui (x-sync-token) e a NUVEM sobe ao
  // Supabase (a service key fica só na nuvem — o edge nunca a tem). tenant vem do token.
  @Post('edge/upload')
  @UseGuards(SyncTokenGuard)
  @UseInterceptors(FileInterceptor('file', { defParamCharset: 'utf8', limits: { fileSize: 8 * 1024 * 1024 } }))
  uploadEdge(@SyncCtx() ctx: SyncCtxData, @UploadedFile() file: UploadedFileLike) {
    return this.service.uploadBuffer(ctx.tenantId, file?.buffer);
  }
}
