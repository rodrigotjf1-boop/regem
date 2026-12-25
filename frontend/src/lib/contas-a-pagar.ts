// AS CONTAS A PAGAR COM A CONFERÊNCIA de quem recebe (protótipo `mockups/regem-contas-a-pagar.html`, CB-1 a CB-15; servidor em
// `backend/src/modules/contas-a-pagar`). As regras puras da tela, sem React e sem rede: as listas dos filtros, os tons, os botões da
// gaveta, os textos prontos e os corpos que vão à porta — só os campos que ela lê.
//
// A situação, os motivos e as frases de cada conta saem do SERVIDOR: aqui não se decide de novo o que ele já decidiu. Conferidas
// contra a porta por `npm run check:contas-a-pagar`.

export type Tom = 'ok' | 'aviso' | 'critico' | 'info' | 'neutro';

// ─────────────────────────────── a lista ───────────────────────────────

/** Na ordem das situações da lista (a mesma dos filtros do servidor). */
export const SITUACOES = ['segurada', 'conferir', 'vencida', 'vencelogo', 'lancada', 'comprovante', 'paga'] as const;
export type Situacao = (typeof SITUACOES)[number];

export const TOM_DA_SITUACAO: Record<Situacao, Tom> = {
  segurada: 'critico', conferir: 'aviso', vencida: 'critico', vencelogo: 'aviso', lancada: 'neutro', comprovante: 'info', paga: 'ok',
};

export type TipoDoChip = 'corte' | 'corta' | 'fornecedor_novo' | 'extrato' | 'sem_comprovante';
export interface Chip { tipo: TipoDoChip; nome: string }
export const TOM_DO_CHIP: Record<TipoDoChip, Tom> = { corte: 'critico', corta: 'aviso', fornecedor_novo: 'info', extrato: 'ok', sem_comprovante: 'aviso' };

export interface Nomeado { id: string; nome: string }

export interface ContaNaLista {
  id: string;
  situacao: Situacao;
  rotulo: string;
  quem: string;
  descricao: string;
  lojaId: string | null;
  loja: string | null;
  valorCentavos: number | null;
  vencimento: string | null;
  pagaEm: string | null;
  quando: string | null;
  categoria: string;
  categoriaNome: string;
  origem: string;
  origemNome: string;
  chips: Chip[];
  suspeitas: string[];
}

export interface Extrato { ate: string | null; semExtrato: string[] }

export interface ListaDeContas {
  ligada: true;
  hoje: string;
  veValores: boolean;
  lojas: Nomeado[];
  categorias: Nomeado[];
  extrato: Extrato | null;
  filtros: { situacao: Situacao | 'todas'; nome: string; n: number }[];
  total: number;
  pagina: number;
  porPagina: number;
  itens: ContaNaLista[];
}
/** Desligada, a tela é a de sempre: é assim que ela sabe qual mostrar. */
export type RespostaDaLista = { ligada: false } | ListaDeContas;

/** Só o "sim" do servidor abre a tela nova: desligada, de outro formato ou sem a resposta esperada, fica a de sempre. */
export const estaLigada = (r: unknown): r is ListaDeContas =>
  !!r && typeof r === 'object' && (r as { ligada?: unknown }).ligada === true && Array.isArray((r as { itens?: unknown }).itens);

export interface PrimeiraAPagar { id: string; nome: string; valorCentavos: number | null; loja: string | null; vencimento: string; situacao: Situacao; porque: string }
export interface Primeiro { ate: string; frase: string; total: number; contas: PrimeiraAPagar[] }
/** `nome` e `categoria`: com o que "Enviar a conta" abre preenchida. */
export interface ContaQueFalta { id: string; lojaId: string; titulo: string; texto: string; dias: number; nome: string; categoria: string }

