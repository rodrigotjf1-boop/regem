// O CONTRATO DA LEITURA DO PONTO OFICIAL (fase P1, mig 588) para quem está FORA do módulo `ponto-oficial` — a contratação lê
// por FUNÇÃO, nunca pelas tabelas `secullum_*`. O símbolo e a interface moram aqui, num arquivo neutro, para quem lê não
// importar o módulo do ponto. O módulo `@Global` do ponto oficial (`modules/ponto-oficial/ponto-oficial.module.ts`, só na
// nuvem) fornece `PONTO_OFICIAL_LEITURA` com o `PontoOficialLeituraService`; onde ele não existe (o servidor da loja, um
// teste sem o módulo), quem injeta usa `@Optional()` e cai no `PONTO_SEM_RELOGIO`.

export const PONTO_OFICIAL_LEITURA = Symbol('PONTO_OFICIAL_LEITURA');

/** O tipo do relógio que o presidente informou para a loja ao ligar a Secullum; `null` = a loja sem o ponto oficial ligado. */
export type TipoDoRelogio = 'rep_c_1510' | 'rep_c_671' | 'rep_p' | 'rep_a' | null;

export interface PontoOficialLeitura {
  /** O tipo do relógio da loja (a admissão pede o PIS só no `rep_c_1510`); `null` = sem ponto oficial ligado na loja. */
  tipoDoRelogioDaLoja(tenantId: string, unidadeId: string): Promise<TipoDoRelogio>;
  /**
   * Se o CPF está entre os funcionários da Secullum da empresa da loja, pela última leitura da lista (quem saiu antes de hoje
   * não conta). `lidoEm` nulo = a lista nunca foi lida (ou a loja não tem o ponto oficial ligado).
   */
  funcionarioNaSecullum(tenantId: string, unidadeId: string, cpf: string): Promise<{ existe: boolean; lidoEm: Date | null }>;
}

/** Sem o módulo do ponto oficial: nenhuma loja tem relógio da Secullum e ninguém foi lido. */
export const PONTO_SEM_RELOGIO: PontoOficialLeitura = {
  tipoDoRelogioDaLoja: () => Promise.resolve(null),
  funcionarioNaSecullum: () => Promise.resolve({ existe: false, lidoEm: null }),
};
