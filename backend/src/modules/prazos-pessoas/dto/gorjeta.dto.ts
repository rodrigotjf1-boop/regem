import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { FORMAS_DE_DIVIDIR, type FormaDeDividir } from '../gorjeta/conta-da-gorjeta';
import type { FuncaoNaGorjeta } from '../gorjeta/mes-da-gorjeta';
import { ORIGENS_DA_REGRA, PONTOS, type OrigemDaRegra } from '../gorjeta/regras-da-gorjeta';
import { UUID } from '../prazos-pessoas.comum';
import { DoToque, invalido, LETRAS_DO_RECADO, lista, VERSAO } from './prazos-pessoas.dto';

// AS PORTAS DA GORJETA (fase D4) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, que recusa o campo de fora
// (`lerPelaPorta`). Quem manda cada campo é a tela Pessoas › Prazos e sindicato › Gorjeta e, no fechamento, também o Mister.
//
// | Rota (sob /prazos-pessoas/gorjeta) | Quem manda                       | Campo       | Regra                                              |
// |------------------------------------|----------------------------------|-------------|----------------------------------------------------|
// | GET  / (consulta)                  | a parte "Gorjeta"                | mes?        | AAAA-MM, do mês em curso a 12 para trás            |
// |                                    |                                  | loja?       | uuid                                               |
// |                                    |                                  | fora?       | ids separados por vírgula: quem ficou de fora      |
// | GET  /regra (consulta)             | "Dizer a regra" e "Mudar a regra" | loja       | uuid                                               |
// | POST /regra                        | "Confirmar a regra"              | loja        | uuid                                               |
// |                                    |                                  | forma       | horas, igual ou nenhuma                            |
// |                                    |                                  | origem      | convencao, acordo ou contrato; nulo só com nenhuma |
// |                                    |                                  | retem       | inteiro, de 0 a 20 (o teto da loja o serviço confere) |
// |                                    |                                  | funcoes     | até 200 { id, entra, pontos: 1 a 100 ou nulo }     |
// | POST /conferi                      | "Conferi as horas e os pontos"   | loja, mes   | uuid e AAAA-MM                                     |
// | POST /fechar                       | "Fechar com o PIN"               | loja, mes   | uuid e AAAA-MM                                     |
// |                                    |                                  | fora        | até 200 uuids: quem ficou de fora                  |
// |                                    |                                  | pin         | o PIN de aprovação                                 |
// | POST /:id/mandar                   | "Mandar a planilha"              | pin         | o PIN de aprovação                                 |
// | (as quatro de cima)                |                                  | versao      | a que a tela mostrou                               |
// | POST /:id/reabrir                  | "Reabrir o mês"                  | motivo      | até 300 letras                                     |
// | POST /:id/folha                    | "Foi" e "Ainda não"              | foi         | sim ou não                                         |
// | GET  /planilha (consulta)          | "Baixar a planilha"              | loja, mes   | uuid e AAAA-MM                                     |
// |                                    |                                  | fora?       | como no mês: só antes de fechar                    |
// | GET  /recado (consulta)            | "Perguntar à contabilidade"      | assunto     | regra ou folha                                     |
// |                                    |                                  | loja        | uuid                                               |
// |                                    |                                  | mes?        | AAAA-MM: só no da folha                            |
// | POST /recado                       | "Mandar"                         | texto       | a mensagem, até 1.000 letras                       |
// |                                    |                                  | pin, versao | como nas outras                                    |
// | (todo POST)                        |                                  | pedido      | uuid novo a cada toque                             |

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const Mes = (): PropertyDecorator => Matches(MES, { message: 'mes: um mês, no formato AAAA-MM.' });
const Loja = (): PropertyDecorator => IsUUID('loose', { message: 'loja: a loja vem pelo id dela.' });
const Pin = (): PropertyDecorator => (alvo, campo) => {
  IsString({ message: 'pin: o seu PIN de aprovação.' })(alvo, campo);
  MaxLength(20, { message: 'pin: o seu PIN de aprovação.' })(alvo, campo);
};
const Pedido = (): PropertyDecorator => IsUUID('loose', { message: 'pedido: um código novo a cada toque.' });

export const MAX_FUNCOES = 200;
const MAX_DE_FORA = 200;
export const LETRAS_DO_MOTIVO = 300;

// ─── O mês ─────────────────────────────────────────────────────────────

class QuemFicouDeFora {
  /** Numa consulta, a lista chega num texto só. */
  @IsOptional()
  @IsString({ message: 'fora: quem ficou de fora, pelos ids.' })
  @MaxLength(37 * MAX_DE_FORA, { message: `fora: até ${MAX_DE_FORA} pessoas.` })
  fora?: string;
}
export class GorjetaDoMesDto extends QuemFicouDeFora {
  @IsOptional()
  @Mes()
  mes?: string;

  @IsOptional()
  @Loja()
  loja?: string;
}

/** Os ids da consulta. O que não é id é recusado, e não ignorado. */
export function idsDeFora(v: string | undefined): string[] {
  const ids = (v ?? '').split(',').filter(Boolean).map((x) => x.toLowerCase());
  if (ids.some((x) => !UUID.test(x))) throw invalido('fora: quem ficou de fora, pelos ids.');
  return [...new Set(ids)];
}

export class PlanilhaDaGorjetaDto extends QuemFicouDeFora {
  @Loja()
  loja!: string;

  @Mes()
  mes!: string;
}

