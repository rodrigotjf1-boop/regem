import { createHash } from 'crypto';
import { cnpjComMascara, cnpjLimpo } from '../../common/cnpj';
import { somarDias } from '../../common/data';
import { reais } from '../../common/documento-por-foto';
import { diasEntre } from '../../common/regras-escala';
import { normalizarNome, type OrigemDaConta, type TipoDaCobranca } from './quem-recebe';

// AS REGRAS DA LISTA — a situação de cada conta, as contagens, a ordem, "O que paga primeiro", as contas de todo mês que não
// chegaram e o pagamento achado no extrato (fase C1 do protótipo `mockups/regem-contas-a-pagar.html`). Funções puras: o serviço lê o
// banco e a tela mostra o que sai daqui. Nada de texto com valor sai sem a pergunta "esta pessoa vê valores?".

// ─────────────────────────────── a situação ───────────────────────────────

/** Na ordem da lista. */
export const SITUACOES = ['segurada', 'conferir', 'vencida', 'vencelogo', 'comprovante', 'lancada', 'paga'] as const;
export type Situacao = (typeof SITUACOES)[number];

/** Os filtros da tela, na ordem em que aparecem (a do protótipo). */
export const FILTROS: readonly { situacao: Situacao | 'todas'; nome: string }[] = [
  { situacao: 'todas', nome: 'Todas' },
  { situacao: 'segurada', nome: 'Seguradas por suspeita' },
  { situacao: 'conferir', nome: 'A conferir' },
  { situacao: 'vencida', nome: 'Vencidas' },
  { situacao: 'vencelogo', nome: 'Vencem logo' },
  { situacao: 'lancada', nome: 'Lançadas' },
  { situacao: 'comprovante', nome: 'Esperando o comprovante' },
  { situacao: 'paga', nome: 'Pagas no mês' },
];
export const ROTULO_DA_SITUACAO: Record<Situacao, string> = {
  segurada: 'Segurada por suspeita', conferir: 'A conferir', vencida: 'Vencida', vencelogo: 'Vence logo', comprovante: 'Esperando o comprovante', lancada: 'Lançada', paga: 'Paga',
};

/** Até quantos dias antes do vencimento a conta "vence logo". */
export const VENCE_LOGO_DIAS = 7;

/** O que está gravado: o que ainda não é conta, a conta aberta, a que espera a prova e a paga. */
export type Base = 'segurada' | 'conferir' | 'aberta' | 'esperando' | 'paga';

export function situacaoDaConta(base: Base, vencimento: string | null, hoje: string): Situacao {
  if (base === 'segurada' || base === 'conferir' || base === 'paga') return base;
  if (base === 'esperando') return 'comprovante';
  if (!vencimento) return 'lancada';
  const faltam = diasEntre(hoje, vencimento);
  return faltam < 0 ? 'vencida' : faltam <= VENCE_LOGO_DIAS ? 'vencelogo' : 'lancada';
}

// ─────────────────────────────── quem faz o quê ───────────────────────────────

export const ACOES = ['descartar', 'liberar', 'lancar', 'desfazer_lancamento', 'ja_paguei', 'baixa_com_pin', 'baixa_pelo_extrato', 'desfazer_ja_paguei', 'desfazer_baixa', 'avisar_presidente'] as const;
export type Acao = (typeof ACOES)[number];

/**
 * O que ESTA pessoa pode fazer com a conta agora — a mesma régua na gaveta (que botões aparecem) e em cada escrita (que pedido passa).
 * O presidente faz tudo (CB-3, CB-6); o gerente só lança o que está a conferir (CB-4) e pede ao presidente que olhe a segurada. Com
 * baixa, o lançamento só sai depois de a baixa ser desfeita.
 */
