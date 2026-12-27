// A FICHA DE UM PAPEL NA TELA (leitor de documentos, LD2; protótipo `mockups/regem-leitor-de-documentos.html`): o que foi lido, o que
// a pessoa mudou por cima e a ficha que volta ao servidor. Puro, conferido por `npm run check:leitor`.
//
// A regra: a ficha volta COMO VEIO. O campo que ninguém mudou leva a página, o trecho e o selo da leitura; o mudado leva só as partes
// novas junto do que veio, e é o servidor que diz que ele passou a ser "preenchido à mão". Aqui não há conta, data nem validação de
// valor: o que a pessoa digitou vai como texto, e quem lê e recusa é o servidor (a mensagem começa pelo nome do campo).
import type { CampoDoCatalogo, CampoLido, FichaNaTela, ParteDoCampo, Partes, PerguntaDoPapel, ValorDaParte } from './api-leitor';

/** O que a pessoa fez num campo: digitou (uma caixa por parte) ou tirou. Tudo em branco = o campo não vai. */
export type Edicao = { textos: Record<string, string> } | { tirado: true };
export type Edicoes = Record<string, Edicao>;

const DOIS = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ATE_TRES = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });

/** A ficha de quem preenche à mão: nada foi lido. */
export const fichaVazia = (versao: number): FichaNaTela => ({ versao, campos: [], perguntas: [], mandaFazer: false, paginasLidas: null });

/**
 * O campo do catálogo de uma chave e, nos que se repetem, qual item é ("cob_incendio" → a cobertura de incêndio). O repetido do
 * mesmo item vem com um número no fim ("cob_incendio_2").
 */
export function campoDaChave(catalogo: readonly CampoDoCatalogo[], chave: string): { campo: CampoDoCatalogo; item: string | null } | null {
  for (const campo of catalogo) {
    if (!campo.lista) {
      if (campo.chave === chave) return { campo, item: null };
      continue;
    }
    const { parte, prefixo } = campo.lista;
    if (!chave.startsWith(`${prefixo}_`)) continue;
    const resto = chave.slice(prefixo.length + 1);
    const opcoes = campo.partes.find((p) => p.chave === parte)?.opcoes ?? [];
    const item = [resto, resto.replace(/_[2-9]$/, '')].find((x) => opcoes.some((o) => o.valor === x));
    if (item) return { campo, item };
  }
  return null;
}

/** O que a convenção coletiva diz da escala de trabalho ("esc_domingo"): na gaveta do papel vem à parte, só para ler. */
export const ehDaEscala = (chave: string): boolean => chave.startsWith('esc_');

/** As caixas que a pessoa preenche. Nos campos que se repetem, qual item é já está na chave. */
export const partesParaPreencher = (campo: CampoDoCatalogo): ParteDoCampo[] => campo.partes.filter((p) => p.chave !== campo.lista?.parte);

/** O valor de uma parte como ele aparece na caixa: "4.200,00", "5.180", "2026-12-30", "sim". */
export function textoDaParte(parte: Pick<ParteDoCampo, 'tipo'>, valor: ValorDaParte | undefined): string {
  if (valor === null || valor === undefined) return '';
  if (parte.tipo === 'sim') return valor === true ? 'sim' : valor === false ? 'nao' : '';
  if (typeof valor === 'number') return parte.tipo === 'valor' ? DOIS.format(valor) : parte.tipo === 'numero' ? ATE_TRES.format(valor) : String(valor);
  return String(valor);
}

export const textosDasPartes = (campo: CampoDoCatalogo, partes: Partes | undefined): Record<string, string> =>
  Object.fromEntries(partesParaPreencher(campo).map((p) => [p.chave, textoDaParte(p, partes?.[p.chave])]));

export const emBranco = (textos: Record<string, string>): boolean => Object.values(textos).every((t) => !t.trim());

/** O que a pessoa acabou de digitar, para ler enquanto a conta não volta com o texto do servidor. */
export function textoDigitado(campo: CampoDoCatalogo, textos: Record<string, string>): string {
  const ditos = partesParaPreencher(campo).map((p) => {
    const t = (textos[p.chave] ?? '').trim();
    if (!t) return '';
    if (p.tipo === 'sim') return `${p.nome}: ${t === 'sim' ? 'sim' : 'não'}`;
    if (p.tipo === 'opcao') return p.opcoes?.find((o) => o.valor === t)?.nome ?? t;
    return p.tipo === 'dia' || p.tipo === 'mes' ? t.split('-').reverse().join('/') : t;
  });
  return ditos.filter(Boolean).join(', ');
}

