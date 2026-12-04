import {
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class CreateMovimentoDto {
  @IsUUID('loose')
  itemId!: string;

  @IsIn(['entrada', 'saida', 'ajuste'])
  tipo!: string;

  // Entrada e saída: quanto entrou ou saiu. Ajuste: a diferença, com sinal — a não ser que
  // venha `saldoContado`, e aí o servidor calcula a diferença.
  @ValidateIf((o: CreateMovimentoDto) => o.saldoContado === undefined)
  @IsNumber()
  quantidade?: number;

  // Só no ajuste: o saldo que a pessoa CONTOU. O servidor grava a diferença para o saldo da
  // loja na hora de gravar — a tela não faz essa conta com um saldo que pode estar velho.
  @IsOptional()
  @IsNumber()
  @Min(0)
  saldoContado?: number;

  @IsOptional()
  @IsString()
  motivo?: string;

  // Sem data, o servidor grava o dia DA LOJA (EST-R1-25); a gaveta só manda a data que a pessoa escolheu.
  @IsOptional()
  @IsDateString()
  data?: string;

  // A chave da INTENÇÃO (EST-R1-21): a gaveta manda uma por envio e a reusa quando a resposta se perde. O movimento nasce com o id
  // da chave; o reenvio devolve o lançamento já gravado (o mesmo conteúdo) ou 409 com ele (outro conteúdo). Sem chave (o Mister,
  // cliente antigo), como antes.
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_:-]{8,100}$/)
  chave?: string;

  // A unidade que a pessoa VIU na gaveta (EST-R1-23): trocada no cadastro depois de a gaveta abrir, o movimento é recusado (409 com
  // a unidade de agora). Opcional: sem ela, não há o que conferir.
  @IsOptional()
  @IsString()
  @MaxLength(40)
  unidade?: string;
}
