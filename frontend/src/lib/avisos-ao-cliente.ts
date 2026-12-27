// OS AVISOS AO CLIENTE NA TELA (Cadastros › Cardápio › Avisos ao cliente; fase S2 da "Segurança dos alimentos"; protótipo
// `mockups/regem-seguranca-dos-alimentos.html`, SA-8 e SA-9). Sem rede e sem React, para o `npm run check:alimentos` rodar as mesmas
// contas. A situação, o que falta e o texto que o cliente lê vêm prontos do servidor (`common/avisos-do-prato.ts`); aqui ficam a forma da
// resposta, a busca, a linha curta da lista, o que a foto do rótulo preenche e o que cada "Guardar" manda.
//
// A AUSÊNCIA NUNCA SE PRESUME: quem ninguém marcou aparece como "Não informado" em todo lugar, e nunca como "Não".
import { marcacaoDe, marcacaoVazia, rotuloDoAlergeno, type MarcacaoDeAlergenos, type SimNao } from './alergenos';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type MarcaEscrita = SimNao | 'nao_informado';
/** 'sem' = falta conferir alguém; 'conferir' = um rótulo trocou, ou o nome lembra bebida alcoólica; 'ok' = tudo conferido. */
export type SituacaoDoAviso = 'sem' | 'conferir' | 'ok';
export interface TrocaNaTela {
  oQue: 'marca' | 'fornecedor';
  dia: string | null;
}
export interface InsumoDoPrato {
  nome: string;
  /** Nulo: o ingrediente da ficha sem ligação com o estoque, ou o produto do combo que não tem ficha. */
  itemId: string | null;
  marcacao: unknown;
  troca: TrocaNaTela | null;
  conferidoPor: string | null;
  conferidoEm: string | null;
  /** As marcas do insumo no cadastro. A tela não as mostra: elas voltam com a resposta, e dizem de qual rótulo ela é. */
  marcas: string[];
}
export interface PratoDosAvisos {
  id: string;
  nome: string;
  categoria: string | null;
  tipo: string;
  temFicha: boolean;
  revenda: boolean;
  /** 'informado' = todos os alérgenos da lista têm resposta. */
  situacao: 'informado' | 'parcial' | 'nao_informado';
  origem: 'ficha' | 'mao' | 'nenhuma';
  contem: string[];
  podeConter: string[];
  gluten: SimNao | null;
  lactose: SimNao | null;
  ajuste: unknown;
  folhas: InsumoDoPrato[];
  aviso: SituacaoDoAviso;
  falta: string | null;
  conferidoPor: string | null;
  alcool: {
    resposta: MarcaEscrita;
    /** De onde vem o "contém álcool", e quem ainda não respondeu. */
    de: string[];
    falta: string[];
    /** Quem tem nome de bebida alcoólica e ninguém respondeu: só vira pergunta. */
    parece: string[];
    /** A marca do próprio prato, e se é ele quem responde (sem ficha, sem revenda e sem combo). */
    proprio: MarcaEscrita;
    respondePorSi: boolean;
    insumos: { nome: string; itemId: string | null; resposta: MarcaEscrita; marcas: string[] }[];
  };
  cru: { resposta: MarcaEscrita; proprio: MarcaEscrita };
  /** O que o cliente lê, no mesmo texto em todo lugar, e a linha do rótulo que trocou. */
  texto: string;
  aConferir: string | null;
  asterisco: string | null;
  seloContradiz: string | null;
}
export interface FaixaDosAvisos {
  tom: 'atencao' | 'info' | 'ok';
  titulo: string;
  texto: string;
  fontes: string[];
}
export interface AvisosDoCardapio {
  produtos: PratoDosAvisos[];
  /** Nula na leitura de um prato só. */
  faixa: FaixaDosAvisos | null;
  asterisco: { texto: string; fonte: string | null };
  /** O que a tela diz do iFood e da 99, só onde a regra do estado pede o aviso também neles. */
  nosAplicativos: string | null;
}