/** Os grupos do filtro de categoria. "Aluguel e seguro" é do presidente: o gerente nem os recebe na lista. */
export const GRUPOS_DA_CATEGORIA: readonly { v: string; rotulo: string }[] = [
  { v: 'fornecedor', rotulo: 'Fornecedor' },
  { v: 'consumo', rotulo: 'Luz, água, gás e internet' },
  { v: 'taxa', rotulo: 'Taxa' },
  { v: 'aluguel_e_seguro', rotulo: 'Aluguel e seguro' },
  { v: 'outra', rotulo: 'Outra' },
];
export const gruposDaCategoria = (categorias: readonly Nomeado[]) =>
  GRUPOS_DA_CATEGORIA.filter((g) => g.v !== 'aluguel_e_seguro' || categorias.some((c) => c.id === 'aluguel')).map((g) => ({ ...g }));

/** "O que cada situação quer dizer", o quadro no pé da lista. */
export const LEGENDA: readonly { nome: string; tom: Tom; texto: string }[] = [
  {
    nome: 'Segurada por suspeita',
    tom: 'critico',
    texto:
      'Quem recebe não confere: outro CNPJ, banco que o fornecedor nunca usou, Pix diferente do cadastro, ou cobrança de órgão pelo caminho errado. Ainda não é conta: só o presidente libera, com o PIN e o motivo.',
  },
  { nome: 'A conferir', tom: 'aviso', texto: 'Chegou e espera o seu "sim": conta mandada por outra pessoa, de fornecedor novo ou de órgão. Lançar pede o PIN.' },
  { nome: 'Vencida', tom: 'critico', texto: 'Lançada, passou do vencimento e não tem baixa.' },
  { nome: 'Vence logo', tom: 'aviso', texto: 'Lançada e vence em até 7 dias.' },
  { nome: 'Lançada', tom: 'neutro', texto: 'Está nas contas e vence depois de 7 dias.' },
  { nome: 'Esperando o comprovante', tom: 'info', texto: 'Alguém tocou "Já paguei". Falta a prova: o pagamento no extrato ou o seu PIN.' },
  { nome: 'Paga', tom: 'ok', texto: 'Baixa feita pelo extrato ou com o PIN, neste mês.' },
  { nome: 'Corta a loja', tom: 'aviso', texto: 'Luz, água, gás e internet: vão para o alto do "O que paga primeiro".' },
];

export const diaBr = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
export const diaCurto = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
export const emReais = (centavos: number): string => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** "Extrato em Banco e repasses até 22/12." É com ele que a baixa fecha. */
export function fraseDoExtrato(e: Extrato | null): string {
  if (!e) return '';
  if (!e.ate) return 'Não há extrato importado em Banco e repasses: a baixa fica com o PIN.';
  return `Extrato em Banco e repasses até ${diaCurto(e.ate)}.${e.semExtrato.length ? ` Sem extrato: ${e.semExtrato.join(', ')}.` : ''}`;
}

/** O que o gerente vê e o que é do presidente. */
export const fraseDoGerente = (lojas: readonly Nomeado[]): string =>
  `Você vê as contas ${lojas.length === 1 ? `da ${lojas[0].nome}` : 'das suas lojas'}, manda a foto e lança com o seu PIN de aprovação. Liberar a conta segurada, dar baixa e desfazer são do presidente. Aluguel e seguro não aparecem.`;

// ─────────────────────────────── a gaveta ───────────────────────────────

export type AcaoDaConta =
  | 'descartar' | 'liberar' | 'lancar' | 'desfazer_lancamento' | 'ja_paguei' | 'baixa_com_pin' | 'baixa_pelo_extrato' | 'desfazer_ja_paguei' | 'desfazer_baixa' | 'avisar_presidente';

export interface LinhaDeQuemRecebe { oQue: string; naCobranca: string | null; comoDeveSer: string; confere: string; rotulo: string; grave: boolean }
export interface Baixa { dia: string; valorCentavos: number | null; texto: string; comFoto: boolean }

