/* eslint-disable @typescript-eslint/no-explicit-any */
// O TRANSPORTE DO TEMPO REAL COMPARTILHADO NA ABA (auditoria de Desempenho R1, DES-R1-15).
//
// Antes, cada peça da tela abria a própria conexão: o alerta do Atendimento e o leitor dos avisos do Mister (os dois
// montados pelo Shell) e o painel do Delivery. O `io()` do socket.io-client 4.8 cria um GERENCIADOR NOVO quando o mesmo
// endereço já tem o namespace aberto (`lookup` em `build/esm/index.js`: `sameNamespace` → `new Manager`): três conexões,
// três apertos de mão e três sessões no servidor para a mesma pessoa, na mesma loja, na mesma aba.
//
// Agora a aba abre UMA conexão por identidade — a VAGA é a origem + o namespace; a CHAVE é a credencial + a loja — e cada
// peça registra e retira os PRÓPRIOS ouvintes. A conexão fecha quando sai a ÚLTIMA peça, ou quando a credencial ou a loja
// mudam: aí fecha a velha e abre outra com a identidade de agora, com as mesmas peças (V97: a conexão nunca continua com a
// credencial velha).
//
// Sem React e sem socket.io: a fábrica vem de fora (`lib/rt.ts`); o `check:desempenho-delivery` testa com um socket falso.

export type Ouvinte = (...args: any[]) => void;
export type Ouvintes = Record<string, Ouvinte>;

/** O que o transporte usa do socket (o `Socket` do socket.io-client cumpre). */
export interface SocketCompartilhavel {
  on(evento: string, fn: Ouvinte): unknown;
  off(evento: string, fn: Ouvinte): unknown;
  disconnect(): unknown;
}

type Inscricao = { pares: Array<[string, Ouvinte]> };
type Vaga<S> = { chave: string; socket: S; inscricoes: Set<Inscricao> };

export type RegrasDoTransporte<I, S> = {
  /** A vaga da conexão: origem + namespace. Uma conexão aberta por vaga. */
  vaga: (id: I) => string;
  /** A identidade dentro da vaga: credencial + loja. Mudou → conexão nova. */
  chave: (id: I) => string;
  /** Abre a conexão com a identidade (o `io(...)`). */
  criar: (id: I) => S;
};

function anexar(s: SocketCompartilhavel, insc: Inscricao) {
  for (const [ev, fn] of insc.pares) s.on(ev, fn);
}
function retirar(s: SocketCompartilhavel, insc: Inscricao) {
  for (const [ev, fn] of insc.pares) {
    try {
      s.off(ev, fn);
    } catch {
      /* socket já fechado */
    }
  }
}
function fechar(s: SocketCompartilhavel) {
  try {
    s.disconnect();
  } catch {
    /* nada */
  }
}

export class TransporteCompartilhado<I, S extends SocketCompartilhavel> {
  private readonly vagas = new Map<string, Vaga<S>>();

  constructor(private readonly regras: RegrasDoTransporte<I, S>) {}

  /**
   * Registra os ouvintes desta peça na conexão da identidade (abre a conexão se for a primeira peça). Devolve a função que
   * retira SÓ os ouvintes desta peça — e fecha a conexão se ela era a última. Chamar duas vezes não tira nada a mais.
   */
  ouvir(id: I, ouvintes: Ouvintes): () => void {
    // Cada peça leva as PRÓPRIAS funções (embrulhadas): retirar uma nunca tira a de outra peça, mesmo que as duas tenham
    // passado a mesma função para o mesmo evento.
    const insc: Inscricao = {
      pares: Object.entries(ouvintes).map(([ev, fn]) => [ev, (...a: any[]) => fn(...a)] as [string, Ouvinte]),
    };
    const nome = this.regras.vaga(id);
    const chave = this.regras.chave(id);
    let vaga = this.vagas.get(nome);
    if (vaga && vaga.chave !== chave) vaga = this.trocar(nome, vaga, id);
    if (!vaga) {
      vaga = { chave, socket: this.regras.criar(id), inscricoes: new Set() };
      this.vagas.set(nome, vaga);
    }
    vaga.inscricoes.add(insc);
    anexar(vaga.socket, insc);
    let saiu = false;
    return () => {
      if (saiu) return;
      saiu = true;
      const atual = this.vagas.get(nome);
      if (!atual || !atual.inscricoes.has(insc)) return;
      atual.inscricoes.delete(insc);
      retirar(atual.socket, insc);
      if (atual.inscricoes.size === 0) {
        this.vagas.delete(nome);
        fechar(atual.socket);
      }
    };
  }

  /** Confere a identidade de agora (a loja ou a credencial mudou): diferente da conexão aberta → conexão nova, as mesmas peças. */
  conferir(id: I): void {
    const nome = this.regras.vaga(id);
    const vaga = this.vagas.get(nome);
    if (vaga && vaga.chave !== this.regras.chave(id)) this.trocar(nome, vaga, id);
  }

  /** Para o teste e o diagnóstico: as conexões abertas e quantas peças ouvem em cada uma. */
  retrato(): Array<{ vaga: string; pecas: number }> {
    return [...this.vagas.entries()].map(([vaga, v]) => ({ vaga, pecas: v.inscricoes.size }));
  }

  // A velha fecha ANTES de abrir a nova: se abrir falhar, nenhuma peça fica na credencial velha.
  private trocar(nome: string, velha: Vaga<S>, id: I): Vaga<S> {
    for (const insc of velha.inscricoes) retirar(velha.socket, insc);
    fechar(velha.socket);
    this.vagas.delete(nome);
    const nova: Vaga<S> = { chave: this.regras.chave(id), socket: this.regras.criar(id), inscricoes: velha.inscricoes };
    for (const insc of nova.inscricoes) anexar(nova.socket, insc);
    this.vagas.set(nome, nova);
    return nova;
  }
}
