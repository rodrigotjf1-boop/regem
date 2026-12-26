// CERTIDÕES, CAIXAS DO GOVERNO E DIÁRIO DA JUSTIÇA na tela: só contas e palavras, sem React e sem rede (fase G2; protótipo
// `mockups/regem-certidoes-e-caixas.html`). Conferido por `npm run check:governo`, também contra o servidor.
//
// A situação, a frase e o último dia seguro vêm prontos de lá. Aqui está o que a tela tira deles: a célula de cada coluna, a lista de
// papéis e certidões juntas, o que pedir para cada filtro e o corpo de cada envio.
import type {
  Caixa, CaixaDaLista, CamposDaCertidao, CertidaoDaLista, CertidaoLida, CorpoDosAjustes, ItemDoRelatorio, LeituraDoDiario, Modo, QuemOlha, RespostaDosAjustes,
  ResultadoDaOlhada, ResultadoLido, SituacaoDaCaixa, SituacaoDaCertidao, SituacaoDaPublicacao, SituacaoDoQueDepende, TipoDeCertidao,
} from './api-governo';
import type { PapelDaLista, SituacaoDoPapel } from './api-vencimentos';

type Tom = 'ok' | 'aviso' | 'critico' | 'info' | 'neutro';
type Selo = { rotulo: string; tom: Tom };
type Ficha<S> = { id: S; rotulo: string; tom?: 'aviso' | 'critico' };

// ─── As palavras de um dia e de um número ────────────────────────────────────────────────────────────────────────────────

const emDias = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000;
export const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
/** "2026-12-23" → "23/12/2026". */
export const diaBr = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
/** "hoje" · "em 3 dias" · "há 1 dia": as mesmas palavras das frases do servidor. */
export function faltam(dia: string, hoje: string): string {
  const n = Math.round(emDias(dia) - emDias(hoje));
  if (n === 0) return 'hoje';
  return n > 0 ? `em ${plural(n, 'dia', 'dias')}` : `há ${plural(-n, 'dia', 'dias')}`;
}
/** Um nome no meio da frase: "a certidão do FGTS". */
export const noMeio = (nome: string): string => nome.charAt(0).toLowerCase() + nome.slice(1);

/** Uma data e, embaixo, a frase dela. */
export type DuasLinhas = { em: string; sub: string };
const SEM_DATA = 'Sem data';

// ─── As certidões ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** As da empresa toda primeiro, e depois as de cada loja. */
export const TIPOS_NA_ORDEM: readonly TipoDeCertidao[] = ['federal', 'trabalhista', 'fgts', 'estado', 'cidade'];
/** O tipo novo do filtro de Vencimentos. */
export const TIPO_CERTIDAO = 'certidao';
/** No filtro de loja: as que valem para a empresa toda. */
export const EMPRESA_TODA = 'empresa';

export const SITUACOES_DAS_CERTIDOES: Ficha<SituacaoDaCertidao>[] = [
  { id: 'pendencia', rotulo: 'Com pendência', tom: 'critico' },
  { id: 'vencido', rotulo: 'Vencidas', tom: 'critico' },
  { id: 'passou', rotulo: 'Passaram do dia seguro', tom: 'aviso' },
  { id: 'chegando', rotulo: 'Chegando', tom: 'aviso' },
  { id: 'andamento', rotulo: 'Em andamento' },
  { id: 'faltando', rotulo: 'Faltando' },
  { id: 'pedir', rotulo: 'Quando pedirem' },
  { id: 'em_dia', rotulo: 'Em dia' },
];
export const SELO_DA_CERTIDAO: Record<SituacaoDaCertidao, Selo> = {
  pendencia: { rotulo: 'Com pendência', tom: 'critico' },
  vencido: { rotulo: 'Vencida', tom: 'critico' },
  passou: { rotulo: 'Passou do dia seguro', tom: 'aviso' },
  chegando: { rotulo: 'Chegando', tom: 'info' },
  andamento: { rotulo: 'Em andamento', tom: 'info' },
  faltando: { rotulo: 'Faltando', tom: 'neutro' },
  pedir: { rotulo: 'Quando pedirem', tom: 'neutro' },
  em_dia: { rotulo: 'Em dia', tom: 'ok' },
};
/** A faixa do alto da gaveta. */
export const TOM_DA_CERTIDAO: Record<SituacaoDaCertidao, Tom> = {
  pendencia: 'critico', vencido: 'critico', passou: 'aviso', chegando: 'info', andamento: 'info', faltando: 'info', pedir: 'info', em_dia: 'ok',
};

