// O REGEM NA IA DO DONO, do lado da tela (`GET /ia-do-dono`, fase VI3, mig 655; protótipo `mockups/regem-ia-do-dono.html`): os nomes, as frases e as
// contas que a tela faz com o que o servidor já decidiu. O `npm run check:ia-do-dono` executa este arquivo e compara as listas com as do servidor.
import { diaDaSemana, somarDias } from './dia-especial';
import type { PinDaPagina } from './mister-link';

export type Ia = 'claude' | 'chatgpt';
export const IAS: readonly Ia[] = ['claude', 'chatgpt'];
export const NOME_DA_IA: Readonly<Record<Ia, string>> = { claude: 'Claude', chatgpt: 'ChatGPT' };

export type Assunto = 'vendas' | 'pedidos' | 'estoque' | 'contas';
export const ASSUNTOS: readonly Assunto[] = ['vendas', 'pedidos', 'estoque', 'contas'];
export const PODE: Readonly<Record<Assunto, { nome: string; oQue: string }>> = {
  vendas: { nome: 'Vendas', oQue: 'Por dia, loja e canal. Só os seus canais' },
  pedidos: { nome: 'Pedidos', oQue: 'Quantos, a que horas e o que mais saiu' },
  estoque: { nome: 'Estoque', oQue: 'Saldo, mínimo e o que está acabando' },
  contas: { nome: 'Contas a pagar', oQue: 'Valor, vencimento e situação' },
};
/** Os que o diálogo traz marcados: contas a pagar só entra quando a pessoa marca. */
export const ASSUNTOS_DE_INICIO: readonly Assunto[] = ['vendas', 'pedidos', 'estoque'];
export const NUNCA: readonly string[] = [
  'Nome, telefone e endereço de cliente.',
  'Salário e dado da equipe.',
  'O que outra pessoa escreveu: observação, avaliação, e-mail.',
  'A venda do iFood. O termo dele não deixa.',
  'O que veio do Google.',
  'Senha, PIN e chave.',
];
export const VALE_DIAS = [30, 90, 180] as const;
export const LIMITES_POR_HORA = [30, 60, 120] as const;

export type Momento = { dia: string; hora: string };
export type SituacaoDaLigacao = 'parada' | 'vencendo' | 'ligada' | 'vencida' | 'sem_acesso';
export type LigacaoNaTela = {
  id: string;
  ia: Ia;
  eu: boolean;
  dono: string;
  onde: string;
  assuntos: Assunto[];
  /** O que a pessoa dela vê no Regem: a IA nunca vê mais do que isso. */
  podeVer: Assunto[];
  situacao: SituacaoDaLigacao;
  desde: string;
  ate: string;
  valeDias: number;
  limiteHora: number;
  ligadaPor: { eu: boolean; nome: string };
  entrou: boolean;
  parou: (Momento & { por: 'limite' | 'codigo'; consultas: number | null; limite: number | null }) | null;
  semana: { consultas: number; recusadas: number; ultima: Momento | null };
  versao: number;
};
export type AjusteDaIa = { valeDias: number; limiteHora: number; venda99: boolean; versao: number };
export type PessoaParaLigar = { id: string; nome: string; eu: boolean; onde: string; assuntos: Assunto[] };
export type PedidoDeLigacao = { id: string; ia: Ia; pessoaId: string; nome: string; loja: string; em: Momento };
export type QuadroDoPresidente = {
  presidente: true;
  hoje: string;
  ajuste: AjusteDaIa;
  pessoas: PessoaParaLigar[];
  ligacoes: LigacaoNaTela[];
  pedidos: PedidoDeLigacao[];
  pin: PinDaPagina;
};
export type QuadroDoGerente = { presidente: false; loja: string | null; pedidas: Ia[] };
/** `fechada`: a porta responde "não existe", e a tela diz que esta parte ainda não abriu. */
export type Porta = { fechada: true } | QuadroDoPresidente | QuadroDoGerente;
export const estaFechada = (p: Porta): p is { fechada: true } => 'fechada' in p;

type Tom = 'ok' | 'aviso' | 'critico' | 'info' | 'neutro';
export const SITUACOES_DAS_LIGACOES: readonly { id: SituacaoDaLigacao; aba: string; chip: string; tom: Tom }[] = [
  { id: 'parada', aba: 'Paradas', chip: 'Parada', tom: 'critico' },
  { id: 'vencendo', aba: 'Vencem logo', chip: 'Vence logo', tom: 'aviso' },
  { id: 'ligada', aba: 'Ligadas', chip: 'Ligada', tom: 'ok' },
  { id: 'vencida', aba: 'Vencidas', chip: 'Vencida', tom: 'neutro' },
  { id: 'sem_acesso', aba: 'Sem acesso', chip: 'Sem acesso', tom: 'neutro' },
];
export const situacaoDaLigacao = (id: SituacaoDaLigacao) => SITUACOES_DAS_LIGACOES.find((s) => s.id === id)!;

