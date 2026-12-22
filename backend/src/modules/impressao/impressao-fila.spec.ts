import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { DeliveryService } from '../delivery/delivery.service';
import { ImpressaoController } from './impressao.controller';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A FILA DE IMPRESSÃO CONTRA UM POSTGRES DE VERDADE.
//
// Por que existe: a 1.29.0 saiu com a consulta de reserva do servidor local QUEBRADA — o
// `order by c.criado_em` lia uma coluna que o `returning` do CTE não devolvia, o Postgres
// recusava a consulta em todo ciclo e, nas lojas com servidor local, nada da fila saía no
// papel. Erro dentro de SQL em string só aparece rodando no banco; nenhum teste rodava.
//
// Roda com TEST_PG_URL (o CI sobe um Postgres). Sem a variável, pula — avisando.
// O esquema vem das MIGRATIONS REAIS da fila (não de uma cópia), num schema descartável:
// coluna renomeada/esquecida numa migration quebra aqui.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('impressao-fila.spec: sem TEST_PG_URL — testes da fila contra o Postgres PULADOS');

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
  '324_estacao_impressao.sql', // a estação de impressão (a fila filtra por equipamento.estacao_id)
  '326_impressao_fila_antiga.sql', // a fila antiga da estação (impressao_job.liberado_em)
  '327_impressao_regras_documento.sql', // as vias do documento no job (impressao_job.vias)
];

