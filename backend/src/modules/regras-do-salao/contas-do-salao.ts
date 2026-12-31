import { centavosDaLinha } from '../../common/total-da-venda';
import { diasEntre, somarMeses } from '../vencimento-regras/vencimento-regras';

// AS CONTAS DO SALÃO (fases ST1 e ST2; protótipo `mockups/regem-salao-e-treino.html`). Funções puras, sem banco e sem relógio: as mesmas na
// lista, na gaveta, no aviso e em quem mais perguntar. A prova é o script do próprio desenho (`contas-do-salao.spec.ts`).
//
//  • A PLACA vale pela foto. A foto envelhece por três motivos: passou o prazo da ronda (3 ou 6 meses), o que ela mostra mudou (o preço), ou a
//    loja passou por pintura ou reforma. A regra que a DMS ainda está conferindo não conta como falta.
//  • A NOITE é contada em minutos desde a meia-noite do dia: das 19:00 à 01:00 é de 1140 a 1500, e o turno que passa da meia-noite não some.
//  • A TROCA é sugestão, entre duas pessoas da mesma função. Aqui ninguém mexe na Escala.
//  • A COBRANÇA sai das contas fechadas. O couvert na noite que teve show não é erro. Cada conta entra pelo id, uma vez só.

// ───────────────────────────── as placas ─────────────────────────────

/** O que a loja faz: decide quais placas valem para ela. */
export const O_QUE_A_LOJA_FAZ = [
  { id: 'bebida', nome: 'Vende bebida alcoólica' },
  { id: 'musica', nome: 'Tem música ao vivo' },
  { id: 'varanda', nome: 'Tem varanda ou mesa na calçada' },
  { id: 'quilo', nome: 'Vende comida a quilo' },
  { id: 'ingresso', nome: 'Vende ingresso' },
] as const;
export type Faz = (typeof O_QUE_A_LOJA_FAZ)[number]['id'];
export type Respostas = Record<Faz, boolean>;

export interface Placa {
  id: string;
  /** O tipo da regra por cidade que a pede. */
  regra: string;
  nome: string;
  onde: string;
  /** Só vale para quem faz isto. */
  so?: Faz;
  /** Sai do Cardápio de papel: a folha que ela mostra. */
  folha?: 'porta' | 'braile';
}

export const PLACAS: readonly Placa[] = [
  { id: 'couvert', regra: 'placa_couvert', nome: 'Valor do couvert', onde: 'Na entrada e no cardápio', so: 'musica' },
  { id: 'mulher', regra: 'placa_mulher', nome: 'Ajuda à mulher em risco', onde: 'No salão e dentro de todo banheiro feminino' },
  { id: 'lotacao', regra: 'placa_lotacao', nome: 'Lotação máxima', onde: 'Na entrada' },
  { id: 'alcool', regra: 'placa_alcool', nome: 'Álcool e direção', onde: 'No salão', so: 'bebida' },
  { id: 'preco', regra: 'placa_preco', nome: 'Lista de preços da porta', onde: 'Do lado de fora, na entrada', folha: 'porta' },
  { id: 'braile', regra: 'placa_braile', nome: 'Cardápio em braile', onde: 'No caixa, para quem pedir', folha: 'braile' },
  { id: 'codigo', regra: 'placa_codigo', nome: 'Código do Consumidor', onde: 'Perto do caixa' },
  { id: 'crianca', regra: 'placa_crianca', nome: 'Contra a exploração de crianças', onde: 'No salão, à vista' },
  { id: 'fumar', regra: 'placa_fumar', nome: 'Proibido fumar', onde: 'No salão e na varanda' },
  { id: 'menor', regra: 'placa_menor', nome: 'Bebida só para maiores de 18', onde: 'No balcão e no caixa', so: 'bebida' },
  { id: 'peso', regra: 'placa_peso', nome: 'Peso do prato vazio', onde: 'Perto da balança', so: 'quilo' },
  { id: 'meia', regra: 'placa_meia', nome: 'Meia-entrada', onde: 'Na entrada e onde se vende o ingresso', so: 'ingresso' },
];
export const placaPorId = (id: unknown): Placa | undefined => PLACAS.find((p) => p.id === id);
export const valeParaALoja = (p: Placa, r: Respostas): boolean => !p.so || r[p.so];

