import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  validate,
  ValidationError,
} from 'class-validator';

// CORRIGIR E DESFAZER UM LANÇAMENTO DO ESTOQUE (frente "Movimentações do estoque", M1; protótipo aprovado
// `mockups/regem-estoque-movimentacoes.html`, MV-2 a MV-10).
//
// O corpo é conferido por inteiro, campo a campo (V158): o campo que a tela não manda volta 400 com o nome dele — nunca é
// descartado calado (a API tem `whitelist: true` no pipe global, que tira o campo desconhecido sem avisar; por isso a rota
// recebe o corpo cru e o confere aqui com `forbidNonWhitelisted`). Quem manda: a gaveta "Movimentações" (M2). Os campos:
//   quantidade     — o certo, na unidade do cadastro (entrada e saída > 0; o ajuste à mão com sinal, diferente de zero);
//   custoUnitario  — o custo certo da entrada de nota ou pedido (≥ 0), só com "Ver valores em R$";
//   contado        — o que foi contado (contagem e acerto pelo saldo contado), ≥ 0;
//   unidade        — a unidade que a pessoa VIU (EST-R1-23): trocada no cadastro depois de a gaveta abrir, 409;
//   motivo         — por que se corrige (obrigatório, 3 a 200 letras);
//   senha          — a de quem libera (presidente, gerente ou supervisão; MV-3) — obrigatória fora da prévia;
//   chave          — a chave da intenção (V149) — obrigatória fora da prévia;
//   linhaVista     — o lançamento vivo que a tela mostrou (V141): outro agora = 409 com o de agora;
//   previa         — só calcula (saldo, custo médio, lote, conta) e desfaz; não pede senha nem chave.

const CHAVE = /^[A-Za-z0-9_:-]{8,100}$/;

export class DesfazerMovimentoDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  motivo!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  senha?: string;

  @IsOptional()
  @IsString()
  @Matches(CHAVE)
  chave?: string;

  @IsUUID('loose')
  linhaVista!: string;

  @IsOptional()
  @IsBoolean()
  previa?: boolean;
}

export class CorrigirMovimentoDto extends DesfazerMovimentoDto {
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-1e9)
  @Max(1e9)
  quantidade?: number;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(1e7)
  custoUnitario?: number;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(1e9)
  contado?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  unidade?: string;
}

function frases(erros: ValidationError[], prefixo = ''): string[] {
  const out: string[] = [];
  for (const e of erros) {
    const campo = prefixo ? `${prefixo}.${e.property}` : e.property;
    for (const msg of Object.values(e.constraints ?? {}))
      out.push(msg.includes('should not exist') ? `o campo "${campo}" não é aceito aqui` : `${campo}: ${msg}`);
    if (e.children?.length) out.push(...frases(e.children, campo));
  }
  return out;
}

/** Confere o corpo contra a classe, recusando o campo desconhecido (400 com cada problema). Devolve a instância. */
export async function lerCorpo<T extends object>(Classe: new () => T, corpo: unknown): Promise<T> {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo))
    throw new BadRequestException('O corpo precisa ser um objeto JSON.');
  const instancia = plainToInstance(Classe, corpo);
  const erros = await validate(instancia as object, {
    whitelist: true,
    forbidNonWhitelisted: true,
    validationError: { target: false, value: false },
  });
  if (erros.length)
    throw new BadRequestException({ statusCode: 400, code: 'CORPO_INVALIDO', message: frases(erros).join('; ') });
  return instancia;
}
