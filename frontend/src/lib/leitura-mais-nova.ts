// SÓ A LEITURA MAIS NOVA VALE (V64). Trocar de aba, de loja ou de período dispara uma leitura nova antes de a anterior
// voltar; se a anterior chega DEPOIS, ela não pode pintar a tela. FIN-R2-31 e FIN-R2-32 da auditoria de 29/11/2026: na
// aba "Pagos" aparecia a conta em aberto com o botão "Pagar" (a resposta de "A pagar" chegou por último), e Turnos
// mostrava — e exportava no CSV — as linhas da rede inteira sob o nome de uma loja só.
//
// Uso: `const ler = useRef(soAMaisNova()).current;` e `ler(() => api.x(), aplicar, falhar, fim)` — `aplicar`, `falhar` e
// `fim` só rodam se esta ainda for a leitura mais nova quando a resposta chega.

/**
 * Uma fila de leituras em que só a última pedida pode aplicar o resultado (o erro e o "terminou" também). `invalidar()`
 * descarta as leituras que ainda estão no caminho — quem grava chama antes e depois da gravação (FIN-R3-16, parcial da rodada
 * 4: a leitura da lista que saiu antes do clique voltava depois e pintava a forma desativada como ativa).
 */
export function soAMaisNova() {
  let atual = 0;
  const ler = async function ler<T>(
    buscar: () => Promise<T>,
    aplicar: (valor: T) => void,
    falhar?: (erro: unknown) => void,
    fim?: () => void,
  ): Promise<boolean> {
    const vez = ++atual;
    try {
      const valor = await buscar();
      if (vez !== atual) return false;
      aplicar(valor);
      return true;
    } catch (e) {
      if (vez === atual) falhar?.(e);
      return false;
    } finally {
      if (vez === atual) fim?.();
    }
  };
  return Object.assign(ler, {
    /** Nenhuma leitura em andamento aplica mais nada (nem o erro, nem o "terminou"). */
    invalidar() {
      atual++;
    },
  });
}

/**
 * O filtro que a tela mostra AGORA, para a releitura que nasce depois de uma espera (EST-R2-15, reteste da rodada 3): a função
 * guardada no clique ("Gerar snapshot") fecha sobre o período DAQUELE render — depois da resposta, ela relia outubro com a tela
 * já em novembro. `ref.current` é atualizado a cada render; quem relê depois de um `await` lê por aqui.
 */
export function periodoDaTela<T>(ref: { current: T }): T {
  return ref.current;
}

/** O estado de uma leitura para a tela: "carregando", "erro" (com a última lista boa, se houver) ou "ok". */
export type EstadoDaLeitura = 'carregando' | 'erro' | 'ok';

/**
 * O texto do vazio só quando a leitura deu certo e veio vazia. FIN-R2-36: a falha virava lista vazia e a tela dizia
 * "Nenhuma forma cadastrada." — quem lia achava que o cadastro tinha sumido.
 */
export function vazioDe(estado: EstadoDaLeitura, quantos: number, texto: string): string | null {
  return estado === 'ok' && quantos === 0 ? texto : null;
}
