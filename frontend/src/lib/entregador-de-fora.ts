// ENTREGADOR DE FORA, QUANDO FALTA O DA CASA (protótipo `mockups/regem-entregador-de-fora.html`, EF-1 a EF-13; mig 656, só nuvem, desligado de
// fábrica): o que a porta `/entregador-de-fora` devolve e as frases de Delivery › "Quem leva?", Entregadores › "De fora", Relatórios de entrega ›
// "De fora" e Configurações › "Entregador de fora". Quem chega a tempo, a situação de cada pedido e de cada corrida, o teto e as recusas são do
// servidor (V74): aqui só se lê e se diz. O `npm run check:entregador-de-fora` compara os dois lados.
import { comMaiuscula, diaComSemana, diaInteiro, emLista, emReais, type Tom } from './conciliacao';

// ─── O que a porta devolve ───────────────────────────────────────────────────

/** Na ordem dos filtros. A da lista é a do servidor: primeiro o que pede uma pessoa. */
export const SITUACOES_DO_PEDIDO = ['fora', 'sem_preco', 'teto', 'tarde', 'nao_sei', 'espera', 'chamada', 'casa'] as const;
export type SituacaoDoPedido = (typeof SITUACOES_DO_PEDIDO)[number];
export const SITUACOES_DA_CORRIDA = ['a_conferir', 'procurando', 'vindo', 'rua', 'voltou', 'ninguem', 'entregue', 'cancelada', 'recusada'] as const;
export type SituacaoDaCorrida = (typeof SITUACOES_DA_CORRIDA)[number];

export type RespostaDoServico = 'nao_conferido' | 'pronto' | 'sem_servico' | 'nao_respondeu';
export type IdDoServico = 'ifood' | 'lalamove';
export type Servico = { id: IdDoServico; nome: string; ligado: boolean; resposta: RespostaDoServico; motivo: string | null };
/** Os valores em R$ vêm nulos para quem não os vê. `servicos`: o iFood e, na loja com a chave dela, a Lalamove; `servico` é o primeiro ligado. */
export type LojaNaTela = { id: string; nome: string; fuso: string; temPonto: boolean; gasto: number | null; corridas: number; resta: number | null; servico: Servico; servicos: Servico[] };
export type DaCasa = { id: string; nome: string; lojaId: string; situacao: 'na_loja' | 'volta' | 'nao_sei' | 'faltou'; volta: string | null; como: 'posicao' | 'historia' | null };
/** `estimada`: o serviço não diz a hora de chegar, e a conta é do Regem. */
export type Oferta = { precoId: string; servico: string; centavos: number | null; naLoja: string | null; chega: string; ok: boolean; cabe: boolean; atrasoMin: number; estimada: boolean };
export type PlanoDaCasa = { id: string; nome: string; sai: string; chega: string; ok: boolean; atrasoMin: number };
export type Recado = { tipo: 'pedir' | 'esperar'; quem: string | null; em: string; precoId: string | null; centavos: number | null; colaborador: string | null; chega: string | null };
export type PedidoPronto = {
  id: string;
  numero: string | null;
  bairro: string | null;
  canal: string;
  lojaId: string;
  voltou: boolean;
  prontoEm: string | null;
  prometidoEm: string | null;
  km: number | null;
  situacao: SituacaoDoPedido;
  falta: 'volta' | 'distancia' | 'hora' | null;
  deFora: boolean;
  receber: { centavos: number; forma: string | null } | null;
  taxa: number | null;
  leva: string | null;
  daCasa: PlanoDaCasa | null;
  ofertas: Oferta[];
  semPreco: { motivo: string | null; em: string } | null;
  recusas: { servico: string; motivo: string | null }[];
  faltaDado: string[];
  recado: Recado | null;
  corrida: { id: string; servico: string; situacao: SituacaoDaCorrida; entregador: string | null; chega: string; centavos: number | null } | null;
  ultimaCorrida: { id: string; servico: string; situacao: SituacaoDaCorrida; motivo: string | null } | null;
};
/** Dois pedidos do mesmo bairro na mesma corrida (EF-6), na ordem das portas. `separados`: quanto custam em duas corridas. */
export type Juntos = { precoId: string; lojaId: string; servico: string; pedidos: [string, string]; centavos: number | null; separados: number | null; naLoja: string; chega: [string, string]; valeAte: string };
export type QuemLeva = {
  agora: string;
  valores: boolean;
  podeChamar: boolean;
  ajustes: { esperaMin: number; oferecerPix: boolean; tetoPedido: number | null; tetoDia: number | null };
  lojas: LojaNaTela[];
  casa: DaCasa[];
  pedidos: PedidoPronto[];
  juntos: Juntos[];
};
export type Chamada = { jaFoi: boolean; corrida: { id: string; situacao: SituacaoDaCorrida; centavos: number; motivo: string | null; chega: string } };
export type Espera = { ok: true; entregador: string; chega: string; aviso: { saiu: boolean; motivo: string | null } | null };
export type OfertaDoPix = { saiu: boolean; jaFoi: boolean; motivo: string | null };

export type HorasDaCorrida = Record<'pediu' | 'aceitou' | 'naLoja' | 'pegou' | 'noCliente' | 'entregou' | 'voltou' | 'cancelou', string | null>;
export type Corrida = {
  id: string;
  lojaId: string;
  loja: string;
  fuso: string;
  servico: string;
  situacao: SituacaoDaCorrida;
  cancelando: boolean;
  pedidos: { id: string; numero: string | null; bairro: string | null; status: string; rastreio: string | null }[];
  prometido: string | null;
  previsto: string;
  horas: HorasDaCorrida;
  atrasoMin: number;
  entregador: string | null;
  veiculo: string | null;
  codigoDaVolta: string | null;
  centavos: number | null;
  taxa: number | null;
  cobranca: 'valor' | 'nada' | 'a_conferir';
  quem: string | null;
  pedidaPor: string | null;
  cancelouPor: string | null;
  motivo: string | null;
  recados: string[];
  podeCancelar: boolean;
  conferir: 'recebeu' | 'acabou' | null;
};
export type AsCorridas = { agora: string; dias: number; valores: boolean; total: number; corridas: Corrida[] };
export type Motivos = { motivos: { id: number; descricao: string }[]; jaAceitou: boolean };

export type ContaDaLoja = {
  id: string;
  nome: string;
  desde: string;
  /** `entregas`: dois pedidos na mesma corrida são duas. A média e a conta do dia são por entrega, como as do da casa. */
  deFora: { corridas: number; entregas: number; centavos: number; medio: number | null; taxa: number; pos: number; aConferir: number };
  daCasa: { entregas: number; noites: number; pagas: number; porEntrega: number | null };
  dias: { dia: number; corridas: number; entregas: number }[];
  semanasDeHistoria: number;
  basta: boolean;
  umAMais: { diaria: number; porEntrega: number; dia: number; porNoite: number; aPartirDe: number | null; vale: boolean; motivo: 'sem_diaria' | 'nunca' | null } | null;
};
export type QuantoCusta = { valores: boolean; semanas: number; desde: string | null; lojas: ContaDaLoja[] };

