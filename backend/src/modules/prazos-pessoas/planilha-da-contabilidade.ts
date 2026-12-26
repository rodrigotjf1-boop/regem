import { somarDias } from '../../common/data';
import { ehDia } from '../../common/regras-escala';
import { cpfValido } from '../../common/validadores-br';
import { lerTabela, numeroDaCelula, PLANILHA_MAX_LINHAS } from '../estoque/produtos-planilha';
import type { Contrato } from './linhas-dos-prazos';

// A PLANILHA DA CONTABILIDADE (DP-2): a relação de empregados que o contador já tem, em Excel ou CSV. Aqui só se lê: que coluna é cada uma,
// pelo título, e o que cada linha diz. O que não dá para ler com certeza volta com o texto como veio, nunca vira um valor adivinhado, e nada
// é gravado: a pessoa vê a prévia e diz o que vale.

export const LIMITE_DA_PLANILHA = 2 * 1024 * 1024;

export const CAMPOS_DA_PLANILHA = ['admissao', 'contrato', 'salario', 'ferias'] as const;
export type CampoDaPlanilha = (typeof CAMPOS_DA_PLANILHA)[number];

const TITULOS: Record<'nome' | 'cpf' | CampoDaPlanilha, readonly string[]> = {
  nome: [
    'nome', 'nome completo', 'funcionario', 'nome do funcionario', 'nome funcionario', 'empregado', 'nome do empregado', 'colaborador', 'nome do colaborador',
    'trabalhador', 'nome do trabalhador',
  ],
  cpf: ['cpf', 'c p f', 'n cpf', 'no cpf', 'numero do cpf', 'cpf do funcionario', 'cpf do empregado', 'cpf do trabalhador'],
  admissao: ['admissao', 'data de admissao', 'data da admissao', 'data admissao', 'dt admissao', 'dt de admissao', 'data adm', 'dt adm', 'entrou em', 'data de entrada'],
  contrato: ['contrato', 'tipo de contrato', 'tipo do contrato', 'vinculo', 'tipo de vinculo'],
  salario: [
    'salario', 'salario base', 'salario contratual', 'salario mensal', 'salario atual', 'salario nominal', 'salario por mes', 'salario do mes', 'sal base',
    'valor do salario',
  ],
  ferias: ['ultimas ferias', 'inicio das ultimas ferias', 'data das ultimas ferias', 'ultimas ferias em', 'inicio do ultimo gozo', 'ultimo gozo de ferias'],
};

const semAcento = (t: string): string => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Em quantas linhas do alto o título das colunas é procurado: o relatório costuma trazer o nome da empresa antes. */
const ALTO = 15;
/** Um salário mensal que a planilha pode dizer sem ninguém estranhar. Fora disso é o valor da hora, ou outra coluna no lugar: a pessoa digita. */
const SALARIO_DA_PLANILHA = { de: 30_000, ate: 3_000_000 };

export interface NaoLido {
  campo: CampoDaPlanilha | 'cpf';
  /** O título da coluna e o texto da célula, como vieram. */
  coluna: string;
  texto: string;
}
export interface LinhaDaPlanilha {
  /** A linha no arquivo, para a pessoa achar. */
  linha: number;
  nome: string;
  /** Só com os números. Nunca volta para a tela. */
  cpf: string | null;
  admissao: string | null;
  contrato: Contrato | null;
  /** Centavos. */
  salario: number | null;
  ferias: string | null;
  naoLidos: NaoLido[];
}
export interface PlanilhaLida {
  /** O título de cada coluna que foi usada, como está no arquivo. */
  colunas: Partial<Record<'nome' | 'cpf' | CampoDaPlanilha, string>>;
  linhas: LinhaDaPlanilha[];
}

/** O arquivo não serve: a frase diz o que fazer. */
export class PlanilhaRecusada extends Error {}

// ─── As células ─────────────────────────────────────────────────────────────

/** O dia em que o Excel começa a contar. */
const DIA_ZERO_DO_EXCEL = '1899-12-30';
const PRIMEIRO_DIA_POSSIVEL = '1950-01-01';

