import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsOptional, IsString, Length, Matches, MaxLength, Validate } from 'class-validator';
import { CAMPOS_DO_CLIENTE, type CampoDoCliente } from '../pasta.cliente';
import { CHAVES, type Chave } from '../pasta.fatos';
import { PODE_POR } from '../pasta.regras';
import { LETRAS_DO_TEXTO } from '../pasta.texto';
import { CHAVE, DiaDoCalendario, PodeFaltar, umDe, VersaoDto } from './fiscalizacao.dto';

// AS PORTAS DA PASTA (fase QF3), conferidas campo a campo como as outras da peça (`fiscalizacao.dto.ts`). Quem manda é a tela da pasta, em Vencimentos ›
// Fiscalização, e só o presidente. Nenhum número dos registros chega por aqui: a tela manda escolha, dia e texto.
//
// | Rota (…/casos/:id/pasta)     | Quem manda (a tela)                      | Campo                     | Regra                                                     |
// |------------------------------|------------------------------------------|---------------------------|-----------------------------------------------------------|
// | PUT  (nada depois)           | "Tirar" e "Pôr de volta" numa linha      | tirar, por                | a chave da linha: uma por vez                             |
// |                              | "Pôr outro papel"                        | por                       | um dos papéis que cabem                                   |
// |                              | "Perguntar se dá para tirar", desfazer   | perguntar, naoPerguntar   | a compra, pelo id dela                                    |
// |                              | "Mudar os dias"                          | de, ate                   | dois dias; null nos dois = os que o papel pede            |
// |                              | "O texto" › Guardar, "Voltar ao do Regem"| texto, textoDe            | até 6.000 letras, com o resumo do que foi editado; null   |
// | POST …/preparo               | ao abrir "Mandar" e "Liberar"            | para                      | pasta ou cliente                                          |
// | POST …/saida                 | "Mandar a pasta"                         | versao, visto             | a versão e o resumo do que a tela mostrou                 |
// |                              |                                          | pessoas                   | quem a tela disse que recebe                              |
// |                              |                                          | escrito, pin, chave       | "enviar N"; o PIN de aprovação; uma por toque             |
// |                              |                                          | tudo?                     | true = a pasta inteira de novo                            |
// | POST …/cliente               | "Liberar dado de cliente"                | versao, campos, de, ate   | nome, telefone, endereco; até 32 dias                     |
// |                              |                                          | pedidos?, motivo          | até 20 números; as palavras do papel, de 5 a 300          |
// |                              |                                          | pin, chave                | o PIN de aprovação; uma por toque                         |

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
/** A chave de uma linha de "O que vai": o papel, ou uma das coisas dele (o que foi arrumado, cada licença). */
export const LINHA = new RegExp(`^(?:(?:${CHAVES.join('|')})|(?:arrumado|licencas):${UUID})$`);
/** Uma compra, como a leitura das notas a chama: o documento, e o fornecedor quando ele tem mais de um. */
const COMPRA = new RegExp(`^${UUID}(?:_${UUID})?$`);
const RESUMO = /^[0-9a-f]{64}$/;
const DA_LINHA = { message: 'use a chave da linha, como a pasta a mostrou.' };

export class MudarPastaDto extends VersaoDto {
  @PodeFaltar('tirar')
  @Matches(LINHA, DA_LINHA)
  tirar?: string;

  @PodeFaltar('por')
  @Matches(LINHA, DA_LINHA)
  por?: string;

  @PodeFaltar('perguntar')
  @Matches(COMPRA, { message: 'perguntar: a compra vem pelo id dela.' })
  perguntar?: string;

  @PodeFaltar('naoPerguntar')
  @Matches(COMPRA, { message: 'naoPerguntar: a compra vem pelo id dela.' })
  naoPerguntar?: string;

  @IsOptional()
  @Validate(DiaDoCalendario)
  de?: string | null;

  @IsOptional()
  @Validate(DiaDoCalendario)
  ate?: string | null;

  @IsOptional()
  @IsString({ message: 'texto: o texto que vai junto.' })
  @Length(1, LETRAS_DO_TEXTO, { message: `texto: até ${LETRAS_DO_TEXTO} letras.` })
  texto?: string | null;

  @PodeFaltar('textoDe')
  @Matches(RESUMO, { message: 'textoDe: o resumo que veio com o texto.' })
  textoDe?: string;
}

export const PARA_QUE = ['pasta', 'cliente'] as const;
export class PreparoDto {
  @umDe('para', PARA_QUE)
  para!: (typeof PARA_QUE)[number];
}

class ComPinDto extends VersaoDto {
  @IsString({ message: 'pin: o seu PIN de aprovação.' })
  @MaxLength(20, { message: 'pin: o seu PIN de aprovação.' })
  pin!: string;

  @Matches(CHAVE, { message: 'chave: a deste toque.' })
  chave!: string;
}

export class SaidaDto extends ComPinDto {
  @Matches(RESUMO, { message: 'visto: o que veio com a pasta.' })
  visto!: string;

  @IsArray({ message: 'pessoas: quem recebe.' })
  @ArrayMinSize(1, { message: 'pessoas: quem recebe.' })
  @ArrayMaxSize(20, { message: 'pessoas: até 20.' })
  @ArrayUnique({ message: 'pessoas: cada uma uma vez.' })
  @Matches(new RegExp(`^(?:${UUID}|[0-9a-f]{64})$`), { each: true, message: 'pessoas: quem recebe, como a tela mostrou.' })
  pessoas!: string[];

  @IsString({ message: 'escrito: a palavra e o número, como a tela pede.' })
  @MaxLength(40, { message: 'escrito: a palavra e o número, como a tela pede.' })
  escrito!: string;

  @PodeFaltar('tudo')
  @IsBoolean({ message: 'tudo: true ou false.' })
  tudo?: boolean;
}

export class LiberarClienteDto extends ComPinDto {
  @IsArray({ message: 'campos: o que o papel pede do cliente.' })
  @ArrayMinSize(1, { message: 'Marque pelo menos um dado.' })
  @ArrayUnique({ message: 'campos: cada um uma vez.' })
  @IsIn(CAMPOS_DO_CLIENTE as unknown as string[], { each: true, message: `campos: use ${CAMPOS_DO_CLIENTE.join(', ')}.` })
  campos!: CampoDoCliente[];

  @Validate(DiaDoCalendario)
  de!: string;

  @Validate(DiaDoCalendario)
  ate!: string;

  @PodeFaltar('pedidos')
  @IsArray({ message: 'pedidos: o número de cada um.' })
  @ArrayMaxSize(20, { message: 'pedidos: até 20 números.' })
  @ArrayUnique({ message: 'pedidos: cada um uma vez.' })
  @Matches(/^#?[A-Za-z0-9-]{1,40}$/, { each: true, message: 'pedidos: só o número de cada um.' })
  pedidos?: string[];

  @IsString({ message: 'motivo: o que o papel pede, com as palavras dele.' })
  @Length(5, 300, { message: 'Escreva o que o papel pede, com as palavras dele: de 5 a 300 letras.' })
  motivo!: string;
}

/** O que a pessoa pode pôr: a lista da tela. O dado de cliente não está nela, porque só entra pela liberação. */
export const podePor = (chave: string): chave is Chave => (PODE_POR as readonly string[]).includes(chave);
