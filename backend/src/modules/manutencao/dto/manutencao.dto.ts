import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { idDaRota, lerPelaPorta, LojaDto, semCampos } from '../../cozinha/dto/cozinha.dto';
import { BTU_MAXIMO, BTU_MINIMO, MARCA_ATE, SERIE_ATE } from '../etiqueta-lida';
import { FOLGA_MAXIMA, ORIGENS_DO_PRAZO, type OrigemDoPrazo, PRAZO_MAXIMO, type UnidadeDoPrazo } from '../manutencao-contas';
import type { PrazoCurto } from '../manutencao-dados';
import { TIPOS_DE_APARELHO, type TipoDeAparelho } from '../prazos-sugeridos';

// AS PORTAS DA MANUTENÇÃO PREVENTIVA — V100 e V158: o corpo e a consulta chegam crus (`any`, que o pipe global não valida) e são conferidos
// pela classe, com o campo de fora recusado: 400 com o nome dele, nada lido nem gravado. O que depende do serviço, do aparelho, da loja ou
// do dia (a data no futuro, o prazo que a regra não diz, o valor sem empresa) é conferido no serviço.
//
// "A agenda" e "Aparelhos" = as partes de Tarefas › Manutenção. "Ajustes" = Configurações › Manutenção.
//
// | Rota (depois de /manutencao)                | Quem manda                          | Campo                  | Regra                                 |
// |---------------------------------------------|-------------------------------------|------------------------|---------------------------------------|
// | GET  /agenda, /agenda/turno, /aparelhos     | a agenda, Tarefas, os aparelhos     | (nenhum)               | a loja é a do seletor do topo         |
// | GET  /agenda/:id, /aparelhos/:id            | as gavetas                          | (nenhum)               |                                       |
// | GET  /agenda/opcoes                         | o formulário da manutenção          | lojaId?                | uuid                                  |
// | GET  /ajustes                               | os ajustes                          | lojaId?                | uuid                                  |
// | GET  /ajustes/procurar                      | os ajustes, ao escolher as tarefas  | lojaId?, busca?        | uuid; até 60 letras                   |
// | POST /agenda                                | "Nova manutenção"                   | id, lojaId?            | uuid criado por quem anota (a chave)  |
// |                                             |                                     | chave                  | um serviço do catálogo                |
// |                                             |                                     | aparelhoId?            | uuid                                  |
// |                                             |                                     | nome?, que?            | 2 a 60 e 2 a 80 letras                |
// |                                             |                                     | origem?, prazoN?, prazoUnidade? | os três juntos; sem eles, sem prazo |
// |                                             |                                     | empresa                | true ou false                         |
// |                                             |                                     | empresaNome?, folga?   | só com empresa: 2 a 60 letras; 1 a 90 |
// |                                             |                                     | ultimaEm?              | AAAA-MM-DD                            |
// |                                             |                                     | cabe?, tem?, porDia?   | litros, até 2 casas                   |
// | PUT  /agenda/:id                            | a gaveta, só o que mudou            | versao                 | a versão lida                         |
// |                                             |                                     | os de cima, menos id, lojaId, chave e aparelhoId | nulo = tira |
// |                                             |                                     | papelId?, emUso?       | uuid ou nulo; true ou false           |
// | POST /agenda/:id/feito                      | "Já foi feito"                      | id, versao, dia        | uuid; a versão lida; AAAA-MM-DD       |
// |                                             |                                     | quemFez?, nota?        | 2 a 60 letras; 2 a 300                |
// |                                             |                                     | valorCentavos?, fotoRef? | inteiro; o endereço da foto         |
// | POST /agenda/:id/falha                      | "Entupiu antes da hora"             | id, versao, dia, nota? | como acima                            |
// | POST /agenda/:id/desfazer                   | "Desfazer", na anotação             | id, versao, registroId, motivo | uuid; 3 a 200 letras          |
// | POST /aparelhos                             | "＋ Aparelho pela foto"             | id, lojaId?, nome, tipo | uuid; 2 a 60 letras; um dos tipos    |
// |                                             |                                     | marcaModelo?, serie?, compradoEm?, garantiaMeses?, btu?, etiquetaRef? | a ficha |
// | PUT  /aparelhos/:id                         | a ficha, só o que mudou             | versao, emUso?, os de cima menos id e lojaId | nulo = tira     |
// | POST /aparelhos/:id/parada                  | "Parou" e "Voltou a funcionar"      | id, versao, tipo, dia, nota? | parou ou voltou                 |
// | POST /aparelhos/:id/loja                    | "Mudar de loja" (presidente)        | id, versao, lojaId, nome? | o id é o da linha na outra loja    |
// | POST /aparelhos/etiqueta (e /da-loja)       | a foto da etiqueta                  | (nenhum; o arquivo em `file`) | foto até 8 MB                  |
// | PUT  /ajustes                               | os ajustes, só o que mudou          | versao, lojaId?        | a versão lida; uuid                   |
// |                                             |                                     | lembrar?, folgaEquipe?, prazoCurto?, gerenteVeValor?, tarefas? | cada um com o valor da opção |

