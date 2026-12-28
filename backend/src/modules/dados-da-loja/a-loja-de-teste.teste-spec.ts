import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Client, Pool } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { cifrar } from '../../common/cifra-segredo';
import { comCaminhoPorEmpresa } from '../../db/drizzle.module';
import { PoolComEmpresa } from '../../db/pool-com-empresa';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { MisterNumeroService } from '../mister/mister-numero.service';
import { MisterVinculoService } from '../mister/mister-vinculo.service';
import { ModuloService } from '../modulo/modulo.service';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { AdvogadoDosDadosService } from './advogado-dos-dados.service';
import { AjustesDosDadosService } from './ajustes.service';
import { ApagarService } from './apagar.service';
import { CamerasService } from './cameras.service';
import { CasoEnviosService } from './caso-envios.service';
import { CasosLeituraService } from './casos-leitura.service';
import { CasosService } from './casos.service';
import { CopiaPublicaService } from './copia-publica.service';
import { CopiaService } from './copia.service';
import { DadosPeloMisterService } from './dados-pelo-mister.service';
import { FolhaService } from './folha.service';
import { GravacaoService } from './gravacao.service';
import { PapeisService } from './papeis.service';
import { PedidosLeituraService } from './pedidos-leitura.service';
import { PedidoPelaConversaService } from './pedido-pela-conversa.service';
import { PedidoNovo, PedidosService } from './pedidos.service';
import { PinDosDadosService } from './pin-dos-dados.service';
import { QuemEService } from './quem-e.service';
import { QuemRecebeService } from './quem-recebe.service';
import { VezDoCasoService } from './vez-do-caso.service';
import { VezDoPedidoService } from './vez-do-pedido.service';
import { VoltaDosDadosService } from './volta-dos-dados.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS do pedido de dados com Postgres. Uma empresa com a Loja Centro e a Loja Norte, as pessoas do protótipo, os serviços de verdade
// e os três caminhos de envio de mentira: nada sai para fora. Todo nome, telefone e número daqui é inventado.

export const PIN = '730951';
export const PIN_ERRADO = '111222';
export const codigo = (code: string, details?: Record<string, unknown>) => ({ response: expect.objectContaining({ code, ...(details ? { details } : {}) }) });
/** O que a tela recebe quando o servidor recusa. */
export async function recusa(chamada: Promise<unknown>): Promise<unknown> {
  const e: any = await chamada.then(() => new Error('era para recusar'), (x) => x);
  if (typeof e.getResponse !== 'function') throw e;
  const { code, message, details } = e.getResponse();
  return { status: e.getStatus(), code, message, ...(details ? { details } : {}) };
}
/** Um PNG de um ponto só: abre em qualquer leitor, e é pelos primeiros bytes que o arquivo se conhece. */
export const FOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
/** Quarta, 19/05/2027, às 09:20 da loja: o "hoje" do protótipo. */
export const HOJE = new Date('2027-05-19T12:20:00Z');
/** O dia e a hora no relógio da loja. */
export const em = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);
/** Um celular que não se repete no banco. Os quatro últimos nunca parecem um ano: há prova que procura o final do telefone num papel cheio de datas. */
export const celular = (): string => `119${randomInt(6, 10)}${String(randomInt(0, 1_000)).padStart(3, '0')}${randomInt(3_000, 10_000)}`;

/** `naConversa`: a que fica na caixa de conversas da loja, onde a equipe lê. */
export interface Mandada { via: 'cloud' | 'qr' | 'cardapio'; para: string; texto: string; codigo: string; naConversa?: true }
export type JeitoDoEnvio = 'sai' | 'nao_sai' | 'cai';
/** As fotos do ponto, guardadas fora do banco: o endereço de cada uma e o arquivo. `semRede`: o depósito não responde. */
export interface FotosDeMentira { guardadas: Map<string, { buffer: Buffer; mime: string }>; semRede: boolean }

export const novo = (d: Partial<PedidoNovo> = {}): PedidoNovo =>
  ({ chave: randomUUID(), nome: 'Bruna Teles', quem: 'cliente', quer: 'apagar', porOnde: 'whatsapp', dia: '2027-05-19', ...d });

