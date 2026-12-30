import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { registrarAvaliacao } from '../integracoes/ifood/ifood-avaliacao';
import { PIN_ERRADOS_NO_DIA } from '../mister/mister-pin-falado';
import { TENTATIVAS_DO_PIN } from './avaliacao-pin.service';
import { AGORA, recusaDe, type BancoDasAvaliacoes, type QuemMexe } from './banco-das-avaliacoes.teste-spec';
import { RECUSA } from './google/google-de-mentira.teste-spec';
import { barreira, Pecas } from './pecas-da-resposta.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PUBLICAR A RESPOSTA (RC2), contra o banco: o texto conferido, o PIN de aprovação, uma resposta só e o que acontece com o que cada lugar diz.

const PIN = '482913';
const TEXTO = 'Sentimos muito pela demora. Esperamos você de novo em breve.';
const ONTEM: [string, string] = ['2027-01-13', '21:00'];

export function provaDaResposta(banco: BancoDasAvaliacoes): void {
  const { T, T2 } = banco;
  let quem: QuemMexe;
  let p: Pecas;
  let log: string[];

  const doIfood = (o: Record<string, unknown> = {}, texto: string | null = 'Demorou demais.', nota = 2) => banco.deFora('ifood', banco.centro, nota, texto, ONTEM, o as any);
  const publicar = (id: string, o: Partial<{ u: AuthUser; pedido: string; versao: number; texto: string; pin: string}> = {}) => {
    const { u = quem.presidente, ...d } = o;
    return p.resposta.publicar(u, u.unidadeId ?? null, id, { pedido: randomUUID(), versao: 1, texto: TEXTO, pin: PIN, ...d });
  };
  const errosDoPin = async (u: AuthUser): Promise<number> => Number((await banco.q(`select erros from avaliacao_pin where colaborador_id = $1`, [u.colaboradorId]))[0]?.erros ?? 0);

  describe('publicar a resposta', () => {
    beforeEach(async () => {
      quem = await banco.quemMexe();
      p = new Pecas(banco);
      await banco.ifoodLigado();
      await banco.comPin(quem.presidente, PIN);
      log = [];
      for (const nivel of ['warn', 'error', 'log'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation((m: any) => void log.push(String(m)));
    });
    afterEach(() => {
      jest.restoreAllMocks();
      delete process.env.GOOGLE_AVALIACOES;
      expect(log.join('\n')).not.toMatch(/Sentimos muito|Demorou demais|482913|renovacao-de-mentira|acesso-de-uma-hora/);
    });

    it('no iFood: sai pelo caso da Central, vira respondida com a confirmação dele e deixa a trilha sem o texto', async () => {
      const id = await doIfood({ externo_id: 'av-1' });
      await registrarAvaliacao(banco.db, () => undefined, { tenantId: T, unidadeId: banco.centro.id }, {
        id: 'av-1', nota: 2, comentario: 'Demorou demais.', cliente: 'Cliente de Teste', criadaEm: '2027-01-14T00:00:00Z', status: 'NOT_REPLIED', respondida: false, pedidoExterno: null,
        pedidoNumero: null, perguntas: [],
      });
      const d = await publicar(id);
      expect(d).toMatchObject({ sit: 'respondida', resposta: { texto: TEXTO, dia: '2027-01-14', por: 'Paula Presidente' }, envio: null, proposta: null, versao: 3 });
      expect(p.ifood.pedidos).toEqual([{ caminho: expect.stringMatching(/\/reviews\/av-1\/answers$/), metodo: 'POST', corpo: { text: TEXTO } }]);
      const [caso] = await banco.q(`select status, decisao, detalhe -> 'resposta' ->> 'texto' as texto, detalhe -> 'resposta' ->> 'por' as por from atendimento_chamado where externo_id = 'avaliacao:av-1' and tenant_id = $1`, [T]);
      expect(caso).toEqual({ status: 'resolvido', decisao: 'respondida', texto: TEXTO, por: 'Paula Presidente' });
      expect(p.avisos).toMatchObject([{ motivo: 'respondeu_avaliacao' }]);
      const [t] = await banco.trilha('avaliacao_publicada', quem.presidente);
      expect(t).toMatchObject({ detalhe: { lugar: 'ifood', nota: 2, letras: Array.from(TEXTO).length }, loja: banco.centro.id });
      expect(JSON.stringify(t)).not.toContain('Sentimos');
      expect((await p.avaliacoes.tela(quem.presidente, null)).contagem).toMatchObject({ responder: 0, respondida: 1 });
    });

    it('sem o caso na Central, ele nasce na hora, com a avaliação dentro', async () => {
      const id = await doIfood({ externo_id: 'av-sem-caso' }, 'Demorou demais.', 1);
      expect((await publicar(id)).sit).toBe('respondida');
      const casos = await banco.q(`select status, tipo, detalhe -> 'avaliacao' ->> 'nota' as nota from atendimento_chamado where externo_id = 'avaliacao:av-sem-caso' and tenant_id = $1`, [T]);
      expect(casos).toEqual([{ status: 'resolvido', tipo: 'avaliacao', nota: '1' }]);
    });

    it('no Google: a que ele aprova é respondida, a que ele ainda confere fica conferindo, e a recusada volta com o texto', async () => {
      const id = await p.doGoogle(banco.centro, 1, 'Fui num sábado e demorou.', ONTEM);
      expect(await publicar(id)).toMatchObject({ sit: 'respondida', resposta: { texto: TEXTO } });
      expect(p.google.pedidosA('/reply').map((x) => [x.metodo, JSON.parse(x.corpo)])).toEqual([['PUT', { comment: TEXTO }]]);

      p.google.estadoDaResposta = 'PENDING';
      const espera = await p.doGoogle(banco.centro, 2, 'Demorou.', ONTEM);
      expect(await publicar(espera)).toMatchObject({ sit: 'conferindo', envio: { situacao: 'conferindo', texto: TEXTO }, topo: { titulo: 'Esperando o Google confirmar' } });

      p.google.estadoDaResposta = 'REJECTED';
      const recusada = await p.doGoogle(banco.centro, 2, 'Demorou.', ONTEM);
      expect(await publicar(recusada)).toMatchObject({ sit: 'responder', naoSaiu: true, envio: { situacao: 'recusada', diz: expect.stringMatching(/regras dele/) }, proposta: { texto: TEXTO } });
      expect((await p.avaliacoes.tela(quem.presidente, null)).contagem).toMatchObject({ respondida: 1, conferindo: 1, responder: 1 });
    });

    it.each([
      [{ status: 500 }, 'recusada', 'fora'], [{ status: 429 }, 'recusada', 'fora'], ['sem token' as const, 'recusada', 'fora'], [{ status: 400, corpo: { message: 'x' } }, 'recusada', 'texto'],
      [{ status: 401 }, 'recusada', 'acesso'], [{ status: 403 }, 'recusada', 'acesso'], [{ status: 404 }, 'recusada', 'fechada'], [{ status: 409 }, 'recusada', 'fechada'], [{ status: 422 }, 'recusada', 'fechada'],
      ['cai' as const, 'conferindo', null], [{ status: 504 }, 'conferindo', null], [{ status: 408 }, 'conferindo', null],
    ])('o iFood diz %j: nunca vira respondida, o texto fica guardado e a tela diz por quê', async (diz, situacao, motivo) => {
      p.ifood.diz = diz;
      const id = await doIfood();
      const d = await publicar(id);
      expect([d.sit, d.envio?.situacao, d.envio?.texto, !!d.envio?.diz]).toEqual([situacao === 'recusada' ? 'responder' : 'conferindo', situacao, TEXTO, true]);
      expect(await banco.linhaDe(id)).toMatchObject({ no_lugar: 'aberta', resposta: null, envio_motivo: motivo, envio_texto: TEXTO });
      const [t] = await banco.trilha(situacao === 'recusada' ? 'avaliacao_nao_saiu' : 'avaliacao_mandada', quem.presidente);
      expect(t.detalhe).toMatchObject({ lugar: 'ifood', ...(motivo ? { motivo } : {}) });
    });

    it('cada recusa do Google, e o caminho que cai', async () => {
      const diz = async (com: any) => {
        p.google.recusar = { parte: '/reply', com };
        const id = await p.doGoogle(banco.centro, 2, 'Demorou.', ONTEM);
        const d = await publicar(id);
        return [d.sit, (await banco.linhaDe(id)).envio_motivo];
      };
      expect(await diz(RECUSA.texto)).toEqual(['responder', 'texto']);
      expect(await diz(RECUSA.semPermissao)).toEqual(['responder', 'acesso']);
      expect(await diz(RECUSA.sumiu)).toEqual(['responder', 'fechada']);
      expect(await diz(RECUSA.fora)).toEqual(['responder', 'fora']);
      expect(await diz('cai')).toEqual(['conferindo', null]);
      expect(await diz(RECUSA.cotaZero)).toEqual(['responder', 'acesso']);
    });

    it('a que não saiu publica de novo, com outro toque; a que ainda se confere não manda duas vezes', async () => {
      p.ifood.diz = { status: 500 };
      const id = await doIfood();
      const falhou = await publicar(id);
      p.ifood.diz = { status: 201 };
      const outro = 'Sentimos muito pela espera, de verdade.';
      expect(await publicar(id, { versao: falhou.versao, texto: outro })).toMatchObject({ sit: 'respondida', resposta: { texto: outro } });

      p.ifood.diz = 'cai';
      const espera = await doIfood();
      const { versao } = await publicar(espera);
      p.ifood.diz = { status: 201 };
      const e = await recusaDe(publicar(espera, { versao }), 'NAO_ESPERA_RESPOSTA');
      expect(e.details.avaliacao.sit).toBe('conferindo');
      expect(p.ifood.pedidos).toHaveLength(3);
    });

    describe('uma resposta só', () => {
      it('o mesmo toque de novo devolve o que o primeiro fez, sem mandar outra vez nem pedir o PIN', async () => {
        const id = await doIfood();
        const pedido = randomUUID();
        const d = await publicar(id, { pedido });
        expect(await publicar(id, { pedido, pin: '000000' })).toEqual(d);
        expect([p.ifood.pedidos.length, await errosDoPin(quem.presidente)]).toEqual([1, 0]);
        await recusaDe(publicar(id, { pedido, texto: 'Outro texto, bem diferente.' }), 'PEDIDO_USADO');
        await recusaDe(publicar(await doIfood(), { pedido }), 'PEDIDO_USADO');
        expect(p.ifood.pedidos).toHaveLength(1);
      });

      it('duas pessoas ao mesmo tempo: uma publica, e a outra fica sabendo', async () => {
        const id = await doIfood();
        await banco.comPin(quem.gerente, PIN);
        const juntos = barreira(2);
        const conferir = p.pin.conferir.bind(p.pin);
        jest.spyOn(p.pin, 'conferir').mockImplementation(async (...a) => {
          await conferir(...a);
          await juntos();
        });
        const r = await Promise.allSettled([publicar(id), publicar(id, { u: quem.gerente, texto: 'Pedimos desculpas pela demora.' })]);
        expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
        const recusa = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
        expect(recusa.reason.getResponse()).toMatchObject({ code: 'AVALIACAO_MUDOU' });
        expect(p.ifood.pedidos).toHaveLength(1);
      });

      it('o mesmo toque duas vezes ao mesmo tempo manda uma vez, e os dois ouvem a mesma coisa', async () => {
        const id = await doIfood();
        const pedido = randomUUID();
        const juntos = barreira(2);
        const conferir = p.pin.conferir.bind(p.pin);
        jest.spyOn(p.pin, 'conferir').mockImplementation(async (...a) => {
          await conferir(...a);
          await juntos();
        });
        const dois = await Promise.all([publicar(id, { pedido }), publicar(id, { pedido })]);
        for (const d of dois) expect(['conferindo', 'respondida']).toContain(d.sit);
        expect(p.ifood.pedidos).toHaveLength(1);
        expect((await banco.linhaDe(id)).no_lugar).toBe('respondida');
      });

      it('a versão que a pessoa leu: mudou no meio, nada sai, e a recusa traz como está agora', async () => {
        const id = await doIfood();
        await banco.q(`update avaliacao_externa set texto = 'Agora ficou bom.', nota = 4, versao = versao + 1 where id = $1`, [id]);
        const e = await recusaDe(publicar(id), 'AVALIACAO_MUDOU');
        expect(e.details.avaliacao).toMatchObject({ texto: 'Agora ficou bom.', nota: 4, versao: 2 });
        expect([p.ifood.pedidos.length, await errosDoPin(quem.presidente)]).toEqual([0, 0]);
      });

      it('a leitura do iFood que vê a resposta antes de ela voltar vale, e nada é gravado por cima', async () => {
        const id = await doIfood();
        p.ifood.noMeio = () =>
          banco.q(`update avaliacao_externa set no_lugar = 'respondida', resposta = 'A que o iFood mostra.', respondida_em = now(), envio_situacao = null, versao = versao + 1 where id = $1`, [id]);
        expect(await publicar(id)).toMatchObject({ sit: 'respondida', resposta: { texto: 'A que o iFood mostra.' } });
      });
    });

    describe('o PIN de aprovação', () => {
      it('errado conta a tentativa e não publica; na quinta, para até amanhã', async () => {
        const id = await doIfood();
        const e = await recusaDe(publicar(id, { pin: '111111' }), 'PIN_ERRADO');
        expect(e).toMatchObject({ message: 'PIN incorreto. Restam 4 tentativas.', details: { restam: TENTATIVAS_DO_PIN - 1 } });
        for (let i = 2; i < TENTATIVAS_DO_PIN; i++) await recusaDe(publicar(id, { pin: '111111' }), 'PIN_ERRADO');
        await recusaDe(publicar(id, { pin: '111111' }), 'PIN_BLOQUEADO');
        await recusaDe(publicar(id), 'PIN_BLOQUEADO');
        expect([p.ifood.pedidos.length, (await banco.linhaDe(id)).versao]).toEqual([0, 1]);
        expect((await banco.trilha('avaliacao_pin_errado', quem.presidente)).length).toBe(TENTATIVAS_DO_PIN);
        // No dia seguinte, com o PIN certo.
        await banco.q(`update avaliacao_pin set erros_em = now() - interval '25 hours' where colaborador_id = $1`, [quem.presidente.colaboradorId]);
        expect((await publicar(id)).sit).toBe('respondida');
      });

      it('cinco tentativas ao mesmo tempo não viram seis', async () => {
        const id = await doIfood();
        const r = await Promise.allSettled(Array.from({ length: 9 }, () => publicar(id, { pin: '111111' })));
        const codes = r.map((x) => (x as PromiseRejectedResult).reason.getResponse().code);
        expect(codes.filter((c) => c === 'PIN_ERRADO')).toHaveLength(TENTATIVAS_DO_PIN - 1);
        expect(await errosDoPin(quem.presidente)).toBe(TENTATIVAS_DO_PIN);
      });

      it('certo zera só a tentativa dele; no formato errado, sem PIN criado ou o de outra pessoa não passa', async () => {
        const id = await doIfood();
        await recusaDe(publicar(id, { pin: '12' }), 'PIN_FORMATO');
        await recusaDe(publicar(id, { u: quem.gerente }), 'SEM_PIN');
        expect([await errosDoPin(quem.presidente), await errosDoPin(quem.gerente)]).toEqual([0, 0]);
        await banco.comPin(quem.gerente, '775533');
        await recusaDe(publicar(id, { u: quem.gerente }), 'PIN_ERRADO');
        expect((await publicar(id, { u: quem.gerente, pin: '775533' })).resposta?.por).toBe('Gil Gerente');
      });

      it('o PIN do dia a dia, o do ponto e do balcão, não serve', async () => {
        const id = await doIfood();
        const { hash } = await import('bcryptjs');
        await banco.q(`update colaborador set pin_hash = $2 where id = $1`, [quem.gerente.colaboradorId, await hash('4321', 4)]);
        await recusaDe(publicar(id, { u: quem.gerente, pin: '4321' }), 'PIN_FORMATO');
        expect(p.ifood.pedidos).toHaveLength(0);
      });

      it('os errados em outros lugares do Regem somam no dia, e os daqui também', async () => {
        // A trava olha as últimas 24 horas do relógio do BANCO, e o do teste está parado no dia do desenho: a trilha daqui sai com a hora de
        // verdade. Com a do desenho, este teste deixaria de passar um dia depois dele (ERR-2070).
        const registrar = AuditoriaService.prototype.registrar;
        jest.spyOn(AuditoriaService.prototype, 'registrar').mockImplementation(async function (this: AuditoriaService, e) {
          jest.setSystemTime(jest.getRealSystemTime());
          try {
            return await registrar.call(this, e);
          } finally {
            jest.setSystemTime(AGORA);
          }
        });
        const errou = (acao: string) =>
          banco.auditoria().registrar({ tenantId: T, atorId: quem.gerente.colaboradorId, atorPerfil: 'gerente', tipo: 'teste', acao, detalhe: {} });
        await banco.comPin(quem.gerente, PIN);
        const id = await doIfood();
        await recusaDe(publicar(id, { u: quem.gerente, pin: '111111' }), 'PIN_ERRADO');
        for (let i = 2; i < PIN_ERRADOS_NO_DIA; i++) await errou('mister_proposta_pin_errado');
        await recusaDe(publicar(id, { u: quem.gerente, pin: '111111' }), 'PIN_ERRADO');
        await recusaDe(publicar(id, { u: quem.gerente }), 'PIN_TRAVADO');
        expect(p.ifood.pedidos).toHaveLength(0);
      });

      it('a página diz que PIN digitar, com a frase secreta da pessoa', async () => {
        expect(await p.pin.pagina(quem.presidente)).toMatchObject({ frase: 'Lua cheia no quintal' });
        await recusaDe(p.pin.pagina(quem.supervisora), 'SO_LEITURA');
      });
    });

    describe('o texto', () => {
      it.each([
        ['Fale com a gente: 21 99999-0000.', 'contato'], ['Veja em exemplo.com.br/desculpas o que fizemos.', 'contato'], ['Escreva para atendimento@exemplo.com, por favor.', 'contato'],
        ['Volte e ganhe um desconto no próximo.', 'oferta'], ['Vamos devolver os R$ 40 do pedido.', 'valor'], ['Oi, Marina! Sentimos muito mesmo.', 'nome'], ['Sinto', 'curta'], ['a'.repeat(301), 'comprida'],
      ])('"%s" não vai ao ar: diz o que tirar, sem gastar o PIN', async (texto, motivo) => {
        const id = await doIfood();
        const e = await recusaDe(publicar(id, { texto, pin: '111111' }), 'TEXTO_RECUSADO');
        expect([e.details.motivo, e.message]).toEqual([motivo, (await p.resposta.conferir(quem.presidente, null, id, texto)).diz]);
        expect([p.ifood.pedidos.length, await errosDoPin(quem.presidente), (await banco.linhaDe(id)).versao]).toEqual([0, 0, 1]);
      });

      it('o nome do cliente do pedido e o de quem trabalha na loja não aparecem; o da loja pode', async () => {
        const pedidoId = await banco.pedido(banco.centro, '4870', { cliente: 'Berenice Teste' });
        const id = await doIfood({ pedido_id: pedidoId });
        const diz = async (texto: string) => (await p.resposta.conferir(quem.gerente, banco.centro.id, id, texto)) as any;
        expect((await diz('Sentimos muito, Berenice, de verdade.')).motivo).toBe('nome');
        expect((await diz('A Sônia vai cuidar disso com carinho.')).motivo).toBe('nome');
        expect(await diz('A equipe da Loja Centro sente muito.')).toMatchObject({ ok: true, diz: '36 de 300 letras' });
      });

      it('de quem passou mal, a resposta não diz que foi nem que não foi a comida', async () => {
        const id = await doIfood({}, 'Passei mal depois de comer, fui parar no hospital.', 1);
        expect((await p.avaliacoes.detalhe(quem.presidente, null, id))).toMatchObject({ delicada: { tipo: 'saude', leva: 'atendimento' }, proposta: { texto: null, falta: 'delicada' } });
        for (const texto of ['Sentimos muito, mas não foi a comida.', 'Sentimos muito, a carne estava estragada.']) await recusaDe(publicar(id, { texto }), 'TEXTO_RECUSADO');
        expect((await publicar(id, { texto: 'Sentimos muito. Queremos entender o que aconteceu, na loja.' })).sit).toBe('respondida');
      });
    });

    describe('quem', () => {
      it('o gerente publica só da loja dele; outra empresa não vê; a supervisão só lê', async () => {
        const id = await doIfood();
        for (const u of [quem.gerente, quem.gerenteDoNorte]) await banco.comPin(u, PIN);
        await recusaDe(publicar(id, { u: quem.gerenteDoNorte }), 'AVALIACAO_NAO_ENCONTRADA');
        const outraLoja = await banco.novo('unidade', { tenant_id: T2, nome: 'Loja da outra empresa' });
        const deFora = await banco.usuario(T2, 'Outra Presidente', 'presidente', null);
        await banco.comPin(deFora, PIN);
        await recusaDe(publicar(id, { u: deFora }), 'AVALIACAO_NAO_ENCONTRADA');
        await banco.q(`delete from unidade where id = $1`, [outraLoja]);
        await recusaDe(publicar(id, { u: quem.supervisora }), 'SO_LEITURA');
        await recusaDe(p.resposta.conferir(quem.supervisora, banco.centro.id, id, TEXTO), 'SO_LEITURA');
        expect(p.ifood.pedidos).toHaveLength(0);
        expect((await publicar(id, { u: quem.gerente })).sit).toBe('respondida');
      });

      it('a do cardápio, a respondida e a deixada sem resposta não se publicam', async () => {
        const doRegem = await banco.doCardapio(banco.centro, 2, 'Veio frio.', ONTEM);
        const respondida = await doIfood({ no_lugar: 'respondida', resposta: 'Obrigado!', respondida_em: '2027-01-13T12:00:00Z' });
        const deixada = await doIfood({ dispensada_em: '2027-01-13T12:00:00Z', dispensada_motivo: 'deixar' });
        for (const id of [doRegem, respondida, deixada]) {
          const { versao } = await p.avaliacoes.detalhe(quem.presidente, null, id);
          await recusaDe(publicar(id, { versao }), 'NAO_ESPERA_RESPOSTA');
        }
        await recusaDe(p.resposta.conferir(quem.presidente, null, doRegem, TEXTO), 'NAO_ESPERA_RESPOSTA');
        expect(p.ifood.pedidos).toHaveLength(0);
      });
    });
  });

  describe('a Central de Atendimento', () => {
    const COM_TELEFONE = 'Sentimos muito. Ligue para 21 99999-0000.';
    let caso: string;
    let id: string;
    beforeEach(async () => {
      quem = await banco.quemMexe();
      p = new Pecas(banco);
      await banco.ifoodLigado();
      id = await doIfood({ externo_id: 'av-da-central' });
      caso = await banco.caso({ externo: 'avaliacao:av-da-central', detalhe: { avaliacao: { id: 'av-da-central', nota: 2, comentario: 'Demorou demais.' } } });
    });

    it('com a peça ligada, a resposta dada por lá passa pela mesma conferência, e a lista já a mostra', async () => {
      await recusaDe(p.central.responder(quem.gerente, caso, { texto: COM_TELEFONE }), 'TEXTO_RECUSADO');
      expect(p.ifood.pedidos).toHaveLength(0);
      await p.central.responder(quem.gerente, caso, { texto: TEXTO });
      expect(p.ifood.pedidos).toMatchObject([{ corpo: { text: TEXTO } }]);
      expect(await p.avaliacoes.detalhe(quem.presidente, null, id)).toMatchObject({ sit: 'respondida', resposta: { texto: TEXTO, por: 'Gil Gerente' } });
    });

    it('desligada, a Central fica como sempre foi', async () => {
      delete process.env.AVALIACOES_COM_RESPOSTA;
      try {
        await p.central.responder(quem.gerente, caso, { texto: COM_TELEFONE });
        expect(p.ifood.pedidos).toMatchObject([{ corpo: { text: COM_TELEFONE } }]);
      } finally {
        process.env.AVALIACOES_COM_RESPOSTA = '1';
      }
    });
  });
}
