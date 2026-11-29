// LOG COM LIMITE DE FREQUÊNCIA para as falhas repetidas do servidor da loja (EDGE-R1-08 da auditoria do edge, 28/11/2026).
// O proxy do app (edge-web.mjs) respondia 502 "App iniciando" a cada falha da conexão interna com o Next e não registrava
// NADA: com o app fora, o .err.log ficava vazio e ninguém sabia a causa. Logar cada falha encheria o log (a tela tenta de
// novo várias vezes por segundo); aqui sai a primeira de cada tipo e, a cada janela, o resumo de quantas se repetiram.
//
// criarLogComLimite({ janelaMs, escrever, agora }) → registrar(tipo, mensagem)
//   - tipo: a chave do limite (ex.: "proxy ECONNREFUSED"); mensagem: o detalhe da 1ª da janela.
//   - escrever: para onde vai a linha (padrão: console.error); agora: relógio (para o teste).

export function criarLogComLimite({ janelaMs = 30_000, escrever = (l) => console.error(l), agora = () => Date.now() } = {}) {
  const porTipo = new Map(); // tipo → { desde, repetidas }
  return function registrar(tipo, mensagem) {
    const t = agora();
    const atual = porTipo.get(tipo);
    if (atual && t - atual.desde < janelaMs) {
      atual.repetidas++;
      return false;
    }
    const resumo = atual && atual.repetidas ? ` (+${atual.repetidas} igual(is) nos últimos ${Math.round(janelaMs / 1000)} s)` : '';
    porTipo.set(tipo, { desde: t, repetidas: 0 });
    escrever(`[edge-web] ${new Date(t).toISOString()} ${tipo}: ${mensagem}${resumo}`);
    return true;
  };
}
