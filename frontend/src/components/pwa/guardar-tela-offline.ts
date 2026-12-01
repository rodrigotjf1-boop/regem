// EDGE-R5-13 (auditoria do edge, rodada 5, 01/12/2026): na primeira visita do quiosque (perfil limpo), o HTML e os scripts
// chegam ANTES de o service worker existir — nada passa por ele e a cópia offline ficava vazia. Depois de o worker ficar
// ativo, a tela pede a ele que guarde a página aberta e os recursos dela (o worker confere o conjunto e responde).
// Sem React aqui: o `check:servidor-local` roda estas funções em Node contra o sw.js de verdade.

export type ResultadoDaTela = {
  ok: boolean;
  tela?: string | null;
  guardados?: number;
  faltam?: string[];
};

type EntradaDeRecurso = { name: string };
type ComRecursos = { getEntriesByType?: (tipo: string) => EntradaDeRecurso[] } | null | undefined;
type ComElementos = { querySelectorAll: (sel: string) => ArrayLike<{ getAttribute: (n: string) => string | null }> } | null | undefined;

const LIMITE = 300;

/** Os recursos da própria origem que a página carregou (scripts, estilos, fontes, imagens, som) — nunca a API. */
export function recursosDaPagina(doc: ComElementos, perf: ComRecursos, origem: string): string[] {
  const urls = new Set<string>();
  const anotar = (u: string | null | undefined) => {
    if (!u || urls.size >= LIMITE) return;
    try {
      const x = new URL(u, origem);
      if (x.origin !== origem || x.pathname.startsWith('/api/')) return;
      if (x.pathname.startsWith('/_next/static/') || /\.(?:js|mjs|css|woff2?|ttf|otf|png|jpe?g|svg|ico|webp|gif|mp3|wav|ogg|webmanifest)$/i.test(x.pathname)) {
        urls.add(x.pathname + x.search);
      }
    } catch {
      /* endereço ilegível: fica de fora */
    }
  };
  if (doc) {
    for (const s of Array.from(doc.querySelectorAll('script[src]'))) anotar(s.getAttribute('src'));
    for (const l of Array.from(doc.querySelectorAll('link[href]'))) anotar(l.getAttribute('href'));
  }
  try {
    for (const e of perf?.getEntriesByType?.('resource') ?? []) anotar(e?.name);
  } catch {
    /* sem a medição de recursos: fica o que o HTML tem */
  }
  return [...urls];
}

type Ativo = { postMessage: (dados: unknown, portas: MessagePort[]) => void };
type ContainerDoWorker = { ready: Promise<{ active: Ativo | null }> };

/**
 * Pede ao service worker ativo que guarde a tela `pagina` com os `recursos`. Devolve o que ele conferiu; sem resposta no
 * prazo (worker antigo, página fechando), `ok: false` — quem chama tenta de novo mais tarde.
 */
export async function guardarTelaOffline(
  sw: ContainerDoWorker,
  pagina: string,
  recursos: string[],
  prazoMs = 60_000,
): Promise<ResultadoDaTela> {
  const reg = await sw.ready;
  const ativo = reg?.active;
  if (!ativo) return { ok: false };
  return new Promise<ResultadoDaTela>((fim) => {
    const canal = new MessageChannel();
    const prazo = setTimeout(() => {
      canal.port1.close();
      fim({ ok: false });
    }, prazoMs);
    canal.port1.onmessage = (e: MessageEvent) => {
      clearTimeout(prazo);
      canal.port1.close();
      const d = e.data as (ResultadoDaTela & { tipo?: string }) | null;
      fim(d && d.tipo === 'tela-guardada' ? { ok: d.ok === true, tela: d.tela ?? null, guardados: d.guardados ?? 0, faltam: d.faltam ?? [] } : { ok: false });
    };
    try {
      ativo.postMessage({ tipo: 'guardar-tela', pagina, recursos }, [canal.port2]);
    } catch {
      clearTimeout(prazo);
      canal.port1.close();
      fim({ ok: false });
    }
  });
}
