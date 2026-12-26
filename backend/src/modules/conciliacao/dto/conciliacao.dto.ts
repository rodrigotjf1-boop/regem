import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsString, IsUUID, Length, Matches, MaxLength, ValidateIf } from 'class-validator';
import { CANAIS, FORMAS_COMBINADAS, SITUACOES, type Canal, type FormaCombinada, type Situacao } from '../conciliacao.regras';

// AS PORTAS DA CONCILIAÇÃO (fase CN1) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe com
// `forbidNonWhitelisted` (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`); campo de fora = 400 com o nome, nada lido nem gravado.
// Quem manda é a tela de Financeiro › Banco e repasses › Conciliação e a de Formas de pagamento › Taxas do mês (fase CN2), pelo
// protótipo `mockups/regem-conciliacao.html`. A chave de um recebível vai na consulta ou no corpo, nunca no caminho.
//
// | Rota                                  | Quem manda (a tela)                 | Campo           | Regra                             |
// |---------------------------------------|-------------------------------------|-----------------|-----------------------------------|
// | GET  /conciliacao (consulta)          | a aba Conciliação                   | mes?            | AAAA-MM (sem ele, o mês de hoje)  |
// |                                       |                                     | situacao?       | as 10 situações                   |
// |                                       |                                     | canal?          | os 8 canais                       |
// |                                       |                                     | loja?           | uuid (vale sem a loja do alto)    |
// |                                       |                                     | busca?          | texto até 80                      |
// |                                       |                                     | pagina?         | 1 a 999                           |
// | GET  /conciliacao/recebivel           | a gaveta                            | mes, chave      | AAAA-MM; a chave da linha         |
// | GET  /conciliacao/pix                 | "Um Pix foi devolvido por golpe"    | busca           | o número do pedido ou o valor     |
// | GET  /conciliacao/taxas               | Formas de pagamento › Taxas do mês  | mes?, loja?     | como na lista                     |
// | POST /conciliacao/taxas (multipart)   | "Informar/Mudar o combinado"        | unidadeId       | uuid                              |
// |                                       |                                     | forma           | as 7 com combinado aqui           |
// |                                       |                                     | quemCobra       | 1 a 80 letras                     |
// |                                       |                                     | taxaCentesimos  | 0 a 10000 (2,49% = 249)           |
// |                                       |                                     | prazoDias       | 0 a 60                            |
// |                                       |                                     | valeDesde       | AAAA-MM-DD                        |
// |                                       |                                     | versao          | a do combinado que a tela mostrou |
// |                                       |                                     | pin; file?      | o PIN; o contrato em PDF          |
// | POST /conciliacao/aceitar             | "Aceitar" (CN-6)                    | mes, chave, versao, motivo, pin | motivo de 3 a 300 |
// | POST /conciliacao/reconhecer          | "Reconheço" (CN-11)                 | mes, chave, versao, pin         |                   |
// | POST /conciliacao/casar               | "Casar à mão" (CN-7)                | mes, chave, versao, lancamentoId, motivo?, pin | motivo se o valor difere |
// | POST /conciliacao/desfazer            | "Desfazer"                          | mes, chave, tipo, id, motivo, pin | ajuste ou casamento |
// | POST /conciliacao/anotar              | "Anotar que…", "Não reconheço", "Ciente do prazo" | mes, chave, tipo, tirar? | as 4 anotações |
// | POST /conciliacao/golpe               | "Marcar como devolvido por golpe" (CN-10) | pedidoId, devolvidoEm?, lancamentoId? | o dia ou a saída do extrato |
// | POST /conciliacao/golpe/desfazer      | "Desmarcar"                         | mes, chave      |                                   |
// | POST /conciliacao/meses/:mes/fechar   | "Fechar o mês" (CN-12)              | versao, pin     | a do mês que a tela mostrou       |
// | POST /conciliacao/meses/:mes/reabrir  | "Reabrir" (CN-12)                   | motivo, pin     |                                   |
// | PUT  /conciliacao/ajustes             | a aba Ajustes (só o que mudou)      | os 9 ajustes, resumoPara?, pin? | os dois últimos só para ligar o resumo ou trocar o endereço dele: o e-mail que a tela mostrou e o PIN |

