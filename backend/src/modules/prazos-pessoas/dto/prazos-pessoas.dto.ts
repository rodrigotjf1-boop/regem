import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional } from 'class-validator';
import { ehDia } from '../../../common/regras-escala';
import { recusa, UUID } from '../prazos-pessoas.comum';
import type { Contrato } from '../linhas-dos-prazos';

// AS PORTAS DOS PRAZOS DAS PESSOAS (fase D1) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe, que recusa o campo
// de fora (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`): 400 com o nome, nada lido nem gravado. Quem manda cada campo é a tela Pessoas ›
// Prazos e sindicato (fase D2), pelo protótipo `mockups/regem-prazos-das-pessoas.html`.
//
// | Rota (sob /prazos-pessoas)           | Quem manda                          | Campo         | Regra                                     |
// |--------------------------------------|-------------------------------------|---------------|-------------------------------------------|
// | POST /dados                          | "Gravar os que preenchi"            | origem?       | informado ou planilha                     |
// |                                      |                                     | pessoas       | 1 a 500 { id, versao, e o que preencheu } |
// |                                      |                                     |  .admissao?   | AAAA-MM-DD, ou nulo (tirar)               |
// |                                      |                                     |  .contrato?   | clt, experiencia, intermitente, ou nulo   |
// |                                      |                                     |  .salarioCentavos? | inteiro, até R$ 100.000, ou nulo (só o presidente) |
// |                                      |                                     |  .ultimasFerias? | o primeiro dia delas, ou nulo          |
// |                                      |                                     |  .nuncaTirou? | sim ou não                                |

const lista = (l: readonly string[]) => l as unknown as string[];
const invalido = (message: string) => recusa(message, 'CORPO_INVALIDO');
const VERSAO = /^[0-9a-f]{24}$/;

// ─── Os dados de cada pessoa ──────────────────────────────────────────────────────

export const MAX_PESSOAS = 500;
export const CONTRATOS: readonly Contrato[] = ['clt', 'experiencia', 'intermitente'];
export const SALARIO_MAXIMO = 10_000_000;

export class GravarDadosDto {
  @IsOptional()
  @IsIn(['informado', 'planilha'], { message: 'origem: informado ou planilha.' })
  origem?: 'informado' | 'planilha';

  @IsArray({ message: 'pessoas: a lista de quem você preencheu.' })
  @ArrayMinSize(1, { message: 'pessoas: preencha ao menos uma.' })
  @ArrayMaxSize(MAX_PESSOAS, { message: `pessoas: até ${MAX_PESSOAS} de uma vez.` })
  pessoas!: unknown[];
}

/** O que a pessoa preencheu: o que não veio fica como está, e o nulo tira o que havia. */
export interface DadosDitos {
  id: string;
  versao: string;
  admissao?: string | null;
  contrato?: Contrato | null;
  salarioCentavos?: number | null;
  ultimasFerias?: string | null;
  nuncaTirou?: boolean;
}

/** Um objeto só com estes campos: o de fora volta com o nome, como na classe. */
function objetoCom(v: unknown, onde: string, campos: readonly string[]): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalido(`${onde}: cada um é um objeto.`);
  const fora = Object.keys(v).filter((k) => !campos.includes(k));
  if (fora.length) throw invalido(`${onde}: campo que não existe aqui: ${fora.join(', ').slice(0, 80)}.`);
  return v as Record<string, unknown>;
}

const CAMPOS_DOS_DADOS = ['admissao', 'contrato', 'salarioCentavos', 'ultimasFerias', 'nuncaTirou'] as const;
export function lerDadosDitos(pessoas: readonly unknown[]): DadosDitos[] {
  const lidas = pessoas.map((v): DadosDitos => {
    const x = objetoCom(v, 'pessoas', ['id', 'versao', ...CAMPOS_DOS_DADOS]);
    if (typeof x.id !== 'string' || !UUID.test(x.id)) throw invalido('pessoas: cada uma vem pelo id dela.');
    if (typeof x.versao !== 'string' || !VERSAO.test(x.versao)) throw invalido('pessoas: a versão é a que a tela mostrou.');
    if (!CAMPOS_DOS_DADOS.some((c) => x[c] !== undefined)) throw invalido('pessoas: preencha ao menos um dado de cada uma.');
    for (const c of ['admissao', 'ultimasFerias'] as const)
      if (x[c] !== undefined && x[c] !== null && !(typeof x[c] === 'string' && ehDia(x[c]))) throw invalido(`${c}: um dia que existe, no formato AAAA-MM-DD.`);
    if (x.contrato !== undefined && x.contrato !== null && !lista(CONTRATOS).includes(x.contrato as string)) throw invalido(`contrato: um destes: ${CONTRATOS.join(', ')}.`);
    const s = x.salarioCentavos;
    if (s !== undefined && s !== null && !(Number.isInteger(s) && (s as number) >= 1 && (s as number) <= SALARIO_MAXIMO))
      throw invalido('salarioCentavos: o salário do mês em centavos, sem vírgula, até R$ 100.000,00.');
    if (x.nuncaTirou !== undefined && typeof x.nuncaTirou !== 'boolean') throw invalido('nuncaTirou: sim ou não.');
    if (x.nuncaTirou === true && x.ultimasFerias) throw invalido('ultimasFerias: ou o dia das últimas férias, ou "ainda não tirou".');
    return x as unknown as DadosDitos;
  });
  if (new Set(lidas.map((x) => x.id.toLowerCase())).size !== lidas.length) throw invalido('pessoas: a mesma pessoa veio duas vezes.');
  return lidas.map((x) => ({ ...x, id: x.id.toLowerCase() }));
}
