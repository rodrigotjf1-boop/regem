// OS NÚMEROS DA REGRA DA COZINHA, NUMA TABELA SÓ (fase S1 da "Segurança dos alimentos"; protótipo
// `mockups/regem-seguranca-dos-alimentos.html`, SA-1 a SA-15).
//
// Todo número de regra que a cozinha usa (até quantos graus, quantas vezes por dia, por quantos dias se guarda) mora aqui, com a
// norma, o item ou o artigo, a página do PDF e o dia em que o texto oficial foi lido. Nada de número solto na tela nem no serviço:
// a tela mostra o que sai daqui, com a fonte.
//
// O NÚMERO ESTÁ DENTRO OU FORA? A letra de cada norma decide: "inferior a 5" e "superior a 60" (a nacional) deixam o próprio número
// de fora; "máximo 4", "mínima de 60" e "até 10" (a de São Paulo) o deixam dentro. Quem muda uma linha confere a letra e marca `exclui`.
//
// COMO A REGRA É ESCOLHIDA: assunto por assunto, vale a norma do ESTADO da loja que está em vigor no dia; sem ela, a nacional. É
// assim que a regra de São Paulo entra sozinha em 01/02/2027, sem ninguém mexer em nada, e sem mudar o que já foi medido (a linha
// da medida guarda o limite do dia dela). Sem saber o estado da loja, vale a nacional, e a tela diz que não sabe.
//
// ASSUNTO NOVO: a linha entra em `NUMEROS_DA_REGRA` (norma, onde, página, valor) e, se precisar, a norma em `NORMAS`. O `ate` já
// existe para a norma que deixa de valer (a de São Paulo que vale até 31/01/2027 é o caso, e continua fora daqui: o texto oficial dela
// ainda não foi lido). A regra que MANDA fazer, sem número (o lacre, o asterisco), é a linha de valor 1, e quem pergunta por ela usa
// `exigencia`. Texto de regra também cita a norma por `citarNorma`.

export interface Norma {
  id: string;
  /** Como a tela cita. */
  nome: string;
  /** O estado em que vale; nulo = o Brasil inteiro. */
  uf: string | null;
  /** O primeiro dia em que vale (AAAA-MM-DD). */
  desde: string;
  /** O último dia em que vale; nulo = segue valendo. */
  ate: string | null;
  /** Onde está o texto oficial. É só texto: o servidor nunca abre este endereço (V68). */
  endereco: string;
  /** O dia em que os números daqui foram conferidos no texto oficial. */
  lidaEm: string;
}

export const NORMAS = {
  rdc_216_2004: {
    id: 'rdc_216_2004',
    nome: 'RDC 216/2004, da Anvisa',
    uf: null,
    desde: '2004-09-16',
    ate: null,
    endereco: 'https://bvsms.saude.gov.br/bvs/saudelegis/anvisa/2004/res0216_15_09_2004.html',
    lidaEm: '2026-12-25',
  },
  // A data de início foi adiada para 01/02/2027 por outra portaria do mesmo centro, de 05/10/2026.
  cvs_3_2026: {
    id: 'cvs_3_2026',
    nome: 'Portaria CVS 3/2026, de São Paulo',
    uf: 'SP',
    desde: '2027-02-01',
    ate: null,
    endereco: 'https://visa.jundiai.sp.gov.br/wp-content/uploads/2026/09/Portaria-CVS-032026-BP-Alimentos-28092026.pdf',
    lidaEm: '2026-12-25',
  },
} as const satisfies Record<string, Norma>;

export type NormaId = keyof typeof NORMAS;

interface LinhaDaRegra {
  norma: NormaId;
  /** O item ou o artigo. */
  onde: string;
  /** A página do PDF; nula quando o texto oficial é uma página da internet, sem número de página. */
  pagina: number | null;
  valor: number;
  /** A letra da norma deixa o próprio número de fora ("inferior a", "superior a"). */
  exclui: boolean;
}

