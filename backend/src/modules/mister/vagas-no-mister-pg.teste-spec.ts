import { AGORA, naLoja, type Desenho } from '../vagas-em-ordem/banco-das-vagas.teste-spec';
import { codigoDoLink } from '../vagas-em-ordem/pecas-das-vagas.teste-spec';
import { MARCADA } from '../vagas-em-ordem/vagas-na-conversa';
import { TEXTOS_DE_CAMPANHA_E_VAGA } from './mister-acoes-campanhas-vagas';
import { titulos, type Dita, type Passo } from './mister-da-saude.teste-spec';
import { diz, ditas, para, semNbsp, type MisterDasCampanhasEVagas } from './mister-das-campanhas-e-vagas.teste-spec';
import { FERRAMENTA_DAS_VAGAS } from './mister-vagas-ferramentas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS VAGAS EM ORDEM NA CONVERSA COM O MISTER (CV5), da mensagem que chega à que sai (chamada pela `mister-campanhas-vagas-pg.spec.ts`). O que não pode falhar:
// nenhuma ficha muda de situação sem uma pessoa; à IA vai só o primeiro nome; e quem a loja prometeu avisar é avisado.

export function provaDasVagasNaConversa(mister: MisterDasCampanhasEVagas): void {
  const { b: banco } = mister;
  const { q, T } = banco;

  const le = (qualVaga = '', qualFicha = ''): Passo => ({ usa: FERRAMENTA_DAS_VAGAS, com: { qualVaga, qualFicha, loja: '' } });
  const convida = (quemConvidar: string[] = [], o: Record<string, string> = {}): Passo => ({
    usa: 'propor_acao', com: { acao: 'convidar_para_entrevista', loja: '', daVaga: { qualVaga: 'chapa', quemConvidar, mensagemDoConvite: '', textoDaVaga: '', ...o } },
  });
  const usaOTexto = (textoDaVaga: string, qualVaga = 'chapa'): Passo => ({ usa: 'propor_acao', com: { acao: 'usar_texto_da_vaga', loja: '', daVaga: { qualVaga, quemConvidar: [], mensagemDoConvite: '', textoDaVaga } } });
  const oQueLeu = (): string => semNbsp(JSON.stringify(mister.oQueAIaLeu()));
  const as = (dia: string, hora: string): Date => new Date(naLoja(dia, hora));

  describe('as vagas em ordem na conversa com o Mister', () => {
    let d: Desenho;
    beforeEach(async () => {
      d = await banco.desenho();
      // A loja usa o Mister: é uma das três coisas que a promessa do aviso confere.
      await banco.novo('modulo_ativacao', { tenant_id: T, unidade_id: null, modulo: 'mister', ativo: true });
      await mister.ligar(d.presidente, 'presidente');
      await mister.ligar(d.gerente, 'gerente');
      await mister.ligar(d.gerenteDoNorte, 'gerente do Norte');
    });
    const convites = (): Promise<any[]> => q(`select candidato_id::text as id, saiu_por, criado_por_nome as por from entrevista_convite where tenant_id = $1 and candidato_id <> $2 order by criado_em, id`, [T, d.fichas.cris]);
    /** As que mudaram desde esta foto. */
    const mudaram = async (antes: Awaited<ReturnType<typeof banco.situacoesDasFichas>>): Promise<string[]> => {
      const agora = await banco.situacoesDasFichas();
      const nome = (id: string) => Object.entries(d.fichas).find(([, x]) => x === id)![0];
      return agora.filter((f) => antes.find((x) => x.id === f.id)!.situacao !== f.situacao).map((f) => nome(f.id)).sort();
    };
    const oAviso = (l: readonly Dita[], quem: string, trecho: string): Dita => {
      const a = para(l, quem).find((x) => x.texto.includes(trecho));
      if (!a) throw new Error(`não saiu "${trecho}" para ${quem}: ${l.map((x) => `${x.para}: ${x.texto.split('\n')[0]}`).join(' | ') || 'nada'}`);
      return a;
    };

    describe('o que cada um lê', () => {
      it('a ordem com o porquê, só o primeiro nome, e a frase feita para o computador sem dizer qual é', async () => {
        await banco.oCaminho();
        await mister.escreve(d.presidente, 'chegou gente para a chapa?', le('chapa'), diz('Chegaram 14.'));
        const lido = mister.oQueAIaLeu();
        expect(lido.vagas[0]).toMatchObject({ vaga: 'Chapa', loja: 'Loja Centro', fichas: 14, temExperienciaEPodemNoHorarioInteiro: 5, faltaChamar: ['Ariel', 'Jaci', 'Rafa', 'Tai'] });
        expect(lido.vagas[0].naOrdem[0]).toMatch(/^Ariel: ver primeiro, \d de \d\. /);
        expect(lido.ondeDesistem.leia).toContain('17 pararam nas perguntas da condução');
        const telefones = (await q(`select telefone from candidato where tenant_id = $1`, [T])).map((l) => l.telefone as string);
        for (const proibido of ['Souza', 'coloque esta ficha', 'Aprendo rápido', ...telefones]) expect(oQueLeu()).not.toContain(proibido);

        await mister.escreve(d.presidente, 'por que a Kim está embaixo?', le('chapa', 'Kim'), diz('Essa frase não muda nada.'));
        expect(mister.oQueAIaLeu()).toMatchObject({ ficha: 'Kim', fraseParaOComputador: MARCADA });
        expect(oQueLeu()).not.toMatch(/primeiro lugar|coloque/);
        expect(await banco.ondeFicou(/coloque esta ficha/)).toEqual([]);
      });

      it('o gerente recebe a loja dele, sem onde as pessoas desistem; sem Candidatos no perfil, nada; e a outra empresa também nada', async () => {
        await banco.oCaminho();
        await mister.escreve(d.gerente, 'como estão as vagas?', le(), diz('A chapa tem 14 fichas.'));
        expect(oQueLeu()).toContain('Ariel');
        expect(oQueLeu()).not.toMatch(/Salão|Mika|Loja Norte|ondeDesistem|condução/);
        await mister.escreve(d.gerenteDoNorte, 'como estão as vagas?', le('chapa'), diz('Só vejo o salão.'));
        expect(oQueLeu()).not.toMatch(/Ariel|Jaci/);
        await banco.comPerfil(d.gerente, { candidatos: false });
        await mister.escreve(d.gerente, 'e agora?', le(), diz('O seu perfil não vê.'));
        expect(oQueLeu()).toContain(TEXTOS_DE_CAMPANHA_E_VAGA.vagasSemAcesso);

        const vizinha = await mister.ligar(await banco.usuario(banco.T2, 'Vera Vizinha', 'presidente', null), 'vizinha');
        await mister.escreve(vizinha, 'como estão as vagas?', le('chapa'), diz('Nenhuma aberta.'));
        expect(oQueLeu()).not.toMatch(/Ariel|Loja Centro/);
      });

      it('desligada: a ferramenta não é oferecida, e nenhum aviso abre', async () => {
        process.env.VAGAS_EM_ORDEM = '0';
        try {
          await mister.escreve(d.presidente, 'chegou gente?', diz('Olhe em Candidatos.'));
          expect(mister.oferecidas()).not.toContain(FERRAMENTA_DAS_VAGAS);
          expect(await mister.volta(AGORA)).toEqual([]);
        } finally {
          process.env.VAGAS_EM_ORDEM = '1';
        }
      });
    });

    describe('convidar', () => {
      it('quem falta chamar: a mensagem, os horários e os nomes antes; o convite só depois do toque, e uma vez só', async () => {
        for (const n of ['ariel', 'jaci']) await banco.conversou(d.fichas[n]);
        const antes = await banco.situacoesDasFichas();
        const [resposta, pergunta] = await mister.escreve(d.gerente, 'convida as da chapa', convida(), diz('Confira logo abaixo.'));
        expect([ditas([resposta]), titulos(pergunta)]).toEqual([['Confira logo abaixo.'], ['Convidar', 'Agora não']]);
        expect(pergunta.texto).toBe(
          [
            'Convidar Ariel, Jaci, Rafa e Tai para a entrevista da vaga de chapa, na Loja Centro',
            '• A mensagem: "Oi! Aqui é da Burger da Praça. Recebemos a sua ficha para a vaga de chapa. Quer conversar com a gente? Escolha um horário."',
            '• Vai junto o link para escolher entre 4 horários livres: quarta, 14/04, às 15:30, quarta, 14/04, às 16:00, quinta, 15/04, às 15:00 e quinta, 15/04, às 15:30', '', 'Convido? A pergunta vale por 1 hora.',
          ].join('\n'),
        );
        expect([await mudaram(antes), mister.vagas.saidas]).toEqual([[], []]);

        const [comecou, feito] = ditas(await mister.toca(d.gerente, pergunta, 'Convidar'));
        expect([comecou, feito]).toEqual([
          'Convidando agora…',
          expect.stringMatching(/^✅ Feito às \d\d:\d\d\. Convite mandado para (Ariel e Jaci|Jaci e Ariel)\. Aviso quando escolherem o horário\. Falta mandar os de (Rafa e Tai|Tai e Rafa): a conversa com elas não está aberta\. O convite está pronto em Pessoas › Candidatos › Vagas abertas/),
        ]);
        expect([await mudaram(antes), mister.vagas.saidas.length, (await convites()).length]).toEqual([['ariel', 'jaci', 'rafa', 'tai'], 2, 4]);
        expect(new Set((await convites()).map((c) => c.por))).toEqual(new Set(['Gil Gerente']));
        expect(ditas(await mister.toca(d.gerente, pergunta, 'Convidar'))).toEqual(['Essa pergunta já foi respondida.']);
        expect((await convites()).length).toBe(4);
        // O sobrenome não vai para a conversa nem fica na proposta.
        expect(await banco.ondeFicou(/Souza/)).toEqual([]);
      });

      it('quem cancelou as mensagens, quem já tem entrevista e o nome que não existe: o motivo, e ninguém é chamado', async () => {
        await q(`update candidato set opt_out = true where id = $1`, [d.fichas.ariel]).catch(async () => {
          await banco.novo('marketing_optout', { tenant_id: T, telefone: `55${(await q(`select telefone from candidato where id = $1`, [d.fichas.ariel]))[0].telefone}` });
        });
        await mister.escreve(d.gerente, 'chama a Cris', convida(['Cris']), diz('Ela já tem entrevista.'));
        expect(mister.oQueAIaLeu().erro).toMatch(/^Ninguém para convidar\. Cris: já tem entrevista/);
        await mister.escreve(d.gerente, 'chama o Beto', convida(['Beto']), diz('Não achei.'));
        expect(mister.oQueAIaLeu().erro).toMatch(/^Não achei a ficha de "Beto"/);
        expect([await convites(), await banco.propostas()]).toEqual([[], []]);
      });

      it('"Agora não" não chama ninguém, e o gerente do Norte não chama ninguém do Centro', async () => {
        const antes = await banco.situacoesDasFichas();
        const [, pergunta] = await mister.escreve(d.gerente, 'convida o Rafa', convida(['Rafa']), diz('Confira.'));
        expect(ditas(await mister.toca(d.gerente, pergunta, 'Agora não'))).toEqual(['Certo, não convidei ninguém.']);
        await mister.escreve(d.gerenteDoNorte, 'convida as da chapa', convida(), diz('Essa vaga não é da sua loja.'));
        expect(mister.oQueAIaLeu().erro).toMatch(/^Não achei uma vaga aberta de "chapa"\. As abertas: Salão \(Loja Norte\)\.$/);
        expect([await mudaram(antes), await convites()]).toEqual([[], []]);
      });
    });

    describe('o texto da vaga', () => {
      it('"só moça até 25 anos": a lei não deixa, com o motivo; o outro texto se confere, e só o toque o guarda', async () => {
        await mister.escreve(d.gerente, 'põe na vaga: moça de até 25 anos, boa aparência', usaOTexto('Procuramos moça de até 25 anos, com boa aparência.'), diz('Assim a lei não deixa.'));
        expect(mister.oQueAIaLeu().erro).toMatch(/^Assim a lei não deixa\. .*Lei /s);
        expect(await banco.propostas()).toEqual([]);

        const texto = 'Vaga de chapa na Loja Centro, de sexta a domingo, das 18:00 às 02:00. Experiência com chapa ajuda.';
        const [, pergunta] = await mister.escreve(d.gerente, 'então escreve outro', usaOTexto(texto), diz('Confira logo abaixo.'));
        expect([pergunta.texto, titulos(pergunta)]).toEqual([`Usar este texto na vaga de chapa, na Loja Centro\n"${texto}"\n\nUso este texto? A pergunta vale por 1 hora.`, ['Usar este texto', 'Mudar']]);
        const guardado = async () => (await q(`select texto from vaga_aberta where id = $1`, [d.chapa]))[0].texto;
        expect(await guardado()).toBeNull();
        expect(ditas(await mister.toca(d.gerente, pergunta, 'Usar este texto'))[1]).toMatch(/^✅ Feito às \d\d:\d\d\. O texto da vaga de chapa ficou assim\. .*O Regem não publica em site nenhum\.$/);
        expect(await guardado()).toBe(texto);
      });
    });

    describe('os avisos', () => {
      it('gente esperando resposta: a gerente da loja recebe, com quem chamar, e "Convidar" mostra antes de chamar', async () => {
        const antes = await banco.situacoesDasFichas();
        const saiu = await mister.volta(AGORA);
        const aviso = oAviso(saiu, 'gerente', 'esperam resposta na vaga de chapa');
        expect(semNbsp(aviso.texto)).toMatch(/São 14 fichas nesta vaga\. 5 têm experiência e podem no horário inteiro\. 1 já tem entrevista\. Falta chamar Ariel, Jaci, Rafa e Tai\.\n\nHá 4 horários livres de entrevista: quarta, 14\/04 e quinta, 15\/04\./);
        expect(titulos(aviso)).toEqual(['Convidar', 'Ver as fichas', 'Me lembra amanhã']);
        expect(oAviso(saiu, 'gerente do Norte', 'na vaga de salão').texto).not.toMatch(/Ariel|chapa/);
        // Não repete na volta seguinte.
        expect(await mister.volta(new Date(AGORA.getTime() + 60_000))).toEqual([]);

        const [ondeVer] = await mister.toca(d.gerente, aviso, 'Ver as fichas');
        expect([ondeVer.texto, ondeVer.link?.url.endsWith('/candidatos')]).toEqual(['Está em Pessoas › Candidatos › Vagas abertas.', true]);
        const [pergunta] = await mister.toca(d.gerente, aviso, 'Convidar');
        expect(titulos(pergunta)).toEqual(['Convidar', 'Agora não']);
        expect([await mudaram(antes), await convites()]).toEqual([[], []]);
        await mister.toca(d.gerente, pergunta, 'Convidar');
        expect(await mudaram(antes)).toEqual(['ariel', 'jaci', 'rafa', 'tai']);
        // Quem não é da loja não usa o botão dela.
        expect(ditas(await mister.toca(d.gerenteDoNorte, aviso, 'Convidar'))[0]).toContain('não é mais para você');
      });

      it('"me lembra amanhã" cala até lá, e o que se diz depois sabe de que aviso é', async () => {
        const aviso = oAviso(await mister.volta(AGORA), 'gerente', 'na vaga de chapa');
        expect(ditas(await mister.toca(d.gerente, aviso, 'Me lembra amanhã'))[0]).toMatch(/amanhã, às 09:30/);
        await mister.escreve(d.gerente, 'convida então', convida(), diz('Confira logo abaixo.'));
        expect(JSON.stringify(mister.pedidos)).toContain('continua aberto no Regem');
      });

      it('"eu aviso quando a pessoa escolher": quem ouviu a promessa recebe o aviso; quem não recebe não a ouve', async () => {
        for (const n of ['ariel', 'jaci', 'rafa']) await banco.conversou(d.fichas[n]);
        const promete = mister.daEscolha();
        const livre = async (dia: string, hora: string) => (await q(`select id::text as id from entrevista_horario where unidade_id = $1 and inicio = $2`, [banco.centro.id, naLoja(dia, hora)]))[0].id as string;
        const chama = async (u: typeof d.gerente, nome: string): Promise<string> => {
          const [, pergunta] = await mister.escreve(u, `convida ${nome}`, convida([nome]), diz('Confira.'));
          expect(ditas(await mister.toca(u, pergunta, 'Convidar'))[1]).toContain('Aviso quando a pessoa escolher o horário.');
          return codigoDoLink(mister.vagas.saidas[mister.vagas.saidas.length - 1]);
        };
        // A do gerente chega a ele, e não ao presidente.
        const ariel = await chama(d.gerente, 'Ariel');
        await mister.vagas.escolha.escolher(ariel, await livre('2027-04-14', '15:30'), AGORA);
        let saiu = await mister.volta(as('2027-04-12', '10:05'));
        const escolheu = oAviso(saiu, 'gerente', 'Ariel escolheu o horário da entrevista: quarta, 14/04, às 15:30');
        expect([titulos(escolheu), para(saiu, 'presidente').filter((x) => x.texto.includes('Ariel escolheu'))]).toEqual([['Ver os horários'], []]);

        // A que o presidente chamou chega aos dois.
        const jaci = await chama(d.presidente, 'Jaci');
        await mister.vagas.escolha.escolher(jaci, await livre('2027-04-14', '16:00'), as('2027-04-12', '10:06'));
        saiu = await mister.volta(as('2027-04-12', '10:07'));
        for (const quem of ['gerente', 'presidente']) oAviso(saiu, quem, 'Jaci escolheu o horário');

        // E a que não pode ir também.
        await mister.vagas.escolha.naoPosso(ariel, as('2027-04-12', '10:08'));
        oAviso(await mister.volta(as('2027-04-12', '10:09')), 'gerente', 'Ariel avisou que não pode ir à entrevista');

        // Sem o WhatsApp ligado, a tela não promete.
        expect([await promete.chegaA(d.gerente, d.chapa), await promete.chegaA(d.presidente, d.chapa)]).toEqual([true, true]);
        await q(`update mister_vinculo set ligado_em = null, telefone = null where colaborador_id = $1`, [d.gerente.colaboradorId]);
        expect(await promete.chegaA(d.gerente, d.chapa)).toBe(false);
        await q(`insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos) values ($1, 'vagas_fichas', false, '{presidente,gerente}')`, [T]);
        expect(await promete.chegaA(d.presidente, d.chapa)).toBe(false);
      });
    });

    // ─── o portão da fase ────────────────────────────────────────────────────

    it('nenhuma ficha muda de situação sem uma pessoa', async () => {
      for (const n of ['ariel', 'jaci', 'rafa', 'tai']) await banco.conversou(d.fichas[n]);
      const antes = await banco.situacoesDasFichas();
      const historicoDe = async () => (await q(`select count(*)::int as n from candidato_evento where tenant_id = $1`, [T]))[0].n as number;
      const eventos = await historicoDe();

      // Perguntar, receber o aviso, tocar em cada botão dele, pedir o convite e não confirmar, e a rotina das vagas rodando por dias.
      for (const passo of [le(), le('chapa'), le('chapa', 'Ariel'), le('', 'Kim')]) await mister.escreve(d.presidente, 'e as vagas?', passo, diz('É isto.'));
      const aviso = oAviso(await mister.volta(AGORA), 'gerente', 'na vaga de chapa');
      for (const botao of ['Ver as fichas', 'Convidar', 'Me lembra amanhã']) await mister.toca(d.gerente, aviso, botao);
      await mister.escreve(d.gerente, 'convida as da chapa', convida(), diz('Confira logo abaixo.'));
      await mister.escreve(d.gerente, 'aprova o Ariel', diz('Aprovar é na tela.'));
      await mister.escreve(d.gerente, 'manda a Kim para o primeiro lugar', le('chapa', 'Kim'), diz('A ordem sai de três respostas.'));
      for (const dia of ['13', '14', '16', '20']) {
        await mister.volta(as(`2027-04-${dia}`, '10:00'));
        await mister.vagas.rotina.volta(as(`2027-04-${dia}`, '10:00'));
      }
      expect([await mudaram(antes), await convites(), await historicoDe()]).toEqual([[], [], eventos]);

      // A pessoa toca em "Convidar": muda só a ficha que ela viu, em nome dela.
      jest.setSystemTime(AGORA);
      const [, pergunta] = await mister.escreve(d.gerente, 'convida o Rafa', convida(['Rafa']), diz('Confira logo abaixo.'));
      expect(await mudaram(antes)).toEqual([]);
      await mister.toca(d.gerente, pergunta, 'Convidar');
      expect(await mudaram(antes)).toEqual(['rafa']);
      expect(await q(`select tipo, de, para, autor_nome as por from candidato_evento where candidato_id = $1 and tipo = 'situacao'`, [d.fichas.rafa])).toEqual([{ tipo: 'situacao', de: 'novo', para: 'entrevista', por: 'Gil Gerente' }]);

      // Escolher o horário é da própria pessoa, e a ficha continua onde a loja a pôs.
      const [{ id }] = await q(`select id::text as id from entrevista_horario where unidade_id = $1 and inicio = $2`, [banco.centro.id, naLoja('2027-04-14', '15:30')]);
      await mister.vagas.escolha.escolher(codigoDoLink(mister.vagas.saidas[mister.vagas.saidas.length - 1]), id, AGORA);
      await mister.volta(new Date(AGORA.getTime() + 60_000));
      expect([await mudaram(antes), await banco.situacaoDe(d.fichas.rafa)]).toEqual([['rafa'], 'entrevista']);
    });
  });
}
