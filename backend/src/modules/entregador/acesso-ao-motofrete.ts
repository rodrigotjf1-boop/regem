import { BadRequestException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { ChaveSegredosAusente, cifrar, decifrarBytes } from '../../common/cifra-segredo';
import { cnpjComMascara } from '../../common/cnpj';
import { sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { ehFuncaoDeEntregador } from '../../common/motofrete';
import { ehPrestador } from '../../common/prestador';
import type { AuditoriaService } from '../auditoria/auditoria.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUEM LÊ E GRAVA O CADASTRO DO ENTREGADOR (frente 5 da contratação, fase 11; V4, V48, V86, V96). A guarda da rota confere o perfil
// e a permissão "Delivery"; aqui, a PESSOA: da empresa, da loja de quem age (ou sem loja) e com função de entregador. Fora disso a
// resposta é sempre a mesma, 404 — a recusa não conta que a pessoa existe noutra loja (V130).

export const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O instante como texto ISO, sem depender do fuso da sessão (ERR-524). */
export const iso = (col: string) => sql.raw(`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);

export const NAO_ACHOU_O_ENTREGADOR = 'Entregador não encontrado.';

/** "Ver valores em R$": sem ela, nenhum valor sai do servidor. */
export const podeVerValores = (user: AuthUser): boolean => !!user.permissoes?.ver_financeiro;

/** Presidente e gerente gravam; a supervisão só vê a lista. */
export const podeEditar = (user: AuthUser): boolean => user.categoria === 'presidente' || user.categoria === 'gerente';

/** Sem "Ver valores em R$", a pessoa não grava nem baixa o que é valor [proposta]. */
export function exigirVerValores(user: AuthUser, oQue: string): void {
  if (podeVerValores(user)) return;
  throw new ForbiddenException(`${oQue} é de quem tem a permissão "Ver valores em R$". Quem muda o perfil é o presidente.`);
}

export interface PessoaDoMotofrete {
  id: string;
  nome: string;
  unidadeId: string | null;
  vinculo: string;
  funcao: string;
  sexo: 'F' | 'M' | null;
}

/**
 * O entregador da rota. `travar`: a linha dele fica presa até o fim da transação (as gravações da mesma pessoa e o pagamento dela
 * andam um de cada vez; `for no key update` não segura quem só a referencia — ponto, escala, pedidos).
 */
export async function pessoaDoMotofrete(
  exec: any,
  user: AuthUser,
  unidade: string | null,
  colaboradorId: string,
  travar = false,
): Promise<PessoaDoMotofrete> {
  if (!UUID.test(String(colaboradorId))) throw new NotFoundException(NAO_ACHOU_O_ENTREGADOR);
  const [p] = linhas(
    await exec.execute(sql`
      select c.id::text as id, c.nome, c.unidade_id::text as unidade_id, c.vinculo::text as vinculo,
             (select f.nome from funcao f where f.id = c.funcao_id and f.tenant_id = c.tenant_id) as funcao,
             (select dp.sexo from colaborador_dados_pessoais dp where dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id) as sexo
        from colaborador c
       where c.id = ${colaboradorId}::uuid and c.tenant_id = ${user.tenantId}::uuid and c.deleted_at is null
             ${sqlUnidadeOuRede('c.unidade_id', unidade)}
       ${travar ? sql`for no key update of c` : sql``}`),
  );
  if (!p || !ehFuncaoDeEntregador(p.funcao)) throw new NotFoundException(NAO_ACHOU_O_ENTREGADOR);
  return {
    id: String(p.id),
    nome: String(p.nome),
    unidadeId: p.unidade_id ?? null,
    vinculo: String(p.vinculo),
    funcao: String(p.funcao),
    sexo: p.sexo === 'F' || p.sexo === 'M' ? p.sexo : null,
  };
}

/** O substituto, o CNPJ e a NFS-e são do MEI: dos outros vínculos a porta recusa [proposta]. */
export function exigirMei(p: { vinculo: string }, oQue: string): void {
  if (ehPrestador(p.vinculo)) return;
  throw new BadRequestException({ code: 'SO_DO_MEI', message: `${oQue} é só do MEI prestador.` });
}

/** "**.345.678/0001-**": o CNPJ nunca sai inteiro na resposta. */
export function cnpjMascarado(cnpj: string | null | undefined): string | null {
  if (!cnpj) return null;
  return cnpjComMascara(cnpj).replace(/^../, '**').replace(/..$/, '**');
}

/** Cifra fora da transação (até 5 MB); o servidor sem a chave de proteção responde 503, nunca grava aberto. */
export function cifrarArquivo(bytes: Buffer): string {
  try {
    return cifrar(bytes);
  } catch (e) {
    if (e instanceof ChaveSegredosAusente) throw new ServiceUnavailableException(e.message);
    throw e;
  }
}
export function abrirArquivo(cifrado: string): Buffer {
  try {
    return decifrarBytes(cifrado);
  } catch (e) {
    if (e instanceof ChaveSegredosAusente) throw new ServiceUnavailableException(e.message);
    throw e;
  }
}

/** A linha da auditoria: quem, o quê e de quem — nunca o documento, o CNPJ inteiro nem o valor. */
export function daAuditoria(user: AuthUser, p: { id: string; unidadeId: string | null }, acao: string, detalhe: Record<string, unknown>) {
  return {
    tenantId: user.tenantId,
    unidadeId: p.unidadeId,
    atorId: user.colaboradorId ?? null,
    atorPerfil: user.categoria,
    tipo: 'pessoas',
    acao,
    entidadeTipo: 'colaborador',
    entidadeId: p.id,
    detalhe,
    origem: 'web',
  } as Parameters<AuditoriaService['registrar']>[0];
}
