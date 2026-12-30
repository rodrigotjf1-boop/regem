import { somarDias } from '../../common/data';
import { HOJE, recusaDe, type BancoDasAvaliacoes, type QuemMexe } from './banco-das-avaliacoes.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LISTA DAS TRÊS FONTES (RC1), contra o banco: o que o protótipo mostra com as 13 avaliações dele, quem vê cada uma e o que a gaveta diz.

export function provaDaLista(banco: BancoDasAvaliacoes): void {
  const { T2 } = banco;
  let quem: QuemMexe;

  describe('a lista', () => {
    beforeEach(async () => {
      quem = await banco.quemMexe();
    });

    it('com as avaliações do protótipo, a ordem, as situações, a faixa e o que pede a pessoa são os dele', async () => {
      const { ids, notas } = await banco.asDoDesenho();
      const apelido = new Map(Object.entries(ids).map(([a, id]) => [id, a]));
      const t = await banco.avaliacoes().tela(quem.presidente, null);
      expect(t.contagem).toEqual({ todas: 13, responder: 4, conferindo: 0, equipe: 3, respondida: 4, nao: 2 });
      expect(t.itens.map((x) => apelido.get(x.id))).toEqual(['i6', 'i2', 'i1', 'g1', 'r3', 'r2', 'r1', 'r4', 'r5', 'g2', 'i3', 'i5', 'i4']);
      for (const x of t.itens) {
        const n = notas.find((y) => y.id === apelido.get(x.id))!;
        expect([x.id, x.lugar, x.nota, x.texto ?? '', x.dia, x.hora, x.pedido ?? '', x.motivo, x.sit]).toEqual([ids[n.id], n.lugar, n.nota, n.txt, ...n.q, n.pedido, n.m, n.sit]);
      }
      expect(t.faixa).toMatchObject({ id: ids.i6, prazo: HOJE, vence: 'hoje', pronta: true });
      expect(t.pedem.map((x) => [apelido.get(x.id), x.chamada])).toEqual([
        ['i6', 'Responder à nota 1 do iFood'], ['i2', 'Responder à nota 3 do iFood'], ['i1', 'Responder à nota 2 do iFood'], ['g1', 'Responder à nota 1 do Google'],
      ]);
      expect(t.motivos).toMatchObject([{ motivo: 'murcha', loja: 'Loja Norte', notas: 3, titulo: 'Três clientes reclamaram da batata', texto: 'Loja Norte, nos últimos 7 dias. Os pedidos esperaram 22 minutos ou mais.' }]);
      expect(t.motivos[0].pedidos.map((p) => [p.pedido, p.espera])).toEqual([['1201', 27], ['4858', 22], ['1187', 24]]);
      expect([t.todasAsLojas, t.podePublicar, t.podeLigarGoogle]).toEqual([true, true, true]);
    });

    it('a média é de cada lugar, e o Google nunca entra em conta nenhuma', async () => {
      await banco.asDoDesenho();
      const t = await banco.avaliacoes().tela(quem.presidente, null);
      expect(t.medias).toEqual({ regem: { avaliacoes: 5, media: '3,4' }, ifood: { avaliacoes: 6, media: '3,0' } });
      expect(Object.keys(t.medias)).not.toContain('google');
      // Duas do iFood e uma do Google com a mesma queixa, na mesma loja: são duas, e não três.
      await banco.limpar();
      quem = await banco.quemMexe();
      for (const lugar of ['ifood', 'ifood', 'google'] as const) await banco.deFora(lugar, banco.centro, 2, 'Demorou demais.', ['2027-01-13', '20:00']);
      expect((await banco.avaliacoes().tela(quem.presidente, null)).motivos).toEqual([]);
      await banco.deFora('ifood', banco.centro, 2, 'Atrasou muito.', ['2027-01-13', '21:00']);
      expect((await banco.avaliacoes().tela(quem.presidente, null)).motivos).toMatchObject([{ motivo: 'atraso', notas: 3 }]);
    });

    it('os filtros e a busca, com a contagem de cada situação pelo que ficou', async () => {
      await banco.asDoDesenho();
      const s = banco.avaliacoes();
      const ver = async (f: any) => {
        const t = await s.tela(quem.presidente, null, f);
        return [t.total, t.contagem.todas, t.itens.length];
      };
      expect(await ver({ sit: 'responder' })).toEqual([4, 13, 4]);
      expect(await ver({ lugar: 'google' })).toEqual([2, 2, 2]);
      expect(await ver({ nota: 'baixa' })).toEqual([4, 4, 4]);
      expect(await ver({ nota: 'media' })).toEqual([6, 6, 6]);
      expect(await ver({ nota: 'alta' })).toEqual([3, 3, 3]);
      expect(await ver({ busca: '  BATATA ' })).toEqual([3, 3, 3]);
      expect(await ver({ busca: '4861' })).toEqual([1, 1, 1]);
      expect(await ver({ busca: 'nada disso' })).toEqual([0, 0, 0]);
      const curta = await s.tela(quem.presidente, null, { limite: 5 });
      expect([curta.total, curta.itens.length, curta.mais]).toEqual([13, 5, true]);
    });

    it('a do cardápio que ninguém pegou ainda é da equipe, e a de sem caso já teve o obrigado', async () => {
      const casoId = await banco.caso({ canal: 'whatsapp', status: 'resolvido' });
      const [fechada, sem] = [await banco.doCardapio(banco.centro, 2, 'Ruim.', ['2027-01-13', '12:00'], { casoId }), await banco.doCardapio(banco.centro, 5, null, ['2027-01-13', '13:00'])];
      const s = banco.avaliacoes();
      for (const id of [fechada, sem]) {
        const d = await s.detalhe(quem.presidente, null, id);
        expect([d.sit, d.topo.texto, d.letras, d.proposta]).toEqual(['respondida', 'O obrigado saiu na hora.', null, null]);
      }
    });
  });

  describe('quem vê', () => {
    beforeEach(async () => {
      quem = await banco.quemMexe();
    });

    it('o gerente só vê as da loja dele, e a de outra loja ou de outra empresa não existe para ele', async () => {
      const { ids } = await banco.asDoDesenho();
      const deFora = await banco.deFora('ifood', null, 1, 'De outra empresa.', ['2027-01-13', '20:00'], { t: T2 });
      const s = banco.avaliacoes();
      const t = await s.tela(quem.gerenteDoNorte, banco.norte.id);
      expect([t.contagem.todas, new Set(t.itens.map((x) => x.loja)).size, t.todasAsLojas, t.podeLigarGoogle]).toEqual([6, 1, false, false]);
      for (const id of [ids.i1, deFora]) await recusaDe(s.detalhe(quem.gerenteDoNorte, banco.norte.id, id), 'AVALIACAO_NAO_ENCONTRADA');
      await recusaDe(s.detalhe(quem.presidente, null, deFora), 'AVALIACAO_NAO_ENCONTRADA');
      expect((await s.tela(quem.presidente, banco.centro.id)).contagem.todas).toBe(7);
    });

    it('a avaliação que o iFood não disse de que loja é só aparece para o presidente, com todas as lojas', async () => {
      const id = await banco.deFora('ifood', null, 2, 'Veio frio.', ['2027-01-13', '20:00']);
      const s = banco.avaliacoes();
      expect((await s.tela(quem.presidente, null)).itens.map((x) => [x.id, x.loja])).toEqual([[id, null]]);
      expect((await s.tela(quem.presidente, banco.centro.id)).total).toBe(0);
      expect((await s.tela(quem.gerente, banco.centro.id)).total).toBe(0);
      await recusaDe(s.detalhe(quem.gerente, banco.centro.id, id), 'AVALIACAO_NAO_ENCONTRADA');
    });

    it('a de mais de 90 dias sai da tela, e a do Google, com 30', async () => {
      const dia = (n: number) => somarDias(HOJE, -n);
      const ficam = [await banco.deFora('ifood', banco.centro, 2, 'Dentro.', [dia(89), '12:00']), await banco.deFora('google', banco.centro, 2, 'Dentro.', [dia(29), '12:00'])];
      await banco.deFora('ifood', banco.centro, 2, 'Fora.', [dia(91), '12:00']);
      await banco.deFora('google', banco.centro, 2, 'Fora.', [dia(31), '12:00']);
      expect((await banco.avaliacoes().tela(quem.presidente, null)).itens.map((x) => x.id).sort()).toEqual(ficam.sort());
    });

    it('com a peça desligada, nada é lido nem gravado', async () => {
      const id = await banco.deFora('ifood', banco.centro, 2, 'Veio frio.', ['2027-01-13', '20:00']);
      const s = banco.avaliacoes();
      const antes = process.env.AVALIACOES_COM_RESPOSTA;
      delete process.env.AVALIACOES_COM_RESPOSTA;
      try {
        await recusaDe(s.tela(quem.presidente, null), 'AVALIACOES_INDISPONIVEL');
        await recusaDe(s.detalhe(quem.presidente, null, id), 'AVALIACOES_INDISPONIVEL');
        await recusaDe(s.naoResponder(quem.presidente, null, id, { versao: 1, motivo: 'deixar' }), 'AVALIACOES_INDISPONIVEL');
      } finally {
        process.env.AVALIACOES_COM_RESPOSTA = antes;
      }
      expect((await banco.linhaDe(id)).dispensada_em).toBeNull();
    });
  });

  describe('a gaveta', () => {
    beforeEach(async () => {
      quem = await banco.quemMexe();
    });

    it('diz o que se conferiu no pedido, com a hora de cada passo e o porquê', async () => {
      const { ids } = await banco.asDoDesenho();
      const s = banco.avaliacoes();
      const i2 = await s.detalhe(quem.presidente, null, ids.i2);
      expect(i2.fatos).toEqual([['19:20', 'O pedido entrou'], ['20:21', 'Ficou pronto'], ['20:43', 'Saiu, 22 minutos depois'], ['20:58', 'Foi entregue']]);
      expect([i2.porQue, i2.topo.titulo, i2.topo.texto]).toEqual(['Ficou 22 minutos pronto, esperando', 'Responda até 17/01', 'Vence em 3 dias. No iFood é uma resposta só.']);
      expect(i2.proposta).toMatchObject({ falta: null, texto: expect.stringMatching(/^Que bom que o lanche agradou/) });
      expect(i2.letras).toEqual({ min: 10, max: 300 });
      const i3 = await s.detalhe(quem.presidente, null, ids.i3);
      expect(i3.resposta).toEqual({ texto: 'Desculpe pelo talher que faltou. Obrigado por contar.', dia: '2027-01-12', por: 'Paula Presidente' });
      expect((await s.detalhe(quem.presidente, null, ids.i4)).por).toBe('Sem comentário, o iFood não abre a resposta.');
    });

    it('sem a hora de um passo, não diz o motivo', async () => {
      const pedidoId = await banco.pedido(banco.centro, '4870', { pronto: '20:10', entregue: '21:30' });
      const id = await banco.deFora('ifood', banco.centro, 2, 'Chegou frio.', ['2027-01-13', '22:00'], { pedido_id: pedidoId });
      const d = await banco.avaliacoes().detalhe(quem.presidente, null, id);
      expect([d.porQue, d.fatos.map((f) => f[1])]).toEqual(['', ['O pedido entrou', 'Ficou pronto', 'Foi entregue']]);
    });

    it('a do Google não diz qual foi o pedido nem quem é: só como estava a loja naquelas horas', async () => {
      await banco.pedido(banco.norte, '1', { entrou: '21:00', saiu: '21:50' });
      await banco.pedido(banco.norte, '2', { entrou: '21:10', saiu: '21:30' });
      await banco.pedido(banco.centro, '3', { entrou: '21:00', saiu: '22:30' });
      const id = await banco.deFora('google', banco.norte, 1, 'Esperei 50 minutos por um hambúrguer, ninguém avisou nada.', ['2027-01-13', '23:05']);
      const d = await banco.avaliacoes().detalhe(quem.presidente, null, id);
      expect(d.fatos).toEqual([['Pedido', 'O Google não diz qual foi'], ['Das 19:05 às 23:05', '1 de 2 pedidos levaram 40 minutos ou mais para sair']]);
      expect([d.pedido, d.loja, d.dia, d.prazo]).toEqual([null, 'Loja Norte', '2027-01-13', '']);
      expect(JSON.stringify(d)).not.toMatch(/Cliente de Teste/);
    });

    it('a que fala de quem passou mal, de menor com bebida ou dos próprios dados não ganha resposta pronta, e diz para onde ir antes', async () => {
      const s = banco.avaliacoes();
      for (const [texto, tipo, leva] of [
        ['Meu filho passou mal depois de comer, foi intoxicação.', 'saude', 'atendimento'], ['Meu filho de 15 anos foi buscar cerveja aí na loja.', 'menor', 'atendimento'],
        ['Quero que apaguem os meus dados pessoais do sistema.', 'dados', 'dados'],
      ]) {
        const id = await banco.deFora('google', banco.centro, 1, texto, ['2027-01-13', '20:00']);
        const d = await s.detalhe(quem.presidente, null, id);
        expect([d.delicada?.tipo, d.delicada?.leva, d.proposta]).toEqual([tipo, leva, { texto: null, falta: 'delicada' }]);
        if (tipo === 'saude') expect(d.delicada!.texto).toMatch(/não diga que foi nem que não foi a comida/);
      }
    });

    it('sem a chave da IA, a gaveta diz que a pessoa escreve', async () => {
      const id = await banco.deFora('ifood', banco.centro, 2, 'Veio frio.', ['2027-01-13', '20:00']);
      expect((await banco.avaliacoes({ ia: false }).detalhe(quem.presidente, null, id)).proposta).toEqual({ texto: null, falta: 'sem_ia' });
      expect((await banco.avaliacoes().detalhe(quem.presidente, null, id)).proposta).toEqual({ texto: null, falta: 'escrevendo' });
    });
  });

  describe('a resposta dada pela Central', () => {
    beforeEach(async () => {
      quem = await banco.quemMexe();
    });

    it('fecha a daqui na hora, com o texto e quem respondeu', async () => {
      const id = await banco.deFora('ifood', banco.centro, 2, 'Veio frio.', ['2027-01-13', '20:00'], { externo_id: 'av-da-central-1' });
      await banco.caso({ externo: 'avaliacao:av-da-central-1', status: 'resolvido', decisao: 'respondida', detalhe: { resposta: { texto: 'Desculpe pelo frio.', por: 'Sônia Supervisora', em: '2027-01-14T12:30:00Z' } } });
      const d = await banco.avaliacoes().detalhe(quem.presidente, null, id);
      expect([d.sit, d.resposta]).toEqual(['respondida', { texto: 'Desculpe pelo frio.', dia: HOJE, por: 'Sônia Supervisora' }]);
    });

    it('o caso fechado lá sem resposta conta como escolha da loja', async () => {
      const id = await banco.deFora('ifood', banco.centro, 2, 'Veio frio.', ['2027-01-13', '20:00'], { externo_id: 'av-da-central-2' });
      await banco.caso({ externo: 'avaliacao:av-da-central-2', status: 'resolvido', decisao: 'sem_resposta' });
      const d = await banco.avaliacoes().detalhe(quem.presidente, null, id);
      expect([d.sit, d.por]).toEqual(['nao', 'A loja escolheu não responder.']);
    });
  });

  describe('não responder', () => {
    beforeEach(async () => {
      quem = await banco.quemMexe();
    });

    it('grava o motivo, fecha o caso da Central e avisa a tela dela; o segundo toque não faz nada', async () => {
      const id = await banco.deFora('ifood', banco.centro, 1, 'Vocês são péssimos.', ['2027-01-13', '20:00'], { externo_id: 'av-xinga' });
      const caso = await banco.caso({ externo: 'avaliacao:av-xinga' });
      const avisos: any[] = [];
      const s = banco.avaliacoes({ avisos });
      const d = await s.naoResponder(quem.gerente, banco.centro.id, id, { versao: 1, motivo: 'xingamento' });
      expect([d.sit, d.por, d.versao]).toEqual(['nao', 'A loja escolheu não responder.', 2]);
      expect((await banco.q(`select status, decisao from atendimento_chamado where id = $1`, [caso]))[0]).toEqual({ status: 'resolvido', decisao: 'sem_resposta' });
      expect(avisos).toEqual([{ tenantId: banco.T, id: caso, motivo: 'avaliacao_sem_resposta' }]);
      expect(await banco.trilha('avaliacao_sem_resposta')).toMatchObject([{ detalhe: { lugar: 'ifood', nota: 1, motivo: 'xingamento' }, loja: banco.centro.id, quem: quem.gerente.colaboradorId }]);
      expect((await s.naoResponder(quem.gerente, banco.centro.id, id, { versao: 1, motivo: 'xingamento' })).versao).toBe(2);
      expect(await banco.trilha('avaliacao_sem_resposta')).toHaveLength(1);
    });

    it('com a avaliação mudada no meio, recusa e devolve como ela está agora', async () => {
      const id = await banco.deFora('ifood', banco.centro, 2, 'Veio frio.', ['2027-01-13', '20:00']);
      await banco.q(`update avaliacao_externa set texto = 'Veio frio e sem molho.', versao = 2 where id = $1`, [id]);
      const e = await recusaDe(banco.avaliacoes().naoResponder(quem.presidente, null, id, { versao: 1, motivo: 'deixar' }), 'AVALIACAO_MUDOU');
      expect(e.details.avaliacao).toMatchObject({ texto: 'Veio frio e sem molho.', versao: 2, sit: 'responder' });
    });

    it('a supervisão lê e não decide, e a já respondida não se dispensa', async () => {
      const [aberta, respondida] = [
        await banco.deFora('ifood', banco.centro, 2, 'Veio frio.', ['2027-01-13', '20:00']),
        await banco.deFora('ifood', banco.centro, 2, 'Veio frio.', ['2027-01-13', '20:00'], { no_lugar: 'respondida', resposta: 'Desculpe pelo frio.', respondida_em: '2027-01-14T12:00:00Z' }),
      ];
      const s = banco.avaliacoes();
      expect((await s.tela(quem.supervisora, banco.centro.id)).podePublicar).toBe(false);
      await recusaDe(s.naoResponder(quem.supervisora, banco.centro.id, aberta, { versao: 1, motivo: 'deixar' }), 'SO_LEITURA');
      await recusaDe(s.naoResponder(quem.presidente, null, respondida, { versao: 1, motivo: 'deixar' }), 'NAO_ESPERA_RESPOSTA');
    });
  });
}
