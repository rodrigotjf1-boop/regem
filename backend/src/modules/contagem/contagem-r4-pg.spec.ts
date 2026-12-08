import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ContagemService } from './contagem.service';
import { CreateContagemListaDto, SalvarContagemDto } from './dto/create-contagem-lista.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 4 (30/11/2026) — a contagem, contra Postgres (TEST_PG_URL), com os números do auditor:
//  EST-R4-07: dois terminais na mesma lista diária de 2 insumos — o 1º salvava 1 de 2 e a contagem ficava CONCLUÍDA; o 2º recebia
//             "Contagem já concluída" (saldo não ajustado); o histórico dizia "tudo conferiu"; a lista saía das pendentes.
//  EST-R3-07: contou 10 ANTES da saída de 2, o app antigo enviou depois SEM a hora → o ajuste devolvia a baixa (10, o certo 8).
//  EST-R3-10: reenvio da gaveta "Nova lista" com a mesma chave e a agenda mudada → "sucesso" com a agenda antiga.
//  EST-R3-11: o aviso da hora não passava da meia-noite (23h59 perdido) e avisava Manaus pelo relógio de São Paulo.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contagem-r4-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

const minutosAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

descrever('contagem, rodada 4: dois terminais, leitura sem hora, agenda da lista e o aviso no fuso da loja (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const eventos = { emit: jest.fn() };
  const contagem = () => new (ContagemService as any)(db, eventos, auditoria) as ContagemService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    for (const id of empresas) {
      for (const tabela of ['movimento_estoque', 'contagem_item', 'contagem_execucao', 'contagem_lista_item', 'contagem_lista', 'item_estoque', 'colaborador', 'unidade'])
        await q(`delete from ${tabela} where tenant_id = $1`, [id]).catch(() => {});
      await q(`delete from empresa where id = $1`, [id]).catch(() => {});
    }
    await pool.end();
  });

  async function empresa() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Contagem R4 teste ${t.slice(0, 6)}`]);
    empresas.push(t);
    const quem = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [t]))[0].id as string;
    return { t, quem, s: contagem() };
  }
  const produto = async (t: string, nome: string) =>
    (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, $2, 'unidade') returning id`, [t, nome]))[0].id as string;
  const movimento = (t: string, itemId: string, tipo: string, qtd: number, quando: string) =>
    q(`insert into movimento_estoque (tenant_id, item_id, tipo, quantidade, motivo, created_at) values ($1, $2, $3, $4, 'teste', $5::timestamptz)`, [t, itemId, tipo, qtd, quando]);
  const saldo = async (itemId: string) =>
    Number((await q(`select coalesce(sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end), 0)::float8 as s from movimento_estoque where item_id = $1`, [itemId]))[0].s);
  const ajustes = async (itemId: string) =>
    (await q(`select count(*)::int as n from movimento_estoque where item_id = $1 and motivo = 'contagem'`, [itemId]))[0].n as number;
  const situacao = async (execId: string) => (await q(`select status from contagem_execucao where id = $1`, [execId]))[0].status as string;
  async function abrir(s: ContagemService, t: string, listaId: string, quem: string, minutos = 60) {
    const exec: any = await s.iniciarExecucao(t, listaId, quem);
    await q(`update contagem_execucao set created_at = $2::timestamptz where id = $1`, [exec.id, minutosAtras(minutos)]);
    return exec.id as string;
  }
  async function listaDeDois(nome: string) {
    const { t, quem, s } = await empresa();
    const arroz = await produto(t, `Arroz ${nome}`);
    const feijao = await produto(t, `Feijão ${nome}`);
    await movimento(t, arroz, 'entrada', 10, minutosAtras(120));
    await movimento(t, feijao, 'entrada', 10, minutosAtras(120));
    const l: any = await s.createLista(t, { nome, recorrencia: 'diaria', itemIds: [arroz, feijao] } as any);
    return { t, quem, s, arroz, feijao, lista: l.id as string };
  }

  it('EST-R4-07: o 1º terminal salva 1 de 2 → a contagem SEGUE ABERTA (progresso); o 2º salva o outro, ajusta e conclui', async () => {
    const { t, quem, s, arroz, feijao, lista } = await listaDeDois('Diária R4-07');
    const e1 = await abrir(s, t, lista, quem);
    const doSegundo: any = await s.iniciarExecucao(t, lista, quem); // o 2º terminal abre a MESMA contagem
    expect(doSegundo.id).toBe(e1);

    const r1: any = await s.salvarContagem(t, e1, quem, { aplicarAjuste: true, itens: [{ itemId: arroz, contado: 8, contadoEm: minutosAtras(10) }] } as any);
    expect(r1).toMatchObject({ ok: true, contados: 1, ajustados: 1, concluida: false, faltam: 1 });
    expect(await situacao(e1)).toBe('aberta'); // antes: concluída com 1 de 2
    expect(await saldo(arroz)).toBe(8);
    // A lista continua "para hoje" (antes saía das pendentes) e o histórico mostra o progresso, não "tudo conferiu".
    expect((await s.listListas(t)).find((x: any) => x.id === lista)).toMatchObject({ pendenteHoje: true, ultimaContagem: null });
    expect((await s.historico(t, lista))[0]).toMatchObject({ id: e1, status: 'aberta', itens: 2, contados: 1 });
    // Reabrir mostra o que já foi lido (o progresso guardado).
    const reaberta: any = await s.iniciarExecucao(t, lista, quem);
    expect(reaberta.itens.map((i: any) => [i.itemId, i.contado == null ? null : Number(i.contado)]).sort()).toEqual([[arroz, 8], [feijao, null]].sort());

    // O 2º terminal salva o outro insumo — antes: 400 "Contagem já concluída" e o feijão sem ajuste.
    const r2: any = await s.salvarContagem(t, e1, quem, { aplicarAjuste: true, itens: [{ itemId: feijao, contado: 7, contadoEm: minutosAtras(5) }] } as any);
    expect(r2).toMatchObject({ ok: true, contados: 1, ajustados: 1, concluida: true, faltam: 0 });
    expect([await saldo(arroz), await saldo(feijao)]).toEqual([8, 7]);
    expect(await situacao(e1)).toBe('concluida');
    expect((await s.historico(t, lista))[0]).toMatchObject({ status: 'concluida', itens: 2, contados: 2, comDiferenca: 2 });
    expect((await s.listListas(t)).find((x: any) => x.id === lista)).toMatchObject({ pendenteHoje: false });
    // Só o aviso de "concluída" vai às telas — a 1ª gravação (parcial, sem nada a conferir) não avisou ninguém.
    const avisos = eventos.emit.mock.calls.filter(([n, p]: any[]) => n === 'kds.alerta.sistema' && p?.tenantId === t).map(([, p]: any[]) => p.titulo);
    expect(avisos).toEqual(['Contagem concluída']);
  });

  it('EST-R4-07: o MESMO insumo pelos dois terminais — a mesma leitura não ajusta de novo; outra leitura fica sem ajuste e pede conferência', async () => {
    const { t, quem, s, arroz, feijao, lista } = await listaDeDois('Diária R4-07 mesmo insumo');
    const e = await abrir(s, t, lista, quem);
    await s.salvarContagem(t, e, quem, { aplicarAjuste: true, itens: [{ itemId: arroz, contado: 8, contadoEm: minutosAtras(10) }] } as any);
    // O 2º terminal (ou a tela reaberta com o progresso) manda o arroz igual e o feijão: o arroz não anda duas vezes.
    const r: any = await s.salvarContagem(t, e, quem, { aplicarAjuste: true, itens: [{ itemId: arroz, contado: 8 }, { itemId: feijao, contado: 9, contadoEm: minutosAtras(3) }] } as any);
    expect(r).toMatchObject({ contados: 1, ajustados: 1, concluida: true, recontar: [] });
    expect([await saldo(arroz), await ajustes(arroz), await saldo(feijao)]).toEqual([8, 1, 9]);

    // Outra contagem: o arroz lido 8 num terminal e 6 no outro — sem 500 (índice do ajuste por linha) e sem 2º ajuste.
    const b = await listaDeDois('Diária R4-07 leitura diferente');
    const e2 = await abrir(b.s, b.t, b.lista, b.quem);
    await b.s.salvarContagem(b.t, e2, b.quem, { aplicarAjuste: true, itens: [{ itemId: b.arroz, contado: 8, contadoEm: minutosAtras(10) }] } as any);
    const r2: any = await b.s.salvarContagem(b.t, e2, b.quem, { aplicarAjuste: true, itens: [{ itemId: b.arroz, contado: 6, contadoEm: minutosAtras(2) }] } as any);
    expect(r2).toMatchObject({ contados: 0, ajustados: 0, concluida: false, faltam: 1, recontar: [{ itemId: b.arroz, motivo: 'ja_contado' }] });
    expect([await saldo(b.arroz), await ajustes(b.arroz)]).toEqual([8, 1]);
    expect((await q(`select contado::float8 as c from contagem_item where execucao_id = $1 and item_id = $2`, [e2, b.arroz]))[0].c).toBe(8);
  });

  it('EST-R4-07: o reenvio da gravação que CONCLUIU (resposta perdida) devolve ok sem ajustar de novo; leitura nova numa concluída é recusada', async () => {
    const { t, quem, s, arroz, feijao, lista } = await listaDeDois('Diária R4-07 reenvio');
    const e = await abrir(s, t, lista, quem);
    const corpo = { aplicarAjuste: true, itens: [{ itemId: arroz, contado: 8, contadoEm: minutosAtras(10) }, { itemId: feijao, contado: 7, contadoEm: minutosAtras(9) }] } as any;
    expect(await s.salvarContagem(t, e, quem, corpo)).toMatchObject({ concluida: true, ajustados: 2 });
    expect(await s.salvarContagem(t, e, quem, corpo)).toMatchObject({ ok: true, repetida: true, concluida: true, ajustados: 0 });
    expect([await saldo(arroz), await saldo(feijao), await ajustes(arroz), await ajustes(feijao)]).toEqual([8, 7, 1, 1]);
    await expect(
      s.salvarContagem(t, e, quem, { aplicarAjuste: true, itens: [{ itemId: arroz, contado: 5, contadoEm: minutosAtras(1) }] } as any),
    ).rejects.toMatchObject({ status: 400 });
    expect(await saldo(arroz)).toBe(8);
  });

  it('EST-R4-07: a conclusão PARCIAL só por pedido explícito (`concluirComFaltantes`, o do Mister) — os faltantes ficam sem leitura', async () => {
    const { t, quem, s, arroz, feijao, lista } = await listaDeDois('Diária R4-07 parcial explícita');
    const e = await abrir(s, t, lista, quem);
    const r: any = await s.salvarContagem(t, e, quem, { aplicarAjuste: true, concluirComFaltantes: true, itens: [{ itemId: arroz, contado: 8 }] } as any);
    expect(r).toMatchObject({ concluida: true, faltam: 1, ajustados: 1 });
    expect(await situacao(e)).toBe('concluida');
    expect(await q(`select item_id::text as item, contado::float8 as c from contagem_item where execucao_id = $1 order by contado nulls last`, [e])).toEqual([
      { item: arroz, c: 8 },
      { item: feijao, c: null },
    ]);
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const dto: any = await pipe.transform({ concluirComFaltantes: true, itens: [{ itemId: arroz, contado: 1 }] }, { type: 'body', metatype: SalvarContagemDto });
    expect(dto.concluirComFaltantes).toBe(true); // V100: passa pelo pipe da API
  });

  it('EST-R3-07: contou 10 ANTES da saída de 2 e o app antigo enviou depois, SEM a hora → pede recontagem: fica 8 (antes 10)', async () => {
    const { t, quem, s } = await empresa();
    const lata = await produto(t, 'Lata R4 sem hora');
    await movimento(t, lata, 'entrada', 10, minutosAtras(120));
    const l: any = await s.createLista(t, { nome: 'Avulsa sem hora', recorrencia: 'avulsa', itemIds: [lata] } as any);
    const e = await abrir(s, t, l.id, quem);
    await movimento(t, lata, 'saida', 2, minutosAtras(20)); // a saída de 2 depois da leitura de 10
    const r: any = await s.salvarContagem(t, e, quem, { aplicarAjuste: true, itens: [{ itemId: lata, contado: 10 }] } as any);
    expect(await saldo(lata)).toBe(8);
    expect(r.recontar).toEqual([{ itemId: lata, motivo: 'movimento_sem_hora' }]);
    expect(r.ajustados).toBe(0);
  });

  it('EST-R3-07 (controle): com a hora (8 depois da saída) ajusta; sem a hora e sem movimento desde a abertura, ajusta como sempre', async () => {
    const { t, quem, s } = await empresa();
    const lata = await produto(t, 'Lata R4 com hora');
    await movimento(t, lata, 'entrada', 10, minutosAtras(120));
    const l: any = await s.createLista(t, { nome: 'Avulsa com hora', recorrencia: 'avulsa', itemIds: [lata] } as any);
    const e = await abrir(s, t, l.id, quem);
    await movimento(t, lata, 'saida', 2, minutosAtras(20));
    const r: any = await s.salvarContagem(t, e, quem, { aplicarAjuste: true, itens: [{ itemId: lata, contado: 7, contadoEm: minutosAtras(10) }] } as any);
    expect([await saldo(lata), r.recontar]).toEqual([7, []]);
    const sal = await produto(t, 'Sal R4 sem hora');
    await movimento(t, sal, 'entrada', 10, minutosAtras(120));
    const l2: any = await s.createLista(t, { nome: 'Avulsa sal', recorrencia: 'avulsa', itemIds: [sal] } as any);
    const e2 = await abrir(s, t, l2.id, quem);
    const r2: any = await s.salvarContagem(t, e2, quem, { aplicarAjuste: true, itens: [{ itemId: sal, contado: 9 }] } as any);
    expect([await saldo(sal), r2.recontar]).toEqual([9, []]);
  });

  it('EST-R3-10: a mesma chave com a agenda mudada (diária 15h com KDS → semanal 18h30 sem KDS) → 409 com a lista gravada', async () => {
    const { t, quem, s } = await empresa();
    const sal = await produto(t, 'Sal R4 agenda');
    const chave = randomUUID();
    const dto = { chave, nome: 'Contagem da tarde', recorrencia: 'diaria', hora: '15:00', enviarKds: true, itemIds: [sal] } as any;
    const a: any = await s.createLista(t, dto);
    expect((await s.createLista(t, { ...dto })).id).toBe(a.id); // a mesma intenção: a mesma lista
    expect((await s.createLista(t, { ...dto, hora: '15:00:00' })).id).toBe(a.id); // a hora com segundos é a mesma
    const mudada = { ...dto, recorrencia: 'semanal', diaSemana: 3, hora: '18:30', enviarKds: false };
    let erro: any = null;
    await s.createLista(t, mudada).catch((e) => (erro = e));
    expect(erro?.status).toBe(409); // antes: "sucesso" com a agenda antiga
    const corpo: any = erro.getResponse();
    expect(corpo.code).toBe('LISTA_JA_CRIADA');
    expect(corpo.details.lista).toMatchObject({ id: a.id, nome: 'Contagem da tarde', recorrencia: 'diaria', hora: '15:00', enviarKds: true, itemIds: [sal] });
    for (const outra of [{ delegadoId: quem }, { enviarDashboard: false }, { recorrencia: 'mensal', diaMes: 5 }])
      await expect(s.createLista(t, { ...dto, ...outra })).rejects.toMatchObject({ status: 409 });
    const gravada = (await q(`select recorrencia, hora::text as hora, enviar_kds from contagem_lista where id = $1`, [a.id]))[0];
    expect(gravada).toEqual({ recorrencia: 'diaria', hora: '15:00:00', enviar_kds: true });
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    expect(((await pipe.transform(mudada, { type: 'body', metatype: CreateContagemListaDto })) as any).enviarKds).toBe(false);
  });

  describe('EST-R3-11: o aviso da hora no relógio da LOJA', () => {
    const avisosDe = async (s: ContagemService, t: string, quando: Date) => {
      eventos.emit.mockClear();
      await s.alertasContagem(quando);
      return eventos.emit.mock.calls.filter(([n, p]: any[]) => n === 'kds.alerta.sistema' && p?.tenantId === t).map(([, p]: any[]) => p);
    };

    it('(a) a lista das 23h59 avisa na passagem da meia-noite (00h00 e 00h05, o mesmo aviso da véspera); às 23h55 ainda não', async () => {
      const { t, s } = await empresa();
      const sal = await produto(t, 'Sal R4 meia-noite');
      const l: any = await s.createLista(t, { nome: 'Diária 23h59', recorrencia: 'diaria', hora: '23:59', itemIds: [sal] } as any);
      await q(`update contagem_lista set enviar_kds = true where id = $1`, [l.id]);
      const sp = (iso: string) => new Date(`${iso}-03:00`);
      expect(await avisosDe(s, t, sp('2026-12-31T23:55:00'))).toEqual([]);
      const meiaNoite = await avisosDe(s, t, sp('2027-01-01T00:00:00')); // antes: nada (a janela não voltava à véspera)
      expect(meiaNoite.map((p) => p.titulo)).toEqual(['Contagem: Diária 23h59']);
      const depois = await avisosDe(s, t, sp('2027-01-01T00:05:00'));
      expect(depois.map((p) => p.id)).toEqual(meiaNoite.map((p) => p.id)); // o mesmo aviso (o de 31/12): soNovo não repete
      // O aviso de 01/01 às 23h59 é outro (o dia da chave é o do vencimento, não o da volta da rotina).
      const anoNovo = await avisosDe(s, t, sp('2027-01-02T00:00:00'));
      expect(anoNovo).toHaveLength(1);
      expect(anoNovo[0].id).not.toBe(meiaNoite[0].id);
    });

    it('(b) a lista das 15h45 de MANAUS avisa às 15h45 de Manaus (16h45 em São Paulo), não às 15h45 de São Paulo', async () => {
      const { t, s } = await empresa();
      const manaus = (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Manaus', 'America/Manaus') returning id`, [t]))[0].id as string;
      const sal = await produto(t, 'Sal R4 Manaus');
      const l: any = await s.createLista(t, { nome: 'Diária Manaus 15h45', recorrencia: 'diaria', hora: '15:45', itemIds: [sal] } as any, manaus);
      await q(`update contagem_lista set enviar_kds = true where id = $1`, [l.id]);
      const sp = (iso: string) => new Date(`${iso}-03:00`);
      expect(await avisosDe(s, t, sp('2026-12-10T15:45:00'))).toEqual([]); // 14h45 em Manaus — antes avisava aqui
      const naHora = await avisosDe(s, t, sp('2026-12-10T16:45:00')); // 15h45 em Manaus
      expect(naHora.map((p) => [p.titulo, p.unidadeId])).toEqual([['Contagem: Diária Manaus 15h45', manaus]]);
    });

    it('(b) a concluída no dia LOCAL da loja não avisa, mesmo concluída quando São Paulo já estava no dia seguinte', async () => {
      const { t, quem, s } = await empresa();
      const manaus = (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Manaus 2', 'America/Manaus') returning id`, [t]))[0].id as string;
      const sal = await produto(t, 'Sal R4 Manaus concluída');
      const l: any = await s.createLista(t, { nome: 'Diária Manaus 23h50', recorrencia: 'diaria', hora: '23:50', itemIds: [sal] } as any, manaus);
      await q(`update contagem_lista set enviar_kds = true where id = $1`, [l.id]);
      // Aberta às 23h30 e concluída às 23h40 de 10/12 em Manaus = 00h40 de 11/12 em São Paulo. A `data` da execução é o dia da LOJA
      // na abertura (EST-R6-03): 10/12 — o dia que ela atende, a régua do lembrete desde o EST-R1-94 (antes este teste gravava 11/12,
      // a `data` no fuso de São Paulo de antes do EST-R6-03, e o lembrete decidia pelo dia da conclusão).
      await q(
        `insert into contagem_execucao (tenant_id, lista_id, data, status, criada_por_id, concluida_em, created_at)
         values ($1, $2, '2026-12-10', 'concluida', $3, '2026-12-11T00:40:00-03:00', '2026-12-11T00:30:00-03:00')`,
        [t, l.id, quem],
      );
      const sp = (iso: string) => new Date(`${iso}-03:00`);
      expect(await avisosDe(s, t, sp('2026-12-11T00:55:00'))).toEqual([]); // 23h55 de 10/12 em Manaus: já contada no dia
      // No dia 11/12 local (23h50 de Manaus = 00h50 de 12/12 em SP) a lista vence de novo e avisa — antes a `data` 11/12 calava.
      const dia11 = await avisosDe(s, t, sp('2026-12-12T00:55:00'));
      expect(dia11.map((p) => p.titulo)).toEqual(['Contagem: Diária Manaus 23h50']);
    });
  });
});