/** De onde é a certidão: "Empresa toda" ou o nome da loja. */
export const deOnde = (c: { loja: string | null }): string => c.loja ?? 'Empresa toda';
export const nomeComLoja = (c: { nome: string; loja: string | null }): string => `${c.nome} · ${deOnde(c)}`;

export function diaSeguroDaCertidao(c: CertidaoDaLista): DuasLinhas {
  const seguro = c.diaSeguro ? diaBr(c.diaSeguro) : SEM_DATA;
  switch (c.situacao) {
    case 'faltando':
      return { em: SEM_DATA, sub: 'Ninguém guardou' };
    case 'pedir':
      return { em: SEM_DATA, sub: 'Só quando pedirem' };
    case 'pendencia':
      return { em: seguro, sub: c.pendencia ? `Não saiu em ${diaBr(c.pendencia.dia)}` : 'Não saiu' };
    case 'andamento':
      // O dia combinado é do presidente: o gerente recebe em branco.
      return c.andamentoAte ? { em: diaBr(c.andamentoAte), sub: 'Você tira até lá' } : { em: seguro, sub: 'Já estão tirando' };
    default:
      return { em: seguro, sub: c.diaSeguro ? faltam(c.diaSeguro, c.hoje) : '' };
  }
}

/** "a última": a que está guardada já não responde pela situação de agora. */
const SO_A_ULTIMA: readonly SituacaoDaCertidao[] = ['pendencia', 'andamento', 'pedir'];
export function valeAteDaCertidao(c: CertidaoDaLista): DuasLinhas {
  if (!c.venceEm) return { em: SEM_DATA, sub: '' };
  const qual = SO_A_ULTIMA.includes(c.situacao) ? 'a última, ' : '';
  return { em: diaBr(c.venceEm), sub: `${qual}${c.venceEm < c.hoje ? 'venceu' : 'vence'} ${faltam(c.venceEm, c.hoje)}` };
}

/** Nada foi guardado, tentado nem marcado: a empresa está começando. */
export const primeiraVez = (certidoes: readonly CertidaoDaLista[]): boolean =>
  certidoes.length > 0 && certidoes.every((c) => !c.temArquivo && !c.pendencia && !c.emAndamento);

export function seloDoQueDepende(situacao: SituacaoDoQueDepende, ate: string): Selo {
  switch (situacao) {
    case 'nao_saiu':
      return { rotulo: 'Não saiu', tom: 'critico' };
    case 'andamento':
      return { rotulo: 'Em andamento', tom: 'info' };
    case 'falta':
      return { rotulo: 'Ninguém guardou', tom: 'neutro' };
    case 'vale':
      return { rotulo: `Vale em ${diaBr(ate)}`, tom: 'ok' };
    default:
      return { rotulo: 'Vence antes', tom: 'aviso' };
  }
}

// ─── A lista de papéis e certidões juntas ────────────────────────────────────────────────────────────────────────────────

export type LinhaDeVencimentos = PapelDaLista | CertidaoDaLista;
export const ehCertidao = (r: LinhaDeVencimentos): r is CertidaoDaLista => r.categoria === TIPO_CERTIDAO;

/** Uma situação de um lado ou do outro. A certidão tem duas que o papel não tem, e o papel, as duas do leitor de documentos. */
export type SituacaoNaLista = SituacaoDoPapel | SituacaoDaCertidao;
const SO_DE_CERTIDAO: readonly SituacaoNaLista[] = ['pendencia', 'pedir'];
const SO_DE_PAPEL: readonly SituacaoNaLista[] = ['para_conferir', 'sem_ler'];

