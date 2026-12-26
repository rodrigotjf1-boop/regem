// A FILA DO APARELHO (fase S1 da "Segurança dos alimentos"): a medida feita sem conexão com o servidor fica guardada neste aparelho, com o
// id e a hora em que a pessoa mediu, e sobe uma vez só quando a conexão volta. Fica no IndexedDB, nunca no `localStorage`.
//
// AS REGRAS:
//  • GUARDA ANTES DE MANDAR. A resposta que se perde no caminho não perde a medida: ela sobe de novo com o mesmo id, e o servidor
//    responde que já a tinha.
//  • "GUARDADO" SÓ COM O DISCO CONFIRMANDO. O aparelho que não guarda (navegação privada, disco cheio) diz que nada foi anotado.
//  • SEM RESPOSTA NÃO É RECUSA. Rede caída, prazo, servidor com falha, chamadas demais ou sessão vencida: a medida espera. O que o servidor
//    recusou fica à vista, com o motivo, até alguém tentar de novo ou tirar: medida nenhuma some calada.
//  • UMA NÃO SEGURA AS OUTRAS (V84). O servidor que falhou com uma medida só (o 500) não para a volta: as de trás sobem.
//  • CADA UM VÊ AS SUAS. O armazém é do navegador, e o mesmo tablet pode servir a duas lojas, ou a duas empresas. A tela só mostra, manda e
//    deixa tirar as medidas das lojas que quem está nela vê; as outras ficam no disco até entrar alguém que veja a loja delas.
//  • A HORA É A DE QUEM MEDIU, pelo relógio do aparelho acertado pelo do servidor, com a margem dita (V144).
//  • UMA POR VEZ, na ordem em que foram feitas, e só pela porta de onde saíram: a da tela e a do KDS com a pessoa logada, a do aparelho
//    com o código dele.
//
// Só a MEDIDA espera assim. O que se fez da comida, o óleo e as amostras pedem o servidor na hora: sem ele, a tela diz que nada foi anotado.
//
// Aqui fica a regra, sem React e sem o cliente da API (o `npm run check:cozinha` a prova com um armazém e um servidor de mentira). A fila
// de verdade nasce em `api-cozinha.ts`.
import { corpoDaMedida, type MedidaAnotada, type MedidaParaMandar } from './cozinha';

export type PortaDaMedida = 'tela' | 'kds' | 'aparelho';
/** O acerto do relógio do aparelho pelo do servidor, e quanto ele pode errar (ms). */
export interface AcertoDoRelogio {
  desvio: number;
  incerteza: number;
}
export interface MedidaGuardada extends MedidaParaMandar {
  porta: PortaDaMedida;
  loja: { id: string; nome: string; fuso: string };
  /** Quem mediu: outra pessoa pode ter entrado quando ela subir. */
  quem: { id: string; nome: string | null } | null;
  /** "Geladeira dos molhos": a lista a diz pelo nome. */
  nome: string;
  /** A hora em que a pessoa mediu, no relógio deste aparelho. */
  em: number;
  /** O acerto que a tela tinha naquela hora. */
  acerto: AcertoDoRelogio | null;
  /** O servidor respondeu que não: o motivo, até alguém resolver. */
  recusa: { status: number; code: string | null; message: string } | null;
}

export interface Armazem {
  todas(): Promise<MedidaGuardada[]>;
  /** Só termina com a medida no disco. */
  guardar(m: MedidaGuardada): Promise<void>;
  tirar(id: string): Promise<void>;
}
export interface EstadoDaFila {
  /** As que esperam, das lojas de quem está na tela, na ordem em que foram feitas. A que está indo agora ainda não aparece aqui. */
  itens: readonly MedidaGuardada[];
  subindo: boolean;
  /** Quantas já subiram daqui: mudou, a tela relê. */
  subiram: number;
}
export type Resultado = { guardada: false; resposta: MedidaAnotada } | { guardada: true };
export type Corpo = ReturnType<typeof corpoDaMedida>;

export interface PecasDaFila {
  armazem: Armazem;
  enviar: (m: MedidaGuardada, corpo: Corpo) => Promise<MedidaAnotada>;
  /** Este aparelho tem agora com o que entrar por esta porta? */
  podeMandar: (porta: PortaDaMedida) => boolean;
  /** O acerto do relógio que a tela conhece agora. */
  acerto: () => AcertoDoRelogio | null;
  agora: () => number;
}

/** Sem acerto do relógio, a margem é a maior que o servidor aceita. */
const MARGEM_SEM_ACERTO = 600_000;
/** O arredondamento e o toque, além do que o acerto pode errar. */
const FOLGA = 2_000;