const MARCAS: readonly unknown[] = ['sim', 'nao', 'nao_informado'];
const ehPrato = (p: any): boolean =>
  typeof p?.id === 'string' &&
  typeof p.nome === 'string' &&
  ['sem', 'conferir', 'ok'].includes(p.aviso) &&
  typeof p.texto === 'string' &&
  [p.contem, p.podeConter, p.folhas, p.alcool?.de, p.alcool?.falta, p.alcool?.parece, p.alcool?.insumos].every(Array.isArray) &&
  MARCAS.includes(p.alcool.resposta) &&
  MARCAS.includes(p.cru?.resposta);
/** Corpo sem a lista, ou prato sem as marcas, é leitura que falhou: nunca vira "nada a avisar" (ERR-1927). */
export function conferirAvisos(v: unknown): AvisosDoCardapio {
  const r = v as any;
  if (!Array.isArray(r?.produtos) || typeof r.asterisco?.texto !== 'string' || !r.produtos.every(ehPrato)) throw new Error('');
  return r as AvisosDoCardapio;
}

// ───────────────────────────────────────────── a lista ─────────────────────────────────────────────

export const SITUACOES_DOS_AVISOS = [
  { id: 'sem', nome: 'Sem informação', chip: 'Sem informação', tom: 'critico' },
  { id: 'conferir', nome: 'Falta conferir', chip: 'Falta conferir', tom: 'aviso' },
  { id: 'ok', nome: 'Completos', chip: 'Completo', tom: 'ok' },
] as const;
export const situacaoDoAviso = (id: SituacaoDoAviso) => SITUACOES_DOS_AVISOS.find((s) => s.id === id)!;

/** O nome sem o "(glúten)" do rótulo da tela: o glúten tem a marca dele. */
const nomeCurto = (a: string): string => rotuloDoAlergeno(a).replace(/ \([^)]*\)$/, '').toLowerCase();
export const juntar = (l: readonly string[]): string => (l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);
/** "trigo, leite e ovos". */
export const alergenosDitos = (lista: readonly string[]): string => juntar(lista.map(nomeCurto));
/** "a, b, c e mais 2": a linha que não cresce com a ficha técnica. */
export const ate3 = (nomes: readonly string[]): string => (nomes.length <= 3 ? juntar(nomes) : `${nomes.slice(0, 3).join(', ')} e mais ${nomes.length - 3}`);

/** O nome como o cardápio escreve: o asterisco do prato cru ou mal passado. */
export const nomeNaTela = (p: Pick<PratoDosAvisos, 'nome' | 'cru'>): string => (p.cru.resposta === 'sim' ? `${p.nome} *` : p.nome);

/** A 2ª coluna da lista, em letra corrida. O texto do cliente, inteiro, está na gaveta. */
export function oQueAvisa(p: PratoDosAvisos): string {
  const contem = p.contem.length ? `Contém ${alergenosDitos(p.contem)}` : '';
  const pode = p.podeConter.length ? `${contem ? 'pode' : 'Pode'} conter ${alergenosDitos(p.podeConter)}` : '';
  const sabe = [contem, pode].filter(Boolean).join('; ');
  if (sabe) return p.aviso === 'sem' ? `${sabe}. Outros: não informado` : sabe;
  if (p.situacao !== 'informado') return 'Não informado';
  return p.conferidoPor ? `Nenhum alérgeno da lista, conferido por ${p.conferidoPor}` : 'Nenhum alérgeno da lista';
}

/** As marcas do prato que se afirmam. `forte`: as duas que o cliente precisa ver primeiro. */
export const marcasDoPrato = (p: PratoDosAvisos): { texto: string; forte: boolean }[] => [
  ...(p.gluten === 'sim' ? [{ texto: 'Glúten', forte: false }] : []),
  ...(p.lactose === 'sim' ? [{ texto: 'Lactose', forte: false }] : []),
  ...(p.alcool.resposta === 'sim' ? [{ texto: 'Álcool', forte: true }] : []),
  ...(p.cru.resposta === 'sim' ? [{ texto: 'Cru ou mal passado', forte: true }] : []),
];

export const DE_ONDE_VEM: Readonly<Record<PratoDosAvisos['origem'], string>> = {
  ficha: 'Pelos insumos',
  mao: 'Marcado no próprio prato',
  nenhuma: 'Ninguém marcou ainda',
};

