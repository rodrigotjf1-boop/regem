import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

// AS PORTAS DO ENTREGADOR DE FORA: o corpo e a consulta chegam crus e são conferidos pela classe, que recusa o campo de fora (`lerPelaPorta`,
// `convocacao/dto/oferta.dto.ts`): 400 com o nome, nada lido nem gravado (V100 e V158). Quem manda cada campo é o protótipo
// `mockups/regem-entregador-de-fora.html`. O endereço e o telefone do cliente nunca vêm no corpo: saem do pedido, no servidor.
//
// | Rota (sob /entregador-de-fora)   | Quem manda                                   | Campo          | Regra                                       |
// |----------------------------------|----------------------------------------------|----------------|---------------------------------------------|
// | POST /precos                     | a lista e "Pedir outro preço"                | pedidoId?      | um pedido; sem ele, os que pedem preço      |
// | POST /chamar                     | "Chamar por R$ …" (só o presidente)          | chave          | o id da intenção: o segundo toque é o mesmo |
// |                                  |                                              | pedidoId       | o da linha                                  |
// |                                  |                                              | precoId        | o preço que a pessoa viu                    |
// |                                  |                                              | centavos       | o valor que ela aprova                      |
// |                                  |                                              | pin?           | o PIN de aprovação dela; sem ele, recusa    |
// |                                  |                                              | junto?         | o outro pedido, quando o preço é dos dois   |
// | POST /pedir                      | "Pedir" (o gerente)                          | pedidoId, precoId, junto? | os da linha                      |
// | POST /recado/fechar              | "Agora não" e "Não esperar mais"             | pedidoId       | o do recado                                 |
// | POST /esperar                    | "Esperar Fulano"                             | pedidoId       | o da linha                                  |
// |                                  |                                              | colaboradorId  | quem da casa leva                           |
// |                                  |                                              | avisarCliente  | liga e desliga                              |
// | POST /pix                        | "Oferecer o Pix"                             | pedidoId       | o da linha                                  |
// | POST /cep                        | "Guardar o CEP", do pedido que não tem       | pedidoId, cep  | 8 números                                   |
// | GET  /corridas                   | Entregadores › De fora                       | dias?          | 7, 30 ou 90                                 |
// | POST /corridas/:id/cancelar      | "Cancelar a corrida"                         | motivoId?      | um dos que o iFood respondeu; a Lalamove não pede |
// |                                  |                                              | porque         | um de PORQUES                               |
// | POST /corridas/:id/conferir      | "Conferi no Portal"                          | foi            | `sim`, `nao`; da sem fim: `entregue`, `cancelada` |
// | GET  /quanto-custa               | Relatórios de entrega › De fora              | semanas?       | 4, 8 ou 12                                  |
// | PUT  /ajustes                    | "Salvar", só o que mudou                     | esperaMin?, oferecerPix?, tetoPedido?, tetoDia?, juntar?, escolha? | os do desenho |
// | POST /servicos/ifood/conferir    | "Já contratei" e "Conferir de novo"          | unidadeId      | a loja da linha                             |
// | POST /servicos/ifood/desligar    | "Desligar"                                   | unidadeId      | a loja da linha                             |
// | POST /servicos/lalamove/conferir | "Ligar" e "Conferir de novo"                 | unidadeId      | a loja da linha, com a credencial do console |
// | POST /servicos/lalamove/desligar | "Desligar"                                   | unidadeId      | a loja da linha                             |
//
// No console da distribuição (`/distribuicao/entregador-de-fora`): a busca das lojas (`busca?`) e a credencial da Lalamove de uma loja (`chave`,
// `segredo`, `ambiente`, `situacaoVista`; para tirar, só `situacaoVista`).

export const PORQUES = ['Um da casa voltou', 'O cliente cancelou', 'Outro motivo'] as const;
export const DIAS_DAS_CORRIDAS = [7, 30, 90] as const;
export const SEMANAS_DA_CONTA = [4, 8, 12] as const;
export const ESPERAS = [0, 5, 8] as const;
export const TETOS_DO_PEDIDO = [1200, 1500, 2000] as const;
export const TETOS_DO_DIA = [4000, 6000, 10000] as const;
export const ESCOLHAS = ['barato', 'primeiro'] as const;
const lista = (l: readonly unknown[]) => l as unknown[];
const so = (campo: string, l: readonly unknown[]) => ({ message: `${campo}: ${l.join(', ')}.` });

export class PedidoDto {
  @IsUUID('loose', { message: 'pedidoId: o da linha.' })
  pedidoId!: string;
}

export class PrecosDto {
  @IsOptional()
  @IsUUID('loose', { message: 'pedidoId: o da linha.' })
  pedidoId?: string;
}

export class PedirDto extends PedidoDto {
  @IsUUID('loose', { message: 'precoId: o preço que a tela mostrou.' })
  precoId!: string;

