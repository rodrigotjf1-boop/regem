import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { inserir } from '../../compras-prontas/compras-prontas.semente.teste-spec';
import { AplicativosAjustesService } from '../ajustes.service';
import { abrirABancada, recusado, URL_PG, type Bancada, type Casa } from '../aplicativos.semente.teste-spec';
import { AGORA, cancelado, caso, em, mensagem, osDezDoDesenho } from './cancelados.semente.teste-spec';
import { CancelamentosService } from './cancelamentos.service';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';

// OS CANCELAMENTOS PARA CONTESTAR no Postgres de verdade: os dez do protótipo pelo que os canais e a loja gravam, o que cada pessoa vê, a prova e o
// texto, e o que ela diz de cada um. A 661 entra inteira na bancada, duas vezes.

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cancelamentos-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

/** O valor sai com o espaço que não quebra a linha. Para comparar com o que está escrito aqui, um espaço comum. */
const comEspacoComum = (s: CancelamentosService): CancelamentosService =>
  new Proxy(s, { get: (o: any, k) => (typeof o[k] === 'function' ? async (...a: unknown[]) => JSON.parse(JSON.stringify(await o[k](...a)).replace(/\u00a0/g, ' ')) : o[k]) });

descrever('os cancelamentos para contestar (Postgres)', () => {
  let b: Bancada;
  let s: CancelamentosService;
  beforeAll(async () => {
    b = await abrirABancada('aplicativos_cancelamentos');
    s = comEspacoComum(new CancelamentosService(b.db, b.auditoria));
  }, 180_000);
  afterAll(() => b?.fechar());

  it('a migration 661 vem toda conferida, e aplicada de novo nada muda', async () => {
    expect(b.conferencia661).toHaveLength(5);
    expect(b.conferencia661.filter((l) => !l.ok)).toEqual([]);
    expect(await b.aplicarDeNovoA661()).toEqual(b.conferencia661);
  });

  describe('os dez do protótipo', () => {
    let casa: Casa;
    let id: Record<string, string>;
    let presidente: AuthUser;
    let gerente: AuthUser;
    beforeAll(async () => {
      casa = await b.novaEmpresa({ lojas: ['Loja Norte', 'Loja Centro'] });
      id = await osDezDoDesenho(b, casa);
      presidente = await casa.pessoa('Paulo', 'presidente');
      gerente = await casa.pessoa('Gil', 'gerente', { unidade: casa.lojas[1] });
    });

    it('o presidente vê os dez na ordem do desenho, com o prazo, a situação e o valor', async () => {
      const q = await s.ler(presidente, null, AGORA);
      expect(q.linhas.map((l) => [l.numero, l.app, l.loja, l.cancelado, l.motivo, l.valor, l.prazo.texto, l.prazo.nota, l.chip.texto])).toEqual([
        ['4755', 'iFood', 'Loja Norte', '05/01, 19:20', 'A loja recusou o acordo', 'R$ 118,90', '12/01', 'Amanhã', 'Dá para contestar'],
        ['2207', '99', 'Loja Centro', '09/01, 13:10', 'O cliente disse que não recebeu', 'R$ 58,00', '12/01, às 13:10', 'Amanhã', 'Dá para contestar'],
        ['4790', 'iFood', 'Loja Centro', '07/01, 12:55', 'O cliente não foi achado', 'R$ 64,80', '14/01', 'Em 3 dias', 'Dá para contestar'],
        ['4821', 'iFood', 'Loja Norte', '08/01, 20:42', 'O entregador do iFood disse que a loja estava fechada', 'R$ 86,40', '15/01', 'Em 4 dias', 'Dá para contestar'],
        ['4833', 'iFood', 'Loja Centro', '09/01, 21:05', 'O mesmo pedido entrou duas vezes', 'R$ 47,30', '16/01', 'Em 5 dias', 'Dá para contestar'],
        ['4801', 'iFood', 'Loja Centro', '08/01, 12:20', 'O cliente não foi achado', 'R$ 71,90', 'Resposta até 12/01', null, 'Em análise'],
        ['4702', 'iFood', 'Loja Norte', '02/01, 20:15', 'A loja recusou o acordo', 'R$ 94,20', 'Voltou em 08/01', null, 'O dinheiro voltou'],
        ['4770', 'iFood', 'Loja Centro', '06/01, 19:02', 'A loja não confirmou a tempo', 'R$ 71,50', 'Não tem', null, 'Não dá'],
        ['4812', 'iFood', 'Loja Norte', '08/01, 13:30', 'A loja aceitou o acordo', 'R$ 52,00', 'Não tem', null, 'Não dá'],
        ['4840', 'iFood', 'Loja Centro', '10/01, 20:10', 'O iFood já devolveu', 'R$ 39,90', 'Não tem', null, 'Não dá'],
      ]);
      expect(q).toMatchObject({
        presidente: true, titulo: '5 cancelamentos para contestar', aoTodo: 'Ao todo, dá para pedir de volta R$ 375,40, em 5 pedidos.',
        faixa: { id: id['4755'], titulo: 'O pedido 4755 vence amanhã', texto: 'Loja Norte. São R$ 118,90. Depois de 12/01, o iFood não aceita mais.' },
      });
      expect(q.pedem.map((p) => [p.titulo, p.texto, p.valor])).toEqual([
        ['Contestar o 4755', 'Loja Norte. A loja recusou o acordo. Vence amanhã', 'R$ 118,90'],
        ['Contestar o 2207, na 99', 'Loja Centro. O cliente disse que não recebeu. Vence amanhã', 'R$ 58,00'],
        ['Contestar o 4790', 'Loja Centro. O cliente não foi achado. Vence em 3 dias', 'R$ 64,80'],
      ]);
      expect(q.soma).toEqual([
        { rotulo: 'Contestou', valor: '2' }, { rotulo: 'O aplicativo aceitou', valor: '1' }, { rotulo: 'Não aceitou', valor: '0' }, { rotulo: 'Em análise', valor: '1' }, { rotulo: 'Voltou', valor: 'R$ 94,20' },
      ]);
    });

    it('o gerente vê só a loja dele, e nenhum valor em reais sai para ele, nem no texto', async () => {
      const q = await s.ler(gerente, casa.lojas[1], AGORA);
      expect(q.linhas.map((l) => l.numero)).toEqual(['2207', '4790', '4833', '4801', '4770', '4840']);
      expect(q.faixa).toEqual({ id: id['2207'], titulo: 'O pedido 2207 vence amanhã', texto: 'Depois de 12/01, às 13:10, a 99 não aceita mais.' });
      const aberto = await s.abrir(gerente, casa.lojas[1], id['2207'], AGORA);
      const analise = await s.abrir(gerente, casa.lojas[1], id['4801'], AGORA);
      expect(aberto.texto).toMatch(/Pedimos o reembolso do pedido\.$/);
      expect(JSON.stringify([q, aberto, analise])).not.toMatch(/R\$|centavos/i);
      // O pedido da outra loja não existe para ele.
      expect(await recusado(s.abrir(gerente, casa.lojas[1], id['4755'], AGORA))).toMatchObject({ status: 404, code: 'CANCELAMENTO_NAO_ENCONTRADO' });
    });

    it.each([
      ['4755', [['18:32', 'O pedido entrou'], ['18:58', 'Ficou pronto'], ['19:06', 'Saiu com o entregador da loja'], ['19:12', 'O cliente pediu para cancelar'], ['19:16', 'A loja recusou o acordo'], ['19:20', 'O iFood cancelou']], 'O pedido ficou pronto às 18:58 e saiu para a entrega às 19:06. O cliente pediu o cancelamento às 19:12, com o pedido já na rua. Por isso a loja recusou o acordo.'],
      ['2207', [['12:20', 'O pedido entrou'], ['12:41', 'Ficou pronto'], ['12:47', 'Saiu com o entregador da loja'], ['12:58', 'Entregue. O cliente deu o código'], ['13:10', 'A 99 cancelou']], 'O pedido foi entregue às 12:58, com o código que o cliente informou ao entregador. O cancelamento veio às 13:10, depois da entrega.'],
      ['4790', [['12:10', 'O pedido entrou'], ['12:29', 'Ficou pronto e saiu'], ['12:38', 'Avisamos no chat do iFood que o entregador estava chegando'], ['12:39', 'Primeira mensagem no chat do iFood'], ['12:50', 'Terceira mensagem, sem resposta'], ['12:55', 'A loja cancelou: o cliente não atende']], 'O pedido saiu para a entrega às 12:29. Às 12:38, avisamos pelo chat do iFood que o entregador estava chegando. Mandamos três mensagens pelo chat do iFood, entre 12:39 e 12:50, sem resposta. O pedido foi cancelado às 12:55.'],
      ['4821', [['19:58', 'O pedido entrou'], ['20:31', 'Ficou pronto'], ['20:42', 'O iFood cancelou: loja fechada'], ['20:00 a 21:00', 'A loja atendeu 14 pedidos']], 'O pedido ficou pronto às 20:31, e a loja estava aberta: entre 20:00 e 21:00 ela atendeu 14 pedidos. O cancelamento diz que a loja estava fechada.'],
      ['4833', [['20:51', 'O pedido 4832 entrou'], ['20:52', 'O 4833 entrou: mesmos itens, mesmo cliente'], ['21:02', 'Os dois ficaram prontos'], ['21:05', 'A loja cancelou o segundo'], ['21:20', 'O 4832 foi entregue']], 'O pedido 4833 entrou às 20:52, um minuto depois do 4832, com os mesmos itens e o mesmo cliente. Os dois já estavam prontos quando vimos que era repetido. O 4832 foi entregue às 21:20.'],
    ])('a prova e o texto do %s saem do que está gravado', async (n, prova, texto) => {
      const g = await s.abrir(presidente, null, id[n], AGORA);
      expect(g.prova).toEqual(prova);
      expect(g.texto!.split('\n\n')[1]).toBe(texto);
      // O que é do cliente não sai do banco: nem o nome, nem o telefone, nem o endereço, nem quem autorizou.
      expect(semSorteio(g)).not.toMatch(/Inventad|0800|Fulano/);
    });

    it('a gaveta diz até quando, o passo a passo de cada aplicativo e o que dá para fazer', async () => {
      const [ifood, da99, analise, voltou, nao] = await Promise.all(['4755', '2207', '4801', '4702', '4812'].map((n) => s.abrir(presidente, null, id[n], AGORA)));
      expect(ifood).toMatchObject({ titulo: 'Pedido 4755', sub: 'iFood · Loja Norte · R$ 118,90', versao: 0, topo: { tom: 'warn', titulo: 'Dá para contestar até 12/01', texto: 'A loja recusou o acordo.' } });
      expect(ifood.passos).toMatchObject({ titulo: 'Como fazer, no Portal', itens: ['Abra Pedidos e busque o 4755.', 'Nos três pontinhos, toque em "Ver detalhes".', 'Toque em "Contestar cancelamento" e cole o texto.', 'Toque em "Abrir contestação".'] });
      expect(ifood.botoes.map((x) => x.acao)).toEqual(['copiar', 'contestei', 'largar', 'cinza']);
      expect([ifood.contestarDe, ifood.contestarAte, ifood.aoContestar]).toEqual(['2027-01-05', '2027-01-11', 'Contando de hoje, a resposta vem até 14/01. Nesse dia eu pergunto se o dinheiro voltou.']);
      expect(da99.topo.titulo).toBe('Dá para contestar até 12/01, às 13:10');
      expect(da99.passos!.titulo).toBe('Como fazer, no aplicativo da 99');
      expect(analise).toMatchObject({ texto: null, passos: null, andamento: [['Contestado em', '09/01'], ['O iFood responde até', '12/01'], ['Se aceitar', 'O dinheiro volta em até 48 horas']] });
      expect(analise.botoes.map((x) => x.rotulo)).toEqual(['O iFood respondeu', 'Não contestei']);
      expect(voltou.andamento).toEqual([['Contestado em', '04/01'], ['Voltou em', '08/01'], ['Valor', 'R$ 94,20']]);
      expect(nao).toMatchObject({ porque: { titulo: 'Por que não dá', texto: 'Quem aceita o acordo não pode contestar depois.' }, botoes: [], texto: null });
    });

    it('o Atendimento sabe quantos pedem alguém, e o aviso do acordo segue o ajuste', async () => {
      expect(await s.disponivel(presidente, null, AGORA)).toEqual({ ligado: true, acordo: true, pedem: 5 });
      expect(await s.disponivel(gerente, casa.lojas[1], AGORA)).toEqual({ ligado: true, acordo: true, pedem: 3 });
      // Quem atende sabe do aviso do acordo, e não da lista.
      for (const nivel of ['supervisao', 'execucao'] as const)
        expect(await s.disponivel(await casa.pessoa(`Rui ${nivel}`, nivel, { unidade: casa.lojas[1] }), casa.lojas[1], AGORA)).toEqual({ ligado: false, acordo: true, pedem: 0 });
      const ajustes = new AplicativosAjustesService(b.db, b.auditoria);
      expect((await ajustes.ler(presidente)).valores).toMatchObject({ contestarDe: 0, contestarLembrar: 1, contestarAcordo: true });
      expect((await ajustes.salvar(presidente, { contestarAcordo: false, contestarDe: 3000 })).valores).toMatchObject({ contestarDe: 3000, contestarLembrar: 1, contestarAcordo: false, lojaFechada: true });
      expect(await s.disponivel(presidente, null, AGORA)).toMatchObject({ acordo: false });
      expect(await recusado(ajustes.salvar(presidente, { contestarLembrar: 9 }))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
      // Sem loja no acesso, a parte aparece vazia: não é erro.
      expect(await s.disponivel(await casa.pessoa('Sem Loja', 'gerente'), null, AGORA)).toEqual({ ligado: true, acordo: false, pedem: 0 });
    });

    it('a leitura das lojas que falha é erro, e nunca "nenhum cancelamento"', async () => {
      let leituras = 0;
      const cai = new Proxy(b.db, { get: (o: any, k) => (k === 'execute' ? (q: unknown) => (++leituras === 1 ? o.execute(q) : Promise.reject(new Error('banco fora'))) : o[k]) });
      await expect(new CancelamentosService(cai, b.auditoria).disponivel(gerente, casa.lojas[1], AGORA)).rejects.toThrow('banco fora');
      // A primeira é a do ajuste do acordo; a que caiu é a das lojas.
      expect(leituras).toBe(2);
    });
  });

  describe('o que entra na lista', () => {
    let casa: Casa;
    let presidente: AuthUser;
    beforeEach(async () => {
      casa = await b.novaEmpresa();
      presidente = await casa.pessoa('Paulo', 'presidente');
    });
    const numeros = async (agora = AGORA) => (await s.ler(presidente, null, agora)).linhas.map((l) => l.numero);

    it('o cancelado pela loja só entra quando ela escreveu um motivo que dá para contestar', async () => {
      await cancelado(b, casa, { numero: '1', motivo: 'Acabou o pão' });
      await cancelado(b, casa, { numero: '2', motivo: null });
      await cancelado(b, casa, { numero: '3', motivo: 'Loja fechada' });
      await cancelado(b, casa, { numero: '4', motivo: 'Ninguém atendeu no endereço' });
      await cancelado(b, casa, { numero: '5', canal: 'cardapio', motivo: 'Cliente não atende' });
      expect(await numeros()).toEqual(['4']);
    });

    it('o que passou de 90 dias sai; o que não dá fica 30; o de outra empresa nunca aparece', async () => {
      const outra = await b.novaEmpresa();
      const deLa = await cancelado(b, outra, { numero: '99' });
      const antigo = (dias: number) => ({ mais: { cancelado_em: new Date(AGORA.getTime() - dias * 86_400_000).toISOString(), criado_em: new Date(AGORA.getTime() - dias * 86_400_000 - 1_800_000).toISOString() } });
      await cancelado(b, casa, { numero: '10', ...antigo(91) });
      await cancelado(b, casa, { numero: '11', ...antigo(31) });
      await cancelado(b, casa, { numero: '12', ...antigo(29) });
      expect(await numeros()).toEqual(['12']);
      expect(await recusado(s.abrir(presidente, null, deLa, AGORA))).toMatchObject({ status: 404 });
      expect(await recusado(s.abrir(presidente, null, randomUUID(), AGORA))).toMatchObject({ status: 404 });
    });

    it('o pedido antigo, sem loja, é da única loja da empresa', async () => {
      await cancelado(b, casa, { numero: '20', loja: null });
      expect((await s.ler(presidente, null, AGORA)).linhas).toMatchObject([{ numero: '20', loja: 'Loja Centro' }]);
    });

    it('sem o motivo no aviso, o Regem pede para olhar no aplicativo, e não conta como "dá para contestar"', async () => {
      const x = await cancelado(b, casa, { numero: '30', cancelou: '19:30', pronto: '19:20' });
      const q = await s.ler(presidente, null, AGORA);
      expect(q).toMatchObject({ titulo: 'Nenhum cancelamento para contestar', faixa: null, aoTodo: null });
      expect(q.pedem).toEqual([{ id: x, titulo: 'Olhar o 30 no iFood', texto: 'O aviso não diz o motivo. Vence em 6 dias', valor: 'R$ 50,00' }]);
      const g = await s.abrir(presidente, null, x, AGORA);
      expect(g).toMatchObject({ situacao: 'ver', texto: null, topo: { titulo: 'Olhe no iFood até 17/01' } });
      expect(g.botoes.map((k) => k.rotulo)).toEqual(['Já olhei o motivo', 'Já contestei', 'Deixar para lá']);
    });

    it('a disputa do iFood pelo desfecho de cada uma, e o pedido de cancelamento da 99', async () => {
      const com = async (n: string, decisao: string | null, detalhe: Record<string, unknown> = {}, tipo?: string) => {
        const p = await cancelado(b, casa, { numero: n, canal: tipo ? '99food' : 'ifood' });
        await caso(b, casa, p, '10', '19:20', decisao, detalhe, tipo);
        return [(await s.abrir(presidente, null, p, AGORA)).topo.texto, (await s.abrir(presidente, null, p, AGORA)).situacao];
      };
      expect(await com('40', null, { encerramento: { status: 'EXPIRED', em: em('10', '19:29') } })).toEqual(['A loja não respondeu ao acordo a tempo.', 'nao']);
      expect(await com('41', 'proposta', { encerramento: { status: 'ALTERNATIVE_REPLIED', em: em('10', '19:29') } })).toEqual(['A loja aceitou o acordo.', 'nao']);
      expect(await com('42', null, { encerramento: { status: 'REJECTED', em: em('10', '19:29') } })).toEqual(['A loja recusou o acordo.', 'da']);
      expect(await com('43', 'proposta')).toEqual(['O iFood não disse o motivo. Se for dos que dá para contestar, ainda dá tempo.', 'ver']);
      expect(await com('44', 'recusado_automatico', {}, 'cancelamento_99')).toEqual(['A loja recusou o acordo.', 'da']);
      expect(await com('45', 'aceito', {}, 'cancelamento_99')).toEqual(['A loja aceitou o acordo.', 'nao']);
    });

    it('o cliente respondeu no meio: só conta o que a loja mandou depois, e a mensagem que não saiu não conta', async () => {
      const p = await cancelado(b, casa, { numero: '50', pronto: '19:05', saiu: '19:06', cancelou: '19:40', motivo: 'cliente não atende' });
      await mensagem(b, casa, p, em('10', '19:04'), 'robo');
      await mensagem(b, casa, p, em('10', '19:10'), 'equipe');
      await mensagem(b, casa, p, em('10', '19:12'), 'cliente');
      await mensagem(b, casa, p, em('10', '19:15'), 'equipe');
      await mensagem(b, casa, p, em('10', '19:20'), 'equipe', { estado: 'falhou', enviado_em: null });
      expect((await s.abrir(presidente, null, p, AGORA)).texto).toMatch(/Mandamos uma mensagem pelo chat do iFood, às 19:15, sem resposta\./);
    });

    it('o código do cliente vale só na trilha deste pedido', async () => {
      const p = await cancelado(b, casa, { numero: '60', pronto: '19:05', saiu: '19:06', entregue: '19:20', cancelou: '19:40' });
      await inserir(b.q, 'audit_log', { tenant_id: casa.t, tipo: 'delivery', acao: 'entregue_com_codigo', entidade_tipo: 'pedido_externo', entidade_id: randomUUID(), detalhe: {}, created_at: em('10', '19:20') });
      expect((await s.abrir(presidente, null, p, AGORA)).prova).toContainEqual(['19:20', 'Entregue']);
    });
  });

  describe('o que a pessoa diz', () => {
    let casa: Casa;
    let presidente: AuthUser;
    let pedido: string;
    beforeEach(async () => {
      casa = await b.novaEmpresa();
      presidente = await casa.pessoa('Paulo', 'presidente');
      pedido = await cancelado(b, casa, { numero: '4755', dia: '05', entrou: '18:32', pronto: '18:58', saiu: '19:06', cancelou: '19:20', total: 118.9 });
      await caso(b, casa, pedido, '05', '19:12', 'recusado', { resposta: { em: em('05', '19:16') } });
    });
    const acoes = async () => (await b.trilha(casa.t)).map((l) => [l.acao, l.detalhe]);
    const linha = async () => (await b.q('select * from aplicativo_contestacao where pedido_id = $1', [pedido]))[0];

    it('contestei, ele aceitou, o dinheiro voltou: a soma, a trilha e o valor do dia em que contestou', async () => {
      const um = await s.contestei(presidente, null, pedido, { dia: '2027-01-11', protocolo: ' 778899 ', versao: 0 }, AGORA);
      expect(um).toMatchObject({ frase: 'Guardado. O pedido passou para "Em análise".', gaveta: { situacao: 'analise', versao: 1 } });
      expect(um.gaveta.andamento).toContainEqual(['Protocolo', '778899']);
      // O pedido mudou de valor depois: a soma continua com o que foi pedido.
      await b.q('update pedido_externo set total = 10 where id = $1', [pedido]);

      const naVespera = new Date('2027-01-13T12:00:00-03:00');
      const noDia = new Date('2027-01-14T09:00:00-03:00');
      expect((await s.ler(presidente, null, naVespera)).pedem).toEqual([]);
      expect((await s.ler(presidente, null, noDia)).pedem).toMatchObject([{ titulo: 'O iFood respondeu o 4755?', texto: 'Você contestou em 11/01' }]);
      expect(await s.respondeu(presidente, null, pedido, { resposta: 'aceitou', motivo: 'não importa', versao: 1 }, noDia)).toMatchObject({ gaveta: { situacao: 'analise', versao: 2 } });
      expect((await linha()).resposta_motivo).toBeNull();
      expect((await s.ler(presidente, null, new Date('2027-01-16T09:00:00-03:00'))).pedem).toMatchObject([{ titulo: 'O dinheiro do 4755 voltou?', texto: 'O iFood aceitou em 14/01' }]);
      const fim = await s.voltou(presidente, null, pedido, { dia: '2027-01-16', versao: 2 }, new Date('2027-01-16T09:00:00-03:00'));
      expect(fim.gaveta).toMatchObject({ situacao: 'voltou', versao: 3 });
      expect((await s.ler(presidente, null, new Date('2027-01-16T09:00:00-03:00'))).soma).toContainEqual({ rotulo: 'Voltou', valor: 'R$ 118,90' });
      const trilha = await acoes();
      expect(trilha.map(([a]) => a)).toEqual(['contestou_no_aplicativo', 'resposta_da_contestacao', 'dinheiro_da_contestacao_voltou']);
      expect(trilha[0][1]).toEqual({ pedido: '4755', canal: 'ifood', dia: '2027-01-11', protocolo: '778899' });
      expect(semSorteio(trilha)).not.toMatch(/118|11890|R\$/);
    });

    it('não aceitou: guarda o motivo, sai do que pede alguém e fica na conta', async () => {
      await s.contestei(presidente, null, pedido, { dia: '2027-01-10', versao: 0 }, AGORA);
      const r = await s.respondeu(presidente, null, pedido, { resposta: 'nao_aceitou', motivo: 'Faltou a foto', versao: 1 }, AGORA);
      expect(r.gaveta).toMatchObject({ situacao: 'nao', topo: { titulo: 'O iFood não aceitou' } });
      expect(r.gaveta.andamento).toContainEqual(['O motivo', 'Faltou a foto']);
      expect(await recusado(s.voltou(presidente, null, pedido, { dia: '2027-01-11', versao: 2 }, AGORA))).toMatchObject({ status: 409, code: 'NAO_ACEITOU' });
      expect((await s.ler(presidente, null, AGORA)).soma).toContainEqual({ rotulo: 'Não aceitou', valor: '1' });
    });

    it('deixar para lá sai do que pede e continua na lista; voltar a pedir desfaz', async () => {
      const r = await s.largar(presidente, null, pedido, { versao: 0 }, AGORA);
      expect([r.frase, r.gaveta.situacao, r.gaveta.aoLargar]).toEqual(['Combinado.', 'da', 'Ele sai do que pede você e continua na lista até 12/01/2027.']);
      const q = await s.ler(presidente, null, AGORA);
      expect([q.pedem, q.linhas.map((l) => [l.numero, l.largado, l.chip.tom])]).toEqual([[], [['4755', true, 'neu']]]);
      expect((await s.desfazer(presidente, null, pedido, { versao: 1 }, AGORA)).gaveta.botoes.map((x) => x.acao)).toContain('largar');
      expect((await s.ler(presidente, null, AGORA)).pedem).toHaveLength(1);
    });

    it('o botão está cinza: sai da lista do que dá, e o motivo que o Regem já sabe ninguém muda', async () => {
      const semMotivo = await cancelado(b, casa, { numero: '30' });
      expect((await s.motivo(presidente, null, semMotivo, { motivo: 'logistica', versao: 0 }, AGORA)).frase).toBe('Anotado. Dá para contestar: o texto está pronto.');
      expect((await s.motivo(presidente, null, semMotivo, { motivo: 'cinza', versao: 1 }, AGORA)).gaveta).toMatchObject({ situacao: 'nao', topo: { texto: 'O iFood não deixa contestar.' } });
      const aceito = await cancelado(b, casa, { numero: '31' });
      await caso(b, casa, aceito, '10', '19:20', 'aceito');
      expect(await recusado(s.motivo(presidente, null, aceito, { motivo: 'logistica', versao: 0 }, AGORA))).toMatchObject({ status: 409, code: 'MOTIVO_JA_SABIDO' });
      expect(await b.q('select 1 from aplicativo_contestacao where pedido_id = $1', [aceito])).toEqual([]);
    });

    it('o dia tem de caber: nem antes do cancelamento, nem amanhã, nem depois do prazo, nem 30 de fevereiro', async () => {
      const diz = (dia: string, agora = AGORA) => recusado(s.contestei(presidente, null, pedido, { dia, versao: 0 }, agora));
      expect(await diz('2027-01-04')).toMatchObject({ status: 400, code: 'DIA_ERRADO', message: 'Diga um dia de 05/01/2027 até hoje.' });
      expect(await diz('2027-01-12')).toMatchObject({ code: 'DIA_ERRADO' });
      expect(await diz('2027-02-30', new Date('2027-03-10T12:00:00-03:00'))).toMatchObject({ code: 'DIA_ERRADO' });
      const depois = new Date('2027-01-14T12:00:00-03:00');
      expect(await diz('2027-01-13', depois)).toMatchObject({ status: 400, code: 'PRAZO_VENCIDO' });
      // Contestou no último dia e só contou depois: vale.
      expect((await s.contestei(presidente, null, pedido, { dia: '2027-01-12', versao: 0 }, depois)).gaveta.situacao).toBe('analise');
    });

    it('o corpo de fora é recusado com o nome do campo, e nada é gravado', async () => {
      for (const corpo of [{}, { dia: 'ontem', versao: 0 }, { dia: '2027-01-11', versao: -1 }, { dia: '2027-01-11', versao: 0, valor: 1 }, { dia: '2027-01-11', versao: 0, protocolo: 'x'.repeat(61) }])
        expect(await recusado(Promise.resolve().then(() => s.contestei(presidente, null, pedido, corpo, AGORA)))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
      expect(await linha()).toBeUndefined();
      expect(await acoes()).toEqual([]);
    });

    it('dois toques juntos gravam uma vez; quem viu a versão antiga é avisado', async () => {
      const toques = await Promise.allSettled([1, 2, 3].map(() => s.contestei(presidente, null, pedido, { dia: '2027-01-11', versao: 0 }, AGORA)));
      expect(toques.map((t) => t.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
      expect((await linha()).versao).toBe(1);
      expect((await acoes()).map(([a]) => a)).toEqual(['contestou_no_aplicativo']);
      expect(await recusado(s.respondeu(presidente, null, pedido, { resposta: 'aceitou', versao: 0 }, AGORA))).toMatchObject({ status: 409, code: 'MUDOU_NO_MEIO' });
      expect(await recusado(s.contestei(presidente, null, pedido, { dia: '2027-01-10', versao: 1 }, AGORA))).toMatchObject({ status: 409, code: 'JA_CONTESTADO' });
    });

    it('desfazer volta um passo de cada vez, até não haver nada', async () => {
      await s.contestei(presidente, null, pedido, { dia: '2027-01-10', protocolo: '1', versao: 0 }, AGORA);
      await s.voltou(presidente, null, pedido, { dia: '2027-01-11', versao: 1 }, AGORA);
      const passos: string[] = [];
      for (let v = 2; v <= 4; v++) passos.push((await s.desfazer(presidente, null, pedido, { versao: v }, AGORA)).gaveta.situacao);
      expect(passos).toEqual(['analise', 'analise', 'da']);
      expect(await linha()).toMatchObject({ contestado_em: null, protocolo: null, valor_centavos: null, resposta: null, respondido_em: null, versao: 5 });
      expect(await recusado(s.desfazer(presidente, null, pedido, { versao: 5 }, AGORA))).toMatchObject({ status: 409, code: 'NADA_A_DESFAZER' });
    });

    it('apagado o pedido, o que se disse dele vai junto', async () => {
      await s.largar(presidente, null, pedido, { versao: 0 }, AGORA);
      const [{ n }] = await b.q(`select count(*)::int as n from pg_constraint where conrelid = '${b.esquema}.aplicativo_contestacao'::regclass and contype = 'f' and confdeltype = 'c'`);
      expect(n).toBe(3);
    });
  });
});
