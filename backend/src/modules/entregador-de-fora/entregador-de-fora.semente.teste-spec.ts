// SÓ PARA SPECS (o jest só roda `.spec.ts`) — a noite do protótipo dentro do Postgres, e um iFood e uma Lalamove de mentira que respondem como a
// documentação oficial de cada um mostra. Tudo inventado: as pessoas, as ruas, os telefones, as chaves e as lojas, que ficam no meio do oceano.
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { cifrar } from '../../common/cifra-segredo';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { inserir, type Consulta } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { bancoDaNuvem, type BancoDaNuvem } from '../dados-da-loja/banco-da-nuvem.teste-spec';
import { DeliveryService } from '../delivery/delivery.service';
import { EntregadorService } from '../entregador/entregador.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { IfoodService } from '../integracoes/ifood/ifood.service';
import { aCasa } from '../lucro-do-prato/lucro.semente.teste-spec';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { AcompanharLalamoveService } from './acompanhar.service';
import { AjustesDoDeForaService } from './ajustes.service';
import { ChamarDeForaService } from './chamar.service';
import { viagem } from './contas';
import { CorridasDeForaService } from './corridas.service';
import { DaCasaService } from './da-casa.service';
import { EntregadorDeForaConsoleController } from './entregador-de-fora-console.controller';
import { EntregadorDeForaConsoleService } from './entregador-de-fora-console.service';
import { EntregadorDeForaController } from './entregador-de-fora.controller';
import { EntregadorDeForaRotina } from './entregador-de-fora.rotina';
import { EntregadorParaAvisarService } from './entregador-para-avisar.service';
import { EntregadorPeloMisterService } from './entregador-pelo-mister.service';
import { ListaDoDeForaService } from './lista.service';
import { MapaDaEntregaService } from './mapa.service';
import { PassosDaCorridaService } from './passos.service';
import { EntregadorDeForaPinService } from './pin.service';
import { PortaDaLalamoveService } from './porta-da-lalamove.service';
import { PortaDoIfoodService } from './porta.service';
import { PortasDeEntregaService } from './portas.service';
import { PrecosDoDeForaService } from './precos.service';
import { QuantoCustaService } from './quanto-custa.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export { PIN, PIN_ERRADO, recusado, recusaPelaPorta } from '../lucro-do-prato/lucro.semente.teste-spec';

// ── o relógio e o mapa do desenho ───────────────────────────────────────────────────────

/** A sexta-feira do protótipo. Tudo recebe esta hora: nenhum teste depende do dia em que roda. */
export const HOJE = '2027-09-17';
export const as = (hora: string, dia = HOJE): Date => new Date(`${dia}T${hora}:00-03:00`);
export const AGORA = as('20:14');
export const depois = (minutos: number, de = AGORA): Date => new Date(de.getTime() + minutos * 60_000);
export const horaDe = (t: string | Date | null | undefined): string | null => (t == null ? null : new Date(new Date(t).getTime() - 3 * 3_600_000).toISOString().slice(11, 16));
/** A noite de trabalho de hoje é a que vale até as 6h: o mesmo dia da semana, `n` semanas atrás. */
export const semanasAtras = (n: number, dias = 0): string => new Date(Date.parse(`${HOJE}T12:00:00Z`) - (7 * n + dias) * 86_400_000).toISOString().slice(0, 10);

/** Quantos quilômetros pela rua em linha reta para o norte (sem o mapa de ruas, a conta é a linha reta vezes 1,3). */
const GRAU = 1.3 * ((6371 * Math.PI) / 180);
export const LOJAS = { c: { nome: 'Loja Centro', lat: -12, lng: -28 }, n: { nome: 'Loja Norte', lat: -14, lng: -29 } } as const;
export type Sigla = keyof typeof LOJAS;
export const aKm = (loja: Sigla, km: number): { lat: number; lng: number } => ({ lat: LOJAS[loja].lat + km / GRAU, lng: LOJAS[loja].lng });

// ── o iFood de mentira ──────────────────────────────────────────────────────────────────

export type Chamada = { metodo: string; caminho: string; corpo: any; chave: string | null };
type Resposta = { status: number; corpo?: unknown };
/** O que ele responde quando o teste não manda outra coisa. Uma função pode lançar: é a rede que caiu. */
type Responde = (c: Chamada) => Resposta | Promise<Resposta>;
export type PortaDele = 'preco' | 'chamar' | 'motivos' | 'cancelar' | 'detalhe';

export const MOTIVOS = [{ cancelCodeId: 501, description: 'PROBLEMAS DE SISTEMA' }, { cancelCodeId: 504, description: 'RESTAURANTE SEM MOTOBOY' }];
export const semResposta = (): never => {
  throw Object.assign(new Error('tempo esgotado'), { name: 'TimeoutError' });
};
/** A conexão nem abriu: o pedido com certeza não saiu. */
export const semConexao = (): never => {
  throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('recusada'), { code: 'ECONNREFUSED' }) });
};
export const recusaDele = (code: string, status = 400): Responde => () => ({ status, corpo: { error: { code, message: 'x' } } });