/** Ausente = não mexe. Presente tem de valer, e nulo não vale. */
const SeVier = () => ValidateIf((_o, v) => v !== undefined);
/** Ausente = não mexe; nulo = tira o que estava. */
const OuNulo = () => ValidateIf((_o, v) => v !== undefined && v !== null);

const UM_ID = { message: 'id: a anotação vem com o id dela.' };
const DA_LOJA = { message: 'lojaId: a loja vem pelo id dela.' };
const SEM_TEXTO = /\S/;
/** O mínimo conta as letras: o espaço das pontas não vale. */
const DUAS_LETRAS = /\S[\s\S]*\S/;
const TRES_LETRAS = /\S[\s\S]+\S/;
const VERSAO = /^\d{1,20}-\d{1,9}$/;
const A_VERSAO = { message: 'versao: a versão que a tela leu.' };
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const LITROS_NO_MAXIMO = 100_000;

export class ProcurarTarefaDto extends LojaDto {
  @SeVier() @IsString({ message: 'busca: escreva o nome.' }) @MaxLength(60, { message: 'busca: até 60 letras.' }) busca?: string;
}

// ───────────────────────────────────────────── a agenda ───────────────────────────────────

const UM_NOME = { message: 'nome: de 2 a 60 letras.' };
const UM_SERVICO = { message: 'que: de 2 a 80 letras.' };
const DA_EMPRESA = { message: 'empresaNome: de 2 a 60 letras.' };
const PRAZO_GRANDE = Math.max(...Object.values(PRAZO_MAXIMO));

class DoServico {
  @SeVier() @IsString(UM_NOME) @Length(2, 60, UM_NOME) @Matches(DUAS_LETRAS, UM_NOME) nome?: string;
  @SeVier() @IsString(UM_SERVICO) @Length(2, 80, UM_SERVICO) @Matches(DUAS_LETRAS, UM_SERVICO) que?: string;
  /** Nulo = tira o prazo: a manutenção fica sem data. */
  @OuNulo() @IsIn([...ORIGENS_DO_PRAZO], { message: `origem: ${ORIGENS_DO_PRAZO.join(', ')}.` }) origem?: OrigemDoPrazo | null;
  @SeVier() @IsInt({ message: 'prazoN: número inteiro.' }) @Min(1, { message: 'prazoN: de 1 para cima.' }) @Max(PRAZO_GRANDE, { message: 'prazoN: confira o número.' }) prazoN?: number;
  @SeVier() @IsIn(['dia', 'mes'], { message: 'prazoUnidade: "dia" ou "mes".' }) prazoUnidade?: UnidadeDoPrazo;
  @OuNulo() @IsString(DA_EMPRESA) @Length(2, 60, DA_EMPRESA) @Matches(DUAS_LETRAS, DA_EMPRESA) empresaNome?: string | null;
  @SeVier() @IsInt({ message: 'folga: dias inteiros.' }) @Min(1, { message: `folga: de 1 a ${FOLGA_MAXIMA} dias.` }) @Max(FOLGA_MAXIMA, { message: `folga: de 1 a ${FOLGA_MAXIMA} dias.` }) folga?: number;
  @OuNulo() @Matches(DIA, { message: 'ultimaEm: use AAAA-MM-DD.' }) ultimaEm?: string | null;
  @OuNulo() @IsNumber({ maxDecimalPlaces: 2 }, { message: 'cabe: número com até 2 casas.' }) @Min(0.01, { message: 'cabe: maior que zero.' }) @Max(LITROS_NO_MAXIMO, { message: 'cabe: confira o número.' }) cabe?: number | null;
  @OuNulo() @IsNumber({ maxDecimalPlaces: 2 }, { message: 'tem: número com até 2 casas.' }) @Min(0, { message: 'tem: de zero para cima.' }) @Max(LITROS_NO_MAXIMO, { message: 'tem: confira o número.' }) tem?: number | null;
  @OuNulo() @IsNumber({ maxDecimalPlaces: 2 }, { message: 'porDia: número com até 2 casas.' }) @Min(0.01, { message: 'porDia: maior que zero.' }) @Max(LITROS_NO_MAXIMO, { message: 'porDia: confira o número.' }) porDia?: number | null;
}

