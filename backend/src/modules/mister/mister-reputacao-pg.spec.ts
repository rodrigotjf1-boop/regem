import type { AuthUser } from '../../auth/auth-user';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { AGORA, URL_PG } from '../avaliacoes-resposta/banco-das-avaliacoes.teste-spec';
import { tresIguais } from '../avaliacoes-resposta/motivos/motivos-pg.teste-spec';
import { ReputacaoParaAvisarService } from '../avaliacoes-resposta/pelo-mister/reputacao-para-avisar.service';
import { comCardapio, comLimite, comWhatsapp, desculpaJaDada, pessoa } from '../avaliacoes-resposta/problemas/cenario-dos-problemas.teste-spec';
import { titulos } from './banco-dos-prazos-no-mister.teste-spec';
import { aCena, DA_ISCA, ISCA, semNbsp, type AReputacao } from './mister-reputacao-banco.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS AVALIAÇÕES E QUEM TEVE PROBLEMA NO MISTER (fase RC5), contra o Postgres de verdade: o aviso que chega, a quem, o botão, o link do PIN e o que não pode sair. As
// frases e as regras puras estão em `mister-avisos-reputacao.spec.ts` e `avisos-da-reputacao.spec.ts`; o lado das telas, em `avaliacoes-resposta/`.

const comBanco = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-reputacao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(240_000);

