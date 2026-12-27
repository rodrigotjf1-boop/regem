import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Max, Min, Validate, ValidateIf, ValidateNested } from 'class-validator';
import { GUARDAS_DO_COMBINADO, LUGARES, LUGARES_DA_PLACA, Lugar, LugarDaPlaca, PAPEIS_DE_QUEM_VE, PapelDeQuemVe, TIPOS_DE_ACERTO, TipoDeAcerto } from '../cameras.regras';
import { GUARDA_MAX } from '../dados.regras';
import { DiaDoCalendario, umDe } from './dados-da-loja.dto';

// AS PORTAS DAS CÂMERAS (fase CD2) — como as do pedido (`dados-da-loja.dto.ts`): o corpo chega cru e a classe confere campo a campo. O campo de
// fora volta 400 com o nome; por isso nenhum vídeo, endereço de câmera nem senha de gravador entra aqui (`cameras-sem-imagem.spec.ts` varre).
//
// | Rota (sob /dados-da-loja)      | Quem manda (a tela)                   | Campo              | Regra                                             |
// |--------------------------------|---------------------------------------|--------------------|---------------------------------------------------|
// | GET  /cameras (consulta)       | a escolha da loja                     | lojaId?            | uuid; sem ela, a que mais precisa de alguém       |
// | PUT  /cameras                  | "Mudar" › "Salvar"                    | lojaId?, versao    | uuid; a que a tela mostrou (0 = ninguém respondeu) |
// |                                |                                       | tem                | true ou false                                     |
// |                                |                                       | cameras            | até 60 { id?, lugar, nome?, mostra?, pegaPorta }  |
// |                                |                                       | quem               | até 30 { id?, papel, nome?, colaboradorId? }      |
// |                                |                                       | placas             | até 10 { lugar, postaEm }                         |
// |                                |                                       | guardaDias, som    | 1 a 365; true ou false; nulo = ninguém disse      |
// |                                |                                       | avisoDocumentoId   | uuid do documento; nulo = nenhum                  |
// | POST /cameras/acerto (com foto)| "Já virei", "Já tirei", "Já mudei",   | lojaId?, tipo      | uuid; os 5 acertos                                |
// |                                | "Já desliguei", "Já pus"              | alvo?              | a câmera, a pessoa ou o lugar da placa            |
// |                                |                                       | feitoEm, dias?     | dia; os dias que o diálogo mostrou (no gravador)  |
// | POST /cameras/conferi          | "Está tudo certo"                     | lojaId?, versao    |                                                   |

/** Folga larga sobre a maior loja: passar disso é engano ou abuso. */
export const MAX_CAMERAS = 60;
export const MAX_DE_QUEM_VE = 30;

const semRepetir = (chave: string) => (x: Record<string, unknown> | null) => x?.[chave] ?? {};

class DaLoja {
  @IsOptional()
  @IsUUID('loose', { message: 'lojaId: a loja vem pelo id dela.' })
  lojaId?: string;
}
class DaLojaComVersao extends DaLoja {
  @IsInt({ message: 'versao: a que veio com a loja.' })
  @Min(0, { message: 'versao: a que veio com a loja.' })
  versao!: number;
}

export class VerCamerasDto extends DaLoja {}
export class ConferiCamerasDto extends DaLojaComVersao {}

export class CameraDto {
  /** Sem ele, é uma câmera nova. */
  @IsOptional()
  @IsUUID('loose', { message: 'cameras: cada câmera vem pelo id dela.' })
  id?: string;

  @umDe('lugar', LUGARES)
  lugar!: Lugar;

  @IsOptional()
  @IsString({ message: 'nome: como a loja chama esta câmera.' })
  @Length(2, 40, { message: 'nome: de 2 a 40 letras.' })
  nome?: string | null;

  /** O que ela pega, em palavras. Nunca a imagem. */
  @IsOptional()
  @IsString({ message: 'mostra: o que ela pega.' })
  @Length(2, 80, { message: 'mostra: de 2 a 80 letras.' })
  mostra?: string | null;

  @IsBoolean({ message: 'pegaPorta: true ou false.' })
  pegaPorta!: boolean;
}

export class QuemVeDto {
  @IsOptional()
  @IsUUID('loose', { message: 'quem: cada pessoa vem pelo id da linha dela.' })
  id?: string;

