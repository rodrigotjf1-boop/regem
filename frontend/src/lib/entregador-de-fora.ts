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
export type Servico = { id: string; nome: string; ligado: boolean; resposta: RespostaDoServico; motivo: string | null };
/** Os valores em R$ vêm nulos para quem não os vê. */
export type LojaNaTela = { id: string; nome: string; fuso: string; temPonto: boolean; gasto: number | null; corridas: number; resta: number | null; servico: Servico };
export type DaCasa = { id: string; nome: string; lojaId: string; situacao: 'na_loja' | 'volta' | 'nao_sei' | 'faltou'; volta: string | null; como: 'posicao' | 'historia' | null };
export type Oferta = { precoId: string; servico: string; centavos: number | null; naLoja: string | null; chega: string; ok: boolean; cabe: boolean; atrasoMin: number };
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
  faltaDado: string[];
  recado: Recado | null;
  corrida: { id: string; situacao: SituacaoDaCorrida; entregador: string | null; chega: string; centavos: number | null } | null;
  ultimaCorrida: { id: string; situacao: SituacaoDaCorrida; motivo: string | null } | null;
};
export type QuemLeva = {
  agora: string;
  valores: boolean;
  podeChamar: boolean;
  ajustes: { esperaMin: number; oferecerPix: boolean; tetoPedido: number | null; tetoDia: number | null };
  lojas: LojaNaTela[];
  casa: DaCasa[];
  pedidos: PedidoPronto[];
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
  deFora: { corridas: number; centavos: number; medio: number | null; taxa: number; pos: number; aConferir: number };
  daCasa: { entregas: number; noites: number; pagas: number; porEntrega: number | null };
  dias: { dia: number; corridas: number }[];
  semanasDeHistoria: number;
  basta: boolean;
  umAMais: { diaria: number; porEntrega: number; dia: number; porNoite: number; aPartirDe: number | null; vale: boolean; motivo: 'sem_diaria' | 'nunca' | null } | null;
};
export type QuantoCusta = { valores: boolean; semanas: number; desde: string | null; lojas: ContaDaLoja[] };

export type ValoresDosAjustes = { esperaMin: number; oferecerPix: boolean; tetoPedido: number | null; tetoDia: number | null };
export type ServicoNosAjustes = Servico & { conferidoEm: string | null };
export type AjustesLidos = { podeMudar: boolean; valores: ValoresDosAjustes; deFabrica: ValoresDosAjustes; lojas: { id: string; nome: string; servico: ServicoNosAjustes }[] };

// ─── O que a porta recebe ────────────────────────────────────────────────────

export const PORQUES = ['Um da casa voltou', 'O cliente cancelou', 'Outro motivo'] as const;
export type Porque = (typeof PORQUES)[number];
export const DIAS_DAS_CORRIDAS = [7, 30, 90] as const;
export const SEMANAS_DA_CONTA = [4, 8, 12] as const;
export const ESPERAS = [0, 5, 8] as const;
export const TETOS_DO_PEDIDO = [1200, 1500, 2000] as const;
export const TETOS_DO_DIA = [4000, 6000, 10000] as const;
export type ComoFoi = 'sim' | 'nao' | 'entregue' | 'cancelada';
/** Com quantas semanas de corridas a conta compara o de fora com o da casa. */
export const SEMANAS_QUE_BASTAM = 4;

/** A recusa de quem viu a tela velha: o pedido ou a corrida mudou, e a tela lê de novo. */
export const PEDE_RELER: ReadonlySet<string> = new Set([
  'PEDIDO_NAO_ENCONTRADO', 'PEDIDO_SAIU', 'JA_TEM_CORRIDA', 'OUTRO_CHAMADO', 'ENDERECO_MUDOU', 'A_RECEBER', 'PEDIDO_DE_FORA', 'JA_TEM_QUEM_LEVA', 'TEM_DA_CASA', 'SEM_HORA', 'SEM_PONTO', 'SEM_SERVICO', 'PRECO_VENCEU',
  'NAO_ESTA_NA_LOJA', 'NAO_SEI_A_HORA', 'JA_PAGO', 'PIX_DESLIGADO', 'CORRIDA_NAO_ENCONTRADA', 'JA_ACABOU', 'JA_ESTA_COM_O_PEDIDO', 'NAO_SEI_SE_FOI', 'NAO_CANCELA_MAIS', 'JA_PEDIU',
  'NADA_A_CONFERIR', 'O_IFOOD_RESPONDEU',
]);

