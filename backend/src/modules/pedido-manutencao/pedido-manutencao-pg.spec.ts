// OS PEDIDOS DE MANUTENÇÃO contra Postgres de verdade: cada pessoa só alcança o pedido da loja em uso, também nas quatro ações; quem cuida é
// alguém da empresa; os 15 dias contam pelo dia da operação; e o pedido que nasce da ficha de um aparelho leva a loja dele. Toda chamada passa
// pela ROTA: a loja sai do `@UnidadeAtual()`, como na API.
import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../../db/schema';
import { pelaRota } from '../../common/pela-rota.teste-spec';
import { PedidoManutencaoController } from './pedido-manutencao.controller';
import { PedidoManutencaoService } from './pedido-manutencao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pedido-manutencao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const SO_O_RELOGIO: any[] = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'];
/** A resposta de um pedido que a pessoa não alcança: não diz que ele existe em outra loja. */
const NAO_ACHEI = { status: 404, message: 'Pedido de manutenção não encontrado.' };

async function recusa(pedido: Promise<unknown>): Promise<any> {
  const respondeu = await pedido.catch((e) => {
    if (e instanceof HttpException) return { recusou: { status: e.getStatus(), ...(e.getResponse() as any) } };
    throw e;
  });
  if (!(respondeu as any)?.recusou) throw new Error(`era para recusar, e respondeu ${JSON.stringify(respondeu)?.slice(0, 200)}`);
  return (respondeu as any).recusou;
}