export interface ContaAberta {
  id: string;
  versao: string;
  situacao: Situacao;
  rotulo: string;
  chips: Chip[];
  quem: string;
  descricao: string;
  lojaId: string | null;
  loja: string | null;
  veValores: boolean;
  valorCentavos: number | null;
  faltaCentavos: number | null;
  vencimento: string | null;
  quando: string | null;
  categoria: string;
  categoriaNome: string;
  recorrencia: string;
  corta: boolean;
  fornecedor: Nomeado | null;
  faixa: { tom: 'crit' | 'ouro' | 'ok' | 'info'; titulo: string; texto: string } | null;
  porQueSegurei: string[];
  quemRecebe: { coluna: string; linhas: LinhaDeQuemRecebe[]; dica: string | null } | null;
  codigo: { titulo: string; valor: string; linha: boolean; texto: string };
  corte: { avisoEm: string | null; recebidoEm: string | null; aPartirDe: string | null; ultimoDia: string | null } | null;
  pagamento: {
    jaPaguei: string | null;
    achado: { linhaId: string; descricao: string; dia: string; valorCentavos: number } | null;
    extratoAte: string | null;
    espera: string | null;
    baixas: Baixa[];
  };
  deOndeVeio: { texto: string; foto: string | null };
  oQueAconteceu: { texto: string; quem: string; quando: string; em: string }[];
  acoes: AcaoDaConta[];
  lancar: { cadastra: boolean; semValor: boolean } | null;
  liberar: { telefone: string | null; marca: string; temCadastro: boolean; semValor: boolean } | null;
  ehDeOrgao: boolean;
}

export const TOM_DA_FAIXA: Record<'crit' | 'ouro' | 'ok' | 'info', Tom> = { crit: 'critico', ouro: 'aviso', ok: 'ok', info: 'info' };

/** O selo de cada linha de "Quem recebe". O que segura a conta é vermelho; o que só pede uma olhada, amarelo. */
export function tomDaLinha(l: Pick<LinhaDeQuemRecebe, 'confere' | 'grave'>): Tom {
  if (l.grave) return 'critico';
  if (l.confere === 'confere' || l.confere === 'ja_usado') return 'ok';
  if (l.confere === 'novo') return 'info';
  return l.confere === 'outro' ? 'aviso' : 'neutro';
}

/** "Distribuidora Exemplo · Loja Centro · R$ 1.200,00": o alto da gaveta e dos diálogos. */
export const resumoDaConta = (c: Pick<ContaAberta, 'quem' | 'loja' | 'valorCentavos'>): string =>
  [c.quem, c.loja, c.valorCentavos != null ? emReais(c.valorCentavos) : null].filter(Boolean).join(' · ');
export const subtituloDaConta = (c: Pick<ContaAberta, 'descricao' | 'quem' | 'loja' | 'valorCentavos'>): string =>
  [c.descricao && c.descricao !== c.quem ? c.descricao : null, c.loja, c.valorCentavos != null ? emReais(c.valorCentavos) : null].filter(Boolean).join(' · ');

export interface BotaoDaConta { acao: AcaoDaConta | 'ligar'; rotulo: string; tom: 'principal' | 'normal' | 'perigo'; href?: string }

/** O telefone do cadastro como o aparelho disca. O 0800 vai como está: com o código do país ele não completa. */
export const paraDiscar = (telefone: string): string => {
  const n = telefone.replace(/\D/g, '');
  return `tel:${/^[1-9]\d{9,10}$/.test(n) ? `+55${n}` : n}`;
};

/**
 * Os botões do pé da gaveta, na ordem (o principal por último). Quais existem é o servidor que diz (`acoes`): o gerente só lança o que
 * é da loja dele e avisa o presidente. Nenhum botão paga: quem paga é a pessoa, no aplicativo do banco.
 */