// ── as datas, como a pessoa lê ──

const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
/** 17/08/2027 */
export const dataInteira = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`;
/** 17/08 */
export const diaEMes = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
/** "segunda, 16/08" */
export const comASemana = (dia: string): string => `${SEMANA[diaDaSemana(dia)]}, ${diaEMes(dia)}`;
/** "Hoje, às 08:12", ou "Domingo, 15/08, às 03:12". */
export const quando = (m: Momento, hoje: string): string => `${m.dia === hoje ? 'Hoje' : maiuscula(comASemana(m.dia))}, às ${m.hora}`;
/** "hoje, às 03:12", ou "no domingo, 15/08, às 03:12". */
const nesseDia = (m: Momento, hoje: string): string =>
  m.dia === hoje ? `hoje, às ${m.hora}` : `${[0, 6].includes(diaDaSemana(m.dia)) ? 'no' : 'na'} ${comASemana(m.dia)}, às ${m.hora}`;

export const diasAte = (ate: string, hoje: string): number => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${hoje}T12:00:00Z`)) / 86_400_000);
const contar = (n: number, um: string, varios: string): string => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;
export const consultas = (n: number): string => contar(n, 'consulta', 'consultas');
/** O último dia de quem renova: soma ao fim de antes; a que já venceu conta de hoje. A mesma conta do servidor. */
export const ateDepoisDeRenovar = (ate: string, valeDias: number, hoje: string): string => somarDias(ate < hoje ? hoje : ate, valeDias);

// ── as ligações ──

