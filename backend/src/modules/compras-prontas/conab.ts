import { diaDaSemana, diaValido, somarDias } from '../perfil-cliente/calendario-regra';

// O PREÇO DO MERCADO, DOS ARQUIVOS PÚBLICOS DA CONAB (CF-7) — só a leitura do texto, sem rede e sem banco. São dois arquivos de texto
// separados por ponto e vírgula, grátis e sem chave: os preços por semana e por estado (carne, queijo, óleo, arroz, ovos) e os das
// Ceasas, por dia (verdura e fruta). É TERMÔMETRO, não cotação: o preço é do tipo do produto, sem marca, e a data vai sempre ao lado.
//
// Os arquivos têm anos de linhas e passam de 10 MB: são lidos em pedaços, e só fica na memória o que interessa (os estados das lojas,
// as últimas semanas), já somado por semana. O conteúdo é DADO de fora: cada campo é conferido, e o que não dá para ler é pulado. A
// leitura tolera as duas codificações, a vírgula ou o ponto do decimal, a ordem das colunas e as três formas de escrever a data. Se o
// arquivo não é mais aquele (a página de erro do site, outro formato), a leitura inteira é recusada: nada muda no que já estava guardado.

export type Fonte = 'semanal' | 'ceasa';
export type Nivel = 'atacado' | 'varejo';
export const FONTES: readonly Fonte[] = ['semanal', 'ceasa'];

export const BASE_DA_CONAB = 'https://portaldeinformacoes.conab.gov.br';
export const ENDERECO: Readonly<Record<Fonte, string>> = {
  semanal: `${BASE_DA_CONAB}/downloads/arquivos/PrecosSemanalUF.txt`,
  ceasa: `${BASE_DA_CONAB}/downloads/arquivos/ProhortDiario.txt`,
};

/** O arquivo maior que isto não é lido até o fim. */
export const TETO_DO_ARQUIVO = 400 * 1024 * 1024;
/** Meio ano: alcança a nota anterior de quase todo insumo. */
export const SEMANAS_GUARDADAS = 26;

export type PrecoPublicado = {
  uf: string;
  nivel: Nivel;
  /** O produto e a classificação, sem acento: é por ela que o insumo se liga. */
  chave: string;
  nome: string;
  unidade: string;
  /** A segunda-feira da semana. */
  semana: string;
  /** O último dia que o preço cobre. */
  data: string;
  preco: number;
};

export class ArquivoInesperado extends Error {
  constructor(readonly motivo: 'formato' | 'tamanho') {
    super(motivo === 'tamanho' ? 'o arquivo passou do tamanho que se lê' : 'o arquivo não está no formato esperado');
    this.name = 'ArquivoInesperado';
  }
}

// ─── O que cada campo quer dizer ────────────────────────────────────────────

type Campo = 'produto' | 'classificacao' | 'uf' | 'data' | 'nivel' | 'preco' | 'unidade';
const COLUNAS: Record<Fonte, { obrigatorias: Partial<Record<Campo, string[]>>; outras: Partial<Record<Campo, string[]>> }> = {
  semanal: {
    obrigatorias: {
      produto: ['produto'], uf: ['uf'], data: ['data_inicial_final_semana'], nivel: ['dsc_nivel_comercializacao'], preco: ['valor_produto_kg'],
    },
    // O nome da coluna vem escrito assim no arquivo.
    outras: { classificacao: ['classificao_produto', 'classificacao_produto'] },
  },
  ceasa: {
    obrigatorias: { produto: ['dsc_produto'], uf: ['uf_ceasa'], data: ['data_preco'], preco: ['preco_diario'] },
    outras: { unidade: ['sig_unidade_medida'] },
  },
};

export const semAcento = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '');
const limpo = (t: string | undefined): string => (t ?? '').trim().replace(/^"(.*)"$/, '$1').replace(/\s+/g, ' ').trim();

