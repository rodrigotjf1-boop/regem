import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Pool } from 'pg';
import { documentoDoTrabalho, impressoraServeAoDocumento, motivoDaImpressoraQueNaoServe } from '../producao-pedido/documento-da-impressora';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A IMPRESSÃO NO SERVIDOR DA LOJA — auditoria da Impressão, RODADA 6 (01/12/2026), frente E, contra um Postgres de verdade (num
// schema descartável, com as migrations reais da fila — como `comando-imprimir-r5.spec.ts`), pelo `impressao-r6.cenarios.mjs`
// (os `edge/*.mjs` são ESM):
//  • IMP-R6-03: o cupom gravado em ESC/POS para a bobina e a impressora que virou etiquetadora ZPL/EPL antes da reserva — o
//    servidor da loja não o entrega (erro com o motivo, recuperável); a estação não o reimprime ("Reimprimir o último"). A regra
//    copiada para o `.mjs` é comparada com a da API (`documento-da-impressora.ts`) em todas as combinações (V154);
//  • IMP-R6-10: a DANFE vai para a caixa que imprime cupom AGORA, não para a antiga impressora do cupom que virou etiquetadora.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('impressao-r6-edge.spec: sem TEST_PG_URL — PULADO');

const RAIZ = join(__dirname, '..', '..', '..');
const MIGRATIONS = [
  '036_impressao.sql',
  '055_impressora_vias.sql',
  '092_impressora_escpos.sql',
  '100_terminal_impressora.sql',
  '120_impressora_local_usb.sql',
  '167_impressao_papel_multiplo.sql',
  '168_impressao_vias_etiqueta.sql',
  '177_impressao_edge_materializa.sql',
  '179_impressora_papel_etiqueta.sql',
  '180_impressora_linguagem_etiqueta.sql',
  '221_impressao_claim_lease.sql',
  '267_impressao_agente_maquina_fila.sql',
  '268_impressao_aviso_reimpressao.sql',
  '269_impressora_status_codepage_comando_destino.sql',
  '324_estacao_impressao.sql',
  '326_impressao_fila_antiga.sql',
  '327_impressao_regras_documento.sql',
];
const T = randomUUID();

jest.setTimeout(120_000);

const rodar = (item: string, extra: Record<string, unknown> = {}) => {
  const p = spawnSync(process.execPath, [join(__dirname, 'impressao-r6.cenarios.mjs')], {
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, CENARIO_PG: JSON.stringify({ item, tenant: T, ...extra }) },
  });
  if (p.status !== 0) throw new Error(`cenário ${item} falhou: ${p.stderr || p.error}`);
  return JSON.parse(p.stdout.trim().split('\n').pop()!);
};

// O "Reimprimir o último" da estação é regra pura (sem banco): roda sempre.
describe('estação — "Reimprimir o último" com a impressora que virou etiquetadora (IMP-R6-03)', () => {
  it('IMP-R6-03: o cupom guardado não vai à ZPL/EPL (recusa com o motivo); a etiqueta vai; a bobina reimprime o cupom — a mesma matriz da API', () => {
    const r = rodar('estacao', { semBanco: true });
    expect(r.casos).toHaveLength(10);
    for (const k of r.casos) {
      const serve = impressoraServeAoDocumento(documentoDoTrabalho(k.conteudo, null), k.linguagem);
      if (serve) expect(k).toMatchObject({ recusa: null });
      else expect(k.recusa).toMatch(/^A Caixa agora é etiquetadora \((ZPL|EPL)\) e não imprime o cupom guardado\. Reimprima a venda numa impressora de cupom \(ESC\/POS\)\.$/);
    }
    // Antes: o cupom na ZPL/EPL recebia o alvo (e os bytes ESC/POS) — o histórico dizia "reimpresso".
    expect(r.casos.filter((k: any) => k.recusa).map((k: any) => k.linguagem)).toEqual(['zpl', 'epl', 'EPL']);
  });
});

