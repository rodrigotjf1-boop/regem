import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { DeliveryService } from './delivery.service';
import { aplicarNoPersonalizado, lerOperacaoNoPersonalizado } from './cupom-perfis';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria da Impressão, RODADA 6 (01/12/2026) — IMP-R6-08: duas abas editam perfis de cupom PERSONALIZADOS diferentes (que
// moram numa lista só, `_custom`). A 2ª consulta trazia a lista de antes da gravação da 1ª: depois de salvar A2 e B2 ficava A
// ANTIGO e B2; e salvar B com a lista lida antes de a 1ª aba excluir A RECRIAVA A. Agora a tela manda a operação de UM perfil
// (salvar/excluir, pelo id) e o servidor a aplica sobre a lista da linha travada. Postgres real; tudo filtrado pelas empresas
// deste arquivo (o CI divide o banco).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('perfis-personalizados-r6.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

const perfil = (id: string, nome: string, extra: Record<string, unknown> = {}) => ({
  id,
  nome,
  descricao: 'Cupom personalizado',
  grupo: 'cliente',
  campos: [{ key: 'senha', visivel: true, negrito: true, alinhamento: 'centro' }],
  ...extra,
});
const salvar = (p: any, novo = false) => ({ cupomPerfilPersonalizado: { acao: 'salvar', novo, perfil: p } });
const excluir = (id: string) => ({ cupomPerfilPersonalizado: { acao: 'excluir', id } });

describe('IMP-R6-08: a operação num perfil personalizado (regra pura)', () => {
  it('confere só o que a tela manda; salvar troca só o id; excluir tira só ele; o excluído não volta por uma edição', () => {
    expect(lerOperacaoNoPersonalizado({ acao: 'salvar', novo: true, perfil: perfil('custom_a', 'A') })).toMatchObject({ acao: 'salvar' });
    expect(lerOperacaoNoPersonalizado({ acao: 'salvar', novo: true, perfil: { ...perfil('custom_a', 'A'), extra: 1 } })).toHaveProperty('recusa');
    expect(lerOperacaoNoPersonalizado({ acao: 'salvar', perfil: perfil('custom_a', 'A') })).toHaveProperty('recusa'); // sem `novo`
    expect(lerOperacaoNoPersonalizado({ acao: 'salvar', novo: false, perfil: perfil('caixa', 'A') })).toHaveProperty('recusa'); // não é custom
    expect(lerOperacaoNoPersonalizado({ acao: 'excluir', id: 'custom_a' })).toEqual({ acao: 'excluir', id: 'custom_a' });
    expect(lerOperacaoNoPersonalizado({ acao: 'apagar_tudo' })).toHaveProperty('recusa');
    const atuais = [perfil('custom_a', 'A'), perfil('custom_b', 'B')];
    expect(aplicarNoPersonalizado(atuais, { acao: 'salvar', novo: false, perfil: perfil('custom_b', 'B2') })).toEqual({
      lista: [perfil('custom_a', 'A'), perfil('custom_b', 'B2')],
    });
    expect(aplicarNoPersonalizado(atuais, { acao: 'excluir', id: 'custom_a' })).toEqual({ lista: [perfil('custom_b', 'B')] });
    expect(aplicarNoPersonalizado([perfil('custom_b', 'B')], { acao: 'salvar', novo: false, perfil: perfil('custom_a', 'A2') })).toHaveProperty('conflito');
  });
});

descrever('IMP-R6-08: duas abas, perfis personalizados diferentes (Postgres)', () => {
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

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['delivery_config', 'unidade']) await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  /** Uma loja com os personalizados A e B já gravados. */
  async function loja() {
    const t = (await q(`insert into empresa (nome) values ('teste perfis r6') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]))[0].id as string;
    await delivery.setConfig(t, u, { cupomPerfis: { _custom: [perfil('custom_a', 'A'), perfil('custom_b', 'B')] } });
    return { t, u };
  }
  /** A 1ª gravação LÊ a configuração; antes de ela gravar, a 2ª grava e confirma (a leitura da 1ª fica velha). */
  async function cruzar(t: string, u: string, primeiro: any, segundo: any) {
    const real = (delivery as any).configRaw.bind(delivery);
    let vez = 0;
    (delivery as any).configRaw = async (...a: any[]) => {
      const lida = await real(...a);
      if (vez++ === 0) {
        (delivery as any).configRaw = real;
        await delivery.setConfig(t, u, segundo);
      }
      return lida;
    };
    try {
      await delivery.setConfig(t, u, primeiro);
    } finally {
      (delivery as any).configRaw = real;
    }
  }
  const nomes = async (t: string, u: string) =>
    ((await delivery.getCupomPerfis(t, u)).perfis as any[]).filter((p) => p.custom).map((p) => `${p.id}:${p.nome}`);

  it('IMP-R6-08: a aba 1 salva A2 e a aba 2 salva B2 com a leitura de antes — ficam A2 e B2', async () => {
    const { t, u } = await loja();
    await cruzar(t, u, salvar(perfil('custom_b', 'B2')), salvar(perfil('custom_a', 'A2')));
    // Antes: a tela mandava a lista inteira — ficava "A" (antigo) e B2; o servidor antigo ignorava a operação (A e B).
    expect(await nomes(t, u)).toEqual(['custom_a:A2', 'custom_b:B2']);
  });

  it('IMP-R6-08: a aba 1 exclui A e a aba 2 (lista de antes) salva B — A não volta; editar o A excluído dá 409 sem gravar', async () => {
    const { t, u } = await loja();
    await cruzar(t, u, salvar(perfil('custom_b', 'B2')), excluir('custom_a'));
    expect(await nomes(t, u)).toEqual(['custom_b:B2']); // antes: A recriado
    await expect(delivery.setConfig(t, u, salvar(perfil('custom_a', 'A3')))).rejects.toMatchObject({ status: 409 });
    expect(await nomes(t, u)).toEqual(['custom_b:B2']);
    // O perfil NOVO entra no fim; a repetição da mesma criação não duplica; excluir de novo não muda nada.
    await delivery.setConfig(t, u, salvar(perfil('custom_c', 'C'), true));
    await delivery.setConfig(t, u, salvar(perfil('custom_c', 'C'), true));
    await delivery.setConfig(t, u, excluir('custom_a'));
    expect(await nomes(t, u)).toEqual(['custom_b:B2', 'custom_c:C']);
    // Corpo fora do formato: 400, nada gravado.
    await expect(delivery.setConfig(t, u, { cupomPerfilPersonalizado: { acao: 'salvar', novo: true, perfil: { id: 'custom_d', campos: 'x' } } })).rejects.toMatchObject({
      status: 400,
    });
    expect(await nomes(t, u)).toEqual(['custom_b:B2', 'custom_c:C']);
  });
});