export function acoesDaConta(c: { base: Base | 'fora'; temBaixa: boolean; achadaNoExtrato?: boolean }, perfil: string): Acao[] {
  if (perfil === 'gerente') return c.base === 'conferir' ? ['lancar'] : c.base === 'segurada' ? ['avisar_presidente'] : [];
  if (perfil !== 'presidente') return [];
  const desfazerBaixa: Acao[] = c.temBaixa ? ['desfazer_baixa'] : [];
  const daBaixa: Acao[] = c.achadaNoExtrato ? ['baixa_com_pin', 'baixa_pelo_extrato'] : ['baixa_com_pin'];
  switch (c.base) {
    case 'segurada': return ['descartar', 'liberar', ...desfazerBaixa];
    case 'conferir': return ['descartar', 'lancar', ...desfazerBaixa];
    case 'aberta': return [...(c.temBaixa ? desfazerBaixa : (['desfazer_lancamento'] as Acao[])), 'ja_paguei', ...daBaixa];
    case 'esperando': return ['desfazer_ja_paguei', ...desfazerBaixa, ...daBaixa];
    case 'paga': return desfazerBaixa;
    default: return [];
  }
}

/** "hoje", "em 3 dias", "há 1 dia" */
export function quandoVence(vencimento: string, hoje: string): string {
  const n = diasEntre(hoje, vencimento);
  if (n === 0) return 'hoje';
  const d = Math.abs(n);
  return `${n > 0 ? 'em' : 'há'} ${d} ${d === 1 ? 'dia' : 'dias'}`;
}
export const diaBr = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
export const diaCurto = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

// ─────────────────────────────── a categoria ───────────────────────────────

/** As que a pessoa escolhe. */
export const CATEGORIAS = ['fornecedor', 'luz', 'agua', 'gas', 'internet', 'taxa', 'aluguel', 'seguro', 'outra'] as const;
/** Mais o imposto da empresa: essa só a guia da agenda de obrigações põe (`guia-nas-contas.service.ts`), e é só do presidente. */
export type Categoria = (typeof CATEGORIAS)[number] | 'imposto';
export const NOME_DA_CATEGORIA: Record<Categoria, string> = {
  fornecedor: 'Fornecedor', luz: 'Luz', agua: 'Água', gas: 'Gás', internet: 'Internet', taxa: 'Taxa', aluguel: 'Aluguel', seguro: 'Seguro', outra: 'Outra', imposto: 'Imposto',
};
/** Como a categoria fica na conta a pagar (o texto livre de sempre; "outra" fica em branco e entra em "outros" no resultado). */
export const CATEGORIA_NO_TITULO: Record<Categoria, string | null> = {
  fornecedor: 'fornecedor', luz: 'luz', agua: 'água', gas: 'gás', internet: 'internet', taxa: 'taxa', aluguel: 'aluguel', seguro: 'seguro', outra: null, imposto: 'imposto da empresa',
};

// A categoria da conta sempre foi texto livre ("Ex.: aluguel, energia, fornecedor"): estas são as palavras que dizem qual é.
const PALAVRAS_DA_CATEGORIA: readonly (readonly [Categoria, readonly string[]])[] = [
  ['aluguel', ['aluguel', 'alugueis', 'locacao', 'condominio']],
  ['seguro', ['seguro', 'seguros', 'seguradora', 'apolice']],
  ['luz', ['luz', 'energia', 'eletricidade', 'eletrica']],
  ['agua', ['agua', 'saneamento', 'esgoto']],
  ['gas', ['gas']],
  ['internet', ['internet', 'telefone', 'telefonia', 'telecom', 'banda larga', 'wifi']],
  ['taxa', ['taxa', 'taxas', 'imposto', 'impostos', 'tributo', 'tributos', 'guia', 'multa', 'ecad', 'alvara', 'licenca', 'das', 'iptu', 'iss', 'icms']],
  ['fornecedor', ['fornecedor', 'fornecedores', 'mercadoria', 'mercadorias', 'compra', 'compras', 'insumo', 'insumos']],
];