/**
 * O iFood Sob Demanda como a documentação o descreve (V20). Qualquer outro endereço reprova o teste: nada daqui sai para a internet.
 */
export class IfoodDeMentira {
  chamadas: Chamada[] = [];
  /** O preço de cada ponto do mapa: centavos e minutos até a porta. */
  readonly precos = new Map<string, { centavos: number; minutos: number }>();
  responde: Partial<Record<PortaDele, Responde>> = {};
  private n = 0;
  /** A hora do teste, para a validade do preço. */
  agora = AGORA;

  static ponto = (p: { lat: number; lng: number }): string => `${Number(p.lat).toFixed(5)},${Number(p.lng).toFixed(5)}`;
  das(porta: PortaDele): Chamada[] {
    return this.chamadas.filter((c) => this.qual(c) === porta);
  }
  limpar(): void {
    this.chamadas = [];
    this.responde = {};
    this.agora = AGORA;
    this.precos.clear();
  }

  private qual(c: Pick<Chamada, 'metodo' | 'caminho'>): PortaDele | null {
    if (/^\/shipping\/v1\.0\/merchants\/[^/]+\/deliveryAvailabilities\?/.test(c.caminho) && c.metodo === 'GET') return 'preco';
    if (/^\/shipping\/v1\.0\/merchants\/[^/]+\/orders$/.test(c.caminho) && c.metodo === 'POST') return 'chamar';
    if (/^\/shipping\/v1\.0\/orders\/[^/]+\/cancellationReasons$/.test(c.caminho) && c.metodo === 'GET') return 'motivos';
    if (/^\/shipping\/v1\.0\/orders\/[^/]+\/cancel$/.test(c.caminho) && c.metodo === 'POST') return 'cancelar';
    if (/^\/order\/v1\.0\/orders\/[^/]+$/.test(c.caminho) && c.metodo === 'GET') return 'detalhe';
    return null;
  }

  private readonly deFabrica: Record<PortaDele, Responde> = {
    preco: (c) => {
      const q = new URLSearchParams(c.caminho.split('?')[1]);
      const p = this.precos.get(IfoodDeMentira.ponto({ lat: Number(q.get('latitude')), lng: Number(q.get('longitude')) })) ?? { centavos: 1000, minutos: 15 };
      return {
        status: 200,
        corpo: {
          id: `cotacao-${++this.n}`, expirationAt: new Date(this.agora.getTime() + 86_400_000).toISOString(), createdAt: this.agora.toISOString(), distance: 2100, preparationTime: 0,
          quote: { grossValue: p.centavos / 100, discount: 0, raise: 0, netValue: p.centavos / 100 }, deliveryTime: { min: Math.max(60, p.minutos * 60 - 300), max: p.minutos * 60 },
          hasPaymentMethods: false, paymentMethods: [],
        },
      };
    },
    chamar: () => {
      const id = `ifood-${randomUUID()}`;
      return { status: 202, corpo: { id, trackingUrl: `https://acompanhe.ifood.test/${id}` } };
    },
    motivos: () => ({ status: 200, corpo: MOTIVOS }),
    cancelar: () => ({ status: 202 }),
    detalhe: () => ({ status: 404, corpo: {} }),
  };

  readonly fetch = async (url: unknown, init: any = {}): Promise<Response> => {
    const u = new URL(String(url));
    const c: Chamada = {
      metodo: String(init.method ?? 'GET').toUpperCase(), caminho: u.pathname + u.search, corpo: typeof init.body === 'string' ? JSON.parse(init.body) : null,
      chave: new Headers(init.headers).get('Idempotency-Key'),
    };
    const porta = u.host === 'merchant-api.ifood.com.br' ? this.qual(c) : null;
    if (!porta) throw new Error(`o teste tentou sair para ${u.host}${u.pathname}`);
    this.chamadas.push(c);
    const r = await (this.responde[porta] ?? this.deFabrica[porta])(c);
    return new Response(r.corpo === undefined || [202, 204].includes(r.status) && r.corpo === undefined ? null : JSON.stringify(r.corpo), { status: r.status });
  };
}

/** Um aviso da fila do iFood, como a documentação mostra. */
export const avisoDele = (pedido: string, fullCode: string, em: Date = AGORA, metadata: Record<string, unknown> = {}, id: string = randomUUID()) => ({
  id, orderId: pedido, merchantId: 'loja-do-teste', fullCode, code: fullCode, createdAt: em.toISOString(), salesChannel: 'POS', metadata,
});

// ── a Lalamove de mentira ───────────────────────────────────────────────────────────────

/** Inventadas: abrem só a porta de mentira daqui. */
export const CHAVE_DELA = { chave: 'pk_test_chave-de-mentira-0000', segredo: 'sk_test_segredo-de-mentira' };
export type PortaDela = 'cidades' | 'preco' | 'chamar' | 'ver' | 'entregador' | 'cancelar';
export const erroDela = (status: number, id: string): Responde => () => ({ status, corpo: { errors: [{ id, message: 'x' }] } });
type CorridaDela = { situacao: string; entregador: string; total: number; pagina: string; corpo: any };

