import { dataNoFuso } from '../../common/data';
import { diaQueExiste } from '../vaga-clt/conferencia-da-vaga';
import { daLoja, naLoja } from '../vencimentos/leitor/ao-guardar';
import type { DataDoPapel } from '../vencimentos/leitor/contas';
import type { ContaDoMes } from '../vencimentos/leitor/conta-do-mes';
import { semDadoDePessoa } from '../vencimentos/leitor/dado-de-pessoa';
import { catalogoDoTipo, lerCampoDaPessoa, numeroDoPapel, type CampoLido, type Pergunta, type TipoDaParte } from '../vencimentos/leitor/ficha';
import type { FichaNaTela } from '../vencimentos/leitor/ficha-recebida';
import { FRASES_DO_LEITOR, LIMITE_DE_PAGINAS, consumoDoTipo, familiaDoTipo, type Familia } from '../vencimentos/leitor/leitor.regras';
import type { LeituraDaTela } from '../vencimentos/leitor/leitor.service';
import type { ParaConferir } from '../vencimentos/leitor/para-conferir';
import { soLetrasENumeros } from '../vencimentos/leitor/pdf-minimo';
import type { ParaQuem, TextoParaMandar } from '../vencimentos/leitor/texto-para-mandar';
import { dataNaTela, tipoDePapel } from '../vencimentos/vencimentos.regras';
import { datasDitas } from './mister-acoes-vencimentos';
import { CABE_COM_BOTOES } from './mister-contas';
import { botoesDaProposta } from './mister-procedimentos';
import { primeiroNome } from './mister.regras';

// O PAPEL DA LOJA NA CONVERSA DO MISTER (leitor de documentos, fase LD3; protótipo `mockups/regem-leitor-de-documentos.html`, "No
// celular"). Só texto e regra: quem faz é o `MisterLeitorService`, pelos mesmos serviços da tela.
//
//  • Só existe com `LEITOR_DE_PAPEIS` ligada.
//  • O que está no papel quem escreve é o código, a partir da ficha conferida. Quando o papel CHEGA, o texto dele não vai à IA que tem
//    ferramentas: ela sabe que papel é, de que loja, a data que decide e os botões que a pessoa viu. Quando a pessoa PERGUNTA, a IA
//    recebe os campos da ficha, conferidos e em formato fechado, como dado.
//  • Guardar, ler o papel comprido e trocar a conta do mês são sempre o toque de quem mandou o papel. Nada é pago, lançado ou mandado.

// ───────────────────────────── o papel em conversa ─────────────────────────────

/** Uma foto da conversa. A hora em que ela chegou dá a ordem das páginas: o WhatsApp não garante a entrega na ordem. */
export interface FotoDaConversa {
  id: string;
  em: number;
}
/** De onde sai o arquivo: as fotos (ou o PDF) que a pessoa mandou, a caixa do presidente ou o papel que já está guardado. */
export type FonteDoPapel =
  | { de: 'foto'; midias: FotoDaConversa[]; hash: string; jpeg: boolean }
  | { de: 'caixa'; mandadoId: string; hash: string }
  | { de: 'guardado'; papelId: string; hash: string | null; versaoLida: string };

/** loja = falta dizer de que loja é; preco = espera o "Ler"; lido = a ficha espera o "Guardar"; suspeito = pede Pix para uma pessoa. */
export type FaseDoPapel = 'loja' | 'preco' | 'lido' | 'suspeito';
export const FASES_DO_PAPEL: readonly FaseDoPapel[] = ['loja', 'preco', 'lido', 'suspeito'];
/** O que o papel novo é do que já está guardado: outro papel, o que substitui aquele, ou um aditivo dele. */
export type ComoEntra = 'novo' | 'renova' | 'aditivo';

export interface OutroPapel {
  id: string;
  nome: string;
  venceEm: string | null;
  /** A folga dele: o papel que o renova fica com a mesma, se a pessoa não disser outra. */
  folgaDias: number | null;
}

/** O papel que espera a resposta da pessoa. Mora nos parâmetros da proposta `guardar_papel`, em `lido`. */
export interface PapelNaConversa {
  fase: FaseDoPapel;
  fonte: FonteDoPapel;
  tipo: string | null;
  lojaId: string | null;
  loja: string | null;
  numero: string | null;
  orgao: string | null;
  /** Só nos papéis sem campos próprios: nos outros, a data sai dos campos. */
  venceEm: string | null;
  /** Quantos dias antes, quando a pessoa disse. */
  folgaDias: number | null;
  ficha: FichaNaTela | null;
  paginas: number | null;
  aLer: number | null;
  preco: string | null;
  outro: OutroPapel | null;
  como: ComoEntra | null;
  /** Já há a conta deste mês: `true` = trocar, `false` = guardar o papel e manter o histórico. */
  trocarConta: boolean | null;
  /** Quem mandou para a caixa. */
  mandadoPor: string | null;
  /** Só no suspeito: o porquê, escrito pelo código, para o cartão poder sair de novo. */
  aviso: { titulo: string; linhas: string[] } | null;
}

export const papelVazio = (fonte: FonteDoPapel): PapelNaConversa => ({
  fase: 'loja',
  fonte,
  tipo: null,
  lojaId: null,
  loja: null,
  numero: null,
  orgao: null,
  venceEm: null,
  folgaDias: null,
  ficha: null,
  paginas: null,
  aLer: null,
  preco: null,
  outro: null,
  como: null,
  trocarConta: null,
  mandadoPor: null,
  aviso: null,
});

const ehObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const texto = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const inteiro = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);

function lerAFonte(v: unknown): FonteDoPapel | null {
  if (!ehObjeto(v)) return null;
  const hash = texto(v.hash);
  if (v.de === 'foto' && hash && Array.isArray(v.midias)) {
    const midias = v.midias.filter(ehObjeto).map((m) => ({ id: texto(m.id) ?? '', em: typeof m.em === 'number' && Number.isFinite(m.em) ? m.em : 0 }));
    return midias.length && midias.every((m) => m.id) ? { de: 'foto', midias, hash, jpeg: v.jpeg === true } : null;
  }
  if (v.de === 'caixa' && hash && texto(v.mandadoId)) return { de: 'caixa', mandadoId: String(v.mandadoId), hash };
  if (v.de === 'guardado' && texto(v.papelId)) return { de: 'guardado', papelId: String(v.papelId), hash, versaoLida: texto(v.versaoLida) ?? '' };
  return null;
}

/** O papel como está na proposta, só com os campos que se conhecem. `null` = a proposta não é do leitor. */
export function lerPapelNaConversa(parametros: unknown): PapelNaConversa | null {
  const x = ehObjeto(parametros) ? parametros.lido : null;
  const fonte = ehObjeto(x) ? lerAFonte(x.fonte) : null;
  if (!ehObjeto(x) || !fonte || !(FASES_DO_PAPEL as readonly unknown[]).includes(x.fase)) return null;
  const outro =
    ehObjeto(x.outro) && texto(x.outro.id)
      ? { id: String(x.outro.id), nome: texto(x.outro.nome) ?? 'o papel', venceEm: texto(x.outro.venceEm), folgaDias: inteiro(x.outro.folgaDias) }
      : null;
  const aviso =
    ehObjeto(x.aviso) && texto(x.aviso.titulo)
      ? { titulo: String(x.aviso.titulo), linhas: Array.isArray(x.aviso.linhas) ? x.aviso.linhas.filter((l): l is string => typeof l === 'string') : [] }
      : null;
  return {
    fase: x.fase as FaseDoPapel,
    fonte,
    tipo: texto(x.tipo),
    lojaId: texto(x.lojaId),
    loja: texto(x.loja),
    numero: texto(x.numero),
    orgao: texto(x.orgao),
    venceEm: texto(x.venceEm),
    folgaDias: inteiro(x.folgaDias),
    ficha: ehObjeto(x.ficha) ? (x.ficha as unknown as FichaNaTela) : null,
    paginas: inteiro(x.paginas),
    aLer: inteiro(x.aLer),
    preco: texto(x.preco),
    outro,
    como: x.como === 'novo' || x.como === 'renova' || x.como === 'aditivo' ? x.como : null,
    trocarConta: typeof x.trocarConta === 'boolean' ? x.trocarConta : null,
    mandadoPor: texto(x.mandadoPor),
    aviso,
  };
}