descrever('os pedidos de manutenção (Postgres)', () => {
  let pool: Pool;
  let ctl: PedidoManutencaoController;
  const avisos: any[] = [];
  const trilha: any[] = [];
  const empresas: string[] = [];
  const q = async (texto: string, params: unknown[] = []): Promise<any[]> => (await pool.query(texto, params)).rows;
  const idDe = async (texto: string, params: unknown[] = []): Promise<string> => (await q(texto, params))[0].id;

  beforeAll(() => {
    pool = new Pool({ connectionString: URL_PG, max: 2 });
    const servico = new PedidoManutencaoService(
      drizzle(pool, { schema }) as any,
      { emit: (_: string, a: any) => avisos.push(a) } as any,
      { registrar: async (e: any) => void trilha.push(e) } as any,
    );
    ctl = new PedidoManutencaoController(servico);
  });
  beforeEach(() => {
    avisos.length = 0;
    trilha.length = 0;
  });
  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    for (const t of empresas) {
      for (const tabela of ['pedido_manutencao', 'aparelho', 'colaborador', 'unidade']) await q(`delete from ${tabela} where tenant_id = $1`, [t]);
      await q(`delete from empresa where id = $1`, [t]);
    }
    await pool?.end();
  });

  /** Uma rede de duas lojas, com uma gerente em cada uma e o presidente. */
  async function rede() {
    const t = await idDe(`insert into empresa (nome) values ('Rede de teste dos pedidos de manutenção') returning id`);
    empresas.push(t);
    const loja = (nome: string) => idDe(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, nome]);
    const [centro, norte] = [await loja('Loja Centro'), await loja('Loja Norte')];
    const pessoa = async (nome: string, categoria: string, daLoja: string | null) => {
      const colaboradorId = await idDe(`insert into colaborador (tenant_id, unidade_id, nome, status) values ($1, $2, $3, 'ativo') returning id`, [t, daLoja, nome]);
      const user = { tenantId: t, colaboradorId, categoria, unidadeId: daLoja, permissoes: { manutencao: true } };
      /** `olhando` = a loja do seletor do alto (só o presidente troca). */
      const pedir = (metodo: string, req: any = {}, olhando?: string) =>
        pelaRota(ctl, metodo, { user, headers: olhando ? { 'x-unidade-id': olhando } : {}, ...req });
      return {
        id: colaboradorId,
        abrir: (body: any, olhando?: string) => pedir('criar', { body }, olhando),
        lista: async (olhando?: string): Promise<string[]> => (await pedir('listar', {}, olhando)).map((p: any) => p.id).sort(),
        delegar: (id: string, responsavelId: any, olhando?: string) => pedir('delegar', { params: { id }, body: { responsavelId } }, olhando),
        passar: (id: string, body: any, olhando?: string) => pedir('status', { params: { id }, body }, olhando),
        decidir: (id: string, decisao: string, olhando?: string) => pedir('decisao', { params: { id }, body: { decisao } }, olhando),
        excluir: (id: string, motivo: string, olhando?: string) => pedir('excluir', { params: { id }, body: { motivo } }, olhando),
      };
    };
    return {
      t,
      centro,
      norte,
      pessoa,
      marina: await pessoa('Marina Lopes', 'gerente', centro),
      paulo: await pessoa('Paulo Reis', 'gerente', norte),
      ana: await pessoa('Ana Prado', 'presidente', null),
    };
  }
  const gravado = async (id: string) => (await q(`select status, responsavel_id, decisao_15d, motivo, deleted_at, updated_at::text as mudado from pedido_manutencao where id = $1`, [id]))[0];

  describe('cada um só alcança o pedido da loja dele', () => {
    /** As quatro ações que mudam um pedido, com um corpo que valeria. */
    const asQuatro = (p: any, pedido: string, responsavel: string, olhando?: string): [string, () => Promise<any>][] => [
      ['delegar', () => p.delegar(pedido, responsavel, olhando)],
      ['mudar a situação', () => p.passar(pedido, { status: 'cancelado', motivo: 'não precisa' }, olhando)],
      ['responder aos 15 dias', () => p.decidir(pedido, 'concluir', olhando)],
      ['excluir', () => p.excluir(pedido, 'aberto por engano', olhando)],
    ];

    it('a gerente de uma loja não vê nem muda o pedido da outra: a resposta é a do pedido que não existe, e nada é gravado', async () => {
      const { marina, paulo, ana, centro } = await rede();
      const doNorte = await paulo.abrir({ titulo: 'Coifa sem puxar' });
      const antes = await gravado(doNorte.id);
      trilha.length = 0;
      expect(await marina.lista()).toEqual([]);
      for (const [acao, fazer] of asQuatro(marina, doNorte.id, marina.id)) expect({ acao, ...(await recusa(fazer())) }).toMatchObject({ acao, ...NAO_ACHEI });
      expect(await gravado(doNorte.id)).toEqual(antes);
      // O presidente olhando a Loja Centro também não: ele escolheu outra loja.
      for (const [acao, fazer] of asQuatro(ana, doNorte.id, marina.id, centro)) expect({ acao, ...(await recusa(fazer())) }).toMatchObject({ acao, ...NAO_ACHEI });
      expect(await gravado(doNorte.id)).toEqual(antes);
      expect(trilha).toEqual([]);
    });

    it('a gerente cuida dos pedidos da loja dela, e o presidente dos de todas', async () => {
      const { marina, paulo, ana, norte } = await rede();
      const daMarina = await marina.abrir({ titulo: 'Freezer da batata não gela' });
      const doPaulo = await paulo.abrir({ titulo: 'Coifa sem puxar' });
      expect(await marina.lista()).toEqual([daMarina.id]);
      expect(await ana.lista()).toEqual([daMarina.id, doPaulo.id].sort());
      expect(await ana.lista(norte)).toEqual([doPaulo.id]);

      expect(await marina.delegar(daMarina.id, marina.id)).toMatchObject({ status: 'em_andamento', responsavelId: marina.id });
      expect(await marina.passar(daMarina.id, { status: 'concluido' })).toMatchObject({ status: 'concluido', resolvidoPorId: marina.id });
      expect(await ana.decidir(doPaulo.id, 'manter')).toMatchObject({ decisao15d: 'manter', status: 'aberto' });
      await ana.excluir(doPaulo.id, 'aberto em dobro', norte);
      expect(await gravado(doPaulo.id)).toMatchObject({ motivo: 'aberto em dobro', deleted_at: expect.anything() });
      expect(trilha.map((e) => [e.acao, e.atorId, e.atorPerfil])).toEqual([
        ['abriu_manutencao', marina.id, 'execucao'],
        ['abriu_manutencao', paulo.id, 'execucao'],
        ['delegou_manutencao', marina.id, 'gerente'],
        ['status_manutencao', marina.id, 'gerente'],
        ['excluiu_manutencao', ana.id, 'presidente'],
      ]);
    });

    it('outra empresa não alcança nada, nem com o id certo; e id que não é id responde igual', async () => {
      const [minha, outra] = [await rede(), await rede()];
      const pedido = await minha.marina.abrir({ titulo: 'Chapa sem acender' });
      const antes = await gravado(pedido.id);
      for (const alvo of [pedido.id, 'qualquer', '', randomUUID()])
        for (const [acao, fazer] of asQuatro(outra.ana, alvo, outra.marina.id)) expect({ alvo, acao, ...(await recusa(fazer())) }).toMatchObject(NAO_ACHEI);
      expect(await gravado(pedido.id)).toEqual(antes);
    });

    it('o pedido excluído não volta a ser mudado por quem ainda estava com a tela aberta', async () => {
      const { marina } = await rede();
      const pedido = await marina.abrir({ titulo: 'Fritadeira vazando' });
      await marina.excluir(pedido.id, 'aberto em dobro');
      const antes = await gravado(pedido.id);
      for (const [acao, fazer] of asQuatro(marina, pedido.id, marina.id)) expect({ acao, ...(await recusa(fazer())) }).toMatchObject({ acao, ...NAO_ACHEI });
      expect(await gravado(pedido.id)).toEqual(antes);
    });
  });

  it('quem cuida do pedido é alguém da empresa: outro id, vazio ou de quem já saiu do cadastro é recusado, e o pedido fica como estava', async () => {
    const [minha, outra] = [await rede(), await rede()];
    const pedido = await minha.marina.abrir({ titulo: 'Forno apagando' });
    const saiu = await minha.pessoa('Rui Teles', 'execucao', minha.centro);
    await q(`update colaborador set deleted_at = now() where id = $1`, [saiu.id]);
    const antes = await gravado(pedido.id);
    for (const responsavel of [outra.marina.id, saiu.id, randomUUID(), 'qualquer', '', undefined, null])
      expect({ responsavel, ...(await recusa(minha.marina.delegar(pedido.id, responsavel))) }).toMatchObject({ responsavel, status: 400, code: 'RESPONSAVEL_INVALIDO' });
    expect(await gravado(pedido.id)).toEqual(antes);
    // Quem é de outra loja da mesma rede pode cuidar: a rede manda gente de uma loja à outra.
    expect(await minha.marina.delegar(pedido.id, minha.paulo.id)).toMatchObject({ responsavelId: minha.paulo.id });
  });

  it('os 15 dias contam do dia da operação: às 21h30 o UTC já virou, e a loja não', async () => {
    const { marina } = await rede();
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: new Date('2027-01-20T00:30:00Z') }); // 21h30 de 19/01
    const pedido = await marina.abrir({ titulo: 'Geladeira 2 não fecha' });
    expect(pedido.prazo15d).toBe('2027-02-03');
  });

  describe('o conserto de um aparelho do cadastro', () => {
    const aparelho = (t: string, loja: string, nome: string) =>
      idDe(`insert into aparelho (id, tenant_id, unidade_id, nome, tipo) values ($1, $2, $3, $4, 'gelo') returning id`, [randomUUID(), t, loja, nome]);

    it('leva a loja e o nome dele, também quando o presidente olha todas as lojas', async () => {
      const { t, norte, paulo, ana } = await rede();
      const freezer = await aparelho(t, norte, 'Freezer da batata');
      const pedido = await ana.abrir({ titulo: 'Freezer da batata não liga', aparelhoId: freezer });
      expect(pedido).toMatchObject({ aparelhoId: freezer, equipamentoRef: 'Freezer da batata', unidadeId: norte });
      expect(await paulo.lista()).toEqual([pedido.id]);
      expect(avisos.map((a) => [a.unidadeId, a.detalhe, a.tipo])).toEqual([[norte, 'Freezer da batata não liga', 'gestao']]);
    });

    it('o aparelho de outra loja, de outra empresa ou que saiu do cadastro não entra no pedido', async () => {
      const [minha, outra] = [await rede(), await rede()];
      const foraDeUso = await aparelho(minha.t, minha.centro, 'Freezer antigo');
      await q(`update aparelho set deleted_at = now() where id = $1`, [foraDeUso]);
      const alheios = [await aparelho(minha.t, minha.norte, 'Freezer do norte'), await aparelho(outra.t, outra.centro, 'Freezer de fora'), foraDeUso, 'qualquer'];
      for (const aparelhoId of alheios)
        expect({ aparelhoId, ...(await recusa(minha.marina.abrir({ titulo: 'Não gela', aparelhoId }))) }).toMatchObject({ aparelhoId, status: 404, code: 'APARELHO_NAO_ENCONTRADO' });
      expect(await minha.marina.lista()).toEqual([]);
      expect(avisos).toEqual([]);
    });

    it('a loja que veio no corpo é uma da empresa', async () => {
      const [minha, outra] = [await rede(), await rede()];
      expect(await recusa(minha.ana.abrir({ titulo: 'Coifa', unidadeId: outra.centro }))).toMatchObject({ status: 404, code: 'LOJA_NAO_ENCONTRADA' });
      expect(await minha.ana.abrir({ titulo: 'Coifa', unidadeId: minha.norte })).toMatchObject({ unidadeId: minha.norte });
    });
  });

  it('o mesmo toque duas vezes abre um pedido só, com um aviso só; o mesmo id com outro texto não passa por repetição', async () => {
    const { marina } = await rede();
    const id = randomUUID();
    const dados = { id, titulo: 'Fritadeira vazando', prioridade: 'alta' };
    const [um, dois] = await Promise.all([marina.abrir(dados), marina.abrir(dados)]);
    expect([um.id, dois.id]).toEqual([id, id]);
    expect(await marina.lista()).toEqual([id]);
    expect(avisos).toHaveLength(1);
    expect(trilha.map((e) => e.acao)).toEqual(['abriu_manutencao']);
    expect(await recusa(marina.abrir({ ...dados, titulo: 'Outra coisa' }))).toMatchObject({ status: 409, code: 'PEDIDO_JA_ABERTO' });
    expect(await recusa(marina.abrir({ ...dados, id: 'nao-e-id' }))).toMatchObject({ status: 400 });
    expect(await marina.lista()).toEqual([id]);
  });
});