/** As partes que voltam ao servidor: o texto de cada caixa (quem lê "4.200,00" é ele); em branco vai vazio. */
const partesDosTextos = (campo: CampoDoCatalogo, textos: Record<string, string>): Partes =>
  Object.fromEntries(partesParaPreencher(campo).map((p) => [p.chave, (textos[p.chave] ?? '').trim() || null]));

/**
 * A ficha que vai na conta e no "Guardar": a que a leitura deu, com o que a pessoa mudou. O campo apagado sai, e a pergunta dele, se
 * havia, continua; a pergunta respondida vira campo.
 */
export function fichaComEdicoes(base: FichaNaTela, edicoes: Edicoes, catalogo: readonly CampoDoCatalogo[]): FichaNaTela {
  const mudar = (chave: string, veio: CampoLido | null): CampoLido | null => {
    const e = edicoes[chave];
    if (!e) return veio;
    const onde = campoDaChave(catalogo, chave);
    if ('tirado' in e || !onde || emBranco(e.textos)) return null;
    // Do campo que ninguém leu vão só a chave e as partes.
    return { ...(veio ?? { chave }), partes: partesDosTextos(onde.campo, e.textos) } as CampoLido;
  };
  const lidos = new Set(base.campos.map((c) => c.chave));
  const campos = [...base.campos.map((c) => mudar(c.chave, c)), ...Object.keys(edicoes).filter((k) => !lidos.has(k)).map((k) => mudar(k, null))].filter((c): c is CampoLido => !!c);
  const comValor = new Set(campos.map((c) => c.chave));
  return { ...base, campos, perguntas: base.perguntas.filter((p) => !comValor.has(p.chave)) };
}

export type ItemDaFicha = {
  chave: string;
  rotulo: string;
  campo: CampoDoCatalogo;
  /** O que a leitura deu, antes de a pessoa mexer. */
  lido: CampoLido | null;
  pergunta: PerguntaDoPapel | null;
  /** O campo como ele está agora, na última resposta do servidor. */
  agora: CampoLido | null;
  edicao: Edicao | null;
};

/**
 * Os campos na ordem do papel, UMA linha por campo: o lido, o que a pessoa mudou, a pergunta e o que ela acrescentou. A chave é a
 * mesma quando a pergunta vira campo, para a caixa em que a pessoa digita não perder o foco.
 */
export function itensDaFicha(base: FichaNaTela, edicoes: Edicoes, catalogo: readonly CampoDoCatalogo[], agora?: FichaNaTela | null): ItemDaFicha[] {
  const chaves: string[] = [];
  for (const k of [...base.campos.map((c) => c.chave), ...base.perguntas.map((p) => p.chave), ...Object.keys(edicoes)]) if (!chaves.includes(k)) chaves.push(k);
  const itens = chaves.flatMap((chave, i) => {
    const onde = campoDaChave(catalogo, chave);
    if (!onde) return [];
    const lido = base.campos.find((c) => c.chave === chave) ?? null;
    const pergunta = base.perguntas.find((p) => p.chave === chave) ?? null;
    const novo = agora?.campos.find((c) => c.chave === chave) ?? null;
    const item: ItemDaFicha = { chave, rotulo: lido?.rotulo ?? pergunta?.rotulo ?? novo?.rotulo ?? nomeDoCampo(onde.campo, onde.item), campo: onde.campo, lido, pergunta, agora: novo, edicao: edicoes[chave] ?? null };
    return [{ item, lugar: catalogo.indexOf(onde.campo), i }];
  });
  return itens.sort((a, b) => a.lugar - b.lugar || a.i - b.i).map((x) => x.item);
}

/** O que a leitura não resolveu e a pessoa ainda não respondeu. */
export const semResposta = (i: ItemDaFicha): boolean => !!i.pergunta && !(i.edicao && 'textos' in i.edicao && !emBranco(i.edicao.textos));

/** O nome de um campo que ninguém leu ainda: nos que se repetem, o do item ("Incêndio", "Piso do garçom"). */
function nomeDoCampo(campo: CampoDoCatalogo, item: string | null): string {
  if (!campo.lista || !item) return campo.rotulo;
  return campo.partes.find((p) => p.chave === campo.lista!.parte)?.opcoes?.find((o) => o.valor === item)?.nome ?? campo.rotulo;
}

