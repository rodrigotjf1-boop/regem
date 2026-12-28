// AS 11 PARTES DO PACOTE DO CONTADOR (fase P1 do protótipo `mockups/regem-pacote-do-contador.html`, PC-1 a PC-13, todas na opção A;
// mig 631, só nuvem). O que cada parte é, para quem vai, em que mês existe e em que situação está: funções puras, sem banco nem rede.
// Quem lê o banco mora em `fontes/`; o que vai e o que falta em cada uma, em `pacote.fiscal.ts` e `pacote.folha.ts`.

/** Na ordem em que a tela, a página do escritório e as pastas do arquivo mostram. */
export const PARTES = [
  'emitidas', 'compra', 'vendas', 'bebida', 'estoque', 'areceber', 'extrato', 'ponto', 'gorjeta', 'equipe', 'jornada',
] as const;
export type ParteId = (typeof PARTES)[number];

/** De quem é a parte no escritório: quem cuida das notas e do imposto, ou quem faz a folha. */
export type Lado = 'fiscal' | 'folha';
/** O que uma pessoa do escritório cuida. "Tudo" recebe os dois lados (PC-4). */
export const CUIDA = ['fiscal', 'folha', 'tudo'] as const;
export type Cuida = (typeof CUIDA)[number];

type DaParte = {
  nome: string;
  lado: Lado;
  /** O gerente vê esta parte da loja dele: o que falta, sem valor nenhum. As outras não existem para ele. */
  gerente: boolean;
};
export const PARTE: Readonly<Record<ParteId, DaParte>> = {
  emitidas: { nome: 'Notas emitidas', lado: 'fiscal', gerente: false },
  compra: { nome: 'Notas de compra', lado: 'fiscal', gerente: false },
  vendas: { nome: 'Vendas do mês', lado: 'fiscal', gerente: false },
  bebida: { nome: 'Bebida de revenda', lado: 'fiscal', gerente: false },
  estoque: { nome: 'Contagem de 31/12', lado: 'fiscal', gerente: true },
  areceber: { nome: 'Vendido e não recebido', lado: 'fiscal', gerente: false },
  extrato: { nome: 'Extrato do banco', lado: 'fiscal', gerente: false },
  ponto: { nome: 'Ponto do mês', lado: 'folha', gerente: true },
  gorjeta: { nome: 'Gorjeta', lado: 'folha', gerente: false },
  equipe: { nome: 'Mudanças da equipe', lado: 'folha', gerente: true },
  jornada: { nome: 'Jornada nova', lado: 'folha', gerente: true },
};
export const ehParte = (v: unknown): v is ParteId => (PARTES as readonly unknown[]).includes(v);

// ─── Em que mês cada parte existe ────────────────────────────────────────────────────────────────────────────────────────

/**
 * Como a empresa apurava o Simples. Só no regime de caixa o que foi vendido e não caiu até 31/12 entra na conta de dezembro. Enquanto
 * ninguém disse, a parte vai com o aviso de confirmar com a contabilidade.
 */
export const REGIMES = ['nao_sei', 'caixa', 'competencia'] as const;
export type Regime = (typeof REGIMES)[number];

/** O que o presidente liga e desliga em Ajustes, "O que vai". As outras partes vão sempre. */
export type OQueVai = { compra: boolean; bebida: boolean; extrato: boolean; ponto: boolean; regime: Regime };
export const O_QUE_VAI_DE_FABRICA: Readonly<OQueVai> = { compra: true, bebida: true, extrato: true, ponto: true, regime: 'nao_sei' };

/** O último mês do regime de caixa (AE-190, Resolução CGSN 196/2026): a partir de 2027 ele não existe mais. */
export const FIM_DO_REGIME_DE_CAIXA = '2026-12';
/** O último mês em que a bebida de revenda se separa: o PIS e a Cofins que o fabricante já pagava acabam em 2027 (BR-7, LC 214/2025). */
export const FIM_DA_BEBIDA_SEPARADA = '2026-12';
/** A jornada nova de cada pessoa se informa uma vez, até 15/01/2027 (MK-461): vai no pacote de dezembro de 2026. */
export const MES_DA_JORNADA_NOVA = '2026-12';

const ehDezembro = (mes: string): boolean => mes.slice(5, 7) === '12';

/** As partes do pacote de um mês ('AAAA-MM'). A contagem só existe em dezembro: é a do livro de inventário. */
export function partesDoMes(mes: string, o: OQueVai): ParteId[] {
  const vai: Record<ParteId, boolean> = {
    emitidas: true, vendas: true, gorjeta: true, equipe: true,
    compra: o.compra, extrato: o.extrato, ponto: o.ponto,
    bebida: o.bebida && mes <= FIM_DA_BEBIDA_SEPARADA,
    estoque: ehDezembro(mes),
    areceber: ehDezembro(mes) && mes <= FIM_DO_REGIME_DE_CAIXA && o.regime !== 'competencia',
    jornada: mes === MES_DA_JORNADA_NOVA,
  };
  return PARTES.filter((p) => vai[p]);
}

