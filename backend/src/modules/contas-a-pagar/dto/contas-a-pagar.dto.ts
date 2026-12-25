import {
  Equals,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  type ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { ehDia } from '../../../common/regras-escala';
import { IsCnpj, IsTelefoneBr } from '../../../common/validadores-br';
import { CATEGORIAS, FILTROS, GRUPOS_DA_CATEGORIA, type Categoria, type Situacao } from '../contas.regras';
import { CANAIS_DA_COBRANCA, TIPOS_DO_PIX_NO_CADASTRO, type CanalDaCobranca, type PixNoCadastro } from '../quem-recebe';

// AS PORTAS DAS CONTAS A PAGAR (fase C1) — V100 e V158: o corpo e a consulta chegam crus (`any`, que o pipe global não valida) e são
// conferidos pela classe com `forbidNonWhitelisted` (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`): campo de fora = 400 com o nome,
// nada lido nem gravado. Quem manda cada campo é a tela de Financeiro › Contas a pagar e a de Cadastros › Fornecedores (fase C2),
// pelo protótipo `mockups/regem-contas-a-pagar.html`. A mensagem, o documento e a IA NÃO têm porta: nada aqui é ferramenta do Mister.
//
// | Rota                                               | Quem manda (a tela)                   | Campo                | Regra                              |
// |----------------------------------------------------|---------------------------------------|----------------------|------------------------------------|
// | GET  /contas-a-pagar (consulta)                    | a lista                               | situacao?            | as 7 situações ou "todas"          |
// |                                                    |                                       | busca?               | texto até 80                       |
// |                                                    |                                       | categoria?           | os 5 grupos do filtro              |
// |                                                    |                                       | unidadeId?           | uuid                               |
// |                                                    |                                       | pagina?              | 1 a 9999                           |
// | POST /contas-a-pagar/lancar-a-mao                  | "Lançar à mão" (a gaveta)             | chave                | uma por gaveta aberta              |
// |                                                    |                                       | descricao, valor     | 2 a 200 letras; até 2 casas        |
// |                                                    |                                       | categoria            | as 9                               |
// |                                                    |                                       | vencimento?          | dia do calendário                  |
// |                                                    |                                       | recorrencia?         | nenhuma, semanal, quinzenal, mensal|
// |                                                    |                                       | fornecedorId?, lojaId? | uuid                             |
// |                                                    |                                       | fotoRef?             | a referência da foto               |
// |                                                    |                                       | linhaDigitavel?      | 47 ou 48 números (com pontos)      |
// |                                                    |                                       | pin                  | o PIN de aprovação                 |
// | POST /contas-a-pagar/:id/lancar                    | "Lançar" / "Cadastrar e lançar"       | categoria            | as 9                               |
// |                                                    |                                       | cadastrarFornecedor? | true ou false                      |
// |                                                    |                                       | versao, pin          | a da gaveta; o PIN de aprovação    |
// | POST /contas-a-pagar/:id/liberar                   | "Liberar e lançar"                    | liguei               | true (a marca)                     |
// |                                                    |                                       | motivo               | 10 a 255                           |
// |                                                    |                                       | versao, pin          | como acima                         |
// | POST /contas-a-pagar/:id/descartar                 | "Descartar"                           | motivo               | os 4 do seletor                    |
// |                                                    |                                       | versao               | a da gaveta                        |
// | POST /:id/ja-paguei, desfazer-ja-paguei,           | os botões da gaveta                   | versao               | a da gaveta                        |
// |      desfazer-lancamento, desfazer-baixa,          |                                       |                      |                                    |
// |      avisar-presidente (o gerente)                 |                                       |                      |                                    |
// | POST /contas-a-pagar/:id/baixa-pelo-extrato        | "Dar baixa pelo extrato"              | linhaId, versao      | uuid da linha vista; a da gaveta   |
// | POST /contas-a-pagar/:id/baixa-com-pin             | "Dar baixa com o PIN"                 | chave                | uma por diálogo aberto             |
// |                                                    |                                       | pagoEm               | dia, até hoje na loja              |
// |                                                    |                                       | comprovanteRef?      | a referência da foto               |
// |                                                    |                                       | versao, pin          | como acima                         |
// | POST /contas-a-pagar/:id/abrir-foto                | "Ver a foto"                          | qual?                | conta (o padrão) ou comprovante    |
// | POST /contas-a-pagar/quem-cobra, PUT /:id          | Ajustes › "Quem cobra de verdade"     | nome                 | 3 a 80                             |
// |                                                    |                                       | banco?               | os 3 números                       |
// |                                                    |                                       | canal                | os 4 do seletor                    |
// |                                                    |                                       | nunca?, comoSabe?    | até 200                            |
// |                                                    |                                       | pin                  | o PIN de aprovação                 |
// |                                                    |                                       | versao (só no PUT)   | a da linha vista                   |
// | POST /contas-a-pagar/de-todo-mes                   | Ajustes › "Contas de todo mês"        | nome, lojaId?, dia?  | 2 a 60; uuid; 1 a 31               |
// |                                                    |                                       | corta                | true ou false                      |
// | POST /contas-a-pagar/de-todo-mes/:id/nao-vem-mais  | "Não vem mais" (o quadro das que faltam) | (nenhum)          | a conta vai no endereço            |
// | PUT  /fornecedores/:id/recebe                      | Cadastros › Fornecedores › "Mudar"    | cnpj, banco, agencia | CNPJ; 3 números; até 5 e o dígito  |
// |                                                    |                                       | conta?               | com o dígito (em branco = a mesma) |
// |                                                    |                                       | pixTipo, pix?        | os 5; a chave do tipo escolhido    |
// |                                                    |                                       | liguei, falouCom     | true (a marca); 3 a 80             |
// |                                                    |                                       | versao, pin          | como acima                         |
// | PUT  /fornecedores/:id/contato                     | "Mudar o telefone ou o e-mail"        | telefone, email      | com DDD; e-mail (vazio = tirar)    |
// |                                                    |                                       | versao, pin          | como acima                         |
// | POST /fornecedores/:id/avisar-presidente           | "Avisar o presidente" (o gerente)     | (nenhum)             | o número que veio não se guarda    |

export const RECORRENCIAS = ['nenhuma', 'semanal', 'quinzenal', 'mensal'] as const;
/** Por que a pessoa descarta (o seletor do diálogo). */
export const MOTIVOS_DO_DESCARTE = ['golpe', 'paga_por_outro_caminho', 'nao_e_desta_empresa', 'repetida'] as const;
export type MotivoDoDescarte = (typeof MOTIVOS_DO_DESCARTE)[number];

const CHAVE = /^[A-Za-z0-9_:-]{8,100}$/;
const VERSAO = /^\d{1,20}\.\d{1,20}$/;

@ValidatorConstraint({ name: 'diaDoCalendario' })
class DiaDoCalendario implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return typeof v === 'string' && ehDia(v);
  }
  defaultMessage(a?: ValidationArguments) {
    return `${a?.property ?? 'dia'}: um dia do calendário, no formato AAAA-MM-DD.`;
  }
}

