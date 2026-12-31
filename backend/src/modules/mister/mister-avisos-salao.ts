import { perfilPadrao, podeAcessar, type Permissoes } from '../../auth/permissoes';
import { regrasDoSalaoDisponivel } from '../../common/regras-do-salao';
import { ehDia } from '../../common/regras-escala';
import { treinoDaEquipeDisponivel } from '../../common/treino-da-equipe';
import { TIPOS_DE_AVISO_DO_SALAO, type TipoDeAvisoDoSalao } from '../regras-do-salao/avisos-do-salao';
import type { SalaoDaEmpresa } from '../treino-equipe/salao-para-avisar.service';
import { naHoraDeAvisar } from './mister-avisos-saude';
import type { Destino, Situacao } from './mister-avisos.regras';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// OS AVISOS DO SALÃO E DOS TREINOS (fase ST5; protótipo `mockups/regem-salao-e-treino.html`, "No celular" e "Ajustes"). As regras puras: o que há a dizer sai de
// `regras-do-salao/avisos-do-salao.ts`, sem IA, e quem entrega é a volta dos avisos.
//
//  • `salao_show`: na véspera do show, e 2 horas antes de abrir, o que falta. `salao_cobrancas`: as contas para conferir, toda segunda, ou todo dia, como a loja
//    escolheu. `salao_curso`: o curso da lei que vence, e a hora da escala sem ninguém com ele. `aula_esperando`: a aula pronta que ninguém leu. Todos ao presidente
//    e ao gerente da loja que abre Checklist & registros.
//  • `salao_som`: o vizinho que reclamou na noite passada. Só ao presidente.
//  • Cada marco fala uma vez, das 9h às 20h da loja; só as 2 horas antes de abrir não esperam. O que se resolve fecha calado.
//  • Nenhum é obrigatório: a lista de `mister-travas.ts` só cresce com o sim escrito do dono. O candidato é o `salao_show`: é o único em que a hora passa e não volta.
//    Se o dono disser que sim, é pôr `salao_show` naquela lista.

export const TIPOS_DO_SALAO = TIPOS_DE_AVISO_DO_SALAO;
export type TipoDoSalao = TipoDeAvisoDoSalao;
export const ehAvisoDoSalao = (t: unknown): t is TipoDoSalao => (TIPOS_DO_SALAO as readonly unknown[]).includes(t);
/** Cada um com a chave da área dele. */
export const avisoDoSalaoLigado = (tipo: TipoDoSalao): boolean => (tipo === 'aula_esperando' ? treinoDaEquipeDisponivel() : regrasDoSalaoDisponivel());
export const destinosDoSalao = (tipo: string): Destino[] => (tipo === 'salao_som' ? ['presidente'] : ['presidente', 'gerente']);

type Gravado = { tipo: string; dados?: any };
/** O perfil de agora, como a rota das telas pede. A loja, cada um confere por si. */
export const salaoPodeIrA = (a: Gravado, quem: { nivel: string | null | undefined; permissoes?: Permissoes | null }): boolean =>
  !ehAvisoDoSalao(a.tipo) || quem.nivel === 'presidente' || (quem.nivel === 'gerente' && a.tipo !== 'salao_som' && podeAcessar(quem.permissoes ?? perfilPadrao('gerente').permissoes, 'checklist'));

const DIA_MS = 86_400_000;
/** Tudo o que o salão e os treinos desta empresa têm a avisar agora. O aviso aberto que não sair daqui fecha. */
export function situacoesDoSalao(e: SalaoDaEmpresa, ligados: ReadonlySet<string>, vistos: readonly VistoDaEmpresa[], agora: Date, reabreDias: number): Situacao[] {
  return e.avisos.filter((a) => ligados.has(a.tipo)).flatMap((a) => {
    const [foi] = vistos
      .filter((v) => v.tenantId === e.tenantId && v.tipo === a.tipo && v.chave === a.marco)
      .sort((x, y) => Number(y.aberto) - Number(x.aberto) || Date.parse(y.abertoEm) - Date.parse(x.abertoEm));
    // O aberto se renova; o que fechou há pouco volta calado; o de antes não se repete.
    if (foi ? !foi.aberto && agora.getTime() - Date.parse(foi.abertoEm) >= reabreDias * DIA_MS : !a.podeAbrir || !(a.aQualquerHora || naHoraDeAvisar(agora, a.fuso))) return [];
    const dados = { marco: a.marco, semResposta: a.semResposta, semResolvido: true, ...(a.prazo ? { prazo: a.prazo } : {}) };
    return [{ tenantId: e.tenantId, unidadeId: a.lojaId, tipo: a.tipo, chave: a.marco, titulo: a.titulo, detalhe: a.detalhe, dados } satisfies Situacao];
  });
}
/** Vai sair mensagem? É quando vale a pena ler de novo antes. */
export const temAvisoNovoNoSalao = (situacoes: readonly Situacao[], vistos: readonly VistoDaEmpresa[]): boolean =>
  situacoes.some((s) => !vistos.some((v) => v.tenantId === s.tenantId && v.tipo === s.tipo && v.chave === s.chave));

// ─── No "Para você" ───────────────────────────────────────────────────────────────────

export const prazoDoAvisoDoSalao = (a: Gravado): string | null => (ehAvisoDoSalao(a.tipo) && ehDia(a.dados?.prazo) ? a.dados.prazo : null);
/** O que acontece se ninguém responder. `null` = o aviso não é daqui. */
export const semRespostaDoSalao = (a: Gravado): string | null =>
  !ehAvisoDoSalao(a.tipo) ? null : typeof a.dados?.semResposta === 'string' ? a.dados.semResposta : 'continua aberto até se resolver';