export class ServicoNovoDto extends DoServico {
  @IsUUID('loose', UM_ID) id!: string;
  @SeVier() @IsUUID('loose', DA_LOJA) lojaId?: string;
  @IsString({ message: 'chave: escolha o serviço.' }) @Length(2, 40, { message: 'chave: escolha o serviço.' }) chave!: string;
  @SeVier() @IsUUID('loose', { message: 'aparelhoId: o aparelho vem pelo id dele.' }) aparelhoId?: string;
  @IsBoolean({ message: 'empresa: true ou false.' }) empresa!: boolean;
}

export class ServicoMudadoDto extends DoServico {
  @Matches(VERSAO, A_VERSAO) versao!: string;
  @SeVier() @IsBoolean({ message: 'empresa: true ou false.' }) empresa?: boolean;
  /** Qual dos papéis de Vencimentos é o deste serviço, quando a loja tem mais de um do mesmo tipo. */
  @OuNulo() @IsUUID('loose', { message: 'papelId: o papel vem pelo id dele.' }) papelId?: string | null;
  @SeVier() @IsBoolean({ message: 'emUso: true ou false.' }) emUso?: boolean;
}

class DaAnotacao {
  @IsUUID('loose', UM_ID) id!: string;
  @Matches(VERSAO, A_VERSAO) versao!: string;
}
const UMA_NOTA = { message: 'nota: de 2 a 300 letras.' };
const QUEM_FEZ = { message: 'quemFez: de 2 a 60 letras.' };

export class FeitoDto extends DaAnotacao {
  @Matches(DIA, { message: 'dia: use AAAA-MM-DD.' }) dia!: string;
  @SeVier() @IsString(QUEM_FEZ) @Length(2, 60, QUEM_FEZ) @Matches(DUAS_LETRAS, QUEM_FEZ) quemFez?: string;
  @SeVier() @IsInt({ message: 'valorCentavos: centavos inteiros.' }) @Min(0, { message: 'valorCentavos: de zero para cima.' }) @Max(100_000_000, { message: 'valorCentavos: confira o valor.' }) valorCentavos?: number;
  @SeVier() @IsString({ message: 'fotoRef: a foto vem pelo endereço dela.' }) @MaxLength(500, { message: 'fotoRef: endereço comprido demais.' }) fotoRef?: string;
  @SeVier() @IsString(UMA_NOTA) @Length(2, 300, UMA_NOTA) @Matches(DUAS_LETRAS, UMA_NOTA) nota?: string;
}

export class FalhaDto extends DaAnotacao {
  @Matches(DIA, { message: 'dia: use AAAA-MM-DD.' }) dia!: string;
  @SeVier() @IsString(UMA_NOTA) @Length(2, 300, UMA_NOTA) @Matches(DUAS_LETRAS, UMA_NOTA) nota?: string;
}

export class DesfazerDto extends DaAnotacao {
  @IsUUID('loose', { message: 'registroId: a anotação a desfazer vem pelo id dela.' }) registroId!: string;
  @IsString({ message: 'motivo: escreva o que aconteceu.' }) @Length(3, 200, { message: 'motivo: de 3 a 200 letras.' }) @Matches(TRES_LETRAS, { message: 'motivo: escreva o que aconteceu.' }) motivo!: string;
}

// ───────────────────────────────────────────── os aparelhos ─────────────────────────────────

const DA_MARCA = { message: `marcaModelo: de 2 a ${MARCA_ATE} letras.` };
const DA_SERIE = { message: `serie: de 2 a ${SERIE_ATE} letras.` };
const DA_POTENCIA = { message: `btu: de ${BTU_MINIMO} a ${BTU_MAXIMO}.` };