class ComPin {
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin!: string;
}
export class VersaoDto {
  @Matches(VERSAO, { message: 'versao: a que veio com a conta.' })
  versao!: string;
}
class ComPinEVersao extends ComPin {
  @Matches(VERSAO, { message: 'versao: a que veio com a conta.' })
  versao!: string;
}

export class ListarContasDto {
  @IsOptional()
  @IsIn(FILTROS.map((f) => f.situacao), { message: `situacao: uma destas — ${FILTROS.map((f) => f.situacao).join(', ')}.` })
  situacao?: Situacao | 'todas';

  @IsOptional()
  @IsString({ message: 'busca: texto.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;

  @IsOptional()
  @IsIn(Object.keys(GRUPOS_DA_CATEGORIA), { message: `categoria: uma destas — ${Object.keys(GRUPOS_DA_CATEGORIA).join(', ')}.` })
  categoria?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'unidadeId: a loja vem pelo id dela.' })
  unidadeId?: string;

  @IsOptional()
  @Matches(/^[1-9]\d{0,3}$/, { message: 'pagina: um número de 1 a 9999.' })
  pagina?: string;
}

/** Os campos da gaveta "Lançar à mão" sem o PIN: a conta ditada ao Mister entra por aqui, com o PIN já conferido na página dele. */
export class ContaAMaoDto {
  @Matches(CHAVE, { message: 'chave: a da gaveta aberta (8 a 100 letras, números, "-", "_" ou ":").' })
  chave!: string;

