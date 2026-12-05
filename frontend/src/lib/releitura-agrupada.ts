// AS RELEITURAS DA FILA DO KDS SOB RAJADA (DES-R1-05, auditoria de Desempenho, rodada 1): cada evento de cartão
// (`producao:atualizado`) relia a fila INTEIRA da estação — 20 cartões numa rajada = 20 leituras completas ao mesmo tempo,
// para mostrar a mesma fila. Agora as RELEITURAS se agrupam por estação e sessão (a `chave`: o escopo da leitura + a
// credencial, a mesma da barreira do KDS-R1-41):
//  · nenhuma leitura em curso → a releitura sai na hora (o primeiro evento não espera nada);
//  · uma leitura em curso na MESMA chave → o evento só marca "reler de novo"; quando a em curso termina (com resposta ou
//    falha), sai UMA releitura — que já vê tudo o que os eventos do meio mudaram (o servidor avisa depois de gravar);
//  · outra chave (trocou a estação, o canal, a credencial) → a releitura da chave nova sai na hora; a que esperava, da chave
//    de antes, não sai mais (leria a estação de agora, de qualquer jeito).
// Só a RELEITURA se agrupa: o aviso do cancelamento, o som e o "pedido novo esperado" continuam por evento, no manipulador.

export interface ReleituraAgrupada {
  /** Um evento pede a releitura da fila de `chave`. `ler` é a leitura de agora (a última passada é a que sai no fim). */
  pedir(chave: string, ler: () => unknown): void;
  /** A tela saiu (ou trocou de conexão): a releitura que esperava não sai mais. */
  encerrar(): void;
}

export function criarReleituraAgrupada(): ReleituraAgrupada {
  let emCurso: { chave: string; vez: number } | null = null;
  let esperando: { chave: string; ler: () => unknown } | null = null;
  let vez = 0;
  let encerrada = false;

  const disparar = (chave: string, ler: () => unknown) => {
    const minha = ++vez;
    emCurso = { chave, vez: minha };
    let feita: Promise<unknown>;
    try {
      // A leitura sai JÁ (síncrona, como o `void carregarFila()` de antes): o número dela na fila nasce agora.
      feita = Promise.resolve(ler());
    } catch {
      feita = Promise.resolve();
    }
    void feita
      .catch(() => undefined)
      .then(() => {
        if (emCurso?.vez !== minha) return; // outra chave assumiu depois desta: a dela decide
        emCurso = null;
        if (encerrada || !esperando) return;
        const proxima = esperando;
        esperando = null;
        disparar(proxima.chave, proxima.ler);
      });
  };

  return {
    pedir(chave, ler) {
      if (encerrada) return;
      if (emCurso && emCurso.chave === chave) {
        esperando = { chave, ler };
        return;
      }
      esperando = null; // a que esperava era da estação/sessão de antes
      disparar(chave, ler);
    },
    encerrar() {
      encerrada = true;
      esperando = null;
    },
  };
}
