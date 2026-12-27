import { type AlergenosDoProduto, alergenosDoProduto, alergenosParaORobo, type MarcacaoDeAlergenos, rotuloDoAlergeno, type SimNao } from './alergenos';
import { marcacaoComRotuloTrocado, textoDaTroca, type TrocaDoRotulo } from './rotulo-do-insumo';

// OS AVISOS DO PRATO (fase S2 da "Segurança dos alimentos"; protótipo `mockups/regem-seguranca-dos-alimentos.html`, SA-8 e SA-9; mig 628).
// Junta aos alérgenos (`alergenos.ts`, mig 454) as duas marcas novas e diz, num texto só, o que o cliente lê: no cardápio digital, no de
// papel, na página dos assistentes, na via do pacote e na resposta do atendente.
//
// CONTÉM ÁLCOOL (mora no insumo e chega ao prato pela ficha técnica, como os alérgenos). São TRÊS respostas:
//   'sim'  = alguém marcou, no insumo ou no prato;
//   'nao'  = todos os insumos do prato foram marcados "não" (ou o próprio prato, quando ele não tem ficha);
//   null   = ninguém disse. NUNCA é "sem álcool". Quem decidir por esta marca (tirar a bebida da venda pela internet, por exemplo)
//            trata o null como dúvida, e não como "não".
// O prato com ficha só SOMA: marcar "sim" nele vale; marcar "não" não responde pelos insumos que ninguém olhou.
//
// CRU OU MAL PASSADO é do prato (o mesmo hambúrguer pode sair ao ponto ou bem passado): leva o asterisco no nome e a frase da regra no pé
// do cardápio. O combo herda dos produtos que leva.
//
// A AUSÊNCIA NUNCA SE PRESUME: o texto só diz "não contém" ou "nenhum alérgeno" com TUDO conferido e nenhum rótulo trocado depois.

/** A resposta sobre o álcool. `null` é "não informado", e nunca "sem álcool". */
export type Alcool = SimNao | null;
/** O que está gravado na coluna: valor desconhecido (de uma versão futura, por exemplo) conta como "ninguém disse". */
export const lerAlcool = (v: unknown): Alcool => (v === 'sim' || v === 'nao' ? v : null);
export const lerCru = (v: unknown): boolean | null => (v === true || v === false ? v : null);

/** Um insumo do prato, para os alérgenos. */
export interface FolhaDoPrato {
  nome: string;
  itemId: string | null;
  marcacao: MarcacaoDeAlergenos | null;
  /** O rótulo trocou depois da conferência. */
  troca: TrocaDoRotulo | null;
}
/** Quem responde pelo álcool: um insumo do prato, ou um produto do combo. */
export interface RespostaDoAlcool {
  nome: string;
  itemId: string | null;
  alcool: Alcool;
  troca: TrocaDoRotulo | null;
}

/** 'sem' = falta conferir alguém; 'conferir' = estava tudo conferido, e um rótulo trocou; 'ok' = tudo conferido. */
export type SituacaoDoAviso = 'sem' | 'conferir' | 'ok';

export interface AvisosDoPrato extends AlergenosDoProduto {
  aviso: SituacaoDoAviso;
  alcool: Alcool;
  /** De onde vem o "contém álcool" (os insumos, os produtos do combo). */
  alcoolDe: string[];
  /** Quem ainda não respondeu sobre o álcool. */
  alcoolFalta: string[];
  cru: boolean | null;
  /** Os insumos cujo rótulo trocou depois da conferência. */
  trocas: { nome: string; itemId: string | null; troca: TrocaDoRotulo }[];
}

const unicos = (nomes: string[]): string[] => [...new Set(nomes)];

