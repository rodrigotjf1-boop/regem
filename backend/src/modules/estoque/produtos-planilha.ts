import { arredondarEstoque } from '../../common/conversao-unidade';
import { lerXlsxDetalhado } from '../cliente/ler-xlsx';
import { chaveNome, limparMarcas, limparNome, maisParecido } from './produto-nome';
import { normalizarUnidade, type UnidadeEstoque } from './unidades';

// Importação e exportação do cadastro de produtos do estoque por planilha (Excel .xlsx ou CSV).
// Aqui fica só o que não toca o banco: ler o arquivo, achar as colunas pelo TÍTULO e dizer, para
// cada linha, se o produto é novo, se já existe ou se parece com um que existe. O serviço usa
// isto na prévia (nada é gravado) e grava depois, com o que a pessoa conferiu.
//
// Formatos reconhecidos pelo cabeçalho: o relatório de estoque do Alô Chefia (Produto,
// Quantidade, Unidade, Último preço, Preço médio, Estoque mínimo, Categorias), a exportação do
// próprio Regem e qualquer planilha que tenha ao menos uma coluna de nome. A coluna ID e as
// demais que o Regem não usa são ignoradas.

/* eslint-disable @typescript-eslint/no-explicit-any */
export const PLANILHA_MAX_LINHAS = 2000;

export type Formato = 'alochefia' | 'regem' | 'generico';
export type Situacao = 'novo' | 'igual' | 'parecido' | 'repetido';

export type LinhaProduto = {
  /** Linha no arquivo (1 = primeira), para a pessoa achar. */
  linha: number;
  nome: string;
  /** Nome com a primeira letra maiúscula, quando veio todo em maiúsculas ou todo em minúsculas. */
  nomeFormatado: string;
  /** Nome comercial (como é comprado) e marcas, quando a planilha traz as colunas (mig 311). */
  nomeComercial: string;
  marcas: string[];
  unidadeArquivo: string;
  /** Unidade da lista do Regem que corresponde; `null` = a pessoa escolhe. */
  unidade: UnidadeEstoque | null;
  /**
   * A categoria da linha. Na coluna "Categorias" (o relatório do Alô Chefia, que traz uma LISTA separada por vírgula), a
   * primeira; na coluna "Categoria" (a exportação do Regem e a planilha comum), o texto inteiro — "Frios, queijos e
   * laticínios" é UMA categoria (EST-R1-28).
   */
  categoria: string;
  estoqueMinimo: number | null;
  custo: number | null;
  quantidade: number | null;
  /**
   * Só quando há (EST-R1-89): as células de número que vieram preenchidas e NÃO viraram número ("dez", "—"). Antes viravam vazio
   * calado — o custo entrava 0 e o saldo não entrava, sem a pessoa saber. A tela avisa com a célula antes de importar.
   */
  naoLidos?: NumeroNaoLido[];
  situacao: Situacao;
  /**
   * Só na linha `repetido` (EST-R2-14): a linha que a bloqueou (a 1ª que pode ser importada com o mesmo nome ou nome
   * comercial) e o que ela seria sem esse bloqueio. Se a pessoa desmarcar a que bloqueia, a tela libera esta.
   */
  repetidoDe?: number;
  situacaoSemRepeticao?: 'novo' | 'parecido';
  /**
   * O nome e o nome comercial da linha como a GRAVAÇÃO os compara (`chaveNome`; conferência da R2, 30/11/2026): a tela aplica
   * sobre o que está marcado a mesma régua gulosa da gravação — dois bloqueadores e a cascata, não só o 1º.
   */
  chaves: string[];
  /**
   * Produto do Regem igual ou parecido (situação `igual`/`parecido`). `nome` é sempre o do produto (o da ficha);
   * `pelo` diz se casou pelo nome dele ou pelo NOME COMERCIAL (o da compra — regra do dono, 25/11/2026: planilha de
   * estoque de outro sistema, lista, pedido e nota trazem o nome de compra; o `nome` foi renomeado para a ficha).
   */
  existente: { id: string; nome: string; pelo: 'nome' | 'comercial'; nomeComercial: string | null } | null;
};

/** Produto do Regem com que a planilha é comparada: o nome (da ficha) e o nome comercial (da compra), quando tem. */
export type ProdutoExistente = { id: string; nome: string; nomeComercial?: string | null };