const FORA_O_PROPRIO_NUMERO = true;
const rdc = (onde: string, valor: number, exclui = false): LinhaDaRegra => ({ norma: 'rdc_216_2004', onde, pagina: null, valor, exclui });
const cvs = (onde: string, pagina: number, valor: number, exclui = false): LinhaDaRegra => ({ norma: 'cvs_3_2026', onde, pagina, valor, exclui });

/**
 * Os números, assunto por assunto. Graus em °C. O assunto sem linha nacional é o que a RDC não diz (ela manda medir, mas não dá o
 * número): `numeroDaRegra` devolve nulo, e quem usa diz isso na tela.
 */
export const NUMEROS_DA_REGRA = {
  /** Geladeira: o máximo. A nacional diz "inferior a 5"; a de São Paulo, "máximo 4" para o alimento depois de cozido. */
  frio_max: [rdc('item 4.8.16', 5, FORA_O_PROPRIO_NUMERO), cvs('art. 44, II', 13, 4)],
  /** O item mais exigente que pode estar na geladeira: o pescado. Só São Paulo dá o número. */
  frio_max_pescado: [cvs('art. 44, II', 13, 2)],
  /** Freezer: o máximo ("igual ou inferior", nas duas). */
  gelo_max: [rdc('item 4.8.16', -18), cvs('art. 67, § 2º', 17, -18)],
  /** Quanto o congelado dura abaixo de −18 °C e entre −11 e −18 °C, na falta do que diz o fabricante. */
  congelado_dias: [cvs('art. 44, I', 13, 90)],
  congelado_dias_menos_frio: [cvs('art. 44, I', 13, 30)],
  congelado_menos_frio_de: [cvs('art. 44, I', 13, -11)],
  /** Comida quente exposta: o mínimo ("superior a 60" na nacional; "mínima de 60" na de São Paulo), por quantas horas, e por quantas
   *  horas abaixo do mínimo. */
  quente_min: [rdc('item 4.8.15', 60, FORA_O_PROPRIO_NUMERO), cvs('art. 60', 15, 60)],
  quente_horas: [rdc('item 4.8.15', 6), cvs('art. 60', 15, 6)],
  quente_abaixo_horas: [cvs('art. 60', 15, 1)],
  /** Comida fria exposta: a RDC manda medir (item 4.10.3) e não dá número. */
  balcao_frio_max: [cvs('art. 60', 15, 10)],
  balcao_frio_horas: [cvs('art. 60', 15, 4)],
  balcao_frio_acima_max: [cvs('art. 60', 15, 21)],
  balcao_frio_acima_horas: [cvs('art. 60', 15, 2)],
  /** Quantas vezes por dia se mede o equipamento que conserva. A RDC (item 4.8.18) diz só "regularmente". */
  medir_vezes_por_dia: [cvs('art. 48', 13, 2)],
  /** De quantos em quantos minutos se mede a comida exposta, do começo ao fim. */
  medir_exposto_minutos: [cvs('art. 73', 17, 120)],
  /** O esfriamento: de quanto a quanto, e em quantos minutos. */
  esfriar_de: [rdc('item 4.8.16', 60), cvs('art. 67, § 1º', 17, 60)],
  esfriar_ate: [rdc('item 4.8.16', 10), cvs('art. 67, § 1º', 17, 10)],
  esfriar_minutos: [rdc('item 4.8.16', 120), cvs('art. 67, § 1º', 17, 120)],
  /** O óleo da fritura: o máximo; e se a regra manda filtrar para usar de novo (1 = manda). */
  oleo_max: [rdc('item 4.8.11', 180), cvs('art. 61, I', 15, 180)],
  oleo_filtrar: [cvs('art. 61, III', 15, 1)],
  /** A regra manda descartar o que ficou fora dos parâmetros (1 = manda). A nacional não diz o que fazer com a comida. */
  descartar_fora: [cvs('art. 45', 13, 1)],
  /** Por quantos dias se guardam os registros. */
  guardar_dias: [rdc('item 4.11.3', 30), cvs('art. 181', 33, 180)],
  /** A amostra de quem serve por quilo, self-service ou bufê: quanto, por quantas horas e em que temperatura. */
  amostra_gramas: [cvs('art. 99, IV', 21, 100)],
  amostra_horas: [cvs('art. 99, VI', 21, 96)],
  amostra_min: [cvs('art. 99, VI', 21, -18)],
  amostra_max: [cvs('art. 99, VI', 21, 4)],
  /** A ETIQUETA DE VALIDADE: por quantos dias, no máximo, vale o que a loja preparou ou abriu e guardou refrigerado, por tipo de comida.
   *  A nacional dá um número só, para o alimento preparado e guardado a 4 °C ou menos. Quando o fabricante diz o prazo no rótulo, vale o
   *  dele (art. 44, começo). O congelado usa `congelado_dias`. */
  etiqueta_pronta: [rdc('item 4.8.17', 5), cvs('art. 44, II', 13, 3)],
  etiqueta_maionese: [rdc('item 4.8.17', 5), cvs('art. 44, II', 13, 2)],
  etiqueta_moida: [rdc('item 4.8.17', 5), cvs('art. 44, II', 13, 2)],
  etiqueta_verdura: [rdc('item 4.8.17', 5), cvs('art. 44, II', 13, 3)],
  etiqueta_doce: [rdc('item 4.8.17', 5), cvs('art. 44, II', 13, 3)],
  etiqueta_peixe: [rdc('item 4.8.17', 5), cvs('art. 44, II', 13, 1)],
  etiqueta_peixe_cru: [rdc('item 4.8.17', 5), cvs('art. 44, II', 13, 3)],
  /** Até quantos graus esse prazo vale. */
  etiqueta_graus: [rdc('item 4.8.17', 4), cvs('art. 44, II', 13, 4)],
  etiqueta_graus_verdura: [rdc('item 4.8.17', 4), cvs('art. 44, II', 13, 5)],
  etiqueta_graus_peixe: [rdc('item 4.8.17', 4), cvs('art. 44, II', 13, 2)],
  /** O CARDÁPIO avisa os alérgenos; o glúten, a lactose e o álcool; e o que é cru ou mal passado, com o asterisco (1 = manda). */
  avisar_alergenos: [cvs('art. 182', 33, 1)],
  avisar_gluten_lactose_alcool: [cvs('art. 183', 33, 1)],
  avisar_cru: [cvs('art. 65, II', 16, 1)],
  /** O PACOTE DA ENTREGA leva o lacre, com o aviso de não consumir se ele estiver rompido, e a frase do consumo imediato (1 = manda). */
  pacote_lacre: [cvs('art. 112', 23, 1)],
  pacote_frase: [cvs('art. 113', 23, 1)],
  /** O CURSO de boas práticas de quem manipula a comida: quantas horas, no mínimo, com o comprovante de cada um. A nacional pede o curso
   *  com certificado só de quem responde pela manipulação (item 4.12.2), sem dizer as horas; à equipe, "capacitados periodicamente" (item
   *  4.6.7), sem dizer de quanto em quanto: quem diz é a loja, no ajuste. */
  curso_horas: [cvs('art. 22', 8, 8)],
  curso_do_responsavel: [rdc('item 4.12.2', 1), cvs('art. 22', 8, 1)],
  curso_repetir: [rdc('item 4.6.7', 1)],
  /** O EXAME de quem manipula a comida: de quantos em quantos meses, no máximo. A nacional (item 4.11.8) deixa a loja escrever isso no
   *  procedimento dela. */
  exame_meses: [cvs('art. 9º', 6, 12)],
  /** Quem está com ferida, tosse ou mal-estar sai da comida enquanto durar (1 = manda). */
  sair_da_comida: [rdc('item 4.6.2', 1), cvs('art. 11', 6, 1)],
  /** Quantos PROCEDIMENTOS escritos e assinados, no mínimo, além do manual de boas práticas. */
  procedimentos: [rdc('item 4.11.4', 4), cvs('art. 170', 32, 9)],
  manual: [rdc('item 4.11.1', 1), cvs('art. 170', 31, 1)],
  /** O CARTAZ de lavar as mãos na pia (1 = manda). */
  cartaz_das_maos: [rdc('item 4.6.4', 1), cvs('art. 18', 8, 1)],
  /** A caixa-d'água: de quantos em quantos meses se limpa, no máximo. */
  agua_meses: [rdc('item 4.4.4', 6), cvs('art. 122', 25, 6)],
  /** A CHEGADA DA MERCADORIA: até quantos graus, por tipo (o quente, acima de quantos). A nacional (item 4.7.3) manda conferir e não dá o
   *  número. Quando o fabricante diz outra no rótulo, vale a dele. */
  chegada_congelado: [cvs('art. 30', 10, -12)],
  chegada_peixe: [cvs('art. 30', 10, 3)],
  chegada_carne: [cvs('art. 30', 10, 7)],
  chegada_frio: [cvs('art. 30', 10, 10)],
  chegada_quente: [cvs('art. 30', 10, 60, FORA_O_PROPRIO_NUMERO)],
  /** Por quantos segundos se esfregam as mãos. A nacional manda escrever as etapas e não dá o tempo. */
  maos_segundos: [cvs('art. 18, § 1º', 8, 40)],
  /** DUAS OU MAIS PESSOAS com sinais parecidos depois da mesma comida: a regra chama de surto, e manda avisar a Vigilância na hora, parar o
   *  prato, separar o que sobrou e guardar os registros. */
  surto_pessoas: [cvs('art. 7º, XLVIII', 5, 2)],
  surto_avisar: [cvs('art. 100', 21, 1)],
} as const satisfies Record<string, readonly LinhaDaRegra[]>;

