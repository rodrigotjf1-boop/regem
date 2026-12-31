import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { cifrar } from '../../common/cifra-segredo';
import { AvaliacaoIfoodService } from '../atendimento/avaliacao-ifood.service';
import { FalhaDaIa, type PedidoDeIa } from '../ia/ia-empresa.service';
import { IfoodService } from '../integracoes/ifood/ifood.service';
import { AvaliacaoPinService } from './avaliacao-pin.service';
import { AvaliacoesService } from './avaliacoes.service';
import type { BancoDasAvaliacoes, LojaDoTeste } from './banco-das-avaliacoes.teste-spec';
import { CLIENTE, GoogleDeMentira, SEGREDO } from './google/google-de-mentira.teste-spec';
import { GoogleLigacaoService } from './google/google-ligacao.service';
import { PropostaDaRespostaRotina } from './proposta.rotina';
import { PropostaDaRespostaService } from './proposta.service';
import { RespostaDaAvaliacaoService } from './resposta.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS LUGARES E A IA DE MENTIRA das provas da resposta, e os serviços de verdade por cima deles. Nada sai desta máquina.

/** O iFood de mentira: o serviço é o de verdade (a chamada, o endereço e a leitura da recusa), com a rede trocada. */
export class IfoodDeMentira {
  readonly pedidos: { caminho: string; metodo: string; corpo: any }[] = [];
  /** `cai`: a ligação cai depois de mandar. `sem token`: nem chega a mandar. */
  diz: { status: number; corpo?: unknown } | 'cai' | 'sem token' = { status: 201 };
  /** Roda com o pedido já no caminho, antes de responder. */
  noMeio: (() => Promise<unknown>) | null = null;

  servico(db: any): IfoodService {
    const s = new IfoodService(db) as any;
    s.logger = { log: () => undefined, warn: () => undefined, error: () => undefined };
    s.req = async (_ig: unknown, caminho: string, init: RequestInit) => {
      if (this.diz === 'sem token') throw new Error('sem token iFood');
      this.pedidos.push({ caminho, metodo: String(init.method), corpo: JSON.parse(String(init.body)) });
      await this.noMeio?.();
      if (this.diz === 'cai') throw new TypeError('fetch failed');
      return new Response(this.diz.corpo === undefined ? '' : JSON.stringify(this.diz.corpo), { status: this.diz.status });
    };
    return s;
  }
}

export class IaDeMentira {
  readonly pedidos: PedidoDeIa[] = [];
  tem = true;
  diz: string | FalhaDaIa = 'Sentimos muito pela demora do seu pedido. Esperamos você de novo em breve.';
  parou = 'end_turn';
  noMeio: (() => Promise<unknown>) | null = null;
  temAcesso = async (): Promise<boolean> => this.tem;
  pedir = async (_tenantId: string, p: PedidoDeIa): Promise<any> => {
    this.pedidos.push(p);
    await this.noMeio?.();
    if (this.diz instanceof Error) throw this.diz;
    return { texto: this.diz, recusou: false, parou: this.parou };
  };
}

export class Pecas {
  readonly ifood = new IfoodDeMentira();
  readonly google = new GoogleDeMentira();
  readonly ia = new IaDeMentira();
  readonly avisos: any[] = [];
  readonly avaliacoes: AvaliacoesService;
  readonly central: AvaliacaoIfoodService;
  readonly pin: AvaliacaoPinService;
  readonly ligacao: GoogleLigacaoService;
  readonly resposta: RespostaDaAvaliacaoService;
  readonly proposta: PropostaDaRespostaService;
  readonly rotina: PropostaDaRespostaRotina;

  constructor(private readonly banco: BancoDasAvaliacoes) {
    const { db } = banco;
    const auditoria = banco.auditoria();
    const events = new EventEmitter2();
    events.on('atendimento.mudou', (p) => this.avisos.push(p));
    this.avaliacoes = new AvaliacoesService(db, auditoria, events, this.ia as any, banco.motivos());
    this.central = new AvaliacaoIfoodService(db, this.ifood.servico(db), events, auditoria);
    this.pin = new AvaliacaoPinService(db, auditoria);
    this.ligacao = new GoogleLigacaoService(db, auditoria);
    this.ligacao.google.buscar = this.google.buscar;
    this.resposta = new RespostaDaAvaliacaoService(db, auditoria, this.avaliacoes, this.pin, this.central, this.ligacao);
    this.proposta = new PropostaDaRespostaService(db, this.ia as any, this.avaliacoes);
    this.rotina = new PropostaDaRespostaRotina(db, this.proposta, this.ia as any);
  }

  /** O Google desta loja já ligado, com estas avaliações lá. */
  async googleLigado(loja: LojaDoTeste, perfil = 'accounts/11/locations/21'): Promise<string> {
    Object.assign(process.env, { GOOGLE_AVALIACOES: '1', GOOGLE_AVALIACOES_CLIENT_ID: CLIENTE, GOOGLE_AVALIACOES_CLIENT_SECRET: SEGREDO });
    await this.banco.q(
      `insert into avaliacao_google (unidade_id, tenant_id, situacao, acesso_cifrado, perfil, perfil_nome, ligada_em, lida_em) values ($1, $2, 'ligada', $3, $4, 'Loja do teste', now(), now())`,
      [loja.id, this.banco.T, cifrar(this.google.renovacao), perfil],
    );
    return perfil;
  }
  /** Uma avaliação do Google que está lá e aqui. */
  async doGoogle(loja: LojaDoTeste, nota: number, texto: string | null, q: [string, string], o: Record<string, unknown> = {}): Promise<string> {
    const perfil = (await this.banco.q(`select perfil from avaliacao_google where unidade_id = $1`, [loja.id]))[0]?.perfil ?? (await this.googleLigado(loja));
    const reviewId = `g-${randomUUID()}`;
    (this.google.avaliacoes[perfil] ??= []).push({ reviewId, comment: texto ?? undefined });
    return this.banco.deFora('google', loja, nota, texto, q, { externo_id: reviewId, ...o });
  }
}

/** Solta todos de uma vez quando o último chega: é assim que o teste força o cruzamento. */
export function barreira(quantos: number): () => Promise<void> {
  let chegaram = 0;
  let soltar!: () => void;
  const todos = new Promise<void>((r) => (soltar = r));
  return () => {
    if (++chegaram === quantos) soltar();
    return todos;
  };
}
