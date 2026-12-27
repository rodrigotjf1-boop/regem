import { A_CONFERIR, type Alcool, ASTERISCO, avisosDoPrato, oQueFalta, type SituacaoDoAviso, textoDoAviso } from '../../common/avisos-do-prato';
import type { TrocaDoRotulo } from '../../common/rotulo-do-insumo';
import type { AlergenosLidos } from './alergenos-do-cardapio';
import { nomeComCaraDeAlcool, pareceTerAlcool } from './cara-de-alcool';

// A CONFERÊNCIA DOS AVISOS DO PRATO (Cadastros › Cardápio › Avisos ao cliente e a gaveta do prato; mig 628; protótipo
// `mockups/regem-seguranca-dos-alimentos.html`, "Cardápio e etiqueta"). A mesma linha serve à lista, à gaveta e ao editor do produto: a
// situação, o que falta, de onde vem cada marca e o texto que o cliente lê, já prontos. A tela só mostra.
//
// AS MARCAS SAEM ESCRITAS: 'sim', 'nao' ou 'nao_informado'. Quem lê esta resposta (a tela, o Mister) nunca encontra um campo vazio que
// possa passar por "sem álcool".

export type MarcaEscrita = 'sim' | 'nao' | 'nao_informado';
export const marcaEscrita = (v: Alcool | boolean): MarcaEscrita => (v === 'sim' || v === true ? 'sim' : v === 'nao' || v === false ? 'nao' : 'nao_informado');

/** "Marina", "Marina e Rafael", "Marina, Rafael e mais 1": quem conferiu os rótulos deste prato, na ordem. */
export function quemConferiu(folhas: AlergenosLidos['folhas']): string | null {
  const nomes = [
    ...new Set(
      folhas
        .filter((f) => f.marcacao?.conferido && f.conferidoPor)
        .sort((a, b) => String(a.conferidoEm ?? '').localeCompare(String(b.conferidoEm ?? '')))
        .map((f) => f.conferidoPor!),
    ),
  ];
  if (!nomes.length) return null;
  if (nomes.length === 1) return nomes[0];
  if (nomes.length === 2) return `${nomes[0]} e ${nomes[1]}`;
  return `${nomes[0]}, ${nomes[1]} e mais ${nomes.length - 2}`;
}

/** Quem tem cara de álcool e ninguém respondeu: os insumos pelo nome, ou o próprio prato pelo nome e pelo NCM. Só vira pergunta. */
export function aPerguntarDoAlcool(produto: { nome: string; ncm: string | null }, a: AlergenosLidos): string[] {
  if (a.alcool !== null) return [];
  const insumos = a.respostasDoAlcool.filter((r) => r.alcool === null && nomeComCaraDeAlcool(r.nome)).map((r) => r.nome);
  if (insumos.length) return [...new Set(insumos)];
  return pareceTerAlcool(produto) ? [produto.nome] : [];
}

const daTroca = (t: TrocaDoRotulo | null, dia: (iso: string) => string) => (t ? { oQue: t.oQue, dia: t.em ? dia(t.em) : null } : null);

/** O que não se leu: o produto que a leitura não trouxe responde como quem ninguém marcou. */
const semLeitura = (): AlergenosLidos => ({
  ...avisosDoPrato({ folhas: [], ajuste: null, respostasDoAlcool: [], alcool: null, cru: null }),
  folhas: [],
  ajuste: null,
  respostasDoAlcool: [],
  proprio: { alcool: null, cru: null },
  usaAlcool: false,
});

/** A linha de um prato. `dia`: o dia do instante no fuso da loja. */
export function linhaDaConferencia(produto: { nome: string; ncm: string | null }, lido: AlergenosLidos | undefined, dia: (iso: string) => string) {
  const a = lido ?? semLeitura();
  const pareceAlcool = aPerguntarDoAlcool(produto, a);
  // Tudo conferido, mas o nome lembra bebida e ninguém respondeu: também espera uma pessoa. O cliente não lê nada sobre isso.
  const aviso: SituacaoDoAviso = a.aviso === 'ok' && pareceAlcool.length ? 'conferir' : a.aviso;
  return {
    situacao: a.situacao,
    origem: a.origem,
    contem: a.contem,
    podeConter: a.podeConter,
    naoInformados: a.naoInformados,
    gluten: a.gluten,
    lactose: a.lactose,
    faltaConferir: a.faltaConferir,
    ajuste: a.ajuste,
    folhas: a.folhas.map((f) => ({
      nome: f.nome,
      itemId: f.itemId,
      marcacao: f.marcacao,
      troca: daTroca(f.troca, dia),
      conferidoPor: f.conferidoPor,
      conferidoEm: f.conferidoEm ? dia(f.conferidoEm) : null,
      marcas: f.marcas,
    })),
    aviso,
    falta: oQueFalta(a, { temFolhas: a.folhas.length > 0, dia }) ?? (aviso === 'conferir' ? `${pareceAlcool[0]} parece ter álcool: confirme` : null),
    conferidoPor: quemConferiu(a.folhas),
    alcool: {
      resposta: marcaEscrita(a.alcool),
      de: a.alcoolDe,
      falta: a.alcoolFalta,
      parece: pareceAlcool,
      /** A marca do próprio prato e se ele responde por si (sem ficha, sem revenda e sem combo). */
      proprio: marcaEscrita(a.proprio.alcool),
      respondePorSi: !a.respostasDoAlcool.length,
      insumos: a.respostasDoAlcool.map((r) => ({ nome: r.nome, itemId: r.itemId, resposta: marcaEscrita(r.troca && r.alcool === 'nao' ? null : r.alcool), marcas: r.marcas })),
    },
    cru: { resposta: marcaEscrita(a.cru), proprio: marcaEscrita(a.proprio.cru) },
    /** O que o cliente lê, no mesmo texto em todo lugar; e as linhas que acompanham. */
    texto: textoDoAviso(a),
    aConferir: a.aviso === 'conferir' ? A_CONFERIR : null,
    asterisco: a.cru ? ASTERISCO : null,
  };
}
export type LinhaDaConferencia = ReturnType<typeof linhaDaConferencia>;