// edge/impressao-fila.mjs é ESM puro (constantes e funções sem import); o jest roda em CommonJS.
// Avalia o arquivo como texto — é exatamente o SQL que o daemon usa.
function carregarSqlDoEdge(): Record<string, string> {
  const fonte = readFileSync(join(RAIZ, 'edge', 'impressao-fila.mjs'), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]);
  const corpo = fonte.replace(/^export (const|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}

const T = randomUUID();
const LOJA_A = randomUUID();
const LOJA_B = randomUUID();
const IMP_A = randomUUID(); // rede, loja A
const IMP_B = randomUUID(); // rede, loja B
const USB_1 = randomUUID(); // USB presa à máquina CAIXA-1
const USB_LIVRE = randomUUID(); // USB ainda sem máquina aprendida

// Ganchos com banco (criar schema, aplicar migrations, limpar com os gatilhos do sync) passam dos
// 5 s padrão quando todos os arquivos de teste compilam e rodam juntos (CI com cache frio).
jest.setTimeout(60_000);

descrever('fila de impressão (Postgres real)', () => {
  const schema = `teste_impressao_${Date.now()}`;
  let pool: Pool;
  let edge: Record<string, string>;
  let servico: ProducaoPedidoService;

  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const job = async (unidade: string | null, equip: string, conteudo = 'x', atrasoSeg = 0) => {
    const r = await q(
      `insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo, criado_em)
       values ($1,$2,$3,'cliente',$4, now() - make_interval(secs => $5)) returning id`,
      [T, unidade, equip, conteudo, atrasoSeg],
    );
    return r.rows[0].id as string;
  };
  const status = async (id: string) => (await q(`select status, erro from impressao_job where id=$1`, [id])).rows[0];

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${schema}` });
    await q(`create schema ${schema}`);
    // Base mínima que as migrations da fila pressupõem (vêm de migrations bem anteriores).
    await q(`create table empresa (id uuid primary key)`);
    await q(`create table complemento (id uuid primary key)`);
    await q(`create table equipamento (
      id uuid primary key, tenant_id uuid not null, unidade_id uuid, nome text,
      tipo text not null, papel text, ativo boolean not null default true,
      padrao boolean not null default false, created_at timestamptz not null default now())`); // mig 015
    await q(`create table delivery_config (id uuid primary key)`); // a 327 põe as regras nela
    for (const m of MIGRATIONS) {
      await q(readFileSync(join(RAIZ, '..', 'database', 'migrations', m), 'utf8'));
    }
    await q(`insert into empresa (id) values ($1)`, [T]);
    const imp = (id: string, uni: string | null, extra: string) =>
      q(`insert into equipamento (id, tenant_id, unidade_id, nome, tipo, ${extra.split('=')[0]})
         values ($1,$2,$3,'imp','impressora', $4)`, [id, T, uni, extra.split('=')[1]]);
    await imp(IMP_A, LOJA_A, 'host=10.0.0.1');
    await imp(IMP_B, LOJA_B, 'host=10.0.0.2');
    await q(`insert into equipamento (id, tenant_id, unidade_id, nome, tipo, conexao, dispositivo, agente_maquina)
             values ($1,$2,$3,'usb1','impressora','local','ELGIN i8','CAIXA-1'),
                    ($4,$2,$3,'usb livre','impressora','local','Bematech',null)`,
      [USB_1, T, LOJA_A, USB_LIVRE]);
    edge = carregarSqlDoEdge();
    servico = Object.create(ProducaoPedidoService.prototype);
    (servico as any).db = drizzle(pool);
    (servico as any).agentesVistos = new Map(); // Object.create não roda os inicializadores de campo
  });

  afterAll(async () => {
    if (pool) {
      await q(apagarEsquemaDeTeste(schema));
      await pool.end();
    }
  });

  beforeEach(() => q(`delete from impressao_job`));

  describe('servidor local (edge/impressao-fila.mjs)', () => {
    it('reserva os jobs em ordem de chegada, com os dados da impressora', async () => {
      const segundo = await job(LOJA_A, IMP_A, 'segundo', 1);
      const primeiro = await job(LOJA_A, IMP_A, 'primeiro', 5);
      const r = await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      expect(r.rows.map((x) => x.id)).toEqual([primeiro, segundo]);
      expect(r.rows[0]).toMatchObject({ host: '10.0.0.1', conexao: 'rede', vias: 1 });
      expect((await status(primeiro)).status).toBe('enviando');
    });

    it('não pega job de outra loja nem job que aponta para impressora de outra loja', async () => {
      const deB = await job(LOJA_B, IMP_B);
      const redeNaImpDeB = await job(null, IMP_B);
      const meu = await job(null, IMP_A);
      const r = await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      expect(r.rows.map((x) => x.id)).toEqual([meu]);
      // o da rede na impressora de B é encerrado com motivo (não fica pendente para sempre)
      await q(edge.SQL_OUTRA_LOJA, [LOJA_A]);
      expect(await status(redeNaImpDeB)).toMatchObject({ status: 'erro' });
      expect((await status(redeNaImpDeB)).erro).toMatch(/outra loja/);
      expect((await status(deB)).status).toBe('pendente'); // o da loja B continua para o servidor dela
    });

    it('não pega impressora ligada numa estação de impressão (mig 324): é do PC dela', async () => {
      const estacao = randomUUID();
      await q(`update equipamento set estacao_id = $1 where id = $2`, [estacao, USB_LIVRE]);
      try {
        const daEstacao = await job(LOJA_A, USB_LIVRE);
        const doServidor = await job(LOJA_A, IMP_A);
        const r = await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
        expect(r.rows.map((x) => x.id)).toEqual([doServidor]);
        expect((await status(daEstacao)).status).toBe('pendente');
      } finally {
        await q(`update equipamento set estacao_id = null where id = $1`, [USB_LIVRE]);
      }
    });

    it('sem loja definida (1 loja / servidor antigo) pega tudo', async () => {
      await job(LOJA_A, IMP_A);
      await job(LOJA_B, IMP_B);
      const r = await q(edge.SQL_RESERVAR, ['w1', null, []]);
      expect(r.rows).toHaveLength(2);
    });

    it('renovar a reserva só funciona para o dono; impresso e erro gravam (para o dono da reserva)', async () => {
      const id = await job(LOJA_A, IMP_A);
      await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      expect((await q(edge.SQL_RENOVAR, [id, 'outro'])).rowCount).toBe(0);
      expect((await q(edge.SQL_RENOVAR, [id, 'w1'])).rowCount).toBe(1);
      await q(edge.SQL_ERRO, [id, 'timeout', 5, 'w1', false]);
      expect((await status(id)).status).toBe('pendente');
      await q(`update impressao_job set claim_ate = null where id = $1`, [id]); // a espera de 30 s passou
      await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      await q(edge.SQL_ERRO_DEFINITIVO, [id, 'sem IP', 'w1']);
      expect((await status(id)).status).toBe('erro');
      await q(`update impressao_job set status = 'pendente', claim_ate = null where id = $1`, [id]); // reimprimir
      await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      await q(edge.SQL_IMPRESSO, [id, 'w1']);
      expect((await status(id)).status).toBe('impresso');
    });

    // IMP-R1-04 (auditoria de Impressão, 28/11/2026): A perdia a reserva, B pegava e confirmava, e o erro ATRASADO de A
    // voltava o cupom para 'pendente' — um terceiro o pegava e ele saía de novo.
    it('IMP-R1-04: o resultado atrasado de quem perdeu a reserva não mexe no cupom que outro já confirmou', async () => {
      const id = await job(LOJA_A, IMP_A);
      await q(edge.SQL_RESERVAR, ['wA', LOJA_A, []]);
      await q(`update impressao_job set claim_ate = now() - interval '1 second' where id = $1`, [id]); // a reserva de A venceu
      expect((await q(edge.SQL_RESERVAR, ['wB', LOJA_A, []])).rows.map((r) => r.id)).toContain(id);
      expect((await q(edge.SQL_IMPRESSO, [id, 'wB'])).rowCount).toBe(1);
      expect((await q(edge.SQL_ERRO, [id, 'timeout', 5, 'wA', false])).rowCount).toBe(0);
      expect((await q(edge.SQL_ERRO_DEFINITIVO, [id, 'sem IP', 'wA'])).rowCount).toBe(0);
      expect((await q(edge.SQL_IMPRESSO, [id, 'wA'])).rowCount).toBe(0);
      expect((await status(id)).status).toBe('impresso');
      expect((await q(edge.SQL_RESERVAR, ['wC', LOJA_A, []])).rows.map((r) => r.id)).not.toContain(id);
    });

    // IMP-R1-03 e DP-3 (conferência da rodada 2, 30/11/2026): o banco fora E os dois arquivos do recibo no mesmo disco cheio —
    // depois do reinício o id sumia e o cupom que JÁ tinha saído voltava como ORIGINAL. Agora o enviando com a reserva vencida
    // (resultado desconhecido) volta com a marca de reimpressão; o pendente nunca reservado e a etiqueta, não; a marca, uma vez.
    it('IMP-R1-03: o trabalho retomado de "enviando" com a reserva vencida volta marcado como reimpressão (uma vez)', async () => {
      const cupom = await job(LOJA_A, IMP_A, '@CB PEDIDO 7\nX-Burger', 30);
      const etiqueta = await job(LOJA_A, IMP_A, '@ETIQUETA:60x40\nFRANGO', 29);
      await q(edge.SQL_RESERVAR, ['wA', LOJA_A, []]);
      await q(`update impressao_job set claim_ate = now() - interval '1 second' where id = any($1::uuid[])`, [[cupom, etiqueta]]);
      const novo = await job(LOJA_A, IMP_A, '@CB PEDIDO 8\nX-Salada');
      const r = (await q(edge.SQL_RESERVAR, ['wB', LOJA_A, []])).rows;
      const conteudo = (id: string) => r.find((x) => x.id === id)?.conteudo as string;
      expect(conteudo(cupom)).toBe(`${edge.MARCA_REIMPRESSAO}\n@C entrega anterior sem confirmação\n@CB PEDIDO 7\nX-Burger`);
      expect(conteudo(etiqueta)).toBe('@ETIQUETA:60x40\nFRANGO');
      expect(conteudo(novo)).toBe('@CB PEDIDO 8\nX-Salada');
      // Vence de novo e outro retoma: a marca não se repete.
      await q(`update impressao_job set claim_ate = now() - interval '1 second' where id = $1`, [cupom]);
      const [de3] = (await q(edge.SQL_RESERVAR, ['wC', LOJA_A, []])).rows.filter((x) => x.id === cupom);
      expect(de3.conteudo.split(edge.MARCA_REIMPRESSAO).length - 1).toBe(1);
    });

    // IMP-R1-03: o papel saiu e a confirmação não gravou — o worker guarda o id e grava depois, mesmo com a reserva vencida.
    it('IMP-R1-03: o impresso guardado para depois grava sem a reserva, só no que ainda está vivo na fila', async () => {
      const vivo = await job(LOJA_A, IMP_A);
      await q(edge.SQL_RESERVAR, ['wA', LOJA_A, []]);
      await q(`update impressao_job set claim_ate = now() - interval '1 second' where id = $1`, [vivo]); // venceu no meio
      expect((await q(edge.SQL_IMPRESSO_SEM_REGISTRO, [vivo])).rowCount).toBe(1);
      expect((await status(vivo)).status).toBe('impresso');
      expect((await q(edge.SQL_RESERVAR, ['wB', LOJA_A, []])).rows.map((r) => r.id)).not.toContain(vivo);
      // O que já saiu da fila por outro caminho (cancelado com erro, descartado) fica como está.
      const encerrado = await job(LOJA_A, IMP_A);
      await q(`update impressao_job set status = 'erro' where id = $1`, [encerrado]);
      expect((await q(edge.SQL_IMPRESSO_SEM_REGISTRO, [encerrado])).rowCount).toBe(0);
      expect((await status(encerrado)).status).toBe('erro');
    });

    // IMP-R1-07: a 1ª via saiu e a 2ª falhou nas três tentativas — na volta, as duas saíam como originais (sem a marca).
    it('IMP-R1-07: falha DEPOIS de uma das vias: o cupom volta com a marca de reimpressão (uma vez) e conta a tentativa', async () => {
      const conteudo = async (id: string) => (await q(`select conteudo, tentativas, status from impressao_job where id = $1`, [id])).rows[0];
      const id = await job(LOJA_A, IMP_A, 'PEDIDO 31\nX-SALADA');
      await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      await q(edge.SQL_ERRO, [id, 'a conexão caiu', 5, 'w1', true]);
      let j = await conteudo(id);
      expect(j).toMatchObject({ status: 'pendente', tentativas: 1 });
      expect(j.conteudo).toBe(`${edge.MARCA_REIMPRESSAO}\n@C cupom interrompido (parou no meio das vias)\nPEDIDO 31\nX-SALADA`);
      await q(`update impressao_job set claim_ate = null where id = $1`, [id]);
      await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      await q(edge.SQL_ERRO, [id, 'a conexão caiu', 5, 'w1', true]);
      j = await conteudo(id);
      expect(j.conteudo.split('REIMPRESS').length - 1).toBe(1); // a marca não se repete
      expect(j.tentativas).toBe(2);
      // Sem nenhuma via impressa: volta sem marca, como sempre.
      const outro = await job(LOJA_A, IMP_A, 'PEDIDO 32');
      await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      await q(edge.SQL_ERRO, [outro, 'timeout', 5, 'w1', false]);
      expect((await conteudo(outro)).conteudo).toBe('PEDIDO 32');
    });

    it('avisa (pg_notify) no job novo e na REIMPRESSÃO — não na volta automática com espera', async () => {
      const ouvinte = await pool.connect();
      const avisos: string[] = [];
      ouvinte.on('notification', (n: any) => avisos.push(n.payload));
      await ouvinte.query('LISTEN impressao_nova');
      const espera = () => new Promise((r) => setTimeout(r, 300));
      try {
        const id = await job(LOJA_A, IMP_A);
        await espera();
        // Só os avisos DESTE job: os arquivos de teste rodam em paralelo no mesmo banco e o
        // canal é do banco inteiro (outros testes também criam jobs).
        const deste = () => avisos.filter((a) => a === id);
        expect(deste()).toEqual([id]); // novo
        await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
        await q(edge.SQL_ERRO, [id, 'timeout', 5, 'w1', false]); // volta com espera de 30 s: sem aviso
        await espera();
        expect(deste()).toEqual([id]);
        await q(`update impressao_job set status='erro' where id=$1`, [id]);
        await q(`update impressao_job set status='pendente', claim_ate=null, erro=null where id=$1`, [id]); // reimprimir
        await espera();
        expect(deste()).toEqual([id, id]);
      } finally {
        await ouvinte.query('UNLISTEN *');
        ouvinte.release();
      }
    });

    it('impressora ocupada ou fora do ar fica de fora da reserva; as outras seguem', async () => {
      const deA = await job(LOJA_A, IMP_A, 'caixa');
      const usb = await job(LOJA_A, USB_1, 'cozinha');
      const r = await q(edge.SQL_RESERVAR, ['w1', LOJA_A, [IMP_A]]);
      expect(r.rows.map((x) => x.id)).toEqual([usb]);
      expect((await status(deA)).status).toBe('pendente');
    });

    it('devolver volta o job sem gastar tentativa (e só se for deste worker)', async () => {
      const id = await job(LOJA_A, IMP_A);
      await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      expect((await q(edge.SQL_DEVOLVER, [id, 'outro'])).rowCount).toBe(0);
      expect((await q(edge.SQL_DEVOLVER, [id, 'w1'])).rowCount).toBe(1);
      const r = (await q(`select status, tentativas, claim_ate from impressao_job where id=$1`, [id])).rows[0];
      expect(r).toMatchObject({ status: 'pendente', tentativas: 0, claim_ate: null });
    });

    it('estado da impressora: falhas somam, impressão certa zera; "sem responder" só enquanto falha', async () => {
      await q(`delete from impressora_status`);
      await q(edge.SQL_STATUS, [IMP_A, false, 'sem conexão']);
      await q(edge.SQL_STATUS, [IMP_A, false, 'sem conexão']);
      let r = (await q(`select falhas_seguidas, ultimo_erro from impressora_status where equipamento_id=$1`, [IMP_A])).rows[0];
      expect(r).toMatchObject({ falhas_seguidas: 2, ultimo_erro: 'sem conexão' });
      expect((await q(edge.SQL_SEM_RESPONDER, [LOJA_A])).rows.map((x) => x.id)).toEqual([IMP_A]);
      expect((await q(edge.SQL_SEM_RESPONDER, [LOJA_B])).rows).toHaveLength(0); // é da loja A
      await q(edge.SQL_STATUS, [IMP_A, true, null]);
      r = (await q(`select falhas_seguidas from impressora_status where equipamento_id=$1`, [IMP_A])).rows[0];
      expect(r.falhas_seguidas).toBe(0);
      expect((await q(edge.SQL_SEM_RESPONDER, [LOJA_A])).rows).toHaveLength(0);
    });

    it('DANFE mandada pela nuvem: vai na impressora do cupom da venda, uma vez só', async () => {
      await q(`update equipamento set faz_cupom = (id = $1)`, [IMP_A]);
      const cmd = randomUUID();
      // sem cupom da venda na fila → cai na impressora de cupom da loja
      let alvo = (await q(edge.SQL_DANFE_ALVO, [cmd, LOJA_A])).rows[0].id;
      expect(alvo).toBe(IMP_A);
      // com o cupom da venda impresso na USB → a DANFE vai para ela
      await q(`insert into impressao_job (tenant_id, unidade_id, equipamento_id, comanda_id, via, conteudo, status)
               values ($1,$2,$3,$4,'cliente','cupom','impresso')`, [T, LOJA_A, USB_1, cmd]);
      alvo = (await q(edge.SQL_DANFE_ALVO, [cmd, LOJA_A])).rows[0].id;
      expect(alvo).toBe(USB_1);
      expect((await q(edge.SQL_DANFE_JA_NA_FILA, [cmd])).rowCount).toBe(0);
      await q(edge.SQL_DANFE_INSERIR, [alvo, LOJA_A, cmd, 'DANFE']);
      expect((await q(edge.SQL_DANFE_JA_NA_FILA, [cmd])).rowCount).toBe(1);
      // da loja B sem impressora de cupom própria: não pega a da loja A
      expect((await q(edge.SQL_DANFE_ALVO, [null, LOJA_B])).rows[0].id).toBeNull();
    });

    it('DANFE, etiqueta e teste saem com UMA via; cupom e produção seguem as vias da impressora', async () => {
      await q(`update equipamento set vias = 3 where id = $1`, [IMP_A]);
      for (const via of ['cliente', 'producao', 'fiscal', 'etiqueta', 'teste'])
        await q(`insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo) values ($1,$2,$3,$4,'x')`, [T, LOJA_A, IMP_A, via]);
      const r = await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      const vias = Object.fromEntries(r.rows.map((x) => [x.via, x.vias]));
      expect(vias).toEqual({ cliente: 3, producao: 3, fiscal: 1, etiqueta: 1, teste: 1 });
      await q(`update equipamento set vias = 1 where id = $1`, [IMP_A]);
    });

    it('as vias do documento (regra, mig 327) vencem as da impressora; sem elas, as da impressora', async () => {
      await q(`update equipamento set vias = 3 where id = $1`, [IMP_A]);
      await q(`insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo, vias) values ($1,$2,$3,'cliente','regra',2), ($1,$2,$3,'cliente','sem regra',null)`, [T, LOJA_A, IMP_A]);
      const r = await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      const porConteudo = Object.fromEntries(r.rows.map((x) => [x.conteudo, x.vias]));
      expect(porConteudo).toEqual({ regra: 2, 'sem regra': 3 });
      await q(`update equipamento set vias = 1 where id = $1`, [IMP_A]);
    });

    it('a reserva informa se a impressora está desativada (o worker encerra com erro)', async () => {
      await q(`update equipamento set ativo = false where id = $1`, [IMP_A]);
      await job(LOJA_A, IMP_A);
      const r = await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      expect(r.rows[0].ativo).toBe(false);
      await q(`update equipamento set ativo = true where id = $1`, [IMP_A]);
    });

    it('comando "imprimir" da nuvem: grava na impressora certa, não repete, ignora impressora inexistente', async () => {
      const idDoJob = randomUUID(); // o id que o servidor tira do comando + impressora (comando-imprimir.mjs)
      const args = (eq: string, id = idDoJob) => [eq, LOJA_A, null, null, 'etiqueta', 'ETIQUETA 123', id, null];
      expect((await q(edge.SQL_JOB_DO_COMANDO, args(IMP_A))).rowCount).toBe(1);
      expect((await q(edge.SQL_JOB_DO_COMANDO, args(IMP_A))).rowCount).toBe(0); // reexecução do MESMO comando
      const semImpressora = randomUUID();
      expect((await q(edge.SQL_JOB_DO_COMANDO, args(semImpressora, randomUUID()))).rowCount).toBe(0);
      expect((await q(edge.SQL_IMPRESSORA_EXISTE, [semImpressora])).rowCount).toBe(0); // e o servidor sabe por quê
      expect((await q(edge.SQL_IMPRESSORA_EXISTE, [IMP_A])).rowCount).toBe(1);
      const r = await q(`select tenant_id, via, status from impressao_job where equipamento_id = $1`, [IMP_A]);
      expect(r.rows).toEqual([{ tenant_id: T, via: 'etiqueta', status: 'pendente' }]);
    });

    // Revisão de 22/12 (achado 4): o papel do caixa do delivery mandado da nuvem ao servidor da loja saía com as vias
    // do CADASTRO da impressora — o comando não levava as vias da regra e o SQL não gravava a coluna `vias`.
    it('comando "imprimir" da nuvem com as vias da regra: o job guarda as vias e a reserva as usa', async () => {
      await q(`update equipamento set vias = 3 where id = $1`, [IMP_A]);
      const comRegra = randomUUID();
      const semRegra = randomUUID();
      await q(edge.SQL_JOB_DO_COMANDO, [IMP_A, LOJA_A, null, null, 'cliente', 'caixa com regra', comRegra, 2]);
      await q(edge.SQL_JOB_DO_COMANDO, [IMP_A, LOJA_A, null, null, 'cliente', 'caixa sem regra', semRegra, null]);
      const gravadas = await q(`select conteudo, vias from impressao_job where equipamento_id = $1 order by conteudo`, [IMP_A]);
      expect(gravadas.rows).toEqual([{ conteudo: 'caixa com regra', vias: 2 }, { conteudo: 'caixa sem regra', vias: null }]);
      const r = await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      expect(Object.fromEntries(r.rows.map((x) => [x.conteudo, x.vias]))).toEqual({ 'caixa com regra': 2, 'caixa sem regra': 3 });
      await q(`update equipamento set vias = 1 where id = $1`, [IMP_A]);
    });

    // IMP-R1-05 (auditoria de Impressão, 28/11/2026): a conferência era pelo TEXTO em 10 min — duas ordens de produção
    // diferentes com o mesmo texto viravam uma; e o mesmo comando repetido depois de 11 min entrava de novo.
    it('IMP-R1-05: dois comandos de texto igual são dois trabalhos; o mesmo comando, mesmo 11 min depois, é um só', async () => {
      const texto = 'ORDEM DE PRODUCAO\n12 x Pao de alho';
      const cmd = (id: string) => [IMP_A, LOJA_A, null, null, 'producao', texto, id, null];
      const ordem1 = randomUUID();
      const ordem2 = randomUUID();
      expect((await q(edge.SQL_JOB_DO_COMANDO, cmd(ordem1))).rowCount).toBe(1);
      expect((await q(edge.SQL_JOB_DO_COMANDO, cmd(ordem2))).rowCount).toBe(1); // outra ordem, mesmo texto
      await q(`update impressao_job set criado_em = now() - interval '11 minutes'`);
      expect((await q(edge.SQL_JOB_DO_COMANDO, cmd(ordem1))).rowCount).toBe(0); // o mesmo comando, repetido tarde
      expect((await q(`select count(*)::int as n from impressao_job where equipamento_id = $1`, [IMP_A])).rows[0].n).toBe(2);
    });

    it('fila por impressora: quantos esperam e desde quando (saúde do servidor local)', async () => {
      await job(LOJA_A, IMP_A, 'a', 120);
      await job(LOJA_A, IMP_A, 'b', 10);
      await job(LOJA_B, IMP_B, 'c');
      const r = await q(edge.SQL_FILA_POR_IMPRESSORA, [LOJA_A]);
      expect(r.rows.map((x) => [x.id, x.pendentes])).toEqual([[IMP_A, 2]]);
      expect(Date.now() - new Date(r.rows[0].maisAntigoEm).getTime()).toBeGreaterThan(100_000);
    });

    it('dois workers ao mesmo tempo nunca pegam o mesmo job', async () => {
      for (let i = 0; i < 30; i++) await job(LOJA_A, IMP_A, `j${i}`);
      const [a, b] = await Promise.all([
        q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]),
        q(edge.SQL_RESERVAR, ['w2', LOJA_A, []]),
      ]);
      const ids = [...a.rows, ...b.rows].map((x) => x.id);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });

  describe('nuvem (ProducaoPedidoService.jobsPendentes)', () => {
    it('lote de no máximo 5, em ordem de chegada', async () => {
      for (let i = 0; i < 8; i++) await job(LOJA_A, IMP_A, `j${i}`, 10 - i);
      const r = await servico.jobsPendentes(T, LOJA_A);
      expect(r).toHaveLength(5);
      expect(r.map((x: any) => x.conteudo)).toEqual(['j0', 'j1', 'j2', 'j3', 'j4']);
    });

    it('USB presa a uma máquina só vai para ela; rede vai para qualquer uma', async () => {
      const usb = await job(LOJA_A, USB_1);
      const rede = await job(LOJA_A, IMP_A);
      const outra = await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-2', dispositivos: ['ELGIN i8'] });
      expect(outra.map((x: any) => x.id)).toEqual([rede]);
      const dona = await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-1', dispositivos: ['ELGIN i8'] });
      expect(dona.map((x: any) => x.id)).toEqual([usb]);
    });

    it('USB ainda sem máquina: só para quem tem a impressora instalada', async () => {
      const id = await job(LOJA_A, USB_LIVRE);
      expect(await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-2', dispositivos: ['Outra'] })).toHaveLength(0);
      expect(await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-3', dispositivos: [] })).toHaveLength(0);
      const r = await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-2', dispositivos: ['Bematech'] });
      expect(r.map((x: any) => x.id)).toEqual([id]);
    });

    it('agente antigo (sem se identificar) recebe como antes', async () => {
      await job(LOJA_A, USB_1);
      await job(LOJA_A, USB_LIVRE);
      expect(await servico.jobsPendentes(T, LOJA_A)).toHaveLength(2);
    });

    it('a primeira impressão confirmada fixa a máquina da USB (e não a troca depois)', async () => {
      const id = await job(LOJA_A, USB_LIVRE);
      await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-2', dispositivos: ['Bematech'] });
      await servico.marcarImpresso(T, id, 'CAIXA-2');
      const dono = async () =>
        (await q(`select agente_maquina from equipamento where id=$1`, [USB_LIVRE])).rows[0].agente_maquina;
      expect(await dono()).toBe('CAIXA-2');
      const id2 = await job(LOJA_A, USB_LIVRE);
      await servico.marcarImpresso(T, id2, 'CAIXA-9');
      expect(await dono()).toBe('CAIXA-2');
      await q(`update equipamento set agente_maquina = null where id=$1`, [USB_LIVRE]);
    });

    it('não fixa a máquina quando outro caixa tem impressora com o mesmo nome', async () => {
      servico.registrarAgente(T, 'CAIXA-1', ['Bematech']);
      servico.registrarAgente(T, 'CAIXA-2', ['Bematech']);
      const id = await job(LOJA_A, USB_LIVRE);
      await servico.marcarImpresso(T, id, 'CAIXA-2');
      const r = await q(`select agente_maquina from equipamento where id=$1`, [USB_LIVRE]);
      expect(r.rows[0].agente_maquina).toBeNull();
    });

    it('agente exclui impressoras ocupadas/fora do ar; devolver não gasta tentativa; estado grava', async () => {
      await q(`delete from impressora_status`);
      const a = await job(LOJA_A, IMP_A, 'a');
      const b = await job(LOJA_A, USB_1, 'b');
      const r = await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-1', dispositivos: ['ELGIN i8'], excluir: [IMP_A, 'lixo'] });
      expect(r.map((x: any) => x.id)).toEqual([b]);
      expect(r[0]).toHaveProperty('codepage');
      await servico.devolverJob(T, b, 'CAIXA-1'); // quem reservou
      expect(await status(b)).toMatchObject({ status: 'pendente' });
      await servico.jobsPendentes(T, LOJA_A);
      await servico.marcarErro(T, a, 'sem conexão');
      await servico.marcarImpresso(T, b, 'CAIXA-1');
      const est = await servico.estadoImpressoras(T, LOJA_A);
      expect(est.find((x: any) => x.id === IMP_A)).toMatchObject({ semResponder: true, ultimoErro: 'sem conexão' });
      expect(est.find((x: any) => x.id === USB_1)).toMatchObject({ semResponder: false });
      expect(est.find((x: any) => x.id === IMP_B)).toBeUndefined(); // da loja B
    });

    // IMP-R1-04 (parcial na rodada 2, 29/11/2026): A reserva, a reserva vence, B reserva e confirma; o erro ATRASADO de A
    // voltava o trabalho de "impresso" para "pendente" (e C imprimia de novo). E com a reserva de B ainda valendo, o erro de A
    // a soltava no meio da impressão.
    it('IMP-R1-04: o erro atrasado de quem perdeu a reserva não reabre o impresso nem solta a reserva de outro', async () => {
      await q(`delete from impressao_job`);
      const id = await job(LOJA_A, IMP_A, 'R104');
      expect((await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-A' })).map((x: any) => x.id)).toContain(id);
      await q(`update impressao_job set claim_ate = now() - interval '1 second' where id = $1`, [id]); // a vez de A venceu
      expect((await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-B' })).map((x: any) => x.id)).toContain(id);
      // B ainda imprimindo: o erro atrasado de A não solta a reserva de B.
      expect(await (servico as any).marcarErro(T, id, 'a conexão caiu', false, null, false, 'CAIXA-A')).toMatchObject({ ignorado: true });
      expect(await status(id)).toMatchObject({ status: 'enviando' });
      // B confirma; o erro atrasado de A (mesmo sem dizer a máquina) não reabre o impresso.
      await servico.marcarImpresso(T, id, 'CAIXA-B');
      await (servico as any).marcarErro(T, id, 'a conexão caiu');
      expect(await status(id)).toMatchObject({ status: 'impresso' });
      expect(await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-C' })).toHaveLength(0);
    });

    // IMP-R1-04 (conferência da rodada 2, 30/11/2026): o teste acima passava a máquina direto ao serviço — o AGENTE de verdade
    // mandava o erro SEM ela, e o servidor não barrava o erro atrasado. Aqui o corpo é o que o agente monta
    // (`corpoDoAvisoDoAgente`, edge/escpos.mjs) e passa pelo controller.
    it('IMP-R1-04: o erro atrasado do AGENTE (o corpo que ele monta, pelo controller) não solta a reserva de outro agente', async () => {
      await q(`delete from impressao_job`);
      const id = await job(LOJA_A, IMP_A, 'R104-agente');
      const controller = new ImpressaoController(servico, {} as any);
      const ctx = { tenantId: T, unidadeId: LOJA_A, equipamentoId: randomUUID(), estacaoId: null };
      await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-A' });
      await q(`update impressao_job set claim_ate = now() - interval '1 second' where id = $1`, [id]); // a vez de A venceu
      await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-B' }); // B pegou e está imprimindo
      const p = spawnSync(process.execPath, [join(__dirname, 'aviso-do-agente.cenarios.mjs'), 'CAIXA-A', 'a conexão caiu'], { encoding: 'utf8', timeout: 30_000 });
      if (p.status !== 0) throw new Error(`cenário falhou: ${p.stderr || p.error}`);
      const corpoDoAgente = JSON.parse(p.stdout.trim().split('\n').pop()!);
      expect(corpoDoAgente).toMatchObject({ maquina: 'CAIXA-A' });
      expect(await controller.erro(ctx as any, id, corpoDoAgente)).toMatchObject({ ignorado: true });
      const vigente = (await q(`select status, claim_por from impressao_job where id = $1`, [id])).rows[0];
      expect(vigente.status).toBe('enviando');
      expect(vigente.claim_por).toMatch(/^CAIXA-B#[0-9a-f]{16}$/); // a reserva de B, com a marca da tentativa (rodada 3)
      expect(await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-C' })).toHaveLength(0); // ninguém imprime junto com B
    });

    // IMP-R2-10 (conferência da rodada 2, 30/11/2026): o PC conferia a reserva só pelo relógio dele — a resposta demorada e o
    // cupom de várias vias que passa dos 120 s imprimiam o que já era de outro. A rota nova renova SÓ a reserva vigente do PC.
    it('IMP-R2-10: renovar (pelo controller) vale só para quem tem a reserva vigente — o que perdeu, o impresso e o inválido não', async () => {
      await q(`delete from impressao_job`);
      const id = await job(LOJA_A, IMP_A, 'R210');
      const controller = new ImpressaoController(servico, {} as any);
      const ctx: any = { tenantId: T, unidadeId: LOJA_A, equipamentoId: randomUUID(), estacaoId: null };
      await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-A' });
      expect(await controller.renovar(ctx, id, { maquina: 'CAIXA-A' })).toEqual({ ok: true });
      expect(await controller.renovar(ctx, id, { maquina: 'CAIXA-B' })).toEqual({ ok: false }); // não é dele
      // A reserva de A venceu entre dois PCs (a resposta dele demorou): A não renova mais, nem depois que B pegou.
      await q(`update impressao_job set claim_ate = now() - interval '1 second' where id = $1`, [id]);
      expect(await controller.renovar(ctx, id, { maquina: 'CAIXA-A' })).toEqual({ ok: false });
      await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-B' });
      expect(await controller.renovar(ctx, id, { maquina: 'CAIXA-A' })).toEqual({ ok: false });
      await q(`update impressao_job set claim_ate = now() + interval '5 seconds' where id = $1`, [id]);
      expect(await controller.renovar(ctx, id, { maquina: 'CAIXA-B' })).toEqual({ ok: true });
      const { rows } = await q(`select claim_ate > now() + interval '100 seconds' as andou from impressao_job where id = $1`, [id]);
      expect(rows[0].andou).toBe(true); // a reserva andou para 120 s
      await servico.marcarImpresso(T, id, 'CAIXA-B');
      expect(await controller.renovar(ctx, id, { maquina: 'CAIXA-B' })).toEqual({ ok: false }); // já terminou
      expect(await controller.renovar(ctx, 'lixo', {})).toEqual({ ok: false }); // id malformado: sem 500
      expect(await controller.renovar({ ...ctx, tenantId: randomUUID() }, id, { maquina: 'CAIXA-B' })).toEqual({ ok: false }); // outra empresa
    });

    it('IMP-R2-10: a estação renova só o que ELA reservou (não o de outra estação)', async () => {
      await q(`delete from impressao_job`);
      const S1 = randomUUID();
      const S2 = randomUUID();
      await q(`update equipamento set estacao_id = $1 where id = $2`, [S1, USB_LIVRE]);
      try {
        const id = await job(LOJA_A, USB_LIVRE, 'R210-estacao');
        expect((await servico.jobsPendentes(T, LOJA_A, { estacaoId: S1 })).map((x: any) => x.id)).toEqual([id]);
        expect(await servico.renovarReserva(T, id, null, S2)).toEqual({ ok: false });
        expect(await servico.renovarReserva(T, id, 'CAIXA-1', null)).toEqual({ ok: false }); // um agente não renova a da estação
        expect(await servico.renovarReserva(T, id, null, S1)).toEqual({ ok: true });
      } finally {
        await q(`update equipamento set estacao_id = null where id = $1`, [USB_LIVRE]);
      }
    });

    it('IMP-R1-03: na nuvem também — o enviando vencido volta marcado; o pendente e a etiqueta, não', async () => {
      await q(`delete from impressao_job`);
      const cupom = await job(LOJA_A, IMP_A, '@CB PEDIDO 9\nX-Burger', 30);
      const etiqueta = await job(LOJA_A, IMP_A, '@ETIQUETA:60x40\nFRANGO', 29);
      await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-A' });
      await q(`update impressao_job set claim_ate = now() - interval '1 second' where id = any($1::uuid[])`, [[cupom, etiqueta]]);
      const novo = await job(LOJA_A, IMP_A, '@CB PEDIDO 10');
      const r = await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-B' });
      const conteudo = (id: string) => r.find((x: any) => x.id === id)?.conteudo as string;
      expect(conteudo(cupom)).toBe(`${edge.MARCA_REIMPRESSAO}\n@C entrega anterior sem confirmação\n@CB PEDIDO 9\nX-Burger`);
      expect(conteudo(etiqueta)).toBe('@ETIQUETA:60x40\nFRANGO');
      expect(conteudo(novo)).toBe('@CB PEDIDO 10');
    });

    it('nuvem: vias de DANFE = 1 e a reserva devolve se a impressora está ativa', async () => {
      await q(`update equipamento set vias = 2 where id = $1`, [IMP_A]);
      await q(`insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo) values ($1,$2,$3,'fiscal','x')`, [T, LOJA_A, IMP_A]);
      const [j] = await servico.jobsPendentes(T, LOJA_A);
      expect(j).toMatchObject({ vias: 1, ativo: true });
      await q(`update equipamento set vias = 1 where id = $1`, [IMP_A]);
    });

    // IMP-R1-11 (auditoria da Impressão, 28/11/2026): a loja A tem servidor local ativo; a loja B imprime pela nuvem. A pergunta
    // "a EMPRESA tem servidor ativo?" fazia a reimpressão da loja B responder "use o servidor local" sem reimprimir nada.
    it('IMP-R1-11: o servidor ativo da loja A não barra a reimpressão da loja B (pela nuvem); a da loja A segue para o servidor', async () => {
      await q(`create table if not exists edge_status (tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`);
      await q(`create table if not exists edge_heartbeat (tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`);
      await q(`insert into edge_status (tenant_id, unidade_id) values ($1, $2)`, [T, LOJA_A]);
      (servico as any).db = drizzle(pool);
      const edgeAntes = process.env.EDGE_MODE;
      delete process.env.EDGE_MODE; // como NUVEM
      try {
        const daB = await job(LOJA_B, IMP_B);
        await q(`update impressao_job set status='erro', tentativas=5 where id=$1`, [daB]);
        expect(await servico.reimprimir(T, daB)).toEqual({ ok: true });
        expect((await status(daB)).status).toBe('pendente');
        const daA = await job(LOJA_A, IMP_A);
        await q(`update impressao_job set status='erro', tentativas=5 where id=$1`, [daA]);
        expect(await servico.reimprimir(T, daA)).toMatchObject({ ok: false, edge: true });
        expect((await status(daA)).status).toBe('erro');
      } finally {
        if (edgeAntes === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = edgeAntes;
        await q(`delete from edge_status where tenant_id = $1`, [T]);
      }
    });

    // IMP-R1-30: a impressora A imprimiu a via do pedido e a B falhou; alterar só o endereço mandava a via "PEDIDO ALTERADO"
    // para A e B — a B nunca teve a via original (regra 5A: "cada impressora que já imprimiu").
    it('IMP-R1-30: a alteração vai só à impressora que imprimiu a via; a que falhou não recebe', async () => {
      const comandaId = randomUUID();
      await q(
        `insert into impressao_job (tenant_id, unidade_id, equipamento_id, comanda_id, via, conteudo, status, criado_em)
         values ($1,$2,$3,$5,'cliente','via','impresso', now() - interval '1 minute'),
                ($1,$2,$4,$5,'cliente','via','erro', now() - interval '1 minute')`,
        [T, LOJA_A, IMP_A, IMP_B, comandaId],
      );
      const alvos: (string | null)[] = [];
      const delivery: any = Object.create(DeliveryService.prototype);
      delivery.db = drizzle(pool);
      delivery.vendas = { materializarCupomCaixa: async (_t: string, _c: string, _qr: any, _d: any, o: any) => (alvos.push(o?.alvo ?? null), { enfileirados: 1 }) };
      delivery.qrDespacho = async () => null;
      const ped = { id: randomUUID(), comandaId, unidadeId: LOJA_A, canal: 'cardapio', tipo: 'entrega', numero: 7 };
      const mudanca = { itens: [], endereco: { de: 'Rua A, 1', para: 'Rua B, 2', referencia: null }, taxa: null, troco: null };
      await delivery.imprimirViasDaAlteracao(T, ped, mudanca, new Set(), new Date(), false);
      expect(alvos).toEqual([[IMP_A]]); // uma chamada, com a lista das que imprimiram (IMP-R1-31, rodada 3)
    });

    it('reimprimir zera as tentativas', async () => {
      const id = await job(LOJA_A, IMP_A);
      await q(`update impressao_job set status='erro', tentativas=5 where id=$1`, [id]);
      (servico as any).db = drizzle(pool);
      const edgeAntes = process.env.EDGE_MODE;
      process.env.EDGE_MODE = 'true'; // reimpressão do próprio servidor local (sem consulta ao edge_status)
      try {
        await servico.reimprimir(T, id);
      } finally {
        if (edgeAntes === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = edgeAntes;
      }
      expect((await q(`select status, tentativas from impressao_job where id=$1`, [id])).rows[0]).toEqual({ status: 'pendente', tentativas: 0 });
    });

    it('devolver só vale para quem reservou', async () => {
      const id = await job(LOJA_A, IMP_A);
      await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-1', dispositivos: [] });
      await servico.devolverJob(T, id, 'CAIXA-2'); // outro agente: não mexe
      expect((await status(id)).status).toBe('enviando');
      await servico.devolverJob(T, id, 'CAIXA-1');
      expect((await status(id)).status).toBe('pendente');
    });

    it('estado mostra a fila parada da impressora', async () => {
      await job(LOJA_A, IMP_A, 'velho', 600);
      const edgeAntes = process.env.EDGE_MODE;
      process.env.EDGE_MODE = 'true';
      try {
        const est = await servico.estadoImpressoras(T, LOJA_A);
        const a = est.find((x: any) => x.id === IMP_A);
        expect(a.pendentes).toBe(1);
        expect(Date.now() - new Date(a.maisAntigoEm).getTime()).toBeGreaterThan(500_000);
      } finally {
        if (edgeAntes === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = edgeAntes;
      }
    });

    it('IMP-R1-07 (estação e agente): o erro com parte das vias impressas volta com a marca, uma vez, contando a tentativa', async () => {
      const linhaDo = async (id: string) => (await q(`select conteudo, tentativas, status from impressao_job where id = $1`, [id])).rows[0];
      // O erro vale só para o trabalho RESERVADO (rodada 3): cada volta é uma reserva (a espera da 1ª volta é vencida à mão).
      const reservar = async (id: string) => {
        await q(`update impressao_job set claim_ate = null where id = $1`, [id]);
        await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-1' });
      };
      const id = await job(LOJA_A, IMP_A, 'PEDIDO 40');
      await reservar(id);
      await (servico as any).marcarErro(T, id, 'a conexão caiu', false, null, true, 'CAIXA-1');
      let j = await linhaDo(id);
      expect(j).toMatchObject({ status: 'pendente', tentativas: 1 });
      expect(j.conteudo).toBe(`${edge.MARCA_REIMPRESSAO}\n@C cupom interrompido (parou no meio das vias)\nPEDIDO 40`);
      await reservar(id);
      await (servico as any).marcarErro(T, id, 'a conexão caiu', false, null, true, 'CAIXA-1');
      j = await linhaDo(id);
      expect(j.conteudo.split('REIMPRESS').length - 1).toBe(1);
      expect(j.tentativas).toBe(2);
      const semVia = await job(LOJA_A, IMP_A, 'PEDIDO 41');
      await reservar(semVia);
      await servico.marcarErro(T, semVia, 'timeout');
      expect((await linhaDo(semVia)).conteudo).toBe('PEDIDO 41');
    });

    it('erro definitivo não volta para a fila', async () => {
      const id = await job(LOJA_A, IMP_A);
      await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-1' });
      await servico.marcarErro(T, id, 'impressora de rede sem IP', true, null, false, 'CAIXA-1');
      expect((await status(id)).status).toBe('erro');
    });

    // ===== Rodada 3 (30/11/2026): a TENTATIVA da reserva (IMP-R3-02, IMP-R1-04, IMP-R3-01) =====
    const tentativaDe = (lista: any[], id: string) => lista.find((x: any) => x.id === id)?.tentativa as string;

    // A nuvem gravava o erro, o agente perdia a resposta e reenviava a MESMA confirmação (3 POSTs por falha): duas tentativas de
    // envio viravam 6 contagens, o cupom ia para "erro" e a 3ª reserva devolvia zero.
    it('IMP-R3-02: o erro repetido da MESMA tentativa (a resposta se perdeu) conta uma vez — o cupom não esgota as tentativas', async () => {
      await q(`delete from impressao_job`);
      const controller = new ImpressaoController(servico, {} as any);
      const ctx: any = { tenantId: T, unidadeId: LOJA_A, equipamentoId: randomUUID(), estacaoId: null };
      const id = await job(LOJA_A, IMP_A, 'R302');
      for (let envio = 1; envio <= 2; envio++) {
        await q(`update impressao_job set claim_ate = null where id = $1`, [id]); // a espera da volta anterior, vencida à mão
        const t = tentativaDe(await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-A' }), id);
        expect(t).toMatch(/^[0-9a-f]{16}$/);
        const corpo = { maquina: 'CAIXA-A', tentativa: t, erro: 'a impressora não respondeu', definitivo: false };
        expect(await controller.erro(ctx, id, corpo)).toEqual({ ok: true });
        // As 2 repetições do agente (a resposta se perdeu depois de gravar): reconhecidas, sem contar.
        expect(await controller.erro(ctx, id, corpo)).toMatchObject({ ok: true, repetido: true });
        expect(await controller.erro(ctx, id, corpo)).toMatchObject({ ok: true, repetido: true });
      }
      const j = (await q(`select status, tentativas from impressao_job where id = $1`, [id])).rows[0];
      expect(j).toEqual({ status: 'pendente', tentativas: 2 }); // 2 envios = 2 tentativas (antes: 6 e "erro")
      await q(`update impressao_job set claim_ate = null where id = $1`, [id]);
      expect((await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-A' })).map((x: any) => x.id)).toEqual([id]); // a 3ª reserva vem
    });

    // O erro tardio de uma tentativa ANTIGA do mesmo PC soltava a reserva NOVA dele (e um terceiro imprimia junto); e o erro tardio
    // reabria o erro DEFINITIVO que outro PC deu.
    it('IMP-R1-04: o erro tardio da tentativa antiga não solta a reserva nova do mesmo PC nem reabre o erro definitivo de outro', async () => {
      await q(`delete from impressao_job`);
      const controller = new ImpressaoController(servico, {} as any);
      const ctx: any = { tenantId: T, unidadeId: LOJA_A, equipamentoId: randomUUID(), estacaoId: null };
      const id = await job(LOJA_A, IMP_A, 'R104-r3');
      const t1 = tentativaDe(await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-A' }), id);
      await q(`update impressao_job set claim_ate = now() - interval '1 second' where id = $1`, [id]); // a 1ª venceu
      const t2 = tentativaDe(await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-A' }), id); // o MESMO PC pega de novo
      expect(t2).not.toBe(t1);
      // O erro (e a renovação, e o devolver) da 1ª tentativa chega atrasado: nada muda na 2ª.
      expect(await controller.erro(ctx, id, { maquina: 'CAIXA-A', tentativa: t1, erro: 'caiu' })).toMatchObject({ ignorado: true });
      expect(await controller.renovar(ctx, id, { maquina: 'CAIXA-A', tentativa: t1 })).toEqual({ ok: false });
      await controller.devolver(ctx, id, { maquina: 'CAIXA-A', tentativa: t1 });
      expect((await status(id)).status).toBe('enviando');
      expect(await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-C' })).toHaveLength(0); // ninguém imprime junto
      expect(await controller.renovar(ctx, id, { maquina: 'CAIXA-A', tentativa: t2 })).toEqual({ ok: true });
      // B pega depois que a 2ª venceu e dá erro DEFINITIVO; o erro tardio de A (identificado, com ou sem a marca) não o reabre.
      await q(`update impressao_job set claim_ate = now() - interval '1 second' where id = $1`, [id]);
      const tb = tentativaDe(await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-B' }), id);
      expect(await controller.erro(ctx, id, { maquina: 'CAIXA-B', tentativa: tb, erro: 'sem IP', definitivo: true })).toEqual({ ok: true });
      expect(await controller.erro(ctx, id, { maquina: 'CAIXA-A', tentativa: t2, erro: 'caiu' })).toMatchObject({ ignorado: true });
      expect(await controller.erro(ctx, id, { maquina: 'CAIXA-A', erro: 'caiu' })).toMatchObject({ ignorado: true });
      expect(await (servico as any).marcarErro(T, id, 'caiu')).toMatchObject({ ignorado: true }); // nem o agente antigo, sem a máquina
      expect((await status(id)).status).toBe('erro');
      expect(await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-C' })).toHaveLength(0); // um terceiro não reserva
    });

    it('IMP-R3-02: o PC antigo (sem a marca) segue valendo pela máquina; a estação também usa a marca no "interrompido"', async () => {
      await q(`delete from impressao_job`);
      const controller = new ImpressaoController(servico, {} as any);
      const ctx: any = { tenantId: T, unidadeId: LOJA_A, equipamentoId: randomUUID(), estacaoId: null };
      const id = await job(LOJA_A, IMP_A, 'antigo');
      await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-A' });
      expect(await controller.renovar(ctx, id, { maquina: 'CAIXA-A' })).toEqual({ ok: true });
      expect(await controller.erro(ctx, id, { maquina: 'CAIXA-A', erro: 'caiu', definitivo: false })).toEqual({ ok: true });
      expect((await q(`select status, tentativas from impressao_job where id = $1`, [id])).rows[0]).toEqual({ status: 'pendente', tentativas: 1 });
      const S1 = randomUUID();
      await q(`update equipamento set estacao_id = $1 where id = $2`, [S1, USB_LIVRE]);
      try {
        const daEstacao = await job(LOJA_A, USB_LIVRE, 'estacao');
        const t1 = tentativaDe(await servico.jobsPendentes(T, LOJA_A, { estacaoId: S1 }), daEstacao);
        await servico.marcarInterrompido(T, daEstacao, 'sem papel', S1, t1);
        // O aviso repetido da mesma tentativa: reconhecido (sem 404); o de uma tentativa que não é a vigente: 404.
        expect(await servico.marcarInterrompido(T, daEstacao, 'sem papel', S1, t1)).toMatchObject({ repetido: true });
        const t2 = tentativaDe(await servico.jobsPendentes(T, LOJA_A, { estacaoId: S1 }), daEstacao);
        await expect(servico.marcarInterrompido(T, daEstacao, 'sem papel', S1, t1)).rejects.toThrow(/desta estação/);
        expect((await status(daEstacao)).status).toBe('enviando');
        await servico.marcarInterrompido(T, daEstacao, 'tampa aberta', S1, t2);
        expect((await status(daEstacao)).status).toBe('pendente');
      } finally {
        await q(`update equipamento set estacao_id = null where id = $1`, [USB_LIVRE]);
      }
    });

    // Dois gestores com o diálogo do mesmo cupom com erro aberto: o 1º reimprimia; o 2º confirmava o diálogo antigo com o cupom já
    // com o agente A (enviando) ou logo depois de impresso — o trabalho voltava a "pendente" e B imprimia o mesmo cupom.
    it('IMP-R3-01: a confirmação antiga de reimpressão não reabre o cupom que outro operador já retomou (antes e depois do ACK)', async () => {
      await q(`delete from impressao_job`);
      const controller = new ImpressaoController(servico, {} as any);
      const gestor: any = { tenantId: T, unidadeId: null };
      const edgeAntes = process.env.EDGE_MODE;
      process.env.EDGE_MODE = 'true'; // reimpressão do próprio servidor (sem consulta ao edge_status)
      try {
        const id = await job(LOJA_A, IMP_A, 'R301');
        await q(`update impressao_job set status = 'erro', tentativas = 5 where id = $1`, [id]);
        const visto = { tentativas: 5 }; // o que os dois diálogos mostravam
        expect(await controller.reimprimir(gestor, id, visto)).toEqual({ ok: true }); // o 1º gestor
        await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-A' }); // A pegou e está imprimindo
        await expect(controller.reimprimir(gestor, id, visto)).rejects.toThrow(/Outro operador/); // o 2º, com A imprimindo
        expect((await status(id)).status).toBe('enviando');
        await servico.marcarImpresso(T, id, 'CAIXA-A'); // A concluiu (ACK)
        await expect(controller.reimprimir(gestor, id, visto)).rejects.toThrow(/Outro operador/); // o 2º, depois do ACK
        expect((await status(id)).status).toBe('impresso');
        expect(await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-B' })).toHaveLength(0); // B não recebe o mesmo cupom
        // A falha nova de outro tamanho (1 tentativa) também não é a que o diálogo antigo mostrava (5).
        const outro = await job(LOJA_A, IMP_A, 'R301-b');
        await q(`update impressao_job set status = 'erro', tentativas = 1 where id = $1`, [outro]);
        await expect(controller.reimprimir(gestor, outro, { tentativas: 5 })).rejects.toThrow(/Outro operador/);
        expect(await controller.reimprimir(gestor, outro, { tentativas: 1 })).toEqual({ ok: true });
        await expect(controller.reimprimir(gestor, randomUUID(), {})).rejects.toThrow(/não encontrado/);
      } finally {
        if (edgeAntes === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = edgeAntes;
      }
    });

    // IMP-R1-25 (rodada 3): uma transação travou a tabela de estado; a consulta estourou o prazo (150 ms) e o serviço respondia
    // LISTA VAZIA como leitura boa — a tela trocava o mapa e a impressora sem papel passava a "sem estado".
    it('IMP-R1-25: a leitura do estado presa atrás de uma trava responde "não li" (503), nunca a lista vazia', async () => {
      const trava = await pool.connect();
      const curto = new Pool({ connectionString: URL_PG, options: `-c search_path=${schema} -c statement_timeout=150` });
      const s2: any = Object.create(ProducaoPedidoService.prototype);
      s2.db = drizzle(curto);
      try {
        await trava.query('begin');
        await trava.query('lock table impressora_status in access exclusive mode');
        await expect(s2.estadoImpressoras(T, LOJA_A)).rejects.toMatchObject({ status: 503 });
        await trava.query('rollback');
        expect(Array.isArray(await s2.estadoImpressoras(T, LOJA_A))).toBe(true); // sem a trava, lê
      } finally {
        await trava.query('rollback').catch(() => undefined);
        trava.release();
        await curto.end();
      }
    });

    // O agente entregou e a impressora não confirmou (IMP-R3-03): o cupom fica impresso (não repete) e a impressora, "confira a via".
    it('IMP-R3-03: o "impresso" incerto do agente põe a impressora em "sem resposta" com o aviso; o próximo certo tira', async () => {
      await q(`delete from impressao_job`);
      await q(`delete from impressora_status where equipamento_id = $1`, [IMP_A]);
      const controller = new ImpressaoController(servico, {} as any);
      const ctx: any = { tenantId: T, unidadeId: LOJA_A, equipamentoId: randomUUID(), estacaoId: null };
      const id = await job(LOJA_A, IMP_A, 'R303');
      await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-A' });
      await controller.impresso(ctx, id, { maquina: 'CAIXA-A', incerta: 'a impressora recebeu a via e não fechou a conexão — confira se a via saiu' });
      const est = async () => (await q(`select estado, estado_detalhe from impressora_status where equipamento_id = $1`, [IMP_A])).rows[0];
      expect((await status(id)).status).toBe('impresso');
      expect(await est()).toEqual({ estado: 'sem_resposta', estado_detalhe: 'a impressora recebeu a via e não fechou a conexão — confira se a via saiu' });
      const id2 = await job(LOJA_A, IMP_A, 'R303-b');
      await servico.jobsPendentes(T, LOJA_A, { maquina: 'CAIXA-A' });
      await controller.impresso(ctx, id2, { maquina: 'CAIXA-A' });
      expect(await est()).toEqual({ estado: 'pronta', estado_detalhe: null });
    });
  });

  // Fase 1 da central de impressão (mig 324): o servidor pergunta o estado à impressora de rede.
  describe('estado da impressora e cupom interrompido (servidor local)', () => {
    const linha = async (id: string) =>
      (await q(`select status, claim_por, erro, conteudo, tentativas from impressao_job where id = $1`, [id])).rows[0];

    it('interrompido: volta para a fila sem gastar tentativa, com a marca de reimpressão UMA vez', async () => {
      const id = await job(LOJA_A, IMP_A, 'PEDIDO 27\nX-BURGER');
      await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      expect((await q(edge.SQL_INTERROMPIDO, [id, 'w1', 'sem papel'])).rowCount).toBe(1);
      let j = await linha(id);
      expect(j).toMatchObject({ status: 'pendente', claim_por: null, erro: 'interrompido: sem papel', tentativas: 0 });
      expect(j.conteudo).toBe(`${edge.MARCA_REIMPRESSAO}\n@C cupom interrompido (sem papel)\nPEDIDO 27\nX-BURGER`);
      // Parou de novo: a marca não se repete.
      await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      await q(edge.SQL_INTERROMPIDO, [id, 'w1', 'tampa aberta']);
      j = await linha(id);
      expect(j.conteudo.split('REIMPRESS').length - 1).toBe(1);
      expect(j.erro).toBe('interrompido: tampa aberta');
    });

    it('interrompido: só quem reservou marca; etiqueta não leva a marca (o formato dela vem do começo)', async () => {
      const outro = await job(LOJA_A, IMP_A, 'cupom');
      await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      expect((await q(edge.SQL_INTERROMPIDO, [outro, 'w2', 'sem papel'])).rowCount).toBe(0);
      await q(`delete from impressao_job`);
      const etiqueta = await job(LOJA_A, IMP_A, '@ETIQUETA:40x40\n@BPRODUTO');
      await q(edge.SQL_RESERVAR, ['w1', LOJA_A, []]);
      await q(edge.SQL_INTERROMPIDO, [etiqueta, 'w1', 'sem papel']);
      expect((await linha(etiqueta)).conteudo).toBe('@ETIQUETA:40x40\n@BPRODUTO');
    });

    it('estado: "desde quando" só muda quando o estado muda; a saúde lista só o que não está pronta', async () => {
      const desde = async () => {
        const r = (await q(`select estado, estado_em from impressora_status where equipamento_id = $1`, [IMP_A])).rows[0];
        return { estado: r.estado, estado_em: new Date(r.estado_em) }; // o driver pode devolver texto
      };
      await q(edge.SQL_ESTADO, [IMP_A, 'sem_papel', 'sem papel']);
      const a = await desde();
      expect(a.estado).toBe('sem_papel');
      await new Promise((r) => setTimeout(r, 20));
      await q(edge.SQL_ESTADO, [IMP_A, 'sem_papel', 'sem papel']);
      expect((await desde()).estado_em.getTime()).toBe(a.estado_em.getTime());
      let aviso = await q(edge.SQL_IMPRESSORAS_COM_AVISO, [LOJA_A]);
      expect(aviso.rows.map((x) => [x.id, x.estado])).toContainEqual([IMP_A, 'sem_papel']);
      await q(edge.SQL_ESTADO, [IMP_A, 'pronta', null]);
      expect((await desde()).estado_em.getTime()).toBeGreaterThan(a.estado_em.getTime());
      aviso = await q(edge.SQL_IMPRESSORAS_COM_AVISO, [LOJA_A]);
      expect(aviso.rows.map((x) => x.id)).not.toContain(IMP_A);
    });

    // IMP-R1-24: a impressora sem telemetria falhou ("sem resposta") e voltou a imprimir — o aviso ficava no painel.
    it('IMP-R1-24: o cupom certo tira o "sem resposta"; falta de papel fica até a impressora dizer que voltou', async () => {
      const avisos = async () => (await q(edge.SQL_IMPRESSORAS_COM_AVISO, [LOJA_A])).rows.filter((x) => x.id === IMP_A).map((x) => x.estado);
      await q(edge.SQL_ESTADO, [IMP_A, 'sem_resposta', 'timeout']);
      expect(await avisos()).toEqual(['sem_resposta']);
      await q(edge.SQL_LIMPAR_SEM_RESPOSTA, [IMP_A]);
      expect(await avisos()).toEqual([]);
      await q(edge.SQL_ESTADO, [IMP_A, 'sem_papel', 'sem papel']);
      await q(edge.SQL_LIMPAR_SEM_RESPOSTA, [IMP_A]);
      expect(await avisos()).toEqual(['sem_papel']);
      await q(edge.SQL_ESTADO, [IMP_A, 'pronta', null]);
    });
  });

  // Auditoria da Impressão, rodada 4 (30/11/2026) — o comando "testar impressora" da nuvem no servidor da loja, de verdade no
  // Postgres (edge/comando-imprimir.mjs › enfileirarTesteDoComando, pelo comando-teste-pg.cenarios.mjs).
  describe('comando "testar impressora" da nuvem (IMP-R4-08 e IMP-R4-09)', () => {
    const LOJA_T = randomUUID();
    const LOJA_OUTRA = randomUUID();
    const LOJA_SO_DESATIVADA = randomUUID();
    const ATIVA_1 = randomUUID();
    const ATIVA_2 = randomUUID();
    const INATIVA = randomUUID();
    const DA_OUTRA = randomUUID();
    const DESATIVADA_SO = randomUUID();
    let r: any;

    beforeAll(async () => {
      await q(
        `insert into equipamento (id, tenant_id, unidade_id, nome, tipo, host, ativo) values
           ($1,$6,$7,'caixa','impressora','10.0.9.1',true), ($2,$6,$7,'cozinha','impressora','10.0.9.2',true),
           ($3,$6,$7,'velha','impressora','10.0.9.3',false), ($4,$6,$8,'filial','impressora','10.0.9.4',true),
           ($5,$6,$9,'parada','impressora','10.0.9.5',false)`,
        [ATIVA_1, ATIVA_2, INATIVA, DA_OUTRA, DESATIVADA_SO, T, LOJA_T, LOJA_OUTRA, LOJA_SO_DESATIVADA],
      );
      const p = spawnSync(process.execPath, [join(__dirname, 'comando-teste-pg.cenarios.mjs')], {
        encoding: 'utf8',
        timeout: 60_000,
        env: {
          ...process.env,
          CENARIO_PG: JSON.stringify({
            schema, loja: LOJA_T, ativa1: ATIVA_1, inativa: INATIVA, outraLoja: DA_OUTRA,
            lojaSoDesativada: LOJA_SO_DESATIVADA, lojaVazia: randomUUID(),
          }),
        },
      });
      if (p.status !== 0) throw new Error(`cenários falharam: ${p.stderr || p.error}`);
      r = JSON.parse(p.stdout.trim().split('\n').pop()!);
    });
    afterAll(() => q(`delete from equipamento where id = any($1::uuid[])`, [[ATIVA_1, ATIVA_2, INATIVA, DA_OUTRA, DESATIVADA_SO]]));

    // O auditor: a confirmação à nuvem se perdeu, outra instância releu o MESMO comando e gravou outra via com outro UUID.
    it('IMP-R4-08: o mesmo comando relido não grava outra via de teste — individual e de todas as impressoras', () => {
      expect(r.umPrimeira).toEqual({ ok: true, resultado: 'teste enfileirado em 1 impressora(s)' });
      expect(r.umDeNovo.ok).toBe(true);
      expect(r.umDeNovo.resultado).toMatch(/^1 já estava na fila \(o mesmo comando, repetido\)/);
      expect(r.depoisDoUm).toEqual([{ imp: ATIVA_1, n: 1 }]);
      expect(r.outroComando).toEqual({ ok: true, resultado: 'teste enfileirado em 1 impressora(s)' }); // outro clique = outra via
      expect(r.depoisDoOutro).toEqual([{ imp: ATIVA_1, n: 2 }]);
      // Todas: as duas ativas desta loja; a desativada fica de fora (dito no resultado); a da outra loja não entra.
      expect(r.todasPrimeira.ok).toBe(true);
      expect(r.todasPrimeira.resultado).toBe('teste enfileirado em 2 impressora(s); 1 desativada ficou de fora (velha)');
      expect(r.todasDeNovo.resultado).toMatch(/^2 já estavam na fila \(o mesmo comando, repetido\)/);
      expect(r.depoisDeTodas).toEqual([{ imp: ATIVA_1, n: 1 }, { imp: ATIVA_2, n: 1 }].sort((a, b) => a.imp.localeCompare(b.imp)));
      expect(r.comRecibo).toEqual({ ok: true, resultado: expect.stringMatching(/já tratado por este servidor/) });
      expect(r.depoisDoRecibo).toEqual(r.depoisDeTodas);
    });

    // O auditor: "teste enfileirado em 0 impressora(s)" e "sem impressora de cupom nesta loja" viravam "executado".
    it('IMP-R4-09: sem destino é ERRO com o motivo; a impressora que ainda não desceu espera (20 min) e só então é erro', () => {
      expect(r.desativada).toEqual({ ok: false, resultado: expect.stringMatching(/^não impresso: a impressora velha está desativada — ative/) });
      expect(r.outraLoja).toEqual({ ok: false, resultado: expect.stringMatching(/não é da loja deste servidor/) });
      expect(r.naoDesceu).toEqual({ esperar: true });
      expect(r.naoDesceuNoPrazo).toEqual({ ok: false, resultado: expect.stringMatching(/não chegou a este servidor em 20 min/) });
      expect(r.lojaSoDesativada).toEqual({ ok: false, resultado: expect.stringMatching(/^não impresso: nenhuma impressora ativa nesta loja \(1 desativada\)/) });
      expect(r.lojaSemImpressora).toEqual({ ok: false, resultado: expect.stringMatching(/^não impresso: nenhuma impressora cadastrada/) });
      expect(r.depoisDosSemDestino).toEqual([]); // nenhuma via gravada
    });
  });
});

// Sem banco: as regras puras do impressao-fila.mjs que a estação usa (IMP-R1-17 e IMP-R1-23).
describe('estação: a marca de reimpressão e a vez da impressora (sem banco)', () => {
  const edge: any = carregarSqlDoEdge();

  it('IMP-R1-17: a etiqueta sai sem a marca (o @ETIQUETA tem de ser a 1ª linha); o cupom leva uma vez só', () => {
    const etiqueta = '@ETIQUETA:60x40\nFRANGO\nVALIDADE 30/11';
    expect(edge.comMarcaDeReimpressao(etiqueta)).toBe(etiqueta);
    expect(edge.comMarcaDeReimpressao('@CB PEDIDO 12\nX-Burger')).toBe(`${edge.MARCA_REIMPRESSAO}\n@CB PEDIDO 12\nX-Burger`);
    const marcado = `${edge.MARCA_REIMPRESSAO}\n@CB PEDIDO 12`;
    expect(edge.comMarcaDeReimpressao(marcado)).toBe(marcado);
  });

  it('IMP-R1-23: o envio direto toma a vez — a fila não começa no meio, dois cliques não saem juntos, e o que chegou sai depois', async () => {
    const filas = new Map<string, any>();
    const seguidas: string[] = [];
    const seguir = (chave: string) => seguidas.push(chave);
    let soltar: () => void = () => {};
    const enviando = edge.naVezDaImpressora(filas, 'imp-1', () => new Promise<string>((ok) => (soltar = () => ok('saiu'))), seguir);
    // Durante o envio direto: a fila está "rodando" (o rodarFila sai sem começar) e o segundo clique é recusado.
    expect(filas.get('imp-1')?.rodando).toBe(true);
    await expect(edge.naVezDaImpressora(filas, 'imp-1', async () => 'outro', seguir)).rejects.toThrow(/imprimindo agora/);
    // Um cupom chega pela fila no meio do envio direto: entra na fila e espera.
    filas.get('imp-1').jobs.push({ job: { id: 'j1' } });
    soltar();
    await expect(enviando).resolves.toBe('saiu');
    expect(filas.get('imp-1').rodando).toBe(false);
    expect(seguidas).toEqual(['imp-1']); // o que chegou anda logo depois
    // Sem nada na fila, a entrada sai do Map; com a fila rodando, recusa sem mexer nela.
    const filas2 = new Map<string, any>();
    await edge.naVezDaImpressora(filas2, 'imp-2', async () => 'ok', seguir);
    expect(filas2.has('imp-2')).toBe(false);
    filas2.set('imp-3', { jobs: [{ job: { id: 'j' } }], rodando: true });
    await expect(edge.naVezDaImpressora(filas2, 'imp-3', async () => 'x', seguir)).rejects.toThrow(/imprimindo agora/);
    expect(filas2.get('imp-3').rodando).toBe(true);
    // O envio que falha também devolve a vez.
    await expect(
      edge.naVezDaImpressora(filas2, 'imp-4', async () => {
        throw new Error('caiu');
      }, seguir),
    ).rejects.toThrow('caiu');
    expect(filas2.has('imp-4')).toBe(false);
  });

  it('a estação usa as duas regras (o "reimprimir o último" e o envio direto)', () => {
    const s = readFileSync(join(RAIZ, 'edge', 'estacao-impressao.mjs'), 'utf8');
    expect(s).toMatch(/const conteudo = comMarcaDeReimpressao\(u\.conteudo\);/);
    expect(s).toMatch(/return naVezDaImpressora\(filas, equipamentoId \|\| '-', \(\) => enviarUmaAgora\(alvo, equipamentoId, conteudo\), rodarFila\);/);
    expect(s).not.toMatch(/MARCA_REIMPRESSAO\}\\n\$\{u\.conteudo\}/);
  });
});
