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
 * A LISTA QUE SE LÊ INTEIRA E CONTINUA POR PÁGINAS ("Mostrar mais") — EST-R6-04, auditoria do Estoque, rodada 6. A carga (a
 * lista do filtro, ex.: as abertas e as encerradas do período) e a continuação (a página seguinte, pelo cursor) eram UMA fila de
 * `soAMaisNova`: com 30 dias na tela, escolher 7 e tocar "Mostrar mais" antes da resposta fazia a continuação ser a leitura mais
 * nova — a carga de 7 dias chegava e era descartada (e o erro dela também), e o quadro ficava com as encerradas de 30 dias sob o
 * seletor em 7. Agora são DUAS filas: a continuação nunca descarta a carga; e cada continuação é PRESA à carga que gerou o cursor —
 * se outra carga pintou a tela depois de ela sair, a página que chega (ou o erro dela) é descartada, sem misturar a lista nova
 * com a continuação da velha.
 *
 * Uso: `const ler = useRef(cargaComContinuacao()).current;` — `ler.carregar(buscar, aplicar, falhar, fim)` para a lista do
 * filtro e `ler.continuar(buscar, aplicar, falhar, fim)` para o "Mostrar mais".
 */
export function cargaComContinuacao() {
  const carga = soAMaisNova();
  const mais = soAMaisNova();
  /** Quantas cargas já pintaram a tela: a continuação guarda a que estava na tela quando saiu. */
  let pintadas = 0;
  return {
    carregar<T>(buscar: () => Promise<T>, aplicar: (valor: T) => void, falhar?: (erro: unknown) => void, fim?: () => void) {
      return carga(
        buscar,
        (valor) => {
          pintadas++;
          aplicar(valor);
        },
        falhar,
        fim,
      );
    },
    continuar<T>(buscar: () => Promise<T>, aplicar: (valor: T) => void, falhar?: (erro: unknown) => void, fim?: () => void) {
      const daCarga = pintadas;
      return mais(
        buscar,
        (valor) => {
          if (daCarga === pintadas) aplicar(valor);
        },
        (erro) => {
          if (daCarga === pintadas) falhar?.(erro);
        },
        fim,
      );
    },
    /** Nenhuma leitura em andamento (carga ou continuação) aplica mais nada. */
    invalidar() {
      carga.invalidar();
      mais.invalidar();
    },
  };
}

/**
 * A GRAVAÇÃO presa à seleção (loja) e à edição que a iniciaram — KDS-R1-46, auditoria do KDS, rodada 1 do prompt único
 * (03/12/2026). Em Configurações › Rota da cozinha: salvar a rota da loja A, trocar para a B no topo e a leitura de B terminar;
 * a resposta do salvamento de A chegava por último e a tela, com o seletor em B, passava a mostrar a rota de A — e dizia "Ordem
 * da rota salva.". Agora a resposta (o sucesso, o erro e o "terminou") só mexe na tela se a loja e a edição ainda são as do
 * clique; trocar de loja descarta o salvamento em curso (o "Salvando…" de A não desliga o de B).
 *
 * Uso: `const guarda = useRef(gravacaoDaSelecao()).current;` — `trocouSelecao()` na troca de loja, `novaEdicao()` ao começar
 * ou cancelar uma edição, `const meu = comecar()` no clique, `vale(meu)` antes de aplicar a resposta e `terminou(meu)` no fim.
 */
export function gravacaoDaSelecao() {
  let selecao = 0;
  let edicao = 0;
  let gravacao = 0;
  return {
    /** A loja (ou o escopo) mudou: nenhuma gravação em curso mexe mais na tela. */
    trocouSelecao() {
      selecao++;
      edicao++;
      gravacao++;
    },
    /** Começou (ou foi cancelada) uma edição: a resposta de uma gravação da edição anterior não fecha esta. */
    novaEdicao() {
      edicao++;
    },
    /** O clique em salvar: a marca desta gravação. */
    comecar() {
      gravacao++;
      return { selecao, edicao, gravacao };
    },
    /** A resposta desta gravação ainda vale para a tela (mesma loja, mesma edição)? */
    vale(m: { selecao: number; edicao: number }) {
      return m.selecao === selecao && m.edicao === edicao;
    },
    /** Esta é a gravação mais nova (o "Salvando…" é dela)? */
    terminou(m: { gravacao: number }) {
      return m.gravacao === gravacao;
    },
  };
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