/** Uma célula de número que não converteu: o dado, o título da coluna no arquivo e o texto como veio (cortado em 60). */
export type NumeroNaoLido = { campo: 'minimo' | 'custo' | 'quantidade'; coluna: string; valor: string };

/** O arquivo lido: a tabela de textos e o que ela sozinha perde. */
export type Leitura = {
  tabela: string[][];
  decimalPonto: boolean;
  /** A linha FÍSICA do arquivo de cada linha da tabela (EST-R1-105): a linha vazia sai da tabela, o número das outras fica. */
  numeroDaLinha?: number[];
  /** Só no Excel (EST-R1-89): a célula guarda um número cru (ponto decimal); a de TEXTO se lê na regra brasileira, como no CSV. */
  numericas?: boolean[][];
};

const semAcento = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// Títulos aceitos por coluna, em ordem de preferência (o primeiro que existir no arquivo vale).
const TITULOS: Record<'nome' | 'comercial' | 'marcas' | 'unidade' | 'categoria' | 'minimo' | 'custo' | 'quantidade', string[]> = {
  nome: ['produto', 'nome do produto', 'nome', 'insumo', 'item', 'descricao'],
  comercial: ['nome comercial', 'nome fantasia', 'nome de compra', 'nome na compra'],
  marcas: ['marcas', 'marca'],
  unidade: ['unidade', 'unidade de medida', 'unidade principal', 'medida', 'und', 'unid', 'un'],
  categoria: ['categoria', 'categorias', 'grupo'],
  minimo: ['estoque minimo', 'minimo', 'estoque min', 'est minimo'],
  custo: ['preco medio', 'custo medio', 'custo', 'preco de custo', 'ultimo preco', 'valor unitario'],
  quantidade: ['quantidade', 'saldo', 'estoque atual', 'estoque', 'qtd', 'qtde'],
};

/** Texto do arquivo → tabela. Excel (.xlsx) ou CSV (vírgula, ponto e vírgula ou tabulação). */
export function lerTabela(buffer: Buffer, nomeArquivo = ''): Leitura {
  const nome = nomeArquivo.toLowerCase();
  if (/\.(xls|pdf|ods|numbers)$/.test(nome) || buffer.subarray(0, 4).toString('latin1') === '%PDF')
    throw new Error('Envie em Excel (.xlsx) ou CSV. O .xls antigo e o PDF não dá para ler com segurança.');
  if (buffer.subarray(0, 2).toString('latin1') === 'PK') {
    const x = lerXlsxDetalhado(buffer);
    return { tabela: x.linhas, decimalPonto: true, numeroDaLinha: x.numeroDaLinha, numericas: x.numericas };
  }
  // CSV: UTF-8 por padrão; em Latin-1/Windows-1252 (acentos viram �), relê assim.
  let texto = buffer.toString('utf8');
  if (texto.includes('�')) texto = buffer.toString('latin1');
  texto = texto.replace(/^﻿/, '');
  const linhas = linhasCsv(texto);
  if (!linhas.length) return { tabela: [], decimalPonto: false, numeroDaLinha: [] };
  // O separador UMA vez (DP-12 da conferência da R2, 30/11/2026): calculado dentro do `map`, ele dividia até 10 linhas × 3
  // separadores para CADA linha — um CSV de 150 mil linhas curtas (cabe nos 5 MB) travava a API antes da recusa por tamanho.
  const separador = separadorCsv(linhas.map((l) => l.texto));
  return { tabela: linhas.map((l) => dividirCsv(l.texto, separador)), decimalPonto: false, numeroDaLinha: linhas.map((l) => l.linha) };
}

const SEPARADORES = [';', '\t', ','];
/**
 * O separador do CSV e a linha de títulos achados JUNTOS (EST-R2-22 da auditoria do Estoque, 29/11/2026): o relatório que
 * traz um título antes ("Relatório de estoque" na 1ª linha, "Produto,Unidade,Quantidade" na 2ª) fazia o separador sair da
 * 1ª linha — ponto e vírgula, que não aparece em nenhuma — e o cabeçalho virava uma célula só ("não achei a coluna de nome").
 * Agora vale o separador que, numa das 10 primeiras linhas, faz aparecer uma coluna de nome; com mais de um, o de mais
 * colunas. Sem nenhum, a regra de antes (o que mais divide a 1ª linha).
 */
