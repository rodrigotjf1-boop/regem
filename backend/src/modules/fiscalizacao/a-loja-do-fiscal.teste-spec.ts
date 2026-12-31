import { randomInt, randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Client, Pool } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { comCaminhoPorEmpresa } from '../../db/drizzle.module';
import { PoolComEmpresa } from '../../db/pool-com-empresa';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CardapioPapelService } from '../cardapio-papel/cardapio-papel.service';
import { ModuloService } from '../modulo/modulo.service';
import { PacoteAvulsoService } from '../pacote-contador/pacote-avulso.service';
import { correioDeMentira, type CorreioDeMentira } from '../pacote-contador/pacote-correio.teste-spec';
import { PacoteRecadosService } from '../pacote-contador/pacote-recados.service';
import { PacoteWhatsappService } from '../pacote-contador/pacote-whatsapp.service';
import { PontoService } from '../ponto/ponto.service';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { CaixaDoPresidenteService } from '../vencimentos/leitor/caixa.service';
import { LeitorAcoesService } from '../vencimentos/leitor/leitor-acoes.service';
import { LeitorService } from '../vencimentos/leitor/leitor.service';
import { AUTO, PapelDeTeste, pdfDeTeste } from '../vencimentos/leitor/papeis.teste-spec';
import { VencimentoLeituraService } from '../vencimentos/vencimento-leitura.service';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { AjustesDaFiscalizacaoService } from './ajustes.service';
import { CasosLeituraService } from './casos-leitura.service';
import type { CorrigirDto, MandarPapelDto } from './dto/fiscalizacao.dto';
import { FiscalizacaoPinService } from './fiscalizacao-pin.service';
import { FiscalizacaoVoltaService } from './fiscalizacao.rotina';
import { FotosDaFiscalizacaoService } from './fotos.service';
import { PapeisParaMostrarService } from './mostrar.service';
import { PapeisDoFiscalService } from './papeis.service';
import { PastaEnvioService } from './pasta-envio.service';
import { PastaMaterialService } from './pasta.material.service';
import { PastaService } from './pasta.service';
import { PontosDaLojaService } from './pontos.service';
import { RespostasDoFiscalService } from './respostas.service';
import { Guardado, VezDoCasoService } from './vez-do-caso.service';
import { VisitasService } from './visitas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS do papel de fiscal com Postgres. Uma empresa com a Loja Centro e a Loja Norte, as pessoas do protótipo e os serviços de verdade, daqui e de
// Vencimentos. A IA é de mentira, e nada sai para fora. Todo nome, telefone e número daqui é inventado.

/** A recusa esperada, pelo código que a tela lê. */
export const codigo = (code: string, details?: Record<string, unknown>) => ({ response: expect.objectContaining({ code, ...(details ? { details } : {}) }) });
/** Um PNG de um ponto só: abre em qualquer leitor, e é pelos primeiros bytes que o arquivo se conhece. */
export const FOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
/** Uma foto que o Regem nunca viu. */
export const outraFoto = (): { buffer: Buffer; originalname: string } => ({ buffer: Buffer.concat([FOTO, Buffer.from(randomUUID())]), originalname: 'foto.png' });
/** Um papel de uma folha só, que não repete. */
export const umPapel = (texto = `Papel ${randomUUID()}`): { buffer: Buffer; originalname: string } => ({ buffer: pdfDeTeste([[texto]]), originalname: 'papel.pdf' });

/** Quinta, 08/04/2027, às 10:20 da loja: o "agora" do protótipo. */
export const HOJE = new Date('2027-04-08T13:20:00Z');
/** O dia e a hora no relógio da loja. */
export const em = (dia: string, hora = '09:00'): Date => new Date(`${dia}T${hora}:00-03:00`);

/** Só a hora para: o banco, as esperas e a fila do Node seguem. */
const SO_O_RELOGIO: any[] = ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'];
export const pararORelogio = (): void => void jest.useFakeTimers({ now: HOJE, doNotFake: SO_O_RELOGIO });
export const soltarORelogio = (): void => void jest.useRealTimers();

/** Um papel como a prova quer que ele esteja: o que a loja disse ao mandar e o que o presidente conferiu. */
export interface PapelDeProva extends Partial<Omit<CorrigirDto, 'versao'>> {
  loja?: string;
  /** Quando a loja fotografou e o presidente conferiu. */
  quando?: Date;
  chegou: string;
  hora?: string;
  quemManda?: AuthUser;
}