export type SituacaoDaPlaca = 'falta' | 'trocar' | 'foto' | 'conferindo' | 'ok';
export const ORDEM_DAS_PLACAS: Record<SituacaoDaPlaca, number> = { falta: 0, trocar: 1, foto: 2, conferindo: 3, ok: 4 };

export interface PlacaNaLoja {
  /** A regra foi conferida pela DMS nos últimos 180 dias. */
  certa: boolean;
  /** O dia da foto que vale. Nulo: nenhuma. */
  foto: string | null;
  /** Por que a foto ficou velha ("O papel está com um preço antigo"). Nulo: não mudou nada. */
  velha: string | null;
  /** O dia da última pintura ou reforma. */
  reformaEm: string | null;
  /** De quantos em quantos meses a loja refaz a foto. */
  meses: number;
}

export const proximaFoto = (dia: string, meses: number): string => somarMeses(dia, meses);
const depoisDaReforma = (p: PlacaNaLoja): boolean => !!p.foto && !!p.reformaEm && p.reformaEm > p.foto;

export function situacaoDaPlaca(p: PlacaNaLoja, hoje: string): SituacaoDaPlaca {
  if (!p.certa) return 'conferindo';
  if (!p.foto) return 'falta';
  if (p.velha || depoisDaReforma(p)) return 'trocar';
  return proximaFoto(p.foto, p.meses) < hoje ? 'foto' : 'ok';
}

const dois = (n: number): string => String(n).padStart(2, '0');
/** "22/02" e "22/02/2027". */
export const diaCurto = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
export const diaInteiro = (dia: string): string => `${diaCurto(dia)}/${dia.slice(0, 4)}`;

/** As duas linhas que contam a foto na lista. */
export function fraseDaFoto(p: PlacaNaLoja, hoje: string): [string, string] {
  const s = situacaoDaPlaca(p, hoje);
  const de = p.foto ? `Foto de ${diaCurto(p.foto)}` : '';
  if (s === 'conferindo') return ['A DMS está conferindo a regra', de];
  if (s === 'falta') return ['Nenhuma foto ainda', ''];
  if (s === 'trocar') return [p.velha ?? `A loja passou por reforma em ${diaCurto(p.reformaEm!)}`, de];
  if (s === 'foto') return [`Foto de ${diaInteiro(p.foto!)}`, `Passou de ${p.meses} meses`];
  return [de, `A próxima é em ${diaCurto(proximaFoto(p.foto!, p.meses))}`];
}

// ───────────────────────────── o curso ─────────────────────────────

/** O curso que a lei paulista pede vale um ano. */
export const MESES_DO_CURSO = 12;
/** O curso de muitos anos atrás é engano de digitação. */
export const PRIMEIRO_DIA_DO_CURSO = '2023-01-01';
export const venceOCurso = (feitoEm: string): string => somarMeses(feitoEm, MESES_DO_CURSO);
export const cursoValeNoDia = (feitoEm: string | null | undefined, dia: string): boolean => !!feitoEm && feitoEm <= dia && venceOCurso(feitoEm) >= dia;

export type SituacaoDoCurso = 'nunca' | 'vencido' | 'perto' | 'ok';
export const ORDEM_DO_CURSO: Record<SituacaoDoCurso, number> = { nunca: 0, vencido: 1, perto: 2, ok: 3 };
/** Com 30 dias ou menos, "vence logo". */
export function situacaoDoCurso(feitoEm: string | null | undefined, hoje: string): SituacaoDoCurso {
  if (!feitoEm) return 'nunca';
  const faltam = diasEntre(hoje, venceOCurso(feitoEm));
  return faltam < 0 ? 'vencido' : faltam <= 30 ? 'perto' : 'ok';
}

// ───────────────────────────── a noite de show ─────────────────────────────

/** Uma pessoa num turno, em minutos desde a meia-noite do dia da noite. O turno que passa da meia-noite vai além de 1440. */
export interface NoTurno {
  pessoaId: string;
  nome: string;
  funcao: string | null;
  de: number;
  ate: number;
}
export interface Faixa {
  de: number;
  ate: number;
}

