import { randomUUID } from 'node:crypto';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { somarDias } from '../../common/data';
import { diaDaSemanaDe } from '../../common/horario-da-data';
import { montarAgenda, type EmpresaDaAgendaDeTeste } from '../agenda-obrigacoes/agenda-pg.teste-spec';
import { aParteDaNuvem } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { lerMigration } from '../contas-a-pagar/contas-pg.teste-spec';
import { ContratosNoCaixaService } from '../contratos-da-loja/contratos-no-caixa.service';
import { CalendarioDaLojaService } from '../perfil-cliente/calendario-da-loja.service';
import { semBanco } from '../perfil-cliente/calendario-regra';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { LeitorService } from '../vencimentos/leitor/leitor.service';
import { BaseDoCaixaService, type DitoAoCaixa } from './base-do-caixa.service';
import { Caixa90DiasController } from './caixa-90-dias.controller';
import { Caixa90DiasRotina } from './caixa-90-dias.rotina';
import { Caixa90DiasService } from './caixa-90-dias.service';
import { CaixaGravacaoService } from './caixa-gravacao.service';
import { CaixaPeloMisterService } from './caixa-pelo-mister.service';
import { AJUSTE_DE_FABRICA, SEMANAS_DA_MEDIA } from './caixa.regras';
import { DEPOIS, FRACO, HOJE, NA_HORA, SALDO, SALDO_EM, TAXAS } from './desenho.teste-spec';
import { PrevisaoGuardadaService } from './previsao-guardada.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS do caixa dos próximos dias com Postgres (não roda sozinho: o jest pega só `.spec.ts`). A montagem é a da agenda de impostos,
// com as tabelas que o caixa lê por cima, no mesmo schema de teste. Tudo aqui é inventado.

/** Só da nuvem: o banco da loja não as tem. A 648 vai duas vezes na prova dela (`migration-do-caixa-pg.spec.ts`), e uma nas outras. */
const DO_CAIXA = [
  '520_banco_conta_identidade.sql', '528_banco_saldo_instante_e_correcao.sql', '532_banco_lancamento_instante.sql', '549_99_repasses_pela_api.sql', '407_taxas_e_margem_por_loja.sql',
  '417_mister_numero_e_entrada.sql', '428_mister_proposta.sql', '433_mister_proposta_link.sql', '619_conciliacao.sql', '470_pulso_eventos_e_clima.sql', '623_pedido_pronto_e_precos.sql',
  '641_manutencao_orcamento_e_luz.sql', '648_caixa_dos_proximos_dias.sql',
];
/** Do banco de teste, que é de todas as specs: saem antes das lojas e dos fornecedores. */
const DE_FORA_DO_SCHEMA = [
  'recebimento_item', 'recebimento', 'compra_item', 'compra_lista', 'pedido_externo', 'sangria_correcao', 'lancamento_caixa', 'tipo_sangria', 'item_estoque', 'horario_especial', 'aparelho',
];
const CHAVES = ['CAIXA_90_DIAS', 'COMPRAS_PRONTAS', 'CONCILIACAO'];
/** Só o relógio é de mentira: os temporizadores do pg e do Node continuam os de verdade. */
const SO_O_RELOGIO: any[] = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'];
/** Sexta, 29/01/2027, 11:40: a hora em que o desenho foi feito. */
export const AGORA = `${HOJE}T11:40:00-03:00`;

export const NADA_DITO: DitoAoCaixa = { ajuste: AJUSTE_DE_FABRICA, digitado: null, combinadas: [] };

type Evento = { dia: string; nome: string; efeito: { variacao: number | null; forca: string } };
/** O calendário de verdade, com os dias fracos que o teste diz: medir o efeito de um Carnaval pede um ano de venda. */
export class CalendarioDeTeste extends CalendarioDaLojaService {
  readonly dias = new Map<string, Evento[]>();
  async listarComEfeito(tenantId: string, unidadeId: string | null, de: string, ate: string): Promise<any[]> {
    return this.dias.get(tenantId) ?? super.listarComEfeito(tenantId, unidadeId, de, ate);
  }
}

