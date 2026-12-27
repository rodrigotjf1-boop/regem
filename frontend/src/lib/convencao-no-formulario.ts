// A CONVENÇÃO PREENCHIDA À MÃO (Pessoas › Prazos e sindicato; DP-9 e DP-10): o que foi digitado em cada item, a cláusula e a página, indo e
// voltando do formulário. Puro, conferido por `npm run check:prazos-pessoas`. Aqui não há conta nem validação de valor: cada caixa vai como
// texto, e quem lê "1.907,62" e recusa é o servidor (a mensagem começa pelo nome do campo). O que o leitor tirou do papel não passa por aqui:
// se corrige no papel, em Vencimentos.
import type { CampoDoCatalogo } from './api-leitor';
import { camposQueFaltam, campoDaChave, chavesQueDecidem, emBranco, partesParaPreencher, textosDasPartes } from './ficha-do-papel';
import type { ItemDigitado, ItemNoCorpo, PapelDeConvencao } from './prazos-pessoas';

export interface ItemNoFormulario {
  chave: string;
  rotulo: string;
  campo: CampoDoCatalogo;
  textos: Record<string, string>;
  clausula: string;
  pagina: string;
}

/** O nome de cada item, também dos que se repetem ("Piso do garçom"). */
const nomes = (catalogo: readonly CampoDoCatalogo[]): Map<string, string> => new Map(camposQueFaltam([], catalogo).map((f) => [f.chave, f.rotulo]));

function abrir(chave: string, catalogo: readonly CampoDoCatalogo[], digitado?: ItemDigitado): ItemNoFormulario[] {
  const achado = campoDaChave(catalogo, chave);
  if (!achado) return [];
  const { campo, item } = achado;
  const semNumero = campo.lista && item ? `${campo.lista.prefixo}_${item}` : chave;
  return [
    {
      chave,
      rotulo: nomes(catalogo).get(semNumero) ?? campo.rotulo,
      campo,
      textos: textosDasPartes(campo, digitado?.partes),
      clausula: digitado?.clausula ?? '',
      pagina: digitado?.pagina ? String(digitado.pagina) : '',
    },
  ];
}

/** Um item novo, em branco. */
export const itemNovo = (chave: string, catalogo: readonly CampoDoCatalogo[]): ItemNoFormulario | null => abrir(chave, catalogo)[0] ?? null;

/** Os itens com que o formulário abre: os que já estavam digitados ou, numa convenção sem papel, os que decidem os prazos. */
export function itensAoAbrir(digitados: readonly ItemDigitado[], catalogo: readonly CampoDoCatalogo[], comPapel: boolean): ItemNoFormulario[] {
  if (digitados.length) return digitados.flatMap((d) => abrir(d.chave, catalogo, d));
  return comPapel ? [] : chavesQueDecidem(catalogo).flatMap((c) => abrir(c, catalogo));
}

/** Um item em que nada foi escrito não vai: "Pôr outro item" e desistir não recusa o formulário. */
export const emBrancoNoFormulario = (i: ItemNoFormulario): boolean => emBranco(i.textos) && !i.clausula.trim() && !i.pagina.trim();

/** A página vai como a pessoa escreveu: o servidor diz se não é um número, em vez de a tela a engolir. */
export const itensDoCorpo = (itens: readonly ItemNoFormulario[]): ItemNoCorpo[] =>
  itens
    .filter((i) => !emBrancoNoFormulario(i))
    .map((i) => ({
      chave: i.chave,
      partes: Object.fromEntries(partesParaPreencher(i.campo).map((p) => [p.chave, (i.textos[p.chave] ?? '').trim() || null])),
      clausula: i.clausula.trim() || null,
      pagina: i.pagina.trim() || null,
    }));

/** O que ainda dá para pôr: o que não está digitado nem veio do papel. */
export const outrosItens = (itens: readonly Pick<ItemNoFormulario, 'chave'>[], papel: Pick<PapelDeConvencao, 'itens'> | null, catalogo: readonly CampoDoCatalogo[]) =>
  camposQueFaltam([...itens, ...(papel?.itens ?? [])], catalogo);