comBanco('as avaliações e quem teve problema no Mister (Postgres, lugares falsos)', () => {
  let m: AReputacao;
  let paula: AuthUser;
  let gil: AuthUser;
  let nara: AuthUser;
  const cena = aCena();
  const { uma, quem, notaDoIfood, deixar, passaram, naHora } = cena;
  beforeEach(() => {
    ({ m, paula, gil, nara } = cena);
  });

  describe('a avaliação que espera resposta', () => {
    it('vai a quem é gerente daquela loja, com a resposta escrita, e uma vez só; o que o cliente escreveu não entra', async () => {
      await notaDoIfood();
      const L = await m.volta();
      expect(quem(L)).toEqual(['gil']);
      const aviso = uma(L, 'gil');
      expect(aviso.texto).toMatch(/^⭐ Nota 2 no iFood, Loja Centro[\s\S]*Pedido 4471\.[\s\S]*Escrevi assim: "Desculpe\./);
      expect(aviso.texto).toContain('Publicar pede o seu PIN, na página do Regem.');
      expect(aviso.texto).not.toMatch(DA_ISCA);
      expect(titulos(aviso)).toEqual(['Publicar', 'Mudar o texto', 'Ver na tela']);
      expect(semSorteio(await m.gravados())).not.toMatch(DA_ISCA);
      expect(await m.volta()).toEqual([]);
    });

    it('sem gerente ligado na loja, quem recebe é o presidente', async () => {
      await m.q('delete from mister_vinculo where colaborador_id = $1', [gil.colaboradorId]);
      await notaDoIfood();
      expect(quem(await m.volta())).toEqual(['paula']);
    });

    it('a véspera do prazo manda outra, e a respondida pela tela fecha calada', async () => {
      const id = await notaDoIfood();
      await m.volta();
      const { prazo } = (await m.telas.respostas.avaliacoes.uma(gil, gil.unidadeId!, id)) as any;
      const [{ vespera }] = await m.q(`select ($1::date - 1)::text as vespera`, [prazo]);
      naHora(vespera);
      expect(uma(await m.volta(), 'gil').texto).toContain('vence amanhã');
      expect(await m.volta()).toEqual([]);
      await deixar(id);
      passaram();
      expect(await m.volta()).toEqual([]);
      expect([(await m.gravados()).length, (await m.gravados('resolvido')).length]).toEqual([0, 1]);
    });

    it('o que alguém respondeu entre a leitura e a mensagem não sai', async () => {
      const id = await notaDoIfood();
      const s: ReputacaoParaAvisarService = m.daTela(ReputacaoParaAvisarService);
      const ler = s.paraAvisar.bind(s);
      s.paraAvisar = async (...x) => {
        const lidos = await ler(...x);
        if (lidos.length) await deixar(id);
        return lidos;
      };
      expect(await m.volta()).toEqual([]);
      expect(await m.gravados()).toHaveLength(1);
    });

    it('a de saúde vai sem resposta pronta e só abre a tela', async () => {
      await notaDoIfood({ proposta: null }, 'Passei mal depois de comer, fui parar no hospital.');
      const aviso = uma(await m.volta(), 'gil');
      expect([titulos(aviso), aviso.texto]).toEqual([['Ver na tela'], expect.stringContaining('Fala de alguém que passou mal')]);
      expect(aviso.texto).not.toContain('Escrevi assim');
    });
  });

  describe('o mesmo motivo, várias vezes', () => {
    it('um aviso só, a quem decide; o recado vai à gerência da loja, e no dia combinado os dois sabem como ficou', async () => {
      await tresIguais(m.banco, m.banco.norte, `A batata chegou murcha. ${ISCA}`);
      const L = await m.volta();
      expect(quem(L)).toEqual(['paula']);
      const aviso = uma(L);
      expect(aviso.texto).toMatch(/^🔁 Três clientes reclamaram da batata\.\n\nLoja Norte, nos últimos 7 dias\.[\s\S]*Tenho uma ideia para a cozinha\./);
      expect(titulos(aviso)).toEqual(['Ver as respostas', 'Ver a ideia', 'Agora não']);
      expect(aviso.texto).not.toMatch(DA_ISCA);

      await m.banco.motivos().decidir(paula, null, { lojaId: m.banco.norte.id, motivo: 'murcha', decisao: 'avisada' });
      passaram();
      const depois = await m.volta();
      expect(quem(depois)).toEqual(['nara']);
      const recado = uma(depois, 'nara');
      expect(recado.texto).toMatch(/^🔁 Recado de Paula, Loja Norte: [\s\S]*A ideia: /);
      expect(await m.volta()).toEqual([]);

      naHora('2027-01-22');
      const fim = await m.volta();
      expect(quem(fim)).toEqual(['nara', 'paula']);
      expect(uma(fim).texto).toMatch(/Loja Norte: parou/);
    });

    it('sem a gerência ligada, o recado não volta para quem o mandou', async () => {
      await tresIguais(m.banco, m.banco.norte);
      await m.volta();
      await m.banco.motivos().decidir(paula, null, { lojaId: m.banco.norte.id, motivo: 'murcha', decisao: 'avisada' });
      passaram();
      await m.q('delete from mister_vinculo where colaborador_id = $1', [nara.colaboradorId]);
      expect(await m.volta()).toEqual([]);
    });

    it('sem presidente ligado, quem cuida da loja recebe e decide', async () => {
      await m.q('delete from mister_vinculo where colaborador_id = $1', [paula.colaboradorId]);
      await tresIguais(m.banco, m.banco.norte);
      const L = await m.volta();
      expect([quem(L), titulos(uma(L, 'nara'))]).toEqual([['nara'], ['Ver as respostas', 'Ver a ideia', 'Agora não']]);
    });
  });

  describe('quem teve problema', () => {
    beforeEach(async () => {
      await comWhatsapp(m.banco);
      await comLimite(m.banco);
      await comCardapio(m.banco);
    });

    it('a mensagem pronta vai à gerência da loja sem valor nenhum, e sem o telefone nem a fala do cliente', async () => {
      const x = await pessoa(m.banco, m.banco.norte, { nome: 'Helena Duarte', pedido: '4471', texto: `Demorou demais. ${ISCA}`, falou: ['2027-01-13', '21:20'] });
      const L = await m.volta();
      expect(quem(L)).toEqual(['nara']);
      const aviso = uma(L, 'nara');
      expect(aviso.texto).toMatch(/^💬 Falta pedir desculpa a Helena[\s\S]*Escrevi assim: "[\s\S]*A conversa está aberta até hoje/);
      expect(titulos(aviso)).toEqual(['Mandar com o brinde', 'Só a desculpa', 'Não mandar']);
      expect(aviso.texto).not.toMatch(/R\$/);
      expect(aviso.texto).not.toMatch(DA_ISCA);
      expect(aviso.texto).not.toContain(x.telefone);
      expect(aviso.texto).not.toContain('Duarte');
    });

    it('quando quem manda é o presidente, vai a ele, com o preço do brinde', async () => {
      await m.q(`update avaliacao_ajuste set quem_manda = 'presidente' where tenant_id = $1`, [m.T]);
      await pessoa(m.banco, m.banco.norte, { nome: 'Helena Duarte' });
      const L = await m.volta();
      expect(quem(L)).toEqual(['paula']);
      expect(semNbsp(uma(L).texto)).toMatch(/Com o brinde, vai junto: .* \(R\$ \d+,\d\d\)/);
    });

    it('sem limite definido, sai só o pedido de desculpa: nenhum brinde é oferecido', async () => {
      await m.q(`delete from avaliacao_ajuste where tenant_id = $1`, [m.T]);
      await pessoa(m.banco, m.banco.norte);
      const aviso = uma(await m.volta(), 'nara');
      expect(titulos(aviso)).toEqual(['Mandar a desculpa', 'Não mandar']);
      expect(aviso.texto).not.toMatch(/brinde|R\$/);
    });

    it('o do iFood e o da 99, quem pediu SAIR e a nota baixa por gosto não viram aviso', async () => {
      await pessoa(m.banco, m.banco.norte, { canal: 'ifood' });
      await pessoa(m.banco, m.banco.norte, { canal: '99food' });
      await pessoa(m.banco, m.banco.norte, { motivo: 'gosto' });
      const x = await pessoa(m.banco, m.banco.norte);
      await m.banco.novo('marketing_optout', { tenant_id: m.T, telefone: `55${x.telefone}` });
      // A demora repetida é outro assunto, e fala dela o aviso do motivo.
      expect((await m.volta()).filter((d) => d.texto.startsWith('💬'))).toEqual([]);
      expect((await m.gravados()).map((a) => a.tipo)).not.toContain('cliente_desculpa');
    });

    it('mais de três de uma vez, na mesma loja, viram uma mensagem com a lista', async () => {
      for (let i = 0; i < 5; i += 1) await pessoa(m.banco, m.banco.norte, { hora: `2${i % 3}:1${i}` });
      const aviso = uma(await m.volta(), 'nara');
      expect(aviso.texto).toMatch(/^💬 5 clientes esperam a sua resposta, Loja Norte/);
      expect(titulos(aviso)).toEqual(['Ver a lista']);
    });
  });

  describe('o limite e a semana', () => {
    it('o limite acabando vai só ao presidente, com os valores, e uma vez no mês', async () => {
      await comLimite(m.banco);
      const x = await pessoa(m.banco, m.banco.norte, { dia: '2027-01-02', falou: null });
      await desculpaJaDada(m.banco, m.banco.norte, x, { dia: '2027-01-03', nome: 'Um pudim', valor: 38600, por: 'Gil Gerente' });
      const L = await m.volta();
      expect(quem(L)).toEqual(['paula']);
      expect(semNbsp(uma(L).texto)).toMatch(/^🎁 O limite dos brindes de janeiro está acabando[\s\S]*Já saíram R\$ 386,00, de um limite de R\$ 400,00\./);
      naHora('2027-01-20');
      expect(await m.volta()).toEqual([]);
    });

    it('às segundas, a partir das 8h30, o resumo ao presidente; desligado nos ajustes, não sai', async () => {
      await notaDoIfood({ no_lugar: 'respondida', resposta: 'Obrigado.', respondida_em: '2027-01-13T23:30:00Z' });
      naHora('2027-01-18', '08:29');
      expect(await m.volta()).toEqual([]);
      naHora('2027-01-18', '08:33');
      const L = await m.volta();
      expect([quem(L), uma(L).texto]).toEqual([['paula'], expect.stringMatching(/^📊 Na semana passada, 1 avaliação no Regem e no iFood, média 2/)]);
      naHora('2027-01-18', '15:00');
      expect(await m.volta()).toEqual([]);
      await m.banco.novo('avaliacao_ajuste', { tenant_id: m.T, resumo_semanal: false });
      await m.banco.deFora('ifood', m.banco.centro, 5, null, ['2027-01-20', '20:10']);
      naHora('2027-01-25', '09:00');
      expect(await m.volta()).toEqual([]);
    });
  });

  describe('o que não pode acontecer', () => {
    it('sem a chave, nada sai, e o que estava aberto fecha calado', async () => {
      await notaDoIfood();
      await m.volta();
      process.env.AVALIACOES_COM_RESPOSTA = '';
      expect(await m.volta()).toEqual([]);
      expect(await m.gravados()).toEqual([]);
    });

    it('a leitura que falha não fecha o que está aberto, nem avisa de novo', async () => {
      await notaDoIfood();
      await m.volta();
      const s = m.daTela(ReputacaoParaAvisarService);
      const ler = s.paraAvisar;
      s.paraAvisar = async () => { throw new Error('caiu'); };
      m.irPara(new Date(AGORA.getTime() + 10 * 60_000));
      expect(await m.volta()).toEqual([]);
      expect(await m.gravados()).toHaveLength(1);
      s.paraAvisar = ler;
      m.irPara(new Date(AGORA.getTime() + 20 * 60_000));
      expect([await m.volta(), (await m.gravados()).length]).toEqual([[], 1]);
    });

    it('pela conexão por QR Code vai sem botão, com o lugar de responder', async () => {
      m.canal.porQr = true;
      await notaDoIfood();
      const aviso = uma(await m.volta(), 'gil');
      expect([titulos(aviso), aviso.texto]).toEqual([[], expect.stringMatching(/Mister › Para você/)]);
    });
  });

  describe('em Mister › Para você', () => {
    it('cada um vê o seu: o gerente sem valor, sem o do presidente, e só da loja dele', async () => {
      await comWhatsapp(m.banco);
      await comLimite(m.banco);
      await comCardapio(m.banco);
      const id = await notaDoIfood();
      await pessoa(m.banco, m.banco.norte, { nome: 'Helena Duarte' });
      await m.volta();
      const tela = m.paraVoce();
      const cartoes = async (u: AuthUser): Promise<any[]> => (await tela.daTela(u, {})).itens;
      const [doGil, daNara] = [await cartoes(gil), await cartoes(nara)];
      expect([doGil.map((i) => i.tipo), daNara.map((i) => i.tipo)]).toEqual([['avaliacao_nova'], ['cliente_desculpa']]);
      // "Mudar o texto" se escreve: na tela, quem faz isso é a página da avaliação.
      expect(doGil[0].botoes.map((b: any) => b.titulo)).toEqual(['Publicar', 'Ver na tela']);
      expect(JSON.stringify(doGil)).toContain('nada é publicado sozinho');
      expect(JSON.stringify(daNara)).not.toMatch(/R\$/);
      // Alguém respondeu pela tela: o cartão some, sem esperar a volta.
      await deixar(id);
      expect(await cartoes(gil)).toEqual([]);
    });
  });
});
