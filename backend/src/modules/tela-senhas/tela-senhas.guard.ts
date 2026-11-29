import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { dentroDoLimite, registrarTokenValidado } from '../../common/dispositivo-limite';

/* eslint-disable @typescript-eslint/no-explicit-any */

const primeiro = (v: unknown) => (Array.isArray(v) ? v[0] : v);

/**
 * A tela de senhas (mig 337) se identifica pelo `X-Tela-Id` + `X-Tela-Segredo` que recebeu no pareamento — sem login.
 * O segredo validado sai do limite por IP (a loja divide o IP entre caixas, sync e app: `common/dispositivo-limite`) e
 * passa ao limite por aparelho; segredo desconhecido segue limitado por IP, como sempre. 401 = a TV volta a pedir o código.
 */
@Injectable()
export class TelaSenhasGuard implements CanActivate {
  constructor(private readonly equipamentos: EquipamentoService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const id = String(primeiro(req.headers?.['x-tela-id']) ?? '');
    const segredo = primeiro(req.headers?.['x-tela-segredo']);
    const tela = await this.equipamentos.validarTela(id, segredo ? String(segredo) : null);
    if (!tela) {
      // O motivo em `code` (V70): só `TERMINAL_REVOGADO` faz a TV esquecer o pareamento (KDS-R1-14).
      const code = await this.equipamentos.motivoDaRecusaDaTela(id);
      throw new UnauthorizedException({
        message:
          code === 'TERMINAL_REVOGADO'
            ? 'Esta tela de senhas foi desconectada no Regem. Gere um código novo em Configurações › Equipamentos e pareie de novo.'
            : 'Esta tela de senhas não foi reconhecida agora. Ela tenta de novo sozinha; se continuar, pareie de novo com o código gerado em Equipamentos.',
        code,
      });
    }
    registrarTokenValidado(String(segredo));
    if (!dentroDoLimite(tela.id)) throw new HttpException('Muitas leituras desta tela — aguarde um minuto.', HttpStatus.TOO_MANY_REQUESTS);
    req.telaSenhas = tela;
    return true;
  }
}

/** A tela que chamou (o equipamento validado pela guarda). */
export const TelaAtual = createParamDecorator((_d: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().telaSenhas);
