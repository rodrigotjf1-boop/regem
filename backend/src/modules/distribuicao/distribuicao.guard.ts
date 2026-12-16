import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { DistribuicaoService, ESCOPO_DO_CADASTRO_2FA } from './distribuicao.service';
import { segredoDaDistribuicao } from './segredo-da-distribuicao';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type DistCtx = { sub: string; nome: string; perfil: string };

// Valida o token da DISTRIBUIÇÃO (escopo próprio + secret próprio). Rejeita token de
// loja (escopo != 'distribuicao') e carrega o usuário ativo. Anexa em req.distUser.
@Injectable()
export class DistribuicaoGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly service: DistribuicaoService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const h: string = req.headers['authorization'] ?? '';
    if (!h.startsWith('Bearer ')) throw new UnauthorizedException();
    let payload: any;
    try {
      payload = this.jwt.verify(h.slice(7), { secret: segredoDaDistribuicao() });
    } catch {
      throw new UnauthorizedException();
    }
    if (payload?.escopo !== 'distribuicao') throw new UnauthorizedException();
    // Só a conta ativa com o segundo fator ativo (AG0, A22 — `porId`).
    const u = await this.service.porId(payload.sub);
    if (!u) throw new UnauthorizedException();
    req.distUser = { sub: u.id, nome: u.nome, perfil: u.perfil } as DistCtx;
    return true;
  }
}

/**
 * As DUAS rotas do cadastro do segundo fator (`mfa/iniciar` e `mfa/confirmar` — AG0, A22): aceitam a sessão do console (de quem
 * já tem o segundo fator: nada muda) OU o token do cadastro, que a senha certa devolve a quem ainda não o cadastrou — só
 * enquanto a conta estiver ativa e sem o segundo fator. Nenhuma outra rota usa esta guarda. Marca `req.distCadastro`.
 */
@Injectable()
export class DistribuicaoCadastroGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly service: DistribuicaoService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const h: string = req.headers['authorization'] ?? '';
    if (!h.startsWith('Bearer ')) throw new UnauthorizedException();
    let payload: any;
    try {
      payload = this.jwt.verify(h.slice(7), { secret: segredoDaDistribuicao() });
    } catch {
      throw new UnauthorizedException();
    }
    const peloCadastro = payload?.escopo === ESCOPO_DO_CADASTRO_2FA;
    if (payload?.escopo !== 'distribuicao' && !peloCadastro) throw new UnauthorizedException();
    const u = peloCadastro ? await this.service.paraCadastrarSegundoFator(payload.sub) : await this.service.porId(payload.sub);
    if (!u) throw new UnauthorizedException();
    req.distUser = { sub: u.id, nome: u.nome, perfil: u.perfil } as DistCtx;
    req.distCadastro = peloCadastro;
    return true;
  }
}

// @PerfilDist('diretoria', ...) + PerfilDistGuard: restringe por perfil da distribuição.
export const PERFIL_DIST_KEY = 'perfilDist';
export const PerfilDist = (...perfis: string[]) => SetMetadata(PERFIL_DIST_KEY, perfis);

@Injectable()
export class PerfilDistGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext): boolean {
    const perfis = this.reflector.getAllAndOverride<string[]>(PERFIL_DIST_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!perfis?.length) return true;
    const req = ctx.switchToHttp().getRequest();
    if (!perfis.includes(req.distUser?.perfil)) {
      throw new ForbiddenException('Perfil da distribuição sem acesso a esta ação.');
    }
    return true;
  }
}

export const DistUser = createParamDecorator(
  (_d, ctx: ExecutionContext): DistCtx => ctx.switchToHttp().getRequest().distUser,
);
