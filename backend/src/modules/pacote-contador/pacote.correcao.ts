// O QUE MUDOU DEPOIS DO ENVIO (PC-9): compara as linhas que foram ao escritório com as de agora e diz cada diferença com o antes, o depois e
// o efeito dela. Funções puras.
//
// A linha guardada é compacta e não leva nome nem CPF: a pessoa vai só pelo id, e o nome se lê na hora de mostrar.
import { emReais, nomes } from './pacote.textos';
import type { ParteId } from './pacote.partes';

/** Os números de uma linha que dizem o efeito da mudança. Minutos na hora extra e na da noite; centavos no dinheiro. */
export type Numeros = { centavos?: number; quantos?: number; extra?: number; noite?: number; falta?: number; atraso?: number };
const NUMEROS = ['extra', 'noite', 'falta', 'atraso', 'centavos', 'quantos'] as const;
export const BATIDAS = ['entrada', 'intervalo_inicio', 'intervalo_fim', 'saida'] as const;
export type Batida = [tipo: string, hora: string];

export type LinhaGuardada = {
  /** A chave dentro da parte: a loja e o canal, a pessoa e o dia. */
  c: string;
  /** Do que ela fala, sem o nome da pessoa: "Loja Centro, iFood", "segunda, 21/12". */
  o: string;
  /** O que está escrito nela, como a pessoa lê. */
  v: string;
  l?: string | null;
  p?: string | null;
  n?: Numeros;
  /** As marcações do dia, quando a linha é um dia do ponto: só o que mudou nelas aparece. */
  b?: Batida[];
  /** No resumo do mês de uma pessoa: a marca do que estava escrito dia por dia. Diferente, alguma coisa mudou, mesmo com o total igual. */
  m?: string;
};

export type Mudanca = {
  parte: ParteId;
  chave: string;
  lojaId: string | null;
  /** De quem é a linha. O nome se lê na hora de mostrar, e não vai junto. */
  pessoaId: string | null;
  oQue: string;
  antes: string;
  depois: string;
  efeito: string | null;
};

const COMO_SE_LE: Readonly<Record<string, { tem: string; falta: string }>> = {
  entrada: { tem: 'Entrada', falta: 'Sem a entrada' },
  intervalo_inicio: { tem: 'Intervalo', falta: 'Sem o começo do intervalo' },
  intervalo_fim: { tem: 'Volta do intervalo', falta: 'Sem a volta do intervalo' },
  saida: { tem: 'Saída', falta: 'Sem a saída' },
};
const SEM_BATIDA = 'Sem marcação';

/** As marcações de um dia que são diferentes entre a primeira lista e a segunda, uma frase de cada lado. */
function batidasQueMudaram(antes: readonly Batida[], depois: readonly Batida[]): { antes: string; depois: string } {
  const lados: { antes: string[]; depois: string[] } = { antes: [], depois: [] };
  for (const tipo of BATIDAS) {
    const [a, d] = [antes, depois].map((L) => L.filter((b) => b[0] === tipo).map((b) => b[1]));
    for (let i = 0; i < Math.max(a.length, d.length); i++) {
      if (a[i] === d[i]) continue;
      lados.antes.push(a[i] ? `${COMO_SE_LE[tipo].tem} às ${a[i]}` : COMO_SE_LE[tipo].falta);
      lados.depois.push(d[i] ? `${COMO_SE_LE[tipo].tem} às ${d[i]}` : COMO_SE_LE[tipo].falta);
    }
  }
  return {
    antes: antes.length ? nomes(lados.antes, 6) : SEM_BATIDA,
    depois: depois.length ? nomes(lados.depois, 6) : SEM_BATIDA,
  };
}

const aMais = (n: number): string => (n > 0 ? 'a mais' : 'a menos');
/** "1 hora extra", "2 horas extras", "1 h 30 min extras". */
function tempo(min: number, um: string, varios: string): string {
  const m = Math.abs(min);
  const [h, r] = [Math.floor(m / 60), m % 60];
  if (!r) return h === 1 ? `1 hora ${um}` : `${h} horas ${varios}`;
  return `${h ? `${h} h ` : ''}${r} min ${varios}`;
}
const contados = (n: number, um: string, varios: string): string => `${Math.abs(n)} ${Math.abs(n) === 1 ? um : varios}`;

