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
 * A PRESENÇA do PC (a cada 30 s), que traz a conexão do servidor com a nuvem (EDGE-R3-08, auditoria do edge, rodada 3): a 1ª
 * ficava pendente além do intervalo, a 2ª informava a recuperação e terminava antes, e a 1ª chegava DEPOIS — a faixa voltava
 * a dizer "sem conexão com a nuvem há 10 min". Agora cada chamada tem prazo (`prazoMs`; passou, é "sem resposta") e só a
 * resposta da chamada MAIS NOVA vale (V64): a que termina depois de outra ter começado é descartada. Devolve se aplicou.
 */
export function presencaQueSoAplicaAMaisNova<T>(
  chamar: () => Promise<T>,
  aplicar: (r: T) => void,
  prazoMs: number,
): () => Promise<boolean> {
  let ultima = 0;
  return async () => {
    const minha = ++ultima;
    let r: T;
    try {
      r = await comPrazo(chamar(), prazoMs);
    } catch {
      return false; // sem resposta: a medição do servidor mostra a queda
    }
    if (minha !== ultima) return false; // uma mais nova já começou: esta resposta é de um ciclo anterior
    aplicar(r);
    return true;
  };
}

/** A promessa, ou a recusa "sem resposta em N ms" (o relógio é desligado quando ela termina antes). */
export function comPrazo<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((ok, erro) => {
    const t = setTimeout(() => erro(new Error(`sem resposta em ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        ok(v);
      },
      (e) => {
        clearTimeout(t);
        erro(e);
      },
    );
  });
}

/**
 * O aviso "Servidor local indisponível" aparece? `semRespostaDesde` identifica a queda (o instante da primeira falha);
 * `dispensadaDe` é a queda que a pessoa dispensou. Voltou e caiu de novo = outra queda = avisa de novo.
 */
export function avisoDeQuedaVisivel(c: { fase: string; semRespostaDesde: number | null }, dispensadaDe: number | null): boolean {
  if (c.fase !== 'caiu') return false;
  return dispensadaDe === null || c.semRespostaDesde !== dispensadaDe;
}
