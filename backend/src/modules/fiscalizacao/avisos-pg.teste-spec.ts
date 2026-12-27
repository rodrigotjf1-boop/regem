import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { AuthUser } from '../../auth/auth-user';
import { TEXTOS_DO_VENCIMENTO } from '../mister/mister-acoes-vencimentos';
import { MisterAvisosConfigService } from '../mister/mister-avisos-config.service';
import { MisterAvisosService } from '../mister/mister-avisos.service';
import { FalhaDoEnvioDoMister } from '../mister/mister-numero.service';
import { TETO_POR_HORA, TEXTOS_DAS_TRAVAS } from '../mister/mister-travas';
import { MisterTravasService } from '../mister/mister-travas.service';
import { MisterVencimentosService } from '../mister/mister-vencimentos.service';
import { LojaDoFiscal, abrirALoja, em, insere, pararORelogio, soltarORelogio } from './a-loja-do-fiscal.teste-spec';
import type { ListaDoPresidente } from './casos-leitura.service';
import type { Orgao } from './fiscalizacao.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS AO PRESIDENTE com o banco (QF1 e QF2): a volta de verdade do Mister, com as travas dele, e um WhatsApp de mentira que só anota. A tela de quem está na loja
// não manda nada: ela grava a visita, e quem avisa é a volta. As regras puras estão em `mister/mister-avisos-fiscalizacao.spec.ts`.

/** O que nunca vai numa mensagem: o nome e a matrícula do fiscal, e o que o papel diz. */
const DO_PAPEL = { assunto: 'Geladeira fora da temperatura', numero: 'AI-XYZ', multa: 4200 };
const DO_FISCAL = { nome: 'Ana Prado', matricula: 'MAT-XYZ' };
const NUNCA_SAI = /Ana Prado|MAT-XYZ|AI-XYZ|Geladeira|R\$/;