const MES = /^20\d{2}-(0[1-9]|1[0-2])$/;
const DIA = /^20\d{2}-\d{2}-\d{2}$/;
const VERSAO = /^[0-9a-f]{16}$/;
const CHAVE = /^[0-9A-Za-z:_-]{1,160}$/;

/** O campo que pode não vir. Diferente do `IsOptional`, o nulo é conferido: `null` não passa por "não mandei". */
const SeVier = () => ValidateIf((_o, v) => v !== undefined);
const SemPontas = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
const Mes = () => Matches(MES, { message: 'mes: um mês no formato AAAA-MM.' });
const Versao = () => Matches(VERSAO, { message: 'versao: a que veio com o que a tela mostrou.' });
const Chave = () => Matches(CHAVE, { message: 'chave: a do recebível, como veio na lista.' });

export class ListarConciliacaoDto {
  @SeVier() @Mes() mes?: string;
  @SeVier() @IsIn(SITUACOES as unknown as string[], { message: `situacao: uma destas: ${SITUACOES.join(', ')}.` }) situacao?: Situacao;
  @SeVier() @IsIn(CANAIS as unknown as string[], { message: `canal: um destes: ${CANAIS.join(', ')}.` }) canal?: Canal;
  @SeVier() @IsUUID('loose', { message: 'loja: a loja vem pelo id dela.' }) loja?: string;
  @SeVier() @IsString({ message: 'busca: texto.' }) @MaxLength(80, { message: 'busca: até 80 letras.' }) busca?: string;
  @SeVier() @Matches(/^[1-9]\d{0,2}$/, { message: 'pagina: um número de 1 a 999.' }) pagina?: string;
}

export class AbrirRecebivelDto {
  @Mes() mes!: string;
  @Chave() chave!: string;
}

export class BuscarPixDto {
  @SemPontas() @Length(1, 20, { message: 'busca: o número do pedido ou o valor, até 20 letras.' }) busca!: string;
}

export class TaxasDoMesDto {
  @SeVier() @Mes() mes?: string;
  @SeVier() @IsUUID('loose', { message: 'loja: a loja vem pelo id dela.' }) loja?: string;
}

/** Vem de um formulário com arquivo: tudo é texto. */
export class SalvarTaxaDto {
  @IsUUID('loose', { message: 'unidadeId: a loja vem pelo id dela.' }) unidadeId!: string;
  @IsIn(FORMAS_COMBINADAS as unknown as string[], { message: `forma: uma destas: ${FORMAS_COMBINADAS.join(', ')}.` }) forma!: FormaCombinada;
  @SemPontas() @Length(1, 80, { message: 'quemCobra: quem cobra a taxa, de 1 a 80 letras.' }) quemCobra!: string;
  @Matches(/^(?:\d{1,4}|10000)$/, { message: 'taxaCentesimos: a taxa em centésimos de 1%, de 0 a 10000 (2,49% = 249).' }) taxaCentesimos!: string;
  @Matches(/^(?:[0-5]?\d|60)$/, { message: 'prazoDias: de 0 a 60 dias.' }) prazoDias!: string;
  @Matches(DIA, { message: 'valeDesde: um dia no formato AAAA-MM-DD.' }) valeDesde!: string;
  @Versao() versao!: string;
  @IsString({ message: 'pin: o seu PIN de aprovação.' }) @MaxLength(12, { message: 'pin: o seu PIN de aprovação.' }) pin!: string;
}

class DecisaoDto {
  @Mes() mes!: string;
  @Chave() chave!: string;
  @IsString({ message: 'pin: o seu PIN de aprovação.' }) @MaxLength(12, { message: 'pin: o seu PIN de aprovação.' }) pin!: string;
}

export class AceitarDto extends DecisaoDto {
  @Versao() versao!: string;
  @SemPontas() @Length(3, 300, { message: 'motivo: conte por quê, de 3 a 300 letras.' }) motivo!: string;
}

export class ReconhecerDto extends DecisaoDto {
  @Versao() versao!: string;
}

export class CasarDto extends DecisaoDto {
  @Versao() versao!: string;
  @IsUUID('loose', { message: 'lancamentoId: o crédito vem pelo id dele.' }) lancamentoId!: string;
  @SeVier() @SemPontas() @Length(3, 300, { message: 'motivo: conte por quê, de 3 a 300 letras.' }) motivo?: string;
}

