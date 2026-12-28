import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { NAO_ESTA, toque } from './anotar-pg.teste-spec';
import { codigos, recusou, WhatsappDeMentira, type BancoDaSaude } from './banco-da-saude.teste-spec';
import { suporteDe } from './lista-pg.teste-spec';
import { MinhaSaudeService, type Confirmou } from './minha-saude.service';
import { SaudeTrabalhoCelularService } from './saude-trabalho-celular.service';
import { SaudeTrabalhoEntregasService } from './saude-trabalho-entregas.service';
import { SaudeTrabalhoService } from './saude-trabalho.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUEM CONFIRMA É A PESSOA: o que ela vê e confirma, em Tarefas e na página do link; e a mensagem que a chama, pelo WhatsApp da loja, com o
// link que só ela recebe. Nenhuma mensagem de verdade sai daqui.

const NAO_ESPERA = [404, 'ANOTACAO_NAO_ENCONTRADA', 'Isto não espera mais por você. Atualize a tela.'];

export function provaDoCelular(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  let zap: WhatsappDeMentira;
  const minha = (db: any = banco.db, trilha = banco.auditoria) => new MinhaSaudeService(db, trilha);
  const celular = (db: any = banco.db, trilha = banco.auditoria) => new SaudeTrabalhoCelularService(db, trilha, zap as any);
  const abrir = (u: AuthUser, id: string, unidade: string | null = null) => new SaudeTrabalhoService(banco.db).gaveta(u, unidade, id);
  /** A sessão da própria pessoa. */
  const de = (id: string, t = T) => ({ tenantId: t, colaboradorId: id, categoria: 'execucao', nome: 'Quem entrou', permissoes: {} }) as unknown as AuthUser;
  const linha = async (tabela: string, id: string) => (await q(`select *, to_char(dia, 'YYYY-MM-DD') as dia from ${tabela} where id = $1`, [id]))[0];
  const telefone = (id: string, numero: string) => q(`update colaborador set telefone = $2 where id = $1`, [id, numero]);
  const links = (id: string) => q(`select codigo_hash from trabalhador_link where colaborador_id = $1`, [id]);
  /** O código que foi na mensagem, na ponta do texto ou no botão do modelo. */
  const codigoDe = ({ conteudo }: { conteudo: any }): string => conteudo.botoes?.urlSufixo ?? /\/t\/(\S+)$/.exec(conteudo.texto)![1];

  /** A equipe do desenho, com um treino para o Téo e uma luva para a Bia confirmarem. A Luana ainda não leu o texto do extintor. */
  const comDois = async (confirma: 'celular' | 'papel' = 'celular') => {
    const c = await banco.equipeDoDesenho();
    if (confirma === 'papel') await banco.novo('sst_ajuste', { tenant_id: T, confirma });
    const entregas = new SaudeTrabalhoEntregasService(banco.db, banco.auditoria);
    const { teo, bia } = c.gente;
    const treino = await entregas.treino(c.presidente, null, teo, { treino: 'moedor', dia: '2027-02-22', ensinou: 'Rafael', ...toque(await abrir(c.presidente, teo)) });
    const luva = await entregas.entrega(c.presidente, null, bia, { peca: 'Luva de aço', dia: '2027-02-22', quantidade: 2, ca: '12345', ...toque(await abrir(c.presidente, bia)) });
    return { ...c, treino: treino.anotacao!.split('/')[1], luva: luva.anotacao!.split('/')[1] };
  };

  beforeEach(() => {
    zap = new WhatsappDeMentira();
  });

  describe('a própria pessoa confirma', () => {
    it('em Tarefas: vê só o que é dela, confirma uma vez, e a gaveta e a trilha contam', async () => {
      const { presidente, gente, treino, luva } = await comDois();
      expect(await minha().emTarefas(de(gente.teo))).toEqual({
        itens: [{ que: 'treino', id: treino, titulo: 'Treino do moedor', texto: 'Feito na segunda, 22/02, com Rafael.', licao: null, botao: 'Fiz este treino' }],
      });
      expect(await minha().emTarefas(de(gente.bia))).toEqual({
        itens: [{ que: 'entrega', id: luva, titulo: 'Luva de aço', texto: 'Entregue na segunda, 22/02. 2 unidades. CA 12345.', licao: null, botao: 'Recebi' }],
      });
      expect(await minha().emTarefas(de(gente.rafael))).toEqual({ itens: [] });

      expect(await minha().confirmarEmTarefas(de(gente.teo), 'treino', treino.toUpperCase(), {})).toEqual({ feito: 'Confirmado.', repetida: false, itens: [] });
      expect(await linha('sst_treino', treino)).toMatchObject({ dia: '2027-02-22', confirmado_como: 'celular', desfeito_em: null });
      const doMoedor = (await abrir(presidente, gente.teo)).treinos.find((x) => x.chave === 'treino:moedor')!;
      expect(doMoedor.texto).toMatch(/^Feito em 22\/02\/2027, com Rafael\. Refazer até 22\/02\/2028\. Confirmou em \d\d\/\d\d\/\d{4}\.$/);
      expect((await banco.trilha('confirmou'))[0]).toEqual({ detalhe: { pessoa: 'Téo', confirmou: 'treino do moedor', dia: '2027-02-22' }, de: gente.teo, loja: banco.centro.id });
      expect((await q(`select actor_id::text as id, actor_perfil as perfil, actor_tipo as tipo, origem from audit_log where tenant_id = $1 and acao = 'saude_trabalho_confirmou' order by seq desc limit 1`, [T]))[0]).toEqual({
        id: gente.teo, perfil: 'execucao', tipo: 'colaborador', origem: 'web',
      });

      // De novo: a primeira vez vale, e nada é gravado.
      const trilhas = await banco.naTrilha('confirmou');
      const denovo = await minha().confirmarEmTarefas(de(gente.teo), 'treino', treino, undefined);
      expect(denovo).toMatchObject({ repetida: true, itens: [] });
      expect(denovo.feito).toMatch(/^Já estava confirmado, em \d\d\/\d\d, \d{1,2}h\d\d\.$/);
      expect(await banco.naTrilha('confirmou')).toBe(trilhas);
    });

    it('o de outra pessoa, o que foi desfeito e o que não existe têm a mesma resposta, e nada é gravado', async () => {
      const { presidente, gente, treino, luva } = await comDois();
      const tentar = (id: string, que: string, qual: string, t = T) => recusou(minha().confirmarEmTarefas(de(id, t), que, qual, {}));
      expect(await tentar(gente.bia, 'treino', treino)).toEqual(NAO_ESPERA);
      expect(await tentar(gente.teo, 'entrega', luva)).toEqual(NAO_ESPERA);
      // Nem o gerente, nem o presidente, nem o acesso de suporte: só quem recebeu.
      expect(await tentar(presidente.colaboradorId!, 'entrega', luva)).toEqual(NAO_ESPERA);
      expect(await recusou(minha().confirmarEmTarefas({ ...presidente, categoria: 'suporte', colaboradorId: 'sup:x' } as any, 'entrega', luva, {}))).toEqual(NAO_ESPERA);
      expect(await tentar(gente.bia, 'entrega', luva, T2)).toEqual(NAO_ESPERA);
      for (const [que, qual] of [['entrega', randomUUID()], ['entrega', 'x'], ['exame', luva], ['treino', luva]]) expect(await tentar(gente.bia, que, qual)).toEqual(NAO_ESPERA);
      expect((await recusou(minha().confirmarEmTarefas(de(gente.bia), 'entrega', luva, { por: 'Gil' })))[1]).toBe('CORPO_INVALIDO');
      await q(`update sst_entrega set desfeito_em = clock_timestamp(), desfeito_por_nome = 'x' where id = $1`, [luva]);
      expect(await tentar(gente.bia, 'entrega', luva)).toEqual(NAO_ESPERA);
      expect([(await linha('sst_treino', treino)).confirmado_em, (await linha('sst_entrega', luva)).confirmado_em]).toEqual([null, null]);
    });

    it('dois toques ao mesmo tempo confirmam uma vez; sem a trilha, nada é confirmado', async () => {
      const { gente, treino } = await comDois();
      await expect(minha(banco.db, banco.semTrilha).confirmarEmTarefas(de(gente.teo), 'treino', treino, {})).rejects.toThrow('falha de propósito');
      expect((await linha('sst_treino', treino)).confirmado_em).toBeNull();
      const trilhas = await banco.naTrilha('confirmou');
      const toques = await banco.juntas(...[1, 2].map(() => () => minha().confirmarEmTarefas(de(gente.teo), 'treino', treino, {})));
      expect(toques.map((r) => (r as PromiseFulfilledResult<Confirmou>).value.repetida).sort()).toEqual([false, true]);
      expect(await banco.naTrilha('confirmou')).toBe(trilhas + 1);
    });

    it('no ajuste "no papel", só o texto do extintor é com ela: o resto espera a foto do que ela assinou', async () => {
      const { presidente, gente, treino, luva } = await comDois('papel');
      expect(await minha().emTarefas(de(gente.teo))).toEqual({ itens: [] });
      expect(await recusou(minha().confirmarEmTarefas(de(gente.teo), 'treino', treino, {}))).toEqual(NAO_ESPERA);
      expect(await recusou(minha().confirmarEmTarefas(de(gente.bia), 'entrega', luva, {}))).toEqual(NAO_ESPERA);
      expect(await recusou(celular().pedir(presidente, null, gente.bia, {}))).toEqual([409, 'NADA_ESPERA', 'Nada espera Bia confirmar no celular.']);
      await celular().extintor(presidente, null, gente.luana, { pedido: randomUUID() });
      expect((await minha().emTarefas(de(gente.luana))).itens.map((x) => x.botao)).toEqual(['Li e entendi']);
    });

    it('desligada, nem lê o banco', async () => {
      const semBanco = new Proxy({}, { get: () => { throw new Error('leu o banco'); } });
      delete process.env.SAUDE_E_SEGURANCA;
      try {
        expect(await minha(semBanco).emTarefas(de(randomUUID()))).toEqual({ itens: [] });
        expect(await minha(semBanco).naPagina('x'.repeat(32))).toEqual({ itens: [] });
        for (const p of [() => minha(semBanco).confirmarEmTarefas(de(randomUUID()), 'treino', randomUUID(), {}), () => minha(semBanco).confirmarNaPagina('x', 'treino', randomUUID(), {})])
          expect((await recusou(p))[1]).toBe('SAUDE_INDISPONIVEL');
      } finally {
        process.env.SAUDE_E_SEGURANCA = '1';
      }
    });
  });

  describe('o texto do extintor', () => {
    it('vai com as três frases; o dia só entra quando ela confirma, e no mesmo dia não vai outra vez', async () => {
      const { presidente, gerenteDoNorte, gente } = await comDois();
      const g = await celular().extintor(gerenteDoNorte, banco.norte.id, gente.luana, { pedido: randomUUID() });
      expect(g.gaveta!.treinos.find((x) => x.chave === 'treino:extintor')!.texto).toMatch(/^Para ler desde \d\d\/\d\d\/\d{4}\. Ainda não leu\.$/);
      expect((await banco.trilha('extintor'))[0]).toEqual({ detalhe: { pessoa: 'Luana' }, de: gente.luana, loja: banco.norte.id });
      const [item] = (await minha().emTarefas(de(gente.luana))).itens;
      expect(item).toEqual({
        que: 'treino', id: item.id, titulo: 'Extintor e saída', texto: 'Leia antes do próximo turno. No fim, toque em "Li e entendi".',
        licao: ['Onde ficam os extintores e qual serve para o quê.', 'Por onde sair, e onde a equipe se encontra.', 'Nunca apagar fogo de óleo com água.'], botao: 'Li e entendi',
      });
      expect(await linha('sst_treino', item.id)).toMatchObject({ como: 'leitura', dia: null, licao: 1, ensinou: null });
      await minha().confirmarEmTarefas(de(gente.luana), 'treino', item.id, {});
      expect(await linha('sst_treino', item.id)).toMatchObject({ dia: '2027-02-23', confirmado_como: 'celular' });
      expect((await abrir(presidente, gente.luana)).treinos.find((x) => x.chave === 'treino:extintor')).toMatchObject({ texto: 'Leu e confirmou em 23/02/2027.', selo: { texto: 'Feito' } });
      expect((await banco.trilha('confirmou'))[0].detalhe).toEqual({ pessoa: 'Luana', confirmou: 'treino do extintor', dia: '2027-02-23' });
      expect(await recusou(celular().extintor(presidente, null, gente.luana, { pedido: randomUUID() }))).toEqual([409, 'LEU_HOJE', 'Luana já leu hoje.']);
    });

    it('um só espera por ela: mandar de novo não faz outro, e o texto antigo dá lugar ao de hoje, com quem mandou', async () => {
      const { presidente, gente } = await comDois();
      const dela = () => q(`select licao, desfeito_por_nome as saiu, anotado_por_nome as por from sst_treino where colaborador_id = $1 and treino = 'extintor' order by ordem`, [gente.luana]);
      const antigo = { tenant_id: T, colaborador_id: gente.luana, treino: 'extintor', como: 'leitura', licao: 2, pedido: randomUUID(), anotado_por_nome: 'Rui' };
      await banco.novo('sst_treino', antigo);
      const corpo = { pedido: randomUUID() };
      await celular().extintor(presidente, null, gente.luana, corpo);
      const agora = [{ licao: 2, saiu: 'Paula Presidente', por: 'Rui' }, { licao: 1, saiu: null, por: 'Paula Presidente' }];
      expect(await dela()).toEqual(agora);
      const trilhas = await banco.naTrilha('extintor');
      for (const pedido of [corpo.pedido, randomUUID()]) await celular().extintor(presidente, null, gente.luana, { pedido });
      expect([await dela(), await banco.naTrilha('extintor')]).toEqual([agora, trilhas]);
      // O mesmo toque para outra pessoa, e dois aparelhos ao mesmo tempo.
      expect((await recusou(celular().extintor(presidente, null, gente.teo, corpo)))[1]).toBe('PEDIDO_USADO');
      expect(codigos(await banco.juntas(...[1, 2].map(() => () => celular().extintor(presidente, null, gente.diego, { pedido: randomUUID() }))))).toEqual(['feito', 'feito']);
      expect((await q(`select count(*)::int as n from sst_treino where colaborador_id = $1 and dia is null`, [gente.diego]))[0].n).toBe(1);
    });
  });

  describe('a mensagem que a chama', () => {
    it('na conversa aberta, o texto com o link; fora dela, o modelo da convocação; e a resposta nunca traz o link', async () => {
      const { presidente, gente } = await comDois();
      await banco.whatsapp('cloud', 'aprovado');
      await telefone(gente.luana, '(21) 90000-0001');
      await telefone(gente.teo, '(21) 90000-0002');
      await banco.escreveu('5521900000001');
      const [comTexto, comModelo] = [await celular().extintor(presidente, null, gente.luana, { pedido: randomUUID() }), await celular().pedir(presidente, null, gente.teo, {})];
      expect([comTexto.mandou, comTexto.feito, comModelo.mandou, comModelo.feito]).toEqual([true, 'Mandado para o celular de Luana.', true, 'Mandado para o celular de Téo.']);
      const [texto, modelo] = zap.saidas;
      expect([texto.empresa, texto.para, modelo.para]).toEqual([T, '5521900000001', '5521900000002']);
      expect(texto.conteudo.texto).toMatch(
        /^📋 Burger da Praça · Loja Norte avisa:\nLuana, falta você confirmar: texto do extintor e bota antiderrapante\. Confirme só o que for verdade\.\nÉ no link abaixo\.\nhttps?:\/\/\S+\/t\/\S+$/,
      );
      expect(modelo.conteudo).toEqual({
        modelo: 'convocacao_aviso', botoes: { payloads: [], urlSufixo: expect.stringMatching(/^[\w-]{32}$/) },
        variaveis: ['Burger da Praça · Loja Centro', 'Téo, falta você confirmar: treino do moedor. Confirme só o que for verdade. É na mesma página dos seus turnos.'],
      });
      // O link é dela: nem quem pediu, nem a trilha.
      const doRegem = JSON.stringify([comTexto, comModelo, await q(`select * from audit_log where tenant_id = $1`, [T])]);
      for (const s of zap.saidas) expect(doRegem).not.toContain(codigoDe(s));
      expect(semSorteio(doRegem)).not.toMatch(/\/t\/|90000/);
      expect((await banco.trilha('pedir')).slice(0, 2).map((x) => x.detalhe)).toEqual([{ pessoa: 'Téo', itens: 'treino do moedor' }, { pessoa: 'Luana', itens: 'texto do extintor, bota antiderrapante' }]);
    });

    it('a página do link: a pessoa confirma sem login, e o link errado, vencido ou de quem saiu tem a mesma resposta', async () => {
      const { presidente, gente, treino, luva } = await comDois();
      await banco.whatsapp('cloud', 'aprovado');
      await telefone(gente.teo, '(21) 90000-0002');
      await celular().pedir(presidente, null, gente.teo, {});
      const codigo = codigoDe(zap.saidas[0]);
      expect((await minha().naPagina(codigo)).itens.map((x) => x.titulo)).toEqual(['Treino do moedor']);
      expect(await recusou(minha().confirmarNaPagina(codigo, 'entrega', luva, {}))).toEqual(NAO_ESPERA);
      expect(await minha().confirmarNaPagina(codigo, 'treino', treino, {})).toEqual({ feito: 'Confirmado.', repetida: false, itens: [] });
      expect((await linha('sst_treino', treino)).confirmado_como).toBe('pagina');
      expect((await q(`select actor_id::text as id, actor_perfil as perfil, actor_tipo as tipo, origem from audit_log where tenant_id = $1 and acao = 'saude_trabalho_confirmou' order by seq desc limit 1`, [T]))[0]).toEqual({
        id: gente.teo, perfil: null, tipo: 'colaborador', origem: 'pagina',
      });
      const venceu = async (c: string) => {
        for (const p of [() => minha().naPagina(c), () => minha().confirmarNaPagina(c, 'treino', treino, {})]) expect((await p().catch((e: any) => e)).getResponse()).toEqual({ message: 'Este link venceu.', vencido: true });
      };
      await venceu('x'.repeat(32));
      await venceu('curto');
      await q(`update trabalhador_link set vence_em = now() - interval '1 minute' where colaborador_id = $1`, [gente.teo]);
      await venceu(codigo);
      await q(`update trabalhador_link set vence_em = now() + interval '1 day' where colaborador_id = $1`, [gente.teo]);
      await banco.saiu(gente.teo, '2027-02-20');
      await venceu(codigo);
    });

    it('dois toques mandam uma só; quem saiu, a pessoa de outra loja e quem só lê não mandam nenhuma', async () => {
      const { presidente, gerente, gerenteDoNorte, gente } = await comDois();
      await banco.whatsapp('cloud', 'aprovado');
      await telefone(gente.teo, '(21) 90000-0002');
      const r = await banco.juntas(...[1, 2].map(() => () => celular().pedir(presidente, null, gente.teo, {})));
      expect(r.map((x) => (x.status === 'fulfilled' ? x.value.feito : x.reason)).sort()).toEqual([
        'Já pedi uma mensagem para o celular de Téo há menos de 2 minutos. Tudo o que falta está na mesma página.', 'Mandado para o celular de Téo.',
      ]);
      expect([zap.saidas.length, (await links(gente.teo)).length]).toEqual([1, 1]);
      // Dois minutos depois, vai outra.
      await q(`update trabalhador_link set criado_em = clock_timestamp() - interval '3 minutes' where colaborador_id = $1`, [gente.teo]);
      expect((await celular().pedir(gerente, banco.centro.id, gente.teo, {})).mandou).toBe(true);

      expect(await recusou(celular().pedir(gerenteDoNorte, banco.norte.id, gente.teo, {}))).toEqual(NAO_ESTA);
      expect(await recusou(celular().extintor(gerenteDoNorte, banco.norte.id, gente.teo, { pedido: randomUUID() }))).toEqual(NAO_ESTA);
      expect((await recusou(celular().pedir(suporteDe(gerente), banco.centro.id, gente.teo, {})))[1]).toBe('SO_LEITURA');
      expect((await recusou(celular().pedir(presidente, null, gente.teo, { telefone: '5521900000009' })))[1]).toBe('CORPO_INVALIDO');
      expect((await recusou(celular().extintor(presidente, null, gente.teo, { pedido: randomUUID(), texto: 'x' })))[1]).toBe('CORPO_INVALIDO');
      expect(await recusou(celular().pedir(presidente, null, gente.rafael, {}))).toEqual([409, 'NADA_ESPERA', 'Nada espera Rafael confirmar no celular.']);
      await banco.saiu(gente.teo, '2027-02-20');
      expect((await recusou(celular().pedir(presidente, null, gente.teo, {})))[1]).toBe('JA_SAIU');
      expect(zap.saidas).toHaveLength(2);
    });

    it('quando não sai, diz por quê e o que fazer, e o link que ninguém recebeu some: dá para mandar de novo na hora', async () => {
      const { presidente, gente } = await comDois();
      const pedir = async () => {
        const r = await celular().pedir(presidente, null, gente.teo, {});
        return [r.mandou, r.feito, (await links(gente.teo)).length];
      };
      const EM_TAREFAS = 'Quem entra no Regem também confirma em Tarefas';
      const NO_PAPEL = 'Para os outros, dá para assinar no papel: o presidente muda em Configurações › Saúde e segurança.';
      expect(await pedir()).toEqual([false, `Não saiu: Téo não tem um celular no cadastro. Ponha o número em Cadastros › Colaboradores. ${EM_TAREFAS}.`, 0]);
      await telefone(gente.teo, '(21) 90000-0002');
      expect(await pedir()).toEqual([false, `Não saiu: a loja não tem o WhatsApp oficial ligado ao Regem. ${EM_TAREFAS}. ${NO_PAPEL}`, 0]);
      await banco.whatsapp('evolution');
      expect(await pedir()).toEqual([false, `Não saiu: o WhatsApp da loja é por QR Code, e por ele o Regem não começa conversa. ${EM_TAREFAS}. ${NO_PAPEL}`, 0]);
      expect(zap.modelosPedidos).toEqual([]);
      await q(`delete from cardapio_config where tenant_id = $1`, [T]);
      await banco.whatsapp('cloud');
      expect(await pedir()).toEqual([false, `Não saiu: a Meta ainda não liberou a mensagem, e Téo não escreveu para a loja nas últimas 24 horas. Mande de novo amanhã. ${EM_TAREFAS}.`, 0]);
      expect(zap.modelosPedidos).toEqual(['convocacao_aviso']);
      await banco.escreveu('5521900000002');
      await banco.novo('robo_pausa', { tenant_id: T, telefone: '5521900000002', telefone_chave: '21900000002', ate: new Date(Date.now() + 400 * 86_400_000), motivo: 'manual' });
      expect((await pedir()).slice(0, 2)).toEqual([false, 'Não saiu: alguém da equipe está na conversa com Téo agora. Mande de novo daqui a pouco.']);
      await q(`delete from robo_pausa where tenant_id = $1`, [T]);
      // A Meta que não responde pode ter mandado: o link fica, e a segunda espera.
      zap.recusa = true;
      expect(await pedir()).toEqual([false, 'O WhatsApp da loja não confirmou o envio. Pergunte a Téo se chegou, antes de mandar de novo.', 1]);
      zap.recusa = false;
      expect((await pedir())[1]).toMatch(/^Já pedi uma mensagem para o celular de Téo há menos de 2 minutos\./);
      await q(`delete from trabalhador_link where colaborador_id = $1`, [gente.teo]);
      expect(await pedir()).toEqual([true, 'Mandado para o celular de Téo.', 1]);
      expect(zap.saidas).toHaveLength(1);
    });

    it('a mensagem que saiu não se desfaz com a trilha que falha, e a leitura do canal que falha vira frase', async () => {
      const { presidente, gente } = await comDois();
      await banco.whatsapp('cloud', 'aprovado');
      await telefone(gente.teo, '(21) 90000-0002');
      expect(await celular(banco.db, banco.semTrilha).pedir(presidente, null, gente.teo, {})).toMatchObject({ mandou: true });
      expect(zap.saidas).toHaveLength(1);
      await q(`delete from trabalhador_link where colaborador_id = $1`, [gente.teo]);
      expect(await celular(banco.queFalha('from cardapio_config c')).pedir(presidente, null, gente.teo, {})).toMatchObject({ mandou: false, feito: expect.stringMatching(/^O WhatsApp da loja não confirmou/) });
      expect(zap.saidas).toHaveLength(1);
    });
  });
}
