import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as http from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import 'reflect-metadata';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';
import { idConfigDaLoja } from '../../common/id-deterministico';
import { chaveDeTeste, fotoDeTeste } from '../estoque/destilado.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A REINSTALAÇÃO DO SERVIDOR DA LOJA, SIMULADA DE PONTA A PONTA (P2 do plano do dono de 25/10/2026: "quando o servidor é
// reinstalado não se percam os pareamentos e configs que a máquina já tem; em lojas com muitos equipamentos requer
// reconfiguração quase completa").
//
// Um banco de LOJA à parte (as migrations do instalador, EDGE_MODE=true) recebe um aparelho de cada tipo, já pareado e
// ligado, e as configurações da loja. Depois o caminho do instalador:
//   1. `sync-daemon --descarregar` (o daemon DE VERDADE) contra uma nuvem de teste que é o SyncService de verdade, sobre
//      o banco do teste (o papel da nuvem). Tem de sair 0: tudo na nuvem, nada que só exista aqui;
//   2. o banco da loja é apagado (os dados; a estrutura fica, como depois das migrations de uma instalação nova);
//   3. `sync-daemon --um-ciclo` até tudo voltar.
// O que os aparelhos e a tela leem (o segredo do pareamento, quando pareou, o PC, a impressora ligada, os perfis de
// cupom, as cores do KDS…) tem de voltar IGUAL. Se alguma coluna, filtro ou trava do sincronismo deixar algo para trás,
// este teste fica vermelho e nada é mesclado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('reinstalacao-simulada.spec: sem TEST_PG_URL — PULADO');

const BACKEND = join(__dirname, '..', '..', '..');
const DAEMON = join(BACKEND, 'edge', 'sync-daemon.mjs');
const APLICAR = join(BACKEND, 'scripts', 'apply-all-local.mjs');

jest.setTimeout(600_000);

/** Roda um processo node ASSÍNCRONO (a nuvem de teste responde neste mesmo processo). */
function rodar(args: string[], env: Record<string, string>, ms = 300_000): Promise<{ codigo: number; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, args, { cwd: BACKEND, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    p.stdout.on('data', (d) => (saida += d));
    p.stderr.on('data', (d) => (saida += d));
    const prazo = setTimeout(() => p.kill(), ms);
    p.on('close', (codigo) => {
      clearTimeout(prazo);
      resolve({ codigo: codigo ?? -1, saida });
    });
  });
}

