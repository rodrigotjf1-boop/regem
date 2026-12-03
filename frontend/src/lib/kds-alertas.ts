// Configurações › Alertas do KDS — as regras da tela sem React (auditoria do KDS, rodada 1 do prompt único, 03/12/2026), para o
// `npm run check:kds-alertas` provar as sequências:
//  · KDS-R1-48: ligar duas regras e as releituras voltarem na ordem inversa deixava uma aparecendo desligada (o servidor com as
//    duas ligadas). A lista agora tem UMA fila de leituras (`soAMaisNova`: só a mais nova pinta) e a gravação confirmada entra
//    na linha DELA na hora (`comAlertaGravado`), até chegar uma leitura mais nova (V64);
//  · KDS-R1-53: com 503 nas consultas das lojas e dos KDS, as listas viravam vazias e o formulário dizia "Nenhum KDS cadastrado
//    nesta loja". Agora a falha é falha (`listaLida`, `ajudaDosKds`): ficam os últimos destinos conhecidos, a tela oferece
//    "Tentar de novo" e o alcance da regra (a loja e os KDS) só muda com as duas listas lidas (`alcancePodeMudar`, V37).
import type { EstadoDaLeitura } from './leitura-mais-nova';

/**
 * A resposta da gravação de UM alerta entra só na linha dele (por id), por cima do que a lista tinha — a releitura que sai
 * depois traz o resto. Resposta sem id (servidor antigo) ou lista ainda não lida: a lista fica como está.
 */
export function comAlertaGravado<T extends { id: string }>(lista: T[] | null, gravado: unknown): T[] | null {
  if (!lista || !gravado || typeof gravado !== 'object') return lista;
  const id = (gravado as { id?: unknown }).id;
  if (typeof id !== 'string' || !lista.some((a) => a.id === id)) return lista;
  return lista.map((a) => (a.id === id ? { ...a, ...(gravado as Partial<T>) } : a));
}

/** Os alertas com a chave sendo gravada: cada um com a sua (ligar dois ao mesmo tempo não solta a chave do outro). */
export function comGravando(gravando: ReadonlySet<string>, id: string, sim: boolean): Set<string> {
  const s = new Set(gravando);
  if (sim) s.add(id);
  else s.delete(id);
  return s;
}

/** A lista de uma leitura (as lojas ou os KDS): a resposta fora do formato é FALHA (null), nunca a lista vazia. */
export function listaLida<T>(r: unknown, mapear: (x: Record<string, unknown>) => T): T[] | null {
  if (!Array.isArray(r)) return null;
  return r.filter((x) => x && typeof x === 'object').map((x) => mapear(x as Record<string, unknown>));
}

/** As duas leituras (lojas e KDS) numa só: alguma falhou → 'erro'; alguma lendo → 'carregando'; as duas lidas → 'ok'. */
export function estadoDosDestinos(lojas: EstadoDaLeitura, telas: EstadoDaLeitura): EstadoDaLeitura {
  if (lojas === 'erro' || telas === 'erro') return 'erro';
  if (lojas === 'carregando' || telas === 'carregando') return 'carregando';
  return 'ok';
}

/** O alcance da regra (a loja e os KDS que recebem) só se escolhe com as lojas E os KDS lidos agora. */
export function alcancePodeMudar(lojas: EstadoDaLeitura, telas: EstadoDaLeitura): boolean {
  return estadoDosDestinos(lojas, telas) === 'ok';
}

/** A frase da falha das lojas e dos KDS (na lista e no formulário), com o "Tentar de novo" ao lado. */
export const FALHA_DOS_DESTINOS = 'Não consegui ler as lojas e os KDS agora.';

/**
 * O texto de ajuda dos "KDS que recebem". "Nenhum KDS cadastrado nesta loja" só quando a leitura dos KDS DEU CERTO e veio
 * vazia para a loja; lendo ou com a leitura falhando, diz isso — o alcance fica como está até ler de novo.
 */
export function ajudaDosKds(estado: EstadoDaLeitura, quantosDaLoja: number, todos: boolean): { texto: string; falhou: boolean } {
  if (estado === 'erro') return { texto: `${FALHA_DOS_DESTINOS} A loja e os KDS deste alerta ficam como estão até ler de novo.`, falhou: true };
  if (estado === 'carregando') return { texto: 'Lendo as lojas e os KDS…', falhou: false };
  if (quantosDaLoja === 0) return { texto: 'Nenhum KDS cadastrado nesta loja: o alerta aparece na tela do KDS da loja.', falhou: false };
  return todos
    ? { texto: 'Aparece em todos os KDS da loja.', falhou: false }
    : { texto: 'Aparece só nos KDS marcados. O aparelho que não escolheu qual KDS é (loja com um KDS só) recebe todos.', falhou: false };
}
