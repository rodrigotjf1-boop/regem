// CARDÁPIO DE PAPEL — o que a tela decide, sem React (mig 616; protótipo `mockups/regem-cardapio-de-papel.html`, PA-1 a PA-12).
// A folha é montada no servidor (`backend/src/modules/cardapio-papel`); aqui ficam as opções com que a gaveta abre e os textos.
// `npm run check:cardapio-de-papel` confere com o servidor os campos que vão no pedido.
import { dataHoraNaLoja, hojeNaLoja } from './hoje-na-loja';
import { emLista } from './produto-varias-categorias';

export type TipoDaFolha = 'mesa' | 'porta' | 'braile';
export type OpcoesDaFolha = {
  tipo: TipoDaFolha;
  letra: 'normal' | 'grande';
  descricao: boolean;
  adicionais: boolean;
  alergenos: boolean;
  taxaServico: boolean;
  /** Pôr também o que está pausado à mão. */
  pausados: boolean;
  /** As categorias marcadas; `null` = todas (a categoria nova entra sozinha). */
  categorias: string[] | null;
};

/** O que a gaveta lê antes de imprimir. */
export type DadosDaGaveta = {
  categorias: Array<{ id: string; nome: string }>;
  pausados: string[];
  adicionaisPausados: string[];
  semPreco: string[];
  temAlergenos: boolean;
  /** `mudou`: algum preço da última folha já não é o de agora. */
  ultima: { saiuEm: string; quem: string | null; opcoes: OpcoesDaFolha; mudou: boolean } | null;
};

/** Uma folha que saiu e está com preço antigo ou com item que não existe mais (PA-7). Os preços vêm em centavos. */
export type FolhaVelha = {
  id: string;
  opcoes: OpcoesDaFolha;
  /** Só na folha de algumas categorias. */
  categorias: string[] | null;
  saiuEm: string;
  precos: Array<{ nome: string; de: number[]; para: number[] }>;
  quantosPrecos: number;
  sairam: string[];
  quantosSairam: number;
  entraram: string[];
  quantosEntraram: number;
};

export const FOLHAS: ReadonlyArray<{ tipo: TipoDaFolha; nome: string; dica: string }> = [
  { tipo: 'mesa', nome: 'Cardápio da mesa', dica: 'Folha A4 com as categorias, a descrição e o preço.' },
  { tipo: 'porta', nome: 'Lista de preços da porta', dica: 'Só o nome e o preço, para o lado de fora.' },
  { tipo: 'braile', nome: 'Texto para a gráfica de braile', dica: 'Um arquivo de texto com o nome, a descrição e o preço.' },
];

/** A lei na tela (PA-12): os lugares que pedem o papel, sem dizer que a loja está em dia. */
export const FRASE_DA_LEI =
  'O preço da folha é o do balcão. No estado do Rio, em Goiás, no Ceará e em Santa Catarina, e em cidades como Campinas e Belo Horizonte, a lei pede o cardápio de papel além do QR code.';

/** As opções com que a gaveta abre: as da última folha; sem nenhuma, o cardápio da mesa completo. */
export function opcoesIniciais(d: DadosDaGaveta): OpcoesDaFolha {
  const padrao: OpcoesDaFolha = {
    tipo: 'mesa',
    letra: 'normal',
    descricao: true,
    adicionais: true,
    alergenos: d.temAlergenos,
    taxaServico: false,
    pausados: false,
    categorias: null,
  };
  const u = d.ultima?.opcoes;
  if (!u) return padrao;
  // A categoria que não existe mais sai da marcação; sem nenhuma das antigas, valem todas.
  const marcadas = u.categorias?.filter((id) => d.categorias.some((c) => c.id === id)) ?? [];
  return {
    ...padrao,
    tipo: u.tipo,
    letra: u.letra,
    pausados: u.pausados,
    categorias: marcadas.length ? marcadas : null,
    // A lista da porta sai com estes quatro desligados: quem a imprimiu por último e agora quer a da mesa parte do padrão.
    ...(u.tipo === 'porta' ? {} : { descricao: u.descricao, adicionais: u.adicionais, alergenos: u.alergenos && d.temAlergenos, taxaServico: u.taxaServico }),
  };
}