/** De "19:00" a "01:00": o fim que vem antes do começo é do dia seguinte. Horas iguais: o dia inteiro. */
export function faixaDasHoras(de: string, ate: string): Faixa {
  const min = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
  const a = min(de);
  const b = min(ate);
  return { de: a, ate: b > a ? b : b + 1440 };
}
export const horaDosMinutos = (m: number): string => `${dois(Math.floor(m / 60) % 24)}:${dois(m % 60)}`;
/** "das 22:00 à 01:00". */
export const fraseDaFaixa = (f: Faixa): string => {
  const fim = horaDosMinutos(f.ate);
  return `das ${horaDosMinutos(f.de)} ${fim.startsWith('01') ? 'à' : 'às'} ${fim}`;
};
export const juntar = (l: readonly string[]): string => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);

/** As faixas do horário aberto em que ninguém com o curso está no turno. */
export function semNinguemComOCurso(turnos: readonly NoTurno[], temOCurso: (pessoaId: string) => boolean, aberto: Faixa): Faixa[] {
  const cobertas = turnos
    .filter((t) => temOCurso(t.pessoaId) && t.ate > aberto.de && t.de < aberto.ate)
    .sort((a, b) => a.de - b.de);
  const buracos: Faixa[] = [];
  let ate = aberto.de;
  for (const t of cobertas) {
    if (t.de > ate) buracos.push({ de: ate, ate: t.de });
    ate = Math.max(ate, t.ate);
  }
  if (ate < aberto.ate) buracos.push({ de: ate, ate: aberto.ate });
  return buracos;
}

/** Os turnos depois de `a` e `b` trocarem de horário. */
export function trocados(turnos: readonly NoTurno[], a: NoTurno, b: NoTurno): NoTurno[] {
  return turnos.map((t) => (t === a ? { ...t, de: b.de, ate: b.ate } : t === b ? { ...t, de: a.de, ate: a.ate } : t));
}
const seSobrepoe = (turnos: readonly NoTurno[], pessoaId: string): boolean => {
  const dela = turnos.filter((t) => t.pessoaId === pessoaId).sort((x, y) => x.de - y.de);
  return dela.some((t, i) => i > 0 && t.de < dela[i - 1].ate);
};

/** As horas em que há alguém no turno, já emendadas: das 17:00 às 22:00 e das 21:00 à 01:00 são um pedaço só. */
export function horasComGente(turnos: readonly Faixa[]): Faixa[] {
  const saida: Faixa[] = [];
  for (const t of [...turnos].sort((a, b) => a.de - b.de)) {
    const ultima = saida[saida.length - 1];
    if (ultima && t.de <= ultima.ate) ultima.ate = Math.max(ultima.ate, t.ate);
    else saida.push({ de: t.de, ate: t.ate });
  }
  return saida;
}

/**
 * A primeira troca entre duas pessoas da mesma função, na mesma noite, que não deixa hora nenhuma sem alguém com o curso. `podeTrocar`: só
 * entre estes turnos (o da véspera, que ainda corre, conta como cobertura e não se troca).
 */
export function trocaQueResolve(
  turnos: readonly NoTurno[], temOCurso: (pessoaId: string) => boolean, aberto: Faixa | readonly Faixa[], podeTrocar: (t: NoTurno) => boolean = () => true,
): [NoTurno, NoTurno] | null {
  const abertos = 'de' in aberto ? [aberto] : aberto;
  const ordem = [...turnos].sort((x, y) => x.de - y.de || x.ate - y.ate || (x.nome < y.nome ? -1 : x.nome > y.nome ? 1 : 0));
  for (let i = 0; i < ordem.length; i++) {
    for (let j = i + 1; j < ordem.length; j++) {
      const [a, b] = [ordem[i], ordem[j]];
      if (!a.funcao || a.funcao !== b.funcao || a.pessoaId === b.pessoaId || !podeTrocar(a) || !podeTrocar(b)) continue;
      // Só resolve quem troca um com o curso por outro sem ele.
      if (temOCurso(a.pessoaId) === temOCurso(b.pessoaId)) continue;
      const depois = trocados(ordem, a, b);
      if (seSobrepoe(depois, a.pessoaId) || seSobrepoe(depois, b.pessoaId)) continue;
      if (!abertos.some((x) => semNinguemComOCurso(depois, temOCurso, x).length)) return [a, b];
    }
  }
  return null;
}

