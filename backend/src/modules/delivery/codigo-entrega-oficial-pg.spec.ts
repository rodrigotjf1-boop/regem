import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DeliveryService } from './delivery.service';
import { comTravaDaEmpresa } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CÓDIGO DE ENTREGA NA LOJA COM A API OFICIAL. Desde 31/10/2026 (ERR-332) ele sai pelo PRÓPRIO Regem, nunca pelo n8n (o
// eco da Evolution pausava o robô). UM AVISO SÓ NO ACEITE (regra do dono, 05/12/2026): no aceite o cliente recebia DUAS
// mensagens, 1 s uma da outra ("*Pedido em produção*…" e "🔑 Guarde o código…") — agora o código vai DENTRO do aviso de
// pedido aceito (o "em produção" e o "agendado"), e nada sai à parte; o pedido do ATENDENTE (já avisado pelo resumo dele,
// com o código) não recebe nem o aviso (`soNoCardapio`). A tabela das conversas é só da nuvem: o teste aplica a 215 (o
// banco do CI é o de uma loja).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('codigo-entrega-oficial-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIG_215 = join(__dirname, '../../../../database/migrations/215_whatsapp_mensagem.sql');

descrever('código de entrega pela API oficial: um aviso só no aceite (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const enviados: { para: string; texto: string }[] = [];
  const oficial = { enviarTexto: async (_t: string, para: string, texto: string) => void enviados.push({ para, texto }) } as any;
  // Os opcionais do construtor na ordem: cardapioWeb, ifood, food99, anotaai, gogemAviso, auditoria, oficial.
  const svc: any = new (DeliveryService as any)(db, {}, {}, {}, {}, { emit: () => true }, { flashPedidos: () => undefined },
    undefined, undefined, undefined, undefined, undefined, undefined, oficial);
  const empresas: string[] = [];
  const antes = process.env.OTP_WEBHOOK_URL;

  beforeAll(async () => {
    delete process.env.OTP_WEBHOOK_URL;
    await pool.query(comTravaDaEmpresa(readFileSync(MIG_215, 'utf8')));
    await pool.query(comTravaDaEmpresa(readFileSync(MIG_215, 'utf8'))); // idempotente
  });
  beforeEach(() => {
    enviados.length = 0;
  });
  afterAll(async () => {
    if (antes !== undefined) process.env.OTP_WEBHOOK_URL = antes;
    if (empresas.length) {
      for (const t of ['whatsapp_mensagem', 'pedido_envio', 'pedido_notificacao', 'pedido_externo', 'cardapio_config'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function loja(provedor: 'cloud' | 'evolution') {
    const t = (await q(`insert into empresa (nome) values ('teste código de entrega') returning id`))[0].id as string;
    empresas.push(t);
    // O número oficial é único entre as lojas (índice único): um por loja de teste.
    await q(`insert into cardapio_config (tenant_id, token, ativo, provedor, wa_cloud_phone_id) values ($1,$2,true,$3,$4)`, [
      t,
      `tk-${randomUUID()}`,
      provedor,
      `ph-${randomUUID().slice(0, 12)}`,
    ]);
    return t;
  }
  const conversa = (t: string) => q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, texto) values ($1,'5521987654321','entrada','Pode registrar')`, [t]);
  // O pedido guarda o telefone SEM o 55; a conversa da API oficial, COM (a conferência da janela casa os dois).
  const pedido = (extra: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    canal: 'cardapio',
    tipo: 'entrega',
    status: 'confirmado',
    codigoEntrega: '5114',
    clienteNome: 'Bia Teste',
    clienteTelefone: '21987654321',
    displayId: '65',
    numero: 26,
    total: 30,
    ...extra,
  });
  const aviso = (p: any) => (DeliveryService as any).avisoDoCodigo(p);
  const registros = async (t: string) => q(`select destino, acao, resultado from pedido_envio where tenant_id = $1 order by criado_em`, [t]);

  it('o código à parte não sai mais na API oficial (vai no aviso do pedido aceito) e não se registra nada dele', async () => {
    const t = await loja('cloud');
    await conversa(t);
    const p = pedido();
    expect(await svc.enviarCodigoDeEntrega(t, p, aviso(p))).toEqual({ saiu: false, junto: true });
    expect(enviados).toEqual([]);
    await new Promise((r) => setTimeout(r, 200)); // o registro é `void` — daria tempo de aparecer
    expect(await registros(t)).toEqual([]);
  });

  it('o aceite na API oficial é UMA mensagem: o "em produção" com o código de entrega dentro', async () => {
    const t = await loja('cloud');
    await conversa(t);
    const p = pedido();
    await svc.enviarAvisoStatus(t, p);
    await svc.avisarCodigoDeEntrega(t, p); // o que o `aceitar` chama logo depois: não manda nada
    expect(enviados).toEqual([
      {
        para: '5521987654321',
        texto:
          '*Pedido em produção*\nRecebemos seu pedido #65 e ele já está em produção. 👨‍🍳\n🔑 Código de entrega: 5114. Informe ao entregador quando ele chegar.',
      },
    ]);
    // Retirada (sem entregador) e a loja sem o código (mig 348): o aviso de sempre, sem a linha do código.
    enviados.length = 0;
    await svc.enviarAvisoStatus(t, pedido({ tipo: 'retirada' }));
    await svc.enviarAvisoStatus(t, pedido({ codigoEntrega: null }));
    expect(enviados.map((e) => e.texto)).toEqual([
      '*Pedido em produção*\nRecebemos seu pedido #65 e ele já está em produção. 👨‍🍳',
      '*Pedido em produção*\nRecebemos seu pedido #65 e ele já está em produção. 👨‍🍳',
    ]);
  });

  it('o pedido agendado aceito: a confirmação do agendamento leva o código (uma mensagem só)', async () => {
    const t = await loja('cloud');
    await conversa(t);
    const amanha = new Date(Date.now() + 26 * 60 * 60 * 1000);
    await svc.enviarAvisoStatus(t, pedido({ retiradaTipo: 'agendado', agendamento: amanha.toISOString(), agendadoPreparoAvisadoEm: null }));
    expect(enviados).toHaveLength(1);
    expect(enviados[0].texto).toMatch(/^\*Pedido agendado 🗓️\*\nSeu pedido #65 está agendado para /);
    expect(enviados[0].texto).toMatch(/\n🔑 Código de entrega: 5114\. Informe ao entregador quando ele chegar\.$/);
  });

  it('o pedido do atendente (já avisado pelo resumo): nada pelo WhatsApp, só a notificação do cardápio online', async () => {
    const t = await loja('cloud');
    await conversa(t);
    await svc.enviarAvisoStatus(t, pedido(), 'status', { soNoCardapio: true });
    expect(enviados).toEqual([]);
    await new Promise((r) => setTimeout(r, 200));
    expect((await registros(t)).filter((r: any) => r.destino === 'cliente_whatsapp')).toEqual([]);
  });

  it('o servidor da loja pede o código: a nuvem responde que foi junto do aviso (a loja não registra nada dele)', async () => {
    const t = await loja('cloud');
    await conversa(t);
    const [{ id }] = await q(
      `insert into pedido_externo (tenant_id, canal, tipo, status, total, itens, cliente_nome, cliente_telefone, codigo_entrega)
       values ($1, 'cardapio', 'entrega', 'confirmado', 30, '[]'::jsonb, 'Bia Teste', '21987654321', '5114') returning id`,
      [t],
    );
    expect(await svc.avisoVindoDaLoja(t, { pedidoId: id, evento: 'codigo_entrega', status: 'confirmado' })).toEqual({ ok: true, junto: 'aviso_de_status' });
    expect(enviados).toEqual([]);
  });

  it('loja na Evolution: o código segue pelo n8n, como sempre (o Regem não manda pela oficial)', async () => {
    const t = await loja('evolution');
    await conversa(t);
    const p = pedido();
    const r = await svc.enviarCodigoDeEntrega(t, p, aviso(p));
    expect(r.saiu).toBe(false); // sem endereço do n8n neste banco
    expect(r.junto).toBeUndefined();
    expect(enviados).toEqual([]);
  });
});
