import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';
import { EquipamentoService } from '../equipamento/equipamento.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VIA DE PRODUÇÃO SÓ EM IMPRESSORA DE PRODUÇÃO (pedido do dono, 24/12/2026: "via de produção nao pode ser reimpressa em via de
// caixa, impressora que imprime via de caixa nao recebe via de produção"), no servidor da loja e contra o Postgres real (o banco com
// todas as migrations, como o CI; cada empresa é própria deste arquivo). A impressora sem "Faz produção" (a do caixa) não recebe a
// via de produção por nenhuma porta: o produto direcionado a ela (o roteamento da venda), o destino do KDS (ao gravar e na ficha do
// "pronto") e a reimpressão. A loja sem nenhuma impressora de produção continua imprimindo na que tem — nunca fica sem papel. A via
// completa do modelo de produção está no `via-completa.spec.ts`.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('producao-na-impressora-de-producao-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('a via de produção só em impressora de produção (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ProducaoPedidoService;
  let equip: EquipamentoService;
  const antes = process.env.EDGE_MODE;
  const empresas: string[] = [];
  const ATOR = { id: randomUUID(), perfil: 'gerente' };
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  let senhaSeq = 700;
  const MOTIVO = 'A Caixa delivery não faz produção (é de caixa) e não recebe a via de produção. Escolha uma impressora de produção da loja.';

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true'; // o servidor da loja: a via vai para a fila local (`impressao_job`)
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
    svc = new ProducaoPedidoService(db, { registrar: async () => undefined } as any, { emit: () => true } as any);
    equip = new EquipamentoService(db, { registrar: async () => undefined } as any);
  });
  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    if (empresas.length) {
      await q(`update equipamento set proximo_kds_id = null, impressora_destino_id = null where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      for (const t of ['impressao_job', 'producao_pedido_item', 'producao_pedido', 'comanda', 'produto_destino_producao', 'produto', 'equipamento', 'setor', 'unidade'])
        await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  // A loja do caso do dono: a "Caixa delivery" (cupom, sem "Faz produção"), a "Cozinha" (produção, do setor Chapa e atendendo-o)
  // e o "Despacho" (produção, a padrão da loja). A do caixa é a mais antiga do setor da Chapa: a ordem do setor não pode levá-la.
  async function loja() {
    const t = await um(`insert into empresa (nome) values ('teste producao so na de producao') returning id`);
    empresas.push(t);
    const u = await um(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [t]);
    const chapa = await um(`insert into setor (tenant_id, unidade_id, nome) values ($1,$2,'Chapa') returning id`, [t, u]);
    const impressora = (nome: string, cols: string, vals: any[]) =>
      um(
        `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, conexao, host, porta, ${cols})
         values ($1,$2,'impressora',$3,$4,true,'rede',$5,9100${vals.map((_, i) => `,$${i + 6}`).join('')}) returning id`,
        [t, u, nome, 'tok-' + randomUUID(), '10.0.0.' + Math.floor(Math.random() * 200 + 10), ...vals],
      );
    const caixa = await impressora('Caixa delivery', 'faz_cupom, setor_id', [true, chapa]);
    await q(`update equipamento set created_at = now() - interval '1 day' where id = $1`, [caixa]);
    const cozinha = await impressora('Cozinha', 'faz_producao, setor_id, setores_atendidos', [true, chapa, JSON.stringify([chapa])]);
    const despacho = await impressora('Despacho', 'faz_producao, padrao', [true, true]);
    return { t, u, chapa, caixa, cozinha, despacho };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  const semProducao = (l: Loja) => q(`update equipamento set faz_producao = false where id = any($1::uuid[])`, [[l.cozinha, l.despacho]]);

  it('o produto direcionado à impressora do caixa: a via de produção vai para a do setor ou para a padrão, nunca para a do caixa', async () => {
    const l = await loja();
    const produto = async (nome: string, setor: string | null) => {
      const id = await um(`insert into produto (tenant_id, nome, vai_para_producao, setor_producao_id) values ($1,$2,true,$3) returning id`, [l.t, nome, setor]);
      await q(`insert into produto_destino_producao (tenant_id, produto_id, equipamento_id) values ($1,$2,$3)`, [l.t, id, l.caixa]);
      const [p] = await db.select().from(schema.produto).where(eq(schema.produto.id, id));
      return p;
    };
    const vender = async (p: any) => {
      const cmd = await um(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',7,'B') returning id`, [l.t, l.u]);
      await db.transaction((tx: any) =>
        svc.criarPedidos(tx, { tenantId: l.t, unidadeId: l.u, comandaId: cmd, origem: 'balcao', senha: 7, senhaPrefixo: 'B' }, [
          { produto: p, descricao: p.nome, quantidade: 1, opcaoIds: [] } as any,
        ]),
      );
      return (await q(`select equipamento_id as eq from impressao_job where comanda_id = $1 and via = 'producao' order by 1`, [cmd])).map((j: any) => j.eq);
    };
    // Antes, o caixa recebia a via de produção: com o setor, junto com a Cozinha; sem o setor, só ele.
    expect(await vender(await produto('Burger Fictício', l.chapa))).toEqual([l.cozinha]); // a que atende o setor
    expect(await vender(await produto('Batata Fictícia', null))).toEqual([l.despacho]); // a padrão de produção
    // A loja sem nenhuma impressora de produção: o produto direcionado ao caixa sai nele, como sempre.
    await semProducao(l);
    expect(await vender(await produto('Suco Fictício', null))).toEqual([l.caixa]);
  });

  it('o destino do KDS: a impressora do caixa é recusada ao gravar (e no KDS novo); a de produção passa; a loja sem nenhuma de produção escolhe qualquer uma', async () => {
    const l = await loja();
    const kds = await um(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, escopo) values ($1,$2,'kds','KDS despacho',$3,true,'despacho') returning id`, [
      l.t, l.u, 'tok-' + randomUUID(),
    ]);
    const etapa = (impressoraDestinoId: string) => equip.setImpressaoEtapa(l.t, kds, { imprimeAoAvancar: true, imprimeNoStatus: 'pronto', impressoraDestinoId });
    // Antes: gravava, e o "pronto" do despacho mandava a ficha de produção para o caixa.
    await expect(etapa(l.caixa)).rejects.toMatchObject({ status: 400, response: { code: 'IMPRESSORA_NAO_SERVE', message: MOTIVO } });
    expect((await q(`select imprime_ao_avancar as a, impressora_destino_id as d from equipamento where id = $1`, [kds]))[0]).toEqual({ a: false, d: null });
    await expect(etapa(l.despacho)).resolves.toMatchObject({ impressoraDestinoId: l.despacho });
    // O KDS novo já com a impressora do caixa também é recusado.
    await expect(
      equip.criar(l.t, ATOR.id, 'gerente', { tipo: 'kds', nome: 'KDS novo', unidadeId: l.u, imprimeAoAvancar: true, imprimeNoStatus: 'pronto', impressoraDestinoId: l.caixa } as any),
    ).rejects.toMatchObject({ status: 400, response: { code: 'IMPRESSORA_NAO_SERVE', message: MOTIVO } });
    // A loja sem nenhuma impressora de produção: a do caixa é a que ela tem — serve.
    await semProducao(l);
    await expect(etapa(l.caixa)).resolves.toMatchObject({ impressoraDestinoId: l.caixa });
  });

  it('a ficha do "pronto" com a impressora do caixa já escolhida no KDS: vai para a de produção do setor; sem setor, para a padrão', async () => {
    const l = await loja();
    // A loja escolheu a do caixa no KDS antes desta regra (ou tirou o "Faz produção" dela depois de escolhê-la).
    const desp = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, escopo, imprime_ao_avancar, imprime_no_status, impressora_destino_id)
       values ($1,$2,'kds','Despacho',$3,true,'despacho',true,'pronto',$4) returning id`,
      [l.t, l.u, 'tok-' + randomUUID(), l.caixa],
    );
    // E um despacho sem impressora escolhida, cujo setor (Bebidas) só tem a impressora do caixa do bar.
    const desp2 = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, escopo, imprime_ao_avancar, imprime_no_status)
       values ($1,$2,'kds','Despacho 2',$3,true,'despacho',true,'pronto') returning id`,
      [l.t, l.u, 'tok-' + randomUUID()],
    );
    const bebidas = await um(`insert into setor (tenant_id, unidade_id, nome) values ($1,$2,'Bebidas') returning id`, [l.t, l.u]);
    const caixaDoBar = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, conexao, host, porta, faz_cupom, setor_id)
       values ($1,$2,'impressora','Caixa do bar',$3,true,'rede','10.0.0.250',9100,true,$4) returning id`,
      [l.t, l.u, 'tok-' + randomUUID(), bebidas],
    );
    const noDespacho = async (setor: string | null, kds = desp) => {
      const senha = ++senhaSeq;
      const cmd = await um(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',$3,'D') returning id`, [l.t, l.u, senha]);
      const id = await um(
        `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_equipamento_id, destino_tipo, origem, status, senha, senha_prefixo, numero, setor_id)
         values ($1,$2,$3,$4,'kds','delivery','recebido',$5,'D',$5,$6) returning id`,
        [l.t, l.u, cmd, kds, senha, setor],
      );
      await q(`insert into producao_pedido_item (tenant_id, pedido_id, comanda_item_id, descricao, quantidade) values ($1,$2,$3,'Burger Fictício',1)`, [l.t, id, randomUUID()]);
      return cmd;
    };
    const pronto = (cmd: string, kds = desp) => svc.acaoDespacho(l.t, ATOR as any, kds, { comandaId: cmd, acao: 'pronto' }, l.u);
    const fichas = async (cmd: string) => (await q(`select equipamento_id as eq from impressao_job where comanda_id = $1 and via = 'producao'`, [cmd])).map((j: any) => j.eq);
    const comSetor = await noDespacho(l.chapa);
    await expect(pronto(comSetor)).resolves.toMatchObject({ ok: true });
    expect(await fichas(comSetor)).toEqual([l.cozinha]); // a do caixa está no setor e é a mais antiga: não recebe
    const semSetor = await noDespacho(null);
    await expect(pronto(semSetor)).resolves.toMatchObject({ ok: true });
    expect(await fichas(semSetor)).toEqual([l.despacho]); // a padrão de produção (antes: a do caixa)
    const doBar = await noDespacho(bebidas, desp2);
    await expect(pronto(doBar, desp2)).resolves.toMatchObject({ ok: true });
    expect(await fichas(doBar)).toEqual([l.despacho]); // a padrão de produção (antes: a do caixa do bar)
    // A loja sem nenhuma impressora de produção: a ficha sai na do caixa escolhida (e na do setor), como sempre.
    await semProducao(l);
    const so = await noDespacho(null);
    await expect(pronto(so)).resolves.toMatchObject({ ok: true });
    expect(await fichas(so)).toEqual([l.caixa]);
    const soDoBar = await noDespacho(bebidas, desp2);
    await expect(pronto(soDoBar, desp2)).resolves.toMatchObject({ ok: true });
    expect(await fichas(soDoBar)).toEqual([caixaDoBar]);
  });

  it('"Reimprimir" a via de produção na impressora do caixa é recusado (409) e o trabalho fica com erro; o cupom segue nela; a loja sem nenhuma de produção, livre', async () => {
    const l = await loja();
    const comErro = async (via: string, imp: string) =>
      um(
        `insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo, status, tentativas, erro)
         values ($1,$2,$3,$4,$5,'erro',5,'sem resposta') returning id`,
        [l.t, l.u, imp, via, via === 'producao' ? '*** PRODUCAO ***\n1x Burger Fictício' : 'CUPOM DO PEDIDO 12'],
      );
    const linha = async (id: string) => (await q(`select status, equipamento_id as eq from impressao_job where id = $1`, [id]))[0];
    // "Imprimir em…" a do caixa: 409 com o motivo; o trabalho segue com erro, na impressora de antes. Antes: ia para o caixa.
    const naCozinha = await comErro('producao', l.cozinha);
    await expect(svc.reimprimir(l.t, naCozinha, l.caixa, l.u)).rejects.toMatchObject({ status: 409, response: { code: 'IMPRESSORA_NAO_SERVE', message: MOTIVO } });
    expect(await linha(naCozinha)).toEqual({ status: 'erro', eq: l.cozinha });
    await expect(svc.reimprimir(l.t, naCozinha, l.despacho, l.u)).resolves.toMatchObject({ ok: true });
    expect(await linha(naCozinha)).toEqual({ status: 'pendente', eq: l.despacho });
    // A via que saiu no caixa antes de a loja tirar o "Faz produção" dele: "a mesma impressora" também é recusada.
    const noCaixa = await comErro('producao', l.caixa);
    await expect(svc.reimprimir(l.t, noCaixa, null, l.u)).rejects.toMatchObject({ status: 409, response: { code: 'IMPRESSORA_NAO_SERVE', message: MOTIVO } });
    expect(await linha(noCaixa)).toEqual({ status: 'erro', eq: l.caixa });
    await expect(svc.reimprimir(l.t, noCaixa, l.cozinha, l.u)).resolves.toMatchObject({ ok: true });
    expect(await linha(noCaixa)).toEqual({ status: 'pendente', eq: l.cozinha });
    // O cupom (a via do caixa) continua saindo na do caixa.
    const cupom = await comErro('cliente', l.caixa);
    await expect(svc.reimprimir(l.t, cupom, null, l.u)).resolves.toMatchObject({ ok: true });
    expect(await linha(cupom)).toEqual({ status: 'pendente', eq: l.caixa });
    // A loja sem nenhuma impressora de produção: a via de produção sai na do caixa.
    await semProducao(l);
    const semNenhuma = await comErro('producao', l.cozinha);
    await expect(svc.reimprimir(l.t, semNenhuma, l.caixa, l.u)).resolves.toMatchObject({ ok: true });
    expect(await linha(semNenhuma)).toEqual({ status: 'pendente', eq: l.caixa });
  });
});