/** A Lalamove como a documentação da versão 3 a descreve (V20): ela confere a assinatura de cada pedido, e o que não for da lista dela reprova. */
export class LalamoveDeMentira {
  chamadas: Chamada[] = [];
  /** O preço de cada caminho: um ponto, ou dois na ordem, separados por "|". Em centavos. */
  readonly precos = new Map<string, number>();
  readonly corridas = new Map<string, CorridaDela>();
  readonly nomes = new Map<string, string>();
  private readonly cotacoes = new Map<string, { total: number; valeAte: Date }>();
  responde: Partial<Record<PortaDela, Responde>> = {};
  /** As cidades que ela atende. */
  cidades = ['Cidade do Teste', 'Outra Cidade'];
  agora = AGORA;
  private n = 0;

  limpar(): void {
    this.chamadas = [];
    this.responde = {};
    this.agora = AGORA;
    this.cidades = ['Cidade do Teste', 'Outra Cidade'];
    this.precos.clear();
  }
  das = (porta: PortaDela): Chamada[] => this.chamadas.filter((c) => this.qual(c) === porta);
  /** O que aconteceu do lado dela com a corrida, sem avisar ninguém. */
  mudar(id: string, situacao: string, entregador = ''): void {
    Object.assign(this.corridas.get(id)!, { situacao, entregador });
  }
  static caminho = (...pontos: { lat: number; lng: number }[]): string => pontos.map(IfoodDeMentira.ponto).join('|');

  private qual({ metodo, caminho }: Pick<Chamada, 'metodo' | 'caminho'>): PortaDela | null {
    const de = `${metodo} ${caminho}`;
    if (de === 'GET /v3/cities') return 'cidades';
    if (de === 'POST /v3/quotations') return 'preco';
    if (de === 'POST /v3/orders') return 'chamar';
    if (/^GET \/v3\/orders\/[^/]+\/drivers\/[^/]+$/.test(de)) return 'entregador';
    if (/^GET \/v3\/orders\/[^/]+$/.test(de)) return 'ver';
    return /^DELETE \/v3\/orders\/[^/]+$/.test(de) ? 'cancelar' : null;
  }
  private daqui = (c: Chamada): CorridaDela | undefined => this.corridas.get(decodeURIComponent(c.caminho.split('/')[3]));
  private aCorrida = (id: string, x: CorridaDela) => ({
    data: {
      orderId: id, quotationId: x.corpo.quotationId, priceBreakdown: { base: '8', total: (x.total / 100).toFixed(2), currency: 'BRL' }, driverId: x.entregador, shareLink: x.pagina, status: x.situacao,
      distance: { value: '2100', unit: 'm' }, stops: [], metadata: x.corpo.metadata,
    },
  });
  private readonly semCorrida = { status: 404, corpo: { message: 'ERR_ORDER_NOT_FOUND' } };

  private readonly deFabrica: Record<PortaDela, Responde> = {
    cidades: () => ({
      status: 200,
      corpo: {
        data: this.cidades.map((name) => ({
          locode: 'BR TST', name,
          services: [{ key: 'CARRO', description: 'Até 200 kg', load: { value: '200', unit: 'kg' } }, { key: 'LALAPRO', description: 'Motocicleta', load: { value: '20', unit: 'kg' } }],
        })),
      },
    }),
    preco: (c) => {
      const { stops, serviceType } = c.corpo.data;
      const centavos = this.precos.get(LalamoveDeMentira.caminho(...stops.slice(1).map((s: any) => ({ lat: Number(s.coordinates.lat), lng: Number(s.coordinates.lng) })))) ?? 1300;
      const id = `cotacao-dela-${++this.n}`, valeAte = new Date(this.agora.getTime() + 5 * 60_000);
      this.cotacoes.set(id, { total: centavos, valeAte });
      return {
        status: 201,
        corpo: {
          data: {
            quotationId: id, expiresAt: valeAte.toISOString(), serviceType, language: 'pt_BR', isRouteOptimized: false,
            stops: stops.map((s: any, i: number) => ({ stopId: `${id}-parada-${i}`, ...s })), priceBreakdown: { base: '8', total: (centavos / 100).toFixed(2), currency: 'BRL' },
            distance: { value: '2100', unit: 'm' },
          },
        },
      };
    },
    chamar: (c) => {
      const id = `lala-${randomUUID()}`, corpo = c.corpo.data, cotacao = this.cotacoes.get(corpo.quotationId);
      // A cotação errada ou vencida não serve, nem pelo mesmo preço.
      if (!cotacao || cotacao.valeAte <= this.agora) return { status: 422, corpo: { errors: [{ id: 'ERR_INVALID_QUOTATION_ID', message: 'x' }] } };
      const nova: CorridaDela = { situacao: 'ASSIGNING_DRIVER', entregador: '', total: cotacao.total, pagina: `https://acompanhe.lalamove.test/${id}`, corpo };
      this.corridas.set(id, nova);
      return { status: 201, corpo: this.aCorrida(id, nova) };
    },
    ver: (c) => {
      const x = this.daqui(c);
      return x ? { status: 200, corpo: this.aCorrida(c.caminho.split('/')[3], x) } : this.semCorrida;
    },
    entregador: (c) => {
      const id = c.caminho.split('/')[5];
      return { status: 200, corpo: { data: { driverId: id, name: this.nomes.get(id) ?? 'Wagner Inventado', phone: '+5511900000000', plateNumber: 'AAA0000', photo: '' } } };
    },
    cancelar: (c) => {
      const x = this.daqui(c);
      if (!x) return this.semCorrida;
      x.situacao = 'CANCELED';
      return { status: 204 };
    },
  };

