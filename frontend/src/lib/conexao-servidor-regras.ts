// REGRAS PURAS DA CONEXÃO COM O SERVIDOR DA LOJA (o indicador "Servidor da loja", o "Testar agora" e o aviso de queda) —
// auditoria dos serviços do edge, rodada 2 (29/11/2026). Sem React nem API, para o `check:servidor-local` provar:
//   EDGE-R2-16 — "Testar agora" com uma medição em curso recebe o resultado DELA, não a resposta passada;
//   EDGE-R2-17 — "Continuar tentando o local" dispensa SÓ aquela queda; a seguinte avisa de novo.

/**
 * Uma execução por vez: quem chama durante uma em curso recebe a MESMA promessa (o resultado dela). Antes, o segundo
 * chamador recebia na hora o estado antigo ("Respondeu em 14 ms") enquanto a medição em curso terminava sem resposta.
 */
export function umaPorVez<T>(fn: () => Promise<T>): () => Promise<T> {
  let emCurso: Promise<T> | null = null;
  return () => {
    if (emCurso) return emCurso;
    const p = fn().finally(() => {
      if (emCurso === p) emCurso = null;
    });
    emCurso = p;
    return p;
  };
}

/**
 * O aviso "Servidor local indisponível" aparece? `semRespostaDesde` identifica a queda (o instante da primeira falha);
 * `dispensadaDe` é a queda que a pessoa dispensou. Voltou e caiu de novo = outra queda = avisa de novo.
 */
export function avisoDeQuedaVisivel(c: { fase: string; semRespostaDesde: number | null }, dispensadaDe: number | null): boolean {
  if (c.fase !== 'caiu') return false;
  return dispensadaDe === null || c.semRespostaDesde !== dispensadaDe;
}
