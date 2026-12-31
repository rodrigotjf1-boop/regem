import { randomInt, randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { lerPelosNumeros } from '../compras-prontas/envio/envio.banco';
import { abrirOConsumo, tabelasDoConsumo, type OConsumo } from '../lucro-do-prato/consumo/consumo.bancada.teste-spec';
import { ContasParaAvisarService } from '../lucro-do-prato/contas-para-avisar.service';
import { SEM_CONCILIACAO } from '../lucro-do-prato/lucro-na-conversa';
import { LucroParaAvisarService } from '../lucro-do-prato/lucro-para-avisar.service';
import { LucroPeloMisterService } from '../lucro-do-prato/lucro-pelo-mister.service';
import { LucroPrecoService } from '../lucro-do-prato/lucro-preco.service';
import { PIN, semearODesenho, servicosDo, URL_PG } from '../lucro-do-prato/lucro.semente.teste-spec';
import { abrirAsTaxas, AGORA, HOJE, type AsTaxas } from '../lucro-do-prato/taxas/taxas.bancada.teste-spec';
import { MisterAcoesService } from './mister-acoes.service';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { situacoesDasTaxasNaVolta } from './mister-avisos-taxas.leitura';
import { MisterAvisosService } from './mister-avisos.service';
import { botao, DO_MISTER, type Dita } from './mister-compras-pg.teste-spec';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { TEXTOS_DA_PERGUNTA as T, TEXTOS_DO_LUCRO } from './mister-lucro';
import { MisterLucroService } from './mister-lucro.service';
import { MisterLucroToquesService, TEXTOS_DO_TOQUE_DO_LUCRO } from './mister-lucro-toques.service';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LUCRO, AS TAXAS E O CONSUMO NO MISTER (LP5), de ponta a ponta contra Postgres: a consulta, a pergunta à operadora com o "enviar" digitado, os avisos, os botões, e
// o preço pela conversa, com o PIN e a volta. De mentira, só a rede: o que sairia no WhatsApp e no e-mail. As frases, uma a uma, estão em `mister-lucro.spec.ts`; as
// contas, em `lucro-do-prato/`; o prato que a nota apertou, em `mister-avisos-lucro-pg.spec.ts`. Operadora, loja, pessoa e número são inventados.

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-lucro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(240_000);

const DEZEMBRO = '2026-12';
const limpo = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v)).replace(/\u00a0/g, ' ');