export type AssuntoDaRegra = keyof typeof NUMEROS_DA_REGRA;

/** O número que vale, com a fonte. */
export interface NumeroDaRegra {
  valor: number;
  /** O próprio número já está fora ("inferior a 5"). */
  exclui: boolean;
  norma: Norma;
  onde: string;
  pagina: number | null;
}

const vale = (n: Norma, dia: string): boolean => n.desde <= dia && (n.ate === null || dia <= n.ate);
const comNorma = (l: LinhaDaRegra): NumeroDaRegra => ({ valor: l.valor, exclui: l.exclui, norma: NORMAS[l.norma], onde: l.onde, pagina: l.pagina });

/**
 * O número do assunto para o estado (`uf`, ou nulo se não se sabe) no dia: o da norma do estado em vigor, senão o da nacional.
 * `null` = nenhuma norma em vigor dá esse número ali.
 */
export function numeroDaRegra(assunto: AssuntoDaRegra, uf: string | null, dia: string): NumeroDaRegra | null {
  const linhas: readonly LinhaDaRegra[] = NUMEROS_DA_REGRA[assunto];
  const emVigor = linhas.filter((l) => vale(NORMAS[l.norma], dia));
  const l = (uf ? emVigor.find((x) => NORMAS[x.norma].uf === uf) : undefined) ?? emVigor.find((x) => NORMAS[x.norma].uf === null);
  return l ? comNorma(l) : null;
}

