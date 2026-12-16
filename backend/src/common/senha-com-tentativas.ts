import { BadRequestException, ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { conferirSenhaDeGestor } from './autorizacao-gestor';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A SENHA DE QUEM LIBERA, COM TETO DE TENTATIVAS (frente "Movimentações do estoque", decisões MV-3 e MV-4 do protótipo aprovado
// em 04/12/2026): corrigir e desfazer um lançamento pedem a senha de presidente, gerente ou supervisão — a mesma da sangria e do
// cancelamento —, e 5 senhas erradas em 10 minutos, POR PESSOA LOGADA, travam a pessoa por 10 minutos.
//
// O contador são as próprias linhas de auditoria da senha errada (`audit_log`, como a trava do PIN — `auth.service`): nada de
// tabela nova nem estado na memória do processo (a API pode ter mais de uma instância). A conferência e a gravação do erro rodam
// numa transação com uma trava POR PESSOA (V98: o teto é conferido na mesma operação que reserva a tentativa — cinco envios ao
// mesmo tempo com quatro erros gravados não passam todos; o segundo espera o primeiro gravar o quinto). A trava é só da pessoa:
// não segura ninguém mais.

export const ERROS_ATE_TRAVAR = 5;
export const JANELA_DOS_ERROS_MS = 10 * 60_000;
export const TEMPO_TRAVADO_MS = 10 * 60_000;
export const ACAO_SENHA_ERRADA = 'senha_de_correcao_errada';

/**
 * Até quando a pessoa fica travada, pelos instantes dos erros (ms, em ordem). Trava a partir do erro que completa 5 numa janela
 * de 10 minutos e dura 10 minutos desde ELE — o 5º erro às 10h09 trava até 10h19, mesmo que o 1º tenha sido às 10h00.
 */
export function travadoAte(erros: number[], agora: number): number | null {
  const e = [...erros].sort((a, b) => a - b);
  let ate: number | null = null;
  for (let i = ERROS_ATE_TRAVAR - 1; i < e.length; i++)
    if (e[i] - e[i - (ERROS_ATE_TRAVAR - 1)] < JANELA_DOS_ERROS_MS) ate = e[i] + TEMPO_TRAVADO_MS;
  return ate != null && ate > agora ? ate : null;
}

/** Quantas tentativas ainda restam antes de travar: os erros dos últimos 10 minutos contam. */
export function tentativasQueRestam(erros: number[], agora: number): number {
  const recentes = erros.filter((t) => t > agora - JANELA_DOS_ERROS_MS).length;
  return Math.max(0, ERROS_ATE_TRAVAR - recentes);
}

type Auditoria = { registrarNaTransacao: (tx: any, e: any) => Promise<void> };

/**
 * Confere a senha de quem libera para a pessoa logada `atorId`. Certo: devolve quem liberou. Errado: grava o erro (na mesma
 * transação da conferência) e responde 403 `SENHA_ERRADA` com as tentativas que restam. Travada: 429 `SENHA_TRAVADA` com o fim
 * da trava, SEM conferir a senha (nem gastar um bcrypt).
 */
export async function autorizarComTentativas(
  db: any,
  auditoria: Auditoria,
  tenantId: string,
  ator: { colaboradorId?: string | null; categoria?: string | null },
  senha: string | null | undefined,
  contexto: { unidadeId?: string | null; entidadeTipo?: string; entidadeId?: string },
): Promise<{ id: string; nome: string }> {
  if (!senha) throw new BadRequestException('Digite a senha de quem libera a correção (presidente, gerente ou supervisão).');
  const quem = ator.colaboradorId ?? null;
  if (!quem) throw new ForbiddenException('Entre com o seu usuário para corrigir lançamentos do estoque.');
  const r = await db.transaction(async (tx: any) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`senha-correcao:${tenantId}:${quem}`}), 0)`);
    const lidos: any = await tx.execute(sql`
      select (extract(epoch from now()) * 1000)::float8 as agora,
             coalesce(array_agg((extract(epoch from created_at) * 1000)::float8 order by created_at)
                      filter (where created_at is not null), '{}') as erros
        from (select created_at from audit_log
               where tenant_id = ${tenantId} and actor_id = ${quem} and tipo = 'estoque' and acao = ${ACAO_SENHA_ERRADA}
                 and created_at > now() - interval '30 minutes') e`);
    const linha = (lidos.rows ?? lidos)[0] ?? {};
    const agora = Number(linha.agora) || Date.now();
    const erros: number[] = (linha.erros ?? []).map((x: any) => Number(x));
    const ate = travadoAte(erros, agora);
    if (ate) return { travadoAte: ate };
    try {
      // Só a conferência: esta porta tem a própria trava (acima, MV-4), não a da confirmação (AG0, A21).
      return { liberou: await conferirSenhaDeGestor(tx, tenantId, senha) };
    } catch (e) {
      if (!(e instanceof ForbiddenException)) throw e;
      await auditoria.registrarNaTransacao(tx, {
        tenantId,
        atorId: quem,
        atorPerfil: ator.categoria ?? null,
        tipo: 'estoque',
        acao: ACAO_SENHA_ERRADA,
        unidadeId: contexto.unidadeId ?? null,
        entidadeTipo: contexto.entidadeTipo ?? null,
        entidadeId: contexto.entidadeId ?? null,
        detalhe: {}, // nunca a senha
        origem: 'web',
      });
      const depois = [...erros, agora];
      return { errou: true, restam: tentativasQueRestam(depois, agora), travadoAte: travadoAte(depois, agora) };
    }
  });
  if (r.liberou) return r.liberou;
  if (r.errou && !r.travadoAte)
    throw new ForbiddenException({
      statusCode: 403,
      code: 'SENHA_ERRADA',
      message: `Senha errada. ${r.restam === 1 ? 'Resta 1 tentativa' : `Restam ${r.restam} tentativas`} antes de travar por 10 minutos.`,
      details: { restam: r.restam },
    });
  throw new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      code: 'SENHA_TRAVADA',
      message: 'Senha errada 5 vezes: a correção fica travada para você por 10 minutos. Peça a quem libera para tentar depois.',
      details: { ate: new Date(r.travadoAte).toISOString() },
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}
