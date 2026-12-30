import { Logger } from '@nestjs/common';
import type { SQL } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import type { Cenario } from '../prazos-pessoas/banco-dos-prazos.teste-spec';
import { MES } from '../prazos-pessoas/gorjeta/banco-da-gorjeta.teste-spec';
import { titulos, type MisterDosPrazos } from './banco-dos-prazos-no-mister.teste-spec';
import { ehAvisoDosPrazos } from './mister-avisos-prazos';
import { MisterAvisosService } from './mister-avisos.service';
import { MisterParaVoceService } from './mister-para-voce.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O AVISO DE CADA PRAZO E O DA GORJETA NA VOLTA DO MISTER: a volta de verdade, com o WhatsApp de mentira. A quem vai, quantas vezes e o que fica
// aberto. O texto inteiro está em `prazos-pessoas/frases-do-aviso.spec.ts` e em `gorjeta-na-tela.spec.ts`; a marca, os botões e a régua de quem
// recebe, em `mister-avisos-prazos.spec.ts`.

const HOJE = '2026-12-28';
const PIN = '730951';
const DAVI = '⚠️ Loja Norte · Davi Rocha: o papel do aviso de férias já devia ter sido entregue.';
const ANA = '📅 Loja Centro · Ana Souza: a experiência completa 45 dias na quinta, 31/12.';
const BRUNO = '📅 Loja Centro · Bruno Nunes: o papel do aviso de férias tem de ser entregue até quarta, 30/12.';
const IGOR = '📅 Loja Centro · Igor Martins: a rescisão tem de ser paga até quarta, 30/12.';
const GORJETA = '💰 Loja Centro: a gorjeta de novembro está pronta para fechar.';
const FABIO = '📅 Loja Norte · Fábio Lima: 13 dias de afastamento em 60.';
const FERIAS_DA_ELISA = '📅 Loja Centro · Elisa Prado: o papel do aviso de férias tem de ser entregue até quinta, 11/03/2027.';
const REAJUSTE = '📅 Reajuste da equipe (data-base) na segunda, 01/03/2027.';
const deNovo = (linha: string): string => linha.replace('📅', '🔔 Lembrete:');
const NO_PRIMEIRO_DIA = { presidente: [DAVI, ANA, BRUNO, IGOR, GORJETA], centro: [BRUNO, IGOR], norte: [DAVI] };