export function botoesDaConta(c: Pick<ContaAberta, 'acoes' | 'situacao' | 'ehDeOrgao' | 'liberar' | 'lancar'>, presidente: boolean): BotaoDaConta[] {
  const tem = (a: AcaoDaConta) => c.acoes.includes(a);
  const golpe = c.situacao === 'segurada' && c.ehDeOrgao;
  const L: BotaoDaConta[] = [];
  if (tem('descartar') && !golpe) L.push({ acao: 'descartar', rotulo: 'Descartar', tom: 'normal' });
  if (tem('desfazer_lancamento')) L.push({ acao: 'desfazer_lancamento', rotulo: 'Desfazer o lançamento', tom: 'normal' });
  if (tem('desfazer_ja_paguei')) L.push({ acao: 'desfazer_ja_paguei', rotulo: 'Desfazer o "já paguei"', tom: 'normal' });
  if (tem('desfazer_baixa')) L.push({ acao: 'desfazer_baixa', rotulo: 'Desfazer a baixa', tom: 'normal' });
  if (tem('ja_paguei')) L.push({ acao: 'ja_paguei', rotulo: 'Já paguei', tom: 'normal' });
  if (tem('liberar') && c.liberar?.telefone) L.push({ acao: 'ligar', rotulo: `Ligar: ${c.liberar.telefone}`, tom: 'normal', href: paraDiscar(c.liberar.telefone) });
  if (tem('baixa_com_pin')) {
    const so = !tem('baixa_pelo_extrato') && c.situacao !== 'comprovante';
    L.push({ acao: 'baixa_com_pin', rotulo: so ? 'Dar baixa' : 'Dar baixa com o PIN', tom: tem('baixa_pelo_extrato') ? 'normal' : 'principal' });
  }
  if (tem('baixa_pelo_extrato')) L.push({ acao: 'baixa_pelo_extrato', rotulo: 'Dar baixa pelo extrato', tom: 'principal' });
  if (tem('lancar')) L.push({ acao: 'lancar', rotulo: c.lancar?.cadastra ? 'Cadastrar e lançar' : presidente ? 'Lançar' : 'Lançar com o PIN', tom: 'principal' });
  if (tem('liberar')) L.push({ acao: 'liberar', rotulo: 'Liberar e lançar', tom: golpe ? 'normal' : 'principal' });
  if (tem('descartar') && golpe) L.push({ acao: 'descartar', rotulo: 'Descartar: é golpe', tom: 'perigo' });
  if (tem('avisar_presidente')) L.push({ acao: 'avisar_presidente', rotulo: 'Avisar o presidente', tom: 'principal' });
  return L;
}

/** A conta mudou com o diálogo aberto: ele fecha, e a gaveta lê de novo. */
export const PEDE_RELER: ReadonlySet<string> = new Set([
  'CONTA_MUDOU', 'CONTA_FORA', 'CONTA_NAO_ENCONTRADA', 'CONTA_SEGURADA', 'LINHA_NAO_SERVE', 'LINHA_JA_USADA', 'BAIXA_JA_REGISTRADA', 'TEM_BAIXA', 'CONTAS_DESLIGADAS',
]);
/** A cobrança já está nas contas: em vez de só recusar, a tela abre a que existe. */
export const JA_EXISTE: ReadonlySet<string> = new Set(['CONTA_JA_CHEGOU', 'CONTA_JA_CADASTRADA']);

export const MOTIVOS_DO_DESCARTE: readonly { v: string; rotulo: string }[] = [
  { v: 'golpe', rotulo: 'É golpe' },
  { v: 'paga_por_outro_caminho', rotulo: 'Já foi paga por outro caminho' },
  { v: 'nao_e_desta_empresa', rotulo: 'Não é desta empresa' },
  { v: 'repetida', rotulo: 'Chegou repetida' },
];

export const MOTIVO_MINIMO = 10;
export const MOTIVO_MAXIMO = 255;

// ─────────────────────────────── enviar boleto e lançar à mão ───────────────────────────────

/** `boleto`: a foto e os números primeiro, e os números são obrigatórios. `mao`: a conta que não tem boleto. */
export type ModoDeLancar = 'boleto' | 'mao';

export const RECORRENCIAS: readonly { v: string; rotulo: string }[] = [
  { v: 'nenhuma', rotulo: 'Não repete' },
  { v: 'semanal', rotulo: 'Toda semana' },
  { v: 'quinzenal', rotulo: 'A cada 15 dias' },
  { v: 'mensal', rotulo: 'Todo mês' },
];

export interface FormularioDeLancar {
  descricao: string;
  /** Como o campo de moeda guarda: "1234.56". */
  valor: string;
  categoria: string;
  vencimento: string;
  recorrencia: string;
  fornecedorId: string;
  lojaId: string;
  foto: string;
  linha: string;
}
export const LANCAR_EM_BRANCO: FormularioDeLancar = { descricao: '', valor: '', categoria: '', vencimento: '', recorrencia: 'nenhuma', fornecedorId: '', lojaId: '', foto: '', linha: '' };