/** O álcool do prato (três respostas), por quem responde por ele e pela marca do próprio prato. */
export function alcoolDoPrato(respostas: readonly RespostaDoAlcool[], doPrato: Alcool): { alcool: Alcool; de: string[]; falta: string[] } {
  // O "não" era do rótulo antigo: com ele trocado, não se sabe mais. O "sim" continua valendo.
  const vale = (r: RespostaDoAlcool): Alcool => (r.troca && r.alcool === 'nao' ? null : r.alcool);
  const de = unicos(respostas.filter((r) => vale(r) === 'sim').map((r) => r.nome));
  const falta = unicos(respostas.filter((r) => vale(r) === null).map((r) => r.nome));
  if (de.length || doPrato === 'sim') return { alcool: 'sim', de, falta };
  if (!respostas.length) return { alcool: doPrato, de, falta };
  return { alcool: falta.length ? null : 'nao', de, falta };
}

/** Tudo o que se sabe do prato, e o que falta. */
export function avisosDoPrato(p: {
  folhas: readonly FolhaDoPrato[];
  ajuste: MarcacaoDeAlergenos | null;
  respostasDoAlcool: readonly RespostaDoAlcool[];
  /** A marca de álcool do próprio prato. */
  alcool: Alcool;
  /** A marca "cru ou mal passado" do próprio prato, e se algum produto do combo a tem. */
  cru: boolean | null;
  cruNoCombo?: boolean;
}): AvisosDoPrato {
  const trocadas = p.folhas.filter((f) => f.troca && f.marcacao?.conferido);
  const doProduto = alergenosDoProduto(
    p.folhas.map((f) => ({ nome: f.nome, marcacao: f.troca && f.marcacao?.conferido ? marcacaoComRotuloTrocado(f.marcacao) : f.marcacao })),
    p.ajuste,
  );
  const faltaAlguem = p.folhas.length ? p.folhas.some((f) => !f.marcacao?.conferido) : !p.ajuste?.conferido;
  const { alcool, de, falta } = alcoolDoPrato(p.respostasDoAlcool, p.alcool);
  return {
    ...doProduto,
    // A folha com o rótulo trocado deixa de contar como conferida, mas a resposta continua vindo da ficha.
    origem: trocadas.length ? 'ficha' : doProduto.origem,
    aviso: faltaAlguem ? 'sem' : trocadas.length ? 'conferir' : 'ok',
    alcool,
    alcoolDe: de,
    alcoolFalta: falta,
    cru: p.cruNoCombo ? true : p.cru,
    trocas: trocadas.map((f) => ({ nome: f.nome, itemId: f.itemId, troca: f.troca! })),
  };
}

// ───────────────────────── o que o cliente lê ─────────────────────────

export const NAO_INFORMADO = 'Alérgenos: não informado.';
export const NENHUM_DA_LISTA = 'Nenhum alérgeno da lista, segundo os rótulos.';
/** A linha que acompanha o texto enquanto ninguém confere o rótulo novo. Fica fora do texto copiado para os aplicativos. */
export const A_CONFERIR = 'A conferir: um ingrediente trocou de marca ou de fornecedor.';
/** A frase do pé do cardápio, com a letra da regra de São Paulo (Portaria CVS 3/2026, art. 65, II, página 16). */
export const ASTERISCO =
  'Estes itens são crus ou mal cozidos ou podem conter ingredientes crus ou mal cozidos. O consumo de carnes, aves, pescados, mariscos, frutos do mar ou ovos crus ou mal cozidos pode aumentar o risco de Doenças de Transmissão Hídrica e Alimentar (DTHA).';

/** O nome sem o "(glúten)" do rótulo da tela: o glúten tem a frase dele. */
const nomeNoTexto = (a: string): string => rotuloDoAlergeno(a).replace(/ \([^)]*\)$/, '');
const emMaiusculas = (lista: readonly string[]) => lista.map(nomeNoTexto).join(', ').toUpperCase();

/**
 * O texto do prato, o mesmo em todo lugar. Diz o que contém, o que pode conter e as três marcas que se afirmam (glúten, lactose e
 * álcool). O que não se sabe sai como "não informado"; a falta de resposta sobre o álcool não vira frase, porque não há o que afirmar.
 */