  @IsString({ message: 'descricao: o que é a conta.' })
  @Length(2, 200, { message: 'descricao: de 2 a 200 letras.' })
  descricao!: string;

  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'valor: um número com até 2 casas.' })
  @IsPositive({ message: 'valor: maior que zero.' })
  @Max(99_999_999.99, { message: 'valor: até R$ 99.999.999,99.' })
  valor!: number;

  @IsIn(CATEGORIAS as unknown as string[], { message: `categoria: uma destas — ${CATEGORIAS.join(', ')}.` })
  categoria!: Categoria;

  @IsOptional()
  @Validate(DiaDoCalendario)
  vencimento?: string;

  @IsOptional()
  @IsIn(RECORRENCIAS as unknown as string[], { message: `recorrencia: uma destas — ${RECORRENCIAS.join(', ')}.` })
  recorrencia?: (typeof RECORRENCIAS)[number];

  @IsOptional()
  @IsUUID('loose', { message: 'fornecedorId: o fornecedor vem pelo id dele.' })
  fornecedorId?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' })
  lojaId?: string;

  @IsOptional()
  @IsString({ message: 'fotoRef: a referência da foto.' })
  @Length(1, 300, { message: 'fotoRef: a referência da foto.' })
  fotoRef?: string;

  @IsOptional()
  @Matches(/^[\d .-]{44,80}$/, { message: 'linhaDigitavel: os números do boleto ou da conta.' })
  linhaDigitavel?: string;
}
export class LancarAMaoDto extends ContaAMaoDto {
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin!: string;
}

export class LancarContaDto extends ComPinEVersao {
  @IsIn(CATEGORIAS as unknown as string[], { message: `categoria: uma destas — ${CATEGORIAS.join(', ')}.` })
  categoria!: Categoria;

  @IsOptional()
  @IsBoolean({ message: 'cadastrarFornecedor: true ou false.' })
  cadastrarFornecedor?: boolean;
}

export class LiberarContaDto extends ComPinEVersao {
  @Equals(true, { message: 'liguei: confirme antes, no número do cadastro ou pelo caminho oficial de quem cobra.' })
  liguei!: true;

  @IsString({ message: 'motivo: texto.' })
  @Length(10, 255, { message: 'motivo: de 10 a 255 letras.' })
  motivo!: string;
}

export class DescartarContaDto extends VersaoDto {
  @IsIn(MOTIVOS_DO_DESCARTE as unknown as string[], { message: `motivo: um destes — ${MOTIVOS_DO_DESCARTE.join(', ')}.` })
  motivo!: MotivoDoDescarte;
}

export class BaixaPeloExtratoDto extends VersaoDto {
  @IsUUID('loose', { message: 'linhaId: a linha do extrato que a tela mostrou.' })
  linhaId!: string;
}

export class BaixaComPinDto extends ComPinEVersao {
  @Matches(CHAVE, { message: 'chave: a do diálogo aberto (8 a 100 letras, números, "-", "_" ou ":").' })
  chave!: string;

  @Validate(DiaDoCalendario)
  pagoEm!: string;

  @IsOptional()
  @IsString({ message: 'comprovanteRef: a referência da foto.' })
  @Length(1, 300, { message: 'comprovanteRef: a referência da foto.' })
  comprovanteRef?: string;
}

