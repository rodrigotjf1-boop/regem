import { relogioDaLoja } from '../cozinha/cozinha-contas';
import type { ManutencaoNaHora } from '../manutencao/manutencao-para-avisar.service';
import { avisoDaManutencao } from '../manutencao/manutencao-textos';
import type { Situacao } from './mister-avisos.regras';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// O AVISO DA MANUTENÇÃO (fase M1 da manutenção preventiva; protótipo `mockups/regem-manutencao-preventiva.html`, "No celular" e Ajustes).
// As regras puras: quem lê o banco é o `mister-avisos-manutencao.leitura.ts`, e quem entrega é a volta dos avisos.
//
//  • Só das lojas que ligaram o lembrete em Configurações › Manutenção, ao presidente e ao gerente da loja. A equipe vê em Tarefas.
//  • UM aviso por serviço em cada episódio: quando atrasa, é o lembrete do mesmo aviso. Mudar o prazo sem fazer não abre outro.
//  • Das 9h às 21h da loja, e até 3 novos por dia em cada uma, a data mais antiga primeiro: quem liga o lembrete com a agenda inteira
//    vencida não recebe tudo de uma vez. O lembrete não conta nesse limite.
//  • Com o servidor da loja parado, o que a equipe anotou nele ainda não chegou à nuvem: nada novo sai até ele voltar.
//  • O texto é sempre o daqui, nunca escrito pela IA, e sem valor em reais.

export const TIPOS_DA_MANUTENCAO = ['manutencao_na_hora'] as const;
export type TipoDaManutencao = (typeof TIPOS_DA_MANUTENCAO)[number];
export const ehAvisoDaManutencao = (t: unknown): t is TipoDaManutencao => (TIPOS_DA_MANUTENCAO as readonly unknown[]).includes(t);

export const TEXTOS_DO_AVISO_DA_MANUTENCAO = {
  /** Quem toca no aviso depois que ele fechou: não se diz "resolvido", porque a data também muda sem o serviço ter sido feito. */
  saiu: 'Esta manutenção saiu dos avisos: já foi anotada como feita, ou algo mudou na agenda. Veja em Tarefas › Manutenção.',
  semResposta: 'continua aberto até alguém anotar que foi feito',
} as const;

const DE = '09:00';
const ATE = '21:00';
/** Em cada loja. */
export const NOVOS_POR_DIA = 3;
const DIA_MS = 86_400_000;

const PASSO: Record<string, number> = { hora: 1, atrasada: 2 };
/** Só para a frente: a atrasada que ganhou uma data nova não avisa de novo que chegou a hora. */
const andou = (de: unknown, para: ManutencaoNaHora['situacao']): boolean => PASSO[para] > (PASSO[String(de)] ?? 0);

/** Uma passada só: a volta traz as lojas de todas as empresas. */
function porLoja<T>(lista: readonly T[], lojaDe: (x: T) => string | null): Map<string | null, T[]> {
  const fora = new Map<string | null, T[]>();
  for (const x of lista) {
    const loja = lojaDe(x);
    const dela = fora.get(loja);
    if (dela) dela.push(x);
    else fora.set(loja, [x]);
  }
  return fora;
}

export interface ManutencaoNaVolta {
  naHora: readonly ManutencaoNaHora[];
  /** Os avisos daqui que já existem: os abertos, os destes serviços e os de hoje. */
  vistos: readonly VistoDaEmpresa[];
  /** As lojas de onde o que a equipe anota não está chegando. */
  paradas: ReadonlySet<string>;
  agora: number;
  /** Por quantos dias a volta reabre calado o aviso que fechou e voltou, em vez de abrir outro (`reabrirCalados`). */
  reabreDias: number;
}

/** `comNovidade` = as lojas com algo a dizer agora: só delas interessa saber se o servidor está parado. */
export function situacoesDaManutencao(v: ManutencaoNaVolta): { situacoes: Situacao[]; comNovidade: { tenantId: string; lojaId: string }[] } {
  const situacoes: Situacao[] = [];
  const comNovidade: { tenantId: string; lojaId: string }[] = [];
  const vistosDe = porLoja(v.vistos, (a) => a.unidadeId);
  const recente = (a: VistoDaEmpresa): boolean => v.agora - Date.parse(a.abertoEm) < v.reabreDias * DIA_MS;

  for (const daLoja of porLoja(v.naHora, (s) => s.lojaId).values()) {
    const { tenantId, lojaId, fuso } = daLoja[0];
    const relogio = relogioDaLoja(fuso);
    const [hoje, hhmm] = [relogio.dia(v.agora), relogio.hora(v.agora)];
    const dentroDaHora = hhmm >= DE && hhmm < ATE;
    const dela = (vistosDe.get(lojaId) ?? []).filter((a) => a.tenantId === tenantId);
    let novos = dela.filter((a) => relogio.dia(Date.parse(a.abertoEm)) === hoje).length;
    let novidade = false;

    for (const s of daLoja.sort((a, b) => a.proxima.localeCompare(b.proxima) || a.nome.localeCompare(b.nome) || a.servicoId.localeCompare(b.servicoId))) {
      const chave = `manutencao:${s.servicoId}:${s.episodio}`;
      const doServico = dela.filter((a) => a.dados.servicoId === s.servicoId);
      const semFazer = (a: VistoDaEmpresa): boolean => a.dados.ciclo === s.ciclo;
      const aberto = doServico.find((a) => a.aberto && a.chave === chave) ?? doServico.find((a) => a.aberto && semFazer(a));
      const [fechado] = doServico
        .filter((a) => !a.aberto && (a.chave === chave || (semFazer(a) && recente(a))))
        .sort((a, b) => b.abertoEm.localeCompare(a.abertoEm));
      const mesmo = aberto ?? (fechado && recente(fechado) ? fechado : undefined);
      const marco = (mesmo ?? fechado)?.dados.marco;
      const podeAgora = dentroDaHora && andou(marco, s.situacao) && (!!mesmo || novos < NOVOS_POR_DIA);
      if (podeAgora) novidade = true;
      const sai = podeAgora && !v.paradas.has(lojaId);
      if (!mesmo && !sai) continue;
      if (!mesmo) novos++;
      situacoes.push({
        tenantId,
        unidadeId: lojaId,
        tipo: 'manutencao_na_hora',
        chave: mesmo?.chave ?? chave,
        ...avisoDaManutencao(s),
        dados: { marco: sai ? s.situacao : marco, servicoId: s.servicoId, ciclo: s.ciclo, data: s.proxima, semResolvido: true },
      });
    }
    if (novidade) comNovidade.push({ tenantId, lojaId });
  }
  return { situacoes, comNovidade };
}