  readonly fetch = async (url: unknown, init: any = {}): Promise<Response> => {
    const u = new URL(String(url));
    const corpo = typeof init.body === 'string' ? init.body : '';
    const c: Chamada = { metodo: String(init.method ?? 'GET').toUpperCase(), caminho: u.pathname + u.search, corpo: corpo ? JSON.parse(corpo) : null, chave: null };
    const porta = this.qual(c);
    if (!porta) throw new Error(`o teste pediu à Lalamove o que ela não tem: ${c.metodo} ${c.caminho}`);
    this.chamadas.push(c);
    const h = new Headers(init.headers);
    const [, chave, ms, dita] = /^hmac ([^:]+):(\d{13}):([0-9a-f]{64})$/.exec(h.get('Authorization') ?? '') ?? [];
    const certa = createHmac('sha256', CHAVE_DELA.segredo).update(`${ms}\r\n${c.metodo}\r\n${c.caminho}\r\n\r\n${corpo}`).digest('hex');
    if (chave !== CHAVE_DELA.chave || dita !== certa || h.get('Market') !== 'BR' || !h.get('Request-ID')) return new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 });
    const r = await (this.responde[porta] ?? this.deFabrica[porta])(c);
    return new Response(r.corpo === undefined ? null : JSON.stringify(r.corpo), { status: r.status });
  };
}

// ── os serviços, montados como o módulo os monta ────────────────────────────────────────

export type Mensagem = { para: string; texto: string };
export function servicosDo(db: any) {
  const mensagens: Mensagem[] = [];
  const auditoria = new AuditoriaService(db);
  const eventos = new EventEmitter2();
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const pelaLoja: any = { enviar: async (_t: string, para: string, texto: string) => void mensagens.push({ para, texto }) };
  const nada = undefined;
  const delivery = new DeliveryService(db, vendas, producao, beneficio(), beneficio(), eventos, { flashPedidos: () => undefined } as any, nada, nada, nada, nada, nada, auditoria, nada, pelaLoja);
  const entregador = new EntregadorService(db, delivery, {} as any, auditoria);
  const ifood = new IfoodService(db);
  const mapa = new MapaDaEntregaService(db); // sem o serviço que procura o endereço na internet: o ponto de cada pedido já está no banco
  const porta = new PortaDoIfoodService(ifood);
  const lalamove = new PortaDaLalamoveService(db);
  const portas = new PortasDeEntregaService(porta, lalamove);
  const lista = new ListaDoDeForaService(db, new DaCasaService(db, mapa), mapa);
  const precos = new PrecosDoDeForaService(db, lista, portas);
  const pin = new EntregadorDeForaPinService(db, auditoria);
  const passos = new PassosDaCorridaService(db, porta, delivery, auditoria);
  const acompanhar = new AcompanharLalamoveService(db, lalamove, passos);
  const corridas = new CorridasDeForaService(db, portas, passos, acompanhar, auditoria);
  const chamar = new ChamarDeForaService(db, lista, precos, portas, pin, delivery, auditoria);
  const quanto = new QuantoCustaService(db, entregador);
  const ajustes = new AjustesDoDeForaService(db, portas, auditoria);
  ifood.definirSobDemanda((ig, ev) => passos.aviso(ig, ev));
  return {
    mensagens, auditoria, delivery, entregador, ifood, porta, lalamove, lista, precos, pin, passos, acompanhar, corridas, chamar, quanto, ajustes, rotina: new EntregadorDeForaRotina(db, portas, passos, acompanhar),
    controlador: new EntregadorDeForaController(lista, precos, chamar, corridas, quanto, ajustes, pin), console: new EntregadorDeForaConsoleController(new EntregadorDeForaConsoleService(db, lalamove)),
    // O que o Mister usa: as mesmas peças da tela.
    mister: new EntregadorPeloMisterService(db, lista, precos, chamar, corridas, quanto), avisa: new EntregadorParaAvisarService(db, lista, precos),
  };
}
export type Servicos = ReturnType<typeof servicosDo>;

// ── a empresa do teste ──────────────────────────────────────────────────────────────────

export type NovoPedido = {
  loja?: Sigla;
  numero?: number;
  /** A hora em que ficou pronto e a prometida ao cliente. */
  pronto?: string;
  prometido?: string;
  km?: number | null;
  /** O preço e os minutos até a porta que o iFood dá para este endereço. */
  ifood?: [centavos: number, minutos: number];
  /** O preço que a Lalamove dá para este endereço, em centavos. A hora ela não diz. */
  lalamove?: number;
  receber?: 'dinheiro' | 'credito' | null;
  /** Em reais, como o cadastro grava. */
  taxa?: number;
  total?: number;
  /** Qualquer outra coluna de `pedido_externo`. */
  mais?: Record<string, unknown>;
};
/** O tempo de entrega das duas lojas: a hora prometida do pedido do cardápio é a entrada mais isto. */
const TEMPO_DE_ENTREGA = 60;
const RUA = { endereco_rua: 'Rua das Andorinhas', endereco_bairro: 'Centro', endereco_cidade: 'Cidade do Teste', endereco_uf: 'SP', endereco_cep: '01000000' };