/** "12,34", "12.34", "1.234,56" e "1,234.56": o último separador é o do decimal. Nulo se não é um preço por quilo plausível. */
export function precoLido(t: string): number | null {
  const s = t.replace(/^R\$\s*/i, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const corte = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  const n = Number(corte < 0 ? s : `${s.slice(0, corte).replace(/[.,]/g, '')}.${s.slice(corte + 1)}`);
  return Number.isFinite(n) && n > 0 && n < 10_000 ? n : null;
}

/** O último dia do período: "04-01-2027 - 08-01-2027", "04/01/2027 a 08/01/2027" ou "2027-01-08". Nulo se nenhum é um dia. */
export function diaLido(t: string): string | null {
  const dias = [...t.matchAll(/(\d{4})-(\d{2})-(\d{2})|(\d{2})[-/.](\d{2})[-/.](\d{4})/g)]
    .map((m) => (m[1] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[6]}-${m[5]}-${m[4]}`))
    .filter(diaValido)
    .sort();
  return dias[dias.length - 1] ?? null;
}

/** O preço pago ao produtor não se compara com o que a loja paga: fica de fora. */
export function nivelLido(t: string): Nivel | null {
  const n = semAcento(t).toUpperCase();
  return n.includes('ATACADO') ? 'atacado' : n.includes('VAREJO') ? 'varejo' : null;
}

export const segundaDaSemana = (dia: string): string => somarDias(dia, -((diaDaSemana(dia) + 6) % 7));
/** "QUEIJO MUSSARELA" → "Queijo mussarela" */
const comoFrase = (t: string): string => {
  const m = t.toLowerCase();
  return m.charAt(0).toUpperCase() + m.slice(1);
};
const chaveDe = (t: string): string => semAcento(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** A medida abreviada das Ceasas, por extenso. A que não está aqui sai como veio. */
const MEDIDA_DA_CEASA: Readonly<Record<string, string>> = {
  un: 'unidade', und: 'unidade', dz: 'dúzia', mc: 'maço', cx: 'caixa', sc: 'saco', lt: 'litro', l: 'litro', pc: 'pacote', bj: 'bandeja',
};

// ─── A leitura em pedaços ───────────────────────────────────────────────────

const FIM_DE_LINHA = 10;
/** Linha maior que isto, ou produto demais: não é o arquivo da Conab. */
const LINHA_MAXIMA = 16 * 1024;
const SERIES_MAXIMAS = 200_000;

const comoUtf8 = new TextDecoder('utf-8', { fatal: true });
const comoWindows = new TextDecoder('windows-1252');
function decodificar(b: Buffer): string {
  try {
    return comoUtf8.decode(b);
  } catch {
    return comoWindows.decode(b);
  }
}

export type Recorte = { ufs: ReadonlySet<string>; hoje: string };

/** Recebe o arquivo em pedaços (`escrever`) e devolve os preços por semana (`terminar`). */
export class LeitorDaConab {
  private resto: Buffer = Buffer.alloc(0);
  private bytes = 0;
  private lidas = 0;
  private naoLidas = 0;
  private coluna: Partial<Record<Campo, number>> | null = null;
  private readonly desde: string;
  private readonly series = new Map<string, Omit<PrecoPublicado, 'preco'> & { soma: number; dias: number }>();

  constructor(
    private readonly fonte: Fonte,
    private readonly recorte: Recorte,
    private readonly teto: number = TETO_DO_ARQUIVO,
  ) {
    this.desde = segundaDaSemana(somarDias(recorte.hoje, -7 * SEMANAS_GUARDADAS));
  }

  escrever(pedaco: Uint8Array): void {
    this.bytes += pedaco.byteLength;
    if (this.bytes > this.teto) throw new ArquivoInesperado('tamanho');
    const b = Buffer.concat([this.resto, pedaco]);
    let de = 0;
    for (let ate = b.indexOf(FIM_DE_LINHA); ate >= 0; ate = b.indexOf(FIM_DE_LINHA, de)) {
      this.linha(b.subarray(de, ate));
      de = ate + 1;
    }
    this.resto = b.subarray(de);
    if (this.resto.length > LINHA_MAXIMA) throw new ArquivoInesperado('formato');
  }

  /** `linhas`: quantas o arquivo tinha legíveis, também as dos estados que nenhuma loja usa. */
  terminar(): { precos: PrecoPublicado[]; linhas: number } {
    if (this.resto.length) this.linha(this.resto);
    this.resto = Buffer.alloc(0);
    // Sem cabeçalho, sem nenhuma linha legível ou com metade delas ilegível: o arquivo mudou, e nada dele se usa.
    if (!this.coluna || !this.lidas || this.naoLidas > this.lidas) throw new ArquivoInesperado('formato');
    const precos = [...this.series.values()].map(({ soma, dias, ...s }) => ({ ...s, preco: Math.round((soma / dias) * 10_000) / 10_000 }));
    return { precos, linhas: this.lidas };
  }

  private linha(bytes: Buffer): void {
    // Os campos que decidem (estado, dia e preço) são os mesmos nas duas codificações: o texto só é decodificado se a linha interessa.
    const crua = bytes.toString('latin1').replace(/\r$/, '');
    if (!crua.trim()) return;
    const campos = crua.split(';');
    if (!this.coluna) {
      this.coluna = this.cabecalho(campos);
      return;
    }
    const campo = (c: Campo, de = campos) => limpo(de[this.coluna?.[c] ?? -1]);
    const uf = campo('uf').toUpperCase();
    const dia = diaLido(campo('data'));
    const preco = precoLido(campo('preco'));
    if (!/^[A-Z]{2}$/.test(uf) || !dia || !preco) {
      this.naoLidas++;
      return;
    }
    this.lidas++;
    // A semana de agora pode terminar depois de hoje; data mais adiante que isso é erro de digitação.
    if (dia < this.desde || dia > somarDias(this.recorte.hoje, 6) || !this.recorte.ufs.has(uf)) return;
    const nivel = this.fonte === 'ceasa' ? 'atacado' : nivelLido(campo('nivel'));
    if (!nivel) return;

    const textos = decodificar(bytes).split(';');
    const produto = campo('produto', textos).slice(0, 120);
    const classe = campo('classificacao', textos).slice(0, 120);
    const nome = comoFrase(classe && chaveDe(classe) !== chaveDe(produto) ? `${produto}, ${classe}` : produto);
    const chave = chaveDe(nome);
    if (!chave) return;
    const data = dia > this.recorte.hoje ? this.recorte.hoje : dia;
    const semana = segundaDaSemana(dia);
    const id = `${uf}|${nivel}|${chave}|${semana}`;
    const s = this.series.get(id);
    if (s) {
      s.soma += preco;
      s.dias += 1;
      if (data > s.data) s.data = data;
      return;
    }
    if (this.series.size >= SERIES_MAXIMAS) throw new ArquivoInesperado('formato');
    const escrita = (campo('unidade', textos) || 'kg').toLowerCase().slice(0, 20);
    const unidade = MEDIDA_DA_CEASA[chaveDe(escrita)] ?? escrita;
    this.series.set(id, { uf, nivel, chave, nome, unidade, semana, data, soma: preco, dias: 1 });
  }

  private cabecalho(campos: string[]): Partial<Record<Campo, number>> {
    // A marca do UTF-8 no começo do arquivo, lida como texto.
    const nomes = campos.map((c, i) => limpo(i ? c : c.replace(/^(ï»¿|﻿)/, '')).toLowerCase());
    const { obrigatorias, outras } = COLUNAS[this.fonte];
    const achar = (de: Partial<Record<Campo, string[]>>) =>
      Object.entries(de).map(([campo, nomesDele]) => [campo as Campo, nomes.findIndex((n) => nomesDele.includes(n))] as const);
    const certas = achar(obrigatorias);
    if (certas.some(([, i]) => i < 0)) throw new ArquivoInesperado('formato');
    return Object.fromEntries([...certas, ...achar(outras).filter(([, i]) => i >= 0)]);
  }
}

// ─── Qual produto da Conab é este insumo ────────────────────────────────────

export type ProdutoDaConab = { fonte: Fonte; chave: string; nome: string };

/** O mesmo produto escrito de outro jeito. */
const SINONIMOS: Record<string, string> = {
  mucarela: 'mussarela', muzarela: 'mussarela', mozarela: 'mussarela', mozzarella: 'mussarela', muzzarela: 'mussarela',
  aipim: 'mandioca', macaxeira: 'mandioca', mexerica: 'tangerina', bergamota: 'tangerina',
};
/** Não distinguem um produto do outro. */
const COMUNS = new Set(
  ('de da do das dos com sem para em kg gr ml un cx pct tipo classe queijo carne bovina bovino suina suino ave aves fatiado fatiada ralado ralada ' +
    'moido moida inteiro inteira resfriado resfriada congelado congelada fresco fresca nacional extra especial premium').split(' '),
);
function palavras(t: string): string[] {
  return chaveDe(t)
    .split(' ')
    .filter((p) => p.length > 1 && !/\d/.test(p))
    .map((p) => (p.endsWith('oes') ? `${p.slice(0, -3)}ao` : p.length > 3 && p.endsWith('s') ? p.slice(0, -1) : p))
    .map((p) => SINONIMOS[p] ?? p)
    .filter((p) => !COMUNS.has(p));
}

/** Quantos se propõem para um insumo. */
export const PROPOSTAS = 5;

/**
 * Os produtos da Conab que podem ser um insumo, o mais parecido primeiro. É PROPOSTA: a pessoa confirma, e sem a confirmação o mercado
 * não entra na conta. A primeira palavra que distingue o insumo tem de estar no produto ("Molho de tomate" não é tomate).
 *
 * O catálogo se prepara uma vez e responde por todos os insumos da loja: a lista pergunta por centenas deles.
 */
export function parecidosNaConab<P extends ProdutoDaConab>(catalogo: readonly P[]): (nomes: readonly string[]) => P[] {
  type Preparado = { produto: P; principal: string[]; todas: Set<string> };
  const comAPalavra = new Map<string, Preparado[]>();
  for (const produto of catalogo) {
    const [principal, ...resto] = produto.nome.split(',').map(palavras);
    const p: Preparado = { produto, principal, todas: new Set([...principal, ...resto.flat()]) };
    for (const palavra of p.todas) {
      const lista = comAPalavra.get(palavra);
      if (lista) lista.push(p);
      else comAPalavra.set(palavra, [p]);
    }
  }
  return (nomes) => {
    const notas = new Map<Preparado, number>();
    for (const doInsumo of nomes.map(palavras)) {
      for (const p of comAPalavra.get(doInsumo[0] ?? '') ?? []) {
        const iguais = [...p.todas].filter((x) => doInsumo.includes(x)).length;
        // Tudo o que o nome do produto diz está no insumo? Depois, quanto do resto (a classificação) também está.
        const nota = (p.principal.every((x) => doInsumo.includes(x)) ? 1 : 0) + iguais / p.todas.size;
        if (nota > (notas.get(p) ?? 0)) notas.set(p, nota);
      }
    }
    return [...notas]
      .sort(([a, na], [b, nb]) => nb - na || (a.produto.chave + a.produto.fonte < b.produto.chave + b.produto.fonte ? -1 : 1))
      .slice(0, PROPOSTAS)
      .map(([p]) => p.produto);
  };
}

/** A busca que a pessoa escreve: os que têm todas as palavras dela, pelo nome. */
export function procurarNaConab<P extends ProdutoDaConab>(catalogo: readonly P[], busca: string): P[] {
  const pedacos = chaveDe(busca).split(' ').filter(Boolean);
  if (!pedacos.length) return [];
  return catalogo
    .filter((p) => pedacos.every((x) => chaveDe(p.nome).includes(x)))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || (a.fonte < b.fonte ? -1 : 1));
}