export type Escolha = 'barato' | 'primeiro';
export type ValoresDosAjustes = { esperaMin: number; oferecerPix: boolean; tetoPedido: number | null; tetoDia: number | null; juntar: boolean; escolha: Escolha };
export type ServicoNosAjustes = Servico & { conferidoEm: string | null };
export type AjustesLidos = {
  podeMudar: boolean; valores: ValoresDosAjustes; deFabrica: ValoresDosAjustes; lojas: { id: string; nome: string; servico: ServicoNosAjustes; servicos: ServicoNosAjustes[] }[];
};

// ─── O que a porta recebe ────────────────────────────────────────────────────

export const PORQUES = ['Um da casa voltou', 'O cliente cancelou', 'Outro motivo'] as const;
export type Porque = (typeof PORQUES)[number];
export const DIAS_DAS_CORRIDAS = [7, 30, 90] as const;
export const SEMANAS_DA_CONTA = [4, 8, 12] as const;
export const ESPERAS = [0, 5, 8] as const;
export const TETOS_DO_PEDIDO = [1200, 1500, 2000] as const;
export const TETOS_DO_DIA = [4000, 6000, 10000] as const;
export const ESCOLHAS: readonly Escolha[] = ['barato', 'primeiro'];
export type ComoFoi = 'sim' | 'nao' | 'entregue' | 'cancelada';
/** Com quantas semanas de corridas a conta compara o de fora com o da casa. */
export const SEMANAS_QUE_BASTAM = 4;

/** A recusa de quem viu a tela velha: o pedido ou a corrida mudou, e a tela lê de novo. */
export const PEDE_RELER: ReadonlySet<string> = new Set([
  'PEDIDO_NAO_ENCONTRADO', 'PEDIDO_SAIU', 'JA_TEM_CORRIDA', 'OUTRO_CHAMADO', 'ENDERECO_MUDOU', 'A_RECEBER', 'PEDIDO_DE_FORA', 'JA_TEM_QUEM_LEVA', 'TEM_DA_CASA', 'SEM_HORA', 'SEM_PONTO', 'SEM_SERVICO', 'PRECO_VENCEU',
  'NAO_ESTA_NA_LOJA', 'NAO_SEI_A_HORA', 'JA_PAGO', 'PIX_DESLIGADO', 'CORRIDA_NAO_ENCONTRADA', 'JA_ACABOU', 'JA_ESTA_COM_O_PEDIDO', 'NAO_SEI_SE_FOI', 'NAO_CANCELA_MAIS', 'JA_PEDIU',
  'NADA_A_CONFERIR', 'O_IFOOD_RESPONDEU', 'JUNTAR_DESLIGADO',
]);

/** O preço mudou entre a tela e o PIN: o novo vem na recusa, e pede outra aprovação. */
export type PrecoNovo = { precoId: string; centavos: number; chega: string };
export function precoDaRecusa(detalhes: unknown): PrecoNovo | null {
  const d = detalhes as Partial<PrecoNovo> | null | undefined;
  return d && typeof d.precoId === 'string' && Number.isInteger(d.centavos) && typeof d.chega === 'string' ? { precoId: d.precoId, centavos: d.centavos!, chega: d.chega } : null;
}

// ─── O nome de cada serviço dentro de uma frase ──────────────────────────────

/** `curto`: o mesmo lugar, num botão. `avisa`: ele diz a hora em que chega e conta cada passo; da Lalamove, a hora é conta do Regem. */
export type Fala = { o: string; O: string; do: string; dele: string; onde: string; curto: string; avisa: boolean };
const FALAS: Readonly<Record<string, Fala | undefined>> = {
  iFood: { o: 'o iFood', O: 'O iFood', do: 'do iFood', dele: 'dele', onde: 'no Portal do Parceiro', curto: 'no Portal', avisa: true },
  Lalamove: { o: 'a Lalamove', O: 'A Lalamove', do: 'da Lalamove', dele: 'dela', onde: 'no painel da Lalamove', curto: 'no painel', avisa: false },
};
const O_SERVICO: Fala = { o: 'o serviço', O: 'O serviço', do: 'do serviço', dele: 'dele', onde: 'no site do serviço', curto: 'no site dele', avisa: true };
/** Pelo nome que a porta devolve. Falando de mais de um serviço, ou de um que a tela não conhece: "o serviço". */
export const falaDe = (...servicos: string[]): Fala => (new Set(servicos).size === 1 && FALAS[servicos[0]]) || O_SERVICO;
const previsao = (servico: string, hora: string): string => (falaDe(servico).avisa ? `${falaDe(servico).O} prevê a entrega às ${hora}.` : `Pela conta do Regem, a entrega é às ${hora}.`);

// ─── Onde fica cada parte ────────────────────────────────────────────────────

export const ONDE = {
  quemLeva: '/delivery/quem-leva',
  corridas: '/delivery/entregadores?parte=defora',
  custo: '/delivery/relatorios?parte=defora',
  ajustes: '/delivery/configuracoes?aba=defora',
} as const;
/** O "Quem leva?" já com a gaveta de um pedido aberta. */
export const ondeQuemLeva = (pedidoId: string): string => `${ONDE.quemLeva}?pedido=${encodeURIComponent(pedidoId)}`;

// ─── Hora, minutos e nomes ───────────────────────────────────────────────────