type Conexao = Pick<Client, 'query'>;
/** Uma linha: a coluna e o valor. */
export async function insere(c: Conexao, tabela: string, v: Record<string, unknown>): Promise<any> {
  const nomes = Object.keys(v);
  return (await c.query(`insert into ${tabela} (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, Object.values(v))).rows[0];
}

/** Os serviços de verdade, sobre a conexão que vier. O que mandariam para fora fica em `mandadas`. */
export function montarServicos(db: any, mandadas: Mandada[], envio: Record<Mandada['via'], JeitoDoEnvio>, fotos: FotosDeMentira) {
  const mandar = (via: Mandada['via'], para: string, texto: string, doCodigo?: string, naConversa?: true) => {
    if (envio[via] === 'cai') throw Object.assign(new Error('sem rede'), { status: 503 });
    if (envio[via] === 'nao_sai') return false;
    mandadas.push({ via, para, texto, codigo: doCodigo ?? /\b\d{6}\b/.exec(texto)?.[0] ?? '', ...(naConversa ? { naConversa } : {}) });
    return true;
  };
  const cloud = {
    enviarInterno: async (_t: string, para: string, c: { texto: string }) => ({ ok: mandar('cloud', para, c.texto), id: 'm1' }),
    enviarTexto: async (_t: string, para: string, texto: string) => ({ ok: mandar('cloud', para, texto, undefined, true), id: 'm3' }),
  };
  const whatsapp = { enviar: async (_t: string, para: string, texto: string) => ({ ok: mandar('qr', para, texto), id: 'm2' }) };
  const clientes = { enviarEventoWebhook: async (_t: string, c: any) => mandar('cardapio', c.telefoneWhatsapp, JSON.stringify(c), c.codigo) };
  const midia = {
    lerDaEmpresa: async (_t: string, endereco: string) => {
      if (fotos.semRede) throw new ServiceUnavailableException('sem rede');
      return fotos.guardadas.get(endereco) ?? null;
    },
  };
  const auditoria = new AuditoriaService(db);
  const leitura = new PedidosLeituraService(db);
  const vez = new VezDoPedidoService(db, leitura, auditoria);
  const pin = new PinDosDadosService(db, auditoria);
  const recebe = new QuemRecebeService(db, new ModuloService(db, auditoria));
  const vezDoCaso = new VezDoCasoService(db, vez);
  // "Perdi o celular" é do Mister e se pega na hora, como no app: aqui, o serviço de verdade dele.
  const perdiOCelular = new MisterVinculoService(db, new MisterNumeroService(db), auditoria);
  const pedidos = new PedidosService(db, vez, recebe);
  const cameras = new CamerasService(db, vez, new VencimentoRegrasService(db));
  const folha = new FolhaService(db, vez, leitura);
  const casos = new CasosService(db, vezDoCaso, pin, new EquipamentoService(db, auditoria), { get: () => perdiOCelular } as any);
  const casosLeitura = new CasosLeituraService(db, recebe);
  return {
    db, leitura, vez, pin, pedidos, pelaConversa: new PedidoPelaConversaService(db, pedidos), quemE: new QuemEService(db, vez, cloud as any, whatsapp as any, clientes as any, recebe), ajustes: new AjustesDosDadosService(db, vez, recebe),
    apagar: new ApagarService(db, vez, leitura, pin, cloud as any, whatsapp as any),
    copia: new CopiaService(db, vez, leitura, pin, midia as any), copiaPublica: new CopiaPublicaService(db), gravacao: new GravacaoService(db, vez, pin), papeis: new PapeisService(db, leitura),
    volta: new VoltaDosDadosService(db), cameras, folha, casos, casosLeitura, casoEnvios: new CasoEnviosService(db, vezDoCaso, pin), advogado: new AdvogadoDosDadosService(db, auditoria, pin),
    peloMister: new DadosPeloMisterService(db, pedidos, cameras, casos, casosLeitura, folha, recebe),
  };
}

/** Abre a loja num banco que já tem todas as migrations. */
export async function abrirALoja(url: string) {
  process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
  delete process.env.EDGE_MODE;
  const NOME = `dados-loja-${process.pid}-${randomInt(1_000_000)}`;
  const pool = new Pool({ connectionString: url, max: 12, application_name: NOME });
  const q = (texto: string, valores: any[] = []): Promise<any[]> => pool.query(texto, valores).then((r) => r.rows);
  const T = randomUUID();
  const OUTRA = randomUUID();
  const [CENTRO, NORTE, DA_OUTRA] = [randomUUID(), randomUUID(), randomUUID()];
  await q(`insert into empresa (id, nome) values ($1, 'Teste dados'), ($2, 'Outra empresa')`, [T, OUTRA]);
  await q(`insert into unidade (id, tenant_id, nome) values ($1, $4, 'Loja Centro'), ($2, $4, 'Loja Norte'), ($3, $5, 'Loja da outra')`, [CENTRO, NORTE, DA_OUTRA, T, OUTRA]);

  const equipe = async (nome: string, unidadeId: string | null, o: { funcao?: string; categoria?: string; telefone?: string; tenantId?: string; saiu?: boolean } = {}): Promise<string> => {
    const tenantId = o.tenantId ?? T;
    const [g] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3::text::categoria_hierarquia) returning id`, [tenantId, o.funcao ?? 'Atendente', o.categoria ?? 'execucao']);
    const [c] = await q(
      `insert into colaborador (tenant_id, nome, unidade_id, funcao_id, vinculo, status, telefone, desligamento_data, deleted_at)
       values ($1, $2, $3, $4, 'clt', $5, $6, $7, $8) returning id`,
      [tenantId, nome, unidadeId, g.id, o.saiu ? 'desligado' : 'ativo', o.telefone ?? null, o.saiu ? '2027-04-20' : null, o.saiu ? em('2027-04-20', '18:00') : null],
    );
    return c.id;
  };
  const entra = async (nome: string, categoria: string, unidadeId: string | null, funcao: string, tenantId = T): Promise<AuthUser> =>
    ({ colaboradorId: await equipe(nome, unidadeId, { funcao, categoria, tenantId }), tenantId, categoria, unidadeId, nome }) as unknown as AuthUser;

  const paulo = await entra('Paulo Reis', 'presidente', null, 'Presidente');
  const sonia = await entra('Sônia Prado', 'presidente', null, 'C&O');
  const marina = await entra('Marina Alves', 'gerente', CENTRO, 'Gerente');
  const nilo = await entra('Nilo Ramos', 'gerente', NORTE, 'Gerente');
  const vizinho = await entra('Vera Lins', 'presidente', null, 'Presidente', OUTRA);
  const suporte = { colaboradorId: 'sup:7', tenantId: T, categoria: 'suporte', nome: 'Suporte' } as unknown as AuthUser;
  await q(`insert into mister_aprovacao (tenant_id, colaborador_id, pin_hash, frase) values ($1, $2, $3, $4)`, [T, paulo.colaboradorId, await bcrypt.hash(PIN, 4), cifrar('pão na chapa')]);

  const mandadas: Mandada[] = [];
  const envio: Record<Mandada['via'], JeitoDoEnvio> = { cloud: 'sai', qr: 'sai', cardapio: 'sai' };
  const fotos: FotosDeMentira = { guardadas: new Map(), semRede: false };

  /** Uma conexão à parte, com o mesmo nome das outras, e a transação já aberta. */
  const naTransacao = async <R>(fn: (c: Client) => Promise<R>): Promise<R> => {
    const c = new Client({ connectionString: url, application_name: NOME });
    await c.connect();
    try {
      await c.query('begin');
      const r = await fn(c);
      await c.query('commit');
      return r;
    } finally {
      await c.end();
    }
  };
  /** Sem as chaves estrangeiras e os gatilhos: para semear uma linha solta de uma tabela que aponta meia dúzia de outras. */
  const semTravas = (fn: (c: Client) => Promise<void>): Promise<void> =>
    naTransacao(async (c) => {
      await c.query(`set local session_replication_role = 'replica'`);
      await fn(c);
    });
  /**
   * O banco grava com o relógio de hoje, e a história se passa em maio de 2027: o que acabou de ser gravado neste pedido vai para a hora dela. O prazo segue o
   * mesmo. Depois que esse dia passar, ele pula dias inteiros até valer de novo, na mesma hora do relógio: quem confere o vencimento é o banco, pelo agora dele.
   */
  const naHora = (pedidoId: string, quando: Date): Promise<void> =>
    semTravas(async (c) => {
      const deAgora = (coluna: string) => `${coluna} between now() - interval '10 minutes' and now() + interval '1 minute'`;
      const muda = (tabela: string, id: string, coluna: string) => c.query(`update ${tabela} set ${coluna} = $2 where ${id} = $1 and ${deAgora(coluna)}`, [pedidoId, quando]);
      for (const coluna of ['aberto_em', 'saiu_em']) await muda('dados_arquivo', 'pedido_id', coluna);
      // O código e o arquivo que valem são o último gravado: ele vai para `quando`, e o de antes continua antes. No mesmo instante, o sorteio do id escolhia.
      for (const tabela of ['dados_codigo', 'dados_arquivo']) {
        await c.query(
          `update ${tabela} t set vence_em = d.vence + make_interval(days => greatest(0, ceil(extract(epoch from now() + interval '1 minute' - d.vence) / 86400))::int), criado_em = d.para
             from (select id, para, para + date_trunc('second', vence_em - criado_em + interval '0.5 second') as vence
                     from (select id, vence_em, criado_em, $2::timestamptz - (max(criado_em) over () - criado_em) as para from ${tabela} where pedido_id = $1 and ${deAgora('criado_em')}) x) d
            where t.id = d.id`,
          [pedidoId, quando],
        );
      }
      await muda('dados_pedido', 'id', 'feito_em');
      await muda('dados_pedido_evento', 'pedido_id', 'criado_em');
    });
  /** Quantas sessões daqui estão presas numa trava (V72: só as daqui, o servidor é dividido). */
  const presas = async (): Promise<number> => (await q(`select count(*)::int as n from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'`, [NOME]))[0].n;
  /** Força o cruzamento: segura a linha, espera TODAS as chamadas ficarem presas atrás dela e só então solta. */
  const juntas = async <R>(segura: [string, unknown[]], ...fns: (() => Promise<R>)[]): Promise<PromiseSettledResult<R>[]> => {
    let todas!: Promise<PromiseSettledResult<R>[]>;
    await naTransacao(async (c) => {
      await c.query(...segura);
      todas = Promise.allSettled(fns.map((f) => f()));
      for (let i = 0; (await presas()) < fns.length; i++) {
        if (i > 400) throw new Error('as chamadas não ficaram presas atrás da linha');
        await new Promise((r) => setTimeout(r, 25));
      }
    });
    return todas;
  };

  const cliente = async (nome: string, telefone: string | null, tenantId = T): Promise<string> => (await insere(pool, 'cliente', { tenant_id: tenantId, nome, telefone })).id;
  const candidato = async (nome: string, telefone: string, unidadeId: string, tenantId = T): Promise<string> =>
    (await insere(pool, 'candidato', {
      tenant_id: tenantId, unidade_id: unidadeId, protocolo: randomBytes(4).toString('hex'), situacao: 'novo', nome, telefone, consentimento_em: new Date(), consentimento_versao: '1',
      expurgo_em: '2028-01-01', comunicacao_aceita_em: new Date(),
    })).id;
  /** A loja fala por qual número: a API oficial da Meta, a conexão por QR Code, ou nenhum. */
  const ligarWhatsapp = async (provedor: 'cloud' | 'evolution' | null): Promise<void> => {
    await q(`delete from cardapio_config where tenant_id = $1`, [T]);
    if (provedor) await insere(pool, 'cardapio_config', { tenant_id: T, token: randomUUID(), provedor, wa_cloud_phone_id: provedor === 'cloud' ? String(randomInt(1e14)) : null });
  };
  /** A pessoa escreveu à loja agora há pouco (a janela de 24 horas da Meta). */
  const escreveu = (telefone: string): Promise<any> => insere(pool, 'whatsapp_mensagem', { tenant_id: T, telefone: `55${telefone}`, direcao: 'entrada', tipo: 'text', texto: 'oi' });

  const s = montarServicos(drizzle(pool), mandadas, envio, fotos);
  const daEmpresa = new PoolComEmpresa({ connectionString: url, max: 6, application_name: NOME });
  return {
    ...s, url, pool, q, T, OUTRA, CENTRO, NORTE, DA_OUTRA, paulo, sonia, marina, nilo, vizinho, suporte, mandadas, envio, fotos, semTravas, naHora, juntas, presas, equipe, cliente, candidato,
    ligarWhatsapp, escreveu,
    /** Os mesmos serviços, com a separação por empresa ligada no banco: chamar dentro de `comEmpresaNoBanco`. */
    comBarreira: montarServicos(drizzle(daEmpresa), mandadas, envio, fotos),
    /** Como no ar com a separação ligada: o pedido com empresa vai pelo banco dela; a página pública e a rotina, sem empresa, pela conexão de sempre. */
    comoNoAr: montarServicos(comCaminhoPorEmpresa(drizzle(pool) as any, drizzle(daEmpresa) as any), mandadas, envio, fotos),
    pedido: async (id: string) => (await q(`select * from dados_pedido where id = $1`, [id]))[0],
    eventos: async (id: string) => q(`select tipo, por_id, por_nome, detalhe from dados_pedido_evento where pedido_id = $1 order by ordem`, [id]),
    trilha: async (id: string) => q(`select acao, tipo, actor_id, actor_perfil, unidade_id, detalhe from audit_log where tenant_id = $1 and entidade_id = $2 order by seq`, [T, id]),
    /** Depois de cada teste: ninguém mandou nada, todo envio volta a sair e nenhuma foto está guardada. */
    limpar: () => {
      mandadas.length = 0;
      fotos.guardadas.clear();
      fotos.semRede = false;
      Object.assign(envio, { cloud: 'sai', qr: 'sai', cardapio: 'sai' });
    },
    fechar: async () => {
      await daEmpresa.end();
      await pool.end();
    },
  };
}
export type LojaDeTeste = Awaited<ReturnType<typeof abrirALoja>>;

