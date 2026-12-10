// Pedaço velho da tela depois de uma atualização (achado do vigia de código, 10/12/2026): a tela /entrar de uma loja em
// 1.30.18 registrou 17 vezes "Cannot read properties of undefined (reading 'call')" — o carregador de pedaços do Next
// procurando um módulo que o pedaço baixado (de OUTRA versão, guardado pelo navegador desde antes do deploy ou da
// atualização do servidor da loja) não tem. "Tentar de novo" não resolve: só recarregar a página traz os pedaços certos.
//
// A regra: reconhecer a falha de carga pela mensagem e recarregar UMA vez (a marca na sessão da aba impede o laço — com a
// recarga feita há menos de 5 min, a falha segue para a telemetria como erro de verdade). Sem armazenamento (bloqueado),
// não recarrega sozinho: sem a marca, não há como saber se já recarregou.

const PADROES: RegExp[] = [
  /ChunkLoadError/i,
  /Loading (CSS )?chunk [\w./-]+ failed/i,
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  // Chrome/Edge e Firefox: o módulo que o pedaço não tem; Safari diz o mesmo de outro jeito.
  /Cannot read propert(y|ies) of undefined \(reading ['"]?call['"]?\)/i,
  /undefined is not an object \(evaluating '[^']*\.call'\)/i,
];

/** A falha é de pedaço da tela que não carregou (versão trocada debaixo da aba)? Pelo nome e pela mensagem. */
export function ehPedacoVelho(mensagem: unknown, nome?: unknown): boolean {
  if (String(nome ?? '') === 'ChunkLoadError') return true;
  const m = String(mensagem ?? '');
  return m !== '' && PADROES.some((p) => p.test(m));
}

/** A marca da última recarga por pedaço velho, na sessão da aba (não é dado de negócio). */
export const CHAVE_RECARGA_PEDACO = 'regem:recarga-pedaco-velho';
/** Dentro desta janela depois de uma recarga, a mesma falha não recarrega de novo (é erro de verdade, vai à telemetria). */
export const JANELA_RECARGA_PEDACO_MS = 5 * 60 * 1000;

/** Recarrega? Só se a última recarga por pedaço velho não foi nos últimos 5 min (ou nunca houve, ou a marca é ilegível). */
export function deveRecarregar(ultima: string | null, agora: number): boolean {
  const t = Number(ultima);
  if (!ultima || !Number.isFinite(t) || t <= 0 || t > agora) return true;
  return agora - t >= JANELA_RECARGA_PEDACO_MS;
}

type Armazenamento = { getItem(k: string): string | null; setItem(k: string, v: string): void };

/**
 * Grava a marca e recarrega — UMA vez por janela. Devolve se recarregou (quem chamou não reporta a falha: a recarga é o
 * tratamento). Sem armazenamento ou com a gravação recusada, não recarrega (sem a marca, poderia entrar em laço).
 */
export function recarregarPorPedacoVelho(armazenamento: Armazenamento | null, recarregar: () => void, agora = Date.now()): boolean {
  if (!armazenamento) return false;
  try {
    if (!deveRecarregar(armazenamento.getItem(CHAVE_RECARGA_PEDACO), agora)) return false;
    armazenamento.setItem(CHAVE_RECARGA_PEDACO, String(agora));
    if (armazenamento.getItem(CHAVE_RECARGA_PEDACO) !== String(agora)) return false;
  } catch {
    return false;
  }
  recarregar();
  return true;
}

/** A sessão da aba, se o navegador deixa usar (modo privado e política da empresa podem bloquear). */
export function sessaoDaAba(): Armazenamento | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}