/** As fichas da lista junta: as do papel, com as duas da certidão no lugar que têm na lista dela. */
export function situacoesJuntas(doPapel: readonly Ficha<SituacaoDoPapel>[]): Ficha<SituacaoNaLista>[] {
  const daCertidao = (id: SituacaoDaCertidao) => SITUACOES_DAS_CERTIDOES.find((s) => s.id === id)!;
  return [daCertidao('pendencia'), ...doPapel.filter((s) => s.id !== 'em_dia'), daCertidao('pedir'), ...doPapel.filter((s) => s.id === 'em_dia')];
}

export type FiltrosDaLista = { situacao: SituacaoNaLista | null; categoria: string; loja: string };
export interface OQueLer {
  /** O papel não aparece nesta lista. */
  papeis: boolean;
  /** Só para a contagem das situações: nenhuma linha de papel aparece. */
  soAContagem: boolean;
  /** A situação que vai na pergunta dos papéis. */
  situacaoDoPapel: SituacaoDoPapel | undefined;
  certidoes: boolean;
}
/** O que cada filtro pede. A situação das certidões se escolhe na tela: elas vêm todas, com as contagens. */
export function oQueLer(f: FiltrosDaLista, temCertidoes: boolean): OQueLer {
  const daCertidao = !!f.situacao && SO_DE_CERTIDAO.includes(f.situacao);
  return {
    papeis: !temCertidoes || (f.categoria !== TIPO_CERTIDAO && f.loja !== EMPRESA_TODA),
    soAContagem: temCertidoes && daCertidao,
    situacaoDoPapel: daCertidao ? undefined : ((f.situacao ?? undefined) as SituacaoDoPapel | undefined),
    certidoes: temCertidoes && (!f.categoria || f.categoria === TIPO_CERTIDAO),
  };
}
export const daSituacao = (certidoes: readonly CertidaoDaLista[], situacao: SituacaoNaLista | null): CertidaoDaLista[] =>
  certidoes.filter((c) => !situacao || c.situacao === situacao);
/** Quantos em cada situação, somando os dois lados. `null` = aquele lado não foi lido. */
export function contagensJuntas(papeis: Partial<Record<string, number>> | null, certidoes: Partial<Record<string, number>> | null): Record<string, number> {
  const soma: Record<string, number> = { todos: 0 };
  for (const de of [papeis, certidoes]) for (const [k, n] of Object.entries(de ?? {})) soma[k] = (soma[k] ?? 0) + (n ?? 0);
  return soma;
}
/** Uma situação que a lista de agora não tem: o filtro volta a "todas". */
export const situacaoCabe = (situacao: SituacaoNaLista, categoria: string): boolean =>
  categoria === TIPO_CERTIDAO ? !SO_DE_PAPEL.includes(situacao) : !categoria || !SO_DE_CERTIDAO.includes(situacao);

/** Por que dia a linha entra na ordem. Sem dia seguro para mostrar, ela vai para o fim (a mesma regra da coluna). */
const diaDaLinha = (r: LinhaDeVencimentos): string | null => {
  if (ehCertidao(r)) return r.situacao === 'pedir' ? null : r.diaSeguro;
  return r.encerrado || (r.situacao === 'em_dia' && !!r.diaSeguro && r.diaSeguro < r.hoje) ? null : r.diaSeguro;
};
const antes = (a: string | null, b: string | null): boolean => a !== null && (b === null || a < b);

/** Os papéis ficam na ordem do servidor, e cada certidão entra no lugar do último dia seguro dela. */
export function juntar(papeis: readonly PapelDaLista[], certidoes: readonly CertidaoDaLista[]): LinhaDeVencimentos[] {
  const fila = [...certidoes].sort((a, b) => {
    const [x, y] = [diaDaLinha(a), diaDaLinha(b)];
    return antes(x, y) ? -1 : antes(y, x) ? 1 : 0;
  });
  const juntas: LinhaDeVencimentos[] = [];
  for (const p of papeis) {
    while (fila.length && antes(diaDaLinha(fila[0]), diaDaLinha(p))) juntas.push(fila.shift()!);
    juntas.push(p);
  }
  return [...juntas, ...fila];
}

