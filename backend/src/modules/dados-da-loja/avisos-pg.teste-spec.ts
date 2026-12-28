import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { AuthUser } from '../../auth/auth-user';
import { feriadosDaLoja, feriadosDeCada } from '../../common/dia-util';
import { MisterAvisosConfigService } from '../mister/mister-avisos-config.service';
import { situacoesDosDados } from '../mister/mister-avisos-dados-da-loja.leitura';
import { MisterAvisosService } from '../mister/mister-avisos.service';
import { ModuloService } from '../modulo/modulo.service';
import { HOJE, LojaDeTeste, PIN, abrirALoja, celular, em, insere, novo } from './a-loja-de-teste.teste-spec';
import { comPerfil, haPouco, oCelular, semCasos } from './caso-de-teste.teste-spec';
import type { ComoAvisa } from './quem-recebe.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DOS DADOS DA LOJA com Postgres: a volta de verdade do Mister, com esta fonte só e o WhatsApp de mentira. O que cada um diz e a que
// horas sai estão em `mister/mister-avisos-dados-da-loja.spec.ts` e `mister/mister-avisos-dos-casos.spec.ts`; aqui, quem recebe, uma vez só, e o que
// fica quando não há nada aberto.

const so = (t: string) => (col: string): SQL => sql`and ${sql.raw(col)} = ${t}::uuid`;

