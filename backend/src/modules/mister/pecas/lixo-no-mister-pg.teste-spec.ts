import { randomInt, randomUUID } from 'node:crypto';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import { ANOTADAS, COISAS, type Coisa } from '../../lixo/desenho-do-lixo.teste-spec';
import { LixoParaAvisarService } from '../../lixo/lixo-para-avisar.service';
import { LixoPeloMisterService } from '../../lixo/lixo-pelo-mister.service';
import { anotar, lote, produzido, saldo, servicosDo } from '../../lixo/lixo.semente.teste-spec';
import { aCasa } from '../../lucro-do-prato/lucro.semente.teste-spec';
import { HOJE } from '../../quanto-preparar/desenho-do-preparo.teste-spec';
import { PreparoParaAvisarService } from '../../quanto-preparar/preparo-para-avisar.service';
import { AGORA, as, comPreparo, inserir, semearODesenho, type Casa, type Desenho } from '../../quanto-preparar/preparo.semente.teste-spec';
import { type Dita, titulos } from '../mister-da-saude.teste-spec';
import { mexerNasChaves } from './chaves.teste-spec';
import { AVISOS_DO_LIXO } from './lixo';
import { type BancoDasPecas, diz, MisterDasPecas, para, propoe, semNbsp, textos, usa } from './mister-das-pecas.teste-spec';
import { AVISOS_DO_PREPARO } from './preparo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LIXO NO MISTER (QP3; chamada pela `mister-pecas-pg.spec.ts`), com as duas lojas e as anotações do protótipo no banco. É sexta, e o gerente é o da
// Loja Norte. Quem anotou tudo foi uma pessoa só: o nome dela não pode aparecer em lugar nenhum, nem para o presidente.

const AMANHA = '2027-06-12';
const SEGUNDA = '2027-06-14';
const QUEM_ANOTOU = 'Zuleide da Cozinha';
/** Tudo o que as provas gravam, e cada uma limpa. */
const DO_LIXO = ['lixo_resposta', 'lixo_mudanca', 'lote_primeiro', 'movimento_lote', 'lote', 'alerta_kds'];