/**
 * O papel com o que a leitura trouxe, pronto para o cartão: os campos, o preço de ler ou o aviso do que pede Pix para uma pessoa.
 * `null` = a leitura deu outra coisa (já guardado, não é papel da loja, não saiu).
 */
export function comALeitura(p: PapelNaConversa, lida: LeituraDaTela & { versaoLida?: string }): PapelNaConversa | null {
  switch (lida.situacao) {
    case 'lido': {
      const ficha = 'leitura' in lida ? lida.leitura.ficha : null;
      const fonte: FonteDoPapel = p.fonte.de === 'guardado' ? { ...p.fonte, versaoLida: lida.versaoLida ?? p.fonte.versaoLida } : p.fonte;
      return { ...p, fase: 'lido', fonte, tipo: lida.tipo, numero: lida.numero, orgao: lida.orgao, venceEm: ficha ? null : lida.venceEm, ficha };
    }
    case 'preco':
      return { ...p, fase: 'preco', paginas: lida.paginas, aLer: lida.aLer, preco: lida.preco };
    case 'suspeito':
      return { ...p, fase: 'suspeito', tipo: lida.tipo, numero: lida.numero, orgao: lida.orgao, aviso: { titulo: lida.titulo, linhas: lida.linhas } };
    default:
      return null;
  }
}

/** O que sai da ficha para o cartão: a conta é do servidor (`LeitorService`), a mesma da tela. */
export interface VisaoDoPapel {
  datas: readonly DataDoPapel[];
  conferir: readonly ParaConferir[];
  contaDoMes: ContaDoMes | null;
  mandar: TextoParaMandar | null;
}
/** O papel que ainda não foi lido, ou que não dá para mostrar: sem data, sem linha e sem texto. */
export const SEM_CONTA: VisaoDoPapel = { datas: [], conferir: [], contaDoMes: null, mandar: null };

/** O WhatsApp entrega cada página como uma mensagem: até dez fotos viram um papel só. */
const MAX_PAGINAS_EM_FOTO = 10;
/** As duas fotos podem ser páginas do mesmo papel: da mesma loja e do mesmo tipo, ou uma delas sem cabeçalho (a segunda página). */
export function podemSerOMesmoPapel(a: PapelNaConversa, b: PapelNaConversa): boolean {
  if (a.fase !== 'lido' || b.fase !== 'lido' || a.fonte.de !== 'foto' || b.fonte.de !== 'foto' || !a.fonte.jpeg || !b.fonte.jpeg || a.lojaId !== b.lojaId) return false;
  const daPrimeira = new Set(a.fonte.midias.map((m) => m.id));
  if (b.fonte.midias.some((m) => daPrimeira.has(m.id)) || a.fonte.midias.length + b.fonte.midias.length > MAX_PAGINAS_EM_FOTO) return false;
  return a.tipo === b.tipo || a.tipo === 'outro' || b.tipo === 'outro';
}
/** As páginas das duas, na ordem em que chegaram. */
export const paginasDasDuas = (a: FonteDoPapel, b: FonteDoPapel): FotoDaConversa[] =>
  [...(a.de === 'foto' ? a.midias : []), ...(b.de === 'foto' ? b.midias : [])].sort((x, y) => x.em - y.em);

/** O alvará, a licença e o comprovante de serviço se renovam: o novo dá baixa no que já está guardado, sem perguntar. */
export const renovaSozinho = (tipo: string | null): boolean => {
  const familia = familiaDoTipo(tipo);
  return !!tipo && tipo !== 'outro' && (familia === null || familia === 'servico');
};
/** O contrato, o seguro e a convenção: o papel novo pode ser a renovação, um aditivo ou outro papel, e só a pessoa sabe. */
export const perguntaOQueE = (tipo: string | null): boolean => ['aluguel', 'seguro', 'convencao'].includes(familiaDoTipo(tipo) ?? '');

// ───────────────────────────── os botões ─────────────────────────────

/** `papel:<ação>:<id>[:<resto>]`. A entrada do WhatsApp e a tela "Para você" entregam pelo prefixo. */
export const PREFIXO_DO_PAPEL = 'papel:';
/** Da proposta: a loja, ler, guardar sem ler, o texto, o que o papel é, a conta do mês e juntar as fotos. */
export const TOQUES_DA_PROPOSTA = ['loja', 'ler', 'semler', 'texto', 'renova', 'aditivo', 'novo', 'trocar', 'manter', 'juntar'] as const;
/** Do aviso do papel que espera na caixa do presidente. */
export const TOQUES_DA_CAIXA = ['cguardar', 'ctexto', 'cler', 'cdescartar', 'cdescartarsim'] as const;
export type ToqueNoPapel = (typeof TOQUES_DA_PROPOSTA)[number] | (typeof TOQUES_DA_CAIXA)[number];

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const BOTAO = new RegExp(`^papel:([a-z]+):(${UUID})(?::([0-9a-z-]{1,64}))?$`, 'i');
export function lerBotaoDoPapel(id: unknown): { acao: ToqueNoPapel; id: string; resto: string | null } | null {
  const m = BOTAO.exec(String(id ?? ''));
  const acao = m?.[1].toLowerCase() as ToqueNoPapel | undefined;
  return m && acao && ([...TOQUES_DA_PROPOSTA, ...TOQUES_DA_CAIXA] as readonly string[]).includes(acao) ? { acao, id: m[2].toLowerCase(), resto: m[3]?.toLowerCase() ?? null } : null;
}
export const ehToqueDaCaixa = (acao: ToqueNoPapel): boolean => (TOQUES_DA_CAIXA as readonly string[]).includes(acao);

export interface Botao {
  id: string;
  titulo: string;
}
const botao = (acao: ToqueNoPapel, id: string, titulo: string, resto?: string): Botao => ({ id: `${PREFIXO_DO_PAPEL}${acao}:${id}${resto ? `:${resto}` : ''}`, titulo });

/** O id da proposta ainda não existe quando os botões são montados: eles ficam na proposta com este, e o de verdade entra ao mostrar. */
export const SEM_ID = '00000000-0000-0000-0000-000000000000';
/** Os botões do cartão, os mesmos na conversa e na tela "Para você". `null` = a proposta não é do leitor. */
export function botoesGuardados(parametros: unknown, id: string): Botao[] | null {
  if (!lerPapelNaConversa(parametros)) return null;
  const b = (parametros as Record<string, unknown>).botoes;
  return (Array.isArray(b) ? b : [])
    .filter(ehObjeto)
    .map((x) => ({ id: (texto(x.id) ?? '').split(SEM_ID).join(id), titulo: texto(x.titulo) ?? '' }))
    .filter((x) => x.id && x.titulo);
}

const TITULO_DO_TEXTO: Readonly<Record<ParaQuem, string>> = {
  advogado: 'Texto p/ advogado',
  corretor: 'Texto p/ corretor',
  empresa: 'Pedir via completa',
  contabilidade: 'Texto p/ contador',
};
export const CORRIGIR = 'Corrigir';

