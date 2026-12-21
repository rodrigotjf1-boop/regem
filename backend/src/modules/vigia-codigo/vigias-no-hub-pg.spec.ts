import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { type HubDosVigias, VigiasNoHubService } from './vigias-no-hub.service';
import { VIGIAS_DO_REGEM } from './vigias-no-hub';
import { hojeISO, somarDias } from '../../common/data';
import { ID_DA_EMPRESA_DE_AVALIACAO } from '../../common/avaliacao-do-atendente';
import { apagarEsquemaDeTeste, comTravaDaEmpresa } from '../../common/corrida-de-catalogo';
import { FONTES_VIGIADAS } from '../dependencias/dependencias-fontes';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Os outros vigias do Regem na fila de achados do hub (AG4, fase 4; mig 597), contra o Postgres de verdade. As tabelas lidas são só
// da nuvem: num schema próprio, como a spec do vigia de código (o banco do CI é de loja e não as tem). O hub é de mentira: guarda o
// que chegou e responde o que o teste mandar. Nada de rede.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('vigias-no-hub-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIG = (arq: string) => readFileSync(join(__dirname, '..', '..', '..', '..', 'database', 'migrations', arq), 'utf8');
const MIGRATIONS = [
  '572_vigia_de_codigo.sql', '597_vigia_no_hub.sql', '414_vigia_incidente.sql', '415_ia_por_empresa.sql', '574_mister_cache_e_citacao.sql', '423_dependencia_leitura.sql',
  '579_dependencia_vencida.sql', '424_mister_avaliacao.sql', '543_atendente_avaliacao.sql', '592_mister_diario.sql', '215_whatsapp_mensagem.sql',
];

class HubDeMentira {
  ligado = true;
  voltas: any[] = [];
  respostas: string[] = [];
  durante: (() => Promise<void>) | null = null;
  async entregarVolta(v: any) {
    this.voltas.push(JSON.parse(JSON.stringify(v)));
    const d = this.durante;
    this.durante = null;
    if (d) await d();
    return this.respostas.shift() ?? 'ok';
  }
}
class VigiasDeTeste extends VigiasNoHubService {
  falso = new HubDeMentira();
  voltaDaLoja: Date | null = new Date();
  protected hub(): HubDosVigias | null {
    return this.falso as unknown as HubDosVigias;
  }
  protected ultimaVoltaDaLoja(): Date | null {
    return this.voltaDaLoja;
  }
}

