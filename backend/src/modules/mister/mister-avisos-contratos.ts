import { ehDia } from '../../common/regras-escala';
import { TIPOS_DE_AVISO_DO_CONTRATO, type TipoDeAvisoDoContrato } from '../contratos-da-loja/avisos-do-contrato';
import type { AvisoParaMandar, ContratosDaEmpresa } from '../contratos-da-loja/contratos-para-avisar.service';
import { naHoraDeAvisar } from './mister-avisos-saude';
import type { Destino, Situacao } from './mister-avisos.regras';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// OS AVISOS DOS CONTRATOS DA LOJA (CX-11; protótipo `mockups/regem-caixa-e-contratos.html`, "No celular"). As regras puras: o que há a dizer sai de
// `contratos-da-loja/avisos-do-contrato.ts`, sem IA, e quem entrega é a volta dos avisos.
//
//  • `aluguel_prazo`: o prazo de pedir a renovação do aluguel e o contrato que acabou. Só ao presidente.
//  • `contrato_data`: a data dos outros contratos, o certificado, o boleto do reajuste e o recado sem resposta. Ao presidente e, no que é da loja dele e
//    não tem valor (a internet, o que é emprestado, os serviços), ao gerente.
//  • Cada marco fala uma vez, das 9h às 20h da loja do contrato. O que se resolve fecha calado.
//  • Nenhum é obrigatório: a lista de `mister-travas.ts` só cresce com o sim escrito do dono. O candidato é o `aluguel_prazo`: passado o prazo da lei, o
//    direito de renovar pode ter passado. Se o dono disser que sim, é pôr `aluguel_prazo` naquela lista.

export const TIPOS_DOS_CONTRATOS = TIPOS_DE_AVISO_DO_CONTRATO;
export type TipoDosContratos = TipoDeAvisoDoContrato;
export const ehAvisoDoContrato = (t: unknown): t is TipoDosContratos => (TIPOS_DOS_CONTRATOS as readonly unknown[]).includes(t);
export const destinosDoContrato = (tipo: string): Destino[] => (tipo === 'contrato_data' ? ['presidente', 'gerente'] : ['presidente']);

type Gravado = { tipo: string; dados?: any };
/** CX-13: o aluguel, o seguro, a marca, a exclusividade e a segurança da porta são só do presidente, com o nível de agora. */
export const contratoPodeIrA = (a: Gravado, nivel: string | null | undefined): boolean =>
  !ehAvisoDoContrato(a.tipo) || nivel === 'presidente' || (nivel === 'gerente' && a.tipo === 'contrato_data' && a.dados?.soPresidente === false);

const DIA_MS = 86_400_000;
export const chaveDoContrato = (a: Pick<AvisoParaMandar, 'contratoId' | 'marco'>): string => `${a.contratoId}:${a.marco}`;

/** Tudo o que os contratos desta empresa têm a avisar agora. O aviso aberto que não sair daqui fecha. */
export function situacoesDosContratos(e: ContratosDaEmpresa, ligados: ReadonlySet<string>, vistos: readonly VistoDaEmpresa[], agora: Date, reabreDias: number): Situacao[] {
  return e.avisos.filter((a) => ligados.has(a.tipo)).flatMap((a) => {
    const chave = chaveDoContrato(a);
    const [foi] = vistos
      .filter((v) => v.tenantId === e.tenantId && v.tipo === a.tipo && v.chave === chave)
      .sort((x, y) => Number(y.aberto) - Number(x.aberto) || Date.parse(y.abertoEm) - Date.parse(x.abertoEm));
    // O aberto se renova; o que fechou há pouco volta calado; o de antes não se repete.
    if (foi ? !foi.aberto && agora.getTime() - Date.parse(foi.abertoEm) >= reabreDias * DIA_MS : !naHoraDeAvisar(agora, a.fuso)) return [];
    const dados = { marco: a.marco, contratoId: a.contratoId, soPresidente: a.soPresidente, semResposta: a.semResposta, semResolvido: true, ...(a.prazo ? { prazo: a.prazo } : {}) };
    return [{ tenantId: e.tenantId, unidadeId: a.lojaId, tipo: a.tipo, chave, titulo: a.titulo, detalhe: a.detalhe, dados } satisfies Situacao];
  });
}

/** Vai sair mensagem? É quando vale a pena ler os contratos de novo antes. */
export const temContratoNovo = (situacoes: readonly Situacao[], vistos: readonly VistoDaEmpresa[]): boolean =>
  situacoes.some((s) => !vistos.some((v) => v.tenantId === s.tenantId && v.tipo === s.tipo && v.chave === s.chave));

// ─── O papel de Vencimentos que já é um contrato ───────────────────────────────────────────────────

/** De quais papéis quem fala é o contrato: por eles, o aviso de Vencimentos se cala. */
export type FalamPeloContrato = ReadonlySet<string>;
/**
 * O aluguel e o seguro com a data conferida avisam por aqui: sem isto, a mesma data sairia duas vezes. A última parcela do seguro continua por lá, que
 * aqui não tem aviso.
 */
export const semOsDoContrato = (situacoes: readonly Situacao[], falam: FalamPeloContrato): Situacao[] =>
  falam.size ? situacoes.filter((s) => { const d = s.dados as any; return !(typeof d?.papelId === 'string' && falam.has(d.papelId)) || s.chave.includes(':parcela:'); }) : [...situacoes];

// ─── No "Para você" ───────────────────────────────────────────────────────────────────

export const prazoDoAvisoDoContrato = (a: Gravado): string | null => (ehAvisoDoContrato(a.tipo) && ehDia(a.dados?.prazo) ? a.dados.prazo : null);
/** O que acontece se ninguém responder. `null` = o aviso não é de um contrato. */
export const semRespostaDoContrato = (a: Gravado): string | null =>
  !ehAvisoDoContrato(a.tipo) ? null : typeof a.dados?.semResposta === 'string' ? a.dados.semResposta : 'continua aberto até se resolver';
