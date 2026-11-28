import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ModuloService } from '../modules/modulo/modulo.service';
import { MODULO_KEY } from './require-modulo.decorator';
import type { AuthUser } from './auth-user';
import { lojaEscolhida } from './unidade-atual.decorator';

// Corta o acesso quando o módulo ativável exigido está DESLIGADO para a unidade do
// usuário (override da loja > padrão da rede). Aplica RBAC no servidor: mesmo que o
// front mostre a tela, a API recusa. O escopo por unidade usa a unidade do usuário.
@Injectable()
export class ModuloGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly modulos: ModuloService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const chave = this.reflector.getAllAndOverride<string | undefined>(MODULO_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!chave) return true; // handler sem @RequireModulo → não gera restrição
    const req = ctx.switchToHttp().getRequest();
    const user = req.user as AuthUser | undefined;
    if (!user) return true; // sem usuário, o JwtAuthGuard já barra antes
    // Rodada 7, MIS-B-06 (ERR-661): a loja que a pessoa USA (a fixa, ou a escolhida pelo presidente no seletor), não só a do
    // cadastro — o presidente na loja onde o módulo está desligado não passa pelo ajuste da rede.
    const ativo = await this.modulos.ativo(user.tenantId, lojaEscolhida(req), chave);
    if (!ativo)
      throw new ForbiddenException(`Módulo "${chave}" está desativado para esta unidade.`);
    return true;
  }
}
