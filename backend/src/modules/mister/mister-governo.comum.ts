import { HttpException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import type { AuthUser } from '../../auth/auth-user';
import { uuidDeChave } from '../../common/id-deterministico';
import { governoDisponivel } from '../governo/governo.comum';
import { GovernoMisterService } from '../governo/governo-mister.service';
import { deFora } from '../governo/governo.textos';
import { ACOES } from './mister-acoes';
import type { AcaoDoGoverno, PedidoDoGoverno } from './mister-acoes-governo';
import type { EscopoDoMister } from './mister-ferramentas.service';
import type { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O que os serviços das certidões e das caixas no Mister usam em comum (fase G3): achar o serviço da tela, falar com ele como a pessoa, ler a
// recusa dele e gravar a proposta.

/** Achado na hora: o módulo do governo é só da nuvem e não entra no do Mister (ERR-321). `null` = desligado aqui, ou sem o módulo. */
export function servicoDoGoverno(moduleRef: ModuleRef | undefined): GovernoMisterService | null {
  if (!governoDisponivel()) return null;
  try {
    return moduleRef?.get(GovernoMisterService, { strict: false }) ?? null;
  } catch {
    return null;
  }
}

/** A pessoa como o serviço da tela a vê. O presidente, na empresa inteira: a certidão e a caixa não são de uma loja só. */
export const pessoaDoGoverno = (e: EscopoDoMister): AuthUser =>
  ({
    tenantId: e.tenantId, colaboradorId: e.colaboradorId, categoria: e.nivel, unidadeId: e.nivel === 'presidente' ? null : (e.presa ?? null), nome: e.nome ?? null,
    permissoes: e.permissoes, origem: 'mister',
  }) as AuthUser;

const respostaDe = (err: HttpException): any => err.getResponse();
export const codigoDe = (err: unknown): unknown => (err instanceof HttpException ? respostaDe(err)?.code : undefined);
/** O motivo como a tela o diz, com o lugar de resolver quando ela o mostra num botão. Pode trazer nome de loja ou de quem depende: passa pela limpeza. */
export function mensagemDe(err: HttpException): string {
  const r = respostaDe(err);
  const onde = r?.details?.onde;
  return deFora(`${(typeof r === 'string' ? r : r?.message) ?? err.message}${onde ? ` Fica em ${onde}.` : ''}`, 260);
}

/**
 * Uma proposta por pessoa, ação e assunto, na chave que `propor_acao` usa: entre o toque e o pedido por escrito, só o último espera resposta.
 * `null` = o mesmo pedido já foi confirmado e está sendo feito.
 */
export function gravarPedido(
  propostas: MisterPropostasService, e: EscopoDoMister, acao: AcaoDoGoverno, pedido: PedidoDoGoverno, prazoMin: number = ACOES[acao].prazoMin,
): Promise<{ id: string; venceEm: string | Date } | null> {
  return propostas.gravarDaConversa(
    e.tenantId, null, uuidDeChave('mister:acao:', e.tenantId, ':', e.colaboradorId, ':', acao, ':', `${pedido.alvo}:empresa`), acao, ACOES[acao].nivel,
    { ...pedido.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, prazoMin,
  );
}

export const linhas = (r: any): any[] => r?.rows ?? r ?? [];