/** O que se cola do aplicativo do banco vem com pontos e espaços: ficam os números e o que os separa. */
export const limparLinha = (texto: string): string => texto.replace(/[^\d .-]/g, '').replace(/\s+/g, ' ').trimStart().slice(0, 80);
export const numerosDaLinha = (texto: string): string => texto.replace(/\D/g, '');
/** O boleto tem 47 números; a conta de luz, água, gás e telefone, 48; e o código de barras lido, 44. */
export function problemaDaLinha(texto: string): string | null {
  const n = numerosDaLinha(texto).length;
  if (!n || n === 44 || n === 47 || n === 48) return null;
  return n < 47 ? `São 47 números no boleto e 48 na conta de luz, água ou gás. Você digitou ${n}.` : `Sobraram números: o boleto tem 47, e a conta de luz, água ou gás, 48. Você digitou ${n}.`;
}

/** O que ainda falta para mandar, em ordem; null = pode mandar (o servidor confere tudo de novo). */
export function faltaParaLancar(f: FormularioDeLancar, modo: ModoDeLancar, pedeLoja: boolean): string | null {
  const linha = problemaDaLinha(f.linha);
  if (linha) return linha;
  if (modo === 'boleto' && !numerosDaLinha(f.linha)) return 'Digite os números do boleto ou da conta.';
  if (f.descricao.trim().length < 2) return 'Escreva o que é a conta.';
  if (!(Number(f.valor) > 0)) return 'Diga o valor.';
  if (!f.categoria) return 'Escolha a categoria.';
  return pedeLoja && !f.lojaId ? 'Escolha a loja.' : null;
}

/** O que acontece com o vencimento em branco: com os números, vale o do código; sem eles, ninguém avisa. */
export const dicaDoVencimento = (f: Pick<FormularioDeLancar, 'vencimento' | 'linha'>): string =>
  f.vencimento ? '' : numerosDaLinha(f.linha) ? 'Em branco, vale o que está nos números do boleto.' : 'Sem o vencimento, o Mister não tem quando avisar.';

/** O corpo do lançamento: só o que foi preenchido, e a linha só com os números. */
export function corpoDoLancar(f: FormularioDeLancar, chave: string, pin: string) {
  const linha = numerosDaLinha(f.linha);
  return {
    chave,
    descricao: f.descricao.trim(),
    valor: Math.round(Number(f.valor) * 100) / 100,
    categoria: f.categoria,
    pin,
    ...(f.vencimento ? { vencimento: f.vencimento } : {}),
    ...(f.recorrencia && f.recorrencia !== 'nenhuma' ? { recorrencia: f.recorrencia } : {}),
    ...(f.fornecedorId ? { fornecedorId: f.fornecedorId } : {}),
    ...(f.lojaId ? { lojaId: f.lojaId } : {}),
    ...(f.foto ? { fotoRef: f.foto } : {}),
    ...(linha ? { linhaDigitavel: linha } : {}),
  };
}

export interface SaidaDaConta { ok: true; id: string; situacao: Situacao | 'descartada' | 'desfeita' | 'fora'; tituloId: string | null; repetido?: boolean; juntou?: boolean; motivos?: string[] }

/** "Avisar o presidente": `avisado: false` = ele não recebe este aviso pelo Mister. A frase é a que a tela mostra. */
export interface RespostaDoPedido { avisado: boolean; frase: string }

/** O que dizer depois de mandar: a conta que não confere entrou segurada, e não é erro. */
export function depoisDeLancar(s: Pick<SaidaDaConta, 'situacao' | 'juntou'>): { tom: 'ok' | 'aviso'; texto: string } {
  if (s.situacao === 'segurada') return { tom: 'aviso', texto: 'Quem recebe não confere: a conta ficou segurada e ainda não entrou nas contas. Veja por quê.' };
  if (s.situacao === 'conferir') return { tom: 'aviso', texto: 'A conta ficou em "A conferir". Veja o que falta.' };
  return { tom: 'ok', texto: s.juntou ? 'Lançada. Era a conta que o recebimento já tinha criado: ficou uma só.' : 'Lançada. O Mister avisa perto do vencimento.' };
}

