// QUANTO PREPARAR (protótipo `mockups/regem-quanto-preparar.html`, QP-1 a QP-13; mig 653, só nuvem): o que a porta `/quanto-preparar` devolve e
// as frases de Tarefas › Pedidos de produção › "Preparo de hoje", "Previsto e real" e "Ajustes". A conta, a situação de cada linha e as recusas
// são do servidor (V74): aqui só se lê, se junta e se diz. O `npm run check:quanto-preparar` compara os dois lados.
import { lerQuantidade } from './compras-prontas';
import { comMaiuscula, diaBr, emLista, naLoja, quantos } from './conciliacao';

// ─── O que a porta devolve ───────────────────────────────────────────────────

export const SITUACOES_DO_PREPARO = ['abrir', 'mostra', 'cedo', 'tem', 'aberta'] as const;
export type SituacaoDoPreparo = (typeof SITUACOES_DO_PREPARO)[number];
export const SITUACOES_DA_CONTA = ['mostra', 'vivo', 'cedo', 'oferece'] as const;
export type SituacaoDaConta = (typeof SITUACOES_DA_CONTA)[number];
/** `guardado`: o que alguém guardou com etiqueta no fim do dia, e ainda vale. */
export type DeQuemEOTem = 'estoque' | 'pessoa' | 'guardado';
/** O que fez a lista pedir menos do que a conta: o lote a usar primeiro, ou a quantidade menor que alguém testa naquele dia da semana. */
export type FreioDaLista = { tipo: 'lote'; codigo: string | null; validade: string | null; resta: number } | { tipo: 'teste'; teto: number; menos: number; ficou: boolean };

export type OrdemDaLinha = { quantidade: number; unidade: string; abertaAs: string; comeca: string | null; pronto: string | null; pronta: boolean; quantas: number };
export type LinhaNaTela = {
  loja: string;
  item: string;
  nome: string;
  unidade: string;
  situacao: SituacaoDoPreparo;
  conta: SituacaoDaConta;
  emTesteAte: string | null;
  deveSair: number | null;
  folga: { pct: number; soma: number } | null;
  tem: number | null;
  temDeQuem: DeQuemEOTem | null;
  saiuHoje: number;
  fazer: number | null;
  passo: number | null;
  comecarAs: string | null;
  prontoAte: string | null;
  falta: { vistos: number; faltam: number; valeEm: string } | null;
  desdeQuando: string;
  semanaPassada: { dia: string; saiu: number } | null;
  ordem: OrdemDaLinha | null;
  /** Só vem quando a lista pede menos do que a conta. */
  freio?: FreioDaLista;
};

/** `podeContar`: a loja viveu a data menos vezes do que a conta pede. `mandou`: alguém mandou contar mesmo assim, e pode desfazer. */
export type DataNaTela = { dia: string; nome: string; vezes: number; variacao: number; vale: boolean; podeContar: boolean; mandou: string | null };
export type DiaSabido = { diaDaSemana: number; vistos: number; valeEm: string | null; fechada: boolean };
export type TirarDoFreezer = { item: string; nome: string; unidade: string; pacotes: number; pacote: number; quanto: number; tem: number | null };
export type LojaDoPreparo = {
  id: string;
  nome: string;
  hoje: string;
  fechada: 'avisou' | 'nunca_abre' | null;
  nova: boolean;
  semItens: boolean;
  primeiroDia: string | null;
  sei: DiaSabido[];
  semana: { olhei: number; valem: number };
  chuva: { vezes: number; variacao: number; vale: boolean } | null;
  chuvaDeSempre: boolean;
  dataDeHoje: DataNaTela | null;
  dataDeAmanha: (DataNaTela & { exemplo: { nome: string; unidade: string; de: number; para: number } | null }) | null;
  chuvaEDatas: boolean;
  freezer: TirarDoFreezer[];
};
export type Nomeada = { id: string; nome: string };
export type ListaDoPreparo = { eu: { presidente: boolean; gestao: boolean }; lojas: LojaDoPreparo[]; itens: LinhaNaTela[]; falharam: Nomeada[] };

export type AjusteDaConta = { nome: string; vezes: number; variacao: number; soma: number };
export type ForaDaConta = { tipo: 'fechada' | 'tirado' | 'data' | 'chuva' | 'acabou'; nome: string };
export type DiaParecido = { dia: string; saiu: number; acabouAs: string | null; parte: number | null; precisou: number | null; fora: ForaDaConta | null };
/** `lado`: positivo, a loja precisou de mais do que o previsto. */
export type DiaMedido = { dia: string; previsto: number; precisou: number; acabouAs: string | null; gravada: boolean; parte: number | null; lado: number | null };
export type Prova = { dias: number; conta: number; semana: number; porDia: number };
export type ItemDoPreparo = {
  loja: Nomeada;
  hoje: string;
  linha: LinhaNaTela;
  ficha: { nome: string; rendeEm: string; validadeDias: number | null };
  conta: {
    dias: number;
    media: number;
    chuva: AjusteDaConta | null;
    data: AjusteDaConta | null;
    folga: { pct: number; soma: number } | null;
    custaCaro: boolean;
    folgaDoItem: number | null;
    folgaDeFabrica: number;
    /** Os ajustes pedem a mesma folga em todos os itens: a do item não vale. */
    folgaEmTudo: boolean;
    tem: number | null;
    temDeQuem: DeQuemEOTem | null;
    saiuHoje: number;
    aCaminho: number;
    sobra: boolean;
  } | null;
  pelaReceita: boolean;
  /** O ajuste "Contar com a chuva e as datas". */
  chuvaEDatas: boolean;
  parecidos: DiaParecido[];
  quemUsa: { nome: string; quanto: number }[];
  tempo: { minutos: number; ordens: number } | null;
  prova: Prova | null;
  provaDe4: number | null;
  aoVivo: { dias: number; conta: number; semana: number };
  ritmo: { deDia: string; antes: number; agora: number } | null;
  ultimos: DiaMedido[];
};

