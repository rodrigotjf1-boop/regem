import type { AvisoPeloMister, AvisosDaEmpresa, BotaoDoAviso } from '../../../common/pelo-mister';
import { ehDia } from '../../../common/regras-escala';
import { comoEsta } from '../mister-avisos-fiscal';
import { naHoraDeAvisar } from '../mister-avisos-saude';
import type { Situacao } from '../mister-avisos.regras';
import type { VistoDaEmpresa } from '../mister-fiscal-avisos.service';
import { ehAvisoDaPeca, lugarDoAviso, type TipoDasPecas } from './pecas';

// OS AVISOS DAS PEÇAS — as regras puras. O que há a dizer, e o que cada botão faz, sai da área, sem IA; quem entrega é a volta dos avisos.
//
//  • Cada marco fala uma vez. O aviso aberto fica como foi mandado até se resolver: o botão de uma mensagem faz o que ela mostrou (V125), e a
//    situação que mudou se diz na hora do toque.
//  • Das 9h às 20h da loja, menos o que tem hora própria. O horário de ficar quieto de cada pessoa vale para todos.
//  • Nenhum é obrigatório: a lista de `mister-travas.ts` só cresce com o sim escrito do dono.

type Gravado = { tipo: string; dados?: any };
const DIA_MS = 86_400_000;

/** Tudo o que as peças desta empresa têm a avisar agora. O aviso aberto que não sair daqui fecha. */
export function situacoesDasPecas(e: AvisosDaEmpresa, ligados: ReadonlySet<string>, vistos: readonly VistoDaEmpresa[], agora: Date, reabreDias: number): Situacao[] {
  return e.avisos.filter((a) => ehAvisoDaPeca(a.tipo) && ligados.has(a.tipo)).flatMap((a) => {
    const [foi] = vistos
      .filter((v) => v.tenantId === e.tenantId && v.tipo === a.tipo && v.chave === a.marco)
      .sort((x, y) => Number(y.aberto) - Number(x.aberto) || Date.parse(y.abertoEm) - Date.parse(x.abertoEm));
    // O aberto se renova como está; o que fechou há pouco volta calado, como foi dito; o de antes não se repete.
    if (foi) return foi.aberto || agora.getTime() - Date.parse(foi.abertoEm) < reabreDias * DIA_MS ? [comoEsta(e.tenantId, foi)] : [];
    return a.podeAbrir && (a.aQualquerHora || naHoraDeAvisar(agora, a.fuso)) ? [novo(e.tenantId, a)] : [];
  });
}
const novo = (tenantId: string, a: AvisoPeloMister): Situacao => ({
  tenantId, unidadeId: a.lojaId, tipo: a.tipo as TipoDasPecas, chave: a.marco, titulo: a.titulo, detalhe: a.detalhe,
  dados: { marco: a.marco, semResposta: a.semResposta, semResolvido: true, ...(a.prazo ? { prazo: a.prazo } : {}), ...(a.soPresidente ? { soPresidente: true } : {}), botoes: a.botoes },
});
/** Vai sair mensagem? É quando vale a pena ler de novo antes. */
export const temAvisoNovo = (situacoes: readonly Situacao[], vistos: readonly VistoDaEmpresa[]): boolean =>
  situacoes.some((s) => !vistos.some((v) => v.tenantId === s.tenantId && v.tipo === s.tipo && v.chave === s.chave));

// ─── Os botões ───────────────────────────────────────────────────────────────

export const PREFIXO_DAS_PECAS = 'peca:';
type Botao = { id: string; titulo: string };
const botoesGravados = (a: Gravado): BotaoDoAviso[] => (Array.isArray(a.dados?.botoes) ? a.dados.botoes : []);
/** `f` faz, `t` abre a tela (a do Regem ou a do outro sistema), `r` só responde: o que só responde não tem serventia fora da conversa. */
const letra = (b: BotaoDoAviso): 'f' | 't' | 'r' => ('faz' in b ? 'f' : 'rota' in b || 'fora' in b ? 't' : 'r');
export const botoesDaPecaNoAviso = (a: Gravado & { id: string }): Botao[] =>
  ehAvisoDaPeca(a.tipo) ? botoesGravados(a).slice(0, 3).map((b, i) => ({ id: `${PREFIXO_DAS_PECAS}${letra(b)}:${i}:${a.id}`, titulo: b.titulo })) : [];
const DO_BOTAO = /^peca:([ftr]):([0-2]):([0-9a-f-]{36})$/i;
export const soDaConversaNasPecas = (id: string): boolean => DO_BOTAO.exec(id)?.[1] === 'r';
export function lerBotaoDaPeca(id: string): { aviso: string; qual: number } | null {
  const m = DO_BOTAO.exec(id);
  return m ? { aviso: m[3], qual: Number(m[2]) } : null;
}
export const botaoGravado = (a: Gravado, qual: number): BotaoDoAviso | null => botoesGravados(a)[qual] ?? null;

/** Pela conexão por QR Code não há botão: a mensagem diz onde se faz. */
export const pecaPelaConexao = <B extends { id: string }>(a: Gravado, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } =>
  semJanela && ehAvisoDaPeca(a.tipo) && m.botoes.length ? { texto: `${m.texto}\n\nEstá em ${lugarDoAviso(a.tipo).onde}, e em Mister › Para você.`, botoes: [] } : m;

// ─── No "Para você" ──────────────────────────────────────────────────────────

export const prazoDaPeca = (a: Gravado): string | null => (ehAvisoDaPeca(a.tipo) && ehDia(a.dados?.prazo) ? a.dados.prazo : null);
/** O que acontece se ninguém responder. Nulo: o aviso não é daqui. */
export const semRespostaDaPeca = (a: Gravado): string | null => (!ehAvisoDaPeca(a.tipo) ? null : typeof a.dados?.semResposta === 'string' ? a.dados.semResposta : 'continua aberto até se resolver');
export const saiuDaPeca = (a: { tipo: TipoDasPecas }): string => `Isto já mudou desde a mensagem: está em ${lugarDoAviso(a.tipo).onde}.`;