/** A categoria escrita à mão, no grupo dela. */
export function categoriaDe(texto: string | null | undefined): Categoria {
  const t = normalizarNome(texto);
  if (!t) return 'outra';
  // O texto que a guia da agenda grava, por inteiro. "Impostos", escrito à mão, continua no grupo das taxas.
  if (t === CATEGORIA_NO_TITULO.imposto) return 'imposto';
  for (const [cat, palavras] of PALAVRAS_DA_CATEGORIA) if (palavras.some((p) => ` ${t} `.includes(` ${p} `))) return cat;
  return 'outra';
}
export const ehCategoria = (v: unknown): v is (typeof CATEGORIAS)[number] => (CATEGORIAS as readonly unknown[]).includes(v);

/** Aluguel e seguro são do presidente (o contrato não é do gerente), e o imposto da empresa também (AO-15). */
export const soDoPresidente = (c: Categoria): boolean => c === 'aluguel' || c === 'seguro' || c === 'imposto';

/** Os grupos do filtro de categoria do protótipo. */
export const GRUPOS_DA_CATEGORIA: Record<string, readonly Categoria[]> = {
  fornecedor: ['fornecedor'], consumo: ['luz', 'agua', 'gas', 'internet'], taxa: ['taxa', 'imposto'], aluguel_e_seguro: ['aluguel', 'seguro'], outra: ['outra'],
};

// ─────────────────────────────── a lista ───────────────────────────────

export interface ContaDaLista {
  id: string;
  situacao: Situacao;
  quem: string;
  descricao: string;
  lojaId: string | null;
  loja: string | null;
  /** O que falta pagar (na paga, o que foi pago). */
  valorCentavos: number | null;
  vencimento: string | null;
  pagaEm: string | null;
  categoria: Categoria;
  origem: OrigemDaConta;
  /** Tem aviso de corte lido, e a primeira data possível do corte. */
  avisoDeCorte: boolean;
  corteAPartirDe: string | null;
  /** Se ela parar, a loja para (as contas de todo mês dizem). */
  corta: boolean;
  fornecedorNovo: boolean;
  achadaNoExtrato: boolean;
  semComprovante: boolean;
  suspeitas: string[];
  /** Os CNPJs da cobrança e do cadastro, só para a busca. */
  cnpjs: string[];
}

export interface Chip { tipo: 'corte' | 'corta' | 'fornecedor_novo' | 'extrato' | 'sem_comprovante'; nome: string }

export function chipsDaConta(c: ContaDaLista): Chip[] {
  const L: Chip[] = [];
  if (c.avisoDeCorte && c.situacao !== 'paga') L.push({ tipo: 'corte', nome: 'Aviso de corte' });
  else if (c.corta && c.situacao !== 'paga' && c.situacao !== 'segurada') L.push({ tipo: 'corta', nome: 'Corta a loja' });
  if (c.fornecedorNovo && (c.situacao === 'conferir' || c.situacao === 'segurada')) L.push({ tipo: 'fornecedor_novo', nome: 'Fornecedor novo' });
  if (c.achadaNoExtrato && c.situacao === 'comprovante') L.push({ tipo: 'extrato', nome: 'Achado no extrato' });
  if (c.semComprovante && c.situacao === 'paga') L.push({ tipo: 'sem_comprovante', nome: 'Sem o comprovante' });
  return L;
}

