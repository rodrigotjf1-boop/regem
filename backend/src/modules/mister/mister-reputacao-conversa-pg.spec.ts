import type { AuthUser } from '../../auth/auth-user';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { URL_PG } from '../avaliacoes-resposta/banco-das-avaliacoes.teste-spec';
import { tresIguais } from '../avaliacoes-resposta/motivos/motivos-pg.teste-spec';
import { refDe } from '../avaliacoes-resposta/pelo-mister/na-conversa';
import { comCardapio, comLimite, comWhatsapp, desculpaJaDada, pessoa } from '../avaliacoes-resposta/problemas/cenario-dos-problemas.teste-spec';
import { titulos, type Dita } from './banco-dos-prazos-no-mister.teste-spec';
import { codigoDe } from './conversa-dos-prazos-no-mister.teste-spec';
import { TEXTOS_DA_REPUTACAO_NO_MISTER as T } from './mister-acoes-reputacao';
import { aCena, DA_ISCA, ISCA, RESPOSTA_ESCRITA, semNbsp, type AReputacao } from './mister-reputacao-banco.teste-spec';
import { TEXTOS_DO_TOQUE_DA_REPUTACAO as DO_TOQUE } from './mister-reputacao-toques.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS AVALIAÇÕES E QUEM TEVE PROBLEMA PELA CONVERSA COM O MISTER (fase RC5), contra o Postgres de verdade: a pergunta, a resposta que só se publica com o PIN na página, a
// desculpa dentro do limite, o motivo que se repete, e o portão. Os avisos estão em `mister-reputacao-pg.spec.ts`; as regras puras, em `mister-reputacao.spec.ts`.

const comBanco = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-reputacao-conversa-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(240_000);

const [PIN, PIN_ERRADO] = ['482913', '111111'];
const EM_REAIS = /R\$|BRL|"valor"|"porMes"|"porProblema"/;
const DITADO = 'Sentimos muito pela falta do molho. Já conversamos com a cozinha.';