const primeiroNome = (nome: string): string => nome.trim().split(/\s+/)[0] ?? '';
type Dela = { ia: Ia; eu: boolean; dono: string };
/** "Seu Claude", ou "Claude de Marina". */
export const deQuem = (l: Dela): string => (l.eu ? `Seu ${NOME_DA_IA[l.ia]}` : `${NOME_DA_IA[l.ia]} de ${primeiroNome(l.dono) || 'outra pessoa'}`);
/** Embaixo do nome da IA, na lista. */
export const donoDela = (l: Dela): string => (l.eu ? 'Seu' : `De ${l.dono || 'outra pessoa'}`);
/** "Vendas, pedidos e estoque". */
export function oQueVe(assuntos: readonly Assunto[]): string {
  const nomes = ASSUNTOS.filter((a) => assuntos.includes(a)).map((a) => PODE[a].nome.toLowerCase());
  if (!nomes.length) return 'Nada';
  return maiuscula(nomes.length === 1 ? nomes[0] : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`);
}
/** No diálogo de ligar: "Minha: as duas lojas", "De Marina: só a Loja Norte". */
export const rotuloDaPessoa = (p: PessoaParaLigar): string => `${p.eu ? 'Minha' : `De ${p.nome}`}: ${minuscula(p.onde)}`;

/** "Vence hoje", "Vence em 7 dias". */
export function venceEm(ate: string, hoje: string): string {
  const n = diasAte(ate, hoje);
  return n <= 0 ? 'Vence hoje' : `Vence em ${contar(n, 'dia', 'dias')}`;
}

const quantasForam = (p: NonNullable<LigacaoNaTela['parou']>): string => (p.consultas === null ? 'consultas demais em uma hora' : `${consultas(p.consultas)} em uma hora`);

/** As que esperam a pessoa, no alto da tela. */
export function oQuePede(l: LigacaoNaTela, hoje: string): { texto: string; acao: 'ver' | 'renovar' } | null {
  if (l.situacao === 'parada' && l.parou)
    return { acao: 'ver', texto: l.parou.por === 'codigo' ? `Parei ${nesseDia(l.parou, hoje)}: um código de entrada foi usado duas vezes.` : `Parei ${nesseDia(l.parou, hoje)}: ${quantasForam(l.parou)}.` };
  if (l.situacao === 'vencendo') return { acao: 'renovar', texto: `${venceEm(l.ate, hoje)}, ${comASemana(l.ate)}.` };
  return null;
}

/** A faixa do alto da gaveta. */
export function topoDaLigacao(l: LigacaoNaTela, hoje: string): { tom: Tom; titulo: string; texto: string } {
  switch (l.situacao) {
    case 'parada':
      return {
        tom: 'critico',
        titulo: 'Parei esta ligação',
        texto: !l.parou
          ? 'Ela não lê mais nada.'
          : l.parou.por === 'codigo'
            ? `${quando(l.parou, hoje)}: um código de entrada foi usado duas vezes. Pode haver outra pessoa com ele.`
            : `${quando(l.parou, hoje)}: ${quantasForam(l.parou)}. O limite ${l.parou.limite === null ? 'foi passado' : `era ${l.parou.limite}`}.`,
      };
    case 'vencendo':
      return { tom: 'aviso', titulo: venceEm(l.ate, hoje), texto: `Depois de ${diaEMes(l.ate)}, ela não lê mais nada.` };
    case 'vencida':
      return { tom: 'info', titulo: 'Vencida', texto: `Valia até ${dataInteira(l.ate)}. Desde então, ela não lê mais nada.` };
    case 'sem_acesso':
      return { tom: 'info', titulo: 'Sem acesso', texto: `${l.eu ? 'Você' : l.dono || 'A pessoa'} não vê mais no Regem o que esta ligação lia. Ela não lê mais nada.` };
    default:
      return { tom: 'ok', titulo: 'Ligada', texto: `Vale até ${dataInteira(l.ate)}.` };
  }
}

/** Por que uma ligação para: o que a pessoa confere antes de religar. */
export const oQuePodeSer = (por: 'limite' | 'codigo'): readonly string[] =>
  por === 'codigo'
    ? ['A sua IA tentou entrar duas vezes ao mesmo tempo.', 'Alguém copiou o código de entrada.']
    : ['Uma pergunta que fez a IA buscar dia por dia.', 'Uma tarefa agendada na sua IA.', 'Alguém usando a sua conta.'];

// ── "O que ela leu" ──

export type SituacaoDaConsulta = 'ok' | 'parte' | 'nao' | 'parada' | 'falhou';
export type MotivoDoNao = 'cliente' | 'mudar' | 'loja' | 'texto' | 'assunto' | 'nao_existe' | 'pedido' | 'periodo' | 'acesso';
export type DeFora = 'ifood' | 'food99' | 'outros' | 'quem' | 'equipe' | 'presidente';
export type ConsultaNaTela = Dela & {
  id: string;
  ligacaoId: string;
  loja: string | null;
  /** A ligação ainda está na lista? A que foi desligada não abre mais. */
  naLista: boolean;
  assunto: Assunto | 'outro';
  titulo: string;
  situacao: SituacaoDaConsulta;
  motivo: MotivoDoNao | null;
  em: Momento;
  saiu: [string, string][];
  linhas: number;
  fora: DeFora[];
  quantas: number | null;
  limite: number | null;
};
export type ConsultasDaTela = {
  semana: { consultas: number; paradas: number; por: Record<SituacaoDaConsulta, number> };
  contagem: Record<SituacaoDaConsulta, number>;
  total: number;
  pagina: number;
  porPagina: number;
  ligacoes: (Dela & { id: string })[];
  itens: ConsultaNaTela[];
};
export type FiltroDasConsultas = { situacao: SituacaoDaConsulta | ''; ligacao: string; busca: string; pagina: number };

export const SITUACOES_DAS_CONSULTAS: readonly { id: SituacaoDaConsulta; aba: string; chip: string; tom: Tom }[] = [
  { id: 'ok', aba: 'Respondidas', chip: 'Respondida', tom: 'ok' },
  { id: 'parte', aba: 'Uma parte de fora', chip: 'Uma parte ficou de fora', tom: 'info' },
  { id: 'nao', aba: 'Não respondi', chip: 'Não respondi', tom: 'aviso' },
  { id: 'parada', aba: 'Paradas', chip: 'Parei aqui', tom: 'critico' },
  { id: 'falhou', aba: 'Não terminaram', chip: 'Não terminou', tom: 'neutro' },
];
export const situacaoDaConsulta = (id: SituacaoDaConsulta) => SITUACOES_DAS_CONSULTAS.find((s) => s.id === id)!;
export const NOME_DO_ASSUNTO: Readonly<Record<Assunto | 'outro', string>> = { vendas: 'Vendas', pedidos: 'Pedidos', estoque: 'Estoque', contas: 'Contas a pagar', outro: 'Outro assunto' };

/** O que houve, e onde a pessoa vê aquilo no Regem. `{loja}` é a loja da ligação. */
export const NAO: Readonly<Record<MotivoDoNao, readonly [string, string]>> = {
  cliente: ['Dado de cliente não sai', 'Você vê em Delivery › Clientes.'],
  mudar: ['Ela só consulta', 'Mudar, pagar e aprovar é só na tela do Regem.'],
  loja: ['A ligação é só da {loja}', 'Ela não vê a outra loja.'],
  texto: ['Texto de outra pessoa não sai', 'Você lê em Delivery › Avaliações.'],
  assunto: ['Este assunto não está liberado para ela', 'Você muda em "O que ela pode ver", na ligação.'],
  nao_existe: ['Ela pediu o que não existe', 'Ela lê só vendas, pedidos, estoque e contas a pagar.'],
  pedido: ['Ela pediu de um jeito que eu não aceito', 'Nada foi lido.'],
  periodo: ['O período é grande demais', 'Ela lê até 31 dias de cada vez.'],
  acesso: ['O acesso não vale mais', 'Nada foi lido.'],
};
export const FORA: Readonly<Record<DeFora, string>> = {
  ifood: 'A venda do iFood',
  food99: 'A venda da 99',
  outros: 'A venda de outro aplicativo',
  quem: 'O nome de quem recebe',
  equipe: 'O pagamento da equipe',
  presidente: 'Aluguel, seguro e imposto',
};
/** "A venda do iFood e a venda da 99". */
export function oQueFicouDeFora(fora: readonly DeFora[]): string {
  const nomes = fora.map((f, i) => (i ? minuscula(FORA[f]) : FORA[f]));
  return nomes.length < 2 ? (nomes[0] ?? '') : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`;
}
/** Vendas que saíram sem um canal: o total inteiro está nos Relatórios. */
export const faltaUmCanal = (c: Pick<ConsultaNaTela, 'assunto' | 'fora'>): boolean => c.assunto === 'vendas' && c.fora.some((f) => f === 'ifood' || f === 'food99' || f === 'outros');

export function topoDaConsulta(c: ConsultaNaTela): { tom: Tom; titulo: string; texto: string } {
  switch (c.situacao) {
    case 'nao': {
      const [titulo, texto] = NAO[c.motivo ?? 'pedido'];
      return { tom: 'aviso', titulo: titulo.replace('{loja}', c.loja ?? 'loja dela'), texto };
    }
    case 'parada':
      return {
        tom: 'critico',
        titulo: 'Parei a ligação aqui',
        texto: c.quantas === null ? 'Foram consultas demais em uma hora.' : `${consultas(c.quantas)} em uma hora.${c.limite === null ? '' : ` O limite era ${c.limite}.`}`,
      };
    case 'parte':
      return { tom: 'info', titulo: 'Uma parte ficou de fora', texto: `${oQueFicouDeFora(c.fora)}. A resposta avisou.` };
    case 'falhou':
      return { tom: 'neutro', titulo: 'Não terminou', texto: 'O Regem não conseguiu responder. Nada saiu.' };
    default:
      return { tom: 'ok', titulo: 'Respondida', texto: `${contar(c.linhas, 'linha', 'linhas')} do Regem.` };
  }
}

/** "9 consultas, e uma ligação parada" */
export function resumoDaSemana(s: ConsultasDaTela['semana']): string {
  const paradas = s.paradas ? `, e ${s.paradas === 1 ? 'uma ligação parada' : contar(s.paradas, 'ligação parada', 'ligações paradas')}` : '';
  return s.consultas ? `${consultas(s.consultas)}${paradas}:` : `Nenhuma consulta${paradas}.`;
}

/** Só o que a porta lê, e o vazio não vai (V158). */
export function consultaDasConsultas(f: FiltroDasConsultas): string {
  const q = new URLSearchParams();
  if (f.situacao) q.set('situacao', f.situacao);
  if (f.ligacao) q.set('ligacao', f.ligacao);
  if (f.busca.trim()) q.set('busca', f.busca.trim().slice(0, 100));
  if (f.pagina > 1) q.set('pagina', String(f.pagina));
  const t = q.toString();
  return t ? `?${t}` : '';
}

// ── a página de autorizar ──

/** Os parâmetros que a IA manda no endereço, e que voltam ao servidor inteiros. Nada além deles sai da página. */
export const CAMPOS_DO_PEDIDO = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'resource', 'scope', 'state'] as const;
export type PedidoDaIa = Partial<Record<(typeof CAMPOS_DO_PEDIDO)[number], string | string[]>>;
/** O parâmetro repetido vai como lista: o servidor o recusa, em vez de a tela escolher um. */
export function pedidoDoEndereco(busca: string): PedidoDaIa {
  const q = new URLSearchParams(busca);
  const p: PedidoDaIa = {};
  for (const k of CAMPOS_DO_PEDIDO) {
    const v = q.getAll(k);
    if (v.length) p[k] = v.length === 1 ? v[0] : v;
  }
  return p;
}
export type AutorizacaoNaTela = { ia: Ia; nome: string; volta: string; assuntos: Assunto[]; onde: string; ate: string };

// ── o que o servidor responde quando a tela está velha: lê de novo, em vez de deixar a pessoa repetir ──

export const PEDE_RELER: ReadonlySet<string> = new Set([
  'VERSAO_DE_ANTES', 'LIGACAO_DESLIGADA', 'LIGACAO_NAO_ENCONTRADA', 'LIGACAO_PARADA', 'NAO_ESTA_PARADA', 'AINDA_NAO_VENCE', 'ID_JA_USADO', 'PEDIDO_FECHADO', 'PEDIDO_NAO_ENCONTRADO', 'NAO_EXISTE',
]);
