import { custoEstimadoUsd, USO_ZERO } from '../../ia/ia.regras';
import { MODELO_DA_LEITURA_DO_PAPEL } from '../leitura-do-papel';

// LEITOR DE DOCUMENTOS (fase LD1; protótipo `mockups/regem-leitor-de-documentos.html`, LD-1 a LD-13; mig 617, só nuvem). As
// regras que valem para o leitor inteiro: a variável que o liga, a família de cada papel, os limites, o preço mostrado antes e
// os ajustes. Puro: nada aqui lê banco, rede ou relógio.
//
// O que ele acrescenta a Vencimentos: a FICHA do papel (os campos de cada tipo, com a página e o trecho), mais de uma DATA por
// papel, a caixa do presidente, o consumo por mês e o que conferir. Quem devolve campo é a IA; data e conta são do código.

/**
 * Desligado de fábrica (LD-12): o dono liga com `LEITOR_DE_PAPEIS=1`, depois do teste com cinco papéis de cada tipo. Lida a
 * cada chamada: desligado, "Guardar um papel", a lista e os avisos fazem o de antes, sem tocar nas tabelas da mig 617.
 */
export const leitorLigado = (): boolean => String(process.env.LEITOR_DE_PAPEIS ?? '').trim() === '1';

// ───────────────────────────── a família de cada papel ─────────────────────────────

export type Familia = 'auto_infracao' | 'aluguel' | 'seguro' | 'conta' | 'servico' | 'convencao';
export const FAMILIAS: readonly Familia[] = ['auto_infracao', 'aluguel', 'seguro', 'conta', 'servico', 'convencao'];

/** Os papéis que o leitor lê por inteiro. Os outros tipos continuam com o que a leitura de antes dá (número, órgão, validade). */
const FAMILIA_DO_TIPO: Record<string, Familia> = {
  auto_infracao: 'auto_infracao',
  aluguel: 'aluguel',
  seguro: 'seguro',
  conta_luz: 'conta',
  conta_agua: 'conta',
  conta_gas: 'conta',
  pragas: 'servico',
  caixa_dagua: 'servico',
  coifa: 'servico',
  extintores: 'servico',
  convencao: 'convencao',
};
export const TIPOS_COM_FICHA: readonly string[] = Object.keys(FAMILIA_DO_TIPO);
export const familiaDoTipo = (tipo: unknown): Familia | null =>
  typeof tipo === 'string' && Object.prototype.hasOwnProperty.call(FAMILIA_DO_TIPO, tipo) ? FAMILIA_DO_TIPO[tipo] : null;

/** O auto de infração se responde e a conta se paga: não há "papel novo" a pedir, como na licença que se renova. */
export const semPapelNovo = (tipo: unknown): boolean => familiaDoTipo(tipo) === 'auto_infracao' || familiaDoTipo(tipo) === 'conta';

/** O contrato, o seguro e a convenção mudam por aditivo (termo, endosso): ele fica DENTRO do papel que completa. */
export const aceitaAditivo = (tipo: unknown): boolean => ['aluguel', 'seguro', 'convencao'].includes(familiaDoTipo(tipo) ?? '');
/** As datas que não saem do fim do contrato: com um aditivo mandando nas outras, vale a do papel mais novo que a diz. */
export const DATAS_QUE_SEGUEM: readonly string[] = ['parcela', 'data_base', 'procurar_valores'];

/** O que a conta mede (o histórico do consumo): o tipo do papel e a medida que ele costuma trazer. */
export type TipoDeConsumo = 'luz' | 'agua' | 'gas';
export const TIPOS_DE_CONSUMO: readonly TipoDeConsumo[] = ['luz', 'agua', 'gas'];
const CONSUMO_DO_TIPO: Record<string, TipoDeConsumo> = { conta_luz: 'luz', conta_agua: 'agua', conta_gas: 'gas' };
export const consumoDoTipo = (tipo: unknown): TipoDeConsumo | null =>
  typeof tipo === 'string' && Object.prototype.hasOwnProperty.call(CONSUMO_DO_TIPO, tipo) ? CONSUMO_DO_TIPO[tipo] : null;

// ───────────────────────────── os limites e o preço antes (LD-10) ─────────────────────────────

/** Um papel tem até 100 páginas e 10 MB (`LIMITE_DO_PAPEL`): maior que isso, a pessoa escolhe as páginas. */
export const LIMITE_DE_PAGINAS = 100;
/** Até aqui o Regem lê direto; acima, mostra o preço e só lê com o toque. */
export const PRECO_ACIMA_PADRAO = 10;
export const OPCOES_DO_PRECO: readonly number[] = [0, 5, 10];

/**
 * A estimativa do preço: os tokens por página (o provedor manda o texto e a imagem de cada uma) e o tamanho de cada resposta.
 * [confirmar] com os papéis de verdade do teste da LD-12 — o medidor da IA guarda o gasto real de cada leitura.
 */
export const TOKENS_POR_PAGINA = 4_000;
const TOKENS_DAS_INSTRUCOES = 5_700;
/** O dólar da estimativa [confirmar]: o preço da IA é em dólar, e a tela mostra em reais, sempre como "cerca de". */
export const DOLAR_DO_PRECO = 5.5;