// ───────────────────────────── as cobranças ─────────────────────────────

export const TIPOS_DE_COBRANCA = ['minima', 'couvert', 'balcao', 'multa', 'precos', 'sem_pedir'] as const;
export type TipoDeCobranca = (typeof TIPOS_DE_COBRANCA)[number];
export const ehTipoDeCobranca = (v: unknown): v is TipoDeCobranca => (TIPOS_DE_COBRANCA as readonly unknown[]).includes(v);
export const regraDaCobranca = (t: TipoDeCobranca): string => `cobranca_${t}`;

/** O que a loja diz que um item do cardápio é. "nada": o nome parece, e não é. */
export const MARCAS_DO_ITEM = ['couvert', 'minima', 'multa', 'nada'] as const;
export type MarcaDoItem = (typeof MARCAS_DO_ITEM)[number];

const semAcento = (t: string): string =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
/** O que o nome do item PARECE ser: só uma pergunta à loja. Nada é conferido nem avisado pelo nome. */
export function oQueONomeParece(nome: string): Exclude<MarcaDoItem, 'nada'> | null {
  const t = semAcento(nome);
  if (/\bcouvert\b|\bcover\b/.test(t)) return 'couvert';
  if (/\bconsumacao\b|\bconsumo minimo\b/.test(t)) return 'minima';
  if (/\bmulta\b|\bperda (de|da) comanda\b|\bcomanda perdida\b/.test(t)) return 'multa';
  return null;
}

export interface LinhaDaConta {
  produtoId: string | null;
  variacaoId: string | null;
  descricao: string;
  quantidade: number | string;
  /** Em reais, como a conta guarda. */
  precoUnitario: number | string;
  /** Em reais: o que as escolhas somaram por unidade (o preço da porta é sem elas). */
  escolhas?: number | string | null;
}
export interface ContaFechada {
  id: string;
  /** O dia do turno (começa às 05:00). */
  noite: string;
  /** O dia do calendário em que ela fechou: é por ele, com a hora, que a conta se acha. À 00:10, já é o seguinte ao da noite. */
  dia: string;
  /** O instante, em ISO. */
  fechadaEm: string;
  /** "23:40", na hora da loja. */
  hora: string;
  mesa: string | null;
  /** Paga na hora, sem mesa. */
  balcao: boolean;
  /** A taxa de serviço cobrada, em centavos. */
  servico: number;
  linhas: LinhaDaConta[];
  /** Quem lançou viu o aviso e seguiu com este motivo. */
  motivos: { cobranca: string; motivo: string }[];
}
/** O que a loja já decidiu sobre um caso. */
export interface Decidida {
  id: string;
  tipo: string;
  chave: string;
  situacao: 'resolvida' | 'naoera';
  motivo: string | null;
  /** O nome do caso no dia da decisão. */
  nome: string;
  /** O instante da última conta que ela viu: a conta nova depois dele abre o caso de novo. */
  ate: string;
  em: string;
  porNome: string | null;
}
export interface ParaConferir {
  contas: ContaFechada[];
  /** Os itens que a loja marcou, com o nome de agora e se ainda são vendidos. */
  itens: { id: string; marca: MarcaDoItem; nome: string; aVenda: boolean }[];
  /** Os dias em que houve show (os cancelados não entram). */
  noitesComShow: ReadonlySet<string>;
  /** Os dias em que o show estava marcado e não aconteceu. */
  noitesSemShow: ReadonlySet<string>;
  /** A lista da porta que a foto mostra: o preço de cada item no instante da conta. Nulo: não há prova do que a porta dizia. */
  precoNaPorta: (chave: string, fechadaEm: string) => number | null;
  /** As cobranças que têm regra certa no lugar da loja. */
  comRegra: ReadonlySet<TipoDeCobranca>;
  decididas: Decidida[];
  hoje: string;
}