/** Com o módulo do Mister na empresa, o WhatsApp destas pessoas ligado a ele e os avisos no ar. `fone`: o começo de um número que não existe. */
export async function comOMister<R>(l: LojaDeTeste, pessoas: readonly AuthUser[], fone: string, fn: () => Promise<R>): Promise<R> {
  await insere(l.pool, 'modulo_ativacao', { tenant_id: l.T, modulo: 'mister', ativo: true });
  for (const [n, u] of pessoas.entries()) await insere(l.pool, 'mister_vinculo', { tenant_id: l.T, colaborador_id: u.colaboradorId, telefone: `${fone}${n}`, ligado_em: new Date('2026-01-01T12:00:00Z') });
  const antes = process.env.MISTER_AVISOS_LIGADOS;
  process.env.MISTER_AVISOS_LIGADOS = '1';
  try {
    return await fn();
  } finally {
    if (antes === undefined) delete process.env.MISTER_AVISOS_LIGADOS;
    else process.env.MISTER_AVISOS_LIGADOS = antes;
  }
}

/** Um computador do Regem, com a última cópia de segurança dele e a hora em que deu notícia. */
export async function umServidor(l: LojaDeTeste, tenantId: string, unidadeId: string | null, copia: Date, noticia = new Date(HOJE.getTime() - 120_000)): Promise<void> {
  const [maquina, iso] = [randomUUID(), copia.toISOString()];
  const e = await insere(l.pool, 'equipamento', { tenant_id: tenantId, unidade_id: unidadeId, tipo: 'servidor_local', nome: 'Servidor', token: randomUUID(), fingerprint: maquina });
  await insere(l.pool, 'ativacao', { tenant_id: tenantId, token_hash: randomUUID(), status: 'ativado', device_fingerprint: maquina });
  await insere(l.pool, 'edge_status', {
    equipamento_id: e.id, tenant_id: tenantId, unidade_id: unidadeId, fingerprint: maquina, recebido_em: noticia, disco_livre_mb: 90_000,
    saude: { fimDeCicloEm: noticia.toISOString(), backup: { ok: true, em: iso, copia: { em: iso, mb: 120, integridade: 'conferida', verificadaEm: iso } } },
  });
}
/** Uma nota fiscal autorizada, com o arquivo guardado. */
export const umaNota = (l: LojaDeTeste, numero: number, unidadeId: string | null, emitida: Date, d: Record<string, unknown> = {}, tenantId = l.T): Promise<any> =>
  insere(l.pool, 'nota_fiscal', { tenant_id: tenantId, unidade_id: unidadeId, serie: 1, numero, status: 'autorizada', xml: '<nfe/>', emitida_em: emitida, ...d });