export function montarCaixa(nome: string, o: { conexoes?: number } = {}) {
  const daAgenda = montarAgenda(nome, o);
  const { db, q, pool } = daAgenda;
  const calendario = new CalendarioDeTeste(db);
  const contratos = new ContratosNoCaixaService(db, new LeitorService(db, null as any, null as any, null as any));
  const base = new BaseDoCaixaService(db, daAgenda.agenda.base, new VencimentoRegrasService(db), daAgenda.financeiro, daAgenda.leitura, calendario, contratos);
  const guardada = new PrevisaoGuardadaService(db, base);
  const rotina = new Caixa90DiasRotina(guardada);
  /** A porta de verdade: tudo o que a tela pede passa por ela. */
  const servico = new Caixa90DiasService(db, base, guardada, daAgenda.agenda.base, new RelatoriosService(db, {} as any));
  const gravacao = new CaixaGravacaoService(db, base, daAgenda.auditoria);
  const porta = new Caixa90DiasController(servico, gravacao);
  /** A porta da conversa com o Mister: os mesmos serviços. */
  const naConversa = new CaixaPeloMisterService(servico, gravacao);
  const antes = CHAVES.map((k) => [k, process.env[k]] as const);
  const empresas: string[] = [];
  const umId = async (texto: string, params: unknown[]): Promise<string> => (await q(texto, params))[0].id;

  /** Na espera curta quem desiste é a migration, e não a spec vizinha que grava no mesmo banco (ERR-2083). */
  const aplicar = (textos: readonly string[]): Promise<any[]> =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        let r: any;
        for (const [i, texto] of textos.entries()) {
          const comEspera = texto.replace(/^set local lock_timeout = '\d+s';/m, "set local lock_timeout = '300ms';");
          r = await c.query(i === 0 ? comTravaDaEmpresa(comEspera) : comEspera);
        }
        await c.query('commit');
        return (Array.isArray(r) ? r[r.length - 1] : r).rows;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    }, 15, 100);

  const caixa = {
    ...daAgenda,
    calendario, base, guardada, rotina, porta, naConversa,
    /** A migration de novo, no mesmo schema: volta a conferência que ela faz no fim. */
    outraVez: (arquivo: string): Promise<any[]> => aplicar([lerMigration(arquivo)]),

    async subir(): Promise<void> {
      jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: new Date(AGORA) });
      await daAgenda.subir();
      for (const k of CHAVES) process.env[k] = '1';
      // A empresa do desenho não usa a agenda de impostos: quem precisa dela liga no teste (`comAAgenda`).
      delete process.env.AGENDA_OBRIGACOES;
      await aplicar([...DO_CAIXA.map(lerMigration), aParteDaNuvem()]);
      daAgenda.agenda.base.relogio = new Date(AGORA);
    },

    async descer(): Promise<void> {
      for (const [k, v] of antes)
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      if (empresas.length) for (const tabela of DE_FORA_DO_SCHEMA) await q(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await daAgenda.descer();
      jest.useRealTimers();
    },

    async comAAgenda<T>(fazer: () => Promise<T>): Promise<T> {
      process.env.AGENDA_OBRIGACOES = '1';
      try {
        return await fazer();
      } finally {
        delete process.env.AGENDA_OBRIGACOES;
      }
    },

    ler: (e: { t: string }, dito: Partial<DitoAoCaixa> = {}, agora = new Date(AGORA)) => base.ler(e.t, { ...NADA_DITO, ...dito }, agora),

    async empresa(x: { umaLojaSo?: boolean; comecouEm?: string | null } = {}): Promise<EmpresaDaAgendaDeTeste> {
      const e = await daAgenda.empresaDaAgenda({ umaLojaSo: x.umaLojaSo, comecouEm: x.comecouEm ?? null });
      empresas.push(e.t);
      return e;
    },

    /** Vendas fechadas ao meio-dia, em centavos. */
    vendas: (e: { t: string }, loja: string | null, L: readonly { dia: string; forma: string; centavos: number }[], status = 'fechada') =>
      q(
        `insert into comanda (tenant_id, unidade_id, status, total, forma, fechada_em)
         select $1, $2, $3, v.centavos / 100.0, v.forma, (v.dia::date + time '12:00') at time zone 'America/Sao_Paulo' from unnest($4::text[], $5::text[], $6::bigint[]) as v(dia, forma, centavos)`,
        [e.t, loja, status, L.map((v) => v.dia), L.map((v) => v.forma), L.map((v) => v.centavos)],
      ),
    /** Semanas iguais, até ontem: o que se vende em cada dia, de domingo a sábado. */
    semanas(e: { t: string }, loja: string | null, forma: string, porDia: readonly number[], semanas = SEMANAS_DA_MEDIA) {
      const dias = Array.from({ length: 7 * semanas }, (_, i) => somarDias(HOJE, -1 - i));
      return caixa.vendas(e, loja, dias.map((dia) => ({ dia, forma, centavos: porDia[diaDaSemanaDe(dia)] })).filter((v) => v.centavos));
    },
    taxa: (e: { t: string }, loja: string, forma: string, centesimos: number, prazo: number) =>
      q(`insert into taxa_combinada (tenant_id, unidade_id, forma, quem_cobra, taxa_centesimos, prazo_dias, vale_desde) values ($1, $2, $3, 'Maquininha A', $4, $5, '2026-01-01')`, [e.t, loja, forma, centesimos, prazo]),

    /** Os juros do desenho, na semana de 15 a 21/01. São do Regem inteiro: valem para todas as empresas do teste. */
    juros: (taxas: Record<string, number> = TAXAS as Record<string, number>) =>
      q(
        `update bc_juro b set codigo = 'teste', de = '2027-01-15', ate = '2027-01-21', ano_centesimos = v.ano, bancos = 15, lida_em = $3 from unnest($1::text[], $2::int[]) as v(tipo, ano) where v.tipo = b.tipo`,
        [Object.keys(taxas), Object.values(taxas).map((t) => Math.round(t * 10_000)), AGORA],
      ),

    /** O extrato da conta da loja. Sem `linhas`, um centavo em cada dia de banco: o arquivo inteiro, sem pedaço faltando. */
    async extrato(
      e: { t: string }, loja: string,
      x: { saldo?: number | null; em?: string; de?: string; ate?: string; quando?: string; linhas?: readonly { dia: string; centavos: number; tipo?: string; fonte?: string; situacao?: string; descricao?: string }[] } = {},
    ): Promise<string> {
      const [em, de] = [x.em ?? SALDO_EM, x.de ?? somarDias(HOJE, -70)];
      const ate = x.ate ?? em;
      await q(`insert into banco_conta (tenant_id, unidade_id, banco, final) values ($1, $2, '341', '4821') on conflict do nothing`, [e.t, loja]);
      const conta = await umId(`select id::text as id from banco_conta where tenant_id = $1 and unidade_id = $2`, [e.t, loja]);
      const arquivo = await umId(
        `insert into banco_importacao (tenant_id, unidade_id, conta_id, arquivo_hash, periodo_de, periodo_ate, saldo_centavos, saldo_em, criado_em) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id::text as id`,
        [e.t, loja, conta, randomUUID(), de, ate, x.saldo === undefined ? SALDO : x.saldo, em, x.quando ?? `${HOJE}T08:40:00-03:00`],
      );
      const todoDia = Array.from({ length: 400 }, (_, i) => somarDias(de, i)).filter((d) => d <= ate && !semBanco(d)).map((dia) => ({ dia, centavos: 1 }));
      const L: { dia: string; centavos: number; tipo?: string; fonte?: string; situacao?: string; descricao?: string }[] = [...(x.linhas ?? todoDia)];
      await q(
        `insert into banco_lancamento (tenant_id, unidade_id, conta_id, importacao_id, chave, data, valor_centavos, descricao, descricao_hash, fonte, situacao, tipo)
         select $1, $2, $3, $4, v.chave, v.dia::date, v.centavos, v.descricao, 'h', v.fonte, v.situacao, v.tipo
           from unnest($5::text[], $6::text[], $7::bigint[], $8::text[], $9::text[], $10::text[], $11::text[]) as v(chave, dia, centavos, descricao, fonte, situacao, tipo)`,
        [e.t, loja, conta, arquivo, L.map(() => randomUUID()), L.map((l) => l.dia), L.map((l) => l.centavos), L.map((l) => l.descricao ?? 'LANCAMENTO'), L.map((l) => l.fonte ?? 'banco'), L.map((l) => l.situacao ?? 'so_no_banco'),
          L.map((l) => l.tipo ?? null)],
      );
      return arquivo;
    },

    /** Uma conta a pagar. `pagaEm`: já paga, naquele dia. */
    async titulo(
      e: { t: string }, loja: string | null, nome: string, centavos: number, vence: string | null,
      x: { pagaEm?: string; forma?: string; categoria?: string; fornecedorId?: string; recorrencia?: string; origem?: string; origemId?: string } = {},
    ): Promise<string> {
      const id = await umId(
        `insert into titulo_financeiro (tenant_id, unidade_id, tipo, descricao, valor, vencimento, status, categoria, fornecedor_id, recorrencia, origem, origem_id)
         values ($1, $2, 'pagar', $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id::text as id`,
        [e.t, loja, nome, (centavos / 100).toFixed(2), vence, x.pagaEm ? 'pago' : 'aberto', x.categoria ?? null, x.fornecedorId ?? null, x.recorrencia ?? 'nenhuma', x.origem ?? 'manual', x.origemId ?? null],
      );
      if (x.pagaEm)
        await q(`insert into lancamento_caixa (tenant_id, unidade_id, titulo_id, tipo, valor, data, forma) values ($1, $2, $3, 'saida', $4, $5, $6)`, [e.t, loja, id, (centavos / 100).toFixed(2), x.pagaEm, x.forma ?? 'pix']);
      return id;
    },
    /** Uma nota conferida, com a conta que nasce dela. `semConta`: ninguém a lançou, e o valor é o das linhas. */
    async entrega(e: { t: string }, loja: string, fornecedorId: string, dia: string, centavos: number, x: { vence?: string; pagaEm?: string; semConta?: boolean } = {}): Promise<string> {
      const id = await umId(
        `insert into recebimento (tenant_id, unidade_id, fornecedor_id, data, status, conferido_em, vencimento) values ($1, $2, $3, $4, 'conferido', $5, $6) returning id::text as id`,
        [e.t, loja, fornecedorId, dia, `${dia}T12:00:00-03:00`, x.vence ?? null],
      );
      if (x.semConta) {
        const item = await umId(`insert into item_estoque (tenant_id, nome) values ($1, $2) returning id::text as id`, [e.t, `Insumo ${id.slice(0, 8)}`]);
        await q(`insert into recebimento_item (tenant_id, recebimento_id, item_id, qtd_recebida, custo_unitario) values ($1, $2, $3, 2, $4)`, [e.t, id, item, centavos / 200]);
      } else {
        await caixa.titulo(e, loja, `Recebimento ${dia}`, centavos, x.vence ?? null, { categoria: 'fornecedor', fornecedorId, pagaEm: x.pagaEm, origem: 'recebimento', origemId: id });
      }
      return id;
    },
    /** O fornecedor que veio todas as semanas no mesmo dia, até ontem. `prazo`: em quantos dias se paga. */
    async todaSemana(e: EmpresaDaAgendaDeTeste, loja: string, quem: string, diaDaSemana: number, centavos: number, x: { prazo?: number; semanas?: number } = {}): Promise<string> {
      const fornecedorId = await daAgenda.fornecedor(e, { nome: quem });
      for (let d = somarDias(HOJE, -7 * (x.semanas ?? SEMANAS_DA_MEDIA)); d < HOJE; d = somarDias(d, 1)) {
        if (diaDaSemanaDe(d) !== diaDaSemana) continue;
        const paga = somarDias(d, x.prazo ?? 0);
        await caixa.entrega(e, loja, fornecedorId, d, centavos, { ...(x.prazo ? { vence: paga } : {}), ...(paga < HOJE ? { pagaEm: paga } : {}) });
      }
      return fornecedorId;
    },

    /**
     * A empresa do desenho: duas lojas numa conta só do banco, a venda, as compras que se repetem e as contas lançadas dele, com o Carnaval
     * vendendo menos. O dinheiro e o Pix caem na hora; o cartão, no dia de banco seguinte, sem taxa, que o desenho já traz o que sobra.
     */
    async doDesenho(): Promise<EmpresaDaAgendaDeTeste> {
      const e = await caixa.empresa();
      for (const [id, comoSeChama] of [[e.centro, 'Loja Centro'], [e.praia, 'Loja Norte']]) await q(`update unidade set nome = $2 where id = $1`, [id, comoSeChama]);
      for (const loja of [e.centro, e.praia]) {
        await caixa.taxa(e, loja, 'credito', 0, 1);
        await caixa.semanas(e, loja, 'pix', NA_HORA.map((v) => v / 2));
        await caixa.semanas(e, loja, 'credito', DEPOIS.map((v) => v / 2));
      }
      calendario.dias.set(e.t, Object.entries(FRACO).map(([dia, peso]) => ({ dia, nome: 'Carnaval', efeito: { variacao: Math.round((peso - 1) * 100) / 100, forca: 'media' } })));
      await caixa.extrato(e, e.centro);
      await caixa.todaSemana(e, e.centro, 'Carne', 2, 820_000);
      await caixa.todaSemana(e, e.centro, 'Hortifruti', 4, 240_000);
      await caixa.todaSemana(e, e.centro, 'Bebida e mercearia', 4, 450_000, { prazo: 1 });
      for (const [i, mes] of ['2027-02', '2027-03', '2027-04'].entries()) {
        const contas: [string, number, string, string][] = [
          ['Salários', 3_820_000, ['2027-02-05', '2027-03-05', '2027-04-06'][i], e.centro], ['Aluguel da Loja Norte', 697_600, `${mes}-05`, e.praia], ['Retirada dos sócios', 800_000, `${mes}-05`, e.centro],
          ['Internet, sistemas e segurança', 130_000, `${mes}-08`, e.centro], ['Aluguel da Loja Centro', 974_000, `${mes}-10`, e.centro], ['Contador, IPTU e seguro', 305_000, `${mes}-10`, e.centro],
          ['Luz da Loja Norte, água e gás', 700_000, `${mes}-15`, e.praia], ['Luz da Loja Centro', 712_000, `${mes}-18`, e.centro], ['FGTS, INSS e IR', 780_000, `${mes}-20`, e.centro], ['DAS', 890_000, `${mes}-20`, e.centro],
        ];
        for (const [comoSeChama, centavos, vence, loja] of contas) await caixa.titulo(e, loja, comoSeChama, centavos, vence);
      }
      await caixa.titulo(e, e.centro, 'Férias do Bruno', 310_000, '2027-03-22');
      for (const dia of ['2027-02-07', '2027-02-08', '2027-02-09']) await caixa.titulo(e, e.centro, 'Diárias do Carnaval', 120_000, dia);
      return e;
    },
  };
  return caixa;
}
export type CaixaDeTeste = ReturnType<typeof montarCaixa>;