const SEM_DATA = '9999-12-31';
/** A situação primeiro, o vencimento depois; o id desempata (a ordem é sempre a mesma). */
export function ordenarContas(L: readonly ContaDaLista[]): ContaDaLista[] {
  return [...L].sort((a, b) => SITUACOES.indexOf(a.situacao) - SITUACOES.indexOf(b.situacao)
    || (a.vencimento ?? SEM_DATA).localeCompare(b.vencimento ?? SEM_DATA) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export interface FiltroDaLista { busca?: string | null; categoria?: string | null; situacao?: Situacao | 'todas' | null }

/** A busca do protótipo: quem, descrição, loja, CNPJ (com ou sem pontuação) e o valor — o valor só para quem o vê. */
export function casaComABusca(c: ContaDaLista, busca: string | null | undefined, veValores: boolean): boolean {
  const b = normalizarNome(busca);
  if (!b) return true;
  const texto = normalizarNome(`${c.quem} ${c.descricao} ${c.loja ?? ''}`);
  if (texto.includes(b)) return true;
  const junto = cnpjLimpo(busca);
  if (junto.length >= 3 && /\d/.test(junto) && c.cnpjs.some((x) => cnpjLimpo(x).includes(junto))) return true;
  if (!veValores || c.valorCentavos == null) return false;
  const digitado = String(busca ?? '').replace(/^\s*R\$\s*/i, '').trim();
  return /^[\d.,]+$/.test(digitado) && reais(c.valorCentavos).replace(/\./g, '').includes(digitado.replace(/\./g, ''));
}

export function filtrarContas(L: readonly ContaDaLista[], f: FiltroDaLista, veValores: boolean): ContaDaLista[] {
  const grupo = f.categoria ? GRUPOS_DA_CATEGORIA[f.categoria] : null;
  return L.filter((c) => casaComABusca(c, f.busca, veValores) && (!grupo || grupo.includes(c.categoria)) && (!f.situacao || f.situacao === 'todas' || c.situacao === f.situacao));
}

/** Quantas em cada situação, depois da busca, da categoria e da loja — nunca do filtro de situação. */
export function contarContas(L: readonly ContaDaLista[]): Record<Situacao | 'todas', number> {
  const n = Object.fromEntries([['todas', L.length], ...SITUACOES.map((s) => [s, 0])]) as Record<Situacao | 'todas', number>;
  for (const c of L) n[c.situacao]++;
  return n;
}

// ─────────────────────────────── "O que paga primeiro" ───────────────────────────────

export interface PrimeiraAPagar { id: string; quem: string; loja: string | null; categoria: Categoria; valorCentavos: number | null; vencimento: string; situacao: Situacao; porque: string }

/**
 * As vencidas e as que vencem até daqui a 7 dias (também as que ainda esperam alguém conferir), com o que corta a loja na frente:
 * o aviso de corte, depois as contas de que a loja depende, depois o vencimento. A segurada por suspeita nunca entra.
 */
export function oQuePagaPrimeiro(L: readonly ContaDaLista[], hoje: string): { ate: string; contas: PrimeiraAPagar[]; somaCentavos: number } {
  const ate = somarDias(hoje, VENCE_LOGO_DIAS);
  const vez = (c: ContaDaLista) => (c.avisoDeCorte ? 0 : c.corta ? 1 : 2);
  const contas = L
    .filter((c): c is ContaDaLista & { vencimento: string } => (c.situacao === 'vencida' || c.situacao === 'vencelogo' || c.situacao === 'conferir') && !!c.vencimento && c.vencimento <= ate)
    .sort((a, b) => vez(a) - vez(b) || a.vencimento.localeCompare(b.vencimento) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((c) => ({ id: c.id, quem: c.quem, loja: c.loja, categoria: c.categoria, valorCentavos: c.valorCentavos, vencimento: c.vencimento, situacao: c.situacao, porque: porquePrimeiro(c, hoje) }));
  return { ate, contas, somaCentavos: contas.reduce((s, c) => s + (c.valorCentavos ?? 0), 0) };
}

function porquePrimeiro(c: ContaDaLista & { vencimento: string }, hoje: string): string {
  const quando = quandoVence(c.vencimento, hoje);
  if (c.avisoDeCorte) return c.corteAPartirDe ? `Aviso de corte: corte possível a partir de ${diaBr(c.corteAPartirDe)}` : 'Aviso de corte';
  if (c.corta) return `Corta a loja · ${c.vencimento < hoje ? 'venceu' : 'vence'} ${quando}`;
  if (c.situacao === 'conferir') return `A conferir · ${c.vencimento < hoje ? 'venceu' : 'vence'} ${quando}`;
  return `${c.vencimento < hoje ? 'Venceu' : 'Vence'} ${quando}`;
}

/** A frase do alto do quadro. Quem não vê valores não recebe a soma. */
export function fraseDoPrimeiro(p: { ate: string; contas: readonly unknown[]; somaCentavos: number }, veValores: boolean): string {
  const n = p.contas.length;
  if (!n) return 'Nada vence nos próximos 7 dias.';
  const soma = veValores ? ` ${n === 1 ? 'soma' : 'somam'} R$ ${reais(p.somaCentavos)}` : ` ${n === 1 ? 'pede' : 'pedem'} pagamento`;
  return `Até ${diaBr(p.ate)}, ${n} ${n === 1 ? 'conta' : 'contas'}${soma}. Se não der para todas, primeiro o que corta a loja.`;
}

// ─────────────────────────────── as contas de todo mês (CB-8) ───────────────────────────────

export const TIPOS_DE_TODO_MES = ['luz', 'agua', 'gas', 'internet', 'outra'] as const;
export type TipoDeTodoMes = (typeof TIPOS_DE_TODO_MES)[number];
/** As que já nascem em toda loja. Parar qualquer uma para a loja (protótipo, Ajustes › Contas de todo mês). */
export const DE_FABRICA: readonly { tipo: TipoDeTodoMes; nome: string; corta: boolean }[] = [
  { tipo: 'luz', nome: 'Luz', corta: true }, { tipo: 'agua', nome: 'Água', corta: true }, { tipo: 'gas', nome: 'Gás', corta: true }, { tipo: 'internet', nome: 'Internet', corta: true },
];

/** Depois de quantos dias do dia de sempre a conta que falta aparece ([confirmar]: os 3 dias são proposta). */
export const DIAS_DE_ATRASO = 3;
/** Quantas chegadas entram na conta do dia, e o mínimo para o dia dizer alguma coisa. */
export const CHEGADAS_DO_DIA = 6;
export const MINIMO_DE_CHEGADAS = 2;

/** O último dia do mês daquela data (AAAA-MM). */
const ultimoDia = (ano: number, mes: number): number => new Date(Date.UTC(ano, mes, 0)).getUTCDate();
/** O dia `d` naquele mês; o mês curto fica no último dia. */
export function diaNoMes(anoMes: string, d: number): string {
  const [a, m] = anoMes.split('-').map(Number);
  return `${anoMes}-${String(Math.min(d, ultimoDia(a, m))).padStart(2, '0')}`;
}
const mesAntes = (anoMes: string): string => {
  const [a, m] = anoMes.split('-').map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
};

/**
 * Até que dia do mês a conta costuma chegar: o mais tarde das últimas chegadas, uma por mês. O mais tarde, e não a média, porque o
 * aviso é de falta: melhor esperar o dia em que ela já chegou do que perguntar antes.
 */
export function diaAprendido(chegadas: readonly string[]): number | null {
  const porMes = new Map<string, number>();
  for (const c of [...chegadas].sort().reverse()) {
    const mes = c.slice(0, 7);
    if (!porMes.has(mes)) porMes.set(mes, Number(c.slice(8, 10)));
    if (porMes.size === CHEGADAS_DO_DIA) break;
  }
  return porMes.size >= MINIMO_DE_CHEGADAS ? Math.max(...porMes.values()) : null;
}

export interface Faltando { ate: number; esperada: string; dias: number }

/**
 * A conta de todo mês não chegou? `dia` é o que a pessoa disse (ou nulo, e vale o aprendido). `null` = chegou, ou ainda não é hora,
 * ou não se sabe o dia dela.
 */
export function contaQueNaoChegou(o: { dia: number | null; desde: string; chegadas: readonly string[]; hoje: string }): Faltando | null {
  const dia = o.dia ?? diaAprendido(o.chegadas);
  if (!dia) return null;
  const mes = o.hoje.slice(0, 7);
  // A do mês; se o dia dela ainda não passou, a do mês anterior (a que chega no dia 30 só atrasa em 02 do mês seguinte).
  const esperada = [diaNoMes(mes, dia), diaNoMes(mesAntes(mes), dia)].find((d) => diasEntre(d, o.hoje) >= DIAS_DE_ATRASO);
  if (!esperada || esperada < o.desde) return null;
  // Chegou para este ciclo: até 20 dias antes do dia de sempre (ela varia), ou depois.
  const janela = somarDias(esperada, -20);
  if (o.chegadas.some((c) => c > janela && c <= o.hoje)) return null;
  return { ate: dia, esperada, dias: diasEntre(esperada, o.hoje) };
}

/** Que conta de todo mês é esta conta (a de fábrica pela categoria; as outras pelo nome escrito). */
export function todoMesDaConta<T extends { id: string; unidadeId: string; tipo: TipoDeTodoMes; nome: string }>(
  c: { todoMesId?: string | null; lojaId: string | null; categoria: Categoria; textos: readonly (string | null | undefined)[] }, contas: readonly T[],
): T | null {
  if (c.todoMesId) return contas.find((m) => m.id === c.todoMesId) ?? null;
  const daLoja = contas.filter((m) => m.unidadeId === c.lojaId);
  const texto = ` ${c.textos.map(normalizarNome).join(' | ')} `;
  return daLoja.find((m) => m.tipo === 'outra' && normalizarNome(m.nome) && texto.includes(` ${normalizarNome(m.nome)} `))
    ?? daLoja.find((m) => m.tipo !== 'outra' && m.tipo === c.categoria) ?? null;
}

/** Que conta de todo mês um código de arrecadação é, pelo segmento (layout FEBRABAN). Energia e gás dividem o mesmo número. */
export function tipoPeloSegmento(segmento: number | null | undefined, textos: readonly (string | null | undefined)[]): TipoDeTodoMes | null {
  if (segmento === 2) return 'agua';
  if (segmento === 4) return 'internet';
  if (segmento !== 3) return null;
  const c = categoriaDe(textos.map((t) => t ?? '').join(' '));
  return c === 'gas' ? 'gas' : c === 'luz' ? 'luz' : null;
}

// ─────────────────────────────── o pagamento no extrato (CB-5) ───────────────────────────────

/** De quantos dias antes da chegada da conta a quantos depois do "Já paguei" o pagamento é procurado ([confirmar]: proposta). */
export const EXTRATO_ANTES = 3;
export const EXTRATO_DEPOIS = 10;

/** `naoSao` = as linhas que a pessoa já disse, no aviso do Mister, que não são o pagamento desta conta. */
export interface ContaParaOExtrato { id: string; lojaId: string | null; centavos: number; de: string; ate: string; perto: string; nomes: readonly (string | null)[]; naoSao?: readonly string[] }
export interface LinhaDoExtrato { id: string; lojaId: string | null; centavos: number; data: string; descricao: string }

const palavras = (v: unknown): string[] => normalizarNome(v).split(' ').filter((p) => p.length >= 4);

/**
 * Que linha do extrato é o pagamento de cada conta: a mesma loja, o MESMO valor em centavos e o dia dentro da janela dela. Cada linha
 * serve a uma conta só. Havendo mais de uma, primeiro a que traz o nome de quem recebe, depois a do dia mais perto. A pessoa vê a
 * linha antes de dar a baixa: aqui só se aponta.
 */
export function acharNoExtrato(contas: readonly ContaParaOExtrato[], extrato: readonly LinhaDoExtrato[]): Map<string, LinhaDoExtrato> {
  const achado = new Map<string, LinhaDoExtrato>();
  const pares: { conta: ContaParaOExtrato; linha: LinhaDoExtrato; nome: boolean; dias: number }[] = [];
  const porValor = new Map<string, LinhaDoExtrato[]>();
  for (const l of extrato) {
    const k = `${l.lojaId}|${l.centavos}`;
    const L = porValor.get(k);
    if (L) L.push(l); else porValor.set(k, [l]);
  }
  for (const conta of contas) {
    const dela = new Set(conta.nomes.flatMap(palavras));
    for (const linha of porValor.get(`${conta.lojaId}|${conta.centavos}`) ?? []) {
      if (linha.data < conta.de || linha.data > conta.ate || conta.naoSao?.includes(linha.id)) continue;
      pares.push({ conta, linha, nome: palavras(linha.descricao).some((p) => dela.has(p)), dias: Math.abs(diasEntre(conta.perto, linha.data)) });
    }
  }
  pares.sort((a, b) => Number(b.nome) - Number(a.nome) || a.dias - b.dias || (a.conta.id < b.conta.id ? -1 : a.conta.id > b.conta.id ? 1 : 0) || (a.linha.id < b.linha.id ? -1 : 1));
  const usadas = new Set<string>();
  for (const p of pares) {
    if (achado.has(p.conta.id) || usadas.has(p.linha.id)) continue;
    achado.set(p.conta.id, p.linha);
    usadas.add(p.linha.id);
  }
  return achado;
}

// ─────────────────────────────── a mesma cobrança por dois caminhos ───────────────────────────────

/** O que faz duas cobranças serem a mesma: o código de barras ou, sem ele, o Pix de cobrança. `null` = não há como saber. */
export function identidadeDaCobranca(o: { codigoDeBarras?: string | null; pix?: { url?: string | null; chave?: string | null; txid?: string | null; valorCentavos?: number | null } | null }): string | null {
  if (/^\d{44}$/.test(o.codigoDeBarras ?? '')) return `cod:${o.codigoDeBarras}`;
  const p = o.pix;
  // O Pix sem endereço e sem número (a chave impressa na parede) é o mesmo para toda venda: não identifica a cobrança.
  const texto = p?.url ? `url|${p.url.toLowerCase()}` : p?.chave && p.txid ? `chave|${p.chave.toLowerCase()}|${p.txid}|${p.valorCentavos ?? ''}` : null;
  return texto ? `pix:${createHash('sha256').update(texto).digest('hex')}` : null;
}

// ─────────────────────────────── os textos de origem ───────────────────────────────

export const ORIGEM_CURTA: Record<OrigemDaConta, string> = {
  foto: 'Foto na conversa', mensagem: 'Mensagem encaminhada', email: 'E-mail', dda: 'Arquivo do banco', recebimento: 'Recebimento', compra: 'Pedido de compra', digitada: 'Lançada à mão', servidor_da_loja: 'Lançada na loja',
};

export const cnpjNaTela = (c: string | null | undefined): string | null => (c ? cnpjComMascara(c) : null);

const NOME_DA_COBRANCA: Record<TipoDaCobranca, string> = { boleto: 'Boleto', arrecadacao: 'Conta', pix: 'Pix', sem_codigo: 'Conta' };
/** A descrição da cobrança que chega sem uma, como o Mister sempre escreveu: "Boleto · Distribuidora Alfa". */
export const descricaoDaCobranca = (tipo: TipoDaCobranca, quem: string): string => `${NOME_DA_COBRANCA[tipo]} · ${quem}`.slice(0, 200);
/** Na lista, o nome de quem cobra já está ao lado: a descrição não o repete. */
export function descricaoNaLista(descricao: string, quem: string): string {
  const fim = ` · ${quem}`;
  return descricao.length > fim.length && descricao.endsWith(fim) ? descricao.slice(0, -fim.length) : descricao;
}
