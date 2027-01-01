import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { DeliveryService } from '../delivery/delivery.service';
import { EscalaService } from '../escala/escala.service';
import { EstoqueService } from '../estoque/estoque.service';
import { GraphFotoService } from '../graph/graph-foto.service';
import { FalhaDaIa, IaEmpresaService } from '../ia/ia-empresa.service';
import { USO_ZERO } from '../ia/ia.regras';
import { LicencaService } from '../licenca/licenca.service';
import { ModuloService } from '../modulo/modulo.service';
import { PontoService } from '../ponto/ponto.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { servicoDaEquipe, servicosDoAcidente } from '../saude-trabalho/acidente-pg.teste-spec';
import { SaudeLojaService } from '../saude-trabalho/saude-loja.service';
import { SaudePeloMisterService } from '../saude-trabalho/saude-pelo-mister.service';
import { SaudeTrabalhoClinicaService } from '../saude-trabalho/saude-trabalho-clinica.service';
import { TarefaDefService } from '../tarefa/tarefa-def.service';
import { TarefaInstanciaService } from '../tarefa/tarefa-instancia.service';
import { VendasService } from '../vendas/vendas.service';
import type { BancoDaSaudeNoMister } from './banco-da-saude-no-mister.teste-spec';
import { MisterAcoesService } from './mister-acoes.service';
import { MisterAgenteService } from './mister-agente.service';
import { MisterAprendizadoService } from './mister-aprendizado.service';
import type { NivelDoMister } from './mister-agente.regras';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { situacoesDaSaude, situacoesDosAcidentes } from './mister-avisos-saude.leitura';
import { MisterAvisosService } from './mister-avisos.service';
import { MisterConversaConfigService } from './mister-conversa-config.service';
import { MisterEntradaService, type Desfecho, type MensagemDoMister } from './mister-entrada.service';
import { MisterFerramentasService } from './mister-ferramentas.service';
import { MisterFilaService } from './mister-fila.service';
import { MisterMemoriaService } from './mister-memoria.service';
import { MisterMidiaService } from './mister-midia.service';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';
import { MisterRecadosService } from './mister-recados.service';
import { MisterSaudeClinicaService } from './mister-saude-clinica.service';
import { MisterSaudeFotoService } from './mister-saude-foto.service';
import { MisterSaudeToquesService } from './mister-saude-toques.service';
import { MisterSaudeService } from './mister-saude.service';
import { MisterTelaService } from './mister-tela.service';
import { MisterVigiaService } from './mister-vigia.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA SPECS: o Mister da saúde e segurança (fase SS4) inteiro, da mensagem que chega à que sai, montado pelo próprio Nest: a entrada, a fila, o agente, as
// ferramentas, as propostas, os avisos e os serviços das telas são os de verdade. De mentira, só o que é de fora: o WhatsApp do Mister (guarda o que sairia), a IA
// (segue o roteiro da prova) e o DMS Graph (conta o que olharia).

export interface Dita {
  /** O apelido de quem recebeu. */
  para: string;
  texto: string;
  botoes?: Array<{ id: string; titulo: string }>;
  link?: { titulo: string; url: string };
}
/** O que a IA faz em cada vez: chama uma ferramenta, responde, ou não responde. */
export type Passo = { usa: string; com?: Record<string, unknown> } | { diz: string } | 'cai';
export const titulos = (d: Pick<Dita, 'botoes'> | undefined): string[] => (d?.botoes ?? []).map((b) => b.titulo);