export function textoDoAviso(a: AvisosDoPrato): string {
  const partes: string[] = [];
  if (a.contem.length) partes.push(`CONTÉM: ${emMaiusculas(a.contem)}.`);
  if (a.podeConter.length) partes.push(`PODE CONTER: ${emMaiusculas(a.podeConter)}.`);
  if (!partes.length) partes.push(a.aviso === 'ok' ? NENHUM_DA_LISTA : NAO_INFORMADO);
  else if (a.aviso === 'sem') partes.push('Outros alérgenos: não informado.');
  if (a.gluten === 'sim') partes.push('Contém glúten.');
  if (a.lactose === 'sim') partes.push('Contém lactose.');
  if (a.alcool === 'sim') partes.push('Contém álcool.');
  return partes.join(' ');
}

/** O texto com a linha do rótulo trocado, para os lugares que têm uma linha só (o papel, a página dos assistentes). */
export const textoCompletoDoAviso = (a: AvisosDoPrato): string => (a.aviso === 'conferir' ? `${textoDoAviso(a)} ${A_CONFERIR}` : textoDoAviso(a));

/** O nome do prato como o cardápio escreve. O asterisco é só da tela e do papel: nunca vai ao carrinho, ao pedido nem à cozinha. */
export const nomeNoCardapio = (nome: string, a: Pick<AvisosDoPrato, 'cru'> | undefined): string => (a?.cru ? `${nome} *` : nome);

/** O que o cardápio digital recebe de cada prato. A página só escreve: a conta é toda daqui. */
export interface AvisosParaOCardapio {
  texto: string;
  /** A linha do rótulo trocado, quando há. */
  aConferir: string | null;
  cru: boolean;
}
export const avisosParaOCardapio = (a: AvisosDoPrato | undefined): AvisosParaOCardapio | null =>
  a ? { texto: textoDoAviso(a), aConferir: a.aviso === 'conferir' ? A_CONFERIR : null, cru: a.cru === true } : null;

/**
 * O que a busca do atendente devolve sobre o prato. Ele só usa quando o cliente PERGUNTA. O formato dos alérgenos é o de sempre
 * (`alergenosParaORobo`), com as marcas novas no fim. `usaAlcool` = a empresa já marcou o álcool em algum lugar: só aí o "não informado"
 * dele entra, para o campo de quem nunca usou a marca continuar igual.
 */
export function avisosParaORobo(a: AvisosDoPrato | undefined, o: { usaAlcool: boolean }): string {
  if (!a) return alergenosParaORobo(undefined);
  const partes = [alergenosParaORobo(a)];
  if (a.aviso === 'conferir') partes.push('um ingrediente trocou de marca ou de fornecedor e a loja ainda não conferiu o rótulo novo');
  if (a.alcool === 'sim') partes.push('contém álcool');
  else if (a.alcool === 'nao') partes.push('não contém álcool');
  else if (o.usaAlcool) partes.push('álcool: não informado pela loja');
  if (a.cru) partes.push('é cru ou mal passado, ou leva ingrediente cru ou mal passado');
  return partes.join('; ');
}

// ───────────────────────── o que falta ─────────────────────────

const ate3 = (nomes: string[]): string => (nomes.length <= 3 ? nomes.join(', ') : `${nomes.slice(0, 3).join(', ')} e mais ${nomes.length - 3}`);

/** O que falta neste prato, numa linha, ou nulo. `dia`: o dia do instante no fuso da loja. */
export function oQueFalta(a: AvisosDoPrato, o: { temFolhas: boolean; dia: (iso: string) => string }): string | null {
  if (a.aviso === 'ok') return null;
  if (a.aviso === 'conferir') {
    const [t, ...outras] = a.trocas;
    return `${textoDaTroca(t.nome, t.troca, o.dia)}${outras.length ? `, e mais ${outras.length}` : ''}`;
  }
  if (!o.temFolhas) return 'Sem ficha técnica: marque no próprio prato';
  const trocados = new Set(a.trocas.map((t) => t.nome));
  return `Falta informar: ${ate3(a.faltaConferir.filter((n) => !trocados.has(n)))}`;
}
