import {
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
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

  // A unidade que a pessoa VIU na gaveta (EST-R1-23): trocada no cadastro depois de a gaveta abrir, o movimento é recusado (409 com
  // a unidade de agora). Opcional: sem ela, não há o que conferir.
  @IsOptional()
  @IsString()
  @MaxLength(40)
  unidade?: string;
}