export type FugiuDaConta = DiaMedido & { loja: string; item: string; nome: string; unidade: string };
export type LinhaDoAcerto = { loja: string; item: string; nome: string; unidade: string; situacao: SituacaoDaConta; emTesteAte: string | null; desdeQuando: string; prova: Prova | null };
export type DiaRuim = { loja: string; dia: string; erro: number; itens: number; porque: string | null };
export type PrevistoEReal = {
  lojas: { id: string; nome: string; ontem: string; motivo: { id: string; motivo: string; em: string } | null }[];
  ontem: { itens: number; acertos: number; fugiram: FugiuDaConta[] };
  erro: { itens: number; conta: number; semana: number; ganhaEm: number } | null;
  piores: DiaRuim[];
  itens: LinhaDoAcerto[];
  falharam: Nomeada[];
};

export type OrdemAberta = { loja: string; item: string; nome: string; quantidade: number; unidade: string };
export type NaoAbriu = { loja: string; item: string; nome: string; motivo: string };
export type AsOrdens = { abertas: OrdemAberta[]; jaEstavam: OrdemAberta[]; naoAbriu: NaoAbriu[] };
export type UmaOrdem = { aberta: OrdemAberta; anotado: boolean | null };

export type ValoresDosAjustes = { prontaAs: string; chuvaEDatas: boolean; folga: number | null; freezer: boolean; gerenteRecebe: boolean; presidenteRecebe: PresidenteRecebe };
export type InsumoDaLoja = { item: string; nome: string; unidade: string; pacote: number | null };
export type AjustesLidos = { valores: ValoresDosAjustes; deFabrica: ValoresDosAjustes; podeMudar: boolean; congelados: { id: string; nome: string; insumos: InsumoDaLoja[] }[] };

// ─── O que a porta recebe ────────────────────────────────────────────────────

/** `fazer`: o que a lista mostrava. Se a conta mudou, a porta devolve a lista de agora e não abre nada. */
export type OrdemPedida = { loja: string; item: string; fazer: number; quantidade: number };
export type UmaOrdemPedida = { loja: string; item: string; quantidade: number; motivo: MotivoDaQuantidade; soHoje: boolean };
export type DiaPedido = { loja: string; dia: string } & ({ tipo: 'fora'; motivo: MotivoDoDia } | { tipo: 'acabou'; item: string; hora: string } | { tipo: 'contar' });
export type MudancaDoItem = { loja: string; item: string; prontoAte?: string | null; folga?: number | null; pacote?: number | null };

export const MOTIVOS_DA_QUANTIDADE = ['Grupo ou excursão', 'Festa ou show perto', 'A loja vai fechar mais cedo', 'Outro motivo'] as const;
export type MotivoDaQuantidade = (typeof MOTIVOS_DA_QUANTIDADE)[number];
export const MOTIVOS_DO_DIA = ['Festa ou show perto', 'Promoção', 'Faltou outro produto'] as const;
export type MotivoDoDia = (typeof MOTIVOS_DO_DIA)[number];
export const HORAS_DA_LISTA = ['11:00', '14:00', '16:00'] as const;
export const PRESIDENTE_RECEBE = ['semana', 'lista', 'nada'] as const;
export type PresidenteRecebe = (typeof PRESIDENTE_RECEBE)[number];
export const O_QUE_RECEBE: Record<PresidenteRecebe, string> = { semana: 'O resumo da semana', lista: 'A lista todo dia', nada: 'Nada' };
export const FOLGAS_EM_TUDO = [5, 10, 15] as const;
export const FOLGA_MAXIMA = 50;
/** Os dias parecidos, e as vezes de cada data, de que a conta precisa. */
export const MINIMO = 3;
export const SEMANAS = 8;
export const DIAS_DA_PROVA = 60;
export const MINIMO_DA_PROVA = 14;
export const DIAS_AO_VIVO = 14;
export const MINIMO_DE_ORDENS = 3;
const ACERTO = 0.1;

// ─── Quantidade, porcentagem e dia ───────────────────────────────────────────

const SIMBOLOS: Record<string, string> = {
  kg: 'kg', quilo: 'kg', quilos: 'kg', g: 'g', gr: 'g', grama: 'g', gramas: 'g', l: 'L', lt: 'L', litro: 'L', litros: 'L', ml: 'ml', mililitro: 'ml', mililitros: 'ml',
};
const NOMES: Record<string, readonly [string, string]> = {
  unidade: ['unidade', 'unidades'], caixa: ['caixa', 'caixas'], fardo: ['fardo', 'fardos'], pacote: ['pacote', 'pacotes'], saco: ['saco', 'sacos'], lata: ['lata', 'latas'],
  garrafa: ['garrafa', 'garrafas'], pote: ['pote', 'potes'], bisnaga: ['bisnaga', 'bisnagas'], bandeja: ['bandeja', 'bandejas'], galão: ['galão', 'galões'], balde: ['balde', 'baldes'],
  rolo: ['rolo', 'rolos'], fita: ['fita', 'fitas'], peça: ['peça', 'peças'], dúzia: ['dúzia', 'dúzias'], maço: ['maço', 'maços'], cartela: ['cartela', 'cartelas'],
  porção: ['porção', 'porções'], fatia: ['fatia', 'fatias'],
};
const APELIDOS: Record<string, string> = { un: 'unidade', und: 'unidade', unid: 'unidade', uni: 'unidade', unidades: 'unidade', porções: 'porção' };
const limpa = (unidade: string): string => unidade.trim().toLowerCase().replace(/\.$/, '');
const nomesDa = (unidade: string) => NOMES[APELIDOS[limpa(unidade)] ?? limpa(unidade)];

