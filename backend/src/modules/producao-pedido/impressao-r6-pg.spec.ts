import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { ImpressaoController } from '../impressao/impressao.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria da Impressão, RODADA 6 (01/12/2026) — a fila, as fichas e o painel no SERVIDOR (Postgres real, banco com todas as
// migrations, como o CI). Cada empresa é própria deste arquivo (o CI divide o banco entre as specs).
//  • IMP-R6-02: a ficha de conferência do pedido inteiro (despacho) conta UMA vez a linha vendida que passou por duas praças;
//  • IMP-R6-07: a ficha de produção não vai para a etiquetadora ZPL/EPL (nem pela configuração, nem pela criação da ficha);
//  • IMP-R6-03: o cupom já na fila não é entregue (reserva da API) à impressora que virou etiquetadora;
//  • IMP-R6-11: a lista e os totais do painel saem do mesmo retrato do banco.
// Como servidor da loja (EDGE_MODE): a ficha vai para a fila local (`impressao_job`), como na loja.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('impressao-r6-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('Impressão — rodada 6 da auditoria (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ProducaoPedidoService;
  const antes = process.env.EDGE_MODE;
  const T = randomUUID();
  const U = randomUUID();
  const [DESP, CHAPA, MONT, IMP] = Array.from({ length: 4 }, () => randomUUID());
  const ATOR = { id: randomUUID(), perfil: 'gerente' };
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  let senhaSeq = 600;
  /** Uma comanda de delivery com os cartões pedidos (cada um com os seus itens), todos já no despacho. */
  const pedidoNoDespacho = async (
    cartoes: { itens: { linha: string | null; descricao: string; quantidade?: number }[] }[],
    despacho = DESP,
    setorId: string | null = null,
  ) => {
    const senha = ++senhaSeq;
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',$3,'D') returning id`, [T, U, senha]))[0]
      .id as string;
    const ids: string[] = [];
    for (const c of cartoes) {
      const id = (
        await q(
          `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_equipamento_id, destino_tipo, origem, status, senha, senha_prefixo, numero, setor_id)
           values ($1,$2,$3,$4,'kds','delivery','recebido',$5,'D',$5,$6) returning id`,
          [T, U, cmd, despacho, senha, setorId],
        )
      )[0].id as string;
      for (const it of c.itens)
        await q(`insert into producao_pedido_item (tenant_id, pedido_id, comanda_item_id, descricao, quantidade) values ($1,$2,$3,$4,$5)`, [
          T, id, it.linha, it.descricao, it.quantidade ?? 1,
        ]);
      ids.push(id);
    }
    return { cmd, ids };
  };
  const fichasDe = async (cmd: string) =>
    (await q(`select conteudo from impressao_job where tenant_id = $1 and comanda_id = $2 and via = 'producao'`, [T, cmd])).map((x: any) => x.conteudo as string);
  /** Quantas unidades do item a ficha manda embalar (soma das linhas "Nx <item>"). */
  const naFicha = (conteudo: string, item: string) =>
    [...conteudo.matchAll(new RegExp(`(\\d+)x ${item}`, 'gi'))].reduce((s, m) => s + Number(m[1]), 0);
  /** Quantas unidades a TELA do despacho mostra. */
  const naTela = async (cmd: string, item: string) => {
    const { pedidos } = await svc.filaDespacho(T, DESP, { unidadeId: U });
    const p = (pedidos as any[]).find((x) => x.comandaId === cmd);
    return (p?.itens ?? []).filter((i: any) => String(i.descricao).toLowerCase() === item.toLowerCase()).reduce((s: number, i: any) => s + Number(i.quantidade), 0);
  };

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true';
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
    svc = new ProducaoPedidoService(db, { registrar: async () => undefined } as any, { emit: () => true } as any);
    await q(`insert into empresa (id, nome) values ($1,'impressao r6')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
    await q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, host) values ($1,$2,$3,'Impressora do despacho',$4,'impressora',true,'10.0.0.9')`, [
      IMP, T, U, 'tok-' + IMP,
    ]);
    for (const [id, nome] of [[CHAPA, 'Chapa'], [MONT, 'Montagem']])
      await q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo, proximo_kds_id) values ($1,$2,$3,$4,$5,'kds',true,'producao',$6)`, [
        id, T, U, nome, 'tok-' + id, DESP,
      ]);
    await q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo, imprime_ao_avancar, imprime_no_status, impressora_destino_id)
       values ($1,$2,$3,'Despacho',$4,'kds',true,'despacho',true,'pronto',$5)`,
      [DESP, T, U, 'tok-' + DESP, IMP],
    );
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    await q(`update equipamento set proximo_kds_id = null where tenant_id = $1`, [T]).catch(() => undefined);
    for (const t of ['impressao_job', 'producao_pedido_item', 'producao_pedido', 'comanda', 'equipamento', 'setor', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  // ── IMP-R6-02 ──
  it('IMP-R6-02: um hambúrguer vendido que passou por duas praças — a tela mostra 1 e a ficha do despacho manda embalar 1', async () => {
    const L = randomUUID(); // a linha da venda: uma cópia no cartão da Chapa e outra no da Montagem
    const v = await pedidoNoDespacho([{ itens: [{ linha: L, descricao: 'Burger Prova' }] }, { itens: [{ linha: L, descricao: 'Burger Prova' }] }]);
    expect(await naTela(v.cmd, 'Burger Prova')).toBe(1);
    await expect(svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: v.cmd, acao: 'pronto' }, U)).resolves.toMatchObject({ ok: true, cartoes: 2 });
    const fichas = await fichasDe(v.cmd);
    expect(fichas).toHaveLength(1); // a única ficha gravada
    expect(naFicha(fichas[0], 'Burger Prova')).toBe(1); // antes: 2 ("1x Burger Prova" duas vezes)
  });

  it('IMP-R6-02 (controles): duas linhas de verdade são 2; uma linha numa praça só é 1; o item sem a linha (legado) fica como está', async () => {
    // Duas linhas legítimas do produto, uma em cada praça: 2 na tela e na ficha.
    const duas = await pedidoNoDespacho([{ itens: [{ linha: randomUUID(), descricao: 'Burger Prova' }] }, { itens: [{ linha: randomUUID(), descricao: 'Burger Prova' }] }]);
    expect(await naTela(duas.cmd, 'Burger Prova')).toBe(2);
    await svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: duas.cmd, acao: 'pronto' }, U);
    expect(naFicha((await fichasDe(duas.cmd))[0], 'Burger Prova')).toBe(2);
    // Uma linha numa praça só: 1 nos três lugares.
    const uma = await pedidoNoDespacho([{ itens: [{ linha: randomUUID(), descricao: 'Burger Prova' }] }]);
    expect(await naTela(uma.cmd, 'Burger Prova')).toBe(1);
    await svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: uma.cmd, acao: 'pronto' }, U);
    expect(naFicha((await fichasDe(uma.cmd))[0], 'Burger Prova')).toBe(1);
    // Formato legado (sem a linha da venda): não há como saber se é cópia — a tela soma 2 e a ficha também (a mesma regra).
    const legado = await pedidoNoDespacho([{ itens: [{ linha: null, descricao: 'Burger Prova' }] }, { itens: [{ linha: null, descricao: 'Burger Prova' }] }]);
    expect(await naTela(legado.cmd, 'Burger Prova')).toBe(2);
    await svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: legado.cmd, acao: 'pronto' }, U);
    expect(naFicha((await fichasDe(legado.cmd))[0], 'Burger Prova')).toBe(2);
    // O "Tirar" de uma cópia vale para as duas (como na tela): a linha tirada não vai à ficha; a outra linha do pedido vai.
    const L = randomUUID();
    const tirado = await pedidoNoDespacho([
      { itens: [{ linha: L, descricao: 'Burger Prova' }, { linha: randomUUID(), descricao: 'Coca Prova' }] },
      { itens: [{ linha: L, descricao: 'Burger Prova' }] },
    ]);
    await q(`update producao_pedido_item set status = 'removido' where pedido_id = $1 and comanda_item_id = $2`, [tirado.ids[1], L]);
    await svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: tirado.cmd, acao: 'pronto' }, U);
    const f = (await fichasDe(tirado.cmd))[0];
    expect(naFicha(f, 'Burger Prova')).toBe(0);
    expect(naFicha(f, 'Coca Prova')).toBe(1);
  });

  // ── IMP-R6-07 ──
  describe('IMP-R6-07: a ficha de produção não vai para a etiquetadora ZPL/EPL', () => {
    const [ZPL, EPL, ESC] = Array.from({ length: 3 }, () => randomUUID());
    const [S_ZPL, S_MISTO] = Array.from({ length: 2 }, () => randomUUID());
    let equip: EquipamentoService;
    const impressora = (id: string, nome: string, linguagem: string, setor: string | null = null) =>
      q(
        `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, host, linguagem_etiqueta, faz_etiqueta, faz_cupom, faz_producao, setor_id)
         values ($1,$2,$3,$4,$5,'impressora',true,'10.0.0.20',$6,$7,$8,$8,$9)`,
        [id, T, U, nome, 'tok-' + id, linguagem, linguagem !== 'escpos', linguagem === 'escpos', setor],
      );
    const despacho = async (impressoraDestino: string | null) => {
      const id = randomUUID();
      await q(
        `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo, imprime_ao_avancar, imprime_no_status, impressora_destino_id)
         values ($1,$2,$3,$4,$5,'kds',true,'despacho',true,'pronto',$6)`,
        [id, T, U, 'Despacho ' + id.slice(0, 4), 'tok-' + id, impressoraDestino],
      );
      return id;
    };
    const situacao = async (id: string) => (await q(`select status from producao_pedido where id = $1`, [id]))[0].status as string;
    const fichasNa = async (cmd: string) =>
      (await q(`select equipamento_id as imp, left(conteudo, 2) as ini from impressao_job where tenant_id = $1 and comanda_id = $2 and via = 'producao'`, [T, cmd]));

    beforeAll(async () => {
      equip = new EquipamentoService(db, { registrar: async () => undefined } as any);
      for (const [id, nome] of [[S_ZPL, 'Etiquetas'], [S_MISTO, 'Chapa']]) await q(`insert into setor (id, tenant_id, unidade_id, nome) values ($1,$2,$3,$4)`, [id, T, U, nome]);
      await impressora(ZPL, 'Zebra', 'zpl', S_ZPL);
      await impressora(EPL, 'Argox', 'epl');
      await impressora(ESC, 'Bobina da cozinha', 'escpos', S_MISTO);
      // O setor misto tem a Zebra cadastrada ANTES da bobina: a do setor que serve é a bobina.
      await q(`update equipamento set setor_id = $2, created_at = now() - interval '1 day' where id = $1`, [EPL, S_MISTO]);
    });
    it('IMP-R6-07: a configuração recusa a etiquetadora (ZPL e EPL) como impressora da etapa; a de bobina passa', async () => {
      const k = await despacho(null);
      for (const [id, lingua] of [[ZPL, 'ZPL'], [EPL, 'EPL']]) {
        // Antes: aceitava e gravava a etiquetadora como destino do ticket.
        await expect(equip.setImpressaoEtapa(T, k, { imprimeAoAvancar: true, imprimeNoStatus: 'pronto', impressoraDestinoId: id })).rejects.toMatchObject({
          status: 400,
          response: { code: 'IMPRESSORA_NAO_SERVE', message: expect.stringContaining(`etiquetadora (${lingua}) e não imprime a via de produção`) },
        });
      }
      expect((await q(`select impressora_destino_id as d from equipamento where id = $1`, [k]))[0].d).toBeNull();
      await expect(equip.setImpressaoEtapa(T, k, { imprimeAoAvancar: true, imprimeNoStatus: 'pronto', impressoraDestinoId: ESC })).resolves.toMatchObject({
        impressoraDestinoId: ESC,
      });
      // O KDS NOVO já com a etiquetadora também é recusado.
      await expect(
        equip.criar(T, ATOR.id, 'gerente', { tipo: 'kds', nome: 'KDS novo', unidadeId: U, imprimeAoAvancar: true, imprimeNoStatus: 'pronto', impressoraDestinoId: ZPL } as any),
      ).rejects.toMatchObject({ status: 400, response: { code: 'IMPRESSORA_NAO_SERVE' } });
    });

    it('IMP-R6-07: o despacho com a etapa já configurada na ZPL/EPL recusa (409), o pedido fica como estava e nenhuma ficha é gravada', async () => {
      for (const imp of [ZPL, EPL]) {
        const k = await despacho(imp); // configurado ANTES (o cadastro antigo aceitava)
        const v = await pedidoNoDespacho([{ itens: [{ linha: randomUUID(), descricao: 'Burger Prova' }] }], k);
        // Antes: { ok: true } — a etapa confirmada e a ficha ESC/POS pendente na etiquetadora.
        await expect(svc.acaoDespacho(T, ATOR as any, k, { comandaId: v.cmd, acao: 'pronto' }, U)).rejects.toMatchObject({
          status: 409,
          response: { code: 'IMPRESSORA_NAO_SERVE', message: expect.stringMatching(/não imprime a via de produção.*Equipamentos › Configurar/) },
        });
        expect(await situacao(v.ids[0])).toBe('recebido');
        expect(await fichasNa(v.cmd)).toEqual([]);
      }
      // O controle: a de bobina imprime a ficha (ESC/POS) e a etapa anda.
      const k = await despacho(ESC);
      const v = await pedidoNoDespacho([{ itens: [{ linha: randomUUID(), descricao: 'Burger Prova' }] }], k);
      await expect(svc.acaoDespacho(T, ATOR as any, k, { comandaId: v.cmd, acao: 'pronto' }, U)).resolves.toMatchObject({ ok: true });
      expect((await fichasNa(v.cmd)).map((f: any) => f.imp)).toEqual([ESC]);
    });

    it('IMP-R6-07: sem impressora escolhida, a do setor é a primeira que SERVE; o setor só com etiquetadora recusa', async () => {
      const k = await despacho(null);
      const misto = await pedidoNoDespacho([{ itens: [{ linha: randomUUID(), descricao: 'Burger Prova' }] }], k, S_MISTO);
      await expect(svc.acaoDespacho(T, ATOR as any, k, { comandaId: misto.cmd, acao: 'pronto' }, U)).resolves.toMatchObject({ ok: true });
      expect((await fichasNa(misto.cmd)).map((f: any) => f.imp)).toEqual([ESC]); // antes: a Argox (a 1ª do setor)
      const soEtiqueta = await pedidoNoDespacho([{ itens: [{ linha: randomUUID(), descricao: 'Burger Prova' }] }], k, S_ZPL);
      await expect(svc.acaoDespacho(T, ATOR as any, k, { comandaId: soEtiqueta.cmd, acao: 'pronto' }, U)).rejects.toMatchObject({ status: 409 });
      expect(await situacao(soEtiqueta.ids[0])).toBe('recebido');
      expect(await fichasNa(soEtiqueta.cmd)).toEqual([]);
    });
  });

  // ── IMP-R6-03 (a reserva da API: o agente e a estação) ──
  describe('IMP-R6-03: o cupom já na fila não é entregue à impressora que virou etiquetadora', () => {
    const T3 = randomUUID();
    const U3 = randomUUID();
    const [CAIXA, OUTRA, SEM_NOME] = Array.from({ length: 3 }, () => randomUUID());
    let equip: EquipamentoService;
    const job = async (imp: string, via: string, conteudo: string) =>
      (
        await q(`insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo) values ($1,$2,$3,$4,$5) returning id`, [T3, U3, imp, via, conteudo])
      )[0].id as string;
    const linha = async (id: string) => (await q(`select status, erro, left(conteudo, 2) as ini from impressao_job where id = $1`, [id]))[0];

    beforeAll(async () => {
      equip = new EquipamentoService(db, { registrar: async () => undefined } as any);
      await q(`insert into empresa (id, nome) values ($1,'impressao r6 reserva')`, [T3]);
      await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U3, T3]);
      for (const [id, nome] of [[CAIXA, 'Caixa'], [OUTRA, 'Bobina 2'], [SEM_NOME, '']])
        await q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, host, faz_cupom) values ($1,$2,$3,$4,$5,'impressora',true,'10.0.0.40',true)`, [
          id, T3, U3, nome, 'tok-' + id,
        ]);
    });
    afterAll(async () => {
      for (const t of ['impressao_job', 'impressora_status', 'equipamento', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T3]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [T3]).catch(() => undefined);
    });

    it('IMP-R6-03: cupom gravado em ESC/POS e o cadastro troca para ZPL antes da reserva — não é reservado, fica com erro e o motivo, e o "Reimprimir" o leva a uma bobina', async () => {
      const cupom = await job(CAIXA, 'cliente', 'CUPOM DO PEDIDO 12');
      // O cadastro passa a identificar a mesma impressora como etiquetadora ZPL (a edição normal de Equipamentos).
      await equip.salvarImpressora(T3, { id: CAIXA, fazEtiqueta: true, linguagemEtiqueta: 'zpl' });
      const reservados = await svc.jobsPendentes(T3, U3, { maquina: 'PC-CAIXA', dispositivos: [] });
      // Antes: o cupom saía reservado ("enviando") para a Zebra, com o texto ESC/POS.
      expect(reservados.map((j: any) => j.id)).not.toContain(cupom);
      expect(await linha(cupom)).toMatchObject({
        status: 'erro',
        erro: 'A Caixa é etiquetadora (ZPL) e não imprime o cupom. Escolha uma impressora de cupom (ESC/POS) da loja.',
      });
      // Recuperável: o "Reimprimir" do painel para uma bobina que serve, e a próxima reserva o entrega lá.
      await expect(svc.reimprimir(T3, cupom, OUTRA, U3)).resolves.toMatchObject({ ok: true });
      const depois = await svc.jobsPendentes(T3, U3, { maquina: 'PC-CAIXA', dispositivos: [] });
      expect(depois.filter((j: any) => j.id === cupom).map((j: any) => j.equipamentoId)).toEqual([OUTRA]);
    });

    it('IMP-R6-03 (controles): a etiqueta abre na ZPL/EPL; a via de produção na EPL fica com o motivo dela; a bobina segue com o cupom', async () => {
      // A sem nome (o motivo diz "Esta impressora"): pelo banco — o salvar da tela daria o nome padrão.
      await q(`update equipamento set faz_etiqueta = true, faz_cupom = false, linguagem_etiqueta = 'EPL' where id = $1`, [SEM_NOME]);
      const etiqueta = await job(CAIXA, 'etiqueta', '@ETIQUETA:60x40\nPRODUTO');
      const producao = await job(SEM_NOME, 'producao', 'PEDIDO 13');
      const naBobina = await job(OUTRA, 'cliente', 'CUPOM DO PEDIDO 14');
      const reservados = (await svc.jobsPendentes(T3, U3, { maquina: 'PC-CAIXA', dispositivos: [] }, 10)).map((j: any) => j.id);
      expect(reservados).toEqual(expect.arrayContaining([etiqueta, naBobina]));
      expect(reservados).not.toContain(producao);
      expect(await linha(producao)).toMatchObject({
        status: 'erro',
        erro: 'Esta impressora é etiquetadora (EPL) e não imprime a via de produção. Escolha uma impressora de produção ou de cupom (ESC/POS) da loja.',
      });
      expect(await linha(etiqueta)).toMatchObject({ status: 'enviando', ini: '@E' });
    });
  });

  // ── IMP-R6-11 ──
  // A bancada do auditor: a mudança de situação acontece ENTRE duas leituras da mesma carga do painel. O gancho segura a leitura
  // de "falharam" até a de "na fila" ter voltado e a mudança (pelo serviço de verdade, noutra conexão) ter gravado.
  describe('IMP-R6-11: a carga do painel (lista + totais) vem de um retrato só', () => {
    const T2 = randomUUID();
    const U2 = randomUUID();
    const BOBINA = randomUUID();
    let poolG: Pool;
    let ctrl: ImpressaoController;
    let antesDe: ((texto: string) => Promise<void>) | null = null;
    let depoisDe: ((texto: string) => void) | null = null;
    const ehNaFila = (t: string) => /left\("impressao_job"\."conteudo", 9\)/.test(t) && /"impressao_job"\."status" in \(\$/.test(t);
    const ehFalharam = (t: string) => /left\("impressao_job"\."conteudo", 9\)/.test(t) && /"impressao_job"\."status" not in \(\$/.test(t);
    /** Arma o gancho: `mudar` roda quando a leitura de "falharam" vai sair e a de "na fila" já voltou — uma vez. */
    const intercalar = (mudar: () => Promise<unknown>) => {
      let naFilaLida!: () => void;
      const lida = new Promise<void>((r) => (naFilaLida = r));
      let feito = false;
      depoisDe = (t) => {
        if (ehNaFila(t)) naFilaLida();
      };
      antesDe = async (t) => {
        if (feito || !ehFalharam(t)) return;
        feito = true;
        await lida;
        await mudar();
      };
    };
    const job = async (status: string, atrasoSeg: number, extra = '') =>
      (
        await q(
          `insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo, status, criado_em${extra ? ', claim_por, claim_ate' : ''})
           values ($1,$2,$3,'cliente','CUPOM',$4, now() - make_interval(secs => $5)${extra ? `, 'cloud#abcdabcdabcdabcd', now() + interval '2 minutes'` : ''}) returning id`,
          [T2, U2, BOBINA, status, atrasoSeg],
        )
      )[0].id as string;
    const carga = async () => (await ctrl.fila({ tenantId: T2, unidadeId: U2 } as any, '1')) as { itens: any[]; totais: any };

    beforeAll(async () => {
      poolG = new Pool({ connectionString: URL_PG, max: 6 });
      // Cada conexão nova do pool do painel passa pelo gancho (antes de mandar a consulta; depois de ela voltar).
      poolG.on('connect', (client: any) => {
        const orig = client.query.bind(client);
        client.query = (...args: any[]) => {
          const texto = String(typeof args[0] === 'string' ? args[0] : args[0]?.text ?? '');
          const i = args.length - 1;
          const antes = antesDe ? antesDe(texto) : Promise.resolve();
          if (typeof args[i] === 'function') {
            const cb = args[i];
            args[i] = (err: any, res: any) => {
              depoisDe?.(texto);
              cb(err, res);
            };
            void antes.then(() => orig(...args));
            return undefined;
          }
          return antes.then(() => orig(...args)).then((r: any) => (depoisDe?.(texto), r));
        };
      });
      ctrl = new ImpressaoController(new ProducaoPedidoService(drizzle(poolG, { schema }) as any, { registrar: async () => undefined } as any, { emit: () => true } as any), {} as any);
      await q(`insert into empresa (id, nome) values ($1,'impressao r6 painel')`, [T2]);
      await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U2, T2]);
      await q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, host) values ($1,$2,$3,'Caixa',$4,'impressora',true,'10.0.0.30')`, [
        BOBINA, T2, U2, 'tok-' + BOBINA,
      ]);
    });
    afterEach(async () => {
      antesDe = null;
      depoisDe = null;
      await q(`delete from impressao_job where tenant_id = $1`, [T2]);
    });
    afterAll(async () => {
      antesDe = null;
      depoisDe = null;
      if (!poolG) return;
      for (const t of ['impressao_job', 'impressora_status', 'equipamento', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T2]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [T2]).catch(() => undefined);
      await poolG.end();
    });

    it('IMP-R6-11: o "Reimprimir" de outra tela entre as leituras — a falha não some da lista com "1 na fila" nos totais', async () => {
      const falhou = await job('erro', 60);
      intercalar(() => svc.reimprimir(T2, falhou, null, U2));
      const r = await carga();
      // Antes: itens [] e totais { naFila: 1, falharam: 0 } — a mesma resposta dizia "1 na fila" e não mostrava nada.
      expect(r.itens.map((j) => [j.id, j.status])).toEqual([[falhou, 'erro']]);
      expect(r.totais).toMatchObject({ naFila: 0, falharam: 1 });
      expect((await q(`select status from impressao_job where id = $1`, [falhou]))[0].status).toBe('pendente'); // o banco andou
      // A releitura estável mostra o trabalho de agora, uma linha.
      expect((await carga()).itens.map((j) => [j.id, j.status])).toEqual([[falhou, 'pendente']]);
    });

    it('IMP-R6-11: a falha que o PC informa entre as leituras, com mais de 300 na fila — o mesmo id não sai duas vezes', async () => {
      await q(
        `insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo, status, criado_em)
         select $1, $2, $3, 'cliente', 'CUPOM', 'pendente', now() - make_interval(mins => 30 + g) from generate_series(1, 305) g`,
        [T2, U2, BOBINA],
      );
      const enviando = await job('enviando', 5, 'reservado');
      intercalar(() => svc.marcarErro(T2, enviando, 'sem papel', true));
      const r = await carga();
      const dele = r.itens.filter((j) => j.id === enviando);
      // Antes: duas linhas (enviando e erro) e os totais { naFila: 305, falharam: 1 }.
      expect(dele.map((j) => j.status)).toEqual(['enviando']);
      expect(new Set(r.itens.map((j) => j.id)).size).toBe(r.itens.length);
      expect(r.totais).toMatchObject({ naFila: 306, falharam: 0 });
      expect(r.itens.filter((j) => j.status === 'pendente' || j.status === 'enviando')).toHaveLength(300); // o teto continua
      expect((await q(`select status from impressao_job where id = $1`, [enviando]))[0].status).toBe('erro');
      const depois = await carga();
      expect(depois.itens.filter((j) => j.id === enviando).map((j) => j.status)).toEqual(['erro']);
      expect(depois.totais).toMatchObject({ naFila: 305, falharam: 1 });
    });
  });
});