// ─── Enviar a certidão ───────────────────────────────────────────────────────────────────────────────────────────────────

export const RESULTADOS: { v: ResultadoLido; rotulo: string }[] = [
  { v: 'negativa', rotulo: 'Negativa' },
  { v: 'efeito_negativa', rotulo: 'Positiva com efeito de negativa' },
  { v: 'positiva', rotulo: 'Positiva' },
];
export const nomeDoResultado = (r: ResultadoLido | null): string | null => RESULTADOS.find((x) => x.v === r)?.rotulo ?? null;
/** A do FGTS não tem negativa nem positiva: ou sai, ou não sai. */
export const temResultado = (tipo: TipoDeCertidao): boolean => tipo !== 'fgts';

/** O que a pessoa vê e corrige antes de guardar. */
export type CamposDoEnvio = { emitidaEm: string; valeAte: string; numero: string; cnpj: string; resultado: ResultadoLido | '' };
export const SEM_CAMPOS: CamposDoEnvio = { emitidaEm: '', valeAte: '', numero: '', cnpj: '', resultado: '' };
export const camposDaLeitura = (l: CertidaoLida['leitura']): CamposDoEnvio =>
  l ? { emitidaEm: l.emitidaEm ?? '', valeAte: l.valeAte ?? '', numero: l.numero ?? '', cnpj: l.cnpj ?? '', resultado: l.resultado ?? '' } : SEM_CAMPOS;

/**
 * O corpo do "Guardar": o campo em branco não vai. `tipo` é o que foi lido no arquivo, e o servidor confere com a certidão; dito pela pessoa
 * que o arquivo é desta mesmo, ele não vai.
 */
export function corpoDoEnvio(chave: string, campos: CamposDoEnvio, para: TipoDeCertidao, tipoLido: TipoDeCertidao | null): CamposDaCertidao {
  const dito = (v: string) => v.trim() || undefined;
  return {
    chave,
    emitidaEm: campos.emitidaEm,
    valeAte: dito(campos.valeAte),
    numero: dito(campos.numero),
    tipo: tipoLido ?? undefined,
    cnpj: dito(campos.cnpj),
    resultado: temResultado(para) ? campos.resultado || undefined : undefined,
  };
}

// ─── As caixas ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const CAIXAS_DO_GOVERNO: readonly Caixa[] = ['receita', 'simples', 'justica', 'trabalho', 'banco_central'];
export const SITUACOES_DAS_CAIXAS: Ficha<SituacaoDaCaixa>[] = [
  { id: 'chegou', rotulo: 'Chegou mensagem', tom: 'critico' },
  { id: 'pede', rotulo: 'Pede olhar', tom: 'aviso' },
  { id: 'falta_procuracao', rotulo: 'Falta a procuração' },
  { id: 'em_dia', rotulo: 'Em dia' },
];
export const SELO_DA_CAIXA: Record<SituacaoDaCaixa, Selo> = {
  chegou: { rotulo: 'Chegou mensagem', tom: 'critico' },
  pede: { rotulo: 'Pede olhar', tom: 'aviso' },
  falta_procuracao: { rotulo: 'Falta a procuração', tom: 'neutro' },
  em_dia: { rotulo: 'Em dia', tom: 'ok' },
};
export const TOM_DA_CAIXA: Record<SituacaoDaCaixa, Tom> = { chegou: 'critico', pede: 'aviso', falta_procuracao: 'info', em_dia: 'ok' };

/** "você", "o contador" ou o nome dele. */
export function quemE(quem: QuemOlha, nome: string | null): string {
  if (quem === 'presidente') return 'você';
  return nome ?? (quem === 'contador' ? 'o contador' : 'o advogado');
}
export const comMaiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

export const ultimaOlhada = (c: CaixaDaLista): DuasLinhas =>
  // O nome é o de quem marcou: com dois presidentes, "você" seria o outro.
  c.ultima ? { em: diaBr(c.ultima.dia), sub: `por ${c.ultima.nome ?? quemE(c.ultima.quem, null)}` } : { em: SEM_DATA, sub: 'Ninguém marcou' };