/** O número que vale; ou, sem nenhum em vigor ali, o da primeira norma que o traz, marcado como REFERÊNCIA (a tela diz isso). */
export function numeroOuReferencia(assunto: AssuntoDaRegra, uf: string | null, dia: string): NumeroDaRegra & { referencia: boolean } {
  const n = numeroDaRegra(assunto, uf, dia);
  if (n) return { ...n, referencia: false };
  return { ...comNorma(NUMEROS_DA_REGRA[assunto][0]), referencia: true };
}

/** A norma do estado que ainda vai começar, com os dias que faltam. Nula quando não há nenhuma marcada. */
export function normaQueVem(uf: string | null, dia: string): { norma: Norma; faltam: number } | null {
  if (!uf) return null;
  const futuras = (Object.values(NORMAS) as Norma[]).filter((n) => n.uf === uf && n.desde > dia).sort((a, b) => (a.desde < b.desde ? -1 : 1));
  if (!futuras.length) return null;
  const dias = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;
  return { norma: futuras[0], faltam: dias(futuras[0].desde) - dias(dia) };
}

/** O número que o assunto vai ter na loja: o de hoje ou, quando a regra do estado ainda vai começar e muda o assunto, o que vem. */
export interface NumeroQueVem extends NumeroDaRegra {
  /** Nulo: já vale. Senão, o primeiro dia da regra e quantos dias faltam. */
  comeca: { dia: string; faltam: number } | null;
}
export function numeroQueValeOuVem(assunto: AssuntoDaRegra, uf: string | null, dia: string): NumeroQueVem | null {
  const hoje = numeroDaRegra(assunto, uf, dia);
  const vem = normaQueVem(uf, dia);
  const depois = vem ? numeroDaRegra(assunto, uf, vem.norma.desde) : null;
  if (vem && depois && depois.norma.id === vem.norma.id) return { ...depois, comeca: { dia: vem.norma.desde, faltam: vem.faltam } };
  return hoje ? { ...hoje, comeca: null } : null;
}

