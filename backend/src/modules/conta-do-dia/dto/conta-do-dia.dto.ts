import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { SITUACOES_DA_CONTA, type SituacaoDaConta } from '../textos-da-conta';

// AS PORTAS DA CONTA DO DIA (frente 3 da contratação, fase 8) — V100 e V158, como as da convocação: o corpo, a consulta e os
// campos do formulário chegam crus e são conferidos pela classe com `forbidNonWhitelisted` (`lerPelaPorta`); campo de fora =
// 400 com o nome, antes de ler ou gravar. Os `:id` são o da CONVOCAÇÃO.
//
// | Rota                                             | Quem manda                          | Campo                 | Regra                     |
// |--------------------------------------------------|--------------------------------------|-----------------------|---------------------------|
// | GET  /contas-do-dia (consulta)                   | Pessoas › Contratação › Contas do dia | periodo?             | os 3 períodos             |
// |                                                  |                                      | situacao?             | as 6 situações            |
// |                                                  |                                      | busca?                | até 80                    |
// | POST /contas-do-dia/vales/:id                    | "Marcar como creditado"              | valorCentavos?        | inteiro, 1 a 20000        |
// | GET  /contas-do-dia/:id/previa-do-pagamento      | o formulário do pagamento            | pagoEm?               | AAAA-MM-DDTHH:MM          |
// | POST /contas-do-dia/:id/conferir                 | "Conferir a conta"                   | versaoVista           | o sha256 da conta vista   |
// | POST /contas-do-dia/:id/pagamento (formulário)   | "Lançar e mandar o recibo"           | arquivo               | PDF ou foto, até 5 MB     |
// |                                                  |                                      | chave                 | uuid (V149)               |
// |                                                  |                                      | pagoEm                | AAAA-MM-DDTHH:MM          |
// |                                                  |                                      | liquidoVistoCentavos  | dígitos (o campo é texto) |
// |                                                  |                                      | versaoVista           | o sha256 da conta vista   |
// |                                                  |                                      | marcaDoMesVista       | 16 letras (o INSS do mês) |
// | POST /contas-do-dia/:id/correcao (formulário)    | "Corrigir e mandar o recibo"         | arquivo?              | PDF ou foto, até 5 MB     |
// |                                                  |                                      | chave                 | uuid (V149)               |
// |                                                  |                                      | lancamentoVistoId     | uuid (V141)               |
// |                                                  |                                      | motivo                | texto, 3 a 300            |
// |                                                  |                                      | pagoEm?               | AAAA-MM-DDTHH:MM          |
// | POST /contas-do-dia/:id/recibo/reenviar          | "Mandar de novo"                     | (nenhum)              | {}                        |
// | POST /contas-do-dia/:id/duvida/responder         | "Mandar a resposta"                  | duvidaVistaId         | uuid (V141)               |
// |                                                  |                                      | texto                 | texto, 3 a 500            |
// | POST /publico/trabalhador/:codigo/contas/:id/confirmar | a página da pessoa             | (nenhum)              | {}                        |
// | POST /publico/trabalhador/:codigo/contas/:id/duvida    | a página da pessoa             | texto                 | texto, 3 a 500            |

const RELOGIO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const MSG_PAGO_EM = { message: 'Informe quando a loja pagou.' };

export const PERIODOS_DAS_CONTAS = ['este_mes', 'esta_semana', 'mes_passado'] as const;

export class ListaDeContasDto {
  @IsOptional()
  @IsIn(PERIODOS_DAS_CONTAS as unknown as string[], { message: 'periodo: "este_mes", "esta_semana" ou "mes_passado".' })
  periodo?: (typeof PERIODOS_DAS_CONTAS)[number];

  @IsOptional()
  @IsIn(SITUACOES_DA_CONTA as unknown as string[], { message: `situacao: ${SITUACOES_DA_CONTA.map((s) => `"${s}"`).join(', ')}.` })
  situacao?: SituacaoDaConta;