export class Rede {
  constructor(readonly q: Consulta, readonly t: string, readonly lojas: Record<Sigla, string>, readonly ele: IfoodDeMentira, readonly ela: LalamoveDeMentira) {}
  private seq = 400;
  presidente!: AuthUser;
  gerente!: AuthUser;
  readonly casa: Record<string, string> = {};

  readonly da = (linha: Record<string, unknown>) => ({ tenant_id: this.t, ...linha });
  pessoa = (nome: string, categoria: string, o: { unidade?: string | null; valores?: boolean; pin?: boolean } = {}): Promise<AuthUser> => aCasa(this.q, this.t, Object.values(this.lojas)).pessoa(nome, categoria, o);

  /** Um pedido pronto do cardápio, pago, com o endereço no mapa. */
  async pedido(o: NovoPedido = {}): Promise<string> {
    const { loja = 'c', numero = ++this.seq, pronto = '20:06', prometido = '20:45', km = 2.1, receber = null, taxa = 6, total = 48 } = o;
    const ate = as(prometido);
    const id = await inserir(this.q, 'pedido_externo', this.da({
      unidade_id: this.lojas[loja], canal: 'cardapio', tipo: 'entrega', status: 'pronto', numero, display_id: `C-${numero}`, external_id: randomUUID(), itens: [], total, taxa_entrega: taxa,
      criado_em: depois(-TEMPO_DE_ENTREGA, ate).toISOString(), confirmado_em: depois(-TEMPO_DE_ENTREGA, ate).toISOString(),
      // Dois no mesmo minuto saem na ordem do número, como os de verdade saem na ordem em que a cozinha os marcou.
      pronto_em: new Date(as(pronto).getTime() + numero).toISOString(),
      pago: !receber, status_pagamento: receber ? 'na_entrega' : 'aprovado', forma_pagamento: receber ?? 'pix',
      cliente_nome: 'Cliente Inventado do Teste', cliente_telefone: `1190000${String(numero).padStart(4, '0')}`, endereco_numero: String(numero), ...RUA, ...o.mais,
    }));
    if (km != null) {
      const p = aKm(loja, km);
      await this.q('insert into entregador_chegada (tenant_id, pedido_id, lat, lng) values ($1, $2, $3, $4)', [this.t, id, p.lat, p.lng]);
      if (o.ifood) this.ele.precos.set(IfoodDeMentira.ponto(p), { centavos: o.ifood[0], minutos: o.ifood[1] });
      if (o.lalamove != null) this.ela.precos.set(LalamoveDeMentira.caminho(p), o.lalamove);
    }
    return id;
  }

  /**
   * Alguém da casa no turno da noite desta loja. `faltou`: a falta marcada na Escala. `volta`: daqui a quantos minutos chega à loja, com um
   * pedido na rua e a posição do app; nulo: está com um pedido na rua, e ninguém sabe onde.
   */
  async entregador(nome: string, loja: Sigla, o: { faltou?: boolean; volta?: number | null; naRua?: boolean } = {}): Promise<string> {
    const funcao = await inserir(this.q, 'funcao', this.da({ nome: 'Entregador', categoria: 'execucao' }));
    const id = await inserir(this.q, 'colaborador', this.da({ nome, unidade_id: this.lojas[loja], vinculo: 'clt', status: 'ativo', funcao_id: funcao }));
    this.casa[nome] = id;
    await this.noTurno(id, loja, o.faltou ? 'falta_injustificada' : 'presente');
    const posicao = (km: number) => {
      const p = aKm(loja, km);
      return this.q('insert into entregador_posicao (colaborador_id, tenant_id, lat, lng, atualizado_em) values ($1, $2, $3, $4, $5)', [id, this.t, p.lat, p.lng, depois(-1).toISOString()]);
    };
    if (o.volta != null && o.naRua === false) await posicao(o.volta / 2.6);
    else if (o.volta !== undefined) {
      // A porta fica na metade do caminho que falta: 4 minutos, 2,6 por quilômetro e 3 na porta.
      const falta = o.volta == null ? 4 : (o.volta - 7) / 2.6;
      await this.pedido({ loja, km: falta / 2, mais: { status: 'despachado', entregador_id: id, entregador_nome: nome, despachado_em: depois(-10).toISOString() } });
      if (o.volta != null) await posicao(falta);
    }
    return id;
  }
  private turnos = new Map<Sigla, { turno: string; setor: string; funcao: string }>();
  async noTurno(pessoa: string, loja: Sigla, presenca: string, dia = HOJE): Promise<void> {
    let t = this.turnos.get(loja);
    if (!t) {
      const unidade_id = this.lojas[loja];
      t = {
        turno: await inserir(this.q, 'turno', this.da({ unidade_id, nome: 'Noite', hora_inicio: '18:00', hora_fim: '02:00' })),
        setor: await inserir(this.q, 'setor', this.da({ unidade_id, nome: 'Entrega' })),
        funcao: await inserir(this.q, 'funcao', this.da({ nome: 'Entregador da noite', categoria: 'execucao' })),
      };
      this.turnos.set(loja, t);
    }
    // Uma vaga (etiqueta) por pessoa: cada vaga recebe uma pessoa por dia.
    const etiqueta = await inserir(this.q, 'etiqueta', this.da({ unidade_id: this.lojas[loja], setor_id: t.setor, funcao_id: t.funcao, sigla: `E${++this.seq}` }));
    await inserir(this.q, 'escala_alocacao', this.da({ unidade_id: this.lojas[loja], data: dia, turno_id: t.turno, etiqueta_id: etiqueta, colaborador_id: pessoa, tipo: 'titular', status: 'ativa', presenca }));
  }

