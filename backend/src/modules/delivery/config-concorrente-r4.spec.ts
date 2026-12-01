import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { DeliveryService } from './delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria da Impressão, rodada 4 (30/11/2026) — a configuração do delivery gravada por duas telas ao mesmo tempo, contra o
// Postgres real (o CI divide o banco: tudo filtrado pelas empresas deste arquivo).
//  • IMP-R4-02: dois assistentes "Novo PC com impressora" acrescentam impressoras ao delivery ao mesmo tempo (a regra vazia na
//    leitura dos dois) — só uma ficava.
//  • IMP-R4-10: o rodapé "Volte sempre!" salvo numa tela e o cabeçalho "Loja Penha" salvo na outra — ficava "Loja Penha" com o
//    rodapé ANTIGO "Obrigado!".

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('config-concorrente-r4.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('configuração do delivery gravada ao mesmo tempo (IMP-R4-02, IMP-R4-10)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(db, vendas, producao, beneficio(), beneficio(), eventos, { flashPedidos: () => undefined } as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['delivery_config', 'equipamento', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  async function loja() {
    const t = await um(`insert into empresa (nome) values ('teste config concorrente r4') returning id`);
    empresas.push(t);
    const u = await um(`insert into unidade (tenant_id, nome) values ($1, 'Loja Penha') returning id`, [t]);
    const impressora = (nome: string) =>
      um(
        `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, conexao, dispositivo, faz_cupom)
         values ($1, $2, 'impressora', $3, $4, 'local', $3, true) returning id`,
        [t, u, nome, `tok-${randomUUID()}`],
      );
    return { t, u, a: await impressora('PC A'), b: await impressora('PC B'), c: await impressora('Caixa'), d: await impressora('PC D') };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;

  /** A 1ª gravação LÊ a configuração; antes de ela gravar, a 2ª grava e confirma (a leitura da 1ª fica velha). */
  async function cruzar(l: Loja, unidade: string | null, primeiro: any, segundo: any) {
    const real = (delivery as any).configRaw.bind(delivery);
    let vez = 0;
    (delivery as any).configRaw = async (...a: any[]) => {
      const lida = await real(...a);
      if (vez++ === 0) {
        (delivery as any).configRaw = real;
        await delivery.setConfig(l.t, unidade, segundo);
      }
      return lida;
    };
    try {
      await delivery.setConfig(l.t, unidade, primeiro);
    } finally {
      (delivery as any).configRaw = real;
    }
  }
  const linha = async (l: Loja, unidade: string | null) =>
    (
      await q(
        `select cupom_layout as layout, impressao_regras as regras, auto_aceitar from delivery_config
          where tenant_id = $1 and unidade_id is not distinct from $2::uuid`,
        [l.t, unidade],
      )
    )[0];

  it('IMP-R4-02: dois assistentes acrescentam ao delivery ao mesmo tempo — ficam as duas, e a que já estava guarda as vias', async () => {
    const l = await loja();
    // A regra vigente: o caixa com 2 vias.
    await delivery.setConfig(l.t, null, { impressaoRegras: { delivery: { impressoras: [{ id: l.c, vias: 2 }] } } });
    await cruzar(l, null, { impressaoAcrescentar: { delivery: [l.a] } }, { impressaoAcrescentar: { delivery: [l.b] } });
    const r = (await linha(l, null)).regras;
    expect(r.delivery.impressoras).toEqual([
      { id: l.c, vias: 2 },
      { id: l.b, vias: 1 },
      { id: l.a, vias: 1 },
    ]);
    // Acrescentar a que já está não muda as vias dela nem a repete.
    await delivery.setConfig(l.t, null, { impressaoAcrescentar: { delivery: [l.c] } });
    expect((await linha(l, null)).regras.delivery.impressoras[0]).toEqual({ id: l.c, vias: 2 });
    expect((await linha(l, null)).regras.delivery.impressoras).toHaveLength(3);
  });

  it('IMP-R4-02: com a regra VAZIA na leitura dos dois (a linha ainda não existe) e na loja que herda da rede', async () => {
    const l = await loja();
    // Sem linha nenhuma: as duas criações juntas.
    await cruzar(l, null, { impressaoAcrescentar: { delivery: [l.a] } }, { impressaoAcrescentar: { delivery: [l.b] } });
    expect((await linha(l, null)).regras.delivery.impressoras.map((x: any) => x.id).sort()).toEqual([l.a, l.b].sort());
    // A loja herda da rede: a linha DELA nasce de um, o outro acrescenta sobre ela (a rede não muda).
    await cruzar(l, l.u, { impressaoAcrescentar: { delivery: [l.c] } }, { impressaoAcrescentar: { delivery: [l.d] } });
    expect((await linha(l, l.u)).regras.delivery.impressoras.map((x: any) => x.id).sort()).toEqual([l.a, l.b, l.c, l.d].sort());
    expect((await linha(l, null)).regras.delivery.impressoras.map((x: any) => x.id).sort()).toEqual([l.a, l.b].sort());
  });

  it('IMP-R4-02: cinco assistentes em paralelo de verdade — as cinco ficam', async () => {
    const l = await loja();
    const extras = await Promise.all([1, 2].map((i) => um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, conexao, dispositivo, faz_cupom)
       values ($1, $2, 'impressora', $3, $4, 'local', $3, true) returning id`,
      [l.t, l.u, `Extra ${i}`, `tok-${randomUUID()}`],
    )));
    const ids = [l.a, l.b, l.c, ...extras];
    await Promise.all(ids.map((id) => delivery.setConfig(l.t, l.u, { impressaoAcrescentar: { delivery: [id] } })));
    expect((await linha(l, l.u)).regras.delivery.impressoras.map((x: any) => x.id).sort()).toEqual([...ids].sort());
  });

  it('IMP-R4-02: retirada ganha a lista própria; balcão sem regra nasce com o PDV; a edição manual continua substituindo; recusas', async () => {
    const l = await loja();
    await delivery.setConfig(l.t, null, { impressaoRegras: { retirada: { mesmasDoDelivery: true, impressoras: [] } } });
    await delivery.setConfig(l.t, null, { impressaoAcrescentar: { retirada: [l.a], balcao: [l.b] } });
    let r = (await linha(l, null)).regras;
    expect(r.retirada).toEqual({ mesmasDoDelivery: false, impressoras: [{ id: l.a, vias: 1 }] });
    expect(r.balcao).toEqual({ pdv: true, pdvVias: 1, impressoras: [{ id: l.b, vias: 1 }] });
    // A edição da lista (Onde cada documento sai) substitui o documento.
    await delivery.setConfig(l.t, null, { impressaoRegras: { balcao: { pdv: false, pdvVias: 1, impressoras: [{ id: l.c, vias: 3 }] } } });
    r = (await linha(l, null)).regras;
    expect(r.balcao).toEqual({ pdv: false, pdvVias: 1, impressoras: [{ id: l.c, vias: 3 }] });
    // Recusas antes de gravar: impressora de outra empresa, id inválido, documento desconhecido.
    const outra = await loja();
    await expect(delivery.setConfig(l.t, null, { impressaoAcrescentar: { delivery: [outra.a] } })).rejects.toThrow('Impressora não encontrada');
    await expect(delivery.setConfig(l.t, null, { impressaoAcrescentar: { delivery: ['xyz'] } })).rejects.toThrow('inválidas');
    await expect(delivery.setConfig(l.t, null, { impressaoAcrescentar: { cozinha: [l.a] } })).rejects.toThrow('inválidas');
    expect((await linha(l, null)).regras.delivery).toBeUndefined();
  });

  it('IMP-R4-10: o rodapé salvo numa tela e o cabeçalho na outra ao mesmo tempo ficam os dois (linha já existente)', async () => {
    const l = await loja();
    await delivery.setConfig(l.t, null, { cupomLayout: { cabecalho: 'Loja', rodape: 'Obrigado!' } });
    // O cabeçalho lê (rodapé "Obrigado!"); antes de ele gravar, o rodapé "Volte sempre!" grava e confirma.
    await cruzar(l, null, { cupomLayout: { cabecalho: 'Loja Penha' } }, { cupomLayout: { rodape: 'Volte sempre!' } });
    expect((await linha(l, null)).layout).toEqual({ cabecalho: 'Loja Penha', rodape: 'Volte sempre!' });
  });

  it('IMP-R4-10: o mesmo quando a linha da LOJA acaba de ser criada (herdando da rede) — e os outros campos também ficam', async () => {
    const l = await loja();
    await delivery.setConfig(l.t, null, { cupomLayout: { cabecalho: 'Rede', rodape: 'Obrigado!' } });
    await cruzar(l, l.u, { cupomLayout: { cabecalho: 'Loja Penha' } }, { cupomLayout: { rodape: 'Volte sempre!' }, autoAceitar: true });
    const lojaLinha = await linha(l, l.u);
    expect(lojaLinha.layout).toEqual({ cabecalho: 'Loja Penha', rodape: 'Volte sempre!' });
    expect(lojaLinha.auto_aceitar).toBe(true); // o campo que só a outra tela mandou não volta ao valor lido antes
    expect((await linha(l, null)).layout).toEqual({ cabecalho: 'Rede', rodape: 'Obrigado!' }); // a rede não muda
    // Em paralelo de verdade, várias chaves distintas.
    await Promise.all([
      delivery.setConfig(l.t, l.u, { cupomLayout: { cabecalho: 'Penha 2' } }),
      delivery.setConfig(l.t, l.u, { cupomLayout: { rodape: 'Até logo' } }),
      delivery.setConfig(l.t, l.u, { cupomLayout: { mostrarValoresItem: false } }),
    ]);
    expect((await linha(l, l.u)).layout).toEqual({ cabecalho: 'Penha 2', rodape: 'Até logo', mostrarValoresItem: false });
  });
});
