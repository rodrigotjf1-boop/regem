import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { MOTIVO_TEXTO_MAX, MOTIVOS, type MotivoDaPausa } from '../../../common/pausa-do-canal';
import { APLICATIVOS } from '../achado';
import { APPS_DE_ENTREGA, type AppDeEntrega } from '../perceber';

// AS PORTAS DE "ARRUMAR NOS APLICATIVOS": o corpo chega cru e é conferido pela classe, que recusa o campo de fora (`lerPelaPorta`,
// `convocacao/dto/oferta.dto.ts`): 400 com o nome, nada lido nem gravado (V100 e V158). Quem manda cada campo é o protótipo
// `mockups/regem-lojas-nos-aplicativos.html`. Dinheiro é centavo inteiro; `ids` são os achados de uma linha da tela, um por aplicativo.
//
// | Rota (sob /lojas-nos-aplicativos) | Quem manda                              | Campo        | Regra                                             |
// |-----------------------------------|-----------------------------------------|--------------|---------------------------------------------------|
// | POST /arrumar                     | Abrir, Pausar, Religar, Tirar da TV     | ids          | 1 a 4, da mesma linha                             |
// | POST /acompanhar                  | a tela, enquanto o aplicativo responde  | ids          | 1 a 4, da mesma linha                             |
// | POST /acertar                     | "Acertar o preço na 99"                 | id, de, para | o preço de lá e o do cadastro, como a tela os deu |
// |                                   |                                         | pin?         | o de aprovação; sem ele, a tela abre o campo      |
// | POST /foto                        | "Pôr a foto"                            | ids, pin?    | como em /acertar                                  |
// |                                   |                                         | temFoto      | se o produto já tinha foto quando a tela abriu    |
// |                                   |                                         | imagemRef?   | a foto que acabou de subir; sem ela, a do produto |
// |                                   |                                         | quadrada?    | a cópia quadrada para o iFood, em data-URI        |
// | POST /de-proposito                | "É de propósito?" e "Deixar pausado"    | ids, prazo   | hoje, 30dias ou sempre                            |
// | POST /pedir                       | "Pedir ao presidente", do gerente       | ids          | 1 a 4, da mesma linha                             |
// | POST /voltar-a-avisar             | "Voltar a avisar"                       | ids          | 1 a 4, da mesma linha                             |
// | POST /hoje-nao-abre               | "A loja não abre hoje?"                 | id, quando   | hoje, ate_eu_dizer ou nunca                       |
// |                                   |                                         | pin?         | só em "nunca", que muda o horário da loja         |
// | POST /ja-mudei                    | "Já mudei", depois do Portal            | id, em       | o dia em que a pessoa mudou, AAAA-MM-DD           |
// | POST /pausar-loja                 | "Pausar a loja inteira"                 | aplicativos  | ifood e 99food, um ou os dois                     |
// |                                   |                                         | motivo, motivoTexto? | os do "⏸ Pausar" do Painel do Delivery    |
// |                                   |                                         | tempo        | 30min ou ate_fechar                               |
// |                                   |                                         | pin?         | o de aprovação                                    |
// | POST /reabrir-loja                | "Reabrir agora"                         | aplicativo   | ifood ou 99food                                   |
// | PUT  /ajustes                     | Mister › Avisos e relatórios            | só o que mudou | cada campo abaixo                               |

const lista = (l: readonly unknown[]) => l as unknown[];
const MAX_CENTAVOS = 99_999_999;
const OS_IDS = { message: 'ids: os que a tela mostrou.' };
const O_PIN = { message: 'pin: o PIN de aprovação.' };

export class IdsDto {
  @IsArray(OS_IDS)
  @ArrayMinSize(1, OS_IDS)
  @ArrayMaxSize(APLICATIVOS.length, { message: `ids: até ${APLICATIVOS.length}, os da mesma linha.` })
  @ArrayUnique({ message: 'ids: cada um uma vez.' })
  @IsUUID('loose', { each: true, ...OS_IDS })
  ids!: string[];
}

export class AcertarDto {
  @IsUUID('loose', { message: 'id: o que a tela mostrou.' })
  id!: string;

  @IsInt({ message: 'de: o preço de lá que a tela mostrou, em centavos.' })
  @Min(0, { message: 'de: o preço de lá que a tela mostrou, em centavos.' })
  @Max(MAX_CENTAVOS, { message: 'de: o preço de lá que a tela mostrou, em centavos.' })
  de!: number;

  @IsInt({ message: 'para: o preço do cadastro que a tela mostrou, em centavos.' })
  @Min(1, { message: 'para: o preço do cadastro que a tela mostrou, em centavos.' })
  @Max(MAX_CENTAVOS, { message: 'para: o preço do cadastro que a tela mostrou, em centavos.' })
  para!: number;

  @IsOptional()
  @IsString(O_PIN)
  @MaxLength(12, O_PIN)
  pin?: string;
}

const A_FOTO = (campo: string) => ({ message: `${campo}: a foto que acabou de subir.` });
/** A tela corta em 800 px de lado: passa longe disto. O corpo inteiro de um pedido vai até 10 MB. */
const LIMITE_DA_QUADRADA = 8_000_000;
const A_QUADRADA = { message: 'quadrada: a cópia quadrada da foto, em JPG ou PNG.' };
export class FotoDto extends IdsDto {
  @IsBoolean({ message: 'temFoto: se o produto já tinha foto quando a tela abriu.' })
  temFoto!: boolean;