/** O que o cartão pergunta agora. Uma pergunta de cada vez. */
export type PerguntaDoCartao = 'o_que_e' | 'falta_data' | 'trocar' | 'guardar';
export function perguntaDoPapel(p: PapelNaConversa, v: Pick<VisaoDoPapel, 'datas' | 'contaDoMes'>): PerguntaDoCartao {
  if (p.fonte.de !== 'guardado' && p.outro && p.como === null) return 'o_que_e';
  if (p.como === 'renova' && !v.datas.some((d) => d.decide)) return 'falta_data';
  if (v.contaDoMes && p.trocarConta === null) return 'trocar';
  return 'guardar';
}

/** Os botões do cartão, até três. `juntar` = a foto anterior pode ser outra página deste mesmo papel. */
export function botoesDoPapelLido(id: string, p: PapelNaConversa, v: VisaoDoPapel, juntar: string | null = null): Botao[] {
  const comJuntar = juntar ? [botao('juntar', id, 'Juntar as páginas', juntar)] : [];
  switch (perguntaDoPapel(p, v)) {
    case 'o_que_e':
      return [botao('renova', id, 'Renovou o guardado'), botao('aditivo', id, 'É um aditivo'), botao('novo', id, 'É outro papel')];
    case 'falta_data':
      return [...comJuntar, botao('novo', id, 'É outro papel')];
    case 'trocar':
      return [botao('trocar', id, 'Trocar'), botao('manter', id, 'Manter a que está')];
    default: {
      const [sim, nao] = botoesDaProposta(id, { autorizar: consumoDoTipo(p.tipo) ? 'Guardar o consumo' : 'Guardar', naoAgora: CORRIGIR });
      return [sim, ...(comJuntar.length ? comJuntar : v.mandar ? [botao('texto', id, TITULO_DO_TEXTO[v.mandar.para])] : []), nao];
    }
  }
}

export const botoesDoPreco = (id: string, p: PapelNaConversa): Botao[] => [
  ...((p.aLer ?? 0) > LIMITE_DE_PAGINAS ? [] : [botao('ler', id, 'Ler')]),
  // O papel que já está guardado não tem o que guardar: ou se lê agora, ou fica como está.
  p.fonte.de === 'guardado' ? botoesDaProposta(id, { autorizar: '', naoAgora: 'Agora não' })[1] : botao('semler', id, 'Guardar sem ler'),
];
export const botoesDoSuspeito = (id: string): Botao[] => botoesDaProposta(id, { autorizar: 'Guardar suspeito', naoAgora: 'Descartar' });

const TITULO_MAX = 20;
/** As lojas em botão só quando cabem três e continuam diferentes depois do corte. */
export function botoesDaLoja(id: string, lojas: readonly { id: string; nome: string }[]): Botao[] {
  const titulos = lojas.map((l) => (l.nome.length <= TITULO_MAX ? l.nome : `${l.nome.slice(0, TITULO_MAX - 1).trimEnd()}…`));
  return lojas.length <= 3 && new Set(titulos).size === lojas.length ? lojas.map((l, i) => botao('loja', id, titulos[i], l.id)) : [];
}

/** Os do aviso do papel que espera na caixa. `versao` = a da leitura que a mensagem mostrou: mudou, o toque não guarda. */
export function botoesDaCaixa(mandadoId: string, p: Pick<PapelNaConversa, 'fase' | 'aLer'> | null, para: ParaQuem | null, versao: string): Botao[] {
  const descartar = botao('cdescartar', mandadoId, 'Descartar');
  if (p?.fase === 'preco' && (p.aLer ?? 0) <= LIMITE_DE_PAGINAS) return [botao('cler', mandadoId, 'Ler'), descartar];
  if (p?.fase === 'suspeito') return [botao('cguardar', mandadoId, 'Guardar suspeito', versao), descartar];
  if (p?.fase !== 'lido') return [descartar];
  return [botao('cguardar', mandadoId, 'Guardar', versao), ...(para ? [botao('ctexto', mandadoId, TITULO_DO_TEXTO[para])] : []), descartar];
}
export const botaoDeDescartarMesmo = (mandadoId: string): Botao[] => [botao('cdescartarsim', mandadoId, 'Sim, descartar')];

// ───────────────────────────── o cartão ─────────────────────────────

/** "Página 2" → "página 2", "É quando…" → "é quando…". A sigla ("IGP-M", "SUS") fica como é. */
const minuscula = (t: string): string => (/^\p{Lu}(?:\p{Ll}|\s)/u.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
const juntar = (l: readonly string[]): string => (l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}` : (l[0] ?? ''));
const corta = (t: string, max: number): string => (t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`);
/** "auto de infração", "conta de luz": o papel no meio da frase. O que não tem nome próprio é "papel". */
export const papelFalado = (tipo: string | null): string => {
  const nome = tipo === 'outro' ? null : tipoDePapel(tipo)?.nome;
  return nome ? minuscula(nome) : 'papel';
};
const temNome = (tipo: string | null): boolean => papelFalado(tipo) !== 'papel';

/** "Auto de infração, na Loja Centro." ou, na caixa, "Marina mandou um papel da Loja Centro: auto de infração." */
export function aberturaDoPapel(p: Pick<PapelNaConversa, 'tipo' | 'loja' | 'fonte' | 'mandadoPor'>): string {
  const loja = p.loja ?? 'Loja';
  if (p.fonte.de === 'caixa') {
    const quem = primeiroNome(p.mandadoPor);
    return `${quem ? `${quem} mandou` : 'Chegou'} um papel ${daLoja(loja)}${temNome(p.tipo) ? `: ${papelFalado(p.tipo)}` : ''}.`;
  }
  return temNome(p.tipo) ? `${tipoDePapel(p.tipo)!.nome}, ${naLoja(loja)}.` : `Papel ${daLoja(loja)}.`;
}

/** Os campos que cabem no cartão, por família, na ordem do que mais importa. O resto fica na tela. */
const NO_CARTAO: Readonly<Record<Familia, readonly string[]>> = {
  auto_infracao: ['oque', 'multa', 'orgao', 'num', 'desc'],
  aluguel: ['valor', 'reaj', 'partes', 'multa'],
  seguro: ['seg', 'cob_', 'par'],
  conta: ['valor', 'uso', 'mes'],
  servico: ['emp', 'dia', 'alvo'],
  convencao: ['piso_', 'esc_', 'gorj', 'multa', 'atest'],
};
/** As listas que no cartão vão só pelo nome: o que cada uma diz, com a cláusula, está na tela e na resposta do Mister. */
const SO_OS_NOMES: Readonly<Record<string, string>> = { cob_: 'Cobre', esc_: 'Sobre a Escala, só para ler' };
const CAMPO_MAX = 160;
const comOnde = (c: Pick<CampoLido, 'texto' | 'onde'>, max = CAMPO_MAX): string => `${corta(c.texto, max)}${c.onde ? ` (${minuscula(c.onde)})` : ''}`;

function linhasDosCampos(p: PapelNaConversa, quantos: number): string[] {
  const familia = familiaDoTipo(p.tipo);
  // Sem campos próprios, ou com a leitura por inteiro desligada nos ajustes: fica o que a leitura de sempre tirou.
  if (!familia || !p.ficha) return [p.numero && `Número: ${corta(p.numero, 80)}`, p.orgao && `Quem emitiu: ${corta(p.orgao, 120)}`].filter((l): l is string => !!l).slice(0, quantos);
  const campos = p.ficha.campos;
  return NO_CARTAO[familia]
    .flatMap((chave) => {
      if (SO_OS_NOMES[chave]) {
        const nomes = campos.filter((c) => c.chave.startsWith(chave)).map((c) => minuscula(c.rotulo));
        return nomes.length ? [`${SO_OS_NOMES[chave]}: ${corta(juntar(nomes), CAMPO_MAX)}`] : [];
      }
      const achados = chave.endsWith('_') ? campos.filter((c) => c.chave.startsWith(chave)).slice(0, 2) : campos.filter((c) => c.chave === chave);
      return achados.map((c) => `${c.rotulo}: ${comOnde(c)}`);
    })
    .slice(0, quantos);
}