/** O dia de uma célula: a data do Excel (um número), "04/03/2024", "4-3-24" ou "2024-03-04". Nulo: não é um dia que exista até hoje. */
export function diaDaCelula(texto: string, numerica: boolean, hoje: string): string | null {
  const t = texto.trim();
  let dia: string | null = null;
  if (numerica) {
    const n = Math.floor(Number(t));
    // 5 algarismos: de 1927 a 2173. Um salário numa coluna trocada não vira data.
    if (n >= 10_000 && n <= 99_999) dia = somarDias(DIA_ZERO_DO_EXCEL, n);
  } else {
    const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}.*)?$/.exec(t);
    const br = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:\s+\d{1,2}:\d{2}.*)?$/.exec(t);
    if (iso) dia = `${iso[1]}-${iso[2]}-${iso[3]}`;
    else if (br) {
      const doSeculo = Number(hoje.slice(2, 4));
      const ano = br[3].length === 4 ? br[3] : `${Number(br[3]) <= doSeculo ? '20' : '19'}${br[3]}`;
      dia = `${ano}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
    }
  }
  return dia && ehDia(dia) && dia >= PRIMEIRO_DIA_POSSIVEL && dia <= hoje ? dia : null;
}

/** O salário por mês, em centavos. A célula inteira tem de ser o valor: "04/03/2024" não é R$ 4,00, e "9,50 por hora" não é um salário. */
export function salarioDaCelula(texto: string, numerica: boolean): number | null {
  const t = texto.replace(/r\$/i, '').replace(/\s/g, '');
  if (!/^\d[\d.,]*$/.test(t)) return null;
  const n = numeroDaCelula(t, numerica);
  const centavos = n === null ? 0 : Math.round(n * 100);
  return centavos >= SALARIO_DA_PLANILHA.de && centavos <= SALARIO_DA_PLANILHA.ate ? centavos : null;
}

function contratoDaCelula(texto: string): Contrato | null {
  const t = semAcento(texto);
  if (t.includes('intermitente')) return 'intermitente';
  if (t.includes('experiencia')) return 'experiencia';
  return /^(clt|mensalista|clt mensalista|(clt )?(prazo |por prazo |contrato por prazo )?indeterminado)$/.test(t) ? 'clt' : null;
}

/** Os 11 números do CPF. O Excel tira o zero da frente quando a coluna é de número. */
function cpfDaCelula(texto: string, numerica: boolean): string | null {
  const so = texto.replace(/\D/g, '');
  const cpf = numerica || so.length < 11 ? so.padStart(11, '0') : so;
  return so.length >= 9 && cpf.length === 11 && cpfValido(cpf) ? cpf : null;
}

// ─── O arquivo ──────────────────────────────────────────────────────────────

const temTitulo = (celulas: readonly string[], campo: keyof typeof TITULOS): boolean => celulas.some((c) => TITULOS[campo].includes(semAcento(c)));
const ehCabecalho = (celulas: readonly string[]): boolean =>
  temTitulo(celulas, 'nome') && (['cpf', ...CAMPOS_DA_PLANILHA] as const).some((c) => temTitulo(celulas, c));

/** O CSV sem o que vem antes dos títulos ("Relação de empregados"): quem acha o separador olha a primeira linha. */
function semOAlto(arquivo: Buffer): { arquivo: Buffer; puladas: number } {
  if (arquivo.subarray(0, 2).toString('latin1') === 'PK') return { arquivo, puladas: 0 };
  let texto = arquivo.toString('utf8');
  if (texto.includes('\uFFFD')) texto = arquivo.toString('latin1');
  const linhas = texto.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const puladas = linhas.slice(0, ALTO).findIndex((l) => ehCabecalho(l.split(/[;,\t]/).map((c) => c.replace(/"/g, ''))));
  return puladas > 0 ? { arquivo: Buffer.from(linhas.slice(puladas).join('\n'), 'utf8'), puladas } : { arquivo, puladas: 0 };
}

/** Lê o arquivo inteiro. O que não serve volta como `PlanilhaRecusada`, com a frase que a pessoa lê. */
export function lerPlanilha(recebido: Buffer, nomeDoArquivo: string, hoje: string): PlanilhaLida {
  const { arquivo, puladas } = semOAlto(recebido);
  let lida: ReturnType<typeof lerTabela>;
  try {
    lida = lerTabela(arquivo, nomeDoArquivo);
  } catch (e) {
    throw new PlanilhaRecusada(e instanceof Error && e.message.startsWith('Envie em') ? e.message : 'Não consegui abrir este arquivo. Salve em Excel (.xlsx) ou CSV e mande de novo.');
  }
  const { tabela } = lida;
  const alto = tabela.slice(0, ALTO).findIndex(ehCabecalho);
  if (alto < 0)
    throw new PlanilhaRecusada('Não achei os títulos das colunas. A planilha precisa de uma linha com Nome e com pelo menos um destes: CPF, Admissão, Contrato, Salário ou Últimas férias.');
  if (tabela.length - alto - 1 > PLANILHA_MAX_LINHAS) throw new PlanilhaRecusada(`A planilha tem mais de ${PLANILHA_MAX_LINHAS} linhas. Mande só a relação de empregados.`);

  const titulos = tabela[alto];
  const onde = Object.fromEntries(
    Object.entries(TITULOS).map(([campo, aceitos]) => {
      // O título mais certo primeiro: "Salário base" e "Salário atual" na mesma planilha não são sorteio.
      const achado = aceitos.map((a) => titulos.findIndex((t) => semAcento(t) === a)).find((i) => i >= 0);
      return [campo, achado ?? -1];
    }),
  ) as Record<keyof typeof TITULOS, number>;

  const linhas: LinhaDaPlanilha[] = [];
  for (let i = alto + 1; i < tabela.length; i++) {
    const celula = (campo: keyof typeof TITULOS): string => (onde[campo] < 0 ? '' : (tabela[i][onde[campo]] ?? '').trim());
    const numerica = (campo: keyof typeof TITULOS): boolean => lida.numericas?.[i]?.[onde[campo]] === true;
    const nome = celula('nome').replace(/\s+/g, ' ').slice(0, 120);
    const naoLidos: NaoLido[] = [];
    const ler = <T>(campo: NaoLido['campo'], funcao: (texto: string, numerica: boolean) => T | null): T | null => {
      const texto = celula(campo);
      if (!texto) return null;
      const valor = funcao(texto, numerica(campo));
      if (valor === null) naoLidos.push({ campo, coluna: titulos[onde[campo]].slice(0, 60), texto: campo === 'cpf' ? '' : texto.slice(0, 60) });
      return valor;
    };
    const cpf = ler('cpf', cpfDaCelula);
    const daLinha = {
      admissao: ler('admissao', (t, n) => diaDaCelula(t, n, hoje)), contrato: ler('contrato', contratoDaCelula), salario: ler('salario', salarioDaCelula),
      ferias: ler('ferias', (t, n) => diaDaCelula(t, n, hoje)),
    };
    // O total no fim da folha e a linha em branco não são ninguém.
    if (!nome && !cpf) continue;
    linhas.push({ linha: (lida.numeroDaLinha?.[i] ?? i + 1) + puladas, nome, cpf, ...daLinha, naoLidos });
  }
  if (!linhas.length) throw new PlanilhaRecusada('Achei os títulos das colunas, mas nenhuma linha com nome.');
  const colunas = Object.fromEntries(Object.entries(onde).filter(([, i]) => i >= 0).map(([campo, i]) => [campo, titulos[i].slice(0, 60)]));
  return { colunas, linhas };
}

// ─── Quem é quem ────────────────────────────────────────────────────────────

/** Por que uma linha não casou com ninguém. */
export type MotivoDeFora = 'ninguem' | 'dois_iguais' | 'outro_cpf' | 'repetida';
export const FRASE_DE_FORA: Record<MotivoDeFora, string> = {
  ninguem: 'Ninguém com esse nome na equipe de hoje',
  dois_iguais: 'Há mais de uma pessoa com esse nome ou esse CPF no cadastro',
  outro_cpf: 'O nome é igual, mas o CPF é de outra pessoa',
  repetida: 'A mesma pessoa está em mais de uma linha da planilha',
};

export interface LinhaCasada {
  linha: LinhaDaPlanilha;
  /** Nulo: não casou, e o motivo diz por quê. */
  pessoa: string | null;
  por: 'cpf' | 'nome' | null;
  motivo: MotivoDeFora | null;
}

export const nomeParaCasar = (nome: string): string => semAcento(nome);

/** Casa pelo CPF; sem ele, pelo nome igual. Na dúvida, nenhuma das duas: quem decide é a pessoa, com o dado digitado. */
export function casar(linhas: readonly LinhaDaPlanilha[], equipe: ReadonlyArray<{ id: string; nome: string; cpf: string | null }>): LinhaCasada[] {
  const agrupar = (chave: (p: { nome: string; cpf: string | null }) => string | null): Map<string, string[]> => {
    const r = new Map<string, string[]>();
    for (const p of equipe) {
      const k = chave(p);
      if (k) r.set(k, [...(r.get(k) ?? []), p.id]);
    }
    return r;
  };
  const porCpf = agrupar((p) => p.cpf);
  const porNome = agrupar((p) => nomeParaCasar(p.nome));
  const cpfDe = new Map(equipe.map((p) => [p.id, p.cpf]));

  const fora = (linha: LinhaDaPlanilha, motivo: MotivoDeFora): LinhaCasada => ({ linha, pessoa: null, por: null, motivo });
  const casadas = linhas.map((linha): LinhaCasada => {
    const peloCpf = linha.cpf ? (porCpf.get(linha.cpf) ?? []) : [];
    if (peloCpf.length === 1) return { linha, pessoa: peloCpf[0], por: 'cpf', motivo: null };
    if (peloCpf.length > 1) return fora(linha, 'dois_iguais');
    const peloNome = porNome.get(nomeParaCasar(linha.nome)) ?? [];
    if (!peloNome.length) return fora(linha, 'ninguem');
    if (peloNome.length > 1) return fora(linha, 'dois_iguais');
    return linha.cpf && cpfDe.get(peloNome[0]) ? fora(linha, 'outro_cpf') : { linha, pessoa: peloNome[0], por: 'nome', motivo: null };
  });

  // Duas linhas para a mesma pessoa, ou o mesmo CPF em duas: não dá para saber qual vale.
  const vezes = new Map<string, number>();
  const marca = (c: LinhaCasada): string[] => [...(c.pessoa ? [`p:${c.pessoa}`] : []), ...(c.linha.cpf ? [`c:${c.linha.cpf}`] : [])];
  for (const c of casadas) for (const m of marca(c)) vezes.set(m, (vezes.get(m) ?? 0) + 1);
  return casadas.map((c) => (marca(c).some((m) => vezes.get(m)! > 1) ? fora(c.linha, 'repetida') : c));
}