export function provaDoLixo(banco: () => BancoDasPecas): void {
  describe('o lixo, no Mister', () => {
    let b: BancoDasPecas;
    let m: MisterDasPecas;
    let d: Desenho;
    let s: ReturnType<typeof servicosDo>;
    let avisa: LixoParaAvisarService;
    let doPreparo: PreparoParaAvisarService;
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
      const { colaboradorId: por } = await d.casa.pessoa(QUEM_ANOTOU, 'execucao', { unidade: d.lojas.n });
      const daCoisa = new Map<Coisa, string>();
      for (const [dia, loja, k, quanto, motivo] of ANOTADAS) {
        const { nome, unidade, custo } = COISAS[k];
        if (!daCoisa.has(k)) daCoisa.set(k, d.de[k]?.item ?? (await inserir(b.q, 'item_estoque', { tenant_id: d.t, nome, unidade_medida: unidade })));
        await anotar(b, d.casa, d.lojas[loja], dia, {
          item: daCoisa.get(k)!, quanto, custo: custo / 100, unidade, por, descricao: `foi a ${QUEM_ANOTOU}`, ...(motivo === 'Sobra do dia' ? { motivo: 'Outro', origem: 'sobra_do_dia' } : { motivo }),
        });
      }
      s = servicosDo(b);
      [avisa, doPreparo] = [new LixoParaAvisarService(b.db, s.vencendo, s.sobra), new PreparoParaAvisarService(b.db, s.preparo.contas)];
      m = new MisterDasPecas(b, [[LixoPeloMisterService, new LixoPeloMisterService(b.db, s.lixo, s.vencendo, s.acoes, s.sobra)], [LixoParaAvisarService, avisa], [PreparoParaAvisarService, doPreparo]]);
      await m.montar();
      deFabrica = (await b.q('select id::text as id from desperdicio where tenant_id = $1', [d.t])).map((l) => l.id);
    }, 120_000);
    afterAll(() => m?.desmontar());

    beforeEach(async () => {
      await m.zerar();
      await m.semPerfilProprio();
      for (const x of [avisa, doPreparo]) (x as any).leituras.esquecer();
      for (const t of DO_LIXO) await b.q(`delete from ${t} where tenant_id = $1`, [d.t]);
      await b.q('delete from desperdicio where tenant_id = $1 and not id = any($2::uuid[])', [d.t, deFabrica]);
      await b.q(`delete from movimento_estoque where tenant_id = $1 and (data >= $2 or ref_tipo = 'producao' or motivo in ('compra', 'desperdicio'))`, [d.t, HOJE]);
      await m.ligar(d.presidente, 'Dono');
      await m.ligar(d.gerente, 'Gerente');
      jest.setSystemTime(AGORA);
    });
    // Nada do que o Mister leu ou disse traz o nome de quem anotou.
    afterEach(() => expect(JSON.stringify(m.pedidos)).not.toContain('Zuleide'));

    const linhasDe = (x: Dita): string[] => semNbsp(x.texto).split('\n').filter(Boolean);
    const perdas = (): Promise<any[]> =>
      b.q(`select i.nome, x.quantidade::float8 as quanto, x.motivo, x.origem, to_char(x.data, 'YYYY-MM-DD') as dia, x.unidade_id as loja from desperdicio x join item_estoque i on i.id = x.item_id
            where x.tenant_id = $1 and not x.id = any($2::uuid[]) order by i.nome`, [d.t, deFabrica]);
    const respostas = (): Promise<any[]> =>
      b.q(`select i.nome, r.fim, r.quantidade::float8 as quanto from lixo_resposta r left join item_estoque i on i.id = r.item_id where r.tenant_id = $1 order by i.nome nulls last`, [d.t]);
    const testes = (): Promise<any[]> => b.q(`select item_id as item, menos::float8 as menos, to_char(desde, 'YYYY-MM-DD') as desde, to_char(ate, 'YYYY-MM-DD') as ate from lixo_mudanca where tenant_id = $1 and tipo = 'teste'`, [d.t]);
    /** A noite da Loja Norte: 6 kg de molho, de que saíram 3,5, e 20 brownies, que acabaram. */
    async function aNoite(): Promise<void> {
      await produzido(b, d.casa, d.lojas.n, d.de.molho.item, HOJE, 6);
      await produzido(b, d.casa, d.lojas.n, d.de.brownie.item, HOJE, 20);
      await d.casa.saiu(d.lojas.n, d.de.molho.item, { [HOJE]: 3.5 }, { hora: '20:00' });
      await d.casa.saiu(d.lojas.n, d.de.brownie.item, { [HOJE]: 20 }, { hora: '20:00' });
    }

    describe('a conversa', () => {
      it('"quanto foi para o lixo este mês?": o mesmo total de Estoque › Desperdício, o que se repete e os dias em branco', async () => {
        const [resposta] = await m.escreve(d.presidente, 'quanto a gente jogou fora este mês?', usa('ver_o_lixo'), diz('Está aí.'));
        expect(resposta.texto).toContain('/operacao?aba=desperdicio&parte=lixo');
        const lido = m.oQueAIaLeu();
        const naTela = (await s.desperdicio.findAll(d.presidente, null, { inicio: '2027-06-01', fim: '2027-06-10' })).reduce((n, l) => n + Number(l.quantidade) * Number(l.custoUnitario), 0);
        expect(semNbsp(lido.total)).toBe(`R$ ${naTela.toFixed(2).replace('.', ',')}, em 17 anotações`);
        expect(lido.porLoja.map((l: string) => l.split(':')[0])).toEqual(['Loja Centro', 'Loja Norte']);
        expect(lido.oQueSeRepete.map((x: any) => x.item)).toEqual(['Alface americana, Loja Centro', 'Molho da casa, Loja Norte']);
        expect(lido.diasSemAnotacao).toEqual(['Loja Norte: 6 dias sem nenhuma anotação. Isso não quer dizer que não teve lixo.']);
      });

      it('o gerente lê só a loja dele; sem "Ver valores em R$", nenhum real sai', async () => {
        await m.comPerfil(d.gerente, { relatorios_valores: false });
        await m.escreve(d.gerente, 'o que mais foi para o lixo?', usa('ver_o_lixo'), diz('O molho.'));
        const lido = m.oQueAIaLeu();
        expect([lido.total, lido.porLoja, lido.oQueSeRepete.map((x: any) => x.item)]).toEqual(['5 anotações', undefined, ['Molho da casa']]);
        expect(JSON.stringify(lido)).not.toMatch(/R\$|Alface|Loja Centro/);
        await m.escreve(d.gerente, 'e na Centro?', usa('ver_o_lixo', { loja: 'Loja Centro' }), diz('Você vê só a Loja Norte.'));
        expect(semSorteio(m.oQueAIaLeu())).not.toMatch(/Alface|anotações/);
      });

      it('testar fazer menos: a mensagem mostra a quantidade e as datas, e nada começa antes do toque; o segundo não repete', async () => {
        const pedir = async (quem = d.gerente, mais: Record<string, unknown> = {}) =>
          (await m.escreve(quem, 'testa fazer menos molho', propoe('lixo_testar', { doLixo: { qualItem: 'molho', quantoAMenos: 0, sobras: [], todosOsOutros: '' }, ...mais }), diz('O teste chega logo abaixo.')))[1];
        const pergunta = await pedir();
        expect(linhasDe(pergunta)).toEqual([
          'Testar: Molho da casa, 1,5 kg a menos na terça, Loja Norte.', 'Vale em 3 terças: 15/06, 22/06, 29/06', expect.stringMatching(/a lista do preparo/), 'Depois, a tela mostra o antes e o depois, e você decide se fica assim',
          'Testo assim? A pergunta vale por 1 hora.',
        ]);
        expect([titulos(pergunta), await testes()]).toEqual([['Testar', 'Agora não'], []]);
        const doDono = await pedir(d.presidente, { loja: 'Loja Norte' });
        expect(textos(await m.toca(d.gerente, pergunta, 'Testar'))[1]).toMatch(/Começou o teste: Molho da casa, 1,5 kg a menos em 15\/06, 22\/06 e 29\/06\./);
        const comecou = [{ item: d.de.molho.item, menos: 1.5, desde: '2027-06-15', ate: '2027-06-29' }];
        expect(await testes()).toEqual(comecou);
        expect(textos(await m.toca(d.gerente, pergunta, 'Testar'))).toEqual(['Essa pergunta já foi respondida.']);
        // A segunda pessoa encontra o teste da primeira.
        expect(textos(await m.toca(d.presidente, doDono, 'Testar'))[1]).toMatch(/Este teste já tinha começado: Molho da casa/);
        expect(await testes()).toEqual(comecou);
      });

      it('a conta que mudou entre a mensagem e o toque não começa teste nenhum', async () => {
        const [, pergunta] = await m.escreve(d.gerente, 'testa', propoe('lixo_testar', { doLixo: { qualItem: 'molho' } }), diz('Logo abaixo.'));
        await b.q(`update desperdicio set quantidade = 0.6 where tenant_id = $1 and unidade_id = $2 and item_id = $3 and data = '2027-06-08'`, [d.t, d.lojas.n, d.de.molho.item]);
        try {
          expect(textos(await m.toca(d.gerente, pergunta, 'Testar'))[1]).toMatch(/^Não deu: a conta mudou desde a mensagem\. Agora é: Fazer 0,5 kg a menos nas próximas 3 terças/);
        } finally {
          await b.q(`update desperdicio set quantidade = 1.8 where tenant_id = $1 and unidade_id = $2 and item_id = $3 and data = '2027-06-08'`, [d.t, d.lojas.n, d.de.molho.item]);
        }
        expect(await testes()).toEqual([]);
      });

      it('"o que está para vencer?": o que deve sobrar e o que já passou da data; o recado vai à cozinha só depois do toque', async () => {
        const id = await lote(b, d.casa, d.lojas.n, d.de.frango.item, 40, AMANHA, { codigo: 'F-20' });
        await lote(b, d.casa, d.lojas.n, d.de.molho.item, 1.4, '2027-06-10');
        await m.escreve(d.gerente, 'o que está para vencer?', usa('ver_o_lixo', { assuntoDoLixo: 'vence' }), diz('O frango.'));
        const [loja] = m.oQueAIaLeu().lojas;
        expect(loja.deveSobrar).toEqual([expect.stringMatching(/^Filé de frango marinado, lote F-20: vence amanhã, 12\/06\. Tem 40 kg, e devem sobrar \d+(,\d+)? kg\./)]);
        expect(loja.jaVenceu).toEqual(['Molho da casa: 1,4 kg, venceu em 10/06']);

        const [, pergunta] = await m.escreve(d.gerente, 'manda usar o frango primeiro', propoe('lixo_primeiro', { doLixo: { qualItem: 'frango' } }), diz('O recado chega logo abaixo.'));
        expect(linhasDe(pergunta).slice(0, 4)).toEqual(['Usar primeiro: Filé de frango marinado, lote F-20, Loja Norte.', 'Restam 40 kg, até 12/06', 'A cozinha recebe o recado na tela dela', 'A lista do preparo para de pedir este item até o lote acabar ou vencer']);
        const marcados = () => b.q(`select id::text as id, nao_preparar as "naoPreparar", vale from lote_primeiro where tenant_id = $1`, [d.t]);
        const recados = async () => (await b.q(`select titulo from alerta_kds where tenant_id = $1`, [d.t])).map((l) => l.titulo);
        expect([await marcados(), await recados()]).toEqual([[], []]);
        expect(textos(await m.toca(d.gerente, pergunta, 'Usar primeiro'))[1]).toMatch(/A cozinha recebeu o recado de usar Filé de frango marinado primeiro\. A lista do preparo para de pedir/);
        await m.toca(d.gerente, pergunta, 'Usar primeiro');
        expect([await marcados(), await recados()]).toEqual([[{ id, naoPreparar: true, vale: true }], ['Use primeiro: Filé de frango marinado']]);

        // O vencido não vira proposta: nem com a pessoa pedindo.
        const ditas = await m.escreve(d.gerente, 'e o molho, posso usar?', propoe('lixo_primeiro', { doLixo: { qualItem: 'molho' } }), diz('Não. Passou da data, vai para o lixo.'));
        expect(m.oQueAIaLeu().erro).toMatch(/venceu em 10\/06\. Passou da data da etiqueta, vai para o lixo/);
        expect([ditas.length, (await marcados()).length]).toEqual([1, 1]);
      });

      it('"sobrou 2 kg de molho, joguei fora": baixa uma vez só, pela porta do Desperdício, com a origem da sobra', async () => {
        await aNoite();
        jest.setSystemTime(as(HOJE, '22:00'));
        await m.escreve(d.gerente, 'o que sobrou hoje?', usa('ver_o_lixo', { assuntoDoLixo: 'sobra' }), diz('Pela conta, 2,5 kg de molho.'));
        expect(m.oQueAIaLeu().lojas[0].itens).toEqual(['Brownie: a loja fez 20 un; pela conta, não sobrou; falta dizer', 'Molho da casa: a loja fez 6 kg; pela conta, sobrou 2,5 kg; falta dizer']);
        const antes = await saldo(b, d.t, d.de.molho.item);
        const mandar = async (quem = d.gerente, mais: Record<string, unknown> = {}) =>
          (await m.escreve(quem, 'sobrou 2 kg de molho, joguei fora, o resto acabou', propoe('lixo_sobra', { doLixo: { sobras: [{ qualItem: 'molho', paraOnde: 'lixo', quanto: 2 }], todosOsOutros: 'nada' }, ...mais }), diz('Logo abaixo.')))[1];
        const [pergunta, doDono] = [await mandar(), await mandar(d.presidente, { loja: 'Loja Norte' })];
        expect(linhasDe(pergunta)).toEqual(['Anotar a sobra de sexta, 11/06, Loja Norte.', 'Molho da casa: 2 kg para o lixo. Sai do estoque', 'Dos outros, não sobrou nada', 'Anoto assim? A pergunta vale por 1 hora.']);
        expect([await perdas(), await respostas()]).toEqual([[], []]);
        expect(textos(await m.toca(d.gerente, pergunta, 'Anotar'))[1]).toMatch(/Anotado\. Para o lixo, e fora do estoque: Molho da casa \(2 kg\)\. Dos outros, não sobrou nada\./);
        await m.toca(d.gerente, pergunta, 'Anotar');
        await m.toca(d.presidente, doDono, 'Anotar');
        expect(await perdas()).toEqual([{ nome: 'Molho da casa', quanto: 2, motivo: 'Outro', origem: 'sobra_do_dia', dia: HOJE, loja: d.lojas.n }]);
        expect((await respostas()).map((r) => [r.nome, r.fim, r.quanto])).toEqual([['Molho da casa', 'lixo', 2], [null, 'nada', null]]);
        expect(await saldo(b, d.t, d.de.molho.item)).toBeCloseTo(antes - 2, 6);
      });

      it('quem não abre o Desperdício não lê nem anota', async () => {
        await aNoite();
        await m.comPerfil(d.gerente, { desperdicio: false });
        await m.escreve(d.gerente, 'o que foi para o lixo?', usa('ver_o_lixo'), propoe('lixo_sobra', { doLixo: { todosOsOutros: 'lixo' } }), diz('É com o presidente.'));
        const lidos = m.pedidos[m.pedidos.length - 1].messages.flatMap((x: any) => (Array.isArray(x.content) ? x.content : [])).filter((x: any) => x.type === 'tool_result').map((x: any) => JSON.parse(x.content));
        expect(lidos).toHaveLength(2);
        for (const l of lidos) expect(l).toMatchObject({ erro: expect.stringContaining('Este perfil não abre o Desperdício'), motivo: 'perfil' });
        expect([JSON.stringify(lidos).includes('Molho'), await perdas()]).toEqual([false, []]);
      });

      it('sem a chave da peça, a conversa não sabe que ela existe', async () => {
        const voltar = mexerNasChaves('', ['QUANTO_PREPARAR']);
        const doLixo = () => [m.oferecidas().includes('ver_o_lixo'), m.acoesOferecidas().filter((a) => a.startsWith('lixo'))];
        try {
          await m.escreve(d.gerente, 'quanto foi para o lixo?', diz('Isso eu não tenho aqui.'));
          expect(doLixo()).toEqual([false, []]);
          expect(JSON.stringify(m.pedidos)).not.toMatch(/ver_o_lixo|lixo_sobra|O que vai para o lixo/);
        } finally {
          voltar();
        }
        await m.escreve(d.gerente, 'e agora?', diz('Agora sim.'));
        expect(doLixo()).toEqual([true, ['lixo_sobra', 'lixo_primeiro', 'lixo_testar']]);
      });
    });

    describe('os avisos', () => {
      const so = (...ficam: (typeof AVISOS_DO_LIXO)[number][]) => m.soOsAvisos([...AVISOS_DO_LIXO, ...AVISOS_DO_PREPARO], ficam, '{gerente}');
      const abertos = async () => (await m.avisos()).filter((a) => a.aberto).map((a) => a.tipo);

      it('"vence amanhã e deve sobrar": uma vez por lote, sem reais; o toque avisa a cozinha, e o aviso fecha calado', async () => {
        await lote(b, d.casa, d.lojas.n, d.de.frango.item, 40, AMANHA, { codigo: 'F-20' });
        // Este dá tempo de usar, e o outro já venceu: nenhum dos dois vira aviso.
        await lote(b, d.casa, d.lojas.n, d.de.batata.item, 1, AMANHA);
        await lote(b, d.casa, d.lojas.n, d.de.molho.item, 1.4, '2027-06-10');
        await so('lixo_vence');
        const [x, ...mais] = await m.volta(as(HOJE, '14:05'));
        expect([mais, x.para, titulos(x)]).toEqual([[], 'Gerente', ['Usar primeiro', 'Prato do dia', 'Doar']]);
        expect(linhasDe(x)).toEqual([
          '⚠️ Filé de frango marinado vence amanhã na Loja Norte.',
          expect.stringMatching(/^Vence amanhã, 12\/06\. Tem 40 kg, e devem sobrar \d+(,\d+)? kg\. No ritmo desta loja, não dá tempo de usar tudo\. "Usar primeiro" manda o recado para a tela da cozinha, e a lista do preparo para de pedir este item até o lote acabar\. O prato do dia e a doação se resolvem na tela\.$/),
        ]);
        expect(x.texto).not.toMatch(/R\$/);
        expect(await m.volta(as(HOJE, '16:00'))).toEqual([]);
        expect(textos(await m.toca(d.gerente, x, 'Doar'))[0]).toMatch(/Está em Estoque › Desperdício, em Doações\. Só para banco de alimentos ou entidade, e dentro da validade\./);
        expect(textos(await m.toca(d.gerente, x, 'Usar primeiro'))[1]).toMatch(/A cozinha recebeu o recado/);
        expect([await m.volta(as(HOJE, '16:20')), await abertos()]).toEqual([[], []]);
        expect(await b.q(`select vale, nao_preparar as "naoPreparar" from lote_primeiro where tenant_id = $1`, [d.t])).toEqual([{ vale: true, naoPreparar: true }]);
      });

      it('"o que sobrou hoje?": uma hora depois de a tela perguntar, uma vez, e um toque guarda com etiqueta', async () => {
        await aNoite();
        await so('lixo_sobrou');
        // A última venda de costume é às 22:40: a tela pergunta desde as 21:40.
        expect(await m.volta(as(HOJE, '22:30'))).toEqual([]);
        const [x, ...mais] = await m.volta(as(HOJE, '22:45'));
        expect([mais, x.para, titulos(x)]).toEqual([[], 'Gerente', ['Guardei com etiqueta', 'Foi para o lixo', 'Não sobrou']]);
        expect(linhasDe(x)).toEqual(['⚠️ O que sobrou hoje na Loja Norte.', 'Pela conta, sobrou Molho da casa: 2,5 kg. É isso mesmo?', 'Dos outros, pela conta, não sobrou nada.', 'Se a quantidade for outra, me diga quanto foi.']);
        expect(await m.volta(as(HOJE, '23:10'))).toEqual([]);
        expect(textos(await m.toca(d.gerente, x, 'Guardei com etiqueta'))[1]).toMatch(/Anotado\. Guardado com etiqueta: Molho da casa \(2,5 kg\)\. Desconto da lista de amanhã, enquanto a etiqueta estiver valendo\. Dos outros, não sobrou nada\./);
        expect([await perdas(), (await respostas()).map((r) => [r.nome, r.fim, r.quanto])]).toEqual([[], [['Molho da casa', 'guardado', 2.5], [null, 'nada', null]]]);
        expect([await m.volta(as(HOJE, '23:30')), await abertos()]).toEqual([[], []]);
      });

      it('"foi para o lixo" depois que venderam mais: a conta mudou, e nada é anotado', async () => {
        await aNoite();
        await so('lixo_sobrou');
        const [x] = await m.volta(as(HOJE, '22:45'));
        await d.casa.saiu(d.lojas.n, d.de.molho.item, { [HOJE]: 1 }, { hora: '22:50' });
        jest.setSystemTime(as(HOJE, '22:55'));
        expect(textos(await m.toca(d.gerente, x, 'Foi para o lixo'))[1]).toMatch(/^Não deu: a conta mudou desde a mensagem: de Molho da casa eram 2,5 kg, e agora são 1,5 kg\. Nada foi anotado/);
        expect(await perdas()).toEqual([]);
        // De manhã, a noite já passou: o botão antigo não anota no dia errado.
        jest.setSystemTime(as(AMANHA, '08:00'));
        const [ultima] = textos(await m.toca(d.gerente, x, 'Guardei com etiqueta')).slice(-1);
        expect(ultima).toMatch(/o dia já virou\. Nada foi anotado|Isto já mudou desde a mensagem/);
        expect(await respostas()).toEqual([]);
      });

      it('quem já respondeu na tela, a noite sem sobra e a pergunta desligada não recebem nada', async () => {
        await so('lixo_sobrou');
        expect(await m.volta(as(HOJE, '22:45'))).toEqual([]);
        await aNoite();
        await s.sobra.nadaSobrou(d.gerente, d.lojas.n, { loja: d.lojas.n, dia: HOJE }, as(HOJE, '22:46'));
        expect(await m.volta(as(HOJE, '22:50'))).toEqual([]);
        await b.q('delete from lixo_resposta where tenant_id = $1', [d.t]);
        await b.q('insert into lixo_ajuste (id, tenant_id, perguntar, dias_antes, doar, na_loja) values ($1, $1, false, 2, true, false)', [d.t]);
        try {
          (avisa as any).leituras.esquecer();
          expect(await m.volta(as(HOJE, '23:00'))).toEqual([]);
        } finally {
          await b.q('delete from lixo_ajuste where tenant_id = $1', [d.t]);
        }
      });

      it('o resumo da segunda leva o que se repete no lixo, sem reais, e o teste começa pelo botão', async () => {
        await m.soOsAvisos([...AVISOS_DO_LIXO, ...AVISOS_DO_PREPARO], ['preparo_semana'], '{presidente}');
        const [x, ...mais] = await m.volta(as(SEGUNDA, '09:05'));
        expect([mais, x.para, titulos(x)]).toEqual([[], 'Dono', ['Testar', 'Agora não', 'Ver no Regem']]);
        const texto = semNbsp(x.texto);
        expect(texto).toMatch(/O que se repete no lixo:\n• [^]*Molho da casa, Loja Norte: toda terça, 3 seguidas\. Sobra do dia\./);
        expect(texto).toMatch(/Dá para testar em Molho da casa, Loja Norte\. Fazer 1,5 kg a menos nas próximas 3 terças: 15\/06, 22\/06 e 29\/06\. [^]*Testo\?/);
        expect([texto.includes('R$'), x.texto.length <= 1_024]).toEqual([false, true]);
        expect(textos(await m.toca(d.presidente, x, 'Testar'))[1]).toMatch(/Começou o teste: Molho da casa, 1,5 kg a menos em 15\/06, 22\/06 e 29\/06/);
        expect(await testes()).toEqual([{ item: d.de.molho.item, menos: 1.5, desde: '2027-06-15', ate: '2027-06-29' }]);
      });

      it('sem a chave, nada sai, e o botão antigo não faz nada', async () => {
        await lote(b, d.casa, d.lojas.n, d.de.frango.item, 40, AMANHA);
        await so('lixo_vence');
        const [x] = para(await m.volta(as(HOJE, '14:05')), 'Gerente');
        const voltar = mexerNasChaves('', ['QUANTO_PREPARAR']);
        try {
          expect([await m.volta(as(HOJE, '14:20')), await abertos()]).toEqual([[], []]);
          expect(textos(await m.toca(d.gerente, x, 'Usar primeiro'))).toEqual(['O que vai para o lixo ainda não está disponível aqui.']);
        } finally {
          voltar();
        }
        expect(await b.q('select 1 from lote_primeiro where tenant_id = $1', [d.t])).toEqual([]);
      });
    });
  });
}