/** O Mister inteiro sobre a bancada das taxas e do consumo. O relógio do JavaScript está parado no dia do desenho, e o do banco é o de verdade. */
async function abrirOMister(b: AsTaxas, c: OConsumo) {
  const modulos: any = { ativo: async () => true };
  const ditas: Dita[] = [];
  const numero = Object.assign(new MisterNumeroService(b.db), {
    ler: async () => ({ ligado: true, provedor: 'oficial' }),
    enviarResposta: async (para: string, r: Omit<Dita, 'para'>) => {
      ditas.push({ para, ...r });
      return { wamid: `wamid.${randomUUID()}`, pelo: 'meta' };
    },
  }) as unknown as MisterNumeroService;
  /** O que não é comando segue para a IA. */
  const paraAIA: string[] = [];
  const fila: any = { enfileirar: async (_dono: unknown, texto: string) => !!paraAIA.push(texto), limiteDeMidia: async () => null };
  const entrada = new MisterEntradaService(b.db, numero, modulos, fila, b.auditoria, { parado: async () => false } as any);
  const propostas = new MisterPropostasService(b.db, numero, entrada, undefined, b.auditoria, modulos);
  const ferramentas: MisterFerramentasService = new (MisterFerramentasService as any)(b.db, modulos, ...Array(9).fill({}));

  // A execução corre depois da resposta: a prova espera por ela. A hora da autorização passa a ser a do relógio da prova, senão ela parece parada há dias.
  const executando = new Set<Promise<unknown>>();
  const executar = propostas.executar.bind(propostas);
  propostas.executar = (id) => {
    const tarefa = b.q('update mister_proposta set respondida_em = to_timestamp($2::float8 / 1000) where id = $1', [id, Date.now()]).then(() => executar(id));
    executando.add(tarefa);
    void tarefa.catch(() => undefined).finally(() => executando.delete(tarefa));
    return tarefa;
  };

  const s = servicosDo(b);
  const paraAvisar = new LucroParaAvisarService(b.db, s.custos, s.quadro, new ContasParaAvisarService(b.db, b.taxas, c.consumo));
  const area = new LucroPeloMisterService(s.tela, b.taxas, c.consumo, b.perguntas);
  /** Se o módulo do lucro está neste servidor. */
  const estado = { comAArea: true };
  const moduleRef: any = {
    get: (peca: unknown) => {
      const achada = estado.comAArea ? new Map<unknown, unknown>([[LucroPeloMisterService, area], [LucroPrecoService, s.preco]]).get(peca) : undefined;
      if (!achada) throw new Error('não está neste servidor');
      return achada;
    },
  };
  const lucro = new MisterLucroService(b.db, ferramentas, propostas, numero, b.auditoria, moduleRef, entrada);
  // As ações têm muitas peças: aqui, só as que o preço usa.
  const acoes: MisterAcoesService = new (MisterAcoesService as any)(b.db, ferramentas, propostas, numero, undefined, undefined, b.auditoria, undefined, s.produto, ...Array(6).fill(undefined), moduleRef);
  const toques = new MisterLucroToquesService(b.db, ferramentas, propostas, numero, lucro, acoes, entrada, new MisterPreferenciaService(b.db), moduleRef);
  for (const x of [propostas, lucro, acoes, toques]) x.onModuleInit();

  const config = new MisterAvisosConfigService(b.db, b.auditoria);
  // Só os avisos daqui: as outras fontes têm as specs delas.
  const SoDaqui = class extends MisterAvisosService {
    override situacoes = (soEmpresas?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> => situacoesDasTaxasNaVolta(b.db, paraAvisar, soEmpresas, agora);
  };
  const avisos: MisterAvisosService = new (SoDaqui as any)(b.db, config, numero, modulos, undefined, undefined, entrada, propostas);

  const telefones = new Map<string, string>();
  const telefoneDe = (u: AuthUser): string => telefones.get(u.colaboradorId)!;
  const ligar = async (...quem: AuthUser[]): Promise<void> => {
    for (const u of quem) {
      telefones.set(u.colaboradorId, `5500${String(randomInt(1e9)).padStart(9, '0')}`);
      await b.q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em, ultima_entrada_em) values ($1, $2, $3, now() - interval '1 minute', now())`, [u.tenantId, u.colaboradorId, telefoneDe(u)]);
    }
  };
  const escopo = async (u: AuthUser): Promise<EscopoDoMister> => (await ferramentas.escopo(u.tenantId, u.colaboradorId, telefoneDe(u)))!;
  /** O que o Mister disse desde que isto começou, a quem quer que seja, até acabar o que começou. */
  const disse = async <R>(faz: () => Promise<R>): Promise<{ volta: R; ditas: Dita[] }> => {
    const de0 = ditas.length;
    const volta = await faz();
    while (executando.size) await Promise.allSettled([...executando]);
    return { volta, ditas: ditas.slice(de0) };
  };
  const chega = async (u: AuthUser, m: { texto: string; botaoId?: string; encaminhada?: boolean }): Promise<string[]> => {
    const { ditas: d } = await disse(() =>
      entrada.receber({ telefone: telefoneDe(u), texto: m.texto, botaoId: m.botaoId ?? null, wamid: `wamid.${randomUUID()}`, codigoDoModelo: null, midia: null, cita: null, ...(m.encaminhada ? { encaminhada: true } : {}) } as any),
    );
    return d.map((x) => limpo(x.texto));
  };
  /** A página do PIN compara o prazo com o relógio do JavaScript, e a gravação, com o do banco: vale o mais tarde dos dois. */
  const noRelogioDaProva = (id: string | undefined) =>
    b.q(`update mister_proposta set vence_em = greatest(now(), to_timestamp($2::float8 / 1000)) + interval '20 minutes' where id = $1 and situacao = 'proposta' and vence_em > now()`, [id, Date.now()]);
  const codigoDe = (d: Dita): string => /\/m\/([A-Za-z0-9_-]{32})$/.exec(d.link?.url ?? '')?.[1] ?? '';

  return {
    ditas, paraAIA, numero, propostas, ferramentas, lucro, acoes, toques, avisos, paraAvisar, estado, s, telefoneDe, ligar, escopo, disse,
    /** A IA chama a ferramenta, e a conversa manda o que ela deixou pronto, com a cópia que o "enviar" procura. */
    chama: async (u: AuthUser, qual: string, en: Record<string, unknown> = {}, falas: string[] = []) => {
      const e = await escopo(u);
      const r: any = await ferramentas.executar(e, qual, { loja: '', ...en, __origem: { resultados: [], falas } });
      const { ditas: d } = await disse(async () => {
        for (const { memoria, ...m } of r.mensagens ?? [])
          await numero.enviar(telefoneDe(u), m, { tenantId: u.tenantId, unidadeId: null, colaboradorId: u.colaboradorId, tipo: 'resposta', texto: memoria ?? m.texto });
      });
      return { r, ditas: d };
    },
    digita: (u: AuthUser, texto: string, mais: { encaminhada?: boolean } = {}) => chega(u, { texto, ...mais }),
    toca: (u: AuthUser, botaoId: string) => chega(u, { texto: '', botaoId }),
    pagina: async (d: Dita): Promise<any> => (await noRelogioDaProva(d.proposta), propostas.verPeloLink(codigoDe(d))),
    digitaOPin: async (d: Dita, pin: string) => {
      await noRelogioDaProva(d.proposta);
      const { volta, ditas: x } = await disse(() => propostas.autorizarPeloLink(codigoDe(d), pin));
      return { volta: volta as any, ditas: x.map((y) => limpo(y.texto)) };
    },
    propostasDe: (t: string) => b.q('select id::text as id, procedimento, nivel, situacao, parametros, resultado from mister_proposta where tenant_id = $1 order by criada_em, id', [t]),
    avisosDe: (t: string) => b.q('select id::text as id, tipo, situacao, titulo, detalhe, dados from mister_aviso where tenant_id = $1 order by titulo', [t]),
    /** Uma volta dos avisos naquele instante, dentro das 24 horas da conversa. */
    volta: async (t: string, quando: Date): Promise<Dita[]> => {
      const antes = (await b.q('select id::text as id from mister_aviso where tenant_id = $1', [t])).map((x) => x.id);
      await b.q('update mister_vinculo set ultima_entrada_em = $2 where tenant_id = $1', [t, quando]);
      const { ditas: d } = await disse(() => avisos.volta([t], quando));
      await b.q('update mister_aviso set aberto_em = $2 where tenant_id = $1 and not (id = any($3::uuid[]))', [t, quando, antes]);
      await b.q('update mister_vinculo set ultima_entrada_em = now() where tenant_id = $1', [t]);
      return d;
    },
  };
}

descrever('o lucro, as taxas e o consumo no Mister (Postgres)', () => {
  let b: AsTaxas;
  let c: OConsumo;
  let m: Awaited<ReturnType<typeof abrirOMister>>;
  const APP = process.env.APP_URL;
  beforeAll(async () => {
    b = await abrirAsTaxas('mister_lucro', { migrations: DO_MISTER, textos: [tabelasDoConsumo()] });
    c = await abrirOConsumo('', b);
    process.env.APP_URL = 'https://app.exemplo';
    m = await abrirOMister(b, c);
  });
  afterAll(async () => {
    // As tabelas do Mister apontam para as pessoas: saem com o esquema, antes delas.
    await b?.fechar();
    if (APP === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = APP;
  });
  beforeEach(async () => {
    Object.assign(process.env, { CONCILIACAO: '1', COMPRAS_PRONTAS: '1', LUCRO_DO_PRATO: '1', MISTER_AVISOS_LIGADOS: '1' });
    m.estado.comAArea = true;
    m.ditas.length = m.paraAIA.length = 0;
    b.rede.saidas = [];
    await b.lerANorma(HOJE);
  });
  afterEach(() => void delete process.env.MISTER_AVISOS_LIGADOS);

  /** A rede das taxas, com o presidente e o gerente do Centro no Mister, e a Vale Sol no cadastro. */
  const aRede = async (o: { cadastro?: boolean } = {}) => {
    const d = await b.semear();
    if (o.cadastro !== false) await b.cadastrar(d.casa, 'Vale Sol');
    await m.ligar(d.paulo, d.gil);
    return d;
  };
  type Rede = Awaited<ReturnType<typeof aRede>>;
  const pergunta = (d: Rede, operadora = 'Vale Sol') => m.chama(d.paulo, 'pergunta_a_operadora', { operadora, mesDasTaxas: '' });
  const enviadas = (): any[] => b.rede.saidas;

  // ─── A consulta ────────────────────────────────────────────────────────────

  describe('a consulta', () => {
    it('ao presidente, os números da tela e o endereço dela; ao gerente, taxas e desconto são com o presidente, e do consumo só o que não tem valor', async () => {
      const d = await aRede();
      const { r } = await m.chama(d.paulo, 'lucro_e_taxas', { assuntoDoLucro: 'taxas' });
      expect(r).toMatchObject({ ok: true, dados: { mes: 'Dezembro de 2026', limiteDoVale: { taxaAte: '3,6%', norma: 'Decreto 12.712/2025' } }, abrir: [{ url: `https://app.exemplo/formas-pagamento?aba=taxas&mes=${DEZEMBRO}` }] });
      expect(r.dados.vales.map((v: any) => [v.operadora, v.aMaisEmReais ?? null])).toEqual([['Vale Sol', 156.2], ['Vale Verde', null], ['Vale Lua', null]]);

      for (const assuntoDoLucro of ['taxas', 'desconto_no_pix']) {
        const doGerente = (await m.chama(d.gil, 'lucro_e_taxas', { assuntoDoLucro, descontoEmPct: 5 })).r;
        expect(doGerente).toMatchObject({ ok: false, dados: { motivo: 'perfil' } });
        expect(limpo(doGerente.dados)).not.toMatch(/\d,\d|R\$/);
      }
      expect((await m.chama(d.gil, 'pergunta_a_operadora', { operadora: 'Vale Sol' })).r).toMatchObject({ ok: false, dados: { motivo: 'perfil' } });

      const r2 = await c.rede();
      await m.ligar(r2.marina);
      await c.luzDoDesenho(r2.casa, r2.centro);
      const consumo = (await m.chama(r2.marina, 'lucro_e_taxas', { assuntoDoLucro: 'consumo' })).r;
      expect(consumo.ok).toBe(true);
      expect(limpo(consumo.dados)).not.toMatch(/emReais|EmReais|R\$/);
    });

    it('o PIN da sessão que falta, a conciliação desligada e a chave desligada: nenhum número sai', async () => {
      const d = await aRede();
      const e = { ...(await m.escopo(d.paulo)), verValores: false, pinPendente: true };
      for (const [qual, en] of [['lucro_e_taxas', { assuntoDoLucro: 'taxas' }], ['pergunta_a_operadora', { operadora: 'Vale Sol' }]] as const)
        expect((await m.ferramentas.executar(e as EscopoDoMister, qual, { loja: '', ...en })).dados).toMatchObject({ erro: TEXTOS_DO_LUCRO.pinDaSessao });
      delete process.env.CONCILIACAO;
      expect((await m.chama(d.paulo, 'lucro_e_taxas', { assuntoDoLucro: 'taxas' })).r.dados).toEqual({ falta: SEM_CONCILIACAO });
      process.env.CONCILIACAO = '1';
      delete process.env.LUCRO_DO_PRATO;
      expect((await m.chama(d.paulo, 'lucro_e_taxas', { assuntoDoLucro: 'taxas' })).r).toMatchObject({ ok: false });
      process.env.LUCRO_DO_PRATO = '1';
      m.estado.comAArea = false;
      expect((await m.chama(d.paulo, 'lucro_e_taxas', { assuntoDoLucro: 'taxas' })).r.dados).toEqual({ erro: TEXTOS_DO_LUCRO.indisponivel });
    });
  });

  // ─── A pergunta à operadora ────────────────────────────────────────────────

  describe('a pergunta à operadora', () => {
    it('a mensagem inteira aparece, e só a frase de quem pediu a manda, com o PIN no contato novo, uma vez', async () => {
      const d = await aRede();
      const { r, ditas: [mostrada, ...mais] } = await pergunta(d);
      expect([r.ok, r.dados.numero, r.dados.operadora, mais]).toEqual([true, 1, 'Vale Sol', []]);
      expect(limpo(r.dados)).not.toMatch(/enviar 1/);
      const texto = limpo(mostrada.texto);
      expect(texto).toMatch(/^\*Pergunta à operadora 1: Vale Sol, sobre o vale de dezembro\*\nLoja Centro\n\nVai para Vale Sol, por e-mail, em valesol@operadora\.test\./);
      expect(texto).toMatch(/Para mandar, digite \*enviar 1\*\.$/);
      expect(texto).not.toMatch(/ilegal|infra|descumpr|não permite/i);
      // O número é um só na empresa inteira, e as compras não acham este.
      expect(await lerPelosNumeros(b.db, d.t, [d.centro, d.norte], [1])).toEqual([]);

      // Nem o "1", nem "pode mandar", nem o texto encaminhado, nem a frase digitada por outra pessoa.
      for (const frase of ['1', 'pode mandar']) await m.digita(d.paulo, frase);
      await m.digita(d.paulo, 'enviar 1', { encaminhada: true });
      await m.digita(d.gil, 'enviar 1');
      expect(enviadas()).toEqual([]);
      expect((await m.propostasDe(d.t)).map((p) => [p.procedimento, p.nivel, p.situacao])).toEqual([['mandar_pergunta_a_operadora', 'botao', 'proposta']]);

      const { ditas: [link] } = await m.disse(() => m.digita(d.paulo, 'Enviar 1.'));
      expect(limpo(link.texto)).toMatch(/^Vou fazer:\nMandar a pergunta à operadora 1: Vale Sol\./);
      expect(await m.digita(d.paulo, 'enviar 1')).toEqual([expect.stringMatching(/^Falta só o seu PIN: /)]);
      const vista = await m.pagina(link);
      expect(vista).toMatchObject({ titulo: 'Mandar a pergunta à operadora 1: Vale Sol?', botao: 'Mandar', valor: null, pin: { tipo: 'aprovacao' } });
      expect((await m.digitaOPin(link, '482914')).volta.erro).toMatch(/PIN não confere/);
      expect(enviadas()).toEqual([]);

      const { ditas: fim } = await m.digitaOPin(link, PIN);
      expect(fim[fim.length - 1]).toMatch(/^✅ Feito às \d\d:\d\d\. Mandada à Vale Sol, para .*Se não responderem até 12\/01\/2027, eu lembro você\./);
      expect(enviadas()).toMatchObject([{ por: 'email', para: 'valesol@operadora.test' }]);
      expect(limpo(texto)).toContain(limpo(enviadas()[0].texto).split('\n\n')[1]);
      expect(await b.trilha(d.t, 'mister_proposta_autorizada')).toMatchObject([{ detalhe: { procedimento: 'mandar_pergunta_a_operadora' } }]);

      // A mesma frase, e o link já usado, não mandam outra.
      expect(await m.digita(d.paulo, 'enviar 1')).toEqual([expect.stringMatching(/Mandada por Paulo|já saiu|já foi/i)]);
      await m.digitaOPin(link, PIN);
      expect(enviadas()).toHaveLength(1);
      expect((await pergunta(d)).r).toMatchObject({ ok: false, dados: { erro: expect.stringMatching(/Mandada por Paulo/) } });
    });

    it('com o contato que já recebeu uma, a frase basta; e o que mudou no meio aparece de novo, sem sair', async () => {
      const d = await aRede();
      await pergunta(d);
      const { ditas: [link] } = await m.disse(() => m.digita(d.paulo, 'enviar 1'));
      await m.digitaOPin(link, PIN);
      // Outra loja, a mesma operadora e o mesmo contato.
      await b.lote(d.casa, d.norte, { quemCobra: 'Vale Sol', de: '2026-12-02', ate: '2026-12-04', previsto: '2026-12-12', vendas: 3, bruto: 200_000, taxa: 510 });
      const segunda = await m.chama(d.paulo, 'pergunta_a_operadora', { operadora: 'Vale Sol', loja: 'Loja Norte' });
      expect(segunda.r.dados).toMatchObject({ mostrada: true, numero: 2 });
      expect(limpo(segunda.ditas[0].texto)).not.toMatch(/PIN/);

      // Chegou mais um repasse antes da frase: os números são outros.
      await b.lote(d.casa, d.norte, { quemCobra: 'Vale Sol', de: '2026-12-05', ate: '2026-12-07', previsto: '2026-12-14', vendas: 1, bruto: 100_000, taxa: 510 });
      const [deNovo, ...mais] = await m.digita(d.paulo, 'enviar 2');
      expect(mais).toEqual([]);
      expect(deNovo.startsWith(T.mudou)).toBe(true);
      expect(deNovo).toContain('R$ 3.000,00');
      expect(enviadas()).toHaveLength(1);

      const [mandando, fim] = await m.digita(d.paulo, 'enviar 2');
      expect([mandando, fim]).toEqual([T.mandando, expect.stringMatching(/^✅ Feito às /)]);
      expect(enviadas()).toHaveLength(2);
      expect(limpo(enviadas()[1].texto)).toContain('R$ 3.000,00');
    });

    it('quando o último pedido da mesma frase foi de outra parte do Regem, ela não é daqui', async () => {
      const d = await aRede();
      await pergunta(d);
      await m.numero.enviar(m.telefoneDe(d.paulo), { texto: 'Para pagar as contas que bateram, digite *enviar 1*.' }, { tenantId: d.t, unidadeId: null, colaboradorId: d.paulo.colaboradorId, tipo: 'resposta' });
      m.ditas.length = 0;
      const quem: QuemTocou = { telefone: m.telefoneDe(d.paulo), wamid: 'wamid.x', vinculos: [{ tenantId: d.t, colaboradorId: d.paulo.colaboradorId, unidadeId: null, nivel: 'presidente', empresa: 'Teste' }] };
      expect([await m.lucro.enviar('enviar 1', quem), m.ditas]).toEqual([false, []]);
      expect(await m.lucro.enviar('enviar 99', quem)).toBe(false);
    });

    it('sem a leitura do dia da norma a mensagem não fica pronta; sem o contato no cadastro, o texto é para a pessoa copiar', async () => {
      const d = await aRede({ cadastro: false });
      const copiar = await pergunta(d);
      expect(copiar.r).toMatchObject({ ok: true, dados: { naoSaiDaqui: expect.stringContaining('Cadastros › Fornecedores') } });
      expect(copiar.ditas).toHaveLength(1);
      expect(limpo(copiar.ditas[0].texto)).toMatch(/Podem nos explicar/);
      await b.cadastrar(d.casa, 'Vale Sol');
      await b.lerANorma('2027-01-04');
      const espera = await pergunta(d);
      expect([espera.r.ok, espera.ditas]).toEqual([false, []]);
      expect(espera.r.dados.erro).toMatch(/alguém da DMS lê a norma/);
      expect(await m.propostasDe(d.t)).toEqual([]);
    });
  });

  // ─── Os avisos e os botões ─────────────────────────────────────────────────

  describe('os avisos', () => {
    const daqui = (minutos: number): Date => new Date(AGORA.getTime() + minutos * 60_000);
    const para = (l: readonly Dita[], u: AuthUser): Dita[] => l.filter((x) => x.para === m.telefoneDe(u));

    it('os vales e a antecipação vão só ao presidente, uma vez; o botão mostra a mensagem, e o "enviar" a manda', async () => {
      const d = await aRede();
      const saiu = await m.volta(d.t, AGORA);
      expect([saiu.length, para(saiu, d.gil)]).toEqual([2, []]);
      expect(await m.volta(d.t, daqui(1))).toEqual([]);
      const vales = saiu.find((x) => /Conferi os vales/.test(x.texto))!;
      const antecipacao = saiu.find((x) => /antecipação/i.test(x.texto))!;
      expect(limpo(vales.texto)).toContain('A Vale Sol cobrou 5,1%, e o limite é 3,6%.');
      expect([vales, antecipacao].map((x) => x.botoes?.map((y) => y.titulo))).toEqual([['Ver a mensagem', 'Ver a conta', 'Me lembra amanhã'], ['Ver a conta', 'Me lembra amanhã']]);

      // O que a conversa recebe junto: o título e onde achar o resto, sem repetir os números.
      const linhas = await m.lucro.emAndamento(await m.escopo(d.paulo));
      expect(linhas.join('\n')).toContain('chame pergunta_a_operadora com o mês 2026-12');
      expect(await m.lucro.emAndamento(await m.escopo(d.gil))).toEqual([]);

      const [conta] = (await m.disse(() => m.toca(d.paulo, botao(vales, 'Ver a conta')))).ditas;
      expect(conta.link?.url).toBe(`https://app.exemplo/formas-pagamento?aba=taxas&mes=${DEZEMBRO}&loja=${d.centro}`);
      const [mostrada] = await m.toca(d.paulo, botao(vales, 'Ver a mensagem'));
      expect(mostrada).toMatch(/^\*Pergunta à operadora 1: Vale Sol/);
      const { ditas: [link] } = await m.disse(() => m.digita(d.paulo, 'enviar 1'));
      await m.digitaOPin(link, PIN);
      expect(enviadas()).toHaveLength(1);

      // A que foi perguntada sai do aviso, e a outra fica nele, sem mensagem nova.
      expect(await m.volta(d.t, daqui(2))).toEqual([]);
      const [aviso] = (await m.avisosDe(d.t)).filter((a) => a.dados.de === 'vales');
      expect([aviso.situacao, aviso.dados.vale, aviso.detalhe.includes('Vale Sol')]).toEqual(['aberto', 'vale verde', false]);
      // Quem descobrisse o botão sem ser o presidente não lê nada.
      expect(await m.toca(d.gil, botao(vales, 'Ver a mensagem'))).toEqual([TEXTOS_DO_TOQUE_DO_LUCRO.naoESeu]);
      expect(await m.toca(d.paulo, botao(antecipacao, 'Me lembra amanhã'))).toEqual([expect.stringMatching(/^Certo\. Volto a falar disso amanhã, às 09:30/)]);
    });

    it('com a conciliação ou a chave desligada o que estava aberto fecha calado; o que não deu para ler fica como está', async () => {
      const d = await aRede();
      const [primeiro] = await m.volta(d.t, AGORA);
      const abertos = async () => (await m.avisosDe(d.t)).filter((a) => a.situacao === 'aberto').length;
      const ler = jest.spyOn(b.taxas, 'paraAvisar').mockRejectedValue(new Error('fora do ar'));
      // O ajuste mudou: a volta relê, e a leitura falha.
      await b.q('insert into lucro_ajuste (tenant_id, reclamar_desde, versao) values ($1, 5000, 2)', [d.t]);
      expect([await m.volta(d.t, daqui(1)), await abertos()]).toEqual([[], 2]);
      expect(ler).toHaveBeenCalled();
      ler.mockRestore();
      delete process.env.CONCILIACAO;
      expect([await m.volta(d.t, daqui(2)), await abertos()]).toEqual([[], 0]);
      expect(await m.toca(d.paulo, botao(primeiro, 'Me lembra amanhã'))).toEqual([expect.stringMatching(/^Isto saiu dos avisos: /)]);
      delete process.env.LUCRO_DO_PRATO;
      expect(await m.toca(d.paulo, botao(primeiro, 'Ver a conta'))).toEqual([TEXTOS_DO_LUCRO.indisponivel]);
    });

    it('as fotos do relógio da água vão a quem é gerente da loja, sem valor nenhum, e a quem é de outra loja, não', async () => {
      const r = await c.rede();
      await m.ligar(r.paulo, r.marina, r.gil);
      await c.relogio.pedir(r.paulo, r.centro, { loja: r.centro }, AGORA);
      // A foto é a de fechar: o pedido sai no fim da tarde.
      expect(await m.volta(r.t, AGORA)).toEqual([]);
      const saiu = await m.volta(r.t, new Date(`${HOJE}T17:00:00-03:00`));
      expect(saiu.map((x) => x.para)).toEqual([m.telefoneDe(r.marina)]);
      expect(limpo(saiu[0].texto)).toMatch(/Preciso de duas fotos do relógio da água/);
      expect(limpo(saiu[0].texto)).not.toMatch(/R\$/);
      const { ditas: [tela] } = await m.disse(() => m.toca(r.marina, botao(saiu[0], 'Mandar as fotos')));
      expect(tela.link?.url).toBe(`https://app.exemplo/financeiro?consumo=relogio&loja=${r.centro}`);
      expect(await m.toca(r.gil, botao(saiu[0], 'Mandar as fotos'))).toEqual([TEXTOS_DO_TOQUE_DO_LUCRO.naoESeu]);
    });
  });

  // ─── O portão ──────────────────────────────────────────────────────────────

  describe('o portão: o preço pela conversa', () => {
    type Canal = 'balcao' | 'cardapio' | 'ifood' | '99';
    const COLUNA: Record<Canal, string> = { balcao: 'v', cardapio: 'c', ifood: 'i', '99': 'n' };
    const DEZ: [prato: string, canal: Canal, para: number][] = [
      ['escond', 'ifood', 31.9], ['exec', '99', 39.9], ['parmeg', 'balcao', 44.9], ['salada', 'cardapio', 32.9], ['burger', 'ifood', 33.9],
      ['batata', 'balcao', 23.5], ['pernil', 'ifood', 28.9], ['suco', 'cardapio', 12.9], ['refri', '99', 8.5], ['pudim', 'balcao', 14.5],
    ];
    const aCasa = async () => {
      const d = await semearODesenho(b);
      const u = await d.casa.pessoa('Paulo', 'presidente', { pin: true, valores: true });
      await m.ligar(u);
      const nomes = new Map((await b.q('select id::text as id, nome from produto where tenant_id = $1', [d.t])).map((x) => [x.id, x.nome]));
      const doisCentavos = (v: unknown) => (v === null ? null : Number(v).toFixed(2));
      const precos = async () =>
        (await b.q('select id::text as id, preco_venda::text as v, preco_cardapio::text as c, preco_ifood::text as i, preco_99::text as n from produto where tenant_id = $1 order by id', [d.t]))
          .map((x) => ({ id: x.id, v: doisCentavos(x.v), c: doisCentavos(x.c), i: doisCentavos(x.i), n: doisCentavos(x.n) }));
      const mudancas = (): Promise<any[]> => b.q('select id::text as id, chave from lucro_mudanca where tenant_id = $1 and volta_de is null order by feita_em, id', [d.t]);
      /** A pessoa pede, vê o de antes e o de depois na página, e põe o PIN. */
      const muda = async (prato: string, canal: Canal, para: number) => {
        const { r } = await m.chama(u, 'propor_acao', { acao: 'mudar_preco', produto: nomes.get(d.id[prato]), canais: [canal], precoNovo: para }, [`muda o preço para ${para}`]);
        if (!r.proposta) throw new Error(`não propôs: ${JSON.stringify(r.dados)}`);
        const { ditas: [link] } = await m.disse(() => m.propostas.enviarLink(r.proposta.id, u.colaboradorId, m.telefoneDe(u), r.proposta.pergunta));
        return { link, vista: await m.pagina(link), ...(await m.digitaOPin(link, PIN)) };
      };
      return { ...d, u, precos, mudancas, muda };
    };

    it('dez preços mudados com o PIN e voltados pela tela: cada um muda só o que a pessoa viu, e no fim o cardápio é o de antes', async () => {
      const d = await aCasa();
      const antes = await d.precos();
      const feitas: string[] = [];
      for (const [prato, canal, para] of DEZ) {
        const { link, vista, ditas } = await d.muda(prato, canal, para);
        // O link sozinho não muda nada, e a página mostra o preço novo antes do PIN.
        expect(limpo(vista)).toContain(para.toFixed(2).replace('.', ','));
        const fim = ditas[ditas.length - 1];
        expect(fim).toMatch(/^✅ Feito às /);
        expect(fim).toMatch(/Dá para voltar ao de antes até \d\d\/\d\d, em Delivery › Gestão do catálogo › Lucro de cada prato\./);
        // O link usado de novo não muda outra vez.
        await m.digitaOPin(link, PIN);
        const agora = await d.mudancas();
        const [nova, ...mais] = agora.filter((x) => !feitas.includes(x.id));
        expect(mais).toEqual([]);
        feitas.push(nova.id);
      }
      expect(feitas).toHaveLength(10);
      expect(await d.precos()).toEqual(
        antes.map((l) => {
          const x = DEZ.find(([prato]) => d.id[prato] === l.id);
          return x ? { ...l, [COLUNA[x[1]]]: x[2].toFixed(2) } : l;
        }),
      );
      for (const id of feitas) {
        const previa: any = await m.s.preco.previaDaVolta(d.u, null, id, {});
        await m.s.preco.voltar(d.u, null, id, { chave: randomUUID(), mudancas: previa.pratos.flatMap((p: any) => p.gravar), pin: PIN });
      }
      expect(await d.precos()).toEqual(antes);
    });

    it('o preço que mudou na tela depois da mensagem não é trocado por cima; e com a chave desligada a ação grava como antes, sem prometer a volta', async () => {
      const d = await aCasa();
      const id = d.id.escond;
      const { r } = await m.chama(d.u, 'propor_acao', { acao: 'mudar_preco', produto: 'Escondidinho', canais: ['ifood'], precoNovo: 31.9 }, ['muda para 31,90']);
      const { ditas: [link] } = await m.disse(() => m.propostas.enviarLink(r.proposta.id, d.u.colaboradorId, m.telefoneDe(d.u), r.proposta.pergunta));
      await b.q('update produto set preco_ifood = 30 where id = $1', [id]);
      const { ditas } = await m.digitaOPin(link, PIN);
      expect(ditas[ditas.length - 1]).toMatch(/^Não deu: /);
      expect((await d.precos()).find((x) => x.id === id)!.i).toBe('30.00');
      expect(await d.mudancas()).toEqual([]);

      delete process.env.LUCRO_DO_PRATO;
      const semAPeca = await d.muda('escond', 'ifood', 32.9);
      const fim = semAPeca.ditas[semAPeca.ditas.length - 1];
      expect(fim).toMatch(/^✅ Feito às /);
      expect(fim).not.toMatch(/voltar ao de antes/);
      expect((await d.precos()).find((x) => x.id === id)!.i).toBe('32.90');
      expect(await d.mudancas()).toEqual([]);
    });
  });
});
