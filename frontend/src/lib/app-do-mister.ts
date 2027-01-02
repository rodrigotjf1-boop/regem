// O APLICATIVO DO MISTER NAS TELAS DO REGEM (App F1, mig 674; protótipo `mockups/regem-mister-app.html`, 12.5 a 12.7). As leituras de
// `GET /mister/celulares` (Mister › Pessoas e Resumo) e de `GET /distribuicao/app-do-mister` (Console), e as frases que saem delas.
import { api, ApiError } from './api';
import { semFraseInterna } from './api-lucro';
import { pedirDist } from './api-ponto-oficial';
import { diasAtrasNaLoja, hojeNaLoja } from './hoje-na-loja';

export type CelularDaPessoa = { id: string; colaboradorId: string; nome: string; sistema: 'android' | 'ios'; desde: string; usadoEm: string };
/** `ativo`: a empresa tem o aplicativo agora. Sem ele, as telas ficam como sempre. */
export type CelularesDaEmpresa = { ativo: boolean; celulares: CelularDaPessoa[] };

export type EmpresaNoConsole = {
  id: string; nome: string; liberado: boolean; liberadoEm: string | null; por: string | null;
  /** Só contagens: quantas pessoas e quantos celulares estão ligados agora, e quantas pessoas abriram nos últimos 7 dias. */
  pessoas: number; celulares: number; naSemana: number;
};
export type DenunciaNoConsole = { id: string; empresa: string; motivo: string | null; em: string };
export type AppNoConsole = { ligado: boolean; busca: string; empresas: EmpresaNoConsole[]; noMaximo: number; denuncias: DenunciaNoConsole[] };

const FUSO = 'America/Sao_Paulo';
const SEM_O_APLICATIVO: CelularesDaEmpresa = { ativo: false, celulares: [] };
const hora = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO });
const diaMes = (d: Date) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: FUSO });

export const sistemaDoCelular = (s: CelularDaPessoa['sistema']) => (s === 'ios' ? 'iPhone' : 'Android');
/** O nome que o aparelho deu; o sistema entra quando o nome não o diz. */
export const nomeDoCelular = (c: Pick<CelularDaPessoa, 'nome' | 'sistema'>) =>
  c.nome.toLowerCase().includes(sistemaDoCelular(c.sistema).toLowerCase()) ? c.nome : `${c.nome} · ${sistemaDoCelular(c.sistema)}`;

/** "hoje às 14:05", "ontem às 22:10" ou "em 12/12", no dia da loja. */
export function quandoFalado(iso: string, agora: Date = new Date()): string {
  const d = new Date(iso);
  const dia = hojeNaLoja(d);
  if (dia === hojeNaLoja(agora)) return `hoje às ${hora(d)}`;
  if (dia === diasAtrasNaLoja(1, agora)) return `ontem às ${hora(d)}`;
  return `em ${diaMes(d)}`;
}

/** Quantas pessoas usam, entre as que podem entrar (as que têm o WhatsApp ligado ao Mister). */
export const quantasUsam = (c: CelularesDaEmpresa) => new Set(c.celulares.map((x) => x.colaboradorId)).size;
export const fraseDoUso = (usam: number, ligadas: number) =>
  usam === 0 ? 'Ninguém entrou no aplicativo ainda.' : `${usam} de ${Math.max(usam, ligadas)} ${Math.max(usam, ligadas) === 1 ? 'pessoa ligada usa' : 'pessoas ligadas usam'} o aplicativo.`;

/** A instalação sem esta porta (o computador do Regem na loja, a API de antes) é "sem o aplicativo"; outra falha é falha. */
export async function lerCelularesDoMister(): Promise<CelularesDaEmpresa> {
  try {
    const r = (await api.get('/mister/celulares')) as Partial<CelularesDaEmpresa> | null;
    return r?.ativo === true && Array.isArray(r.celulares) ? { ativo: true, celulares: r.celulares } : SEM_O_APLICATIVO;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return SEM_O_APLICATIVO;
    throw semFraseInterna(e);
  }
}
export const desligarCelularDoMister = (id: string) =>
  (api.post(`/mister/celulares/${encodeURIComponent(id)}/desligar`, {}) as Promise<{ ok: true }>).catch((e: unknown) => {
    throw semFraseInterna(e);
  });

const noConsole = <T>(caminho: string, corpo?: unknown): Promise<T> =>
  pedirDist(`/distribuicao/app-do-mister${caminho}`, corpo).catch((e: unknown) => {
    throw semFraseInterna(e);
  });
export const apiAppNoConsole = {
  /** As empresas com o aplicativo; com `busca`, as que têm aquele nome, com ou sem ele. */
  tela: (busca: string) => noConsole<AppNoConsole>(busca ? `?busca=${encodeURIComponent(busca)}` : ''),
  /** Libera ou tira, com o que a tela mostrava (409 se mudou no meio). */
  liberar: (id: string, liberado: boolean, visto: boolean) => noConsole<{ empresa: EmpresaNoConsole }>(`/empresas/${encodeURIComponent(id)}`, { liberado, visto }),
};

const quantos = (n: number, um: string, mais: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : mais}`;
/** A linha de números de uma empresa no console. */
export function usoDaEmpresa(e: EmpresaNoConsole): string {
  if (!e.celulares) return e.liberado ? 'Ninguém entrou ainda.' : 'Nenhum celular ligado.';
  return `${quantos(e.pessoas, 'pessoa', 'pessoas')} em ${quantos(e.celulares, 'celular', 'celulares')}; ${quantos(e.naSemana, 'pessoa abriu', 'pessoas abriram')} nos últimos 7 dias.`;
}
export const desdeQuando = (e: EmpresaNoConsole): string =>
  !e.liberado || !e.liberadoEm ? '' : `Liberada em ${new Date(e.liberadoEm).toLocaleDateString('pt-BR', { timeZone: FUSO })}${e.por ? `, por ${e.por}` : ''}.`;
