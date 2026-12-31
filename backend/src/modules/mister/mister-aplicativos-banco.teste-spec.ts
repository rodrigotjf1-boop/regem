import 'reflect-metadata';
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ModuleRef } from '@nestjs/core';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { inserir } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { AplicativosParaAvisarService } from '../lojas-nos-aplicativos/aplicativos-para-avisar.service';
import { AplicativosPeloMisterService } from '../lojas-nos-aplicativos/aplicativos-pelo-mister.service';
import { abrirABancada, doZero, portasDa, servicosDa, type Casa, type Portas } from '../lojas-nos-aplicativos/aplicativos.semente.teste-spec';
import { BebidaPelaInternetService } from '../lojas-nos-aplicativos/bebida/bebida.service';
import { CancelamentosService } from '../lojas-nos-aplicativos/cancelamentos/cancelamentos.service';
import { PresidenteRecebeService } from '../lojas-nos-aplicativos/presidente-recebe.service';
import type { Dita } from './banco-dos-prazos-no-mister.teste-spec';
import { botaoDe, codigoDe } from './conversa-dos-prazos-no-mister.teste-spec';
import { MisterAcoesService } from './mister-acoes.service';
import type { NivelDoMister } from './mister-agente.regras';
import { MisterAplicativosAvisosService } from './mister-aplicativos-avisos.service';
import { MisterAplicativosToquesService } from './mister-aplicativos-toques.service';
import { MisterAplicativosService } from './mister-aplicativos.service';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { MisterAvisosService } from './mister-avisos.service';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { MisterNumeroService } from './mister-numero.service';
import { MisterParaVoceService } from './mister-para-voce.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';
import { MisterRelatoriosConfigService } from './mister-relatorios-config.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA A SPEC das lojas nos aplicativos no Mister (não roda sozinho). A bancada das telas, com as tabelas do Mister por cima e os serviços de verdade dos dois lados.
// De mentira, só o WhatsApp (guarda o que sairia), o iFood, a 99 e o relógio do JavaScript.

const DO_MISTER = [
  '124_edge_release_comando', '342_robo_pausa_e_config', '415_ia_por_empresa', '417_mister_numero_e_entrada', '418_mister_perguntas', '419_mister_avisos', '420_mister_relatorios', '424_mister_avaliacao', '428_mister_proposta',
  '433_mister_proposta_link', '440_mister_conversa_config', '446_mister_aviso_valores', '472_mister_regra', '476_mister_sessao_pin',
  '478_mister_padrao', '484_mister_aparelho', '492_mister_dado_informado', '507_mister_pin_falado', '592_mister_diario', '595_mister_para_voce',
];
const SO_O_RELOGIO: any[] = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'];

/** Uma instância com cada peça no lugar do tipo dela: os construtores do Mister são longos, e contar posições quebra a cada frente. */
function comAsPecas<T>(Classe: abstract new (...a: any[]) => T, db: unknown, pecas: Map<unknown, unknown>): T {
  const tipos = Reflect.getMetadata('design:paramtypes', Classe) as unknown[];
  return new (Classe as any)(...tipos.map((tipo, i) => (i === 0 ? db : pecas.get(tipo))));
}

