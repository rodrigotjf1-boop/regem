// O CONTRATO DA LEITURA DO PONTO OFICIAL (fase P1, mig 588) para quem está FORA do módulo `ponto-oficial` — a contratação lê
// por FUNÇÃO, nunca pelas tabelas `secullum_*`. O símbolo e a interface moram aqui, num arquivo neutro, para quem lê não
// importar o módulo do ponto. O módulo `@Global` do ponto oficial (`modules/ponto-oficial/ponto-oficial.module.ts`, só na
// nuvem) fornece `PONTO_OFICIAL_LEITURA` com o `PontoOficialLeituraService`; onde ele não existe (o servidor da loja, um
// teste sem o módulo), quem injeta usa `@Optional()` e cai no `PONTO_SEM_RELOGIO`.
//
// Os tipos do cartão do dia moram AQUI (uma definição só): o serviço e as regras do módulo importam daqui.

export const PONTO_OFICIAL_LEITURA = Symbol('PONTO_OFICIAL_LEITURA');

/** O tipo do relógio que o presidente informou para a loja ao ligar a Secullum; `null` = a loja sem o ponto oficial ligado. */
export type TipoDoRelogio = 'rep_c_1510' | 'rep_c_671' | 'rep_p' | 'rep_a' | null;

/** De onde vêm as batidas de um dia de uma loja: do relógio da Secullum ou do ponto do Regem. */
export type FonteDoDia = 'secullum' | 'regem';

export type TipoDaBatida = 'entrada' | 'saida_intervalo' | 'volta' | 'saida';

/**
 * `lido` (com a saída final), `incompleto` (a última batida é uma entrada), `sem_batida` (a Secullum respondeu o dia e não há
 * cartão) ou `nao_lido` (o dia não foi lido, a pessoa não está na Secullum, ou a loja não tem o ponto oficial).
 */
export type SituacaoDoCartao = 'lido' | 'incompleto' | 'sem_batida' | 'nao_lido';

export interface BatidaDoCartao {
  tipo: TipoDaBatida;
  /** ISO 8601 com o deslocamento do fuso da loja: "2026-12-19T08:00:00-03:00". */
  instante: string;
}

/** Minutos inteiros. */
export interface HorasDoDia {
  normais: number;
  noturnas: number;
  extras: number;
}

/** O cartão TRATADO de um dia do turno pela Secullum (PS-12): a base das horas e do pagamento. */
export interface CartaoDoDia {
  situacao: SituacaoDoCartao;
  /** Quando a Secullum foi lida para este dia (o cartão ou o dia coberto); nulo = nunca lido. */
  lidoEm: Date | null;
  batidas: BatidaDoCartao[];
  /** As horas do dia pelo cálculo da Secullum, em minutos inteiros; nulo = sem o cálculo do mês, ou o cálculo é anterior ao cartão. */
  horas: HorasDoDia | null;
}

export interface PontoOficialLeitura {
  /** O tipo do relógio da loja (a admissão pede o PIS só no `rep_c_1510`); `null` = sem ponto oficial ligado na loja. */
  tipoDoRelogioDaLoja(tenantId: string, unidadeId: string): Promise<TipoDoRelogio>;
  /**
   * Se o CPF está entre os funcionários da Secullum da empresa da loja, pela última leitura da lista (quem saiu antes de hoje
   * não conta). `lidoEm` nulo = a lista nunca foi lida (ou a loja não tem o ponto oficial ligado).
   */
  funcionarioNaSecullum(tenantId: string, unidadeId: string, cpf: string): Promise<{ existe: boolean; lidoEm: Date | null }>;
  /**
   * O cartão tratado do dia do turno (`dataDoTurno` "AAAA-MM-DD"), com as batidas no fuso da loja do colaborador e as horas pelo
   * cálculo do mês. `nao_lido` nunca vira "sem batida": quem paga pela hora espera o dia ser lido. `dataDoTurno` inválido = 400;
   * colaborador de outra empresa = 404.
   */
  cartaoDoDia(tenantId: string, colaboradorId: string, dataDoTurno: string): Promise<CartaoDoDia>;
  /**
   * De onde vêm as batidas do `dia` ("AAAA-MM-DD") na loja — a MESMA regra do fechamento do ponto (`diasDaSecullumNoMes` +
   * `diaDoRegem` de `common/ponto-na-secullum.ts`): o dia da ligação já é 'secullum'; o dia do "Desligar" já é 'regem' (o
   * período vale até a véspera do dia em que a loja saiu); ligar de novo abre outro período. O dia é o do fuso da operação.
   * Loja nunca ligada (ou de outra empresa) = 'regem'. `dia` inválido = 400.
   */
  fonteDoDia(tenantId: string, unidadeId: string, dia: string): Promise<FonteDoDia>;
}

/** Sem o módulo do ponto oficial: nenhuma loja tem relógio da Secullum, ninguém foi lido e todo dia é do ponto do Regem. */
export const PONTO_SEM_RELOGIO: PontoOficialLeitura = {
  tipoDoRelogioDaLoja: () => Promise.resolve(null),
  funcionarioNaSecullum: () => Promise.resolve({ existe: false, lidoEm: null }),
  cartaoDoDia: () => Promise.resolve({ situacao: 'nao_lido', lidoEm: null, batidas: [], horas: null }),
  fonteDoDia: () => Promise.resolve('regem'),
};