descrever('impressão no servidor da loja — rodada 6, frente E (Postgres real)', () => {
  const schema = `teste_impressao_r6e_${Date.now()}`;
  let pool: Pool;
  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const cenario = (item: string) => rodar(item, { schema });

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${schema}` });
    await q(`create schema ${schema}`);
    await q(`create table empresa (id uuid primary key)`);
    await q(`create table complemento (id uuid primary key)`);
    await q(`create table equipamento (
      id uuid primary key, tenant_id uuid not null, unidade_id uuid, nome text,
      tipo text not null, papel text, ativo boolean not null default true,
      padrao boolean not null default false, created_at timestamptz not null default now())`);
    await q(`create table delivery_config (id uuid primary key)`);
    for (const m of MIGRATIONS) await q(readFileSync(join(RAIZ, '..', 'database', 'migrations', m), 'utf8'));
    await q(`insert into empresa (id) values ($1)`, [T]);
  });

  afterAll(async () => {
    if (pool) {
      await q(apagarEsquemaDeTeste(schema));
      await pool.end();
    }
  });

  // ── IMP-R6-03 ──
  it('IMP-R6-03: cupom gravado em ESC/POS e a impressora vira ZPL antes da reserva — o servidor da loja não o entrega; erro com o motivo', () => {
    const r = cenario('nao-serve');
    // Antes: o cupom saía reservado ("enviando") para a Zebra, ainda com os bytes ESC/POS (1B 40).
    expect(r.reservados.map((x: any) => x.id)).not.toContain(r.cupom.id);
    expect(r.cupom).toMatchObject({
      status: 'erro',
      erro: 'A Caixa é etiquetadora (ZPL) e não imprime o cupom. Escolha uma impressora de cupom (ESC/POS) da loja.',
    });
    expect(r.encerrados).toBe(1);
    // A reserva em curso (de outro, ainda válida) não é tocada; a bobina e a etiqueta na Zebra seguem para a reserva.
    expect(r.emCurso).toMatchObject({ status: 'enviando', erro: null });
    expect(r.reservados.map((x: any) => x.id).sort()).toEqual([r.naBobina, r.etiqueta].sort());
    expect(r.reservados.find((x: any) => x.id === r.etiqueta)).toMatchObject({ ini: '@E', linguagem: 'zpl' });
  });

  it('IMP-R6-03: a cópia da regra no servidor da loja = a da API em todas as combinações (documento × linguagem × nome) — também o motivo', () => {
    const r = cenario('matriz');
    expect(r.casos).toHaveLength(30);
    for (const k of r.casos) {
      const documento = documentoDoTrabalho(k.conteudo, k.via);
      expect(documento).toBe(k.doc);
      if (impressoraServeAoDocumento(documento, k.lingua)) expect(k).toMatchObject({ status: 'pendente', erro: null });
      else expect(k).toMatchObject({ status: 'erro', erro: motivoDaImpressoraQueNaoServe(documento, k.nome, k.lingua) });
    }
  });

  // ── IMP-R6-10 ──
  it('IMP-R6-10: a impressora do cupom da venda virou etiquetadora ZPL — a DANFE vai à caixa ESC/POS da loja; sem nenhuma que sirva, espera', () => {
    const r = cenario('danfe');
    // Antes: o histórico vencia — a DANFE era gravada (e reservada) para a ZPL, e o PC mandava ESC/POS.
    expect(r.mudou).toEqual({ ok: true, resultado: 'DANFE enfileirada' });
    expect(r.mudouDanfe).toEqual([{ imp: r.outra }]);
    // Controle: a impressora do cupom continua de bobina → o histórico vale (não a 1ª da reserva).
    expect(r.controleDanfe).toEqual([{ imp: r.terceira }]);
    expect(r.controle).toEqual({ ok: true, resultado: 'DANFE enfileirada' });
    // Sem destino compatível antes do 1º aceite: espera (a mesma espera de "sem impressora"), nada gravado.
    expect(r.semDestino).toEqual({ esperar: true });
    expect(r.semDestinoDanfe).toEqual([]);
  });
});
