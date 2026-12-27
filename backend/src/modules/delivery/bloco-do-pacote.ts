import { ALERGENOS, CEREAIS_COM_GLUTEN, rotuloDoAlergeno } from '../../common/alergenos';
import type { AvisosDoPrato } from '../../common/avisos-do-prato';
import { textoNaVia } from '../../common/texto-na-via';
import { exigencia, nomeDoEstadoDaNorma } from '../cozinha/regras-da-cozinha';
import type { LinguagemDaImpressora } from '../producao-pedido/documento-da-impressora';

// O QUE O PACOTE DA ENTREGA DIZ (fase S2 da "Segurança dos alimentos"; protótipo `mockups/regem-seguranca-dos-alimentos.html`, "O pacote da entrega"): o
// que os pratos dele contêm, a frase do consumo imediato e a do lacre. Em São Paulo as duas frases são obrigatórias a partir de 01/02/2027
// (Portaria CVS 3/2026, arts. 112 e 113, página 23). Sai na via que já vai no pacote ou, na loja que preferir, numa etiqueta à parte.
//
// O prato que ninguém informou aparece pelo nome como "não informado": o pacote nunca dá a entender que ele não tem nada.

export const FRASE_DO_CONSUMO = 'Produto para consumo imediato.';
export const FRASE_DO_LACRE = 'Se o lacre estiver rompido, não consuma.';
export const ADICIONAIS_PODEM_MUDAR = 'Os adicionais podem mudar os alérgenos.';

export interface PratoDoPacote {
  nome: string;
  /** Nulo = o Regem não sabe nada deste prato (o item sem produto ligado, por exemplo). */
  avisos: AvisosDoPrato | null;
}

const juntar = (itens: readonly string[]) => (itens.length <= 1 ? itens.join('') : `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`);
const minusculo = (a: string) => rotuloDoAlergeno(a).replace(/ \([^)]*\)$/, '').toLowerCase();
const unicos = (nomes: readonly string[]) => [...new Set(nomes)];
/** Os nomes, sem virar uma bula: três e a conta do resto. */
const nomes = (lista: readonly string[]) => {
  const u = unicos(lista);
  return u.length <= 3 ? u.join(', ') : `${u.slice(0, 3).join(', ')} e mais ${u.length - 3}`;
};
const naOrdem = (lista: readonly string[]) => ALERGENOS.filter((a) => lista.includes(a));

/** O que o pacote contém, em linhas curtas, pela soma dos pratos dele. */
export function avisosDoPacote(pratos: readonly PratoDoPacote[], o: { comAdicionais?: boolean } = {}): string[] {
  if (!pratos.length) return [];
  const com = pratos.map((p) => p.avisos).filter((a): a is AvisosDoPrato => a !== null);
  const contem = naOrdem(com.flatMap((a) => a.contem));
  const pode = naOrdem(com.flatMap((a) => a.podeConter)).filter((a) => !contem.includes(a));
  const lista = contem.map(minusculo);
  // O glúten já está dito no trigo, e a lactose no leite: a palavra só entra quando nada na frase a carrega.
  if (com.some((a) => a.gluten === 'sim') && !contem.some((a) => CEREAIS_COM_GLUTEN.includes(a))) lista.push('glúten');
  if (com.some((a) => a.lactose === 'sim') && !contem.includes('Leite')) lista.push('lactose');
  if (com.some((a) => a.alcool === 'sim')) lista.push('álcool');
  const linhas: string[] = [];
  if (lista.length) linhas.push(`Contém ${juntar(lista)}`);
  if (pode.length) linhas.push(`Pode conter ${juntar(pode.map(minusculo))}`);
  const crus = pratos.filter((p) => p.avisos?.cru).map((p) => p.nome);
  if (crus.length) linhas.push(`Cru ou mal passado: ${nomes(crus)}`);
  const sem = pratos.filter((p) => !p.avisos || p.avisos.aviso === 'sem').map((p) => p.nome);
  const conferir = pratos.filter((p) => p.avisos?.aviso === 'conferir').map((p) => p.nome);
  if (sem.length) linhas.push(!linhas.length && unicos(sem).length === unicos(pratos.map((p) => p.nome)).length ? 'Alérgenos: não informado' : `Alérgenos não informados: ${nomes(sem)}`);
  if (conferir.length) linhas.push(`Alérgenos a conferir: ${nomes(conferir)}`);
  if (!linhas.length) linhas.push('Nenhum alérgeno da lista, segundo os rótulos');
  if (o.comAdicionais) linhas.push(ADICIONAIS_PODEM_MUDAR);
  return linhas;
}

