import { randomUUID } from 'node:crypto';
import { codigos, HOJE, onde, recusou, type BancoDoSalao, type QuemMexe } from '../regras-do-salao/banco-do-salao.teste-spec';
import { regraEscrita } from '../seguranca-alimentos/procedimentos';
import { lerAulasDela } from './o-que-e-dela';
import { AULA, CONTA, MONTAGEM, OsTreinos, SACOLA } from './os-treinos.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS TREINOS contra o Postgres de verdade: a aula que sai só do procedimento, o gestor que lê e manda, a hora em que ela chega a cada pessoa e o
// que NUNCA fica gravado (quem errou). O relógio do Regem está parado em terça, 19/01/2027, 10:40, e a Escala da prova é escrita em volta dele.

const AMANHA = '2027-01-20';
const as = (hora: string, dia = HOJE): Date => new Date(`${dia}T${hora}:00-03:00`);

export function provaDosTreinos(banco: BancoDoSalao): void {
  const { q, T, T2 } = banco;
  const t = new OsTreinos(banco);

  describe('os treinos da equipe', () => {
    let quem: QuemMexe;
    let chapa: string;
    /** Duda está no turno agora; Nina entra às 16:00; Beto, só amanhã; Caio é do salão. */
    let duda: string;
    let nina: string;
    let beto: string;
    let caio: string;
    const antes = process.env.TREINO_DA_EQUIPE;

    const naChapa = (nome: string, loja = banco.centro) => banco.pessoa(T, nome, loja, { funcao: 'Chapa' });
    const montagem = (o: object = {}) => t.guia({ ...MONTAGEM, funcao: chapa, ...o });
    const situacoes = (a: any): [string, string][] => a.quem.map((x: any) => [x.nome, x.situacao]);
    const chega = (a: any): Record<string, string> => Object.fromEntries(a.quem.map((x: any) => [x.nome, x.quando]));

    beforeAll(() => {
      process.env.TREINO_DA_EQUIPE = '1';
      t.ligar();
    });
    afterAll(() => {
      if (antes === undefined) delete process.env.TREINO_DA_EQUIPE;
      else process.env.TREINO_DA_EQUIPE = antes;
    });
    beforeEach(async () => {
      t.limpar();
      quem = await banco.quemMexe();
      chapa = await banco.funcao(T, 'Chapa');
      [duda, nina, beto, caio] = [await naChapa('Duda'), await naChapa('Nina'), await naChapa('Beto'), await banco.pessoa(T, 'Caio', banco.centro)];
      await banco.naEscala(duda, banco.centro, HOJE, '10:00', '18:00');
      await banco.naEscala(nina, banco.centro, HOJE, '16:00', '23:00');
      await banco.naEscala(beto, banco.centro, AMANHA, '16:00', '23:00');
      await banco.naEscala(caio, banco.centro, HOJE, '10:00', '18:00');
    });

    // ─── A aula sai do procedimento, e o gestor manda ────────────────────────────────────

    it('desligada: nenhuma porta responde, nada chega a ninguém e a rotina não anda', async () => {
      const guia = await montagem();
      const a = await t.noAr(quem.gerente, 'guia', guia, [duda]);
      const foto = async () => JSON.stringify([await q(`select * from treino_aula order by id`), await q(`select * from treino_quem order by 1, 2`)]);
      const era = await foto();
      delete process.env.TREINO_DA_EQUIPE;
      try {
        const u = quem.gerente;
        const l = { lojaId: banco.centro.id };
        const portas: (() => unknown)[] = [
          () => t.porta.aba(u, onde(u), { x: 1 }), () => t.porta.procedimentos(u, onde(u), l), () => t.porta.uma(u, onde(u), a.id, l), () => t.porta.nova(u, onde(u), {}), () => t.porta.texto(u, onde(u), a.id, {}),
          () => t.porta.escrever(u, onde(u), a.id, {}), () => t.porta.mandar(u, onde(u), a.id, {}), () => t.porta.lembrar(u, onde(u), a.id, l), () => t.porta.tirar(u, onde(u), a.id, {}),
          () => t.porta.lerAjustes(u, onde(u), {}), () => t.porta.mudarAjustes(quem.presidente, null, {}), () => t.portaDela.responder(t.sessao(duda), { aulaId: a.id, resposta: AULA.certa }),
        ];
        for (const p of portas) expect((await recusou(async () => p())).slice(0, 2)).toEqual([409, 'TREINO_INDISPONIVEL']);
        // A leitura da pessoa mora numa tela de todos: ela volta vazia, sem erro.
        expect(await t.portaDela.ver(t.sessao(duda), {})).toEqual({ aulas: [] });
        await t.rotina.volta();
        await t.rotina.limpar();
      } finally {
        process.env.TREINO_DA_EQUIPE = '1';
      }
      expect(await foto()).toBe(era);
    });

    it('do procedimento à aula mandada: quem recebe é a função dele, e cada um vê no turno dele', async () => {
      const guia = await montagem();
      const lista: any = await t.porta.procedimentos(quem.gerente, onde(quem.gerente), { lojaId: banco.centro.id });
      expect(lista.procedimentos).toEqual([{ origem: 'guia', id: guia, nome: 'Montagem dos lanches', aulaId: null }]);
      const nova = await t.nova(quem.gerente, 'guia', guia);
      expect(nova).toMatchObject({ situacao: 'pedir', nome: 'Aula sobre "Montagem dos lanches"', texto: null, porQue: 'Sai do procedimento "Montagem dos lanches".', faltam: [], podeGravar: true });
      expect(nova.quem.map((x: any) => x.nome)).toEqual(['Beto', 'Duda', 'Nina']);
      expect(await recusou(t.mandar(quem.gerente, nova, [duda]))).toEqual([409, 'FALTA_O_TEXTO', 'A aula ainda não tem texto. Escreva antes de mandar.']);

      const escrita = await t.texto(quem.gerente, nova);
      expect(escrita).toMatchObject({ situacao: 'pedir', nome: AULA.nome, texto: AULA, escritaPor: 'pessoa', sobrou: [], deOndeSaiu: { nome: 'Montagem dos lanches', versaoDe: '04/01', mudou: false } });
      expect(await t.dela(duda)).toEqual([]); // ainda não foi mandada

      const noAr = await t.mandar(quem.gerente, escrita, [duda, nina, beto]);
      expect(noAr).toMatchObject({ situacao: 'noar', feitas: 0, total: 3, faltam: ['Beto', 'Duda', 'Nina'], porQue: 'Toda pessoa nova passa por esta.', mandada: { em: '19/01', por: 'Gil Gerente' } });
      expect(chega(noAr)).toEqual({ Beto: 'Amanhã, às 16:05', Duda: 'Neste turno, desde as 10:05', Nina: 'Hoje, às 16:05' });

      const [dela] = await t.dela(duda);
      expect(dela).toEqual({ id: noAr.id, loja: 'Loja Centro', nome: AULA.nome, passos: AULA.passos, pergunta: AULA.pergunta, opcoes: expect.arrayContaining([AULA.certa, ...AULA.erradas]) });
      expect(await t.responder(duda, noAr.id, AULA.certa)).toEqual({ certa: true, frase: 'Isso. Bom turno!', aulas: [] });
      const depois = await t.gaveta(quem.gerente, noAr.id);
      expect([situacoes(depois), chega(depois).Duda, depois.feitas]).toEqual([[['Beto', 'falta'], ['Duda', 'fez'], ['Nina', 'falta']], 'Fez em 19/01', 1]);
      expect((await t.naTrilha()).slice(0, 4).map((x) => x.acao)).toEqual(['treino_aula_feita', 'treino_aula_mandada', 'treino_aula_texto', 'treino_aula_criada']);
    });

    it('os três lugares onde a casa escreve; o rascunho, o comunicado, o vazio e o de outra loja não entram', async () => {
      await montagem();
      await montagem({ titulo: 'Rascunho', estado: 'rascunho' });
      await montagem({ titulo: 'Do Norte', loja: banco.norte.id });
      await montagem({ titulo: 'De outra empresa', t: T2, funcao: null });
      await t.documento(CONTA, { tipo: 'treinamento' });
      await t.documento({ titulo: 'Aviso de férias', texto: CONTA.texto }, { tipo: 'comunicado' });
      await t.documento({ titulo: 'Só o arquivo', texto: 'Ver anexo.' }, { tipo: 'outro' });
      await banco.novo('alimentos_funcao', { funcao_id: chapa, tenant_id: T, mexe: true });
      const assinar = (versao: number, texto: string) =>
        banco.novo('alimentos_assinatura', {
          tenant_id: T, unidade_id: banco.centro.id, peca: 'higiene', versao, regra: regraEscrita('SP', HOJE), texto: JSON.stringify([{ titulo: 'Como se faz', itens: [texto] }, { titulo: 'De onde vem', itens: ['A norma de 2004.'] }]),
          vale_desde: '2027-01-02', documento_id: randomUUID(), pedido: randomUUID(), assinado_por: quem.presidente.colaboradorId, assinado_por_nome: 'Paula Presidente',
        });
      await assinar(1, 'Lave as mãos por 20 segundos antes de começar.');
      await assinar(2, 'Lave as mãos por 40 segundos antes de começar.');
      const { procedimentos }: any = await t.porta.procedimentos(quem.gerente, onde(quem.gerente), { lojaId: banco.centro.id });
      expect(procedimentos.map((p: any) => [p.origem, p.nome])).toEqual([['documento', 'Fechamento da conta'], ['cozinha', expect.any(String)], ['guia', 'Montagem dos lanches']]);
      const daCozinha = await t.nova(quem.gerente, 'cozinha', 'higiene');
      expect(daCozinha.quem.map((x: any) => x.nome)).toEqual(['Beto', 'Duda', 'Nina']); // quem mexe com a comida
      const texto = { nome: 'Lavar as mãos', passos: ['Lave as mãos por 40 segundos antes de começar'], pergunta: 'Por quanto tempo?', certa: '40 segundos', erradas: ['10 segundos', '20 segundos'], passoCerto: 0 };
      expect((await t.texto(quem.gerente, daCozinha, texto)).sobrou).toEqual([]); // a versão assinada por último
    });

    it('o mesmo toque não faz duas; o id de outra não serve; e um procedimento tem uma aula por loja', async () => {
      const [guia, conta] = [await montagem(), await t.documento(CONTA, { tipo: 'treinamento' })];
      const id = randomUUID();
      const a = await t.nova(quem.gerente, 'guia', guia, { id });
      expect((await t.nova(quem.gerente, 'guia', guia, { id })).versao).toBe(a.versao);
      expect((await recusou(t.nova(quem.gerente, 'documento', conta, { id })))[0]).toBe(409);
      const [codigo, nome] = await recusou(t.nova(quem.gerente, 'guia', guia));
      expect([codigo, nome]).toEqual([409, 'JA_TEM_AULA']);
      await t.nova(quem.presidente, 'guia', guia, { lojaId: banco.norte.id }); // a outra loja tem a dela
      expect((await recusou(t.nova(quem.gerente, 'guia', randomUUID())))[1]).toBe('PROCEDIMENTO_NAO_ENCONTRADO');
      expect((await q(`select count(*)::int as n from treino_aula where tenant_id = $1`, [T]))[0].n).toBe(2);
    });

    it('o que o procedimento não diz aparece antes de mandar, e só vai com a pessoa dizendo que leu', async () => {
      const a = await t.nova(quem.gerente, 'guia', await montagem());
      const errada = await t.texto(quem.gerente, a, { passos: ['Pão na chapa por 50 segundos', ...AULA.passos.slice(1)] });
      expect(errada.sobrou).toEqual([expect.stringContaining('50')]);
      const e: any = await t.mandar(quem.gerente, errada, [duda]).catch((x) => x.getResponse());
      expect(e).toMatchObject({ code: 'FORA_DO_PROCEDIMENTO', details: { sobrou: errada.sobrou } });
      expect((await t.gaveta(quem.gerente, a.id)).mandada).toBeNull();
      expect((await t.mandar(quem.gerente, errada, [duda], { mesmoAssim: true })).situacao).toBe('noar');
      expect((await t.naTrilha())[0]).toMatchObject({ acao: 'treino_aula_mandada', detalhe: { foraDoProcedimento: errada.sobrou } });
      // Já mandada: a equipe está lendo aquela, e o texto não muda por baixo.
      const agora = await t.gaveta(quem.gerente, a.id);
      expect((await recusou(t.texto(quem.gerente, agora)))[1]).toBe('JA_MANDADA');
    });

    it('o texto que não cabe volta com o que arrumar, e a versão velha não grava por cima', async () => {
      const a = await t.nova(quem.gerente, 'guia', await montagem());
      expect(await recusou(t.texto(quem.gerente, a, { erradas: ['Depois de virar a carne', 'Junto com o molho'] }))).toEqual([400, 'TEXTO_DA_AULA', 'As três respostas têm de ser diferentes.']);
      await t.texto(quem.gerente, a);
      expect(await t.texto(quem.gerente, a)).toMatchObject({ versao: a.versao + 1 }); // o mesmo toque, de novo
      expect((await recusou(t.texto(quem.gerente, a, { nome: 'Outro nome para a montagem' })))[1]).toBe('MUDOU_NO_MEIO');
      expect((await recusou(async () => t.porta.texto(quem.gerente, onde(quem.gerente), a.id, { lojaId: a.lojaId, versao: 1, ...AULA, quemErrou: 'x' })))[1]).toBe('CORPO_INVALIDO');
    });

    // ─── O procedimento que muda ─────────────────────────────────────────────────────

    it('mudou, refazer: para de chegar até o gestor mandar de novo, e quem já fez vê de novo', async () => {
      const guia = await montagem();
      const a = await t.noAr(quem.gerente, 'guia', guia, [duda, nina]);
      await t.responder(duda, a.id, AULA.certa);
      // A tela do guia guardou os passos sem mexer na data dele: a mudança vale do mesmo jeito.
      await t.passos(guia, [MONTAGEM.passos[0].replace('40', '30'), ...MONTAGEM.passos.slice(1)]);
      const mudou = await t.gaveta(quem.gerente, a.id);
      expect(mudou).toMatchObject({ situacao: 'refazer', porQue: 'O procedimento mudou. Quem já fez vê de novo.', feitas: 0, sobrou: [expect.stringContaining('40')], deOndeSaiu: { mudou: true } });
      expect(situacoes(mudou)).toEqual([['Duda', 'refazer'], ['Nina', 'falta']]);
      jest.setSystemTime(as('17:00'));
      expect(await t.dela(nina)).toEqual([]);
      expect((await recusou(t.responder(nina, a.id, AULA.certa)))[1]).toBe('FORA_DO_TURNO');
      const nova = await t.texto(quem.gerente, mudou, { passos: ['Pão na chapa, corte para baixo, por 30 segundos', ...AULA.passos.slice(1)] });
      const denovo = await t.mandar(quem.gerente, nova, [duda, nina]);
      expect([denovo.situacao, situacoes(denovo)]).toEqual(['noar', [['Duda', 'refazer'], ['Nina', 'falta']]]);
      expect((await t.dela(duda))[0].passos[0]).toContain('30 segundos');
      await t.responder(duda, a.id, AULA.certa);
      expect(situacoes(await t.gaveta(quem.gerente, a.id))).toEqual([['Duda', 'fez'], ['Nina', 'falta']]);
      expect((await t.naTrilha()).map((x) => x.acao)).toContain('treino_aula_mandada_de_novo');
    });

    it('com a data da mudança, a frase diz o dia; e o texto que mudou enquanto a pessoa lia não é mandado sem ela ver', async () => {
      const doc = await t.documento({ titulo: MONTAGEM.titulo, texto: MONTAGEM.passos.join('\n') }, { tipo: 'treinamento' });
      const publicar = (texto: string[], em: string) => q(`update documento_controlado set conteudo = $2, publicado_em = $3 where id = $1`, [doc, JSON.stringify({ texto: texto.join('\n') }), em]);
      const a = await t.texto(quem.gerente, await t.nova(quem.gerente, 'documento', doc));
      await publicar([...MONTAGEM.passos, 'Limpe a chapa no fim.'], '2027-01-19T13:00:00Z');
      expect(await recusou(t.mandar(quem.gerente, a, [duda]))).toEqual([409, 'PROCEDIMENTO_MUDOU', 'O procedimento mudou depois que você abriu. Confira a aula com o texto de agora.']);
      const noAr = await t.mandar(quem.gerente, await t.gaveta(quem.gerente, a.id), [duda]);
      jest.setSystemTime(as('10:00', AMANHA));
      await publicar(MONTAGEM.passos, '2027-01-20T12:00:00Z');
      expect((await t.gaveta(quem.gerente, noAr.id)).porQue).toBe('O procedimento mudou em 20/01. Quem já fez vê de novo.');
    });

    it('o procedimento saiu do ar: a aula para de chegar, e a tela diz por quê', async () => {
      const guia = await montagem();
      const a = await t.noAr(quem.gerente, 'guia', guia, [duda]);
      await q(`update guia set estado = 'rascunho' where id = $1`, [guia]);
      expect(await t.dela(duda)).toEqual([]);
      const sem = await t.gaveta(quem.gerente, a.id);
      expect(sem).toMatchObject({ deOndeSaiu: null, porQue: 'O procedimento "Montagem dos lanches" saiu do ar. Sem ele, a aula não chega a ninguém.' });
      expect(chega(sem).Duda).toBe('Quando o procedimento voltar');
      expect((await recusou(t.porta.lembrar(quem.gerente, onde(quem.gerente), a.id, { lojaId: a.lojaId })))[1]).toBe('NAO_MANDADA');
      const parada = await t.texto(quem.gerente, await t.nova(quem.gerente, 'documento', await t.documento(CONTA, { tipo: 'treinamento' })), {
        nome: 'Os 10%', passos: ['No balcão a taxa fica desmarcada'], pergunta: 'E no balcão?', certa: 'A taxa fica desmarcada', erradas: ['Cobra os 10%', 'Cobra a metade'], passoCerto: 0,
      });
      await q(`update documento_controlado set estado = 'rascunho' where tenant_id = $1`, [T]);
      expect((await recusou(t.mandar(quem.gerente, parada, [duda])))[1]).toBe('PROCEDIMENTO_SUMIU');
    });

    // ─── Só dentro do turno ──────────────────────────────────────────────────────────

    it('chega cinco minutos depois de o turno começar e some quando ele acaba', async () => {
      const a = await t.noAr(quem.gerente, 'guia', await montagem(), [nina]);
      for (const [hora, vê] of [['15:59', 0], ['16:00', 0], ['16:04', 0], ['16:05', 1], ['22:59', 1], ['23:00', 0]] as const) {
        jest.setSystemTime(as(hora));
        expect([hora, (await t.dela(nina)).length]).toEqual([hora, vê]);
      }
      expect((await recusou(t.responder(nina, a.id, AULA.certa)))[1]).toBe('FORA_DO_TURNO');
      expect(await t.quemFez(a.id)).toEqual([]);
    });

    it('o turno que passa da meia-noite continua sendo o de ontem', async () => {
      await banco.naEscala(beto, banco.centro, HOJE, '19:00', '02:00');
      await t.noAr(quem.gerente, 'guia', await montagem(), [beto]);
      for (const [quando, vê] of [[as('01:30', AMANHA), 1], [as('02:00', AMANHA), 0], [as('16:05', AMANHA), 1]] as const) {
        jest.setSystemTime(quando);
        expect((await t.dela(beto)).length).toBe(vê);
      }
    });

    it('de folga, de férias, afastado, com a falta anotada ou com o fato dito na Escala: não chega, e ninguém é avisado do motivo', async () => {
      const casos: Record<string, () => Promise<unknown>> = {
        folga: () => banco.novo('dia_especial', { tenant_id: T, data: HOJE, tipo: 'folga', nome: 'Folga', colaborador_id: duda }),
        férias: () => banco.novo('dia_especial', { tenant_id: T, data: '2027-01-10', data_fim: '2027-01-30', tipo: 'ferias', nome: 'Férias', colaborador_id: duda }),
        afastamento: () => banco.novo('ponto_afastamento', { tenant_id: T, colaborador_id: duda, primeiro_dia: '2027-01-18', dias: 3 }),
        falta: () => q(`update escala_alocacao set presenca = 'falta' where colaborador_id = $1`, [duda]),
        fato: () => banco.novo('escala_regra_loja', { tenant_id: T, unidade_id: banco.centro.id, tipo: 'fato', params: JSON.stringify({ colaboradorId: duda, oQue: 'afastamento', de: '2027-01-18', ate: null }) }),
      };
      const a = await t.noAr(quem.gerente, 'guia', await montagem(), [duda]);
      for (const [nome, fazer] of Object.entries(casos)) {
        expect((await t.dela(duda)).length).toBe(1);
        await fazer();
        if (nome === 'fato') await q(`update escala_regra_loja set params = params || '{"de":"2027-01-19"}'::jsonb where tenant_id = $1`, [T]);
        expect([nome, await t.dela(duda)]).toEqual([nome, []]);
        const g = await t.gaveta(quem.gerente, a.id);
        expect([nome, chega(g).Duda]).toEqual([nome, 'Quando entrar na escala']);
        expect(JSON.stringify([g, await t.aba(quem.gerente)])).not.toMatch(/folga|férias|ferias|afasta|falta de|faltou|atestado/i);
        for (const x of ['dia_especial', 'ponto_afastamento', 'escala_regra_loja']) await q(`delete from ${x} where tenant_id = $1`, [T]);
        await q(`update escala_alocacao set presenca = 'prevista' where colaborador_id = $1`, [duda]);
      }
    });

    it('duas por semana: a terceira espera a semana que vem, e a que alguém lembrou passa à frente', async () => {
      for (const [dia, hora] of [[AMANHA, '10:00'], ['2027-01-21', '10:00'], ['2027-01-25', '10:00']] as const) await banco.naEscala(duda, banco.centro, dia, hora, '18:00');
      const [um, dois, tres] = [await montagem(), await montagem({ titulo: 'Montagem do simples' }), await montagem({ titulo: 'Montagem do duplo' })];
      const aulas: any[] = [];
      for (const [i, g] of [um, dois, tres].entries()) {
        jest.setSystemTime(as(`10:4${i}`));
        aulas.push(await t.noAr(quem.gerente, 'guia', g, [duda]));
      }
      const quando = async () => Promise.all(aulas.map(async (a) => chega(await t.gaveta(quem.gerente, a.id)).Duda));
      expect(await quando()).toEqual(['Neste turno, desde as 10:05', 'Neste turno, desde as 10:05', 'Segunda, 25/01, às 10:05'].map((x, i) => (i === 1 ? 'Neste turno, desde as 10:05' : x)));
      expect((await t.dela(duda)).map((x) => x.id)).toEqual([aulas[0].id, aulas[1].id]);
      jest.setSystemTime(as('10:50'));
      const lembrar = () => t.porta.lembrar(quem.gerente, onde(quem.gerente), aulas[2].id, { lojaId: banco.centro.id });
      expect((await lembrar()).quem).toEqual([expect.objectContaining({ nome: 'Duda', lembrada: true, quando: 'Neste turno, desde as 10:05' })]);
      expect((await t.dela(duda)).map((x) => x.id)).toEqual([aulas[2].id, aulas[0].id]);
      await lembrar(); // hoje já foi: não anota outra vez
      expect((await t.naTrilha()).filter((x) => x.acao === 'treino_aula_lembrada').length).toBe(1);
      await t.responder(duda, aulas[2].id, AULA.certa);
      await t.responder(duda, aulas[0].id, AULA.certa);
      expect(await t.dela(duda)).toEqual([]); // a semana dela já deu
      expect((await quando())[1]).toBe('Segunda, 25/01, às 10:05');
    });

    // ─── Quem errou não está em lugar nenhum ─────────────────────────────────────────────

    it('quem erra lê o passo certo e tenta de novo, e o erro não fica gravado em tabela, trilha nem tela', async () => {
      const a = await t.noAr(quem.gerente, 'guia', await montagem(), [duda, nina]);
      const tudo = async (): Promise<string> => JSON.stringify([await q(`select * from treino_aula`), await q(`select * from treino_quem order by colaborador_id`), await t.naTrilha(), await t.aba(quem.gerente), await t.gaveta(quem.gerente, a.id)]);
      const era = await tudo();
      for (const errada of AULA.erradas) expect(await t.responder(duda, a.id, errada)).toMatchObject({ certa: false, frase: 'Quase. Vire a carne uma vez só. O queijo entra logo depois. Tente de novo.', aulas: [{ id: a.id }] });
      expect(await tudo()).toBe(era);
      expect((await recusou(t.responder(duda, a.id, 'Outra coisa')))[1]).toBe('MUDOU'); // o que não é uma das três não é erro dela
      expect(await tudo()).toBe(era);
      await t.responder(duda, a.id, AULA.certa);
      const depois = await tudo();
      expect(depois).not.toMatch(/tentativa[^s]|errou|errada"|certa":\s*false/);
      for (const errada of AULA.erradas) expect(JSON.stringify(await t.naTrilha())).not.toContain(errada);
      expect(await t.responder(duda, a.id, AULA.certa)).toMatchObject({ certa: true, frase: 'Esta você já fez. Bom turno!' }); // o segundo toque
      expect((await t.naTrilha()).filter((x) => x.acao === 'treino_aula_feita')).toEqual([{ acao: 'treino_aula_feita', detalhe: { aula: AULA.nome }, quem: duda }]);
    });

    it('as respostas chegam fora de ordem, sem dizer a certa, e cada um só abre a dele', async () => {
      const a = await t.noAr(quem.gerente, 'guia', await montagem(), [duda]);
      const [dela] = await t.dela(duda);
      expect(Object.keys(dela).sort()).toEqual(['id', 'loja', 'nome', 'opcoes', 'passos', 'pergunta']);
      expect((await t.dela(duda))[0].opcoes).toEqual(dela.opcoes); // a mesma ordem a cada vez que ela abre
      expect(await t.dela(caio)).toEqual([]);
      expect((await recusou(t.responder(caio, a.id, AULA.certa)))[1]).toBe('AULA_NAO_ENCONTRADA');
      expect((await recusou(async () => t.portaDela.responder(t.sessao(duda), { aulaId: a.id, resposta: AULA.certa, colaboradorId: caio })))[1]).toBe('CORPO_INVALIDO');
      // A sessão de outra empresa com o id dela, e a de quem saiu.
      expect((await t.portaDela.ver(t.sessao(duda, null, T2), {})).aulas).toEqual([]);
      await q(`update colaborador set deleted_at = clock_timestamp() where id = $1`, [duda]);
      expect(await t.dela(duda)).toEqual([]);
      expect(await t.quemFez(a.id)).toEqual([]);
    });

    // ─── Quem vê, e o que acontece junto ─────────────────────────────────────────────────

    it('cada gerente só vê a loja dele, a supervisora não grava, e quem não é da loja não recebe', async () => {
      const guia = await montagem();
      const a = await t.nova(quem.gerente, 'guia', guia);
      const outra = await naChapa('Olga', banco.norte);
      expect((await t.aba(quem.gerenteDoNorte)).aulas).toEqual([]);
      expect((await recusou(t.gaveta(quem.gerenteDoNorte, a.id)))[0]).toBe(404);
      expect((await recusou(t.gaveta(quem.gerenteDoNorte, a.id, banco.norte.id)))[1]).toBe('AULA_NAO_ENCONTRADA');
      expect((await recusou(t.texto({ ...quem.gerenteDoNorte }, { ...a, lojaId: banco.norte.id })))[1]).toBe('AULA_NAO_ENCONTRADA');
      const pronta = await t.texto(quem.gerente, a);
      expect((await recusou(t.mandar(quem.gerente, pronta, [outra])))[1]).toBe('PESSOA_FORA');
      expect((await recusou(t.mandar(quem.supervisora, pronta, [duda])))[0]).toBe(403);
      expect((await t.aba(quem.presidente)).aulas.map((x: any) => x.loja)).toEqual(['Loja Centro']);
      expect((await t.gaveta(quem.gerente, a.id)).equipe.map((p: any) => p.nome)).not.toContain('Olga');
    });

    it('tirar: para de chegar, o que cada um fez fica, e a versão velha não tira a de agora', async () => {
      const a = await t.noAr(quem.gerente, 'guia', await montagem(), [duda, nina]);
      await t.responder(duda, a.id, AULA.certa);
      const tirar = (versao: number) => t.porta.tirar(quem.gerente, onde(quem.gerente), a.id, { lojaId: a.lojaId, versao });
      expect((await recusou(tirar(a.versao - 1)))[1]).toBe('MUDOU_NO_MEIO');
      expect(await tirar(a.versao)).toEqual({ tirada: true });
      expect(await tirar(a.versao)).toEqual({ tirada: true });
      jest.setSystemTime(as('17:00'));
      expect([await t.dela(nina), (await t.aba(quem.gerente)).aulas]).toEqual([[], []]);
      expect(await t.quemFez(a.id)).toEqual(['Duda']);
      expect(await lerAulasDela(banco.db, T, duda)).toEqual([{ forte: '19/01/2027', texto: `Aula de 2 minutos: ${AULA.nome}.` }]);
      expect(await lerAulasDela(banco.db, T, nina)).toEqual([]);
    });

    it('duas ao mesmo tempo: uma aula só, um texto só, e a mesma mandada uma vez', async () => {
      const guia = await montagem();
      const novas = await banco.juntasNoSalao(() => t.nova(quem.gerente, 'guia', guia), () => t.nova(quem.presidente, 'guia', guia));
      expect(codigos(novas)).toEqual(['JA_TEM_AULA', 'feito']);
      const [{ id }] = await q(`select id::text as id from treino_aula where tenant_id = $1`, [T]);
      const a = await t.gaveta(quem.gerente, id);
      expect(codigos(await banco.juntasNoSalao(() => t.texto(quem.gerente, a), () => t.texto(quem.presidente, a, { nome: 'Montar os lanches da chapa' })))).toEqual(['MUDOU_NO_MEIO', 'feito']);
      const pronta = await t.gaveta(quem.gerente, id);
      expect(codigos(await banco.juntasNoSalao(() => t.mandar(quem.gerente, pronta, [duda]), () => t.mandar(quem.gerente, pronta, [duda])))).toEqual(['feito', 'feito']);
      expect((await t.naTrilha()).filter((x) => x.acao === 'treino_aula_mandada').length).toBe(1);
      expect(codigos(await banco.juntasNoSalao(() => t.responder(duda, id, AULA.certa), () => t.responder(duda, id, AULA.certa)))).toEqual(['feito', 'feito']);
      expect((await t.naTrilha()).filter((x) => x.acao === 'treino_aula_feita').length).toBe(1);
    });

    it('sem a trilha, nada fica gravado', async () => {
      const guia = await montagem();
      const semTrilha = t.semATrilha();
      const u = quem.gerente;
      await expect(semTrilha.porta.nova(u, onde(u), { lojaId: banco.centro.id, id: randomUUID(), origem: 'guia', procedimentoId: guia })).rejects.toThrow('de propósito');
      expect((await t.aba(u)).aulas).toEqual([]);
      const a = await t.texto(u, await t.nova(u, 'guia', guia));
      await expect(semTrilha.porta.mandar(u, onde(u), a.id, { lojaId: a.lojaId, versao: a.versao, marca: a.deOndeSaiu.marca, pessoas: [duda], novos: true })).rejects.toThrow('de propósito');
      expect([(await t.gaveta(u, a.id)).mandada, await t.dela(duda)]).toEqual([null, []]);
      await t.mandar(u, a, [duda]);
      await expect(semTrilha.portaDela.responder(t.sessao(duda), { aulaId: a.id, resposta: AULA.certa })).rejects.toThrow('de propósito');
      expect(await t.quemFez(a.id)).toEqual([]);
    });

    // ─── A IA escreve, e o gestor lê ─────────────────────────────────────────────────────

    describe('a aula escrita pela IA', () => {
      const pedir = (a: any, u = quem.gerente) => t.porta.escrever(u, onde(u), a.id, { lojaId: a.lojaId, versao: a.versao });
      const COM_INVENCAO = { ...AULA, passos: ['Pão na chapa a 180 graus, por 40 segundos', ...AULA.passos.slice(1)] };

      it('ela propõe do que está escrito, e nada chega a ninguém sem o gestor mandar', async () => {
        const a = await t.nova(quem.gerente, 'guia', await montagem());
        t.ia.respostas = [AULA];
        const escrita = await pedir(a);
        expect(escrita).toMatchObject({ situacao: 'pedir', texto: AULA, escritaPor: 'ia', escrevendo: false, mandada: null, sobrou: [] });
        expect(await t.dela(duda)).toEqual([]);
        // O pedido leva o procedimento como dado, e nenhum nome de pessoa nem da loja.
        const [p] = t.ia.pedidos;
        expect(p).toMatchObject({ recurso: 'treino_aula', unidadeId: banco.centro.id });
        expect(p.maxTokens).toBeGreaterThanOrEqual(1500);
        expect(p.messages[0].content).toContain(MONTAGEM.passos[1]);
        expect(JSON.stringify(p)).not.toMatch(/Duda|Nina|Beto|Caio|Gil|Paula|Loja Centro/);
      });

      it('o que ela inventa cai antes de o gestor ver: uma segunda tentativa, dizendo o que sobrou, e depois nada', async () => {
        const a = await t.nova(quem.gerente, 'guia', await montagem());
        t.ia.respostas = [COM_INVENCAO, AULA];
        expect((await pedir(a)).texto).toEqual(AULA);
        expect(t.ia.pedidos[1].messages[0].content).toMatch(/não diz: .*180/);

        const b = await t.nova(quem.gerente, 'guia', await montagem({ titulo: 'Outra montagem' }));
        t.ia.respostas = [COM_INVENCAO, COM_INVENCAO];
        expect(await recusou(pedir(b))).toEqual([502, 'IA_FORA', 'Não consegui tirar uma aula deste procedimento agora. Escreva você mesmo, ou tente de novo daqui a pouco.']);
        expect(await t.gaveta(quem.gerente, b.id)).toMatchObject({ texto: null, escrevendo: false });
      });

      it('texto cortado, recusa, resposta que não é aula, IA fora e empresa sem IA: a pessoa escreve', async () => {
        const a = await t.nova(quem.gerente, 'guia', await montagem());
        for (const r of [{ ...AULA, __cru: { parou: 'max_tokens' } }, { ...AULA, __cru: { recusou: true } }, 'Claro! Segue a aula.', { ...AULA, erradas: ['Só uma'] }, new Error('fora do ar')]) {
          t.ia.respostas = [r];
          expect((await recusou(pedir(a)))[1]).toBe('IA_FORA');
        }
        expect((await t.gaveta(quem.gerente, a.id)).texto).toBeNull();
        t.ia.acesso = false;
        expect(await recusou(pedir(a))).toEqual([503, 'IA_SEM_ACESSO', 'A empresa ainda não tem IA ligada. Escreva a aula você mesmo.']);
      });

      it('quem escreveu enquanto ela pensava fica com o texto dele; e o procedimento que mudou no meio não ganha a aula de antes', async () => {
        const guia = await montagem();
        const a = await t.nova(quem.gerente, 'guia', guia);
        t.ia.respostas = [AULA];
        t.ia.noMeio = async () => t.texto(quem.presidente, a, { nome: 'O que eu escrevi da montagem' });
        expect((await recusou(pedir(a)))[1]).toBe('ESCREVENDO');
        expect((await t.gaveta(quem.gerente, a.id)).nome).toBe('O que eu escrevi da montagem');
        const b = await t.nova(quem.gerente, 'guia', await montagem({ titulo: 'Outra montagem' }));
        t.ia.respostas = [AULA];
        t.ia.noMeio = async () => q(`update guia_passo set descricao = descricao || ' Sempre.' where tenant_id = $1`, [T]);
        expect((await recusou(pedir(b)))[1]).toBe('ESCREVENDO');
        expect((await t.gaveta(quem.gerente, b.id)).texto).toBeNull();
      });

      it('um pedido por vez, com teto por aula e por dia, contado antes de gastar', async () => {
        const a = await t.nova(quem.gerente, 'guia', await montagem());
        t.ia.respostas = [AULA, AULA];
        t.ia.noMeio = async () => {
          t.ia.noMeio = null;
          expect((await recusou(pedir(a)))[1]).toBe('ESCREVENDO'); // o segundo toque, com o primeiro no meio
        };
        await pedir(a);
        expect(t.ia.pedidos.length).toBe(1);
        await q(`update treino_aula set ia_tentativas = 8 where id = $1`, [a.id]);
        expect((await recusou(pedir(await t.gaveta(quem.gerente, a.id))))[1]).toBe('ESCREVENDO');
        await q(`update treino_aula set ia_tentativas = 20 where id = $1`, [a.id]);
        const b = await t.nova(quem.gerente, 'guia', await montagem({ titulo: 'Outra montagem' }));
        expect((await recusou(pedir(b)))[1]).toBe('ESCREVENDO');
        expect(t.ia.pedidos.length).toBe(1);
        jest.setSystemTime(as('10:00', AMANHA));
        await pedir(b); // no dia seguinte, a conta recomeça
        expect(t.ia.pedidos.length).toBe(2);
      });
    });

    // ─── O que o Regem propõe sozinho ─────────────────────────────────────────────────────

    describe('a volta que propõe', () => {
      const volta = () => t.rotina.proporTodas(T);
      /** Quem já trabalhava antes: o primeiro turno dela é de meses atrás. */
      const antiga = async (...pessoas: string[]) => {
        for (const p of pessoas) await banco.naEscala(p, banco.centro, '2026-10-05', '10:00', '18:00');
      };
      const taxaNoBalcao = async (quantas: number) => {
        const lanche = await banco.novo('produto', { tenant_id: T, nome: 'Lanche', tipo: 'produzido', preco_venda: 30 });
        for (let i = 0; i < quantas; i++) await banco.conta({ taxa: 10, linhas: [[lanche, 1, 30]] });
      };

      it('entrou gente nova na função: a aula do procedimento dela é proposta e escrita, e só chega depois de o gestor mandar', async () => {
        await antiga(duda, nina);
        const guia = await montagem();
        await t.documento(CONTA, { tipo: 'treinamento' }); // não é de função nenhuma: não é por ele que se sabe quem começa
        t.ia.respostas = [AULA];
        expect(await volta()).toEqual({ propostas: 1, entraram: 0, escritas: 1, falharam: 0 });
        const { aulas } = await t.aba(quem.gerente);
        expect(aulas).toMatchObject([{ situacao: 'pedir', nome: AULA.nome, porQue: 'Beto começa nesta função amanhã.', total: 1 }]);
        expect(await t.dela(duda)).toEqual([]);
        expect(await volta()).toEqual({ propostas: 0, entraram: 0, escritas: 0, falharam: 0 });
        // Tirada pelo gestor, ela não volta no mesmo mês.
        const a = await t.gaveta(quem.gerente, aulas[0].id);
        await t.porta.tirar(quem.gerente, onde(quem.gerente), a.id, { lojaId: a.lojaId, versao: a.versao });
        expect((await volta()).propostas).toBe(0);
        expect(guia).toBeTruthy();
      });

      it('quem entra depois passa a receber a que já está no ar, se o gestor deixou "quem entrar na função"', async () => {
        await antiga(duda, nina, beto);
        const a = await t.noAr(quem.gerente, 'guia', await montagem(), [duda]);
        const fechada = await t.noAr(quem.gerente, 'guia', await montagem({ titulo: 'Só desta turma' }), [duda], { novos: false });
        const rui = await naChapa('Rui');
        await banco.naEscala(rui, banco.centro, HOJE, '10:00', '18:00');
        expect(await volta()).toMatchObject({ propostas: 0, entraram: 1 });
        expect((await t.gaveta(quem.gerente, a.id)).quem.map((x: any) => x.nome)).toEqual(['Duda', 'Rui']);
        expect((await t.gaveta(quem.gerente, fechada.id)).quem.map((x: any) => x.nome)).toEqual(['Duda']);
        expect((await t.dela(rui)).map((x) => x.id)).toEqual([a.id]);
        expect((await volta()).entraram).toBe(0);
      });

      it('o mesmo erro cinco vezes no mês propõe a aula do procedimento que fala dele; com quatro, nada', async () => {
        await antiga(duda, nina, beto, caio);
        await banco.contar(quem.gerente, banco.centro);
        await t.documento(CONTA, { tipo: 'treinamento' });
        await taxaNoBalcao(4);
        expect((await volta()).propostas).toBe(0);
        await taxaNoBalcao(1);
        expect((await volta()).propostas).toBe(1);
        const [a] = (await t.aba(quem.gerente)).aulas;
        expect(a).toMatchObject({ porQue: 'A taxa saiu em 5 vendas de balcão nos 30 dias até 19/01.', procedimento: 'Fechamento da conta' });
        // Nem na proposta, nem na trilha: de quem foi o erro.
        expect(JSON.stringify([await t.gaveta(quem.gerente, a.id), await q(`select * from treino_aula where id = $1`, [a.id])])).not.toMatch(/comanda|operador|quem_errou/i);
      });

      it('sem procedimento que fale do erro, o Regem pede o procedimento e não inventa a aula', async () => {
        await antiga(duda, nina, beto, caio);
        await banco.contar(quem.gerente, banco.centro);
        await montagem();
        await taxaNoBalcao(5);
        for (let i = 0; i < 5; i++) await banco.novo('atendimento_chamado', { tenant_id: T, unidade_id: banco.centro.id, tipo: 'erro', detalhe: JSON.stringify({ classificacao: { motivo: 'faltou' } }), criado_em: '2027-01-15T22:00:00Z' });
        expect((await volta()).propostas).toBe(0);
        expect((await t.aba(quem.gerente)).semProcedimento.map((x: any) => [x.loja, x.erro, x.frase])).toEqual([
          ['Loja Centro', 'taxa_no_balcao', 'A taxa saiu em 5 vendas de balcão nos 30 dias até 19/01.'], ['Loja Centro', 'faltou_item', 'Faltou item em 5 pedidos nos 30 dias até 19/01.'],
        ]);
        expect(t.ia.pedidos).toEqual([]);
        await t.documento(SACOLA, { tipo: 'treinamento' });
        expect((await volta()).propostas).toBe(1);
        expect((await t.aba(quem.gerente)).semProcedimento.map((x: any) => x.erro)).toEqual(['taxa_no_balcao']);
      });

      it('no máximo três esperando o gestor, e a aula de outra empresa não é tocada', async () => {
        for (const x of ['A', 'B', 'C', 'D', 'E']) await montagem({ titulo: `Montagem ${x}` });
        t.ia.acesso = false;
        expect(await volta()).toMatchObject({ propostas: 3, escritas: 0 });
        expect((await volta()).propostas).toBe(0);
        expect((await q(`select count(*)::int as n from treino_aula where tenant_id <> $1`, [T]))[0].n).toBe(0);
      });

      it('a IA fora do ar deixa a proposta sem texto, tenta mais uma vez e para', async () => {
        await montagem();
        expect(await volta()).toMatchObject({ propostas: 1, escritas: 0, falharam: 0 });
        await volta();
        await volta();
        expect(t.ia.pedidos.length).toBe(2);
        expect((await t.aba(quem.gerente)).aulas).toMatchObject([{ nome: 'Aula sobre "Montagem dos lanches"', temTexto: false, escrevendo: false }]);
      });
    });

    // ─── Os ajustes e a limpeza ─────────────────────────────────────────────────────────

    it('os ajustes: só o presidente muda, por loja, só o que veio, e a versão velha volta com o de agora', async () => {
      const u = quem.presidente;
      const ler = (quemLe = u, lojaId?: string): Promise<any> => t.porta.lerAjustes(quemLe, onde(quemLe), lojaId ? { lojaId } : {});
      const mudar = (d: object, quemMuda = u): Promise<any> => t.porta.mudarAjustes(quemMuda, onde(quemMuda), { lojaId: banco.centro.id, versao: 0, ...d });
      expect(await ler(u, banco.centro.id)).toMatchObject({ porSemana: 2, porErro: 5, versao: 0, podeMudar: true, lojas: [{ nome: 'Loja Centro' }, { nome: 'Loja Norte' }] });
      expect(await mudar({ porSemana: 1 })).toMatchObject({ porSemana: 1, porErro: 5, versao: 1 });
      expect(await mudar({ porSemana: 1 })).toMatchObject({ versao: 1 }); // o mesmo toque
      const e: any = await mudar({ porErro: 3 }).catch((x) => x.getResponse());
      expect(e).toMatchObject({ code: 'MUDOU', details: { ajustes: { porSemana: 1, versao: 1 } } });
      expect(await mudar({ porErro: 3, versao: 1 })).toMatchObject({ porSemana: 1, porErro: 3, versao: 2 });
      expect((await recusou(mudar({ porErro: 8, versao: 2 }, quem.gerente)))[0]).toBe(403);
      expect((await recusou(async () => mudar({ porSemana: 4 })))[0]).toBe(400);
      expect(await ler(quem.gerente)).toMatchObject({ porSemana: 1, porErro: 3, podeMudar: false });
      expect((await t.naTrilha())[0]).toMatchObject({ acao: 'treino_ajustes', detalhe: { de: { porErro: 5 }, para: { porErro: 3 } } });
    });

    it('a limpeza: as aulas de quem saiu há mais de 5 anos vão embora, e as de quem trabalha ficam', async () => {
      const a = await t.noAr(quem.gerente, 'guia', await montagem(), [duda, caio]);
      await q(`update colaborador set desligamento_data = $2, status = 'inativo' where id = $1`, [caio, '2021-12-30']);
      expect(await t.rotina.tirarAulasAntigas(new Date('2026-12-30T12:00:00Z'), T)).toEqual({ pessoas: 0 });
      expect(await t.rotina.tirarAulasAntigas(new Date(), T)).toEqual({ pessoas: 1 });
      expect((await q(`select colaborador_id::text as id from treino_quem where aula_id = $1`, [a.id])).map((l) => l.id)).toEqual([duda]);
      expect(await t.rotina.tirarAulasAntigas(new Date(), T)).toEqual({ pessoas: 0 });
    });
  });
}