export function provaDosAvisos(url: () => string): void {
  describe('os avisos ao presidente', () => {
    let l: LojaDoFiscal;
    let mister: MisterAvisosService;
    /** O telefone → de quem ele é. */
    const quemE: Record<string, string> = {};
    /** O que saiu na última volta, e o motivo de o WhatsApp não mandar nada. */
    let saiu: { quem: string; texto: string; botoes: string[]; peloModelo: boolean }[] = [];
    let semSair: 'meta' | null = null;
    const mandar = async (para: string, texto: string, botoes: string[] = [], peloModelo = false): Promise<any> => {
      if (semSair) throw new FalhaDoEnvioDoMister(semSair);
      saiu.push({ quem: quemE[para], texto, botoes, peloModelo });
      return { wamid: null };
    };
    const numero: any = {
      semJanela: async () => false,
      enviar: (para: string, m: { texto: string; botoes?: { titulo: string }[] }) => mandar(para, m.texto, (m.botoes ?? []).map((b) => b.titulo)),
      enviarModelo: (para: string, _modelo: unknown, [, oQue]: [string, string]) => mandar(para, oQue, [], true),
    };

    const DIA = '2027-04-08';
    const naHora = <R>(hora: string, fn: () => Promise<R>, dia = DIA): Promise<R> => l.noDia(em(dia, hora), fn);
    const chegaOFiscal = (u: AuthUser, orgao: Orgao = 'vigilancia', hora = '14:05') => naHora(hora, () => l.visitas.comecar(u, u.unidadeId ?? null, { chave: randomUUID(), orgao }));
    /** Uma volta dos avisos nesta hora da loja: a quem foi, e a primeira linha. `conversando`: a pessoa falou com o Mister há menos de 24 horas. */
    const volta = async (hora: string, dia = DIA, { conversando = true, empresas = [l.T] } = {}): Promise<string[]> => {
      const agora = em(dia, hora);
      await l.q(`update mister_vinculo set ultima_entrada_em = $2 where tenant_id = any($1::uuid[])`, [empresas, new Date(agora.getTime() - (conversando ? 1 : 1800) * 60_000)]);
      saiu = [];
      await l.noDia(agora, () => mister.volta(empresas, agora));
      return saiu.map((m) => `${m.quem}: ${m.texto.split('\n')[0]}`);
    };
    /** O que a loja lê na tela sobre o aviso. */
    const naTela = async (u: AuthUser, id: string, hora: string): Promise<[string, string]> => {
      const v = (await l.visitas.ver(u, u.unidadeId ?? null, em(DIA, hora))).visitas.find((x) => x.id === id)!;
      return [v.aviso, v.faixas.chegou.titulo];
    };
    const avisos = () => l.q(`select id, tipo, chave, situacao, titulo, dados, entregas from mister_aviso where tenant_id = $1 order by aberto_em, chave`, [l.T]);
    const osAvisos = async () => (await avisos()).map((a) => [a.tipo, a.situacao]);
    const entregar = (id: string, versao: number, dia = DIA) => l.respostas.protocolo(l.sergio, null, id, { versao, dia, numero: 'P-1', quem: 'advogado' }, undefined);
    /** A consulta que leva este trecho falha, só durante a prova. */
    const semLer = async <R>(trecho: string, fn: () => Promise<R>): Promise<R> => {
      const deVerdade = l.db.execute.bind(l.db);
      let falhou = 0;
      const espias = [
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined),
        jest.spyOn(l.db, 'execute').mockImplementation(((q: any) => (new PgDialect().sqlToQuery(q).sql.includes(trecho) ? (falhou++, Promise.reject(new Error('sem conexão'))) : deVerdade(q))) as any),
      ];
      try {
        return await fn();
      } finally {
        espias.forEach((e) => e.mockRestore());
        expect(falhou).toBeGreaterThan(0);
      }
    };

    beforeAll(async () => {
      pararORelogio();
      l = await abrirALoja(url());
      await l.ligarOMister();
      await insere(l.pool, 'modulo_ativacao', { tenant_id: l.OUTRA, unidade_id: null, modulo: 'mister', ativo: true });
      // As gerências também conversam com o Mister: nada daqui pode chegar a elas.
      for (const u of [l.paulo, l.marina, l.vizinha, l.vizinho]) await l.noWhatsapp(u);
      for (const v of await l.q(`select g.telefone, split_part(c.nome, ' ', 1) as nome from mister_vinculo g join colaborador c on c.id = g.colaborador_id where g.tenant_id = any($1::uuid[])`, [[l.T, l.OUTRA]]))
        quemE[v.telefone] = v.nome;
      const semUso = undefined;
      mister = new MisterAvisosService(
        l.db, new MisterAvisosConfigService(l.db, l.auditoria), numero, l.modulos, semUso, semUso, semUso, semUso, semUso, semUso, semUso, semUso, new MisterTravasService(l.db, numero),
      );
    }, 60_000);
    afterAll(async () => {
      await l?.fechar();
      soltarORelogio();
    });
    // Cada prova começa sem visita, sem papel e sem aviso. E nenhuma mensagem, em prova nenhuma, vai à gerência ou leva o que é do papel.
    afterEach(async () => {
      semSair = null;
      await l.semTravas(async (c) => {
        for (const t of ['fiscalizacao_evento', 'fiscalizacao_visita', 'fiscalizacao_caso', 'vencimento_papel', 'vencimento_mandado', 'mister_aviso', 'mister_aviso_regra', 'mister_diario'])
          await c.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [[l.T, l.OUTRA]]);
      });
    });
    const conferirOQueSaiu = (): void => {
      expect(saiu.filter((m) => !['Sérgio', 'Vera'].includes(m.quem))).toEqual([]);
      expect(saiu.map((m) => m.texto).join('\n')).not.toMatch(NUNCA_SAI);
    };
    afterEach(conferirOQueSaiu);

    describe('o fiscal está na loja', () => {
      it('sai na volta seguinte, uma vez só, e a loja vê na tela a que horas o presidente soube; a saída dele e o fim da visita não são outra mensagem', async () => {
        const { id } = await chegaOFiscal(l.paulo);
        await l.visitas.fiscal(l.paulo, l.NORTE, id, { versao: 1, ...DO_FISCAL });
        expect(await volta('14:06')).toEqual(['Sérgio: 🔎 O fiscal da Vigilância está na Loja Norte.']);
        expect(saiu[0].texto).toBe(
          '🔎 O fiscal da Vigilância está na Loja Norte.\n\nPaulo avisou às 14:05. Quem está na loja tem na tela o que fazer e o que não fazer.\n\nAbra em Vencimentos › Fiscalização.',
        );
        conferirOQueSaiu();
        expect(await naTela(l.paulo, id, '14:07')).toEqual(['avisado', 'Avisei o presidente às 14:06']);
        expect(await volta('14:07')).toEqual([]);
        await naHora('15:10', () => l.visitas.saiu(l.paulo, l.NORTE, id, { versao: 2, saiu: true }));
        expect(await volta('15:11')).toEqual([]);
        await naHora('15:20', () => l.visitas.orientou(l.paulo, l.NORTE, id, { versao: 3, texto: DO_PAPEL.assunto }));
        expect([await volta('15:21'), await osAvisos()]).toEqual([[], [['fiscal_na_loja', 'resolvido']]]);
      });

      it('ninguém disse como ela acabou: lembra no outro dia, às 9h da loja, uma vez', async () => {
        await chegaOFiscal(l.marina, 'bombeiros');
        await volta('14:06');
        expect([await volta('23:50'), await volta('08:59', '2027-04-09')]).toEqual([[], []]);
        expect(await volta('09:00', '2027-04-09')).toEqual(['Sérgio: 🔔 Lembrete: Uma visita ficou aberta na Loja Centro: Bombeiros.']);
        expect([await volta('09:01', '2027-04-09'), await volta('09:00', '2027-04-10')]).toEqual([[], []]);
      });

      it('quem veio foi corrigido: o presidente sabe de cada correção, e que a visita é a mesma', async () => {
        const { id } = await chegaOFiscal(l.paulo, 'procon');
        const corrigir = (hora: string, versao: number, orgao: Orgao) => naHora(hora, () => l.visitas.corrigir(l.paulo, l.NORTE, id, { versao, orgao }));
        expect(await volta('14:06')).toEqual(['Sérgio: 🔎 O fiscal do Procon está na Loja Norte.']);
        await corrigir('14:10', 1, 'vigilancia');
        expect((await naTela(l.paulo, id, '14:10'))[0]).toBe('avisando');
        expect(await volta('14:11')).toEqual(['Sérgio: 🔎 O fiscal da Vigilância está na Loja Norte.']);
        expect(saiu[0].texto).toContain('É a mesma visita de antes: quem veio foi corrigido.');
        // Voltou a ser o primeiro: ele também precisa saber.
        await corrigir('14:20', 2, 'procon');
        expect(await volta('14:21')).toEqual(['Sérgio: 🔎 O fiscal do Procon está na Loja Norte.']);
        expect(await naTela(l.paulo, id, '14:30')).toEqual(['avisado', 'Avisei o presidente às 14:21']);
        expect([await volta('14:22'), await osAvisos()]).toEqual([[], [['fiscal_na_loja', 'resolvido'], ['fiscal_na_loja', 'resolvido'], ['fiscal_na_loja', 'aberto']]]);
      });

      it('corrigido antes de a volta passar: sai uma mensagem só, sem falar de uma visita que ele nem soube', async () => {
        const { id } = await chegaOFiscal(l.paulo, 'procon');
        await naHora('14:05', () => l.visitas.corrigir(l.paulo, l.NORTE, id, { versao: 1, orgao: 'vigilancia' }));
        expect(await volta('14:06')).toEqual(['Sérgio: 🔎 O fiscal da Vigilância está na Loja Norte.']);
        expect(saiu[0].texto).not.toContain('mesma visita');
      });

      it('a visita que abriu e acabou entre duas voltas: a que só orientou avisa que ele esteve lá, uma vez; a que foi engano, nunca', async () => {
        const [orientou, engano] = [await chegaOFiscal(l.paulo), await chegaOFiscal(l.marina, 'procon')];
        await naHora('14:05', () => l.visitas.orientou(l.paulo, l.NORTE, orientou.id, { versao: 1, texto: DO_PAPEL.assunto }));
        await naHora('14:05', () => l.visitas.engano(l.marina, l.CENTRO, engano.id, 1));
        expect(await volta('14:06')).toEqual(['Sérgio: 🔎 O fiscal da Vigilância esteve na Loja Norte.']);
        expect([await volta('14:07'), await volta('09:00', '2027-04-09'), await osAvisos()]).toEqual([[], [], [['fiscal_na_loja', 'resolvido']]]);
      });

      it('a que só orientou, sem a mensagem ter chegado: fica 2 horas na caixa do presidente, e depois sai calada', async () => {
        const { id } = await chegaOFiscal(l.paulo);
        await naHora('14:05', () => l.visitas.orientou(l.paulo, l.NORTE, id, { versao: 1, texto: DO_PAPEL.assunto }));
        semSair = 'meta';
        expect([await volta('14:06'), await osAvisos()]).toEqual([[], [['fiscal_na_loja', 'aberto']]]);
        semSair = null;
        expect([await volta('14:07'), await volta('16:04'), await osAvisos()]).toEqual([[], [], [['fiscal_na_loja', 'aberto']]]);
        expect([await volta('16:06'), await osAvisos()]).toEqual([[], [['fiscal_na_loja', 'resolvido']]]);
      });

      it('o que não chegou ao presidente não conta como avisado: a tela da loja manda ligar para ele', async () => {
        const doDono = `where tenant_id = '${l.T}' and colaborador_id = '${l.sergio.colaboradorId}'`;
        const cheio = async () => {
          for (let i = 0; i < TETO_POR_HORA; i++) await insere(l.pool, 'mister_diario', { tenant_id: l.T, colaborador_id: l.sergio.colaboradorId, origem: 'aviso', assunto: 'outro', decisao: 'agora' });
        };
        const casos: [string, () => Promise<unknown>, () => Promise<unknown>, unknown[], string[]][] = [
          ['os avisos em pausa', () => l.q(`update mister_vinculo set pausado_em = now() ${doDono}`), () => l.q(`update mister_vinculo set pausado_em = null ${doDono}`), [[false, 'pausou_os_avisos']], []],
          ['o teto contra enxurrada', cheio, async () => undefined, [[false, 'segurado_pelo_teto']], [`Sérgio: ${TEXTOS_DAS_TRAVAS.segurei(true).split('\n')[0]}`]],
          ['o envio que falha', async () => (semSair = 'meta'), async () => (semSair = null), [[false, 'meta']], []],
          ['o telefone que saiu do Mister', () => l.q(`update mister_vinculo set ligado_em = null ${doDono}`), () => l.q(`update mister_vinculo set ligado_em = '2026-01-01' ${doDono}`), [[false, 'ninguem_ligado']], []],
        ];
        for (const [nome, estraga, conserta, entregas, mensagens] of casos) {
          const { id } = await chegaOFiscal(l.paulo);
          await estraga();
          const mandadas = await volta('14:06');
          const [a] = (await avisos()).filter((x) => x.chave === `visita:${id}`);
          expect([nome, mandadas, a.entregas.map((e: any) => [e.ok, e.motivo]), await naTela(l.paulo, id, '14:07')]).toEqual([nome, mensagens, entregas, ['nao_saiu', 'O aviso ao presidente não saiu']]);
          await conserta();
          await naHora('14:30', () => l.visitas.engano(l.paulo, l.NORTE, id, 1));
          await volta('14:31');
          await l.semTravas((c) => c.query('delete from mister_diario where tenant_id = $1', [l.T]).then(() => undefined));
        }
        // Desligado em Mister › Avisos e relatórios: nem abre.
        await insere(l.pool, 'mister_aviso_regra', { tenant_id: l.T, tipo: 'fiscal_na_loja', ligado: false, destinos: ['presidente'] });
        const { id } = await chegaOFiscal(l.paulo);
        expect([await volta('14:06'), await naTela(l.paulo, id, '14:07')]).toEqual([[], ['nao_saiu', 'O aviso ao presidente não saiu']]);
      });

      it('só o presidente de cada empresa, e só das lojas dele', async () => {
        await chegaOFiscal(l.marina);
        await chegaOFiscal(l.vizinho, 'procon');
        const foi = await volta('14:06', DIA, { empresas: [l.T, l.OUTRA] });
        expect(foi.sort()).toEqual(['Sérgio: 🔎 O fiscal da Vigilância está na Loja Centro.', 'Vera: 🔎 O fiscal do Procon está na Loja da outra.']);
      });
    });

    describe('o último dia seguro do papel', () => {
      // Chegou na segunda, 05/04, com 15 dias: o último é terça, 20/04, e o seguro, cinco dias antes, quinta, 15/04.
      const umAuto = () => l.guardar({ chegou: '2027-04-05', ...DO_PAPEL });
      /** O que a lista do presidente diz das duas datas. */
      const naLista = async (id: string, dia: string, hora: string): Promise<unknown[]> => {
        const i = ((await l.casos.listar(l.sergio, null, {}, em(dia, hora))) as ListaDoPresidente).itens.find((x) => x.id === id)!;
        return [i.ultimo, i.seguro];
      };
      const NOME = 'Auto de infração · Loja Centro';

      it('é o aviso que Vencimentos já tem, um por papel, com a data da Fiscalização; o último dia e o prazo que passou lembram', async () => {
        const { id, papelId } = await umAuto();
        expect(await volta('09:00', '2027-04-11')).toEqual([]);
        expect(await volta('09:00', '2027-04-12')).toEqual([`Sérgio: ⚠️ ${NOME}: o último dia seguro é 15/04/2027.`]);
        expect(saiu[0].texto).toContain('Em Vencimentos › Fiscalização, abra o papel para ver a conta do prazo. Quando entregar, anote o protocolo: é ele que para a conta.');
        expect(saiu[0].botoes).toEqual(['Estou resolvendo', 'Ver o papel']);
        expect(await volta('08:59', '2027-04-15')).toEqual([]);
        expect(await volta('09:00', '2027-04-15')).toEqual([`Sérgio: 🔔 Lembrete: ${NOME}: hoje é o último dia seguro.`]);
        expect(await naLista(id, '2027-04-14', '09:00')).toEqual(['20/04', '15/04']);
        expect(await volta('09:00', '2027-04-16')).toEqual([]);
        expect(await volta('09:00', '2027-04-20')).toEqual([`Sérgio: 🔔 Lembrete: ${NOME}: o prazo acaba hoje.`]);
        expect(await volta('09:00', '2027-04-21')).toEqual([`Sérgio: 🔔 Lembrete: ${NOME}: o prazo da defesa acabou em 20/04/2027.`]);
        expect((await avisos()).map((a) => [a.tipo, a.chave, a.situacao])).toEqual([['vencimento_dia_seguro', `papel:${papelId}:2027-04-20`, 'aberto']]);
      });

      it('a frase do dia é a mesma com a peça ou o leitor ligados ou desligados, e trocar um deles não repete a mensagem', async () => {
        await umAuto();
        const noDia = () => volta('09:00', '2027-04-15');
        const HOJE_E = `Sérgio: ⚠️ ${NOME}: hoje é o último dia seguro.`;
        const deCadaJeito: [string, () => Promise<string[]>][] = [
          ['só a peça', noDia], ['a peça e o leitor', () => l.comLeitor(noDia)], ['só o leitor', () => l.desligada(() => l.comLeitor(noDia))], ['nenhum dos dois', () => l.desligada(noDia)],
        ];
        for (const [jeito, fn] of deCadaJeito) {
          expect([jeito, await fn()]).toEqual([jeito, [HOJE_E]]);
          for (const [depois, outro] of deCadaJeito) expect([jeito, depois, await outro()]).toEqual([jeito, depois, []]);
          expect((await osAvisos()).length).toBe(1);
          await l.q(`delete from mister_aviso where tenant_id = $1`, [l.T]);
        }
      });

      it('"Já entreguei" para a conta sem outra mensagem; desfeito, o mesmo aviso volta a ficar aberto, também calado', async () => {
        const { id } = await umAuto();
        await volta('09:00', '2027-04-15');
        await naHora('09:30', () => entregar(id, 2, '2027-04-15'), '2027-04-15');
        expect([await volta('09:31', '2027-04-15'), await osAvisos()]).toEqual([[], [['vencimento_dia_seguro', 'resolvido']]]);
        await naHora('09:40', () => l.respostas.desfazer(l.sergio, null, id, 3), '2027-04-15');
        expect([await volta('09:41', '2027-04-15'), await osAvisos()]).toEqual([[], [['vencimento_dia_seguro', 'aberto']]]);
        expect(await volta('09:00', '2027-04-20')).toEqual([`Sérgio: 🔔 Lembrete: ${NOME}: o prazo acaba hoje.`]);
      });

      it('no prazo em horas, diz a hora que a tela diz', async () => {
        const { id } = await l.guardar({ chegou: '2027-04-06', hora: '09:50', orgao: 'prefeitura', prazoComo: 'horas', prazoQuantos: 72, quando: em('2027-04-06', '10:00') });
        expect(await naLista(id, DIA, '09:00')).toEqual(['09/04, às 09:50', '08/04, às 09:50']);
        expect(await volta('09:00')).toEqual([`Sérgio: ⚠️ ${NOME}: o horário seguro acaba hoje, às 09:50.`]);
        expect(await volta('09:00', '2027-04-09')).toEqual([`Sérgio: 🔔 Lembrete: ${NOME}: o prazo acaba hoje, às 09:50.`]);
        expect(await volta('09:00', '2027-04-10')).toEqual([`Sérgio: 🔔 Lembrete: ${NOME}: o prazo da defesa acabou em 09/04/2027, às 09:50.`]);
      });
    });

    describe('o papel que a loja mandou e espera o presidente', () => {
      const mandou = (u: AuthUser) => naHora('10:15', () => l.mandar(u, { recebidoDia: DIA, recebidoHora: '09:50', orgao: 'prefeitura', lojaId: u.unidadeId ?? l.CENTRO }));

      it('com o leitor de documentos desligado: avisa na hora, lembra no outro dia e fecha calado quando ele confere', async () => {
        const id = await mandou(l.paulo);
        expect(await volta('10:16')).toEqual(['Sérgio: 📄 Paulo mandou a você um papel do fiscal, da Loja Norte.']);
        expect([await volta('10:17'), await volta('08:59', '2027-04-09')]).toEqual([[], []]);
        expect(await volta('09:00', '2027-04-09')).toEqual(['Sérgio: 🔔 Lembrete: O papel do fiscal, da Loja Norte, ainda espera você.']);
        await naHora('09:30', () => l.papeis.conferir(l.sergio, null, id, { versao: 1, prazoComo: 'dias', prazoQuantos: 15 }), '2027-04-09');
        expect([await volta('09:31', '2027-04-09'), await osAvisos()]).toEqual([[], [['papel_do_fiscal', 'resolvido']]]);
      });

      it('com o leitor ligado, quem avisa é ele: daqui não sai nada', async () => {
        await mandou(l.paulo);
        expect(await l.comLeitor(() => volta('10:16'))).toEqual([]);
        expect((await avisos()).filter((a) => a.tipo === 'papel_do_fiscal')).toEqual([]);
      });

      it('o que o próprio presidente mandou não o avisa na hora; esquecido, lembra no outro dia', async () => {
        await mandou(l.sergio);
        expect(await volta('10:16')).toEqual([]);
        expect(await volta('09:00', '2027-04-09')).toEqual(['Sérgio: 📄 O papel do fiscal, da Loja Centro, ainda espera você.']);
      });
    });

    describe('a decisão que não chegou', () => {
      const entregue = async () => {
        const g = await l.guardar({ chegou: '2027-04-05', ...DO_PAPEL });
        await naHora('11:00', () => entregar(g.id, 2));
        return g;
      };
      const PERGUNTA = 'Vigilância Sanitária, Loja Centro';

      it('pergunta 30 dias depois da entrega e de novo a cada 30, até o presidente anotar a decisão', async () => {
        const { id } = await entregue();
        expect([await volta('09:00', '2027-05-07'), await volta('08:59', '2027-05-08')]).toEqual([[], []]);
        expect(await volta('09:00', '2027-05-08')).toEqual([`Sérgio: 📄 ${PERGUNTA}: 30 dias sem a decisão.`]);
        expect(saiu[0].texto).toContain('A defesa foi entregue em quinta, 08/04. A decisão já chegou?');
        expect(await volta('09:00', '2027-06-06')).toEqual([]);
        expect(await volta('09:00', '2027-06-07')).toEqual([`Sérgio: 🔔 Lembrete: ${PERGUNTA}: 60 dias sem a decisão.`]);
        await naHora('10:00', () => l.respostas.decisao(l.sergio, null, id, { versao: 3, dia: '2027-06-07', como: 'aceita' }, undefined), '2027-06-07');
        expect([await volta('10:01', '2027-06-07'), await volta('09:00', '2027-07-07'), await osAvisos()]).toEqual([[], [], [['papel_do_fiscal', 'resolvido']]]);
      });

      it('a entrega desfeita e anotada de novo não pergunta outra vez', async () => {
        const { id } = await entregue();
        await volta('09:00', '2027-05-08');
        await naHora('09:10', () => l.respostas.desfazer(l.sergio, null, id, 3), '2027-05-08');
        // O prazo do papel voltou a contar, e já passou: é isso que ele precisa saber.
        expect(await volta('09:11', '2027-05-08')).toEqual(['Sérgio: ⚠️ Auto de infração · Loja Centro: o prazo da defesa acabou em 20/04/2027.']);
        await naHora('09:20', () => entregar(id, 4), '2027-05-08');
        expect(await volta('09:21', '2027-05-08')).toEqual([]);
        expect((await osAvisos()).sort()).toEqual([['papel_do_fiscal', 'aberto'], ['vencimento_dia_seguro', 'resolvido']]);
      });
    });

    it('o que não deu para ler continua como está: o aviso aberto não fecha, e a volta seguinte não repete a mensagem', async () => {
      await chegaOFiscal(l.paulo);
      await naHora('10:15', () => l.mandar(l.paulo, { recebidoDia: DIA, orgao: 'procon' }));
      const g = await l.guardar({ chegou: '2027-03-24', ...DO_PAPEL, quando: em('2027-03-24', '10:00') });
      await naHora('09:00', () => entregar(g.id, 2, '2027-03-25'), '2027-03-25');
      await l.guardar({ chegou: '2027-04-08', prazoQuantos: 20, prazoComo: 'dias' });
      const AGORA = ['09:00', '2027-04-24'] as const;
      expect((await volta(...AGORA)).length).toBe(4);
      const abertos = await osAvisos();
      expect([abertos.length, new Set(abertos.map(([, s]) => s))]).toEqual([4, new Set(['aberto'])]);
      for (const trecho of ['from fiscalizacao_visita v', `p.encerrado_como = 'defesa'`, 'from vencimento_mandado w', `d.chave = 'desconto'`])
        expect([trecho, await semLer(trecho, () => volta(...AGORA)), await osAvisos()]).toEqual([trecho, [], abertos]);
      expect([await volta(...AGORA), await osAvisos()]).toEqual([[], abertos]);
    });

    it('com a peça desligada não sai nada daqui, e o que estava aberto fecha calado', async () => {
      await chegaOFiscal(l.paulo);
      await naHora('10:15', () => l.mandar(l.paulo, { recebidoDia: DIA, orgao: 'procon' }));
      expect([await l.desligada(() => volta('14:06')), await osAvisos()]).toEqual([[], []]);
      expect((await volta('14:07')).length).toBe(2);
      expect([await l.desligada(() => volta('14:08')), (await osAvisos()).map(([, s]) => s)]).toEqual([[], ['resolvido', 'resolvido']]);
    });

    describe('o que se toca na mensagem', () => {
      const toca = async (id: string, u: AuthUser): Promise<{ achou: boolean; texto: string | undefined }> => {
        const [{ telefone }] = await l.q(`select telefone from mister_vinculo where colaborador_id = $1`, [u.colaboradorId]);
        saiu = [];
        const achou = await mister.mostrarPeloToque(id, { telefone, vinculos: [{ tenantId: l.T, colaboradorId: u.colaboradorId!, unidadeId: u.unidadeId ?? null, nivel: u.categoria as any, empresa: 'Teste' }], wamid: null });
        return { achou, texto: saiu[0]?.texto };
      };

      it('fora das 24 horas vai só o título; o toque traz o texto inteiro, e o da visita que acabou não diz "resolvido"', async () => {
        const { id } = await chegaOFiscal(l.paulo);
        expect(await volta('14:06', DIA, { conversando: false })).toEqual(['Sérgio: O fiscal da Vigilância está na Loja Norte']);
        expect(saiu[0].peloModelo).toBe(true);
        expect(await naTela(l.paulo, id, '14:07')).toEqual(['avisado', 'Avisei o presidente às 14:06']);
        const [a] = await avisos();
        expect(await toca(a.id, l.sergio)).toEqual({ achou: true, texto: expect.stringContaining('Paulo avisou às 14:05.') });
        await naHora('15:00', () => l.mandar(l.paulo, { recebidoDia: DIA, visitaId: id }));
        await volta('15:01');
        expect(await toca(a.id, l.sergio)).toEqual({ achou: true, texto: 'Este aviso já fechou: a visita acabou, ou quem veio foi corrigido. Veja em Vencimentos › Fiscalização se ficou papel para responder.' });
      });

      it('quem deixou de ser presidente depois da mensagem não vê nada no toque', async () => {
        await chegaOFiscal(l.paulo);
        await volta('14:06', DIA, { conversando: false });
        const [a] = await avisos();
        const [{ telefone }] = await l.q(`select telefone from mister_vinculo where colaborador_id = $1`, [l.sergio.colaboradorId]);
        saiu = [];
        const deGerente = { tenantId: l.T, colaboradorId: l.sergio.colaboradorId!, unidadeId: null, nivel: 'gerente' as const, empresa: 'Teste' };
        expect([await mister.mostrarPeloToque(a.id, { telefone, vinculos: [deGerente], wamid: null }), saiu]).toEqual([false, []]);
      });

      it('os botões do papel: o endereço da Fiscalização, e "Estou resolvendo" diz que o prazo continua correndo', async () => {
        const { papelId } = await l.guardar({ chegou: '2027-04-05', ...DO_PAPEL });
        const [{ telefone }] = await l.q(`select telefone from mister_vinculo where colaborador_id = $1`, [l.sergio.colaboradorId]);
        const ferramentas: any = { escopoDaTela: async () => ({ tenantId: l.T, colaboradorId: l.sergio.colaboradorId, nivel: 'presidente', presa: null, nome: 'Sérgio Lima' }) };
        const conversa = new MisterVencimentosService(l.db, ferramentas, {} as any, numero, l.vencimentos);
        const quem = { telefone, vinculos: [{ tenantId: l.T, colaboradorId: l.sergio.colaboradorId!, unidadeId: null, nivel: 'presidente' as const, empresa: 'Teste' }], wamid: null };
        const toque = async (acao: string): Promise<string> => {
          saiu = [];
          expect(await naHora('10:30', () => conversa.tocou(`venc:${acao}:${papelId}`, quem))).toBe(true);
          return saiu[0].texto;
        };
        const NOME = 'Auto de infração · Loja Centro';
        expect(await toque('ver')).toMatch(new RegExp(`^${NOME} está em Vencimentos › Fiscalização: https?://\\S+/vencimentos\\?parte=fiscalizacao&abrir=${papelId}$`));
        // O dia do "desde" é o do banco, que não anda com a prova.
        const semODia = async (acao: string) => (await toque(acao)).replace(/ desde \d{2}\/\d{2}\/\d{4}\./, '.');
        expect(await semODia('resolvendo')).toBe(`Anotei: ${NOME} está em andamento. ${TEXTOS_DO_VENCIMENTO.prazoDoFiscal}`);
        // Um "Já renovei" de uma mensagem antiga: o papel do fiscal não se renova.
        expect(await semODia('renovei')).toBe(`${NOME} já estava em andamento. ${TEXTOS_DO_VENCIMENTO.prazoDoFiscal}`);
        // O prazo continua mesmo: o papel não para de avisar.
        expect(await volta('09:00', '2027-04-15')).toEqual([`Sérgio: ⚠️ ${NOME}: hoje é o último dia seguro.`]);
        // Com a peça desligada, a resposta de sempre.
        expect(await l.desligada(() => toque('ver'))).toMatch(new RegExp(`está em Vencimentos: https?://\\S+/vencimentos\\?papel=${papelId}$`));
        // E o que o leitor guardou como suspeito não é papel de fiscal: continua em Vencimentos.
        await insere(l.pool, 'vencimento_ficha', { papel_id: papelId, tenant_id: l.T, versao: 1, suspeito: true });
        expect(await toque('ver')).toMatch(/está em Vencimentos: /);
      });
    });
  });
}