/** O que a regra do estado da loja diz do lacre e da frase, para a tela dos ajustes. */
export function regraDoPacote(uf: string | null, hoje: string): { obrigatoria: boolean; texto: string; ajuda: string; fontes: string[] } {
  const [lacre, frase] = [exigencia('pacote_lacre', uf, hoje), exigencia('pacote_frase', uf, hoje)];
  const fontes = [lacre.fonte, frase.fonte].filter((f): f is string => f !== null);
  const sai = 'Sai na via do pacote.';
  if (uf && lacre.situacao !== 'nao_pede') {
    const estado = nomeDoEstadoDaNorma(uf);
    const dia = lacre.desde!;
    const quando = `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
    return lacre.situacao === 'vem'
      ? { obrigatoria: false, texto: `A partir de ${quando}, todo pacote leva o lacre e a frase.`, ajuda: `${sai} Em ${estado}, é obrigatória a partir de ${quando}.`, fontes }
      : { obrigatoria: true, texto: `Em ${estado}, todo pacote leva o lacre e a frase.`, ajuda: `${sai} Em ${estado}, é obrigatória.`, fontes };
  }
  const ajudaTambem = 'O lacre ajuda quando o cliente diz que o pacote chegou aberto.';
  return {
    obrigatoria: false,
    texto: uf ? 'Aqui a regra não pede o lacre. Ele ajuda quando o cliente diz que o pacote chegou aberto.' : `Não sei o estado desta loja, e a regra do pacote muda com ele. ${ajudaTambem}`,
    ajuda: uf ? `${sai} Aqui a regra não pede.` : `${sai} Não sei o estado desta loja, e a regra muda com ele.`,
    fontes,
  };
}

/** O bloco inteiro: o que contém e as duas frases. É o que a via e a etiqueta imprimem. */
export const blocoDoPacote = (pratos: readonly PratoDoPacote[], o: { comAdicionais?: boolean } = {}): string[] => [
  ...avisosDoPacote(pratos, o),
  FRASE_DO_CONSUMO,
  FRASE_DO_LACRE,
];

/** A etiqueta à parte do pacote, na loja que escolheu uma impressora para ela: de que pedido é e o mesmo bloco da via. */
export interface DadosDaEtiquetaDoPacote {
  /** "Pedido 4830". */
  titulo: string;
  loja: string | null;
  /** "iFood 6214", no pedido que veio de fora: é o número que o entregador do canal procura. */
  canal: string | null;
  pratos: readonly string[];
  linhas: readonly string[];
  /** Largura e altura em milímetros ("60x40"), as do modelo da etiqueta da loja. */
  tamanho: string | null | undefined;
  linguagem: LinguagemDaImpressora;
}

// As medidas do desenho simples da etiquetadora (`edge/escpos.mjs`): 8 pontos por milímetro, a margem, o alto e o passo de cada linha,
// com a letra mais larga (toda em maiúsculas). A Zebra e a Argox não quebram a linha nem param no fim da etiqueta: quem mede é aqui.
const PONTOS_POR_MM = 8;
const MARGEM = 14;
const ALTO = 12;
const FORTE = { letra: 17.3, passo: 38 };
const COMUM = { letra: 14, passo: 32 };
interface LinhaDaEtiqueta {
  texto: string;
  forte: boolean;
}

function quebrar(texto: string, colunas: number): string[] {
  const linhas: string[] = [];
  let atual = '';
  for (const inteira of texto.split(' ')) {
    let palavra = inteira;
    // A palavra maior que a etiqueta se divide: cortada, ela sumiria do papel.
    while (palavra.length > colunas) {
      if (atual) linhas.push(atual);
      atual = '';
      linhas.push(palavra.slice(0, colunas));
      palavra = palavra.slice(colunas);
    }
    if (!palavra) continue;
    if (atual && atual.length + 1 + palavra.length > colunas) {
      linhas.push(atual);
      atual = palavra;
    } else atual = atual ? `${atual} ${palavra}` : palavra;
  }
  if (atual) linhas.push(atual);
  return linhas;
}

/**
 * As etiquetas do pacote, prontas para a fila. Na bobina sai uma só: ela quebra a linha e vai até o fim. Na Zebra e na Argox o texto é
 * quebrado na largura; se não couber na altura, saem os nomes dos pratos (a via já os traz) e, ainda assim não cabendo, o bloco segue
 * noutra etiqueta com "1 de 2" — nunca cortado.
 */
export function etiquetasDoPacote(d: DadosDaEtiquetaDoPacote): string[] {
  const medida = /(\d+)\s*x\s*(\d+)/i.exec(String(d.tamanho ?? ''));
  const [largura, altura] = medida ? [Number(medida[1]), Number(medida[2])] : [40, 40];
  const limpas = (linhas: readonly (string | null)[]) => linhas.map(textoNaVia).filter(Boolean);
  const titulo = limpas([d.titulo, d.loja]).join(' - ');
  const canal = limpas([d.canal]);
  const pratos = limpas([nomes(d.pratos)]);
  const bloco = limpas(d.linhas);
  const montar = (linhas: readonly LinhaDaEtiqueta[]) => [`@ETIQUETA:${largura}x${altura}`, ...linhas.map((l) => (l.forte ? `@B${l.texto}` : l.texto))].join('\n');
  const comuns = (linhas: readonly string[]): LinhaDaEtiqueta[] => linhas.map((texto) => ({ texto, forte: false }));
  if (d.linguagem === 'escpos') return [montar([{ texto: titulo, forte: true }, ...comuns([...canal, ...pratos, ...bloco])])];

  const naLargura = (texto: string, letra: number) => quebrar(texto, Math.max(1, Math.floor((largura * PONTOS_POR_MM - 2 * MARGEM) / letra)));
  const cabeca: LinhaDaEtiqueta[] = [
    ...naLargura(titulo, FORTE.letra).map((texto) => ({ texto, forte: true })),
    ...comuns(canal.flatMap((t) => naLargura(t, COMUM.letra))),
  ];
  const alturaDaCabeca = cabeca.reduce((soma, l) => soma + (l.forte ? FORTE.passo : COMUM.passo), 0);
  const distribuir = (textos: readonly string[], contagem: number): string[][] => {
    const cabem = Math.max(1, Math.floor((altura * PONTOS_POR_MM - ALTO - alturaDaCabeca - contagem) / COMUM.passo));
    const folhas: string[][] = [[]];
    for (const texto of textos) {
      let resto = naLargura(texto, COMUM.letra);
      while (resto.length) {
        const folha = folhas[folhas.length - 1];
        const livres = cabem - folha.length;
        if (resto.length <= livres) {
          folha.push(...resto);
          break;
        }
        // A frase que cabe inteira na etiqueta seguinte não se parte no meio.
        if (livres > 0 && resto.length > cabem) {
          folha.push(...resto.slice(0, livres));
          resto = resto.slice(livres);
        }
        folhas.push([]);
      }
    }
    return folhas;
  };
  for (const textos of [[...pratos, ...bloco], bloco]) {
    const folhas = distribuir(textos, 0);
    if (folhas.length === 1) return [montar([...cabeca, ...comuns(folhas[0])])];
  }
  const folhas = distribuir(bloco, COMUM.passo);
  return folhas.map((linhas, i) => montar([...cabeca, ...comuns([`${i + 1} de ${folhas.length}`, ...linhas])]));
}