const num = (v: number, milhar = true): string => v.toLocaleString('pt-BR', { maximumFractionDigits: 3, useGrouping: milhar });
/** "135 unidades", "5,6 kg": o número nunca se separa do símbolo. */
export function quantidade(v: number, unidade: string): string {
  const simbolo = SIMBOLOS[limpa(unidade)];
  if (simbolo) return `${num(v)}\u00a0${simbolo}`;
  const nomes = nomesDa(unidade);
  return `${num(v)} ${nomes ? nomes[v === 1 ? 0 : 1] : unidade}`;
}
/** Quanto vai em cada prato: abaixo de um quilo, em gramas. */
export function quantoVai(v: number, unidade: string): string {
  const simbolo = SIMBOLOS[limpa(unidade)];
  if (v < 1 && (simbolo === 'kg' || simbolo === 'L')) return quantidade(Number((v * 1000).toPrecision(6)), simbolo === 'kg' ? 'g' : 'ml');
  return quantidade(v, unidade);
}
/** "em unidades", "em kg". */
export const emQueUnidade = (unidade: string): string => SIMBOLOS[limpa(unidade)] ?? nomesDa(unidade)?.[1] ?? unidade;
/** O quilo e o litro se dividem; o resto se conta inteiro. */
export const inteira = (unidade: string): boolean => !['kg', 'L'].includes(SIMBOLOS[limpa(unidade)] ?? '');
/** No campo, sem ponto de milhar. */
export const noCampo = (v: number | null): string => (v === null ? '' : num(v, false));
/** O que a pessoa escreveu, na precisão do item. `zero`: nada pronto é uma resposta. */
export function quantidadeEscrita(texto: string, unidade: string, zero = false): { valor: number } | { erro: string } {
  if (!texto.trim()) return { erro: 'Escreva a quantidade.' };
  const lido = lerQuantidade(texto, inteira(unidade));
  return 'valor' in lido && lido.valor === 0 && !zero ? { erro: 'Escreva mais que zero.' } : lido;
}

export const porcento = (v: number): string => `${Math.round(Math.abs(v) * 100)}%`;
const comSinal = (v: number, texto: string): string => `${v < 0 ? '−' : '+'}${texto}`;
/** "12% a menos"; arredondado para zero, "o mesmo de sempre". */
export const aMais = (variacao: number): string => (Math.round(Math.abs(variacao) * 100) ? `${porcento(variacao)} a ${variacao < 0 ? 'menos' : 'mais'}` : 'o mesmo de sempre');

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const diaDaSemana = (dia: string): number => new Date(`${dia}T12:00:00Z`).getUTCDay();
export const nomeDoDia = (dds: number): string => DIAS[dds];
/** "sexta", "sextas". */
export const semana = (dia: string): string => DIAS[diaDaSemana(dia)];
export const semanas = (dia: string): string => `${semana(dia)}s`;
const masculino = (dia: string): boolean => [0, 6].includes(diaDaSemana(dia));
/** O domingo e o sábado são "os"; os outros dias, "as". */
const noGenero = (dia: string, feminino: string, masc: string): string => (masculino(dia) ? masc : feminino);
/** "das sextas", "dos sábados". */
const dasSemanas = (dia: string): string => `${noGenero(dia, 'das', 'dos')} ${semanas(dia)}`;
/** "das próximas sextas", "dos próximos sábados". */
export const dasProximas = (dia: string): string => `${noGenero(dia, 'das próximas', 'dos próximos')} ${semanas(dia)}`;
/** "sexta, 11/06". */
export const diaComSemana = (dia: string, hoje: string): string => `${semana(dia)}, ${diaBr(dia, hoje)}`;
/** "na sexta, 11/06". */
export const noDia = (dia: string, hoje: string): string => `${noGenero(dia, 'na', 'no')} ${diaComSemana(dia, hoje)}`;
/** "a sexta passada". */
export const aPassada = (dia: string): string => noGenero(dia, `a ${semana(dia)} passada`, `o ${semana(dia)} passado`);

/** O nome da linha: com mais de uma loja na tela, a loja vai junto. */
export const comALoja = (nome: string, loja: string, lojas: readonly Nomeada[]): string => (lojas.length > 1 ? `${nome}, ${nomeDaLoja(loja, lojas)}` : nome);
export const nomeDaLoja = (loja: string, lojas: readonly Nomeada[]): string => lojas.find((l) => l.id === loja)?.nome ?? '';

// ─── A lista ─────────────────────────────────────────────────────────────────

export type Tom = 'ok' | 'aviso' | 'critico' | 'info' | 'neutro';
export const DA_SITUACAO: Record<SituacaoDoPreparo, { tom: Tom; nome: string; filtro: string }> = {
  abrir: { tom: 'aviso', nome: 'Falta abrir', filtro: 'Falta abrir' },
  mostra: { tom: 'neutro', nome: 'Só mostra', filtro: 'Só mostra' },
  cedo: { tom: 'neutro', nome: 'Ainda não dá', filtro: 'Ainda não dá' },
  tem: { tom: 'ok', nome: 'Já tem pronto', filtro: 'Já tem pronto' },
  aberta: { tom: 'ok', nome: 'Ordem aberta', filtro: 'Abertas' },
};
export const DA_CONTA: Record<SituacaoDaConta, { tom: Tom; nome: string }> = {
  mostra: { tom: 'aviso', nome: 'Só mostra' },
  vivo: { tom: 'info', nome: 'Em teste' },
  cedo: { tom: 'neutro', nome: 'Ainda não dá' },
  oferece: { tom: 'ok', nome: 'Oferece a ordem' },
};