const semAcento = (t: string): string =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
/** Pelo nome, pela categoria e pelo que o prato avisa ("leite", "glúten", "álcool", "cru"). */
export function casaComABusca(p: PratoDosAvisos, texto: string): boolean {
  const q = semAcento(texto);
  if (!q) return true;
  const alergenos = [...p.contem, ...p.podeConter].map(rotuloDoAlergeno);
  return [p.nome, p.categoria ?? '', ...alergenos, ...marcasDoPrato(p).map((m) => m.texto)].some((t) => semAcento(t).includes(q));
}

export const FILTRO_ALERGENO = ['Trigo', 'Leite', 'Ovos', 'Soja', 'Amendoim', 'Castanhas', 'Crustáceos', 'Peixes'] as const;
const CASTANHAS = ['Amêndoa', 'Avelã', 'Castanha-de-caju', 'Castanha-do-pará', 'Macadâmia', 'Nozes', 'Pecã', 'Pistache', 'Pinoli', 'Castanhas (outras)'];
export const temAlergeno = (p: PratoDosAvisos, a: string): boolean =>
  [...p.contem, ...p.podeConter].some((x) => (a === 'Castanhas' ? CASTANHAS.includes(x) : x === a));

// ───────────────────────────────────────────── a gaveta do prato ─────────────────────────────────────────────

/** O alto da gaveta: o que falta e o que o cliente lê enquanto isso. */
export function topoDoPrato(p: PratoDosAvisos): { tom: 'critico' | 'aviso' | 'ok'; titulo: string; texto: string } {
  if (p.aviso === 'sem')
    return {
      tom: 'critico',
      titulo: p.falta ?? 'Falta informar',
      texto: p.contem.length || p.podeConter.length ? 'O que falta sai como "não informado" para o cliente e o atendente.' : 'O cliente e o atendente leem "não informado".',
    };
  if (p.aviso === 'conferir')
    return {
      tom: 'aviso',
      titulo: p.falta ?? 'Falta conferir',
      texto: p.aConferir
        ? 'O aviso antigo continua, com "a conferir", até alguém olhar o rótulo novo.'
        : 'O nome lembra bebida alcoólica. O cliente não lê nada sobre isso até alguém responder.',
    };
  return {
    tom: 'ok',
    titulo: p.conferidoPor ? `Conferido por ${p.conferidoPor}` : 'Completo',
    texto: p.folhas.length ? 'Volta para "Falta conferir" sozinho se um insumo trocar de marca ou de fornecedor.' : 'É uma marca do próprio prato: mude aqui quando a receita mudar.',
  };
}

