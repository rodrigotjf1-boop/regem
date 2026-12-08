// O 402 da licença (EDGE-R1-103): a mensagem e o código pelo MOTIVO de verdade. Antes, todo bloqueio — a conta bloqueada pela
// distribuição, a assinatura paga vencida, a licença do servidor suspensa, a máquina errada, o servidor sem renovar há 30 dias —
// respondia "Seu teste do Regem expirou. Assine para reativar." (código `expirado`): a loja com assinatura paga até 2027 e
// bloqueio administrativo era mandada assinar de novo.
//
// De onde vem o motivo:
//  • na NUVEM, o status da conta (`LicencaService.statusConta` → `tipo`);
//  • no SERVIDOR DA LOJA, o que a nuvem respondeu na renovação (`renovarLease` → `motivo`, gravado pelo daemon em
//    `sync_state.lic_motivo` JUNTO com `lic_ativa`) ou o fim da tolerância sem renovar (`sem_renovacao`, também do daemon).

/* eslint-disable @typescript-eslint/no-explicit-any */

export type CodigoDaLicenca =
  | 'bloqueado'
  | 'expirado'
  | 'assinatura_vencida'
  | 'sem_conta'
  | 'suspensa'
  | 'maquina_divergente'
  | 'sem_renovacao'
  | 'inativa';

export interface StatusDaLicenca {
  ativa: boolean;
  tipo?: string | null;
  motivo?: string | null;
}

/** Os dias de tolerância sem renovar — a mesma conta do daemon (`GRACE_MS`, `LICENSE_GRACE_DAYS` do `.env.local`, padrão 30). */
export function diasDeTolerancia(env: Record<string, string | undefined> = process.env): number {
  return Number(env.LICENSE_GRACE_DAYS) || 30;
}

export function recusaDaLicenca(
  st: StatusDaLicenca,
  onde: 'nuvem' | 'servidor',
  dias: number = diasDeTolerancia(),
): { message: string; licenca: CodigoDaLicenca } {
  const tipo = String(st?.tipo ?? '');
  const motivo = String(st?.motivo ?? '');
  // A distribuição bloqueou a empresa (o "Revogar" do console, a inatividade): na nuvem é o status da conta; no servidor, a
  // renovação que voltou "revogada" (a mesma conta bloqueada).
  if (tipo === 'bloqueado' || motivo === 'revogada')
    return {
      licenca: 'bloqueado',
      message: 'O acesso desta empresa ao Regem está bloqueado pela distribuição. Fale com o suporte para reativar.',
    };
  if (tipo === 'trial_expirado') return { licenca: 'expirado', message: 'Seu teste do Regem expirou. Assine para reativar.' };
  if (tipo === 'assinatura_vencida')
    return { licenca: 'assinatura_vencida', message: 'A assinatura do Regem venceu. Regularize o pagamento para reativar.' };
  if (tipo === 'sem_conta')
    return { licenca: 'sem_conta', message: 'A conta desta empresa não foi encontrada no Regem. Fale com o suporte.' };
  if (motivo === 'expirada')
    return {
      licenca: 'expirado',
      message: 'A licença do Regem deste servidor venceu (fim do teste ou da assinatura). Renove a assinatura para reativar as gravações.',
    };
  if (motivo === 'sem_licenca_ativa')
    return {
      licenca: 'suspensa',
      message: 'A licença deste servidor foi suspensa pela distribuição. Fale com o suporte para reativar.',
    };
  if (motivo === 'fingerprint_divergente')
    return {
      licenca: 'maquina_divergente',
      message: 'Este computador não é o autorizado para a licença do servidor da loja. Fale com o suporte para reautorizar a máquina.',
    };
  if (motivo === 'sem_renovacao')
    return {
      licenca: 'sem_renovacao',
      message: `Este servidor está há mais de ${dias} dias sem renovar a licença com a nuvem. Confira a internet do servidor — as gravações voltam assim que ele renovar.`,
    };
  // Sem o motivo (o daemon de antes desta versão gravava só `lic_ativa`) ou um que esta versão não conhece: nunca "assine".
  return onde === 'servidor'
    ? { licenca: 'inativa', message: 'A licença do Regem deste servidor não está ativa. Fale com o suporte.' }
    : { licenca: 'inativa', message: 'A conta desta empresa no Regem não está ativa. Fale com o suporte.' };
}