const DE_VERDADE = [
  MisterEntradaService, MisterFilaService, MisterPropostasService, MisterFerramentasService, MisterAcoesService, MisterAgenteService, MisterMidiaService, MisterMemoriaService, MisterVigiaService,
  MisterRecadosService, MisterTelaService, MisterPreferenciaService, MisterConversaConfigService, MisterAvisosConfigService, MisterAprendizadoService, TarefaInstanciaService, TarefaDefService,
];
const DA_SAUDE = [MisterSaudeService, MisterSaudeClinicaService, MisterSaudeToquesService, MisterSaudeFotoService];
/** O que o Mister pede e esta conversa não usa. */
const FORA_DA_CONVERSA = [DashboardService, RelatoriosService, EstoqueService, DeliveryService, ProducaoPedidoService, LicencaService, VendasService, EscalaService, PontoService];

/** O que muda de uma área do Regem para outra: os serviços dela, por valor; os do Mister que só ela usa; e o que pode virar aviso na volta. */
export interface AreaDaProva {
  prontos: Array<[any, unknown]>;
  doMister: any[];
  situacoes: (agora: Date) => ReturnType<MisterAvisosService['situacoes']>;
}

export class MisterDaSaude {
  readonly ditas: Dita[] = [];
  /** O que chegou à IA, copiado na hora, e as fotos que o DMS Graph olharia. */
  readonly pedidos: any[] = [];
  readonly olhadas: unknown[] = [];
  /** No que deu a última mensagem que chegou. */
  fez: Desfecho | null = null;
  /** A conexão por QR Code não tem botões. */
  porQr = false;
  private roteiro: Passo[] = [];
  private semRoteiro = false;
  private readonly midias = new Map<string, Buffer>();
  private readonly telefones = new Map<string, string>();
  private readonly apelidos = new Map<string, string>();
  private readonly executando = new Set<Promise<unknown>>();
  private carimbados: string[] = [];
  private app!: INestApplicationContext;

  constructor(readonly banco: BancoDaSaudeNoMister) {}

  /** O serviço, como o Nest o entrega. */
  um = <T>(peca: new (...a: any[]) => T): T => this.app.get(peca, { strict: false });

  // ─── De mentira ────────────────────────────────────────────────────────────

  private readonly ia: any = {
    temAcesso: async () => true,
    pedir: async (_empresa: string, pedido: unknown) => {
      this.pedidos.push(JSON.parse(JSON.stringify(pedido)));
      const x = this.roteiro.shift();
      if (!x) this.semRoteiro = true;
      if (!x || x === 'cai') throw new FalhaDaIa('indisponivel', null);
      const [parou, bloco] = 'diz' in x ? ['end_turn', { type: 'text', text: x.diz }] : ['tool_use', { type: 'tool_use', id: `uso-${this.pedidos.length}`, name: x.usa, input: x.com ?? {} }];
      return { texto: 'diz' in x ? x.diz : '', recusou: false, origem: 'empresa', uso: USO_ZERO, conteudo: [bloco], parou };
    },
  };
  private readonly doNumero: any = {
    ler: async () => ({ ligado: true, provedor: this.porQr ? 'evolution' : 'oficial' }),
    semJanela: async () => false,
    enviarResposta: async (para: string, r: Omit<Dita, 'para'>) => {
      this.ditas.push({ ...r, para: this.apelidos.get(para) ?? para });
      return { wamid: `wamid.${randomUUID()}`, pelo: 'meta' };
    },
    baixarMidia: async (id: string) => (this.midias.has(id) ? { buffer: this.midias.get(id), mime: 'image/jpeg' } : null),
    buscar: async () => {
      throw new Error('a prova não fala com a rede');
    },
  };