export async function abrirOMister(nome: string) {
  const b = await abrirABancada(nome);
  const { db, q, auditoria } = b;
  try {
    for (const m of DO_MISTER) {
      const texto = readFileSync(join(__dirname, '../../../../database/migrations', `${m}.sql`), 'utf8');
      await repetirNaCorridaDeCatalogo(async () => {
        const c = await b.pool.connect();
        try {
          await c.query('begin');
          await c.query(texto);
          await c.query('commit');
        } catch (e) {
          await c.query('rollback').catch(() => undefined);
          throw e;
        } finally {
          c.release();
        }
      }, 15, 100);
    }
    // A parte da mig 269 que é desta tabela só da nuvem: o resto dela mexe em tabelas do banco dividido.
    await q('alter table edge_comando add column if not exists equipamento_id uuid, add column if not exists unidade_id uuid, add column if not exists dados jsonb');
  } catch (e) {
    await b.fechar();
    throw e;
  }

  // ── O lado das telas, novo a cada teste ──
  let telas: Portas & { cancelamentos: CancelamentosService };
  let naTela = new Map<unknown, unknown>();
  const moduleRef: any = {
    get: (peca: unknown) => {
      const dele = naTela.get(peca);
      if (!dele) throw new Error('fora do teste');
      return dele;
    },
  };
  const asTelas = (): void => {
    const p = portasDa(b, servicosDa(b), new PresidenteRecebeService(db));
    const cancelamentos = new CancelamentosService(db, auditoria);
    const bebida = new BebidaPelaInternetService(db, auditoria, p.produto, null as any, p.pin, p.doPresidente);
    telas = { ...p, cancelamentos };
    naTela = new Map<unknown, unknown>([
      [AplicativosParaAvisarService, new AplicativosParaAvisarService(db, p.quadro, bebida)],
      [AplicativosPeloMisterService, new AplicativosPeloMisterService(p.quadro, p.arrumar, p.escolhas, p.comPin, cancelamentos, bebida)],
    ]);
  };

  // ── O WhatsApp ──
  const ditas: Dita[] = [];
  const quemE = new Map<string, string>();
  const telefones = new Map<string, string>();
  const canal = { porQr: false, foraDas24h: false };
  let eco: Dita[] | null = null;
  const disse = (para: string, m: Omit<Dita, 'quem'>): void => void (eco ?? ditas).push({ quem: quemE.get(para) ?? para, ...m });
  const numero: any = {
    semJanela: async () => canal.porQr,
    ler: async () => ({ ligado: true, provedor: canal.porQr ? 'evolution' : 'oficial' }),
    enviar: async (para: string, m: Omit<Dita, 'quem'>) => disse(para, m),
    enviarModelo: async (para: string, modelo: any, partes: string[]) => disse(para, { texto: partes.join(' · '), modelo: modelo.nome }),
    comEco: async (_para: string, fazer: () => Promise<unknown>) => {
      eco = [];
      try {
        const valor = await fazer();
        return { valor, respostas: eco };
      } finally {
        eco = null;
      }
    },
  };
  const donos = new Map<string, (id: string, quem: QuemTocou) => Promise<boolean>>();
  const donoDe = (id: string) => [...donos.entries()].find(([prefixo]) => id.startsWith(prefixo))?.[1];
  const entrada: any = {
    registrarBotao: (prefixo: string, f: (id: string, quem: QuemTocou) => Promise<boolean>) => void donos.set(prefixo, f),
    registrarDocumento: () => undefined, registrarMidia: () => undefined, registrarToque: () => undefined, dizerFotosParadas: async () => undefined, misterParado: async () => false,
    ehBotaoDaTela: (id: string) => !!donoDe(id),
    tocarPelaTela: async (id: string, quem: QuemTocou) => (await donoDe(id)?.(id, quem)) ?? false,
  };
  const modulos: any = { ativo: async () => true, ativoNasLojas: async (_t: string, lojas: string[]) => new Set(lojas) };

  // ── O Mister ──
  const ferramentas = new (MisterFerramentasService as any)(db, modulos, ...Array(9).fill({})) as MisterFerramentasService;
  const propostas = new MisterPropostasService(db, numero, entrada, undefined, auditoria, modulos);
  /** O que a proposta autorizada ainda faz depois da resposta ao toque. */
  const fazendo = new Set<Promise<unknown>>();
  const executar = propostas.executar.bind(propostas);
  // A resposta leva a hora do banco, e o Mister a compara com a do JavaScript, parada em outro dia: aqui as duas são a mesma.
  const naHoraDoTeste = (id: string) => q('update mister_proposta set respondida_em = respondida_em + ($2::timestamptz - clock_timestamp()) where id = $1', [id, new Date().toISOString()]);
  propostas.executar = (id) => {
    const tarefa = naHoraDoTeste(id).then(() => executar(id));
    fazendo.add(tarefa);
    void tarefa.catch(() => undefined).finally(() => fazendo.delete(tarefa));
    return tarefa;
  };
  const preferencia = new MisterPreferenciaService(db);
  const mister = new MisterAplicativosService(db, ferramentas, moduleRef);
  const toques = new MisterAplicativosToquesService(db, ferramentas, propostas, numero, mister, entrada, preferencia, moduleRef);
  const config = new MisterAvisosConfigService(db, auditoria);
  const pecas = new Map<unknown, unknown>([
    [MisterFerramentasService, ferramentas], [MisterPropostasService, propostas], [AuditoriaService, auditoria], [ModuleRef, moduleRef], [MisterNumeroService, numero], [MisterEntradaService, entrada],
    [MisterAplicativosService, mister], [MisterPreferenciaService, preferencia], [MisterAvisosConfigService, config], [MisterRelatoriosConfigService, new MisterRelatoriosConfigService(db, auditoria)],
  ]);
  const acoes = comAsPecas(MisterAcoesService, db, pecas);
  for (const s of [propostas, mister, toques, acoes]) (s as any).onModuleInit();

  /** Só a fonte daqui: as outras áreas têm a spec delas. Sem memória nenhuma, como o processo que acabou de subir. */
  const osAvisos = (): MisterAvisosService => {
    const fonte = new MisterAplicativosAvisosService(db, moduleRef);
    class SoOsDaqui extends MisterAvisosService {
      override situacoes(so?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
        return fonte.situacoes(so, agora);
      }
    }
    const tipos = Reflect.getMetadata('design:paramtypes', MisterAvisosService) as unknown[];
    const daqui = new Map<unknown, unknown>([[MisterAvisosConfigService, config], [MisterNumeroService, numero], [MisterAplicativosAvisosService, fonte], [ModuleRef, moduleRef]]);
    return new (SoOsDaqui as any)(...tipos.map((tipo, i) => (i === 0 ? db : i === 3 ? modulos : daqui.get(tipo)))) as MisterAvisosService;
  };
  let avisos = osAvisos();
  const paraVoce = (): MisterParaVoceService => comAsPecas(MisterParaVoceService, db, new Map(pecas).set(MisterAvisosService, avisos));

  // ── As pessoas ──
  const ligar = async (u: AuthUser, apelido: string): Promise<AuthUser> => {
    const telefone = `5500${randomInt(1e8, 1e9)}`;
    quemE.set(telefone, apelido);
    telefones.set(u.colaboradorId!, telefone);
    await inserir(q, 'mister_vinculo', { tenant_id: u.tenantId, colaborador_id: u.colaboradorId, telefone, ligado_em: '2026-01-01T12:00:00Z' });
    return u;
  };
  const telefoneDe = (u: AuthUser): string => {
    const t = telefones.get(u.colaboradorId!);
    if (!t) throw new Error('esta pessoa não ligou o WhatsApp dela no teste');
    return t;
  };

  /** O que o Mister disse enquanto `fazer` corria, e até acabar o que começou. */
  const dizendo = async (fazer: () => Promise<unknown>): Promise<Dita[]> => {
    const antes = ditas.length;
    await fazer();
    while (fazendo.size) await Promise.allSettled([...fazendo]);
    return ditas.slice(antes);
  };
  /** Uma volta dos avisos no relógio de agora, com todos dentro das 24 horas da Meta. */
  const volta = (casa: Pick<Casa, 't'>): Promise<Dita[]> =>
    dizendo(async () => {
      const agora = new Date();
      await q('update mister_vinculo set ultima_entrada_em = $2 where tenant_id = $1', [casa.t, new Date(agora.getTime() - (canal.foraDas24h ? 30 * 3_600_000 : 60_000)).toISOString()]);
      const antes = (await q('select id::text as id from mister_aviso where tenant_id = $1', [casa.t])).map((l: any) => l.id);
      await avisos.volta([casa.t], agora);
      // O banco carimba a abertura com o relógio dele: o aviso que abriu agora passa a ter a hora desta volta.
      await q('update mister_aviso set aberto_em = $2 where tenant_id = $1 and not id = any($3::uuid[])', [casa.t, agora.toISOString(), antes]);
    });
  const gravados = (casa: Pick<Casa, 't'>, situacao: 'aberto' | 'resolvido' = 'aberto'): Promise<any[]> =>
    q('select id::text as id, tipo, chave, titulo, detalhe, dados, entregas, unidade_id::text as loja from mister_aviso where tenant_id = $1 and situacao = $2 order by aberto_em, tipo, chave', [casa.t, situacao]);

  // ── O que a IA chama, e o que a pessoa faz ──
  const escopo = async (u: AuthUser): Promise<EscopoDoMister> => (await ferramentas.escopo(u.tenantId, u.colaboradorId!, telefoneDe(u)))!;
  const chama = async (u: AuthUser, ferramenta: string, en: Record<string, unknown> = {}): Promise<any> =>
    ferramentas.executar(await escopo(u), ferramenta as any, { loja: '', ...en, __origem: { resultados: [], falas: [] } });
  const consulta = (u: AuthUser, assunto: string, en: Record<string, unknown> = {}): Promise<any> => chama(u, 'aplicativos_da_loja', { assuntoDosAplicativos: assunto, ...en });
  const propor = (u: AuthUser, en: Record<string, unknown>): Promise<any> => chama(u, 'propor_acao', en);
  /** A proposta que pede o toque: a mensagem que sai com os botões. */
  const pergunta = async (u: AuthUser, en: Record<string, unknown>): Promise<Dita> => {
    const r = await propor(u, en);
    if (!r.ok || r.mensagens?.length !== 1) throw new Error(`a proposta não veio: ${JSON.stringify(r.dados)}`);
    return r.mensagens[0];
  };
  /** A proposta que pede o PIN: a mensagem com o link, como o agente a manda. */
  const comLink = async (u: AuthUser, en: Record<string, unknown>): Promise<Dita> => {
    const r = await propor(u, en);
    if (!r.ok || r.proposta?.nivel !== 'pin') throw new Error(`a proposta não veio: ${JSON.stringify(r.dados)}`);
    const [d] = await dizendo(() => propostas.enviarLink(r.proposta.id, u.colaboradorId!, telefoneDe(u), r.proposta.pergunta));
    return d;
  };
  let vezes = 0;
  const quemToca = (u: AuthUser): QuemTocou => ({
    telefone: telefoneDe(u), wamid: `wamid.toque-${++vezes}`,
    vinculos: [{ tenantId: u.tenantId, colaboradorId: u.colaboradorId!, unidadeId: u.unidadeId ?? null, nivel: u.categoria as NivelDoMister, empresa: 'Rede de Teste' }],
  });
  const toca = (u: AuthUser, d: Dita, titulo: string): Promise<Dita[]> => {
    const id = botaoDe(d, titulo);
    return dizendo(async () => {
      if (!(await donoDe(id)?.(id, quemToca(u)))) throw new Error(`ninguém cuidou do botão "${titulo}"`);
    });
  };
  /** O PIN digitado na página do link: o que a página responde, e o que o Mister diz depois. */
  const autoriza = async (d: Dita, pin: string): Promise<{ pagina: any; ditas: Dita[] }> => {
    let pagina: any;
    const depois = await dizendo(async () => { pagina = await propostas.autorizarPeloLink(codigoDe(d), pin); });
    return { pagina, ditas: depois };
  };

  return {
    b, q, ditas, canal, mister, propostas, preferencia, config, ligar, telefoneDe, volta, gravados, escopo, chama, consulta, propor, pergunta, comLink, toca, autoriza, dizendo, quemToca, paraVoce,
    get telas() { return telas; },
    /** O serviço da tela que o Mister acha na hora. */
    daTela: (peca: unknown): unknown => moduleRef.get(peca),
    get avisos() { return avisos; },
    /** No `beforeAll`: só o relógio do JavaScript para. */
    parar: (agora: Date): void => void jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: agora }),
    irPara: (agora: Date): void => void jest.setSystemTime(agora),
    denovo: (): void => {
      ditas.length = 0;
      Object.assign(b.falsos, doZero());
      Object.assign(canal, { porQr: false, foraDas24h: false });
      asTelas();
      avisos = osAvisos();
    },
  };
}
export type OMister = Awaited<ReturnType<typeof abrirOMister>>;
