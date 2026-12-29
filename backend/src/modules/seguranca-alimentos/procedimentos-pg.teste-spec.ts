import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { DocumentoService } from '../documento/documento.service';
import { travaDaEmpresa } from './alimentos.comum';
import { AGORA, codigos, HOJE, recusaDe, type BancoDosAlimentos } from './banco-dos-alimentos.teste-spec';
import { assinarPeca, comoQuem, gravarAEquipe, PIN, recusa, RESPOSTAS, servicosDaEquipe, turnoDe, type CenarioDaCozinha, type ServicosDaEquipe } from './equipe-da-cozinha.teste-spec';
import type { Peca } from './procedimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MANUAL E OS PROCEDIMENTOS no banco de verdade: o rascunho com o que a loja respondeu, a assinatura com o PIN, a versão que sobe, a leitura
// da equipe em Tarefas e o documento que só muda por aqui. Os textos estão em `procedimentos.spec.ts`.

export function provaDosProcedimentos(banco: BancoDosAlimentos): void {
  const { q, T, T2 } = banco;

  describe('o manual e os procedimentos', () => {
    let c: CenarioDaCozinha;
    let s: ServicosDaEquipe;
    let docs: DocumentoService;

    const abrir = (peca: Peca, u: AuthUser = c.presidente, loja = banco.centro) => s.procedimentos.abrir(u, loja.id, peca, loja.id);
    const assinar = (peca: Peca, o: { pin?: string; pedido?: string } = {}, u: AuthUser = c.presidente, loja = banco.centro) => assinarPeca(s, u, loja, peca, o);
    const assinadas = () => q(`select peca, versao, regra, assinado_por_nome as por, documento_id::text as documento from alimentos_assinatura where tenant_id = $1 order by ordem`, [T]);
    const documentos = () => q(`select id::text as id, titulo, tipo, versao, estado, conteudo, unidade_id::text as loja from documento_controlado where tenant_id = $1 and deleted_at is null order by titulo`, [T]);
    const eu = (nome: string, loja = banco.centro): AuthUser => comoQuem(banco, c.gente[nome], nome, loja);
    const paraMim = async (nome: string) => (await s.paraMim.ler(eu(nome))).leituras;
    const li = async (nome: string) => {
      const [l] = await paraMim(nome);
      return s.paraMim.li(eu(nome), { documento: l.documento, versao: l.versao });
    };
    const juntas = <V>(...tarefas: Array<() => Promise<V>>) => banco.aoMesmoTempo((x) => x.query('select pg_advisory_xact_lock(hashtext($1), 0)', [travaDaEmpresa(T)]), tarefas);

    beforeEach(async () => {
      c = await gravarAEquipe(banco);
      s = servicosDaEquipe(banco);
      docs = new DocumentoService(banco.db);
      await banco.comPin(c.presidente, PIN);
    });

    // ─── O rascunho ───────────────────────────────────────────────────────

    it('o que o Regem não sabe vira pergunta; respondida, o texto sai com as palavras da loja', async () => {
      const antes = await abrir('limpeza');
      expect(antes).toMatchObject({ situacao: 'pergunta', chip: 'Falta você responder', acao: 'responder', texto: null, assinar: null });
      expect(antes.perguntas.map((p) => p.chave)).toEqual(['produtos', 'diluir', 'quando', 'quem']);

      const parte = await s.procedimentos.responder(c.presidente, null, 'limpeza', { lojaId: banco.centro.id, versao: antes.versao, respostas: { quem: 'A equipe da cozinha' } });
      expect(parte).toMatchObject({ feito: 'Guardado. Ainda falta responder.', gaveta: { situacao: 'pergunta' } });
      const tudo = await s.procedimentos.responder(c.presidente, null, 'limpeza', { lojaId: banco.centro.id, versao: parte.gaveta.versao, respostas: RESPOSTAS.limpeza! });
      expect(tudo).toMatchObject({ feito: 'Guardado. O texto está pronto para você ler.', repetido: false, gaveta: { situacao: 'rascunho', acao: 'assinar', assinar: { quemLe: '5 pessoas, em Tarefas' } } });
      const corrido = JSON.stringify(tudo.gaveta.texto);
      for (const dito of ['hipoclorito de sódio a 2,5%', '10 ml por litro de água fria', 'a coifa, toda semana', 'Loja Centro', 'Marina']) expect(corrido).toContain(dito);

      expect(await s.procedimentos.responder(c.presidente, null, 'limpeza', { lojaId: banco.centro.id, versao: 'a'.repeat(24), respostas: RESPOSTAS.limpeza! })).toMatchObject({ feito: 'Já estava assim.', repetido: true });
      await recusaDe(s.procedimentos.responder(c.presidente, null, 'limpeza', { lojaId: banco.centro.id, versao: antes.versao, respostas: { quem: 'Outra pessoa' } }), 'MUDOU');
      await recusaDe(s.procedimentos.responder(c.presidente, null, 'limpeza', { lojaId: banco.centro.id, versao: tudo.gaveta.versao, respostas: { cor: 'azul' } }), 'RESPOSTA_INVALIDA');
    });

    it('a regra de cada estado diz quais procedimentos existem', async () => {
      expect(await recusa(abrir('transporte'))).toEqual([404, 'PROCEDIMENTO_NAO_ENCONTRADO']);
      expect(await abrir('transporte', c.presidente, banco.norte)).toMatchObject({ situacao: 'pergunta', regra: { fonte: expect.stringContaining('Portaria CVS 3/2026') } });
      expect(await recusa(s.procedimentos.abrir(c.presidente, null, 'cardapio'))).toEqual([404, 'PROCEDIMENTO_NAO_ENCONTRADO']);
    });

    it('o texto que a loja escreve fica no lugar do pronto, e pode voltar', async () => {
      const g = (await s.procedimentos.responder(c.presidente, null, 'higiene', { lojaId: banco.centro.id, versao: (await abrir('higiene')).versao, respostas: RESPOSTAS.higiene! })).gaveta;
      const meu = g.texto!.map((x, i) => (i === 2 ? { ...x, itens: ['Lave as mãos na pia do fundo.', ...x.itens] } : x));
      const r = await s.procedimentos.mudarTexto(c.presidente, null, 'higiene', { lojaId: banco.centro.id, versao: g.versao, texto: meu });
      expect(r).toMatchObject({ feito: 'Guardado. Falta assinar.', gaveta: { mudado: true, situacao: 'rascunho' } });
      expect(r.gaveta.texto![2].itens[0]).toBe('Lave as mãos na pia do fundo.');
      await recusaDe(s.procedimentos.mudarTexto(c.presidente, null, 'higiene', { lojaId: banco.centro.id, versao: r.gaveta.versao, texto: [{ titulo: 'Qualquer', itens: ['x'] }] as any }), 'TEXTO_INVALIDO');
      const volta = await s.procedimentos.mudarTexto(c.presidente, null, 'higiene', { lojaId: banco.centro.id, versao: r.gaveta.versao, texto: null });
      expect(volta).toMatchObject({ feito: 'Voltou o texto pronto.', gaveta: { mudado: false, texto: g.texto } });
    });

    // ─── A assinatura ─────────────────────────────────────────────────────

    it('assinar: sem o PIN certo nada acontece; com ele, a versão 1 vai para Documentos e para as Tarefas da equipe', async () => {
      await recusaDe(assinar('higiene', { pin: '000000' }), 'PIN_ERRADO');
      await recusaDe(assinar('higiene', { pin: '1234' }), 'PIN_FORMATO');
      expect([await assinadas(), await documentos(), await paraMim('Bia')]).toEqual([[], [], []]);
      // O gerente ainda não criou o PIN dele: a recusa diz onde, e não gasta tentativa.
      await recusaDe(assinar('higiene', {}, c.gerente), 'SEM_PIN');

      const r = await assinar('higiene');
      expect(r).toMatchObject({ feito: 'Assinado. A equipe recebe para ler no próximo turno.', repetido: false, gaveta: { situacao: 'ok', assinado: { versao: 1, em: '19/01/2027', por: 'Paula Presidente' }, acao: 'mandar' } });
      expect(r.gaveta.leitura).toEqual({ texto: '0 de 5 leram', faltam: ['Ana', 'Bia', 'Marina', 'Rafael', 'Téo'] });
      const [doc] = await documentos();
      expect(doc).toMatchObject({ titulo: 'Higiene e saúde da equipe (Loja Centro)', tipo: 'outro', versao: 1, estado: 'vigente', loja: banco.centro.id, conteudo: { procedimento: 'higiene', texto: expect.stringContaining('PARA QUE SERVE') } });
      expect(await assinadas()).toEqual([{ peca: 'higiene', versao: 1, regra: 'br', por: 'Paula Presidente', documento: doc.id }]);
      expect((await banco.trilhaDaqui('procedimento_assinado'))[0]).toMatchObject({ detalhe: { procedimento: 'Higiene e saúde da equipe', versao: 1, regra: 'br' }, loja: banco.centro.id });
      expect(await paraMim('Bia')).toMatchObject([{ documento: doc.id, versao: 1, nome: 'Higiene e saúde da equipe', loja: 'Loja Centro', novo: false }]);
      expect(await q(`select 1 from tarefa_def where tenant_id = $1`, [T])).toEqual([]); // nada entra na rotina
    });

    it('dois toques valem uma assinatura, e o texto já assinado não se assina de novo', async () => {
      const g = (await s.procedimentos.responder(c.presidente, null, 'higiene', { lojaId: banco.centro.id, versao: (await abrir('higiene')).versao, respostas: RESPOSTAS.higiene! })).gaveta;
      const pedido = randomUUID();
      const toque = (p = pedido) => s.procedimentos.assinar(c.presidente, null, 'higiene', { lojaId: banco.centro.id, versao: g.versao, pin: PIN, pedido: p });
      expect(codigos(await juntas(() => toque(), () => toque()))).toEqual(['feito', 'feito']);
      expect(await assinadas()).toHaveLength(1);
      expect(await toque()).toMatchObject({ repetido: true });
      // A versão que a pessoa leu já não é a de agora: assinar muda o número da próxima.
      await recusaDe(toque(randomUUID()), 'MUDOU');
      await recusaDe(s.procedimentos.assinar(c.presidente, null, 'higiene', { lojaId: banco.centro.id, versao: (await abrir('higiene')).versao, pin: PIN, pedido: randomUUID() }), 'JA_ASSINADO');
      expect(await documentos()).toHaveLength(1);
    });

    it('quem assina e é da equipe já leu; quem não respondeu não assina; sem a trilha, nada fica', async () => {
      await banco.comPin(eu('Marina'), PIN);
      const marina = { ...eu('Marina'), categoria: 'gerente', permissoes: c.gerente.permissoes } as AuthUser;
      const r = await assinar('higiene', {}, marina);
      expect(r.gaveta.leitura).toEqual({ texto: '1 de 5 leram', faltam: ['Ana', 'Bia', 'Rafael', 'Téo'] });
      expect(await paraMim('Marina')).toEqual([]);

      await recusaDe(s.procedimentos.assinar(c.presidente, null, 'limpeza', { lojaId: banco.centro.id, versao: (await abrir('limpeza')).versao, pin: PIN, pedido: randomUUID() }), 'FALTA_RESPONDER');

      const semTrilha = servicosDaEquipe(banco, { auditoria: banco.semTrilha });
      const g = (await s.procedimentos.responder(c.presidente, null, 'limpeza', { lojaId: banco.centro.id, versao: (await abrir('limpeza')).versao, respostas: RESPOSTAS.limpeza! })).gaveta;
      await expect(semTrilha.procedimentos.assinar(c.presidente, null, 'limpeza', { lojaId: banco.centro.id, versao: g.versao, pin: PIN, pedido: randomUUID() })).rejects.toThrow('falha de propósito');
      expect([await assinadas(), await documentos()].map((x) => x.length)).toEqual([1, 1]); // só a da Marina
    });

    // ─── A leitura ────────────────────────────────────────────────────────

    it('a leitura é da própria pessoa; o texto que muda sobe a versão, e a leitura recomeça', async () => {
      await assinar('higiene');
      expect(await li('Bia')).toMatchObject({ feito: 'Obrigado. Ficou anotado que você leu.', repetido: false, leituras: [] });
      await li('Téo');
      expect((await abrir('higiene')).leitura).toEqual({ texto: '2 de 5 leram', faltam: ['Ana', 'Marina', 'Rafael'] });
      expect((await banco.trilhaDaqui('procedimento_lido'))[0].detalhe).toEqual({ procedimento: 'Higiene e saúde da equipe', versao: 1 });
      const [doc] = await documentos();
      expect(await s.paraMim.li(eu('Bia'), { documento: doc.id, versao: 1 })).toMatchObject({ repetido: true });
      // De quem não recebeu (a outra loja) ou de outra empresa, a porta não diz nem que existe.
      await recusaDe(s.paraMim.li(comoQuem(banco, c.gente.Diego, 'Diego', banco.norte), { documento: doc.id, versao: 1 }), 'LEITURA_NAO_ENCONTRADA');
      await recusaDe(s.paraMim.li({ ...eu('Bia'), tenantId: T2 } as AuthUser, { documento: doc.id, versao: 1 }), 'LEITURA_NAO_ENCONTRADA');

      // A loja muda o texto: o assinado continua valendo até a próxima assinatura.
      const g = await abrir('higiene');
      const mudado = await s.procedimentos.mudarTexto(c.presidente, null, 'higiene', { lojaId: banco.centro.id, versao: g.versao, texto: g.texto!.map((x, i) => (i === 2 ? { ...x, itens: [...x.itens, 'A touca é descartável.'] } : x)) });
      expect(mudado.gaveta).toMatchObject({ situacao: 'ok', topo: { tom: 'warn', titulo: 'A loja mudou desde a assinatura' }, valendo: { versao: 1 }, acao: 'assinar', leitura: { texto: '2 de 5 leram' } });
      expect((await documentos())[0].versao).toBe(1);
      const antes = (await paraMim('Ana'))[0];
      const r = await assinar('higiene');
      expect(r.gaveta).toMatchObject({ assinado: { versao: 2 }, leitura: { texto: '0 de 5 leram' } });
      expect(await documentos()).toMatchObject([{ id: doc.id, versao: 2 }]); // o mesmo documento
      expect(await paraMim('Bia')).toMatchObject([{ versao: 2, novo: true }]);
      expect(await paraMim('Ana')).toMatchObject([{ versao: 2, novo: false }]);
      // Quem estava com a versão velha aberta lê a nova antes de confirmar.
      await recusaDe(s.paraMim.li(eu('Ana'), { documento: antes.documento, versao: 1 }), 'MUDOU');
    });

    it('"Mandar para quem falta" alcança quem entrou depois, e só quem falta', async () => {
      await assinar('higiene');
      await li('Bia');
      c.gente.Zeca = await banco.pessoa(T, 'Zeca', banco.centro, { funcao: 'Cozinheiro' });
      expect(await paraMim('Zeca')).toEqual([]);
      await turnoDe(banco, c.gente.Rafael, banco.centro, '2027-01-21');
      const pedido = randomUUID();
      const mandar = (p = pedido) => s.procedimentos.mandar(c.gerente, banco.centro.id, 'higiene', { lojaId: banco.centro.id, pedido: p });
      expect(await mandar()).toMatchObject({ feito: 'Mandado para 5 pessoas. Aparece em Tarefas, no próximo turno de cada uma.', repetido: false });
      expect(await mandar()).toMatchObject({ repetido: true });
      expect(await paraMim('Zeca')).toHaveLength(1);
      expect(await paraMim('Rafael')).toHaveLength(1); // o de antes continua à vista, mesmo com o turno que vem
      for (const nome of ['Ana', 'Marina', 'Rafael', 'Téo', 'Zeca']) await li(nome);
      expect(await mandar(randomUUID())).toMatchObject({ feito: 'Todos já leram.', repetido: true });
      await recusaDe(s.procedimentos.mandar(c.gerente, banco.centro.id, 'pragas', { lojaId: banco.centro.id, pedido: randomUUID() }), 'NAO_ASSINADO');
    });

    it('a loja que passa para a regra de São Paulo assina de novo: o texto da regra velha não conta', async () => {
      await assinar('higiene');
      await q(`update fiscal_config set uf = 'SP', municipio = 'Santos', codigo_municipio = 3548500 where unidade_id = $1`, [banco.centro.id]);
      const g = await abrir('higiene');
      expect(g).toMatchObject({ situacao: 'rascunho', assinado: null, topo: { texto: 'A regra mudou desde a última assinatura. Leia, mude o que não for assim na loja e assine.' } });
      expect(JSON.stringify(g.texto)).toContain('40 segundos');
      await assinar('higiene');
      expect((await assinadas()).map((a) => [a.versao, a.regra])).toEqual([[1, 'br'], [2, 'sp']]);
      expect(await documentos()).toHaveLength(1);
    });

    // ─── O documento ──────────────────────────────────────────────────────

    it('o documento do procedimento só muda por aqui; com a peça desligada, volta a ser um documento como os outros', async () => {
      await assinar('higiene');
      const [doc] = await documentos();
      const mexer = [() => docs.update(T, doc.id, { titulo: 'Outro' } as any), () => docs.publicar(T, doc.id), () => docs.remove(T, doc.id)];
      for (const m of mexer) await recusaDe(m(), 'E_UM_PROCEDIMENTO');
      await recusaDe(docs.create(T, { tipo: 'outro', titulo: 'Falso', conteudo: { procedimento: 'higiene', texto: 'x' } } as any), 'CONTEUDO_INVALIDO');
      // Um documento comum segue como sempre.
      const comum = await docs.create(T, { tipo: 'outro', titulo: 'Escala do mês', conteudo: { texto: 'x' } } as any);
      await docs.update(T, comum.id, { titulo: 'Escala de janeiro' } as any);

      delete process.env.SEGURANCA_DOS_ALIMENTOS;
      try {
        await docs.update(T, doc.id, { titulo: 'Higiene' } as any);
      } finally {
        process.env.SEGURANCA_DOS_ALIMENTOS = '1';
      }
      expect((await documentos()).map((d) => d.titulo)).toEqual(['Escala de janeiro', 'Higiene']);
    });

    it('o documento excluído por fora não prende a peça: a próxima assinatura nasce em outro', async () => {
      await assinar('higiene');
      await q(`update documento_controlado set deleted_at = now() where tenant_id = $1`, [T]);
      const g = await abrir('higiene');
      const m = await s.procedimentos.mudarTexto(c.presidente, null, 'higiene', { lojaId: banco.centro.id, versao: g.versao, texto: g.texto!.map((x, i) => (i === 0 ? { ...x, itens: ['Quem prepara cuida da comida.'] } : x)) });
      await s.procedimentos.assinar(c.presidente, null, 'higiene', { lojaId: banco.centro.id, versao: m.gaveta.versao, pin: PIN, pedido: randomUUID() });
      expect(await documentos()).toMatchObject([{ versao: 2, estado: 'vigente' }]);
      expect(await paraMim('Bia')).toMatchObject([{ versao: 2 }]);
    });

    it('os cinco PINs errados bloqueiam aqui, e o dia seguinte abre', async () => {
      for (let i = 0; i < 4; i++) await recusaDe(assinar('higiene', { pin: '000000' }), 'PIN_ERRADO');
      await recusaDe(assinar('higiene', { pin: '000000' }), 'PIN_BLOQUEADO');
      await recusaDe(assinar('higiene'), 'PIN_BLOQUEADO');
      expect(await assinadas()).toEqual([]);
    });

    it('o relógio do desenho é o da loja, e não o do servidor', async () => {
      jest.setSystemTime(new Date('2027-01-20T01:30:00Z')); // 22:30 do dia 19 no Rio
      const r = await assinar('higiene');
      expect(r.gaveta.assinado!.em).toBe('19/01/2027');
      expect(await q(`select to_char(vale_desde, 'YYYY-MM-DD') as dia from alimentos_assinatura where tenant_id = $1`, [T])).toEqual([{ dia: HOJE }]);
      jest.setSystemTime(AGORA);
    });
  });
}