// ─────────────────────────────── "Quem cobra de verdade" ───────────────────────────────

export const CANAIS: readonly { v: string; rotulo: string }[] = [
  { v: 'boleto_papel', rotulo: 'Boleto em papel' },
  { v: 'boleto_portal', rotulo: 'Boleto no portal dele' },
  { v: 'debito_automatico', rotulo: 'Débito automático' },
  { v: 'boleto_email', rotulo: 'Boleto por e-mail' },
];

export interface FormularioDeQuemCobra { nome: string; banco: string; canal: string; nunca: string; comoSabe: string }
export const QUEM_COBRA_EM_BRANCO: FormularioDeQuemCobra = { nome: '', banco: '', canal: 'boleto_papel', nunca: '', comoSabe: '' };
export interface LinhaDeQuemCobra {
  id: string;
  nome: string;
  daDms: boolean;
  comoCobra: string;
  seguraSeVierPor: string[];
  fontes: { codigo: string; texto: string; url: string | null }[];
  deOnde: string;
  versao: string | null;
  formulario: { nome: string; banco: string; canal: string | null; nunca: string; comoSabe: string } | null;
}

export function faltaEmQuemCobra(f: FormularioDeQuemCobra): string | null {
  if (f.nome.trim().length < 3) return 'Diga quem cobra (3 letras ou mais).';
  if (f.banco && !/^(?!000)\d{3}$/.test(f.banco)) return 'O banco são os 3 primeiros números do boleto dele.';
  return f.canal ? null : 'Escolha por onde ele cobra.';
}
/** Em branco, o banco e os textos não vão: é assim que a porta os limpa. */
export function corpoDeQuemCobra(f: FormularioDeQuemCobra, pin: string, versao?: string | null) {
  return {
    nome: f.nome.trim(),
    canal: f.canal,
    pin,
    ...(f.banco ? { banco: f.banco } : {}),
    ...(f.nunca.trim() ? { nunca: f.nunca.trim() } : {}),
    ...(f.comoSabe.trim() ? { comoSabe: f.comoSabe.trim() } : {}),
    ...(versao ? { versao } : {}),
  };
}

// ─────────────────────────────── as contas de todo mês ───────────────────────────────

export interface ContaDeTodoMes { id: string; nome: string; empresa: string | null; lojaId: string; loja: string | null; dia: number | null; quando: string; corta: boolean; deFabrica: boolean }
export interface FormularioDeTodoMes { nome: string; lojaId: string; dia: string; corta: boolean }
export const TODO_MES_EM_BRANCO: FormularioDeTodoMes = { nome: '', lojaId: '', dia: '', corta: false };

export function faltaEmTodoMes(f: FormularioDeTodoMes, pedeLoja: boolean): string | null {
  if (f.nome.trim().length < 2) return 'Diga que conta é.';
  if (pedeLoja && !f.lojaId) return 'Escolha a loja.';
  const d = Number(f.dia);
  return f.dia && !(Number.isInteger(d) && d >= 1 && d <= 31) ? 'O dia vai de 1 a 31.' : null;
}
export const corpoDeTodoMes = (f: FormularioDeTodoMes) => ({
  nome: f.nome.trim(),
  corta: f.corta,
  ...(f.lojaId ? { lojaId: f.lojaId } : {}),
  ...(f.dia ? { dia: Number(f.dia) } : {}),
});

// ─────────────────────────────── como o fornecedor recebe ───────────────────────────────

export const TIPOS_DO_PIX: readonly { v: string; rotulo: string }[] = [
  { v: 'cnpj', rotulo: 'CNPJ' },
  { v: 'email', rotulo: 'E-mail' },
  { v: 'telefone', rotulo: 'Telefone' },
  { v: 'aleatoria', rotulo: 'Chave aleatória' },
  { v: 'nao_tem', rotulo: 'Não tem' },
];