function separadorCsv(linhas: string[]): string {
  let melhor: { s: string; n: number } | null = null;
  for (const s of SEPARADORES)
    for (let i = 0; i < Math.min(linhas.length, 10); i++) {
      const titulos = dividirCsv(linhas[i], s).map(semAcento);
      if (TITULOS.nome.some((t) => titulos.includes(t))) {
        if (!melhor || titulos.length > melhor.n) melhor = { s, n: titulos.length };
        break;
      }
    }
  if (melhor) return melhor.s;
  return SEPARADORES.map((s) => ({ s, n: dividirCsv(linhas[0], s).length })).sort((a, b) => b.n - a.n)[0].s;
}

// Quebra em linhas sem cortar campo entre aspas que contenha quebra (e aceita CRLF, CR e LF). Cada registro leva a linha FÍSICA em
// que começa, contada ANTES de tirar as vazias (EST-R1-105 da auditoria do Estoque, 06/12/2026): com a linha 2 vazia, a prévia dizia
// "linha 2" para a Farinha da linha 3. A quebra dentro de aspas também conta linha.
function linhasCsv(texto: string): { texto: string; linha: number }[] {
  const out: { texto: string; linha: number }[] = [];
  let cur = '';
  let aspas = false;
  let fisica = 1;
  let inicio = 1;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (ch === '"') aspas = !aspas;
    if (ch === '\n' || ch === '\r') {
      const crlf = ch === '\r' && texto[i + 1] === '\n';
      if (crlf) i++;
      fisica++;
      if (!aspas) {
        out.push({ texto: cur, linha: inicio });
        cur = '';
        inicio = fisica;
      } else cur += crlf ? '\r\n' : ch;
    } else cur += ch;
  }
  if (cur) out.push({ texto: cur, linha: inicio });
  return out.filter((l) => l.texto.trim() !== '');
}