const statusDe = (e: unknown): number => {
  const status = e && typeof e === 'object' ? (e as { status?: unknown }).status : undefined;
  return typeof status === 'number' ? status : 0;
};
/** Sem conexão, no prazo vencido, com a sessão vencida ou com o servidor sem poder atender: vale para todas, e a volta para. */
const PARA_TODAS: ReadonlySet<number> = new Set([0, 401, 408, 429, 502, 503, 504]);
/** O servidor não disse sim nem não a esta medida: ela espera. O resto é recusa, com o motivo. */
export const semResposta = (e: unknown): boolean => PARA_TODAS.has(statusDe(e)) || statusDe(e) >= 500;

/** A hora da medida como o servidor a recebe: o instante acertado e a margem dele. */
export function horaDaMedida(m: Pick<MedidaGuardada, 'em' | 'acerto'>, deAgora: AcertoDoRelogio | null): { medidoEm: string; margemMs: number } {
  const acerto = m.acerto ?? deAgora;
  return {
    medidoEm: new Date(m.em + (acerto?.desvio ?? 0)).toISOString(),
    margemMs: acerto ? Math.min(MARGEM_SEM_ACERTO, Math.max(0, Math.round(acerto.incerteza)) + FOLGA) : MARGEM_SEM_ACERTO,
  };
}

/** O corpo de quem espera a rede e o de quem vai na hora: na hora, o relógio é o do servidor, e na tela quem mede é quem está nela. */
export const corpoNaHora = (m: MedidaGuardada): Corpo => corpoDaMedida(m, m.porta !== 'tela' && m.quem ? { quemId: m.quem.id } : {});
export const corpoDaFila = (m: MedidaGuardada, acerto: AcertoDoRelogio | null): Corpo =>
  corpoDaMedida(m, { ...(m.quem ? { quemId: m.quem.id } : {}), ...horaDaMedida(m, acerto) });

export function criarFila(p: PecasDaFila) {
  let estado: EstadoDaFila = { itens: [], subindo: false, subiram: 0 };
  /** As que estão indo agora pelo botão: a volta da fila não as manda junto. */
  const indo = new Set<string>();
  /** As lojas que quem está na tela vê. Vazio = ainda não se sabe, e nada do que está no disco aparece. */
  const lojas = new Set<string>();
  const ouvintes = new Set<() => void>();
  let volta: Promise<void> | null = null;

  const mudar = (novo: Partial<EstadoDaFila>) => {
    estado = { ...estado, ...novo };
    for (const f of [...ouvintes]) f();
  };
  /** Lê o disco de novo: outra aba deste aparelho pode ter guardado, ou mandado, alguma. */
  const reler = async (): Promise<readonly MedidaGuardada[]> => {
    const todas = await p.armazem.todas().catch(() => null);
    if (todas === null) return estado.itens;
    const itens = todas.filter((m) => lojas.has(m.loja.id) && !indo.has(m.id)).sort((a, b) => a.em - b.em || (a.id < b.id ? -1 : 1));
    if (JSON.stringify(itens) !== JSON.stringify(estado.itens)) mudar({ itens });
    return itens;
  };
  const tirar = async (id: string): Promise<void> => {
    // Se o disco falhar agora, ela sobe de novo depois, e o servidor responde que já a tinha.
    await p.armazem.tirar(id).catch(() => undefined);
  };

  async function subirTodas(): Promise<void> {
    for (const m of await reler()) {
      // A recusada espera a pessoa. A loja é conferida a cada uma: quem estava na tela pode ter saído no meio da volta.
      if (m.recusa || !lojas.has(m.loja.id) || indo.has(m.id) || !p.podeMandar(m.porta)) continue;
      if (!estado.subindo) mudar({ subindo: true });
      try {
        await p.enviar(m, corpoDaFila(m, p.acerto()));
        await tirar(m.id);
        mudar({ subiram: estado.subiram + 1, itens: estado.itens.filter((x) => x.id !== m.id) });
      } catch (e) {
        if (PARA_TODAS.has(statusDe(e))) return;
        // O servidor falhou com esta: ela espera a próxima volta, e as de trás sobem.
        if (semResposta(e)) continue;
        await p.armazem.guardar({ ...m, recusa: recusaDe(e) }).catch(() => undefined);
        await reler();
      }
    }
  }

  const fila = {
    estado: (): EstadoDaFila => estado,
    ouvir(f: () => void): () => void {
      ouvintes.add(f);
      return () => void ouvintes.delete(f);
    },
    reler,

    /** Soma lojas às que quem está na tela vê. */
    async conhecer(ids: Iterable<string>): Promise<void> {
      for (const id of ids) lojas.add(id);
      await reler();
    },
    /** A tela fechou: a próxima pode ser de outra pessoa. */
    esquecer(): void {
      lojas.clear();
      if (estado.itens.length) mudar({ itens: [] });
    },
    /** Há medida guardada de loja que a tela não conhece? Só a resposta: nada dela sai daqui. */
    async temDeOutraLoja(): Promise<boolean> {
      const todas = await p.armazem.todas().catch(() => []);
      return todas.some((m) => !lojas.has(m.loja.id));
    },

    /** Anota agora; sem resposta do servidor, fica guardada. A recusa do servidor volta a quem chamou, e nada fica guardado. */
    async anotar(m: Omit<MedidaGuardada, 'em' | 'acerto' | 'recusa'>): Promise<Resultado> {
      const nova: MedidaGuardada = { ...m, em: p.agora(), acerto: p.acerto(), recusa: null };
      lojas.add(nova.loja.id); // Quem mede está na loja dela.
      indo.add(nova.id);
      let guardou = false;
      try {
        guardou = await p.armazem.guardar(nova).then(
          () => true,
          () => false,
        );
        const resposta = await p.enviar(nova, corpoNaHora(nova));
        if (guardou) await tirar(nova.id);
        // O servidor respondeu: as que esperavam vão agora.
        if (estado.itens.length) void fila.subir();
        return { guardada: false, resposta };
      } catch (e) {
        if (semResposta(e) && guardou) return { guardada: true };
        if (guardou) await tirar(nova.id);
        throw e;
      } finally {
        indo.delete(nova.id);
        await reler();
      }
    },

    /** Manda as que esperam, uma por vez. Uma volta por vez: quem pede no meio espera a que está andando. */
    subir(): Promise<void> {
      volta ??= subirTodas().finally(() => {
        volta = null;
        if (estado.subindo) mudar({ subindo: false });
      });
      return volta;
    },

    async tentarDeNovo(id: string): Promise<void> {
      const m = (await reler()).find((x) => x.id === id);
      if (!m) return;
      await p.armazem.guardar({ ...m, recusa: null }).catch(() => undefined);
      await volta;
      await fila.subir();
    },

    /** A pessoa tirou a medida que o servidor recusou. Só sai a que ela está vendo. */
    async tirarDaqui(id: string): Promise<void> {
      if (!(await reler()).some((x) => x.id === id)) return;
      await tirar(id);
      await reler();
    },
  };
  return fila;
}
export type Fila = ReturnType<typeof criarFila>;