export function provaDosAvisosNaVolta(mister: MisterDosPrazos): void {
  const { banco } = mister;
  const { q, T, T2 } = banco;

  describe('os avisos na volta', () => {
    /** A equipe do desenho, com o novembro dela, a presidente e os gerentes das duas lojas ligados ao Mister. */
    const equipe = async (): Promise<Cenario & { gerenteDoNorte: AuthUser }> => {
      const c = await banco.novembro();
      await mister.ligar(c.presidente, 'presidente');
      await mister.ligar(c.gerente, 'centro');
      return { ...c, gerenteDoNorte: await mister.ligar(await banco.usuario(T, 'Nara Gerente', 'gerente', banco.norte), 'norte') };
    };
    /** O botão da gaveta, com o dia que ela sugere. */
    const anotar = async (u: AuthUser, id: string, acao: string): Promise<void> => {
      const g = await mister.prazos.gaveta(u, null, id);
      const dia = g.acoes.find((a) => a.chave === acao)!.dialogo?.dia?.valor;
      await mister.acoesDaTela.anotar(u, null, id, { acao, ...(dia ? { dia } : {}), versao: g.versao, pedido: randomUUID() });
    };
    const lembrarDepois = async (u: AuthUser, id: string, ate: string): Promise<void> => {
      await mister.acoesDaTela.adiar(u, null, id, { ate, versao: (await mister.prazos.gaveta(u, null, id)).versao, pedido: randomUUID() });
    };
    const quantos = async (): Promise<[abertos: number, todos: number]> => [(await mister.gravados()).length, (await mister.gravados(null)).length];

    it('a equipe do desenho: quatro prazos no primeiro dia, os outros no seguinte, e de novo só na marca nova', async () => {
      const { gente } = await equipe();
      expect([await mister.volta(HOJE, '08:59'), await quantos()]).toEqual([{}, [0, 0]]);
      const saiu: Record<string, unknown> = {};
      for (let n = 0; n <= 11; n++) {
        const dia = somarDias(HOJE, n);
        const r = await mister.volta(dia);
        if (Object.keys(r).length) saiu[dia] = r;
        expect([dia, await mister.volta(dia, '12:06')]).toEqual([dia, {}]); // a volta seguinte não repete
      }
      const PAI = '📅 Loja Centro · Otávio Reis: a licença do pai começa na quarta, 20/01';
      const PISO = '📅 Loja Centro · Elisa Prado: o salário está abaixo do piso da convenção.';
      const GUSTAVO = '📅 Loja Norte · Gustavo Alves: a experiência completa 90 dias na segunda, 11/01.';
      const noDia = ['entregar o papel do aviso de férias', 'pagar a rescisão'].map((oQue, i) => `⚠️ Loja Centro · ${['Bruno Nunes', 'Igor Martins'][i]}: hoje é o último dia seguro para ${oQue}.`);
      expect(saiu).toEqual({
        [HOJE]: NO_PRIMEIRO_DIA,
        '2026-12-29': { presidente: [PISO, `${PAI}/2027.`, FABIO, FERIAS_DA_ELISA], centro: [`${PAI}/2027.`, FERIAS_DA_ELISA] },
        '2026-12-30': { presidente: noDia, centro: noDia },
        '2026-12-31': { presidente: [REAJUSTE] },
        '2027-01-01': { presidente: [GUSTAVO] },
        '2027-01-04': { presidente: [deNovo(PISO)] },
        '2027-01-05': { presidente: [deNovo(`${PAI}.`)], centro: [deNovo(`${PAI}.`)] },
        '2027-01-08': { presidente: [deNovo(GUSTAVO)] },
      });

      // O último dia seguro é outro aviso: o de antes fechou calado.
      const doIgor = (await mister.gravados(null)).filter((a) => a.dados.pessoa === gente.igor);
      expect(doIgor.map((a) => [a.tipo, a.situacao])).toEqual([['prazo_da_equipe', 'resolvido'], ['prazo_dia_seguro', 'aberto']]);
      // Contrato, salário, reajuste e gorjeta são só da presidente; à gerência, nada em reais.
      const daGerencia = mister.todas.filter((d) => d.quem !== 'presidente');
      expect([daGerencia.length, daGerencia.filter((d) => /R\$|experiência|piso|reajuste|gorjeta|afastamento/i.test(d.texto))]).toEqual([8, []]);
    });

    it('o que alguém anota na tela fecha o aviso calado, e "Lembrar depois" volta a falar no dia pedido', async () => {
      const { presidente, gerente, gente } = await equipe();
      await mister.volta(HOJE);
      await mister.volta('2026-12-29');
      expect(await quantos()).toEqual([9, 9]);
      await anotar(presidente, `piso_${gente.elisa}`, 'salario_certo');
      await lembrarDepois(presidente, `afasta_${gente.fabio}`, '2026-12-31');
      await lembrarDepois(gerente, `ferias_${gente.elisa}`, '2027-01-06');
      expect([await mister.volta('2026-12-29', '12:06'), await quantos()]).toEqual([{}, [6, 9]]);
      await mister.volta('2026-12-30'); // o último dia seguro do Bruno e do Igor
      expect(await mister.volta('2026-12-31')).toEqual({ presidente: [deNovo(FABIO), REAJUSTE] });
      // Fechado há mais dias, o mesmo prazo abre outro aviso.
      expect((await mister.volta('2027-01-06')).centro).toContain(FERIAS_DA_ELISA.replace('/2027', ''));
    });

    it('a gerência recebe o que a tela mostra a ela: sem o gerenciamento de ponto, sem loja ou com o ajuste desligado, nada', async () => {
      const { gerente } = await equipe();
      await mister.ligar(await banco.usuario(T, 'Sol Gerente', 'gerente', null), 'sem loja');
      const permissoes = JSON.stringify({ ...gerente.permissoes, ponto_gerencial: false });
      const perfil = await banco.novo('perfil_acesso', { tenant_id: T, nome: `Sem o ponto ${randomUUID()}`, nivel: 'gerente', permissoes });
      await q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [gerente.colaboradorId, perfil]);
      expect(await mister.volta(HOJE)).toEqual({ presidente: NO_PRIMEIRO_DIA.presidente, norte: [DAVI] });
      await q(`update colaborador set perfil_acesso_id = null where id = $1`, [gerente.colaboradorId]);
      await banco.novo('prazo_pessoa_ajuste', { tenant_id: T, gerencia_ve: false });
      expect(Object.keys(await mister.volta('2026-12-29'))).toEqual(['presidente']);
    });

    it('desligar fecha calado, em qualquer dos lugares; ligar de novo reabre sem outra mensagem', async () => {
      await equipe();
      await mister.volta(HOJE);
      const regras = async (ligado: boolean): Promise<void> => {
        for (const tipo of ['prazo_da_equipe', 'prazo_dia_seguro', 'gorjeta_do_mes'])
          await q(`insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos) values ($1, $2, $3, '{presidente}') on conflict (tenant_id, tipo) do update set ligado = excluded.ligado`, [T, tipo, ligado]);
      };
      const lugares: Array<[string, () => unknown, () => unknown]> = [
        ['a chave da frente', () => delete process.env.PRAZOS_DAS_PESSOAS, () => (process.env.PRAZOS_DAS_PESSOAS = '1')],
        ['cada aviso, em Mister › Avisos e relatórios', () => regras(false), () => regras(true)],
      ];
      for (const [i, [onde, desliga, liga]] of lugares.entries()) {
        await desliga();
        expect([onde, await mister.volta(HOJE, `13:${i}0`), await quantos()]).toEqual([onde, {}, [0, 5]]);
        await liga();
        expect([onde, await mister.volta(HOJE, `13:${i}6`), await quantos()]).toEqual([onde, {}, [5, 5]]);
      }
    });

    it('desligada, a frente não lê nada, e os três avisos não aparecem em Mister › Avisos e relatórios', async () => {
      const naTela = async () => (await mister.config.daTela(T)).avisos.filter((a) => ehAvisoDosPrazos(a.tipo)).map((a) => [a.titulo, a.grupo, a.regra.ligado, a.regra.destinos, a.destinosAceitos]);
      const dosDois = ['presidente', 'gerente'];
      expect(await naTela()).toEqual([
        ['Prazos da equipe', 'Pessoas e ponto', true, dosDois, dosDois], ['Último dia seguro da rescisão e das férias', 'Pessoas e ponto', true, dosDois, dosDois],
        ['Gorjeta do mês', 'Pessoas e ponto', true, ['presidente'], ['presidente']],
      ]);
      await equipe();
      const consultas = jest.fn();
      delete process.env.PRAZOS_DAS_PESSOAS;
      try {
        mister.comABase({ execute: consultas, transaction: consultas });
        expect([await naTela(), await mister.volta(HOJE), consultas.mock.calls.length]).toEqual([[], {}, 0]);
      } finally {
        process.env.PRAZOS_DAS_PESSOAS = '1';
      }
    });

    it('o que não deu para ler continua como está: não fecha, não lembra, e o log não leva nome', async () => {
      await equipe();
      await mister.volta(HOJE);
      // `marcoAnterior` é da renovação: entra em todo aviso que continua aberto.
      const comoEstao = async () => (await mister.gravados()).map(({ dados: { marcoAnterior: _, ...dados }, ...a }) => ({ ...a, dados }));
      const antes = await comoEstao();
      const log = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const caiu = jest.spyOn(mister.prazos, 'paraAvisar').mockRejectedValue(Object.assign(new Error('Failed query'), { cause: new Error('caiu\nparams: Ana Souza') }));
      try {
        // Em 30/12 o Bruno e o Igor chegam ao último dia seguro.
        expect([await mister.volta('2026-12-30', '12:00'), await comoEstao()]).toEqual([{}, antes]);
        caiu.mockRestore();
        expect([await mister.volta('2026-12-30', '12:04'), await comoEstao()]).toEqual([{}, antes]);
        expect((await mister.volta('2026-12-30', '12:05')).centro).toHaveLength(3);

        const abertos = await comoEstao();
        const agora = new Date('2026-12-30T16:00:00Z');
        const lidas = async (db: any) => {
          mister.comABase(db);
          return (await mister.fonte.situacoes([T], agora)).map((s) => [s.tipo, s.chave]).sort();
        };
        expect(await lidas(banco.queFalha('from mister_vinculo'))).toEqual(abertos.map((a) => [a.tipo, a.chave]).sort());
        // O banco que ainda não tem as tabelas não tem aviso.
        expect(await lidas({ execute: () => Promise.reject(Object.assign(new Error('x'), { code: '42P01' })) })).toEqual([]);
        const frases = log.mock.calls.map(([f]) => String(f));
        expect(frases.map((f) => f.split(':')[0])).toEqual(['os prazos das pessoas', 'os prazos das pessoas']);
        expect(frases.join(' ')).not.toMatch(/Ana Souza/);
      } finally {
        caiu.mockRestore();
        log.mockRestore();
      }
    });

    it('os prazos se releem a cada cinco minutos; a gorjeta, de hora em hora ou logo que alguém mexe nela; e os dois, às 9h da loja', async () => {
      const { presidente } = await equipe();
      await banco.comPin(presidente, PIN);
      // Sem ninguém ligado ao Mister, a empresa vizinha não é lida.
      await banco.usuario(T2, 'Vera Vizinha', 'presidente', null);
      const [prazos, gorjeta] = [jest.spyOn(mister.prazos, 'paraAvisar'), jest.spyOn(mister.gorjeta, 'paraAvisar')];
      const lidas = async (dia: string, hora: string): Promise<[number, number]> => {
        prazos.mockClear();
        gorjeta.mockClear();
        await mister.volta(dia, hora);
        return [prazos.mock.calls.length, gorjeta.mock.calls.length];
      };
      try {
        const horas = ['12:00', '12:04', '12:05', '12:59', '13:00'];
        const vezes: unknown[] = [];
        for (const h of horas) vezes.push([h, ...(await lidas(HOJE, h))]);
        expect(vezes).toEqual([['12:00', 1, 1], ['12:04', 0, 0], ['12:05', 1, 0], ['12:59', 1, 0], ['13:00', 0, 1]]);

        const { loja } = await mister.gorjeta.ver(presidente, null, { mes: MES, loja: banco.centro.id });
        await mister.gorjeta.fechar(presidente, null, { loja: banco.centro.id, mes: MES, versao: loja!.versao, pedido: randomUUID(), pin: PIN, fora: [] });
        expect(await lidas(HOJE, '13:01')).toEqual([0, 1]);
        expect((await mister.gravados()).filter((a) => a.tipo === 'gorjeta_do_mes')).toEqual([]);

        expect([await lidas('2026-12-29', '08:58'), await lidas('2026-12-29', '09:00')]).toEqual([[1, 1], [1, 0]]);
      } finally {
        prazos.mockRestore();
        gorjeta.mockRestore();
      }
    });

    it('cada empresa só com os dela, e a que saiu do Regem não é lida', async () => {
      await equipe();
      const dela = await mister.ligar(await banco.usuario(T2, 'Vera Vizinha', 'presidente', null), 'vizinha');
      const nova = await banco.pessoa(T2, 'Noemi Nova', null);
      await banco.ditos(T2, nova, { admissao: '2026-11-17', contrato: 'experiencia', salario: 179000 });
      expect(await mister.volta(HOJE)).toEqual({ ...NO_PRIMEIRO_DIA, vizinha: ['📅 Noemi Nova: a experiência completa 45 dias na quinta, 31/12.'] });
      await q(`update empresa set deleted_at = now() where id = $1`, [T2]);
      try {
        mister.comABase(banco.db);
        expect((await mister.fonte.situacoes(undefined, new Date('2026-12-28T16:00:00Z'))).filter((s) => s.tenantId === dela.tenantId)).toEqual([]);
      } finally {
        await q(`update empresa set deleted_at = null where id = $1`, [T2]);
      }
    });

    it('em "Para você", a mesma régua, com até quando faz diferença e o que acontece se ninguém responder', async () => {
      const { presidente, gerente, gerenteDoNorte } = await equipe();
      await mister.volta(HOJE);
      const caixa = new (MisterParaVoceService as any)(banco.db, null, null, mister.avisos, mister.config);
      const lojas = [{ id: banco.centro.id, nome: 'Loja Centro' }, { id: banco.norte.id, nome: 'Loja Norte' }];
      const ve = async (u: AuthUser, mais: object = {}): Promise<any[]> => {
        const abertos = (await mister.gravados()).map((a) => ({ ...a, unidadeId: a.loja, aberto: true, entregas: [] }));
        const e = { tenantId: T, colaboradorId: u.colaboradorId, nivel: u.categoria, permissoes: u.permissoes, lojas: lojas.filter((l) => !u.unidadeId || l.id === u.unidadeId), presa: u.unidadeId ?? undefined, ...mais };
        return (await caixa.soOsDela(e, abertos)).avisos.map((a: any) => caixa.cartaoDoAviso(e, a, { calados: [] }, undefined, undefined, new Date()));
      };
      const dela = await ve(presidente);
      const sobre = (nome: string, cartoes = dela) => cartoes.find((c) => c.titulo.includes(nome));
      expect(dela).toHaveLength(5);
      expect([...new Set(dela.map((c) => `${c.area} ${c.obrigatorio} ${c.podeAgoraNao}`))]).toEqual(['Pessoas false true']);
      // Até o último dia seguro da tela. O do Davi já passou, e o cartão não pede resposta para um dia que não volta.
      expect(['Ana', 'Igor', 'Davi', 'gorjeta'].map((nome) => sobre(nome).ate)).toEqual(['2026-12-28', '2026-12-30', null, null]);
      expect([sobre('Ana'), sobre('Igor'), sobre('gorjeta')].map((c) => c.semResposta)).toEqual([
        'vira contrato normal no dia seguinte', 'nada é pago sozinho, e atrasar custa um salário a mais, para a pessoa', 'o mês continua aberto, e ninguém vê a parte dele',
      ]);
      const nomes = (l: any[]) => l.map((c) => /· (\p{L}+)/u.exec(c.titulo)![1]).sort();
      expect([nomes(await ve(gerente)), nomes(await ve(gerenteDoNorte))]).toEqual([['Bruno', 'Igor'], ['Davi']]);
      expect(await ve(gerente, { permissoes: { ...gerente.permissoes, ponto_gerencial: false } })).toEqual([]);
      // No dia seguinte, o da Ana passa a ser o da lei.
      await mister.volta('2026-12-29');
      expect(sobre('Ana', await ve(presidente)).ate).toBe('2026-12-31');
    });

    it('a volta de verdade traz esta fonte com as outras', async () => {
      await equipe();
      // As tabelas das outras fontes não estão neste banco: a consulta que não acha uma responde vazio.
      const semAsOutras: any = { execute: (x: SQL) => banco.db.execute(x).catch(() => ({ rows: [] })) };
      const inteiro = new (MisterAvisosService as any)(semAsOutras, mister.config, mister.numero, mister.modulos, ...Array(16).fill(undefined), mister.fonte);
      const todas = await inteiro.situacoes([T], new Date('2026-12-28T15:00:00Z'));
      expect(todas.filter((s: any) => ehAvisoDosPrazos(s.tipo)).map((s: any) => s.tipo)).toEqual(['prazo_dia_seguro', ...Array(3).fill('prazo_da_equipe'), 'gorjeta_do_mes']);
    });

    // ─── O exame de saída ───

    describe('o exame de saída, num aviso só', () => {
      const falamDoExame = async (gente: Record<string, string>): Promise<string[]> =>
        (await mister.gravados())
          .filter((a) => /exame/i.test(`${a.titulo} ${a.detalhe} ${(a.dados.acoes ?? []).join(' ')}`) && [a.dados.pessoa, ...Object.keys(a.dados.ditos ?? {})].includes(gente.igor))
          .map((a) => a.tipo);
      /** A equipe, com a cozinha dita na saúde e segurança, que avisa na mesma volta. */
      const comASaude = async (): Promise<Cenario> => {
        const c = await equipe();
        mister.comASaude = true;
        await q(`insert into sst_funcao_grupo (funcao_id, tenant_id, grupo) values ($1, $2, 'cozinha')`, [await banco.funcao(T, 'Cozinheiro'), T]);
        await q(`insert into sst_ajuste (tenant_id, lembrar) values ($1, true)`, [T]);
        return c;
      };
      beforeEach(() => {
        process.env.SAUDE_E_SEGURANCA = '1';
      });
      afterEach(() => {
        delete process.env.SAUDE_E_SEGURANCA;
      });

      it('com o lembrete da saúde ligado, é ela quem fala do exame, e a rescisão só do resto', async () => {
        const { presidente, gente } = await comASaude();
        await mister.volta(HOJE);
        expect(await falamDoExame(gente)).toEqual(['saude_lembrete']);
        const daRescisao = mister.ditas.find((d) => d.quem === 'presidente' && d.texto.startsWith(IGOR))!;
        expect([daRescisao.texto.includes('Também falta, no mesmo prazo: entregar os papéis.'), titulos(daRescisao)]).toEqual([true, ['Cobrar o contador', 'Já paguei', 'Me lembra amanhã']]);
        // Anotado na rescisão, o da saúde fecha, e a rescisão segue com o que falta.
        await anotar(presidente, `rescisao_${gente.igor}`, 'exame_feito');
        await mister.volta(HOJE, '12:06');
        expect([await falamDoExame(gente), (await mister.gravados()).filter((a) => a.dados.pessoa === gente.igor).map((a) => a.tipo)]).toEqual([[], ['prazo_da_equipe']]);
      });

      it('sem o lembrete dela, em qualquer dos três lugares, quem fala é a rescisão; e ligá-lo não faz os dois falarem', async () => {
        const { gente } = await comASaude();
        const ajuste = (lembrar: boolean) => q(`update sst_ajuste set lembrar = $2 where tenant_id = $1`, [T, lembrar]);
        const regra = (ligado: boolean) =>
          q(`insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos) values ($1, 'saude_lembrete', $2, '{presidente}') on conflict (tenant_id, tipo) do update set ligado = excluded.ligado`, [T, ligado]);
        const lugares: Array<[string, () => unknown, () => unknown]> = [
          ['a chave da peça', () => delete process.env.SAUDE_E_SEGURANCA, () => (process.env.SAUDE_E_SEGURANCA = '1')],
          ['o ajuste dela', () => ajuste(false), () => ajuste(true)],
          ['o aviso, em Mister › Avisos e relatórios', () => regra(false), () => regra(true)],
        ];
        for (const [i, [onde, desliga, liga]] of lugares.entries()) {
          await desliga();
          await mister.volta(HOJE, `1${2 + i}:00`);
          expect([onde, await falamDoExame(gente)]).toEqual([onde, ['prazo_da_equipe']]);
          await liga();
          await mister.volta(HOJE, `1${2 + i}:30`);
          expect([onde, await falamDoExame(gente)]).toEqual([onde, ['saude_lembrete']]);
        }
      });

      it('sem saber se a saúde avisa, os prazos daquela empresa esperam a volta seguinte', async () => {
        const { gente } = await comASaude();
        const log = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        try {
          mister.comABase(banco.queFalha('from sst_ajuste'));
          expect(await mister.volta(HOJE)).toMatchObject({ presidente: [GORJETA, expect.stringContaining('Igor')] });
        } finally {
          log.mockRestore();
        }
        expect(await falamDoExame(gente)).toEqual(['saude_lembrete']);
      });
    });
  });
}
