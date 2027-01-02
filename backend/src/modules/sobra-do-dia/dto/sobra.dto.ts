import { Equals, IsIn, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

// AS PORTAS DA SOBRA DO DIA E DA DOAÇÃO, conferidas campo a campo (`lerPelaPorta`): o campo de fora é recusado com o nome, e nada é lido nem
// gravado (V100 e V158). A quantidade vai na unidade do item; `loja` é a da linha, nunca a do seletor (V86).
//
// | Rota                     | Quem manda                          | Campo     | Regra                                                        |
// |--------------------------|-------------------------------------|-----------|--------------------------------------------------------------|
// | POST /sobra-do-dia       | os botões de cada item              | loja, item, dia | os da pergunta; `dia` é o que a tela mostrava          |
// |                          |                                     | fim       | lixo, guardado ou nada                                       |
// |                          |                                     | quanto    | mais que zero no lixo e no guardado; no `nada`, não vai      |
// |                          |                                     | foto?     | a do envio de fotos, só no lixo                              |
// | POST /sobra-do-dia/nada  | "Não sobrou nada"                   | loja, dia | os da pergunta                                               |
// | GET  /doacoes/lotes      | o item escolhido na gaveta          | loja, item | os da gaveta                                                |
// | POST /doacoes            | "Registrar a doação"                | chave     | uma por gaveta aberta: o reenvio encontra a primeira         |
// |                          |                                     | loja, item, lote? | o lote é obrigatório quando há lote dentro da validade |
// |                          |                                     | quanto    | até o que resta no lote                                      |
// |                          |                                     | quemLevou | o banco de alimentos ou a entidade                           |
// |                          |                                     | naValidade, naTemperatura | as duas marcadas pela pessoa                 |

const MAX_QUANTIDADE = 100_000;
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const quantidade = { message: `quanto: a quantidade, até ${MAX_QUANTIDADE.toLocaleString('pt-BR')}.` };

export class NadaSobrouDto {
  @IsUUID('loose', { message: 'loja: a da pergunta.' })
  loja!: string;

  @Matches(DIA, { message: 'dia: o da pergunta, AAAA-MM-DD.' })
  dia!: string;
}

export class SobrouDto extends NadaSobrouDto {
  @IsUUID('loose', { message: 'item: o da linha.' })
  item!: string;

  @IsIn(['lixo', 'guardado', 'nada'], { message: 'fim: lixo, guardado ou nada.' })
  fim!: 'lixo' | 'guardado' | 'nada';

  @ValidateIf((o: SobrouDto) => o.fim !== 'nada' || o.quanto !== undefined)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 3 }, quantidade)
  @Min(0.001, quantidade)
  @Max(MAX_QUANTIDADE, quantidade)
  quanto?: number;

  @IsOptional()
  @IsString({ message: 'foto: a do envio de fotos.' })
  @MaxLength(600, { message: 'foto: a do envio de fotos.' })
  foto?: string;
}

export class LotesParaDoarDto {
  @IsUUID('loose', { message: 'loja: a da gaveta.' })
  loja!: string;

  @IsUUID('loose', { message: 'item: o da gaveta.' })
  item!: string;
}

export class DoacaoDto extends LotesParaDoarDto {
  @IsUUID('loose', { message: 'chave: a da gaveta.' })
  chave!: string;

  @IsOptional()
  @IsUUID('loose', { message: 'lote: o da lista.' })
  lote?: string;

  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 3 }, quantidade)
  @Min(0.001, quantidade)
  @Max(MAX_QUANTIDADE, quantidade)
  quanto!: number;

  @IsString({ message: 'quemLevou: o banco de alimentos ou a entidade.' })
  @MinLength(3, { message: 'quemLevou: o banco de alimentos ou a entidade.' })
  @MaxLength(120, { message: 'quemLevou: até 120 letras.' })
  quemLevou!: string;

  @Equals(true, { message: 'naValidade: só se doa o que está dentro da validade.' })
  naValidade!: boolean;

  @Equals(true, { message: 'naTemperatura: só se doa o que ficou guardado na temperatura certa.' })
  naTemperatura!: boolean;
}