type Conexao = Pick<Client, 'query'>;
/** Uma linha: a coluna e o valor. */
export async function insere(c: Conexao, tabela: string, v: Record<string, unknown>): Promise<any> {
  const nomes = Object.keys(v);
  return (await c.query(`insert into ${tabela} (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, Object.values(v))).rows[0];
}

/** O que o banco carimba com o relógio dele. */
const CARIMBOS: Readonly<Record<string, readonly string[]>> = {
  fiscalizacao_visita: ['comecou_em', 'fiscal_em', 'saiu_em', 'terminou_em'],
  fiscalizacao_caso: ['criado_em', 'atualizado_em'],
  fiscalizacao_ponto: ['feito_em', 'tirado_em', 'criado_em'],
  fiscalizacao_foto: ['criado_em'],
  fiscalizacao_evento: ['criado_em'],
  fiscalizacao_pasta_evento: ['criado_em'],
  fiscalizacao_pasta_envio: ['criado_em'],
  fiscalizacao_pasta_cliente: ['criado_em'],
  pacote_avulso: ['criado_em', 'aberto_em', 'recebido_em', 'pediu_outro_em', 'parado_em'],
  pacote_recado: ['criado_em', 'fechado_em'],
  pacote_recado_de_fora: ['criado_em', 'fechado_em'],
  vencimento_mandado: ['criado_em', 'resolvido_em'],
  vencimento_papel: ['criado_em', 'atualizado_em', 'encerrado_em'],
  tarefa_instancia: ['concluido_em'],
  mister_aviso: ['aberto_em', 'visto_em', 'resolvido_em'],
};

/** A IA de mentira: responde o que o papel da vez diz. */
export interface Ia {
  papel: PapelDeTeste;
  servico: any;
}
function iaDeMentira(): Ia {
  const ia: Ia = {
    papel: AUTO,
    servico: {
      temAcesso: async () => true,
      pedir: async (_tenantId: string, p: any) => {
        const campos = Object.keys(p.formato.properties);
        const r = campos.includes('especie') ? ia.papel.classe : campos.includes('pix') ? { ...ia.papel.ficha, pix: 'nenhum', mandaFazer: 'nao' } : ia.papel.segunda;
        return { texto: JSON.stringify(r), parou: 'end_turn', recusou: false };
      },
    },
  };
  return ia;
}

/** O lugar das fotos, de mentira: `abre` diz se ele está no ar. */
const MIDIA = { abre: true };
const midiaDeMentira = { abrirDaEmpresa: async () => (MIDIA.abre ? { buffer: FOTO, mime: 'image/png' } : null) };

/** Os serviços de verdade, sobre a conexão que vier. O e-mail e o WhatsApp são os de mentira. */
export function montarServicos(db: any, ia: any, correio: CorreioDeMentira) {
  const auditoria = new AuditoriaService(db);
  const leitura = new VencimentoLeituraService(db, ia);
  const vencimentos = new VencimentosService(db, auditoria, { criar: async () => ({ id: randomUUID() }) } as any, undefined, leitura);
  const caixa = new CaixaDoPresidenteService(db, auditoria);
  const leitor = new LeitorService(db, vencimentos, caixa, auditoria, leitura);
  const vez = new VezDoCasoService(db, auditoria);
  const modulos = new ModuloService(db, auditoria);
  const casos = new CasosLeituraService(db, vez, vencimentos, caixa, new VencimentoRegrasService(db));
  const ponto = new PontoService(db, auditoria, {} as any, {} as any, {} as any, {} as any);
  const material = new PastaMaterialService(db, casos, vencimentos, midiaDeMentira as any, { get: () => ponto } as any);
  const zap = new PacoteWhatsappService(db, correio.porQr, correio.oficial);
  const avulso = new PacoteAvulsoService(db, new PacoteRecadosService(db, zap), zap, auditoria);
  const pasta = new PastaService(db, vez, material, avulso);
  const pinDaPasta = new FiscalizacaoPinService(db, auditoria);
  return {
    ponto, midia: MIDIA, material, avulso, pasta, pinDaPasta, envio: new PastaEnvioService(db, vez, pasta, avulso, pinDaPasta),
    db, auditoria, modulos, vencimentos, caixa, leitor, vez, acoes: new LeitorAcoesService(db, vencimentos, leitor), casos,
    papeis: new PapeisDoFiscalService(db, vez, vencimentos, caixa), respostas: new RespostasDoFiscalService(vez, vencimentos), pontos: new PontosDaLojaService(db, vez),
    fotos: new FotosDaFiscalizacaoService(db), ajustes: new AjustesDaFiscalizacaoService(db, vez, modulos), volta: new FiscalizacaoVoltaService(db),
    visitas: new VisitasService(db, vez, modulos), mostrar: new PapeisParaMostrarService(db, new CardapioPapelService(db, auditoria)),
  };
}

const DO_AMBIENTE = ['FISCALIZACAO', 'LEITOR_DE_PAPEIS', 'EDGE_MODE', 'MISTER_AVISOS_LIGADOS'] as const;

/** Abre a loja num banco que já tem todas as migrations, com a peça ligada, e o leitor de documentos e o Mister desligados. */
export async function abrirALoja(url: string) {
  const deAntes = DO_AMBIENTE.map((k) => [k, process.env[k]] as const);
  process.env.FISCALIZACAO = '1';
  delete process.env.LEITOR_DE_PAPEIS;
  delete process.env.EDGE_MODE;
  delete process.env.MISTER_AVISOS_LIGADOS;
  const NOME = `fiscalizacao-${process.pid}-${randomInt(1_000_000)}`;
  const pool = new Pool({ connectionString: url, max: 12, application_name: NOME });
  const q = (texto: string, valores: any[] = []): Promise<any[]> => pool.query(texto, valores).then((r) => r.rows);
  const [{ aberta }] = await q(`select clock_timestamp()::text as aberta`);
  const [T, OUTRA] = [randomUUID(), randomUUID()];
  const [CENTRO, NORTE, DA_OUTRA] = [randomUUID(), randomUUID(), randomUUID()];
  await q(`insert into empresa (id, nome) values ($1, 'Teste fiscalização'), ($2, 'Outra empresa')`, [T, OUTRA]);
  await q(`insert into unidade (id, tenant_id, nome) values ($1, $4, 'Loja Centro'), ($2, $4, 'Loja Norte'), ($3, $5, 'Loja da outra')`, [CENTRO, NORTE, DA_OUTRA, T, OUTRA]);

  const entra = async (nome: string, categoria: string, unidadeId: string | null, funcao: string, tenantId = T): Promise<AuthUser> => {
    const [g] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3::text::categoria_hierarquia) returning id`, [tenantId, funcao, categoria]);
    const [c] = await q(`insert into colaborador (tenant_id, nome, unidade_id, funcao_id, vinculo, status) values ($1, $2, $3, $4, 'clt', 'ativo') returning id`, [tenantId, nome, unidadeId, g.id]);
    return { colaboradorId: c.id, tenantId, categoria, unidadeId, nome } as unknown as AuthUser;
  };
  const sergio = await entra('Sérgio Lima', 'presidente', null, 'Presidente');
  const sonia = await entra('Sônia Prado', 'presidente', null, 'C&O');
  const marina = await entra('Marina Alves', 'gerente', CENTRO, 'Gerente');
  const paulo = await entra('Paulo Reis', 'gerente', NORTE, 'Gerente');
  const vizinha = await entra('Vera Lins', 'presidente', null, 'Presidente', OUTRA);
  const vizinho = await entra('Davi Rosa', 'gerente', DA_OUTRA, 'Gerente', OUTRA);
  const suporte = { colaboradorId: 'sup:7', tenantId: T, categoria: 'suporte', nome: 'Suporte' } as unknown as AuthUser;
  await insere(pool, 'advogado', { tenant_id: T, escritorio: 'Dr. Reis', whatsapp: '5511960000001' });
  await insere(pool, 'contador', { tenant_id: T, nome: 'Rita', whatsapp: '5511960000002' });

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
  /** Sem as chaves estrangeiras e os gatilhos: para acertar o que o banco não deixa mudar. */
  const semTravas = (fn: (c: Client) => Promise<void>): Promise<void> =>
    naTransacao(async (c) => {
      await c.query(`set local session_replication_role = 'replica'`);
      await fn(c);
    });
  /**
   * O relógio do Regem vai para `quando`, e o que o banco carimbar com o de hoje vai junto: a história de dezembro a abril de 2027 cabe num teste. Dois passos na mesma
   * hora continuam na ordem em que aconteceram: o tempo desde que a loja abriu entra encolhido, em milésimos. O que veio antes deste passo com a hora de verdade fica
   * antes dele também quando a de verdade já passou da história: sem isso, estes testes reprovariam sozinhos a partir de abril de 2027 (ERR-2070).
   */
  const noDia = async <R>(quando: Date, fn: () => Promise<R>): Promise<R> => {
    const antes = new Date();
    const [{ desde }] = await q(`select clock_timestamp()::text as desde`);
    jest.setSystemTime(quando);
    try {
      return await fn();
    } finally {
      await semTravas(async (c) => {
        for (const [tabela, colunas] of Object.entries(CARIMBOS))
          for (const col of colunas) {
            await c.query(
              `update ${tabela} set ${col} = $2::timestamptz - ($3::timestamptz - ${col}) / 50
                where tenant_id = any($1::uuid[]) and ${col} between $4::timestamptz and $3::timestamptz and ${col} > $2::timestamptz`,
              [[T, OUTRA], quando, desde, aberta],
            );
            await c.query(
              `update ${tabela} set ${col} = $2::timestamptz + (${col} - $4::timestamptz) / 50 where tenant_id = any($1::uuid[]) and ${col} between $3::timestamptz and clock_timestamp()`,
              [[T, OUTRA], quando, desde, aberta],
            );
          }
      });
      jest.setSystemTime(antes);
    }
  };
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

  const ia = iaDeMentira();
  const correio = correioDeMentira();
  const s = montarServicos(drizzle(pool), ia.servico, correio);
  const daEmpresa = new PoolComEmpresa({ connectionString: url, max: 6, application_name: NOME });

  const caso = async (id: string) => (await q(`select *, recebido_dia::text, caixa_dia::text, prazo_ate::text, decisao_dia::text from fiscalizacao_caso where id = $1`, [id]))[0];
  /** Manda a foto pela porta de verdade e devolve o endereço na caixa, que só o presidente recebe. */
  const mandar = async (quem: AuthUser, mandado: MandarPapelDto, papel = umPapel()): Promise<string> => {
    const antes = new Set((await q(`select id from vencimento_mandado where tenant_id = $1`, [T])).map((l) => l.id));
    await s.papeis.mandar(quem, quem.unidadeId ?? null, mandado, [papel]);
    return (await q(`select id from vencimento_mandado where tenant_id = $1`, [T])).find((l) => !antes.has(l.id)).id;
  };
  /** Com o leitor de documentos ligado, só durante a prova. */
  const comLeitor = async <R>(fn: () => Promise<R>): Promise<R> => {
    process.env.LEITOR_DE_PAPEIS = '1';
    try {
      return await fn();
    } finally {
      delete process.env.LEITOR_DE_PAPEIS;
    }
  };
  /** O WhatsApp de uma pessoa ligado ao Mister. O telefone é inventado, e a prova nunca manda nada para fora. */
  const noWhatsapp = async (u: AuthUser): Promise<string> => {
    const telefone = `55119${randomInt(10_000_000, 100_000_000)}`;
    await insere(pool, 'mister_vinculo', { tenant_id: u.tenantId, colaborador_id: u.colaboradorId, telefone, ligado_em: new Date('2026-01-01T12:00:00Z') });
    return telefone;
  };
  /** Com o Mister ligado e o WhatsApp do presidente, os avisos chegam a ele. */
  const ligarOMister = async (): Promise<void> => {
    process.env.MISTER_AVISOS_LIGADOS = '1';
    await insere(pool, 'modulo_ativacao', { tenant_id: T, unidade_id: null, modulo: 'mister', ativo: true });
    await noWhatsapp(sergio);
  };
  const desligarOMister = async (): Promise<void> => {
    delete process.env.MISTER_AVISOS_LIGADOS;
    for (const tabela of ['modulo_ativacao', 'mister_vinculo', 'mister_aviso_regra', 'mister_aviso']) await q(`delete from ${tabela} where tenant_id = $1`, [T]);
  };
  const comMister = async <R>(fn: () => Promise<R>): Promise<R> => {
    await ligarOMister();
    try {
      return await fn();
    } finally {
      await desligarOMister();
    }
  };
  /** O auto de exemplo do leitor (ciência em 21/12/2026, 15 dias, multa de R$ 4.200,00): a foto chega à caixa, e o presidente guarda com a ficha lida. */
  const peloLeitor = (quem: AuthUser = sergio, chegou = '2026-12-21'): Promise<{ id: string; papelId: string; lida: any; guardou: any }> =>
    comLeitor(async () => {
      ia.papel = AUTO;
      const folhas = [AUTO.paginas[0], [...AUTO.paginas[1], `Via ${randomUUID()}`]];
      const id = await mandar(quem, { recebidoDia: chegou, orgao: 'vigilancia', lojaId: quem.unidadeId ?? CENTRO }, { buffer: pdfDeTeste(folhas), originalname: 'auto.pdf' });
      const lida: any = await s.leitor.lerMandado(sergio, null, id, {});
      const guardou: any = await s.leitor.guardar(sergio, null, { mandadoId: id, tipo: lida.tipo, ficha: JSON.stringify(lida.leitura.ficha) } as any);
      return { id, papelId: guardou.id, lida: lida.leitura, guardou };
    });
  /** A loja manda a foto e o presidente confere, cada um pela porta dele. */
  const guardar = async (o: PapelDeProva): Promise<Guardado & { papelId: string }> => {
    const { loja = CENTRO, quando, chegou, hora, quemManda = sergio, ...conferido } = o;
    const fazer = async () => {
      const id = await mandar(quemManda, { recebidoDia: chegou, ...(hora ? { recebidoHora: hora } : {}), lojaId: loja });
      const prazo = conferido.prazoComo === undefined ? { prazoComo: 'dias' as const, prazoQuantos: 15 } : {};
      return s.papeis.conferir(sergio, null, id, { versao: 1, orgao: 'vigilancia', ...prazo, ...conferido });
    };
    const r = quando ? await noDia(quando, fazer) : await fazer();
    return { ...r, papelId: (await caso(r.id)).papel_id };
  };

  return {
    ...s, url, pool, q, T, OUTRA, CENTRO, NORTE, DA_OUTRA, sergio, sonia, marina, paulo, vizinha, vizinho, suporte, ia, correio, semTravas, noDia, juntas, presas, entra, caso, mandar, guardar, peloLeitor, comLeitor, ligarOMister, desligarOMister, comMister, noWhatsapp,
    /** Os mesmos serviços, com a separação por empresa ligada no banco: chamar dentro de `comEmpresaNoBanco`. */
    comBarreira: montarServicos(drizzle(daEmpresa), ia.servico, correio),
    /** Como no ar com a separação ligada: o pedido com empresa vai pelo banco dela; a rotina, sem empresa, pela conexão de sempre. */
    comoNoAr: montarServicos(comCaminhoPorEmpresa(drizzle(pool) as any, drizzle(daEmpresa) as any), ia.servico, correio),
    papel: async (id: string) =>
      (await q(
        `select p.*, p.vence_em::text, p.encerrado_dia::text, p.encerrado_em::text as encerrado_em,
                (select jsonb_agg(jsonb_build_object('chave', d.chave, 'dia', d.dia, 'folga', d.folga_dias, 'decide', d.decide, 'conta', d.conta) order by d.chave) from vencimento_data d where d.papel_id = p.id) as datas
           from vencimento_papel p where p.id = $1`,
        [id],
      ))[0],
    eventos: (casoId: string) => q(`select tipo, dia::text, por_id, por_nome, detalhe from fiscalizacao_evento where caso_id = $1 order by ordem`, [casoId]),
    /** `saiu_as`: no relógio da loja. */
    visita: async (id: string) => (await q(`select *, to_char(saiu_em at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI') as saiu_as from fiscalizacao_visita where id = $1`, [id]))[0],
    eventosDaVisita: (id: string) => q(`select tipo, texto, por_nome, detalhe from fiscalizacao_evento where visita_id = $1 order by ordem`, [id]),
    pontosDe: (casoId: string) => q(`select *, ate::text, feito_dia::text from fiscalizacao_ponto where caso_id = $1 order by ordem`, [casoId]),
    tarefaDe: async (pontoId: string) =>
      (await q(
        `select i.id, i.estado::text, i.data::text, i.deleted_at is not null as apagada, i.concluido_por_id, i.concluido_em, i.colaborador_resolvido_id, d.titulo, d.descricao, d.prioridade, d.deleted_at is not null as def_apagada
           from fiscalizacao_ponto x join tarefa_def d on d.id = x.tarefa_def_id join tarefa_instancia i on i.tarefa_def_id = d.id where x.id = $1`,
        [pontoId],
      ))[0],
    fotosDe: (coluna: 'caso_id' | 'ponto_id' | 'visita_id', id: string) => q(`select id, tipo, mime, bytes from fiscalizacao_foto where ${coluna} = $1 order by criado_em`, [id]),
    trilha: (entidadeId: string) => q(`select acao, tipo, actor_id, actor_perfil, unidade_id, detalhe from audit_log where tenant_id = $1 and entidade_id = $2 order by seq`, [T, entidadeId]),
    /** Com a peça desligada, só durante a prova. */
    desligada: async <R>(fn: () => Promise<R>): Promise<R> => {
      delete process.env.FISCALIZACAO;
      try {
        return await fn();
      } finally {
        process.env.FISCALIZACAO = '1';
      }
    },
    fechar: async () => {
      for (const [k, v] of deAntes) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      await Promise.all([pool.end(), daEmpresa.end()]);
    },
  };
}
export type LojaDoFiscal = Awaited<ReturnType<typeof abrirALoja>>;
