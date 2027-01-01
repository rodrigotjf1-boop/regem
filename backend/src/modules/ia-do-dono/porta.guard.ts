import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { AutorizacaoDaIaService } from './autorizacao.service';
import { comoAEmpresa, ehSegredo } from './comum';
import { ConsultasDaIaService } from './consultas.service';
import { ESCOPO, metadadosDaLigacao, ORIGENS } from './enderecos';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Quem entra na porta da IA do dono (fase VI3). Ela não tem sessão do Regem: a prova é o acesso que a IA ganhou na autorização, apresentado no
 * endereço da ligação dele. Vai no cabeçalho `Authorization`, e em nenhum outro lugar.
 *
 * Toda recusa é a mesma, com o mesmo texto e o mesmo código: quem tenta não descobre se a ligação existe, se venceu ou de quem é. O cabeçalho
 * `WWW-Authenticate` leva o endereço dos metadados, como a especificação obriga; ele repete o endereço que a pessoa chamou, e não diz mais nada.
 */
@Injectable()
export class PortaDaIaGuard implements CanActivate {
  constructor(
    private readonly autorizacao: AutorizacaoDaIaService,
    private readonly consultas: ConsultasDaIaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest(), res = ctx.switchToHttp().getResponse();
    res.setHeader('Cache-Control', 'no-store');
    // O navegador diz de onde veio, e a página de outro site não fala com a porta. O servidor da IA não manda isto.
    if (req.headers.origin !== undefined && !ORIGENS.includes(req.headers.origin)) throw new ForbiddenException({ message: 'Origem não aceita.', code: 'ORIGEM_NAO_ACEITA' });

    const codigo = req.params?.codigo;
    const { ligacao, suspeito } = await this.autorizacao.entrar(codigo, doCabecalho(req.headers.authorization));
    if (ligacao) {
      req.ligacaoDaIa = ligacao;
      return true;
    }
    if (suspeito) await comoAEmpresa(suspeito.tenantId, () => this.consultas.anotarSemAcesso(suspeito));
    res.setHeader('WWW-Authenticate', `Bearer ${ehSegredo(codigo) ? `resource_metadata="${metadadosDaLigacao(codigo)}", ` : ''}scope="${ESCOPO}"`);
    throw new UnauthorizedException({ message: 'Ligue de novo na sua IA.', code: 'SEM_ACESSO' });
  }
}

const doCabecalho = (v: unknown): string | null => (typeof v === 'string' ? (/^Bearer ([A-Za-z0-9_-]{43})$/i.exec(v.trim())?.[1] ?? null) : null);

/** A ligação que o guarda pôs no pedido. */
export const ligacaoDoPedido = (req: any) => req.ligacaoDaIa;