  protected daArea(): AreaDaProva {
    const { banco } = this;
    const { db, auditoria, T } = banco;
    const so = (col: string) => sql`and ${sql.raw(col)} = ${T}::uuid`;
    return {
      prontos: [[SaudePeloMisterService, new SaudePeloMisterService(db, servicoDaEquipe(banco), new SaudeLojaService(db), servicosDoAcidente(banco).acidentes(), new SaudeTrabalhoClinicaService(db, auditoria))]],
      doMister: DA_SAUDE,
      situacoes: async (agora) => [...(await situacoesDaSaude(db, new Map(), so, agora)), ...(await situacoesDosAcidentes(db, so, agora))],
    };
  }
  async montar(): Promise<void> {
    const { banco } = this;
    const { db, auditoria } = banco;
    const area = this.daArea();
    /** Os avisos desta área, e só eles, na volta de verdade. */
    class SoOsDaArea extends MisterAvisosService {
      override situacoes(_so?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
        return area.situacoes(agora);
      }
    }
    const prontos: Array<[any, unknown]> = [
      [DRIZZLE, db], [AuditoriaService, auditoria], [IaEmpresaService, this.ia], ...area.prontos, [MisterNumeroService, Object.assign(new MisterNumeroService(db), this.doNumero)],
      [ModuloService, { ativo: async () => true, ativoNasLojas: async (_t: string, lojas: string[]) => new Set(lojas) }],
      [GraphFotoService, { ligacaoParaFoto: async () => ({}), analisar: async (...a: unknown[]) => (this.olhadas.push(a), null) }],
      ...FORA_DA_CONVERSA.map((peca): [any, unknown] => [peca, {}]),
    ];
    this.app = await NestFactory.createApplicationContext(
      { module: class DaProva {}, providers: [...prontos.map(([provide, useValue]) => ({ provide, useValue })), { provide: MisterAvisosService, useClass: SoOsDaArea }, ...DE_VERDADE, ...area.doMister] },
      { logger: ['error'], abortOnError: false },
    );
    // Quem acorda o agente é a prova, para a resposta não correr solta.
    this.um(MisterFilaService).registrar(() => undefined);
    const propostas = this.um(MisterPropostasService);
    const executar = propostas.executar.bind(propostas);
    propostas.executar = (id) => {
      // O Regem confere há quanto tempo a pessoa tocou, e o toque leva a hora do banco: aqui os dois andam pelo relógio da prova.
      const tarefa = banco.q(`update mister_proposta set respondida_em = $2 where id = $1 and situacao = 'autorizada'`, [id, new Date()]).then(() => executar(id));
      this.executando.add(tarefa);
      void tarefa.catch(() => undefined).finally(() => this.executando.delete(tarefa));
      return tarefa;
    };
  }
  desmontar = async (): Promise<void> => void (await this.app?.close());
  /** Cada prova começa sem ninguém ligado e sem nada dito. */
  denovo(): void {
    [this.fez, this.porQr, this.semRoteiro, this.roteiro, this.carimbados] = [null, false, false, [], []];
    for (const l of [this.ditas, this.pedidos, this.olhadas]) l.length = 0;
    for (const m of [this.midias, this.telefones, this.apelidos]) m.clear();
  }

  // ─── As pessoas ────────────────────────────────────────────────────────────

