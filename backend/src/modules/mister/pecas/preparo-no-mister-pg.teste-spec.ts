import { randomInt, randomUUID } from 'node:crypto';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import { aCasa } from '../../lucro-do-prato/lucro.semente.teste-spec';
import { HOJE } from '../../quanto-preparar/desenho-do-preparo.teste-spec';
import { AGORA, as, comPreparo, inserir, semearODesenho, servicosDo, type Casa, type Desenho } from '../../quanto-preparar/preparo.semente.teste-spec';
import { PreparoParaAvisarService } from '../../quanto-preparar/preparo-para-avisar.service';
import { PreparoPeloMisterService } from '../../quanto-preparar/preparo-pelo-mister.service';
import { type Dita, titulos } from '../mister-da-saude.teste-spec';
import { mexerNasChaves } from './chaves.teste-spec';
import { type BancoDasPecas, diz, MisterDasPecas, para, propoe, semNbsp, textos, usa } from './mister-das-pecas.teste-spec';
import { AVISOS_DO_PREPARO } from './preparo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUANTO PREPARAR NO MISTER (QP4; chamada pela `mister-pecas-pg.spec.ts`), com as duas lojas do protótipo no banco. É sexta, 14:00, e o gerente é o
// da Loja Norte. O relógio do Regem para na hora da prova e o do banco corre: nada daqui depende do dia em que roda.

const VESPERA = '2027-06-10';
const SEGUNDA = '2027-06-14';