export type SituacaoDaCobranca = 'conferir' | 'perguntar' | 'resolvida' | 'naoera';
export const ORDEM_DAS_COBRANCAS: Record<SituacaoDaCobranca, number> = { conferir: 0, perguntar: 1, resolvida: 2, naoera: 3 };
export interface Cobranca {
  /** O tipo e a chave, e a decisão quando já houve. */
  id: string;
  tipo: TipoDeCobranca;
  chave: string;
  situacao: SituacaoDaCobranca;
  nome: string;
  /** O dia do turno da última conta (sem conta, hoje). */
  dia: string;
  contas: string[];
  /** "31 de 34 mesas": o total de mesas, só no que se pergunta à equipe. */
  de: number | null;
  /** Em centavos. Só o que está para conferir soma na faixa. */
  aMais: number;
  oque: string;
  faz: string;
  /** O item do cardápio, quando a saída é tirá-lo de lá. */
  item: { id: string; nome: string; aVenda: boolean } | null;
  /** Os dois preços, em centavos. */
  precos: { porta: number; conta: number } | null;
  /** O instante da última conta: é até aqui que a decisão vale. */
  ate: string | null;
  decisao: { motivo: string | null; em: string; porNome: string | null } | null;
}

const contasNoTexto = (n: number, um: string, varios: string): string => (n === 1 ? um : `${n} ${varios}`);
/** Mesa bastante para dizer "quase toda mesa", e quanto é quase toda. */
export const MESAS_PARA_PERGUNTAR = 20;
export const QUASE_TODA_MESA = 0.9;
export const DIAS_DA_CONTA = 30;

/** A chave do preço como a folha do Cardápio de papel guarda. */
export const chaveDoPreco = (l: Pick<LinhaDaConta, 'produtoId' | 'variacaoId'>): string | null =>
  !l.produtoId ? null : l.variacaoId ? `v:${l.produtoId}:${l.variacaoId}` : `p:${l.produtoId}`;

type Achado = Omit<Cobranca, 'id' | 'situacao' | 'dia' | 'contas' | 'ate' | 'decisao'> & {
  situacao: 'conferir' | 'perguntar';
  /** O caso sem conta nenhuma (o item no cardápio) é de hoje. */
  das: ContaFechada[];
};

const ultima = (l: readonly ContaFechada[]): ContaFechada => l.reduce((a, b) => (b.fechadaEm > a.fechadaEm ? b : a));
const primeira = (l: readonly ContaFechada[]): ContaFechada => l.reduce((a, b) => (b.fechadaEm < a.fechadaEm ? b : a));
const centavos = (l: LinhaDaConta): number => centavosDaLinha(l.precoUnitario, l.quantidade);
const TEVE_SHOW = /\btem show\b|\bteve show\b/i;

function oCouvert(p: ParaConferir, contas: readonly ContaFechada[]): Achado[] {
  const doCouvert = new Set(p.itens.filter((i) => i.marca === 'couvert').map((i) => i.id));
  if (!doCouvert.size) return [];
  const porNoite = new Map<string, ContaFechada[]>();
  for (const c of contas) {
    if (p.noitesComShow.has(c.noite) || !c.linhas.some((l) => l.produtoId && doCouvert.has(l.produtoId))) continue;
    porNoite.set(c.noite, [...(porNoite.get(c.noite) ?? []), c]);
  }
  return [...porNoite].map(([noite, das]) => {
    const linhas = das.flatMap((c) => c.linhas.filter((l) => l.produtoId && doCouvert.has(l.produtoId)));
    const pessoas = linhas.reduce((s, l) => s + Number(l.quantidade), 0);
    const disseram = das.filter((c) => c.motivos.some((m) => m.cobranca === 'couvert' && TEVE_SHOW.test(m.motivo))).length;
    const saiu = contasNoTexto(das.length, 'uma conta saiu', 'contas saíram');
    const deQuantos = Number.isInteger(pessoas) && pessoas > 1 ? `, de ${pessoas} pessoas` : '';
    const cancelado = p.noitesSemShow.has(noite);
    const todos = disseram === das.length;
    return {
      tipo: 'couvert' as const,
      chave: noite,
      situacao: todos ? ('perguntar' as const) : ('conferir' as const),
      nome: 'Couvert em noite sem show',
      das,
      de: null,
      aMais: todos ? 0 : linhas.reduce((s, l) => s + centavos(l), 0),
      oque: `${cancelado ? 'O show não aconteceu' : 'Não havia show marcado'}, e ${saiu} com o couvert${deQuantos}.${
        disseram ? ` ${todos ? 'Quem lançou disse' : `Em ${contasNoTexto(disseram, 'uma delas', 'delas')}, quem lançou disse`} que tinha show.` : ''
      }`,
      faz: disseram ? 'Se teve show, marque a noite em Salão, e a cobrança sai daqui. Se não teve, decida se vai devolver.' : 'Decida se vai devolver. A devolução é na tela da conta, com a senha.',
      item: null,
      precos: null,
    };
  });
}