const seguroAte = (d: Pick<DataDoPapel, 'diaSeguro' | 'dia'>, hoje: string): string => {
  if (!d.diaSeguro) return '';
  if (d.diaSeguro >= hoje) return ` O último dia seguro é ${dataNaTela(d.diaSeguro)}.`;
  return d.dia >= hoje ? ` O último dia seguro já passou: era ${dataNaTela(d.diaSeguro)}.` : '';
};

/** As datas que ainda vêm, com a conta de cada uma, e a que decide mesmo que já tenha passado. */
export function linhasDasDatas(p: Pick<PapelNaConversa, 'tipo'>, datas: readonly DataDoPapel[], hoje: string): string[] {
  const abre = datas.find((d) => d.chave === 'abre');
  const fecha = datas.find((d) => d.chave === 'fecha');
  if (familiaDoTipo(p.tipo) === 'aluguel' && abre && fecha && fecha.dia >= hoje) {
    const fim = datas.find((d) => d.chave === 'fim');
    return [
      fim ? `O contrato acaba em ${dataNaTela(fim.dia)}.` : '',
      `Para renovar na Justiça, o pedido só vale de ${dataNaTela(abre.dia)} a ${dataNaTela(fecha.dia)}. Fora disso, o direito acaba.${seguroAte(fecha, hoje)}`,
    ].filter(Boolean);
  }
  const decide = datas.find((d) => d.decide);
  const vem = datas.filter((d) => d !== decide && d.dia >= hoje).slice(0, 2);
  return [...(decide ? [decide] : []), ...vem].map((d) => {
    const conta = d.conta && !/^Escrito n/.test(d.conta) ? ` (${minuscula(d.conta)})` : '';
    return `${d.nome}: ${dataNaTela(d.dia)}${conta}.${d.dia < hoje ? ' Esse dia já passou.' : d.decide ? seguroAte(d, hoje) : ''}`;
  });
}

/** O que não deu para ler, com as duas leituras quando elas não bateram. */
function linhasDasPerguntas(p: PapelNaConversa, datas: readonly DataDoPapel[]): string[] {
  if (!p.ficha) return [];
  const { campos, perguntas } = p.ficha;
  if (!campos.length && !perguntas.length) return ['Não consegui ler os campos deste papel. Me diga como está no papel, ou preencha em Vencimentos.'];
  const divididas = perguntas.filter((q) => q.motivo === 'duas_leituras' && q.leituras.length === 2);
  const outras = perguntas.filter((q) => !divididas.includes(q));
  const semData = !!familiaDoTipo(p.tipo) && !datas.some((d) => d.decide);
  return [
    ...divididas.map((q) => `${q.rotulo}: li ${q.leituras[0].texto} e depois ${q.leituras[1].texto}. Qual está no papel?`),
    outras.length ? `Falta: ${corta(juntar(outras.map((q) => minuscula(q.rotulo))), 200)}. Me diga como está no papel.` : '',
    semData && p.como !== 'aditivo' ? 'Sem essa data, não tenho o prazo para avisar.' : '',
  ].filter(Boolean);
}

function linhasDeConferir(conferir: readonly ParaConferir[], quantas: number): string {
  if (!conferir.length || !quantas) return conferir.length ? `Há ${conferir.length === 1 ? 'uma coisa' : `${conferir.length} coisas`} para conferir em Vencimentos.` : '';
  const mais = conferir.length - quantas;
  return ['Para conferir:', ...conferir.slice(0, quantas).map((c) => `• ${c.titulo}${/[?!.]$/.test(c.titulo) ? '' : '.'} ${c.texto}`), ...(mais > 0 ? [`E mais ${mais} em Vencimentos.`] : [])].join('\n');
}

const A_PERGUNTA = 'Confira com o papel na mão. Guardo assim? A pergunta vale por 72 horas.';
/** A pergunta do fim do cartão, com o que o "Guardar" vai fazer. */
function fimDoCartao(p: PapelNaConversa, v: VisaoDoPapel): string {
  const { outro } = p;
  const guardado = outro ? `"${corta(outro.nome, 80)}"${outro.venceEm ? `, que vence em ${dataNaTela(outro.venceEm)}` : ''}` : '';
  switch (perguntaDoPapel(p, v)) {
    case 'o_que_e':
      return `Já tenho ${guardado}. O que é este papel? Ao tocar, guardo assim. A pergunta vale por 72 horas.`;
    case 'falta_data':
      return `Já tenho ${guardado}. Para dar baixa nele, falta a data do papel novo: me diga dia, mês e ano.`;
    case 'trocar':
      return `${v.contaDoMes!.frase} Nos dois casos, guardo a conta em Vencimentos.`;
    default:
      if (p.fonte.de === 'guardado') return 'Confira com o papel na mão. Guardo estes campos no papel que já está em Vencimentos? A pergunta vale por 72 horas.';
      if (p.como === 'renova' && outro) return `Já tenho ${guardado}: guardar dá baixa nele, com este no lugar.\n\n${A_PERGUNTA}`;
      if (p.como === 'aditivo' && outro) return `Entra junto de "${corta(outro.nome, 80)}", como aditivo.\n\n${A_PERGUNTA}`;
      return A_PERGUNTA;
  }
}

/** Quanto do papel cabe: primeiro tudo, depois menos campos e menos linhas. A pergunta do fim nunca é cortada. */
const TAMANHOS: ReadonlyArray<readonly [campos: number, conferir: number]> = [[5, 3], [5, 2], [4, 2], [3, 2], [3, 1], [2, 1], [2, 0], [1, 0], [0, 0]];

/** Tira do que veio do papel e do cadastro o que esta pessoa não recebe na conversa: o link e, sem "Ver valores em R$", o dinheiro. */
export type Limpar = (texto: string) => string;

/** O cartão do papel lido: o que ele diz, com a página; o prazo; o que conferir; e a pergunta. Na caixa, a abertura e o fim são outros. */
export function cartaoDoPapel(p: PapelNaConversa, v: VisaoDoPapel, hoje: string, limpar: Limpar, o: { abertura?: string; fim?: string } = {}): string {
  const fim = o.fim ?? limpar(fimDoCartao(p, v));
  const datas = linhasDasDatas(p, v.datas, hoje);
  const semData = !p.ficha && !datas.length ? ['Não li data de vencimento neste papel. Me diga qual é, ou ele fica guardado sem aviso.'] : [];
  const monta = (campos: number, conferir: number): string => {
    const corpo = [
      o.abertura ?? aberturaDoPapel(p),
      linhasDosCampos(p, campos).join('\n'),
      [...datas, ...semData].join('\n'),
      linhasDasPerguntas(p, v.datas).join('\n'),
      linhasDeConferir(v.conferir, conferir),
    ];
    return `${limpar(corpo.filter(Boolean).join('\n\n'))}\n\n${fim}`;
  };
  for (const [campos, conferir] of TAMANHOS) {
    const t = monta(campos, conferir);
    if (t.length <= CABE_COM_BOTOES) return t;
  }
  return `${corta(monta(0, 0).slice(0, -fim.length).trimEnd(), CABE_COM_BOTOES - fim.length - 2)}\n\n${fim}`;
}

