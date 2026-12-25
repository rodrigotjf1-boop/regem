import { ConflictException } from '@nestjs/common';
import { ehServidorLocal } from './modo';

// A AGENDA DE IMPOSTOS E OBRIGAÇÕES (fase O1 do protótipo `mockups/regem-agenda-obrigacoes.html`; mig 620, só nuvem) — a CHAVE.
//
// O módulo (`modules/agenda-obrigacoes`) só sobe na nuvem. Quem sobe também no servidor da loja (o cadastro do contador, no desligamento)
// não importa aquele módulo (ERR-321): só lê esta chave.

/** A agenda está ligada NESTA instalação? Só na nuvem e só com `AGENDA_OBRIGACOES=1` (o dono liga). Desligada, nada muda. */
export const agendaObrigacoesLigada = (): boolean => !ehServidorLocal() && process.env.AGENDA_OBRIGACOES === '1';

/**
 * AO-4: é o contato do contador que recebe os números da loja, então o telefone e o e-mail dele só mudam com o PIN do presidente. Com a
 * agenda ligada, o cadastro de sempre (Pessoas) segue mudando o nome, e o contato muda em Financeiro › Impostos e obrigações. A mudança que
 * vier por outro caminho (o servidor da loja sem internet) aparece na agenda como diferença.
 */
export function exigirContatoComPin(mudou: boolean): void {
  if (!mudou || !agendaObrigacoesLigada()) return;
  throw new ConflictException({
    code: 'CONTADOR_PEDE_PIN',
    message: 'O telefone e o e-mail do contador mudam com o PIN de aprovação do presidente, em Financeiro › Impostos e obrigações › Ajustes.',
  });
}