/** A coluna "Fazer": a quantidade da ordem, quando ela já existe. Sem conta, "Não sei": nenhum número é inventado. */
export function oQueFazer(l: LinhaNaTela): { texto: string; forte: boolean; apoio: string | null } {
  if (l.ordem) return { texto: quantidade(l.ordem.quantidade, l.ordem.unidade), forte: true, apoio: l.ordem.quantas > 1 ? `Em ${l.ordem.quantas} ordens` : null };
  if (l.fazer === null) return { texto: 'Não sei', forte: false, apoio: l.deveSair === null ? null : 'A receita rende noutra unidade' };
  const apoio = l.freio ? (l.freio.tipo === 'lote' ? 'Usar primeiro o lote que já tem' : freioDito(l.freio, l.unidade, '').titulo) : null;
  return l.fazer ? { texto: quantidade(l.fazer, l.unidade), forte: true, apoio } : { texto: 'Nada', forte: false, apoio };
}
/** Por que a lista pede menos do que a conta. */
export function freioDito(f: FreioDaLista, unidade: string, hoje: string): { titulo: string; texto: string } {
  if (f.tipo === 'lote')
    return {
      titulo: 'Usar primeiro o que já tem',
      texto: `${f.codigo ? `Lote ${f.codigo}: restam` : 'Restam'} ${quantidade(f.resta, unidade)}${f.validade ? `, até ${diaBr(f.validade, hoje || f.validade)}` : ''}. Não preparar mais enquanto ele não acabar.`,
    };
  return { titulo: f.ficou ? 'Fazer menos neste dia' : 'Mudança em teste', texto: `No máximo ${quantidade(f.teto, unidade)} hoje: ${quantidade(f.menos, unidade)} a menos do que a loja fazia, porque sobrava.` };
}
/** A coluna "Começar". Sem a hora de ficar pronto, ou sem o tempo medido, a hora não aparece, e o apoio diz o que falta. */
export function quandoComecar(l: LinhaNaTela): { texto: string; apoio: string | null } {
  if (l.ordem?.pronta) return { texto: 'Já ficou pronta', apoio: null };
  const [hora, ate] = l.ordem ? [l.ordem.comeca, l.ordem.pronto] : [l.fazer ? l.comecarAs : null, l.fazer ? l.prontoAte : null];
  if (!hora && !ate) return { texto: '', apoio: null };
  return { texto: hora ?? '', apoio: ate ? `Pronto às ${ate}` : null };
}
/** A coluna "Deve sair". No item sem conta, o que saiu na semana passada, que é o que a loja tem para olhar. */
export function oQueDeveSair(l: LinhaNaTela, hoje: string): { texto: string; apoio: string | null } {
  if (l.deveSair === null) return { texto: '', apoio: l.semanaPassada ? `${comMaiuscula(noDia(l.semanaPassada.dia, hoje))}, saíram ${quantidade(l.semanaPassada.saiu, l.unidade)}` : null };
  return { texto: quantidade(l.deveSair, l.unidade), apoio: l.tem ? `Já tem ${quantidade(l.tem, l.unidade)}` : null };
}

export const paraAbrir = (l: ListaDoPreparo): (LinhaNaTela & { fazer: number })[] => l.itens.filter((i): i is LinhaNaTela & { fazer: number } => i.situacao === 'abrir' && i.fazer !== null);
export function faixaDasOrdens(abrir: readonly LinhaNaTela[], lojas: readonly Nomeada[]): { titulo: string; texto: string; botao: string } | null {
  if (!abrir.length) return null;
  const comHora = abrir.filter((l) => l.comecarAs !== null).sort((a, b) => (a.comecarAs! < b.comecarAs! ? -1 : a.comecarAs! > b.comecarAs! ? 1 : 0))[0];
  return {
    titulo: `${quantos(abrir.length, 'ordem', 'ordens')} para abrir`,
    texto: comHora
      ? `${abrir.length > 1 ? 'A primeira começa' : 'Começa'} às ${comHora.comecarAs}: ${comALoja(comHora.nome, comHora.loja, lojas)}.`
      : 'Diga em "Ver a conta" até que horas cada item precisa ficar pronto. Com o tempo medido, eu digo a hora de começar.',
    botao: abrir.length > 1 ? `Abrir as ${abrir.length}` : 'Abrir a ordem',
  };
}

// ─── O que pesa hoje ─────────────────────────────────────────────────────────

export type LinhaDoQuePesa = { chave: string; titulo: string; texto: string; naConta: boolean; contar: { loja: string; dia: string; mandou: string | null } | null };
/** O que tira um dia da média. Com o ajuste da chuva e das datas desligado, o dia de chuva conta como os outros. */
const semOQue = (chuvaEDatas: boolean): string => (chuvaEDatas ? 'sem feriado, festa nem chuva' : 'sem feriado nem festa');
const valem = (n: number): string => (n ? `${n === 1 ? 'vale' : 'valem'} ${n}` : 'ainda não vale nenhum dia');
/** "Loja Centro: vende 12% a menos… Loja Norte: vende 10% a mais…" Com uma loja só, a frase não diz qual. */
const deCadaLoja = <T extends { loja: LojaDoPreparo }>(xs: readonly T[], varias: boolean, frase: (x: T) => string): string =>
  xs.map((x) => (varias ? `${x.loja.nome}: ${frase(x)}` : comMaiuscula(frase(x)))).join(' ');

