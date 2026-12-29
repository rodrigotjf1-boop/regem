import type { Type } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { uuidDeChave } from '../../common/id-deterministico';
import { segurancaDosAlimentosDisponivel, type LojaDaCozinha } from '../seguranca-alimentos/alimentos.comum';
import { AlimentosMisterService } from '../seguranca-alimentos/alimentos-mister.service';
import { AlimentosParaAvisarService } from '../seguranca-alimentos/para-avisar.service';
import { DEFINICOES_DA_COZINHA, TEXTOS_DA_COZINHA_NO_MISTER as T, type AcaoDaCozinha, type PedidoDaCozinha } from './mister-acoes-cozinha';
import type { Erro } from './mister-cozinha-conversa';
import type { EscopoDoMister } from './mister-ferramentas.service';
import type { MisterPropostasService } from './mister-propostas.service';

// O que as partes da cozinha no Mister usam em comum (fase S5): achar o serviço da tela, saber de que loja se fala e gravar a proposta. A
// pessoa e a recusa do serviço são as mesmas das outras peças.
export { codigoDe, linhas, mensagemDe, pessoaDoGoverno as pessoaDaCozinha } from './mister-governo.comum';

/** Achado na hora: o módulo da peça é só da nuvem e não entra no do Mister (ERR-321). `null` = desligado aqui, ou sem o módulo. */
function achar<S>(moduleRef: ModuleRef | undefined, classe: Type<S>): S | null {
  if (!segurancaDosAlimentosDisponivel()) return null;
  try {
    return moduleRef?.get(classe, { strict: false }) ?? null;
  } catch {
    return null;
  }
}
export const servicoDosAlimentos = (moduleRef: ModuleRef | undefined): AlimentosMisterService | null => achar(moduleRef, AlimentosMisterService);
/** O que os avisos da cozinha leem a cada volta. */
export const leituraDosAvisos = (moduleRef: ModuleRef | undefined): AlimentosParaAvisarService | null => achar(moduleRef, AlimentosParaAvisarService);

/** A loja de que se fala, como as ferramentas a resolvem. `atual` nula: a pessoa não disse qual, ou a empresa tem uma só. */
export type Aqui = { atual: string | null; nome: string };
export const aLojaDaConversa = (e: EscopoDoMister, aqui: Aqui): string | null => aqui.atual ?? (e.lojas.length === 1 ? e.lojas[0].id : null);
export const nomesDasLojas = (e: EscopoDoMister): string[] => e.lojas.map((l) => l.nome);
/** A cozinha é de uma loja: sem ela, a resposta diz o que perguntar. */
export async function umaLoja(s: AlimentosMisterService, e: EscopoDoMister, aqui: Aqui): Promise<LojaDaCozinha | Erro> {
  const id = aLojaDaConversa(e, aqui);
  if (!id) return { erro: e.lojas.length ? T.digaALoja(nomesDasLojas(e)) : T.semLoja };
  return (await s.loja(e.tenantId, id)) ?? { erro: T.semLoja };
}
/** A loja fixa da pessoa, como a porta da tela a manda. O presidente não tem: o caso e o recolhido dizem a loja deles. */
export const unidadeDaPessoa = (e: EscopoDoMister): string | null => e.presa ?? (e.nivel === 'presidente' ? null : (e.lojas[0]?.id ?? null));

/**
 * Uma proposta por pessoa, ação e assunto, na chave que `propor_acao` usa: entre o toque e o pedido por escrito, só o último espera resposta.
 * `null` = o mesmo pedido já foi confirmado e está sendo feito.
 */
export function gravarPedidoDaCozinha(
  propostas: MisterPropostasService, e: EscopoDoMister, acao: AcaoDaCozinha, pedido: PedidoDaCozinha, prazoMin: number = DEFINICOES_DA_COZINHA[acao].prazoMin,
): Promise<{ id: string; venceEm: string | Date } | null> {
  return propostas.gravarDaConversa(
    e.tenantId, pedido.unidadeId, uuidDeChave('mister:acao:', e.tenantId, ':', e.colaboradorId, ':', acao, ':', `${pedido.alvo}:${pedido.unidadeId ?? 'empresa'}`), acao,
    DEFINICOES_DA_COZINHA[acao].nivel, { ...pedido.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, prazoMin,
  );
}
