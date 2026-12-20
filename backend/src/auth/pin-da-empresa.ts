import { ConflictException } from '@nestjs/common';
import { and, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import { colaborador } from '../db/schema';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PIN É ÚNICO POR PESSOA NA EMPRESA (A17 do plano de agentes, decisão D-AG-60 A — a variante P1, sem migration).
//
// O PIN não diz de quem é: o terminal de ponto, o app de atendimento e a assinatura da ordem de produção comparam o PIN
// digitado com o de cada pessoa da empresa. Por isso dois iguais na mesma empresa não podem existir:
//  • ao GRAVAR um PIN (o cadastro novo e a edição — os dois caminhos que escrevem `pin_hash`), ele é comparado com o das
//    outras pessoas da empresa (as mesmas que o login lê: com PIN e não excluídas); se algum confere, 409 antes de
//    qualquer gravação (V86);
//  • quem IDENTIFICA a pessoa pelo PIN compara com TODAS (`quemTemOPin`) e, com mais de uma, recusa — nunca escolhe a
//    primeira.
//
// O resumo é o bcrypt com sal: o mesmo PIN gera resumos diferentes, então não há índice único possível nem como achar no
// banco os repetidos que já existem (eles aparecem no login). E `colaborador` sincroniza nos DOIS sentidos com o servidor
// da loja: um índice único recusaria para sempre a linha criada igual na outra ponta (ERR-159). A conferência roda dentro
// da transação que grava, com a trava da empresa (`pg_advisory_xact_lock`, solta no fim da transação — nunca a de sessão
// com o pool, V10): dois salvamentos do mesmo PIN ao mesmo tempo não passam os dois. O mesmo código roda na nuvem e no
// servidor da loja; dois salvamentos iguais, um em cada ponta, no mesmo instante, só se acham no login (que recusa).

/** O 409 de quem grava um PIN que já é de outra pessoa da empresa. */
export const PIN_DE_OUTRA_PESSOA = 'Este PIN já é de outra pessoa da empresa. Escolha outro.';
/** A recusa de quem entra (ou assina) com um PIN que mais de uma pessoa tem. */
export const PIN_IGUAL_AO_DE_OUTRA = 'Este PIN é igual ao de outra pessoa. Peça ao gerente para trocar o seu.';

/**
 * Quem, entre as pessoas lidas, tem este PIN. Compara com TODAS — nunca para na primeira que confere: com duas, quem chama
 * recusa (`PIN_IGUAL_AO_DE_OUTRA`). Custo: um `bcrypt.compare` (custo 12) por pessoa com PIN.
 */
export async function quemTemOPin<T extends { pinHash: string | null }>(pessoas: readonly T[], pin: string): Promise<T[]> {
  const achadas: T[] = [];
  for (const p of pessoas) {
    if (p.pinHash && (await bcrypt.compare(String(pin), p.pinHash))) achadas.push(p);
  }
  return achadas;
}

/** O resumo de PIN de cada pessoa já comparado com o PIN novo → se confere. A 2ª passada (na trava) só compara o novo. */
export type PinsComparados = Map<string, boolean>;

/** Os resumos de PIN das OUTRAS pessoas da empresa — a mesma população que o login lê (com PIN, não excluídas). */
async function resumosDasOutras(conn: any, tenantId: string, exceto: string | null): Promise<string[]> {
  const linhas: { pinHash: string | null }[] = await conn
    .select({ pinHash: colaborador.pinHash })
    .from(colaborador)
    .where(
      and(
        eq(colaborador.tenantId, tenantId),
        isNotNull(colaborador.pinHash),
        isNull(colaborador.deletedAt),
        exceto ? ne(colaborador.id, exceto) : undefined,
      ),
    );
  return linhas.map((l) => String(l.pinHash ?? '')).filter(Boolean);
}

async function compararComAsOutras(conn: any, tenantId: string, pin: string, exceto: string | null, vistos: PinsComparados) {
  for (const resumo of await resumosDasOutras(conn, tenantId, exceto)) {
    let confere = vistos.get(resumo);
    if (confere === undefined) {
      confere = await bcrypt.compare(String(pin), resumo);
      vistos.set(resumo, confere);
    }
    if (confere) throw new ConflictException(PIN_DE_OUTRA_PESSOA);
  }
}

/**
 * A 1ª passada, SEM trava (pode rodar fora da transação que grava): o PIN contra o de todas as outras pessoas da empresa;
 * 409 se alguma já tem. Devolve o que comparou, para a 2ª passada (`travarEConferirPinLivre`) não repetir o grosso das
 * comparações com a trava segura. `exceto` = a própria pessoa, na edição.
 */
export async function conferirPinLivre(conn: any, tenantId: string, pin: string, exceto: string | null): Promise<PinsComparados> {
  const vistos: PinsComparados = new Map();
  await compararComAsOutras(conn, tenantId, pin, exceto, vistos);
  return vistos;
}

/**
 * A 2ª passada, DENTRO da transação que grava o PIN e antes da gravação: trava a empresa (até o fim da transação), relê os
 * PINs das outras pessoas e compara os que a 1ª passada não viu (o que alguém gravou nesse meio). 409 se alguma tem o
 * mesmo PIN. Sem a 1ª passada (`vistos` vazio), compara com todas aqui.
 */
export async function travarEConferirPinLivre(
  tx: any,
  tenantId: string,
  pin: string,
  exceto: string | null,
  vistos: PinsComparados = new Map(),
): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pin-unico:${tenantId}`}), 0)`);
  await compararComAsOutras(tx, tenantId, pin, exceto, vistos);
}