function osDezNoBalcao(contas: readonly ContaFechada[]): Achado[] {
  const das = contas.filter((c) => c.balcao && c.servico > 0);
  if (!das.length) return [];
  return [
    {
      tipo: 'balcao',
      chave: 'balcao',
      situacao: 'conferir',
      nome: 'Os 10% em venda de balcão',
      das,
      de: null,
      aMais: das.reduce((s, c) => s + c.servico, 0),
      oque: `Desde ${diaCurto(primeira(das).dia)}, ${contasNoTexto(das.length, 'uma venda de balcão saiu', 'vendas de balcão saíram')} com a taxa. Ela vem desmarcada: alguém ligou.`,
      faz: 'Combine com o caixa: no balcão, a taxa fica desmarcada.',
      item: null,
      precos: null,
    },
  ];
}

const DO_ITEM = {
  multa: {
    nome: 'Multa por comanda perdida',
    semConta: 'Multa por comanda perdida no cardápio',
    faz: 'Tire o item do cardápio. Quando alguém perder a comanda, procure pelo horário, pela mesa e pelos itens.',
  },
  minima: {
    nome: 'Consumação mínima',
    semConta: 'Consumação mínima no cardápio',
    faz: 'Tire o item do cardápio. O que pode: cobrar entrada, ou o couvert com o valor avisado na porta.',
  },
} as const;

/** A multa e a consumação mínima: um caso por item, também com o item no cardápio e nenhuma conta ainda. */
function osItens(p: ParaConferir, contas: readonly ContaFechada[], tipo: 'multa' | 'minima'): Achado[] {
  return p.itens
    .filter((i) => i.marca === tipo)
    .flatMap((i): Achado[] => {
      const das = contas.filter((c) => c.linhas.some((l) => l.produtoId === i.id));
      if (!das.length && !i.aVenda) return [];
      const m = das.length === 1 ? das[0] : null;
      return [
        {
          tipo,
          chave: i.id,
          situacao: 'conferir',
          nome: das.length ? DO_ITEM[tipo].nome : DO_ITEM[tipo].semConta,
          das,
          de: null,
          aMais: das.reduce((s, c) => s + c.linhas.filter((l) => l.produtoId === i.id).reduce((t, l) => t + centavos(l), 0), 0),
          oque: !das.length
            ? `O item "${i.nome}" está no cardápio. Ainda não foi cobrado de ninguém.`
            : m
              ? `Às ${m.hora} de ${diaCurto(m.dia)}, ${m.mesa ? `a mesa ${m.mesa}` : 'uma conta'} pagou um item chamado "${i.nome}".`
              : `${das.length} contas pagaram o item "${i.nome}". A última foi às ${ultima(das).hora} de ${diaCurto(ultima(das).dia)}.`,
          faz: i.aVenda ? DO_ITEM[tipo].faz : 'O item já saiu do cardápio. Decida se vai devolver.',
          item: { id: i.id, nome: i.nome, aVenda: i.aVenda },
          precos: null,
        },
      ];
    });
}

