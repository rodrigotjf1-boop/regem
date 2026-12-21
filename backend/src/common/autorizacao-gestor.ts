import { BadRequestException, ForbiddenException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { colaborador, funcao, perfilAcesso } from '../db/schema';
import {
  chaveDeQuemPede,
  REGUA_DA_CONFIRMACAO,
  recusaDaConfirmacaoTravada,
  reservarTentativa,
  zerarTentativas,
} from './trava-da-senha';
import { ehProvisoria, recusaDaProvisoriaParaLiberar } from './senha-provisoria';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Os níveis cuja senha LIBERA na hora (decisão do dono, 23/10/2026: presidente, gerente e supervisão, em tudo). */
export const NIVEIS_QUE_LIBERAM = ['presidente', 'gerente', 'supervisao'] as const;

// LIBERAÇÃO POR SENHA DE GESTOR — a mesma regra em todo lugar que pede "senha do gestor" na hora (cancelar e reabrir
// pedido de delivery; despachar o pedido sem todas as estações, no KDS de despacho; a sangria do perfil que pede senha).
// Vale a senha de quem é presidente, gerente ou supervisão pelo NÍVEL DE ACESSO, como no login (o perfil de acesso; sem
// perfil, a função), e que ainda tem acesso: excluído, bloqueado ou desligado não libera nada. Antes, a liberação do
// delivery olhava só a função e aceitava a senha de quem já tinha saído (ERR-192 / V48: tirar o acesso fecha TODAS as
// portas — login, PIN e esta senha). Até 23/10/2026 só presidente e gerente liberavam. Devolve quem liberou, para a
// auditoria e o comprovante.
/**
 * Só presidente e gerente — a disputa do iFood e o pedido de cancelamento/reembolso da 99 (decisão do dono, 01/11/2026:
 * "disputa iFood/cancelamento 99: só gerente e presidente respondem").
 */
export const NIVEIS_DA_PLATAFORMA = ['presidente', 'gerente'] as const;

/**
 * Só presidente e gerente liberam a ENTREGA SEM O CÓDIGO do cliente (pedido do dono, 07/12/2026: "deixar isso possível
 * somente para o presidente; o gerente, com a senha de gerência; o atendente só com a senha de um gerente"). A supervisão,
 * que libera o cancelamento, aqui não libera.
 */
export const NIVEIS_QUE_LIBERAM_SEM_CODIGO = ['presidente', 'gerente'] as const;

export async function autorizarPorSenhaDeGestor(
  db: any,
  tenantId: string,
  senha: string | null | undefined,
  // QUEM PEDE a liberação (AG0, A21; mig 578): o id de quem está logado (ou `sup:` da sessão de suporte), ou o aparelho
  // (`equipamento:<id>`, o KDS sem pessoa). As senhas erradas contam nele: 5 em 15 minutos travam a liberação por senha por 15
  // minutos para ele (423 com o prazo; a senha nem é conferida). Obrigatório: nenhuma porta da senha do gestor fica sem a trava.
  quemPede: string | null | undefined,
  // Quem pode liberar AQUI (padrão: presidente, gerente e supervisão). A plataforma usa `NIVEIS_DA_PLATAFORMA`.
  niveis: readonly string[] = NIVEIS_QUE_LIBERAM,
): Promise<{ id: string; nome: string }> {
  if (!senha) throw new BadRequestException('Informe a senha de autorização.');
  // A vez de conferir, reservada antes (V98) e FORA de qualquer transação de quem chama — `db` é a conexão do serviço, não a
  // `tx` (a errada desfeita junto com a operação não contaria).
  const chave = chaveDeQuemPede(tenantId, quemPede);
  const vez = await reservarTentativa(db, 'confirmacao', chave, REGUA_DA_CONFIRMACAO);
  if (!vez.reservou) throw recusaDaConfirmacaoTravada(vez.travadaAte);
  const liberou = await conferirSenhaDeGestor(db, tenantId, senha, niveis);
  await zerarTentativas(db, 'confirmacao', chave);
  return liberou;
}

/**
 * Só a conferência da senha do gestor, SEM a trava de quem pede — para quem já tem a própria trava contada noutro lugar (a
 * correção do estoque, `senha-com-tentativas.ts`, com a régua aprovada pelo dono). As outras portas usam
 * `autorizarPorSenhaDeGestor`.
 */
export async function conferirSenhaDeGestor(
  db: any,
  tenantId: string,
  senha: string | null | undefined,
  niveis: readonly string[] = NIVEIS_QUE_LIBERAM,
): Promise<{ id: string; nome: string }> {
  if (!senha) throw new BadRequestException('Informe a senha de autorização.');
  const candidatos = await db
    .select({
      id: colaborador.id,
      nome: colaborador.nome,
      senhaHash: colaborador.senhaHash,
      senhaProvisoriaHash: colaborador.senhaProvisoriaHash,
      nivel: perfilAcesso.nivel,
      categoria: funcao.categoria,
    })
    .from(colaborador)
    .leftJoin(funcao, eq(funcao.id, colaborador.funcaoId))
    .leftJoin(perfilAcesso, eq(perfilAcesso.id, colaborador.perfilAcessoId))
    .where(
      and(
        eq(colaborador.tenantId, tenantId),
        isNotNull(colaborador.senhaHash),
        isNull(colaborador.deletedAt),
        eq(colaborador.status, 'ativo'),
        // Só quem pode liberar entra na conta: cada senha conferida custa um bcrypt.
        inArray(sql`coalesce(${perfilAcesso.nivel}, ${funcao.categoria}::text)`, [...niveis]),
      ),
    );
  // A senha provisória (mig 593) não libera nada: quem a definiu também a sabe, e a auditoria diria que foi o dono dela.
  let provisoria = false;
  for (const c of candidatos) {
    const nivel = c.nivel ?? c.categoria;
    if (!niveis.includes(nivel)) continue;
    if (c.senhaHash && (await bcrypt.compare(senha, c.senhaHash))) {
      if (!ehProvisoria(c)) return { id: c.id, nome: c.nome };
      provisoria = true;
    }
  }
  if (provisoria) throw recusaDaProvisoriaParaLiberar();
  throw new ForbiddenException('Senha de gestor inválida.');
}

/** A recusa do PIN que não confere — quem chama separa "PIN errado" (conta tentativa) de "acesso que não vale" por ela. */
export const PIN_INVALIDO = 'PIN inválido.';

/**
 * O PIN DE QUEM ESTÁ NO APP (app "Regem Atendimento", mig 353): no celular, quem decide confirma com o PRÓPRIO PIN — a
 * pessoa já entrou com ele; o PIN só prova que é ela agora. Vale só para quem está no nível pedido (a plataforma:
 * presidente e gerente) e ainda tem acesso (excluído, bloqueado ou desligado não decide — V48). Quem não é gestor ouve
 * "chame o gerente".
 */
export async function autorizarPorPinDoUsuario(
  db: any,
  tenantId: string,
  colaboradorId: string | null | undefined,
  pin: string | null | undefined,
  niveis: readonly string[] = NIVEIS_QUE_LIBERAM,
): Promise<{ id: string; nome: string }> {
  if (!pin) throw new BadRequestException('Confirme com o seu PIN.');
  if (!colaboradorId) throw new ForbiddenException('Entre com o seu PIN no app para responder.');
  const c = await pessoaQueAutoriza(db, tenantId, colaboradorId, niveis);
  if (!c.pinHash || !(await bcrypt.compare(String(pin), c.pinHash))) throw new ForbiddenException(PIN_INVALIDO);
  return { id: c.id, nome: c.nome };
}

/**
 * A pessoa que vai autorizar, como o banco a tem AGORA: no nível pedido e com acesso (excluída, bloqueada ou desligada não
 * autoriza — V48). Só o acesso: o PIN é de quem chama (o do dia a dia, aqui em cima; o de aprovação do Mister, em
 * `mister-aprovacao.service.ts`).
 */
export async function pessoaQueAutoriza(
  db: any,
  tenantId: string,
  colaboradorId: string,
  niveis: readonly string[],
): Promise<{ id: string; nome: string; pinHash: string | null }> {
  const [c] = await db
    .select({
      id: colaborador.id,
      nome: colaborador.nome,
      pinHash: colaborador.pinHash,
      status: colaborador.status,
      deletedAt: colaborador.deletedAt,
      nivel: perfilAcesso.nivel,
      categoria: funcao.categoria,
    })
    .from(colaborador)
    .leftJoin(funcao, eq(funcao.id, colaborador.funcaoId))
    .leftJoin(perfilAcesso, eq(perfilAcesso.id, colaborador.perfilAcessoId))
    .where(and(eq(colaborador.tenantId, tenantId), eq(colaborador.id, colaboradorId)));
  if (!c || c.deletedAt || c.status !== 'ativo') throw new ForbiddenException('O seu acesso não vale mais.');
  if (!niveis.includes(c.nivel ?? c.categoria)) throw new ForbiddenException('Só gerente e presidente respondem. Chame o gerente.');
  return { id: c.id, nome: c.nome, pinHash: c.pinHash };
}
