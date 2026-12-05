// AS LEITURAS DA LISTA E DO QUADRO DE PRODUÇÃO — fora da página para o verificador (`npm run check:estoque-telas`) conferir sem
// navegador (não importa a API: quem busca é passado por parâmetro).

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O servidor devolve no máximo esta quantidade por pedido. */
export const LIMITE = 500;
/** Teto de páginas de UMA leitura: 40 × 500 = 20 mil ordens; o resto vem pelo "Mostrar mais", do ponto em que parou. */
export const TETO_DE_PAGINAS = 40;

/** Uma leitura página a página: as linhas, se chegou ao FIM e, se não, o cursor de onde continuar. */
export type Leitura = { linhas: any[]; completo: boolean; apos: string };

/**
 * A resposta da lista de ordens é uma LISTA (EST-R6-04, "contrato de resposta das páginas"): um 2xx em outro formato (um objeto
 * no lugar da página seguinte) virava "página vazia" — a leitura dizia que chegou ao fim com 500 de 501, sem aviso. Agora é erro:
 * a tela mostra "não consegui ler" e oferece tentar de novo (não li ≠ vazio, V37).
 */
export function listaDaResposta(r: unknown): any[] {
  if (!Array.isArray(r)) throw new Error('A lista de ordens chegou num formato inesperado. Tente de novo.');
  return r;
}

/**
 * As páginas de uma leitura, pelo `cursor` da última linha (EST-R4-09): o servidor ordena por data, criação e id (as mais recentes
 * primeiro), e a página seguinte começa logo depois da última recebida — nada se repete nem fica de fora, mesmo com ordens mudando
 * de situação entre uma página e outra. Para no teto: `completo = false` e `apos` = de onde o "Mostrar mais" continua (rodada 5:
 * com 20.001 pendências chegavam 20.000 e a tela dizia que trouxe todas).
 */
export async function lerPaginas(
  buscar: (consulta: string) => Promise<unknown>,
  filtro: string,
  apos = '',
  teto = TETO_DE_PAGINAS,
): Promise<Leitura> {
  const linhas: any[] = [];
  for (let pagina = 0; pagina < teto; pagina++) {
    const r = await buscar(`${filtro}&limite=${LIMITE}${apos ? `&apos=${encodeURIComponent(apos)}` : ''}`);
    const lote = listaDaResposta(r);
    linhas.push(...lote);
    const ultimo = lote[lote.length - 1];
    if (lote.length < LIMITE || !ultimo?.cursor) return { linhas, completo: true, apos: '' };
    apos = String(ultimo.cursor);
  }
  return { linhas, completo: false, apos };
}

/** Junta listas sem repetir a mesma ordem (a 1ª vez que aparece vale). */
export function juntarSemRepetir<T extends { id: string }>(...listas: T[][]): T[] {
  const vistas = new Map<string, T>();
  for (const l of listas) for (const o of l) if (!vistas.has(o.id)) vistas.set(o.id, o);
  return [...vistas.values()];
}

/** De onde cada leitura das abertas continua (`''` = já chegou ao fim). */
export type Continuacao = { pendencias: string; abertas: string };
export const continuacaoDe = (p: Leitura | null, a: Leitura | null): Continuacao => ({
  pendencias: p && !p.completo ? p.apos : '',
  abertas: a && !a.completo ? a.apos : '',
});
export const temMais = (c: Continuacao) => !!(c.pendencias || c.abertas);

const n = (x: number) => x.toLocaleString('pt-BR');

/**
 * O aviso acima da lista — nunca "todas" quando a leitura parou no teto (EST-R4-09, rodada 5). `pendencias` e `abertas` são as
 * que a tela RECEBEU.
 */
export function avisoDaLista(o: { continuar: Continuacao; abertas: number; pendencias: number; encerradas: number }): string | null {
  if (o.continuar.pendencias)
    return `A lista traz ${n(o.pendencias)} pendências e ${n(o.abertas)} ordens em aberto, mas HÁ MAIS pendências além destas. Toque em “Mostrar mais” para continuar.`;
  if (o.continuar.abertas)
    return `A lista traz as ${n(o.abertas)} ordens em aberto mais recentes e todas as ${n(o.pendencias)} pendências, mas há mais ordens em aberto. Toque em “Mostrar mais” para continuar.`;
  if (o.encerradas >= LIMITE)
    return `A lista traz no máximo ${LIMITE} ordens encerradas (as mais recentes). Escolha um período menor para ver todas as encerradas dele.`;
  return null;
}