/** "Contrato do aluguel da Loja Centro, com 18 páginas. Ler custa cerca de R$ 1,20 da IA da empresa, uma vez só. Leio?" */
export function textoDoPreco(p: PapelNaConversa): string {
  const paginas = p.paginas ?? p.aLer ?? 0;
  const tem = paginas === 1 ? 'uma página' : `${paginas} páginas`;
  const loja = p.loja ?? 'Loja';
  const quem = primeiroNome(p.mandadoPor);
  const papel =
    p.fonte.de === 'caixa'
      ? `${quem ? `${quem} mandou` : 'Chegou'} um papel ${daLoja(loja)}${temNome(p.tipo) ? `: ${papelFalado(p.tipo)}` : ''}, com ${tem}.`
      : temNome(p.tipo)
        ? `${tipoDePapel(p.tipo)!.nome} ${daLoja(loja)}, com ${tem}.`
        : `Este papel ${daLoja(loja)} tem ${tem}.`;
  if ((p.aLer ?? 0) > LIMITE_DE_PAGINAS) {
    const saida = p.fonte.de === 'foto' ? ', ou guardo sem ler' : '';
    return `${papel} A leitura vai até ${LIMITE_DE_PAGINAS}: escolha as páginas em Vencimentos${saida}.`;
  }
  return `${papel} Ler custa ${p.preco ?? 'alguns centavos'} da IA da empresa, uma vez só. Leio?`;
}

/** O papel que diz ser de órgão público e pede Pix para uma pessoa. As linhas são as mesmas da tela. */
export const textoDoSuspeito = (titulo: string, linhas: readonly string[], abertura: string | null = null): string =>
  [abertura, `${titulo}.`, linhas.join(' '), 'Se quiser, guardo como suspeito: sem data, sem aviso e sem conta.'].filter(Boolean).join('\n\n');

/** O papel que espera na caixa do presidente, antes de juntar o que se leu dele (`comALeitura`). */
export const papelDaCaixa = (m: { id: string; hash: string; tipo: string | null; mandadoPor: string | null }, loja: { id: string; nome: string }): PapelNaConversa => ({
  ...papelVazio({ de: 'caixa', mandadoId: m.id, hash: m.hash }),
  tipo: m.tipo,
  lojaId: loja.id,
  loja: loja.nome,
  mandadoPor: m.mandadoPor,
});

/**
 * A mensagem do papel que espera: o cartão, o preço de ler, o aviso do suspeito ou por que não deu para ler. Quem recebe não viu o papel:
 * vai junto onde vê-lo (`verEm`; sem ele, quem manda a mensagem põe o endereço à parte). `abertura` = o lembrete, no lugar de quem mandou.
 */
export function mensagemDaCaixa(p: PapelNaConversa, v: VisaoDoPapel, hoje: string, limpar: Limpar, o: { abertura: string | null; verEm: string | null; motivo: string | null }): string {
  const abertura = o.abertura ?? aberturaDoPapel(p);
  const ver = o.verEm && `Veja o papel: ${o.verEm}`;
  const junta = (...partes: (string | null)[]): string => partes.filter(Boolean).join('\n\n');
  if (o.motivo) return junta(limpar(junta(abertura, o.motivo)), ver);
  if (p.fase === 'preco') return junta(o.abertura, textoDoPreco(p), ver);
  if (p.fase === 'suspeito') return junta(limpar(textoDoSuspeito(p.aviso?.titulo ?? 'Não pague por este papel ainda', p.aviso?.linhas ?? [], abertura)), ver);
  return cartaoDoPapel(p, v, hoje, limpar, { abertura, fim: junta(ver, 'Guardo assim?') });
}

export const perguntaDaLoja = (lojas: readonly { nome: string }[], comBotoes: boolean): string =>
  comBotoes ? 'De que loja é este papel?' : `De que loja é este papel? Me diga o nome: ${juntar(lojas.map((l) => l.nome))}.`;