/** O que a última olhada disse. */
export const O_QUE_TINHA: Record<ResultadoDaOlhada | 'estranho', string> = {
  nada: 'Nada novo',
  abri: 'Tinha mensagem, e foi aberta',
  outro_abre: 'Tinha mensagem, e falta abrir',
  estranho: 'Tinha uma conta ou dívida que ninguém conhece',
};
export function piorCaso(c: CaixaDaLista): DuasLinhas {
  if (c.relatorio) return { em: SEM_DATA, sub: 'É uma consulta' };
  if (!c.piorCaso) return { em: SEM_DATA, sub: 'Sem uma olhada, não dá para contar' };
  return { em: diaBr(c.piorCaso), sub: c.caixa === 'justica' ? 'fim dos 3 dias úteis' : 'valeria como lida' };
}
export function proximoLembrete(c: CaixaDaLista, hoje: string): DuasLinhas {
  if (!c.lembrete) return { em: SEM_DATA, sub: c.situacao === 'chegou' ? 'Falta abrir a mensagem' : 'Marque a primeira olhada' };
  return { em: diaBr(c.lembrete), sub: c.lembrete < hoje ? `passou ${faltam(c.lembrete, hoje)}` : faltam(c.lembrete, hoje) };
}

/** Uma linha da lista do Banco Central enquanto a pessoa preenche. */
export type ItemNaTela = { especie: ItemDoRelatorio['especie']; banco: string; tipo: string; desde: string; conhecida: boolean };
export const itensNaTela = (itens: readonly ItemDoRelatorio[]): ItemNaTela[] => itens.map((i) => ({ ...i, desde: i.desde ?? '' }));
export const itemPronto = (i: ItemNaTela): boolean => i.banco.trim().length >= 2 && i.tipo.trim().length >= 2;
/** A lista como a porta recebe. `null` = a pessoa não mexeu nela: não vai, e a de antes continua valendo. */
export function itensDoCorpo(agora: readonly ItemNaTela[], antesDela: readonly ItemNaTela[]): ItemDoRelatorio[] | undefined {
  const pronta = (l: readonly ItemNaTela[]) => l.map((i) => ({ especie: i.especie, banco: i.banco.trim(), tipo: i.tipo.trim(), desde: i.desde || null, conhecida: i.conhecida }));
  return JSON.stringify(pronta(agora)) === JSON.stringify(pronta(antesDela)) ? undefined : pronta(agora);
}

// ─── O Diário ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const SITUACOES_DO_DIARIO: Ficha<SituacaoDaPublicacao>[] = [
  { id: 'a_confirmar', rotulo: 'A confirmar', tom: 'aviso' },
  { id: 'da_empresa', rotulo: 'É da empresa' },
  { id: 'nao_e', rotulo: 'Não é' },
];
export const SELO_DA_PUBLICACAO: Record<SituacaoDaPublicacao, Selo> = {
  a_confirmar: { rotulo: 'A confirmar', tom: 'aviso' },
  da_empresa: { rotulo: 'É da empresa', tom: 'info' },
  nao_e: { rotulo: 'Não é', tom: 'neutro' },
};
export const TOM_DA_PUBLICACAO: Record<SituacaoDaPublicacao, Tom> = { a_confirmar: 'aviso', da_empresa: 'info', nao_e: 'info' };
/** Publicação sem o tipo escrito existe. */
export const nomeDaPublicacao = (p: { tipo: string | null }): string => p.tipo ?? 'Publicação';

/** O que dizer quando a leitura não está inteira. `null` = está, e a linha do alto basta. */
export function avisoDaLeitura(l: LeituraDoDiario): { tom: Tom; titulo: string; ajustes: boolean } | null {
  switch (l.situacao) {
    case 'nao_li':
      return { tom: 'aviso', titulo: 'O Diário não foi lido', ajustes: false };
    case 'nome_comum':
      return { tom: 'aviso', titulo: 'Um nome aparece demais', ajustes: true };
    case 'sem_nomes':
      return { tom: 'aviso', titulo: 'Falta dizer os nomes da empresa', ajustes: true };
    case 'desligada':
      return { tom: 'neutro', titulo: 'A procura está desligada', ajustes: true };
    case 'nunca_li':
      return { tom: 'info', titulo: 'A primeira leitura está a caminho', ajustes: false };
    default:
      return null;
  }
}
/** A lista vazia só quer dizer "nada achado" quando o Diário foi lido inteiro. */
export const nadaAchado = (l: LeituraDoDiario): boolean => l.situacao === 'completa';