/** O dia da semana, a chuva e as datas, uma linha para cada coisa que muda a conta de hoje ou a de amanhã. */
export function oQuePesa(lojas: readonly LojaDoPreparo[]): LinhaDoQuePesa[] {
  const abertas = lojas.filter((l) => !l.fechada && !l.semItens && !l.nova);
  const varias = lojas.length > 1;
  const L: LinhaDoQuePesa[] = [];
  if (!abertas.length) return L;
  const { hoje } = abertas[0];
  const iguais = abertas.every((l) => l.semana.valem === abertas[0].semana.valem && l.semana.olhei === abertas[0].semana.olhei);
  const olhei = Math.max(...abertas.map((l) => l.semana.olhei));
  if (olhei)
    L.push({
      chave: 'semana', titulo: `É ${semana(hoje)}`, naConta: abertas.every((l) => l.semana.valem >= MINIMO), contar: null,
      texto: [
        olhei > 1 ? `Olho ${noGenero(hoje, 'as últimas', 'os últimos')} ${olhei}.` : `Só vi ${noGenero(hoje, 'uma', 'um')} até agora.`,
        iguais ? `${comMaiuscula(semOQue(abertas[0].chuvaEDatas))}, ${valem(abertas[0].semana.valem)}.` : `${comMaiuscula(semOQue(abertas[0].chuvaEDatas))}, valem ${emLista(abertas.map((l) => `${l.semana.valem} ${naLoja(l.nome)}`))}.`,
      ].join(' '),
    });

  // O ajuste é da empresa inteira. Desligado, nem a chuva nem a data mudam a conta: uma linha diz isso, e nada se oferece.
  if (!abertas[0].chuvaEDatas)
    return [...L, { chave: 'desligado', titulo: 'A chuva e as datas', naConta: false, contar: null, texto: 'Os ajustes não contam com elas. O dia de feriado ou festa segue fora da média.' }];

  const comChuva = abertas.flatMap((loja) => (loja.chuva ? [{ loja, chuva: loja.chuva }] : []));
  for (const vale of [true, false]) {
    const delas = comChuva.filter((x) => x.chuva.vale === vale);
    if (delas.length)
      L.push({
        chave: `chuva-${vale}`, titulo: 'Previsão de chuva', naConta: vale, contar: null,
        texto: deCadaLoja(delas, varias, ({ chuva: c }) =>
          vale ? `vende ${aMais(c.variacao)} nesses dias. Medi ${quantos(c.vezes, 'vez', 'vezes')}.` : c.vezes ? `só medi ${quantos(c.vezes, 'dia', 'dias')} assim, e preciso de ${MINIMO}.` : `ainda não medi nenhum dia assim, e preciso de ${MINIMO}.`),
      });
  }
  const deSempre = abertas.filter((l) => l.chuvaDeSempre);
  if (deSempre.length)
    L.push({ chave: 'chuva-de-sempre', titulo: 'Chuva', naConta: true, contar: null, texto: `Nas últimas ${SEMANAS} semanas quase todo dia teve previsão de chuva. Ela já está na média${varias && deSempre.length < abertas.length ? `, ${emLista(deSempre.map((l) => naLoja(l.nome)))}` : ''}.` });

  for (const qual of ['dataDeHoje', 'dataDeAmanha'] as const) {
    const quando = qual === 'dataDeHoje' ? 'Hoje' : 'Amanhã';
    for (const loja of abertas) {
      const d = loja[qual];
      if (!d) continue;
      const vale = d.vale || d.mandou !== null;
      const vezes = d.vezes === 1 ? 'Naquele dia' : 'Nesses dias';
      L.push({
        chave: `${qual}-${loja.id}`, titulo: `${quando}, ${d.nome}`, naConta: vale,
        texto: deCadaLoja([{ loja }], varias, () =>
          d.vezes >= MINIMO ? `a loja vende ${aMais(d.variacao)}. Medi ${d.vezes} vezes.`
          : !d.vezes ? `nunca vi, e preciso de ${MINIMO}.`
          : `só vi ${d.vezes}, e preciso de ${MINIMO}. ${vezes}, a loja vendeu ${aMais(d.variacao)}.${d.mandou ? ' Conto porque alguém da loja pediu.' : ''}`),
        contar: d.podeContar || d.mandou ? { loja: loja.id, dia: d.dia, mandou: d.mandou } : null,
      });
    }
  }
  return L;
}

/** A loja que não abre hoje: nada para preparar, e a tela diz por quê. */
export const porqueFechada = (l: LojaDoPreparo): string =>
  l.fechada === 'avisou' ? 'Os horários dizem que a loja não abre hoje.' : `A loja não abriu em ${noGenero(l.hoje, 'nenhuma', 'nenhum')} ${semana(l.hoje)} das últimas semanas.`;