export interface ComoRecebe {
  id: string;
  nome: string;
  versao: string;
  sobre: string;
  contato: { quemAtende: string | null; telefone: string | null; email: string | null };
  recebe: { cnpj: string | null; conta: string | null; contaDeAntes: string | null; pix: string | null; bancosDosBoletos: string | null; bancosVistos: string | null };
  mudouSemPin: { campo: string; texto: string }[];
  oQueMudou: { quando: string; quem: string | null; texto: string }[];
  acoes: ('mudar' | 'contato' | 'avisar_presidente')[];
  formulario: { cnpj: string; banco: string; agencia: string; conta: string | null; pixTipo: string; pix: string | null; marca: string } | null;
  /** A cobrança dele que está segurada: o id que abre a gaveta em Financeiro › Contas a pagar. Só para o presidente. */
  segurada: string | null;
  voltaram?: number;
  repetido?: boolean;
}

export interface FormularioDeRecebe { cnpj: string; banco: string; agencia: string; conta: string; pixTipo: string; pix: string; falouCom: string; liguei: boolean }
/** A conta e a chave nunca voltam inteiras para a tela: os campos abrem em branco, e em branco continuam as de antes. */
export const recebeDoServidor = (f: NonNullable<ComoRecebe['formulario']>): FormularioDeRecebe => ({
  cnpj: f.cnpj, banco: f.banco, agencia: f.agencia, conta: '', pixTipo: f.pixTipo, pix: '', falouCom: '', liguei: false,
});
/** Os tipos de chave em que não há o que digitar: não informada, não tem, e a que é o próprio CNPJ. */
export const semChaveParaDigitar = (pixTipo: string): boolean => ['', 'nao_tem', 'cnpj'].includes(pixTipo);
/** A conta de hoje serve só para o banco e a agência de hoje. */
export const pedeAContaNova = (f: Pick<FormularioDeRecebe, 'banco' | 'agencia' | 'conta'>, antes: NonNullable<ComoRecebe['formulario']>): boolean =>
  !!f.banco && !!antes.conta && !f.conta.trim() && (f.banco !== antes.banco || f.agencia.trim() !== antes.agencia);
export function faltaNoRecebe(f: FormularioDeRecebe, antes: NonNullable<ComoRecebe['formulario']>): string | null {
  if (f.banco && !/^(?!000)\d{3}$/.test(f.banco)) return 'O banco são 3 números.';
  if (!f.banco && (f.agencia.trim() || f.conta.trim())) return 'Falta o banco desta conta.';
  if (pedeAContaNova(f, antes)) return 'O banco ou a agência mudou: digite a conta nova, com o dígito.';
  if (f.pixTipo === 'cnpj' && !f.cnpj.trim()) return 'Para a chave Pix ser o CNPJ, preencha o CNPJ.';
  if (!semChaveParaDigitar(f.pixTipo) && !f.pix.trim() && !(f.pixTipo === antes.pixTipo && antes.pix)) return 'Digite a chave Pix do tipo escolhido.';
  if (!f.liguei) return 'Marque que você ligou antes de mudar.';
  return f.falouCom.trim().length < 3 ? 'Diga com quem você falou.' : null;
}
/** O que dizer depois de mudar. A repetição (a resposta da primeira não chegou) não sabe quantas contas voltaram. */
export function depoisDeMudarORecebe(r: Pick<ComoRecebe, 'voltaram' | 'repetido'>): string {
  if (r.repetido || r.voltaram === undefined) return 'As contas abertas que usavam os dados de antes voltaram para ser conferidas.';
  if (r.voltaram === 0) return 'Nenhuma conta aberta usava os dados de antes.';
  return r.voltaram === 1
    ? '1 conta aberta usava os dados de antes e voltou para ser conferida, em Financeiro › Contas a pagar.'
    : `${r.voltaram} contas abertas usavam os dados de antes e voltaram para ser conferidas, em Financeiro › Contas a pagar.`;
}
export function corpoDoRecebe(f: FormularioDeRecebe, versao: string, pin: string) {
  return {
    cnpj: f.cnpj.trim(),
    banco: f.banco,
    agencia: f.agencia.trim(),
    pixTipo: f.pixTipo,
    liguei: true as const,
    falouCom: f.falouCom.trim(),
    versao,
    pin,
    ...(f.conta.trim() ? { conta: f.conta.trim() } : {}),
    ...(f.pix.trim() && !semChaveParaDigitar(f.pixTipo) ? { pix: f.pix.trim() } : {}),
  };
}
