import { ConflictException } from '@nestjs/common';
import { ehServidorLocal } from './modo';

// A AGENDA DE IMPOSTOS E OBRIGAÇÕES (fase O1 do protótipo `mockups/regem-agenda-obrigacoes.html`; mig 620, só nuvem) — a CHAVE.
//
// O módulo (`modules/agenda-obrigacoes`) só sobe na nuvem. Quem sobe também no servidor da loja (o cadastro do contador, no desligamento e no
// ponto) não importa aquele módulo (ERR-321): só lê esta chave.

/** A agenda está ligada NESTA instalação? Só na nuvem e só com `AGENDA_OBRIGACOES=1` (o dono liga). Desligada, nada muda. */
export const agendaObrigacoesLigada = (): boolean => !ehServidorLocal() && process.env.AGENDA_OBRIGACOES === '1';

/** A leitura da guia pela IA da empresa, no medidor `ia_uso_dia`: conta no teto de leituras de mídia do dia, com as outras. */
export const RECURSO_DA_LEITURA_DA_GUIA = 'guia_de_imposto';

/**
 * AO-4: é o contato do contador que recebe os números da loja, então ele só muda com o PIN do presidente. Com a agenda ligada, quem cadastra
 * outro contador ou troca o telefone e o e-mail fora dela (Pessoas, o envio do espelho do ponto) é mandado para lá; o nome segue mudando
 * onde sempre mudou, e tirar um contador também. A mudança que vier do servidor da loja aparece na agenda, e nada sai até o presidente
 * confirmar.
 */
export function exigirContatoComPin(mudou: boolean): void {
  if (!mudou || !agendaObrigacoesLigada()) return;
  throw new ConflictException({
    code: 'CONTADOR_PEDE_PIN',
    message: 'Quem cadastra ou muda o contato do contador é o presidente, com o PIN de aprovação, em Financeiro › Impostos e obrigações › Ajustes.',
  });
}
