import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateContagemListaDto {
  @IsString()
  @MinLength(2)
  nome!: string;

  @IsOptional()
  @IsIn(['diaria', 'semanal', 'mensal', 'avulsa'])
  recorrencia?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(6)
  diaSemana?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  diaMes?: number;

  @IsOptional()
  @Matches(/^\d{2}:\d{2}(:\d{2})?$/, { message: 'hora deve ser HH:MM' })
  hora?: string;

  @IsOptional()
  @IsUUID('loose')
  delegadoId?: string;

  @IsOptional()
  @IsBoolean()
  enviarKds?: boolean;

  @IsOptional()
  @IsBoolean()
  enviarDashboard?: boolean;

  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('loose', { each: true })
  itemIds!: string[];

  // A intenção (uma por gaveta "Nova lista" — EST-R3-10): o reenvio depois de a resposta se perder devolve a mesma lista.
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_:-]{8,100}$/)
  chave?: string;
}

// EDITAR A LISTA (EST-R1-93 da auditoria do Estoque, rodada 1 de 06/12/2026): a gaveta manda SÓ os campos que a pessoa mudou — o
// ausente o servidor mantém (V16). Antes o PATCH era o corpo inteiro da criação: o 2º gestor, mudando só o horário no formulário
// velho, mandava de volta os produtos que tinha aberto e apagava o 3º que o 1º acabara de incluir. Trocar os produtos leva o
// conjunto que a gaveta abriu (`itemIdsAntes`): o servidor compara com o gravado e devolve 409 `LISTA_MUDOU` antes de substituir.
// `null` vale só nos campos que podem ficar vazios (sem dia, sem horário, sem responsável); nos outros, 400.
const presente = (_: unknown, v: unknown) => v !== undefined;
const preenchido = (_: unknown, v: unknown) => v !== undefined && v !== null;
export class AtualizarContagemListaDto {
  @ValidateIf(presente)
  @IsString()
  @MinLength(2)
  nome?: string;

  @ValidateIf(presente)
  @IsIn(['diaria', 'semanal', 'mensal', 'avulsa'])
  recorrencia?: string;

  @ValidateIf(preenchido)
  @IsInt()
  @Min(0)
  @Max(6)
  diaSemana?: number | null;

  @ValidateIf(preenchido)
  @IsInt()
  @Min(1)
  @Max(31)
  diaMes?: number | null;

  @ValidateIf(preenchido)
  @Matches(/^\d{2}:\d{2}(:\d{2})?$/, { message: 'hora deve ser HH:MM' })
  hora?: string | null;

  @ValidateIf(preenchido)
  @IsUUID('loose')
  delegadoId?: string | null;

  @ValidateIf(presente)
  @IsBoolean()
  enviarKds?: boolean;

  @ValidateIf(presente)
  @IsBoolean()
  enviarDashboard?: boolean;

  // Os produtos que a lista passa a ter (troca o conjunto). Vem com `itemIdsAntes`.
  @ValidateIf(presente)
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('loose', { each: true })
  itemIds?: string[];

  // Os produtos da lista quando a gaveta ABRIU: o servidor só troca o conjunto se ele ainda é este (senão 409 `LISTA_MUDOU`).
  @ValidateIf(presente)
  @IsArray()
  @IsUUID('loose', { each: true })
  itemIdsAntes?: string[];
}

// Quanto foi contado de UMA marca do produto (mig 312).
export class ContadoPorMarcaDto {
  @IsString()
  @MaxLength(60)
  marca!: string;

  @IsNumber()
  @Min(0)
  quantidade!: number;
}

export class SalvarContagemItemDto {
  @IsUUID('loose')
  itemId!: string;

  // Nunca negativo (EST-R3-06): zero vale (acabou); −2 levava o saldo de 10 a −2.
  @IsNumber()
  @Min(0)
  contado!: number;

  // Instante em que este item foi contado (ISO). O servidor limita ao intervalo
  // [abertura da contagem, agora] — relógio de cliente não define base de estoque.
  @IsOptional()
  @IsDateString()
  contadoEm?: string;

  // Produto contado marca a marca (EST-R2-13, auditoria do Estoque, 29/11/2026): a hora da PRIMEIRA marca informada.
  // A leitura do produto vai de `contadoDesde` a `contadoEm`; venda ou produção no meio (a baixa não diz a marca) →
  // o servidor não ajusta esse produto e pede a recontagem.
  @IsOptional()
  @IsDateString()
  contadoDesde?: string;

  // Produto com duas ou mais marcas: quanto há de cada uma. A soma tem de bater com `contado` —
  // é ela que ajusta o estoque, que continua um só por produto.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ContadoPorMarcaDto)
  porMarca?: ContadoPorMarcaDto[];
}

export class SalvarContagemDto {
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => SalvarContagemItemDto)
  itens!: SalvarContagemItemDto[];

  @IsOptional()
  @IsBoolean()
  aplicarAjuste?: boolean;

  // A margem do relógio das leituras, em ms (EST-R3-07): a tela que corrige a hora pelo servidor manda a incerteza dela; venda
  // ou produção dentro dessa margem pede recontagem. Ausente (tela antiga, relógio do aparelho): 1 min.
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(600000)
  margemRelogioMs?: number;

  // A CONCLUSÃO PARCIAL EXPLÍCITA (EST-R4-07, auditoria do Estoque, rodada 4): sem ela a contagem só conclui quando TODOS os
  // produtos têm leitura — cada gravação é progresso (dois aparelhos dividem a lista). Com ela, conclui assim mesmo e os que
  // faltam ficam sem leitura (o "o outro item da lista fica sem contar" que o Mister mostra antes de autorizar). A tela não manda.
  @IsOptional()
  @IsBoolean()
  concluirComFaltantes?: boolean;
}