/** Marca ou desmarca uma categoria. Todas marcadas = `null`. */
export function alternarCategoria(marcadas: string[] | null, id: string, todas: readonly string[]): string[] | null {
  const agora = marcadas ?? todas;
  const nova = todas.filter((x) => (x === id ? !agora.includes(x) : agora.includes(x)));
  return nova.length === todas.length ? null : nova;
}

/** O que está pausado à mão e fica fora da folha escolhida. A lista da porta não leva adicional. */
export function pausadosDaFolha(d: DadosDaGaveta, o: OpcoesDaFolha): string[] {
  const comAdicionais = o.adicionais && o.tipo !== 'porta';
  return [...d.pausados, ...(comAdicionais ? d.adicionaisPausados.map((n) => `${n} (adicional)`) : [])];
}

/** "A, B e C"; de seis em diante, "A, B, C, D, E e mais 7". */
export function resumirNomes(nomes: readonly string[], total = nomes.length): string {
  const mostrados = nomes.slice(0, 5);
  const resto = total - mostrados.length;
  return resto > 0 ? `${mostrados.join(', ')} e mais ${resto}` : emLista(mostrados);
}

/** Os preços de um item, em centavos: "R$ 20,00"; o adicional com preços diferentes, "R$ 3,00 e R$ 4,00". */
export const precoEmTexto = (centavos: readonly number[]) =>
  emLista(centavos.map((c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })));

const DIA = { day: '2-digit', month: '2-digit', year: 'numeric' } as const;

/** "12/12/2026", no fuso da loja. */
export const diaDaFolha = (saiuEm: string) => dataHoraNaLoja(saiuEm, DIA);

/** "Última folha: cardápio da mesa, 12/12/2026 às 15:10, por Ana. Os preços continuam os mesmos." */
export function fraseDaUltima(u: DadosDaGaveta['ultima']): string {
  if (!u) return 'Nenhuma folha saiu ainda.';
  const nome = FOLHAS.find((f) => f.tipo === u.opcoes.tipo)?.nome.toLowerCase() ?? 'cardápio';
  const quando = `${diaDaFolha(u.saiuEm)} às ${dataHoraNaLoja(u.saiuEm, { hour: '2-digit', minute: '2-digit' })}`;
  return `Última folha: ${nome}, ${quando}${u.quem ? `, por ${u.quem}` : ''}.${u.mudou ? '' : ' Os preços continuam os mesmos.'}`;
}

const NA_LOJA: Readonly<Record<TipoDaFolha, string>> = { mesa: 'O cardápio da mesa', porta: 'A lista de preços da porta', braile: 'O cardápio em braile' };
const contar = (n: number, um: string, varios: string) => (n ? `${n} ${n === 1 ? um : varios}` : '');

/** "O cardápio da mesa está com 2 preços antigos e 1 item que saiu do cardápio." */
export function tituloDaFolhaVelha(f: FolhaVelha): string {
  const quais = f.categorias?.length ? ` (${emLista(f.categorias)})` : '';
  const oQue = [
    contar(f.quantosPrecos, 'preço antigo', 'preços antigos'),
    contar(f.quantosSairam, 'item que saiu do cardápio', 'itens que saíram do cardápio'),
  ].filter(Boolean);
  return `${NA_LOJA[f.opcoes.tipo]}${quais} está com ${oQue.join(' e ')}.`;
}

/** O aviso depois de baixar. */
export const folhaPronta = (tipo: TipoDaFolha) => (tipo === 'braile' ? 'Texto pronto. Confira e mande à gráfica.' : 'Folha pronta. Confira e imprima.');

/** O nome do arquivo, o mesmo que o servidor dá (o cabeçalho dele não chega à tela, que fica em outro endereço). */
export function nomeDoArquivo(tipo: TipoDaFolha, hoje = hojeNaLoja()): string {
  if (tipo === 'braile') return `cardapio-para-braile-${hoje}.txt`;
  return `${tipo === 'porta' ? 'lista-de-precos' : 'cardapio-de-papel'}-${hoje}.pdf`;
}
