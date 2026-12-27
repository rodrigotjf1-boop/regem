import { sql, type SQL } from 'drizzle-orm';
import { feriadosDaLoja, feriadosDeCada } from '../../common/dia-util';
import { MisterAvisosConfigService } from '../mister/mister-avisos-config.service';
import { situacoesDosDados } from '../mister/mister-avisos-dados-da-loja.leitura';
import { MisterAvisosService } from '../mister/mister-avisos.service';
import { ModuloService } from '../modulo/modulo.service';
import { HOJE, LojaDeTeste, abrirALoja, celular, em, insere, novo } from './a-loja-de-teste.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DO PEDIDO DE DADOS com Postgres: a volta de verdade do Mister, com esta fonte só e o WhatsApp de mentira. O que cada um diz e a que
// horas sai estão em `mister/mister-avisos-dados-da-loja.spec.ts`; aqui, quem recebe, uma vez só, e o que fica quando não há pedido.

const so = (t: string) => (col: string): SQL => sql`and ${sql.raw(col)} = ${t}::uuid`;

export function provaDosAvisos(url: () => string): void {
  describe('o pedido de dados pelo Mister', () => {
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
    const avisos = (agora: Date, t = l.T) => situacoesDosDados(l.db, so(t), agora);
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