/** O preço da porta e o da conta. A promoção cobra menos, e não é erro. */
function osDoisPrecos(p: ParaConferir, contas: readonly ContaFechada[]): Achado[] {
  const porItem = new Map<string, { nome: string; das: Map<string, ContaFechada>; aMais: number; porta: number; conta: number; quando: string }>();
  for (const c of contas) {
    for (const l of c.linhas) {
      const chave = chaveDoPreco(l);
      const porta = chave ? p.precoNaPorta(chave, c.fechadaEm) : null;
      if (!chave || porta === null) continue;
      const conta = centavosDaLinha(l.precoUnitario, 1) - centavosDaLinha(l.escolhas ?? 0, 1);
      if (conta <= porta) continue;
      const x = porItem.get(chave) ?? { nome: l.descricao, das: new Map(), aMais: 0, porta, conta, quando: '' };
      x.das.set(c.id, c);
      x.aMais += centavosDaLinha((conta - porta) / 100, l.quantidade);
      if (c.fechadaEm >= x.quando) Object.assign(x, { nome: l.descricao, porta, conta, quando: c.fechadaEm });
      porItem.set(chave, x);
    }
  }
  return [...porItem].map(([chave, x]) => {
    const das = [...x.das.values()];
    return {
      tipo: 'precos',
      chave,
      situacao: 'conferir',
      nome: `Dois preços para ${x.nome}`,
      das,
      de: null,
      aMais: x.aMais,
      oque: `A lista da porta que está na foto tem o preço de antes. A conta cobra outro desde ${diaCurto(primeira(das).dia)}.`,
      faz: 'Troque a lista da porta e mande a foto nova.',
      item: null,
      precos: { porta: x.porta, conta: x.conta },
    };
  });
}

/** O que sai em quase toda mesa pode estar chegando sem ninguém pedir. Só a noite mais nova de cada item: é uma pergunta à equipe. */
function oQueChegaSemPedir(p: ParaConferir, contas: readonly ContaFechada[]): Achado[] {
  const marcados = new Set(p.itens.map((i) => i.id));
  const porNoite = new Map<string, ContaFechada[]>();
  for (const c of contas) if (c.mesa) porNoite.set(c.noite, [...(porNoite.get(c.noite) ?? []), c]);
  const achados = new Map<string, Achado>();
  for (const noite of [...porNoite.keys()].sort().reverse()) {
    const daNoite = porNoite.get(noite)!;
    if (daNoite.length < MESAS_PARA_PERGUNTAR) continue;
    const porItem = new Map<string, { nome: string; das: Map<string, ContaFechada> }>();
    for (const c of daNoite) {
      for (const l of c.linhas) {
        if (!l.produtoId || marcados.has(l.produtoId) || achados.has(l.produtoId)) continue;
        const x = porItem.get(l.produtoId) ?? { nome: l.descricao, das: new Map() };
        x.das.set(c.id, c);
        porItem.set(l.produtoId, x);
      }
    }
    for (const [id, x] of porItem) {
      if (x.das.size < daNoite.length * QUASE_TODA_MESA) continue;
      achados.set(id, {
        tipo: 'sem_pedir',
        chave: id,
        situacao: 'perguntar',
        nome: `${x.nome} em quase toda mesa`,
        das: [...x.das.values()],
        de: daNoite.length,
        aMais: 0,
        oque: `Saiu em ${x.das.size} de ${daNoite.length} mesas em ${diaCurto(noite)}. Pode ser que todos peçam, ou que chegue sem ninguém pedir.`,
        faz: 'Pergunte à equipe como o item chega à mesa.',
        item: null,
        precos: null,
      });
    }
  }
  return [...achados.values()];
}

/** O que a loja respondeu sobre o item fica respondido: não se pergunta de novo a cada noite. */
const RESPONDIDA_DE_VEZ: readonly TipoDeCobranca[] = ['sem_pedir'];

const osAchados = (p: ParaConferir, contas: readonly ContaFechada[]): Achado[] =>
  [
    ...osItens(p, contas, 'minima'),
    ...oCouvert(p, contas),
    ...osDezNoBalcao(contas),
    ...osItens(p, contas, 'multa'),
    ...osDoisPrecos(p, contas),
    ...oQueChegaSemPedir(p, contas),
  ].filter((a) => p.comRegra.has(a.tipo));

/**
 * As cobranças da loja: o que está para conferir, o que se pergunta à equipe e o que ela já decidiu. A decisão vale para as contas que a
 * pessoa viu: a conta fechada depois abre um caso novo, só com ela, e nenhuma aparece nos dois.
 */