  ligarIfood(loja: Sigla = 'c', ligado = true): Promise<any[]> {
    return this.q(
      `insert into entrega_fora_servico (unidade_id, servico, tenant_id, ligado, resposta, conferido_em) values ($1, 'ifood', $2, $3, 'pronto', now())
       on conflict (unidade_id, servico) do update set ligado = excluded.ligado`,
      [this.lojas[loja], this.t, ligado],
    );
  }
  /** A Lalamove com a credencial guardada, como o console a deixa, e ligada nesta loja. `telefone`: o da loja, que ela passa ao entregador. */
  async ligarLalamove(loja: Sigla = 'c', o: { ligado?: boolean; telefone?: string | null } = {}): Promise<void> {
    await this.q('update cardapio_config set contato_loja = $2 where unidade_id = $1', [this.lojas[loja], o.telefone === undefined ? '(11) 3000-0000' : o.telefone]);
    await this.q(
      `insert into entrega_fora_servico (unidade_id, servico, tenant_id, ligado, resposta, conferido_em, credencial, credencial_final, ambiente, credencial_em, credencial_por)
       values ($1, 'lalamove', $2, $3, 'pronto', now(), $4, '0000', 'teste', now(), 'Suporte do Teste')
       on conflict (unidade_id, servico) do update set ligado = excluded.ligado`,
      [this.lojas[loja], this.t, o.ligado ?? true, cifrar(JSON.stringify(CHAVE_DELA))],
    );
  }
  /** Passa a ligação do iFood da empresa para esta loja, com o Sob Demanda ligado nela. */
  async ifoodNa(loja: Sigla): Promise<any[]> {
    await this.ligarIfood(loja);
    return this.q(`update integracao set unidade_id = $2, merchant_id = $3 where tenant_id = $1`, [this.t, this.lojas[loja], `merchant-${this.lojas[loja]}`]);
  }
  /** Os valores do pedido direto do banco. */
  async noBanco(pedido: string): Promise<any> {
    return (await this.q('select * from pedido_externo where id = $1', [pedido]))[0];
  }
  /**
   * Uma corrida com as horas que se quiser, e o pedido dela. `horas`: cada coluna de hora com "20:31" do próprio dia. Sem `centavos`, nada foi
   * cobrado.
   */
  async corridaFeita(loja: Sigla, dia: string, o: { numero?: number; centavos?: number; taxa?: number; prometido?: string; horas: Record<string, string>; pedido?: Record<string, unknown>; mais?: Record<string, unknown> }): Promise<string> {
    const { numero = ++this.seq, centavos = 0, taxa = 8, prometido = '20:45', horas } = o;
    const em = Object.fromEntries(Object.entries(horas).map(([k, v]) => [k, as(v, dia).toISOString()]));
    const pedido = await this.pedido({ loja, numero, taxa, mais: { criado_em: as('19:00', dia).toISOString(), status: em.entregou_em ? 'concluido' : 'pronto', entregue_em: em.entregou_em ?? null, concluido_em: em.entregou_em ?? null, ...o.pedido } });
    const fim = em.entregou_em ?? em.voltou_em ?? em.cancelou_em ?? em.ninguem_em ?? em.recusou_em ?? null;
    const corrida = await inserir(this.q, 'entrega_fora_corrida', this.da({
      unidade_id: this.lojas[loja], servico: 'ifood', chave: randomUUID(), dia, cotacao_id: 'cotacao', aprovado_centavos: centavos || 1100, centavos: centavos || 1100, cobranca: centavos ? 'valor' : 'nada',
      prev_chega_em: as(prometido, dia).toISOString(), prometido_em: as(prometido, dia).toISOString(), externo_id: `ifood-${randomUUID()}`, registrada_em: em.pediu_em, quem_id: this.presidente.colaboradorId, quem_nome: 'Helena',
      ...em, fim_em: fim, ...o.mais,
    }));
    await this.q('insert into entrega_fora_corrida_pedido (corrida_id, pedido_id, tenant_id, viva) values ($1, $2, $3, $4)', [corrida, pedido, this.t, !fim]);
    return corrida;
  }
  corridas = (): Promise<any[]> => this.q('select * from entrega_fora_corrida where tenant_id = $1 order by pediu_em, id', [this.t]);
  trilha = async (acao: string): Promise<any[]> => (await this.q('select detalhe from audit_log where tenant_id = $1 and acao = $2 order by created_at, seq', [this.t, acao])).map((l) => l.detalhe);
}

