import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsUUID, ValidateNested } from 'class-validator';
import { CANAIS_DE_PAUSA, CANAIS_DO_TOTEM_E_TV } from '../produto-canais';

// POST /produtos/pausar-varios (mig 635): "Pausar os N drinques" da bebida que a loja separou para conferência. A tela manda, por produto, os canais
// que a prévia mostrou. Só pausa: voltar a vender é um por um, em Gestão do catálogo.

const CANAIS = [...CANAIS_DE_PAUSA, ...CANAIS_DO_TOTEM_E_TV] as const;
const MAXIMO = 200;

class ProdutoParaPausar {
  @IsUUID('loose', { message: 'produtos: cada um vem pelo id dele.' })
  id!: string;

  @IsArray({ message: 'canais: a lista dos canais deste produto.' })
  @ArrayMinSize(1, { message: 'canais: ao menos um.' })
  @ArrayMaxSize(CANAIS.length, { message: 'canais: cada um uma vez só.' })
  @ArrayUnique({ message: 'canais: cada um uma vez só.' })
  @IsIn(CANAIS, { each: true, message: 'canais: "regem", "ifood", "99food", "gogem" (totem) ou "regemboard" (TV).' })
  canais!: (typeof CANAIS)[number][];
}

export class PausarVariosDto {
  @IsArray({ message: 'produtos: a lista do que sai de venda.' })
  @ArrayMinSize(1, { message: 'produtos: ao menos um.' })
  @ArrayMaxSize(MAXIMO, { message: `produtos: até ${MAXIMO} de uma vez.` })
  @ArrayUnique((p: ProdutoParaPausar) => p?.id, { message: 'produtos: cada um uma vez só.' })
  @ValidateNested({ each: true })
  @Type(() => ProdutoParaPausar)
  produtos!: ProdutoParaPausar[];
}