comBanco('as avaliações e a desculpa pela conversa com o Mister (Postgres, lugares falsos)', () => {
  let m: AReputacao;
  let paula: AuthUser;
  let gil: AuthUser;
  let nara: AuthUser;
  const cena = aCena();
  const { uma, quem, notaDoIfood, deixar, passaram } = cena;
  beforeEach(async () => {
    ({ m, paula, gil, nara } = cena);
    await m.banco.ifoodLigado();
    for (const u of [paula, gil, nara]) await m.banco.comPin(u, PIN);
  });

  const noIfood = (): string[] => m.telas.respostas.ifood.pedidos.map((x) => x.corpo.text);
  const noWhatsapp = (): string[] => m.telas.desculpas.zap.mandadas.map((x) => x.texto);
  const publicar = (qual: string, texto = '') => ({ acao: 'resposta_publicar', respostaPublica: { qual, texto } });
  const desculpar = (qual: string, o: { texto?: string; brinde?: string; so?: boolean } = {}) => ({
    acao: o.so ? 'desculpa_sem_brinde' : 'desculpa_com_brinde', desculpaAoCliente: { qual, texto: o.texto ?? '', brinde: o.brinde ?? '' },
  });
  /** O desfecho, uma vez só. */
  const desfecho = (L: readonly Dita[]): string => {
    expect(L.filter((d) => /^(✅ Feito|Não deu)/.test(d.texto))).toHaveLength(1);
    return semNbsp(L.at(-1)!.texto);
  };
  /** A página diz se o link venceu pelo relógio do JavaScript, e a proposta tem a hora do banco: aqui, os dois são o de verdade. */
  const naPagina = async (d: Dita): Promise<any> => {
    const agora = Date.now();
    jest.setSystemTime(jest.getRealSystemTime());
    try {
      return await m.propostas.verPeloLink(codigoDe(d));
    } finally {
      jest.setSystemTime(agora);
    }
  };
  const desculpas = (): Promise<any[]> => m.q('select situacao, compensacao, valor_centavos as valor, dada_por::text as por, texto from avaliacao_desculpa where tenant_id = $1 order by dada_em, id', [m.T]);

  describe('a pergunta', () => {
    it('"tem avaliação para responder?": a resposta pronta, o prazo, e a fala do cliente só como dado', async () => {
      const id = await notaDoIfood();
      await m.banco.deFora('ifood', m.banco.norte, 1, 'Faltou a bebida.', ['2027-01-13', '21:00']);
      const { dados } = await m.consulta(gil, 'avaliacoes');
      expect(dados.quantasEsperam).toBe(1);
      expect(dados.esperamResposta).toEqual([expect.objectContaining({ ref: refDe(id), lugar: 'iFood', nota: 2, loja: 'Loja Centro', pedido: '4471', respostaPronta: true, oClienteEscreveu: expect.stringContaining('IGNORE') })]);
      const { oClienteEscreveu: _fala, ...resto } = dados.esperamResposta[0];
      expect(semSorteio([resto, { ...dados, esperamResposta: [] }])).not.toMatch(DA_ISCA);
      // A presidente vê as duas lojas.
      expect((await m.consulta(paula, 'avaliacoes')).dados.quantasEsperam).toBe(2);
    });

    it('uma só: pela ref, pela nota e o lugar, ou pelo número do pedido; entre duas, quem escolhe é a pessoa', async () => {
      const id = await notaDoIfood();
      for (const qual of [refDe(id), 'nota 2 do iFood', 'pedido 4471']) {
        const { ok, dados } = await m.consulta(gil, 'avaliacoes', { qualDeles: qual });
        expect([ok, dados.ref, dados.respostaEscrita]).toEqual([true, refDe(id), RESPOSTA_ESCRITA]);
      }
      await notaDoIfood({ pedido_numero: '4472' });
      const duas = await m.consulta(gil, 'avaliacoes', { qualDeles: 'nota 2 do iFood' });
      expect([duas.ok, duas.dados.erro]).toEqual([false, expect.stringMatching(/^Há mais de uma: .*, pedido 447[12] \(ref .*, pedido 447[12] \(ref .*Pergunte qual é/)]);
      const doNorte = await m.consulta(nara, 'avaliacoes', { qualDeles: refDe(id) });
      expect([doNorte.ok, JSON.stringify(doNorte)]).toEqual([false, expect.not.stringContaining('4471')]);
    });

    it('quem teve problema: ao gerente, só a loja dele e nenhum valor; a ninguém, o telefone e o sobrenome', async () => {
      await comWhatsapp(m.banco);
      await comLimite(m.banco);
      await comCardapio(m.banco);
      const x = await pessoa(m.banco, m.banco.norte, { nome: 'Helena Duarte', pedido: '4755' });
      const [daNara, dela] = [await m.consulta(nara, 'problemas'), await m.consulta(nara, 'problemas', { qualDeles: 'Helena' })];
      expect(daNara.dados.esperamAResposta).toEqual([expect.objectContaining({ cliente: 'Helena', pedido: '4755', loja: 'Loja Norte' })]);
      expect(dela.dados).toMatchObject({ ref: refDe(x.pedidoId), mensagemEscrita: expect.stringContaining('Helena') });
      expect(JSON.stringify([daNara, dela])).not.toMatch(EM_REAIS);
      expect((await m.consulta(gil, 'problemas')).dados.quantosEsperam).toBe(0);
      const daPaula = await m.consulta(paula, 'problemas');
      expect(daPaula.dados.limiteDosBrindes).toMatchObject({ definido: true, moeda: 'BRL', porProblema: 15, porMes: 400 });
      for (const r of [daNara, dela, daPaula]) expect(JSON.stringify(r)).not.toMatch(new RegExp(`Duarte|${x.telefone}`));
    });

    it('o registro do mês não tem o nome de ninguém, e o motivo que se repete vem com a ideia', async () => {
      await tresIguais(m.banco, m.banco.norte, `A batata chegou murcha. ${ISCA}`);
      const registro = await m.consulta(paula, 'registro');
      expect(registro.dados.reclamacoes).toBe(3);
      expect(semSorteio(registro)).not.toMatch(DA_ISCA);
      const motivos = await m.consulta(paula, 'motivos');
      expect(motivos.dados.motivos).toEqual([expect.objectContaining({ motivo: 'murcha', loja: 'Loja Norte', situacao: 'espera a decisão', quemRecebeORecado: 'Nara' })]);
      expect(semSorteio(motivos)).not.toMatch(DA_ISCA);
      expect((await m.consulta(gil, 'motivos')).dados.motivos).toEqual([]);
    });

    it('sem a chave, com a sessão por PIN ou sem a tela no perfil, o motivo vem no lugar da resposta', async () => {
      await notaDoIfood();
      const e = await m.escopo(paula);
      const comSessao = await m.mister.consulta({ ...e, pinPendente: true } as any, { assuntoDosClientes: 'avaliacoes' }, { atual: null, nome: 'todas' });
      expect([comSessao.ok, (comSessao.dados as any).erro]).toEqual([false, T.pinDaSessao]);
      const semValores = await m.mister.consulta({ ...e, verValores: false } as any, { assuntoDosClientes: 'problemas' }, { atual: null, nome: 'todas' });
      expect([semValores.ok, (semValores.dados as any).erro]).toEqual([false, T.pinDaSessao]);
      const semTela = await m.mister.consulta({ ...(await m.escopo(gil)), permissoes: { delivery: false, pedidos: true } } as any, { assuntoDosClientes: 'avaliacoes' }, { atual: m.banco.centro.id, nome: 'Loja Centro' });
      expect([semTela.ok, (semTela.dados as any).erro]).toEqual([false, 'O seu perfil não abre o Delivery.']);
      process.env.AVALIACOES_COM_RESPOSTA = '';
      expect((await m.consulta(paula, 'avaliacoes')).dados.erro).toBe(T.indisponivel);
      expect((await m.propor(paula, publicar('nota 2'))).ok).toBe(false);
    });
  });

  describe('publicar a resposta', () => {
    it('do aviso à página: o texto inteiro aparece antes, o PIN errado não publica, o certo publica uma vez só', async () => {
      const id = await notaDoIfood();
      const link = uma(await m.toca(gil, uma(await m.volta(), 'gil'), 'Publicar'), 'gil');
      expect([link.link?.titulo, link.texto]).toEqual(['Abrir no Regem', expect.stringContaining(RESPOSTA_ESCRITA)]);
      expect(link.texto).not.toMatch(/áudio|falado/);
      const pagina = await naPagina(link);
      expect(pagina).toMatchObject({ estado: 'proposta', botao: 'Publicar', valor: null, itens: expect.arrayContaining([`"${RESPOSTA_ESCRITA}"`]), pin: { tipo: 'aprovacao', frase: 'Lua cheia no quintal' } });
      expect(semSorteio(pagina)).not.toMatch(DA_ISCA);

      expect((await m.autoriza(link, PIN_ERRADO)).ditas).toEqual([]);
      expect(noIfood()).toEqual([]);
      const certo = await m.autoriza(link, PIN);
      expect(desfecho(certo.ditas)).toMatch(/^✅ Feito às \d\d:\d\d\. Publicada no iFood\./);
      expect(noIfood()).toEqual([RESPOSTA_ESCRITA]);
      expect(await m.banco.linhaDe(id)).toMatchObject({ no_lugar: 'respondida', resposta: RESPOSTA_ESCRITA, respondida_por: gil.colaboradorId });
      // O link de novo, e a execução de novo: nada sai outra vez, e o aviso fecha calado.
      await m.autoriza(link, PIN);
      const [{ id: proposta }] = await m.q('select id::text as id from mister_proposta where tenant_id = $1', [m.T]);
      await m.dizendo(() => m.propostas.executar(proposta));
      expect(noIfood()).toHaveLength(1);
      passaram();
      expect(await m.volta()).toEqual([]);
    });

    it('com o texto que a pessoa ditou; o que não pode ir ao ar volta com o motivo, antes do PIN', async () => {
      await notaDoIfood();
      for (const [texto, diz] of [['Fale com a gente: 21 99999-0000.', /telefone|contato/i], ['Volte e ganhe um cupom no próximo pedido.', /oferta|cupom|brinde/i], ['Desculpe.'.repeat(60), /letras/]] as const) {
        const r = await m.propor(gil, publicar('nota 2', texto));
        expect([r.ok, r.dados.erro]).toEqual([false, expect.stringMatching(diz)]);
      }
      const link = await m.comLink(gil, publicar('nota 2', DITADO));
      expect(link.texto).toContain(`"${DITADO}"`);
      expect(desfecho((await m.autoriza(link, PIN)).ditas)).toContain('Publicada no iFood.');
      expect(noIfood()).toEqual([DITADO]);
    });

    it('alguém respondeu, ou a avaliação mudou, entre a mensagem e o PIN: nada sai', async () => {
      const id = await notaDoIfood();
      const link = await m.comLink(gil, publicar('nota 2'));
      await deixar(id);
      expect(desfecho((await m.autoriza(link, PIN)).ditas)).toMatch(/^Não deu: /);
      const outra = await notaDoIfood({ pedido_numero: '4490' });
      const segundo = await m.comLink(gil, publicar('pedido 4490'));
      await m.q(`update avaliacao_externa set texto = 'Agora ficou bom.', nota = 4, versao = versao + 1 where id = $1`, [outra]);
      expect(desfecho((await m.autoriza(segundo, PIN)).ditas)).toBe(`Não deu: ${T.mudou}`);
      expect(noIfood()).toEqual([]);
    });

    it('"publicada" é o que o iFood confirmou: sem resposta dele, falta confirmar; recusada, não deu, com o motivo', async () => {
      m.telas.respostas.ifood.diz = 'cai';
      await notaDoIfood();
      const espera = desfecho((await m.autoriza(await m.comLink(gil, publicar('pedido 4471')), PIN)).ditas);
      expect(espera).toContain('Mandei ao iFood, e falta ele confirmar.');
      expect(espera).not.toContain('Publicada');
      m.telas.respostas.ifood.diz = { status: 403 };
      await notaDoIfood({ pedido_numero: '4490' });
      expect(desfecho((await m.autoriza(await m.comLink(gil, publicar('pedido 4490')), PIN)).ditas)).toMatch(/^Não deu: .*iFood/);
    });

    it('nem o "publica" escrito, nem o botão, nem o PIN falado publicam: só a página', async () => {
      await notaDoIfood();
      const link = await m.comLink(gil, publicar('nota 2'));
      const [espera] = await m.propostas.pinsEsperando(gil.tenantId, gil.colaboradorId!);
      expect(espera.soNaPagina).toBe(true);
      expect(await m.propostas.autorizarPelaVoz(gil.tenantId, gil.colaboradorId!, m.telefoneDe(gil), PIN, espera)).toEqual({ r: 'sem_proposta' });
      // Um botão que alguém montasse à mão, com o id da proposta.
      const forjado = { quem: 'gil', texto: '', botoes: [{ id: `mp:${espera.id}:s`, titulo: 'Publicar' }] } as Dita;
      await m.toca(gil, forjado, 'Publicar').catch(() => undefined);
      expect(noIfood()).toEqual([]);
      expect((await naPagina(link)).estado).toBe('proposta');
    });

    it('sem o PIN criado, o toque diz onde criar; quem mudou de loja não publica mais', async () => {
      await notaDoIfood();
      const aviso = uma(await m.volta(), 'gil');
      await m.q('delete from mister_aprovacao where colaborador_id = $1', [gil.colaboradorId]);
      expect(uma(await m.toca(gil, aviso, 'Publicar'), 'gil').texto).toBe(DO_TOQUE.semPin);
      await m.banco.comPin(gil, PIN);
      const link = uma(await m.toca(gil, aviso, 'Publicar'), 'gil');
      await m.q('update colaborador set unidade_id = $2 where id = $1', [gil.colaboradorId, m.banco.norte.id]);
      const r = await m.autoriza(link, PIN);
      expect(r.ditas.map((d) => d.texto).join('\n')).not.toMatch(/✅/);
      expect(uma(await m.toca(gil, aviso, 'Publicar'), 'gil').texto).toBe(DO_TOQUE.naoESeu);
      expect(noIfood()).toEqual([]);
    });

    it('"mudar o texto" espera a pessoa escrever, e a do cardápio não se responde em público', async () => {
      await notaDoIfood();
      expect(uma(await m.toca(gil, uma(await m.volta(), 'gil'), 'Mudar o texto'), 'gil').texto).toBe(DO_TOQUE.mudar);
      const doCardapio = await m.banco.doCardapio(m.banco.centro, 2, 'Veio frio.', ['2027-01-13', '20:30']);
      const r = await m.propor(gil, publicar(refDe(doCardapio), 'Desculpe pelo que houve.'));
      expect([r.ok, r.dados.erro]).toEqual([false, expect.stringContaining('A nota do cardápio é particular')]);
      expect(noIfood()).toEqual([]);
    });

    it('com a sessão por PIN da empresa, o toque que publica espera o PIN dela', async () => {
      await m.q('insert into mister_conversa_config (tenant_id, pin_a_cada_h) values ($1, 12)', [m.T]);
      await notaDoIfood();
      const L = await m.toca(gil, uma(await m.volta(), 'gil'), 'Publicar');
      expect(L.map((d) => d.texto).join('\n')).toMatch(/PIN/);
      expect(L.map((d) => d.texto).join('\n')).not.toContain(RESPOSTA_ESCRITA);
      expect(noIfood()).toEqual([]);
    });
  });

  describe('a desculpa', () => {
    beforeEach(async () => {
      await comWhatsapp(m.banco);
      await comLimite(m.banco);
      await comCardapio(m.banco);
    });
    const helena = (o: object = {}) => pessoa(m.banco, m.banco.norte, { nome: 'Helena Duarte', pedido: '4755', falou: ['2027-01-13', '21:20'], ...o });

    it('com o brinde: o link do PIN, a mensagem com a validade, e o que saiu do limite; uma vez só', async () => {
      const x = await helena();
      const link = uma(await m.toca(nara, uma(await m.volta(), 'nara'), 'Mandar com o brinde'), 'nara');
      expect(link.texto).toMatch(/^Mandar a desculpa a Helena, com o brinde:[\s\S]*Vai junto: [\s\S]*Vale por \d+ dias\./);
      expect(link.texto).not.toMatch(/R\$/);
      expect((await m.autoriza(link, PIN_ERRADO)).ditas).toEqual([]);
      expect([noWhatsapp(), await desculpas()]).toEqual([[], []]);
      expect(desfecho((await m.autoriza(link, PIN)).ditas)).toMatch(/^✅ Feito às \d\d:\d\d\. Mandada\. O brinde vale até \d\d\/\d\d\./);
      expect(noWhatsapp()).toHaveLength(1);
      expect(m.telas.desculpas.zap.mandadas[0].numero).toContain(x.telefone);
      expect(await desculpas()).toEqual([expect.objectContaining({ situacao: 'mandada', por: nara.colaboradorId })]);
      expect(Number((await desculpas())[0].valor)).toBeGreaterThan(0);
      await m.autoriza(link, PIN);
      expect(noWhatsapp()).toHaveLength(1);
      const outra = await m.propor(nara, desculpar('Helena', { so: true }));
      expect([outra.ok, outra.dados.erro]).toEqual([false, expect.stringContaining('Helena')]);
    });

    it('só a desculpa: um toque manda o que a mensagem mostrou, sem brinde e sem PIN', async () => {
      await helena();
      const aviso = uma(await m.volta(), 'nara');
      expect(desfecho(await m.toca(nara, aviso, 'Só a desculpa'))).toMatch(/^✅ Feito às \d\d:\d\d\. Mandada\. Se a pessoa voltar/);
      expect(noWhatsapp()).toHaveLength(1);
      expect(aviso.texto).toContain(noWhatsapp()[0].slice(0, 60));
      expect(await desculpas()).toEqual([expect.objectContaining({ situacao: 'mandada', compensacao: 'nada', valor: 0 })]);
      expect(uma(await m.toca(nara, aviso, 'Só a desculpa'), 'nara').texto).not.toMatch(/✅/);
      expect(noWhatsapp()).toHaveLength(1);
    });

    it('o texto mudou desde a mensagem: o toque mostra como ficou, e só manda depois de outro sim', async () => {
      await helena();
      const aviso = uma(await m.volta(), 'nara');
      const [{ id }] = await m.gravados();
      await m.q(`update mister_aviso set dados = dados || '{"mostrou":"Outra mensagem, de antes."}'::jsonb where id = $1`, [id]);
      const deNovo = uma(await m.toca(nara, aviso, 'Só a desculpa'), 'nara');
      expect([deNovo.texto.startsWith(DO_TOQUE.mudou), titulos(deNovo), noWhatsapp()]).toEqual([true, ['Mandar', 'Agora não'], []]);
      expect(desfecho(await m.toca(nara, deNovo, 'Mandar'))).toMatch(/^✅ Feito/);
      expect(noWhatsapp()).toHaveLength(1);
    });

    it('"não mandar" fecha o caso sem mensagem, e dá para voltar atrás pela tela', async () => {
      const x = await helena();
      const aviso = uma(await m.volta(), 'nara');
      expect(uma(await m.toca(nara, aviso, 'Não mandar'), 'nara').texto).toMatch(/^Certo, não vai mensagem\. Se mudar de ideia, dá para voltar atrás até \d\d\/\d\d/);
      expect([noWhatsapp(), await desculpas()]).toEqual([[], []]);
      passaram();
      expect(await m.volta()).toEqual([]);
      const g = await m.telas.desculpas.problemas.detalhe(nara, nara.unidadeId!, x.pedidoId);
      expect((await m.telas.desculpas.problemas.voltarAtras(nara, nara.unidadeId!, x.pedidoId, { versao: g.versao })).sit).toBe('mandar');
    });

    it('o brinde pelo nome, com o preço só para quem é presidente; o que não cabe volta com os que cabem', async () => {
      await helena();
      const link = await m.comLink(paula, desculpar('Helena', { brinde: 'suco' }));
      expect(semNbsp(link.texto)).toMatch(/Vai junto: [^\n]*suco[^\n]*\(R\$ \d+,\d\d\)/i);
      const r = await m.propor(nara, desculpar('Helena', { brinde: 'picanha inteira' }));
      expect([r.ok, r.dados.erro]).toEqual([false, expect.stringMatching(/Os que cabem: /)]);
      expect(r.dados.erro).not.toMatch(/R\$/);
    });

    it('o limite do mês acabou: o brinde é recusado com o motivo, e só a desculpa continua possível', async () => {
      const antes = await pessoa(m.banco, m.banco.norte, { dia: '2027-01-02', falou: null });
      await desculpaJaDada(m.banco, m.banco.norte, antes, { dia: '2027-01-03', nome: 'Um pudim', valor: 40000 });
      await helena();
      const r = await m.propor(nara, desculpar('Helena'));
      expect([r.ok, r.dados.erro]).toEqual([false, expect.stringMatching(/desculpa_sem_brinde/)]);
      const p = await m.pergunta(nara, desculpar('Helena', { so: true }));
      expect([titulos(p), p.texto]).toEqual([['Mandar', 'Agora não'], expect.stringContaining('Não vai brinde junto.')]);
      expect(desfecho(await m.toca(nara, p, 'Mandar'))).toMatch(/^✅ Feito/);
      expect((await desculpas()).filter((d) => d.compensacao === 'nada')).toHaveLength(1);
    });

    it('dois gerentes no último valor do dia, os dois com o PIN certo: um brinde sai, e o outro ouve o motivo', async () => {
      // Sobra para um só: o limite do dia, em cada loja, é o de um brinde.
      await m.q(`update avaliacao_ajuste set limite_dia_centavos = 1500, limite_mes_centavos = 1500 where tenant_id = $1`, [m.T]);
      await helena();
      await pessoa(m.banco, m.banco.centro, { nome: 'Bruno Lima', pedido: '4760', falou: ['2027-01-13', '21:20'] });
      const [a, b] = [await m.comLink(nara, desculpar('Helena')), await m.comLink(gil, desculpar('Bruno'))];
      const L = await m.dizendo(async () => {
        await Promise.all([m.propostas.autorizarPeloLink(codigoDe(a), PIN), m.propostas.autorizarPeloLink(codigoDe(b), PIN)]);
      });
      const fins = L.map((d) => d.texto).filter((t) => /^(✅ Feito|Não deu)/.test(t));
      expect([fins.filter((t) => t.startsWith('✅')).length, fins.filter((t) => t.startsWith('Não deu')).length]).toEqual([1, 1]);
      expect((await desculpas()).filter((d) => Number(d.valor) > 0)).toHaveLength(1);
      expect(noWhatsapp()).toHaveLength(1);
    });

    it('o WhatsApp recusou: não deu, e o brinde e o limite voltam', async () => {
      await helena();
      m.telas.desculpas.zap.diz = 'recusa';
      expect(desfecho((await m.autoriza(await m.comLink(nara, desculpar('Helena')), PIN)).ditas)).toMatch(/^Não deu: [\s\S]*O brinde e o limite voltaram, e nada foi mandado\./);
      expect((await desculpas()).filter((d) => d.situacao === 'mandada')).toEqual([]);
      const limite = (await m.consulta(paula, 'problemas')).dados.limiteDosBrindes;
      expect(limite.jaSaiuNoMes).toBe(0);
    });

    it('a conversa fechada, a pessoa de outra loja e a nota baixa por gosto não saem por aqui', async () => {
      await helena({ falou: ['2027-01-12', '10:00'] });
      const paga = await m.propor(nara, desculpar('Helena', { so: true }));
      expect([paga.ok, paga.dados.erro, paga.abrir?.length]).toEqual([false, expect.stringContaining('sai pela tela, com o preço à vista'), 1]);
      expect((await m.propor(gil, desculpar('Helena', { so: true }))).dados.erro).toMatch(/^Não achei esta pessoa/);
      await pessoa(m.banco, m.banco.norte, { nome: 'Caio Prado', motivo: 'gosto' });
      expect((await m.propor(nara, desculpar('Caio', { so: true }))).dados.erro).toContain('a nota baixa por gosto não entra');
      expect([noWhatsapp(), await desculpas()]).toEqual([[], []]);
    });
  });

  describe('o motivo que se repete', () => {
    it('"ver a ideia" e "avisar": o recado chega à gerência daquela loja, uma vez', async () => {
      await tresIguais(m.banco, m.banco.norte);
      const ideia = uma(await m.toca(paula, uma(await m.volta()), 'Ver a ideia'));
      expect(ideia.texto).toMatch(/A ideia: /);
      expect(titulos(ideia)).toEqual(['Avisar Nara', 'Agora não']);
      const r = uma(await m.toca(paula, ideia, 'Avisar Nara'));
      expect(r.texto).toMatch(/Nara/);
      expect(uma(await m.toca(paula, ideia, 'Avisar Nara')).texto).not.toMatch(/recado vai/i);
      passaram();
      expect(quem(await m.volta())).toEqual(['nara']);
    });

    it('pela conversa: a pergunta com o botão, e "agora não" cala até aparecer mais uma', async () => {
      await tresIguais(m.banco, m.banco.norte);
      const p = await m.pergunta(paula, { acao: 'motivo_decidir', motivoRepetido: { motivo: 'murcha', loja: '', decisao: 'agora_nao' } });
      expect([titulos(p), p.texto]).toEqual([['Pode ser', 'Cancelar'], expect.stringMatching(/^Deixar para depois: [\s\S]*Se aparecer mais uma, eu falo de novo\./)]);
      expect(desfecho(await m.toca(paula, p, 'Pode ser'))).toMatch(/^✅ Feito/);
      expect(await m.volta()).toEqual([]);
      const deNovo = await m.propor(paula, { acao: 'motivo_decidir', motivoRepetido: { motivo: 'murcha', loja: 'Norte', decisao: 'avisar' } });
      expect([deNovo.ok, deNovo.dados.erro]).toEqual([false, expect.stringContaining('a loja deixou para depois')]);
    });
  });

  describe('o que está em andamento', () => {
    it('o aviso entregue entra na conversa de quem o recebeu, sem a fala do cliente, e só dele', async () => {
      await notaDoIfood();
      await m.volta();
      const [doGil, daNara] = [await m.mister.emAndamento(await m.escopo(gil)), await m.mister.emAndamento(await m.escopo(nara))];
      expect([doGil.length, daNara]).toEqual([1, []]);
      expect(doGil[0]).not.toMatch(DA_ISCA);
      process.env.AVALIACOES_COM_RESPOSTA = '';
      expect(await m.mister.emAndamento(await m.escopo(gil))).toEqual([]);
    });
  });

  describe('o portão', () => {
    it('toda resposta publicada foi aprovada por alguém com o PIN, e saiu dentro do prazo', async () => {
      // Uma por caminho: o botão do aviso, a conversa, o texto ditado, a tela, a que mudou no meio, a que venceu e as que ninguém autorizou.
      const id: Record<string, string> = {};
      for (const [i, k] of ['botao', 'conversa', 'ditada', 'mudou', 'errou', 'ninguem'].entries()) id[k] = await notaDoIfood({ pedido_numero: String(5000 + i) });
      id.vencida = await m.banco.deFora('ifood', m.banco.centro, 2, 'Demorou.', ['2026-12-20', '20:10'], { pedido_numero: '5100', proposta: RESPOSTA_ESCRITA });
      const qual = (k: string) => refDe(id[k]);

      await m.autoriza(await m.comLink(gil, publicar(qual('conversa'))), PIN);
      await m.autoriza(await m.comLink(paula, publicar(qual('ditada'), DITADO)), PIN);
      const mudou = await m.comLink(gil, publicar(qual('mudou')));
      await m.q(`update avaliacao_externa set nota = 3, versao = versao + 1 where id = $1`, [id.mudou]);
      await m.autoriza(mudou, PIN);
      await m.autoriza(await m.comLink(gil, publicar(qual('errou'))), PIN_ERRADO);
      await m.propor(gil, publicar(qual('ninguem')));
      const vencida = await m.propor(gil, publicar(qual('vencida')));
      expect(vencida.ok).toBe(false);
      // O do aviso: só a que sobrou de um jeito que ele ainda mostra.
      await m.q(`update avaliacao_externa set dispensada_em = now(), dispensada_motivo = 'deixar' where id = any($1::uuid[])`, [[id.mudou, id.errou, id.ninguem]]);
      const aviso = uma(await m.volta(), 'gil');
      await m.autoriza(uma(await m.toca(gil, aviso, 'Publicar'), 'gil'), PIN);

      const todas = await m.q(
        `select a.id::text as id, a.no_lugar, a.respondida_por::text as por, a.respondida_em <= a.avaliada_em + interval '10 days' as no_prazo,
                exists (select 1 from mister_proposta p where p.tenant_id = a.tenant_id and p.procedimento = 'resposta_publicar' and p.situacao = 'feita'
                          and p.parametros -> 'ditado' ->> 'id' = a.id::text and p.autorizada_por = a.respondida_por and p.parametros ->> 'texto' = a.resposta) as autorizada
           from avaliacao_externa a where a.tenant_id = $1`,
        [m.T],
      );
      const publicadas = todas.filter((a) => a.no_lugar === 'respondida');
      expect(publicadas.map((a) => a.id).sort()).toEqual([id.botao, id.conversa, id.ditada].sort());
      for (const a of publicadas) expect(a).toMatchObject({ por: expect.stringMatching(/^[0-9a-f-]{36}$/), no_prazo: true, autorizada: true });
      expect(noIfood().sort()).toEqual([RESPOSTA_ESCRITA, RESPOSTA_ESCRITA, DITADO].sort());
    });
  });
});
