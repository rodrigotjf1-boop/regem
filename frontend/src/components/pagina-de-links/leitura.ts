import 'server-only';
import { baseDaApi } from '@/lib/origem-api';
import type { CardapioDaLoja, PaginaDeLinks, VagasDaLoja } from '@/lib/pagina-de-links';

// O que a página de links lê do Regem, no SERVIDOR do Next (o navegador não fala com a API: a página abre no endereço da
// loja). A resposta fica guardada por 30 s na memória deste processo — e não na memória do Next, que devolve a resposta
// VELHA a quem chega primeiro depois de horas ("Retirada até 02h30" às dez da manhã).
export type Leitura<T> = { situacao: 'lida'; dados: T } | { situacao: 'nao_existe' } | { situacao: 'sem_resposta' };

const PRAZO_MS = 2500;
const GUARDA_MS = 30_000;
const GUARDA_DA_FALHA_MS = 5_000;
// Uma entrada por endereço do cadastro (`PAGINAS`): não cresce com as visitas.
const guardadas = new Map<string, { ate: number; leitura: Promise<Leitura<unknown>> }>();

async function pedir(caminho: string): Promise<Leitura<unknown>> {
  const url = baseDaApi({ apiUrl: process.env.NEXT_PUBLIC_API_URL }, null) + caminho;
  try {
    const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(PRAZO_MS) });
    if (r.ok) return { situacao: 'lida', dados: await r.json() };
    // 404 = a loja desligou a página de vagas (ou o módulo); o resto vai ao log.
    if (r.status === 404) return { situacao: 'nao_existe' };
    console.warn(`[pagina-de-links] a API respondeu ${r.status} em ${caminho}`);
  } catch (e) {
    console.warn(`[pagina-de-links] sem resposta em ${caminho}:`, e instanceof Error ? e.name : 'erro');
  }
  return { situacao: 'sem_resposta' };
}

function ler<T>(caminho: string): Promise<Leitura<T>> {
  const guardada = guardadas.get(caminho);
  if (guardada && guardada.ate > Date.now()) return guardada.leitura as Promise<Leitura<T>>;
  const nova = { ate: Date.now() + GUARDA_MS, leitura: pedir(caminho) };
  guardadas.set(caminho, nova);
  void nova.leitura.then((l) => {
    if (l.situacao === 'sem_resposta') nova.ate = Date.now() + GUARDA_DA_FALHA_MS;
  });
  return nova.leitura as Promise<Leitura<T>>;
}

export const lerCardapioDaLoja = (p: PaginaDeLinks) => ler<CardapioDaLoja>(`/publico/cardapio/${encodeURIComponent(p.cardapio)}`);
export const lerVagasDaLoja = (p: PaginaDeLinks) => ler<VagasDaLoja>(`/publico/vagas/${encodeURIComponent(p.vagas)}`);
