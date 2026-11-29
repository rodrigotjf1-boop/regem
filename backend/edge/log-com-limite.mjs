// LOG COM LIMITE DE FREQUÊNCIA para as falhas repetidas do servidor da loja (EDGE-R1-08 da auditoria do edge, 28/11/2026).
// O proxy do app (edge-web.mjs) respondia 502 "App iniciando" a cada falha da conexão interna com o Next e não registrava
// NADA: com o app fora, o .err.log ficava vazio e ninguém sabia a causa. Logar cada falha encheria o log (a tela tenta de
// novo várias vezes por segundo); aqui sai a primeira de cada tipo e, quando a janela FECHA, o resumo de quantas se
// repetiram nela, com os horários reais de início e fim (EDGE-R2-20, rodada 2):
//   - antes o resumo só saía grudado na PRÓXIMA falha do mesmo tipo — uma hora depois, "+39 nos últimos 30 s" era de outro
//     incidente; e se o tipo não voltava (o app se recuperou), as repetições sumiam;
//   - a janela era medida pelo relógio do Windows: com a hora corrigida para trás (`hora-certa.ps1`), a diferença ficava
//     negativa e o tipo ficava calado até o relógio alcançar a hora antiga. Agora a janela é medida por um relógio
//     MONOTÔNICO (não volta), e o relógio do Windows só dá o horário que aparece na linha.
//
// criarLogComLimite({ janelaMs, escrever, agora, monotonico, agendar }) → registrar(tipo, mensagem)
//   - tipo: a chave do limite (ex.: "proxy ECONNREFUSED"); mensagem: o detalhe da 1ª da janela.
//   - escrever: para onde vai a linha (padrão: console.error).
//   - agora: o relógio do horário mostrado (padrão: Date.now); monotonico: o relógio da janela (padrão: performance.now);
//     agendar(fn, ms): o temporizador que fecha a janela (padrão: setTimeout sem segurar o processo) — os três para o teste.

export function criarLogComLimite({
  janelaMs = 30_000,
  escrever = (l) => console.error(l),
  agora = () => Date.now(),
  monotonico = () => performance.now(),
  agendar = (fn, ms) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  },
} = {}) {
  const porTipo = new Map(); // tipo → { desde (monotônico), inicio, fim (ISO), repetidas }
  const iso = () => new Date(agora()).toISOString();

  function fechar(tipo, grupo) {
    if (porTipo.get(tipo) !== grupo) return; // já fechado (ou trocado por um grupo novo)
    porTipo.delete(tipo);
    if (grupo.repetidas)
      escrever(`[edge-web] ${grupo.fim} ${tipo}: +${grupo.repetidas} igual(is) entre ${grupo.inicio} e ${grupo.fim}`);
  }

  return function registrar(tipo, mensagem) {
    const m = monotonico();
    const quando = iso();
    const atual = porTipo.get(tipo);
    if (atual && m - atual.desde < janelaMs) {
      atual.repetidas++;
      atual.fim = quando;
      return false;
    }
    if (atual) fechar(tipo, atual); // a janela passou e o temporizador ainda não rodou: o resumo sai antes da linha nova
    const grupo = { desde: m, inicio: quando, fim: quando, repetidas: 0 };
    porTipo.set(tipo, grupo);
    agendar(() => fechar(tipo, grupo), janelaMs);
    escrever(`[edge-web] ${quando} ${tipo}: ${mensagem}`);
    return true;
  };
}
