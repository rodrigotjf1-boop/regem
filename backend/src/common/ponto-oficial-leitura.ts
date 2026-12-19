// O PONTO OFICIAL POR UM TOKEN NEUTRO (frente 3 da contratação; `docs/plano-contratacao-intermitente.md`, seção do ponto).
// A contratação precisa saber duas coisas do relógio de ponto da loja, que a integração com a Secullum (o "ponto oficial",
// fase P1 do ponto, outra sessão) é quem lê:
//   * o tipo do relógio da loja — o REP-C da Portaria 1.510 identifica a pessoa pelo PIS, então o link da admissão passa a
//     pedir o PIS (obrigatório só aí);
//   * se a pessoa já está cadastrada no relógio (a conferência "relógio" da convocação, fase 7).
// Este arquivo é só o CONTRATO: quem usa recebe `@Optional() @Inject(PONTO_OFICIAL_LEITURA) p?: PontoOficialLeitura` e cai em
// `p ?? PONTO_SEM_RELOGIO` (a loja sem ponto oficial: nada obrigatório, nada travado). A P1 do ponto liga a implementação
// num módulo `@Global` com `{ provide: PONTO_OFICIAL_LEITURA, useExisting: PontoOficialLeituraService }` — sem mudar os nomes
// daqui.

export const PONTO_OFICIAL_LEITURA = Symbol('PONTO_OFICIAL_LEITURA');

/** O relógio de ponto da loja: o REP-C da Portaria 1.510 (identifica pelo PIS), o REP-C da Portaria 671, o REP-P (por
 *  programa), o REP-A (alternativo, por acordo) — ou `null`, a loja sem ponto oficial. */
export type TipoDoRelogio = 'rep_c_1510' | 'rep_c_671' | 'rep_p' | 'rep_a' | null;

export interface PontoOficialLeitura {
  tipoDoRelogioDaLoja(tenantId: string, unidadeId: string): Promise<TipoDoRelogio>;
  /** `lidoEm` null = "não sei" (a leitura não aconteceu ou falhou): quem usa avisa, não trava. */
  funcionarioNaSecullum(tenantId: string, unidadeId: string, cpf: string): Promise<{ existe: boolean; lidoEm: Date | null }>;
}

/** A implementação padrão: a loja sem ponto oficial. */
export const PONTO_SEM_RELOGIO: PontoOficialLeitura = {
  tipoDoRelogioDaLoja: async () => null,
  funcionarioNaSecullum: async () => ({ existe: false, lidoEm: null }), // lidoEm null = "não sei"
};