export class DesfazerDto extends DecisaoDto {
  @IsIn(['ajuste', 'casamento'], { message: 'tipo: "ajuste" ou "casamento".' }) tipo!: 'ajuste' | 'casamento';
  @IsUUID('loose', { message: 'id: o do ajuste ou do casamento.' }) id!: string;
  @SemPontas() @Length(3, 300, { message: 'motivo: conte por quê, de 3 a 300 letras.' }) motivo!: string;
}

export const ANOTACOES = ['nao_reconheco', 'perguntei', 'contestei', 'ciente_prazo'] as const;
export type Anotacao = (typeof ANOTACOES)[number];
export class AnotarDto {
  @Mes() mes!: string;
  @Chave() chave!: string;
  @IsIn(ANOTACOES as unknown as string[], { message: `tipo: uma destas: ${ANOTACOES.join(', ')}.` }) tipo!: Anotacao;
  @SeVier() @IsBoolean({ message: 'tirar: verdadeiro tira a anotação.' }) tirar?: boolean;
}

export class MarcarGolpeDto {
  @IsUUID('loose', { message: 'pedidoId: o pedido vem pelo id dele.' }) pedidoId!: string;
  @SeVier() @Matches(DIA, { message: 'devolvidoEm: um dia no formato AAAA-MM-DD.' }) devolvidoEm?: string;
  @SeVier() @IsUUID('loose', { message: 'lancamentoId: a saída vem pelo id dela.' }) lancamentoId?: string;
}

export class DesmarcarGolpeDto {
  @Mes() mes!: string;
  @Matches(/^golpe:[0-9a-f-]{36}$/, { message: 'chave: a do Pix devolvido, como veio na lista.' }) chave!: string;
}

export class FecharMesDto {
  @Versao() versao!: string;
  @IsString({ message: 'pin: o seu PIN de aprovação.' }) @MaxLength(12, { message: 'pin: o seu PIN de aprovação.' }) pin!: string;
}

export class ReabrirMesDto {
  @SemPontas() @Length(3, 300, { message: 'motivo: conte por quê, de 3 a 300 letras.' }) motivo!: string;
  @IsString({ message: 'pin: o seu PIN de aprovação.' }) @MaxLength(12, { message: 'pin: o seu PIN de aprovação.' }) pin!: string;
}

export class SalvarAjustesDto {
  @SeVier() @IsIn([3, 5, 7], { message: 'diasDeEspera: 3, 5 ou 7.' }) diasDeEspera?: 3 | 5 | 7;
  @SeVier() @IsIn([100, 500, 2000], { message: 'avisoMinimoCentavos: 100, 500 ou 2000.' }) avisoMinimoCentavos?: 100 | 500 | 2000;
  @SeVier() @IsIn(['segunda', 'todo_dia_util', 'nao'], { message: 'lembrarExtrato: "segunda", "todo_dia_util" ou "nao".' }) lembrarExtrato?: 'segunda' | 'todo_dia_util' | 'nao';
  @SeVier() @IsBoolean({ message: 'avisarNaoCaiu: verdadeiro ou falso.' }) avisarNaoCaiu?: boolean;
  @SeVier() @IsBoolean({ message: 'avisarTaxa: verdadeiro ou falso.' }) avisarTaxa?: boolean;
  @SeVier() @IsBoolean({ message: 'avisarGolpe: verdadeiro ou falso.' }) avisarGolpe?: boolean;
  @SeVier() @IsBoolean({ message: 'avisarMesBateu: verdadeiro ou falso.' }) avisarMesBateu?: boolean;
  @SeVier() @IsBoolean({ message: 'resumoContadora: verdadeiro ou falso.' }) resumoContadora?: boolean;
  /** Nulo = não lembrar. */
  @SeVier() @IsIn([5, 10, null], { message: 'lembrarFecharDia: 5, 10 ou vazio (não lembrar).' }) lembrarFecharDia?: 5 | 10 | null;
  /** A quem o resumo passa a ir. Vai com `resumoContadora: true`, ao ligar e ao confirmar o endereço novo do cadastro. */
  @SeVier() @IsString({ message: 'resumoPara: o e-mail que a tela mostrou.' }) @MaxLength(200, { message: 'resumoPara: o e-mail que a tela mostrou.' }) resumoPara?: string;
  @SeVier() @IsString({ message: 'pin: o seu PIN de aprovação.' }) @MaxLength(12, { message: 'pin: o seu PIN de aprovação.' }) pin?: string;
}