/** "Hoje ainda não dá", da loja que acabou de começar. */
export function aindaNaoDaHoje(l: LojaDoPreparo): string {
  const vi = l.sei.find((s) => s.diaDaSemana === diaDaSemana(l.hoje))?.vistos ?? 0;
  const comecou = l.primeiroDia ? `Comecei a contar nesta loja em ${diaBr(l.primeiroDia, l.hoje)}, e preciso` : 'Preciso';
  return `${comecou} de ${MINIMO} ${semanas(l.hoje)} ${semOQue(l.chuvaEDatas)}. ${vi ? `Só vi ${vi}` : `Ainda não vi ${noGenero(l.hoje, 'nenhuma', 'nenhum')}`}.`;
}
/** Uma linha de "O que já sei desta loja". */
export function oQueSei(s: DiaSabido, hoje: string): { titulo: string; texto: string; tom: Tom; selo: string } {
  const titulo = comMaiuscula(`${DIAS[s.diaDaSemana]}s`);
  if (s.fechada) return { titulo, texto: 'A loja não abre.', tom: 'neutro', selo: 'Não abre' };
  const faltam = MINIMO - s.vistos;
  return faltam <= 0
    ? { titulo, texto: `Vi ${s.vistos}. Já vale.`, tom: 'ok', selo: 'Já sei' }
    : { titulo, texto: `Vi ${s.vistos}.${s.valeEm ? ` Vale a partir de ${diaBr(s.valeEm, hoje)}.` : ''}`, tom: 'neutro', selo: faltam > 1 ? `Faltam ${faltam}` : 'Falta 1' };
}

// ─── A conta de um item ──────────────────────────────────────────────────────

export type Topo = { tom: Tom; titulo: string; texto: string };
export function topoDaConta(r: ItemDoPreparo): Topo {
  const { linha: l, hoje, ficha } = r;
  if (l.ordem) {
    const q = quantidade(l.ordem.quantidade, l.ordem.unidade);
    if (l.ordem.pronta) return { tom: 'ok', titulo: 'Já ficou pronto', texto: `${l.ordem.quantas > 1 ? `São ${l.ordem.quantas} ordens` : `A ordem foi aberta às ${l.ordem.abertaAs}`}, com ${q}.` };
    return {
      tom: 'ok', titulo: 'Ordem aberta',
      texto: `Foi aberta às ${l.ordem.abertaAs}. ${l.ordem.quantas > 1 ? `São ${l.ordem.quantas} ordens, com ${q}` : `São ${q}`}${l.ordem.comeca ? `, a partir das ${l.ordem.comeca}` : ''}.`,
    };
  }
  if (l.freio?.tipo === 'lote') return { tom: 'info', ...freioDito(l.freio, l.unidade, hoje) };
  if (l.situacao === 'tem') return { tom: 'ok', titulo: 'Não precisa fazer', texto: 'O que está pronto dá para hoje.' };
  if (l.situacao === 'cedo')
    return { tom: 'info', titulo: 'Ainda não dá', texto: `A primeira saída que vi foi em ${diaBr(l.desdeQuando, hoje)}. Preciso de ${MINIMO} ${semanas(hoje)} ${semOQue(r.chuvaEDatas)}, e ${l.falta?.vistos ? `só vi ${l.falta.vistos}` : `ainda não vi ${noGenero(hoje, 'nenhuma', 'nenhum')}`}.` };
  if (l.situacao === 'abrir') return { tom: 'aviso', titulo: `Fazer ${quantidade(l.fazer ?? 0, l.unidade)}`, texto: horaDaOrdem(l, r.tempo !== null) };
  if (l.passo === null)
    return { tom: 'info', titulo: 'Só mostro', texto: `A receita rende em ${emQueUnidade(ficha.rendeEm)}, e o estoque deste item é em ${emQueUnidade(l.unidade)}. Abra a ordem em "Ordens", no botão "Nova ordem".` };
  if (l.conta === 'vivo') return { tom: 'info', titulo: 'Só mostro', texto: `Este item está em teste${l.emTesteAte ? ` até ${diaBr(l.emTesteAte, hoje)}` : ''}. Até lá, não ofereço a ordem.` };
  if (l.conta === 'cedo') return { tom: 'info', titulo: 'Só mostro', texto: `Ainda não medi ${MINIMO_DA_PROVA} dias deste item. Sem saber quanto a conta erra, não ofereço a ordem.` };
  return { tom: 'info', titulo: 'Só mostro', texto: 'Neste item, repetir a semana passada erra menos do que esta conta. Decida você.' };
}
/** "Começa às 16:00, para ficar pronto às 17:30." O que falta para a hora aparecer, a frase diz. */
function horaDaOrdem(l: LinhaNaTela, medido: boolean): string {
  if (!l.prontoAte) return 'Diga abaixo até que horas precisa ficar pronto.';
  if (l.comecarAs) return `Começa às ${l.comecarAs}, para ficar pronto às ${l.prontoAte}.`;
  return medido ? `Para ficar pronto às ${l.prontoAte}, tinha de ter começado ontem.` : `Para ficar pronto às ${l.prontoAte}. A hora de começar aparece quando eu souber quanto demora.`;
}

