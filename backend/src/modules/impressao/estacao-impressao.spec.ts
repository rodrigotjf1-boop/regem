import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { ProducaoPedidoService, resumoDoCupom } from '../producao-pedido/producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ESTAÇÃO DE IMPRESSÃO (mig 324, fase 1 da central de impressão): o PC que imprime as impressoras
// ligadas nele. Antes, no modo local, o servidor imprimia TODA a fila pelo Windows dele — a USB de
// um PDV, do PC do delivery ou da cozinha nunca saía ("OpenPrinter falhou"). Aqui: a credencial da
// estação, a fila que cada um pega, a confirmação só da própria estação, o "Ligada em" e o
// pareamento pelo código. Postgres real (a regra é SQL).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('estacao-impressao.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

const hash = (s: string) => createHash('sha256').update(s).digest('hex');

descrever('estação de impressão (Postgres)', () => {
  let pool: Pool;
  let equip: EquipamentoService;
  let fila: ProducaoPedidoService;
  const q = (s: string, p: any[] = []) => pool.query(s, p);

  const T = randomUUID();
  const LOJA_1 = randomUUID();
  const LOJA_2 = randomUUID();
  const S1 = randomUUID(); // estação do PC do delivery
  const S2 = randomUUID(); // estação de um PDV
  const S_REVOGADA = randomUUID();
  const PDV = randomUUID(); // terminal de PDV com o MESMO segredo: não é estação
  const SEGREDO = 'segredo-da-estacao-' + randomUUID();
  const IMP_S1 = randomUUID(); // USB no PC do delivery
  const IMP_S2 = randomUUID(); // USB no PDV
  const IMP_SERVIDOR = randomUUID(); // USB no servidor da loja
  const IMP_REDE = randomUUID(); // rede, sem estação
  const IMP_LOJA2 = randomUUID();

  const equipamento = (id: string, tipo: string, extra: Record<string, any> = {}) => {
    const cols = { id, tenant_id: T, unidade_id: LOJA_1, tipo, nome: tipo + ' ' + id.slice(0, 4), token: 'tok-' + randomUUID(), ...extra };
    const nomes = Object.keys(cols);
    return q(
      `insert into equipamento (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(cols),
    );
  };
  const job = async (equipamentoId: string) =>
    (await q(
      `insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo)
       values ($1,$2,$3,'cliente','cupom') returning id`,
      [T, LOJA_1, equipamentoId],
    )).rows[0].id as string;
  const situacao = async (id: string) =>
    (await q(`select status, claim_por from impressao_job where id = $1`, [id])).rows[0];

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    // Só-nuvem, ausente no banco do CI (montado como servidor local): o salvar impressora pergunta
    // por ela se o servidor da loja está ativo (edgeAtivo).
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`);
    const db = drizzle(pool, { schema }) as any;
    equip = new EquipamentoService(db, { registrar: async () => undefined } as any);
    fila = Object.create(ProducaoPedidoService.prototype);
    (fila as any).db = db;
    (fila as any).agentesVistos = new Map(); // Object.create não roda os inicializadores de campo
    await q(`insert into empresa (id, nome) values ($1, 'teste estacao')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$3,'Loja 1'), ($2,$3,'Loja 2')`, [LOJA_1, LOJA_2, T]);
    await equipamento(S1, 'estacao_impressao', { segredo_hash: hash(SEGREDO), pareado_em: new Date() });
    await equipamento(S2, 'estacao_impressao', { segredo_hash: hash('outro-' + SEGREDO), pareado_em: new Date() });
    await equipamento(S_REVOGADA, 'estacao_impressao', {
      segredo_hash: hash(SEGREDO), ativo: false, revogado_em: new Date(),
    });
    await equipamento(PDV, 'pdv', { segredo_hash: hash(SEGREDO) });
    await equipamento(IMP_S1, 'impressora', { conexao: 'local', dispositivo: 'MP-4200 TH', estacao_id: S1, faz_cupom: true });
    await equipamento(IMP_S2, 'impressora', { conexao: 'local', dispositivo: 'EPSON', estacao_id: S2, faz_cupom: true });
    await equipamento(IMP_SERVIDOR, 'impressora', { conexao: 'local', dispositivo: 'EPSON CAIXA 2', faz_cupom: true });
    await equipamento(IMP_REDE, 'impressora', { conexao: 'rede', host: '10.0.0.9', faz_producao: true });
    await equipamento(IMP_LOJA2, 'impressora', { conexao: 'local', dispositivo: 'X', unidade_id: LOJA_2 });
  });

  afterAll(async () => {
    if (!pool) return;
    await q('delete from impressao_job where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from impressora_status where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from estacao_status where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from equipamento where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from unidade where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  beforeEach(() => q('delete from impressao_job where tenant_id = $1', [T]));

  describe('credencial (validarEstacao)', () => {
    it('estação pareada com o segredo certo: vale', async () => {
      expect((await equip.validarEstacao(S1, SEGREDO))?.id).toBe(S1);
    });
    it('segredo errado, sem segredo ou id malformado: não vale', async () => {
      expect(await equip.validarEstacao(S1, 'errado')).toBeNull();
      expect(await equip.validarEstacao(S1, null)).toBeNull();
      expect(await equip.validarEstacao('nao-e-uuid', SEGREDO)).toBeNull();
    });
    it('estação revogada: não vale, mesmo com o segredo certo', async () => {
      expect(await equip.validarEstacao(S_REVOGADA, SEGREDO)).toBeNull();
    });
    it('terminal de PDV com o mesmo segredo não é estação: não vale', async () => {
      expect(await equip.validarEstacao(PDV, SEGREDO)).toBeNull();
    });
  });

  describe('quem pega cada impressão (jobsPendentes)', () => {
    it('a estação pega SÓ as impressoras ligadas nela, e reserva em nome dela', async () => {
      const j1 = await job(IMP_S1);
      await job(IMP_S2);
      await job(IMP_SERVIDOR);
      await job(IMP_REDE);
      const pegos = await fila.jobsPendentes(T, LOJA_1, { estacaoId: S1 });
      expect(pegos.map((x: any) => x.id)).toEqual([j1]);
      expect(pegos[0].dispositivo).toBe('MP-4200 TH');
      // A reserva leva a marca da TENTATIVA (IMP-R3-02, rodada 3): '<quem>#<16 letras>', devolvida na fila.
      expect((await situacao(j1)).claim_por).toBe(`estacao:${S1}#${pegos[0].tentativa}`);
      expect(pegos[0].tentativa).toMatch(/^[0-9a-f]{16}$/);
    });

    it('o token de sempre (servidor da loja / agente antigo) NÃO pega impressora de estação', async () => {
      await job(IMP_S1);
      await job(IMP_S2);
      const servidor = await job(IMP_SERVIDOR);
      const rede = await job(IMP_REDE);
      const pegos = await fila.jobsPendentes(T, LOJA_1, { maquina: 'CAIXA-1', dispositivos: ['EPSON CAIXA 2', 'MP-4200 TH', 'EPSON'] });
      expect(pegos.map((x: any) => x.id).sort()).toEqual([servidor, rede].sort());
    });

    it('sem se identificar (agente mais antigo): também não pega impressora de estação', async () => {
      await job(IMP_S1);
      const servidor = await job(IMP_SERVIDOR);
      const pegos = await fila.jobsPendentes(T, LOJA_1);
      expect(pegos.map((x: any) => x.id)).toEqual([servidor]);
    });
  });

  describe('confirmações: só da própria estação', () => {
    it('a estação confirma a dela; a de outra é recusada e fica como estava', async () => {
      const dela = await job(IMP_S1);
      const doServidor = await job(IMP_SERVIDOR);
      await fila.jobsPendentes(T, LOJA_1, { estacaoId: S1 });
      await expect(fila.marcarImpresso(T, doServidor, null, S1)).rejects.toThrow(/desta estação/);
      expect((await situacao(doServidor)).status).toBe('pendente');
      await fila.marcarImpresso(T, dela, 'qualquer-nome', S1);
      expect((await situacao(dela)).status).toBe('impresso');
      // A estação não "aprende" máquina: a impressora dela já está no cadastro.
      const imp = await q('select agente_maquina from equipamento where id = $1', [IMP_S1]);
      expect(imp.rows[0].agente_maquina).toBeNull();
    });

    it('erro: a estação não marca erro na impressão de outra estação', async () => {
      const daS1 = await job(IMP_S1);
      await fila.jobsPendentes(T, LOJA_1, { estacaoId: S1 }); // o erro vale só para o reservado (rodada 3)
      await expect(fila.marcarErro(T, daS1, 'sem papel', false, S2)).rejects.toThrow(/desta estação/);
      expect((await situacao(daS1)).status).toBe('enviando');
      await fila.marcarErro(T, daS1, 'sem papel', false, S1);
      expect((await q('select tentativas, erro from impressao_job where id = $1', [daS1])).rows[0]).toEqual({ tentativas: 1, erro: 'sem papel' });
    });

    it('devolver: só a estação que reservou devolve', async () => {
      const j = await job(IMP_S1);
      await fila.jobsPendentes(T, LOJA_1, { estacaoId: S1 });
      await fila.devolverJob(T, j, null, S2);
      expect((await situacao(j)).status).toBe('enviando');
      await fila.devolverJob(T, j, null, S1);
      expect((await situacao(j)).status).toBe('pendente');
    });
  });

  describe('"Ligada em" no cadastro da impressora', () => {
    it('liga a impressora na estação e devolve no formato público', async () => {
      const r: any = await equip.salvarImpressora(T, { id: IMP_SERVIDOR, estacaoId: S2 });
      expect(r.estacaoId).toBe(S2);
      // Editar outro campo sem mandar a estação mantém a ligação (V16).
      const r2: any = await equip.salvarImpressora(T, { id: IMP_SERVIDOR, vias: 2 });
      expect(r2.estacaoId).toBe(S2);
      // Vazio volta para o servidor da loja.
      const r3: any = await equip.salvarImpressora(T, { id: IMP_SERVIDOR, estacaoId: null });
      expect(r3.estacaoId).toBeNull();
    });

    it('recusa estação revogada, de outra loja, inexistente ou que não é estação', async () => {
      await expect(equip.salvarImpressora(T, { id: IMP_SERVIDOR, estacaoId: S_REVOGADA })).rejects.toThrow(/revogada/);
      await expect(equip.salvarImpressora(T, { id: IMP_LOJA2, estacaoId: S1 })).rejects.toThrow(/outra loja/);
      await expect(equip.salvarImpressora(T, { id: IMP_SERVIDOR, estacaoId: randomUUID() })).rejects.toThrow(/não encontrada/);
      await expect(equip.salvarImpressora(T, { id: IMP_SERVIDOR, estacaoId: PDV })).rejects.toThrow(/não encontrada/);
    });
  });

  it('pareamento pelo código de 6 dígitos: a estação recebe o segredo e passa a valer', async () => {
    const nova = randomUUID();
    await equipamento(nova, 'estacao_impressao');
    expect(await equip.validarEstacao(nova, 'qualquer')).toBeNull(); // sem parear: nada vale
    const { codigo } = await equip.gerarCodigo(T, nova, randomUUID(), 'presidente');
    const par: any = await equip.parearPorCodigo(codigo);
    expect(par.terminalId).toBe(nova);
    expect((await equip.validarEstacao(nova, par.segredo))?.id).toBe(nova);
  });

  // PR 3: o serviço da estação avisa "parou no meio" e bate a cada minuto.
  describe('cupom interrompido e batida da estação (mig 325)', () => {
    const conteudo = async (id: string) =>
      (await q(`select status, erro, conteudo, tentativas from impressao_job where id = $1`, [id])).rows[0];

    it('interrompido: só a estação que reservou; volta sem gastar tentativa, com a marca uma vez', async () => {
      const id = (await q(
        `insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo) values ($1,$2,$3,'cliente','PEDIDO 452') returning id`,
        [T, LOJA_1, IMP_S1],
      )).rows[0].id as string;
      await fila.jobsPendentes(T, LOJA_1, { estacaoId: S1 });
      await expect(fila.marcarInterrompido(T, id, 'sem papel', S2)).rejects.toThrow(/desta estação/);
      await fila.marcarInterrompido(T, id, 'sem papel', S1);
      const j = await conteudo(id);
      expect(j).toMatchObject({ status: 'pendente', erro: 'interrompido: sem papel', tentativas: 0 });
      expect(j.conteudo).toBe('@CB *** REIMPRESSÃO ***\n@C cupom interrompido (sem papel)\nPEDIDO 452');
      // Parou de novo: a marca não se repete. Fora da reserva (já pendente): recusa.
      await expect(fila.marcarInterrompido(T, id, 'tampa aberta', S1)).rejects.toThrow(/desta estação/);
      await fila.jobsPendentes(T, LOJA_1, { estacaoId: S1 });
      await fila.marcarInterrompido(T, id, 'tampa aberta', S1);
      expect((await conteudo(id)).conteudo.split('REIMPRESS').length - 1).toBe(1);
    });

    it('batida: grava o sinal e os estados SÓ das impressoras desta estação; "desde quando" muda só na mudança', async () => {
      await fila.batidaEstacao(T, LOJA_1, S1, {
        versao: '1.30.4', maquina: 'PC-DELIVERY', impressoras: ['MP-4200 TH', 'Microsoft Print to PDF'],
        estados: [
          { equipamentoId: IMP_S1, estado: 'sem_papel', detalhe: 'sem papel' },
          { equipamentoId: IMP_S2, estado: 'erro', detalhe: 'de outra estação: ignorado' },
          { equipamentoId: IMP_SERVIDOR, estado: 'tampa_aberta' }, // do servidor: ignorado
          { equipamentoId: IMP_S1, estado: 'inventado' }, // estado que não existe: ignorado
        ],
      });
      const sinal = (await q(`select versao, maquina, impressoras, visto_em from estacao_status where equipamento_id = $1`, [S1])).rows[0];
      expect(sinal).toMatchObject({ versao: '1.30.4', maquina: 'PC-DELIVERY', impressoras: ['MP-4200 TH', 'Microsoft Print to PDF'] });
      const estado = async (id: string) =>
        (await q(`select estado, estado_em from impressora_status where equipamento_id = $1`, [id])).rows[0];
      const a = await estado(IMP_S1);
      expect(a.estado).toBe('sem_papel');
      expect(await estado(IMP_S2)).toBeUndefined();
      expect(await estado(IMP_SERVIDOR)).toBeUndefined();
      await new Promise((r) => setTimeout(r, 20));
      await fila.batidaEstacao(T, LOJA_1, S1, { estados: [{ equipamentoId: IMP_S1, estado: 'sem_papel', detalhe: 'sem papel' }] });
      expect(new Date((await estado(IMP_S1)).estado_em).getTime()).toBe(new Date(a.estado_em).getTime());
      await fila.batidaEstacao(T, LOJA_1, S1, { estados: [{ equipamentoId: IMP_S1, estado: 'pronta' }] });
      expect(new Date((await estado(IMP_S1)).estado_em).getTime()).toBeGreaterThan(new Date(a.estado_em).getTime());
    });
  });

  // PR 5: a tela de Equipamentos mostra a estação (no ar / fora / nunca pareou), o "Ligada em" e o
  // que cada impressora respondeu.
  describe('o que a tela de Equipamentos recebe', () => {
    const daLista = async (id: string) => ((await equip.listar(T)) as any[]).find((e) => e.id === id);
    const modoAntes = process.env.EDGE_MODE;
    afterEach(() => {
      if (modoAntes === undefined) delete process.env.EDGE_MODE;
      else process.env.EDGE_MODE = modoAntes;
    });

    it('a estação vem com o último sinal e "pareado"; a que nunca pareou, sem sinal', async () => {
      await fila.batidaEstacao(T, LOJA_1, S1, { versao: '1.30.4', maquina: 'PC-DELIVERY', impressoras: ['MP-4200 TH'] });
      const s1 = await daLista(S1);
      expect(s1).toMatchObject({ pareado: true, estacao: { versao: '1.30.4', maquina: 'PC-DELIVERY', impressoras: ['MP-4200 TH'] } });
      expect(Date.now() - new Date(s1.estacao.vistoEm).getTime()).toBeLessThan(60_000);
      const nunca = randomUUID();
      await equipamento(nunca, 'estacao_impressao');
      expect(await daLista(nunca)).toMatchObject({ pareado: false, estacao: null });
      // Só a estação leva o "pareado": o resto da lista sai como antes.
      expect(await daLista(PDV)).not.toHaveProperty('pareado');
      expect((await daLista(IMP_S1)).estacaoId).toBe(S1);
    });

    it('na nuvem, a estação que bate no servidor da loja aparece pela saúde dele', async () => {
      process.env.EDGE_MODE = 'false';
      const SRV = randomUUID();
      const visto = new Date().toISOString();
      await q(
        `insert into edge_status (equipamento_id, tenant_id, unidade_id, saude, recebido_em) values ($1,$2,$3,$4::jsonb, now())`,
        [SRV, T, LOJA_1, JSON.stringify({ estacoes: [{ id: S2, nome: 'Estação PDV', versao: '1.30.4', maquina: 'PC-CAIXA1', vistoEm: visto }] })],
      );
      try {
        expect((await daLista(S2)).estacao).toMatchObject({ maquina: 'PC-CAIXA1', versao: '1.30.4', vistoEm: visto });
      } finally {
        await q('delete from edge_status where equipamento_id = $1', [SRV]);
      }
    });

    it('com servidor da loja ativo, a nuvem não cria estação nem gera o código dela (o pareamento é lá)', async () => {
      process.env.EDGE_MODE = 'false';
      const SRV = randomUUID();
      await q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, recebido_em) values ($1,$2,$3, now())`, [SRV, T, LOJA_1]);
      try {
        await expect(equip.criar(T, randomUUID(), 'presidente', { tipo: 'estacao_impressao', nome: 'Estação X', unidadeId: LOJA_1 } as any))
          .rejects.toThrow(/servidor local/);
        await expect(equip.gerarCodigo(T, S1, randomUUID(), 'presidente')).rejects.toThrow(/servidor local/);
      } finally {
        await q('delete from edge_status where equipamento_id = $1', [SRV]);
      }
      // Sem servidor ativo (ou no próprio servidor da loja): cria e gera.
      process.env.EDGE_MODE = 'true';
      const nova: any = await equip.criar(T, randomUUID(), 'presidente', { tipo: 'estacao_impressao', nome: 'Estação Y', unidadeId: LOJA_1 } as any);
      expect(nova.tipo).toBe('estacao_impressao');
      expect((await equip.gerarCodigo(T, nova.id, randomUUID(), 'presidente')).codigo).toMatch(/^\d{6}$/);
    });

    it('criar impressora já "Ligada em" uma estação; a estação é conferida', async () => {
      process.env.EDGE_MODE = 'true';
      const imp: any = await equip.criar(T, randomUUID(), 'presidente', {
        tipo: 'impressora', nome: 'Delivery', unidadeId: LOJA_1, conexao: 'local', dispositivo: 'MP-4200 TH', estacaoId: S1, fazCupom: true,
      } as any);
      expect(imp.estacaoId).toBe(S1);
      await expect(equip.criar(T, randomUUID(), 'presidente', {
        tipo: 'impressora', nome: 'Errada', unidadeId: LOJA_1, conexao: 'local', dispositivo: 'X', estacaoId: S_REVOGADA,
      } as any)).rejects.toThrow(/revogada/);
      // O "Ligada em" é só da impressora: outro tipo não grava estação.
      const kds: any = await equip.criar(T, randomUUID(), 'presidente', { tipo: 'kds', nome: 'KDS', unidadeId: LOJA_1, estacaoId: S1 } as any);
      expect(kds.estacaoId).toBeNull();
    });

    it('estado das impressoras: o que a impressora respondeu, e na nuvem o que o servidor da loja mandou', async () => {
      process.env.EDGE_MODE = 'true';
      await fila.batidaEstacao(T, LOJA_1, S1, { versao: '1.30.4', estados: [{ equipamentoId: IMP_S1, estado: 'sem_papel', detalhe: 'sem papel' }] });
      const local = ((await fila.estadoImpressoras(T, LOJA_1)) as any[]).find((x) => x.id === IMP_S1);
      expect(local).toMatchObject({ estado: 'sem_papel', estadoDetalhe: 'sem papel', estacaoId: S1 });
      expect(local.estadoEm).toBeTruthy();

      process.env.EDGE_MODE = 'false';
      const SRV = randomUUID();
      await q(
        `insert into edge_status (equipamento_id, tenant_id, unidade_id, saude, recebido_em) values ($1,$2,$3,$4::jsonb, now())`,
        [SRV, T, LOJA_1, JSON.stringify({ impressorasComAviso: [{ id: IMP_REDE, nome: 'Cozinha', estado: 'papel_acabando', detalhe: null, desde: '2026-10-15T21:12:00.000Z' }] })],
      );
      try {
        const nuvem = ((await fila.estadoImpressoras(T, LOJA_1)) as any[]).find((x) => x.id === IMP_REDE);
        expect(nuvem).toMatchObject({ estado: 'papel_acabando', estadoEm: '2026-10-15T21:12:00.000Z', origem: 'servidor_local' });
      } finally {
        await q('delete from edge_status where equipamento_id = $1', [SRV]);
      }
    });
  });

  // PR 4a: a fila ANTIGA (mig 326, decisão do dono) e o que o painel do PC recebe.
  describe('fila antiga da estação (mig 326)', () => {
    const auditados: any[] = [];
    beforeAll(() => {
      (fila as any).auditoria = { registrar: async (a: any) => void auditados.push(a) };
    });
    const antigo = async (equipamentoId: string, minutos: number, conteudo = '@CB SENHA 452\n@LRX-burger|1\n---') =>
      (await q(
        `insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo, criado_em)
         values ($1,$2,$3,'cliente',$4, now() - make_interval(mins => $5)) returning id`,
        [T, LOJA_1, equipamentoId, conteudo, minutos],
      )).rows[0].id as string;

    it('o cupom com mais de 10 min NÃO sai sozinho para a estação; o novo sai; o do servidor da loja não muda', async () => {
      const novo = await antigo(IMP_S1, 2);
      const velho = await antigo(IMP_S1, 15);
      const doServidor = await antigo(IMP_SERVIDOR, 15);
      const pegos = (await fila.jobsPendentes(T, LOJA_1, { estacaoId: S1 })).map((x: any) => x.id);
      expect(pegos).toEqual([novo]);
      expect((await situacao(velho)).status).toBe('pendente');
      // O servidor da loja (sem estação) não tem painel para perguntar: imprime como sempre.
      expect((await fila.jobsPendentes(T, LOJA_1, { maquina: 'SERVIDOR' })).map((x: any) => x.id)).toContain(doServidor);
    });

    it('o painel lista os retidos (só desta estação), com o resumo do cupom', async () => {
      const velho = await antigo(IMP_S1, 20);
      await antigo(IMP_S2, 20); // de outra estação
      const lista: any[] = await fila.retidosDaEstacao(T, S1);
      expect(lista.map((x) => x.id)).toEqual([velho]);
      expect(lista[0]).toMatchObject({ equipamentoId: IMP_S1, resumo: 'SENHA 452 · X-burger 1' });
    });

    it('imprimir: libera os escolhidos (saem na hora); descartar: tira da fila; tudo auditado', async () => {
      const a = await antigo(IMP_S1, 30);
      const b = await antigo(IMP_S1, 30);
      expect(await fila.decidirRetidos(T, S1, { acao: 'imprimir', ids: [a] })).toEqual({ feitos: 1 });
      expect((await fila.jobsPendentes(T, LOJA_1, { estacaoId: S1 })).map((x: any) => x.id)).toEqual([a]);
      // A estação lê a lista e o diálogo manda os ids que mostrou (rodada 4: descartar sem ids é recusado — IMP-R2-04).
      const vistos = (await fila.retidosDaEstacao(T, S1)).map((x: any) => String(x.id));
      expect(await fila.decidirRetidos(T, S1, { acao: 'descartar', ids: vistos })).toEqual({ feitos: 1 }); // o b
      const d = (await q(`select status, erro from impressao_job where id = $1`, [b])).rows[0];
      expect(d).toEqual({ status: 'descartado', erro: 'descartado na estação (fila antiga)' });
      expect(await fila.retidosDaEstacao(T, S1)).toEqual([]);
      expect(auditados.map((x) => x.acao)).toEqual(['liberou_fila_antiga', 'descartou_fila_antiga']);
      // Decidir de novo não mexe em nada (já liberado / já descartado).
      expect(await fila.decidirRetidos(T, S1, { acao: 'descartar', ids: [a, b] })).toEqual({ feitos: 0 });
    });

    it('IMP-R1-22: a limpeza diária não apaga o retido que espera a decisão da estação (até 30 dias); o resto segue a regra', async () => {
      const dia = 24 * 60;
      const retido3d = await antigo(IMP_S1, 3 * dia); // loja fechada no fim de semana: espera a decisão
      const retido31d = await antigo(IMP_S1, 31 * dia); // a estação sumiu de vez: sai
      const liberado3d = await antigo(IMP_S1, 3 * dia);
      // Liberado há 3 dias e não saiu: órfão. (O liberado AGORA conta da liberação — IMP-R2-03, no teste abaixo.)
      await q(`update impressao_job set liberado_em = now() - interval '3 days' where id = $1`, [liberado3d]);
      const doServidor3d = await antigo(IMP_SERVIDOR, 3 * dia); // sem estação: órfão de 2 dias, como sempre
      const novo = await antigo(IMP_S1, 30);
      await fila.expurgarFilaImpressao();
      const vivos = (await q(`select id from impressao_job where id = any($1::uuid[])`, [[retido3d, retido31d, liberado3d, doServidor3d, novo]])).rows.map(
        (x: any) => x.id,
      );
      expect(vivos.sort()).toEqual([retido3d, novo].sort());
      expect((await fila.retidosDaEstacao(T, S1)).map((x: any) => x.id)).toContain(retido3d);
    });

    // IMP-R2-03 (rodada 2, 29/11/2026): o retido de 3 dias LIBERADO agora (a estação já o reservou e está imprimindo) saía da
    // fila no corte do dia — a confirmação não achava mais o trabalho. O prazo conta da liberação e a reserva vigente fica.
    it('IMP-R2-03: a limpeza não apaga o cupom antigo recém-liberado nem a reserva vigente', async () => {
      const dia = 24 * 60;
      const liberadoAgora = await antigo(IMP_S1, 3 * dia);
      await q(`update impressao_job set liberado_em = now(), status = 'enviando', claim_por = $2, claim_ate = now() + interval '90 seconds' where id = $1`, [
        liberadoAgora,
        `estacao:${S1}`,
      ]);
      const liberadoPendente = await antigo(IMP_S1, 3 * dia);
      await q(`update impressao_job set liberado_em = now() - interval '1 hour' where id = $1`, [liberadoPendente]);
      await fila.expurgarFilaImpressao();
      const vivos = (await q(`select id from impressao_job where id = any($1::uuid[])`, [[liberadoAgora, liberadoPendente]])).rows.map((x: any) => x.id);
      expect(vivos.sort()).toEqual([liberadoAgora, liberadoPendente].sort());
    });

    // IMP-R2-04 (rodada 2): a estação mostra os 100 mais antigos e pergunta "descartar 100?"; sem ids, o servidor descartava os
    // 101. Rodada 4: descartar (o que não volta) só com os ids que o diálogo mostrou — sem ids, a recusa que pede para atualizar.
    it('IMP-R2-04: descartar com os ids da lista descarta os 100, não o 101º; sem ids é recusado e nada sai', async () => {
      await q(`delete from impressao_job where tenant_id = $1`, [T]);
      const ids: string[] = [];
      for (let i = 0; i < 101; i++) ids.push(await antigo(IMP_S1, 300 - i)); // o 101º é o mais novo
      const lista = (await fila.retidosDaEstacao(T, S1)).map((x: any) => String(x.id));
      expect(lista.length).toBe(100);
      await expect(fila.decidirRetidos(T, S1, { acao: 'descartar' })).rejects.toThrow(/atualize a estação/);
      expect((await situacao(ids[0])).status).toBe('pendente');
      expect(await fila.decidirRetidos(T, S1, { acao: 'descartar', ids: lista })).toEqual({ feitos: 100 });
      expect((await situacao(ids[100])).status).toBe('pendente');
      expect((await situacao(ids[0])).status).toBe('descartado');
    });

    // IMP-R2-04 (rodada 4, 30/11/2026): a estação ANTIGA (sem ids) com a confirmação aberta; o ciclo de leitura (a cada 30 s)
    // relê a lista depois de uma liberação no meio — o 101º, que o diálogo não mostrava, entra na lista nova. O descarte sem ids
    // descartava 100 com ele. Agora recusa (e nada sai); o 101º continua esperando a decisão.
    it('IMP-R2-04: a releitura do ciclo com a confirmação aberta — o descarte sem ids não leva o 101º que o diálogo não mostrou', async () => {
      await q(`delete from impressao_job where tenant_id = $1`, [T]);
      const ids: string[] = [];
      for (let i = 0; i < 101; i++) ids.push(await antigo(IMP_S1, 300 - i)); // o 101º é o mais novo
      const doDialogo = (await fila.retidosDaEstacao(T, S1)).map((x: any) => String(x.id)); // o diálogo mostra estes 100
      expect(doDialogo).not.toContain(ids[100]);
      expect(await fila.decidirRetidos(T, S1, { acao: 'imprimir', ids: ids.slice(0, 3) })).toEqual({ feitos: 3 }); // liberação no meio
      expect((await fila.retidosDaEstacao(T, S1)).map((x: any) => String(x.id))).toContain(ids[100]); // o ciclo releu: o 101º entrou
      await expect(fila.decidirRetidos(T, S1, { acao: 'descartar' })).rejects.toMatchObject({ status: 409 });
      expect((await situacao(ids[100])).status).toBe('pendente');
      expect((await q(`select count(*)::int as n from impressao_job where tenant_id = $1 and status = 'descartado'`, [T])).rows[0].n).toBe(0);
    });

    // DP-1 (conferência da rodada 2, 30/11/2026): o "Imprimir todos" da estação ia SEM ids e o servidor liberava a fila antiga
    // INTEIRA — o 101º, o 300º e os que entraram depois da leitura —, o risco que ela existe para evitar. E o que estava
    // "enviando" com a reserva vencida (o papel pode ter saído) saía como original.
    it('DP-1: imprimir todos sem ids libera só os 100 da lista; o enviando vencido sai com a marca de reimpressão', async () => {
      await q(`delete from impressao_job where tenant_id = $1`, [T]);
      const ids: string[] = [];
      for (let i = 0; i < 101; i++) ids.push(await antigo(IMP_S1, 300 - i)); // o 101º é o mais novo
      await q(`update impressao_job set status = 'enviando', claim_por = $2, claim_ate = now() - interval '1 minute' where id = $1`, [ids[0], `estacao:${S1}`]);
      await fila.retidosDaEstacao(T, S1); // a lista que a estação leu
      expect(await fila.decidirRetidos(T, S1, { acao: 'imprimir' })).toEqual({ feitos: 100 });
      const linha = async (id: string) => (await q(`select status, liberado_em, conteudo from impressao_job where id = $1`, [id])).rows[0];
      expect(await linha(ids[100])).toMatchObject({ status: 'pendente', liberado_em: null }); // continua esperando a decisão
      expect((await linha(ids[1])).liberado_em).not.toBeNull();
      expect((await linha(ids[0])).conteudo).toMatch(/^@CB \*\*\* REIMPRESSÃO \*\*\*\n@C entrega anterior sem confirmação\n@CB SENHA 452/);
      expect((await linha(ids[1])).conteudo).toMatch(/^@CB SENHA 452/);
    });

    // IMP-R2-04 (rodada 3, 30/11/2026): a estação ANTIGA (sem ids) leu os 100 da lista; uma liberação no meio tirou 3 deles da
    // fila antiga e o servidor, relendo a lista NA HORA, descartava 100 com o 101º que ninguém viu. Agora vale a lista LIDA.
    it('IMP-R2-04: "imprimir todos" sem ids é a lista que a estação LEU — a liberação no meio não põe o 101º no lote; sem leitura, recusa', async () => {
      await q(`delete from impressao_job where tenant_id = $1`, [T]);
      const ids: string[] = [];
      for (let i = 0; i < 101; i++) ids.push(await antigo(IMP_S1, 300 - i)); // o 101º é o mais novo
      const fila2: any = Object.create(Object.getPrototypeOf(fila));
      Object.assign(fila2, fila, { listaLidaDaEstacao: new Map() }); // um processo novo: nada lido ainda
      await expect(fila2.decidirRetidos(T, S1, { acao: 'imprimir' })).rejects.toThrow(/Atualize a lista/);
      expect((await fila2.retidosDaEstacao(T, S1)).length).toBe(100); // a estação lê (e mostra) os 100
      expect(await fila2.decidirRetidos(T, S1, { acao: 'descartar', ids: ids.slice(0, 3) })).toEqual({ feitos: 3 }); // descarte no meio
      expect(await fila2.decidirRetidos(T, S1, { acao: 'imprimir' })).toEqual({ feitos: 97 }); // os 97 que ela leu e ainda esperam
      expect((await situacao(ids[100])).status).toBe('pendente'); // o 101º: ninguém viu, continua esperando
      expect((await q(`select liberado_em from impressao_job where id = $1`, [ids[100]])).rows[0].liberado_em).toBeNull();
      expect((await situacao(ids[0])).status).toBe('descartado'); // o descartado não é liberado
    });

    // IMP-R2-04 (conferência da rodada 2): a estação leu a lista (30), um cupom passou dos 10 min antes do clique, e o "Descartar
    // todos" (e o "Imprimir todos") mandam os 30 ids VISTOS — o novo continua esperando a decisão.
    it('IMP-R2-04: com os ids da lista lida, o cupom que entrou na fila antiga depois da leitura não é descartado nem liberado', async () => {
      await q(`delete from impressao_job where tenant_id = $1`, [T]);
      for (let i = 0; i < 30; i++) await antigo(IMP_S1, 60 - i);
      const lidos = (await fila.retidosDaEstacao(T, S1)).map((x: any) => String(x.id));
      expect(lidos).toHaveLength(30);
      const depoisDaLeitura = await antigo(IMP_S1, 11);
      expect(await fila.decidirRetidos(T, S1, { acao: 'descartar', ids: lidos })).toEqual({ feitos: 30 });
      expect((await situacao(depoisDaLeitura)).status).toBe('pendente');
      const outro = await antigo(IMP_S1, 12);
      expect(await fila.decidirRetidos(T, S1, { acao: 'imprimir', ids: [depoisDaLeitura] })).toEqual({ feitos: 1 });
      expect((await q(`select liberado_em from impressao_job where id = $1`, [outro])).rows[0].liberado_em).toBeNull();
    });

    // O ícone do Windows (RegemEstacao.cs, compilado no instalador): os dois "todos" mandam os ids da lista que a pessoa viu e
    // perguntam antes (IMP-R2-04 e DP-1). O compilador de verdade roda em estacao-instalador.spec.ts (só no Windows).
    it('IMP-R2-04 e DP-1: no ícone, "Imprimir todos" e "Descartar todos" mandam os ids vistos, com confirmação — nunca sem ids', () => {
      const cs = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'bandeja', 'RegemEstacao.cs'), 'utf8').replace(/\r\n/g, '\n');
      expect(cs).not.toMatch(/Retidos\("imprimir", null\)/);
      expect(cs).not.toMatch(/Retidos\("descartar", null\)/);
      const botao = (nome: string) => {
        const i = cs.indexOf(`Configurar(${nome}, `);
        return cs.slice(i, cs.indexOf('});', i) + 3);
      };
      const daLista = /List<string> ids = new List<string>\(\);\s*foreach \(Dictionary<string, object> r in listaRetidos\) ids\.Add\(E\.Txt\(r, "id"\)\);/;
      expect(botao('todos')).toMatch(daLista);
      expect(botao('todos')).toMatch(/if \(ids\.Count > 0 && ConfirmarImprimir\(ids\.Count\)\) dona\.Retidos\("imprimir", ids\);/);
      expect(botao('descartarTodos')).toMatch(daLista);
      expect(botao('descartarTodos')).toMatch(/if \(ids\.Count > 0 && Confirmar\(ids\.Count\)\) dona\.Retidos\("descartar", ids\);/);
      expect(cs).toMatch(/static bool ConfirmarImprimir\(int n\)[\s\S]{0,300}MessageBoxDefaultButton\.Button2\) == DialogResult\.Yes;/);
      expect([...cs].filter((c) => c.charCodeAt(0) > 127)).toEqual([]); // o csc lê na página de código do Windows
      // O serviço da estação repassa os ids do ícone (até 200). Rodada 4 (IMP-R2-04): SEMPRE com ids — sem eles, recusa
      // (`idsDaDecisaoDaFilaAntiga`, pc-da-loja-r4.spec.ts).
      const js = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'estacao-impressao.mjs'), 'utf8');
      expect(js).toMatch(/api\('POST', '\/impressao\/estacao\/retidos', \{ acao, ids: escolha\.ids \}, 15000\)/);
    });

    // "Marcar todos" (pedido do dono, 06/12/2026: com a impressora pausada a fila antiga acumula, e marcar um por um dá trabalho).
    // O botão SÓ marca: imprimir ou descartar continua nos botões "os marcados", com a pergunta. Com tudo marcado vira "Desmarcar
    // todos". A lista refeita (chegou ou saiu um cupom) guarda as marcas pelo id, e o cupom novo entra desmarcado — só se marca o
    // que a pessoa viu. Com a lista inteira marcada, "Imprimir os marcados" pergunta como o "Imprimir todos" (DP-1), senão o
    // "Marcar todos" seria um "Imprimir todos" sem a pergunta. O clique de verdade no painel compilado (UI Automation, com o
    // serviço falso) ficou registrado no PR.
    it('"Marcar todos" no ícone: só marca a lista vista, alterna o texto, guarda as marcas pelo id e não pula a pergunta do imprimir', () => {
      const cs = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'bandeja', 'RegemEstacao.cs'), 'utf8').replace(/\r\n/g, '\n');
      const trecho = (de: string, ate: string) => {
        const i = cs.indexOf(de);
        expect(i).toBeGreaterThan(-1);
        return cs.slice(i, cs.indexOf(ate, i));
      };
      expect(cs).toContain('Configurar(bMarcarTodos, "Marcar todos", delegate { MarcarTodos(); });');
      expect(cs).toMatch(/br\.Controls\.AddRange\(new Control\[\] \{ bMarcarTodos, todos, marcados, descartar, descartarTodos \}\);/);
      // Só marca (nenhuma chamada ao serviço) e alterna: tudo marcado → desmarca tudo.
      const marcar = trecho('void MarcarTodos()', 'void TextoDoMarcarTodos()');
      expect(marcar).toMatch(/bool marcar = !TodosMarcados\(\);\s*for \(int i = 0; i < retidos\.Items\.Count; i\+\+\) retidos\.SetItemChecked\(i, marcar\);/);
      expect(marcar).not.toMatch(/Retidos\(|Executar\(/);
      expect(cs).toMatch(/return retidos\.Items\.Count > 0 && retidos\.CheckedIndices\.Count == retidos\.Items\.Count;/);
      expect(cs).toMatch(/bMarcarTodos\.Text = TodosMarcados\(\) \? "Desmarcar todos" : "Marcar todos";/);
      // O texto acompanha a marca à mão (o ItemCheck vem ANTES da mudança: o texto se refaz depois) e cada leitura.
      expect(cs).toMatch(/retidos\.ItemCheck \+= delegate \{ if \(IsHandleCreated\) BeginInvoke\(new MethodInvoker\(TextoDoMarcarTodos\)\); \};/);
      // A lista refeita: as marcas seguem o id (nunca a posição) e o cupom novo entra desmarcado.
      const refazer = trecho('if (sb.ToString() != assinaturaRetidos)', 'grupoRetidos.Visible');
      expect(refazer).toMatch(/foreach \(int i in retidos\.CheckedIndices\) if \(i < idsRetidosNaTela\.Count\) marcadosAntes\.Add\(idsRetidosNaTela\[i\]\);/);
      expect(refazer).toMatch(/idsRetidosNaTela\.Add\(id\);\s*retidos\.Items\.Add\([^\n]*, marcadosAntes\.Contains\(id\)\);/);
      expect(refazer).toMatch(/\}\s*TextoDoMarcarTodos\(\);\s*$/);
      // Imprimir os marcados com a lista inteira marcada pergunta; o descarte dos marcados pergunta sempre.
      expect(trecho('Configurar(marcados, ', '});')).toMatch(/if \(ids\.Count > 0 && \(!TodosMarcados\(\) \|\| ConfirmarImprimir\(ids\.Count\)\)\) dona\.Retidos\("imprimir", ids\);/);
      expect(trecho('Configurar(descartar, ', '});')).toMatch(/if \(ids\.Count > 0 && Confirmar\(ids\.Count\)\) dona\.Retidos\("descartar", ids\);/);
      expect([...cs].filter((c) => c.charCodeAt(0) > 127)).toEqual([]); // o csc lê na página de código do Windows
    });

    it('uma estação não decide a fila de outra; ação desconhecida é recusada', async () => {
      const daS1 = await antigo(IMP_S1, 30);
      expect(await fila.decidirRetidos(T, S2, { acao: 'descartar', ids: [daS1] })).toEqual({ feitos: 0 });
      expect((await situacao(daS1)).status).toBe('pendente');
      await expect(fila.decidirRetidos(T, S1, { acao: 'apagar' })).rejects.toThrow('Ação inválida');
    });

    it('a batida devolve as impressoras ligadas na estação (o painel mostra cada uma)', async () => {
      const r: any = await fila.batidaEstacao(T, LOJA_1, S1, { versao: 'teste' });
      expect(r.ok).toBe(true);
      const ids = r.impressoras.map((x: any) => x.id);
      expect(ids).toContain(IMP_S1);
      for (const deFora of [IMP_S2, IMP_SERVIDOR, IMP_REDE, IMP_LOJA2]) expect(ids).not.toContain(deFora);
      expect(r.impressoras.find((x: any) => x.id === IMP_S1)).toMatchObject({ conexao: 'local', dispositivo: 'MP-4200 TH' });
      expect(JSON.stringify(r)).not.toMatch(/token|segredo/i);
      // IMP-R6-06 (rodada 6): o que cada uma faz e o modelo da etiqueta da empresa — o "Testar" do ícone escolhe o documento como o
      // painel e o Mister (a etiquetadora recebe a etiqueta de teste). Sem modelo salvo: null (o padrão do montador, 40x40).
      expect(r.impressoras.find((x: any) => x.id === IMP_S1)).toMatchObject({ fazCupom: true, fazEtiqueta: false, fazProducao: false });
      expect(r).toHaveProperty('modeloEtiqueta', null);
      await q(`insert into etiqueta_template (tenant_id, nome, campos, tamanho, codigo_tipo, padrao) values ($1, 'Padrão', '[]', '60x40', 'qr', true)`, [T]);
      try {
        const comModelo: any = await fila.batidaEstacao(T, LOJA_1, S1, { versao: 'teste' });
        expect(comModelo.modeloEtiqueta).toMatchObject({ tamanho: '60x40', codigoTipo: 'qr' });
      } finally {
        await q(`delete from etiqueta_template where tenant_id = $1`, [T]);
      }
    });

    it('o resumo do cupom é o mesmo na API e no serviço da estação', () => {
      const fonte = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'impressao-fila.mjs'), 'utf8').replace(/\r\n/g, '\n');
      const i = fonte.indexOf('export function resumoDoCupom(');
      const doServico = new Function(`${fonte.slice(i, fonte.indexOf('\n}\n', i) + 3).replace('export ', '')}\nreturn resumoDoCupom;`)();
      for (const c of [
        '@CB SENHA 452\n@LRX-burger|1\n---',
        '@CB *** REIMPRESSÃO ***\n@C cupom interrompido (sem papel)\nPEDIDO 452',
        '@QR:https://x\n@BARCODE:code128|123\n====\n\n@D2 MESA 4\nCoca',
        '',
      ]) {
        expect(doServico(c)).toBe(resumoDoCupom(c));
      }
    });
  });
});
