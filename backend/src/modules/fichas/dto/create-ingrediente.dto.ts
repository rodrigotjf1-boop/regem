import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Min,
  MinLength,
} from 'class-validator';

export class CreateIngredienteDto {
  // A linha que a tela abriu (EST-R1-76): na EDIÇÃO da ficha, a linha com este id e o mesmo ingrediente é regravada no lugar — o id
  // não muda e a opção "Sem pão" do cardápio, que aponta a linha, continua valendo. Na criação e no "acrescentar" não conta.
  @IsOptional()
  @IsUUID('loose')
  id?: string;

  @IsString()
  @MinLength(1)
  insumoNome: string;

  // EST-R1-53: quantidade e custo negativos baixavam o custo previsto da ficha, e a produção ignorava a linha (a conta mentia). Zero
  // vale (linha sem quantidade não consome nada); negativo é recusado aqui e no serviço (`conferirNumerosDasLinhas`).
  @IsOptional()
  @IsNumber({}, { message: 'A quantidade do ingrediente tem de ser um número.' })
  @Min(0, { message: 'A quantidade do ingrediente não pode ser negativa: informe zero ou mais.' })
  quantidade?: number;

  @IsOptional()
  @IsString()
  unidade?: string;

  @IsOptional()
  @IsNumber({}, { message: 'O fator de correção tem de ser um número.' })
  @IsPositive({ message: 'O fator de correção tem de ser maior que zero (1 = sem perda no preparo).' })
  fatorCorrecao?: number;

  @IsOptional()
  @IsNumber({}, { message: 'O custo do ingrediente tem de ser um número.' })
  @Min(0, { message: 'O custo do ingrediente não pode ser negativo: informe zero ou mais.' })
  custoUnitario?: number;

  @IsOptional()
  @IsUUID('loose')
  itemId?: string;

  @IsOptional()
  @IsUUID('loose')
  subFichaId?: string;

  @IsOptional()
  @IsNumber()
  ordem?: number;

  // Linha só contabilizada em pedido externo (delivery) — embalagens etc.
  @IsOptional()
  @IsBoolean()
  somenteDelivery?: boolean;

  // Linha só contabilizada na venda de balcão, mesa e totem — a embalagem do balcão (mig 317).
  // Não pode vir junto com `somenteDelivery` (400).
  @IsOptional()
  @IsBoolean()
  somenteBalcao?: boolean;
}