/** A regra que MANDA fazer (as linhas de valor 1): já vale na loja, vai valer, ou não pede. */
export interface Exigencia {
  situacao: 'vale' | 'vem' | 'nao_pede';
  /** O primeiro dia em que vale, e quantos dias faltam (0 = já vale). */
  desde: string | null;
  faltam: number;
  fonte: string | null;
}
export function exigencia(assunto: AssuntoDaRegra, uf: string | null, dia: string): Exigencia {
  const hoje = numeroDaRegra(assunto, uf, dia);
  if (hoje) return { situacao: 'vale', desde: hoje.norma.desde, faltam: 0, fonte: citarNorma(hoje) };
  const vem = normaQueVem(uf, dia);
  const depois = vem ? numeroDaRegra(assunto, uf, vem.norma.desde) : null;
  return vem && depois
    ? { situacao: 'vem', desde: vem.norma.desde, faltam: vem.faltam, fonte: citarNorma(depois) }
    : { situacao: 'nao_pede', desde: null, faltam: 0, fonte: null };
}

/** A norma do estado em vigor no dia, ou nula (vale só a nacional). */
export function normaDoEstado(uf: string | null, dia: string): Norma | null {
  if (!uf) return null;
  return (Object.values(NORMAS) as Norma[]).find((n) => n.uf === uf && vale(n, dia)) ?? null;
}

/**
 * A norma de estado que vale hoje e que NÃO está nesta tabela: a tela diz isso, para ninguém achar que lá só vale a nacional. Quando
 * os números dela entrarem em `NORMAS`, o aviso some sozinho.
 */
const NORMAS_DE_FORA: readonly { nome: string; uf: string; ate: string }[] = [{ nome: 'Portaria CVS 5/2013', uf: 'SP', ate: '2027-01-31' }];
export const normaDeFora = (uf: string | null, dia: string): { nome: string; ate: string } | null =>
  (uf && !normaDoEstado(uf, dia) && NORMAS_DE_FORA.find((n) => n.uf === uf && dia <= n.ate)) || null;

/** Como a frase chama o estado que tem norma aqui. Estado sem norma na tabela não vira frase; se um dia virar, sai a sigla. */
const NOMES_DOS_ESTADOS: Readonly<Record<string, string>> = { SP: 'São Paulo' };
export const nomeDoEstadoDaNorma = (uf: string): string => NOMES_DOS_ESTADOS[uf] ?? uf;

/** "RDC 216/2004, da Anvisa, item 4.8.16" ou "Portaria CVS 3/2026, de São Paulo, art. 48, página 13". */
export function citarNorma(n: Pick<NumeroDaRegra, 'norma' | 'onde' | 'pagina'>): string {
  return `${n.norma.nome}, ${n.onde}${n.pagina ? `, página ${n.pagina}` : ''}`;
}