  @IsOptional()
  @IsString(A_FOTO('imagemRef'))
  @MaxLength(1000, A_FOTO('imagemRef'))
  imagemRef?: string;

  @IsOptional()
  @IsString(A_QUADRADA)
  @MaxLength(LIMITE_DA_QUADRADA, A_QUADRADA)
  @Matches(/^data:image\/(jpeg|png);base64,/, A_QUADRADA)
  quadrada?: string;

  @IsOptional()
  @IsString(O_PIN)
  @MaxLength(12, O_PIN)
  pin?: string;
}

export const PRAZOS = ['hoje', '30dias', 'sempre'] as const;
export class DePropositoDto extends IdsDto {
  @IsIn(lista(PRAZOS), { message: `prazo: ${PRAZOS.join(', ')}.` })
  prazo!: (typeof PRAZOS)[number];
}

export const QUANDO_NAO_ABRE = ['hoje', 'ate_eu_dizer', 'nunca'] as const;
export class HojeNaoAbreDto {
  @IsUUID('loose', { message: 'id: o que a tela mostrou.' })
  id!: string;

  @IsIn(lista(QUANDO_NAO_ABRE), { message: `quando: ${QUANDO_NAO_ABRE.join(', ')}.` })
  quando!: (typeof QUANDO_NAO_ABRE)[number];

  @IsOptional()
  @IsString(O_PIN)
  @MaxLength(12, O_PIN)
  pin?: string;
}

export class JaMudeiDto {
  @IsUUID('loose', { message: 'id: o que a tela mostrou.' })
  id!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'em: o dia em que você mudou, AAAA-MM-DD.' })
  em!: string;
}

export const TEMPOS_DA_PAUSA = ['30min', 'ate_fechar'] as const;
export class PausarLojaDto {
  @IsArray({ message: 'aplicativos: o iFood, a 99 ou os dois.' })
  @ArrayMinSize(1, { message: 'aplicativos: ao menos um.' })
  @ArrayUnique({ message: 'aplicativos: cada um uma vez.' })
  @IsIn(lista(APPS_DE_ENTREGA), { each: true, message: `aplicativos: ${APPS_DE_ENTREGA.join(' ou ')}.` })
  aplicativos!: AppDeEntrega[];

  @IsIn(lista(MOTIVOS), { message: 'motivo: um dos que a tela mostrou.' })
  motivo!: MotivoDaPausa;

  @IsOptional()
  @IsString({ message: 'motivoTexto: o motivo que você escreveu.' })
  @MaxLength(MOTIVO_TEXTO_MAX, { message: `motivoTexto: até ${MOTIVO_TEXTO_MAX} letras.` })
  motivoTexto?: string;

  @IsIn(lista(TEMPOS_DA_PAUSA), { message: `tempo: ${TEMPOS_DA_PAUSA.join(' ou ')}.` })
  tempo!: (typeof TEMPOS_DA_PAUSA)[number];

  @IsOptional()
  @IsString(O_PIN)
  @MaxLength(12, O_PIN)
  pin?: string;
}

export class ReabrirLojaDto {
  @IsIn(lista(APPS_DE_ENTREGA), { message: `aplicativo: ${APPS_DE_ENTREGA.join(' ou ')}.` })
  aplicativo!: AppDeEntrega;
}

export const LIMITES_DO_PRECO = [0, 100, 200] as const;
/** Zero é "Não avisar": um ajuste que chega vazio é um que não mudou (V16). */
export const VENDAS_DA_FOTO = [30, 60, 0] as const;
/** Os cancelamentos para contestar: de que valor em diante avisar, e quantos dias antes do prazo. */
export const CONTESTAR_DE = [0, 3000, 5000] as const;
export const CONTESTAR_LEMBRAR = [1, 2, 3] as const;
const LIGADO = (campo: string) => ({ message: `${campo}: ligado ou desligado.` });

export class AjustesDosAplicativosDto {
  @IsOptional()
  @IsBoolean(LIGADO('lojaFechada'))
  lojaFechada?: boolean;

  @IsOptional()
  @IsBoolean(LIGADO('semEstoque'))
  semEstoque?: boolean;

  @IsOptional()
  @IsBoolean(LIGADO('voltou'))
  voltou?: boolean;

  @IsOptional()
  @IsIn(lista(LIMITES_DO_PRECO), { message: 'limitePreco: 0, 100 ou 200 centavos.' })
  limitePreco?: (typeof LIMITES_DO_PRECO)[number];

  @IsOptional()
  @IsBoolean(LIGADO('horario'))
  horario?: boolean;

  @IsOptional()
  @IsIn(lista(VENDAS_DA_FOTO), { message: 'fotoVende: 30, 60 ou 0, que é não avisar.' })
  fotoVende?: (typeof VENDAS_DA_FOTO)[number];

  @IsOptional()
  @IsIn(lista(CONTESTAR_DE), { message: 'contestarDe: 0, 3000 ou 5000 centavos.' })
  contestarDe?: (typeof CONTESTAR_DE)[number];

  @IsOptional()
  @IsIn(lista(CONTESTAR_LEMBRAR), { message: 'contestarLembrar: 1, 2 ou 3 dias antes do prazo.' })
  contestarLembrar?: (typeof CONTESTAR_LEMBRAR)[number];

  @IsOptional()
  @IsBoolean(LIGADO('contestarAcordo'))
  contestarAcordo?: boolean;
}