  /** Dois pedidos na mesma corrida: o outro. O preço é um só, o dos dois. */
  @IsOptional()
  @IsUUID('loose', { message: 'junto: o outro pedido da mesma corrida.' })
  junto?: string;
}

export class ChamarDto extends PedirDto {
  @IsUUID('loose', { message: 'chave: o id desta tentativa.' })
  chave!: string;

  @IsInt({ message: 'centavos: o valor que você aprova.' })
  @Min(0, { message: 'centavos: o valor que você aprova.' })
  @Max(100_000, { message: 'centavos: o valor que você aprova.' })
  centavos!: number;

  @IsOptional()
  @IsString({ message: 'pin: os números do seu PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: os números do seu PIN de aprovação.' })
  pin?: string;
}

export class CepDto extends PedidoDto {
  @Matches(/^\d{5}-?\d{3}$/, { message: 'cep: os 8 números.' })
  cep!: string;
}

export class EsperarDto extends PedidoDto {
  @IsUUID('loose', { message: 'colaboradorId: quem da casa leva.' })
  colaboradorId!: string;

  @IsBoolean({ message: 'avisarCliente: sim ou não.' })
  avisarCliente!: boolean;
}

export class CorridasDto {
  @IsOptional()
  @IsIn(DIAS_DAS_CORRIDAS.map(String), so('dias', DIAS_DAS_CORRIDAS))
  dias?: string;
}

export class CancelarDto {
  @IsOptional()
  @IsInt({ message: 'motivoId: um dos motivos da lista.' })
  motivoId?: number;

  @IsIn(lista(PORQUES), so('porque', PORQUES))
  porque!: (typeof PORQUES)[number];
}

export class ConferirDto {
  @IsIn(['sim', 'nao', 'entregue', 'cancelada'], so('foi', ['sim', 'nao', 'entregue', 'cancelada']))
  foi!: 'sim' | 'nao' | 'entregue' | 'cancelada';
}

export class QuantoCustaDto {
  @IsOptional()
  @IsIn(SEMANAS_DA_CONTA.map(String), so('semanas', SEMANAS_DA_CONTA))
  semanas?: string;
}

/** O campo que não veio fica como está (V16). O que veio tem de ser um dos valores: nulo também é recusado. */
const veio = (campo: keyof AjustesDto) => ValidateIf((o: AjustesDto) => o[campo] !== undefined);

export class AjustesDto {
  @veio('esperaMin')
  @IsIn(lista(ESPERAS), so('esperaMin', ESPERAS))
  esperaMin?: number;

  @veio('oferecerPix')
  @IsBoolean({ message: 'oferecerPix: sim ou não.' })
  oferecerPix?: boolean;

  @veio('tetoPedido')
  @IsIn(lista(TETOS_DO_PEDIDO), so('tetoPedido', TETOS_DO_PEDIDO))
  tetoPedido?: number;

  @veio('tetoDia')
  @IsIn(lista(TETOS_DO_DIA), so('tetoDia', TETOS_DO_DIA))
  tetoDia?: number;

  @veio('juntar')
  @IsBoolean({ message: 'juntar: sim ou não.' })
  juntar?: boolean;

  @veio('escolha')
  @IsIn(lista(ESCOLHAS), so('escolha', ESCOLHAS))
  escolha?: (typeof ESCOLHAS)[number];
}

// ── o console da distribuição ───────────────────────────────────────────────────────────

export const SITUACOES_DA_CHAVE = ['sem_chave', 'com_chave', 'ligada'] as const;
export const AMBIENTES = ['producao', 'teste'] as const;

export class BuscaDto {
  @IsOptional()
  @IsString({ message: 'busca: o nome da empresa ou da loja.' })
  @MaxLength(80, { message: 'busca: o nome da empresa ou da loja.' })
  busca?: string;
}

export class TirarChaveDto {
  @IsIn(lista(SITUACOES_DA_CHAVE), so('situacaoVista', SITUACOES_DA_CHAVE))
  situacaoVista!: (typeof SITUACOES_DA_CHAVE)[number];
}

const DA_LALAMOVE = /^[\w.+/=-]{8,300}$/;
export class GuardarChaveDto extends TirarChaveDto {
  @Matches(DA_LALAMOVE, { message: 'chave: a "API Key" do painel da Lalamove, sem espaço.' })
  chave!: string;

  @Matches(DA_LALAMOVE, { message: 'segredo: o "API Secret" do painel da Lalamove, sem espaço.' })
  segredo!: string;

  @IsIn(lista(AMBIENTES), so('ambiente', AMBIENTES))
  ambiente!: (typeof AMBIENTES)[number];
}

export class LojaDto {
  @IsUUID('loose', { message: 'unidadeId: a loja da linha.' })
  unidadeId!: string;
}
