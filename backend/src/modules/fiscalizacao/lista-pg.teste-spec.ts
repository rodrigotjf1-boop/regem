import type { AuthUser } from '../../auth/auth-user';
import { unidadeAtualDaRequisicao } from '../../auth/unidade-atual.decorator';
import { HOJE, LojaDoFiscal, abrirALoja, codigo, em, pararORelogio, soltarORelogio } from './a-loja-do-fiscal.teste-spec';
import type { CasoAberto, ListaDoGerente, ListaDoPresidente } from './casos-leitura.service';
import { OsSeis, Papel, semearOsSeis } from './os-seis-papeis.teste-spec';
import { noDesenho } from './prototipo.teste-spec';

// A LISTA E A GAVETA com o banco: os seis papéis do protótipo entram pelas portas de verdade, e o que sai é o que o script do desenho mostra. Uma troca só, de
// propósito: o nome de quem responde vem do cadastro ("para Dr. Reis"), e o desenho escreve "ao Dr. Reis".

const noCadastro = (t: string): string => t.replace(/ao Dr\. Reis/g, 'para Dr. Reis').replace(/à Rita/g, 'para Rita');

export function provaDaLista(url: () => string): void {
  describe('a lista e a gaveta, com os seis papéis do protótipo', () => {
    let l: LojaDoFiscal;
    let seis: OsSeis;
    const qual = (id: string): Papel => Object.entries(seis.ids).find(([, v]) => v === id)![0] as Papel;
    const presidente = (q: any = {}, u: AuthUser = l.sergio) => l.casos.listar(u, null, q) as Promise<ListaDoPresidente>;
    const abrir = (p: Papel, u: AuthUser = l.sergio): Promise<CasoAberto> => l.casos.abrir(u, null, seis.ids[p]);
    const linhas = (d: { rotulo: string; valor: string; nota?: string }[]) => Object.fromEntries(d.map((x) => [x.rotulo, x.nota ? `${x.valor} | ${x.nota}` : x.valor]));

    beforeAll(async () => {
      pararORelogio();
      l = await abrirALoja(url());
      seis = await semearOsSeis(l);
    }, 60_000);
    afterAll(async () => {
      await l?.fechar();
      soltarORelogio();
    });

    it('as colunas, a ordem, as situações e as contagens são as do desenho', async () => {
      const r = await presidente();
      const D = noDesenho<{ id: string; orgao: string; loja: string; chegou: string; assunto: string; situacao: string; nome: string; tom: string; nota: string }[]>(`CASOS.slice().sort(ordem).map(function (c) {
        return { id: c.id, orgao: c.orgao, loja: LOJAS[c.l].nome, chegou: c.em.slice(0, 4) === '2027' ? brc(c.em) : br(c.em), assunto: c.assunto, situacao: sit(c), nome: CH[sit(c)][1], tom: CH[sit(c)][0], nota: subSit(c) };
      })`);
      expect(r.itens.map((i) => ({ id: qual(i.id), orgao: i.orgao, loja: i.loja, chegou: i.chegou, assunto: i.assunto, situacao: i.situacao, nome: i.nome, tom: i.tom, nota: i.nota }))).toEqual(D);
      expect(r.itens.map((i) => [qual(i.id), i.que, i.ultimo, i.seguro, i.papel])).toEqual([
        ['procon', 'Pedido de informação', '09/04, às 15:00', '08/04, às 15:00', 'papel'], ['vigi', 'Auto de infração', '16/04', '09/04', 'papel'],
        ['trab', 'Pedido de informação', '15/04', '12/04', 'papel'], ['bomb', 'Auto de infração', '23/04', '16/04', 'papel'],
        ['dez', 'Auto de infração', 'Entregue em 30/12/2026', null, 'papel'], ['bal', 'Só orientou', 'Sem prazo', null, 'sem_papel'],
      ]);
      expect([r.contagem, r.total, r.hoje, r.leitor]).toEqual([{ todos: 6, urgente: 2, corre: 2, espera: 1, fim: 1 }, 6, '2027-04-08', false]);
      expect(r.lojas.map((x) => [x.nome, x.hoje, x.agora])).toEqual([['Loja Centro', '2027-04-08', '10:20'], ['Loja Norte', '2027-04-08', '10:20']]);
    });

    it('a faixa, "O que pede você" e "Os próximos dias" também', async () => {
      const r = await presidente();
      const [titulo, texto] = noDesenho<[string, string]>(`(function () {
        var U = CASOS.filter(function (c) { return sit(c) === 'urgente'; }).sort(ordem);
        return [plural(U.length, 'papel urgente', 'papéis urgentes'), U.map(function (c) { return c.orgao + ': mande ' + QUEM[c.para][1] + ' até ' + (ate(seguro(c)[0]) === 0 ? 'hoje' : 'amanhã') + (seguro(c)[1] ? ', às ' + seguro(c)[1] : '') + '.'; }).join(' ')];
      })()`);
      expect(r.faixa).toEqual({ tom: 'crit', titulo, texto: noCadastro(texto) });
      // A pasta é da fase QF3: até lá, o que se manda é o papel.
      const pede = noDesenho<[string, string, string][]>(
        `faltamMandar().map(function (c) { return [c.id, c.orgao + ', ' + LOJAS[c.l].nome, c.id === 'bomb' ? 'Já está arrumado. Falta responder' : 'Mandar a pasta ' + QUEM[c.para][1] + ' até ' + emQue(seguro(c))]; })`,
      );
      expect(r.pede.map((p) => [qual(p.id), p.titulo, p.texto])).toEqual(pede.map(([id, t, x]) => [id, t, noCadastro(x)]));
      const dias = noDesenho<string[][]>(`eventos().map(function (e) { return [e[1].id, emQue(e[0]), e[1].orgao + ', ' + LOJAS[e[1].l].nome, e[2] === 'seguro' ? 'Dia seguro' : 'Último dia']; })`);
      expect(r.proximos.map((e) => [qual(e.id), e.quando, e.texto, e.qual])).toEqual(dias);
    });

    it('a busca acha pelo órgão, pelo número, pelo assunto e pela loja, sem acento; a loja e a situação filtram, e a contagem acompanha', async () => {
      const achou = async (q: any) => (await presidente(q)).itens.map((i) => qual(i.id));
      expect(await achou({ busca: 'vigilancia' })).toEqual(['vigi', 'dez']);
      expect(await achou({ busca: '0112' })).toEqual(['vigi']);
      expect(await achou({ busca: 'DESTILADOS' })).toEqual(['procon']);
      expect(await achou({ busca: '  loja   norte ' })).toEqual(['vigi', 'bomb']);
      expect(await achou({ busca: 'nada disso' })).toEqual([]);
      expect(await achou({ lojaId: l.CENTRO })).toEqual(['procon', 'trab', 'dez', 'bal']);
      const r = await presidente({ busca: 'vigilancia', situacao: 'espera' });
      expect([r.itens.map((i) => qual(i.id)), r.total, r.contagem]).toEqual([['dez'], 1, { todos: 2, urgente: 1, corre: 0, espera: 1, fim: 0 }]);
      // A faixa e "O que pede você" não mudam com o filtro: são de tudo o que falta.
      expect([r.pede.length, r.faixa!.titulo]).toEqual([4, '2 papéis urgentes']);
    });

    it('uma loja no seletor: só os papéis dela', async () => {
      const r = (await l.casos.listar(l.sergio, l.NORTE)) as ListaDoPresidente;
      expect([r.itens.map((i) => qual(i.id)), r.lojas.map((x) => x.nome), r.pede.length]).toEqual([['vigi', 'bomb'], ['Loja Norte'], 2]);
    });

    it('a gaveta: o alto de cada papel é o do desenho', async () => {
      for (const p of ['procon', 'vigi', 'trab', 'bomb', 'dez', 'bal'] as const) {
        const { topo } = await abrir(p);
        expect([p, topo.tom, topo.titulo, topo.texto]).toEqual([p, ...noDesenho<string[]>(`topoCaso(casoD('${p}'))`)]);
      }
    });

    it('a gaveta do auto aberto: o papel, a conta do prazo, a primeira visita e o que a loja arruma', async () => {
      const g = await abrir('vigi');
      expect([g.titulo, g.sub, g.nome, g.papel, g.acoes]).toEqual(['Vigilância Sanitária', 'Auto de infração · Loja Norte', 'Urgente', 'papel', ['protocolo', 'ponto', 'editar']]);
      expect(linhas(g.prazo)).toEqual({
        'A loja soube em': 'terça, 06/04, às 14:40', 'Prazo escrito': '10 dias | Não diz "úteis". Conto corridos, que acabam antes', 'Último dia': 'sexta, 16/04',
        'Dia seguro': 'sexta, 09/04 | Dá 5 dias para Dr. Reis, sem cair no fim de semana',
      });
      expect(g.antesDePagar!.itens.map((i) => [i.titulo, i.detalhe, i.rotulo, i.tom])).toEqual([
        ['Pode ter direito à visita que só orienta', 'A empresa é pequena, e não achei visita da Vigilância antes nesta loja', 'A favor', 'ok'],
        ['Pode contar como repetição', 'A Loja Centro teve um auto da Vigilância em 21/12/2026', 'Contra', 'crit'],
        ['20% a menos para quem paga em 20 dias', 'É desistir da defesa. É a regra da lei: confira no papel', 'Tem preço', 'warn'],
      ]);
      expect(g.pontos.map((p) => [p.texto, p.detalhe, p.rotulo, p.feito])).toEqual([
        ['Assinar o procedimento da temperatura', 'Com Paulo', 'Até sexta, 09/04', false], ['Etiquetar as 2 carnes', 'Feito em 06/04', 'Com foto', true], ['Trocar a borracha da porta da câmara', 'Feito em 07/04', 'Com foto', true],
      ]);
      expect(g.historia).toEqual([
        { quando: '06/04, 14:43', texto: 'Paulo mandou o papel' }, { quando: '06/04, 14:43', texto: 'Você conferiu o papel e guardou com as datas' }, { quando: '06/04, 14:50', texto: 'Você pôs 1 coisa na lista da loja' },
        { quando: '06/04, 14:50', texto: 'Você pôs 2 coisas na lista da loja' }, { quando: '06/04, 14:57', texto: 'Paulo arrumou: Etiquetar as 2 carnes, com foto' },
        { quando: '07/04, 11:30', texto: 'Paulo arrumou: Trocar a borracha da porta da câmara, com foto' },
      ]);
      expect([g.recado!.para, g.campos.prazoComo, g.campos.prazoQuantos, g.campos.recebidoHora, g.temArquivo, g.dias]).toEqual([{ quem: 'advogado', nome: 'Dr. Reis', temWhatsapp: true }, 'dias', 10, '14:40', true, { chegou: '2027-04-06', entregue: null }]);
    });

    it('a gaveta da caixa do Ministério e a do auto entregue, com o que a ficha do papel diz', async () => {
      const trab = await abrir('trab');
      expect(trab.caixa).toBe(noDesenho(`'O aviso entrou em ' + brs(casoD('trab').chegou) + ' e foi aberto em ' + brs(casoD('trab').em) + '. Depois de 15 dias, em ' + brs(mais(casoD('trab').chegou, 15)) + ', valeria como lido mesmo fechado.'`));
      expect(trab.historia[0]).toEqual({ quando: '22/03', texto: 'O aviso entrou na caixa do Ministério do Trabalho' });
      const dez = await abrir('dez');
      expect(linhas(dez.diz.linhas)).toMatchObject({ Multa: 'R$ 4.200,00', Número: '0417/2026' });
      expect(linhas(dez.diz.linhas).Desconto).toMatch(/^20%/);
      expect([dez.prazo, dez.antesDePagar, dez.acoes, dez.fotos.length]).toEqual([[], null, ['decisao', 'ponto', 'desfazer'], 1]);
      expect(dez.fotos[0].nome).toBe('O comprovante da entrega, 30/12/2026 às 16:10');
      expect(dez.historia.map((h) => h.texto)).toEqual([
        'Marina mandou o papel', 'Você conferiu o papel e guardou com as datas', 'Você mudou o assunto', 'Você pôs 1 coisa na lista da loja', 'Marina arrumou: Etiqueta em tudo o que é preparado, com foto',
        'Dr. Reis entregou a defesa, com o protocolo 2026/88120',
      ]);
      const bal = await abrir('bal');
      expect([bal.diz.titulo, bal.papelId, bal.temArquivo, bal.lei, bal.recado, bal.acoes]).toEqual(['O que ele falou', null, false, null, null, ['ponto', 'editar', 'descartar']]);
    });

    it('a parte da gerente do Centro: a faixa, o que arrumar e as visitas, como no desenho', async () => {
      const r = (await l.casos.listar(l.marina, l.CENTRO)) as ListaDoGerente;
      const [, titulo, texto] = noDesenho<string[]>(`(function () {
        var T = TAR.filter(function (x) { return casoD(x.c).l === 'centro'; }), A = T.filter(function (x) { return !x.fez; });
        return ['info', 'O papel do fiscal fica com o presidente', 'Aqui está a sua parte: ' + plural(A.length, 'coisa aberta', 'coisas abertas') + ' e ' + plural(T.length - A.length, 'feita', 'feitas') + '.'];
      })()`);
      expect(r.faixa).toEqual({ tom: 'info', titulo, texto });
      const visitas = noDesenho<[string, string, string][]>(`CASOS.filter(function (c) { return c.l === 'centro'; }).sort(function (a, b) { return a.em < b.em ? 1 : -1; }).map(function (c) {
        return [c.orgao, (c.id === 'trab' ? 'Pela caixa eletrônica, em ' : 'Em ') + (c.em.slice(0, 4) === '2027' ? brc(c.em) : br(c.em)), c.feito ? 'Só orientou' : 'Com o presidente'];
      })`);
      expect(r.visitas!.map((v) => [v.orgao, v.quando, v.soOrientou ? 'Só orientou' : 'Com o presidente'])).toEqual(visitas);
      expect(r.pontos.map((p) => [p.texto, p.detalhe, p.rotulo])).toEqual([
        ['Achar a nota das 2 garrafas de gin', 'Com Marina', 'Até hoje'], ['Nilo conferir o ponto de março', 'Com Marina', 'Até sexta, 09/04'], ['Trocar o selo da balança', 'Feito em 02/03', 'Com foto'],
        ['Etiqueta em tudo o que é preparado', 'Feito em 22/12/2026', 'Com foto'],
      ]);
      expect([Object.keys(r).sort(), r.lojas.map((x) => x.nome), r.pedeFoto]).toEqual([['abertas', 'faixa', 'hoje', 'lojas', 'papel', 'pedeFoto', 'pontos', 'visitas'], ['Loja Centro'], false]);
    });

    it('quem não é da loja não entra, e a outra empresa não vê nada', async () => {
      await expect(l.casos.listar(l.suporte, null)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
      expect(() => l.casos.disponivel(l.suporte)).toThrow();
      expect([l.casos.disponivel(l.sergio), l.casos.disponivel(l.sonia), l.casos.disponivel(l.marina)]).toEqual([{ ligada: true, papel: 'presidente' }, { ligada: true, papel: 'presidente' }, { ligada: true, papel: 'gerente' }]);
      const r = await presidente({}, l.vizinha);
      expect([r.itens, r.faixa, r.pede, r.proximos, r.contagem.todos]).toEqual([[], null, [], [], 0]);
      for (const p of ['procon', 'bal'] as const) await expect(abrir(p, l.vizinha)).rejects.toMatchObject(codigo('PAPEL_NAO_ENCONTRADO'));
      const vizinho = (await l.casos.listar(l.vizinho, l.DA_OUTRA)) as ListaDoGerente;
      expect([vizinho.pontos, vizinho.visitas]).toEqual([[], []]);
      // O gerente do Norte só vê o Norte, mesmo com o cabeçalho pedindo a outra loja.
      const loja = unidadeAtualDaRequisicao({ user: l.paulo, headers: { 'x-unidade-id': l.CENTRO } });
      const norte = (await l.casos.listar(l.paulo, loja)) as ListaDoGerente;
      expect([norte.lojas.map((x) => x.nome), norte.visitas!.map((v) => v.orgao), norte.pontos.length]).toEqual([['Loja Norte'], ['Vigilância Sanitária', 'Bombeiros'], 4]);
    });

    it('amanhã às 16:00 o prazo do Procon já acabou, e a conta anda sozinha', async () => {
      const depois = em('2027-04-09', '16:00');
      const r = (await l.casos.listar(l.sergio, null, {}, depois)) as ListaDoPresidente;
      const procon = r.itens.find((i) => qual(i.id) === 'procon')!;
      expect([procon.situacao, procon.nota, r.contagem.urgente]).toEqual(['urgente', 'O prazo acabou hoje, às 15:00', 2]);
      expect(new Date().getTime()).toBe(HOJE.getTime());
    });
  });
}
