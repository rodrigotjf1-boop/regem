import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { hojeISO } from '../../common/data';
import { TIPOS_ATIVOS_MAXIMO, TIPOS_SUGERIDOS } from '../../common/tipo-de-sangria';
import * as schema from '../../db/schema';
import { lerSaidas } from '../mister/mister-indicadores.leitura';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { FinanceiroService } from './financeiro.service';
import { SangriasService } from './sangrias.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O FECHAMENTO PELO TOTAL E OS TIPOS DE SANGRIA (27/12/2026; protótipos `regem-caixa-que-bate.html`, FT-7 a FT-9, e
// `regem-sangrias-e-gastos.html`, SG-1 a SG-10; mig 640), contra Postgres (TEST_PG_URL): a soma de tudo decide se o turno bateu, a
// sangria diz para que é o dinheiro, e o que foi gasto entra no resultado do mês pelo grupo dele.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('sangrias-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('o fechamento pelo total e os tipos de sangria (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await repetirNaCorridaDeCatalogo(() => pool.query(s, p))).rows;
  const auditados: any[] = [];
  const auditoria = { registrar: async (e: any) => void auditados.push(e) } as any;
  const papeis: any[] = [];
  const financeiro = new FinanceiroService(db, auditoria, { imprimirCupomCaixa: async (...a: any[]) => (papeis.push(a), { enfileirados: 1, aviso: null }) } as any);
  const sangrias = new SangriasService(db, auditoria);
  const relatorios = new (RelatoriosService as any)(db) as RelatoriosService;
  const T = randomUUID();
  const OUTRA = randomUUID();
  let centro: string;
  let praia: string;
  let ana: string;
  let bia: string;
  const presidente = () => ({ tenantId: T, colaboradorId: ana, categoria: 'presidente' }) as any;
  const deOutra = () => ({ ...presidente(), tenantId: OUTRA });

  const turno = async (nome: string, abertura = 0, loja = centro, quem = ana) => {
    const [{ id: terminal }] = await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token) values ($1, $2, 'pdv', $3, $4) returning id`, [T, loja, nome, randomUUID()]);
    const s: any = await financeiro.abrirSessao(T, quem, { terminalId: terminal, valorAbertura: abertura });
    return { terminal, sessao: s.id as string };
  };
  const entrou = (sessao: string, forma: string, valor: number) =>
    q(`insert into lancamento_caixa (tenant_id, unidade_id, sessao_id, tipo, valor, categoria, forma, data) values ($1, $2, $3, 'entrada', $4, 'venda', $5, $6)`, [T, centro, sessao, valor, forma, hojeISO()]);
  const mover = (x: { terminal: string }, dto: any) => financeiro.movimentarCaixa(T, ana, 'presidente', { tipo: 'sangria', terminalId: x.terminal, ...dto }) as Promise<any>;
  const fechar = (x: { terminal: string; sessao: string }, valoresInformados: any, resto: any = {}) =>
    financeiro.fecharSessao(T, ana, 'presidente', { terminalId: x.terminal, sessaoId: x.sessao, valoresInformados, ...resto }) as Promise<any>;
  const ultimoPapel = () => papeis[papeis.length - 1].find((a: any) => a && typeof a === 'object' && ('resultado' in a || 'tipoMovimento' in a));
  const tipo = async (nome: string) => (await sangrias.tipos(T)).tipos.find((t) => t.nome === nome)!;
  const listar = (unidade: string | null = null, verValores = true) => sangrias.listar(T, unidade, verValores, hojeISO(), hojeISO());
  const ocorrencias = async () => (await q(`select count(*)::int as n from ocorrencia where tenant_id = $1`, [T]))[0].n as number;

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste sangrias'), ($2, 'teste outra empresa')`, [T, OUTRA]);
    [{ id: centro }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [T]);
    [{ id: praia }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Praia') returning id`, [T]);
    const pessoa = async (nome: string, categoria: string) => {
      const [{ id: f }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [T, `Função ${categoria}`, categoria]);
      return (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, $2, $3) returning id`, [T, nome, f]))[0].id as string;
    };
    ana = await pessoa('Ana', 'presidente');
    bia = await pessoa('Bia', 'execucao');
    await financeiro.listarFormasPagamento(T); // semeia o cadastro padrão
  });
  afterAll(async () => {
    for (const t of ['sangria_correcao', 'tipo_sangria', 'ocorrencia', 'tipo_ocorrencia', 'lancamento_caixa', 'caixa_sessao', 'forma_pagamento', 'equipamento', 'entitlement', 'colaborador', 'funcao', 'unidade'])
      await pool.query(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await pool.query(`delete from empresa where id = any($1::uuid[])`, [[T, OUTRA]]).catch(() => undefined);
    await pool.end();
  });

  // ── Fechar pela soma ──────────────────────────────────────────────────────────────────────────────────────────────────────

  it('abertura, vendas, suprimento e sangria: a soma do dinheiro e do total da maquininha bate, e o papel diz "O CAIXA BATEU"', async () => {
    const x = await turno('Caixa soma', 200);
    for (const [forma, valor] of [['Dinheiro', 300], ['Cartão de crédito', 400], ['Pix', 250]] as const) await entrou(x.sessao, forma, valor);
    await mover(x, { tipo: 'suprimento', valor: 50, descricao: 'troco' });
    await mover(x, { valor: 120, descricao: 'pagar o gás' });
    const antes = await ocorrencias();
    // Na gaveta: 200 + 300 + 50 − 120 = 430. Contaram 380, e a maquininha somou 700: R$ 50 de dinheiro foram pagos no cartão.
    const r = await fechar(x, { dinheiro: 380, maquininha: 700 }, { maquininhaJunta: true });
    expect(r).toMatchObject({ esperado: 1080, informado: 1080, diferenca: 0 });
    expect(r.conta).toEqual({ abertura: 200, vendas: 950, suprimentos: 50, sangrias: -120, outrasSaidas: 0 });
    expect(Object.values(r.conta as Record<string, number>).reduce((s, v) => s + v, 0)).toBe(r.esperado);
    expect(await ocorrencias()).toBe(antes);
    expect(ultimoPapel()).toMatchObject({ resultado: 'O CAIXA BATEU', vendasTotal: 950, sangriasTotal: 120, suprimentosTotal: 50, sangriasPorTipo: [] });
    // Relatórios de vendas › Turnos lê a mesma soma: antes dizia "faltou R$ 50", só o dinheiro da gaveta.
    const naLista = ((await relatorios.turnos(T, undefined, undefined, true)) as any).turnos.find((t) => t.id === x.sessao);
    expect(naLista).toMatchObject({ informado: 1080, esperado: 1080, diferenca: 0 });
  });

  it('só o total decide a ocorrência: a troca maior numa forma não vira ocorrência, e a falta no total vira', async () => {
    const x = await turno('Caixa troca');
    for (const [forma, valor] of [['Dinheiro', 500], ['Cartão de crédito', 500]] as const) await entrou(x.sessao, forma, valor);
    const antes = await ocorrencias();
    // Faltam 200 no dinheiro e sobram 198 no cartão: não é a troca exata, mas o turno inteiro ficou a R$ 2 do certo.
    expect((await fechar(x, { dinheiro: 300, cartao: 698, pix: 0 })).diferenca).toBe(-2);
    expect(await ocorrencias()).toBe(antes);
    const y = await turno('Caixa falta');
    await entrou(y.sessao, 'Dinheiro', 500);
    expect((await fechar(y, { dinheiro: 300, cartao: 0, pix: 0 })).diferenca).toBe(-200);
    expect(await ocorrencias()).toBe(antes + 1);
    expect(ultimoPapel().resultado).toMatch(/^FALTARAM R\$\s?200,00$/);
  });

  it('o turno diz só se há o que contar, nunca quanto', async () => {
    const x = await turno('Caixa vazio');
    expect(await financeiro.caixaAtual(T, 'pdv', x.terminal)).toMatchObject({ temOQueContar: false, tiposDeSangria: [] });
    await entrou(x.sessao, 'Pix', 10);
    const c: any = await financeiro.caixaAtual(T, 'pdv', x.terminal);
    expect(c.temOQueContar).toBe(true);
    // A contagem é cega: as colunas do esperado só ganham valor no fechamento, e nenhum outro campo traz os R$ 10.
    for (const [campo, valor] of Object.entries(c)) if (/^esperado/i.test(campo)) expect([campo, valor]).toEqual([campo, null]);
    expect(JSON.stringify(c)).not.toMatch(/:"?10(\.00)?"?[,}]/);
    await fechar(x, { dinheiro: 0, cartao: 0, pix: 10 });
  });

  // ── A lista de tipos ──────────────────────────────────────────────────────────────────────────────────────────────────────

  it('começar com os sugeridos: dois toques criam uma lista só, e o nome que já existe fica como está', async () => {
    await sangrias.criarTipo(presidente(), { nome: '  feira ', contaComoGasto: true, grupo: 'Hortifruti', pedeDescricao: false });
    const [a, b] = await Promise.all([sangrias.comecarComOsSugeridos(presidente()), sangrias.comecarComOsSugeridos(presidente())]);
    for (const r of [a, b]) {
      expect(r.tipos).toHaveLength(TIPOS_SUGERIDOS.length);
      expect(r.tipos.find((t) => t.nome === 'feira')).toMatchObject({ grupo: 'Hortifruti', usos: 0 });
      expect(r.tipos.some((t) => t.nome === 'Feira')).toBe(false);
    }
    expect(a.grupos).toEqual(['Entregadores', 'Equipe', 'Compras', 'Serviços', 'Outros', 'Hortifruti']);
    expect((await sangrias.tipos(OUTRA)).tipos).toEqual([]);
    const f = await tipo('feira');
    await sangrias.mudarTipo(presidente(), f.id, { nome: 'Feira', grupo: 'Compras', versao: f.versao });
    expect(await tipo('Feira')).toMatchObject({ id: f.id, grupo: 'Compras', versao: f.versao + 1 });
  });

  it('criar e mudar: o nome repetido, o campo que não existe e a tela que ficou para trás são recusados; a corrida cria um só', async () => {
    const novo = { nome: 'Gelo', contaComoGasto: true, grupo: 'Compras', pedeDescricao: false };
    const r = await Promise.allSettled([sangrias.criarTipo(presidente(), novo), sangrias.criarTipo(presidente(), { ...novo, nome: 'GELO' })]);
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((r.find((x) => x.status === 'rejected') as any).reason).toMatchObject({ status: 409, response: { code: 'TIPO_DE_SANGRIA_REPETIDO' } });
    for (const ruim of [null, {}, { ...novo, nome: '' }, { ...novo, nome: 'x'.repeat(41) }, { ...novo, contaComoGasto: 'sim' }, { ...novo, grupo: '' }, { ...novo, nome: 'Outro', cor: 'azul' }])
      await expect(sangrias.criarTipo(presidente(), ruim)).rejects.toMatchObject({ status: 400 });

    const gelo = (await sangrias.tipos(T)).tipos.find((t) => /^gelo$/i.test(t.nome))!;
    await expect(sangrias.mudarTipo(presidente(), gelo.id, { nome: 'Feirá', versao: gelo.versao })).rejects.toMatchObject({ status: 409 });
    await expect(sangrias.mudarTipo(presidente(), gelo.id, { grupo: 'Outros' })).rejects.toMatchObject({ status: 409 });
    await expect(sangrias.mudarTipo(deOutra(), gelo.id, { ativo: false, versao: gelo.versao })).rejects.toMatchObject({ status: 404 });
    // Deixou de ser gasto: o grupo sai junto. Voltar a ser gasto pede um grupo.
    await sangrias.mudarTipo(presidente(), gelo.id, { contaComoGasto: false, versao: gelo.versao });
    expect((await sangrias.tipos(T)).tipos.find((t) => t.id === gelo.id)).toMatchObject({ contaComoGasto: false, grupo: '', versao: gelo.versao + 1 });
    await expect(sangrias.mudarTipo(presidente(), gelo.id, { contaComoGasto: true, versao: gelo.versao + 1 })).rejects.toMatchObject({ status: 400 });
    await sangrias.mudarTipo(presidente(), gelo.id, { ativo: false, versao: gelo.versao + 1 });
    expect((await financeiro.tiposDeSangriaAtivos(T)).map((t) => t.id)).not.toContain(gelo.id);
    // O nome de um tipo fora de uso continua ocupado: a pessoa volta a usar o mesmo, com o histórico dele.
    await expect(sangrias.criarTipo(presidente(), novo)).rejects.toMatchObject({ status: 409, response: { message: expect.stringContaining('Volte a usar') } });
    expect(auditados[auditados.length - 1]).toMatchObject({ acao: 'tipo_sangria_mudado', detalhe: { mudou: { ativo: { de: true, para: false } } } });
  });

  it(`no caixa cabem ${TIPOS_ATIVOS_MAXIMO}: o seguinte é recusado, e parar de usar um abre o lugar`, async () => {
    const ativos = (await financeiro.tiposDeSangriaAtivos(T)).length;
    for (let i = ativos; i < TIPOS_ATIVOS_MAXIMO; i++) await sangrias.criarTipo(presidente(), { nome: `Extra ${i}`, contaComoGasto: false, pedeDescricao: false });
    await expect(sangrias.criarTipo(presidente(), { nome: 'Um a mais', contaComoGasto: false, pedeDescricao: false })).rejects.toMatchObject({ status: 400 });
    for (const t of (await sangrias.tipos(T)).tipos.filter((x) => x.nome.startsWith('Extra '))) await sangrias.mudarTipo(presidente(), t.id, { ativo: false, versao: t.versao });
    expect(await financeiro.tiposDeSangriaAtivos(T)).toHaveLength(ativos);
  });

  // ── Na sangria ────────────────────────────────────────────────────────────────────────────────────────────────────────────

  it('com a lista cadastrada, a sangria diz para quê; o tipo de outra empresa, o que saiu da lista e o detalhe que falta são recusados', async () => {
    const x = await turno('Caixa tipos', 500);
    const [feira, item, gelo] = [await tipo('Feira'), await tipo('Compra de item ou utensílio'), (await sangrias.tipos(T)).tipos.find((t) => /^gelo$/i.test(t.nome))!];
    const recusa = (dto: any, code: string) => expect(mover(x, { valor: 10, ...dto })).rejects.toMatchObject({ response: { code } });
    await recusa({ descricao: 'tomate' }, 'SANGRIA_PEDE_TIPO');
    await recusa({ tipoSangriaId: gelo.id }, 'TIPO_DE_SANGRIA_MUDOU');
    await recusa({ tipoSangriaId: randomUUID() }, 'TIPO_DE_SANGRIA_MUDOU');
    await recusa({ tipoSangriaId: item.id, descricao: '  ' }, 'SANGRIA_PEDE_DETALHE');
    await expect(mover(x, { tipo: 'suprimento', valor: 10, tipoSangriaId: feira.id })).rejects.toMatchObject({ status: 400 });
    expect(await q(`select 1 from lancamento_caixa where sessao_id = $1`, [x.sessao])).toEqual([]);
    await mover(x, { tipo: 'suprimento', valor: 10 }); // o suprimento continua sem tipo

    const chave = randomUUID();
    await mover(x, { valor: 60, tipoSangriaId: feira.id, descricao: 'tomate', chave });
    expect(ultimoPapel()).toMatchObject({ tipoMovimento: 'SANGRIA', motivo: 'Feira - tomate' });
    // A resposta se perdeu e a tela repete: uma sangria só. Com outro tipo, é outra intenção — a gravada aparece.
    await mover(x, { valor: 60, tipoSangriaId: feira.id, descricao: 'tomate', chave });
    await expect(mover(x, { valor: 60, tipoSangriaId: item.id, descricao: 'tomate', chave })).rejects.toMatchObject({
      status: 409, response: { code: 'CAIXA_MOVIMENTO_DIVERGENTE', message: expect.stringContaining('como "Feira"'), details: { original: { tipoDaSangria: 'Feira' } } },
    });
    await mover(x, { valor: 40, tipoSangriaId: feira.id });
    await mover(x, { valor: 100, tipoSangriaId: (await tipo('Retirada para o cofre')).id });
    expect((await sangrias.tipos(T)).tipos.find((t) => t.id === feira.id)).toMatchObject({ usos: 2 });

    const r = await fechar(x, { dinheiro: 310, cartao: 0, pix: 0 });
    expect(r.diferenca).toBe(0);
    expect(ultimoPapel().sangriasPorTipo).toEqual([{ nome: 'Feira', vezes: 2, valor: 100 }, { nome: 'Retirada para o cofre', vezes: 1, valor: 100 }]);
    const d: any = await relatorios.turnoDetalhe(T, x.sessao, true);
    expect(d.movimentos.filter((m: any) => m.categoria === 'sangria').map((m: any) => m.tipoDaSangria).sort()).toEqual(['Feira', 'Feira', 'Retirada para o cofre']);
  });

  // ── O que saiu, e o resultado do mês ──────────────────────────────────────────────────────────────────────────────────────

  it('o que saiu do caixa, por grupo e por tipo: o guardado e o sem tipo ficam fora dos gastos, na tela e no resultado do mês', async () => {
    await q(`insert into lancamento_caixa (tenant_id, unidade_id, tipo, valor, categoria, forma, data) values ($1, $2, 'saida', 90, 'pagamento_entregador', 'dinheiro', $3)`, [T, centro, hojeISO()]);
    const l = await listar();
    expect([l.gastos, l.guardado, l.semTipo]).toEqual([{ centavos: 19_000, n: 3 }, { centavos: 10_000, n: 1 }, { centavos: 12_000, n: 1 }]);
    expect(l.grupos).toEqual([
      { grupo: 'Compras', centavos: 10_000, n: 2, tipos: [{ tipoId: (await tipo('Feira')).id, nome: 'Feira', centavos: 10_000, n: 2 }] },
      { grupo: 'Entregadores', centavos: 9_000, n: 1, tipos: [{ tipoId: null, nome: 'Pagar entregador', centavos: 9_000, n: 1 }] },
    ]);
    expect(l.linhas).toHaveLength(5);
    expect(l.linhas.find((x) => x.situacao === 'sem_tipo')).toMatchObject({ texto: 'pagar o gás', tipo: null, centavos: 12_000, quem: 'Ana', loja: 'Loja Centro', caixa: 'Balcão', corrigivel: true, versao: 0 });

    const dre: any = await financeiro.dreCaixa(T, hojeISO(), hojeISO());
    expect(dre.despesas).toEqual([{ categoria: 'Compras', valor: 100 }, { categoria: 'Entregadores', valor: 90 }]);
    expect(dre.totalDespesas).toBe(l.gastos.centavos! / 100);
    // O Mister conta as mesmas saídas do mês, e sabe quais vieram do caixa.
    const saidas = await lerSaidas(db, { tenantId: T, de: hojeISO(), ate: hojeISO() });
    expect(saidas).toEqual(expect.arrayContaining([{ categoria: 'Compras', centavos: 10_000, peloCaixa: true }, { categoria: 'sangria', centavos: 22_000 }, { categoria: 'pagamento_entregador', centavos: 9_000 }]));

    // Sem "Ver valores em R$", nenhum número em dinheiro sai do servidor; a outra loja e a outra empresa não veem nada.
    const semValores = await listar(null, false);
    expect(semValores.gastos).toEqual({ centavos: null, n: 3 });
    expect([...semValores.grupos.flatMap((g) => [g, ...g.tipos]), ...semValores.linhas].every((x) => x.centavos === null)).toBe(true);
    expect((await listar(praia)).linhas).toEqual([]);
    expect((await sangrias.listar(OUTRA, null, true)).linhas).toEqual([]);
    for (const [i, f] of [['2026-02-30', undefined], ['2026-12-02', '2026-12-01'], ['2024-01-01', '2026-01-01']] as const) await expect(sangrias.listar(T, null, true, i, f)).rejects.toMatchObject({ status: 400 });
  });

  it('dizer o tipo depois: entra nos gastos, o caixa não muda, e a tela que ficou para trás recebe a linha de agora', async () => {
    const [semTipo, daFeira, entregador] = ((ls) => [ls.find((x) => x.situacao === 'sem_tipo')!, ls.find((x) => x.tipo === 'Feira')!, ls.find((x) => !x.corrigivel)!])((await listar()).linhas);
    const servico = await tipo('Retirada do lixo');
    const cofre = await tipo('Retirada para o cofre');
    const dizer = (id: string, dto: any, unidade: string | null = null, user = presidente()) => sangrias.dizerTipo(user, unidade, true, id, dto);
    const antes = await q(`select * from lancamento_caixa where id = $1`, [semTipo.id]);

    for (const [id, dto, status, unidade, user] of [
      [semTipo.id, { tipoId: servico.id, versao: 0 }, 404, praia, presidente()],
      [semTipo.id, { tipoId: servico.id, versao: 0 }, 404, null, deOutra()],
      [entregador.id, { tipoId: servico.id, versao: 0 }, 404, null, presidente()],
      ['x', { tipoId: servico.id, versao: 0 }, 404, null, presidente()],
      [semTipo.id, { tipoId: randomUUID(), versao: 0 }, 400, null, presidente()],
      [semTipo.id, { tipoId: servico.id }, 400, null, presidente()],
      [semTipo.id, { tipoId: servico.id, versao: 0, valor: 1 }, 400, null, presidente()],
    ] as const) await expect(dizer(id, dto, unidade, user)).rejects.toMatchObject({ status });

    // Duas telas abertas na mesma sangria: uma grava, a outra vê o que ficou.
    const r = await Promise.allSettled([dizer(semTipo.id, { tipoId: servico.id, versao: 0 }), dizer(semTipo.id, { tipoId: servico.id, versao: 0 })]);
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((r.find((x) => x.status === 'rejected') as any).reason).toMatchObject({ status: 409, response: { code: 'SANGRIA_MUDOU', details: { linha: { tipo: 'Retirada do lixo', versao: 1 } } } });
    expect(auditados[auditados.length - 1]).toMatchObject({ acao: 'sangria_tipo', entidadeId: semTipo.id, detalhe: { de: null, para: 'Retirada do lixo', centavos: 12_000 } });
    expect(await q(`select * from lancamento_caixa where id = $1`, [semTipo.id])).toEqual(antes);
    expect((await financeiro.dreCaixa(T, hojeISO(), hojeISO()) as any).despesas).toEqual([{ categoria: 'Serviços', valor: 120 }, { categoria: 'Compras', valor: 100 }, { categoria: 'Entregadores', valor: 90 }]);

    // A escolha do caixa também se corrige, e a correção vence: esta foi para o cofre, não para a feira.
    expect(await dizer(daFeira.id, { tipoId: cofre.id, versao: 0 }, centro)).toMatchObject({ situacao: 'guardado', grupo: null, versao: 1 });
    await dizer(daFeira.id, { tipoId: servico.id, versao: 1 });
    expect(await dizer(daFeira.id, { tipoId: cofre.id, versao: 2 })).toMatchObject({ tipo: 'Retirada para o cofre', versao: 3 });
    expect((await listar()).semTipo).toEqual({ centavos: 0, n: 0 });
  });

  it('mudar o grupo de um tipo vale para o que já foi retirado; parar de usar não tira nada do histórico', async () => {
    const t = await tipo('Retirada do lixo');
    expect(t.usos).toBe(1);
    await sangrias.mudarTipo(presidente(), t.id, { grupo: 'Limpeza', ativo: false, versao: t.versao });
    const l = await listar();
    expect(l.grupos.map((g) => [g.grupo, g.centavos])).toContainEqual(['Limpeza', 12_000]);
    // Fora de uso, não serve para outra sangria.
    const outra = l.linhas.find((x) => x.situacao === 'guardado')!;
    await expect(sangrias.dizerTipo(presidente(), null, true, outra.id, { tipoId: t.id, versao: outra.versao })).rejects.toMatchObject({ status: 400 });
  });

  it('quem não é gestor registra a sangria com o tipo, como sempre registrou com o motivo', async () => {
    await financeiro.setCaixaLivre(T, true);
    const x = await turno('Caixa da Bia', 100, centro, bia);
    await financeiro.movimentarCaixa(T, bia, 'execucao', { tipo: 'sangria', valor: 5, terminalId: x.terminal, tipoSangriaId: (await tipo('Passagem')).id });
    expect((await listar()).linhas[0]).toMatchObject({ tipo: 'Passagem', quem: 'Bia', texto: null, centavos: 500 });
    await fechar(x, { dinheiro: 95, cartao: 0, pix: 0 });
  });
});