export type ParcelaDaConta = { nome: string; apoio: string; valor: string; total?: true };
/** A conta, linha por linha, até o "Fazer". */
export function linhasDaConta(r: ItemDoPreparo): ParcelaDaConta[] {
  const { conta: c, linha: l, hoje } = r;
  if (!c) return [];
  const q = (v: number) => quantidade(Math.abs(v), l.unidade);
  const menos = (v: number) => `−${q(v)}`;
  const L: ParcelaDaConta[] = [{ nome: `A média ${dasSemanas(hoje)}`, apoio: quantos(c.dias, 'dia parecido', 'dias parecidos'), valor: q(c.media) }];
  for (const a of [c.chuva, c.data])
    if (a) L.push({ nome: a.nome, apoio: `A loja vende ${aMais(a.variacao)}. Medi ${quantos(a.vezes, 'vez', 'vezes')}`, valor: comSinal(a.soma, q(a.soma)) });
  if (c.folga) L.push({ nome: `Folga de ${c.folga.pct}%`, apoio: c.folgaEmTudo ? 'A mesma em tudo, pelos ajustes' : c.custaCaro ? 'Se sobrar, custa caro' : 'Se sobrar, custa pouco', valor: `+${q(c.folga.soma)}` });
  if (c.tem === null) L.push({ nome: 'O que já tem pronto', apoio: 'Não sei. Se tiver, diga em "O que já tem"', valor: 'Nada' });
  else if (c.tem > 0) L.push({ nome: 'Já tem pronto', apoio: c.temDeQuem === 'pessoa' ? 'Alguém da loja contou hoje' : c.temDeQuem === 'guardado' ? 'Guardado com etiqueta no fim do dia' : 'No estoque, dentro da validade', valor: menos(c.tem) });
  if (c.saiuHoje > 0) L.push({ nome: 'Já saiu hoje', apoio: 'A conta é do dia inteiro', valor: menos(c.saiuHoje) });
  if (c.aCaminho > 0) L.push({ nome: 'Nas ordens de hoje', apoio: 'Ainda vai ficar pronto', valor: menos(c.aCaminho) });
  if (l.freio) L.push(l.freio.tipo === 'lote' ? { nome: 'Usar primeiro o lote', apoio: 'Enquanto ele não acabar, a lista não pede mais', valor: 'Nada' } : { nome: freioDito(l.freio, l.unidade, hoje).titulo, apoio: 'O máximo para hoje, porque sobrava', valor: q(l.freio.teto) });
  if (l.fazer !== null) L.push({ nome: 'Fazer', apoio: l.fazer ? `De ${num(l.passo ?? 0)} em ${quantidade(l.passo ?? 0, l.unidade)}` : 'Já tem o bastante', valor: l.fazer ? quantidade(l.fazer, l.unidade) : 'Nada', total: true });
  return L;
}

export type Barra = { chave: string; nome: string; apoio: string | null; valor: number; texto: string; tom?: 'alvo' | 'ruim' };
export type OsDiasDaConta = { barras: Barra[]; completei: string[]; fora: string | null };
export function osDiasDaConta(r: ItemDoPreparo): OsDiasDaConta {
  const { hoje, linha } = r;
  const q = (v: number) => quantidade(v, linha.unidade);
  const contam = r.parecidos.filter((d) => !d.fora && d.precisou !== null);
  const fora = r.parecidos.filter((d) => d.fora);
  return {
    barras: contam.map((d) => ({ chave: d.dia, nome: diaBr(d.dia, hoje), apoio: d.acabouAs ? `Acabou às ${d.acabouAs}, com ${q(d.saiu)}` : null, valor: d.precisou!, texto: q(d.precisou!) })),
    completei: contam.filter((d) => d.acabouAs && d.parte !== null && d.parte < 1).map((d) => `Em ${diaBr(d.dia, hoje)}, até as ${d.acabouAs} costuma sair ${porcento(d.parte!)} do dia. Completei o resto.`),
    fora: fora.length ? `De fora: ${emLista(fora.map((d) => `${diaBr(d.dia, hoje)} (${d.fora!.nome})`))}.` : null,
  };
}

export function quantoDemora(r: ItemDoPreparo): string {
  if (!r.tempo) return `Ainda não medi. Preciso de ${MINIMO_DE_ORDENS} ordens deste item iniciadas e concluídas na tela.`;
  const { minutos, ordens } = r.tempo;
  const [h, m] = [Math.floor(minutos / 60), minutos % 60];
  return `${comMaiuscula([h ? quantos(h, 'hora', 'horas') : '', m || !h ? quantos(m, 'minuto', 'minutos') : ''].filter(Boolean).join(' e '))}${r.linha.fazer ? ' para esta quantidade' : ''}. Medi em ${ordens} ordens.`;
}
export const quantoErra = (p: Prova): string => `Nos últimos ${DIAS_DA_PROVA} dias, ${porcento(p.conta)}. Repetir a semana passada erra ${porcento(p.semana)}.`;

// ─── O previsto e o real ─────────────────────────────────────────────────────

/** "−18%": a loja precisou de menos. Sem nada previsto nem preciso não há porcentagem. */
export const quantoFugiu = (d: Pick<DiaMedido, 'parte' | 'lado' | 'precisou' | 'previsto'>): string =>
  d.parte === null ? (d.previsto === d.precisou ? 'Certo' : 'Nada saiu') : Math.round(d.parte * 100) ? comSinal(d.lado ?? 0, porcento(d.parte)) : '0%';
export const previEPrecisou = (d: DiaMedido, unidade: string): string =>
  `Previ ${quantidade(d.previsto, unidade)}, e a loja precisou de ${quantidade(d.precisou, unidade)}.${d.acabouAs ? ` Acabou às ${d.acabouAs}.` : ''}`;
export function comoFoiOntem(o: PrevistoEReal['ontem']): string {
  if (!o.itens) return 'Ontem não deu para comparar: a loja não abriu, ou nenhum item tinha conta.';
  return `Errei até ${porcento(ACERTO)} em ${o.acertos} de ${quantos(o.itens, 'item', 'itens')}.${o.fugiram.length ? ' Fugiram da conta:' : ''}`;
}