export class AbrirFotoDto {
  @IsOptional()
  @IsIn(['conta', 'comprovante'], { message: 'qual: conta ou comprovante.' })
  qual?: 'conta' | 'comprovante';
}

export class QuemCobraDto extends ComPin {
  @IsString({ message: 'nome: quem cobra.' })
  @Length(3, 80, { message: 'nome: de 3 a 80 letras.' })
  nome!: string;

  @IsOptional()
  @Matches(/^(?!000)\d{3}$/, { message: 'banco: os 3 primeiros números do boleto dele.' })
  banco?: string;

  @IsIn(CANAIS_DA_COBRANCA as unknown as string[], { message: `canal: um destes — ${CANAIS_DA_COBRANCA.join(', ')}.` })
  canal!: CanalDaCobranca;

  @IsOptional()
  @IsString({ message: 'nunca: texto.' })
  @MaxLength(200, { message: 'nunca: até 200 letras.' })
  nunca?: string;

  @IsOptional()
  @IsString({ message: 'comoSabe: texto.' })
  @MaxLength(200, { message: 'comoSabe: até 200 letras.' })
  comoSabe?: string;
}

/** "Mudar": a linha inteira de novo, com a versão que a pessoa viu (outro presidente pode ter mudado no meio). */
export class MudarQuemCobraDto extends QuemCobraDto {
  @Matches(VERSAO, { message: 'versao: a que veio com a linha.' })
  versao!: string;
}

export class ContaDeTodoMesDto {
  @IsString({ message: 'nome: que conta é.' })
  @Length(2, 60, { message: 'nome: de 2 a 60 letras.' })
  nome!: string;

  @IsBoolean({ message: 'corta: true ou false.' })
  corta!: boolean;

  @IsOptional()
  @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' })
  lojaId?: string;

  @IsOptional()
  @IsInt({ message: 'dia: de 1 a 31.' })
  @Min(1, { message: 'dia: de 1 a 31.' })
  @Max(31, { message: 'dia: de 1 a 31.' })
  dia?: number;
}

/**
 * "Mudar como ele recebe": o formulário inteiro. Em branco é "não tem" — menos a conta do banco e a chave Pix, que a tela nunca
 * mostra inteiras: em branco, ficam as de antes.
 */
export class ComoRecebeDto extends ComPinEVersao {
  @IsString({ message: 'cnpj: texto.' })
  @IsCnpj({ message: 'cnpj: confira os números.' })
  cnpj!: string;

  @Matches(/^((?!000)\d{3})?$/, { message: 'banco: os 3 números do banco.' })
  banco!: string;

  @IsString({ message: 'agencia: texto.' })
  @MaxLength(10, { message: 'agencia: confira os números.' })
  agencia!: string;

  @IsOptional()
  @IsString({ message: 'conta: texto.' })
  @MaxLength(20, { message: 'conta: o número com o dígito.' })
  conta?: string;

  @IsIn([...TIPOS_DO_PIX_NO_CADASTRO, ''], { message: `pixTipo: um destes — ${TIPOS_DO_PIX_NO_CADASTRO.join(', ')}.` })
  pixTipo!: PixNoCadastro | '';

  @IsOptional()
  @IsString({ message: 'pix: texto.' })
  @MaxLength(80, { message: 'pix: confira a chave.' })
  pix?: string;

  @Equals(true, { message: 'liguei: ligue antes no número do cadastro, nunca no que veio na mensagem.' })
  liguei!: true;

  @IsString({ message: 'falouCom: com quem você falou.' })
  @Length(3, 80, { message: 'falouCom: com quem você falou (de 3 a 80 letras).' })
  falouCom!: string;
}

export class ContatoDoFornecedorDto extends ComPinEVersao {
  @IsString({ message: 'telefone: texto.' })
  @IsTelefoneBr()
  telefone!: string;

  @ValidateIf((o: ContatoDoFornecedorDto) => o.email !== '')
  @IsEmail({}, { message: 'email: confira o endereço.' })
  @MaxLength(120, { message: 'email: até 120 letras.' })
  email!: string;
}