  @IsOptional()
  @IsString({ message: 'busca: a busca é um texto.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;
}

export class CreditarValeDto {
  @IsOptional()
  @IsInt({ message: 'valorCentavos: o valor vai em centavos, sem casas.' })
  @Min(1, { message: 'valorCentavos: o valor precisa ser maior que zero.' })
  @Max(20000, { message: 'valorCentavos: até R$ 200,00 por turno.' })
  valorCentavos?: number;
}

// | GET  /contas-do-dia/vale-do-mes (consulta)         | Pessoas › Contratação › Vale-transporte | mes?                | AAAA-MM                   |
// | POST /contas-do-dia/vale-do-mes/:admissaoId        | "Informar o valor do dia"            | valorDiaCentavos      | inteiro, 1 a 20000, ou null |
export class ValeDoMesDto {
  @IsOptional()
  @Matches(/^20\d{2}-(0[1-9]|1[0-2])$/, { message: 'mes: escolha o mês no calendário.' })
  mes?: string;
}

export class ValorDoDiaDto {
  // null = volta a usar o que a pessoa disse na ficha; o campo vem sempre (sem ele, o pedido não diz nada).
  @ValidateIf((o: ValorDoDiaDto) => o.valorDiaCentavos !== null)
  @IsInt({ message: 'valorDiaCentavos: o valor vai em centavos, sem casas.' })
  @Min(1, { message: 'valorDiaCentavos: o valor precisa ser maior que zero.' })
  @Max(20000, { message: 'valorDiaCentavos: até R$ 200,00 por dia.' })
  valorDiaCentavos!: number | null;
}

export class PreviaDoPagamentoDto {
  @IsOptional()
  @Matches(RELOGIO, MSG_PAGO_EM)
  pagoEm?: string;
}

export class ConferirContaDto {
  @Matches(/^[0-9a-f]{64}$/, { message: 'versaoVista: a versão da conta que a tela mostrou.' })
  versaoVista!: string;
}

export class LancarPagamentoDto {
  @IsUUID('loose', { message: 'chave: a chave do lançamento é um uuid gerado pela tela.' })
  chave!: string;

  @Matches(RELOGIO, MSG_PAGO_EM)
  pagoEm!: string;

  @Matches(/^\d{1,9}$/, { message: 'liquidoVistoCentavos: o líquido que a tela mostrou, em centavos.' })
  liquidoVistoCentavos!: string;

  @Matches(/^[0-9a-f]{64}$/, { message: 'versaoVista: a versão da conta que a tela mostrou.' })
  versaoVista!: string;

  @Matches(/^[0-9a-f]{16}$/, { message: 'marcaDoMesVista: as contas do mês que a tela mostrou.' })
  marcaDoMesVista!: string;
}

export class CorrigirLancamentoDto {
  @IsUUID('loose', { message: 'chave: a chave da correção é um uuid gerado pela tela.' })
  chave!: string;

  @IsUUID('loose', { message: 'lancamentoVistoId: o lançamento que a tela mostrou.' })
  lancamentoVistoId!: string;

  @IsString({ message: 'motivo: o motivo é um texto.' })
  @Length(3, 300, { message: 'motivo: escreva o motivo da correção (3 a 300 letras).' })
  motivo!: string;

  @IsOptional()
  @Matches(RELOGIO, MSG_PAGO_EM)
  pagoEm?: string;
}

export class ResponderDuvidaDto {
  @IsUUID('loose', { message: 'duvidaVistaId: a dúvida que a tela mostrou.' })
  duvidaVistaId!: string;

  @IsString({ message: 'texto: a resposta é um texto.' })
  @Length(3, 500, { message: 'texto: escreva a resposta (3 a 500 letras).' })
  texto!: string;
}

export class DuvidaDto {
  @IsString({ message: 'texto: a dúvida é um texto.' })
  @Length(3, 500, { message: 'texto: escreva a dúvida (3 a 500 letras).' })
  texto!: string;
}