  /** Esta pessoa ligou o WhatsApp dela. O telefone é sorteado: a entrada o procura em todas as empresas do banco (ERR-2066). */
  async ligar(u: AuthUser, apelido: string): Promise<AuthUser> {
    const telefone = `5500${String(randomInt(1e9)).padStart(9, '0')}`;
    this.telefones.set(u.colaboradorId!, telefone);
    this.apelidos.set(telefone, apelido);
    await this.banco.q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em, ultima_entrada_em) values ($1, $2, $3, now() - interval '1 minute', now())`, [
      u.tenantId, u.colaboradorId, telefone,
    ]);
    return u;
  }
  telefoneDe(u: AuthUser): string {
    const t = this.telefones.get(u.colaboradorId!);
    if (!t) throw new Error(`${u.nome} não está com o Mister`);
    return t;
  }

  /** O que o Mister disse enquanto `fazer` corria, até acabar o que começou. */
  protected async dizendo(roteiro: Passo[], fazer: () => Promise<unknown>): Promise<Dita[]> {
    const de0 = this.ditas.length;
    this.roteiro = [...roteiro];
    await fazer();
    await this.oQueComecou();
    if (this.semRoteiro || this.roteiro.length) throw new Error(this.semRoteiro ? 'a IA de mentira ficou sem roteiro' : `sobrou roteiro da IA: ${JSON.stringify(this.roteiro)}`);
    return this.ditas.slice(de0);
  }
  /** O que já começou a ser feito, até acabar: para quem toca pela tela, e não pela conversa. */
  async oQueComecou(): Promise<void> {
    while (this.executando.size) await Promise.allSettled([...this.executando]);
  }
  private async chega(u: AuthUser, m: Partial<MensagemDoMister>): Promise<void> {
    this.fez = await this.um(MisterEntradaService).receber({ telefone: this.telefoneDe(u), texto: '', botaoId: null, wamid: `wamid.${randomUUID()}`, codigoDoModelo: null, midia: null, cita: null, ...m });
    await this.um(MisterAgenteService).esvaziar();
  }

  /** A pessoa escreve no WhatsApp, e a IA segue este roteiro. */
  escreve = (u: AuthUser, texto: string, ...roteiro: Passo[]): Promise<Dita[]> => this.dizendo(roteiro, () => this.chega(u, { texto }));
  toca(u: AuthUser, d: Pick<Dita, 'botoes'>, titulo: string): Promise<Dita[]> {
    const id = d.botoes?.find((b) => b.titulo === titulo)?.id;
    if (!id) throw new Error(`a mensagem não tem o botão "${titulo}": ${titulos(d).join(', ') || 'nenhum'}`);
    return this.dizendo([], () => this.chega(u, { botaoId: id }));
  }
  manda(u: AuthUser, foto: Buffer, legenda: string | null = null, ...roteiro: Passo[]): Promise<Dita[]> {
    const id = `midia-${randomUUID()}`;
    this.midias.set(id, foto);
    return this.dizendo(roteiro, () => this.chega(u, { midia: { tipo: 'imagem', id, mime: 'image/jpeg', legenda, encaminhada: false } as any }));
  }
  /** O arquivo já não está mais no WhatsApp. */
  semAsMidias = (): void => this.midias.clear();
  /** A pessoa escreve na conversa da tela. Nula: não é comando, e segue como pergunta. */
  async naTela(u: AuthUser, texto: string): Promise<string[] | null> {
    const vinculos = [{ tenantId: u.tenantId, colaboradorId: u.colaboradorId!, unidadeId: u.unidadeId ?? null, nivel: u.categoria as NivelDoMister, empresa: 'Burger da Praça' }];
    return ((await this.um(MisterEntradaService).comandoPelaTela({ telefone: this.telefoneDe(u), wamid: null, vinculos }, texto)) as Array<{ texto: string }> | null)?.map((r) => r.texto) ?? null;
  }

  /** O que a última ferramenta devolveu à IA. */
  oQueAIaLeu(): any {
    const blocos = this.pedidos.flatMap((p) => p.messages).flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).filter((b: any) => b.type === 'tool_result');
    return JSON.parse(blocos[blocos.length - 1].content);
  }

  /** Uma volta dos avisos naquele instante, com todos dentro das 24 horas da Meta. */
  async volta(agora: Date): Promise<Dita[]> {
    const { q, T } = this.banco;
    jest.setSystemTime(agora);
    return this.dizendo([], async () => {
      await q('update mister_vinculo set ultima_entrada_em = $2 where tenant_id = $1', [T, new Date(agora.getTime() - 60_000)]);
      await this.um(MisterAvisosService).volta([T], agora);
      // O banco carimba a abertura com o relógio dele: o aviso que abriu agora passa a ter a hora desta volta.
      const novos = await q(`update mister_aviso set aberto_em = $2 where tenant_id = $1 and not id = any($3::uuid[]) returning id::text as id`, [T, agora, this.carimbados]);
      this.carimbados.push(...novos.map((l) => l.id as string));
    });
  }
}