export function topoDoAcerto(r: ItemDoPreparo): Topo {
  const { linha: l, hoje, aoVivo } = r;
  if (l.conta === 'mostra') return { tom: 'aviso', titulo: 'Só mostra', texto: 'Repetir a semana passada errou menos. Por isso não ofereço a ordem.' };
  if (l.conta === 'oferece') return { tom: 'ok', titulo: 'Oferece a ordem', texto: `Errou menos que repetir a semana passada nos ${DIAS_DA_PROVA} dias refeitos e nos ${DIAS_AO_VIVO} ao vivo.` };
  if (l.conta === 'vivo')
    return {
      tom: 'info', titulo: 'Em teste',
      texto: `Já ganhou nos ${DIAS_DA_PROVA} dias refeitos. Falta ganhar também ao vivo${l.emTesteAte ? `, até ${diaBr(l.emTesteAte, hoje)}` : ''}.${
        aoVivo.dias ? ` Em ${quantos(aoVivo.dias, 'dia', 'dias')}, a conta errou ${porcento(aoVivo.conta)}, e a semana passada, ${porcento(aoVivo.semana)}.` : ''
      }`,
    };
  return { tom: 'info', titulo: 'Ainda não dá', texto: `A primeira saída que vi foi em ${diaBr(l.desdeQuando, hoje)}. Só digo quanto a conta erra depois de ${MINIMO_DA_PROVA} dias medidos.` };
}
export const barrasDoErro = (e: { conta: number; semana: number }): Barra[] => [
  { chave: 'conta', nome: 'Esta conta', apoio: null, valor: e.conta, texto: porcento(e.conta), tom: e.conta < e.semana ? 'alvo' : 'ruim' },
  { chave: 'semana', nome: 'Repetir a semana passada', apoio: null, valor: e.semana, texto: porcento(e.semana) },
];
/** Por que a conta perde para a semana passada: o item que cresce ou encolhe deixa a média de 8 semanas para trás. */
export function porQueErra(r: ItemDoPreparo): string[] {
  const L: string[] = [];
  const { ritmo, prova, provaDe4, linha, hoje } = r;
  if (ritmo && ritmo.antes > 0 && Math.abs(ritmo.agora / ritmo.antes - 1) >= ACERTO)
    L.push(
      `Este item vem ${ritmo.agora > ritmo.antes ? 'crescendo' : 'caindo'}: ${ritmo.deDia ? `perto de ${diaBr(ritmo.deDia, hoje)}` : 'antes'} saíam ${quantidade(ritmo.antes, linha.unidade)} por dia, e agora saem ${quantidade(ritmo.agora, linha.unidade)}. A média de ${SEMANAS} semanas fica para trás.`,
    );
  if (prova && provaDe4 !== null && provaDe4 < prova.conta)
    L.push(`Olhando só 4 semanas, ela erraria ${porcento(provaDe4)}${provaDe4 < prova.semana ? ', menos do que a semana passada.' : '. Melhora, e ainda perde.'}`);
  if (!L.length) L.push('A venda deste item não vem crescendo nem caindo. Não sei dizer por que a média erra aqui.');
  return L;
}

// ─── As recusas ──────────────────────────────────────────────────────────────

/** A lista de agora, que vem junto com a recusa de quem abriu com a de antes. */
export function listaDaRecusa(details: unknown): ListaDoPreparo | null {
  const l = (details as { lista?: ListaDoPreparo } | null | undefined)?.lista;
  return l && Array.isArray(l.itens) && Array.isArray(l.lojas) && !!l.eu ? l : null;
}
/** A recusa que diz que a tela está velha: relê. */
export const PEDE_RELER: ReadonlySet<string> = new Set(['LISTA_MUDOU', 'SO_MOSTRA', 'JA_ABERTA', 'ITEM_FORA_DA_LISTA', 'DATA_SEM_CONTA', 'NAO_ACHEI', 'LOJA_NAO_ENCONTRADA']);

/** O que dizer depois de "Abrir": o que abriu, o que já estava aberto e o que não abriu. */
export function comoFicaram(r: AsOrdens, lojas: readonly Nomeada[]): { abriu: string | null; jaEstavam: string | null } {
  const ja = r.jaEstavam.map((o) => `${comALoja(o.nome, o.loja, lojas)} (${quantidade(o.quantidade, o.unidade)})`);
  return {
    abriu: r.abertas.length ? (r.abertas.length === 1 ? 'Ordem aberta.' : `${r.abertas.length} ordens abertas.`) : null,
    jaEstavam: ja.length ? `${ja.length > 1 ? 'Já estavam abertas' : 'Já estava aberta'}: ${emLista(ja)}.` : null,
  };
}

// ─── Os ajustes ──────────────────────────────────────────────────────────────

export type NaTelaDosAjustes = Omit<ValoresDosAjustes, 'folga'> & { folga: string };
export const FOLGA_DE_CADA = 'item';
export const ajustesNaTela = (v: ValoresDosAjustes): NaTelaDosAjustes => ({
  prontaAs: v.prontaAs, chuvaEDatas: v.chuvaEDatas, folga: v.folga === null ? FOLGA_DE_CADA : String(v.folga), freezer: v.freezer,
  gerenteRecebe: v.gerenteRecebe, presidenteRecebe: v.presidenteRecebe,
});
/** Só o que mudou, do jeito que a porta lê. */
export function corpoDosAjustes(valores: Record<string, string | number | boolean>, mudaram: readonly string[]): Partial<ValoresDosAjustes> {
  const corpo: Partial<ValoresDosAjustes> = {};
  if (mudaram.includes('prontaAs')) corpo.prontaAs = String(valores.prontaAs);
  if (mudaram.includes('chuvaEDatas')) corpo.chuvaEDatas = valores.chuvaEDatas === true;
  if (mudaram.includes('folga')) corpo.folga = valores.folga === FOLGA_DE_CADA ? null : Number(valores.folga);
  if (mudaram.includes('freezer')) corpo.freezer = valores.freezer === true;
  if (mudaram.includes('gerenteRecebe')) corpo.gerenteRecebe = valores.gerenteRecebe === true;
  if (mudaram.includes('presidenteRecebe')) corpo.presidenteRecebe = valores.presidenteRecebe as PresidenteRecebe;
  return corpo;
}