/** Quanto custa ler, em centavos: a conferência do tipo (as 2 primeiras páginas), o papel inteiro e a página da data de novo. */
export function precoDaLeitura(paginas: number): number {
  const n = Math.max(1, Math.floor(paginas));
  const usd = custoEstimadoUsd(MODELO_DA_LEITURA_DO_PAPEL, {
    ...USO_ZERO,
    entrada: (Math.min(2, n) + n + 1) * TOKENS_POR_PAGINA + TOKENS_DAS_INSTRUCOES,
    saida: n <= 2 ? 3_000 : 4_500,
  });
  return Math.round((usd ?? 0) * DOLAR_DO_PRECO * 100);
}

const BR = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** O valor em reais como a tela escreve: "R$ 4.200,00" (com espaço comum, igual ao resto do Regem). */
export const reais = (v: number): string => `R$ ${BR.format(v)}`;

/** O preço é estimativa: "cerca de R$ 3,20" ou "cerca de 40 centavos", na dezena de centavos. */
export function cercaDe(centavos: number): string {
  const c = Math.max(10, Math.round(centavos / 10) * 10);
  return `cerca de ${c >= 100 ? reais(c / 100) : `${c} centavos`}`;
}

/**
 * As páginas que a pessoa escolheu ("1-3, 7"): a lista em ordem e sem repetir, ou null quando não dá para entender ou quando
 * pede página que o arquivo não tem.
 */
export function paginasEscolhidas(v: unknown, total: number): number[] | null {
  if (typeof v !== 'string' || !/^[\d\s,;-]{1,400}$/.test(v)) return null;
  const lista = new Set<number>();
  for (const parte of v.split(/[,;]/).map((p) => p.trim())) {
    if (!parte) continue;
    const m = /^(\d{1,4})(?:\s*-\s*(\d{1,4}))?$/.exec(parte);
    if (!m) return null;
    const de = Number(m[1]);
    const ate = Number(m[2] ?? m[1]);
    if (de < 1 || ate < de || ate > total) return null;
    for (let p = de; p <= ate; p++) lista.add(p);
  }
  return lista.size ? [...lista].sort((a, b) => a - b) : null;
}

// ───────────────────────────── os ajustes (só do presidente) ─────────────────────────────

export interface AjustesDoLeitor {
  /** "Ler os papéis da loja por inteiro": desligado, a leitura é a de antes (tipo, número, quem emitiu e validade). */
  lerInteiro: boolean;
  /** "Mostrar o preço antes de ler": acima de quantas páginas. */
  precoAcima: number;
  /** "Renovação do aluguel": o primeiro aviso, em meses antes do fim. */
  avisoAluguelMeses: 18 | 13;
  /** "Renovação do seguro": o primeiro aviso, em dias antes do fim. */
  avisoSeguroDias: 60 | 30;
  /** "Consumo fora do normal": por cento a mais por dia, contra o normal da loja, `consumo.ts` (null = não avisar). */
  consumoAcima: 15 | 25 | null;
  /** "O papel que o gerente recebe vai direto ao presidente" (LD-5). */
  gerenteManda: boolean;
}
export const AJUSTES_PADRAO: AjustesDoLeitor = {
  lerInteiro: true,
  precoAcima: PRECO_ACIMA_PADRAO,
  avisoAluguelMeses: 18,
  avisoSeguroDias: 60,
  consumoAcima: 15,
  gerenteManda: true,
};
export const OPCOES_DO_ALUGUEL: readonly number[] = [18, 13];
export const OPCOES_DO_SEGURO: readonly number[] = [60, 30];
export const OPCOES_DO_CONSUMO: readonly number[] = [15, 25];

/**
 * Os lembretes do contrato do aluguel, em meses antes do fim, e quantos dias cada um fica aberto. O aviso do Mister e a frase de
 * "Ao guardar" saem da mesma lista: a tela não promete um dia em que nada sai.
 */
export const LEMBRETES_DO_ALUGUEL: ReadonlyArray<readonly [meses: number, dias: number]> = [
  [18, 15],
  [13, 15],
  [12, 30],
];
/** Quantos dias antes avisa o que é curto: o fim do desconto, a parcela do seguro, o último dia seguro da defesa. */
export const AVISO_PERTO_DIAS = 3;

// ───────────────────────────── as frases ─────────────────────────────

export const FRASES_DO_LEITOR = {
  desligado: 'O leitor de documentos não está ligado.',
  mandado: 'Mandado ao presidente. Esse papel tem prazo, e quem cuida é ele. Guarde o original na loja.',
  jaMandado: 'Este papel já tinha sido mandado ao presidente.',
  gerenteNaoManda: 'Contrato, seguro, auto de infração e papel de sócio ficam com o presidente e o C&O. Entregue o papel a ele: nada foi guardado.',
  cifrado: 'Este PDF tem senha, e a leitura não abre arquivo com senha. Preencha os campos ou mande uma foto do papel.',
  semPaginas: 'Não consegui contar as páginas deste PDF. Preencha os campos: o arquivo vai junto ao guardar.',
  naoSepara: 'Não consegui separar as páginas deste PDF. Mande só as páginas que importam, em outro arquivo.',
  semFicha: 'Não deu para ler o papel inteiro agora. Preencha os campos: o arquivo vai junto ao guardar.',
  ordemNoPapel: 'O papel traz uma frase que manda fazer alguma coisa',
  ordemTratada: 'Tratei como texto, não como ordem. Nada foi pago nem lançado.',
} as const;
