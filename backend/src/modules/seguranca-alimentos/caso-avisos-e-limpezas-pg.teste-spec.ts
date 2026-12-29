import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { AtendenteMemoriaService } from '../atendente/atendente-memoria.service';
import { GestorWhatsappService } from '../atendimento/gestor-whatsapp.service';
import { JobsService } from '../jobs/jobs.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { dataNoFuso } from '../../common/data';
import type { CodigoDoSinal } from '../../common/triagem';
import type { BancoDosAlimentos, LojaDoTeste, QuemMexe } from './banco-dos-alimentos.teste-spec';
import { MINUTOS_ATE_O_SEGUINTE, quemJaChama, type QuemChama } from './caso-contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O "PASSEI MAL" PARA QUEM NÃO É DO MÓDULO (`common/passou-mal.ts`), pelos serviços de verdade: quem o aviso "ninguém pegou" chama, e quando; e
// o que as limpezas por prazo deixam enquanto o caso está aberto. Com a peça desligada, tudo como sempre. O WhatsApp e o armazenamento das
// fotos são de mentira. Aqui as datas são contadas da hora do banco: é por ela que estas rotinas decidem.

export function provaDosAvisosEDasLimpezas(banco: BancoDosAlimentos): void {
  const { q, T } = banco;
  const desligada = async <R>(f: () => Promise<R>): Promise<R> => {
    delete process.env.SEGURANCA_DOS_ALIMENTOS;
    try {
      return await f();
    } finally {
      process.env.SEGURANCA_DOS_ALIMENTOS = '1';
    }
  };

  describe('quem é chamado no "passei mal"', () => {
    let quem: QuemMexe;
    let servico: GestorWhatsappService;
    let mandados: string[];

    const ligar = (u: AuthUser, telefone: string) => banco.novo('gestor_whatsapp', { tenant_id: T, colaborador_id: u.colaboradorId, telefone, ligado_em: '2026-01-01T12:00:00Z' });
    /** O caso que passou à fila há `minutos` sem ninguém pegar: é a marca que a rotina da triagem grava. */
    const caso = async (minutos: number, o: { sinais?: CodigoDoSinal[]; loja?: LojaDoTeste | null } = {}): Promise<string> => {
      const id = await banco.caso({ telefone: '5521900000037', ...o });
      await escalado(id, minutos);
      return id;
    };
    const escalado = (id: string, minutos: number) =>
      q(`update atendimento_chamado set detalhe = jsonb_build_object('escalado', jsonb_build_object('em', now() - make_interval(secs => $2), 'nivel', 1)) where id = $1`, [id, minutos * 60]);
    const quemChama = (qual: QuemChama) => q(`insert into alimentos_config (unidade_id, tenant_id, quem_chama) values ($1, $2, $3) on conflict (unidade_id) do update set quem_chama = excluded.quem_chama`, [banco.centro.id, T, qual]);
    const chamados = async (id: string): Promise<string[]> =>
      (await q(`select f.categoria::text as nivel from aviso_gestor_whatsapp a join colaborador c on c.id = a.colaborador_id join funcao f on f.id = c.funcao_id where a.chamado_id = $1 order by 1`, [id])).map((l) => l.nivel);

    beforeEach(() => {
      jest.setSystemTime(jest.getRealSystemTime());
    });
    beforeEach(async () => {
      quem = await banco.quemMexe();
      mandados = [];
      const evolution = { enviar: async (_t: string, para: string) => ({ ok: !!mandados.push(para) }) } as any;
      servico = new GestorWhatsappService(banco.db, {} as any, evolution);
      (servico as any).logger = { warn: () => undefined, log: () => undefined, error: () => undefined };
      await q(`insert into robo_config (tenant_id, gestor_wa_ligado) values ($1, true)`, [T]);
      await ligar(quem.presidente, '5521900000001');
      await ligar(quem.gerente, '5521900000002');
      await ligar(quem.gerenteDoNorte, '5521900000003');
    });
    afterEach(() => q(`delete from robo_config where tenant_id = $1`, [T]));

    it.each<QuemChama>(['gerente', 'presidente', 'os_dois'])('"%s": o primeiro na hora, o seguinte depois de cinco minutos sem ninguém pegar, e ninguém duas vezes', async (qual) => {
      await quemChama(qual);
      const id = await caso(0.2);
      await servico.enviarPendentes([T]);
      expect(await chamados(id)).toEqual(quemJaChama(qual, 0).sort());
      await escalado(id, MINUTOS_ATE_O_SEGUINTE - 0.5);
      await servico.enviarPendentes([T]);
      expect(await chamados(id)).toEqual(quemJaChama(qual, MINUTOS_ATE_O_SEGUINTE - 0.5).sort());
      await escalado(id, MINUTOS_ATE_O_SEGUINTE + 0.1);
      await servico.enviarPendentes([T]);
      await servico.enviarPendentes([T]);
      expect(await chamados(id)).toEqual(quemJaChama(qual, MINUTOS_ATE_O_SEGUINTE).sort());
      // Dois avisos ao todo, e o gerente da outra loja não recebeu nada.
      expect(mandados.sort()).toEqual(['5521900000001', '5521900000002']);
    });

    it('sem nada gravado, vale o gerente; e se alguém pega o caso, o seguinte não é chamado', async () => {
      const id = await caso(0.2);
      await servico.enviarPendentes([T]);
      expect(await chamados(id)).toEqual(['gerente']);
      await q(`update atendimento_chamado set responsavel_id = $2, pego_em = now() where id = $1`, [id, quem.gerente.colaboradorId]);
      await escalado(id, 7);
      await servico.enviarPendentes([T]);
      expect(await chamados(id)).toEqual(['gerente']);
    });

    it('sem ninguém da primeira vez com o WhatsApp ligado, o seguinte é chamado na hora', async () => {
      await q(`update gestor_whatsapp set pausado_em = now() where colaborador_id = $1`, [quem.gerente.colaboradorId]);
      const id = await caso(0.2);
      await servico.enviarPendentes([T]);
      expect(await chamados(id)).toEqual(['presidente']);
      // O da loja do norte existe, mas não é desta loja: com o caso dele, é ele o primeiro.
      const doNorte = await caso(0.2, { loja: banco.norte });
      await servico.enviarPendentes([T]);
      expect(await chamados(doNorte)).toEqual(['gerente']);
    });

    it('outro caso, e a peça desligada: os dois são chamados juntos, como sempre', async () => {
      const outro = await caso(0.2, { sinais: ['cobranca_em_dobro'] });
      await servico.enviarPendentes([T]);
      expect(await chamados(outro)).toEqual(['gerente', 'presidente']);
      const id = await caso(0.2);
      await desligada(() => servico.enviarPendentes([T]));
      expect(await chamados(id)).toEqual(['gerente', 'presidente']);
    });
  });

  describe('enquanto o caso está aberto, nada dele é apagado pelas limpezas por prazo', () => {
    const FONE = '5521900000037';
    const VIZINHO = '5521900000082';
    const foto = (n: string) => `https://x.supabase.co/storage/v1/object/public/midia/t/${n}.jpg`;
    const haDias = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString();
    /** O dia da loja naquele instante, como quem grava o registro informa: o do banco, em UTC, já virou depois das 21h. */
    const diaHa = (dias: number) => dataNoFuso(new Date(haDias(dias)));
    const antes = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_KEY };
    let removidas: string[];
    let jobs: JobsService;

    /** Um "passei mal" de 100 dias atrás que ninguém fechou. */
    const casoDe = async (o: { status?: string; loja?: LojaDoTeste | null } = {}): Promise<string> => banco.caso({ telefone: FONE, em: haDias(100), ...o });
    const fechar = (id: string) => q(`update atendimento_chamado set status = 'resolvido' where id = $1`, [id]);

    beforeEach(() => {
      jest.setSystemTime(jest.getRealSystemTime());
      process.env.SUPABASE_URL = 'https://x.supabase.co';
      process.env.SUPABASE_SERVICE_KEY = 'chave-de-teste';
    });
    afterAll(() => {
      for (const [k, v] of [['SUPABASE_URL', antes.url], ['SUPABASE_SERVICE_KEY', antes.key]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
    beforeEach(() => {
      removidas = [];
      const u = undefined as any;
      jobs = new JobsService(banco.db, { remover: async (ref: string) => !!removidas.push(ref) } as any, u, u, u, u, u, u);
      (jobs as any).log = { log: () => undefined, error: () => undefined };
    });

    it('a conversa: a do cliente do caso fica, a de outro sai; fechado o caso, sai também', async () => {
      const memoria = new AtendenteMemoriaService(banco.db);
      const cloud: any = Object.create(WhatsappCloudService.prototype);
      Object.assign(cloud, { db: banco.db, logger: { warn: () => undefined, log: () => undefined } });
      await q(`insert into cardapio_config (tenant_id, token, wa_retencao_dias) values ($1, $2, 30)`, [T, `tok-${randomUUID()}`]);
      const grava = async () => {
        await q(`delete from whatsapp_mensagem where tenant_id = $1`, [T]);
        await q(`delete from atendente_turno where tenant_id = $1`, [T]);
        for (const [de, dias, texto] of [[FONE, 101, 'do caso'], [FONE, 180, 'de muito antes'], [VIZINHO, 101, 'do vizinho'], [FONE, 1, 'de agora']] as const) {
          await q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, texto, criado_em) values ($1, $2, 'entrada', $3, $4)`, [T, de, texto, haDias(dias)]);
          await q(`insert into atendente_turno (tenant_id, conversa, pergunta, resposta, criado_em) values ($1, $2, $3, 'ok', $4)`, [T, `${T}:${de}`, texto, haDias(dias)]);
        }
      };
      const limpou = async (): Promise<string[][]> => {
        await cloud.expurgarHistorico();
        await memoria.limpar();
        return [
          (await q(`select texto as x from whatsapp_mensagem where tenant_id = $1 order by 1`, [T])).map((l) => l.x),
          (await q(`select pergunta as x from atendente_turno where tenant_id = $1 order by 1`, [T])).map((l) => l.x),
        ];
      };
      const id = await casoDe();
      await grava();
      expect(await limpou()).toEqual([['de agora', 'do caso'], ['de agora', 'do caso']]);
      expect(await desligada(limpou)).toEqual([['de agora'], ['de agora']]);
      await grava();
      await fechar(id);
      expect(await limpou()).toEqual([['de agora'], ['de agora']]);
    });

    it('as fotos dos dias do caso, na loja dele: a tarefa, a perda e a vistoria', async () => {
      const grava = async () => {
        for (const t of ['tarefa_instancia', 'desperdicio', 'vistoria']) await q(`delete from ${t} where tenant_id = $1`, [T]);
        for (const [nome, loja, dias] of [['do-caso', banco.centro, 101], ['de-outra-loja', banco.norte, 101], ['de-outro-dia', banco.centro, 120]] as const) {
          await q(`insert into tarefa_instancia (tenant_id, unidade_id, data, foto_ref, fotos, data_expurgo) values ($1, $2, $3::date, $4, '[]', $3::date + 30)`, [T, loja.id, diaHa(dias), foto(`tarefa-${nome}`)]);
          await q(`insert into desperdicio (tenant_id, unidade_id, data, descricao, foto_ref, created_at) values ($1, $2, $3, 'x', $4, $5)`, [T, loja.id, diaHa(dias), foto(`perda-${nome}`), haDias(dias)]);
          await q(`insert into vistoria (tenant_id, unidade_id, data, foto_ref, created_at) values ($1, $2, $3, $4, $5)`, [T, loja.id, diaHa(dias), foto(`vistoria-${nome}`), haDias(dias)]);
        }
      };
      const limpou = async (): Promise<string[]> => {
        removidas = [];
        await jobs.expurgarFotosTarefa([T]);
        await jobs.expurgarFotosOperacao([T]);
        return removidas.map((r) => r.split('/').pop() as string).sort();
      };
      const todas = ['perda', 'tarefa', 'vistoria'].flatMap((t) => ['de-outra-loja', 'de-outro-dia', 'do-caso'].map((n) => `${t}-${n}.jpg`)).sort();
      const id = await casoDe();
      await grava();
      expect(await limpou()).toEqual(todas.filter((x) => !x.includes('do-caso')));
      // A foto que ficou é a mesma, com a referência no lugar; fechado o caso, a limpeza do dia seguinte a leva.
      expect(await q(`select foto_ref from vistoria where tenant_id = $1 and foto_ref is not null`, [T])).toEqual([{ foto_ref: foto('vistoria-do-caso') }]);
      await fechar(id);
      expect(await limpou()).toEqual(todas.filter((x) => x.includes('do-caso')));
      // Com a peça desligada, a limpeza é a de sempre, com o caso aberto ou não.
      await casoDe();
      await grava();
      expect(await desligada(limpou)).toEqual(todas);
      // O caso que não diz a loja guarda os dias dele nas duas.
      await q(`delete from atendimento_chamado where tenant_id = $1`, [T]);
      await casoDe({ loja: null });
      await grava();
      expect(await limpou()).toEqual(todas.filter((x) => x.includes('de-outro-dia')));
    });

    it('no servidor da loja, que não conhece a chave da nuvem, a foto do caso aberto fica no disco dele', async () => {
      await casoDe();
      for (const [nome, dias] of [['do-caso', 101], ['de-outro-dia', 120]] as const)
        await q(`insert into vistoria (tenant_id, unidade_id, data, foto_ref, created_at) values ($1, $2, $3, $4, $5)`, [T, banco.centro.id, diaHa(dias), `https://loja.local/api/v1/publico/midia/t/${nome}.jpg`, haDias(dias)]);
      process.env.EDGE_MODE = 'true';
      try {
        await desligada(() => jobs.expurgarFotosOperacao([T]));
      } finally {
        delete process.env.EDGE_MODE;
      }
      expect(removidas.map((r) => r.split('/').pop())).toEqual(['de-outro-dia.jpg']);
    });
  });
}