/** O preço mudou entre a tela e o PIN: o novo vem na recusa, e pede outra aprovação. */
export type PrecoNovo = { precoId: string; centavos: number; chega: string };
export function precoDaRecusa(detalhes: unknown): PrecoNovo | null {
  const d = detalhes as Partial<PrecoNovo> | null | undefined;
  return d && typeof d.precoId === 'string' && Number.isInteger(d.centavos) && typeof d.chega === 'string' ? { precoId: d.precoId, centavos: d.centavos!, chega: d.chega } : null;
}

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

/** A melhor oferta que chega a tempo e cabe no teto: o servidor já as traz da mais barata à mais cara. */
export const melhorOferta = (p: Pick<PedidoPronto, 'ofertas'>): Oferta | null => p.ofertas.find((o) => o.ok && o.cabe) ?? null;
/** O pedido que dá para chamar agora. O que o Regem não sabe se alguém da casa leva também vale, se a pessoa pediu o preço. */
export const ofertaParaChamar = (p: PedidoPronto): Oferta | null => (p.situacao === 'fora' || (p.situacao === 'nao_sei' && p.falta === 'volta') ? melhorOferta(p) : null);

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
      return p.corrida?.entregador ? `${p.corrida.entregador}, do iFood` : 'iFood';
    case 'casa':
      if (p.leva) return curto(p.leva);
      if (p.recado?.tipo === 'esperar') return `Esperar ${curto(p.recado.colaborador ?? '')}`;
      return c ? `${curto(c.nome)}, às ${horaDe(c.sai, fuso)}` : 'Um da casa';
    case 'fora': {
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
export type PedeVoce = { pedido: PedidoPronto; titulo: string; texto: string; acoes: AcaoDoPedido[] };

const queNaoDeuCerto = (p: PedidoPronto): string =>
  p.ultimaCorrida?.situacao === 'ninguem' ? 'Ninguém aceitou a última corrida. ' : p.ultimaCorrida?.situacao === 'recusada' ? 'O iFood não aceitou a última corrida. ' : '';
const reais = (c: number | null): string => (c == null ? '' : ` por ${emReais(c)}`);

/** Os pedidos que esperam uma decisão, na ordem do servidor. O que ninguém sabe responder ainda fica na lista, com o motivo. */
export function oQuePedeVoce(r: QuemLeva): PedeVoce[] {
  const sai: PedeVoce[] = [];
  for (const p of r.pedidos) {
    const { fuso, servico } = lojaDe(p, r);
    const titulo = `O pedido ${numeroDe(p)}${comALoja(p.lojaId, r.lojas)}`;
    const poe = (texto: string, acoes: AcaoDoPedido[]) => sai.push({ pedido: p, titulo, texto, acoes });
    if (p.corrida?.situacao === 'a_conferir') {
      poe('Não sei se o iFood recebeu a corrida: a resposta se perdeu. Não chamo outra sozinho.', ['abrir']);
      continue;
    }
    const o = ofertaParaChamar(p);
    const pediu = p.recado?.tipo === 'pedir' ? p.recado : null;
    if (o && (p.situacao === 'fora' || pediu)) {
      const leva = `${o.servico} leva${reais(o.centavos)} e ${o.naLoja ? `chega em ${minutos(minutosAte(r.agora, o.naLoja))}` : `entrega às ${horaDe(o.chega, fuso)}`}.`;
      if (pediu && !r.podeChamar) continue; // já está com o presidente
      if (pediu) poe(`${pediu.quem ? curto(pediu.quem) : 'A gerência'} pediu às ${horaDe(pediu.em, fuso)}. ${leva}`, ['chamar', 'agora_nao']);
      else poe(`${queNaoDeuCerto(p)}${haQuantoPronto(p, r.agora)}. ${leva}`, [r.podeChamar ? 'chamar' : 'pedir']);
      continue;
    }
    if (pediu && r.podeChamar && servico.ligado) {
      poe(`${pediu.quem ? curto(pediu.quem) : 'A gerência'} pediu um de fora às ${horaDe(pediu.em, fuso)}. O preço já venceu.`, ['preco', 'agora_nao']);
      continue;
    }
    if (p.situacao === 'teto' || p.situacao === 'tarde') {
      const c = p.daCasa;
      const fora = p.ofertas[0];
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
const motivoDoPreco = (p: PedidoPronto): string => p.semPreco?.motivo ?? 'O iFood não deu o preço.';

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
      return { tom: co.situacao === 'a_conferir' ? 'aviso' : 'info', titulo: DA_CORRIDA[co.situacao].nome, texto: co.situacao === 'a_conferir' ? 'A resposta do iFood se perdeu. Não chamo outra sozinho.' : `O iFood prevê a entrega às ${horaDe(co.chega, fuso)}.` };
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
      const o = p.ofertas[0];
      return { tom: 'critico', titulo: 'Passa do teto', texto: o.centavos == null || r.ajustes.tetoPedido == null ? 'O de fora custa mais que o teto por pedido.' : `O mais barato é ${emReais(o.centavos)}, e o teto é ${emReais(r.ajustes.tetoPedido)}.` };
    }
    case 'tarde':
      return { tom: 'critico', titulo: 'Ninguém chega a tempo', texto: `O de fora entrega às ${horaDe(p.ofertas[0].chega, fuso)}, ${depois(p.ofertas[0].atrasoMin)}.` };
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

export type QuemPode = { chave: string; nome: string; texto: string; centavos: number | null; selo: { tom: Tom; nome: string } | null };
/** Quem pode levar: o da casa primeiro, depois cada serviço com o preço. */
export function quemPodeLevar(p: PedidoPronto, r: QuemLeva): QuemPode[] {
  const { fuso } = lojaDe(p, r);
  const c = p.daCasa;
  const melhor = melhorOferta(p);
  // "Melhor" compara: sem preço nenhum ainda, o da casa que atrasa não é o melhor de nada.
  const daCasaGanha = !!c && (c.ok || (p.situacao !== 'fora' && p.ofertas.length > 0));
  return [
    ...(c ? [{ chave: c.id, nome: `${curto(c.nome)}, da casa`, texto: `Sai às ${horaDe(c.sai, fuso)}. ${aTempo(c, p, fuso)}.`, centavos: null, selo: daCasaGanha ? MELHOR : null }] : []),
    ...p.ofertas.map((o) => ({
      chave: o.precoId, nome: o.servico, texto: `${o.naLoja ? `Na loja às ${horaDe(o.naLoja, fuso)}. ` : ''}${aTempo(o, p, fuso)}.`, centavos: o.centavos,
      selo: !o.cabe ? { tom: 'critico' as const, nome: 'Acima do teto' } : p.situacao === 'fora' && o === melhor ? MELHOR : null,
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
    perdidas.length ? `Não sei se o iFood recebeu a corrida: ${quais(perdidas)}.` : '',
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
  recusada: { nome: 'O iFood não aceitou', filtro: 'O iFood não aceitou', tom: 'neutro' },
};
export const NA_RUA: ReadonlySet<SituacaoDaCorrida> = new Set(['a_conferir', 'procurando', 'vindo', 'rua']);
export const situacaoNaTela = (c: Pick<Corrida, 'situacao' | 'cancelando'>): { nome: string; tom: Tom } => (c.cancelando ? { nome: 'Cancelando', tom: 'aviso' } : DA_CORRIDA[c.situacao]);

export const osPedidos = (c: Pick<Corrida, 'pedidos'>): string => (c.pedidos.length > 1 ? `Pedidos ${emLista(c.pedidos.map(numeroDe))}` : oPedido(c.pedidos[0] ?? { numero: null }));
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
export const quantoFoi = (c: Pick<Corrida, 'centavos' | 'cobranca'>): { texto: string; apoio: string | null } | null =>
  c.centavos == null ? null : c.cobranca === 'nada' ? { texto: 'Nada', apoio: null } : { texto: emReais(c.centavos), apoio: c.cobranca === 'a_conferir' ? 'A conferir no Portal' : null };

/** O quadro "Agora": as que estão em andamento e as que voltaram hoje. */
export function deAgora(r: AsCorridas): Corrida[] {
  return r.corridas.filter((c) => NA_RUA.has(c.situacao) || (c.situacao === 'voltou' && diaDe(c.horas.pediu!, c.fuso) === diaDe(r.agora, c.fuso)));
}
export function fraseDeAgora(c: Corrida): string {
  const quem = c.entregador ? `${c.entregador}, do ${c.servico}` : c.servico;
  const prometido = c.prometido ? ` Prometido às ${horaDe(c.prometido, c.fuso)}.` : '';
  if (c.cancelando) return `${quem}. O cancelamento foi pedido. Espere a resposta do ${c.servico}.`;
  switch (c.situacao) {
    case 'a_conferir':
      return c.conferir ? 'A resposta se perdeu. Confira no Portal do Parceiro se a corrida está lá.' : 'Esperando a resposta do iFood.';
    case 'procurando':
      return `${c.servico}. Procurando um entregador.${prometido}`;
    case 'vindo':
      return c.horas.naLoja ? `${quem}. Está na loja desde ${horaDe(c.horas.naLoja, c.fuso)}.` : `${quem}. Vindo buscar. Deixe o pedido no balcão.`;
    case 'rua':
      return `${quem}. Com o pedido desde ${horaDe(c.horas.pegou!, c.fuso)}.${prometido}`;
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
  poe(h.pegou, 'Pegou o pedido na loja');
  poe(h.noCliente, 'Chegou ao endereço');
  poe(h.entregou, 'Entregue', c.atrasoMin > 0 ? 'ruim' : 'feito');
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
  if (c.cancelando) return { tom: 'aviso', titulo: 'Cancelando', texto: `Quem confirma é o ${c.servico}. Espere a resposta dele.` };
  switch (c.situacao) {
    case 'voltou':
      return { tom: 'critico', titulo: 'O pedido voltou', texto: motivo || 'O entregador não conseguiu entregar.' };
    case 'ninguem':
      return { tom: 'aviso', titulo: 'Ninguém aceitou', texto: `O pedido voltou para os da casa.${nada}` };
    case 'cancelada':
      return { tom: 'info', titulo: 'Cancelada', texto: `${motivo}${nada}`.trim() || 'O serviço cancelou.' };
    case 'recusada':
      return { tom: 'info', titulo: 'O iFood não aceitou', texto: `${motivo}${nada}`.trim() };
    case 'entregue':
      return c.atrasoMin > 0
        ? { tom: 'aviso', titulo: 'Entregue com atraso', texto: `${comMaiuscula(depois(c.atrasoMin))}.` }
        : { tom: 'ok', titulo: 'Entregue', texto: c.prometido ? antesDoPrometido(c) : `Às ${horaDe(c.horas.entregou!, c.fuso)}.` };
    case 'a_conferir':
      return { tom: 'aviso', titulo: 'Não sei se foi', texto: c.conferir ? 'A resposta do iFood se perdeu. Não chamo outra sozinho.' : 'Esperando a resposta do iFood.' };
    case 'rua':
      return { tom: 'info', titulo: 'Com o pedido', texto: 'O cliente acompanha pela página do pedido.' };
    default:
      return { tom: 'info', titulo: DA_CORRIDA[c.situacao].nome, texto: `O iFood prevê a entrega às ${horaDe(c.previsto, c.fuso)}.` };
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
  const dias = `${NO_DIA[u.dia]}, o dia de mais corridas, são ${umaCasa(u.porNoite)} por noite.`;
  if (u.motivo === 'sem_diaria') return { titulo, texto: `${dias} Sem uma diária em Delivery › Entregadores, não há com o que comparar.` };
  if (u.aPartirDe == null) return { titulo, texto: `${dias} A corrida de fora sai por menos que o valor de uma entrega do da casa.` };
  return { titulo, texto: `${dias} Um a mais da casa só sai mais barato a partir de ${u.aPartirDe}.` };
}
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
  esperaMin: String(v.esperaMin), tetoPedido: String(v.tetoPedido ?? ''), tetoDia: String(v.tetoDia ?? ''), oferecerPix: v.oferecerPix,
});
/** Só o que mudou, com o tipo que a porta lê (V16). */
export function corpoDosAjustes(valores: Record<string, string | number | boolean>, mudaram: readonly string[]): Partial<ValoresDosAjustes> {
  const c: Partial<ValoresDosAjustes> = {};
  for (const k of mudaram) {
    if (k === 'oferecerPix') c.oferecerPix = valores[k] === true;
    if (k === 'esperaMin' || k === 'tetoPedido' || k === 'tetoDia') c[k] = Number(valores[k]);
  }
  return c;
}
/** O que se sabe do serviço numa loja, em uma frase, com o botão que cabe. */
export function situacaoDoServico(s: Servico): { texto: string; tom: Tom; botao: 'contratar' | 'conferir' | null } {
  if (s.ligado && s.resposta === 'pronto') return { texto: s.motivo ? `Ligado. ${s.motivo}` : 'Ligado', tom: 'ok', botao: null };
  if (s.ligado) return { texto: s.resposta === 'sem_servico' ? `O iFood diz que a loja não tem o serviço.${s.motivo ? ` ${s.motivo}` : ''}` : 'Ligado. O iFood não respondeu na última vez.', tom: 'aviso', botao: 'conferir' };
  if (s.resposta === 'sem_servico') return { texto: s.motivo ?? 'O iFood ainda não mostra o serviço nesta loja.', tom: 'aviso', botao: 'contratar' };
  if (s.resposta === 'nao_respondeu') return { texto: s.motivo ?? 'O iFood não respondeu. Tente de novo.', tom: 'aviso', botao: 'conferir' };
  return { texto: 'Não ligado', tom: 'neutro', botao: 'contratar' };
}