/** "20:14", no relógio da loja. */
export const horaDe = (iso: string, fuso: string): string => new Date(iso).toLocaleTimeString('en-GB', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** O dia de trabalho: até as 6h da manhã, ainda é o da noite de ontem, como no gasto do dia. */
export const diaDe = (iso: string, fuso: string): string => new Date(Date.parse(iso) - 6 * 3600_000).toLocaleDateString('en-CA', { timeZone: fuso });
export const minutos = (n: number): string => {
  const h = Math.floor(n / 60);
  const m = n % 60;
  return [h ? quantos(h, 'hora', 'horas') : '', m || !h ? quantos(m, 'minuto', 'minutos') : ''].filter(Boolean).join(' e ');
};
export const quilometros = (km: number): string => `${String(km).replace('.', ',')}\u00a0km`;
const minutosAte = (de: string, ate: string): number => Math.max(0, Math.floor((Date.parse(ate) - Date.parse(de)) / 60_000));
const depois = (n: number): string => `${minutos(n)} depois do prometido`;

export type Lojas = readonly { id: string; nome: string }[];
export const nomeDaLoja = (id: string, lojas: Lojas): string => lojas.find((l) => l.id === id)?.nome ?? '';
export const lojaDe = (p: { lojaId: string }, r: Pick<QuemLeva, 'lojas'>): LojaNaTela => r.lojas.find((l) => l.id === p.lojaId)!;
const comALoja = (id: string, lojas: Lojas): string => (lojas.length > 1 ? `, ${nomeDaLoja(id, lojas)}` : '');
export const numeroDe = (p: { numero: string | null }): string => p.numero ?? 'sem número';
export const oPedido = (p: { numero: string | null }): string => `Pedido ${numeroDe(p)}`;
/** Só o primeiro nome: é como a loja chama. */
const contado = (n: number): string => n.toLocaleString('pt-BR');
export const quantos = (n: number, um: string, varios: string): string => `${contado(n)} ${n === 1 ? um : varios}`;
const curto = (nome: string): string => nome.trim().split(/\s+/)[0] ?? '';

// ─── A lista dos pedidos prontos ─────────────────────────────────────────────

export const DO_PEDIDO: Readonly<Record<SituacaoDoPedido, { nome: string; tom: Tom }>> = {
  fora: { nome: 'Chamar de fora', tom: 'aviso' },
  sem_preco: { nome: 'Sem preço ainda', tom: 'neutro' },
  teto: { nome: 'Passa do teto', tom: 'critico' },
  tarde: { nome: 'Ninguém a tempo', tom: 'critico' },
  nao_sei: { nome: 'Não sei ainda', tom: 'neutro' },
  espera: { nome: 'Esperando', tom: 'neutro' },
  chamada: { nome: 'De fora a caminho', tom: 'info' },
  casa: { nome: 'Os da casa', tom: 'ok' },
};

/** A melhor oferta que chega a tempo e cabe no teto: o servidor já as traz na ordem que a loja escolheu nos ajustes. */
export const melhorOferta = (p: Pick<PedidoPronto, 'ofertas'>): Oferta | null => p.ofertas.find((o) => o.ok && o.cabe) ?? null;
/** A de que a tela fala quando nenhuma serve: acima do teto, a mais barata das que chegam a tempo; depois da hora, a que chega antes. */
export function ofertaQueExplica(p: Pick<PedidoPronto, 'ofertas'>): Oferta {
  const aTempoDela = p.ofertas.filter((o) => o.ok);
  return aTempoDela.length ? aTempoDela.reduce((a, b) => ((b.centavos ?? 0) < (a.centavos ?? 0) ? b : a)) : p.ofertas.reduce((a, b) => (b.chega < a.chega ? b : a));
}
/** O pedido que dá para chamar agora. O que o Regem não sabe se alguém da casa leva também vale, se a pessoa pediu o preço. */
export const ofertaParaChamar = (p: PedidoPronto): Oferta | null => (p.situacao === 'fora' || (p.situacao === 'nao_sei' && p.falta === 'volta') ? melhorOferta(p) : null);

/** Os dois pedidos que o Regem propõe juntar, na ordem das portas. */
export type OsDois = { j: Juntos; ps: [PedidoPronto, PedidoPronto] };
/** O par deste pedido. Nulo sem par, ou quando um dos dois não espera mais proposta. */
export function osDoisDe(p: Pick<PedidoPronto, 'id'>, r: QuemLeva): OsDois | null {
  const j = (r.juntos ?? []).find((x) => x.pedidos.includes(p.id));
  const [a, b] = (j?.pedidos ?? []).map((id) => r.pedidos.find((x) => x.id === id));
  return j && a?.situacao === 'fora' && b?.situacao === 'fora' ? { j, ps: [a, b] } : null;
}
/** O par como uma oferta: a hora é a da segunda porta, e a conta é do Regem. */
export const ofertaDosDois = ({ j }: OsDois): Oferta => ({ precoId: j.precoId, servico: j.servico, centavos: j.centavos, naLoja: j.naLoja, chega: j.chega[1], ok: true, cabe: true, atrasoMin: 0, estimada: true });
const oOutro = (p: Pick<PedidoPronto, 'id'>, { ps }: OsDois): string => numeroDe(ps.find((x) => x.id !== p.id)!);
/** "318 e 321, Centro, Loja Centro". */
export const quaisDois = ({ ps, j }: OsDois, lojas: Lojas): string => `${emLista(ps.map(numeroDe))}${ps[0].bairro ? `, ${ps[0].bairro}` : ''}${comALoja(j.lojaId, lojas)}`;
/** "Às 20:38 e às 20:42, a tempo"; com um deles atrasado, cada um com a sua hora. */
export function horaDosDois(chega: readonly [string, string], { ps }: OsDois, fuso: string): string {
  const atraso = ps.map((p, i) => (p.prometidoEm ? Math.ceil((Date.parse(chega[i]) - Date.parse(p.prometidoEm)) / 60_000) : 0));
  if (atraso.every((n) => n <= 0)) return `Às ${horaDe(chega[0], fuso)} e às ${horaDe(chega[1], fuso)}, a tempo`;
  return ps.map((p, i) => `O ${numeroDe(p)} às ${horaDe(chega[i], fuso)}, ${atraso[i] > 0 ? depois(atraso[i]) : 'a tempo'}`).join('. ');
}
/** "Mesmo bairro, prontos há 8 e 4 minutos". */
function prontosHa({ ps }: OsDois, agora: string): string {
  if (ps.some((p) => p.voltou || !p.prontoEm)) return 'Mesmo bairro';
  const [a, b] = ps.map((p) => minutosAte(p.prontoEm!, agora));
  if (a > 59 || b > 59) return `Mesmo bairro. O ${numeroDe(ps[0])} está pronto há ${minutos(a)}, e o ${numeroDe(ps[1])}, há ${minutos(b)}`;
  return `Mesmo bairro, prontos há ${a === b ? minutos(a) : `${a} e ${b} minutos`}`;
}

export const ondeVai = (p: PedidoPronto, lojas: Lojas): string =>
  `${[p.bairro, p.km == null ? 'sem o lugar no mapa' : quilometros(p.km)].filter(Boolean).join(', ')}${comALoja(p.lojaId, lojas)}`;
export const haQuantoPronto = (p: Pick<PedidoPronto, 'prontoEm' | 'voltou'>, agora: string): string =>
  p.voltou ? 'Voltou para a loja' : p.prontoEm ? `Pronto há ${minutos(minutosAte(p.prontoEm, agora))}` : '';

/** O preço pelo serviço, com a hora de ele chegar na loja, quando o serviço a informa; senão, a da entrega. */
const quandoVem = (o: Oferta, agora: string, fuso: string): string => (o.naLoja ? `em ${minutos(minutosAte(agora, o.naLoja))}` : `entrega às ${horaDe(o.chega, fuso)}`);

export function quemLeva(p: PedidoPronto, r: QuemLeva): string {
  const { fuso } = lojaDe(p, r);
  const c = p.daCasa;
  switch (p.situacao) {
    case 'chamada':
      return p.corrida!.entregador ? `${p.corrida!.entregador}, ${falaDe(p.corrida!.servico).do}` : p.corrida!.servico;
    case 'casa':
      if (p.leva) return curto(p.leva);
      if (p.recado?.tipo === 'esperar') return `Esperar ${curto(p.recado.colaborador ?? '')}`;
      return c ? `${curto(c.nome)}, às ${horaDe(c.sai, fuso)}` : 'Um da casa';
    case 'fora': {
      const dois = osDoisDe(p, r);
      if (dois) return `${dois.j.servico}, junto com o ${oOutro(p, dois)}`;
      const o = melhorOferta(p)!;
      return `${o.servico}, ${quandoVem(o, r.agora, fuso)}`;
    }
    case 'teto':
    case 'tarde':
      return c ? `Esperar ${curto(c.nome)}` : 'Ninguém ainda';
    case 'sem_preco':
      return 'Ninguém da casa';
    case 'espera':
      return c ? `${curto(c.nome)} ou um de fora` : 'Ninguém ainda';
    default:
      return 'Não sei ainda';
  }
}

/** Quem da casa está na rua sem hora de voltar, na loja do pedido. */
const semHoraDeVolta = (p: Pick<PedidoPronto, 'lojaId'>, r: Pick<QuemLeva, 'casa'>): string[] => r.casa.filter((e) => e.lojaId === p.lojaId && e.situacao === 'nao_sei').map((e) => curto(e.nome));
const naoSeiQuemVolta = (p: Pick<PedidoPronto, 'lojaId'>, r: Pick<QuemLeva, 'casa'>): string => {
  const quem = semHoraDeVolta(p, r);
  return quem.length ? `Não sei a que horas ${emLista(quem)} ${quem.length > 1 ? 'voltam' : 'volta'}.` : 'Não sei a que horas os da casa voltam.';
};

// ─── O que pede uma pessoa ───────────────────────────────────────────────────

/** `chamar`: o presidente aprova; o gerente pede. `preco`: o Regem pergunta ao serviço porque a pessoa quis. */
export type AcaoDoPedido = 'chamar' | 'pedir' | 'agora_nao' | 'esperar' | 'preco' | 'abrir';
/** `dois`: a linha é dos dois pedidos, e a ação também. */
export type PedeVoce = { pedido: PedidoPronto; dois: OsDois | null; titulo: string; texto: string; acoes: AcaoDoPedido[] };

const queNaoDeuCerto = (p: PedidoPronto): string =>
  p.ultimaCorrida?.situacao === 'ninguem' ? 'Ninguém aceitou a última corrida. ' : p.ultimaCorrida?.situacao === 'recusada' ? `${falaDe(p.ultimaCorrida.servico).O} não aceitou a última corrida. ` : '';
const reais = (c: number | null): string => (c == null ? '' : ` por ${emReais(c)}`);
const quemPediu = (pediu: Recado, fuso: string): string => `${pediu.quem ? curto(pediu.quem) : 'A gerência'} pediu às ${horaDe(pediu.em, fuso)}`;

/** Os dois numa linha só. Com o pedido do gerente em um deles, cada um segue na sua. */
function osDoisPedem(p: PedidoPronto, r: QuemLeva): PedeVoce | null {
  const dois = osDoisDe(p, r);
  if (!dois || dois.ps[0].recado?.tipo !== dois.ps[1].recado?.tipo) return null;
  const { j, ps } = dois;
  const pediu = ps[0].recado?.tipo === 'pedir' ? ps[0].recado : null;
  const leva = `${j.servico} leva os dois${reais(j.centavos)} e chega em ${minutos(minutosAte(r.agora, j.naLoja))}.`;
  return {
    pedido: p, dois, titulo: `Os pedidos ${emLista(ps.map(numeroDe))}${comALoja(p.lojaId, r.lojas)}`,
    texto: `${pediu ? quemPediu(pediu, lojaDe(p, r).fuso) : prontosHa(dois, r.agora)}. ${leva}`,
    // O que o gerente já pediu está com o presidente.
    acoes: pediu ? (r.podeChamar ? ['chamar', 'agora_nao'] : []) : [r.podeChamar ? 'chamar' : 'pedir'],
  };
}

/** Os pedidos que esperam uma decisão, na ordem do servidor. O que ninguém sabe responder ainda fica na lista, com o motivo. */
export function oQuePedeVoce(r: QuemLeva): PedeVoce[] {
  const sai: PedeVoce[] = [];
  const nosDois = new Set<string>();
  for (const p of r.pedidos) {
    if (nosDois.has(p.id)) continue;
    const juntos = osDoisPedem(p, r);
    if (juntos) {
      for (const x of juntos.dois!.ps) nosDois.add(x.id);
      if (juntos.acoes.length) sai.push(juntos);
      continue;
    }
    const { fuso, servico } = lojaDe(p, r);
    const titulo = `O pedido ${numeroDe(p)}${comALoja(p.lojaId, r.lojas)}`;
    const poe = (texto: string, acoes: AcaoDoPedido[]) => sai.push({ pedido: p, dois: null, titulo, texto, acoes });
    if (p.corrida?.situacao === 'a_conferir') {
      poe(`Não sei se ${falaDe(p.corrida.servico).o} recebeu a corrida: a resposta se perdeu. Não chamo outra sozinho.`, ['abrir']);
      continue;
    }
    const o = ofertaParaChamar(p);
    const pediu = p.recado?.tipo === 'pedir' ? p.recado : null;
    if (o && (p.situacao === 'fora' || pediu)) {
      const leva = `${o.servico} leva${reais(o.centavos)} e ${o.naLoja ? `chega em ${minutos(minutosAte(r.agora, o.naLoja))}` : `entrega às ${horaDe(o.chega, fuso)}`}.`;
      if (pediu && !r.podeChamar) continue; // já está com o presidente
      if (pediu) poe(`${quemPediu(pediu, fuso)}. ${leva}`, ['chamar', 'agora_nao']);
      else poe(`${queNaoDeuCerto(p)}${haQuantoPronto(p, r.agora)}. ${leva}`, [r.podeChamar ? 'chamar' : 'pedir']);
      continue;
    }
    if (pediu && r.podeChamar && servico.ligado) {
      poe(`${pediu.quem ? curto(pediu.quem) : 'A gerência'} pediu um de fora às ${horaDe(pediu.em, fuso)}. O preço já venceu.`, ['preco', 'agora_nao']);
      continue;
    }
    if (p.situacao === 'teto' || p.situacao === 'tarde') {
      const c = p.daCasa;
      const fora = ofertaQueExplica(p);
      const porque = p.situacao === 'teto' ? (fora.centavos == null ? 'O mais barato passa do teto.' : `O mais barato sai por ${emReais(fora.centavos)}, acima do teto.`) : `O de fora entrega ${depois(fora.atrasoMin)}.`;
      const vaiA = p.km == null ? '' : `Vai a ${quilometros(p.km)}. `;
      poe(`${vaiA}${porque}${c ? ` ${curto(c.nome)} entrega ${depois(c.atrasoMin)}.` : ''}`, [c ? 'esperar' : 'abrir']);
      continue;
    }
    if (p.situacao === 'sem_preco' && servico.ligado && (p.faltaDado.length || p.semPreco))
      poe(`${haQuantoPronto(p, r.agora)}. ${p.faltaDado.length ? `Para um de fora levar, falta ${emLista(p.faltaDado)}.` : motivoDoPreco(p)}`, ['abrir']);
  }
  return sai;
}
const motivoDoPreco = (p: PedidoPronto): string => p.semPreco?.motivo ?? 'O serviço não deu o preço.';

/** O que o Regem não sabe, numa linha só. Nulo quando não há. */
export function oQueNaoSei(r: QuemLeva): string | null {
  const ps = r.pedidos.filter((p) => p.situacao === 'nao_sei' && !p.recado);
  if (!ps.length) return null;
  const quais = ps.length === 1 ? `o pedido ${numeroDe(ps[0])}` : `os pedidos ${emLista(ps.map(numeroDe))}`;
  return `Não sei se alguém da casa leva ${quais} a tempo. Abra na lista para ver o que falta.`;
}

export const ACAO: Readonly<Record<AcaoDoPedido, string>> = { chamar: 'Chamar', pedir: 'Pedir', agora_nao: 'Agora não', esperar: 'Esperar', preco: 'Pedir o preço', abrir: 'Abrir' };

// ─── A gaveta do pedido ──────────────────────────────────────────────────────

export type Topo = { tom: Tom; titulo: string; texto: string };

export function topoDoPedido(p: PedidoPronto, r: QuemLeva): Topo {
  const { fuso, servico, temPonto } = lojaDe(p, r);
  const c = p.daCasa;
  const prometido = p.prometidoEm ? `prometido às ${horaDe(p.prometidoEm, fuso)}` : 'sem hora prometida';
  const desde = [haQuantoPronto(p, r.agora), prometido].filter(Boolean).join(', ');
  const entrega = c ? `${curto(c.nome)} entrega às ${horaDe(c.chega, fuso)}` : '';
  switch (p.situacao) {
    case 'chamada': {
      const co = p.corrida!;
      return { tom: co.situacao === 'a_conferir' ? 'aviso' : 'info', titulo: DA_CORRIDA[co.situacao].nome, texto: co.situacao === 'a_conferir' ? `A resposta ${falaDe(co.servico).do} se perdeu. Não chamo outra sozinho.` : previsao(co.servico, horaDe(co.chega, fuso)) };
    }
    case 'casa':
      if (p.leva) return { tom: 'ok', titulo: `Já está com ${curto(p.leva)}`, texto: c ? `${aTempo(c, p, fuso)}.` : 'Ele leu o código deste pedido.' };
      if (p.recado?.tipo === 'esperar')
        return {
          tom: 'info', titulo: `Esperando ${curto(p.recado.colaborador ?? '')}`,
          texto: `${p.recado.quem ? `${curto(p.recado.quem)} resolveu` : 'Foi resolvido'} às ${horaDe(p.recado.em, fuso)}.${p.recado.chega ? ` A entrega é às ${horaDe(p.recado.chega, fuso)}.` : ''}`,
        };
      if (c?.ok) return { tom: 'ok', titulo: 'Os da casa dão conta', texto: `${entrega}${p.prometidoEm ? `, e o prometido é ${horaDe(p.prometidoEm, fuso)}` : ''}.` };
      return { tom: 'aviso', titulo: 'Só vai com os da casa', texto: c ? `${entrega}, ${depois(c.atrasoMin)}.` : naoSeiQuemVolta(p, r) };
    case 'fora':
      return { tom: 'aviso', titulo: 'Ninguém da casa chega a tempo', texto: `${desde}.` };
    case 'sem_preco':
      return {
        tom: 'aviso', titulo: 'Ninguém da casa chega a tempo',
        texto: `${desde}. ${!servico.ligado ? 'Nenhum serviço de entrega está ligado nesta loja.' : p.faltaDado.length ? `Para um de fora levar, falta ${emLista(p.faltaDado)}.` : p.semPreco ? motivoDoPreco(p) : 'Estou pedindo o preço.'}`,
      };
    case 'teto': {
      const o = ofertaQueExplica(p);
      return { tom: 'critico', titulo: 'Passa do teto', texto: o.centavos == null || r.ajustes.tetoPedido == null ? 'O de fora custa mais que o teto por pedido.' : `O mais barato é ${emReais(o.centavos)}, e o teto é ${emReais(r.ajustes.tetoPedido)}.` };
    }
    case 'tarde': {
      const o = ofertaQueExplica(p);
      return { tom: 'critico', titulo: 'Ninguém chega a tempo', texto: `O de fora entrega às ${horaDe(o.chega, fuso)}, ${depois(o.atrasoMin)}.` };
    }
    case 'espera':
      return {
        tom: 'info', titulo: 'Ainda dá para esperar',
        texto: p.prontoEm ? `Se ninguém da casa puder até as ${horaDe(new Date(Date.parse(p.prontoEm) + r.ajustes.esperaMin * 60_000).toISOString(), fuso)}, proponho um de fora.` : 'Se ninguém da casa puder, proponho um de fora.',
      };
    default:
      if (p.falta === 'hora') return { tom: 'info', titulo: 'Sem hora prometida', texto: 'Sem ela, não sei se alguém chega a tempo. O tempo de entrega se informa em Delivery › Configurações.' };
      if (p.falta === 'distancia')
        return temPonto
          ? { tom: 'info', titulo: 'Não achei o endereço no mapa', texto: 'Sem ele, não sei quem chega a tempo.' }
          : { tom: 'info', titulo: 'Falta o ponto da loja no mapa', texto: 'Sem ele, não sei quem chega a tempo. Marque em Configurações › Loja.' };
      return { tom: 'info', titulo: 'Não sei quem chega a tempo', texto: `${naoSeiQuemVolta(p, r)} Se quiser, eu peço o preço de um de fora.` };
  }
}

/** "Chega às 20:41, a tempo" ou "…, 11 minutos depois do prometido". */
export function aTempo(x: { chega: string; atrasoMin: number }, p: Pick<PedidoPronto, 'prometidoEm'>, fuso: string): string {
  return `Chega às ${horaDe(x.chega, fuso)}${!p.prometidoEm ? '' : x.atrasoMin > 0 ? `, ${depois(x.atrasoMin)}` : ', a tempo'}`;
}

/** `pelosDois`: o preço é o da corrida inteira, com os dois pedidos. */
export type QuemPode = { chave: string; nome: string; texto: string; centavos: number | null; pelosDois?: true; selo: { tom: Tom; nome: string } | null };
/** Quem pode levar: o da casa primeiro, depois os dois juntos, cada serviço com o preço, e o que não deu o preço com o motivo dele. */
export function quemPodeLevar(p: PedidoPronto, r: QuemLeva): QuemPode[] {
  const { fuso } = lojaDe(p, r);
  const c = p.daCasa;
  const dois = osDoisDe(p, r);
  const melhor = dois ? null : melhorOferta(p);
  // "Melhor" compara: sem preço nenhum ainda, o da casa que atrasa não é o melhor de nada.
  const daCasaGanha = !!c && (c.ok || (p.situacao !== 'fora' && p.ofertas.length > 0));
  return [
    ...(c ? [{ chave: c.id, nome: `${curto(c.nome)}, da casa`, texto: `Sai às ${horaDe(c.sai, fuso)}. ${aTempo(c, p, fuso)}.`, centavos: null, selo: daCasaGanha ? MELHOR : null }] : []),
    ...(dois
      ? [{
          chave: dois.j.precoId, nome: `${dois.j.servico}, com o ${oOutro(p, dois)}`, centavos: dois.j.centavos, pelosDois: true as const, selo: MELHOR,
          texto: `Na loja às ${horaDe(dois.j.naLoja, fuso)}. ${aTempo({ chega: dois.j.chega[dois.ps.findIndex((x) => x.id === p.id)], atrasoMin: 0 }, p, fuso)}. A hora é conta do Regem.`,
        }]
      : []),
    ...p.ofertas.map((o) => ({
      chave: o.precoId, nome: o.servico, texto: `${o.naLoja ? `Na loja às ${horaDe(o.naLoja, fuso)}. ` : ''}${aTempo(o, p, fuso)}.${o.estimada ? ' A hora é conta do Regem.' : ''}`, centavos: o.centavos,
      selo: !o.cabe ? { tom: 'critico' as const, nome: 'Acima do teto' } : p.situacao === 'fora' && o === melhor ? MELHOR : null,
    })),
    // Sem preço nenhum, o topo da gaveta já diz por quê.
    ...(p.ofertas.length ? p.recusas : []).map((x) => ({
      chave: `recusa|${x.servico}`, nome: x.servico, texto: x.motivo ?? `${falaDe(x.servico).O} não deu o preço.`, centavos: null, selo: { tom: 'neutro' as const, nome: 'Sem preço' },
    })),
  ];
}
const MELHOR = { tom: 'ok', nome: 'Melhor' } as const;

/** Como o cliente ia pagar: "no cartão". A forma que o Regem não conhece fica de fora da frase. */
export const comoPaga = (forma: string | null): string => {
  const f = (forma ?? '').toLowerCase();
  if (/dinheiro|cash/.test(f)) return ' em dinheiro';
  if (/pix/.test(f)) return ' no Pix';
  if (/vale|vr|va|refei|aliment|voucher/.test(f)) return ' no vale';
  return /cart|cred|deb|card/.test(f) ? ' no cartão' : '';
};

/** A taxa que o cliente pagou contra o preço da corrida. */
export const diferenca = (centavos: number, taxa: number): { rotulo: 'A loja põe' | 'Sobra'; centavos: number } =>
  centavos > taxa ? { rotulo: 'A loja põe', centavos: centavos - taxa } : { rotulo: 'Sobra', centavos: taxa - centavos };

// ─── Os da casa e o gasto de hoje ────────────────────────────────────────────

export const ondeEsta = (e: DaCasa, fuso: string): { texto: string; selo: Tom | null } =>
  e.situacao === 'faltou' ? { texto: 'Faltou', selo: 'neutro' }
    : e.situacao === 'na_loja' ? { texto: 'Na loja', selo: 'ok' }
      : e.situacao === 'volta' && e.volta ? { texto: `Volta às ${horaDe(e.volta, fuso)}`, selo: null }
        : { texto: 'Não sei a hora de volta', selo: null };
const VEICULOS: Record<string, string | undefined> = { MOTORCYCLE: 'moto', BICYCLE: 'bicicleta', CAR: 'carro' };
/** Quem leva e em quê. O veículo que o serviço chama de outro jeito não aparece: o código dele não diz nada a quem lê. */
export const quemTraz = (c: Pick<Corrida, 'entregador' | 'veiculo'>): string => [c.entregador, VEICULOS[c.veiculo ?? '']].filter(Boolean).join(', ');
/** Quanto do limite do dia já foi, de 0 a 100. */
export const parteDoDia = (gasto: number, teto: number): number => (teto > 0 ? Math.min(100, Math.round((gasto * 100) / teto)) : 0);

const NINGUEM_DA_CASA: ReadonlySet<SituacaoDoPedido> = new Set(['fora', 'sem_preco', 'teto', 'tarde']);
/** A frase da faixa do Painel: só o que pede alguém agora, nas lojas com um serviço ligado. O Painel não pede preço. Nula quando nada pede. */
export function fraseDoPainel(r: QuemLeva): string | null {
  const ps = r.pedidos.filter((p) => lojaDe(p, r).servico.ligado);
  const perdidas = ps.filter((p) => p.corrida?.situacao === 'a_conferir');
  const pediram = r.podeChamar ? ps.filter((p) => p.recado?.tipo === 'pedir' && p.situacao !== 'chamada') : [];
  const outros = ps.filter((p) => !p.recado && NINGUEM_DA_CASA.has(p.situacao));
  const quais = (xs: PedidoPronto[]): string => (xs.length === 1 ? `o pedido ${numeroDe(xs[0])}` : `${xs.length} pedidos`);
  const frases = [
    perdidas.length ? `Não sei se ${falaDe(...perdidas.map((p) => p.corrida!.servico)).o} recebeu a corrida: ${quais(perdidas)}.` : '',
    pediram.length ? `Pediram um de fora para ${quais(pediram)}.` : '',
    outros.length ? `Ninguém da casa chega a tempo em ${quantos(outros.length, 'pedido pronto', 'pedidos prontos')}.` : '',
  ].filter(Boolean);
  return frases.length ? frases.join(' ') : null;
}

// ─── As corridas ─────────────────────────────────────────────────────────────

export const DA_CORRIDA: Readonly<Record<SituacaoDaCorrida, { nome: string; filtro: string; tom: Tom }>> = {
  a_conferir: { nome: 'Não sei se foi', filtro: 'Não sei se foram', tom: 'aviso' },
  procurando: { nome: 'Procurando entregador', filtro: 'Procurando', tom: 'info' },
  vindo: { nome: 'Vindo para a loja', filtro: 'Vindo para a loja', tom: 'info' },
  rua: { nome: 'Com o pedido', filtro: 'Com o pedido', tom: 'info' },
  voltou: { nome: 'Voltou', filtro: 'Voltaram', tom: 'critico' },
  ninguem: { nome: 'Ninguém aceitou', filtro: 'Ninguém aceitou', tom: 'aviso' },
  entregue: { nome: 'Entregue', filtro: 'Entregues', tom: 'ok' },
  cancelada: { nome: 'Cancelada', filtro: 'Canceladas', tom: 'neutro' },
  recusada: { nome: 'O serviço não aceitou', filtro: 'O serviço não aceitou', tom: 'neutro' },
};
export const NA_RUA: ReadonlySet<SituacaoDaCorrida> = new Set(['a_conferir', 'procurando', 'vindo', 'rua']);
export const situacaoNaTela = (c: Pick<Corrida, 'situacao' | 'cancelando' | 'servico'>): { nome: string; tom: Tom } =>
  c.cancelando ? { nome: 'Cancelando', tom: 'aviso' } : c.situacao === 'recusada' ? { nome: `${falaDe(c.servico).O} não aceitou`, tom: 'neutro' } : DA_CORRIDA[c.situacao];

export const osPedidos = (c: Pick<Corrida, 'pedidos'>): string => (c.pedidos.length > 1 ? `Pedidos ${emLista(c.pedidos.map(numeroDe))}` : oPedido(c.pedidos[0] ?? { numero: null }));
/** A mesma frase, de um pedido ou dos dois da corrida. */
export const deQuantos = (c: Pick<Corrida, 'pedidos'>, um: string, dois: string): string => (c.pedidos.length > 1 ? dois : um);
export const quandoFoi = (c: Corrida, agora: string): { dia: string; hora: string } => {
  const dia = diaDe(c.horas.pediu!, c.fuso);
  const hoje = diaDe(agora, c.fuso);
  return { dia: dia === hoje ? 'Hoje' : comMaiuscula(diaComSemana(dia, hoje)), hora: `às ${horaDe(c.horas.pediu!, c.fuso)}` };
};

export function comoFoiAEntrega(c: Corrida): string {
  const h = (iso: string | null) => horaDe(iso!, c.fuso);
  switch (c.situacao) {
    case 'entregue':
      return `Às ${h(c.horas.entregou)}${!c.prometido ? '' : c.atrasoMin > 0 ? `, ${minutos(c.atrasoMin)} depois` : ', a tempo'}`;
    case 'vindo':
      return c.horas.naLoja ? `Na loja desde ${h(c.horas.naLoja)}` : `Prevista às ${h(c.previsto)}`;
    case 'procurando':
      return `Prevista às ${h(c.previsto)}`;
    case 'rua':
      return `Saiu às ${h(c.horas.pegou)}`;
    case 'voltou':
      return `Voltou às ${h(c.horas.voltou)}`;
    case 'cancelada':
      return c.horas.cancelou ? `Cancelada às ${h(c.horas.cancelou)}` : 'Cancelada';
    case 'ninguem':
      return c.horas.cancelou ? `Até as ${h(c.horas.cancelou)}` : 'Não saiu';
    case 'a_conferir':
      return 'Sem resposta';
    default:
      return 'Não saiu';
  }
}
/** Nulo para quem não vê valores. */
export const quantoFoi = (c: Pick<Corrida, 'centavos' | 'cobranca' | 'servico'>): { texto: string; apoio: string | null } | null =>
  c.centavos == null ? null : c.cobranca === 'nada' ? { texto: 'Nada', apoio: null } : { texto: emReais(c.centavos), apoio: c.cobranca === 'a_conferir' ? `A conferir ${falaDe(c.servico).curto}` : null };

/** O quadro "Agora": as que estão em andamento e as que voltaram hoje. */
export function deAgora(r: AsCorridas): Corrida[] {
  return r.corridas.filter((c) => NA_RUA.has(c.situacao) || (c.situacao === 'voltou' && diaDe(c.horas.pediu!, c.fuso) === diaDe(r.agora, c.fuso)));
}
export function fraseDeAgora(c: Corrida): string {
  const f = falaDe(c.servico);
  const quem = c.entregador ? `${c.entregador}, ${f.do}` : c.servico;
  const prometido = c.prometido ? ` Prometido às ${horaDe(c.prometido, c.fuso)}.` : '';
  if (c.cancelando) return `${quem}. O cancelamento foi pedido. Espere a resposta ${f.do}.`;
  if (c.conferir === 'acabou') return `${quem}. Não sei mais dela. Veja ${f.onde} e diga aqui o que houve.`;
  switch (c.situacao) {
    case 'a_conferir':
      return c.conferir ? `A resposta se perdeu. Confira ${f.onde} se a corrida está lá.` : `Esperando a resposta ${f.do}.`;
    case 'procurando':
      return `${c.servico}. Procurando um entregador.${prometido}`;
    case 'vindo':
      return c.horas.naLoja ? `${quem}. Está na loja desde ${horaDe(c.horas.naLoja, c.fuso)}.` : `${quem}. Vindo buscar. Deixe ${deQuantos(c, 'o pedido', 'os dois pedidos')} no balcão.`;
    case 'rua':
      return `${quem}. Com ${deQuantos(c, 'o pedido', 'os dois pedidos')} desde ${horaDe(c.horas.pegou!, c.fuso)}.${prometido}`;
    default:
      return `${c.motivo ? `${c.motivo.replace(/\.$/, '')}. ` : ''}O pedido voltou às ${horaDe(c.horas.voltou!, c.fuso)}.`;
  }
}

/** O caminho, uma linha por passo: a hora, o que houve e como ficou. `proximo`: ainda não aconteceu. */
export type PassoNaTela = { hora: string; texto: string; tom: 'feito' | 'ruim' | 'proximo' };
export function oCaminho(c: Corrida): PassoNaTela[] {
  const sai: PassoNaTela[] = [];
  const poe = (iso: string | null, texto: string, tom: PassoNaTela['tom'] = 'feito') => iso && sai.push({ hora: horaDe(iso, c.fuso), texto, tom });
  const h = c.horas;
  poe(h.pediu, `${c.quem ? `${curto(c.quem)} aprovou` : 'Aprovada'} com o PIN, e o Regem chamou${c.pedidaPor ? `. ${curto(c.pedidaPor)} tinha pedido` : ''}`);
  poe(h.aceitou, c.entregador ? `${c.entregador} aceitou` : 'Um entregador aceitou');
  poe(h.naLoja, 'Chegou à loja');
  poe(h.pegou, `Pegou ${deQuantos(c, 'o pedido', 'os dois pedidos')} na loja`);
  poe(h.noCliente, 'Chegou ao endereço');
  poe(h.entregou, deQuantos(c, 'Entregue', 'Os dois entregues'), c.atrasoMin > 0 ? 'ruim' : 'feito');
  poe(h.voltou, `Voltou para a loja${c.motivo ? `: ${minuscula(c.motivo)}` : ''}`, 'ruim');
  if (c.situacao === 'ninguem') poe(h.cancelou, 'Ninguém aceitou. Voltou para os da casa', 'ruim');
  else if (c.situacao === 'cancelada') poe(h.cancelou, `Cancelada${c.motivo ? `: ${minuscula(c.motivo)}` : ''}`);
  if (NA_RUA.has(c.situacao)) poe(c.prometido, 'A hora prometida ao cliente', 'proximo');
  return sai;
}
const minuscula = (s: string): string => (/^[A-ZÀ-Ý][a-zà-ÿ]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s).replace(/\.$/, '');

export function topoDaCorrida(c: Corrida): Topo {
  const nada = c.cobranca === 'nada' ? ' Nada foi cobrado.' : '';
  const motivo = c.motivo ? `${c.motivo.replace(/\.$/, '')}.` : '';
  const f = falaDe(c.servico);
  if (c.cancelando) return { tom: 'aviso', titulo: 'Cancelando', texto: `Quem confirma é ${f.o}. Espere a resposta ${f.dele}.` };
  // O que fazer vem no recado logo abaixo, que é do servidor.
  if (c.conferir === 'acabou') return { tom: 'aviso', titulo: DA_CORRIDA[c.situacao].nome, texto: 'É a última notícia que tenho dela.' };
  switch (c.situacao) {
    case 'voltou':
      return { tom: 'critico', titulo: 'O pedido voltou', texto: motivo || 'O entregador não conseguiu entregar.' };
    case 'ninguem':
      return { tom: 'aviso', titulo: 'Ninguém aceitou', texto: `${deQuantos(c, 'O pedido voltou', 'Os pedidos voltaram')} para os da casa.${nada}` };
    case 'cancelada':
      return { tom: 'info', titulo: 'Cancelada', texto: `${motivo}${nada}`.trim() || 'O serviço cancelou.' };
    case 'recusada':
      return { tom: 'info', titulo: `${f.O} não aceitou`, texto: `${motivo}${nada}`.trim() };
    case 'entregue':
      return c.atrasoMin > 0
        ? { tom: 'aviso', titulo: 'Entregue com atraso', texto: `${comMaiuscula(depois(c.atrasoMin))}.` }
        : { tom: 'ok', titulo: 'Entregue', texto: c.prometido ? antesDoPrometido(c) : `Às ${horaDe(c.horas.entregou!, c.fuso)}.` };
    case 'a_conferir':
      return { tom: 'aviso', titulo: 'Não sei se foi', texto: c.conferir ? `A resposta ${f.do} se perdeu. Não chamo outra sozinho.` : `Esperando a resposta ${f.do}.` };
    case 'rua':
      return { tom: 'info', titulo: deQuantos(c, 'Com o pedido', 'Com os dois pedidos'), texto: deQuantos(c, 'O cliente acompanha pela página do pedido.', 'Cada cliente acompanha pela página do pedido dele.') };
    default:
      return { tom: 'info', titulo: DA_CORRIDA[c.situacao].nome, texto: previsao(c.servico, horaDe(c.previsto, c.fuso)) };
  }
}
const antesDoPrometido = (c: Corrida): string => {
  const n = minutosAte(c.horas.entregou!, c.prometido!);
  return n ? `${comMaiuscula(minutos(n))} antes do prometido.` : 'Na hora prometida.';
};

/** O que a pessoa copia e manda pelo atendimento do serviço. Nada do cliente vai no texto. */
export function reclamacao(c: Corrida): string {
  const h = (iso: string | null) => (iso ? horaDe(iso, c.fuso) : '');
  return [
    `${osPedidos(c)}, em ${diaInteiro(diaDe(c.horas.pediu!, c.fuso))}.`,
    `O entregador ${c.horas.naLoja ? `chegou à loja às ${h(c.horas.naLoja)}, ` : ''}saiu às ${h(c.horas.pegou)} e entregou às ${h(c.horas.entregou)}.`,
    `O prometido era ${h(c.prometido)}.`,
  ].join(' ');
}
export const podeReclamar = (c: Corrida): boolean => c.situacao === 'entregue' && c.atrasoMin > 0 && !!c.horas.pegou;

// ─── Quanto custa ────────────────────────────────────────────────────────────

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const NO_DIA = ['No domingo', 'Na segunda', 'Na terça', 'Na quarta', 'Na quinta', 'Na sexta', 'No sábado'];
export const nomeDoDia = (d: number): string => comMaiuscula(DIAS[d] ?? '');

/** As corridas por dia da semana, das lojas juntas: o dia de mais corridas primeiro. */
export function porDia(lojas: readonly ContaDaLoja[]): { dia: number; corridas: number }[] {
  const t = new Map<number, number>();
  for (const l of lojas) for (const d of l.dias) t.set(d.dia, (t.get(d.dia) ?? 0) + d.corridas);
  return [...t].map(([dia, corridas]) => ({ dia, corridas })).sort((a, b) => b.corridas - a.corridas || a.dia - b.dia);
}

const umaCasa = (n: number): string => String(Math.round(n * 10) / 10).replace('.', ',');
export type Vale = { titulo: string; texto: string };
/** Vale ter mais um da casa? Nulo: a loja ainda não tem semanas que bastem. */
export function valeMaisUm(l: ContaDaLoja): Vale | null {
  const u = l.umAMais;
  if (!l.basta || !u) return null;
  const titulo = `${l.nome}: ${u.motivo === 'sem_diaria' ? 'não dá para dizer' : u.vale ? 'vale' : 'ainda não'}.`;
  const dias = `${NO_DIA[u.dia]}, o dia de mais ${contaEntregas(l) ? 'entregas de fora' : 'corridas'}, são ${umaCasa(u.porNoite)} por noite.`;
  if (u.motivo === 'sem_diaria') return { titulo, texto: `${dias} Sem uma diária em Delivery › Entregadores, não há com o que comparar.` };
  if (u.aPartirDe == null) return { titulo, texto: `${dias} A corrida de fora sai por menos que o valor de uma entrega do da casa.` };
  return { titulo, texto: `${dias} Um a mais da casa só sai mais barato a partir de ${u.aPartirDe}.` };
}
/** Com dois pedidos numa corrida, a conta é de entregas, e a tela diz isso. Sem nenhuma assim, as duas palavras são o mesmo número. */
const contaEntregas = (l: ContaDaLoja): boolean => l.deFora.entregas > l.deFora.corridas;
export const quantasDeFora = (l: ContaDaLoja): string =>
  contaEntregas(l) ? `${quantos(l.deFora.entregas, 'entrega', 'entregas')} em ${quantos(l.deFora.corridas, 'corrida', 'corridas')}` : quantos(l.deFora.corridas, 'corrida', 'corridas');
export const poucaHistoria = (l: ContaDaLoja): string =>
  l.deFora.corridas || l.semanasDeHistoria ? `${quantos(l.semanasDeHistoria, 'semana', 'semanas')} de corridas até agora.` : 'Nenhuma corrida ainda.';
export const quantoPos = (l: ContaDaLoja): string =>
  `${quantos(l.deFora.corridas, 'corrida', 'corridas')}, ${emReais(l.deFora.centavos)}. A taxa do cliente cobriu ${emReais(l.deFora.taxa)}.`;
/** De onde veio o valor do da casa: o que já foi pago, e o que ainda vai pela regra. */
export const deOndeVeio = (l: ContaDaLoja): string => {
  const { entregas, pagas } = l.daCasa;
  if (!entregas) return 'Nenhuma entrega da casa no período.';
  if (pagas >= entregas) return 'As da casa já foram pagas no acerto.';
  return pagas ? `${contado(pagas)} da casa já pagas no acerto, e ${contado(entregas - pagas)} pela regra de pagamento.` : 'O da casa sai da regra de pagamento: ainda não há acerto fechado.';
};

// ─── Os ajustes ──────────────────────────────────────────────────────────────

export const ajustesNaTela = (v: ValoresDosAjustes): Record<string, string | boolean> => ({
  esperaMin: String(v.esperaMin), tetoPedido: String(v.tetoPedido ?? ''), tetoDia: String(v.tetoDia ?? ''), oferecerPix: v.oferecerPix, juntar: v.juntar, escolha: v.escolha,
});
/** Só o que mudou, com o tipo que a porta lê (V16). */
export function corpoDosAjustes(valores: Record<string, string | number | boolean>, mudaram: readonly string[]): Partial<ValoresDosAjustes> {
  const c: Partial<ValoresDosAjustes> = {};
  for (const k of mudaram) {
    if (k === 'oferecerPix' || k === 'juntar') c[k] = valores[k] === true;
    if (k === 'escolha') c.escolha = valores[k] as Escolha;
    if (k === 'esperaMin' || k === 'tetoPedido' || k === 'tetoDia') c[k] = Number(valores[k]);
  }
  return c;
}
/** O que se sabe do serviço numa loja, em uma frase, com o botão que cabe. O iFood se contrata no Portal; a Lalamove, com a chave já guardada, só se liga. */
export function situacaoDoServico(s: Servico): { texto: string; tom: Tom; botao: 'contratar' | 'ligar' | 'conferir' | null } {
  const { O } = falaDe(s.nome);
  const lalamove = s.id === 'lalamove';
  if (s.ligado && s.resposta === 'pronto') return { texto: s.motivo ? `Ligado. ${s.motivo}` : 'Ligado', tom: 'ok', botao: null };
  if (s.ligado && s.resposta !== 'sem_servico') return { texto: `Ligado. ${O} não respondeu na última vez.`, tom: 'aviso', botao: 'conferir' };
  if (s.ligado) return { texto: lalamove ? (s.motivo ?? NAO_ATENDE) : `${O} diz que a loja não tem o serviço.${s.motivo ? ` ${s.motivo}` : ''}`, tom: 'aviso', botao: 'conferir' };
  if (s.resposta === 'sem_servico') return { texto: s.motivo ?? (lalamove ? NAO_ATENDE : `${O} ainda não mostra o serviço nesta loja.`), tom: 'aviso', botao: lalamove ? 'conferir' : 'contratar' };
  if (s.resposta === 'nao_respondeu') return { texto: s.motivo ?? `${O} não respondeu. Tente de novo.`, tom: 'aviso', botao: 'conferir' };
  return { texto: 'Não ligado', tom: 'neutro', botao: lalamove ? 'ligar' : 'contratar' };
}
const NAO_ATENDE = 'A Lalamove não atende o endereço desta loja.';
/** As lojas que têm a Lalamove: as que a DMS guardou a chave. Sem nenhuma, a tela não fala dela. */
export const comALalamove = <T extends { servicos: readonly Servico[] }>(lojas: readonly T[]): T[] => lojas.filter((l) => l.servicos.some((s) => s.id === 'lalamove'));
export const servicoDe = <S extends Servico>(l: { servicos: readonly S[] }, id: IdDoServico): S | null => l.servicos.find((s) => s.id === id) ?? null;
