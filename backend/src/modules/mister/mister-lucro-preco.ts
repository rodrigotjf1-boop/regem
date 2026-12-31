import type { ModuleRef } from '@nestjs/core';
import { uuidDeChave } from '../../common/id-deterministico';
import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import { diaBr } from '../compras-prontas/quanto-pedir.textos';
import { NO_LUCRO } from '../lucro-do-prato/lucro-na-conversa';
import { LUGAR, LucroPrecoService } from '../lucro-do-prato/lucro-preco.service';
import type { Gravacao } from '../lucro-do-prato/mudanca-de-preco';
import type { CanalDoPreco } from './mister-acoes';

// O PREÇO MUDADO PELA CONVERSA, COM A VOLTA (LP5): `mudar_preco` grava pela mesma porta de "Lucro de cada prato", e o preço também volta por 30 dias. Só com a peça
// ligada e para o presidente: fora disso, a ação grava como sempre gravou.

/** Achado na hora: o módulo do lucro é só da nuvem e não entra no do Mister (ERR-321). Nulo: desligado aqui, ou sem o módulo. */
export function servicoDoPreco(moduleRef: ModuleRef | undefined): LucroPrecoService | null {
  if (!lucroDoPratoLigado()) return null;
  try {
    return moduleRef?.get(LucroPrecoService, { strict: false }) ?? null;
  } catch {
    return null;
  }
}

/** Os preços como estão no cadastro, em reais; em branco, o cardápio digital segue o balcão. */
export type PrecosDoCadastro = Readonly<Record<'precoVenda' | 'precoCardapio' | 'precoIfood' | 'preco99', string | null>>;
const NO_CADASTRO: Readonly<Record<CanalDoPreco, keyof PrecosDoCadastro>> = { regem: 'precoVenda', cardapio: 'precoCardapio', ifood: 'precoIfood', '99food': 'preco99' };
const centavos = (v: string | number | null): number | null => (v === null || v === '' ? null : Math.round(Number(v) * 100));

/** O de antes e o de depois de cada lugar que muda de verdade. O que já está com o preço pedido fica de fora. */
export const gravacoesDoPreco = (produtoId: string, gravados: readonly { canal: CanalDoPreco; para: number }[], cadastro: PrecosDoCadastro): Gravacao[] =>
  gravados.flatMap(({ canal, para }) => {
    const g = { prato: produtoId, lugar: LUGAR[canal], de: centavos(cadastro[NO_CADASTRO[canal]]), para: centavos(para) };
    return g.de === g.para ? [] : [g];
  });

/** Uma por confirmação: a mesma proposta, pedida e autorizada de novo, é outra mudança. */
export const chaveDaMudanca = (propostaId: string, respondidaEm: unknown): string =>
  uuidDeChave('mister:preco:', propostaId, ':', respondidaEm ? new Date(respondidaEm as string | Date).toISOString() : '');

export const fraseDaVoltaDoPreco = (voltaAte: string): string => ` Dá para voltar ao de antes até ${diaBr(voltaAte)}, em ${NO_LUCRO}.`;