descrever('reinstalação simulada do servidor da loja: pareamentos e configurações voltam iguais', () => {
  let nuvem: Pool;
  let loja: Pool;
  let lojaUrl = '';
  let nomeBanco = '';
  let srv: http.Server;
  let cloud = '';
  const T = randomUUID();
  const LOJA = randomUUID();
  const SERVIDOR = randomUUID();
  const TOKEN = `tok-reinst-${randomUUID()}`;
  const ctx = { tenantId: T, unidadeId: LOJA, equipamentoId: SERVIDOR, token: TOKEN };
  const rotasDesconhecidas: string[] = [];
  const conferencias: string[] = [];
  const errosDaNuvem: string[] = [];
  const ids: Record<string, string> = {};
  const umaHoraAtras = new Date(Date.now() - 3600_000).toISOString();

  const daemon = (modo: string) =>
    rodar([DAEMON, modo], {
      EDGE_DATABASE_URL: lojaUrl,
      DATABASE_URL: lojaUrl,
      CLOUD_API: cloud,
      SYNC_TOKEN: TOKEN,
      EDGE_UNIDADE_ID: LOJA,
      EDGE_MODE: 'true',
      SYNC_FETCH_RETRIES: '1',
    });

  // As colunas que os aparelhos e as telas leem — o que tem de voltar igual.
  const COLUNAS_EQUIPAMENTO = [
    'id', 'tipo', 'nome', 'token', 'unidade_id', 'ativo', 'fingerprint', 'segredo_hash', 'pareado_em', 'estacao_id',
    'impressora_padrao_id', 'pdv_main_id', 'conexao', 'dispositivo', 'papel', 'faz_cupom', 'faz_producao', 'vias',
    'imprime_ao_avancar', 'impressora_destino_id', 'setores_atendidos',
  ];
  // As medidas da cozinha (mig 622): os equipamentos, as horas combinadas e o que a equipe anotou voltam com TODAS as colunas (só o
  // carimbo do sincronismo fica de fora) — a planilha do mês de uma loja reinstalada tem de ser a mesma.
  const DA_COZINHA = ['aparelho', 'cozinha_config', 'cozinha_rotina', 'cozinha_medida', 'cozinha_decisao', 'cozinha_oleo', 'cozinha_esfriamento', 'cozinha_amostra'];
  // A manutenção preventiva (mig 627): a agenda, o que foi feito, o que foi desfeito e as paradas voltam inteiros, também a limpeza de
  // um ano atrás.
  const DA_MANUTENCAO = ['manutencao_config', 'manutencao_servico', 'manutencao_registro', 'aparelho_parada'];
  // A prova de cada destilado (mig 635): a chave da nota, as fotos, o lote e quem abriu a caixa voltam inteiros, também a do recebimento
  // desfeito — a loja reinstalada continua sabendo de onde veio cada garrafa.
  const DOS_DESTILADOS = ['destilado_entrada'];
  // O fim do dia e a doação (mig 673): o que a equipe respondeu e o que foi doado, com a entidade que levou, voltam inteiros.
  const DO_LIXO = ['lixo_resposta', 'doacao_alimento'];
  const inteiras = async (pool: Pool, tabelas: readonly string[]) => {
    const linhas: Record<string, any[]> = {};
    for (const t of tabelas) linhas[t] = (await pool.query(`select to_jsonb(x) - 'updated_at' as l from ${t} x where tenant_id = $1 order by id`, [T])).rows.map((r) => r.l);
    return linhas;
  };
  const fotografia = async (pool: Pool) => ({
    equipamento: (await pool.query(`select ${COLUNAS_EQUIPAMENTO.join(', ')} from equipamento where tenant_id = $1 and tipo <> 'servidor_local' order by id`, [T])).rows,
    delivery_config: (await pool.query(`select id, unidade_id, cupom_layout, cupom_perfis, impressao_regras, auto_aceitar from delivery_config where tenant_id = $1 order by id`, [T])).rows,
    kds_cor_config: (await pool.query(`select id, unidade_id, verde_ate_min, amarelo_ate_min, usa_preparo, usa_entregue from kds_cor_config where tenant_id = $1 order by id`, [T])).rows,
    cozinha: await inteiras(pool, DA_COZINHA),
    manutencao: await inteiras(pool, DA_MANUTENCAO),
    destilados: await inteiras(pool, DOS_DESTILADOS),
    lixo: await inteiras(pool, DO_LIXO),
  });

  beforeAll(async () => {
    nuvem = new Pool({ connectionString: URL_PG });
    // O banco da LOJA: um banco novo com as migrations do instalador (como o do CI e o de uma instalação nova).
    nomeBanco = `regem_reinst_${process.pid}_${Date.now()}`;
    await nuvem.query(`create database "${nomeBanco}"`);
    const u = new URL(URL_PG!);
    u.pathname = `/${nomeBanco}`;
    lojaUrl = u.toString();
    const mig = await rodar([APLICAR], { DATABASE_URL: lojaUrl, EDGE_MODE: 'true' });
    if (mig.codigo !== 0) throw new Error(`as migrations do banco da loja falharam:\n${mig.saida.slice(-2000)}`);
    loja = new Pool({ connectionString: lojaUrl });

    // A NUVEM: a empresa, a loja e o servidor da loja (a credencial do sincronismo).
    await nuvem.query(`insert into empresa (id, nome) values ($1, 'Teste reinstalação simulada')`, [T]);
    await nuvem.query(`insert into unidade (id, tenant_id, nome, updated_at) values ($1, $2, 'Loja Centro', $3)`, [LOJA, T, umaHoraAtras]);
    await nuvem.query(`insert into equipamento (id, tenant_id, unidade_id, tipo, nome, token) values ($1, $2, $3, 'servidor_local', 'Servidor', $4)`, [SERVIDOR, T, LOJA, TOKEN]);

    // A LOJA: a empresa e a loja (como se tivessem descido), e os aparelhos e configurações feitos nela.
    await loja.query(`insert into empresa (id, nome) values ($1, 'Teste reinstalação simulada')`, [T]);
    await loja.query(`insert into unidade (id, tenant_id, nome, updated_at) values ($1, $2, 'Loja Centro', $3)`, [LOJA, T, umaHoraAtras]);
    const equipar = async (chave: string, tipo: string, nome: string, extra: Record<string, any> = {}) => {
      const cols: Record<string, any> = { id: randomUUID(), tenant_id: T, unidade_id: LOJA, tipo, nome, token: `tok-${chave}-${randomUUID()}`, ...extra };
      const nomes = Object.keys(cols);
      await loja.query(`insert into equipamento (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(cols));
      ids[chave] = cols.id;
      return cols.id as string;
    };
    const pareado = (h: string) => ({ segredo_hash: h, pareado_em: umaHoraAtras, updated_at: umaHoraAtras });
    const estacao = await equipar('estacao', 'estacao_impressao', 'PC do delivery', { fingerprint: 'PC-DELIVERY', ...pareado('h-estacao') });
    const impressora = await equipar('impressora', 'impressora', 'Caixa delivery', {
      estacao_id: estacao, conexao: 'local', dispositivo: 'EPSON TM-T20', papel: 'cupom', faz_cupom: true, updated_at: umaHoraAtras,
    });
    const cozinha = await equipar('cozinha', 'impressora', 'Cozinha', { conexao: 'rede', papel: 'producao', faz_producao: true, vias: 2, updated_at: umaHoraAtras });
    const caixa = await equipar('caixa', 'pdv', 'Caixa 1', { impressora_padrao_id: impressora, ...pareado('h-caixa') });
    await equipar('garcom', 'salao', 'Garçom 2', { pdv_main_id: caixa, ...pareado('h-garcom') });
    await equipar('kds', 'kds', 'KDS chapa', { imprime_ao_avancar: true, impressora_destino_id: cozinha, updated_at: umaHoraAtras });
    await equipar('tv', 'tela_senhas', 'TV do balcão', pareado('h-tv'));
    await equipar('baixa', 'ponto_baixa', 'Ponto de baixa da câmara', { updated_at: umaHoraAtras });
    // As configurações da loja (linha única por empresa e loja, id pela chave — mig 339).
    await loja.query(
      `insert into delivery_config (id, tenant_id, unidade_id, auto_aceitar, cupom_layout, cupom_perfis, impressao_regras, updated_at)
       values ($1, $2, $3, true, $4, $5, $6, $7)`,
      [
        idConfigDaLoja('delivery_config', T, LOJA), T, LOJA,
        JSON.stringify({ cabecalho: 'Loja Centro — teste', rodape: 'Volte sempre' }),
        JSON.stringify({ caixa: { campos: [{ key: 'telefone', visivel: true, negrito: true }] } }),
        JSON.stringify({ delivery: [{ impressora: impressora, vias: ['caixa', 'producao'] }] }),
        umaHoraAtras,
      ],
    );
    await loja.query(
      `insert into kds_cor_config (id, tenant_id, unidade_id, verde_ate_min, amarelo_ate_min, usa_preparo, usa_entregue, updated_at)
       values ($1, $2, $3, 7, 15, false, true, $4)`,
      [idConfigDaLoja('kds_cor_config', T, LOJA), T, LOJA, umaHoraAtras],
    );
    // As medidas da cozinha: um equipamento em uso e um tirado de uso, as horas, a medida fora da faixa, a corrigida, a decisão, o
    // que esfriou com a medida dele, a troca do óleo e a amostra do almoço.
    const daCozinha = async (tabela: string, cols: Record<string, any>) => {
      const linha: Record<string, any> = { id: randomUUID(), tenant_id: T, unidade_id: LOJA, updated_at: umaHoraAtras, ...cols };
      const nomes = Object.keys(linha);
      await loja.query(`insert into ${tabela} (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(linha));
      return linha.id as string;
    };
    const geladeira = await daCozinha('aparelho', { nome: 'Geladeira dos molhos', tipo: 'frio', marca_modelo: 'Metalfrio VF50', comprado_em: '2025-08-31', garantia_meses: 12 });
    await daCozinha('aparelho', { nome: 'Freezer antigo', tipo: 'gelo', em_uso: false });
    await daCozinha('cozinha_config', { id: idConfigDaLoja('cozinha_config', T, LOJA), ligada: true, horas_frio: JSON.stringify(['09:00', '16:00']), frio_max: 4, amostra: true });
    await daCozinha('cozinha_rotina', { aparelho_id: geladeira, desde: umaHoraAtras, horas: JSON.stringify(['09:00', '16:00']), limite: 4, folgas: JSON.stringify([1]) });
    const anotada = { aparelho_id: geladeira, limite: 4, medido_em: umaHoraAtras, por_nome: 'Rafael S.' };
    const errada = await daCozinha('cozinha_medida', { ...anotada, valor: 68, fora: true, origem: 'kds' });
    const fora = await daCozinha('cozinha_medida', { ...anotada, valor: 6.8, lido: 6.8, fora: true, origem: 'foto', foto_ref: '/api/v1/upload/arquivo/visor.png', corrige_id: errada, motivo: 'Faltou a vírgula' });
    await daCozinha('cozinha_decisao', { aparelho_id: geladeira, medida_id: fora, destino: 'descartei', nota: 'Os molhos abertos', em: umaHoraAtras, por_nome: 'Marina' });
    const feijao = await daCozinha('cozinha_esfriamento', { nome: 'Feijão', saiu_em: umaHoraAtras, alvo: 10, minutos: 120, por_nome: 'Téo' });
    await daCozinha('cozinha_medida', { esfriamento_id: feijao, valor: 41.5, medido_em: umaHoraAtras, origem: 'tela', por_nome: 'Téo', hora_do_aparelho: true, margem_ms: 1200 });
    await daCozinha('cozinha_oleo', { tipo: 'trocou', em: umaHoraAtras, porcoes: 214, por_nome: 'Téo' });
    await daCozinha('cozinha_amostra', { colhida_em: umaHoraAtras, guardar_ate: new Date(Date.now() + 95 * 3600_000).toISOString(), gramas: 100, pratos: JSON.stringify(['Arroz', 'Feijão']), por_nome: 'Bia' });
    // A manutenção preventiva: o ajuste, um serviço de aparelho e um que não é de aparelho, o que foi feito há um ano, o que foi desfeito,
    // e a geladeira que parou e voltou.
    await daCozinha('manutencao_config', { id: idConfigDaLoja('manutencao_config', T, LOJA), lembrar: true, folga_equipe: 7 });
    const gordura = await daCozinha('manutencao_servico', { chave: 'gordura', nome: 'Caixa de gordura', que: 'Limpeza', prazo_n: 90, prazo_unidade: 'dia', origem: 'loja', origem_texto: 'A loja escolheu', empresa: true });
    await daCozinha('manutencao_servico', { chave: 'degelo', nome: 'Geladeira dos molhos', que: 'Tirar o gelo', aparelho_id: geladeira, em_uso: false });
    const haUmAno = { servico_id: gordura, dia: '2025-12-20', em: '2025-12-20T18:00:00Z', quem_fez: 'Desentupidora', valor_centavos: 45000 };
    await daCozinha('manutencao_registro', { ...haUmAno, tipo: 'feito', foto_ref: '/api/v1/upload/arquivo/recibo.png', por_nome: 'Rafael S.' });
    const engano = await daCozinha('manutencao_registro', { servico_id: gordura, tipo: 'feito', dia: '2026-03-10', em: umaHoraAtras, por_nome: 'Bia' });
    await daCozinha('manutencao_registro', { servico_id: gordura, tipo: 'desfez', dia: '2026-03-10', em: umaHoraAtras, desfaz_id: engano, nota: 'Foi na outra loja', por_nome: 'Marina' });
    await daCozinha('aparelho_parada', { aparelho_id: geladeira, tipo: 'parou', dia: '2026-02-01', em: '2026-02-01T12:00:00Z', por_nome: 'Bia' });
    await daCozinha('aparelho_parada', { aparelho_id: geladeira, tipo: 'voltou', dia: '2026-02-04', em: '2026-02-04T12:00:00Z', por_nome: 'Bia' });
    // A prova de duas entradas do mesmo destilado: a de meses atrás e a do recebimento que foi desfeito.
    const doGin = { item_id: randomUUID(), origem: 'compra', chave: chaveDeTeste(4180), foto_lacre_ref: fotoDeTeste(T), foto_rotulo_ref: fotoDeTeste(T), pessoa1_id: randomUUID(), pessoa2_id: randomUUID() };
    await daCozinha('destilado_entrada', { ...doGin, movimento_id: randomUUID(), origem_id: randomUUID(), linha_id: randomUUID(), lote: 'L-4180', conferida_em: '2026-05-02T14:00:00Z' });
    await daCozinha('destilado_entrada', { ...doGin, movimento_id: randomUUID(), origem_id: randomUUID(), linha_id: randomUUID(), chave: chaveDeTeste(5210), lote: 'L-5210', conferida_em: umaHoraAtras, desfeita_em: umaHoraAtras });
    // O fim do dia: um item que foi para o lixo, o dia em que não sobrou nada; e uma doação.
    await daCozinha('lixo_resposta', { dia: '2026-05-02', item_id: randomUUID(), fim: 'lixo', quantidade: 2.5, unidade_medida: 'un', palpite: 3, desperdicio_id: randomUUID() });
    await daCozinha('lixo_resposta', { dia: '2026-05-03', fim: 'nada' });
    await daCozinha('doacao_alimento', {
      dia: '2026-05-02', item_id: randomUUID(), item_nome: 'Arroz cozido', lote_id: randomUUID(), quantidade: 3, unidade_medida: 'kg', custo_unitario: 6.4,
      quem_levou: 'Banco de alimentos', na_validade: true, na_temperatura: true,
    });

    // A NUVEM DE TESTE: as rotas do sincronismo no SyncService DE VERDADE (sobre o banco do teste); as rotas de saúde
    // do servidor da loja respondem vazio.
    const svc = new SyncService(drizzle(nuvem, { schema }) as any);
    srv = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      const caminho = url.pathname.replace(/^\/api\/v1/, '');
      let corpo = '';
      for await (const c of req) corpo += c;
      const json = (status: number, o: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(o ?? {}));
      };
      const h = (n: string) => (req.headers[n] as string | undefined) ?? undefined;
      try {
        if (caminho.startsWith('/sync/') && h('x-sync-token') !== TOKEN) return json(401, { message: 'Token de sync inválido.' });
        if (req.method === 'POST' && caminho === '/sync/push') {
          return json(201, await svc.push(ctx as any, JSON.parse(corpo || '{}').lotes, { seq: h('x-sync-seq'), ts: h('x-sync-ts'), sig: h('x-sync-sig') }));
        }
        if (req.method === 'GET' && caminho === '/sync/pull') {
          let cursores: Record<string, string> | undefined;
          try {
            const c = JSON.parse(url.searchParams.get('cursores') ?? '');
            if (c && typeof c === 'object' && !Array.isArray(c)) cursores = c;
          } catch { /* sem cursores: caminho antigo */ }
          return json(200, await svc.pull(T, url.searchParams.get('desde') ?? undefined, cursores, LOJA, SERVIDOR));
        }
        if (req.method === 'GET' && caminho === '/sync/snapshot') return void (await svc.snapshot(T, res as any, LOJA));
        // A conferência final da descarga (EDGE-R3-01), no SyncService de verdade.
        if (req.method === 'POST' && caminho === '/sync/conferir-envio') {
          conferencias.push(JSON.parse(corpo || '{}').tabela);
          return json(200, await svc.conferirEnvio(T, JSON.parse(corpo || '{}')));
        }
        if (caminho === '/sync/pedidos-pendentes') {
          return json(200, req.method === 'GET' ? await svc.pedidosPendentes(T, LOJA) : await svc.pedidosPorId(T, JSON.parse(corpo || '{}').ids ?? [], LOJA));
        }
        if (caminho.startsWith('/edge/')) return json(200, caminho.startsWith('/edge/comandos') ? [] : {});
        rotasDesconhecidas.push(`${req.method} ${caminho}`);
        return json(404, { message: 'rota desconhecida' });
      } catch (e: any) {
        const status = typeof e?.getStatus === 'function' ? e.getStatus() : 500;
        if (status >= 500) errosDaNuvem.push(String(e?.stack ?? e));
        return json(status, typeof e?.getResponse === 'function' ? e.getResponse() : { message: String(e?.message ?? e) });
      }
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
    cloud = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`;
  });

  afterAll(async () => {
    if (srv?.listening) await new Promise((ok) => srv.close(ok));
    await loja?.end().catch(() => undefined);
    if (nuvem) {
      await nuvem.query('delete from sync_push_lock where equipamento_id = $1', [SERVIDOR]).catch(() => undefined);
      for (const t of ['kds_cor_config', 'delivery_config', ...DA_COZINHA, ...DA_MANUTENCAO, ...DOS_DESTILADOS, ...DO_LIXO, 'sync_exclusao'])
        await nuvem.query(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
      await nuvem.query('update equipamento set estacao_id = null, pdv_main_id = null, impressora_padrao_id = null, impressora_destino_id = null where tenant_id = $1', [T]).catch(() => undefined);
      await nuvem.query('delete from equipamento where tenant_id = $1', [T]).catch(() => undefined);
      await nuvem.query('delete from unidade where tenant_id = $1', [T]).catch(() => undefined);
      await nuvem.query('delete from empresa where id = $1', [T]).catch(() => undefined);
      if (nomeBanco) await nuvem.query(`drop database if exists "${nomeBanco}" with (force)`).catch(() => undefined);
      await nuvem.end();
    }
  });

  it('descarrega tudo, apaga o banco da loja e o sincronismo devolve cada pareamento e configuração igual', async () => {
    const antes = await fotografia(loja);
    expect(antes.equipamento).toHaveLength(8);
    expect(DA_COZINHA.map((t) => antes.cozinha[t].length)).toEqual([2, 1, 1, 3, 1, 1, 1, 1]);
    expect(DA_MANUTENCAO.map((t) => antes.manutencao[t].length)).toEqual([1, 2, 3, 2]);
    expect(antes.destilados.destilado_entrada).toHaveLength(2);
    expect(DO_LIXO.map((t) => antes.lixo[t].length)).toEqual([2, 1]);

    // 1. O --descarregar do instalador: sai 0 (tudo na nuvem; nada que só exista aqui).
    const desc = await daemon('--descarregar');
    if (desc.codigo !== 0) throw new Error(`--descarregar saiu ${desc.codigo}:\n${desc.saida.slice(-3000)}\nerros da nuvem: ${errosDaNuvem.join('\n')}`);
    const naNuvem = await fotografia(nuvem);
    expect(naNuvem.equipamento.map((e: any) => e.id)).toEqual(antes.equipamento.map((e: any) => e.id));
    expect(naNuvem.cozinha).toEqual(antes.cozinha); // o que a equipe anotou na loja está inteiro na nuvem antes de apagar
    expect(naNuvem.manutencao).toEqual(antes.manutencao);
    expect(naNuvem.destilados).toEqual(antes.destilados);
    expect(naNuvem.lixo).toEqual(antes.lixo);
    // EDGE-R3-01: a conferência final pelo id, na nuvem de verdade, achou tudo (a versão que o envio gravou bate com a daqui —
    // nada é reenviado à toa).
    expect(conferencias).toContain('equipamento');
    expect(desc.saida).toMatch(/conferência final pelo id — [1-9]\d* linha\(s\) conferida\(s\) na nuvem\n/);

    // 2. A reinstalação apaga o banco: os dados da loja (a estrutura fica, como depois das migrations).
    const tabelas: string[] = (
      await loja.query(`select distinct table_name as t from information_schema.columns where table_schema = current_schema() and column_name = 'tenant_id'`)
    ).rows.map((r: any) => r.t);
    await loja.query(`truncate table ${['empresa', ...tabelas].map((t) => `"${t}"`).join(', ')} cascade`);
    await loja.query(`truncate table sync_state`);
    expect((await fotografia(loja)).equipamento).toHaveLength(0);
    expect(Object.values((await fotografia(loja)).cozinha).flat()).toEqual([]);
    expect(Object.values((await fotografia(loja)).manutencao).flat()).toEqual([]);
    expect(Object.values((await fotografia(loja)).destilados).flat()).toEqual([]);
    expect(Object.values((await fotografia(loja)).lixo).flat()).toEqual([]);

    // 3. O sincronismo traz de volta (alguns ciclos: as tabelas descem em ordem, pais antes dos filhos).
    let depois = await fotografia(loja);
    const saidas: string[] = [];
    for (let i = 0; i < 4 && JSON.stringify(depois) !== JSON.stringify(antes); i++) {
      const c = await daemon('--um-ciclo');
      saidas.push(`ciclo ${i + 1} (código ${c.codigo}):\n${c.saida.slice(-1500)}`);
      depois = await fotografia(loja);
    }
    if (JSON.stringify(depois) !== JSON.stringify(antes)) console.error(`${saidas.join('\n')}\nerros da nuvem: ${errosDaNuvem.join('\n')}`);
    expect(depois.equipamento).toEqual(antes.equipamento);
    expect(depois.delivery_config).toEqual(antes.delivery_config);
    expect(depois.kds_cor_config).toEqual(antes.kds_cor_config);
    expect(depois.cozinha).toEqual(antes.cozinha);
    expect(depois.manutencao).toEqual(antes.manutencao);
    expect(depois.destilados).toEqual(antes.destilados);
    expect(depois.lixo).toEqual(antes.lixo);
    expect(errosDaNuvem).toEqual([]);
    expect(rotasDesconhecidas).toEqual([]);
  });
});