// ── a bancada ───────────────────────────────────────────────────────────────────────────

const CHAVES_DO_AMBIENTE = ['EDGE_MODE', 'ENTREGADOR_DE_FORA', 'SEGREDOS_CHAVE', 'OSRM_URL', 'IFOOD_CLIENT_ID', 'IFOOD_CLIENT_SECRET'];

export type Bancada = {
  banco: BancoDaNuvem;
  pool: Pool;
  db: any;
  q: Consulta;
  s: Servicos;
  ele: IfoodDeMentira;
  ela: LalamoveDeMentira;
  nome: string;
  /** Uma empresa com as duas lojas do desenho, o presidente com o PIN e o gerente da Loja Norte. Sem pedido e sem entregador. */
  rede(): Promise<Rede>;
  /** Segura uma trava noutra conexão até `quantas` desta spec ficarem na fila atrás dela, e só então solta (V72). */
  comTudoNaFila(segurar: (c: PoolClient) => Promise<unknown>, quantas: number, disparar: () => Promise<unknown>[]): Promise<PromiseSettledResult<any>[]>;
  fechar(): Promise<void>;
};

/** `jaPronto`: um banco que outra prova já montou, e que ela mesma fecha. */
export async function bancada(qual: string, jaPronto?: BancoDaNuvem): Promise<Bancada> {
  const antes = Object.fromEntries(CHAVES_DO_AMBIENTE.map((k) => [k, process.env[k]]));
  delete process.env.EDGE_MODE;
  delete process.env.OSRM_URL;
  process.env.ENTREGADOR_DE_FORA = '1';
  process.env.SEGREDOS_CHAVE ||= randomBytes(32).toString('base64');
  process.env.IFOOD_CLIENT_ID = 'app-do-teste';
  process.env.IFOOD_CLIENT_SECRET = 'segredo-do-teste';
  const nome = `defora_${qual}_${process.pid}`;
  const banco = jaPronto ?? (await bancoDaNuvem(`defora_${qual}`));
  const pool = new Pool({ connectionString: banco.url, max: 8, application_name: nome });
  const db: any = drizzle(pool, { schema });
  const q: Consulta = async (texto, valores = []) => (await pool.query(texto, valores as any[])).rows;
  const ele = new IfoodDeMentira(), ela = new LalamoveDeMentira();
  const espiao = jest.spyOn(globalThis, 'fetch').mockImplementation(((url: unknown, init: any) => (new URL(String(url)).host === 'rest.sandbox.lalamove.com' ? ela : ele).fetch(url, init)) as any);

  return {
    banco, pool, db, q, ele, ela, nome, s: servicosDo(db),
    rede: async () => {
      const t = randomUUID();
      await inserir(q, 'empresa', { id: t, nome: 'Rede de Teste' });
      const lojas = {} as Record<Sigla, string>;
      for (const k of ['c', 'n'] as const) {
        lojas[k] = await inserir(q, 'unidade', { tenant_id: t, nome: LOJAS[k].nome });
        await inserir(q, 'cardapio_config', {
          tenant_id: t, unidade_id: lojas[k], token: randomUUID(), nome_publico: LOJAS[k].nome, tempo_entrega_min: TEMPO_DE_ENTREGA, tempo_retirada_min: 30, end_lat: LOJAS[k].lat, end_lng: LOJAS[k].lng,
          end_cidade: 'Cidade do Teste', end_estado: 'SP', provedor: 'evolution',
        });
      }
      // Uma ligação por empresa (`uq_integracao_tenant_canal`): hoje o Regem liga o iFood numa loja só. Aqui, a Loja Centro (ver `ifoodNa`).
      await inserir(q, 'integracao', {
        tenant_id: t, unidade_id: lojas.c, canal: 'ifood', ativo: true, merchant_id: `merchant-${lojas.c}`, token: 'acesso-do-teste', config: { tokenExp: Date.now() + 86_400_000 },
      });
      const r = new Rede(q, t, lojas, ele, ela);
      r.presidente = await r.pessoa('Helena', 'presidente', { valores: true, pin: true });
      r.gerente = await r.pessoa('Marcos', 'gerente', { unidade: lojas.n, valores: true, pin: true });
      return r;
    },
    comTudoNaFila: async (segurar, quantas, disparar) => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await segurar(c);
        const { pid } = (await c.query('select pg_backend_pid() as pid')).rows[0];
        const todas = Promise.allSettled(disparar());
        for (let vez = 0; ; vez++) {
          const [{ n }] = await q(
            `with recursive presos as (
               select pid from pg_stat_activity where application_name = $2 and $1 = any(pg_blocking_pids(pid))
               union select a.pid from pg_stat_activity a join presos p on p.pid = any(pg_blocking_pids(a.pid)) where a.application_name = $2)
             select count(*)::int as n from presos`,
            [pid, nome],
          );
          if (n >= quantas) break;
          if (vez > 400) throw new Error(`só ${n} na fila`);
          await new Promise((ok) => setTimeout(ok, 25));
        }
        await c.query('commit');
        return await todas;
      } finally {
        await c.query('rollback').catch(() => undefined);
        c.release();
      }
    },
    fechar: async () => {
      espiao.mockRestore();
      await pool.end();
      if (!jaPronto) await banco.fechar();
      for (const [k, v] of Object.entries(antes))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    },
  };
}

