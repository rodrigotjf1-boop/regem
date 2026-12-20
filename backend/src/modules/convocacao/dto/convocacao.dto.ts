import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength, MinLength } from 'class-validator';

// AS PORTAS DA CONVOCAÇÃO (frente 3 da contratação, fase 7) — V100 e V158, como as da oferta (`oferta.dto.ts`): o corpo e a
// consulta chegam crus e são conferidos pela classe com `forbidNonWhitelisted` (`lerPelaPorta`); campo de fora = 400 com o nome.
//
// | Rota                                               | Quem manda                        | Campo            | Regra                       |
// |----------------------------------------------------|-----------------------------------|------------------|-----------------------------|
// | POST /convocacoes/conferir                         | a gaveta "Convocar" (Escala)      | alocacaoId       | uuid                        |
// |                                                    |                                   | colaboradorId    | uuid                        |
// | POST /convocacoes                                  | o "Convocar a Ana"                | alocacaoId       | uuid                        |
// |                                                    |                                   | colaboradorId    | uuid                        |
// |                                                    |                                   | chave            | uuid (V149: a idempotência) |
// |                                                    |                                   | motivoRepeticao? | texto, 3 a 500              |
// | GET  /convocacoes (consulta)                       | Pessoas › Contratação › Convocações | periodo?        | os 3 períodos               |
// |                                                    |                                   | situacao?        | as 6 situações              |
// |                                                    |                                   | busca?           | até 80                      |
// | POST /convocacoes/:id/desmarcar                    | o diálogo "Desmarcar o turno"     | motivo           | os 4 motivos                |
// |                                                    |                                   | texto?           | 1 a 300 (obrigatório no "outro") |
// |                                                    |                                   | justoMotivo      | booleano (V15)              |
// |                                                    |                                   | situacaoVista    | 'aceita' (V141)             |
// | POST /convocacoes/:id/motivo                       | "Registrar o motivo" (repetição)  | motivo           | texto, 3 a 500              |
// | POST /publico/trabalhador/:codigo/convocacoes/:id  | a página do trabalhador           | resposta         | 'aceito' ou 'nao_aceito'    |

export class ConferirConvocacaoDto {
  @IsUUID('loose', { message: 'alocacaoId: o turno vem pelo id dele.' })
  alocacaoId!: string;

  @IsUUID('loose', { message: 'colaboradorId: a pessoa vem pelo id dela.' })
  colaboradorId!: string;
}

export class ConvocarDto {
  @IsUUID('loose', { message: 'alocacaoId: o turno vem pelo id dele.' })
  alocacaoId!: string;

  @IsUUID('loose', { message: 'colaboradorId: a pessoa vem pelo id dela.' })
  colaboradorId!: string;

  @IsUUID('loose', { message: 'chave: a chave da convocação é um uuid gerado pela tela.' })
  chave!: string;

  @IsOptional()
  @IsString({ message: 'motivoRepeticao: o motivo é um texto.' })
  @MinLength(3, { message: 'motivoRepeticao: escreva o motivo (3 letras ou mais).' })
  @MaxLength(500, { message: 'motivoRepeticao: até 500 letras.' })
  motivoRepeticao?: string;
}

export const PERIODOS_DA_LISTA = ['esta_e_proxima', 'este_mes', 'mes_passado'] as const;
export const SITUACOES_DA_LISTA = ['esperando', 'aceita', 'nao_aceita', 'sem_resposta', 'desmarcada', 'trabalhada'] as const;

export class ListaDeConvocacoesDto {
  @IsOptional()
  @IsIn(PERIODOS_DA_LISTA as unknown as string[], { message: 'periodo: "esta_e_proxima", "este_mes" ou "mes_passado".' })
  periodo?: (typeof PERIODOS_DA_LISTA)[number];

  @IsOptional()
  @IsIn(SITUACOES_DA_LISTA as unknown as string[], {
    message: 'situacao: "esperando", "aceita", "nao_aceita", "sem_resposta", "desmarcada" ou "trabalhada".',
  })
  situacao?: (typeof SITUACOES_DA_LISTA)[number];

  @IsOptional()
  @IsString({ message: 'busca: a busca é um texto.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;
}

export class DesmarcarDto {
  @IsIn(['loja_fecha', 'evento_cancelado', 'movimento_menor', 'outro'], {
    message: 'motivo: "loja_fecha", "evento_cancelado", "movimento_menor" ou "outro".',
  })
  motivo!: 'loja_fecha' | 'evento_cancelado' | 'movimento_menor' | 'outro';

  @IsOptional()
  @IsString({ message: 'texto: o motivo escrito é um texto.' })
  @Length(1, 300, { message: 'texto: o motivo escrito tem até 300 letras.' })
  texto?: string;

  @IsBoolean({ message: 'justoMotivo: sim ou não (true ou false).' })
  justoMotivo!: boolean;

  @IsIn(['aceita'], { message: 'situacaoVista: só o turno aceito se desmarca ("aceita").' })
  situacaoVista!: 'aceita';
}

export class MotivoDaRepeticaoDto {
  @IsString({ message: 'motivo: o motivo é um texto.' })
  @Length(3, 500, { message: 'motivo: escreva o motivo (3 a 500 letras).' })
  motivo!: string;
}

export class RespostaDaConvocacaoDto {
  @IsIn(['aceito', 'nao_aceito'], { message: 'resposta: "aceito" ou "nao_aceito".' })
  resposta!: 'aceito' | 'nao_aceito';
}