class DaFicha {
  @OuNulo() @IsString(DA_MARCA) @Length(2, MARCA_ATE, DA_MARCA) @Matches(DUAS_LETRAS, DA_MARCA) marcaModelo?: string | null;
  @OuNulo() @IsString(DA_SERIE) @Length(2, SERIE_ATE, DA_SERIE) @Matches(DUAS_LETRAS, DA_SERIE) serie?: string | null;
  @OuNulo() @Matches(DIA, { message: 'compradoEm: use AAAA-MM-DD.' }) compradoEm?: string | null;
  /** Zero = comprado sem garantia. */
  @OuNulo() @IsInt({ message: 'garantiaMeses: meses inteiros.' }) @Min(0, { message: 'garantiaMeses: de 0 a 120.' }) @Max(120, { message: 'garantiaMeses: de 0 a 120.' }) garantiaMeses?: number | null;
  @OuNulo() @IsInt(DA_POTENCIA) @Min(BTU_MINIMO, DA_POTENCIA) @Max(BTU_MAXIMO, DA_POTENCIA) btu?: number | null;
  @OuNulo() @IsString({ message: 'etiquetaRef: a foto vem pelo endereço dela.' }) @MaxLength(500, { message: 'etiquetaRef: endereço comprido demais.' }) etiquetaRef?: string | null;
}

const OS_TIPOS = { message: `tipo: ${TIPOS_DE_APARELHO.join(', ')}.` };
export class AparelhoNovoDto extends DaFicha {
  @IsUUID('loose', UM_ID) id!: string;
  @SeVier() @IsUUID('loose', DA_LOJA) lojaId?: string;
  @IsString(UM_NOME) @Length(2, 60, UM_NOME) @Matches(DUAS_LETRAS, UM_NOME) nome!: string;
  @IsIn([...TIPOS_DE_APARELHO], OS_TIPOS) tipo!: TipoDeAparelho;
}

export class AparelhoMudadoDto extends DaFicha {
  @Matches(VERSAO, A_VERSAO) versao!: string;
  @SeVier() @IsString(UM_NOME) @Length(2, 60, UM_NOME) @Matches(DUAS_LETRAS, UM_NOME) nome?: string;
  @SeVier() @IsIn([...TIPOS_DE_APARELHO], OS_TIPOS) tipo?: TipoDeAparelho;
  @SeVier() @IsBoolean({ message: 'emUso: true ou false.' }) emUso?: boolean;
}

export class ParadaDto extends DaAnotacao {
  @IsIn(['parou', 'voltou'], { message: 'tipo: "parou" ou "voltou".' }) tipo!: 'parou' | 'voltou';
  @Matches(DIA, { message: 'dia: use AAAA-MM-DD.' }) dia!: string;
  @SeVier() @IsString(UMA_NOTA) @Length(2, 300, UMA_NOTA) @Matches(DUAS_LETRAS, UMA_NOTA) nota?: string;
}

export class MudarDeLojaDto extends DaAnotacao {
  @IsUUID('loose', DA_LOJA) lojaId!: string;
  /** Só quando a outra loja já tem um aparelho com este nome. */
  @SeVier() @IsString(UM_NOME) @Length(2, 60, UM_NOME) @Matches(DUAS_LETRAS, UM_NOME) nome?: string;
}

// ───────────────────────────────────────────── os ajustes ─────────────────────────────────

/** Quantas tarefas de todo dia a agenda mostra, no máximo. */
export const TAREFAS_ATE = 12;
export class AjustesDaManutencaoDto extends LojaDto {
  /** "0" = a loja ainda não mexeu. */
  @Matches(/^\d{1,20}$/, { message: 'versao: a versão dos ajustes que a tela leu.' }) versao!: string;
  @SeVier() @IsBoolean({ message: 'lembrar: true ou false.' }) lembrar?: boolean;
  @SeVier() @IsIn([1, 3, 7], { message: 'folgaEquipe: 1, 3 ou 7.' }) folgaEquipe?: 1 | 3 | 7;
  @SeVier() @IsIn(['propor', 'avisar'], { message: 'prazoCurto: "propor" ou "avisar".' }) prazoCurto?: PrazoCurto;
  @SeVier() @IsBoolean({ message: 'gerenteVeValor: true ou false.' }) gerenteVeValor?: boolean;
  @SeVier()
  @IsArray({ message: 'tarefas: a lista de tarefas.' })
  @ArrayMaxSize(TAREFAS_ATE, { message: `tarefas: até ${TAREFAS_ATE}.` })
  @ArrayUnique({ message: 'tarefas: há uma tarefa repetida.' })
  @IsString({ each: true, message: 'tarefas: cada tarefa vem pelo nome.' })
  @Length(2, 120, { each: true, message: 'tarefas: cada nome tem de 2 a 120 letras.' })
  @Matches(SEM_TEXTO, { each: true, message: 'tarefas: há uma sem nome.' })
  tarefas?: string[];
}

export { idDaRota, lerPelaPorta, LojaDto, semCampos };