// ─── Os ajustes ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type AjustesNaTela = Record<string, string | boolean>;
/** "Não procurar" este nome: no servidor, é o nome em branco. */
export const NAO_PROCURAR = '';
const EM_NUMERO = ['folgaLonga', 'folgaCurta', 'bcMeses'];
const EM_TEXTO = ['razaoSocial', 'fantasia', 'outroNome', 'escritorio', 'whatsapp', 'email'];
/** Mudar por onde se fala com o advogado pede o PIN. */
export const PEDEM_O_PIN: readonly string[] = ['whatsapp', 'email'];

export const OPCOES_DO_MODO: { v: Modo; rotulo: string }[] = [
  { v: 'sempre', rotulo: 'Sempre em dia' },
  { v: 'pedir', rotulo: 'Só quando pedirem' },
];
export const opcoesEm = (valores: readonly number[], rotulo: (n: number) => string) => valores.map((n) => ({ v: String(n), rotulo: rotulo(n) }));

/** "5521999990142" → "21 99999-0142". Fora do formato, como veio. */
export function telefoneNaTela(whatsapp: string | null): string {
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(whatsapp ?? '');
  return m ? `${m[1]} ${m[2]}-${m[3]}` : (whatsapp ?? '');
}

export function ajustesNaTela(r: RespostaDosAjustes): AjustesNaTela {
  const { bcProtegeEm, ...v } = r.valores;
  return {
    ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'boolean' ? x : String(x ?? '')])),
    bcProtege: !!bcProtegeEm,
    escritorio: r.advogado?.escritorio ?? '',
    whatsapp: telefoneNaTela(r.advogado?.whatsapp ?? null),
    email: r.advogado?.email ?? '',
  };
}

/** Os nomes que dá para escolher: o do cadastro de agora, o que já se procura (se o cadastro mudou depois) e nenhum. */
export function nomesParaEscolher(doCadastro: string | null, procurado: string | null): { v: string; rotulo: string }[] {
  const nomes = [doCadastro, procurado].filter((n, i, l): n is string => !!n && l.indexOf(n) === i);
  return [...nomes.map((n) => ({ v: n, rotulo: n })), { v: NAO_PROCURAR, rotulo: 'Não procurar' }];
}

/** O corpo do "Salvar": só o que mudou (V16), no tipo que a porta espera. O texto em branco tira. */
export function corpoDosAjustes(valores: Record<string, string | number | boolean>, mudaram: readonly string[]): CorpoDosAjustes {
  const corpo: Record<string, string | number | boolean | null> = {};
  for (const k of mudaram) {
    const v = valores[k];
    corpo[k] = EM_NUMERO.includes(k) ? Number(v) : EM_TEXTO.includes(k) ? String(v).trim() || null : v;
  }
  return corpo as CorpoDosAjustes;
}

// ─── As recusas ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Alguém mudou o que estava na tela: o que a pessoa vê já não é o de agora, e a tela lê de novo. */
export const PEDE_RELER: ReadonlySet<string> = new Set([
  'MUDOU', 'JA_RESPONDIDA', 'AINDA_NAO_E_DA_EMPRESA', 'SEM_PENDENCIA', 'ALGUEM_DEPENDE', 'CERTIDAO_NAO_ENCONTRADA', 'PENDENCIA_NAO_ENCONTRADA',
  'DEPENDENCIA_NAO_ENCONTRADA', 'ARQUIVO_NAO_ENCONTRADO', 'PUBLICACAO_NAO_ENCONTRADA', 'TAREFA_NAO_ENCONTRADA',
]);