descrever('os outros vigias do Regem na fila do hub (Postgres)', () => {
  const SCHEMA = `teste_vigias_hub_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public` });
  const db = drizzle(pool) as any;
  const q = async (s: string, p: unknown[] = []) => (await pool.query(s, p)).rows;
  let svc: VigiasDeTeste;
  const T = randomUUID();
  const OUTRA = randomUUID();
  let pessoa = '';
  const HOJE = hojeISO();
  const ONTEM = somarDias(HOJE, -1);
  const ultima = () => svc.falso.voltas.at(-1);
  const linha = async (v: string) => (await q(`select * from vigia_entrega_hub where vigia = $1`, [v]))[0];
  const ENTREGUE_HA = (v: string, horas: number) => q(`update vigia_entrega_hub set entregue_em = now() - make_interval(hours => $2::int) where vigia = $1`, [v, horas]);

  beforeAll(async () => {
    await pool.query(`create schema ${SCHEMA}`);
    for (const m of MIGRATIONS) await pool.query(comTravaDaEmpresa(MIG(m)));
    // A migration da entrega é idempotente: de novo, sem erro.
    await pool.query(comTravaDaEmpresa(MIG('597_vigia_no_hub.sql')));
    // A configuração do cardápio é do banco da loja: aqui basta a empresa e o número oficial ligado.
    await q(`create table cardapio_config (tenant_id uuid, wa_cloud_phone_id text)`);
    await q(`insert into empresa (id, nome) values ($1, 'Hamburgueria Segredo da Fila'), ($2, 'Pizzaria Segredo da Fila')`, [T, OUTRA]);
    [{ id: pessoa }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Pessoa Segredo') returning id`, [T]);
  });
  afterAll(async () => {
    await pool.query(apagarEsquemaDeTeste(SCHEMA));
    await q(`delete from colaborador where tenant_id = $1`, [T]).catch(() => {});
    for (const id of [T, OUTRA]) await q(`delete from empresa where id = $1`, [id]).catch(() => {});
    await pool.end();
  });
  beforeEach(async () => {
    svc = new VigiasDeTeste(db);
    await q(`truncate vigia_entrega_hub, vigia_incidente, dependencia_leitura, dependencia_vencida, mister_avaliacao, atendente_avaliacao, ia_uso_dia, whatsapp_mensagem, cardapio_config`);
  });

  it('o hub desligado: nada é lido, e nada fica gravado', async () => {
    svc.falso.ligado = false;
    for (const v of VIGIAS_DO_REGEM) expect(await svc.entregar(v)).toBe('desligado');
    expect(svc.falso.voltas).toEqual([]);
    expect(await q(`select * from vigia_entrega_hub`)).toEqual([]);
  });

  describe('a vez, a marca e a espera', () => {
    const USO = (falhas: number) =>
      q(`insert into ia_uso_dia (tenant_id, dia, recurso, provedor, modelo, origem, chamadas, falhas) values ($1, $2, 'atendente', 'anthropic', 'claude-haiku-5-5', 'lojista', 20, $3)
         on conflict (tenant_id, dia, recurso, provedor, modelo, origem) do update set falhas = excluded.falhas`, [T, ONTEM, falhas]);

    it('sem novidade não repete, até a hora do sinal de vida; com novidade, vai na hora', async () => {
      expect(await svc.entregar('auditor')).toBe('ok');
      expect(ultima()).toEqual({ vigia: 'auditor', regras_conferidas: ['gasto_da_ia', 'ia_falhando', 'teto_de_mensagens'], achados: [] });
      expect(await svc.entregar('auditor')).toBe('sem_novidade');
      expect(svc.falso.voltas).toHaveLength(1);
      await USO(15);
      expect(await svc.entregar('auditor')).toBe('ok');
      expect(ultima().achados).toEqual([expect.objectContaining({ regra: 'ia_falhando', chave: 'falha:atendente' })]);
      await ENTREGUE_HA('auditor', 1);
      expect(await svc.entregar('auditor')).toBe('ok');
      expect(svc.falso.voltas).toHaveLength(3);
      expect(await linha('auditor')).toMatchObject({ erro: null, pego_em: null, tentar_em: null });
    });

    it('o hub fora: nada é dado como entregue, e a volta seguinte manda o estado novo', async () => {
      svc.falso.respostas = ['depois'];
      expect(await svc.entregar('auditor')).toBe('depois');
      expect(await linha('auditor')).toMatchObject({ marca: null, entregue_em: null, erro: 'O hub não respondeu.', pego_em: null });
      expect(await svc.entregar('auditor')).toBe('ok');
      expect((await linha('auditor')).erro).toBeNull();
    });

    it('o formato recusado espera 6 horas, sem segurar os outros vigias', async () => {
      svc.falso.respostas = ['recusado'];
      expect(await svc.entregar('auditor')).toBe('recusado');
      expect(await svc.entregar('auditor')).toBe('ocupado');
      expect(await svc.entregar('incidentes_da_loja')).toBe('ok');
      const [{ h }] = await q(`select extract(epoch from tentar_em - now()) / 3600 as h from vigia_entrega_hub where vigia = 'auditor'`);
      expect(Number(h)).toBeGreaterThan(5.9);
    });

    it('duas rodadas ao mesmo tempo: uma manda, a outra encontra a vez tomada; a vez vencida é pega, e o dono antigo não grava por cima', async () => {
      const outra = new VigiasDeTeste(db);
      svc.falso.durante = async () => {
        expect(await outra.entregar('auditor')).toBe('ocupado');
        await q(`update vigia_entrega_hub set pego_em = now() - interval '11 minutes' where vigia = 'auditor'`);
        outra.falso.respostas = ['depois'];
        expect(await outra.entregar('auditor')).toBe('depois');
      };
      expect(await svc.entregar('auditor')).toBe('ok');
      expect(await linha('auditor')).toMatchObject({ marca: null, entregue_em: null, erro: 'O hub não respondeu.' });
    });

    it('não conseguiu ler: manda a falha, e não uma lista vazia que fecharia tudo', async () => {
      await q(`alter table ia_uso_dia rename column chamadas to fora`);
      try {
        expect(await svc.entregar('auditor')).toBe('falhou');
      } finally {
        await q(`alter table ia_uso_dia rename column fora to chamadas`);
      }
      expect(Object.keys(ultima()).sort()).toEqual(['erro', 'vigia']);
      expect(await linha('auditor')).toMatchObject({ marca: null, entregue_em: null, pego_em: null });
      expect((await linha('auditor')).erro).toContain('A leitura falhou');
    });
  });

  describe('os incidentes da loja', () => {
    const AGORA = new Date('2026-12-20T15:00:00Z'); // 12h em São Paulo
    const NOVE = new Date('2026-12-20T12:10:00Z'); // 9h10
    const incidente = (regra: string, haHoras: number, situacao = 'aberto') =>
      q(`insert into vigia_incidente (tenant_id, equipamento_id, regra, chave, gravidade, publico, situacao, evidencia, primeira_em)
         values ($1, $2, $3, $4, 'critico', 'distribuicao', $5, '{"livreMb": 700}'::jsonb, $6)`, [T, randomUUID(), regra, `srv:${randomUUID()}`, situacao, new Date(AGORA.getTime() - haHoras * 3_600_000).toISOString()]);

    it('só o aberto, do tempo da regra; nenhum nome de loja sai', async () => {
      svc.voltaDaLoja = AGORA;
      await incidente('disco_baixo', 5);
      await incidente('disco_baixo', 50, 'recuperado');
      await incidente('servidor_sem_sinal', 20);
      await incidente('impressora_parada', 200);
      expect(await svc.entregar('incidentes_da_loja', AGORA)).toBe('ok');
      expect(ultima().achados.map((a: any) => a.regra)).toEqual(['disco_baixo']);
      expect(ultima().regras_conferidas).toEqual(expect.arrayContaining(['disco_baixo', 'servidor_sem_sinal']));
      expect(JSON.stringify(svc.falso.voltas)).not.toContain('Segredo');
    });

    it('o vigia da loja desligado ou parado: nada vai (a tabela quieta não é sinal de que está tudo bem)', async () => {
      svc.voltaDaLoja = null;
      expect(await svc.entregar('incidentes_da_loja', AGORA)).toBe('sem_sinal');
      svc.voltaDaLoja = new Date(AGORA.getTime() - 16 * 60_000);
      expect(await svc.entregar('incidentes_da_loja', AGORA)).toBe('sem_sinal');
      expect(svc.falso.voltas).toEqual([]);
      svc.voltaDaLoja = new Date(AGORA.getTime() - 14 * 60_000);
      expect(await svc.entregar('incidentes_da_loja', AGORA)).toBe('ok');
    });

    it('o WhatsApp que parou de receber: uma vez por dia, às 9h, e só o número oficial ligado que recebia quase todo dia', async () => {
      const mensagens = async (tenant: string, dias: number, pararHaDias: number, direcao = 'entrada') => {
        for (let i = 0; i < dias; i++)
          await q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, texto, criado_em) values ($1, '2155550100', $2, 'texto Segredo', $3)`, [tenant, direcao, new Date(NOVE.getTime() - (pararHaDias + i) * 86_400_000).toISOString()]);
      };
      await q(`insert into empresa (id, nome) values ($1, 'Avaliação') on conflict (id) do nothing`, [ID_DA_EMPRESA_DE_AVALIACAO]);
      await q(`insert into cardapio_config values ($1, 'a'), ($2, null), ($3, 'b')`, [T, OUTRA, ID_DA_EMPRESA_DE_AVALIACAO]);
      await mensagens(T, 10, 4);
      await mensagens(T, 3, 0, 'saida');
      await mensagens(OUTRA, 10, 4);
      await mensagens(ID_DA_EMPRESA_DE_AVALIACAO, 10, 4);
      svc.voltaDaLoja = AGORA;
      await svc.entregar('incidentes_da_loja', AGORA);
      expect(ultima().achados).toEqual([]);
      expect(ultima().regras_conferidas).not.toContain('whatsapp_sem_receber');
      svc.voltaDaLoja = NOVE;
      await svc.entregar('incidentes_da_loja', NOVE);
      expect(ultima().achados).toEqual([expect.objectContaining({ regra: 'whatsapp_sem_receber', chave: `whatsapp:${T}` })]);
      expect(ultima().achados[0].evidencia).toContain('Recebia em 10 dias dos últimos 28. A última mensagem chegou em 16/12/2026.');
      expect(JSON.stringify(svc.falso.voltas)).not.toMatch(/Segredo|2155550100/);
      // chegou uma mensagem há 2 dias: está recebendo
      await mensagens(T, 1, 2);
      await ENTREGUE_HA('incidentes_da_loja', 2);
      await svc.entregar('incidentes_da_loja', NOVE);
      expect(ultima()).toMatchObject({ achados: [], regras_conferidas: expect.arrayContaining(['whatsapp_sem_receber']) });
    });
  });

  it('as dependências: o episódio vencido e a página que mudou; com a leitura parada há mais de um dia e meio, nada vai', async () => {
    const [a, b] = FONTES_VIGIADAS;
    const ler = (fonte: string, o: { lida?: string; mudou?: string | null; decisao?: string | null } = {}) =>
      q(`insert into dependencia_leitura (fonte, lida_em, conferida_em, mudou_em, decisao) values ($1, $2, $2, $3, $4)
         on conflict (fonte) do update set lida_em = excluded.lida_em, conferida_em = excluded.conferida_em`, [fonte, o.lida ?? new Date().toISOString(), o.mudou ?? null, o.decisao ?? null]);
    expect(await svc.entregar('dependencias')).toBe('sem_sinal');
    await ler(a.id, { mudou: '2026-12-18T12:00:00Z' });
    await ler(b.id, { mudou: '2026-12-18T12:00:00Z', decisao: 'conferida' });
    await ler('fonte_que_saiu_do_codigo', { mudou: '2026-12-18T12:00:00Z' });
    await q(`insert into dependencia_vencida (item, nome, textos) values ('flutter', 'Flutter', '["a versão saiu do suporte"]'::jsonb)`);
    expect(await svc.entregar('dependencias')).toBe('ok');
    expect(ultima().achados.map((x: any) => [x.regra, x.chave])).toEqual([['dependencia_vencida', 'flutter'], ['fonte_mudou', `fonte:${a.id}`]]);
    await q(`update dependencia_leitura set lida_em = now() - interval '37 hours'`);
    await q(`delete from dependencia_vencida`);
    expect(await svc.entregar('dependencias')).toBe('sem_sinal');
    expect(svc.falso.voltas).toHaveLength(1);
  });

  it('o auditor: soma as empresas e os modelos do dia de ontem, e o modelo sem preço conta pelo mais caro', async () => {
    const uso = (tenant: string, dia: string, modelo: string, saida: number) =>
      q(`insert into ia_uso_dia (tenant_id, dia, recurso, provedor, modelo, origem, chamadas, tokens_saida) values ($1, $2, 'mister_perguntas', 'anthropic', $3, 'lojista', 5, $4)`, [tenant, dia, modelo, saida]);
    for (let i = 2; i <= 8; i++) await uso(T, somarDias(HOJE, -i), 'claude-haiku-5-5', 200_000); // US$ 0,10 por dia
    await uso(T, ONTEM, 'claude-haiku-5-5', 1_000_000); // US$ 0,50
    await uso(OUTRA, ONTEM, 'modelo-que-nao-existe', 50_000); // pelo Opus: US$ 1,00
    await uso(T, HOJE, 'claude-opus-5-5', 9_000_000);
    await q(`insert into mister_diario (tenant_id, colaborador_id, em, origem, assunto, decisao, barrou)
             select $1, $2, ($3::date + time '12:00') at time zone 'America/Sao_Paulo', 'aviso', 'impressora', 'segurado', 'teto_hora' from generate_series(1, 11)`, [T, pessoa, ONTEM]);
    await q(`insert into mister_diario (tenant_id, colaborador_id, em, origem, assunto, decisao, barrou)
             select $1, $2, ($3::date + time '12:00') at time zone 'America/Sao_Paulo', 'aviso', 'impressora', 'segurado', 'pausa' from generate_series(1, 30)`, [T, pessoa, ONTEM]);
    expect(await svc.entregar('auditor')).toBe('ok');
    expect(ultima().achados.map((x: any) => x.chave)).toEqual(['gasto:mister_perguntas', 'mister:teto']);
    expect(ultima().achados[0].evidencia).toContain('US$ 1,50 em 10 chamadas. A média dos 7 dias com uso antes dele é US$ 0,10.');
    expect(ultima().achados[1].evidencia).toContain('11 mensagens seguradas');
    expect(JSON.stringify(svc.falso.voltas)).not.toContain('Segredo');
  });

  it.each([
    ['prova_mister', 'mister_avaliacao', `insert into mister_avaliacao (situacao, iniciada_em, terminada_em, versao, consultas, modelo, total, casos) values ($1, $2, $2, 'v1', 1, 'm', 1, $3::jsonb)`, { id: 'caso-1', pergunta: 'Quanto vendi?', ok: false, falhas: ['sem origem'] }, { id: 'caso-1', pergunta: 'Quanto vendi?', ok: true }],
    ['prova_atendente', 'atendente_avaliacao', `insert into atendente_avaliacao (situacao, iniciada_em, terminada_em, versao, modelo, total, casos) values ($1, $2, $2, 'v1', 'm', 1, $3::jsonb)`, { id: 'C1', titulo: 'Cancelar', resolveu: false, resolveuMotivo: 'não cancelou', equipe: true }, { id: 'C1', titulo: 'Cancelar', resolveu: true, equipe: true }],
  ] as const)('a %s: a última rodada terminada, uma vez; a nova rodada fecha o que passou', async (vigia, _tabela, inserir, errou, passou) => {
    expect(await svc.entregar(vigia)).toBe('sem_sinal');
    await q(inserir, ['terminou', '2026-12-10T12:00:00Z', JSON.stringify([errou])]);
    await q(inserir, ['falhou', '2026-12-12T12:00:00Z', '[]']);
    expect(await svc.entregar(vigia)).toBe('ok');
    expect(ultima()).toMatchObject({ vigia, regras_conferidas: ['caso_reprovado'], achados: [{ chave: errou.id }] });
    await ENTREGUE_HA(vigia, 900);
    expect(await svc.entregar(vigia)).toBe('sem_novidade');
    await q(inserir, ['terminou', '2026-12-14T12:00:00Z', JSON.stringify([passou])]);
    expect(await svc.entregar(vigia)).toBe('ok');
    expect(ultima()).toEqual({ vigia, regras_conferidas: ['caso_reprovado'], achados: [] });
  });
});