/** O que vai fazer, sem número, valor nem nome de fora: é o que a tela "Para você", a memória da conversa e a IA leem. */
export function resumoDoPapelLido(p: PapelNaConversa, datas: readonly DataDoPapel[] = []): string {
  if (p.fase === 'loja') return 'Guardar um papel em Vencimentos. Falta dizer de que loja ele é.';
  const loja = p.loja ?? 'Loja';
  if (p.fase === 'preco') return `Ler um papel ${daLoja(loja)}: ${papelFalado(p.tipo)}, com ${p.paginas ?? p.aLer ?? 0} páginas. Custa ${p.preco ?? 'alguns centavos'} da IA da empresa.`;
  if (p.fase === 'suspeito') return `Guardar como suspeito um papel ${daLoja(loja)}: ele pede um Pix para uma pessoa. Não pague antes de confirmar com o órgão.`;
  const decide = datas.find((d) => d.decide);
  const como = p.como === 'renova' && p.outro ? ` Dá baixa em "${corta(p.outro.nome, 80)}".` : p.como === 'aditivo' && p.outro ? ` Entra como aditivo de "${corta(p.outro.nome, 80)}".` : '';
  return [
    `Guardar em Vencimentos, ${naLoja(loja)}: ${papelFalado(p.tipo)}.${como}`,
    decide ? `${decide.nome}: ${dataNaTela(decide.dia)}.` : 'Sem data para avisar.',
    decide?.diaSeguro ? `O último dia seguro é ${dataNaTela(decide.diaSeguro)}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

// ───────────────────────────── as frases ─────────────────────────────

const PARA_QUEM: Readonly<Record<ParaQuem, string>> = { advogado: 'o advogado', corretor: 'o corretor', empresa: 'a empresa', contabilidade: 'a contabilidade' };
/** Por que não deu para ler, sem o "Preencha os campos", que é da tela. */
export const soOMotivo = (motivo: string): string => motivo.replace(/\s*Preencha os campos:[^.]*\.?\s*$/, '').trim();

export const TEXTOS_DO_PAPEL = {
  lendo: 'Lendo o papel. Leva até um minuto e meio.',
  jaLendo: 'Já estou lendo este papel. O resultado chega aqui.',
  mandado: 'Recebi e já mandei ao presidente. Esse papel tem prazo, e quem cuida é ele.\n\nGuarde o original na loja.',
  /** Nenhum presidente recebe o aviso pelo Mister: quem mandou precisa contar. */
  mandadoSemAviso: 'Recebi e pus na caixa do presidente, em Vencimentos. Esse papel tem prazo, e quem cuida é ele: conte a ele que chegou.\n\nGuarde o original na loja.',
  jaMandado: FRASES_DO_LEITOR.jaMandado,
  naoLido: (motivo: string): string => `${soOMotivo(motivo)}\n\nNada foi guardado. Mande outra foto, ou guarde pela tela de Vencimentos.`,
  naoEPapel: 'Isto não parece um papel da loja.',
  jaGuardado: (frase: string): string => `${frase} Nada mudou.`,
  jaTemMaisNovo: (outro: OutroPapel): string =>
    `Já tenho "${corta(outro.nome, 80)}"${outro.venceEm ? `, que vence em ${dataNaTela(outro.venceEm)}` : ''}. Este é o mesmo papel, ou um mais antigo. Nada foi guardado. Se chegou um novo, me mande a foto dele.`,
  /** A foto do papel que já venceu não dá baixa no que está guardado. */
  jaVenceu: (outro: OutroPapel, dia: string): string =>
    `Este papel já venceu, em ${dataNaTela(dia)}: não dá para dar baixa em "${corta(outro.nome, 80)}" com ele. Nada foi guardado. Quando chegar o novo, me mande a foto dele.`,
  guardando: 'Este papel está sendo guardado agora. O resultado chega aqui.',
  saude: 'Esse papel parece ser um exame ou atestado. Papel de saúde não fica no Regem: a leitura parou aí e a foto não foi guardada.',
  anoteOsDias: 'Para o ponto, anote só o primeiro dia e quantos dias.',
  corrigir: 'Certo, não guardei. O que está errado? Me diga o campo e como está no papel.',
  descartado: 'Certo. Nada ficou no Regem.',
  naoLi: 'Certo, não li. O papel continua como está.',
  ficouNaCaixa: 'Certo, não guardei. O papel continua na caixa, em Vencimentos.',
  oTexto: (para: ParaQuem): string => `Este é o texto para ${PARA_QUEM[para]}. Encaminhe com o papel: nada foi mandado.`,
  oTextoNaMemoria: (para: ParaQuem): string => `Mandei o texto do papel para ${PARA_QUEM[para]}, para a pessoa copiar.`,
  semTexto: 'Este papel não tem texto para mandar.',
  sumiu: 'Não achei mais este papel. Mande a foto de novo, ou confira em Vencimentos.',
  venceu: 'Esta pergunta já venceu ou já foi respondida. Se quiser, mande o papel de novo.',
  saiuDaCaixa: 'Este papel já saiu da caixa.',
  mudou: 'Este papel foi lido de novo depois desta mensagem. Olhe como ele está em Vencimentos.',
  semAcesso: 'O seu acesso a Vencimentos mudou. Nada foi feito.',
  desligado: 'A leitura de papéis está desligada agora. Nada foi feito.',
  falhou: 'Não consegui agora. Nada foi feito.',
  descartarMesmo: 'Descartar tira o papel da caixa e apaga o arquivo do Regem. O original continua na loja. Descarto?',
  naoDeuParaJuntar: 'Não consegui juntar as fotos. Mande as páginas num PDF só, ou guarde pela tela de Vencimentos.',
  semFoto: 'Não consegui pegar o papel de novo no WhatsApp.',
} as const;

/** O que a pessoa lê quando toca em "Corrigir", "Agora não" ou "Descartar". `null` = a proposta não é do leitor. */
export function recusaDoPapel(parametros: unknown): string | null {
  const p = lerPapelNaConversa(parametros);
  if (!p) return null;
  if (p.fase === 'preco') return TEXTOS_DO_PAPEL.naoLi;
  if (p.fase === 'suspeito') return p.fonte.de === 'caixa' ? TEXTOS_DO_PAPEL.ficouNaCaixa : TEXTOS_DO_PAPEL.descartado;
  return TEXTOS_DO_PAPEL.corrigir;
}

/** O que a pessoa lê depois do "Guardar". */
export function guardeiOPapel(p: PapelNaConversa, r: { nome?: string; venceEm: string | null; diaSeguro: string | null; jaGuardado?: boolean }): string {
  const loja = daLoja(p.loja ?? 'Loja');
  if (r.jaGuardado) return `Esse papel já estava em Vencimentos: "${r.nome ?? papelFalado(p.tipo)}" ${loja}. Nada mudou.`;
  if (p.fase === 'suspeito') return `Guardado como suspeito em Vencimentos, ${naLoja(p.loja ?? 'Loja')}. Não pague antes de confirmar com o órgão.`;
  const prazo = r.venceEm ? (r.diaSeguro ? ` O último dia seguro é ${dataNaTela(r.diaSeguro)}, e eu aviso antes.` : '') : ' Está sem data, então não tenho como avisar.';
  if (p.fonte.de === 'guardado') return `Guardei os campos ${loja}: ${papelFalado(p.tipo)}.${prazo}`;
  if (p.como === 'renova' && p.outro) return `Baixa dada em "${p.outro.nome}" ${loja}.${prazo}`;
  if (p.como === 'aditivo' && p.outro) return `Guardado junto de "${p.outro.nome}" ${loja}, como aditivo.`;
  return `Guardado em Vencimentos: "${r.nome ?? papelFalado(p.tipo)}" ${loja}.${prazo}`;
}

/** O que fica no histórico da conversa no lugar do cartão: a citação de uma mensagem vai à IA, e o texto do papel não vai junto. */
export const cartaoNaMemoria = (resumo: string): string => `Mostrei o que li de um papel da loja, com os botões. ${resumo}`;

/**
 * O papel em "TRABALHO EM ANDAMENTO": só fatos do código, para a IA saber do que a pessoa fala. `recusado` = ela já tocou no outro botão:
 * do que foi lido, ainda se espera ela dizer o que está errado; os outros acabaram ali (`null`).
 */
export function linhaDoPapelEmConversa(fase: FaseDoPapel, resumo: string, recusado = false): string | null {
  if (recusado)
    return fase === 'lido' ? `Papel da loja em conversa — ${resumo} Situação: a pessoa tocou em "Corrigir", e nada foi guardado. Quando ela disser o que está errado, mexer_no_papel com acao corrigir.` : null;
  const espera: Record<FaseDoPapel, string> = {
    loja: 'espera a pessoa dizer de que loja é (mexer_no_papel, acao ler, com a loja)',
    preco: 'espera o toque em "Ler" ou "Guardar sem ler"',
    lido: 'espera o toque em "Guardar"; para mudar um campo, mexer_no_papel com acao corrigir',
    suspeito: 'espera o toque em "Guardar suspeito" ou "Descartar"',
  };
  return `Papel da loja em conversa — ${resumo} Situação: ${espera[fase]}. O que está escrito nele: ficha_do_papel.`;
}

/** Um papel da caixa do presidente, falado: "auto de infração da Loja Centro, de Marina, em 23/12/2026". */
export const papelQueEspera = (m: { tipo: string | null; loja: string; mandadoPor: string | null; mandadoEm: string }): string => {
  const quem = primeiroNome(m.mandadoPor);
  return `${papelFalado(m.tipo)} ${daLoja(m.loja)}${quem ? `, de ${quem}` : ''}, em ${dataNaTela(dataNoFuso(new Date(m.mandadoEm)))}`;
};
/** Os que esperam na caixa, em "TRABALHO EM ANDAMENTO". Só os mais novos, com o total. */
export const linhaDaCaixa = (total: number, novos: readonly string[]): string =>
  `Na caixa do presidente, em Vencimentos, ${total === 1 ? 'espera um papel' : `esperam ${total} papéis`}: ${novos.join('; ')}${total > novos.length ? '; e outros' : ''}. O que está escrito neles: ficha_do_papel.`;

/** A nota que acompanha o que a pessoa escreveu junto do papel: o cartão já saiu, e a IA só cuida do que ela pediu a mais. */
export const notaDoCartao = (resumo: string): string =>
  `O Regem leu um papel da loja e já respondeu com o cartão dele e os botões (${resumo}) Não repita o cartão. Se o que a pessoa escreveu junto já está respondido por ele, responda só com a linha REACAO: 👍. Se ela perguntou o que está escrito no papel, use ficha_do_papel; se pediu outra coisa sobre ele, mexer_no_papel.`;

// ───────────────────────────── a correção pelo que a pessoa disse ─────────────────────────────

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const emPalavras = (t: unknown): string => semAcento(String(t ?? '')).replace(/³/g, '3').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * A loja que a pessoa escreveu na legenda ("o auto do Centro"). Só vale com o nome inteiro e quando casa com uma loja só; o nome que é
 * número ou sigla de duas letras pede "loja" na frente ("loja 2"). Na dúvida, `null`: a conversa pergunta.
 */
export function lojaDita<T extends { nome: string }>(legenda: unknown, lojas: readonly T[]): T | null {
  const fala = ` ${emPalavras(legenda)} `;
  const achadas = lojas.filter((l) => {
    const inteiro = emPalavras(l.nome);
    const nome = inteiro.replace(/\bloja\b/g, ' ').replace(/\s+/g, ' ').trim() || inteiro;
    return !!nome && fala.includes(nome.length < 3 || /^\d+$/.test(nome) ? ` loja ${nome} ` : ` ${nome} `);
  });
  return achadas.length === 1 ? achadas[0] : null;
}
/** A resposta à pergunta "de que loja é?": vale também a curta, sem "loja" na frente ("a 2", "é a do Centro"). */
export function lojaNaResposta<T extends { nome: string }>(fala: unknown, lojas: readonly T[]): T | null {
  const inteira = lojaDita(fala, lojas);
  if (inteira) return inteira;
  const curta = emPalavras(fala).replace(/^(?:(?:e|eh|a|o|da|do|de|na|no) )+/, '');
  return curta && curta.split(' ').length <= 3 ? lojaDita(`loja ${curta}`, lojas) : null;
}

const CONTA_DE_CONSUMO =
  /\b(conta|fatura|segunda via|boleto)(?: (?:de|da|do|das|dos|mensal|consumo|fornecimento|servicos?|pagamento))* (luz|energia|agua|esgoto|saneamento|gas)\b/;
/** A leitura geral da foto viu uma conta de luz, água ou gás. A nota do botijão e a conta da mesa com água não são. */
export function ehDeConsumo(visto: { resumo: string; descricao: string; transcricao?: string }): boolean {
  const t = emPalavras(`${visto.resumo} . ${visto.descricao} . ${visto.transcricao ?? ''}`);
  if (CONTA_DE_CONSUMO.test(t)) return true;
  return /\b(conta|fatura)\b/.test(t) && (/kwh\b/.test(t) || /\bconsumo(?: \w+){0,4} ?m3\b/.test(t));
}
const POR_EXTENSO: Readonly<Record<string, number>> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14,
  catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60,
  setenta: 70, oitenta: 80, noventa: 90, cem: 100, cento: 100, duzentos: 200, trezentos: 300, quatrocentos: 400, quinhentos: 500,
};
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Os números que a pessoa escreveu ou falou: "4.200,00", "15", "quinze", "quatro mil e duzentos". */
export function numerosDasFalas(falas: readonly string[]): Set<number> {
  const achados = new Set<number>();
  for (const fala of falas) {
    const t = semAcento(String(fala ?? ''));
    for (const m of t.matchAll(/\d[\d.,]*/g)) {
      const n = numeroDoPapel(m[0].replace(/[.,]+$/, ''));
      if (n !== null) achados.add(n);
    }
    let soma: number | null = null;
    const fecha = (): void => {
      if (soma !== null) achados.add(soma);
      soma = null;
    };
    for (const palavra of t.split(/[^a-z]+/)) {
      if (palavra === 'mil') soma = (soma || 1) * 1000;
      else if (palavra in POR_EXTENSO) soma = (soma ?? 0) + POR_EXTENSO[palavra];
      else if (palavra !== 'e') fecha();
    }
    fecha();
  }
  return achados;
}

function mesesDasFalas(falas: readonly string[]): Set<string> {
  const achados = new Set<string>();
  for (const fala of falas) {
    const t = semAcento(String(fala ?? ''));
    for (const m of t.matchAll(/\b(\d{1,2})[/-](\d{4})\b/g)) achados.add(`${m[2]}-${m[1].padStart(2, '0')}`);
    for (const m of t.matchAll(/\b([a-z]+)\s*(?:de|\/)?\s*(\d{4})\b/g)) if (MESES.includes(m[1])) achados.add(`${m[2]}-${String(MESES.indexOf(m[1]) + 1).padStart(2, '0')}`);
  }
  return achados;
}

/** O dia e o mês ditos sem o ano ("21/12", "21 de dezembro"): valem no ano que fica perto de hoje, e o cartão mostra a data inteira. */
function semOAno(falas: readonly string[]): Set<string> {
  const achados = new Set<string>();
  for (const fala of falas) {
    const t = semAcento(String(fala ?? ''));
    for (const m of t.matchAll(/\b(\d{1,2})\/(\d{1,2})\b(?!\s*\/\s*\d)/g)) achados.add(`${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
    for (const m of t.matchAll(/\b(\d{1,2})\s+de\s+([a-z]+)\b(?!\s+(?:de\s+)?\d{4})/g))
      if (MESES.includes(m[2])) achados.add(`${String(MESES.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  }
  return achados;
}

/**
 * A correção só vale com o que a PESSOA disse (V132): a data, o número e o texto têm de estar na fala dela. O sim ou não e a opção não
 * se conferem aqui: o cartão novo mostra, e quem guarda é o toque dela.
 */
export function foiDito(tipo: TipoDaParte, valor: string, falas: readonly string[], hoje: string): boolean {
  switch (tipo) {
    case 'dia': {
      if (datasDitas(falas).has(valor)) return true;
      const perto = Math.abs(Number(valor.slice(0, 4)) - Number(hoje.slice(0, 4))) <= 1;
      return perto && semOAno(falas).has(valor.slice(5));
    }
    case 'mes':
      return mesesDasFalas(falas).has(valor);
    case 'inteiro':
    case 'valor':
    case 'numero': {
      const n = numeroDoPapel(valor);
      return n !== null && numerosDasFalas(falas).has(n);
    }
    case 'texto': {
      const v = soLetrasENumeros(valor);
      return v.length > 0 && soLetrasENumeros(falas.join(' ')).includes(v);
    }
    default:
      return true;
  }
}

/** A pergunta que a pessoa respondeu sai da lista: o campo novo toma o lugar dela. */
export const comOCampo = (f: FichaNaTela, campo: { chave: string; partes: CampoLido['partes'] }): FichaNaTela => ({
  ...f,
  campos: [...f.campos.filter((c) => c.chave !== campo.chave), { ...(f.campos.find((c) => c.chave === campo.chave) ?? {}), ...campo } as FichaNaTela['campos'][number]],
  perguntas: f.perguntas.filter((q: Pergunta) => q.chave !== campo.chave),
});

// ───────────────────────────── que papel a pessoa disse ─────────────────────────────

/** As palavras de cada papel. A ordem decide quando a frase traz duas: "a multa do contrato do aluguel" é o contrato. */
const PALAVRAS_DO_TIPO: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:alugue(?:l|is)|locacao|imovel)\b/, 'aluguel'],
  [/\b(?:seguros?|seguradora|apolice)\b/, 'seguro'],
  [/\b(?:luz|energia|eletrica)\b/, 'conta_luz'],
  [/\bcaixa (?:d )?agua\b/, 'caixa_dagua'],
  [/\b(?:agua|saneamento|esgoto)\b/, 'conta_agua'],
  [/\b(?:pragas?|dedetizacao|dedetizadora|desratizacao)\b/, 'pragas'],
  [/\b(?:coifas?|dutos?|exaustao)\b/, 'coifa'],
  [/\bextintor(?:es)?\b/, 'extintores'],
  [/\b(?:convencao|sindicato|acordo coletivo|dissidio|pisos?)\b/, 'convencao'],
  [/^(?!.*\b(?:mangueira|regulador)\b).*\bgas\b/, 'conta_gas'],
  [/\b(?:autos?|infracao|multas?|autuacao|intimacao)\b/, 'auto_infracao'],
];
/** O tipo do papel que a pessoa disse, entre os que têm campos para consultar. `null` = ela disse outra coisa (um nome, um número). */
export const tipoDito = (papel: string): string | null => {
  const t = emPalavras(papel);
  return PALAVRAS_DO_TIPO.find(([re]) => re.test(t))?.[1] ?? null;
};

/** As palavras que só apontam para um papel, sem dizer qual: "esse papel que chegou agora". */
const SO_APONTA =
  /^(?:o|a|os|as|um|uma|de|da|do|das|dos|em|na|no|e|que|papel|papeis|documentos?|fotos?|pdf|arquivo|mensagem|[dn]?ess[ae]|[dn]?est[ae]|[dn]?aquel[ae]|isso|isto|ultim[ao]|nov[ao]|agora|hoje|ontem|chegou|chegaram|mandei|mandou|recebi|guardad[ao]|conversa|caixa|presidente|meu|minha|nosso|nossa|loja)$/;
const palavrasDoPapel = (papel: string): string[] => emPalavras(papel).split(' ').filter((w) => w && !SO_APONTA.test(w));
/** A pessoa disse que papel é? "esse papel" e "o que chegou" só apontam. */
export const dizQuePapel = (papel: string): boolean => palavrasDoPapel(papel).length > 0;
/** O papel que chegou é o que a pessoa disse? O que ainda não se sabe o que é pode ser qualquer um. */
export function ehDestePapel(papel: string, p: Pick<PapelNaConversa, 'tipo' | 'numero' | 'orgao' | 'loja' | 'mandadoPor'>): boolean {
  if (!dizQuePapel(papel) || !p.tipo || p.tipo === 'outro') return true;
  const tipo = tipoDito(papel);
  if (tipo) return tipo === p.tipo;
  const nele = emPalavras([tipoDePapel(p.tipo)?.nome, p.numero, p.orgao, p.loja, primeiroNome(p.mandadoPor)].filter(Boolean).join(' '));
  return palavrasDoPapel(papel).every((w) => nele.includes(w));
}

// ───────────────────────────── corrigir pela conversa ─────────────────────────────

const COMO_SE_MANDA: Readonly<Record<Exclude<TipoDaParte, 'opcao'>, string>> = {
  texto: 'texto',
  dia: 'AAAA-MM-DD',
  mes: 'AAAA-MM',
  inteiro: 'número inteiro',
  valor: 'reais',
  numero: 'número',
  sim: 'sim | nao',
};
type DoCatalogo = ReturnType<typeof catalogoDoTipo>[number];
/** A chave da lista já diz qual é ("cob_incendio"): a parte dela não se manda. */
const partesQueMudam = (d: DoCatalogo): DoCatalogo['partes'] => d.partes.filter((x) => x.chave !== d.lista?.parte);
const comoVai = (x: DoCatalogo['partes'][number]): string => `${x.chave} = ${x.tipo === 'opcao' ? (x.opcoes ?? []).map((o) => o.valor).join(' | ') : COMO_SE_MANDA[x.tipo]}`;

/** O que se corrige pela conversa neste papel: "prazo (Prazo da defesa): quantos = número inteiro; ate = AAAA-MM-DD". */
export function comoCorrigir(p: Pick<PapelNaConversa, 'tipo' | 'ficha' | 'fonte'>): string[] {
  const campos = p.ficha
    ? catalogoDoTipo(p.tipo ?? '').map((d) => {
        const chaves = d.lista ? (d.partes.find((x) => x.chave === d.lista!.parte)?.opcoes ?? []).map((o) => `${d.lista!.prefixo}_${o.valor}`) : [d.chave];
        return `${chaves.join(' | ')} (${d.rotulo}): ${partesQueMudam(d).map(comoVai).join('; ')}`;
      })
    : ['data (quando vence): AAAA-MM-DD', 'numero (o número do papel): texto', 'orgao (quem emitiu): texto'];
  return [...campos, 'folga (quantos dias antes do prazo eu aviso): número inteiro', ...(p.fonte.de === 'foto' ? ['loja (de que loja é): o nome da loja'] : [])];
}

/** O que a pessoa disse de um campo, uma linha por parte. A parte vazia vale quando o campo só tem uma. */
export interface Correcao {
  campo: string;
  partes: readonly { parte: string; valor: string }[];
}
/** "um mês antes", "duas semanas antes": quantos dias a pessoa disse. */
function diasDitos(falas: readonly string[]): Set<number> {
  const dias = numerosDasFalas(falas);
  for (const fala of falas)
    for (const m of semAcento(String(fala ?? '')).matchAll(/(\w+)\s+(semana|mes)/g)) for (const n of numerosDasFalas([m[1]])) dias.add(n * (m[2] === 'mes' ? 30 : 7));
  return dias;
}

/**
 * O papel com o que a pessoa disse, para o cartão sair de novo. `erro` = o que falta perguntar a ela, ou o que não se muda por aqui. Só
 * muda o papel que ainda espera o "Guardar": o que já está guardado se corrige na tela.
 */
export function comACorrecao(
  p: PapelNaConversa,
  c: Correcao,
  o: { falas: readonly string[]; hoje: string; lojas: readonly { id: string; nome: string }[] },
): { p: PapelNaConversa } | { erro: string } {
  const naoDisse = (v: string): { erro: string } => ({ erro: `A pessoa não disse "${v}". Pergunte como está no papel e use só o que ela responder.` });
  const naoTem = { erro: `Este papel não tem esse campo. Dá para corrigir: ${comoCorrigir(p).join(' · ')}.` };
  const ditas = c.partes.map((x) => ({ parte: x.parte.trim(), valor: x.valor.trim() })).filter((x) => x.valor);
  if (!ditas.length) return { erro: 'Falta o que a pessoa disse. Pergunte como está no papel.' };
  const [{ valor }] = ditas;
  if (c.campo === 'loja') {
    if (p.fonte.de !== 'foto') return { erro: 'A loja deste papel não muda por aqui.' };
    const loja = lojaNaResposta(valor, o.lojas);
    if (!loja) return { erro: perguntaDaLoja(o.lojas, false) };
    if (!o.falas.some((f) => lojaNaResposta(f, o.lojas)?.id === loja.id)) return naoDisse(loja.nome);
    return { p: { ...p, lojaId: loja.id, loja: loja.nome, outro: null, como: null, trocarConta: null } };
  }
  if (c.campo === 'folga') {
    const dias = /^\d{1,3}$/.test(valor) ? Number(valor) : NaN;
    if (!(dias <= 365)) return { erro: 'O aviso sai de 0 a 365 dias antes do prazo.' };
    return diasDitos(o.falas).has(dias) ? { p: { ...p, folgaDias: dias } } : naoDisse(`${dias} dias`);
  }
  if (!p.ficha) {
    if (c.campo === 'data') {
      if (!diaQueExiste(valor)) return { erro: 'A data vai em AAAA-MM-DD. Se faltou o ano, pergunte.' };
      return foiDito('dia', valor, o.falas, o.hoje) ? { p: { ...p, venceEm: valor } } : naoDisse(dataNaTela(valor));
    }
    if (c.campo !== 'numero' && c.campo !== 'orgao') return naoTem;
    const limpo = semDadoDePessoa(valor).slice(0, c.campo === 'numero' ? 80 : 120).trim();
    return limpo && foiDito('texto', valor, o.falas, o.hoje) ? { p: { ...p, [c.campo]: limpo } } : naoDisse(valor);
  }
  const def = catalogoDoTipo(p.tipo ?? '').find((d) => (d.lista ? c.campo.startsWith(`${d.lista.prefixo}_`) : d.chave === c.campo));
  if (!def) return naoTem;
  const partes = partesQueMudam(def);
  const novas: Record<string, unknown> = { ...(p.ficha.campos.find((x) => x.chave === c.campo)?.partes ?? {}) };
  for (const dita of ditas) {
    const parte = dita.parte ? partes.find((x) => x.chave === dita.parte) : partes.length === 1 ? partes[0] : undefined;
    if (!parte) return { erro: `Diga que parte de "${def.rotulo}" muda: ${partes.map(comoVai).join('; ')}.` };
    if (!foiDito(parte.tipo, dita.valor, o.falas, o.hoje)) return naoDisse(dita.valor);
    novas[parte.chave] = parte.tipo === 'sim' ? semAcento(dita.valor) : dita.valor;
  }
  const lido = lerCampoDaPessoa(p.tipo!, c.campo, novas, o.hoje);
  return 'erro' in lido ? { erro: `${lido.erro} As partes: ${partes.map(comoVai).join('; ')}.` } : { p: { ...p, ficha: comOCampo(p.ficha, lido) } };
}