export function cobrancasDaLoja(p: ParaConferir): Cobranca[] {
  const unicas = [...new Map(p.contas.map((c) => [c.id, c])).values()];
  const decisaoDe = new Map(p.decididas.map((d) => [`${d.tipo}:${d.chave}`, d]));
  const montar = (a: Achado, decisao: Decidida | null): Cobranca => {
    const { das, ...resto } = a;
    const fim = das.length ? ultima(das) : null;
    return {
      ...resto,
      id: decisao ? decisao.id : `${a.tipo}:${a.chave}`,
      situacao: decisao ? decisao.situacao : a.situacao,
      nome: decisao ? decisao.nome : a.nome,
      dia: fim ? fim.noite : p.hoje,
      contas: das.map((c) => c.id),
      ate: fim ? fim.fechadaEm : null,
      decisao: decisao ? { motivo: decisao.motivo, em: decisao.em, porNome: decisao.porNome } : null,
    };
  };
  const saida: Cobranca[] = [];
  const mostradas = new Set<string>();
  for (const inteiro of osAchados(p, unicas)) {
    const decisao = decisaoDe.get(`${inteiro.tipo}:${inteiro.chave}`);
    if (!decisao) {
      saida.push(montar(inteiro, null));
      continue;
    }
    mostradas.add(decisao.id);
    const novas = RESPONDIDA_DE_VEZ.includes(inteiro.tipo) ? [] : inteiro.das.filter((c) => c.fechadaEm > decisao.ate);
    const vistas = novas.length ? unicas.filter((c) => c.fechadaEm <= decisao.ate) : unicas;
    const doMesmo = (l: Achado[]) => l.find((a) => a.tipo === inteiro.tipo && a.chave === inteiro.chave);
    const antes = doMesmo(osAchados(p, vistas));
    if (antes) saida.push(montar(antes, decisao));
    const depois = novas.length ? doMesmo(osAchados(p, unicas.filter((c) => c.fechadaEm > decisao.ate))) : undefined;
    if (depois) saida.push(montar(depois, null));
  }
  // O que ela decidiu nos últimos 30 dias continua na lista, mesmo sem sobrar conta (o item saiu do cardápio).
  for (const d of p.decididas) {
    const dia = d.em.slice(0, 10);
    if (mostradas.has(d.id) || !ehTipoDeCobranca(d.tipo) || diasEntre(dia, p.hoje) > DIAS_DA_CONTA) continue;
    saida.push({
      id: d.id,
      tipo: d.tipo,
      chave: d.chave,
      situacao: d.situacao,
      nome: d.nome,
      dia,
      contas: [],
      de: null,
      aMais: 0,
      oque: 'Nenhuma conta com isso nos últimos 30 dias.',
      faz: 'Nada.',
      item: null,
      precos: null,
      ate: d.ate,
      decisao: { motivo: d.motivo, em: d.em, porNome: d.porNome },
    });
  }
  return saida.sort(
    (a, b) =>
      ORDEM_DAS_COBRANCAS[a.situacao] - ORDEM_DAS_COBRANCAS[b.situacao] ||
      (a.dia < b.dia ? 1 : a.dia > b.dia ? -1 : 0) ||
      TIPOS_DE_COBRANCA.indexOf(a.tipo) - TIPOS_DE_COBRANCA.indexOf(b.tipo) ||
      (a.chave < b.chave ? -1 : a.chave > b.chave ? 1 : 0),
  );
}

/** O que foi cobrado sem a regra deixar: só o que está para conferir. */
export const totalAMais = (l: readonly Pick<Cobranca, 'situacao' | 'aMais'>[]): number => l.reduce((s, x) => s + (x.situacao === 'conferir' ? x.aMais : 0), 0);
/** Em quantas contas: a conta que tem dois casos conta uma vez. */
export const contasParaConferir = (l: readonly Pick<Cobranca, 'situacao' | 'contas'>[]): number =>
  new Set(l.filter((x) => x.situacao === 'conferir').flatMap((x) => x.contas)).size;

/** "31 de 34 mesas", "14 contas", "Nenhuma conta". */
export const quantas = (x: Pick<Cobranca, 'contas' | 'de'>): string =>
  x.de ? `${x.contas.length} de ${x.de} mesas` : x.contas.length === 1 ? '1 conta' : x.contas.length ? `${x.contas.length} contas` : 'Nenhuma conta';