/** O efeito na conta, pelos números que mudaram. Nulo quando a linha não tem número. */
export function efeitoDe(antes: Numeros = {}, depois: Numeros = {}): string | null {
  const [extra, noite, falta, atraso, centavos, quantosA] = NUMEROS.map((k) => (depois[k] ?? 0) - (antes[k] ?? 0));
  const partes: string[] = [];
  if (extra) partes.push(`${tempo(extra, 'extra', 'extras')} ${aMais(extra)}${noite === extra ? ', no horário da noite' : ''}`);
  if (noite && noite !== extra) partes.push(`${tempo(noite, 'da noite', 'da noite')} ${aMais(noite)}`);
  if (falta) partes.push(`${contados(falta, 'falta', 'faltas')} ${aMais(falta)}`);
  if (atraso) partes.push(`${contados(atraso, 'atraso', 'atrasos')} ${aMais(atraso)}`);
  if (centavos) partes.push(`${emReais(Math.abs(centavos))} ${aMais(centavos)}`);
  else if (quantosA) partes.push(`${Math.abs(quantosA).toLocaleString('pt-BR')} ${aMais(quantosA)}`);
  if (partes.length) return nomes(partes, 6);
  return Object.keys({ ...antes, ...depois }).length ? 'A conta do mês não muda' : null;
}

const mesmosNumeros = (a: Numeros = {}, b: Numeros = {}): boolean => NUMEROS.every((k) => (a[k] ?? 0) === (b[k] ?? 0));
const mesmasBatidas = (a: readonly Batida[] = [], b: readonly Batida[] = []): boolean =>
  a.length === b.length && a.every((x, i) => x[0] === b[i][0] && x[1] === b[i][1]);
const igual = (a: LinhaGuardada, b: LinhaGuardada): boolean => a.v === b.v && a.m === b.m && mesmasBatidas(a.b, b.b) && mesmosNumeros(a.n, b.n);

/** As diferenças entre o que foi e o que está, na ordem das linhas de agora; as que saíram ficam no fim. */
export function oQueMudou(parte: ParteId, foram: readonly LinhaGuardada[], agora: readonly LinhaGuardada[]): Mudanca[] {
  const antes = new Map(foram.map((l) => [l.c, l]));
  const depois = new Map(agora.map((l) => [l.c, l]));
  const mudanca = (a: LinhaGuardada | undefined, d: LinhaGuardada | undefined): Mudanca => {
    const l = (d ?? a)!;
    // Um dia do ponto que não tinha linha é um dia sem marcação; nas outras partes, a linha não estava no pacote.
    const lados = l.b
      ? batidasQueMudaram(a?.b ?? [], d?.b ?? [])
      : { antes: a?.v ?? 'Não estava no pacote', depois: d?.v ?? 'Não está mais' };
    // O dia em que as marcações são as mesmas e mudou o que ele vale (uma falta abonada): as palavras do dia.
    const semDiferenca = lados.antes === lados.depois || !lados.antes;
    const soAMarca = !!a && !!d && a.m !== d.m && a.v === d.v;
    return {
      parte, chave: l.c, lojaId: l.l ?? null, pessoaId: l.p ?? null,
      oQue: l.o,
      antes: semDiferenca ? (a?.v ?? SEM_BATIDA) : lados.antes,
      depois: soAMarca ? `${d.v}, com outras marcações` : semDiferenca ? (d?.v ?? SEM_BATIDA) : lados.depois,
      efeito: efeitoDe(a?.n, d?.n),
    };
  };
  // Pelos mapas, e não pelas listas: uma chave dá uma mudança só, que é como a tabela as guarda (V135).
  const mudaram = [...depois.values()].filter((d) => !antes.has(d.c) || !igual(antes.get(d.c)!, d)).map((d) => mudanca(antes.get(d.c), d));
  const sairam = [...antes.values()].filter((a) => !depois.has(a.c)).map((a) => mudanca(a, undefined));
  return [...mudaram, ...sairam];
}

/**
 * As linhas que passam a valer como "o que foi" depois de uma correção: só as chaves corrigidas recebem o valor de agora. O resto do pacote
 * continua como estava.
 */
export function comACorrecao(foram: readonly LinhaGuardada[], agora: readonly LinhaGuardada[], chaves: readonly string[]): LinhaGuardada[] {
  const corrigidas = new Set(chaves);
  const depois = new Map(agora.map((l) => [l.c, l]));
  const tinham = new Set(foram.map((l) => l.c));
  return [
    ...foram.flatMap((l) => (!corrigidas.has(l.c) ? [l] : depois.has(l.c) ? [depois.get(l.c)!] : [])),
    ...agora.filter((l) => corrigidas.has(l.c) && !tinham.has(l.c)),
  ];
}