  @umDe('papel', PAPEIS_DE_QUEM_VE)
  papel!: PapelDeQuemVe;

  /** De quem instalou e da empresa que vigia. O de quem trabalha aqui vem do cadastro. */
  @IsOptional()
  @IsString({ message: 'nome: o nome de quem vê.' })
  @Length(2, 60, { message: 'nome: de 2 a 60 letras.' })
  nome?: string | null;

  @IsOptional()
  @IsUUID('loose', { message: 'colaboradorId: a pessoa vem pelo id dela.' })
  colaboradorId?: string | null;
}

export class PlacaDto {
  @umDe('lugar', LUGARES_DA_PLACA)
  lugar!: LugarDaPlaca;

  @Validate(DiaDoCalendario)
  postaEm!: string;
}

export class MudarCamerasDto extends DaLojaComVersao {
  @IsBoolean({ message: 'tem: true ou false.' })
  tem!: boolean;

  @IsArray({ message: 'cameras: a lista das câmeras.' })
  @ArrayMaxSize(MAX_CAMERAS, { message: `cameras: até ${MAX_CAMERAS} por loja.` })
  @ArrayUnique(semRepetir('id'), { message: 'cameras: cada câmera uma vez só.' })
  @IsObject({ each: true, message: 'cameras: cada uma com o lugar e o que ela pega.' })
  @ValidateNested({ each: true })
  @Type(() => CameraDto)
  cameras!: CameraDto[];

  @IsArray({ message: 'quem: a lista de quem vê as imagens.' })
  @ArrayMaxSize(MAX_DE_QUEM_VE, { message: `quem: até ${MAX_DE_QUEM_VE} por loja.` })
  @ArrayUnique(semRepetir('id'), { message: 'quem: cada pessoa uma vez só.' })
  @ArrayUnique(semRepetir('colaboradorId'), { message: 'quem: cada pessoa uma vez só.' })
  @IsObject({ each: true, message: 'quem: cada um com o papel.' })
  @ValidateNested({ each: true })
  @Type(() => QuemVeDto)
  quem!: QuemVeDto[];

  @IsArray({ message: 'placas: a lista das placas.' })
  @ArrayMaxSize(LUGARES_DA_PLACA.length, { message: `placas: até ${LUGARES_DA_PLACA.length} por loja.` })
  @ArrayUnique((p: PlacaDto | null) => p?.lugar, { message: 'placas: cada lugar uma vez só.' })
  @IsObject({ each: true, message: 'placas: cada uma com o lugar e o dia.' })
  @ValidateNested({ each: true })
  @Type(() => PlacaDto)
  placas!: PlacaDto[];

  @ValidateIf((d: MudarCamerasDto) => d.guardaDias !== null)
  @IsInt({ message: 'guardaDias: um número de dias, ou nulo.' })
  @Min(1, { message: 'guardaDias: de 1 a 365.' })
  @Max(GUARDA_MAX, { message: 'guardaDias: de 1 a 365.' })
  guardaDias!: number | null;

  @ValidateIf((d: MudarCamerasDto) => d.som !== null)
  @IsBoolean({ message: 'som: true, false ou nulo.' })
  som!: boolean | null;

  @ValidateIf((d: MudarCamerasDto) => d.avisoDocumentoId !== null)
  @IsUUID('loose', { message: 'avisoDocumentoId: o documento vem pelo id dele, ou nulo.' })
  avisoDocumentoId!: string | null;
}

/** Vem num formulário, com a foto (opcional) no campo `arquivo`: ali todo campo chega como texto. */
export class AcertarCameraDto extends DaLoja {
  @umDe('tipo', TIPOS_DE_ACERTO)
  tipo!: TipoDeAcerto;

  @IsOptional()
  @IsString({ message: 'alvo: a câmera, a pessoa ou o lugar da placa.' })
  @Length(2, 40, { message: 'alvo: a câmera, a pessoa ou o lugar da placa.' })
  alvo?: string;

  @Validate(DiaDoCalendario)
  feitoEm!: string;

  @IsOptional()
  @Type(() => Number)
  @umDe('dias', GUARDAS_DO_COMBINADO)
  dias?: number;
}