/** Um insumo cujo rótulo dá para conferir desta tela, com o que ainda falta nele. */
export interface AlvoDoRotulo {
  itemId: string;
  nome: string;
  /** A marcação gravada; nula para o insumo que só responde do álcool (os alérgenos vêm de quem o leva). */
  marcacao: MarcacaoDeAlergenos | null;
  conferidoPor: string | null;
  conferidoEm: string | null;
  troca: TrocaNaTela | null;
  alcool: MarcaEscrita;
  /** Falso no insumo feito na loja que só responde pelos alérgenos: o álcool é dos ingredientes dele, que aparecem na lista. */
  respondeDoAlcool: boolean;
  parece: boolean;
  marcas: string[];
  /** Nulo = nada em aberto. */
  falta: 'troca' | 'rotulo' | 'alcool' | null;
}
const ORDEM: Readonly<Record<string, number>> = { troca: 0, rotulo: 1, parece: 2, alcool: 3 };
/** Os insumos do prato, quem tem o que conferir primeiro: o rótulo que trocou, o que ninguém olhou, o nome de bebida e o álcool em branco. */
export function alvosDoRotulo(p: PratoDosAvisos): AlvoDoRotulo[] {
  const alcoolDe = new Map(p.alcool.insumos.filter((i) => i.itemId).map((i) => [i.itemId!, i]));
  const alvos = new Map<string, AlvoDoRotulo>();
  for (const f of p.folhas) {
    if (!f.itemId || alvos.has(f.itemId)) continue;
    const marcacao = marcacaoDe(f.marcacao);
    const alcool = alcoolDe.get(f.itemId)?.resposta ?? 'nao_informado';
    const parece = p.alcool.parece.includes(f.nome);
    // O insumo feito na loja já respondeu pelos alérgenos, e o álcool é dos ingredientes dele: não falta nada aqui.
    const faltaAlcool = alcoolDe.has(f.itemId) && alcool === 'nao_informado';
    alvos.set(f.itemId, {
      itemId: f.itemId,
      nome: f.nome,
      marcacao,
      conferidoPor: f.conferidoPor,
      conferidoEm: f.conferidoEm,
      troca: f.troca,
      alcool,
      respondeDoAlcool: alcoolDe.has(f.itemId),
      parece,
      marcas: f.marcas,
      falta: f.troca ? 'troca' : !marcacao.conferido ? 'rotulo' : faltaAlcool ? 'alcool' : null,
    });
  }
  for (const i of alcoolDe.values()) {
    if (alvos.has(i.itemId!)) continue;
    const parece = p.alcool.parece.includes(i.nome);
    alvos.set(i.itemId!, {
      itemId: i.itemId!,
      nome: i.nome,
      marcacao: null,
      conferidoPor: null,
      conferidoEm: null,
      troca: null,
      alcool: i.resposta,
      respondeDoAlcool: true,
      parece,
      marcas: i.marcas,
      falta: i.resposta === 'nao_informado' ? 'alcool' : null,
    });
  }
  const vez = (a: AlvoDoRotulo) => (a.falta === null ? 9 : ORDEM[a.falta === 'alcool' && a.parece ? 'parece' : a.falta]);
  return [...alvos.values()].sort((a, b) => vez(a) - vez(b));
}
/** O insumo que segura o prato fora do "Completo": é nele que o "Conferir" aparece. O álcool em branco sozinho não segura. */
export const seguraOPrato = (a: AlvoDoRotulo): boolean => a.falta === 'troca' || a.falta === 'rotulo' || a.parece;

const comMaiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
/** "08/01", do dia que o servidor já escreveu no fuso da loja. */
const diaCurto = (iso: string | null): string => (iso ? ` em ${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
const ditos = (m: Pick<MarcacaoDeAlergenos, 'contem' | 'podeConter'>): string =>
  [m.contem.length ? `contém ${alergenosDitos(m.contem)}` : '', m.podeConter.length ? `pode conter ${alergenosDitos(m.podeConter)}` : ''].filter(Boolean).join('; ');
/** O que se sabe do rótulo de um insumo, em uma linha. */
export function linhaDoInsumo(a: AlvoDoRotulo): string {
  const sabe = a.marcacao ? ditos(a.marcacao) : '';
  // O que o rótulo antigo dizia não se afirma do novo, nem o "nenhum".
  const conferido = `${a.troca ? 'pelo rótulo antigo, ' : ''}${sabe || 'nenhum alérgeno da lista'}`;
  const alergenos = !a.marcacao ? '' : a.marcacao.conferido ? comMaiuscula(conferido) : `Alérgenos: não informado${sabe ? ` (já marcado: ${sabe})` : ''}`;
  const alcool = !a.respondeDoAlcool ? '' : a.alcool === 'sim' ? 'Contém álcool' : a.alcool === 'nao' ? 'Não contém álcool' : 'Álcool: não informado';
  return `${[alergenos, alcool].filter(Boolean).join('. ')}.`;
}
/** Quem conferiu e quando, ou a troca que pede outra conferência. */
export function conferenciaDoInsumo(a: AlvoDoRotulo): string | null {
  if (a.troca) return `Trocou de ${a.troca.oQue}${diaCurto(a.troca.dia)}. Falta conferir o rótulo novo.`;
  return a.conferidoPor ? `Conferido por ${a.conferidoPor}${diaCurto(a.conferidoEm)}.` : null;
}
/** O que não tem insumo do estoque por trás: o ingrediente solto da ficha, ou o produto do combo que responde por si. */
export function linhaSemEstoque(p: Pick<PratoDosAvisos, 'tipo'>, f: InsumoDoPrato): string {
  const m = marcacaoDe(f.marcacao);
  if (m.conferido) return `${comMaiuscula(ditos(m) || 'nenhum alérgeno da lista')}.`;
  return p.tipo === 'combo'
    ? 'Não informado. Abra este item na lista, ou ligue o ingrediente ao estoque em Estoque › Fichas técnicas.'
    : 'Não informado. Falta ligar este ingrediente ao estoque, em Estoque › Fichas técnicas.';
}
/** Por que este insumo está em aberto, para o alto do diálogo. */
export function porQueConferir(a: AlvoDoRotulo): string {
  if (a.troca) return `Trocou de ${a.troca.oQue}${diaCurto(a.troca.dia)}. O rótulo novo pode dizer outra coisa.`;
  if (a.falta === 'rotulo') return 'Ninguém conferiu o rótulo ainda.';
  return a.parece ? 'O nome lembra bebida alcoólica, e ninguém respondeu.' : 'Falta dizer se tem álcool.';
}

/** O que a ficha técnica já diz que contém: não se desmarca no prato. */
export const contemPelosInsumos = (p: PratoDosAvisos): string[] => [
  ...new Set(p.folhas.flatMap((f) => (marcacaoDe(f.marcacao).conferido ? marcacaoDe(f.marcacao).contem : []))),
];

/** De onde vem a resposta do álcool, ou quem falta responder. */
export function deOndeVemOAlcool(p: PratoDosAvisos): string {
  const { resposta, de, falta, respondePorSi } = p.alcool;
  if (resposta === 'sim') return de.length ? `Marcado em ${ate3(de)}` : 'Marcado no próprio prato';
  if (resposta === 'nao') return respondePorSi ? 'Marcado no próprio prato' : 'Todos os insumos responderam que não';
  return respondePorSi || !falta.length ? 'Ninguém respondeu ainda' : `Falta responder: ${ate3(falta)}`;
}
/** De onde vem o "cru ou mal passado". */
export const deOndeVemOCru = (p: PratoDosAvisos): string =>
  p.cru.resposta !== 'sim' ? 'É do prato, e não do insumo' : p.cru.proprio === 'sim' ? 'É do prato. Leva o asterisco' : 'Vem de um produto do combo. Leva o asterisco';

export const RESPOSTA_ESCRITA: Readonly<Record<MarcaEscrita, string>> = { sim: 'Sim', nao: 'Não', nao_informado: 'Não informado' };
export const respostaDita = (m: MarcaEscrita): SimNao | null => (m === 'nao_informado' ? null : m);

// ───────────────────────────────────────────── a foto do rótulo ─────────────────────────────────────────────

export interface LeituraDoRotulo {
  contem: string[];
  podeConter: string[];
  gluten: SimNao | null;
  lactose: SimNao | null;
  /** A foto só propõe "sim": a falta da palavra no rótulo não diz que não tem. */
  alcool: 'sim' | null;
  frases: string[];
}
export interface FotoDoRotulo {
  lido: LeituraDoRotulo | null;
  motivo: string;
  texto: string;
}
export function conferirLeituraDoRotulo(v: unknown): FotoDoRotulo {
  const r = v as any;
  if (typeof r?.texto !== 'string' || (r.lido !== null && ![r.lido?.contem, r.lido?.podeConter, r.lido?.frases].every(Array.isArray))) throw new Error('');
  if (!r.lido) return { lido: null, motivo: String(r.motivo ?? ''), texto: r.texto };
  const { contem, podeConter, gluten, lactose } = marcacaoDe({ ...r.lido, conferido: true });
  const frases = r.lido.frases.filter((f: unknown): f is string => typeof f === 'string');
  return { lido: { contem, podeConter, gluten, lactose, alcool: r.lido.alcool === 'sim' ? 'sim' : null, frases }, motivo: String(r.motivo ?? ''), texto: r.texto };
}

const mesmaLista = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
export const mesmaMarcacao = (a: MarcacaoDeAlergenos, b: MarcacaoDeAlergenos): boolean =>
  a.conferido === b.conferido && a.gluten === b.gluten && a.lactose === b.lactose && mesmaLista(a.contem, b.contem) && mesmaLista(a.podeConter, b.podeConter);

const unir = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])];
const maisCuidadoso = (a: SimNao | null, b: SimNao | null): SimNao | null => (a === 'sim' || b === 'sim' ? 'sim' : (b ?? a));
/**
 * O que a foto leu SOMA ao que já está marcado: nada some por uma foto que não pegou a linha inteira, e entre "contém" e "não contém" fica
 * o "contém". O que mudou por causa dela pede o "conferi" de novo: só vale depois que uma pessoa olha.
 */
export function comALeitura(m: MarcacaoDeAlergenos, l: LeituraDoRotulo): MarcacaoDeAlergenos {
  const contem = unir(m.contem, l.contem);
  const nova = {
    ...m,
    contem,
    podeConter: unir(m.podeConter, l.podeConter).filter((a) => !contem.includes(a)),
    gluten: maisCuidadoso(m.gluten, l.gluten),
    lactose: maisCuidadoso(m.lactose, l.lactose),
  };
  return mesmaMarcacao(m, nova) ? m : { ...nova, conferido: false };
}

/** O formulário do rótulo. `marcacao` nula: os alérgenos não estão na tela (já conferidos, ou respondidos por quem leva este insumo). */
export interface FormularioDoRotulo {
  marcacao: MarcacaoDeAlergenos | null;
  alcool: SimNao | null;
}
/** Como o diálogo abre: a marcação de antes entra sem o "conferi", e o álcool em branco quando a resposta era do rótulo antigo. */
export function formularioDoRotulo(a: AlvoDoRotulo): FormularioDoRotulo {
  const soOAlcool = a.marcacao === null || (a.marcacao.conferido && !a.troca);
  return { marcacao: soOAlcool ? null : { ...a.marcacao!, conferido: false }, alcool: respostaDita(a.alcool) };
}
/** "Rever os alérgenos" que já estavam conferidos: a pessoa olha e confere de novo. */
export const reverOsAlergenos = (a: AlvoDoRotulo, f: FormularioDoRotulo): FormularioDoRotulo => (a.marcacao ? { ...f, marcacao: { ...a.marcacao, conferido: false } } : f);
/** A leitura entra no formulário. Com os alérgenos fora da tela, eles só aparecem se a foto trouxe algo que não estava marcado. */
export function formularioComALeitura(a: AlvoDoRotulo, f: FormularioDoRotulo, l: LeituraDoRotulo): FormularioDoRotulo {
  const base = f.marcacao ?? a.marcacao;
  const nova = base && comALeitura(base, l);
  return { marcacao: f.marcacao || nova !== base ? nova : null, alcool: l.alcool ?? f.alcool };
}

/** O que está marcado na tela e a foto não traz, e o contrário: é o que a pessoa olha de novo no rótulo. */
export function diferencasDaFoto(f: FormularioDoRotulo, lidas: readonly LeituraDoRotulo[]): string[] {
  if (!lidas.length) return [];
  const doAlcool = f.alcool !== 'sim' && lidas.some((l) => l.alcool === 'sim') ? ['A foto diz que contém álcool, e aqui não está marcado.'] : [];
  const m = f.marcacao;
  if (!m) return doAlcool;
  const naFoto = unir(lidas.flatMap((l) => l.contem), lidas.flatMap((l) => l.podeConter));
  const aqui = [...m.contem, ...m.podeConter];
  const soAqui = aqui.filter((a) => !naFoto.includes(a));
  const soNaFoto = naFoto.filter((a) => !aqui.includes(a));
  const diz = (campo: 'gluten' | 'lactose', v: SimNao) => lidas.some((l) => l[campo] === v);
  const contra = (campo: 'gluten' | 'lactose', nome: string): string[] => {
    if (m[campo] === 'sim' && diz(campo, 'nao') && !diz(campo, 'sim')) return [`A foto diz que não contém ${nome}, e aqui está que contém.`];
    if (m[campo] === 'nao' && diz(campo, 'sim')) return [`A foto diz que contém ${nome}, e aqui está que não contém.`];
    return [];
  };
  return [
    ...(soAqui.length ? [`Marcado aqui, e não achei na foto: ${alergenosDitos(soAqui)}.`] : []),
    ...(soNaFoto.length ? [`Está na foto, e não está marcado aqui: ${alergenosDitos(soNaFoto)}.`] : []),
    ...contra('gluten', 'glúten'),
    ...contra('lactose', 'lactose'),
    ...doAlcool,
  ];
}

// ───────────────────────────────────────────── o que cada "Guardar" manda ─────────────────────────────────────────────

export interface CorpoDoRotulo {
  alergenos?: MarcacaoDeAlergenos;
  alcool?: SimNao | null;
  marcas: string[];
}
/**
 * O rótulo de um insumo. Os alérgenos só vão depois do "conferi", e com eles vai a resposta do álcool como está na tela, também em branco:
 * a que valia para o rótulo antigo não passa para o novo. Sem o "conferi", vai só o álcool. Com o rótulo trocado e os alérgenos
 * conferidos antes, a resposta do álcool sozinha não valeria nada: ela continuaria sendo a do rótulo antigo.
 *
 * As marcas que a tela recebeu vão junto: a que entrar no cadastro com o diálogo aberto ninguém olhou, e continua pedindo conferência.
 */
export function corpoDoRotulo(a: AlvoDoRotulo, f: FormularioDoRotulo): { corpo: CorpoDoRotulo | null; dica: string } {
  const { marcas } = a;
  if (f.marcacao?.conferido)
    return { corpo: { alergenos: f.marcacao, alcool: f.alcool, marcas }, dica: f.alcool === null ? 'Guardo os alérgenos. O álcool fica "não informado".' : 'Guardo os alérgenos e a resposta do álcool.' };
  const soOAlcool: CorpoDoRotulo | null = f.alcool !== null && f.alcool !== respostaDita(a.alcool) ? { alcool: f.alcool, marcas } : null;
  if (!f.marcacao) return { corpo: soOAlcool, dica: soOAlcool ? 'Guardo a resposta do álcool.' : 'Responda se este insumo tem álcool.' };
  if (a.troca && a.marcacao?.conferido) return { corpo: null, dica: 'O rótulo trocou: olhe o novo e marque "Conferi o rótulo".' };
  return soOAlcool
    ? { corpo: soOAlcool, dica: 'Guardo só a resposta do álcool. Para guardar os alérgenos, marque "Conferi o rótulo".' }
    : { corpo: null, dica: 'Marque o que o rótulo diz e "Conferi o rótulo", ou responda só do álcool.' };
}

/** As marcas do próprio prato, como estão no formulário. */
export interface FormularioDoPrato {
  ajuste: MarcacaoDeAlergenos;
  alcool: SimNao | null;
  cru: SimNao | null;
}
export const formularioDoPrato = (p: PratoDosAvisos): FormularioDoPrato => ({
  ajuste: marcacaoDe(p.ajuste),
  alcool: respostaDita(p.alcool.proprio),
  cru: respostaDita(p.cru.proprio),
});
export interface CorpoDoPrato extends Record<string, unknown> {
  alergenosAjuste?: MarcacaoDeAlergenos | null;
  alcool?: SimNao | null;
  cru?: boolean | null;
}
/** As marcas do próprio prato: só o que mudou; nulo = nada mudou. O que já vem dos insumos não se grava outra vez no prato. */
export function corpoDoPrato(p: PratoDosAvisos, f: FormularioDoPrato): CorpoDoPrato | null {
  const jaVem = contemPelosInsumos(p);
  const ajuste = { ...f.ajuste, contem: f.ajuste.contem.filter((a) => !jaVem.includes(a)) };
  const gravado = marcacaoDe(p.ajuste);
  const antes = { ...gravado, contem: gravado.contem.filter((a) => !jaVem.includes(a)) };
  const mudou: CorpoDoPrato = {
    ...(mesmaMarcacao(ajuste, antes) ? {} : { alergenosAjuste: marcacaoVazia(ajuste) ? null : ajuste }),
    ...(f.alcool === respostaDita(p.alcool.proprio) ? {} : { alcool: f.alcool }),
    ...(f.cru === respostaDita(p.cru.proprio) ? {} : { cru: f.cru === null ? null : f.cru === 'sim' }),
  };
  return Object.keys(mudou).length ? mudou : null;
}