// ─── Quem recebe cada parte ──────────────────────────────────────────────────────────────────────────────────────────────

export const cuidaDe = (cuida: Cuida, parte: ParteId): boolean => cuida === 'tudo' || cuida === PARTE[parte].lado;
/** As partes de uma pessoa do escritório, na ordem do pacote: quem cuida só do fiscal não abre a folha, e o contrário também (PC-4). */
export const partesDe = (cuida: Cuida, partes: readonly ParteId[]): ParteId[] => partes.filter((p) => cuidaDe(cuida, p));
/** As partes que ninguém do escritório recebe: o envio diz quais são antes de sair. */
export const semQuemReceba = (partes: readonly ParteId[], pessoas: readonly { cuida: Cuida }[]): ParteId[] =>
  partes.filter((p) => !pessoas.some((x) => cuidaDe(x.cuida, p)));

export const O_QUE_CUIDA: Readonly<Record<Cuida, string>> = { fiscal: 'fiscal', folha: 'folha', tudo: 'fiscal e folha' };

// ─── Em que situação cada parte está ─────────────────────────────────────────────────────────────────────────────────────

export const SITUACOES = ['falta', 'mudou', 'pronta', 'mandada', 'recebida', 'desligada'] as const;
export type Situacao = (typeof SITUACOES)[number];
/** O rótulo do filtro e o da linha. */
export const ROTULO: Readonly<Record<Situacao, { filtro: string; linha: string }>> = {
  falta: { filtro: 'Falta alguma coisa', linha: 'Falta alguma coisa' },
  mudou: { filtro: 'Mudou depois', linha: 'Mudou depois' },
  pronta: { filtro: 'Prontas', linha: 'Pronta' },
  mandada: { filtro: 'Mandadas', linha: 'Mandada, sem recibo' },
  recebida: { filtro: 'Recebidas', linha: 'Recebida' },
  desligada: { filtro: 'Ainda não ligadas', linha: 'Ainda não ligada' },
};

export type EstadoDaParte = {
  /** A área de onde ela sai já está ligada nesta empresa? */
  ligada: boolean;
  /** Quantas coisas faltam nela agora. */
  faltas: number;
  /** Já foi ao escritório neste mês? */
  mandada: boolean;
  /** Todos os que recebem esta parte tocaram em "Recebi" (e "Recebi a correção", quando houve uma)? */
  recebida: boolean;
  /** Mudou depois de mandada, e a correção ainda não foi? */
  mudou: boolean;
};

/** Antes de mandar: ainda não ligada, falta alguma coisa ou pronta. Depois: mudou, recebida ou mandada. */
export function situacaoDaParte(e: EstadoDaParte): Situacao {
  if (e.mandada) return e.mudou ? 'mudou' : e.recebida ? 'recebida' : 'mandada';
  if (!e.ligada) return 'desligada';
  return e.faltas > 0 ? 'falta' : 'pronta';
}

/** Primeiro o que pede alguém; no mais, a ordem do pacote. */
const pedeAlguem = (s: Situacao): number => (s === 'falta' || s === 'mudou' ? 0 : 1);

// ─── A lista da tela: as contagens e os filtros ──────────────────────────────────────────────────────────────────────────

export type LinhaDaLista = { id: ParteId; vai: readonly string[]; situacao: Situacao };
export type Filtros = { situacao: Situacao | 'todas'; busca: string; lado: Lado | null };
export const SEM_FILTRO: Readonly<Filtros> = { situacao: 'todas', busca: '', lado: null };

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** A busca olha o nome da parte e o que vai nela. A contagem de cada situação conta o que a busca deixou, não o filtro escolhido. */
export function filtrarPartes<L extends LinhaDaLista>(linhas: readonly L[], f: Filtros): { linhas: L[]; contagens: Record<Situacao | 'todas', number> } {
  const alvo = semAcento(f.busca.trim());
  const base = linhas.filter(
    (l) => (!f.lado || PARTE[l.id].lado === f.lado) && (!alvo || semAcento([PARTE[l.id].nome, ...l.vai].join(' ')).includes(alvo)),
  );
  const contagens = { todas: base.length } as Record<Situacao | 'todas', number>;
  for (const s of SITUACOES) contagens[s] = base.filter((l) => l.situacao === s).length;
  return {
    linhas: base
      .filter((l) => f.situacao === 'todas' || l.situacao === f.situacao)
      .sort((a, b) => pedeAlguem(a.situacao) - pedeAlguem(b.situacao) || PARTES.indexOf(a.id) - PARTES.indexOf(b.id)),
    contagens,
  };
}
