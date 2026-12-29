import { BadRequestException, NotFoundException, type INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { folhasDaPlanilha } from '../../../common/abrir-zip.teste-spec';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { lerRecorte } from '../../pacote-contador/fontes/comum';
import { lerGorjeta } from '../../pacote-contador/fontes/gorjeta';
import { lerVendas } from '../../pacote-contador/fontes/vendas';
import { PacoteFontesService } from '../../pacote-contador/pacote-fontes.service';
import { comporMes } from '../../pacote-contador/pacote.composicao';
import type { Composta, FatosGorjeta } from '../../pacote-contador/pacote.fatos';
import { PontoOficialConsultaService } from '../../ponto-oficial/ponto-oficial-consulta.service';
import { PontoService } from '../../ponto/ponto.service';
import { recusaDe, SCHEMA, SO_O_RELOGIO, URL_PG, type Cenario, type LojaDoTeste } from '../banco-dos-prazos.teste-spec';
import type { ConfirmarRegraDto, FecharDto } from '../dto/gorjeta.dto';
import { chamadorDe, rotasDe, subirOsPrazos, type Como, type Dita } from '../porta-dos-prazos.teste-spec';
import { PrazosPessoasAjustesService } from '../prazos-pessoas-ajustes.service';
import { PrazosPessoasPinService } from '../prazos-pessoas-pin.service';
import { CADASTRO_DO_CONTADOR, emReais } from '../textos';
import { as, BancoDaGorjeta, comoAcabaram, MES, PARTES, TOTAL, WhatsappDeMentira } from './banco-da-gorjeta.teste-spec';
import { GorjetaEnvioService } from './gorjeta-envio.service';
import { versaoDoContato, type LojaNaTela } from './gorjeta-na-tela';
import { GorjetaRecadoService } from './gorjeta-recado.service';
import { GorjetaController, MinhaGorjetaController } from './gorjeta.controller';
import { gravarRespostas } from './gorjeta.respostas.teste-spec';
import { ACOES_DA_GORJETA, lerUltimasMudancas } from './gorjeta.leitura';
import { GorjetaService, type Feito, type GorjetaNaTela } from './gorjeta.service';
import { MinhaGorjetaService } from './minha-gorjeta.service';
import { NA_GORJETA } from './regras-da-gorjeta';
import { lerTaxaDoMes, type TaxaDaLoja } from './taxa-do-mes.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A GORJETA DO MÊS (fase D4, mig 636), contra o Postgres de verdade: o que se soma, quem vê, o que se grava e o que acontece com dois ao mesmo
// tempo. As contas têm as provas delas, sem banco, em `mes-da-gorjeta.spec.ts` e vizinhas.
//
// O relógio do Regem para no dia do protótipo (28/12/2026, meio-dia no Rio) e o banco corre em UTC, como na nuvem (V46). Nada daqui depende do
// dia em que roda (ERR-2070): o que o serviço compara com o agora sai do mesmo relógio parado.
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('gorjeta-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const HOJE = '2026-12-28';
const MEIO_DIA = new Date(`${HOJE}T15:00:00Z`);
const PIN = '730951';
const RITA = 'Rita Moraes, Contábil Horizonte';
/** Nada em reais nem em centavos: o que quem não vê valores nunca recebe. */
const VALORES = /R\$|"centavos":-?\d|842640|712830|65372|106230|102728|166349|124518|171213/;
/** A resposta sem o que é sorteado: os ids, as horas e a assinatura do que a pessoa viu. */
const semSorte = (x: unknown): string => semSorteio(x).replace(/"versao":"[0-9a-f]{24}"/g, '"versao":"<versao>"');

descrever('a gorjeta do mês (Postgres real)', () => {
  const banco = new BancoDaGorjeta();
  const { q, T, T2 } = banco;
  const zap = new WhatsappDeMentira();
  const antes: Record<string, string | undefined> = {};
  let auditoria: AuditoriaService;
  let ponto: PontoService;
  let s: ReturnType<typeof servicos>;

  /** Os serviços daqui sobre um banco: o de verdade, ou o que falha de propósito. */
  const servicos = (db: any = banco.db, trilhaDela: AuditoriaService = auditoria) => {
    const pins = new PrazosPessoasPinService(banco.db, auditoria);
    const envio = new GorjetaEnvioService(db, trilhaDela, zap as any, pins);
    return {
      envio, gorjeta: new GorjetaService(db, trilhaDela, ponto, new PontoOficialConsultaService(banco.db), pins, envio),
      recados: new GorjetaRecadoService(db, trilhaDela, pins), minha: new MinhaGorjetaService(db),
    };
  };

  beforeAll(async () => {
    for (const k of ['EDGE_MODE', 'PRAZOS_DAS_PESSOAS', 'PACOTE_DO_CONTADOR']) antes[k] = process.env[k];
    delete process.env.EDGE_MODE;
    delete process.env.PACOTE_DO_CONTADOR;
    process.env.PRAZOS_DAS_PESSOAS = '1';
    await banco.montar();
    auditoria = new AuditoriaService(banco.db);
    ponto = new PontoService(banco.db, auditoria, {} as any, {} as any, {} as any, {} as any);
    s = servicos();
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: MEIO_DIA });
  });

  afterAll(async () => {
    jest.useRealTimers();
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await banco.desmontar();
  });

  beforeEach(async () => {
    jest.setSystemTime(MEIO_DIA);
    zap.denovo();
    await banco.limpar();
    // A loja da empresa vizinha é de cada teste: a que sobra de um faria a empresa "de uma loja só" de outro ter duas.
    await banco.esvaziar(['turno', 'setor', 'unidade'], [T2]);
  });

  // ─── O que os testes repetem ──────────────────────────────────────────────

  /** O novembro do protótipo com a regra confirmada, e o PIN de aprovação do presidente. */
  const pronto = async (o: { regra?: boolean } = {}): Promise<Cenario> => {
    const c = await banco.novembro(o);
    await banco.comPin(c.presidente, PIN);
    return c;
  };
  const abrir = (u: AuthUser, consulta: object = {}): Promise<GorjetaNaTela> => s.gorjeta.ver(u, u.unidadeId ?? null, consulta);
  const doCentro = async (u: AuthUser, x: object = {}): Promise<LojaNaTela> => (await abrir(u, { mes: MES, loja: banco.centro.id, ...x })).loja!;

  /** Fecha com o que a tela mostra agora. `x` troca o que o teste quiser. */
  const fechar = async (u: AuthUser, x: Partial<FecharDto> = {}, onde = s.gorjeta): Promise<Feito> => {
    const { fora = [], versao = (await doCentro(u, fora.length ? { fora: fora.join(',') } : {})).versao! } = x;
    return onde.fechar(u, null, { loja: banco.centro.id, mes: MES, pedido: randomUUID(), pin: PIN, ...x, versao, fora });
  };
  const fechado = async (u: AuthUser): Promise<string> => (await fechar(u)).pagina.loja!.fechamento!.id;

  /** Do id de cada um ao apelido do desenho. */
  const porApelido = (c: Cenario, linhas: readonly { id: string; centavos: number | null }[]) => {
    const nomes = new Map(Object.entries(c.gente).map(([nome, id]) => [id, nome]));
    return Object.fromEntries(linhas.map((l) => [nomes.get(l.id) ?? l.id, l.centavos]));
  };
  const soma = (linhas: readonly { centavos: number | null }[]): number => linhas.reduce((t, l) => t + (l.centavos ?? NaN), 0);

  /** O que esta frente gravou desta empresa, tabela por tabela. */
  const gravado = async (): Promise<Record<string, number>> =>
    (await q(
      `select (select count(*)::int from gorjeta_regra where tenant_id = $1) as regra, (select count(*)::int from gorjeta_funcao where tenant_id = $1) as funcao,
              (select count(*)::int from gorjeta_fechamento where tenant_id = $1) as fechamento, (select count(*)::int from gorjeta_parte where tenant_id = $1) as parte,
              (select count(*)::int from gorjeta_evento where tenant_id = $1) as evento`, [T],
    ))[0];
  const acoes = async (): Promise<string[]> => (await q(`select acao, detalhe->>'fase' as fase from gorjeta_evento where tenant_id = $1 order by ordem`, [T])).map((e) => (e.fase ? `${e.acao}:${e.fase}` : e.acao));
  /** A trilha, da mais nova à mais antiga: o que é só do presidente vem com o começo dele. */
  const trilha = (acao: string) =>
    q(`select acao, detalhe, unidade_id::text as loja from audit_log where tenant_id = $1 and acao in ($2, 'so_presidente_' || $2) order by seq desc limit 5`, [T, `prazos_pessoas_${acao}`]);
  const semTrilha = { registrarNaTransacao: async () => { throw new Error('falha de propósito'); }, registrar: async () => undefined } as unknown as AuditoriaService;

  // ───────────────────────────── a migration 636 ─────────────────────────────

  describe('a migration 636', () => {
    it('roda duas vezes, e a conferência dela dá certo em todas as linhas', () => {
      expect(banco.conferenciaDaGorjeta).toHaveLength(9);
      expect(banco.conferenciaDaGorjeta.filter((l) => l.ok !== true)).toEqual([]);
    });

    it('cada coluna de texto diz o que guarda, e nenhuma é um lugar para escrever sobre a pessoa', async () => {
      const textos = await q(
        `select table_name as tabela, string_agg(column_name, ' ' order by column_name) as colunas from information_schema.columns
          where table_schema = $1 and table_name like 'gorjeta\\_%' and data_type in ('text', 'character varying', 'jsonb', 'ARRAY') group by 1 order by 1`,
        [SCHEMA],
      );
      expect(textos).toEqual([
        { tabela: 'gorjeta_ajuste', colunas: 'atualizado_por_nome' },
        { tabela: 'gorjeta_evento', colunas: 'acao detalhe mes perfil quem_nome' },
        { tabela: 'gorjeta_fechamento', colunas: 'entrou fechado_por_nome forma funcoes mes origem reaberto_motivo reaberto_por_nome regra_por_nome' },
        { tabela: 'gorjeta_funcao', colunas: 'atualizado_por_nome' },
        { tabela: 'gorjeta_parte', colunas: 'fora funcao nome nota' },
        { tabela: 'gorjeta_regra', colunas: 'confirmada_por_nome forma origem' },
      ]);
    });

    it('as ações que o banco aceita são as do código, nem uma a mais', async () => {
      const [{ regra }] = await q(`select pg_get_constraintdef(oid) as regra from pg_constraint where conname = 'ck_gorjeta_evento_acao' and connamespace = $1::regnamespace`, [SCHEMA]);
      expect([...String(regra).matchAll(/'([a-z_]+)'::text/g)].map((x) => x[1]).sort()).toEqual([...ACOES_DA_GORJETA].sort());
    });

    it('o mês fechado e o histórico não mudam no banco: só a reabertura, uma vez, e sem levar mais nada junto', async () => {
      const { presidente } = await pronto();
      const id = await fechado(presidente);
      const reaberto = `reaberto_em = now(), reaberto_motivo = 'Faltou uma conta'`;
      for (const mudanca of [
        `gorjeta_fechamento set total = total + 1, dividido = dividido + 1 where id = $1`, `gorjeta_fechamento set ${reaberto}, pessoas = 3 where id = $1`,
        `gorjeta_parte set centavos = 0 where fechamento_id = $1`, `gorjeta_evento set detalhe = '{}' where fechamento_id = $1`,
      ])
        await expect(q(`update ${mudanca}`, [id])).rejects.toThrow('o mês fechado e o histórico não mudam depois de gravados');
      await q(`update gorjeta_fechamento set ${reaberto} where id = $1`, [id]);
      await expect(q(`update gorjeta_fechamento set reaberto_motivo = 'Outro' where id = $1`, [id])).rejects.toThrow('não mudam depois de gravados');
      expect(await q(`select total::int, pessoas from gorjeta_fechamento where id = $1`, [id])).toEqual([{ total: TOTAL, pessoas: 7 }]);
    });

    it('o que não fecha a conta o banco recusa, venha de onde vier', async () => {
      const c = await banco.equipeDoPrototipo();
      const daLoja = { tenant_id: T, unidade_id: banco.centro.id };
      const mes = (x: object = {}) =>
        banco.novo('gorjeta_fechamento', {
          ...daLoja, mes: MES, forma: 'horas', origem: 'acordo', retem: 10, regra_em: as(HOJE), entrou: '[]', total: 1000, fica: 100, dividido: 900, pessoas: 2, pedido: randomUUID(), ...x,
        });
      for (const [x, regra] of [
        [{ dividido: 899 }, 'conta'], [{ total: 0, fica: 0, dividido: 0 }, 'conta'], [{ retem: 21 }, 'retem'], [{ mes: '2026-13' }, 'mes'], [{ forma: 'sorteio' }, 'forma'],
        [{ origem: 'costume' }, 'origem'], [{ entrou: '{}' }, 'listas'], [{ reaberto_em: as(HOJE) }, 'reaberto'],
      ] as const)
        await expect(mes(x)).rejects.toThrow(`ck_gorjeta_fechamento_${regra}`);
      const pedido = randomUUID();
      const id = await mes({ pedido });
      await expect(mes()).rejects.toThrow('uq_gorjeta_fechamento_vivo');
      await expect(mes({ mes: '2026-10', pedido })).rejects.toThrow('uq_gorjeta_fechamento_pedido');

      const parte = (x: object) => banco.novo('gorjeta_parte', { fechamento_id: id, colaborador_id: c.gente.ana, tenant_id: T, ordem: 0, nome: 'Ana Souza', ...x });
      await expect(parte({ centavos: 100, fora: 'A função não entra' })).rejects.toThrow('ck_gorjeta_parte_valor');
      await expect(parte({})).rejects.toThrow('ck_gorjeta_parte_valor');
      await expect(parte({ centavos: -1 })).rejects.toThrow('ck_gorjeta_parte_valor');
      await expect(parte({ centavos: 1, pontos: 0 })).rejects.toThrow('ck_gorjeta_parte_conta');
      await expect(parte({ centavos: 1, por_escolha: true })).rejects.toThrow('ck_gorjeta_parte_escolha');

      const evento = (x: object) => banco.novo('gorjeta_evento', { ...daLoja, mes: MES, ...x });
      await expect(evento({ acao: 'fechou' })).rejects.toThrow('ck_gorjeta_evento_fechamento');
      await expect(evento({ acao: 'conferiu', mes: null })).rejects.toThrow('ck_gorjeta_evento_mes');
      await expect(evento({ acao: 'pagou' })).rejects.toThrow('ck_gorjeta_evento_acao');
      await expect(banco.novo('gorjeta_regra', { ...daLoja, forma: 'horas' })).rejects.toThrow('ck_gorjeta_regra_confirmada');
      await expect(banco.novo('gorjeta_regra', { ...daLoja, retem: 10 })).rejects.toThrow('ck_gorjeta_regra_retem');
    });
  });

  // ───────────────────────────── a taxa do mês ─────────────────────────────

  describe('a taxa de serviço do mês', () => {
    const recorte = async (loja: LojaDoTeste | null = null, mes = MES) => (await lerRecorte(banco.db, { tenantId: T, mes, hoje: HOJE, loja: loja?.id ?? null }))!;
    const ler = async (loja: LojaDoTeste | null = null, mes = MES): Promise<TaxaDaLoja[]> => lerTaxaDoMes(banco.db, await recorte(loja, mes));
    const formas = (t: TaxaDaLoja | undefined) => Object.fromEntries((t?.formas ?? []).map((f) => [f.nome, f.centavos]));

    it('soma o que entrou, por forma, e é o mesmo número do pacote do contador', async () => {
      await banco.novembro();
      await banco.conta(banco.norte, 220, 'debito');
      const lidas = await ler();
      expect(lidas.map((t) => [t.loja.nome, t.total, t.formas])).toEqual([
        ['Loja Centro', TOTAL, [
          { forma: 'cartao', nome: 'Cartão', centavos: 712_830 }, { forma: 'pix', nome: 'Pix', centavos: 94_210 }, { forma: 'dinheiro', nome: 'Dinheiro', centavos: 35_600 },
        ]],
        ['Loja Norte', 2_000, [{ forma: 'cartao', nome: 'Cartão', centavos: 2_000 }]],
      ]);
      const doPacote = (await lerVendas(banco.db, await recorte())).fatos.porLoja;
      expect(doPacote.map((l) => [l.loja.nome, l.taxaDeServico])).toEqual(lidas.map((t) => [t.loja.nome, t.total]));
      // A gerência lê só a dela.
      expect((await ler(banco.norte)).map((t) => [t.loja.nome, t.total])).toEqual([['Loja Norte', 2_000]]);
    });

    it('a conta paga de vários jeitos reparte a taxa dela pelo que cada um pagou, e a soma das formas é sempre o total', async () => {
      const dividida = await banco.conta(banco.centro, 110, 'dividido');
      for (const [forma, valor] of [['credito', 36.67], ['pix', 36.67], ['dinheiro', 36.66]] as const) await banco.pagou(dividida, forma, valor);
      const [t] = await ler(banco.centro);
      expect([t.total, soma(t.formas)]).toEqual([1_000, 1_000]);
      expect(Object.values(formas(t)).sort()).toEqual([333, 333, 334]);

      // Trinta contas quebradas, cada uma paga de até quatro jeitos: nenhum centavo se perde nem se inventa.
      const jeitos = ['credito', 'debito', 'pix', 'dinheiro', 'vr'];
      for (let i = 1; i <= 30; i++) {
        const total = Math.round(1_234 + i * 977.3) / 100;
        const id = await banco.conta(banco.centro, total, jeitos[i % 5]);
        const pagos = i % 4;
        for (let k = 0; k < pagos; k++) await banco.pagou(id, jeitos[(i + k) % 5], Math.round((total * 100) / pagos) / 100);
      }
      const [muitas] = await ler(banco.centro);
      const [{ certo }] = await q(`select sum(round(total - total / 1.1, 2) * 100)::int as certo from comanda where tenant_id = $1`, [T]);
      expect([muitas.total, soma(muitas.formas)]).toEqual([certo, certo]);
    });

    it('sem a forma gravada, aparece com esse nome; o que não é venda, ou é da empresa vizinha, não entra', async () => {
      await banco.conta(banco.centro, 110, null);
      await banco.conta(banco.centro, 220, 'pix_transferido');
      await banco.conta(banco.centro, 330, 'credito', { taxa_servico_pct: 0 });
      await banco.conta(banco.centro, 440, 'credito', { status: 'cancelada', cancelada_em: as(`${MES}-20`) });
      await banco.conta(banco.centro, 550, 'credito', { status: 'aberta', fechada_em: null });
      await banco.conta(await banco.loja(T2, 'Loja da vizinha'), 660, 'credito', {}, T2);
      const [t, ...outras] = await ler();
      expect([t.total, formas(t), outras]).toEqual([3_000, { 'Pix transferido, direto na conta do dono': 2_000, 'Sem a forma gravada': 1_000 }, []]);
    });

    it('a gorjeta do pedido que o cliente busca entra, com o nome do aplicativo; a da entrega é de quem entregou, e a do cancelado não conta', async () => {
      await banco.pedidoComGorjeta(banco.centro, 'ifood', 5);
      await banco.pedidoComGorjeta(banco.centro, '99food', 3.5);
      await banco.pedidoComGorjeta(banco.centro, '99food', 7, { tipo: 'entrega' });
      await banco.pedidoComGorjeta(banco.centro, 'ifood', 9, { status: 'cancelado' });
      expect((await ler()).map((t) => [t.total, formas(t)])).toEqual([[850, { 'Pago no iFood': 500, 'Pago na 99': 350 }]]);
    });

    it('o mês vira no relógio da loja, e a conta sem loja numa empresa de várias fica à parte', async () => {
      const em = (quando: string) => ({ aberta_em: quando, fechada_em: quando });
      await banco.conta(banco.centro, 110, 'pix', em(as('2026-10-31', '23:59')));
      await banco.conta(banco.centro, 220, 'pix', em(as('2026-11-01', '00:00')));
      await banco.conta(banco.centro, 440, 'pix', em(as('2026-11-30', '23:59')));
      await banco.conta(banco.centro, 880, 'pix', em(as('2026-12-01', '00:00')));
      await banco.conta(null, 1_100, 'pix');
      const totais = async (mes: string) => (await ler(null, mes)).map((t) => [t.loja.nome, t.total]);
      expect([await totais('2026-10'), await totais(MES), await totais('2026-12')]).toEqual([
        [['Loja Centro', 1_000]], [['Loja Centro', 6_000], ['Sem loja', 10_000]], [['Loja Centro', 8_000]],
      ]);
    });
  });

  // ───────────────────────────── a página ─────────────────────────────

  describe('a página do mês', () => {
    it('o presidente abre no mês que acabou, com a conta do protótipo pronta no centavo', async () => {
      const c = await pronto();
      await banco.contador();
      const p = await abrir(c.presidente);
      expect(p).toMatchObject({ hoje: HOJE, mes: MES, nomeDoMes: 'Novembro de 2026', ehPresidente: true, comValores: true, comRecado: true, semLoja: null });
      expect([p.meses.length, p.meses[0], p.meses.at(-1)]).toEqual([13, { mes: '2026-12', nome: 'Dezembro de 2026' }, { mes: '2025-12', nome: 'Dezembro de 2025' }]);
      expect(p.lojas.map((l) => [l.nome, l.situacao, l.rotulo])).toEqual([['Loja Centro', 'aberta', 'Por fechar'], ['Loja Norte', 'sem_taxa', 'Sem taxa no mês']]);

      const loja = p.loja!;
      expect(loja).toMatchObject({
        nome: 'Loja Centro', situacao: 'pronta', topo: { tom: 'info', titulo: 'A conta de novembro está pronta', texto: 'Confira as horas e os pontos e feche com o PIN.' },
        regra: { forma: 'horas', texto: 'Horas × pontos da função, da convenção', detalhe: 'Confirmada por Paula Presidente hoje às 10:05. Nada fica na loja.' },
        conferir: [], fechamento: null, conferencia: { pode: false, feita: null },
      });
      expect(loja.entrou).toEqual({
        formas: [
          { nome: 'Cartão', detalhe: 'Vai para a folha', centavos: 712_830 }, { nome: 'Pix', detalhe: 'Vai para a folha', centavos: 94_210 },
          { nome: 'Dinheiro', detalhe: 'A taxa paga no caixa também vai', centavos: 35_600 },
        ],
        total: { nome: 'Total', detalhe: 'A taxa de serviço das contas de novembro', centavos: TOTAL }, fica: null, dividir: { nome: 'Para dividir', detalhe: '7 pessoas', centavos: TOTAL },
      });
      const { linhas, fora } = loja.divisao!;
      expect(linhas.map((l) => [l.nome, l.funcao, l.pontos, l.horas])).toEqual([
        ['Ana Souza', 'Atendente', 8, '84 h'], ['Bruno Nunes', 'Cozinheiro', 6, '182 h'], ['Carla Dias', 'Caixa', 6, '176 h'], ['Elisa Prado', 'Garçonete', 10, '171 h'],
        ['Helena Castro', 'Atendente', 8, '160 h'], ['Igor Martins', 'Cozinheiro', 6, '182 h'], ['Otávio Reis', 'Garçom', 10, '176 h'],
      ]);
      expect([porApelido(c, linhas), soma(linhas), fora]).toEqual([PARTES, TOTAL, []]);
      expect(loja.fechar).toEqual({
        titulo: 'Fechar a gorjeta de novembro?', linhas: [{ nome: 'Para a equipe', valor: 'R$ 8.426,40' }, { nome: 'Fica na loja', valor: 'Nada' }, { nome: 'Quantas pessoas', valor: '7' }],
        texto: `A planilha vai a ${RITA}, pelo WhatsApp da loja. Cada pessoa passa a ver a parte dela. Para reabrir, só com o motivo.`,
      });
      expect(await gravado()).toMatchObject({ fechamento: 0, evento: 0 });
    });

    it('o gerente vê as horas e os pontos da loja dele, e valor nenhum; com o ajuste ligado, vê os valores', async () => {
      const c = await pronto();
      await banco.deixaFicar(c, 20);
      await banco.regra(banco.centro, { retem: 20 });
      const p = await abrir(c.gerente);
      expect(p).toMatchObject({ ehPresidente: false, comValores: false, comRecado: false, semLoja: null });
      expect(p.lojas.map((l) => l.nome)).toEqual(['Loja Centro']);
      expect(p.loja).toMatchObject({ entrou: null, versao: null, fechar: null, envio: null, fechamento: null, conferencia: { pode: true, feita: null } });
      expect(p.loja!.divisao!.linhas.map((l) => [l.pontos, l.horas, l.centavos]).slice(0, 2)).toEqual([[8, '84 h', null], [6, '182 h', null]]);
      // Nem o que entrou, nem a parte de alguém, nem quanto fica na loja, nem a outra loja.
      expect(semSorte(p)).not.toMatch(VALORES);
      expect(semSorte(p)).not.toMatch(/20%|Loja Norte|Rita/);

      await q(`insert into gorjeta_ajuste (tenant_id, gerencia_ve) values ($1, true)`, [T]);
      const comValores = await abrir(c.gerente);
      expect([comValores.comValores, comValores.loja!.entrou!.total.centavos, soma(comValores.loja!.divisao!.linhas), comValores.loja!.entrou!.fica!.centavos]).toEqual([true, TOTAL, 674_112, -168_528]);
      // Ver os valores não é poder fechar, nem saber de imposto ou de contador.
      expect(comValores.loja).toMatchObject({ versao: null, fechar: null, envio: null });
      expect(semSorte(comValores)).not.toMatch(/imposto|Rita|Loja Norte/);
    });

    it('a outra loja e a escolha de quem fica de fora não são do gerente', async () => {
      const c = await pronto();
      await recusaDe(abrir(c.gerente, { loja: banco.norte.id }), 'LOJA_NAO_ENCONTRADA');
      await recusaDe(abrir(c.gerente, { fora: c.gente.ana }), 'SO_PRESIDENTE');
      await recusaDe(abrir(c.presidente, { loja: randomUUID() }), 'LOJA_NAO_ENCONTRADA');
      await recusaDe(abrir(c.presidente, { mes: '2025-11' }), 'MES_FORA');
      await recusaDe(abrir(c.presidente, { mes: '2027-01' }), 'MES_FORA');
      for (const ruim of [{ mes: '2026-13' }, { loja: 'centro' }, { fora: 'ana' }, { ordem: 'nome' }]) await recusaDe(abrir(c.presidente, ruim), 'CORPO_INVALIDO');
      // Quem não vê os prazos não vê a gorjeta.
      await q(`insert into prazo_pessoa_ajuste (tenant_id, gerencia_ve) values ($1, false)`, [T]);
      await recusaDe(abrir(c.gerente), 'SO_PRESIDENTE');
    });

    it('sem a regra confirmada, o Regem só soma: nem conta, nem parte, nem o que fechar', async () => {
      const c = await pronto({ regra: false });
      const { loja, lojas } = await abrir(c.presidente);
      expect(lojas[0]).toMatchObject({ situacao: 'sem_regra', rotulo: 'Falta a regra' });
      expect(loja).toMatchObject({ situacao: 'sem_regra', regra: null, divisao: null, conferir: [], fechar: null, versao: null, envio: null, conferencia: null, topo: { titulo: 'Falta a regra para dividir' } });
      expect([loja!.entrou!.total.centavos, loja!.entrou!.dividir, loja!.entrou!.fica]).toEqual([TOTAL, null, null]);
      expect(semSorte(await abrir(c.gerente))).not.toMatch(VALORES);
    });

    it('sem o ponto de ninguém, diz uma vez o que falta; com a hora de um só faltando, ninguém tem a parte', async () => {
      const c = await banco.equipeDoPrototipo();
      await banco.regra(banco.centro);
      await banco.conta(banco.centro, 1_100, 'pix');
      const faltas = async () => (await doCentro(c.presidente)).conferir.map((x) => [x.chave, x.texto, x.podeFicarFora]);
      expect(await faltas()).toEqual([['ninguem', 'Ninguém da loja entra na divisão de novembro. Confira o ponto, a escala e quais funções entram.', false]]);

      for (const quem of ['ana', 'elisa']) await banco.alocada(c.gente[quem], banco.centro, `${MES}-10`, 'planejado');
      expect(await faltas()).toEqual([['sem_ponto', 'Ninguém bateu o ponto em novembro nesta loja. Sem as horas, não dá para dividir por elas.', false]]);

      await banco.bateu(c.gente.ana, banco.centro, 1, 7, `${MES}-10`);
      const loja = await doCentro(c.presidente);
      expect(loja).toMatchObject({ situacao: 'falta', fechar: null, topo: { titulo: 'Falta acertar 1 coisa para fechar novembro' } });
      expect(loja.conferir.map((x) => [x.chave, x.titulo, x.pessoaId, x.podeFicarFora, x.falta])).toEqual([['ponto', 'As horas de Elisa', c.gente.elisa, true, true]]);
      // Hora que falta não é zero, e a parte de um muda a de todos.
      expect(loja.divisao!.linhas.map((l) => [l.nome, l.horas, l.pendente, l.centavos])).toEqual([['Ana Souza', '7 h', false, null], ['Elisa Prado', null, true, null]]);
    });

    it('deixar de fora só vale para quem está sem o ponto, e a conta sai com os outros', async () => {
      const c = await pronto();
      await banco.semSaida(c.gente.helena, banco.centro, `${MES}-25`);
      const antesDisso = await doCentro(c.presidente);
      expect(antesDisso.conferir.map((x) => [x.titulo, x.texto])).toEqual([['As horas de Helena', 'Sem a saída em 25/11. Corrija antes de fechar, ou deixe Helena de fora neste mês.']]);
      const loja = await doCentro(c.presidente, { fora: `${c.gente.helena},${c.gente.ana}` });
      expect(loja.situacao).toBe('pronta');
      expect(loja.divisao!.fora).toEqual([{ id: c.gente.helena, nome: 'Helena Castro', funcao: 'Atendente', porque: 'Ficou de fora neste mês: sem a saída em 25/11', porEscolha: true, soPresidente: false }]);
      expect([loja.divisao!.linhas.length, soma(loja.divisao!.linhas), loja.versao === antesDisso.versao]).toEqual([6, TOTAL, false]);
    });

    it('quem não entra aparece com o porquê: a gerência, quem não é empregado e quem é presidente, que só ele vê', async () => {
      const c = await pronto();
      const gerente = await banco.usuario(T, 'Zeca Gerente', 'gerente', banco.centro, 'clt');
      const dono = await banco.usuario(T, 'Xavier Sócio', 'presidente', banco.centro, 'clt');
      const mei = await banco.pessoa(T, 'Mário Entregas', banco.centro, { vinculo: 'mei', funcao: 'Entregador' });
      for (const id of [gerente.colaboradorId, dono.colaboradorId]) await banco.bateu(id, banco.centro, 2, 8);
      await banco.escala(mei, banco.centro, [0, 6]);
      await banco.alocada(mei, banco.centro, `${MES}-10`);
      const fora = async (u: AuthUser) => (await doCentro(u)).divisao!.fora.map((p) => [p.nome, p.porque]);
      const dosDois = [['Mário Entregas', 'No cadastro é MEI, e não empregado'], ['Zeca Gerente', 'A função Quem é gerente não entra']];
      expect(await fora(c.presidente)).toEqual([dosDois[0], ['Xavier Sócio', 'Quem tem o acesso de presidente não entra'], dosDois[1]]);
      expect(await fora(c.gerente)).toEqual(dosDois);
      expect(semSorte(await abrir(c.gerente))).not.toContain('Xavier');
      expect(soma((await doCentro(c.presidente)).divisao!.linhas)).toBe(TOTAL);
    });

    it('a venda e a pessoa sem loja, numa empresa de várias, são ditas ao presidente e não entram em loja nenhuma', async () => {
      const c = await pronto();
      await banco.conta(null, 110, 'pix');
      await banco.bateu(await banco.pessoa(T, 'Nina Sem Loja', null), null, 2, 8);
      const p = await abrir(c.presidente);
      expect(p.semLoja).toBe('Fora da divisão de todas as lojas: R$ 10,00 de taxa em contas sem loja gravada e Nina Sem Loja sem loja no cadastro.');
      expect(p.loja!.entrou!.total.centavos).toBe(TOTAL);
      expect((await abrir(c.gerente)).semLoja).toBeNull();
    });

    it('na empresa de uma loja só, a venda e a pessoa sem loja são dela, e o gerente a vê sem a loja no acesso', async () => {
      const unica = await banco.loja(T2, 'Loja única');
      const dono = await banco.usuario(T2, 'Dona Única', 'presidente', null);
      const gerente = await banco.usuario(T2, 'Gerente Sem Loja', 'gerente', null);
      const nina = await banco.pessoa(T2, 'Nina Costa', null);
      await banco.bateu(nina, unica, 3, 8);
      await banco.conta(null, 1_100, 'pix', {}, T2);
      await q(`insert into gorjeta_regra (unidade_id, tenant_id, forma, origem, confirmada_em) values ($1, $2, 'igual', 'contrato', $3)`, [unica.id, T2, as(HOJE)]);
      const lojas = async (u: AuthUser) => (await abrir(u)).lojas.map((l) => l.nome);
      const p = await abrir(dono);
      expect([p.semLoja, p.loja!.divisao!.linhas.map((l) => [l.nome, l.centavos])]).toEqual([null, [['Nina Costa', 10_000]]]);
      expect([await lojas(dono), await lojas(gerente)]).toEqual([['Loja única'], ['Loja única']]);
    });

    it('o mês em curso só soma, e diz quando dá para fechar', async () => {
      const c = await pronto();
      const em = as('2026-12-27');
      await banco.conta(banco.centro, 110, 'pix', { aberta_em: em, fechada_em: em });
      const { loja } = await abrir(c.presidente, { mes: '2026-12' });
      expect(loja).toMatchObject({ situacao: 'em_curso', divisao: null, versao: null, topo: { titulo: 'Dezembro ainda não acabou', texto: 'Dá para fechar a partir de 01/01/2027.' } });
      expect(loja!.entrou!.total).toEqual({ nome: 'Total', detalhe: 'A taxa de serviço das contas de dezembro, até agora', centavos: 1_000 });
      // Na virada do ano ele passa a ser o mês que acabou.
      jest.setSystemTime(new Date('2027-01-01T03:00:00Z'));
      expect(await abrir(c.presidente)).toMatchObject({ hoje: '2027-01-01', mes: '2026-12', loja: { situacao: 'falta' } });
      jest.setSystemTime(new Date('2027-01-01T02:59:00Z'));
      expect(await abrir(c.presidente)).toMatchObject({ hoje: '2026-12-31', mes: MES });
    });

    it('dezembro de cada um sai do ponto da Secullum depois da troca, e o que ela ainda não mandou não vale zero', async () => {
      const c = await pronto();
      await q(`insert into secullum_loja_periodo (tenant_id, unidade_id, de) values ($1, $2, '2026-10-01')`, [T, banco.centro.id]);
      const pessoa = (quem: string, horas: { normais: number; noturnas: number; extras: number } | null) => ({
        colaboradorId: c.gente[quem], unidadeId: banco.centro.id, situacao: 'ligado', horas, diasTrabalhados: 1, faltas: 0,
        dias: [{ data: `${MES}-10`, escala: null, situacao: 'lido', batidas: [{ tipo: 'entrada', instante: `${MES}-10T10:00:00-03:00` }, { tipo: 'saida', instante: `${MES}-10T18:00:00-03:00` }], horas }],
      });
      const todas = [pessoa('ana', { normais: 6_000, noturnas: 300, extras: 90 }), pessoa('elisa', { normais: 6_000, noturnas: 0, extras: 0 })];
      const oficial = { mes: async (_: unknown, __: unknown, o: { colaboradorId?: string }) => ({ pessoas: todas.filter((p) => !o.colaboradorId || p.colaboradorId === o.colaboradorId) }) };
      const pins = new PrazosPessoasPinService(banco.db, auditoria);
      const naSecullum = new GorjetaService(banco.db, auditoria, ponto, oficial as any, pins, s.envio);
      const linhas = async () => (await naSecullum.ver(c.presidente, null, { mes: MES })).loja!;
      // A hora da noite é o adicional sobre as mesmas horas: não soma de novo. As batidas do Regem não contam mais.
      expect((await linhas()).divisao!.linhas.map((l) => [l.nome, l.horas])).toEqual([['Ana Souza', '101 h 30 min'], ['Elisa Prado', '100 h']]);
      todas[1] = pessoa('elisa', null);
      const falta = await linhas();
      expect([falta.situacao, falta.divisao!.linhas.map((l) => [l.nome, l.horas, l.centavos]), falta.conferir.map((x) => x.chave)]).toEqual([
        'falta', [['Ana Souza', '101 h 30 min', null], ['Elisa Prado', null, null]], ['ponto'],
      ]);
    });
  });

  // ───────────────────────────── o aviso do mês ─────────────────────────────

  describe('o que o Mister avisa do mês', () => {
    const avisos = async (agora = MEIO_DIA) => (await s.gorjeta.paraAvisar(T, agora)).map((a) => [a.loja, a.momento, a.chave]);

    it('um por loja que ainda pede algo: a regra, um acerto ou fechar; a fechada, a sem taxa e a da empresa vizinha não avisam', async () => {
      const c = await pronto({ regra: false });
      const [centro, norte] = [banco.centro.id, banco.norte.id];
      expect(await avisos()).toEqual([[centro, 'regra', `gorjeta:${centro}:regra`]]);
      await banco.regra(banco.centro);
      await banco.regra(banco.norte);
      await banco.conta(banco.norte, 5_000, 'pix'); // e ninguém de lá tem o ponto no mês
      const doNorte = [norte, 'falta', `gorjeta:${norte}:${MES}`];
      expect(await avisos()).toEqual([[centro, 'pronta', `gorjeta:${centro}:${MES}`], doNorte]);
      const id = await fechado(c.presidente);
      expect(await avisos()).toEqual([doNorte]);
      await s.gorjeta.reabrir(c.presidente, null, id, { motivo: 'Faltou uma hora', pedido: randomUUID() });
      expect(await avisos()).toEqual([[centro, 'pronta', `gorjeta:${centro}:${MES}`], doNorte]);
      expect(await s.gorjeta.paraAvisar(T2, MEIO_DIA)).toEqual([]);
    });

    it('é o mês que acabou no relógio da loja, com o total dela e a parte de ninguém; desligada, não lê', async () => {
      await pronto();
      const dia1 = [new Date('2026-12-01T02:59:00Z'), new Date('2026-12-01T03:00:00Z')];
      expect([await avisos(dia1[0]), (await avisos(dia1[1])).map((a) => a[1])]).toEqual([[], ['pronta']]);
      const [a] = await s.gorjeta.paraAvisar(T, MEIO_DIA);
      expect([a.titulo, a.detalhe.includes('R$ 8.426,40')]).toEqual(['Loja Centro: a gorjeta de novembro está pronta para fechar', true]);
      expect(Object.values(PARTES).filter((parte) => a.detalhe.includes(emReais(parte)))).toEqual([]);
      expect(a.detalhe).not.toMatch(/Ana|Bruno|Carla|Elisa|Helena|Igor|Otávio/);
      process.env.PRAZOS_DAS_PESSOAS = '';
      try {
        await recusaDe(s.gorjeta.paraAvisar(T, MEIO_DIA), 'PRAZOS_INDISPONIVEIS');
      } finally {
        process.env.PRAZOS_DAS_PESSOAS = '1';
      }
    });

    it('sabe quando cada empresa mexeu na gorjeta pela última vez', async () => {
      const c = await pronto();
      const mudancas = () => lerUltimasMudancas(banco.db, [T, T2]);
      expect([await mudancas(), await lerUltimasMudancas(banco.db, [])]).toEqual([new Map(), new Map()]);
      await fechar(c.presidente);
      expect(await mudancas()).toEqual(new Map([[T, MEIO_DIA]]));
    });
  });

  // ───────────────────────────── quem confere ─────────────────────────────

  describe('"Conferi as horas e os pontos"', () => {
    const conferir = async (u: AuthUser, x: object = {}, onde = s.gorjeta) =>
      onde.conferi(u, u.unidadeId ?? null, { loja: banco.centro.id, mes: MES, versao: (await doCentro(u)).conferencia?.versao ?? '0'.repeat(24), pedido: randomUUID(), ...x });

    it('a gerência confere uma vez, a tela diz quem foi, e a hora corrigida depois pede outra conferência', async () => {
      const c = await pronto();
      const pedido = randomUUID();
      const { versao } = (await doCentro(c.gerente)).conferencia!;
      const r = await conferir(c.gerente, { pedido });
      expect(r).toMatchObject({ feito: true, repetido: false, mensagem: 'Conferido. Quem fecha é o presidente.', pagina: { loja: { conferencia: { feita: { texto: 'Conferido por você, hoje às 12:00', mudou: false } } } } });
      expect(await conferir(c.gerente, { pedido, versao })).toMatchObject({ repetido: true });
      expect([await acoes(), (await trilha('gorjeta_conferiu'))[0]]).toEqual([['conferiu'], { acao: 'prazos_pessoas_gorjeta_conferiu', detalhe: { mes: MES }, loja: banco.centro.id }]);
      expect((await doCentro(c.presidente)).conferencia!.feita).toEqual({ texto: 'Conferido por Gil Gerente, gerente, hoje às 12:00', mudou: false });

      await banco.bateu(c.gente.ana, banco.centro, 1, 7, `${MES}-20`);
      expect((await doCentro(c.presidente)).conferencia!.feita!.mudou).toBe(true);
      const velha = await recusaDe(conferir(c.gerente, { versao }), 'GORJETA_MUDOU');
      expect([velha.message, velha.details.pagina.loja.conferencia.versao === versao, VALORES.test(semSorte(velha))]).toEqual([
        'As horas ou os pontos mudaram depois que você abriu. Confira de novo.', false, false,
      ]);
      expect((await conferir(c.gerente)).pagina.loja!.conferencia!.feita!.mudou).toBe(false);
    });

    it('com hora faltando não confere, e o que fica na loja não é assunto dela: a recusa não diz o percentual', async () => {
      const c = await pronto();
      // A regra guarda 20%, e a convenção não deixa mais: quem acerta é o presidente.
      await banco.regra(banco.centro, { retem: 20 });
      const loja = await doCentro(c.gerente);
      expect([loja.conferencia!.pode, loja.conferir.map((x) => [x.titulo, x.texto, x.onde])]).toEqual([true, [['A regra da loja', 'O presidente precisa acertar a regra antes de fechar.', null]]]);
      expect(await conferir(c.gerente)).toMatchObject({ feito: true });

      await banco.semSaida(c.gente.helena, banco.centro, `${MES}-25`);
      const falta = await recusaDe(conferir(c.gerente), 'FALTA_ACERTAR');
      expect(falta.message).toBe('Falta acertar antes de conferir. Sem a saída em 25/11. Corrija antes de fechar, ou deixe Helena de fora neste mês.');
      expect(semSorte(falta)).not.toMatch(/20%/);
      await recusaDe(conferir(c.presidente), 'SO_GERENCIA');
      await recusaDe(conferir(c.gerente, { loja: banco.norte.id }), 'LOJA_NAO_ENCONTRADA');
    });
  });

  // ───────────────────────────── fechar ─────────────────────────────

  describe('fechar o mês com o PIN', () => {
    it('guarda o retrato inteiro: a regra, o que entrou, os pontos e a parte de cada um, e a soma é o total', async () => {
      const c = await pronto();
      const r = await fechar(c.presidente);
      expect([r.repetido, r.mensagem]).toEqual([false, 'Novembro fechado. A planilha fica aqui para baixar.']);
      const [f] = await q(
        `select id::text as id, mes, forma, origem, retem, regra_por_nome, entrou, total::int, fica::int, dividido::int, pessoas, fechado_em, fechado_por::text as por, reaberto_em from gorjeta_fechamento where tenant_id = $1`, [T],
      );
      expect(new Date(f.fechado_em)).toEqual(MEIO_DIA);
      expect(f).toMatchObject({
        mes: MES, forma: 'horas', origem: 'convencao', retem: 0, regra_por_nome: 'Paula Presidente', total: TOTAL, fica: 0, dividido: TOTAL, pessoas: 7, por: c.presidente.colaboradorId, reaberto_em: null,
        entrou: [{ forma: 'cartao', nome: 'Cartão', centavos: 712_830 }, { forma: 'pix', nome: 'Pix', centavos: 94_210 }, { forma: 'dinheiro', nome: 'Dinheiro', centavos: 35_600 }],
      });
      const partes = await q(`select colaborador_id::text as id, nome, funcao, pontos, minutos, centavos::int, fora from gorjeta_parte where fechamento_id = $1 order by ordem`, [f.id]);
      expect([porApelido(c, partes), soma(partes)]).toEqual([PARTES, TOTAL]);
      expect(partes[3]).toEqual({ id: c.gente.elisa, nome: 'Elisa Prado', funcao: 'Garçonete', pontos: 10, minutos: 171 * 60, centavos: PARTES.elisa, fora: null });

      // A trilha e o histórico dizem quem e quando, sem a parte de ninguém.
      expect((await trilha('gorjeta_fechou'))[0]).toEqual({ acao: 'prazos_pessoas_gorjeta_fechou', detalhe: { mes: MES, pessoas: 7 }, loja: banco.centro.id });
      const [e] = await q(`select detalhe from gorjeta_evento where tenant_id = $1`, [T]);
      expect(e.detalhe).toEqual({ dividido: TOTAL, pessoas: 7, toque: expect.stringMatching(/^[0-9a-f]{24}$/) });

      const { loja, lojas } = r.pagina;
      expect(lojas[0]).toMatchObject({ situacao: 'fechada', rotulo: 'Fechada' });
      expect(loja).toMatchObject({
        situacao: 'fechada', versao: null, fechar: null, conferencia: null, fechamento: { id: f.id, podeReabrir: true, mudou: [], folha: null },
        topo: { tom: 'ok', titulo: 'Novembro fechado', texto: 'Por você, hoje às 12:00. A planilha fica aqui para baixar: falta cadastrar o contador.' },
        historico: [{ texto: 'Fechou novembro: R$ 8.426,40 para 7 pessoas', quem: 'você', quando: 'hoje às 12:00' }],
      });
      expect([porApelido(c, loja!.divisao!.linhas), loja!.conferir.map((x) => x.titulo)]).toEqual([PARTES, ['A gorjeta foi para a folha?']]);
    });

    it('com a parte que a convenção deixa na loja: 20% ficam, e o resto é dividido no centavo', async () => {
      const c = await pronto();
      await banco.deixaFicar(c, 20);
      await banco.regra(banco.centro, { retem: 20 });
      const { loja } = (await fechar(c.presidente)).pagina;
      expect(loja!.entrou).toMatchObject({ fica: { nome: 'Fica na loja', detalhe: '20%, para os encargos', centavos: -168_528 }, dividir: { centavos: 674_112 } });
      expect(porApelido(c, loja!.divisao!.linhas)).toEqual({ ana: 52_298, bruno: 84_984, carla: 82_182, elisa: 133_079, helena: 99_615, igor: 84_984, otavio: 136_970 });
      expect(await q(`select total::int, fica::int, dividido::int from gorjeta_fechamento where tenant_id = $1`, [T])).toEqual([{ total: TOTAL, fica: 168_528, dividido: 674_112 }]);
    });

    it('por igual: a mesma parte, e o centavo que sobra vai para o primeiro da lista', async () => {
      const c = await pronto();
      await banco.regra(banco.centro, { forma: 'igual', origem: 'acordo' });
      const { loja } = (await fechar(c.presidente)).pagina;
      expect(loja!.divisao!.linhas.map((l) => [l.pontos, l.horas, l.centavos])).toEqual([[null, null, 120_378], ...Array(6).fill([null, null, 120_377])]);
      expect(await q(`select pontos, minutos from gorjeta_parte where tenant_id = $1 group by 1, 2`, [T])).toEqual([{ pontos: null, minutos: null }]);
    });

    it('o PIN errado não fecha nada, e o que já impede de fechar não gasta tentativa', async () => {
      const c = await pronto();
      const errado = await recusaDe(fechar(c.presidente, { pin: '111222' }), 'PIN_ERRADO');
      expect(errado.details).toEqual({ restam: 4 });
      await recusaDe(fechar(c.presidente, { pin: 'abc' }), 'PIN_FORMATO');
      await recusaDe(fechar(c.presidente, { pin: '111222', versao: '0'.repeat(24) }), 'GORJETA_MUDOU');
      expect(await q(`select alvo, erros from prazo_pessoa_pin where tenant_id = $1`, [T])).toEqual([{ alvo: `gorjeta:${banco.centro.id}:${MES}`, erros: 1 }]);
      expect(await gravado()).toMatchObject({ fechamento: 0, parte: 0, evento: 0 });
      await recusaDe(fechar(c.gerente, { versao: '0'.repeat(24) }), 'SO_PRESIDENTE');
      expect(await fechar(c.presidente)).toMatchObject({ feito: true });
    });

    it('a porta que o Mister usa confere o mesmo: a gerência e a frente desligada não fecham, nem com a autorização na mão', async () => {
      const c = await pronto();
      await banco.contador();
      const { versao } = await doCentro(c.presidente);
      let autorizou = 0;
      const direto = (u: AuthUser) =>
        s.gorjeta.fecharOMes(u, null, { loja: banco.centro.id, mes: MES, versao: versao!, fora: [] }, randomUUID(), new Date(), async () => { autorizou += 1; });
      await recusaDe(direto(c.gerente), 'SO_PRESIDENTE');
      await recusaDe(direto(await banco.usuario(T, 'Davi Supervisão', 'supervisao', banco.centro)), 'SO_PRESIDENTE');
      delete process.env.PRAZOS_DAS_PESSOAS;
      try {
        await recusaDe(direto(c.presidente), 'PRAZOS_INDISPONIVEIS');
      } finally {
        process.env.PRAZOS_DAS_PESSOAS = '1';
      }
      expect([autorizou, await gravado(), zap.saidas]).toEqual([0, expect.objectContaining({ fechamento: 0, parte: 0, evento: 0 }), []]);
      expect(await direto(c.presidente)).toMatchObject({ feito: true, repetido: false });
      expect([autorizou, (await gravado()).fechamento]).toEqual([1, 1]);
    });

    it('a tela velha é recusada com a página de agora: a venda nova, a hora corrigida, o ponto mudado e o contador trocado', async () => {
      const c = await pronto();
      await banco.contador();
      const mudancas: [string, () => Promise<unknown>][] = [
        ['a venda', () => banco.conta(banco.centro, 110, 'pix')],
        ['a hora', () => banco.bateu(c.gente.ana, banco.centro, 1, 7, `${MES}-20`)],
        ['os pontos', () => banco.regra(banco.centro, { pontos: { Caixa: 7 } })],
        ['quem recebe', () => q(`update contador set whatsapp = '21900000002' where tenant_id = $1`, [T])],
      ];
      for (const [oQue, mudar] of mudancas) {
        const { versao } = await doCentro(c.presidente);
        await mudar();
        const r = await recusaDe(fechar(c.presidente, { versao: versao! }), 'GORJETA_MUDOU');
        const nova = r.details.pagina.loja.versao;
        expect([oQue, r.message, nova === versao, nova === (await doCentro(c.presidente)).versao]).toEqual([oQue, 'A conta mudou depois que você abriu. Nada foi fechado: confira de novo.', false, true]);
      }
      expect([await gravado(), zap.saidas]).toEqual([expect.objectContaining({ fechamento: 0, evento: 0 }), []]);
    });

    it('não fecha o mês em curso, o sem taxa, o sem regra e o que falta hora: cada um com o porquê', async () => {
      const c = await pronto();
      const versao = '0'.repeat(24);
      const recusa = async (x: Partial<FecharDto>, code: string) => (await recusaDe(fechar(c.presidente, { versao, ...x }), code)).message;
      expect(await recusa({ mes: '2026-12' }, 'MES_EM_CURSO')).toBe('Dezembro ainda não acabou. Dá para fechar a partir de 01/01/2027.');
      expect(await recusa({ loja: banco.norte.id }, 'SEM_TAXA')).toBe('Novembro não teve taxa de serviço nesta loja. Não há o que dividir.');
      await banco.conta(banco.norte, 110, 'pix');
      expect(await recusa({ loja: banco.norte.id }, 'SEM_REGRA')).toBe('Falta a regra para dividir. Sem ela confirmada, o Regem só soma.');
      expect(await recusa({ loja: randomUUID() }, 'LOJA_NAO_ENCONTRADA')).toBe('Esta loja não está aqui. Atualize a tela.');
      // Com a tela em dia, mas sem a hora de alguém.
      await banco.semSaida(c.gente.helena, banco.centro, `${MES}-25`);
      expect(await recusa({ versao: undefined }, 'FALTA_ACERTAR')).toBe('Falta acertar antes de fechar. Sem a saída em 25/11. Corrija antes de fechar, ou deixe Helena de fora neste mês.');
      expect(await gravado()).toMatchObject({ fechamento: 0 });
    });

    it('dois toques ao mesmo tempo fecham uma vez só, e a planilha sai uma vez', async () => {
      const c = await pronto();
      await banco.contador();
      const { versao } = await doCentro(c.presidente);
      const toque = (pedido: string) => () => fechar(c.presidente, { versao: versao!, pedido });
      expect(comoAcabaram(await banco.juntas(toque(randomUUID()), toque(randomUUID())))).toEqual(['JA_FECHADO', 'feito']);
      expect([await acoes(), zap.saidas.length, (await gravado()).fechamento]).toEqual([['fechou', 'mandou:comecou', 'mandou:foi'], 1, 1]);
    });

    it('o mesmo toque, repetido pela rede, não fecha nem manda de novo; e o código dele não serve a outra coisa', async () => {
      const c = await pronto();
      await banco.contador();
      const { versao } = await doCentro(c.presidente);
      const corpo = { versao: versao!, pedido: randomUUID() };
      expect(comoAcabaram(await banco.juntas(() => fechar(c.presidente, corpo), () => fechar(c.presidente, corpo)))).toEqual(['feito', 'repetido']);
      // A repetição que chega depois nem pede o PIN: já está feito.
      expect(await fechar(c.presidente, { ...corpo, pin: '111222' })).toMatchObject({ repetido: true, mensagem: 'Novembro já tinha sido fechado por este toque.', pagina: { loja: { situacao: 'fechada' } } });
      await recusaDe(fechar(c.presidente, { ...corpo, fora: [c.gente.ana] }), 'PEDIDO_USADO');
      const socio = await banco.usuario(T, 'Sofia Sócia', 'presidente', null);
      await recusaDe(fechar(socio, corpo), 'PEDIDO_USADO');
      expect([zap.saidas.length, await acoes()]).toEqual([1, ['fechou', 'mandou:comecou', 'mandou:foi']]);
    });

    it('ou grava tudo, ou nada: a trilha, o histórico ou a parte de alguém que falham não deixam meio mês fechado', async () => {
      const c = await pronto();
      await banco.contador();
      const quebrados = [servicos(banco.db, semTrilha), servicos(banco.queFalha('insert into gorjeta_parte')), servicos(banco.queFalha('insert into gorjeta_evento'))];
      for (const { gorjeta } of quebrados) await expect(fechar(c.presidente, {}, gorjeta)).rejects.toThrow('falha de propósito');
      expect([await gravado(), zap.saidas]).toEqual([expect.objectContaining({ fechamento: 0, parte: 0, evento: 0 }), []]);
    });

    it('o mês fechado não muda com a venda e o ponto corrigidos depois: a diferença vira aviso, e a gerência não lê a que tem valor', async () => {
      const c = await pronto();
      await fechar(c.presidente);
      await banco.conta(banco.centro, 1_100, 'pix');
      await banco.bateu(c.gente.ana, banco.centro, 1, 7, `${MES}-20`);
      await q(`delete from ponto_marcacao where colaborador_id = $1`, [c.gente.igor]);
      await banco.regra(banco.centro, { forma: 'igual', retem: 10 });
      const nova = await banco.pessoa(T, 'Zélia Nova', banco.centro);
      await banco.bateu(nova, banco.centro, 1, 6);

      const loja = await doCentro(c.presidente);
      expect([porApelido(c, loja.divisao!.linhas), loja.entrou!.total.centavos, loja.regra!.texto]).toEqual([PARTES, TOTAL, 'Horas × pontos da função, da convenção']);
      const semValor = [
        'Ana Souza: 91 h no ponto de hoje. No fechamento, eram 84 h.', 'Igor Martins entrou na divisão, e hoje não entraria.', 'Zélia Nova não entrou na divisão, e hoje entraria.',
      ];
      expect(loja.fechamento!.mudou).toEqual(['A taxa de serviço de novembro agora soma R$ 8.526,40. No fechamento, eram R$ 8.426,40.', ...semValor]);
      const daGerencia = await abrir(c.gerente);
      expect(daGerencia.loja!.fechamento).toMatchObject({ mudou: semValor, podeReabrir: false, folha: null });
      expect(semSorte(daGerencia)).not.toMatch(VALORES);
    });

    it('quem mudou de loja no meio do mês tem uma parte só, e o mês fechado da outra não vira aviso', async () => {
      const c = await pronto();
      await banco.conta(banco.norte, 1_100, 'pix');
      await banco.regra(banco.norte);
      await fechar(c.presidente);
      await q(`update colaborador set unidade_id = $2 where id = $1`, [c.gente.ana, banco.norte.id]);
      expect((await doCentro(c.presidente)).fechamento!.mudou).toEqual([]);
      const norte = await doCentro(c.presidente, { loja: banco.norte.id });
      expect(norte.divisao!.fora).toEqual([expect.objectContaining({ nome: 'Ana Souza', porque: 'Já entrou neste mês pela outra loja, Loja Centro' })]);
    });
  });

  // ───────────────────────────── reabrir ─────────────────────────────

  describe('reabrir', () => {
    const reabrir = (u: AuthUser, id: string, x: object = {}, onde = s.gorjeta) => onde.reabrir(u, null, id, { motivo: 'Faltou a conta do dia 30', pedido: randomUUID(), ...x });

    it('pede o motivo, guarda o fechamento antigo e deixa fechar de novo com a conta nova', async () => {
      const c = await pronto();
      const id = await fechado(c.presidente);
      await recusaDe(reabrir(c.presidente, id, { motivo: '   ' }), 'MOTIVO_FALTA');
      await recusaDe(reabrir(c.presidente, id, { motivo: 'x'.repeat(301) }), 'CORPO_INVALIDO');
      const pedido = randomUUID();
      const r = await reabrir(c.presidente, id, { pedido, motivo: ' Faltou a  conta do dia 30 ' });
      expect(r).toMatchObject({ repetido: false, mensagem: 'Novembro reaberto. Confira e feche de novo.' });
      expect(r.pagina).toMatchObject({ lojas: [{ situacao: 'reaberta', rotulo: 'Reaberta' }, {}], loja: { situacao: 'pronta', fechamento: null, topo: { titulo: 'Novembro foi reaberto, e a conta está pronta' } } });
      expect(await reabrir(c.presidente, id, { pedido })).toMatchObject({ repetido: true });
      expect((await trilha('gorjeta_reabriu'))[0]).toEqual({ acao: 'prazos_pessoas_gorjeta_reabriu', detalhe: { mes: MES }, loja: banco.centro.id });

      await banco.conta(banco.centro, 1_100, 'pix');
      const denovo = await fechar(c.presidente);
      expect(denovo.pagina.loja!.entrou!.total.centavos).toBe(TOTAL + 10_000);
      expect(soma(denovo.pagina.loja!.divisao!.linhas)).toBe(TOTAL + 10_000);
      expect(await q(`select total::int, reaberto_motivo, reaberto_por_nome from gorjeta_fechamento where tenant_id = $1 order by fechado_em, total`, [T])).toEqual([
        { total: TOTAL, reaberto_motivo: 'Faltou a conta do dia 30', reaberto_por_nome: 'Paula Presidente' }, { total: TOTAL + 10_000, reaberto_motivo: null, reaberto_por_nome: null },
      ]);
      expect(denovo.pagina.loja!.historico.map((h) => h.texto)).toEqual([
        'Fechou novembro: R$ 8.526,40 para 7 pessoas', 'Reabriu novembro: Faltou a conta do dia 30', 'Fechou novembro: R$ 8.426,40 para 7 pessoas',
      ]);
      // O motivo é conversa do presidente.
      expect(semSorte(await abrir(c.gerente))).not.toContain('Faltou a conta');
    });

    it('dois ao mesmo tempo reabrem uma vez, e o que já foi reaberto não reabre nem responde pela folha', async () => {
      const c = await pronto();
      const id = await fechado(c.presidente);
      expect(comoAcabaram(await banco.juntas(() => reabrir(c.presidente, id), () => reabrir(c.presidente, id)))).toEqual(['JA_REABERTO', 'feito']);
      expect(await acoes()).toEqual(['fechou', 'reabriu']);
      await recusaDe(s.gorjeta.folha(c.presidente, null, id, { foi: true, pedido: randomUUID() }), 'JA_REABERTO');
      for (const ruim of ['x', randomUUID()]) await recusaDe(reabrir(c.presidente, ruim), 'FECHAMENTO_NAO_ENCONTRADO');
      await recusaDe(reabrir(c.gerente, id), 'SO_PRESIDENTE');
      const vizinha = await banco.usuario(T2, 'Vera Vizinha', 'presidente', null);
      await recusaDe(reabrir(vizinha, id), 'FECHAMENTO_NAO_ENCONTRADO');
    });

    it('a trilha que falha não reabre pela metade', async () => {
      const c = await pronto();
      const id = await fechado(c.presidente);
      await expect(reabrir(c.presidente, id, {}, servicos(banco.db, semTrilha).gorjeta)).rejects.toThrow('falha de propósito');
      expect([await acoes(), (await doCentro(c.presidente)).situacao]).toEqual([['fechou'], 'fechada']);
    });
  });

  // ───────────────────────────── a planilha ─────────────────────────────

  describe('a planilha para a contabilidade', () => {
    const mandar = async (u: AuthUser, id: string, x: object = {}, onde = s.envio) =>
      onde.mandar(u, id, { versao: (await doCentro(c.presidente)).envio?.versao ?? '0'.repeat(24), pedido: randomUUID(), pin: PIN, ...x });
    let c: Cenario;
    beforeEach(async () => {
      c = await pronto();
    });

    it('sai no fechamento, ao contador do cadastro, com a rede fora da transação e o começo já gravado', async () => {
      await banco.contador();
      await q(`update colaborador set matricula = '17' where id = $1`, [c.gente.ana]);
      await banco.novo('colaborador_dados_pessoais', { colaborador_id: c.gente.ana, tenant_id: T, cpf: '00000000191' });
      let naHora: unknown[] = [];
      zap.naHora = async () => {
        const livre = await banco.pool.connect();
        try {
          await livre.query('begin');
          const [{ pegou }] = (await livre.query('select pg_try_advisory_xact_lock(hashtext($1), 0) as pegou', [`fiscal-conferencia:${T}`])).rows;
          naHora = [pegou, await acoes()];
          await livre.query('rollback');
        } finally {
          livre.release();
        }
      };
      const r = await fechar(c.presidente);
      expect(r.mensagem).toBe('Novembro fechado. A planilha foi à contabilidade.');
      expect(naHora[1]).toEqual(['fechou', 'mandou:comecou']);
      const [{ bytes, ...saida }] = zap.saidas;
      expect([zap.saidas.length, saida]).toEqual([1, {
        empresa: T, numero: '5521900000001', arquivo: 'gorjeta-novembro-2026-centro.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        texto: 'Olá, Rita. Segue a gorjeta de novembro de 2026 da Loja Centro, para a folha: R$ 8.426,40 para 7 pessoas. A planilha tem o valor e as horas de cada uma.',
      }]);
      const folhas = folhasDaPlanilha(bytes);
      expect(Object.keys(folhas)).toEqual(['Gorjeta', 'A conta do mês']);
      expect(folhas.Gorjeta.slice(0, 2)).toEqual([['Pessoa', 'CPF', 'Matrícula', 'Função', 'Horas', 'Pontos', 'Valor'], ['Ana Souza', '000.000.001-91', '17', 'Atendente', '84:00', '8', '653.72']]);
      const centavos = folhas.Gorjeta.slice(1).map((l) => Math.round(Number(l[6]) * 100));
      expect([centavos, centavos.reduce((a, b) => a + b, 0)]).toEqual([Object.values(PARTES), TOTAL]);
      expect(folhas['A conta do mês'].map((l) => l.join(': '))).toEqual(expect.arrayContaining([
        'Loja: Loja Centro', 'Mês: Novembro de 2026', 'Situação: Fechado em 28/12/2026, por Paula Presidente', 'Como foi dividida: Horas × pontos da função, da convenção', 'Total: 8426.40', 'Fica na loja: 0.00', 'Pessoas: 7',
      ]));

      expect(r.pagina.loja!.envio).toMatchObject({ como: 'whatsapp', situacao: 'foi', texto: `A planilha foi a ${RITA} hoje às 12:00.`, podeMandar: true });
      expect((await trilha('gorjeta_mandou'))[0]).toEqual({ acao: 'prazos_pessoas_gorjeta_mandou', detalhe: { mes: MES, para: RITA, como: 'foi' }, loja: banco.centro.id });
      // Baixar é a mesma, e fica na trilha só do presidente.
      const baixada = await s.gorjeta.baixar(c.presidente, null, { loja: banco.centro.id, mes: MES });
      expect([baixada.arquivo, folhasDaPlanilha(baixada.bytes)]).toEqual([saida.arquivo, folhas]);
      expect((await trilha('gorjeta_baixou'))[0]).toMatchObject({ acao: 'so_presidente_prazos_pessoas_gorjeta_baixou', detalhe: { mes: MES, previa: false } });
    });

    it('antes de fechar, baixar é a prévia; sem a conta pronta, não há o que baixar', async () => {
      const previa = await s.gorjeta.baixar(c.presidente, null, { loja: banco.centro.id, mes: MES });
      expect([previa.arquivo, folhasDaPlanilha(previa.bytes)['A conta do mês'][3]]).toEqual(['previa-da-gorjeta-novembro-2026-centro.xlsx', ['Situação', 'Prévia: o mês ainda não foi fechado, e pode mudar']]);
      await recusaDe(s.gorjeta.baixar(c.gerente, banco.centro.id, { loja: banco.centro.id, mes: MES }), 'SO_PRESIDENTE');
      await banco.semSaida(c.gente.helena, banco.centro, `${MES}-25`);
      await recusaDe(s.gorjeta.baixar(c.presidente, null, { loja: banco.centro.id, mes: MES }), 'NADA_A_BAIXAR');
      const semHelena = await s.gorjeta.baixar(c.presidente, null, { loja: banco.centro.id, mes: MES, fora: c.gente.helena });
      expect(folhasDaPlanilha(semHelena.bytes).Gorjeta.flat()).not.toContain('Helena Castro');
      await recusaDe(s.gorjeta.baixar(c.presidente, null, { loja: banco.norte.id, mes: MES }), 'NADA_A_BAIXAR');
    });

    it('o que deu errado se diz com o que fazer, o mês continua fechado, e mandar de novo pede o PIN', async () => {
      await banco.contador();
      const falhas: [Error, string, string][] = [
        [new NotFoundException('WhatsApp não conectado'), 'nao_foi', 'A planilha não foi. O WhatsApp da loja não está ligado ao Regem. Ligue em Delivery › WhatsApp.'],
        [new BadRequestException('Falha ao enviar o documento (400): {"exists":false}'), 'nao_foi', `A planilha não foi. O número de ${RITA}, com final 0001, não existe no WhatsApp. Confira em ${CADASTRO_DO_CONTADOR.texto}.`],
        [new BadRequestException('Falha ao enviar o documento (500): erro da plataforma'), 'nao_foi', 'A planilha não foi. O WhatsApp da loja recusou a mensagem. Confira em Delivery › WhatsApp se ele está ligado.'],
        [new BadRequestException('Falha ao enviar o documento (sem resposta): prazo'), 'incerto', `O WhatsApp da loja não respondeu, e não dá para saber se a planilha foi. Confira na conversa com ${RITA} antes de mandar de novo.`],
      ];
      zap.falha = falhas[0][0];
      const r = await fechar(c.presidente);
      const id = r.pagina.loja!.fechamento!.id;
      expect([r.mensagem, r.pagina.loja!.situacao]).toEqual([`Novembro fechado. ${falhas[0][2]}`, 'fechada']);
      for (const [falha, situacao, texto] of falhas) {
        zap.falha = falha;
        const m = await mandar(c.presidente, id);
        const { envio } = await doCentro(c.presidente);
        expect([m, envio!.situacao, envio!.texto.replace(/ hoje às 12:00/, '')]).toEqual([{ feito: false, repetido: false, mensagem: texto }, situacao, texto]);
      }
      await recusaDe(mandar(c.presidente, id, { pin: '111222' }), 'PIN_ERRADO');
      zap.falha = null;
      const pedido = randomUUID();
      const versao = (await doCentro(c.presidente)).envio!.versao!;
      expect(await mandar(c.presidente, id, { pedido, versao })).toEqual({ feito: true, repetido: false, mensagem: `A planilha foi a ${RITA}.` });
      expect(await mandar(c.presidente, id, { pedido, versao })).toMatchObject({ repetido: true });
      expect(zap.saidas).toHaveLength(1);
      expect((await doCentro(c.presidente)).historico.filter((h) => /planilha/.test(h.texto)).length).toBe(6);
    });

    it('enquanto ela vai, outra não sai; sem o fim gravado, passa a dizer que não dá para saber', async () => {
      await banco.contador();
      let noMeio: unknown;
      zap.naHora = async () => {
        const [{ id }] = await q(`select id::text as id from gorjeta_fechamento where tenant_id = $1`, [T]);
        const { envio } = await doCentro(c.presidente);
        const outra = await recusaDe(mandar(c.presidente, id, { versao: versaoDoContato({ nome: RITA, whatsapp: '5521900000001' }) }), 'MANDANDO');
        noMeio = [envio!.situacao, envio!.podeMandar, outra.message];
      };
      // A trilha do fim falha: a planilha saiu, e isso não ficou gravado.
      const semOFim = Object.assign(Object.create(auditoria) as AuditoriaService, {
        registrarNaTransacao: async (tx: any, x: any) => {
          if (String(x.acao).endsWith('gorjeta_mandou')) throw new Error('falha de propósito');
          return auditoria.registrarNaTransacao(tx, x);
        },
      });
      await fechar(c.presidente, {}, servicos(banco.db, semOFim).gorjeta);
      expect(noMeio).toEqual(['mandando', false, 'A planilha já está indo. Espere um instante e atualize a tela.']);
      expect([zap.saidas.length, await acoes()]).toEqual([1, ['fechou', 'mandou:comecou']]);
      jest.setSystemTime(new Date(MEIO_DIA.getTime() + 3 * 60_000));
      expect((await doCentro(c.presidente)).envio).toMatchObject({ situacao: 'incerto', podeMandar: true });
    });

    it('mudou o contador, foi reaberto ou não há a quem mandar: nada sai, e a recusa diz o porquê', async () => {
      await banco.contador();
      const id = await fechado(c.presidente);
      const { versao } = (await doCentro(c.presidente)).envio!;
      await q(`update contador set nome = 'Outro Escritório' where tenant_id = $1`, [T]);
      await recusaDe(mandar(c.presidente, id, { versao }), 'CONTATO_MUDOU');
      await q(`update contador set whatsapp = '' where tenant_id = $1`, [T]);
      await recusaDe(mandar(c.presidente, id), 'SEM_WHATSAPP');
      await q(`update contador set ativo = false where tenant_id = $1`, [T]);
      await recusaDe(mandar(c.presidente, id), 'SEM_CONTADOR');
      await recusaDe(mandar(c.gerente, id), 'SO_PRESIDENTE');
      await s.gorjeta.reabrir(c.presidente, null, id, { motivo: 'Faltou uma conta', pedido: randomUUID() });
      await recusaDe(mandar(c.presidente, id), 'JA_REABERTO');
      expect(zap.saidas).toHaveLength(1);
    });

    it('com o pacote do contador ligado e alguém da folha conferido, nada sai daqui: a parte de cada um vai nele', async () => {
      await banco.contador();
      process.env.PACOTE_DO_CONTADOR = '1';
      try {
        const pessoa = await banco.novo('pacote_pessoa', { tenant_id: T, nome: 'Rita Moraes', cuida: 'folha', email: 'rita@example.test', whatsapp: '5521900000001' });
        // Sem o contato conferido, o pacote ainda não chega a ela.
        expect((await doCentro(c.presidente)).envio).toMatchObject({ como: 'whatsapp' });
        await q(`update pacote_pessoa set confirmado_em = $2 where id = $1`, [pessoa, as(HOJE, '09:00')]);
        const antesDeFechar = (await doCentro(c.presidente)).envio;
        expect(antesDeFechar).toMatchObject({ como: 'pacote', texto: 'A parte de cada um vai no pacote do contador, com o resto do mês.', onde: { texto: 'Financeiro › Pacote do contador', rota: '/financeiro?pacote=mes' }, podeMandar: false });
        const r = await fechar(c.presidente);
        expect([r.mensagem, r.pagina.loja!.envio]).toEqual(['Novembro fechado. A parte de cada um vai no pacote do contador.', expect.objectContaining({ como: 'pacote', situacao: 'nao_mandada', podeMandar: false, versao: null })]);
        await recusaDe(mandar(c.presidente, r.pagina.loja!.fechamento!.id), 'VAI_NO_PACOTE');
      } finally {
        delete process.env.PACOTE_DO_CONTADOR;
      }
      expect([zap.saidas, await acoes()]).toEqual([[], ['fechou']]);
    });
  });

  // ───────────────────────────── a regra ─────────────────────────────

  describe('a regra da loja', () => {
    const verRegra = (u: AuthUser, loja = banco.centro.id) => s.gorjeta.verRegra(u, null, { loja });
    const confirmar = async (u: AuthUser, x: Partial<ConfirmarRegraDto> = {}, onde = s.gorjeta) => {
      const { versao, funcoes } = await verRegra(u, x.loja);
      const pontos = x.funcoes ?? funcoes.map(({ id, entra, pontos: n }) => ({ id, entra, pontos: n }));
      return onde.confirmarRegra(u, null, { loja: banco.centro.id, versao, pedido: randomUUID(), forma: 'horas', origem: 'convencao', retem: 0, ...x, funcoes: pontos });
    };

    it('nasce sem regra, com a gerência de fora; a confirmação guarda quem, quando e de onde vem, e não pede o PIN', async () => {
      const c = await pronto({ regra: false });
      const r = await verRegra(c.presidente);
      expect(r).toMatchObject({ nome: 'Loja Centro', forma: null, origem: null, retem: 0, confirmada: null, reter: { ate: 0, opcoes: [0], onde: { rota: '/prazos-pessoas?parte=sindicato' } }, clausula: { onde: 'Cláusulas 6ª e 9ª, página 3' } });
      expect(r.funcoes.map((f) => [f.nome, f.pessoas, f.gerencia, f.entra, f.pontos])).toEqual([
        ['Atendente', 2, false, true, null], ['Caixa', 1, false, true, null], ['Cozinheiro', 2, false, true, null], ['Garçom', 1, false, true, null], ['Garçonete', 1, false, true, null],
        ['Quem é gerente', 1, true, false, null],
      ]);
      expect(r.lei).toMatchObject({ texto: expect.stringContaining('A lei não diz como dividir'), fonte: { lidaEm: '2026-12-28' } });

      const comPontos = r.funcoes.map((f) => ({ id: f.id, entra: f.entra, pontos: f.gerencia ? null : f.nome === 'Atendente' ? 8 : 6 }));
      const feito = await confirmar(c.presidente, { origem: 'acordo', funcoes: comPontos });
      expect(feito).toMatchObject({ repetido: false, mensagem: 'Regra confirmada. Vale para os meses que ainda não fecharam.', regra: { forma: 'horas', origem: 'acordo', confirmada: 'Confirmada por Paula Presidente hoje às 12:00' } });
      // Só a função que mudou ganha linha: a da gerência ficou como nasce.
      expect(await gravado()).toMatchObject({ regra: 1, funcao: 5, evento: 1 });
      expect((await trilha('gorjeta_regra'))[0]).toMatchObject({ acao: 'so_presidente_prazos_pessoas_gorjeta_regra', detalhe: { regra: 'Horas × pontos da função, de um acordo da loja', retem: 0 } });
      const loja = await doCentro(c.presidente);
      expect([loja.situacao, soma(loja.divisao!.linhas), loja.historico[0].texto]).toEqual([
        'pronta', TOTAL, 'Confirmou a regra: horas × pontos da função, de um acordo da loja. Atendente: 8 pontos, Caixa: 6 pontos, Cozinheiro: 6 pontos, Garçom: 6 pontos e Garçonete: 6 pontos',
      ]);
    });

    it('a loja só guarda uma parte com as três coisas: a cláusula marcada, a convenção conferida e o Simples', async () => {
      const c = await pronto({ regra: false });
      const recusado = async (motivo: string) => {
        const antesDisso = await gravado();
        const r = await recusaDe(confirmar(c.presidente, { retem: 20 }), 'RETEM_ACIMA');
        expect([r.message, await gravado()]).toEqual([motivo, antesDisso]);
      };
      await recusado('A loja só fica com uma parte se a convenção deixar. Marque essa cláusula na ficha da convenção.');
      await banco.deixaFicar(c, 20, 1, false);
      await recusado('A ficha da convenção ainda não foi conferida como está agora.');
      await banco.deixaFicar(c, 20);
      await q(`delete from fiscal_config where tenant_id = $1`, [T]);
      await recusado('Falta dizer o regime da loja.');
      await banco.regime(3);
      await recusado('Por enquanto, o Regem só separa uma parte para a loja que está no Simples.');
      expect((await verRegra(c.presidente)).imposto).toBeNull();
      await banco.deixaFicar(c, 10);
      await recusado('A convenção deixa a loja ficar com até 10%.');
      expect((await verRegra(c.presidente)).reter).toEqual({ ate: 10, porque: null, onde: null, opcoes: [0, 10] });

      await banco.deixaFicar(c, 33);
      // Antes de escolher, a conta de 2027 já está do lado, com o último mês que acabou.
      expect(await verRegra(c.presidente)).toMatchObject({
        reter: { ate: 20, opcoes: [0, 10, 20] },
        imposto: { onde: null, fonte: { lidaEm: '2026-12-14' }, texto: expect.stringContaining('Num mês como novembro, com 8,5% de imposto, são R$ 716,24. Reter 20% guarda R$ 1.685,28 para os encargos.') },
      });
      expect(await confirmar(c.presidente, { retem: 20 })).toMatchObject({ regra: { retem: 20 } });
      // A conta de 2027 do lado, com o número da loja, sem dizer o que fazer.
      const imposto = (await doCentro(c.presidente)).conferir.find((x) => x.chave === 'imposto')!;
      expect(imposto).toMatchObject({
        titulo: 'Reter 20% deixa a gorjeta na conta do imposto', falta: false, fonte: { lidaEm: '2026-12-14' },
        texto: 'No Simples, a gorjeta repassada inteira sai da conta do imposto a partir de 01/01/2027. Num mês como este, com 8,5% de imposto, são R$ 716,24. Reter 20% guarda R$ 1.685,28 para os encargos. A contabilidade diz qual fica.',
      });
    });

    it('os Ajustes dizem como cada loja da empresa divide, com o que fica nela', async () => {
      const c = await pronto({ regra: false });
      await banco.loja(T2, 'Loja da vizinha');
      const nosAjustes = async () => (await new PrazosPessoasAjustesService(banco.db, auditoria).ler(c.presidente)).gorjeta;
      const semRegra = 'Ainda não definida. O Regem só soma.';
      const lojas = [{ id: banco.centro.id, loja: 'Loja Centro', texto: semRegra }, { id: banco.norte.id, loja: 'Loja Norte', texto: semRegra }];
      expect(await nosAjustes()).toEqual(lojas);
      await banco.deixaFicar(c, 10);
      await confirmar(c.presidente, { forma: 'igual', origem: 'contrato', retem: 10 });
      expect(await nosAjustes()).toEqual([{ ...lojas[0], texto: 'Por igual, do contrato. Ficam 10% na loja.' }, lojas[1]]);
      await confirmar(c.presidente);
      expect((await nosAjustes())[0].texto).toBe('Horas × pontos da função, da convenção. Nada fica na loja.');
    });

    it('a cláusula tirada depois não deixa fechar com a parte guardada, até o presidente acertar a regra', async () => {
      const c = await pronto();
      await banco.regra(banco.centro, { retem: 20 });
      const loja = await doCentro(c.presidente);
      expect([loja.situacao, loja.conferir.map((x) => [x.chave, x.texto])]).toEqual([
        'falta', [['reter', 'A sua regra diz 20%. A loja só fica com uma parte se a convenção deixar. Marque essa cláusula na ficha da convenção.']],
      ]);
      expect(loja.divisao!.linhas.every((l) => l.centavos === null)).toBe(true);
      await recusaDe(fechar(c.presidente, { versao: loja.versao! }), 'FALTA_ACERTAR');
    });

    it('mudar a regra não mexe no mês fechado, e a tela velha é recusada com a regra de agora', async () => {
      const c = await pronto();
      await fechar(c.presidente);
      const velha = await verRegra(c.presidente);
      expect(await confirmar(c.presidente, { forma: 'igual', origem: 'contrato' })).toMatchObject({ regra: { forma: 'igual' } });
      expect(await doCentro(c.presidente)).toMatchObject({ regra: { forma: 'horas' }, fechamento: { mudou: [] } });
      const r = await recusaDe(confirmar(c.presidente, { versao: velha.versao }), 'REGRA_MUDOU');
      expect([r.details.regra.forma, (await gravado()).evento]).toEqual(['igual', 2]);
      // Igual ao que já valia: nada a gravar.
      expect(await confirmar(c.presidente, { forma: 'igual', origem: 'contrato' })).toMatchObject({ repetido: false });
      expect((await gravado()).evento).toBe(2);
    });

    it('tirar a regra volta a só somar; e o que não combina é recusado antes de gravar', async () => {
      const c = await pronto();
      const antesDisso = await gravado();
      await recusaDe(confirmar(c.presidente, { origem: null }), 'ORIGEM_FALTA');
      await recusaDe(confirmar(c.presidente, { forma: 'nenhuma', origem: 'acordo' }), 'CORPO_INVALIDO');
      await recusaDe(confirmar(c.presidente, { funcoes: [{ id: randomUUID(), entra: true, pontos: 5 }] }), 'FUNCAO_FORA');
      for (const ruim of [{ pontos: 0 }, { pontos: 5.5 }, { pontos: 101 }, { entra: 'sim' }, { nome: 'x' }])
        await recusaDe(confirmar(c.presidente, { funcoes: [{ id: randomUUID(), entra: true, pontos: 5, ...ruim }] }), 'CORPO_INVALIDO');
      await recusaDe(s.gorjeta.verRegra(c.gerente, banco.centro.id, { loja: banco.centro.id }), 'SO_PRESIDENTE');
      await expect(confirmar(c.presidente, { forma: 'igual' }, servicos(banco.db, semTrilha).gorjeta)).rejects.toThrow('falha de propósito');
      expect(await gravado()).toEqual(antesDisso);
      expect(await confirmar(c.presidente, { forma: 'nenhuma', origem: null })).toMatchObject({ mensagem: 'Gravado. Sem a regra, o Regem só soma o que entrou.', regra: { forma: null, confirmada: null } });
      expect((await doCentro(c.presidente)).situacao).toBe('sem_regra');
    });

    it('a gerência pode entrar, se a loja quiser, e uma função pode sair', async () => {
      const c = await pronto();
      const zeca = await banco.usuario(T, 'Zeca Gerente', 'gerente', banco.centro, 'clt');
      await banco.bateu(zeca.colaboradorId, banco.centro, 10, 8);
      const { funcoes } = await verRegra(c.presidente);
      await confirmar(c.presidente, { funcoes: funcoes.map((f) => ({ id: f.id, entra: f.nome !== 'Cozinheiro', pontos: f.gerencia ? 4 : f.pontos })) });
      const { linhas, fora } = (await doCentro(c.presidente)).divisao!;
      expect([linhas.map((l) => l.nome), fora.map((p) => p.porque), soma(linhas)]).toEqual([
        ['Ana Souza', 'Carla Dias', 'Elisa Prado', 'Helena Castro', 'Otávio Reis', 'Zeca Gerente'], ['A função Cozinheiro não entra', 'A função Cozinheiro não entra'], TOTAL,
      ]);
    });
  });

  // ───────────────────────────── a contabilidade ─────────────────────────────

  describe('as perguntas à contabilidade, e a folha', () => {
    it('a regra: o texto pronto, com o PIN, e o Regem guarda só que perguntou', async () => {
      const c = await pronto({ regra: false });
      const alvo = { assunto: 'regra', loja: banco.centro.id };
      expect(await s.recados.ver(c.presidente, null, alvo)).toMatchObject({ para: null, falta: { titulo: expect.any(String) } });
      await banco.contador();
      const r = await s.recados.ver(c.presidente, null, alvo);
      expect(r).toMatchObject({
        titulo: 'Perguntar à contabilidade?', para: RITA, falta: null,
        texto: 'Olá, Rita. Qual é a regra de divisão da gorjeta da Loja Centro: a da convenção, um acordo nosso ou o contrato? E fica alguma parte na loja para os encargos?',
      });
      const corpo = { ...alvo, texto: 'Oi, Rita. Qual é a regra?', versao: r.versao, pedido: randomUUID(), pin: PIN };
      await recusaDe(s.recados.mandar(c.presidente, null, { ...corpo, pin: '111222' }), 'PIN_ERRADO');
      const mandado = await s.recados.mandar(c.presidente, null, corpo);
      expect(mandado).toEqual({ feito: true, repetido: false, whatsapp: `https://wa.me/5521900000001?text=${encodeURIComponent('Oi, Rita. Qual é a regra?')}` });
      expect(await s.recados.mandar(c.presidente, null, corpo)).toMatchObject({ repetido: true });
      // O que a pessoa escreveu não fica guardado, e nada sai sozinho.
      expect(await q(`select mes, detalhe - 'toque' as detalhe, so_presidente from gorjeta_evento where tenant_id = $1`, [T])).toEqual([{ mes: null, detalhe: { assunto: 'regra' }, so_presidente: true }]);
      expect(zap.saidas).toEqual([]);
      expect([(await doCentro(c.presidente)).historico.map((h) => h.texto), (await doCentro(c.gerente)).historico]).toEqual([['Perguntou à contabilidade qual é a regra'], []]);
      await recusaDe(s.recados.ver(c.gerente, banco.centro.id, alvo), 'SO_PRESIDENTE');
    });

    it('a folha: só do mês fechado; a resposta fica guardada, e o "ainda não" continua para conferir', async () => {
      const c = await pronto();
      await banco.contador();
      const alvo = { assunto: 'folha', loja: banco.centro.id, mes: MES };
      await recusaDe(s.recados.ver(c.presidente, null, alvo), 'MES_NAO_FECHADO');
      const id = await fechado(c.presidente);
      const r = await s.recados.ver(c.presidente, null, alvo);
      expect(r.texto).toBe('Olá, Rita. A gorjeta de novembro de 2026 da Loja Centro entrou na folha? São R$ 8.426,40 para 7 pessoas, e ela conta para férias, 13º, FGTS e INSS.');
      await s.recados.mandar(c.presidente, null, { ...alvo, texto: r.texto, versao: r.versao, pedido: randomUUID(), pin: PIN });

      const responder = (foi: boolean, pedido = randomUUID()) => s.gorjeta.folha(c.presidente, null, id, { foi, pedido });
      const naTela = async () => { const l = await doCentro(c.presidente); return [l.fechamento!.folha, l.conferir.map((x) => x.texto)]; };
      expect((await responder(false)).mensagem).toBe('Anotado: ainda não foi. Pergunte à contabilidade.');
      expect(await naTela()).toEqual([{ foi: false, texto: 'Anotado hoje às 12:00.' }, ['Ela conta para férias, 13º, FGTS e INSS. Ainda não tinha ido. Anotado hoje às 12:00.']]);
      const pedido = randomUUID();
      await responder(true, pedido);
      expect(await responder(true, pedido)).toMatchObject({ repetido: true });
      expect(await naTela()).toEqual([{ foi: true, texto: 'Anotado hoje às 12:00.' }, []]);
      expect((await doCentro(c.gerente)).historico.map((h) => h.texto)).toEqual(['Mandou a planilha a Rita Moraes, Contábil Horizonte', 'Fechou novembro']);
    });

    it('desligado o recado nos ajustes, a tela não o oferece e a porta não o monta', async () => {
      const c = await pronto({ regra: false });
      await q(`insert into prazo_pessoa_ajuste (tenant_id, preparar_recado) values ($1, false)`, [T]);
      expect((await abrir(c.presidente)).comRecado).toBe(false);
      await recusaDe(s.recados.ver(c.presidente, null, { assunto: 'regra', loja: banco.centro.id }), 'RECADO_DESLIGADO');
    });
  });

  // ───────────────────────────── minha gorjeta ─────────────────────────────

  describe('Meu ponto › Minha gorjeta', () => {
    const dela = (c: Cenario, quem: string): AuthUser => ({ tenantId: T, colaboradorId: c.gente[quem], categoria: 'execucao', nome: quem, unidadeId: banco.centro.id, permissoes: {} }) as unknown as AuthUser;
    const NADA = { aberto: null, meses: [] };

    it('antes de fechar, só que ainda não fechou; depois, a parte dela e a de mais ninguém', async () => {
      const c = await pronto();
      const elisa = dela(c, 'elisa');
      expect(await s.minha.ver(elisa)).toEqual({
        aberto: { mes: MES, nome: 'Novembro de 2026', texto: 'Ainda não fechou. A sua parte de novembro aparece aqui depois que a loja fechar o mês.' }, meses: [],
      });
      const id = await fechado(c.presidente);
      const vista = await s.minha.ver(elisa);
      expect(vista).toEqual({
        aberto: null,
        meses: [{ mes: MES, nome: 'Novembro de 2026', loja: 'Loja Centro', centavos: PARTES.elisa, total: TOTAL, equipe: TOTAL, horas: '171 h', pontos: '10, da função de garçonete' }],
      });
      const { elisa: _, ...outras } = PARTES;
      for (const v of Object.values(outras)) expect(semSorte(vista)).not.toContain(String(v));

      // Reaberto, a parte sai da tela até fechar de novo.
      await s.gorjeta.reabrir(c.presidente, null, id, { motivo: 'Faltou uma conta', pedido: randomUUID() });
      expect(await s.minha.ver(elisa)).toMatchObject({ aberto: { mes: MES }, meses: [] });
    });

    it('o mês que só teve gorjeta de entrega não espera fechamento nenhum: ela é de quem entregou', async () => {
      const c = await banco.equipeDoPrototipo();
      await banco.regra(banco.centro);
      await banco.bateu(c.gente.ana, banco.centro, 2, 8);
      await banco.pedidoComGorjeta(banco.centro, '99food', 7, { tipo: 'entrega' });
      expect(await s.minha.ver(dela(c, 'ana'))).toEqual(NADA);
      await banco.pedidoComGorjeta(banco.centro, '99food', 3);
      expect(await s.minha.ver(dela(c, 'ana'))).toMatchObject({ aberto: { mes: MES }, meses: [] });
    });

    it('com menos de três pessoas na divisão, o total não aparece: ele diria a parte da outra', async () => {
      const c = await banco.equipeDoPrototipo();
      await banco.comPin(c.presidente, PIN);
      await banco.regra(banco.centro, { forma: 'igual', origem: 'contrato' });
      await banco.conta(banco.centro, 1_100, 'pix');
      for (const quem of ['ana', 'elisa']) await banco.bateu(c.gente[quem], banco.centro, 2, 8);
      await fechar(c.presidente);
      expect((await s.minha.ver(dela(c, 'ana'))).meses).toEqual([{ mes: MES, nome: 'Novembro de 2026', loja: 'Loja Centro', centavos: 5_000, total: null, equipe: null, horas: null, pontos: 'A divisão foi por igual' }]);
    });

    it('quem ficou de fora, quem não trabalhou no mês e quem é de outra empresa não veem nada', async () => {
      const c = await pronto();
      const zeca = await banco.usuario(T, 'Zeca Gerente', 'gerente', banco.centro, 'clt');
      await banco.bateu(zeca.colaboradorId, banco.centro, 2, 8);
      await banco.semSaida(c.gente.helena, banco.centro, `${MES}-25`);
      // A função dele não entra, e a dela entra: só ela espera o fechamento.
      expect([await s.minha.ver(zeca), (await s.minha.ver(dela(c, 'helena'))).aberto?.mes, await s.minha.ver(dela(c, 'davi'))]).toEqual([NADA, MES, NADA]);
      await fechar(c.presidente, { fora: [c.gente.helena] });
      for (const u of [zeca, dela(c, 'helena'), dela(c, 'davi'), { ...dela(c, 'elisa'), tenantId: T2 } as AuthUser]) expect(await s.minha.ver(u)).toEqual(NADA);
    });

    it('sem a regra, sem a taxa, com o ajuste desligado ou com a frente desligada, a tela não mostra nada', async () => {
      const c = await pronto({ regra: false });
      expect(await s.minha.ver(dela(c, 'elisa'))).toEqual(NADA);
      await banco.regra(banco.centro);
      await fechar(c.presidente);
      expect((await s.minha.ver(dela(c, 'elisa'))).meses).toHaveLength(1);
      await q(`insert into gorjeta_ajuste (tenant_id, pessoa_ve) values ($1, false)`, [T]);
      expect(await s.minha.ver(dela(c, 'elisa'))).toEqual(NADA);
      await q(`delete from gorjeta_ajuste where tenant_id = $1`, [T]);
      process.env.PRAZOS_DAS_PESSOAS = '';
      try {
        expect(await s.minha.ver(dela(c, 'elisa'))).toEqual(NADA);
      } finally {
        process.env.PRAZOS_DAS_PESSOAS = '1';
      }
    });

    it('os meses fechados vêm do mais novo ao mais velho, até doze para trás', async () => {
      const c = await pronto();
      const retrato = async (mes: string, centavos: number) => {
        const id = await banco.novo('gorjeta_fechamento', {
          tenant_id: T, unidade_id: banco.centro.id, mes, forma: 'igual', origem: 'acordo', retem: 0, regra_em: as(HOJE), entrou: '[]', total: centavos * 3, fica: 0, dividido: centavos * 3, pessoas: 3, pedido: randomUUID(), fechado_em: as(HOJE),
        });
        await banco.novo('gorjeta_parte', { fechamento_id: id, colaborador_id: c.gente.elisa, tenant_id: T, ordem: 0, nome: 'Elisa Prado', centavos });
      };
      await retrato('2025-11', 100);
      await retrato('2025-12', 200);
      await retrato('2026-10', 300);
      await fechar(c.presidente);
      expect((await s.minha.ver(dela(c, 'elisa'))).meses.map((m) => [m.mes, m.centavos])).toEqual([[MES, PARTES.elisa], ['2026-10', 300], ['2025-12', 200]]);
    });
  });

  // ───────────────────────────── no pacote do contador ─────────────────────────────

  describe('o mês fechado, no pacote do contador', () => {
    const recorte = async () => (await lerRecorte(banco.db, { tenantId: T, mes: MES, hoje: HOJE, loja: null }))!;
    const lida = async () => (await lerGorjeta(banco.db, await recorte())).parte;
    const fatos = async (): Promise<FatosGorjeta> => {
      const p = await lida();
      if (!p.ligada) throw new Error(p.porque);
      return p.fatos;
    };
    const composta = async (): Promise<Composta> => comporMes(['gorjeta'], { gorjeta: await lida() }, { mes: MES, hoje: HOJE, lojas: (await recorte()).lojas, valores: true })[0];
    /** A Loja Norte, com uma pessoa e R$ 100,00 de taxa no mês. */
    const noNorte = async (): Promise<string> => {
      const nina = await banco.pessoa(T, 'Nina Norte', banco.norte);
      await banco.bateu(nina, banco.norte, 2, 8);
      await banco.conta(banco.norte, 1_100, 'pix');
      return nina;
    };
    const fecharONorte = async (u: AuthUser): Promise<string> => {
      const loja = banco.norte.id;
      return (await fechar(u, { loja, versao: (await doCentro(u, { loja })).versao! })).pagina.loja!.fechamento!.id;
    };

    it('desligada, a frase de sempre; ligada e sem a regra em loja nenhuma, que falta dizer como se divide', async () => {
      await pronto({ regra: false });
      expect(await lida()).toEqual({ ligada: false, porque: 'A loja ainda não disse como divide a gorjeta', onde: NA_GORJETA });
      process.env.PRAZOS_DAS_PESSOAS = '';
      try {
        expect(await lida()).toEqual({ ligada: false, porque: 'A divisão da gorjeta ainda não é feita no Regem', onde: null });
      } finally {
        process.env.PRAZOS_DAS_PESSOAS = '1';
      }
    });

    it('com a regra e sem fechar, só a taxa do mês e o que falta em cada loja: a parte de ninguém', async () => {
      await pronto();
      await noNorte();
      expect(await fatos()).toEqual(expect.objectContaining({
        taxaDeServico: TOTAL + 10_000, fechada: false, pessoas: [], porLoja: [], semLoja: 0,
        abertas: [{ loja: { id: banco.centro.id, nome: 'Loja Centro' }, falta: 'fechar' }, { loja: { id: banco.norte.id, nome: 'Loja Norte' }, falta: 'regra' }],
      }));
      const p = await composta();
      expect([p.arquivos, p.acao, p.faltas.map((f) => [f.lojaId, f.texto, f.onde])]).toEqual([[], { texto: 'Fechar a gorjeta', onde: NA_GORJETA }, [
        [banco.centro.id, 'Loja Centro: novembro ainda não foi fechado', NA_GORJETA], [banco.norte.id, 'Loja Norte: falta dizer como a gorjeta se divide', NA_GORJETA],
      ]]);
    });

    it('uma loja fechada e a outra não; fechadas as duas, a soma das partes é a taxa do mês, e a correção de depois não muda o que foi dividido', async () => {
      const c = await pronto();
      const nina = await noNorte();
      await fechar(c.presidente);
      const primeira = await fatos();
      expect([primeira.fechada, primeira.abertas.map((a) => [a.loja.nome, a.falta]), porApelido(c, primeira.pessoas)]).toEqual([false, [['Loja Norte', 'regra']], PARTES]);
      expect(primeira.porLoja).toEqual([{
        loja: { id: banco.centro.id, nome: 'Loja Centro' }, regra: 'Horas × pontos da função, da convenção', total: TOTAL, fica: 0, dividido: TOTAL, pessoas: 7, dia: HOJE, por: 'Paula Presidente',
      }]);

      await banco.regra(banco.norte, { forma: 'igual', origem: 'contrato', pontos: {} });
      const doNorte = await fecharONorte(c.presidente);
      const todas = await fatos();
      expect([todas.fechada, todas.abertas, todas.taxaDeServico, soma(todas.pessoas)]).toEqual([true, [], TOTAL + 10_000, TOTAL + 10_000]);
      expect(todas.pessoas.at(-1)).toEqual({ id: nina, nome: 'Nina Norte', loja: { id: banco.norte.id, nome: 'Loja Norte' }, centavos: 10_000 });
      expect((await composta()).faltas).toEqual([]);

      await banco.conta(banco.centro, 2_200, 'pix');
      await banco.bateu(c.gente.ana, banco.centro, 1, 8, `${MES}-28`);
      expect(await fatos()).toEqual(todas);

      // Reaberto, o mês da loja volta a faltar, com a taxa de agora e sem a parte de ninguém dela.
      await s.gorjeta.reabrir(c.presidente, null, doNorte, { motivo: 'Faltou uma conta', pedido: randomUUID() });
      const depois = await fatos();
      expect([depois.fechada, depois.abertas.map((a) => [a.loja.nome, a.falta]), porApelido(c, depois.pessoas), depois.taxaDeServico]).toEqual([false, [['Loja Norte', 'fechar']], PARTES, TOTAL + 10_000]);
    });

    it('a taxa em conta sem loja se diz à parte, e o mês sem taxa nenhuma não deixa nada a fazer', async () => {
      await banco.equipeDoPrototipo();
      expect(await fatos()).toEqual(expect.objectContaining({ taxaDeServico: 0, fechada: true, pessoas: [], porLoja: [], abertas: [], semLoja: 0 }));
      expect((await composta()).vai).toEqual(['Sem taxa de serviço', 'Nenhuma conta de novembro teve']);
      await banco.conta(null, 110, 'pix');
      expect(await fatos()).toEqual(expect.objectContaining({ taxaDeServico: 1_000, fechada: true, abertas: [], semLoja: 1_000 }));
      expect((await composta()).secoes.at(-1)!.texto).toMatch(/R\$ 10,00 entraram em contas sem a loja gravada, e não estão na parte de ninguém\.$/);
    });

    it('quem monta o pacote lê o mesmo, com o CPF de quem tem parte para o arquivo da folha', async () => {
      const c = await pronto();
      await fechar(c.presidente);
      const fontes = new PacoteFontesService(banco.db, null as any, ponto, new PontoOficialConsultaService(banco.db));
      const mes = await fontes.ler(await recorte(), ['gorjeta'], true);
      expect(Object.keys(mes.fatos)).toEqual(['gorjeta']);
      expect(mes.fatos.gorjeta).toEqual(await lida());
      expect([...mes.detalhes.cadastro.keys()].sort()).toEqual(Object.keys(PARTES).map((quem) => c.gente[quem]).sort());
    });
  });

  // ───────────────────────────── pela porta ─────────────────────────────

  describe('pela porta da API, com os guardas de verdade', () => {
    let app: INestApplication;
    let c: Cenario;
    const subir = (): Promise<INestApplication> => subirOsPrazos({ db: banco.db, auditoria, ponto, whatsapp: zap });
    beforeAll(async () => {
      app = await subir();
    });
    afterAll(() => app?.close());
    beforeEach(async () => {
      c = await pronto();
      await banco.contador();
    });

    const ROTAS = rotasDe(GorjetaController);
    const SO_DA_GERENCIA_TAMBEM = ['GET /', 'POST /conferi'];
    const { chamar, pedir } = chamadorDe(() => app, 'prazos-pessoas/gorjeta');
    const { pedir: pedirAMinha } = chamadorDe(() => app, 'minha-gorjeta');
    const sessaoDe = async (id: string): Promise<AuthUser> => {
      const [l] = await q(`select nome, unidade_id::text as loja from colaborador where id = $1`, [id]);
      return { tenantId: T, colaboradorId: id, categoria: 'execucao', nome: l.nome, unidadeId: l.loja, permissoes: {} } as unknown as AuthUser;
    };

    /** Uma volta por todas as rotas, com o corpo que a tela manda. Quem não pode recebe a recusa, que também é resposta. */
    const umaVolta = async (u: AuthUser): Promise<Dita[]> => {
      const ditas: Dita[] = [];
      const faz = async (rota: string, como: Como = {}): Promise<any> => {
        const r = await pedir(u, rota, como);
        ditas.push(r);
        return r.corpo;
      };
      const loja = { loja: banco.centro.id };
      const com = (versao?: string | null, extra: object = {}) => ({ versao: versao ?? '0'.repeat(24), pedido: randomUUID(), ...extra });
      const doMes = { ...loja, mes: MES };

      const regra = await faz('GET /regra', { consulta: loja });
      const funcoes = (regra.funcoes ?? []).map((f: any) => ({ id: f.id, entra: f.entra, pontos: f.pontos }));
      await faz('POST /regra', { corpo: com(regra.versao, { ...loja, forma: 'horas', origem: 'acordo', retem: 0, funcoes }) });
      const pergunta = { assunto: 'regra', ...loja };
      const recado = await faz('GET /recado', { consulta: pergunta });
      await faz('POST /recado', { corpo: com(recado.versao, { ...pergunta, texto: recado.texto ?? 'Olá.', pin: PIN }) });

      const pagina = await faz('GET /', { consulta: { mes: MES } });
      await faz('POST /conferi', { corpo: com(pagina.loja?.conferencia?.versao, doMes) });
      await faz('GET /planilha', { consulta: doMes });
      const fecha = com(pagina.loja?.versao, { ...doMes, fora: [], pin: PIN });
      const { pagina: depois } = await faz('POST /fechar', { corpo: fecha });
      await faz('POST /fechar', { corpo: { ...fecha, pedido: randomUUID() } });
      const vai = depois?.loja.fechamento.id ?? randomUUID();
      await faz('POST /:id/folha', { vai, corpo: { foi: false, pedido: randomUUID() } });
      await faz('POST /:id/mandar', { vai, corpo: com(depois?.loja.envio.versao, { pin: PIN }) });
      await faz('POST /:id/reabrir', { vai, corpo: { motivo: 'Faltou uma conta', pedido: randomUUID() } });
      return ditas;
    };
    const recusadas = (ditas: Dita[]) => ditas.filter((d) => d.status !== 200).map((d) => [d.rota, d.status, d.corpo.code]);

    it('quem entra: sem sessão, 401; supervisão, execução e a gerência sem o "Gerenciamento de ponto", 403', async () => {
      const semPonto = await banco.usuario(T, 'Gerente sem o ponto', 'gerente', banco.centro);
      const perfil = await banco.novo('perfil_acesso', { tenant_id: T, nome: 'Sem o ponto', nivel: 'gerente', permissoes: JSON.stringify({ ...semPonto.permissoes, ponto_gerencial: false }) });
      await q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [semPonto.colaboradorId, perfil]);
      const quem = [null, await banco.usuario(T, 'Sara Supervisora', 'supervisao', banco.centro), await sessaoDe(c.gente.ana), semPonto];
      const antesDisso = await gravado();
      for (const rota of ROTAS) expect([rota, ...(await Promise.all(quem.map(async (u) => (await pedir(u, rota, { vai: randomUUID() })).status)))]).toEqual([rota, 401, 403, 403, 403]);
      expect(await gravado()).toEqual(antesDisso);
      await q(`update colaborador set perfil_acesso_id = null where id = $1`, [semPonto.colaboradorId]);
      await q(`delete from perfil_acesso where id = $1`, [perfil]);
      // A minha é de qualquer um com sessão.
      expect((await pedirAMinha(null, 'GET /')).status).toBe(401);
      expect(rotasDe(MinhaGorjetaController)).toEqual(['GET /']);
    });

    it('desligada, toda rota diz que não está disponível e nada muda; a da pessoa responde vazia', async () => {
      const antesDisso = await gravado();
      process.env.PRAZOS_DAS_PESSOAS = '';
      try {
        for (const rota of ROTAS) {
          const doGerente = SO_DA_GERENCIA_TAMBEM.includes(rota) ? [409, 'PRAZOS_INDISPONIVEIS'] : [403, undefined];
          for (const [u, esperado] of [[c.presidente, [409, 'PRAZOS_INDISPONIVEIS']], [c.gerente, doGerente]] as const) {
            const { status, corpo } = await pedir(u, rota, { vai: randomUUID() });
            expect([rota, status, status === 409 ? corpo.code : undefined]).toEqual([rota, ...esperado]);
          }
        }
        expect(await pedirAMinha(await sessaoDe(c.gente.elisa), 'GET /')).toMatchObject({ status: 200, corpo: { aberto: null, meses: [] } });
      } finally {
        process.env.PRAZOS_DAS_PESSOAS = '1';
      }
      expect(await gravado()).toEqual(antesDisso);
    });

    it('no servidor da loja as rotas não existem', async () => {
      process.env.EDGE_MODE = 'true';
      const daLoja = await subir();
      try {
        for (const rota of ROTAS) expect([rota, (await pedir(c.presidente, rota, { vai: randomUUID() }, daLoja)).status]).toEqual([rota, 404]);
        expect((await pedirAMinha(c.presidente, 'GET /', {}, daLoja)).status).toBe(404);
      } finally {
        delete process.env.EDGE_MODE;
        await daLoja.close();
      }
    });

    it('o presidente passa por todas: só a conferência, que é da gerência, e o que já está fechado são recusados', async () => {
      const ditas = await umaVolta(c.presidente);
      expect(recusadas(ditas)).toEqual([['POST /conferi', 403, 'SO_GERENCIA'], ['POST /fechar', 409, 'JA_FECHADO']]);
      expect([...new Set(ditas.map((d) => d.rota))].sort()).toEqual([...ROTAS].sort());
      expect(await acoes()).toEqual(['regra', 'perguntou', 'fechou', 'mandou:comecou', 'mandou:foi', 'folha', 'mandou:comecou', 'mandou:foi', 'reabriu']);

      // Os textos da área: português simples, sem travessão e sem o que é de máquina.
      const frases = (v: any): string[] => (typeof v === 'string' ? (v.includes(' ') ? [v] : []) : v && typeof v === 'object' ? Object.values(v).flatMap(frases) : []);
      const todas = [...new Set(ditas.filter((d) => typeof d.corpo !== 'string').flatMap((d) => frases(d.corpo)))];
      expect(todas.length).toBeGreaterThan(60);
      expect(todas.filter((t) => /[—–]|undefined|null|NaN|\[object|\bcolaborador_|\d{4}-\d{2}-\d{2}/.test(t))).toEqual([]);
      expect(todas.filter((t) => /recomend|suger|dever?ia|o melhor é/i.test(t))).toEqual([]);
    });

    it('a gerência passa pelas mesmas portas e não recebe valor nenhum, nem na recusa', async () => {
      const ditas = await umaVolta(c.gerente);
      expect(recusadas(ditas).map(([rota, status]) => [rota, status])).toEqual(ditas.filter((d) => !SO_DA_GERENCIA_TAMBEM.includes(d.rota)).map((d) => [d.rota, 403]));
      expect(await acoes()).toEqual(['conferiu']);
      for (const d of ditas) expect([d.rota, semSorte(d.corpo).match(VALORES), semSorte(d.corpo).match(/Loja Norte|Rita/)]).toEqual([d.rota, null, null]);
    });

    it('cada pessoa recebe só a parte dela, e não há como pedir a de outra', async () => {
      await pedir(c.presidente, 'POST /fechar', { corpo: { loja: banco.centro.id, mes: MES, fora: [], pin: PIN, pedido: randomUUID(), versao: (await doCentro(c.presidente)).versao } });
      for (const [quem, centavos] of Object.entries(PARTES)) {
        const { status, corpo } = await pedirAMinha(await sessaoDe(c.gente[quem]), 'GET /', { consulta: { colaborador: c.gente.ana, id: c.gente.ana } });
        expect([quem, status, corpo.meses.map((m: any) => m.centavos), JSON.stringify(corpo).match(/"id"|colaborador/)]).toEqual([quem, 200, [centavos], null]);
      }
      expect((await pedirAMinha(c.gerente, 'GET /')).corpo).toEqual({ aberto: null, meses: [] });
    });

    it('a planilha desce com o nome dela, sem ficar guardada no caminho; o campo que ninguém espera é recusado', async () => {
      const consulta = { loja: banco.centro.id, mes: MES };
      const r = await chamar(c.presidente, 'GET /planilha', { consulta });
      expect(Object.keys(folhasDaPlanilha(Buffer.from(await r.arrayBuffer())))).toEqual(['Gorjeta', 'A conta do mês']);
      expect(['content-type', 'content-disposition', 'x-content-type-options', 'cache-control'].map((k) => r.headers.get(k))).toEqual([
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        `attachment; filename="previa-da-gorjeta-novembro-2026-centro.xlsx"; filename*=UTF-8''previa-da-gorjeta-novembro-2026-centro.xlsx`, 'nosniff', 'no-store',
      ]);
      const antesDisso = await gravado();
      const { versao } = await doCentro(c.presidente);
      const corpo = { ...consulta, fora: [], pin: PIN, pedido: randomUUID(), versao, total: 1 };
      expect(await pedir(c.presidente, 'POST /fechar', { corpo })).toMatchObject({ status: 400, corpo: { code: 'CORPO_INVALIDO', message: expect.stringContaining('total') } });
      expect(await pedir(c.presidente, 'GET /', { consulta: { ordem: 'nome' } })).toMatchObject({ status: 400, corpo: { code: 'CORPO_INVALIDO' } });
      expect(await gravado()).toEqual(antesDisso);
    });

    it('cada tela do roteiro recebe o que a porta devolve de verdade', async () => {
      await gravarRespostas(banco, { pedir, pedirAMinha, sessaoDe }, zap, PIN);
    });
  });
});