// ── as 4 semanas do desenho ─────────────────────────────────────────────────────────────

/** As corridas de 20/08 a 11/09/2027, loja a loja, e as entregas dos da casa: 1.190 em 58 noites na Centro e 540 em 30 na Norte. */
export async function aHistoria(r: Rede): Promise<void> {
  await r.q(`insert into entregador_config (tenant_id, modelo, base_taxa, diaria_centavos, taxa_entrega_centavos) values ($1, 'diaria_taxas', 'fixa', 6000, 600)`, [r.t]);
  // Cada corrida do dia no seu minuto: a lista sai sempre na mesma ordem.
  const horas = (min: number) => Object.fromEntries(Object.entries({ pediu_em: 0, aceitou_em: 2, na_loja_em: 8, pegou_em: 10, entregou_em: 25 }).map(([k, m]) => [k, `20:${String(m + min).padStart(2, '0')}`]));
  const dias = {
    c: { '08-20': 5, '08-21': 2, '08-24': 1, '08-27': 6, '08-28': 3, '09-01': 1, '09-03': 4, '09-04': 2, '09-08': 1, '09-10': 7, '09-11': 3 },
    n: { '08-20': 1, '08-21': 1, '08-28': 1, '09-03': 1, '09-10': 1, '09-11': 1 },
  };
  for (const loja of ['c', 'n'] as const)
    for (const [dia, n] of Object.entries(dias[loja])) for (let i = 0; i < n; i++) await r.corridaFeita(loja, `2027-${dia}`, { centavos: loja === 'c' ? 1080 : 920, taxa: loja === 'c' ? 8 : 7, horas: horas(loja === 'c' ? i : 9) });
  // Da casa: cada um com as noites dele, e as entregas divididas por elas.
  const daCasa = async (loja: Sigla, quem: string, noites: number, porNoite: number, aMais = 0) =>
    r.q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, external_id, itens, total, taxa_entrega, entregador_id, criado_em, entregue_em, concluido_em)
       select $1, $2, 'cardapio', 'entrega', 'concluido', gen_random_uuid()::text, '[]'::jsonb, 50, 8, $3, x.em - interval '40 minutes', x.em, x.em
         from generate_series(0, $4::int - 1) d, generate_series(1, $5::int + (case when d < $6::int then 1 else 0 end)) i,
              lateral (select timestamptz '2027-08-20 19:00-03' + d * interval '1 day' + i * interval '5 minutes' as em) x`,
      [r.t, r.lojas[loja], r.casa[quem], noites, porNoite, aMais],
    );
  await daCasa('c', 'Carlos', 28, 20, 28);
  await daCasa('c', 'Rita', 28, 20, 2);
  await daCasa('c', 'Bruno', 2, 20);
  await daCasa('n', 'Léo', 28, 18);
  await daCasa('n', 'Sara', 2, 18);
}

// ── a noite do desenho ──────────────────────────────────────────────────────────────────

/** Os seis pedidos e os cinco entregadores do protótipo, às 20:14, com os preços do iFood de lá. */
export async function aNoiteDoDesenho(b: Bancada): Promise<{ r: Rede; p: Record<'316' | '318' | '321' | '322' | '207' | '209', string> }> {
  const r = await b.rede();
  await r.ligarIfood('c');
  await r.entregador('Carlos', 'c', { volta: 14 });
  await r.entregador('Rita', 'c', { volta: 27 });
  await r.entregador('Bruno', 'c', { faltou: true });
  await r.entregador('Léo', 'n', { volta: 5, naRua: false });
  await r.entregador('Sara', 'n', { faltou: true });
  const um = (loja: Sigla, numero: number, pronto: string, prometido: string, km: number, bairro: string, mais: Partial<NovoPedido> = {}, q?: [min: number, centavos: number]) =>
    r.pedido({ loja, numero, pronto, prometido, km, ifood: q ? [q[1], q[0] + viagem(km)] : undefined, mais: { endereco_bairro: bairro }, ...mais });
  return {
    r,
    p: {
      '316': await um('c', 316, '20:04', '20:40', 1.8, 'Centro', { receber: 'credito', total: 62.4 }),
      '318': await um('c', 318, '20:06', '20:45', 2.1, 'Jardim Velho', { taxa: 7 }, [6, 1100]),
      '321': await um('c', 321, '20:09', '20:50', 2.6, 'Jardim Velho', { taxa: 8 }, [6, 1150]),
      '322': await um('c', 322, '20:11', '21:05', 8.4, 'Morro Alto', { taxa: 12 }, [8, 1890]),
      '207': await um('n', 207, '20:05', '20:38', 3.2, 'Porto', { taxa: 9 }, [7, 1210]),
      '209': await um('n', 209, '20:12', '20:45', 1.2, 'Vila Nova', { taxa: 6 }, [7, 890]),
    },
  };
}