export type CampoQueFalta = { chave: string; rotulo: string; grupo: string | null };

/** O que ainda dá para acrescentar: os campos do papel que não estão na lista. */
export function camposQueFaltam(itens: readonly Pick<ItemDaFicha, 'chave'>[], catalogo: readonly CampoDoCatalogo[]): CampoQueFalta[] {
  const tem = new Set(itens.map((i) => i.chave));
  return catalogo.flatMap((campo): CampoQueFalta[] => {
    if (!campo.lista) return tem.has(campo.chave) ? [] : [{ chave: campo.chave, rotulo: campo.rotulo, grupo: null }];
    const { parte, prefixo } = campo.lista;
    return (campo.partes.find((p) => p.chave === parte)?.opcoes ?? [])
      .filter((o) => !tem.has(`${prefixo}_${o.valor}`))
      .map((o) => ({ chave: `${prefixo}_${o.valor}`, rotulo: o.nome, grupo: campo.rotulo }));
  });
}

/** Os campos que decidem o prazo, para quem preenche à mão começar por eles. */
export const chavesQueDecidem = (catalogo: readonly CampoDoCatalogo[]): string[] => catalogo.filter((c) => c.decide && !c.lista).map((c) => c.chave);

/** De que campo é a recusa do servidor: a mensagem começa pelo nome dele ("Prazo da defesa: confira …"). */
export function campoDaRecusa(mensagem: string, itens: readonly Pick<ItemDaFicha, 'chave' | 'rotulo'>[]): string | null {
  const certos = itens.filter((i) => mensagem.startsWith(`${i.rotulo}:`));
  // Dois nomes parecidos ("Multa" e "Multa de saída"): vale o mais comprido.
  return certos.sort((a, b) => b.rotulo.length - a.rotulo.length)[0]?.chave ?? null;
}

export type TrechosDaPagina = { pagina: number | null; trechos: { chave: string; rotulo: string; trecho: string; clausula: string | null }[] };

/** O papel ao lado dos campos: o que foi citado de cada página, na ordem das páginas. O que não se achou em nenhuma vem por último. */
export function trechosDoPapel(ficha: FichaNaTela): TrechosDaPagina[] {
  const paginas = new Map<number | null, TrechosDaPagina>();
  const da = (pagina: number | null): TrechosDaPagina => {
    if (!paginas.has(pagina)) paginas.set(pagina, { pagina, trechos: [] });
    return paginas.get(pagina)!;
  };
  for (const c of ficha.campos) if (c.trecho) da(c.pagina).trechos.push({ chave: c.chave, rotulo: c.rotulo, trecho: c.trecho, clausula: c.clausula });
  // A página de uma pergunta aparece mesmo sem trecho: é lá que a pessoa vai conferir.
  for (const p of ficha.perguntas) if (p.pagina) da(p.pagina);
  return [...paginas.values()].sort((a, b) => (a.pagina ?? Infinity) - (b.pagina ?? Infinity));
}

/** "Foto, 2 páginas" / "PDF, 18 páginas (lidas da 1 à 9)". */
export function oQueFoiLido(arquivo: { paginas: number; lidas: number[] | null }, ehPdf: boolean): string {
  const total = `${ehPdf ? 'PDF' : 'Foto'}, ${arquivo.paginas === 1 ? 'uma página' : `${arquivo.paginas} páginas`}`;
  return arquivo.lidas ? `${total} (lidas: ${intervalos(arquivo.lidas)})` : total;
}

/** [1,2,3,7] → "1 a 3 e 7". */
export function intervalos(paginas: readonly number[]): string {
  const grupos: [number, number][] = [];
  for (const p of paginas) {
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && p === ultimo[1] + 1) ultimo[1] = p;
    else grupos.push([p, p]);
  }
  const partes = grupos.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a} e ${b}` : `${a} a ${b}`));
  return partes.length < 2 ? (partes[0] ?? '') : `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
}

/** "em 12 dias", "em 14 meses", "amanhã", "hoje", "há 3 dias": quanto falta, do jeito curto da lista. */
export function emQuanto(dias: number): string {
  if (!Number.isFinite(dias)) return '';
  if (dias === 0) return 'hoje';
  if (dias === 1) return 'amanhã';
  if (dias === -1) return 'ontem';
  const n = Math.abs(dias);
  const quanto = n > 60 ? `${Math.round(n / 30.44)} meses` : `${n} dias`;
  return dias > 0 ? `em ${quanto}` : `há ${quanto}`;
}
