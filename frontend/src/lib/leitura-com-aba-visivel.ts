// A LEITURA DE APRESENTAÇÃO QUE PARA COM A ABA OCULTA (DES-R1-16 e DES-R1-17, auditoria de Desempenho, rodada 1): telas que
// se releem de tempo em tempo só para MOSTRAR (a Retirada do PDV a cada 15 s com três consultas; a página do link do Mister a
// cada 3 s enquanto o Regem executa) continuavam lendo com a aba escondida — 15 min com a Retirada atrás de outra aba = 183
// consultas; 20 min com o link do Mister em segundo plano = 411 leituras. Agora:
//  · aba visível → a repetição de sempre, no mesmo intervalo;
//  · aba oculta → a repetição para (nenhum relógio correndo);
//  · a aba volta → UMA leitura na hora (o que mudou enquanto ela estava oculta aparece já) e a repetição recomeça dali.
// A leitura INICIAL fica com a tela (ela precisa dos dados mesmo aberta em segundo plano). Avisos com ciclo próprio (o
// "Cheguei" do Shell, o pagamento em andamento) não passam por aqui.

export interface AmbienteDaAba {
  /** A aba está oculta agora? */
  oculta(): boolean;
  /** Chama `fn` quando a visibilidade muda; devolve o "parar de ouvir". */
  aoMudar(fn: () => void): () => void;
  repetir(fn: () => void, ms: number): unknown;
  parar(h: unknown): void;
}

export function ambienteDoNavegador(): AmbienteDaAba {
  return {
    oculta: () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
    aoMudar: (fn) => {
      if (typeof document === 'undefined') return () => undefined;
      document.addEventListener('visibilitychange', fn);
      return () => document.removeEventListener('visibilitychange', fn);
    },
    repetir: (fn, ms) => setInterval(fn, ms),
    parar: (h) => clearInterval(h as ReturnType<typeof setInterval>),
  };
}

/**
 * Relê com `ler` a cada `intervaloMs` enquanto a aba está visível; com ela oculta, para; na volta, lê uma vez e recomeça.
 * Não faz a leitura inicial. Devolve a limpeza (para o `useEffect`).
 */
export function lerComAbaVisivel(ler: () => void, intervaloMs: number, amb: AmbienteDaAba = ambienteDoNavegador()): () => void {
  let relogio: unknown = null;
  let ativa = true;
  const ligar = () => {
    if (relogio === null) relogio = amb.repetir(() => ler(), intervaloMs);
  };
  const desligar = () => {
    if (relogio !== null) amb.parar(relogio);
    relogio = null;
  };
  if (!amb.oculta()) ligar();
  const pararDeOuvir = amb.aoMudar(() => {
    if (!ativa) return;
    if (amb.oculta()) {
      desligar();
      return;
    }
    if (relogio !== null) return; // já estava visível (evento repetido): nada muda
    ler(); // voltou: o que mudou enquanto estava oculta aparece já
    ligar();
  });
  return () => {
    ativa = false;
    pararDeOuvir();
    desligar();
  };
}
