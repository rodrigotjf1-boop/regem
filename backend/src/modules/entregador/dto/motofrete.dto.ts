import { IsIn, IsInt, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { VEICULOS, type Veiculo } from '../../../common/motofrete';

// AS PORTAS DO CADASTRO DO ENTREGADOR (frente 5 da contratação, fase 11) — V100 e V158: cada corpo só com os campos que a tela manda
// DE FATO (`frontend/src/lib/api-entregadores.ts`), cada um com o valor exato; o resto volta 400 com o nome, antes de ler ou gravar.
// As rotas recebem o corpo cru e conferem aqui, por `lerPelaPorta`.
//
// | Rota (/entregador/motofrete…)            | Campo           | Regra                                                         |
// |------------------------------------------|-----------------|---------------------------------------------------------------|
// | PUT    /ajustes                          | documentosTravam| true ou false de verdade (V15)                                |
// | PUT    /:colaboradorId                   | veiculo?        | um dos quatro; ausente mantém (V16)                           |
// |                                          | kmCentavos?     | inteiro de 1 a 10000, ou null (tira); ausente mantém          |
// |                                          | cnpj?           | texto, ou null (tira); ausente mantém                         |
// | PUT    /:colaboradorId/documentos/:item  | arquivo?        | PDF ou foto, até 5 MB (`arquivo-do-motofrete.ts`)             |
// |  (formulário)                            | venceEm?        | AAAA-MM-DD; obrigatória em `cnh` e `inspecao`                 |
// |                                          | substitutoId?   | uuid: o documento é do substituto, não dele                   |
// | DELETE e GET …/documentos/:item(/arquivo)| substitutoId?   | uuid, na consulta                                             |
// | PUT    /:colaboradorId/substituto        | nome            | texto, 3 a 80                                                 |
// | POST   /:colaboradorId/nfse (formulário) | arquivo         | PDF ou foto, até 5 MB                                         |
// |                                          | numero          | texto, 1 a 40                                                 |
// |                                          | emitidaEm       | AAAA-MM-DD, até hoje                                          |
// |                                          | cnpj            | texto                                                         |
// |                                          | valorCentavos   | inteiro em centavos, em texto (o formulário só leva texto)    |

const veio = (campo: string) => ValidateIf((o: Record<string, unknown>) => o[campo] !== undefined);
const veioComValor = (campo: string) => ValidateIf((o: Record<string, unknown>) => o[campo] !== undefined && o[campo] !== null);
const DIA = /^\d{4}-\d{2}-\d{2}$/;

export class AjustesDoMotofreteDto {
  @IsIn([true, false], { message: 'documentosTravam: true ou false.' })
  documentosTravam!: boolean;
}

export class CadastroDoEntregadorDto {
  @veio('veiculo')
  @IsIn(VEICULOS as unknown as string[], { message: 'Escolha com que ele entrega: moto, bicicleta, carro ou a pé.' })
  veiculo?: Veiculo;

  @veioComValor('kmCentavos')
  @IsInt({ message: 'kmCentavos: o valor vai em centavos, sem casas.' })
  @Min(1, { message: 'O valor por km vai de R$ 0,01 a R$ 100,00.' })
  @Max(10000, { message: 'O valor por km vai de R$ 0,01 a R$ 100,00.' })
  kmCentavos?: number | null;

  @veioComValor('cnpj')
  @IsString({ message: 'cnpj: o CNPJ é um texto.' })
  @MaxLength(30, { message: 'cnpj: o CNPJ tem 14 posições.' })
  cnpj?: string | null;
}

export class DocumentoDaPastaDto {
  @veio('venceEm')
  @Matches(DIA, { message: 'venceEm: a validade vem no formato AAAA-MM-DD.' })
  venceEm?: string;

  @veio('substitutoId')
  @IsUUID('loose', { message: 'substitutoId: o substituto vem pelo id dele.' })
  substitutoId?: string;
}

/** A consulta do "Tirar" e do "Baixar o arquivo". */
export class DeQuemEODocumentoDto {
  @veio('substitutoId')
  @IsUUID('loose', { message: 'substitutoId: o substituto vem pelo id dele.' })
  substitutoId?: string;
}

export class SubstitutoDto {
  @IsString({ message: 'Escreva o nome do substituto.' })
  @MaxLength(200, { message: 'O nome do substituto tem de 3 a 80 letras.' })
  nome!: string;
}

export class NotaDoPrestadorDto {
  @IsString({ message: 'Informe o número da nota.' })
  @MaxLength(60, { message: 'O número da nota tem até 40 letras.' })
  numero!: string;

  @Matches(DIA, { message: 'Informe o dia em que a nota foi emitida.' })
  emitidaEm!: string;

  @IsString({ message: 'Informe o CNPJ escrito na nota.' })
  @MaxLength(30, { message: 'cnpj: o CNPJ tem 14 posições.' })
  cnpj!: string;

  @Matches(/^[1-9]\d{0,8}$/, { message: 'Informe o valor da nota.' })
  valorCentavos!: string;
}

/**
 * O campo opcional do formulário que veio vazio é o campo que não veio: o `FormData` de um navegador pode mandar `''`. Só os
 * opcionais — o obrigatório vazio segue para a recusa dele.
 */
export function semVazios(corpo: unknown, opcionais: readonly string[]): unknown {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return corpo ?? {};
  return Object.fromEntries(Object.entries(corpo).filter(([campo, valor]) => !(valor === '' && opcionais.includes(campo))));
}