export function provaDoPreparo(banco: () => BancoDasPecas): void {
  describe('o quanto preparar, no Mister', () => {
    let b: BancoDasPecas;
    let m: MisterDasPecas;
    let d: Desenho;
    let avisa: PreparoParaAvisarService;
    let deFabrica: string[];

    beforeAll(async () => {
      const raiz = banco();
      const novaEmpresa = async (nomes: readonly string[] = ['Loja Centro']): Promise<Casa> => {
        const t = randomUUID();
        await inserir(raiz.q, 'empresa', { id: t, nome: 'Rede de Teste' });
        const lojas: string[] = [];
        for (const nome of nomes) lojas.push(await inserir(raiz.q, 'unidade', { tenant_id: t, nome }));
        return comPreparo(raiz as any, aCasa(raiz.q, t, lojas));
      };
      d = await semearODesenho({ q: raiz.q, pool: raiz.pool, novaEmpresa }, randomInt(9_000_000, 9_900_000));
      b = { ...raiz, T: d.t };
      const s = servicosDo(b);
      avisa = new PreparoParaAvisarService(b.db, s.contas);
      m = new MisterDasPecas(b, [[PreparoPeloMisterService, new PreparoPeloMisterService(b.db, s.tela, s.abre, s.dito)], [PreparoParaAvisarService, avisa]]);
      await m.montar();
      deFabrica = (await b.q('select id::text as id from ordem_producao where tenant_id = $1', [d.t])).map((l) => l.id);
    }, 120_000);
    afterAll(() => m?.desmontar());

    /** Cada prova começa com a loja do desenho: sem ordem, anotação nem contagem de outra. */
    beforeEach(async () => {
      await m.zerar();
      await m.semPerfilProprio();
      (avisa as any).leituras.esquecer();
      await b.q('delete from ordem_producao where tenant_id = $1 and not id = any($2::uuid[])', [d.t, deFabrica]);
      await b.q(`delete from preparo_dia where tenant_id = $1 and (dia = $2 or tipo = 'fora')`, [d.t, HOJE]);
      await b.q('update preparo_item set tem_quanto = null, tem_saiu = null, tem_dia = null, tem_em = null, tem_por_nome = null where tenant_id = $1 and item_id = $2', [d.t, d.de.burger.item]);
      await b.q(`delete from movimento_estoque where tenant_id = $1 and data = $2 and item_id = $3`, [d.t, HOJE, d.de.burger.item]);
      await m.ligar(d.presidente, 'Dono');
      await m.ligar(d.gerente, 'Gerente');
      jest.setSystemTime(AGORA);
    });

    const ordens = (loja = d.lojas.n): Promise<Array<{ nome: string; quantidade: number; obs: string | null }>> =>
      b.q(
        `select f.nome, o.quantidade_planejada::float8 as quantidade, o.obs from ordem_producao o join ficha_tecnica f on f.id = o.ficha_id
          where o.tenant_id = $1 and o.unidade_id = $2 and o.data_producao = $3 and o.deleted_at is null and not o.id = any($4::uuid[]) order by f.nome, o.quantidade_planejada`, [d.t, loja, HOJE, deFabrica],
      );
    const proporAsOrdens = async (doPreparo: unknown = {}, quem = d.gerente, mais: Record<string, unknown> = {}) =>
      (await m.escreve(quem, 'abre as ordens', propoe('preparo_abrir', { doPreparo, ...mais }), diz('A lista chega logo abaixo.')))[1];
    const linhasDe = (x: Dita): string[] => semNbsp(x.texto).split('\n').filter(Boolean);
    /** O que o gerente contou que tem pronto agora. */
    const temHamburguer = (quanto: number, saiu = 0): Promise<unknown> =>
      b.q(`update preparo_item set tem_quanto = $3, tem_saiu = $4, tem_dia = $5, tem_em = $6, tem_por_nome = 'Quem olhou' where tenant_id = $1 and unidade_id = $2 and item_id = $7`, [
        d.t, d.lojas.n, quanto, saiu, HOJE, new Date().toISOString(), d.de.burger.item,
      ]);

    describe('a conversa', () => {
      it('"o que tem de fazer hoje?": a loja de quem pergunta, o que se oferece, o que só se mostra e a data de amanhã, sem valor nenhum', async () => {
        const [resposta] = await m.escreve(d.gerente, 'o que tem de fazer hoje?', usa('quanto_preparar'), diz('Está aí.'));
        expect(resposta.texto).toContain('/ordens-producao');
        const lido = m.oQueAIaLeu();
        expect(lido.lojas).toHaveLength(1);
        const [loja] = lido.lojas;
        expect(loja.hoje).toBe('sexta, 11/06');
        expect(loja.paraAbrir.map((l: string) => l.split(':')[0])).toEqual(['Molho da casa', 'Filé de frango marinado', 'Hambúrguer de 150 g', 'Batata cortada']);
        expect(loja.paraAbrir[2]).toBe('Hambúrguer de 150 g: 100 un, pronto até 17:30 (começar às 16:25). Devem sair 100 un, tem 8 un no estoque.');
        expect(loja.soMostro.join('\n')).toMatch(/Cebola caramelizada: 4,5 kg[^]*em teste até 17\/06\. Faltam 6 dias[^]*Brownie: 20 un[^]*repetir a semana passada erra 10%, e a conta erra 14%/);
        expect(loja.dataDeAmanha).toMatch(/^Dia dos Namorados: a loja já viveu 1 vez, com 12% a mais\. Não está na conta: a pessoa pode mandar contar/);
        expect(JSON.stringify(lido)).not.toMatch(/R\$|custo/i);
      });

      it('o presidente, sem loja escolhida, lê as duas; "por que tanto?" abre a conta com os dias que entraram e os de fora', async () => {
        await m.escreve(d.presidente, 'e hoje?', usa('quanto_preparar'), diz('Está aí.'));
        expect(m.oQueAIaLeu().lojas.map((l: any) => l.loja)).toEqual(['Loja Centro', 'Loja Norte']);
        await m.escreve(d.gerente, 'por que tanto hambúrguer?', usa('quanto_preparar', { assuntoDoPreparo: 'conta', qualItem: 'hamburguer' }), diz('É a média das sextas.'));
        const [c] = m.oQueAIaLeu().contas;
        expect(c).toMatchObject({ item: 'Hambúrguer de 150 g', fazer: '100 un', diasParecidosSao: 'As sextas das últimas 8 semanas', vaiEm: expect.arrayContaining(['Duplo da Praça']) });
        expect(c.aConta.join('\n')).toMatch(/Média de \d dias parecidos: \d+ un[^]*Folga de 5%[^]*Já tem: menos 8 un[^]*receita inteira, que rende 5 un/);
        expect(c.diasQueEntraram.length + c.diasDeFora.length).toBe(8);
        expect(c.diasDeFora.join('\n')).toMatch(/ficou de fora \(/);
      });

      it('abrir: a mensagem mostra cada quantidade, nada existe antes do toque, e o segundo toque não abre de novo', async () => {
        const pergunta = await proporAsOrdens({ itens: [{ qualItem: 'hambúrguer', quantoFazer: 110, porque: 'grupo ou excursão' }] });
        expect(linhasDe(pergunta)).toEqual([
          'Abrir 4 ordens do preparo de sexta, 11/06, Loja Norte.', 'Molho da casa: 7 kg, pronto até 17:00 (começar às 16:15)', 'Filé de frango marinado: 5 kg, pronto até 17:00 (começar às 16:20)',
          'Hambúrguer de 150 g: 110 un, pronto até 17:30 (começar às 16:25). A conta pedia 100 un. O dia de hoje não entra na conta deste item', 'Batata cortada: 25 kg, pronto até 18:00 (começar às 16:40)',
          'Abro? A pergunta vale por 1 hora.',
        ]);
        expect([titulos(pergunta), await ordens()]).toEqual([['Abrir as ordens', 'Agora não'], []]);

        expect(textos(await m.toca(d.gerente, pergunta, 'Abrir as ordens'))).toEqual(['Abrindo agora…', expect.stringMatching(/^✅ Feito às \d\d:\d\d\. 4 ordens abertas: Molho da casa \(7 kg\), Filé de frango marinado \(5 kg\), Batata cortada \(25 kg\) e Hambúrguer de 150 g \(110 un\)\./)]);
        const feitas = [['Batata cortada', 25], ['Filé de frango marinado', 5], ['Hambúrguer de 150 g', 110], ['Molho da casa', 7]];
        expect((await ordens()).map((o) => [o.nome, o.quantidade])).toEqual(feitas);
        // O grupo é só de hoje: o dia não ensina a conta deste item.
        expect(await b.q(`select motivo from preparo_dia where tenant_id = $1 and dia = $2 and tipo = 'fora'`, [d.t, HOJE])).toEqual([{ motivo: expect.stringMatching(/grupo/i) }]);

        expect(textos(await m.toca(d.gerente, pergunta, 'Abrir as ordens'))).toEqual(['Essa pergunta já foi respondida.']);
        expect((await ordens()).map((o) => [o.nome, o.quantidade])).toEqual(feitas);
      });

      it('duas pessoas com a mesma lista: um efeito só, e a segunda sabe como ficou', async () => {
        const doGerente = await proporAsOrdens();
        const doDono = await proporAsOrdens({}, d.presidente, { loja: 'Loja Norte' });
        expect(linhasDe(doDono)[0]).toBe('Abrir 4 ordens do preparo de sexta, 11/06, Loja Norte.');
        await m.toca(d.gerente, doGerente, 'Abrir as ordens');
        const [, depois] = textos(await m.toca(d.presidente, doDono, 'Abrir as ordens'));
        expect(depois).toMatch(/Hambúrguer de 150 g/);
        expect(await ordens()).toHaveLength(4);
      });

      it('a situação mudou entre a mensagem e o toque: nada se abre, e a resposta diz como está agora', async () => {
        const pergunta = await proporAsOrdens();
        await temHamburguer(60);
        const [, depois] = textos(await m.toca(d.gerente, pergunta, 'Abrir as ordens'));
        expect(depois).toMatch(/^Não deu: a lista mudou desde a mensagem: Hambúrguer de 150 g eram 100 un, e agora são 50 un\. Nada foi aberto: peça de novo/);
        expect(await ordens()).toEqual([]);
      });

      it('o item que só se mostra não tem a ordem oferecida; com a quantidade da pessoa, abre a dela', async () => {
        await m.escreve(d.gerente, 'abre o brownie', propoe('preparo_abrir', { doPreparo: { itens: [{ qualItem: 'brownie' }], soEstes: true } }), diz('Desse eu só mostro a conta.'));
        expect(m.oQueAIaLeu()).toMatchObject({ erro: expect.stringMatching(/^Brownie: Só mostro: [^]*A conta diz 20 un\. Não ofereça a ordem/), motivo: 'falta_dado' });
        const pergunta = await proporAsOrdens({ itens: [{ qualItem: 'brownie', quantoFazer: 12 }], soEstes: true });
        expect(linhasDe(pergunta).slice(0, 2)).toEqual(['Abrir 1 ordem do preparo de sexta, 11/06, Loja Norte.', 'Brownie: 12 un, pronto até 17:30 (começar às 16:30). A conta pedia 20 un']);
        await m.toca(d.gerente, pergunta, 'Abrir as ordens');
        expect((await ordens()).map((o) => [o.nome, o.quantidade])).toEqual([['Brownie', 12]]);
      });

      it('mais do mesmo, depois que a primeira ordem entregou: dois toques, ou duas pessoas, dão uma ordem a mais', async () => {
        await m.toca(d.gerente, await proporAsOrdens({ itens: [{ qualItem: 'hamburguer' }] }), 'Abrir as ordens');
        // Ainda não entregou: a quantidade se muda na ordem.
        await m.escreve(d.gerente, 'mais 30 hambúrgueres', propoe('preparo_abrir', { doPreparo: { itens: [{ qualItem: 'hamburguer', quantoFazer: 30 }] } }), diz('A ordem está aberta.'));
        expect(m.oQueAIaLeu().erro).toMatch(/^A ordem de Hambúrguer de 150 g já está aberta, com 100 un/);
        await b.q(`update ordem_producao set status = 'concluida_total', quantidade_produzida = quantidade_planejada, concluida_em = $2 where tenant_id = $1 and not id = any($3::uuid[])`, [d.t, AGORA.toISOString(), deFabrica]);
        const mais = { itens: [{ qualItem: 'hamburguer', quantoFazer: 30 }], soEstes: true };
        const doGerente = await proporAsOrdens(mais);
        const doDono = await proporAsOrdens(mais, d.presidente, { loja: 'Loja Norte' });
        await m.toca(d.gerente, doGerente, 'Abrir as ordens');
        const [, depois] = textos(await m.toca(d.presidente, doDono, 'Abrir as ordens'));
        expect(depois).toMatch(/Hambúrguer de 150 g: a ordem de hoje já tinha sido aberta por outra pessoa/);
        expect((await ordens()).map((o) => [o.nome, o.quantidade])).toEqual([['Hambúrguer de 150 g', 30], ['Hambúrguer de 150 g', 100]]);
      });

      it('"ontem teve uma festa": o dia sai da conta depois do toque', async () => {
        const [, pergunta] = await m.escreve(d.gerente, 'ontem foi festa, não conta', propoe('preparo_dia', { doPreparo: { oQueFazerComODia: 'fora', dia: VESPERA, motivo: 'festa ou show perto' } }), diz('A anotação chega logo abaixo.'));
        expect(linhasDe(pergunta).slice(0, 2)).toEqual(['Tirar quinta, 10/06 da conta.', 'Motivo: Festa ou show perto']);
        const anotados = () => b.q(`select to_char(dia, 'YYYY-MM-DD') as dia, motivo from preparo_dia where tenant_id = $1 and unidade_id = $2 and tipo = 'fora'`, [d.t, d.lojas.n]);
        expect(await anotados()).toEqual([]);
        expect(textos(await m.toca(d.gerente, pergunta, 'Anotar'))[1]).toMatch(/Anotado\. Quinta, 10\/06 não entra mais na conta/);
        expect(await anotados()).toEqual([{ dia: VESPERA, motivo: 'Festa ou show perto' }]);
      });

      it('quem não abre Pedidos de produção não lê nem abre, e a outra loja não existe para o gerente', async () => {
        await m.comPerfil(d.gerente, { producao_kds: false });
        await m.escreve(d.gerente, 'o que tem de fazer?', usa('quanto_preparar'), propoe('preparo_abrir', { doPreparo: {} }), diz('É com o presidente.'));
        const lidos = m.pedidos[m.pedidos.length - 1].messages.flatMap((x: any) => (Array.isArray(x.content) ? x.content : [])).filter((x: any) => x.type === 'tool_result').map((x: any) => JSON.parse(x.content));
        for (const l of lidos) expect(l).toMatchObject({ erro: expect.stringContaining('Este perfil não abre Pedidos de produção'), motivo: 'perfil' });
        expect(JSON.stringify(lidos)).not.toMatch(/Hambúrguer|\d+ un/);
        await m.semPerfilProprio();
        await m.escreve(d.gerente, 'e na Centro?', usa('quanto_preparar', { loja: 'Loja Centro' }), diz('Você vê só a Loja Norte.'));
        expect(semSorteio(m.oQueAIaLeu())).not.toMatch(/Hambúrguer|115/);
      });

      it('sem a chave da peça, a conversa não sabe que ela existe', async () => {
        const voltar = mexerNasChaves('', ['QUANTO_PREPARAR']);
        try {
          await m.escreve(d.gerente, 'quanto eu faço de hambúrguer hoje?', diz('Isso eu não tenho aqui.'));
          expect([m.oferecidas().includes('quanto_preparar'), m.acoesOferecidas().filter((a) => a.startsWith('preparo'))]).toEqual([false, []]);
          expect(JSON.stringify(m.pedidos)).not.toMatch(/quanto_preparar|preparo_abrir|Preparo de hoje/);
        } finally {
          voltar();
        }
        await m.escreve(d.gerente, 'e agora?', diz('Agora sim.'));
        expect([m.oferecidas().includes('quanto_preparar'), m.acoesOferecidas().filter((a) => a.startsWith('preparo'))]).toEqual([true, ['preparo_abrir', 'preparo_dia']]);
      });
    });

    describe('os avisos', () => {
      const so = (...ficam: (typeof AVISOS_DO_PREPARO)[number][]) => m.soOsAvisos(AVISOS_DO_PREPARO, ficam, '{gerente}');
      const abertos = async () => (await m.avisos()).filter((a) => a.aberto).map((a) => a.tipo);

      it('a lista, na hora escolhida: uma vez, ao gerente da loja dele; a loja sem gerente fica com o presidente', async () => {
        await so('preparo_lista');
        expect(await m.volta(as(HOJE, '13:55'))).toEqual([]);
        const l = await m.volta(as(HOJE, '14:05'));
        expect(l.map((x) => x.para).sort()).toEqual(['Dono', 'Gerente']);
        const [doGerente] = para(l, 'Gerente');
        expect(linhasDe(doGerente)).toEqual([
          '⚠️ Preparo de sexta, 11/06, Loja Norte.', '• Molho da casa: 7 kg, pronto até 17:00 (começar às 16:15)', '• Filé de frango marinado: 5 kg, pronto até 17:00 (começar às 16:20)',
          '• Hambúrguer de 150 g: 100 un, pronto até 17:30 (começar às 16:25)', '• Batata cortada: 25 kg, pronto até 18:00 (começar às 16:40)', 'Só mostro a conta, e quem decide é você:',
          '• Cebola caramelizada: 4,5 kg, pronto até 17:30 (começar às 16:25)', '• Brownie: 20 un, pronto até 17:30 (começar às 16:30)',
        ]);
        expect(titulos(doGerente)).toEqual(['Abrir as ordens', 'Ver a lista']);
        expect(linhasDe(para(l, 'Dono')[0])[0]).toBe('⚠️ Preparo de sexta, 11/06, Loja Centro.');
        expect(await m.volta(as(HOJE, '14:20'))).toEqual([]);

        // O toque abre o que a mensagem mostrou, sem outra pergunta, e o aviso fecha calado.
        expect(textos(await m.toca(d.gerente, doGerente, 'Abrir as ordens'))).toEqual(['Abrindo agora…', expect.stringMatching(/4 ordens abertas: Molho da casa \(7 kg\)/)]);
        expect((await ordens()).map((o) => o.quantidade)).toEqual([25, 5, 100, 7]);
        await m.toca(d.gerente, doGerente, 'Abrir as ordens');
        expect(await ordens()).toHaveLength(4);
        expect([await m.volta(as(HOJE, '14:40')), await abertos()]).toEqual([[], ['preparo_lista']]);
        expect(textos(await m.toca(d.gerente, doGerente, 'Abrir as ordens'))).toEqual(['Isto já mudou desde a mensagem: está em Tarefas › Pedidos de produção.']);
        expect(textos(await m.toca(d.gerente, doGerente, 'Ver a lista'))).toEqual(['Está em Tarefas › Pedidos de produção, em Preparo de hoje.']);
      });

      it('a lista que mudou depois do aviso não se abre pelo botão', async () => {
        await so('preparo_lista');
        const [doGerente] = para(await m.volta(as(HOJE, '14:05')), 'Gerente');
        jest.setSystemTime(as(HOJE, '14:30'));
        await temHamburguer(60);
        expect(textos(await m.toca(d.gerente, doGerente, 'Abrir as ordens'))[1]).toMatch(/Não deu: a lista mudou desde a mensagem: Hambúrguer de 150 g eram 100 un, e agora são 50 un/);
        expect(await ordens()).toEqual([]);
      });

      it('"vai acabar às…": só com o ritmo da loja e o saldo conhecido, uma vez na noite; a ordem aberta fecha o aviso', async () => {
        await so('preparo_vai_acabar');
        await d.casa.saiu(d.lojas.n, d.de.burger.item, { [HOJE]: 70 }, { hora: '19:30' });
        // Saiu mais do que o estoque dizia ter: sem saber quanto há, não se diz hora nenhuma.
        expect(await m.volta(as(HOJE, '20:15'))).toEqual([]);
        jest.setSystemTime(as(HOJE, '20:20'));
        await temHamburguer(4, 70);
        const [x, ...mais] = await m.volta(as(HOJE, '20:30'));
        expect([mais, x.para, titulos(x)]).toEqual([[], 'Gerente', ['Abrir a ordem', 'Agora não']]);
        expect(linhasDe(x)).toEqual([expect.stringMatching(/^⚠️ Hambúrguer de 150 g acaba por volta das 2[12]:\d\d\.$/), expect.stringMatching(/^Sobram 4 un, e neste ritmo saem \d+ un por hora\. Mais \d+ un ficam prontos por volta das \d\d:\d\d\.$/)]);
        expect(await m.volta(as(HOJE, '20:45'))).toEqual([]);
        const fazer = Number(/Mais (\d+) un/.exec(semNbsp(x.texto))![1]);
        expect(textos(await m.toca(d.gerente, x, 'Abrir a ordem'))[1]).toContain(`Hambúrguer de 150 g (${fazer} un)`);
        expect((await ordens()).map((o) => [o.nome, o.quantidade])).toEqual([['Hambúrguer de 150 g', fazer]]);
        expect([await m.volta(as(HOJE, '21:00')), await abertos()]).toEqual([[], []]);
      });

      it('o resumo da semana: na segunda de manhã, só ao presidente, uma vez', async () => {
        await m.soOsAvisos(AVISOS_DO_PREPARO, ['preparo_semana'], '{presidente}');
        expect(await m.volta(as(SEGUNDA, '08:50'))).toEqual([]);
        const [x, ...mais] = await m.volta(as(SEGUNDA, '09:05'));
        expect([mais, x.para, titulos(x)]).toEqual([[], 'Dono', ['Ver no Regem']]);
        expect(semNbsp(x.texto)).toMatch(/^⚠️ A conta do preparo, de 07\/06 a 13\/06\.\n\nNa semana que passou, a conta errou \d+% em média; repetir a semana anterior costuma errar \d+%\. De 13 itens, \d+ já têm a ordem oferecida/);
        expect(await m.volta(as(SEGUNDA, '11:00'))).toEqual([]);
      });

      it('sem a chave: nada sai, o que estava aberto fecha calado, e o botão antigo diz que não está disponível', async () => {
        await so('preparo_lista');
        const [doGerente] = para(await m.volta(as(HOJE, '14:05')), 'Gerente');
        const voltar = mexerNasChaves('', ['QUANTO_PREPARAR']);
        try {
          expect([await m.volta(as(HOJE, '14:20')), await abertos()]).toEqual([[], []]);
          expect(textos(await m.toca(d.gerente, doGerente, 'Abrir as ordens'))).toEqual(['A conta de quanto preparar ainda não está disponível neste servidor.']);
        } finally {
          voltar();
        }
        expect(await ordens()).toEqual([]);
      });

      it('a leitura que falha não fecha o aviso nem manda outro; quem perdeu o perfil não recebe e não abre', async () => {
        await so('preparo_lista');
        const [doGerente] = para(await m.volta(as(HOJE, '14:05')), 'Gerente');
        const ler = jest.spyOn((avisa as any).contas, 'daLoja').mockRejectedValue(new Error('o banco não respondeu'));
        const quieto = jest.spyOn((avisa as any).log, 'warn').mockImplementation(() => undefined);
        expect([await m.volta(as(HOJE, '14:20')), await abertos()]).toEqual([[], ['preparo_lista', 'preparo_lista']]);
        ler.mockRestore();
        quieto.mockRestore();
        await m.comPerfil(d.gerente, { producao_kds: false });
        expect(textos(await m.toca(d.gerente, doGerente, 'Abrir as ordens'))).toEqual(['Este aviso não é mais para você: o seu perfil não abre essa parte do Regem.']);
        expect(await ordens()).toEqual([]);
      });
    });
  });
}
