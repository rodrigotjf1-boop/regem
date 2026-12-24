import { cnpjComMascara, cnpjLimpo, cnpjValido, raizDoCnpj } from '../../common/cnpj';
import { documentoEscondido } from '../../common/documento-no-texto';
import { pixDoBeneficiario, reais } from '../../common/documento-por-foto';
import { cpfValido, telefoneValido } from '../../common/validadores-br';

// QUEM RECEBE? — a conferência ÚNICA de uma cobrança antes de ela virar conta a pagar (CB-2 do protótipo
// `mockups/regem-contas-a-pagar.html`; fase C1).
//
// O código de barras certo não prova quem recebe: o boleto falso também confere. O que se compara aqui é QUEM recebe — o CNPJ, o
// banco e a chave Pix — contra o jeito como aquele fornecedor sempre recebeu, contra a tabela "Quem cobra de verdade" e contra as
// contas de todo mês da loja. Todo caminho que lança (a foto, a tela, o recebimento e, depois, o arquivo do banco) passa por ESTA
// função; nenhum tem régua própria.
//
// Função pura: quem chama traz o que já sabe (`Conhecido`) e grava o resultado. O resultado sai em DADOS, não em texto: o texto é
// montado na leitura (`textoDoMotivo`), porque quem não vê valores recebe o motivo sem o valor. O CPF e a chave Pix saem daqui já
// mascarados — a máscara é o que se grava.

export const ORIGENS_DA_CONTA = ['foto', 'mensagem', 'email', 'dda', 'recebimento', 'compra', 'digitada', 'servidor_da_loja'] as const;
export type OrigemDaConta = (typeof ORIGENS_DA_CONTA)[number];

export type TipoDaCobranca = 'boleto' | 'arrecadacao' | 'pix' | 'sem_codigo';
export type TipoDaChavePix = 'cnpj' | 'cpf' | 'email' | 'telefone' | 'aleatoria';
/** Como o cadastro guarda o Pix do fornecedor. */
export const TIPOS_DO_PIX_NO_CADASTRO = ['cnpj', 'email', 'telefone', 'aleatoria', 'nao_tem'] as const;
export type PixNoCadastro = (typeof TIPOS_DO_PIX_NO_CADASTRO)[number];

/** Quantas contas entram na média, e o mínimo para a média dizer alguma coisa ([confirmar]: o dobro e o mínimo são propostas). */
export const CONTAS_DA_MEDIA = 6;
export const MINIMO_DA_MEDIA = 3;
export const VEZES_A_MEDIA = 2;

// ─────────────────────────────── a chave Pix e a conta do banco ───────────────────────────────

const ALEATORIA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A chave Pix lida de uma cobrança: que tipo é e como se compara. `null` = não é uma chave que se reconheça. */
export function lerChavePix(bruto: unknown): { tipo: TipoDaChavePix; chave: string } | null {
  const t = String(bruto ?? '').trim();
  if (!t) return null;
  if (ALEATORIA.test(t)) return { tipo: 'aleatoria', chave: t.toLowerCase() };
  if (t.includes('@')) return EMAIL.test(t) && t.length <= 77 ? { tipo: 'email', chave: t.toLowerCase() } : null;
  const cnpj = cnpjLimpo(t);
  if (cnpj.length === 14 && cnpjValido(cnpj)) return { tipo: 'cnpj', chave: cnpj };
  const d = t.replace(/\D/g, '');
  // No Pix, o telefone vem sempre com +55. Sem o +, 11 números que fecham como CPF são CPF.
  if (/^\+?55\d{10,11}$/.test(t.replace(/[\s().-]/g, '')) && telefoneValido(d.slice(2))) return { tipo: 'telefone', chave: `+${d}` };
  if (d.length === 11 && cpfValido(d)) return { tipo: 'cpf', chave: d };
  if (telefoneValido(d) && d.length === t.replace(/[\s().-]/g, '').length) return { tipo: 'telefone', chave: `+55${d}` };
  return null;
}

/** A chave do CADASTRO: a pessoa disse o tipo, e o valor tem de ser dele. O CNPJ é o do próprio fornecedor. */
export function chaveDoCadastro(tipo: PixNoCadastro, bruto: unknown): string | null {
  if (tipo === 'nao_tem') return null;
  const lida = lerChavePix(tipo === 'telefone' ? telefoneComPais(bruto) : bruto);
  return lida && lida.tipo === tipo ? lida.chave : null;
}

function telefoneComPais(bruto: unknown): string {
  const d = String(bruto ?? '').replace(/\D/g, '');
  return d.length >= 12 && d.startsWith('55') ? `+${d}` : `+55${d}`;
}

/** Como a chave aparece na tela, na trilha e na auditoria — nunca inteira. */
export function mascaraDoPix(tipo: TipoDaChavePix | PixNoCadastro | null, chave: string | null): string | null {
  if (!tipo || !chave) return null;
  if (tipo === 'cnpj' || tipo === 'cpf') return documentoEscondido(chave);
  if (tipo === 'email') return `${chave.slice(0, 1)}***@${chave.split('@')[1] ?? '***'}`;
  if (tipo === 'telefone') return `final ${chave.slice(-4)}`;
  if (tipo === 'aleatoria') return `final ${chave.slice(-4)}`;
  return null;
}

const NOME_DO_PIX: Record<TipoDaChavePix | 'nao_tem', string> = {
  cnpj: 'o CNPJ', cpf: 'um CPF', email: 'um e-mail', telefone: 'um telefone', aleatoria: 'uma chave aleatória', nao_tem: 'não recebe por Pix',
};

/** A conta do banco como se guarda: números, com o dígito depois do hífen ("0012345-6"; o dígito pode ser X). */
export function contaDoBanco(bruto: unknown): string | null {
  const t = String(bruto ?? '').toUpperCase().replace(/[\s.]/g, '');
  const m = /^(\d{1,12})-?([0-9X])$/.exec(t);
  return m && Number(m[1]) > 0 ? `${m[1]}-${m[2]}` : null;
}
export const agenciaDoBanco = (bruto: unknown): string | null => {
  const t = String(bruto ?? '').toUpperCase().replace(/\s/g, '');
  return /^\d{1,5}(-[0-9X])?$/.test(t) && Number(t.split('-')[0]) > 0 ? t : null;
};
/** "terminada em 45-6" */
export function mascaraDaConta(conta: string | null): string | null {
  const m = /^(\d+)-([0-9X])$/.exec(conta ?? '');
  return m ? `terminada em ${m[1].slice(-2)}-${m[2]}` : null;
}
export const bancoValido = (v: unknown): string | null => (/^\d{3}$/.test(String(v ?? '').trim()) && String(v).trim() !== '000' ? String(v).trim() : null);