function dividirCsv(linha: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (aspas) {
      if (ch === '"' && linha[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') aspas = false;
      else cur += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === sep) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

/**
 * Número de uma célula. No Excel o valor cru (célula de NÚMERO) usa ponto; no CSV brasileiro e na célula de TEXTO do Excel, a regra
 * brasileira (`decimalPonto = false` — EST-R1-89: "R$ 1.234,50" numa célula de texto voltava vazio).
 */
export function numeroDaCelula(texto: string | undefined, decimalPonto: boolean): number | null {
  // Só o primeiro número da célula ("3 pote" → 3; "R$ 5,49" → 5,49; "1.2E-2" do Excel).
  const m = String(texto ?? '').match(/-?\d[\d.,]*(?:[eE][+-]?\d+)?/);
  if (!m) return null;
  let t = m[0].replace(/[.,]+$/, '');
  if (!decimalPonto) {
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.'); // 1.234,56 → 1234.56
    // 1.234 → 1234. O milhar não começa por zero: "0.427" é 0,427 (escrito com ponto), nunca 427.
    else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  } else if (t.includes(',') && !t.includes('.')) t = t.replace(',', '.');
  return numeroDaPlanilha(Number(t));
}

/**
 * O número como a planilha o guarda, na ida e na volta (EST-R1-88 da auditoria do Estoque, 06/12/2026): 15 algarismos
 * SIGNIFICATIVOS — o que o Excel guarda numa célula, sem o ruído do ponto flutuante (0,1 + 0,2). O mínimo, o custo e a quantidade do
 * estoque são `numeric` SEM limite de casas (conferido no banco local e na nuvem em 07/12/2026); a casa FIXA (4 na exportação, 6 na
 * importação) zerava o mínimo e o saldo de 0,00004 kg e fazia o custo 22,123456 voltar 22,1235. Arredondar é só da apresentação:
 * o Excel mostra a célula no formato "Geral" e guarda o número inteiro. A régua de gravar do estoque (`arredondarEstoque`, ERR-196).
 */
export function numeroDaPlanilha(n: number): number | null {
  return Number.isFinite(n) ? arredondarEstoque(n) || 0 : null;
}

/** "CALDAS E COBERTURAS" → "Caldas e coberturas"; nome com maiúsculas no meio fica como está. */
export function formatarTexto(texto: string): string {
  const t = limparNome(texto);
  if (!t) return '';
  const letras = t.replace(/[^\p{L}]/gu, '');
  if (!letras) return t;
  // Tudo maiúsculo, tudo minúsculo ou o Caps Lock invertido ("lEGUMINOSA").
  const resto = letras.slice(1);
  const todoIgual =
    letras === letras.toUpperCase() ||
    letras === letras.toLowerCase() ||
    (resto.length > 1 && resto === resto.toUpperCase());
  if (!todoIgual) return t;
  const baixo = t.toLowerCase();
  return baixo.charAt(0).toUpperCase() + baixo.slice(1);
}

export type PreviaPlanilha = {
  formato: Formato;
  /** Título, no arquivo, da coluna usada para cada dado (`null` = o arquivo não tem). */
  colunas: Record<keyof typeof TITULOS, string | null>;
  /**
   * Colunas do arquivo que NÃO entram (decisão do dono, rodada 2 da auditoria do Estoque — a recomendada): a prévia diz o
   * que fica de fora (ID, fornecedores, setores, conversões…) em vez de a pessoa achar que a planilha voltou inteira.
   */
  colunasIgnoradas: string[];
  linhas: LinhaProduto[];
  /** Unidades do arquivo, com a sugestão e quantos produtos usam cada uma. */
  unidades: { noArquivo: string; sugestao: UnidadeEstoque | null; produtos: number }[];
  /**
   * Categorias do arquivo que ainda não existem no Regem — só das linhas que podem entrar (EST-R1-30): a linha igual a um
   * cadastro nunca é gravada, e a categoria dela não é criada. A repetida conta (desmarcada a que a bloqueia, ela entra); a tela
   * mostra só as das linhas MARCADAS (`categoriasQueSeraoCriadas`).
   */
  categoriasNovas: string[];
  /** A coluna de categoria traz uma LISTA ("Categorias", separadas por vírgula) e a linha fica com a primeira (EST-R1-28). */
  categoriaEmLista: boolean;
  resumo: { total: number; novos: number; parecidos: number; iguais: number; repetidos: number; semNome: number };
};

/**
 * Lê a tabela e classifica cada produto frente ao que já existe. `existentes` = produtos ativos
 * que a pessoa enxerga (com o nome comercial); `categorias` = nomes das categorias já cadastradas.
 * `leitura`: o que `lerTabela` dá além da tabela — a linha física de cada linha e, no Excel, quais células são número cru. Sem ela,
 * a linha é contada pela posição e toda célula segue `decimalPonto` (como antes).
 */
export function montarPrevia(
  tabela: string[][],
  decimalPonto: boolean,
  existentes: ProdutoExistente[],
  categorias: string[],
  leitura: Pick<Leitura, 'numeroDaLinha' | 'numericas'> = {},
): PreviaPlanilha {
  // Cabeçalho: a primeira das 10 primeiras linhas que tem uma coluna de nome (relatório pode
  // trazer um título antes).
  let iCab = -1;
  let cab: string[] = [];
  for (let i = 0; i < Math.min(tabela.length, 10); i++) {
    const titulos = tabela[i].map(semAcento);
    if (TITULOS.nome.some((t) => titulos.includes(t))) { iCab = i; cab = titulos; break; }
  }
  if (iCab < 0)
    throw new Error(
      'Não achei a coluna com o nome do produto. A primeira linha da planilha precisa ter os títulos — por exemplo: Produto, Unidade, Categoria, Estoque mínimo.',
    );
  const achar = (chave: keyof typeof TITULOS) => {
    for (const t of TITULOS[chave]) { const i = cab.indexOf(t); if (i >= 0) return i; }
    return -1;
  };
  const idx = {
    nome: achar('nome'), comercial: achar('comercial'), marcas: achar('marcas'), unidade: achar('unidade'), categoria: achar('categoria'),
    minimo: achar('minimo'), custo: achar('custo'), quantidade: achar('quantidade'),
  };
  const titulo = (i: number) => (i >= 0 ? (tabela[iCab][i] ?? '').trim() : null);
  const tem = (t: string) => cab.includes(t);
  // Só a coluna "Categorias" (no plural — o título do relatório do Alô Chefia) é uma LISTA separada por vírgula. A
  // "Categoria" da exportação do Regem e da planilha comum guarda o nome inteiro: cortar na vírgula fazia a categoria
  // "Frios, queijos e laticínios" voltar como "Frios" ao importar o próprio arquivo do Regem (EST-R1-28).
  const categoriaEmLista = idx.categoria >= 0 && cab[idx.categoria] === 'categorias';
  const formato: Formato =
    tem('produto') && tem('preco medio') && tem('ultimo preco') && tem('categorias')
      ? 'alochefia'
      : tem('produto') && tem('fornecedores') && tem('setores')
        ? 'regem'
        : 'generico';

  const dados = tabela.slice(iCab + 1);
  if (dados.length > PLANILHA_MAX_LINHAS)
    throw new Error(`A planilha tem ${dados.length} linhas; o limite por importação é ${PLANILHA_MAX_LINHAS}. Divida o arquivo.`);

  // Cada produto entra pelo nome E pelo nome comercial. O NOME vence: o comercial de um produto que é igual ao nome de
  // outro não toma o lugar dele (por isso os nomes entram primeiro e o comercial só ocupa chave livre).
  type Apelido = { e: ProdutoExistente; texto: string; pelo: 'nome' | 'comercial' };
  const apelidos: Apelido[] = [
    ...existentes.map((e): Apelido => ({ e, texto: e.nome, pelo: 'nome' })),
    ...existentes
      .filter((e) => (e.nomeComercial ?? '').trim() && chaveNome(e.nomeComercial!) !== chaveNome(e.nome))
      .map((e): Apelido => ({ e, texto: e.nomeComercial!, pelo: 'comercial' })),
  ];
  const porChave = new Map<string, Apelido>();
  for (const a of apelidos) if (!porChave.has(chaveNome(a.texto))) porChave.set(chaveNome(a.texto), a);
  const existenteDe = (a: Apelido): NonNullable<LinhaProduto['existente']> => ({
    id: a.e.id, nome: a.e.nome, pelo: a.pelo, nomeComercial: (a.e.nomeComercial ?? '').trim() || null,
  });
  const categoriasExistentes = new Set(categorias.map(chaveNome));
  // Nome e nome comercial RESERVADOS pelas linhas que podem ser importadas (novo/parecido), com a linha que reservou. A linha
  // igual a um cadastro ou já repetida é pulada na gravação — não reserva nada (EST-R2-14 da auditoria do Estoque, 29/11/2026:
  // "Pacote 5 kg", repetida, ocupava o comercial "Xarope de agave" e a linha do Xarope, nova, sumia da importação).
  const reservadoPor = new Map<string, number>();
  const linhas: LinhaProduto[] = [];
  const contUnidade = new Map<string, number>();
  const novasCategorias = new Map<string, string>();
  let semNome = 0;

  dados.forEach((l, i) => {
    const cel = (j: number) => (j >= 0 ? (l[j] ?? '').trim() : '');
    // A linha na tabela (com o cabeçalho) e, por ela, a linha FÍSICA do arquivo (EST-R1-105).
    const r = iCab + 1 + i;
    // O número de cada célula (EST-R1-89): no Excel, a célula de número cru com ponto e a de TEXTO pela regra brasileira (a do CSV);
    // a preenchida que não converte entra em `naoLidos` — a tela avisa antes de importar, em vez de gravar vazio calado.
    const naoLidos: NumeroNaoLido[] = [];
    const numero = (campo: NumeroNaoLido['campo'], j: number): number | null => {
      const texto = cel(j);
      const n = numeroDaCelula(texto, leitura.numericas ? !!leitura.numericas[r]?.[j] : decimalPonto);
      if (n === null && texto !== '') naoLidos.push({ campo, coluna: titulo(j) ?? '', valor: texto.slice(0, 60) });
      return n;
    };
    const nome = limparNome(cel(idx.nome));
    if (!nome) {
      if (l.some((c) => (c ?? '').trim() !== '')) semNome++;
      return;
    }
    const unidadeArquivo = cel(idx.unidade);
    const categoria = formatarTexto(
      categoriaEmLista ? (cel(idx.categoria).split(',').map((c) => c.trim()).find(Boolean) ?? '') : cel(idx.categoria),
    );
    const chave = chaveNome(nome);
    // O nome comercial da própria linha (planilha que traz a coluna) também acha o produto.
    const comercialDaLinha = limparNome(cel(idx.comercial));
    let situacao: Situacao = 'novo';
    let existente: LinhaProduto['existente'] = null;
    let repetidoDe: number | undefined;
    let situacaoSemRepeticao: 'novo' | 'parecido' | undefined;
    const chaveComercial = comercialDaLinha ? chaveNome(comercialDaLinha) : '';
    const igual = porChave.get(chave) ?? (chaveComercial ? porChave.get(chaveComercial) : undefined);
    const numeroDaLinha = leitura.numeroDaLinha?.[r] ?? r + 1;
    if (igual) { situacao = 'igual'; existente = existenteDe(igual); }
    else {
      const parecido = maisParecido(nome, apelidos.map((a) => ({ ...a, nome: a.texto })));
      const semRepeticao: 'novo' | 'parecido' = parecido ? 'parecido' : 'novo';
      // Repetido no arquivo pela MESMA régua da gravação (`confirmar` barra o nome e o nome comercial já reservados —
      // EST-R1-06), mas só contra o que uma linha IMPORTÁVEL reservou (EST-R2-14).
      const bloqueio = reservadoPor.get(chave) ?? (chaveComercial ? reservadoPor.get(chaveComercial) : undefined);
      if (bloqueio !== undefined) {
        situacao = 'repetido';
        repetidoDe = bloqueio;
        situacaoSemRepeticao = semRepeticao;
      } else {
        situacao = semRepeticao;
        if (parecido) existente = existenteDe(parecido);
        if (!reservadoPor.has(chave)) reservadoPor.set(chave, numeroDaLinha);
        if (chaveComercial && !reservadoPor.has(chaveComercial)) reservadoPor.set(chaveComercial, numeroDaLinha);
      }
    }
    contUnidade.set(unidadeArquivo, (contUnidade.get(unidadeArquivo) ?? 0) + 1);
    // A categoria nova só da linha que pode entrar (EST-R1-30): a linha IGUAL a um cadastro é pulada na gravação, e a
    // categoria dela nunca é criada — a prévia anunciava "Tempero" do produto que já existia e só criava "Frutas".
    if (situacao !== 'igual' && categoria && !categoriasExistentes.has(chaveNome(categoria)) && !novasCategorias.has(chaveNome(categoria)))
      novasCategorias.set(chaveNome(categoria), categoria);
    linhas.push({
      linha: numeroDaLinha,
      nome,
      nomeFormatado: formatarTexto(nome),
      nomeComercial: comercialDaLinha, // como está na planilha (a padronização é só do nome)
      marcas: marcasDaCelula(cel(idx.marcas), formato),
      unidadeArquivo,
      unidade: normalizarUnidade(unidadeArquivo),
      categoria,
      estoqueMinimo: numero('minimo', idx.minimo),
      custo: numero('custo', idx.custo),
      quantidade: numero('quantidade', idx.quantidade),
      ...(naoLidos.length ? { naoLidos } : {}),
      situacao,
      ...(repetidoDe !== undefined ? { repetidoDe, situacaoSemRepeticao } : {}),
      chaves: chaveComercial && chaveComercial !== chave ? [chave, chaveComercial] : [chave],
      existente,
    });
  });
  // Arquivo que não rendeu produto nenhum é erro, não "vazio" (LIC-092).
  if (!linhas.length) throw new Error('A planilha não tem nenhum produto abaixo da linha de títulos.');

  const conta = (s: Situacao) => linhas.filter((x) => x.situacao === s).length;
  const usadas = new Set(Object.values(idx).filter((j) => j >= 0));
  return {
    formato,
    colunas: {
      nome: titulo(idx.nome), comercial: titulo(idx.comercial), marcas: titulo(idx.marcas), unidade: titulo(idx.unidade), categoria: titulo(idx.categoria),
      minimo: titulo(idx.minimo), custo: titulo(idx.custo), quantidade: titulo(idx.quantidade),
    },
    colunasIgnoradas: tabela[iCab].map((t, j) => ({ t: (t ?? '').trim(), j })).filter((c) => c.t && !usadas.has(c.j)).map((c) => c.t),
    linhas,
    unidades: [...contUnidade.entries()]
      .map(([noArquivo, produtos]) => ({ noArquivo, sugestao: normalizarUnidade(noArquivo), produtos }))
      .sort((a, b) => b.produtos - a.produtos),
    categoriasNovas: [...novasCategorias.values()].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    categoriaEmLista,
    resumo: {
      total: linhas.length,
      novos: conta('novo'),
      parecidos: conta('parecido'),
      iguais: conta('igual'),
      repetidos: conta('repetido'),
      semNome,
    },
  };
}

// ── Marcas na célula ──────────────────────────────────────────────────────────────────────
// EST-R1-61 (auditoria do Estoque R1b; V164, a mesma régua da categoria do ERR-1325): a importação dividia a célula de marcas em
// ";", "," ou "|" em QUALQUER planilha — o próprio arquivo do Regem com a marca "Campo, Serra e Mar" voltava como "Campo" e
// "Serra e Mar". No formato do Regem a lista é reversível: separada por "; " e, dentro de uma marca, o ";" dobrado (";;"). A
// planilha de fora (Alô Chefia, a comum) segue a heurística de texto livre (`limparMarcas`).

/** A célula de marcas da exportação do Regem: "; " entre as marcas, o ";" de dentro de uma marca dobrado. */
export function celulaDasMarcas(marcas: unknown): string {
  return (Array.isArray(marcas) ? marcas : []).map((m) => String(m ?? '').replace(/;/g, ';;')).join('; ');
}

/** As marcas de uma célula: no formato do Regem, a lista exata de `celulaDasMarcas`; nos outros, a heurística de texto livre. */
export function marcasDaCelula(texto: string, formato: Formato): string[] {
  if (formato !== 'regem') return limparMarcas(texto);
  const marcas: string[] = [];
  let atual = '';
  for (let i = 0; i < texto.length; i++) {
    if (texto[i] !== ';') atual += texto[i];
    else if (texto[i + 1] === ';') {
      atual += ';';
      i++;
    } else {
      marcas.push(atual);
      atual = '';
    }
  }
  marcas.push(atual);
  return limparMarcas(marcas);
}

// ── Exportação ────────────────────────────────────────────────────────────────────────────
// Os títulos são os mesmos que a importação reconhece: o arquivo exportado entra de volta.
export function tabelaDeExportacao(itens: any[], verFinanceiro: boolean): { linhas: (string | number | null)[][]; larguras: number[] } {
  const cab = ['Produto', 'Nome comercial', 'Marcas', 'Categoria', 'Unidade', 'Estoque mínimo', 'Saldo'];
  const larguras = [38, 34, 26, 24, 12, 16, 12];
  if (verFinanceiro) { cab.push('Custo médio', 'Valor em estoque'); larguras.push(14, 18); }
  cab.push('Fornecedores', 'Setores', 'Conversões', 'Validade após aberto (dias)');
  larguras.push(34, 26, 30, 26);
  // A precisão guardada, não 4 casas (EST-R1-88): o arquivo exportado entra de volta com os mesmos números.
  const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : numeroDaPlanilha(Number(v)));
  const linhas: (string | number | null)[][] = [cab];
  for (const i of itens) {
    const l: (string | number | null)[] = [
      i.nome, i.nomeComercial ?? '', celulaDasMarcas(i.marcas),
      i.categoriaNome ?? '', i.unidadeLista ?? i.unidadeMedida, n(i.estoqueMinimo), n(i.saldo),
    ];
    if (verFinanceiro) l.push(n(i.custoMedio), n(i.valorEstoque));
    l.push(
      (i.fornecedorNomes ?? []).join(', '),
      (i.setorNomes ?? []).join(', '),
      (i.conversoes ?? [])
        .map((c: any) => `1 ${c.unidadeDeLista ?? c.unidadeDe} = ${String(c.fator).replace('.', ',')} ${c.unidadeParaLista ?? c.unidadePara}`)
        .join('; '),
      i.validadeAbertoDias ?? null,
    );
    linhas.push(l);
  }
  return { linhas, larguras };
}
