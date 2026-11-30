// Marca do cupom que parou no meio (sem papel, tampa aberta, papel preso) e sai de novo INTEIRO —
// decisão do dono em 15/10/2026, para ninguém fazer o pedido duas vezes. A MESMA linha do servidor
// da loja (`backend/edge/impressao-fila.mjs › MARCA_REIMPRESSAO`); o teste confere as duas.
export const MARCA_REIMPRESSAO = '@CB *** REIMPRESSÃO ***';

/**
 * A TENTATIVA da reserva (IMP-R3-02, IMP-R3-01 e IMP-R1-04 da auditoria da Impressão, rodada 3, 30/11/2026). A reserva dizia só
 * QUEM (a máquina do agente ou `estacao:<id>`): a resposta atrasada ou repetida de uma tentativa ANTERIOR do mesmo PC valia para
 * a tentativa de agora — o erro reenviado (a resposta do 1º se perdeu) contava 3 vezes e esgotava as tentativas; o erro tardio
 * soltava a reserva nova do mesmo PC. Agora cada reserva leva uma marca de 16 letras (`claim_por = '<quem>#<tentativa>'`, sem
 * coluna nova: o `#` não existe em nome de máquina do Windows nem em `estacao:<uuid>`), o PC a devolve em cada aviso e o servidor
 * aceita só a transição DAQUELA tentativa. O PC antigo, que não manda a marca, segue valendo pelo `quem` (o que vem antes do `#`).
 */
export const TENTATIVA_RE = /^[0-9a-f]{16}$/;
export function tentativaDoAviso(v: unknown): string | null {
  return typeof v === 'string' && TENTATIVA_RE.test(v) ? v : null;
}

// Estados que a impressora pode informar (mig 324) — o que a estação manda na batida.
export const ESTADOS_IMPRESSORA = [
  'pronta',
  'papel_acabando',
  'sem_papel',
  'tampa_aberta',
  'erro',
  'parada',
  'sem_resposta',
] as const;