// Só os bancos de nome certo, para o texto: o que não está aqui sai pelo número.
const NOME_DO_BANCO: Record<string, string> = {
  '001': 'Banco do Brasil', '033': 'Santander', '077': 'Inter', '104': 'Caixa', '237': 'Bradesco', '341': 'Itaú', '748': 'Sicredi', '756': 'Sicoob',
};
export const nomeDoBanco = (codigo: string | null | undefined): string | null => NOME_DO_BANCO[codigo ?? ''] ?? null;

/** Quem é a empresa num código de arrecadação (layout FEBRABAN): posições 16 a 19; no segmento 6, os 8 primeiros do CNPJ. */
export function codigoDaEmpresa(codigoDeBarras: string | null | undefined): string | null {
  const c = String(codigoDeBarras ?? '');
  if (!/^8\d{43}$/.test(c)) return null;
  return c[1] === '6' ? c.slice(15, 23) : c.slice(15, 19);
}

/** O nome para comparar: sem acento, minúsculo, só letras e números. */
export function normalizarNome(v: unknown): string {
  return String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
const temOTermo = (texto: string, termo: string): boolean => {
  const t = normalizarNome(termo);
  return !!t && ` ${texto} `.includes(` ${t} `);
};

// ─────────────────────────────── o que chegou × o que se sabe ───────────────────────────────

export interface CobrancaParaConferir {
  origem: OrigemDaConta;
  tipo: TipoDaCobranca;
  /** Os 3 primeiros números do boleto do banco. */
  banco: string | null;
  /** O código de barras inteiro (44), quando tem. */
  codigoDeBarras: string | null;
  /** Quem recebe, como está escrito na cobrança. */
  nome: string | null;
  /** O CNPJ ou o CPF de quem recebe, como foi lido (com ou sem pontuação). */
  documento: string | null;
  /** O Pix da cobrança: a chave (nula no Pix de cobrança, que só tem endereço) e o nome de quem recebe por ele. */
  pix: { chave: string | null; nome: string | null } | null;
  valorCentavos: number | null;
}

/** O que se sabe de quem já recebeu desta empresa: o fornecedor do cadastro, ou a conta de todo mês. */
interface QuemJaRecebeu {
  nome: string;
  cnpj: string | null;
  /** Os bancos dos boletos PAGOS dele, e quantos foram. */
  bancosUsados: string[];
  boletosPagos: number;
  /** Os valores das últimas contas dele, da mais nova para a mais antiga. */
  ultimos: number[];
}
export interface FornecedorConhecido extends QuemJaRecebeu {
  /** `conta` = a cobrança não diz de quem é, mas é o valor de uma conta aberta dele, vinda do recebimento. */
  achadoPor: 'cnpj' | 'nome' | 'escolhido' | 'conta';
  /** O CNPJ que está hoje no cadastro, quando não é o que vale (mudou por outro caminho, sem o PIN). */
  cnpjSemPin: string | null;
  /** O banco dele no cadastro ("Como ele recebe") e o de antes da última troca com o PIN. */
  banco: string | null;
  bancoDeAntes: string | null;
  pixTipo: PixNoCadastro | null;
  pix: string | null;
}
export interface TodoMesConhecido extends QuemJaRecebeu {
  codigoDaEmpresa: string | null;
  /** Quantas contas dela já chegaram (com nenhuma, não há com o que comparar). */
  chegadas: number;
}

export const CANAIS_DA_COBRANCA = ['boleto_papel', 'boleto_portal', 'debito_automatico', 'boleto_email'] as const;
export type CanalDaCobranca = (typeof CANAIS_DA_COBRANCA)[number];
export const CAMINHOS_QUE_NAO_USA = ['mensagem', 'telefone', 'email', 'pix', 'correio'] as const;
export type CaminhoQueNaoUsa = (typeof CAMINHOS_QUE_NAO_USA)[number];

/** Uma linha de "Quem cobra de verdade". */
export interface QuemCobraConhecido {
  id: string;
  nome: string;
  comoCobra: string | null;
  banco: string | null;
  canal: CanalDaCobranca | null;
  nuncaPor: CaminhoQueNaoUsa[];
  acabouEm: string | null;
}

export interface Conhecido {
  fornecedor: FornecedorConhecido | null;
  quemCobra: QuemCobraConhecido[];
  todoMes: TodoMesConhecido | null;
  /** Os valores das últimas cobranças de quem está em "Quem cobra de verdade" (quando não é fornecedor nem conta de todo mês). */
  ultimosDeQuemCobra: number[];
  /** O dia em que esta mesma cobrança foi descartada como golpe. */
  golpeEm: string | null;
}

// ─────────────────────────────── o resultado ───────────────────────────────

export type Motivo =
  | { tipo: 'ja_foi_golpe'; em: string }
  | { tipo: 'cnpj_diferente'; recebe: string; recebeNome: string | null; pessoaFisica: boolean; de: string; semPin: boolean }
  | { tipo: 'codigo_diferente'; de: string }
  | { tipo: 'banco_nunca_usado'; banco: string; de: string; boletos: number; usados: string[] }
  | { tipo: 'pix_diferente'; pixTipo: TipoDaChavePix; mascara: string | null; de: string; cadastro: PixNoCadastro | null }
  | { tipo: 'nunca_por_aqui'; de: string; caminho: CaminhoQueNaoUsa; nuncaPor: CaminhoQueNaoUsa[] }
  | { tipo: 'pix_pessoa_fisica' }
  | { tipo: 'banco_de_quem_cobra'; de: string; banco: string; comeca: string }
  | { tipo: 'outro_canal'; de: string; canal: CanalDaCobranca | null; banco: string | null; veio: 'pix' | 'mensagem' | 'email' | 'boleto' }
  | { tipo: 'nao_existe_mais'; de: string; desde: string }
  | { tipo: 'valor_acima'; de: string; valorCentavos: number; mediaCentavos: number; contas: number };
export type TipoDoMotivo = Motivo['tipo'];

export type Confere = 'confere' | 'outro' | 'diferente' | 'ja_usado' | 'nunca_usado' | 'novo' | 'sem_comparacao' | 'acima';
export interface LinhaDaComparacao {
  oQue: 'quem' | 'cnpj' | 'banco' | 'codigo' | 'pix' | 'forma' | 'por_onde' | 'valor';
  naCobranca: string | null;
  comoDeveSer: string | null;
  confere: Confere;
  /** Só na linha do valor: os números, para quem vê valores. */
  valorCentavos?: number | null;
  mediaCentavos?: number | null;
  contas?: number;
}

export type Porque =
  | 'cnpj_ilegivel' | 'filial' | 'banco_de_antes' | 'pix_em_outro_nome' | 'pix_sem_cadastro' | 'nao_vem_pelo_correio'
  | 'quem_cobra' | 'fornecedor_novo' | 'pelo_valor' | 'pelo_nome' | 'cadastro_sem_cnpj' | 'sem_historico' | 'sem_codigo'
  | 'conta_de_consumo' | 'conta_nova'
  // Os quatro que quem chama decide (a conferência bateu, e ainda assim falta alguém dizer "sim").
  | 'pede_pin' | 'sem_pin' | 'mudou_na_loja' | 'cadastro_mudou';

export interface ResultadoDaConferencia {
  /** `segurar` = alguma coisa não confere; `conferir` = nada errado, mas falta o "sim" de uma pessoa; `bateu` = tudo igual ao cadastro. */
  veredito: 'segurar' | 'conferir' | 'bateu';
  porque: Porque | null;
  motivos: Motivo[];
  comparacao: LinhaDaComparacao[];
}

// A ordem em que os alertas importam: o primeiro é o que a tela diz.
const ORDEM_DO_PORQUE: readonly Porque[] = [
  'cnpj_ilegivel', 'filial', 'banco_de_antes', 'pix_em_outro_nome', 'pix_sem_cadastro', 'nao_vem_pelo_correio', 'fornecedor_novo',
  'pelo_valor', 'pelo_nome', 'cadastro_sem_cnpj', 'quem_cobra', 'conta_nova', 'conta_de_consumo', 'sem_codigo', 'sem_historico',
];

/** O valor passou do dobro da média das últimas contas de quem cobra? `null` = não passou, ou não há contas bastantes para dizer. */
export function valorAcimaDoDobro(valorCentavos: number | null, ultimos: readonly number[]): { mediaCentavos: number; contas: number } | null {
  const u = ultimos.filter((v) => Number.isInteger(v) && v > 0).slice(0, CONTAS_DA_MEDIA);
  if (valorCentavos == null || u.length < MINIMO_DA_MEDIA) return null;
  const soma = u.reduce((a, b) => a + b, 0);
  // Em inteiros, sem dividir antes: a média de 3 contas quase nunca é um centavo redondo.
  return valorCentavos * u.length > VEZES_A_MEDIA * soma ? { mediaCentavos: Math.round(soma / u.length), contas: u.length } : null;
}

/** As linhas de "Quem cobra de verdade" que servem para esta cobrança: o nome aparece como palavra inteira, e a cidade é a da loja. */
export function quemCobraQueServe<T extends { termos: readonly string[]; uf: string | null; codigoMunicipio: number | null; municipio: string | null }>(
  linhas: readonly T[], textos: readonly (string | null | undefined)[], lugar: { uf: string; codigoMunicipio: number | null; municipio: string | null } | null,
): T[] {
  // Cada texto separado do outro: um termo nunca casa com o fim de um e o começo do outro.
  const texto = textos.map(normalizarNome).filter(Boolean).join(' | ');
  if (!texto) return [];
  return linhas.filter((l) => {
    // Sem a cidade da loja, a regra vale: a dúvida pesa para o lado de conferir.
    if (l.codigoMunicipio != null && lugar) {
      const mesma = lugar.codigoMunicipio != null ? lugar.codigoMunicipio === l.codigoMunicipio : lugar.uf === l.uf && normalizarNome(lugar.municipio) === normalizarNome(l.municipio);
      if (!mesma) return false;
    }
    return l.termos.some((t) => temOTermo(texto, t));
  });
}

const CAMINHO_DA_ORIGEM: Partial<Record<OrigemDaConta, CaminhoQueNaoUsa>> = { mensagem: 'mensagem', email: 'email' };
const POR_ONDE_CHEGOU: Record<OrigemDaConta, string> = {
  foto: 'Foto na conversa', mensagem: 'Mensagem no WhatsApp', email: 'E-mail', dda: 'Arquivo do banco', recebimento: 'Recebimento', compra: 'Pedido de compra',
  digitada: 'Lançada à mão', servidor_da_loja: 'Lançada na loja',
};
const PALAVRA_DO_CAMINHO: Record<CaminhoQueNaoUsa, string> = { mensagem: 'mensagem', telefone: 'telefone', email: 'e-mail', pix: 'Pix', correio: 'correio' };
const PALAVRA_DO_CANAL: Record<CanalDaCobranca, string> = {
  boleto_papel: 'boleto em papel', boleto_portal: 'boleto no portal dele', debito_automatico: 'débito automático', boleto_email: 'boleto por e-mail',
};

/** "mensagem, telefone nem e-mail" */
function enumerar(L: readonly string[], ultimo: string): string {
  return L.length < 2 ? (L[0] ?? '') : `${L.slice(0, -1).join(', ')} ${ultimo} ${L[L.length - 1]}`;
}

// O CPF como fica guardado (a conferência de novo, na hora de lançar, só tem a máscara: a pessoa continua sendo uma pessoa).
const CPF_ESCONDIDO = /^\*{3}\.\d{3}\.\d{3}-\*{2}$/;

/** Quem recebe por esta cobrança: um CNPJ, uma pessoa (CPF), um número que não fecha, ou nada. */
export function documentoLido(bruto: string | null | undefined): { cnpj: string | null; cpf: string | null; ilegivel: boolean } {
  if (CPF_ESCONDIDO.test(String(bruto ?? '').trim())) return { cnpj: null, cpf: String(bruto).trim(), ilegivel: false };
  const c = cnpjLimpo(bruto);
  if (!c) return { cnpj: null, cpf: null, ilegivel: false };
  if (cnpjValido(c)) return { cnpj: c, cpf: null, ilegivel: false };
  if (cpfValido(c)) return { cnpj: null, cpf: c, ilegivel: false };
  return { cnpj: null, cpf: null, ilegivel: true };
}

/** A conferência. Ver o alto do arquivo. */
export function conferirQuemRecebe(c: CobrancaParaConferir, k: Conhecido): ResultadoDaConferencia {
  const motivos: Motivo[] = [];
  const comparacao: LinhaDaComparacao[] = [];
  const alertas = new Set<Porque>();
  const doc = documentoLido(c.documento);
  const pix = c.pix ? { ...c.pix, lida: lerChavePix(c.pix.chave) } : null;
  // Quem recebe é uma pessoa? O CPF do documento, ou a chave Pix que é um CPF.
  const pessoa = !!doc.cpf || pix?.lida?.tipo === 'cpf';

  if (k.golpeEm) motivos.push({ tipo: 'ja_foi_golpe', em: k.golpeEm });

  const quem: QuemJaRecebeu | null = k.fornecedor ?? k.todoMes;
  if (k.fornecedor) conferirComOFornecedor(k.fornecedor);
  else if (k.todoMes) conferirComAContaDeTodoMes(k.todoMes);
  for (const q of k.quemCobra) conferirComQuemCobra(q);
  if (!quem && !k.quemCobra.length) {
    alertas.add('fornecedor_novo');
    if (c.nome) comparacao.push({ oQue: 'quem', naCobranca: c.nome, comoDeveSer: null, confere: 'novo' });
    if (doc.cnpj || doc.cpf) comparacao.push({ oQue: 'cnpj', naCobranca: documentoNaTela(doc), comoDeveSer: null, confere: 'novo' });
    if (c.banco) comparacao.push({ oQue: 'banco', naCobranca: c.banco, comoDeveSer: null, confere: 'novo' });
    if (pix?.lida) comparacao.push({ oQue: 'pix', naCobranca: pixNaTela(pix.lida), comoDeveSer: null, confere: 'novo' });
  }
  if (doc.ilegivel) alertas.add('cnpj_ilegivel');
  if (c.tipo === 'sem_codigo') alertas.add('sem_codigo');

  // O valor contra as últimas contas de quem cobra.
  const nomeDaMedia = quem?.nome ?? k.quemCobra[0]?.nome ?? null;
  const ultimos = quem ? quem.ultimos : k.ultimosDeQuemCobra;
  const acima = nomeDaMedia ? valorAcimaDoDobro(c.valorCentavos, ultimos) : null;
  if (acima && nomeDaMedia) {
    motivos.push({ tipo: 'valor_acima', de: nomeDaMedia, valorCentavos: c.valorCentavos as number, ...acima });
    comparacao.push({ oQue: 'valor', naCobranca: null, comoDeveSer: null, confere: 'acima', valorCentavos: c.valorCentavos, ...acima });
  }

  // A conta que nasce da mercadoria conferida, ou a digitada com o fornecedor escolhido, não traz a cobrança: só o valor se compara.
  const semCobranca = c.origem === 'recebimento' || c.origem === 'compra';
  if (semCobranca) for (const a of [...alertas]) if (a !== 'fornecedor_novo') alertas.delete(a);

  if (motivos.length) return { veredito: 'segurar', porque: null, motivos, comparacao };
  const porque = ORDEM_DO_PORQUE.find((p) => alertas.has(p)) ?? null;
  return { veredito: porque ? 'conferir' : 'bateu', porque, motivos, comparacao };

  // ── o fornecedor do cadastro ──
  function conferirComOFornecedor(f: FornecedorConhecido): void {
    const deveSer = f.cnpj ? cnpjComMascara(f.cnpj) : null;
    if (doc.cpf || (doc.cnpj && f.cnpj && doc.cnpj !== f.cnpj)) {
      const filial = !!doc.cnpj && raizDoCnpj(doc.cnpj) === raizDoCnpj(f.cnpj);
      const semPin = !!doc.cnpj && !!f.cnpjSemPin && doc.cnpj === f.cnpjSemPin;
      if (filial && !semPin) {
        // A mesma empresa (os 8 primeiros são iguais), outro estabelecimento: não é golpe, mas não é o que está no cadastro.
        alertas.add('filial');
        comparacao.push({ oQue: 'quem', naCobranca: c.nome, comoDeveSer: f.nome, confere: 'confere' });
        comparacao.push({ oQue: 'cnpj', naCobranca: documentoNaTela(doc), comoDeveSer: deveSer, confere: 'outro' });
      } else {
        motivos.push({ tipo: 'cnpj_diferente', recebe: documentoNaTela(doc) as string, recebeNome: c.nome, pessoaFisica: !!doc.cpf, de: f.nome, semPin });
        comparacao.push({ oQue: 'quem', naCobranca: c.nome, comoDeveSer: f.nome, confere: 'outro' });
        comparacao.push({ oQue: 'cnpj', naCobranca: documentoNaTela(doc), comoDeveSer: deveSer, confere: 'diferente' });
      }
    } else if (doc.cnpj && f.cnpj) {
      comparacao.push({ oQue: 'quem', naCobranca: c.nome, comoDeveSer: f.nome, confere: 'confere' });
      comparacao.push({ oQue: 'cnpj', naCobranca: documentoNaTela(doc), comoDeveSer: deveSer, confere: 'confere' });
    } else if (doc.cnpj) {
      alertas.add('cadastro_sem_cnpj');
      comparacao.push({ oQue: 'quem', naCobranca: c.nome, comoDeveSer: f.nome, confere: f.achadoPor === 'conta' ? 'outro' : 'confere' });
      comparacao.push({ oQue: 'cnpj', naCobranca: documentoNaTela(doc), comoDeveSer: null, confere: 'sem_comparacao' });
    } else {
      // A cobrança não diz o CNPJ de quem recebe. Achado pelo VALOR de uma conta aberta dele, ninguém comparou quem recebe — com ou sem
      // um nome escrito, e mesmo com o banco certo: nunca "bateu". Achado pelo nome, o nome igual também não prova quem é.
      if (f.achadoPor === 'conta') alertas.add('pelo_valor');
      else if (c.nome && f.achadoPor !== 'escolhido') alertas.add('pelo_nome');
      if (c.nome) comparacao.push({ oQue: 'quem', naCobranca: c.nome, comoDeveSer: f.nome, confere: f.achadoPor === 'conta' ? 'outro' : 'confere' });
    }
    conferirOBanco(f, f.banco, f.bancoDeAntes);
    conferirOPix(f);
  }

  // ── o banco do boleto: um que ele já usou, ou o do cadastro ──
  function conferirOBanco(f: QuemJaRecebeu, doCadastro: string | null, deAntes: string | null): void {
    if (c.tipo !== 'boleto' || !c.banco) return;
    const usados = [...new Set(f.bancosUsados)].sort();
    const deve = [
      usados.length ? `${enumerar(usados, 'ou')} (${f.boletosPagos === 1 ? 'do 1 boleto pago' : `dos ${f.boletosPagos} boletos pagos`})` : null,
      doCadastro && !usados.includes(doCadastro) ? `${doCadastro} (do cadastro)` : null,
    ].filter(Boolean).join(' ou ') || null;
    if (c.banco === doCadastro || (usados.includes(c.banco) && c.banco !== deAntes)) {
      comparacao.push({ oQue: 'banco', naCobranca: c.banco, comoDeveSer: deve, confere: 'ja_usado' });
    } else if (c.banco === deAntes) {
      // O banco dele mudou com o PIN: o boleto do banco de antes pode ser antigo, e por isso só pede uma olhada.
      alertas.add('banco_de_antes');
      comparacao.push({ oQue: 'banco', naCobranca: c.banco, comoDeveSer: deve, confere: 'outro' });
    } else if (usados.length || doCadastro) {
      motivos.push({ tipo: 'banco_nunca_usado', banco: c.banco, de: f.nome, boletos: f.boletosPagos, usados: usados.length ? usados : [doCadastro as string] });
      comparacao.push({ oQue: 'banco', naCobranca: c.banco, comoDeveSer: deve, confere: 'nunca_usado' });
    } else {
      alertas.add('sem_historico');
      comparacao.push({ oQue: 'banco', naCobranca: c.banco, comoDeveSer: null, confere: 'novo' });
    }
  }

  // ── a chave Pix ──
  function conferirOPix(f: FornecedorConhecido): void {
    if (!pix) return;
    const cadastro = f.pixTipo;
    const deveSer = cadastro === 'nao_tem' ? 'Não tem' : cadastro ? [NOME_DO_PIX[cadastro], cadastro === 'cnpj' ? null : mascaraDoPix(cadastro, f.pix)].filter(Boolean).join(', ') : null;
    const doNome = pix.nome ? pixDoBeneficiario({ nome: pix.nome, chave: null }, `${f.nome} ${c.nome ?? ''}`, null) : false;
    if (!pix.lida) {
      // O Pix de cobrança não traz a chave: sobra o nome de quem recebe, que é o que o banco mostra.
      if (cadastro === 'nao_tem') {
        motivos.push({ tipo: 'pix_diferente', pixTipo: 'aleatoria', mascara: null, de: f.nome, cadastro });
        comparacao.push({ oQue: 'pix', naCobranca: pix.nome, comoDeveSer: deveSer, confere: 'diferente' });
        return;
      }
      if (!doNome) alertas.add('pix_em_outro_nome');
      comparacao.push({ oQue: 'pix', naCobranca: pix.nome, comoDeveSer: deveSer ?? f.nome, confere: doNome ? 'confere' : 'outro' });
      return;
    }
    const { tipo, chave } = pix.lida;
    const naCobranca = pixNaTela(pix.lida);
    const diferente = () => {
      motivos.push({ tipo: 'pix_diferente', pixTipo: tipo, mascara: mascaraDoPix(tipo, chave), de: f.nome, cadastro });
      comparacao.push({ oQue: 'pix', naCobranca, comoDeveSer: deveSer, confere: 'diferente' });
    };
    if (cadastro === 'nao_tem') return diferente();
    // A chave que é o próprio CNPJ dele só pode estar na conta dele.
    if (tipo === 'cnpj' && f.cnpj && chave === f.cnpj) { comparacao.push({ oQue: 'pix', naCobranca, comoDeveSer: deveSer ?? 'O CNPJ', confere: 'confere' }); return; }
    if (cadastro && f.pix) {
      if (chave === f.pix) { comparacao.push({ oQue: 'pix', naCobranca, comoDeveSer: deveSer, confere: 'confere' }); return; }
      return diferente();
    }
    // Sem o Pix no cadastro: o CPF e o CNPJ de outro dizem que não é dele.
    if (tipo === 'cpf' || (tipo === 'cnpj' && f.cnpj && raizDoCnpj(chave) !== raizDoCnpj(f.cnpj))) return diferente();
    const daRaizDele = tipo === 'cnpj' && !!f.cnpj;
    alertas.add(daRaizDele ? 'filial' : 'pix_sem_cadastro');
    // As outras chaves não dizem de quem são, e sobra o nome escrito no Pix: em nome de outro, o conselho nunca é "ponha esta chave no cadastro".
    const deOutro = !daRaizDele && !!pix.nome && !doNome;
    if (deOutro) alertas.add('pix_em_outro_nome');
    comparacao.push(deOutro
      ? { oQue: 'pix', naCobranca: `${naCobranca}, em nome de ${pix.nome}`, comoDeveSer: f.nome, confere: 'outro' }
      : { oQue: 'pix', naCobranca, comoDeveSer: null, confere: 'sem_comparacao' });
  }

  // ── luz, água, gás e internet: contra as contas dela que já chegaram ──
  function conferirComAContaDeTodoMes(m: TodoMesConhecido): void {
    alertas.add(m.chegadas ? 'conta_de_consumo' : 'conta_nova');
    const codigo = codigoDaEmpresa(c.codigoDeBarras);
    if (doc.cpf || (doc.cnpj && m.cnpj && raizDoCnpj(doc.cnpj) !== raizDoCnpj(m.cnpj))) {
      motivos.push({ tipo: 'cnpj_diferente', recebe: documentoNaTela(doc) as string, recebeNome: c.nome, pessoaFisica: !!doc.cpf, de: m.nome, semPin: false });
      comparacao.push({ oQue: 'quem', naCobranca: c.nome, comoDeveSer: m.nome, confere: 'outro' });
      comparacao.push({ oQue: 'cnpj', naCobranca: documentoNaTela(doc), comoDeveSer: m.cnpj ? cnpjComMascara(m.cnpj) : null, confere: 'diferente' });
    } else {
      const igual = !!doc.cnpj && !!m.cnpj;
      comparacao.push({ oQue: 'quem', naCobranca: c.nome, comoDeveSer: m.chegadas ? `${m.nome} (conta de todo mês)` : null, confere: m.chegadas ? 'confere' : 'novo' });
      if (doc.cnpj) comparacao.push({ oQue: 'cnpj', naCobranca: documentoNaTela(doc), comoDeveSer: m.cnpj ? cnpjComMascara(m.cnpj) : null, confere: igual ? 'confere' : 'novo' });
      // Sem o CNPJ na conta, o código de barras ainda diz de que empresa ela é.
      if (codigo && m.codigoDaEmpresa) {
        const mesmo = codigo === m.codigoDaEmpresa;
        if (!mesmo && !igual) motivos.push({ tipo: 'codigo_diferente', de: m.nome });
        comparacao.push({ oQue: 'codigo', naCobranca: codigo, comoDeveSer: m.codigoDaEmpresa, confere: mesmo ? 'confere' : igual ? 'outro' : 'diferente' });
      }
    }
    conferirOBanco(m, null, null);
    if (pix?.lida?.tipo === 'cpf') {
      motivos.push({ tipo: 'pix_pessoa_fisica' });
      comparacao.push({ oQue: 'pix', naCobranca: pixNaTela(pix.lida), comoDeveSer: null, confere: 'diferente' });
    }
  }

  // ── "Quem cobra de verdade" ──
  function conferirComQuemCobra(q: QuemCobraConhecido): void {
    if (!quem) alertas.add('quem_cobra');
    if (q.acabouEm) {
      motivos.push({ tipo: 'nao_existe_mais', de: q.nome, desde: q.acabouEm });
      comparacao.push({ oQue: 'forma', naCobranca: formaDaCobranca(c.tipo), comoDeveSer: 'Não existe mais', confere: 'diferente' });
      return;
    }
    // Sem o código, sem o Pix e sem ter vindo de fora, não há cobrança para comparar (a conta digitada, a do recebimento).
    const caminho = CAMINHO_DA_ORIGEM[c.origem];
    if (caminho && q.nuncaPor.includes(caminho)) {
      motivos.push({ tipo: 'nunca_por_aqui', de: q.nome, caminho, nuncaPor: q.nuncaPor });
      comparacao.push({ oQue: 'por_onde', naCobranca: POR_ONDE_CHEGOU[c.origem], comoDeveSer: `Nunca por ${enumerar(q.nuncaPor.map((x) => PALAVRA_DO_CAMINHO[x]), 'ou')}`, confere: 'diferente' });
    }
    if (c.tipo === 'pix') {
      if (q.nuncaPor.includes('pix') || q.banco || q.canal) {
        motivos.push({ tipo: 'outro_canal', de: q.nome, canal: q.canal, banco: q.banco, veio: 'pix' });
        comparacao.push({ oQue: 'forma', naCobranca: 'Pix', comoDeveSer: q.comoCobra ?? (q.canal ? maiuscula(PALAVRA_DO_CANAL[q.canal]) : 'Boleto'), confere: 'diferente' });
      }
      if (pessoa) {
        motivos.push({ tipo: 'pix_pessoa_fisica' });
        comparacao.push({ oQue: 'quem', naCobranca: 'Uma pessoa física, por Pix', comoDeveSer: q.nome, confere: 'diferente' });
      }
      return;
    }
    if (c.tipo === 'boleto' || c.tipo === 'arrecadacao') {
      if (q.banco) {
        const comeca = String(c.codigoDeBarras ?? c.banco ?? '').slice(0, 3);
        const certo = c.tipo === 'boleto' && c.banco === q.banco;
        if (!certo) motivos.push({ tipo: 'banco_de_quem_cobra', de: q.nome, banco: q.banco, comeca });
        comparacao.push({ oQue: 'banco', naCobranca: comeca || null, comoDeveSer: bancoComNome(q.banco), confere: certo ? 'confere' : 'diferente' });
      }
      if (doc.cpf && !quem) {
        motivos.push({ tipo: 'cnpj_diferente', recebe: documentoNaTela(doc) as string, recebeNome: c.nome, pessoaFisica: true, de: q.nome, semPin: false });
        comparacao.push({ oQue: 'cnpj', naCobranca: documentoNaTela(doc), comoDeveSer: q.nome, confere: 'diferente' });
      }
      // O boleto com um Pix junto, de quem nunca cobra por Pix: é o Pix que foi posto por cima.
      if (pix && q.nuncaPor.includes('pix')) {
        motivos.push({ tipo: 'outro_canal', de: q.nome, canal: q.canal, banco: q.banco, veio: 'pix' });
        comparacao.push({ oQue: 'pix', naCobranca: pix.lida ? pixNaTela(pix.lida) : pix.nome, comoDeveSer: 'Nunca por Pix', confere: 'diferente' });
      }
    }
    if (q.canal && c.origem !== 'dda' && !semACobranca(c)) {
      // Pela foto não se sabe se o papel veio pelo correio ou foi impresso: só o que chegou por mensagem ou e-mail diz o caminho.
      const veio = c.origem === 'mensagem' ? 'mensagem' : c.origem === 'email' && q.canal !== 'boleto_email' ? 'email' : q.canal === 'debito_automatico' ? 'boleto' : null;
      if (veio) motivos.push({ tipo: 'outro_canal', de: q.nome, canal: q.canal, banco: null, veio });
      comparacao.push({ oQue: 'por_onde', naCobranca: POR_ONDE_CHEGOU[c.origem], comoDeveSer: maiuscula(PALAVRA_DO_CANAL[q.canal]), confere: veio ? 'diferente' : 'confere' });
    }
    if (q.nuncaPor.includes('correio') && c.origem === 'foto' && c.tipo !== 'sem_codigo') {
      // A foto é de um papel, e o papel pode ter sido impresso do site: não dá para dizer que é falso, dá para avisar.
      alertas.add('nao_vem_pelo_correio');
      comparacao.push({ oQue: 'por_onde', naCobranca: 'Boleto em papel', comoDeveSer: 'Não vem pelo correio', confere: 'sem_comparacao' });
    }
  }
}

const semACobranca = (c: CobrancaParaConferir): boolean => c.tipo === 'sem_codigo' && (c.origem === 'digitada' || c.origem === 'servidor_da_loja' || c.origem === 'recebimento' || c.origem === 'compra');
/** O CPF nunca aparece inteiro — nem aqui, nem no que se grava. */
export const cpfEscondido = (cpf: string): string => (CPF_ESCONDIDO.test(cpf) ? cpf : documentoEscondido(cpf));
const documentoNaTela = (d: { cnpj: string | null; cpf: string | null }): string | null => (d.cnpj ? cnpjComMascara(d.cnpj) : d.cpf ? `CPF ${cpfEscondido(d.cpf)}` : null);
const pixNaTela = (p: { tipo: TipoDaChavePix; chave: string }): string => `${maiuscula(NOME_DO_PIX[p.tipo])}, ${mascaraDoPix(p.tipo, p.chave)}`;
const formaDaCobranca = (t: TipoDaCobranca): string => ({ boleto: 'Boleto', arrecadacao: 'Conta ou guia', pix: 'Pix', sem_codigo: 'Sem código' })[t];
const maiuscula = (s: string): string => s.slice(0, 1).toUpperCase() + s.slice(1);
const bancoComNome = (b: string): string => (nomeDoBanco(b) ? `${b}, o ${nomeDoBanco(b)}` : b);
const diaBr = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

// ─────────────────────────────── o texto, montado na leitura ───────────────────────────────

/** O rótulo curto da suspeita (a lista e os avisos). */
export const ROTULO_DO_MOTIVO: Record<TipoDoMotivo, string> = {
  ja_foi_golpe: 'Já descartada como golpe',
  cnpj_diferente: 'Outro CNPJ recebe',
  codigo_diferente: 'Outra empresa cobra',
  banco_nunca_usado: 'Banco nunca usado',
  pix_diferente: 'Pix diferente',
  nunca_por_aqui: 'Caminho errado',
  pix_pessoa_fisica: 'Pix para pessoa física',
  banco_de_quem_cobra: 'Banco errado',
  outro_canal: 'Caminho errado',
  nao_existe_mais: 'Cobrança que não existe mais',
  valor_acima: 'Valor acima do normal',
};

/** O motivo escrito para a pessoa. Quem não vê valores recebe o motivo sem o valor. */
export function textoDoMotivo(m: Motivo, veValores: boolean): string {
  switch (m.tipo) {
    case 'ja_foi_golpe':
      return `Esta mesma cobrança já foi descartada como golpe em ${diaBr(m.em)}.`;
    case 'cnpj_diferente':
      if (m.pessoaFisica) return `Quem recebe é uma pessoa física (${m.recebe})${m.recebeNome ? `, "${m.recebeNome}"` : ''}, e não ${m.de}.`;
      if (m.semPin) return `O CNPJ ${m.recebe} é o que está hoje no cadastro de ${m.de}, mas ele mudou sem o PIN de aprovação. O que vale é o de antes.`;
      return `Quem recebe é outro CNPJ: ${m.recebe}${m.recebeNome ? `, de "${m.recebeNome}"` : ''}, e não o de ${m.de}.`;
    case 'codigo_diferente':
      return `O código de barras é de outra empresa, e não de ${m.de}, que sempre mandou esta conta.`;
    case 'banco_nunca_usado':
      return m.boletos
        ? `O banco ${m.banco} nunca apareceu ${m.boletos === 1 ? 'no boleto pago' : `nos ${m.boletos} boletos pagos`} de ${m.de}, que ${m.boletos === 1 ? 'veio' : 'vieram'} do ${enumerar(m.usados.map((b, i) => (i ? `do ${b}` : b)), 'e')}.`
        : `O banco ${m.banco} não é o do cadastro de ${m.de}, que é o ${enumerar(m.usados, 'e')}.`;
    case 'pix_diferente':
      if (m.cadastro === 'nao_tem') return `O cadastro diz que ${m.de} não recebe por Pix, e esta cobrança pede um Pix.`;
      if (m.pixTipo === 'cpf') return `O Pix vai para uma pessoa física (CPF ${m.mascara}), e não para ${m.de}.`;
      return m.cadastro
        ? `O Pix vai para ${NOME_DO_PIX[m.pixTipo]} (${m.mascara}) que não é a chave do cadastro de ${m.de}.`
        : `O Pix vai para ${NOME_DO_PIX[m.pixTipo]} (${m.mascara}) que não é de ${m.de}.`;
    case 'nunca_por_aqui':
      return `${m.de} avisa que não cobra por ${enumerar(m.nuncaPor.map((x) => PALAVRA_DO_CAMINHO[x]), 'nem')}. Esta chegou por ${PALAVRA_DO_CAMINHO[m.caminho]}.`;
    case 'pix_pessoa_fisica':
      return 'Não é boleto: pede um Pix para uma pessoa física.';
    case 'banco_de_quem_cobra':
      return `O boleto de ${m.de} é sempre do ${nomeDoBanco(m.banco) ?? `banco ${m.banco}`}, e o código começa com ${m.banco}. Este começa com ${m.comeca}.`;
    case 'outro_canal': {
      const como = m.canal ? PALAVRA_DO_CANAL[m.canal] : m.banco ? `boleto do ${nomeDoBanco(m.banco) ?? `banco ${m.banco}`}` : 'boleto';
      const veio = { pix: 'pede um Pix', mensagem: 'chegou por mensagem', email: 'chegou por e-mail', boleto: 'é um boleto para pagar' }[m.veio];
      return `${m.de} cobra por ${como}, e esta ${veio}.`;
    }
    case 'nao_existe_mais':
      return `${m.de} acabou em ${diaBr(m.desde)}: esta cobrança não é de verdade.`;
    case 'valor_acima':
      return veValores
        ? `R$ ${reais(m.valorCentavos)} é mais que o dobro da média das últimas ${m.contas} contas de ${m.de}, que é R$ ${reais(m.mediaCentavos)}.`
        : `O valor é mais que o dobro da média das últimas ${m.contas} contas de ${m.de}.`;
  }
}

export const ROTULO_DA_COMPARACAO: Record<LinhaDaComparacao['oQue'], string> = {
  quem: 'Quem recebe', cnpj: 'CNPJ', banco: 'Banco', codigo: 'Empresa no código', pix: 'Chave Pix', forma: 'Forma de cobrar', por_onde: 'Por onde chegou', valor: 'Valor',
};
export const ROTULO_DO_CONFERE: Record<Confere, string> = {
  confere: 'Confere', outro: 'Outro', diferente: 'Diferente', ja_usado: 'Já usado', nunca_usado: 'Nunca usado', novo: 'Fornecedor novo', sem_comparacao: 'Sem comparação', acima: 'Acima do normal',
};

/** A linha da tabela "Quem recebe" para a tela. A do valor só leva os números para quem vê valores. */
export function linhaNaTela(l: LinhaDaComparacao, veValores: boolean) {
  const valor = l.oQue === 'valor';
  return {
    oQue: ROTULO_DA_COMPARACAO[l.oQue],
    naCobranca: valor ? (veValores && l.valorCentavos != null ? `R$ ${reais(l.valorCentavos)}` : null) : l.naCobranca,
    comoDeveSer: valor ? (veValores && l.mediaCentavos != null ? `até o dobro de R$ ${reais(l.mediaCentavos)}` : `até o dobro da média das últimas ${l.contas ?? CONTAS_DA_MEDIA}`) : l.comoDeveSer,
    confere: l.confere,
    rotulo: ROTULO_DO_CONFERE[l.confere],
    grave: ['diferente', 'nunca_usado', 'acima'].includes(l.confere) || (l.confere === 'outro' && l.oQue === 'quem'),
  };
}

/** A faixa da gaveta de uma conta a conferir: o que o Regem viu e o que falta. */
export const FAIXA_DO_PORQUE: Record<Porque, { titulo: string; texto: string }> = {
  cnpj_ilegivel: { titulo: 'Não li direito o CNPJ de quem recebe', texto: 'Os dígitos não fecham. Confira no papel antes de lançar.' },
  filial: { titulo: 'É a mesma empresa, em outro CNPJ', texto: 'O começo do CNPJ é o do cadastro, e o fim é de outro estabelecimento dela. Confira com o fornecedor.' },
  banco_de_antes: { titulo: 'O banco é o de antes', texto: 'Este fornecedor mudou de banco no cadastro. Se o boleto é antigo, ele ainda pode valer: confirme com o fornecedor.' },
  pix_em_outro_nome: { titulo: 'O Pix está em outro nome', texto: 'O nome de quem recebe pelo Pix não é o do fornecedor. Pague pelo código de barras, ou confirme com ele.' },
  pix_sem_cadastro: { titulo: 'Não há Pix no cadastro para comparar', texto: 'Preencha a chave Pix em Cadastros › Fornecedores › Como ele recebe, e a próxima já é conferida.' },
  nao_vem_pelo_correio: { titulo: 'Se veio pelo correio, não é de verdade', texto: 'Esta cobrança não é mandada pelo correio. Confira no site da prefeitura antes de lançar.' },
  quem_cobra: { titulo: 'Bate com o jeito certo de cobrar', texto: 'Quem cobra não é fornecedor do cadastro, por isso o Regem pergunta antes de lançar.' },
  fornecedor_novo: { titulo: 'Fornecedor novo', texto: 'Não está no cadastro. Lançar cadastra o nome e o CNPJ; como ele recebe fica para você preencher em Cadastros › Fornecedores.' },
  pelo_valor: { titulo: 'Achei o fornecedor só pelo valor', texto: 'A cobrança não traz o CNPJ de quem recebe. O valor é o de uma conta aberta dele, e isso não prova quem é.' },
  pelo_nome: { titulo: 'Achei o fornecedor só pelo nome', texto: 'A cobrança não traz o CNPJ de quem recebe, e o nome igual não prova quem é.' },
  cadastro_sem_cnpj: { titulo: 'O cadastro não tem o CNPJ dele', texto: 'Não há com o que comparar. Preencha em Cadastros › Fornecedores › Como ele recebe.' },
  sem_historico: { titulo: 'O CNPJ confere, e o banco ainda não apareceu', texto: 'Nenhum boleto deste fornecedor foi pago pelo Regem. Depois do primeiro, o banco dele também é conferido.' },
  sem_codigo: { titulo: 'Não há código para conferir', texto: 'Sem o código de barras, o valor e quem recebe só saíram do que está escrito. Confira antes de lançar.' },
  conta_de_consumo: { titulo: 'Confere com as contas de todo mês', texto: 'É da mesma empresa que manda esta conta todo mês. Lançar pede o PIN de aprovação.' },
  conta_nova: { titulo: 'É a primeira conta desta empresa', texto: 'Não há outra para comparar. A partir desta, o Regem confere as próximas.' },
  pede_pin: { titulo: 'Quem recebe confere com o cadastro', texto: 'Lançar pede o PIN de aprovação.' },
  sem_pin: { titulo: 'Foi lançada na loja, sem o PIN', texto: 'A conta entrou pelo computador da loja. Confira quem recebe e confirme com o PIN de aprovação.' },
  mudou_na_loja: { titulo: 'O valor mudou na loja, sem o PIN', texto: 'A conta já estava lançada com outro valor. Confira com quem cobra e confirme com o PIN de aprovação.' },
  cadastro_mudou: { titulo: 'O cadastro do fornecedor mudou', texto: 'Esta conta foi conferida com os dados de antes. Confira de novo antes de lançar.' },
};