class DaLojaNoMes extends DoToque {
  @Loja()
  loja!: string;

  @Mes()
  mes!: string;
}
export class ConferiDto extends DaLojaNoMes {}

export class FecharDto extends DaLojaNoMes {
  @IsArray({ message: 'fora: a lista de quem ficou de fora, ou vazia.' })
  @ArrayMaxSize(MAX_DE_FORA, { message: `fora: até ${MAX_DE_FORA} pessoas.` })
  @ArrayUnique({ message: 'fora: a mesma pessoa veio duas vezes.' })
  @IsUUID('loose', { each: true, message: 'fora: cada pessoa vem pelo id dela.' })
  fora!: string[];

  @Pin()
  pin!: string;
}

export class ReabrirDto {
  @IsString({ message: 'motivo: por que reabrir.' })
  @MaxLength(LETRAS_DO_MOTIVO, { message: `motivo: até ${LETRAS_DO_MOTIVO} letras.` })
  motivo!: string;

  @Pedido()
  pedido!: string;
}

export class FolhaDto {
  @IsBoolean({ message: 'foi: sim ou não.' })
  foi!: boolean;

  @Pedido()
  pedido!: string;
}

export class MandarPlanilhaDto extends DoToque {
  @Pin()
  pin!: string;
}

// ─── A regra ────────────────────────────────────────────────────────────

export class LojaDaRegraDto {
  @Loja()
  loja!: string;
}

const FORMAS = [...FORMAS_DE_DIVIDIR, 'nenhuma'] as const;

export class ConfirmarRegraDto extends DoToque {
  @Loja()
  loja!: string;

  @IsIn(lista(FORMAS), { message: `forma: uma destas: ${FORMAS.join(', ')}.` })
  forma!: FormaDeDividir | 'nenhuma';

  @ValidateIf((o: ConfirmarRegraDto) => o.origem !== null)
  @IsIn(lista(ORIGENS_DA_REGRA), { message: `origem: uma destas: ${ORIGENS_DA_REGRA.join(', ')}, ou nulo sem a regra.` })
  origem!: OrigemDaRegra | null;

  @IsInt({ message: 'retem: quanto fica na loja, em %, sem vírgula.' })
  @Min(0, { message: 'retem: quanto fica na loja, em %, de 0 a 20.' })
  @Max(100, { message: 'retem: quanto fica na loja, em %, de 0 a 20.' })
  retem!: number;

  /** Cada uma é conferida por `lerFuncoesDitas`, que diz qual campo não cabe. */
  @IsArray({ message: 'funcoes: as funções da loja.' })
  @ArrayMaxSize(MAX_FUNCOES, { message: `funcoes: até ${MAX_FUNCOES}.` })
  funcoes!: unknown[];
}

export interface FuncaoDita extends FuncaoNaGorjeta {
  id: string;
}
export function lerFuncoesDitas(funcoes: readonly unknown[]): FuncaoDita[] {
  const lidas = funcoes.map((v): FuncaoDita => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalido('funcoes: cada uma é um objeto.');
    const x = v as Record<string, unknown>;
    const fora = Object.keys(x).filter((k) => !['id', 'entra', 'pontos'].includes(k));
    if (fora.length) throw invalido(`funcoes: campo que não existe aqui: ${fora.join(', ').slice(0, 80)}.`);
    if (typeof x.id !== 'string' || !UUID.test(x.id)) throw invalido('funcoes: cada uma vem pelo id dela.');
    if (typeof x.entra !== 'boolean') throw invalido('entra: sim ou não.');
    if (x.pontos !== null && !(Number.isInteger(x.pontos) && (x.pontos as number) >= PONTOS.min && (x.pontos as number) <= PONTOS.max))
      throw invalido(`pontos: um número inteiro, de ${PONTOS.min} a ${PONTOS.max}.`);
    return { id: x.id.toLowerCase(), entra: x.entra, pontos: x.pontos as number | null };
  });
  if (new Set(lidas.map((x) => x.id)).size !== lidas.length) throw invalido('funcoes: a mesma função veio duas vezes.');
  return lidas;
}

// ─── O recado à contabilidade ─────────────────────────────────────────────────

export const ASSUNTOS_DA_GORJETA = ['regra', 'folha'] as const;
export type AssuntoDaGorjeta = (typeof ASSUNTOS_DA_GORJETA)[number];

export class RecadoDaGorjetaDto {
  @IsIn(lista(ASSUNTOS_DA_GORJETA), { message: `assunto: um destes: ${ASSUNTOS_DA_GORJETA.join(', ')}.` })
  assunto!: AssuntoDaGorjeta;

  @Loja()
  loja!: string;

  /** O da folha é de um mês fechado. A pergunta da regra não é de mês nenhum. */
  @ValidateIf((o: RecadoDaGorjetaDto) => o.assunto === 'folha' || o.mes !== undefined)
  @Mes()
  mes?: string;
}

export class MandarRecadoDaGorjetaDto extends RecadoDaGorjetaDto {
  @IsString({ message: 'texto: a mensagem.' })
  @MaxLength(LETRAS_DO_RECADO, { message: `texto: a mensagem tem até ${LETRAS_DO_RECADO.toLocaleString('pt-BR')} letras.` })
  texto!: string;

  @Pin()
  pin!: string;

  @Matches(VERSAO, { message: 'versao: a que a tela mostrou.' })
  versao!: string;

  @Pedido()
  pedido!: string;
}
