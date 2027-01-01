import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pelaRota } from '../../common/pela-rota.teste-spec';
import { comCaminhoPorEmpresa } from '../../db/drizzle.module';
import { comEmpresaNoBanco, PoolComEmpresa } from '../../db/pool-com-empresa';
import * as schema from '../../db/schema';
import { AGORA, aHistoria, aNoiteDoDesenho, as, avisoDele, bancada, depois, HOJE, PIN, recusado, servicosDo, type Bancada, type Rede } from './entregador-de-fora.semente.teste-spec';
import { EntregadorDeForaController } from './entregador-de-fora.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ENTREGADOR DE FORA COM A SEPARAÇÃO POR EMPRESA LIGADA NO BANCO (mig 615), "Quanto custa" com a história do protótipo e a peça desligada.
(process.env.TEST_PG_URL ? describe : describe.skip)('o entregador de fora: por empresa, quanto custa e desligado', () => {
  jest.setTimeout(240_000);
  let b: Bancada;
  let daEmpresa: PoolComEmpresa;
  let comEla: ReturnType<typeof servicosDo>;
  let r: Rede;
  let outra: Rede;
  let p: Awaited<ReturnType<typeof aNoiteDoDesenho>>['p'];

  beforeAll(async () => {
    b = await bancada('empresa');
    daEmpresa = new PoolComEmpresa({ connectionString: b.banco.url, max: 6, application_name: b.nome });
    // Como no ar: o pedido com empresa vai pelo banco dela; a rotina, sem empresa, pela conexão de sempre.
    comEla = servicosDo(comCaminhoPorEmpresa(b.db, drizzle(daEmpresa, { schema }) as any));
    ({ r, p } = await aNoiteDoDesenho(b));
    outra = await b.rede();
    await aHistoria(r);
  }, 400_000);
  afterAll(async () => {
    await daEmpresa?.end();
    await b?.fechar();
  }, 60_000);

  describe('a separação por empresa', () => {
    it('cada tabela daqui tem a regra da empresa, e o caminho com ela está mesmo ligado', async () => {
      const tabelas = ['ajuste', 'corrida', 'corrida_pedido', 'evento', 'pin', 'preco', 'recado', 'servico'].map((x) => `entrega_fora_${x}`);
      const regras = await b.q(`select tablename from pg_policies where schemaname = 'public' and tablename = any($1) and 'regem_rls' = any(roles) group by 1 order by 1`, [tabelas]);
      expect(regras.map((x) => x.tablename)).toEqual(tabelas);
      const quantas = (t: string) => comEmpresaNoBanco(t, async () => (await daEmpresa.query('select count(*)::int as n, current_user::text as papel from entrega_fora_corrida')).rows[0]);
      expect([await quantas(r.t), await quantas(outra.t)]).toEqual([{ n: 41, papel: 'regem_rls' }, { n: 0, papel: 'regem_rls' }]);
    });

    it('a lista, as corridas, quanto custa e os ajustes são os mesmos', async () => {
      const ler = async (s: typeof comEla) => ({
        lista: await s.lista.ver(r.presidente, null, AGORA), doGerente: await s.lista.ver(r.gerente, r.lojas.n, AGORA), corridas: await s.corridas.lista(r.presidente, null, { dias: '90' }, AGORA),
        quanto: await s.quanto.ver(r.presidente, null, {}, AGORA), ajustes: await s.ajustes.ler(r.presidente, null), frase: await s.pin.pagina(r.presidente),
      });
      const semEla = await ler(b.s);
      expect([semEla.lista.pedidos.length, semEla.corridas.total]).toEqual([6, 41]);
      expect(await comEmpresaNoBanco(r.t, () => ler(comEla))).toEqual(semEla);
    });

    it('o preço, o chamado, o aviso do iFood, o cancelamento e os ajustes gravam pela empresa; a rotina, pela conexão de sempre', async () => {
      await comEmpresaNoBanco(r.t, async () => {
        const { lista } = await comEla.precos.pedir(r.presidente, null, { pedidoId: p['318'] }, AGORA);
        const q = lista.pedidos.find((x) => x.numero === '318')!.ofertas[0];
        const a = await comEla.chamar.chamar(r.presidente, null, { chave: randomUUID(), pedidoId: p['318'], precoId: q.precoId, centavos: q.centavos, pin: PIN }, AGORA);
        expect(a.corrida.situacao).toBe('procurando');
        await comEla.chamar.esperar(r.presidente, null, { pedidoId: p['321'], colaboradorId: r.casa.Rita, avisarCliente: false }, AGORA);
        await comEla.ajustes.salvar(r.presidente, { tetoDia: 10000 });
        await comEla.corridas.cancelar(r.presidente, null, a.corrida.id, { motivoId: 501, porque: 'Outro motivo' }, depois(1));
      });
      const [nova] = await b.q(`select * from entrega_fora_corrida where tenant_id = $1 and dia = $2`, [r.t, HOJE]);
      // O iFood avisa fora de um pedido de pessoa: a leitura dele é de todas as empresas.
      const ig = (await comEla.porta.ligacao(r.t, r.lojas.c))!;
      expect(await comEla.passos.aviso(ig, avisoDele(nova.externo_id, 'CANCELLED', depois(2)), depois(2))).toBe('feito');
      await comEla.rotina.volta(depois(3), r.t);
      expect((await b.s.corridas.lista(r.presidente, null, {}, depois(3))).corridas.find((c) => c.id === nova.id)).toMatchObject({ situacao: 'cancelada', cobranca: 'nada' });
      const lista = await b.s.lista.ver(r.presidente, null, depois(3));
      expect(lista.ajustes.tetoDia).toBe(10000);
      expect(lista.pedidos.find((x) => x.numero === '321')).toMatchObject({ situacao: 'casa', recado: { tipo: 'esperar' } });
    });

    it('pelo Mister: o que se lê, se propõe e se avisa é o mesmo, e o pedido, a espera e o chamado gravam pela empresa', async () => {
      const { r: s, p: dela } = await aNoiteDoDesenho(b);
      await s.corridaFeita('c', HOJE, { centavos: 940, horas: { pediu_em: '19:20', aceitou_em: '19:22', pegou_em: '19:30', entregou_em: '19:45' } });
      const VISTA = { valores: true };
      const ler = async ({ mister, avisa }: Pick<typeof comEla, 'mister' | 'avisa'>) => ({
        // Um de cada vez: a primeira leitura é a que pede os preços.
        agora: await mister.consultar(s.presidente, null, {}, VISTA, AGORA),
        resto: await Promise.all(['corridas', 'custo', 'sozinho'].map((assuntoDoDeFora) => mister.consultar(s.presidente, null, { assuntoDoDeFora }, VISTA, AGORA))),
        doGerente: await mister.consultar(s.gerente, s.lojas.n, {}, { valores: false }, AGORA),
        propostas: [
          await mister.preparar(s.presidente, null, 'fora_chamar', { doDeFora: { pedido: '318' } }, VISTA, AGORA), await mister.preparar(s.presidente, null, 'fora_esperar', { doDeFora: { pedido: '321' } }, VISTA, AGORA),
        ],
        avisos: (await avisa.reler(s.t, AGORA))!.avisos,
        fatos: await avisa.fatosDaFrase(s.t, [{ id: s.lojas.c, nome: 'Loja Centro', fuso: null, sozinha: false }], AGORA),
      });
      const igual = await comEmpresaNoBanco(s.t, () => ler(comEla));
      expect([igual.avisos.length > 0, igual.fatos.map((f) => f.oQue)]).toEqual([true, ['Pedido 318', 'Pedido 321']]);
      expect(await ler(b.s)).toEqual(igual);
      // A leitura dos avisos é de todas as empresas: sai pela conexão de sempre, e cada aviso fica com a empresa dele.
      expect((await comEla.avisa.ler([s.t, outra.t], AGORA))!.empresas.find((e) => e.tenantId === s.t)!.avisos).toEqual(igual.avisos);

      const [chamar, esperar] = igual.propostas.map((x) => {
        if (!('ditado' in x)) throw new Error(JSON.stringify(x));
        return { lojaId: x.lojaId, ditado: x.ditado };
      });
      const chave = randomUUID();
      await comEmpresaNoBanco(s.t, async () => {
        expect(await comEla.mister.fazer(s.presidente, 'fora_chamar', chamar, chave, AGORA)).toMatchObject({ feito: true });
        expect(await comEla.mister.fazer(s.presidente, 'fora_chamar', chamar, chave, AGORA)).toMatchObject({ feito: true, texto: expect.stringContaining('já estava feito') });
        expect(await comEla.mister.fazer(s.presidente, 'fora_esperar', esperar, randomUUID(), AGORA)).toMatchObject({ feito: true });
      });
      expect(await b.q('select tenant_id::text as t, unidade_id::text as loja from entrega_fora_corrida where chave = $1', [chave])).toEqual([{ t: s.t, loja: s.lojas.c }]);
      expect((await b.s.lista.ver(s.presidente, null, AGORA)).pedidos.filter((x) => x.id === dela['318'] || x.id === dela['321']).map((x) => [x.numero, x.situacao, x.recado?.tipo ?? null]).sort()).toEqual([
        ['318', 'chamada', null], ['321', 'casa', 'esperar'],
      ]);
    });

    it('com a empresa errada no banco, nem o id certo lê, pede preço ou chama', async () => {
      b.ele.limpar();
      const antes = await r.corridas();
      await comEmpresaNoBanco(outra.t, async () => {
        for (const feito of [
          comEla.lista.ver(r.presidente, null, AGORA), comEla.precos.pedir(r.presidente, null, { pedidoId: p['318'] }, AGORA), comEla.corridas.lista(r.presidente, null, {}, AGORA),
          comEla.chamar.chamar(r.presidente, null, { chave: randomUUID(), pedidoId: p['318'], precoId: randomUUID(), centavos: 1100, pin: PIN }, AGORA),
          comEla.mister.consultar(r.presidente, null, {}, { valores: true }, AGORA), comEla.mister.preparar(r.presidente, null, 'fora_chamar', { doDeFora: { pedido: '318' } }, { valores: true }, AGORA),
          comEla.mister.fazer(r.presidente, 'fora_esperar', { lojaId: r.lojas.c, ditado: { pedidoId: p['318'], colaboradorId: r.casa.Rita, avisarCliente: false } }, randomUUID(), AGORA),
        ])
          expect(await recusado(feito)).toMatchObject({ status: 404 });
      });
      expect([await r.corridas(), b.ele.chamadas]).toEqual([antes, []]);
    });
  });

  describe('quanto custa', () => {
    it('as 4 semanas do protótipo, até ontem: as corridas, a casa pela regra cadastrada e um a mais', async () => {
      const quanto = await b.s.quanto.ver(r.presidente, null, {}, AGORA);
      expect(quanto).toMatchObject({ semanas: 4, desde: '2027-08-20', valores: true });
      expect(quanto.lojas.map((l) => [l.nome, l.deFora.corridas, l.deFora.medio, l.deFora.taxa, l.daCasa.entregas, l.daCasa.noites, l.daCasa.porEntrega, l.umAMais?.porNoite, l.umAMais?.aPartirDe])).toEqual([
        ['Loja Centro', 35, 1080, 28000, 1190, 58, 892, 5.5, 13], ['Loja Norte', 6, 920, 4200, 540, 30, 933, 0.75, 19],
      ]);
    });

    it('o que já foi pago vale o que foi pago; o dia de trabalho vira às 6h; e a noite de hoje não entra', async () => {
      const s = await b.rede();
      await b.q(`insert into entregador_config (tenant_id, modelo, base_taxa, diaria_centavos, taxa_entrega_centavos) values ($1, 'diaria_taxas', 'fixa', 6000, 600)`, [s.t]);
      const ana = await s.entregador('Ana', 'c');
      const entrega = (em: Date, mais: Record<string, unknown> = {}) =>
        s.pedido({ mais: { status: 'concluido', entregador_id: ana, criado_em: depois(-40, em).toISOString(), entregue_em: em.toISOString(), concluido_em: em.toISOString(), ...mais } });
      // A noite de 16/09 tem uma entrega às 23h e outra às 2h da manhã: uma diária só.
      await entrega(as('23:00', '2027-09-16'));
      await entrega(as('02:00', '2027-09-17'));
      await entrega(as('19:00', '2027-09-17'));
      // A de 15/09 já foi paga: R$ 80,00 por duas entregas.
      const pago = (await b.q(
        `insert into entregador_fechamento (tenant_id, colaborador_id, data_ref, modelo, entregas, diaria_centavos, taxas_centavos, total_centavos) values ($1, $2, '2027-09-15', 'diaria_taxas', 2, 6000, 2000, 8000) returning id`, [s.t, ana],
      ))[0].id;
      for (const hora of ['20:00', '21:00']) await entrega(as(hora, '2027-09-15'), { entregador_fechamento_id: pago });
      await s.corridaFeita('c', '2027-09-16', { centavos: 1200, taxa: 7, horas: { pediu_em: '20:00', aceitou_em: '20:02', pegou_em: '20:10', entregou_em: '20:25' } });
      await s.corridaFeita('c', '2027-09-16', { centavos: 900, taxa: 7, horas: { pediu_em: '20:00', aceitou_em: '20:02', cancelou_em: '20:05' }, mais: { cobranca: 'a_conferir' } });
      await s.corridaFeita('c', '2027-09-17', { centavos: 5000, horas: { pediu_em: '18:00', aceitou_em: '18:02', pegou_em: '18:10', entregou_em: '18:25' } });
      const [loja] = (await b.s.quanto.ver(s.presidente, null, {}, AGORA)).lojas;
      // Da casa: a regra (6000 + 2 × 600) e o que foi pago (8000), por 4 entregas em 2 noites.
      expect(loja).toMatchObject({
        deFora: { corridas: 1, centavos: 1200, taxa: 700, pos: 500, aConferir: 1 }, daCasa: { entregas: 4, noites: 2, pagas: 2, porEntrega: Math.round((6000 + 1200 + 8000) / 4) },
        semanasDeHistoria: 0, basta: false, umAMais: null,
      });
    });

    it('o gerente vê a loja dele; sem os valores, nada; e as semanas só as da tela', async () => {
      expect((await b.s.quanto.ver(r.gerente, r.lojas.n, { semanas: '8' }, AGORA)).lojas.map((l) => l.nome)).toEqual(['Loja Norte']);
      expect(await b.s.quanto.ver(await r.pessoa('Vera', 'gerente', { unidade: r.lojas.n }), r.lojas.n, {}, AGORA)).toEqual({ valores: false, semanas: 4, desde: null, lojas: [] });
      expect(await recusado(b.s.quanto.ver(r.presidente, null, { semanas: '5' }, AGORA))).toMatchObject({ status: 400 });
      expect(await recusado(b.s.quanto.ver(await r.pessoa('Caio', 'supervisao', { unidade: r.lojas.n }), r.lojas.n, {}, AGORA))).toMatchObject({ status: 403 });
    });
  });

  describe('sem a chave', () => {
    const controlador = () => b.s.controlador as EntregadorDeForaController;
    beforeEach(() => {
      b.ele.limpar();
      delete process.env.ENTREGADOR_DE_FORA;
    });
    afterEach(() => {
      process.env.ENTREGADOR_DE_FORA = '1';
    });

    it('toda rota responde que não existe antes de ler o corpo, menos a pergunta "está ligado?"', async () => {
      expect(await pelaRota(controlador(), 'disponivel', { user: r.presidente })).toEqual({ ligado: false, podeChamar: false });
      const rotas = Object.getOwnPropertyNames(EntregadorDeForaController.prototype).filter((x) => !['constructor', 'disponivel'].includes(x));
      expect(rotas).toHaveLength(20);
      // Um corpo errado de propósito, e quem nem poderia pedir: a resposta é a mesma.
      for (const user of [r.presidente, await r.pessoa('Caio', 'supervisao', { unidade: r.lojas.n })])
        for (const rota of rotas)
          expect([rota, await recusado(pelaRota(controlador(), rota as any, { user, body: { lixo: 1 }, query: { lixo: '1' }, params: { id: 'x' } }))]).toEqual([rota, expect.objectContaining({ status: 404, code: 'NAO_EXISTE' })]);
      expect([b.ele.chamadas, b.ela.chamadas]).toEqual([[], []]);
    });

    it('o iFood, a rotina, o aviso e a página do pedido seguem como sem a peça', async () => {
      const [corrida] = await r.corridas();
      const ig = (await b.s.porta.ligacao(r.t, r.lojas.c))!;
      expect(await b.s.passos.aviso(ig, avisoDele(corrida.externo_id, 'CONCLUDED', depois(5)), depois(5))).toBe('nao');
      expect(await b.s.rotina.volta(depois(60), r.t)).toEqual({ refeitas: 0, desistiu: 0 });
      const token = randomUUID().replace(/-/g, '');
      await b.q('update pedido_externo set rastreio_token = $2 where id = $1', [p['209'], token]);
      expect(await b.s.entregador.rastreioPublico(token)).not.toHaveProperty('deFora');
      expect(b.ele.chamadas).toEqual([]);
    });

    it('no servidor da loja também não existe, mesmo com a chave', async () => {
      process.env.ENTREGADOR_DE_FORA = '1';
      process.env.EDGE_MODE = 'true';
      try {
        expect(await recusado(b.s.lista.ver(r.presidente, null, AGORA))).toMatchObject({ status: 404 });
      } finally {
        delete process.env.EDGE_MODE;
      }
    });
  });
});