export function provaDosAvisos(url: () => string): void {
  describe('os dados da loja pelo Mister', () => {
    let l: LojaDeTeste;
    let mister: MisterAvisosService;
    const ligados = process.env.MISTER_AVISOS_LIGADOS;
    const ditas: { para: string; texto: string; botoes?: unknown[] }[] = [];
    const telefones = new Map<string, string>();

    const ligar = async (u: { colaboradorId: string }, nome: string): Promise<void> => {
      const telefone = `55${celular()}`;
      telefones.set(telefone, nome);
      await insere(l.pool, 'mister_vinculo', { tenant_id: l.T, colaborador_id: u.colaboradorId, telefone, ligado_em: new Date('2026-01-01T12:00:00Z') });
    };
    /** O banco grava com o relógio de hoje, e a história se passa em 19/05/2027: o que se gravou num pedido é de um minuto antes dela, em qualquer dia do ano. */
    const naHistoria = (): Promise<unknown> =>
      l.q(
        `update dados_pedido set criado_em = $3, prova_em = case when prova_em is not null then $3::timestamptz end, separado_em = case when separado_em is not null then $3::timestamptz end
          where tenant_id in ($1, $2)`,
        [l.T, l.OUTRA, new Date(HOJE.getTime() - 60_000)],
      );
    const avisos = async (agora: Date, t: string = l.T) => {
      await naHistoria();
      return situacoesDosDados(l.db, so(t), agora);
    };
    const tipos = async (agora = HOJE): Promise<string[]> => (await avisos(agora)).map((s) => s.tipo).sort();
    /** Uma volta inteira naquela hora, com todos dentro das 24 horas da Meta. Devolve a quem foi e a primeira linha. */
    const volta = async (agora = HOJE): Promise<string[]> => {
      ditas.length = 0;
      await l.q(`update mister_vinculo set ultima_entrada_em = $2 where tenant_id = $1`, [l.T, new Date(agora.getTime() - 60_000)]);
      await mister.volta([l.T], agora);
      return ditas.map((d) => `${telefones.get(d.para)}: ${d.texto.split('\n')[0]}`).sort();
    };
    const copia = (u = l.paulo) => l.pedidos.criar(u, l.CENTRO, novo({ quer: 'copia' }), HOJE);
    const viu = (id: string, versao: number, u = l.marina) => l.pedidos.documento(u, l.CENTRO, id, { versao, ehEla: true, dia: '2027-05-19' }, HOJE);

    beforeAll(async () => {
      process.env.MISTER_AVISOS_LIGADOS = '1';
      l = await abrirALoja(url());
      await l.q(`insert into modulo_ativacao (tenant_id, modulo, ativo) values ($1, 'mister', true)`, [l.T]);
      await ligar(l.paulo, 'paulo');
      await ligar(l.marina, 'marina');
      await ligar(l.nilo, 'nilo');
      class SoDosDados extends MisterAvisosService {
        override situacoes(_so?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
          return avisos(agora);
        }
      }
      const auditoria: any = { registrar: async () => undefined };
      const numero: any = {
        semJanela: async () => false,
        ler: async () => ({ ligado: true, provedor: 'oficial' }),
        enviar: async (para: string, m: any) => void ditas.push({ para, texto: m.texto, botoes: m.botoes }),
        enviarModelo: async (para: string) => void ditas.push({ para, texto: 'MODELO' }),
      };
      mister = new SoDosDados(l.db as any, new MisterAvisosConfigService(l.db as any, auditoria), numero, new ModuloService(l.db as any, auditoria));
    });
    afterAll(async () => {
      if (ligados === undefined) delete process.env.MISTER_AVISOS_LIGADOS;
      else process.env.MISTER_AVISOS_LIGADOS = ligados;
      await l?.fechar();
    });
    afterEach(async () => {
      l.limpar();
      await l.q(`delete from mister_aviso where tenant_id = $1`, [l.T]);
      await l.q(`delete from mister_aviso_regra where tenant_id = $1`, [l.T]);
      await l.q(`delete from dados_pedido where tenant_id in ($1, $2)`, [l.T, l.OUTRA]);
      await l.q(`delete from dados_camera_loja where tenant_id = $1`, [l.T]);
      await l.semTravas(async (c) => void (await c.query(`delete from dados_folha_conferida where tenant_id = $1`, [l.T])));
      await semCasos(l);
    });

    it('sem pedido nenhum, nada sai: nem aviso, nem mensagem, nem cópia', async () => {
      for (const quando of [HOJE, em('2027-05-20', '09:00'), em('2027-05-20', '23:00')]) {
        expect(await avisos(quando)).toEqual([]);
        expect(await volta(quando)).toEqual([]);
      }
      expect(await l.volta.tirarAsVencidas(l.T)).toEqual({ sairam: 0, falharam: 0 });
      expect(l.mandadas).toEqual([]);
      expect(await l.q(`select tipo from mister_aviso where tenant_id = $1`, [l.T])).toEqual([]);
    });

    it('do começo ao fim: a parte da gerente, o que já é do presidente, o dia seguro e o último; cada um uma vez, sem o nome', async () => {
      const p = await copia();
      const todas: string[] = [];
      const rodar = async (agora = HOJE): Promise<string[]> => {
        const r = await volta(agora);
        todas.push(...ditas.map((d) => d.texto));
        // Nenhum tem botão: o que falta se faz na tela, com o nome à vista.
        for (const d of ditas) expect(d.botoes ?? []).toEqual([]);
        return r;
      };
      // Só à gerente da loja: o da Loja Norte não recebe, nem o presidente, que anotou.
      expect(await rodar()).toEqual(['marina: 🔐 Um pedido de dados da Loja Centro espera a parte da gerência.']);
      expect(await rodar()).toEqual([]);

      expect(await l.pedidos.lembrar(l.paulo, l.CENTRO, p.id, 1, HOJE)).toEqual({ id: p.id, numero: p.numero, versao: 2, avisa: true });
      expect(await rodar()).toEqual(['marina: 🔔 Lembrete: Um pedido de dados da Loja Centro espera a parte da gerência.']);
      expect(await rodar()).toEqual([]);

      expect(await viu(p.id, 2)).toEqual({ id: p.id, numero: p.numero, versao: 3, avisa: true });
      expect(await rodar()).toEqual(['paulo: 🔐 Um pedido de dados da Loja Centro está pronto para você.']);
      expect(await rodar()).toEqual([]);

      // Pediu em 19/05: o último dia é 03/06, e o seguro cairia no sábado, 29/05.
      expect(await rodar(em('2027-05-28', '08:59'))).toEqual([]);
      expect(await rodar(em('2027-05-28', '09:00'))).toEqual([expect.stringMatching(/^paulo: .*Um pedido de dados da Loja Centro: hoje é o último dia seguro\.$/)]);
      expect(await rodar(em('2027-05-31', '10:00'))).toEqual([]);
      expect(await rodar(em('2027-06-03', '09:00'))).toEqual(['paulo: 🔔 Lembrete: Um pedido de dados da Loja Centro: hoje é o último dia da lei.']);
      expect(await rodar(em('2027-06-07', '09:00'))).toEqual([]);

      await l.pedidos.fechar(l.paulo, l.CENTRO, p.id, { versao: 3, como: 'desistiu' }, em('2027-06-07', '10:00'));
      expect(await rodar(em('2027-06-07', '10:01'))).toEqual([]);
      expect(await l.q(`select distinct situacao from mister_aviso where tenant_id = $1`, [l.T])).toEqual([{ situacao: 'resolvido' }]);
      expect(todas).toHaveLength(5);
      expect(todas.join('\n')).not.toMatch(/Bruna|Teles/);
      expect(JSON.stringify(await l.q(`select titulo, detalhe, dados, entregas from mister_aviso where tenant_id = $1`, [l.T]))).not.toMatch(/Bruna|Teles/);
    });

    it('quem já sabe não recebe: a gerente que anotou, e o presidente que conferiu', async () => {
      const dela = await copia(l.marina);
      expect(await tipos()).toEqual([]);
      expect(await viu(dela.id, 1, l.paulo)).toEqual({ id: dela.id, numero: dela.numero, versao: 2 });
      expect(await tipos()).toEqual([]);

      const outro = await copia(l.marina);
      await viu(outro.id, 1);
      expect(await tipos()).toEqual(['dados_pedido_pronto']);
      expect(await volta()).toEqual(['paulo: 🔐 Um pedido de dados da Loja Centro está pronto para você.']);
    });

    it('o que chega por uma conversa, sem ninguém da equipe, vai à gerência; a gravação separada, ao presidente, sem prazo', async () => {
      const r: any = await l.pedidos.registrar({ tenantId: l.T, colaboradorId: null, categoria: null }, novo({ quer: 'apagar' }), { lojaId: l.CENTRO, hora: '09:10' });
      expect(r.tipo).toBe('guardado');
      expect(await tipos()).toEqual(['dados_parte_da_loja']);
      await l.q(`delete from dados_pedido where tenant_id = $1`, [l.T]);

      const g = await l.pedidos.criar(l.marina, l.CENTRO, novo({ quer: 'gravacao', gravadoDia: '2027-05-15', gravadoDe: '20:00', gravadoAte: '21:00', gravadoOnde: 'salão da frente', guardaDias: 7 }), HOJE);
      expect(await tipos()).toEqual([]);
      // O gravador apaga em 22/05, um sábado: o dia seguro é a sexta.
      expect(await tipos(em('2027-05-21', '09:00'))).toEqual(['vencimento_da_lei']);
      await l.pedidos.separei(l.marina, l.CENTRO, g.id, { versao: 1, onde: 'pendrive', dia: '2027-05-19' }, HOJE);
      for (const quando of [HOJE, em('2027-05-21', '09:00'), em('2027-05-25', '09:00')]) expect(await tipos(quando)).toEqual(['dados_pedido_pronto']);
      expect(JSON.stringify(await avisos(HOJE))).not.toMatch(/salão|2027-05-2/);
    });

    it('a resposta diz se o aviso sai mesmo, pela régua da entrega', async () => {
      const casos: [string, () => Promise<unknown>, boolean][] = [
        ['tudo ligado', async () => undefined, true],
        ['o presidente pausou os avisos', () => l.q(`update mister_vinculo set pausado_em = now() where colaborador_id = $1`, [l.paulo.colaboradorId]), false],
        ['a empresa desligou este aviso', () => l.q(`insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos) values ($1, 'dados_pedido_pronto', false, '{presidente}')`, [l.T]), false],
        ['o Mister está desligado na loja', () => l.q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, $2, 'mister', false)`, [l.T, l.CENTRO]), false],
        ['os avisos do Mister estão desligados', async () => void delete process.env.MISTER_AVISOS_LIGADOS, false],
      ];
      for (const [nome, liga, avisa] of casos) {
        await liga();
        const p = await copia(l.marina);
        expect([nome, (await viu(p.id, 1)).avisa]).toEqual([nome, avisa]);
        process.env.MISTER_AVISOS_LIGADOS = '1';
        await l.q(`update mister_vinculo set pausado_em = null where tenant_id = $1`, [l.T]);
        await l.q(`delete from mister_aviso_regra where tenant_id = $1`, [l.T]);
        await l.q(`delete from modulo_ativacao where tenant_id = $1 and unidade_id is not null`, [l.T]);
      }
      // A repetição responde o mesmo que a primeira.
      const p = await copia(l.marina);
      const [um, dois] = [await viu(p.id, 1), await viu(p.id, 1)];
      expect(dois).toEqual(um);
    });

    it('"Lembrar" só promete com alguém da gerência DESTA loja no Mister', async () => {
      const lembra = async (): Promise<unknown> => (await l.pedidos.lembrar(l.paulo, l.CENTRO, (await copia()).id, 1, HOJE)).avisa;
      expect(await lembra()).toBe(true);
      await l.q(`update mister_vinculo set ligado_em = null where colaborador_id = $1`, [l.marina.colaboradorId]);
      try {
        // Sobrou o gerente da Loja Norte.
        expect(await lembra()).toBe(false);
        // Quem é da gerência sem loja cuida de todas.
        await l.q(`update colaborador set unidade_id = null where id = $1`, [l.nilo.colaboradorId]);
        expect(await lembra()).toBe(true);
      } finally {
        await l.q(`update colaborador set unidade_id = $2 where id = $1`, [l.nilo.colaboradorId, l.NORTE]);
        await l.q(`update mister_vinculo set ligado_em = '2026-01-01T12:00:00Z' where colaborador_id = $1`, [l.marina.colaboradorId]);
      }
    });

    it('cada empresa só com os dela; a que saiu do Regem não recebe', async () => {
      await copia();
      const d = await l.pedidos.criar(l.vizinho, l.DA_OUTRA, novo({ quer: 'copia' }), HOJE);
      expect((await avisos(HOJE)).map((s) => [s.tenantId, s.unidadeId])).toEqual([[l.T, l.CENTRO]]);
      expect((await avisos(HOJE, l.OUTRA)).map((s) => [s.tenantId, s.unidadeId, (s.dados as any).pedidoId])).toEqual([[l.OUTRA, l.DA_OUTRA, d.id]]);
      await l.q(`update empresa set deleted_at = now() where id = $1`, [l.OUTRA]);
      try {
        expect(await avisos(HOJE, l.OUTRA)).toEqual([]);
      } finally {
        await l.q(`update empresa set deleted_at = null where id = $1`, [l.OUTRA]);
      }
    });

    it('a leitura que falha não fecha o que está aberto, e não mexe no prazo dos papéis; o banco sem as tabelas não tem aviso', async () => {
      const p = await copia();
      await volta();
      await volta(em('2027-05-28', '09:00'));
      const doPapel = { tenant_id: l.T, unidade_id: l.CENTRO, tipo: 'vencimento_da_lei', chave: 'um-papel:2027-05-28', titulo: 'O alvará', detalhe: 'x', dados: { papelId: 'x' } };
      await insere(l.pool, 'mister_aviso', { ...doPapel, dados: JSON.stringify(doPapel.dados) });
      const caiu = (code: string): any => {
        let n = 0;
        return { execute: (q: SQL) => (n++ === 0 ? Promise.reject(Object.assign(new Error('caiu'), { code })) : l.db.execute(q)) };
      };
      const continuam = await situacoesDosDados(caiu('57014'), so(l.T), em('2027-05-28', '09:01'));
      expect(continuam.map((s) => [s.tipo, s.chave]).sort()).toEqual([['dados_parte_da_loja', `dados:${p.id}:parte`], ['vencimento_da_lei', `dados:${p.id}:2027-06-03`]]);
      expect(continuam.map((s) => Object.keys(s.dados as object)).flat()).not.toContain('marcoAnterior');
      expect(await situacoesDosDados(caiu('42P01'), so(l.T), HOJE)).toEqual([]);
    });

    describe('o caso de vazamento', () => {
      const SUMIU = em('2027-05-18', '22:12');
      const nilo = (): AuthUser => comPerfil(l.nilo);
      /** O celular da Loja Norte, na noite de terça. O banco grava com o relógio de hoje: a linha vai para a hora da história. */
      const sumiu = async (u = nilo(), lojaId = l.NORTE): Promise<string> => {
        const { id } = await l.casos.abrir(u, u.categoria === 'gerente' ? lojaId : null, oCelular({ lojaId, usavaId: l.paulo.colaboradorId }), SUMIU);
        await l.q(`update dados_caso set criado_em = $2 where id = $1`, [id, SUMIU]);
        return id;
      };
      const faixaDe = async (id: string, u = nilo(), agora = HOJE): Promise<string> => (await l.casosLeitura.ver(u, u.unidadeId ?? null, id, agora)).faixa.texto;
      const so1 = (s: string): string => `paulo: 🚨 Celular furtado, Loja Norte: ${s}.`;
      const lembrete = (s: string): string[] => [`paulo: 🔔 Lembrete: Celular furtado, Loja Norte: ${s}.`];

      it('do começo ao fim: na hora, só ao presidente; de manhã, no dia seguro e no último; decidiu, fecha', async () => {
        const id = await sumiu();
        // Antes da volta, a tela do gerente não diz que o presidente já sabe.
        expect(await faixaDe(id)).toBe('Faça nesta ordem. Fale também com o presidente.');
        const textos: string[] = [];
        const rodar = async (dia: string, hora: string): Promise<string[]> => {
          const r = await volta(em(dia, hora));
          textos.push(...ditas.map((d) => d.texto));
          for (const d of ditas) expect(d.botoes ?? []).toEqual([]);
          return r;
        };
        expect(await rodar('2027-05-18', '22:13')).toEqual([so1('decida até quinta, 20/05, se avisa as pessoas')]);
        expect(await faixaDe(id)).toBe('Faça nesta ordem. O presidente já recebeu o aviso.');
        expect(await rodar('2027-05-18', '22:14')).toEqual([]);
        expect(await rodar('2027-05-19', '08:59')).toEqual([]);
        expect(await rodar('2027-05-19', '09:00')).toEqual(lembrete('decida até amanhã se avisa as pessoas'));
        expect(await rodar('2027-05-20', '09:00')).toEqual(lembrete('decida hoje se avisa as pessoas'));
        expect(await rodar('2027-05-20', '18:00')).toEqual([]);
        expect(await rodar('2027-05-21', '09:00')).toEqual(lembrete('decida hoje se avisa as pessoas'));
        expect(await rodar('2027-05-24', '09:00')).toEqual([]);
        const { versao } = (await l.casosLeitura.ver(l.paulo, null, id, em('2027-05-24', '10:00')));
        await l.casos.naoAvisar(l.paulo, null, id, { versao, motivo: 'O aparelho voltou no mesmo dia.', pin: PIN }, em('2027-05-24', '10:00'));
        // Quem decidiu viu na tela: o aviso fecha calado.
        expect(await rodar('2027-05-24', '10:01')).toEqual([]);
        expect(await l.q(`select distinct tipo, situacao from mister_aviso where tenant_id = $1`, [l.T])).toEqual([{ tipo: 'dados_caso', situacao: 'resolvido' }]);
        expect(textos).toHaveLength(4);
        expect(textos[0]).toContain('Faltam 5 passos na loja. Avise também a DMS, até quarta, 19/05, às 22:05.');
        expect(textos.join('\n')).not.toMatch(/Paulo|Reis|Nilo/);
        expect(JSON.stringify(await l.q(`select titulo, detalhe, dados from mister_aviso where tenant_id = $1`, [l.T]))).not.toMatch(/Paulo|Reis|Nilo/);
      });

      it('com o relógio de verdade: o aviso sai na primeira volta depois do toque', async () => {
        const { id } = await l.casos.abrir(nilo(), l.NORTE, haPouco());
        expect(await volta(new Date())).toEqual([expect.stringMatching(/^paulo: 🚨 Celular furtado, Loja Norte: decida /)]);
        expect(await faixaDe(id, nilo(), new Date())).toContain('O presidente já recebeu o aviso.');
      });

      it('quem abriu foi o presidente: a gerência vê, e o aviso começa na manhã seguinte', async () => {
        for (const u of [l.paulo, l.sonia]) {
          const id = await sumiu(u);
          expect([await faixaDe(id), await tipos(em('2027-05-18', '22:13')), await tipos(em('2027-05-19', '09:00'))]).toEqual(['Faça nesta ordem. Quem abriu o caso foi o presidente.', [], ['dados_caso']]);
          await semCasos(l);
        }
      });

      it('a tela só diz que o presidente recebeu, ou que vai receber, quando é verdade; os Ajustes dizem por quê', async () => {
        const regra = (tipo: string, ligado = false) => insere(l.pool, 'mister_aviso_regra', { tenant_id: l.T, tipo, ligado, destinos: ['presidente'] });
        const vinculo = (o: string) => l.q(`update mister_vinculo set ${o} where colaborador_id = $1`, [l.paulo.colaboradorId]);
        type Caso = [string, () => Promise<unknown>, boolean, ComoAvisa, ComoAvisa];
        const casos: Caso[] = [
          ['tudo ligado', async () => undefined, true, 'ligado', 'ligado'],
          ['o presidente pausou os avisos', () => vinculo('pausado_em = now()'), false, 'ninguem', 'ligado'],
          ['nenhum presidente ligou o WhatsApp', () => vinculo('ligado_em = null'), false, 'ninguem', 'ligado'],
          ['a empresa desligou este aviso', () => regra('dados_caso'), false, 'desligado', 'ligado'],
          ['a empresa desligou o da cópia parada', () => regra('servidor_tecnico'), true, 'ligado', 'desligado'],
          ['o Mister está desligado nesta loja', () => l.q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, $2, 'mister', false)`, [l.T, l.NORTE]), false, 'ligado', 'ligado'],
          ['os avisos do Mister estão desligados', async () => void delete process.env.MISTER_AVISOS_LIGADOS, false, 'desligado', 'desligado'],
        ];
        for (const [nome, liga, avisa, caso, copiaParada] of casos) {
          await liga();
          const antes = await l.casosLeitura.opcoes(nilo(), l.NORTE, undefined, HOJE);
          const { avisa: ajustes, advogado } = await l.ajustes.ver(l.paulo, HOJE);
          const id = await sumiu();
          // Com os avisos desligados no servidor, a rotina nem começa a volta.
          if (process.env.MISTER_AVISOS_LIGADOS) await volta(em('2027-05-18', '22:13'));
          expect([nome, antes.avisa, await faixaDe(id), ajustes, advogado]).toEqual([
            nome, avisa, `Faça nesta ordem. ${avisa ? 'O presidente já recebeu o aviso.' : 'Fale também com o presidente.'}`, { caso, copia: copiaParada }, null,
          ]);
          process.env.MISTER_AVISOS_LIGADOS = '1';
          await vinculo(`pausado_em = null, ligado_em = '2026-01-01T12:00:00Z'`);
          await l.q(`delete from mister_aviso where tenant_id = $1`, [l.T]);
          await l.q(`delete from mister_aviso_regra where tenant_id = $1`, [l.T]);
          await l.q(`delete from modulo_ativacao where tenant_id = $1 and unidade_id is not null`, [l.T]);
          await semCasos(l);
        }
        // Quem abre é o presidente: a tela não tem o que dizer.
        expect((await l.casosLeitura.opcoes(l.paulo, null, l.NORTE, HOJE)).avisa).toBeNull();
        await insere(l.pool, 'advogado', { tenant_id: l.T, escritorio: 'Dr. Exemplo', email: 'escritorio@exemplo.com' });
        try {
          expect((await l.ajustes.ver(l.paulo, HOJE)).advogado).toEqual({ nome: 'Dr. Exemplo' });
          // Só com o e-mail, sem o nome: continua cadastrado.
          await l.q(`update advogado set escritorio = null where tenant_id = $1`, [l.T]);
          expect((await l.ajustes.ver(l.paulo, HOJE)).advogado).toEqual({ nome: null });
        } finally {
          await l.q(`delete from advogado where tenant_id = $1`, [l.T]);
        }
      });

      it('a leitura que falha não fecha o aviso do caso, e não derruba os outros; cada empresa só com os dela', async () => {
        const id = await sumiu();
        const pedido = await copia();
        await volta(HOJE);
        const caiuEm = (tabela: string): any => ({
          execute: (q: SQL) => {
            const { sql: texto } = new PgDialect().sqlToQuery(q);
            return texto.includes(tabela) && !texto.includes('from mister_aviso') ? Promise.reject(Object.assign(new Error('caiu'), { code: '57014' })) : l.db.execute(q);
          },
        });
        const chaves = async (db: any): Promise<string[]> => (await situacoesDosDados(db, so(l.T), HOJE)).map((s) => s.chave).sort();
        const certas = await chaves(l.db);
        expect(certas).toEqual([`dados:caso:${id}:avisar`, `dados:${pedido.id}:parte`].sort());
        for (const tabela of ['dados_caso', 'dados_caso_evento', 'dados_pedido', 'dados_camera_loja', 'dados_folha_conferida']) expect([tabela, await chaves(caiuEm(tabela))]).toEqual([tabela, certas]);

        const outro = await l.casos.abrir(l.vizinho, null, oCelular({ lojaId: l.DA_OUTRA }), SUMIU);
        const casosDe = async (t: string): Promise<unknown[]> => (await avisos(em('2027-05-20', '09:00'), t)).filter((s) => s.tipo === 'dados_caso').map((s) => [s.tenantId, (s.dados as any).casoId]);
        expect([await casosDe(l.T), await casosDe(l.OUTRA)]).toEqual([[[l.T, id]], [[l.OUTRA, outro.id]]]);
        await l.q(`update empresa set deleted_at = now() where id = $1`, [l.OUTRA]);
        try {
          expect(await casosDe(l.OUTRA)).toEqual([]);
        } finally {
          await l.q(`update empresa set deleted_at = null where id = $1`, [l.OUTRA]);
        }
      });
    });

    it('as câmeras: uma vez por conferência, ao gerente da loja, ou ao presidente quando ele não cuida delas', async () => {
      const conferiu = (unidadeId: string, dia: string) => insere(l.pool, 'dados_camera_loja', { tenant_id: l.T, unidade_id: unidadeId, tem_camera: false, conferida_em: dia });
      await conferiu(l.CENTRO, '2026-11-19');
      await conferiu(l.NORTE, '2026-11-20');
      expect(await volta(em('2027-05-19', '08:59'))).toEqual([]);
      expect(await volta(em('2027-05-19', '09:00'))).toEqual(['marina: 📷 Confira as câmeras da Loja Centro.']);
      expect(await volta(em('2027-05-19', '09:01'))).toEqual([]);
      // A empresa passou a cuidar das câmeras com o presidente: o da Loja Norte vai a ele. E doze meses são doze meses.
      await insere(l.pool, 'dados_ajuste', { tenant_id: l.T, gerente_cameras: false });
      expect(await volta(em('2027-05-20', '09:00'))).toEqual(['paulo: 📷 Confira as câmeras da Loja Norte.']);
      await l.q(`update dados_ajuste set perguntar_meses = 12 where tenant_id = $1`, [l.T]);
      expect(await tipos(em('2027-05-20', '10:00'))).toEqual([]);
      // A loja que nunca respondeu, e a que fechou, não recebem.
      await l.q(`update dados_ajuste set perguntar_meses = 3 where tenant_id = $1`, [l.T]);
      await l.q(`update dados_camera_loja set conferida_em = null where unidade_id = $1`, [l.CENTRO]);
      expect((await avisos(HOJE)).map((s) => s.unidadeId)).toEqual([l.NORTE]);
      await l.q(`update unidade set deleted_at = now() where id = $1`, [l.NORTE]);
      try {
        expect(await avisos(HOJE)).toEqual([]);
      } finally {
        await l.q(`update unidade set deleted_at = null where id = $1`, [l.NORTE]);
      }
    });

    it('a folha: quinze dias antes de fechar um ano, só ao presidente; conferiu de novo, fecha', async () => {
      const conferiu = (dia: string) => insere(l.pool, 'dados_folha_conferida', { tenant_id: l.T, dia, por_id: l.paulo.colaboradorId, por_nome: 'Paulo Reis', prazos: '{}' });
      await conferiu('2025-01-10');
      await conferiu('2026-06-03');
      expect(await volta(em('2027-05-18', '09:00'))).toEqual([]);
      expect(await volta(em('2027-05-19', '09:00'))).toEqual(['paulo: 🔐 A folha do que a loja guarda: confira até quinta, 03/06.']);
      expect(await volta(em('2027-05-25', '09:00'))).toEqual([]);
      await conferiu('2027-05-25');
      expect(await volta(em('2027-05-25', '10:00'))).toEqual([]);
      expect(await l.q(`select situacao from mister_aviso where tenant_id = $1`, [l.T])).toEqual([{ situacao: 'resolvido' }]);
    });

    it('os feriados de muitas lojas numa consulta: os mesmos de uma em uma', async () => {
      const feriado = (o: Record<string, unknown>) => insere(l.pool, 'dia_especial', { tenant_id: l.T, tipo: 'feriado', nome: 'Feriado de teste', ...o });
      await feriado({ data: '2027-05-20' });
      await feriado({ data: '2027-05-24', data_fim: '2027-05-26', unidade_id: l.CENTRO });
      await feriado({ data: '2027-05-25', unidade_id: l.NORTE });
      await feriado({ data: '2027-05-27', deleted_at: new Date() });
      await feriado({ data: '2027-05-28', tipo: 'folga', colaborador_id: l.marina.colaboradorId });
      await feriado({ data: '2027-04-01', data_fim: '2027-04-03' });
      await feriado({ data: '2027-05-21', tenant_id: l.OUTRA });
      const lojas = [[l.T, l.CENTRO], [l.T, l.NORTE], [l.T, null], [l.OUTRA, l.DA_OUTRA]] as const;
      const janelas = [['2027-05-01', '2027-05-31'], ['2027-05-25', '2027-05-25'], ['2027-04-02', '2027-05-20'], ['2027-07-01', '2027-07-31']] as const;
      const perguntas = lojas.flatMap(([tenantId, unidadeId], i) => janelas.map(([de, ate], j) => ({ chave: `${i}-${j}`, tenantId, unidadeId, de, ate })));
      const juntos = await feriadosDeCada(l.db, perguntas);
      for (const p of perguntas) expect([p.chave, juntos.get(p.chave) ?? []]).toEqual([p.chave, await feriadosDaLoja(l.db, p.tenantId, p.unidadeId, p.de, p.ate)]);
      expect(juntos.get('0-0')).toEqual(['2027-05-20', '2027-05-24', '2027-05-25', '2027-05-26']);
      expect(await feriadosDeCada(l.db, [])).toEqual(new Map());
      // E o aviso anda com eles: de 24 a 28/05 a loja está parada, e o dia seguro, que seria a sexta, 28, é a sexta anterior.
      await copia();
      await feriado({ data: '2027-05-27', data_fim: '2027-05-28', unidade_id: l.CENTRO });
      expect(await tipos(em('2027-05-21', '08:59'))).toEqual(['dados_parte_da_loja']);
      expect((await avisos(em('2027-05-21', '09:00'))).map((s) => [s.tipo, (s.dados as any).diaSeguro]).sort()).toEqual([['dados_parte_da_loja', '2027-05-21'], ['vencimento_da_lei', '2027-05-21']]);
    });
  });
}