function recusaDe(e: unknown): NonNullable<MedidaGuardada['recusa']> {
  const { status, code, message } = e as { status: number; code?: string; message?: string };
  return { status, code: code ?? null, message: message || 'O servidor não aceitou esta medida.' };
}

// ───────────────────────────────────────────── o armazém do navegador ─────────────────────────────────────────────

const BANCO = 'regem-cozinha';
const MEDIDAS = 'medidas';

/** O IndexedDB deste navegador. Cada gravação só termina quando o disco confirma (`strict`, onde o navegador conhece). */
export function armazemDoNavegador(): Armazem {
  let banco: Promise<IDBDatabase> | null = null;
  const abrir = (): Promise<IDBDatabase> => {
    banco ??= new Promise<IDBDatabase>((ok, falhou) => {
      if (typeof indexedDB === 'undefined') return falhou(new Error('Este navegador não guarda.'));
      const pedido = indexedDB.open(BANCO, 1);
      pedido.onupgradeneeded = () => void pedido.result.createObjectStore(MEDIDAS, { keyPath: 'id' });
      pedido.onerror = () => falhou(pedido.error);
      pedido.onblocked = () => falhou(new Error('Outra aba segura o armazém.'));
      pedido.onsuccess = () => {
        // Uma versão nova do Regem em outra aba precisa do armazém: esta solta, e abre de novo quando precisar.
        pedido.result.onversionchange = () => {
          pedido.result.close();
          banco = null;
        };
        pedido.result.onclose = () => (banco = null);
        ok(pedido.result);
      };
    }).catch((e) => {
      banco = null;
      throw e;
    });
    return banco;
  };
  const naTabela = async <T>(modo: IDBTransactionMode, fazer: (t: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await abrir();
    return new Promise<T>((ok, falhou) => {
      const tx = db.transaction(MEDIDAS, modo, modo === 'readwrite' ? { durability: 'strict' } : undefined);
      const pedido = fazer(tx.objectStore(MEDIDAS));
      tx.oncomplete = () => ok(pedido.result);
      tx.onerror = () => falhou(tx.error);
      tx.onabort = () => falhou(tx.error ?? new Error('O armazém recusou.'));
    });
  };
  return {
    todas: () => naTabela<MedidaGuardada[]>('readonly', (t) => t.getAll()),
    guardar: async (m) => void (await naTabela('readwrite', (t) => t.put(m))),
    tirar: async (id) => void (await naTabela('readwrite', (t) => t.delete(id))),
  };
}
