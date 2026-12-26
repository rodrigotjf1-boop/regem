import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { conversaRecenteOficial, portaoDoRoboDoOutroLado } from './robo-do-outro-lado';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PORTÃO DO ROBÔ DO OUTRO LADO contra o Postgres real (Bloco 4 do plano de 31/10/2026): a conversa gravada da API
// oficial (`whatsapp_mensagem`, mig 215 — só nuvem: o teste aplica o arquivo). Desde 26/12/2026 a mensagem do robô fica sem
// resposta e NENHUM caso é aberto (dono: "quando detectar um robô não tem necessidade de jogar para atendimento").
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('robo-do-outro-lado-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIG_215 = join(__dirname, '../../../../database/migrations/215_whatsapp_mensagem.sql');
const MENU = 'Olá! Escolha uma opção:\n1 - Pedidos\n2 - Financeiro\n3 - Falar com um atendente';
const PENSANDO = 'Aguarde um momento, estou processando sua mensagem 🤖';
const DIA = 24 * 3600;

descrever('robô do outro lado (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const CEL = '5521987651234'; // celular: o nono dígito vale (ERR-134)

  /** Uma mensagem gravada `s` segundos atrás (pela hora do banco, como o webhook grava). */
  const gravar = (direcao: 'entrada' | 'saida', texto: string | null, s: number, tel = CEL, tipo = 'text') =>
    q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, tipo, texto, criado_em) values ($1,$2,$3,$6,$4, now() - make_interval(secs => $5))`, [
      T,
      tel,
      direcao,
      texto,
      s,
      tipo,
    ]);
  /** A mensagem chega agora: gravada e levada ao portão, como o webhook faz. */
  const chega = async (texto: string | null, tipo = 'text', tel = CEL) => {
    await gravar('entrada', texto, 0, tel, tipo);
    return portaoDoRoboDoOutroLado(db, { tenantId: T, telefone: tel, conversa: await conversaRecenteOficial(db, T, tel), atual: { texto, tipo }, gravada: true });
  };
  const casos = async () => (await q(`select count(*)::int as n from atendimento_chamado where tenant_id = $1`, [T]))[0].n;

  beforeAll(async () => {
    // De novo quando o DDL corre com o de outra spec no mesmo banco (ERR-194).
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG_215, 'utf8'))));
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG_215, 'utf8')))); // idempotente
    await q(`insert into empresa (id, nome) values ($1, 'teste robô do outro lado')`, [T]);
  });
  beforeEach(async () => {
    await q(`delete from atendimento_chamado where tenant_id = $1`, [T]);
    await q(`delete from whatsapp_mensagem where tenant_id = $1`, [T]);
  });
  afterAll(async () => {
    await q(`delete from atendimento_chamado where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from whatsapp_mensagem where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  it('a conversa de uma pessoa passa: o robô responde e nada é aberto', async () => {
    await gravar('entrada', 'oi, quero pedir um x-bacon', 120);
    await gravar('saida', 'Claro! Quer no trio?', 115);
    expect(await chega('não entendi sua mensagem')).toMatchObject({ calar: false, porque: null });
    expect(await casos()).toBe(0);
  });

  it('o menu automático que volta fica sem resposta e NENHUM caso é aberto; a pessoa que assume o número é respondida', async () => {
    await gravar('entrada', MENU, 90);
    await gravar('saida', 'Oi! Sou o atendimento da loja, como posso ajudar?', 88);
    expect(await chega(MENU)).toMatchObject({ calar: true, porque: 'robo', avaliacao: { robo: true, sinais: ['texto_automatico', 'repeticao'] } });
    expect(await chega('', 'unsupported')).toMatchObject({ calar: true, porque: 'robo' });
    expect(await casos()).toBe(0);
    // 28/11/2026: depois do robô, uma pessoa escreveu do mesmo número e ficou sem resposta.
    expect(await chega('oi, quero um x-bacon')).toMatchObject({ calar: false, porque: null });
    expect(await casos()).toBe(0);
  });

  it('o robô que escreve todo dia fica sem resposta desde a PRIMEIRA mensagem — e o número continua valendo para uma pessoa', async () => {
    await gravar('entrada', PENSANDO, DIA);
    await gravar('entrada', PENSANDO, 2 * DIA);
    expect(await chega(null, 'unsupported')).toMatchObject({ calar: true, porque: 'robo_conhecido' });
    expect(await chega(PENSANDO)).toMatchObject({ calar: true, porque: 'robo_conhecido' });
    expect(await chega('oi, vocês estão abertos?')).toMatchObject({ calar: false });
    // Outro número com a mensagem que o WhatsApp não entrega: é respondido (o cliente que mandou uma enquete, por exemplo).
    expect(await chega(null, 'unsupported', '5521900001111')).toMatchObject({ calar: false });
    expect(await casos()).toBe(0);
  });

  it('o histórico não confunde a pessoa: a pergunta igual de todo dia e o texto automático de uma vez só não calam', async () => {
    await gravar('entrada', 'boa noite, vocês estão abertos hoje?', DIA);
    await gravar('entrada', 'boa noite, vocês estão abertos hoje?', 2 * DIA);
    await gravar('entrada', 'não entendi sua mensagem', 3 * DIA);
    expect(await chega(null, 'unsupported')).toMatchObject({ calar: false });
    // E o que passou de 30 dias não conta.
    await gravar('entrada', PENSANDO, 31 * DIA);
    await gravar('entrada', PENSANDO, 32 * DIA);
    expect(await chega(null, 'unsupported')).toMatchObject({ calar: false });
  });
});
